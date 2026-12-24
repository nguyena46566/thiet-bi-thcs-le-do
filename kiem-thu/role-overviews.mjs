import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "role-overviews-"));
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off", SERPAPI_KEY: "test-only" };
const realFetch = globalThis.fetch;
let server;
try {
  for (const f of fs.readdirSync(root)) if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
    fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
  const entry = path.join(temp, "server.js");
  const src = fs.readFileSync(entry, "utf8");
  assert(src.includes("app.listen(PORT,"));
  fs.writeFileSync(entry, src.replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"));
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  for (let i = 0; i < 100; i++) { const r = await realFetch(base + "auth/me"); await r.text(); if (r.ok) break; await new Promise(r => setTimeout(r, 100)); }
  async function api(cookie, route, method = "GET", body, expected = 200) {
    const r = await realFetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    assert.equal(r.status, expected, route + ": " + (data.error || r.status));
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }
  const login = username => api("", "auth/login", "POST", { username, password: "Test@2026" });
  const staff = await login("nhanvientb"), principal = await login("hieutruong"), teacher = await login("giaovien");

  const db = (await import(pathToFileURL(path.join(temp, "database.js")).href)).default;
  const head = await login("totruong");
  const proposals = db.collection("proposals");
  const chemistry = { name: "Dụng cụ thử", subjectId: "hoa-hoc", quantity: 2, estPrice: 30 };
  const math = { name: "Thiết bị tổ khác", subjectId: "toan-hoc", quantity: 1, estPrice: 100 };
  await proposals.insert({ id: "mixed", status: "Chờ duyệt", total: 160, items: [chemistry, math],
    headReviews: [{ group: "Tổ Toán – Tin", opinion: "Đồng ý" }] });
  await proposals.insert({ id: "outside", status: "Chờ duyệt", total: 100, items: [math] });
  await api(teacher, "head/overview", "GET", undefined, 403);
  await api(head, "principal/overview", "GET", undefined, 403);
  const overview = await api(head, "head/overview");
  assert.deepEqual(overview.proposals.map(p => p.id), ["mixed"]);
  assert.deepEqual(overview.proposals[0].items, [chemistry]);
  assert.equal(overview.proposals[0].total, 60);
  assert.deepEqual(overview.proposals[0].headReviews, []);
  assert(Array.isArray(overview.shortages));
  assert(overview.shortages.every(item => overview.subjects.some(subject => subject.id === item.subjectId)));
  await api(head, "proposals/outside/review", "POST", { opinion: "Đồng ý" }, 403);
  await api(head, "proposals/mixed/review", "POST", { opinion: "Không đồng ý" }, 400);
  const reviewed = await api(head, "proposals/mixed/review", "POST", { opinion: "Đồng ý" });
  assert.equal(reviewed.headReviews.length, 1);
  assert.equal(reviewed.items.length, 1);
  assert.equal((await proposals.get("mixed")).headReviews.length, 2);
  const approvals = await api(principal, "principal/overview");
  assert.equal(approvals.approvalCounts.proposals, 2);
  assert.equal(approvals.approvalTotal, Object.values(approvals.approvalCounts).reduce((a, b) => a + b, 0));
  assert.equal(approvals.proposals.find(p => p.id === "mixed").total, 160);
  assert.ok(approvals.assetSummary && typeof approvals.assetSummary.totalValue === "number");
  assert.ok(approvals.tt38Summary && typeof approvals.tt38Summary.rate === "number");

  // P14: Head semester plan + practice progress
  const groupPlan = await api(head, "plans", "POST", { scope: "group", term: "HK1", practiceTargets: { "hoa-hoc": 12 } }, 201);
  assert.equal(groupPlan.scope, "group");
  assert.equal(groupPlan.term, "HK1");
  await api(head, `plans/${groupPlan.id}/submit`, "POST", {}, 200);
  await api(head, `plans/${groupPlan.id}/decide`, "POST", { approve: true }, 403);
  const approvedPlan = await api(principal, `plans/${groupPlan.id}/decide`, "POST", { approve: true, note: "Đồng ý" }, 200);
  assert.equal(approvedPlan.status, "Đã duyệt");

  // P14: Head maintenance request (allowed for group subject, denied for outside/teacher)
  const chemEq = await api(staff, "inventory/equipment", "POST", { subjectId: "hoa-hoc", name: "Ống nghiệm P14", qtyGood: 5, qtyBroken: 1 }, 201);
  const mathEq = await api(staff, "inventory/equipment", "POST", { subjectId: "toan-hoc", name: "Thước P14", qtyGood: 2 }, 201);
  await api(teacher, "maintenance/request", "POST", { equipmentId: chemEq.id, quantity: 1, note: "Thử" }, 403);
  await api(head, "maintenance/request", "POST", { equipmentId: mathEq.id, quantity: 1, note: "Ngoài tổ" }, 403);
  const mReq = await api(head, "maintenance/request", "POST", { equipmentId: chemEq.id, quantity: 1, kind: "Bảo dưỡng", note: "Bảo dưỡng HK1" }, 201);
  assert.equal(mReq.status, "Đề nghị bảo trì");

  // P14: Aggregate 2 pending proposals of the same group
  await proposals.insert({ id: "agg1", status: "Chờ duyệt", total: 100, items: [{ name: "Cốc đong", subjectId: "hoa-hoc", quantity: 2, estPrice: 50 }] });
  await proposals.insert({ id: "agg2", status: "Chờ duyệt", total: 150, items: [{ name: "Cốc đong", subjectId: "hoa-hoc", quantity: 3, estPrice: 50 }] });
  const agg = await api(head, "head/proposals/aggregate", "POST", { proposalIds: ["agg1", "agg2"] }, 201);
  assert.equal(agg.items[0].quantity, 5);
  assert.equal(agg.total, 250);
  assert.equal((await proposals.get("agg1")).status, "Đã tổng hợp");
  assert.equal((await proposals.get("agg2")).status, "Đã tổng hợp");

  const headOv2 = await api(head, "head/overview");
  assert.ok(headOv2.plans.some(p => p.id === groupPlan.id));
  assert.ok(headOv2.practiceProgress.some(x => x.subjectId === "hoa-hoc" && x.target === 12));
  assert.ok(headOv2.maintenanceRequests.some(m => m.id === mReq.id));

  // Regression 1: Multi-group proposals cannot be aggregated twice by same group; other group can still handle their slice
  const sys = await login("quantri");
  const dualUser = await api(sys, "users", "POST", {
    name: "TT Kiêm BGH", username: "ttbgh", password: "Test@2026",
    roles: ["head", "principal"], group: "Tổ Khoa học tự nhiên",
  }, 201);
  assert.ok(dualUser.id);
  const dual = await login("ttbgh");
  const mathHeadUser = await api(sys, "users", "POST", {
    name: "TT Toán", username: "tttoan", password: "Test@2026",
    roles: ["head", "teacher"], group: "Tổ Toán – Tin",
  }, 201);
  assert.ok(mathHeadUser.id);
  const mathHead = await login("tttoan");
  await proposals.insert({ id: "mixA", status: "Chờ duyệt", total: 130, items: [chemistry, math] });
  await proposals.insert({ id: "mixB", status: "Chờ duyệt", total: 130, items: [chemistry, math] });
  const aggKhtn = await api(head, "head/proposals/aggregate", "POST", { proposalIds: ["mixA", "mixB"] }, 201);
  assert.equal(aggKhtn.items.length, 1);
  // mixA/mixB only retain non-aggregated items so Principal can never double-approve KHTN items
  const mixAAfter = await proposals.get("mixA");
  assert.equal(mixAAfter.status, "Chờ duyệt");
  assert.deepEqual(mixAAfter.items.map(i => i.subjectId), ["toan-hoc"]);
  assert.equal(mixAAfter.total, 100);
  assert.equal(mixAAfter.aggregatedItems.length, 1);
  assert.equal(mixAAfter.aggregatedByGroup["Tổ Khoa học tự nhiên"], aggKhtn.id);
  // Same group cannot aggregate again
  await api(head, "head/proposals/aggregate", "POST", { proposalIds: ["mixA", "mixB"] }, 409);
  // Other group CAN aggregate their remaining slice; then source becomes fully "Đã tổng hợp"
  const aggMath = await api(mathHead, "head/proposals/aggregate", "POST", { proposalIds: ["mixA", "mixB"] }, 201);
  assert.equal(aggMath.items[0].subjectId, "toan-hoc");
  assert.equal((await proposals.get("mixA")).status, "Đã tổng hợp");
  await api(principal, "proposals/mixA/decide", "POST", { approve: true }, 409);

  // Regression 2: Maintenance request requires accept before complete, updates stock once
  await api(staff, `maintenance/${mReq.id}/complete`, "POST", { repaired: 1, disposed: 0, cost: 0 }, 409);
  const eqBeforeAccept = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqBeforeAccept.qtyGood, 5);
  assert.equal(eqBeforeAccept.qtyRepair || 0, 0);
  const acceptedMaint = await api(staff, `maintenance/${mReq.id}/accept`, "POST", { accept: true, source: "good" }, 200);
  assert.equal(acceptedMaint.status, "Đang thực hiện");
  const eqAfterAccept = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqAfterAccept.qtyGood, 4);
  assert.equal(eqAfterAccept.qtyRepair, 1);
  const doneMaint = await api(staff, `maintenance/${mReq.id}/complete`, "POST", { repaired: 1, disposed: 0, cost: 50000, note: "Xong" }, 200);
  assert.equal(doneMaint.status, "Hoàn thành");
  const eqAfterDone = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqAfterDone.qtyGood, 5);
  assert.equal(eqAfterDone.qtyRepair, 0);

  // Regression 3: Dual-role head+principal cannot self-approve own plan
  const selfPlan = await api(dual, "plans", "POST", { scope: "group", term: "HK2", practiceTargets: { "hoa-hoc": 8 } }, 201);
  await api(dual, `plans/${selfPlan.id}/submit`, "POST", {}, 200);
  await api(dual, `plans/${selfPlan.id}/decide`, "POST", { approve: true }, 403);
  const otherPrincipalApproved = await api(principal, `plans/${selfPlan.id}/decide`, "POST", { approve: true }, 200);
  assert.equal(otherPrincipalApproved.status, "Đã duyệt");

  // P15 + Regression 4: Audit approval center, 2-phase resubmit validation, uncounted rows, lossReportId sync, no double-apply
  const chemEq2 = await api(staff, "inventory/equipment", "POST", { subjectId: "hoa-hoc", name: "Bình tam giác P15", qtyGood: 3, qtyBroken: 0 }, 201);
  const chemEq3 = await api(staff, "inventory/equipment", "POST", { subjectId: "hoa-hoc", name: "Đèn cồn chưa đếm P15", qtyGood: 7, qtyBroken: 0 }, 201);
  const audit = await api(staff, "audits", "POST", { subjectId: "hoa-hoc", title: "Kiểm kê P15" }, 201);
  await api(staff, `audits/${audit.id}`, "PATCH", {
    items: [
      { equipmentId: chemEq.id, countGood: 5, countBroken: 1, note: "Khớp sổ" },
      { equipmentId: chemEq2.id, countGood: 3, countBroken: 0, note: "Khớp sổ" },
    ],
  }, 200);
  await api(staff, `audits/${audit.id}/finish`, "POST", {}, 200);
  const ovWithAudit = await api(principal, "principal/overview");
  assert.ok(ovWithAudit.approvalCounts.audits >= 1);
  assert.ok(ovWithAudit.audits.some(a => a.id === audit.id));
  await api(staff, `audits/${audit.id}/decide`, "POST", { approve: true }, 403);
  const recheck = await api(principal, `audits/${audit.id}/decide`, "POST", { approve: false, note: "Kiểm lại số ống nghiệm" }, 200);
  assert.equal(recheck.approvalStatus, "Yêu cầu đối soát");
  // Cannot immediately approve again without resubmission
  await api(principal, `audits/${audit.id}/decide`, "POST", { approve: true }, 409);

  // Atomic check: invalid row 2 MUST NOT mutate row 1 stock even when called twice
  const badPayload = {
    note: "Thử sai dòng 2",
    items: [
      { equipmentId: chemEq.id, countGood: 4, countBroken: 1, note: "Thiếu 1" },
      { equipmentId: chemEq2.id, countGood: -5, countBroken: 0, note: "Sai âm" },
    ],
  };
  await api(staff, `audits/${audit.id}/resubmit`, "POST", badPayload, 400);
  await api(staff, `audits/${audit.id}/resubmit`, "POST", badPayload, 400);
  const eqUnchanged = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqUnchanged.qtyGood, 5);
  assert.equal(eqUnchanged.qtyLostPending || 0, 0);

  // Full UI-style payload including uncounted row (countGood: null) MUST succeed with 200 and keep uncounted stock intact
  await api(principal, `audits/${audit.id}/resubmit`, "POST", { note: "Thử" }, 403);
  const fullItems = recheck.items.map(i =>
    i.equipmentId === chemEq.id
      ? { equipmentId: i.equipmentId, countGood: 4, countBroken: 1, note: "Thiếu 1 so với sổ" }
      : { equipmentId: i.equipmentId, countGood: i.countGood, countBroken: i.countBroken, note: i.note || "" }
  );
  const resub = await api(staff, `audits/${audit.id}/resubmit`, "POST", {
    note: "Đã đối soát lại thực tế thiếu 1 ống nghiệm",
    items: fullItems,
  }, 200);
  assert.equal(resub.approvalStatus, "Chờ duyệt");
  assert.equal(resub.summary.missing, 1);
  assert.equal(resub.items.find(i => i.equipmentId === chemEq3.id).countGood, null);
  const eq3Unchanged = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq3.id);
  assert.equal(eq3Unchanged.qtyGood, 7);
  assert.equal(eq3Unchanged.qtyLostPending || 0, 0);
  assert.equal(resub.recheckHistory.length, 1);
  assert.equal(resub.recheckHistory[0].adjustments.length, 1);
  const rowMissing = resub.items.find(i => i.equipmentId === chemEq.id);
  assert.ok(rowMissing.lossReportId, "Recheck creating shortage must create linked lossReportId");
  const createdLoss = await db.collection("lossreports").get(rowMissing.lossReportId);
  assert.equal(createdLoss.status, "Chờ xác nhận");
  assert.equal(createdLoss.quantity, 1);
  const eqAfterRecheck = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqAfterRecheck.qtyGood, 4);
  assert.equal(eqAfterRecheck.qtyBroken, 1);
  assert.equal(eqAfterRecheck.qtyLostPending, 1);

  // Recheck back from missing 1 -> match (5 good): closes linked loss report & zeroes qtyLostPending
  await api(principal, `audits/${audit.id}/decide`, "POST", { approve: false, note: "Kiểm lại lần 2" }, 200);
  const resubFound = await api(staff, `audits/${audit.id}/resubmit`, "POST", {
    note: "Đã tìm thấy ống nghiệm còn lại",
    items: [{ equipmentId: chemEq.id, countGood: 5, countBroken: 1, note: "Đủ" }],
  }, 200);
  assert.equal(resubFound.summary.missing, 0);
  assert.equal(resubFound.items.find(i => i.equipmentId === chemEq.id).lossReportId, null);
  const closedLoss = await db.collection("lossreports").get(rowMissing.lossReportId);
  assert.equal(closedLoss.status, "Không mất (đã tìm thấy)");
  const eqAfterFound = (await api(staff, "inventory/equipment")).find(x => x.id === chemEq.id);
  assert.equal(eqAfterFound.qtyGood, 5);
  assert.equal(eqAfterFound.qtyLostPending, 0);

  const ovResub = await api(principal, "principal/overview");
  assert.ok(ovResub.audits.some(a => a.id === audit.id));
  const decidedAudit = await api(principal, `audits/${audit.id}/decide`, "POST", { approve: true, note: "Đã xác nhận" }, 200);
  assert.equal(decidedAudit.approvalStatus, "Đã duyệt");
  const ovAfterAudit = await api(principal, "principal/overview");
  assert.ok(!ovAfterAudit.audits.some(a => a.id === audit.id));

  console.log("PASS role-overviews");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("role-overviews-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
