import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "p17-incident-"));
process.env = {
  TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off", SERPAPI_KEY: "test-only",
};
const realFetch = globalThis.fetch;
let server;
try {
  for (const f of fs.readdirSync(root)) {
    if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f)) {
      fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
    }
  }
  const entry = path.join(temp, "server.js");
  const src = fs.readFileSync(entry, "utf8");
  assert(src.includes("app.listen(PORT,"));
  fs.writeFileSync(entry, src
    .replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"));
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  for (let i = 0; i < 100; i++) {
    const r = await realFetch(base + "auth/me");
    await r.text();
    if (r.ok) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  async function api(cookie, route, method = "GET", body, expected = 200) {
    const r = await realFetch(base + route, {
      method,
      headers: { cookie, "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    assert.equal(r.status, expected, route + ": " + (data.error || r.status));
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }
  const login = (username) => api("", "auth/login", "POST", { username, password: "Test@2026" });
  const staff = await login("nhanvientb");
  const principal = await login("hieutruong");
  const teacher = await login("giaovien");

  // 1) Issue -> resolve role guard -> maintenance -> complete (repaired + proposed disposal)
  const eq = await api(staff, "inventory/equipment", "POST", { name: "Thiết bị P17", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 5, unitPrice: 100000 }, 201);
  const issue = await api(teacher, `inventory/equipment/${eq.id}/issues`, "POST", { quantity: 2, note: "Vỡ van khóa" }, 201);
  await api(principal, `issues/${issue.id}/resolve`, "POST", { accept: true }, 403);
  await api(staff, `issues/${issue.id}/resolve`, "POST", { accept: true }, 200);
  let cur = (await api(staff, "inventory/equipment")).find((x) => x.id === eq.id);
  assert.equal(cur.qtyGood, 3);
  assert.equal(cur.qtyBroken, 2);

  await api(principal, "maintenance", "POST", { equipmentId: eq.id, quantity: 2, source: "broken", kind: "Sửa chữa", content: "Thay van" }, 403);
  const maint = await api(staff, "maintenance", "POST", { equipmentId: eq.id, quantity: 2, source: "broken", kind: "Sửa chữa", content: "Thay van" }, 201);
  await api(principal, `maintenance/${maint.id}/complete`, "POST", { repaired: 1, disposed: 1, cost: 50000 }, 403);
  const doneMaint = await api(staff, `maintenance/${maint.id}/complete`, "POST", { repaired: 1, disposed: 1, cost: 50000 }, 200);
  assert.equal(doneMaint.repaired, 1);
  assert.equal(doneMaint.proposedDisposal, 1);
  assert(doneMaint.disposalId, "Expected disposal proposal from maintenance");

  // 2) Loss report via audit -> stage "Đang tìm kiếm" -> verify guard -> principal confirm -> linked disposal (concurrent 201/409) -> approve
  const audit = await api(staff, "audits", "POST", { title: "Kiểm kê P17", scope: "hoa-hoc" }, 201);
  const auditDetail = await api(staff, `audits/${audit.id}`);
  const row = auditDetail.items.find((it) => it.equipmentId === eq.id);
  assert(row, "Equipment missing from audit");
  // System currently has qtyGood=4 (3+1), qtyBroken=1
  await api(staff, `audits/${audit.id}`, "PATCH", { items: [{ equipmentId: eq.id, countGood: 3, countBroken: 1, note: "Thiếu 1 chiếc" }] });
  await api(staff, `audits/${audit.id}/finish`, "POST", {});

  let lr = (await api(staff, "loss-reports")).reports.find((r) => r.equipmentId === eq.id);
  assert(lr, "Expected loss report from audit shortage");
  assert.equal(lr.stage, "Đang tìm kiếm");
  assert.equal(lr.disposalId, null);

  await api(principal, `loss-reports/${lr.id}/verify`, "PATCH", { searchScope: "Phòng Hóa" }, 403);
  await api(staff, `loss-reports/${lr.id}/verify`, "PATCH", { searchScope: "Phòng Hóa", findings: "Chưa tìm thấy" }, 200);
  await api(staff, "disposals", "POST", { equipmentId: eq.id, quantity: 1, source: "lost", reason: "Mất", lossReportId: lr.id, date: "23/12/2026" }, 409);

  await api(principal, `loss-reports/${lr.id}/confirm`, "POST", { note: "Xác nhận mất P17" }, 200);
  lr = (await api(staff, "loss-reports")).reports.find((r) => r.id === lr.id);
  assert.equal(lr.stage, "Đã xác nhận mất");
  assert.equal(lr.disposalId, null);

  // Concurrent disposal requests linked to same lossReportId -> exactly one 201 and one 409
  const dispPayload = { lossReportId: lr.id, equipmentId: eq.id, quantity: 1, source: "lost", reason: "Mất", date: "23/12/2026", note: "Đề nghị ghi giảm P17" };
  const resPair = await Promise.all([1, 2].map(() => realFetch(base + "disposals", {
    method: "POST",
    headers: { cookie: staff, "Content-Type": "application/json" },
    body: JSON.stringify(dispPayload),
  })));
  assert.deepEqual(resPair.map((r) => r.status).sort(), [201, 409]);
  const createdDisp = await resPair.find((r) => r.status === 201).json();
  await resPair.find((r) => r.status === 409).text();
  assert.equal(createdDisp.lossReportId, lr.id);
  assert.equal(createdDisp.status, "Chờ duyệt");

  lr = (await api(staff, "loss-reports")).reports.find((r) => r.id === lr.id);
  assert.equal(lr.disposalId, createdDisp.id);
  assert.equal(lr.disposalStatus, "Chờ duyệt");
  assert.equal(lr.stage, "Chờ duyệt ghi giảm");

  await api(principal, `disposals/${createdDisp.id}/decide`, "POST", { approve: true, decisionNo: "99/QĐ-P17", note: "Duyệt ghi giảm" }, 200);
  cur = (await api(staff, "inventory/equipment")).find((x) => x.id === eq.id);
  assert.equal(cur.qtyLost, 0);
  assert.equal(cur.qtyDisposed, 1);

  lr = (await api(staff, "loss-reports")).reports.find((r) => r.id === lr.id);
  assert.equal(lr.disposalStatus, "Đã duyệt");
  assert.equal(lr.stage, "Đã ghi giảm");

  // 3) Direct broken issue -> resolve with createMaintenance: true -> auto-creates linked maintenance & syncs completion back
  const eq2 = await api(staff, "inventory/equipment", "POST", { name: "Thiết bị P17-link", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 3, unitPrice: 80000 }, 201);
  const issue2 = await api(teacher, `inventory/equipment/${eq2.id}/issues`, "POST", { quantity: 1, note: "Gãy kẹp giữ" }, 201);
  const resolved2 = await api(staff, `issues/${issue2.id}/resolve`, "POST", { accept: true, createMaintenance: true }, 200);
  assert.ok(resolved2.maintenanceId, "Expected linked maintenanceId");
  assert.equal(resolved2.maintenanceStatus, "Đang thực hiện");
  const cur2a = (await api(staff, "inventory/equipment")).find((x) => x.id === eq2.id);
  assert.equal(cur2a.qtyGood, 2);
  assert.equal(cur2a.qtyBroken, 0);
  assert.equal(cur2a.qtyRepair, 1);
  await api(staff, `maintenance/${resolved2.maintenanceId}/complete`, "POST", { repaired: 1, disposed: 0, cost: 20000, note: "Đã hàn lại" }, 200);
  const cur2b = (await api(staff, "inventory/equipment")).find((x) => x.id === eq2.id);
  assert.equal(cur2b.qtyGood, 3);
  assert.equal(cur2b.qtyRepair, 0);
  const issuesAfter = await api(staff, "issues");
  assert.equal(issuesAfter.find((x) => x.id === issue2.id).maintenanceStatus, "Hoàn thành");

  // 4) Guard: cannot resolve direct broken issue (neither normal confirm nor createMaintenance) when good stock is reserved for pending disposal
  const eq3 = await api(staff, "inventory/equipment", "POST", { name: "Thiết bị P17-reserved", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 1, unitPrice: 50000 }, 201);
  const issue3 = await api(teacher, `inventory/equipment/${eq3.id}/issues`, "POST", { quantity: 1, note: "Vỡ chân đế" }, 201);
  await api(staff, "disposals", "POST", { equipmentId: eq3.id, quantity: 1, source: "good", reason: "Hư hỏng không sửa được", date: "24/12/2026" }, 201);
  await api(staff, `issues/${issue3.id}/resolve`, "POST", { accept: true }, 409);
  await api(staff, `issues/${issue3.id}/resolve`, "POST", { accept: true, createMaintenance: true }, 409);
  const cur3 = (await api(staff, "inventory/equipment")).find((x) => x.id === eq3.id);
  assert.equal(cur3.qtyGood, 1);
  assert.equal(cur3.qtyBroken, 0);
  assert.equal(cur3.qtyRepair, 0);

  console.log("PASS p17-incident-flow");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("p17-incident-")) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}
