import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "p18-reports-"));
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
  const login = (u) => api("", "auth/login", "POST", { username: u, password: "Test@2026" });
  const staff = await login("nhanvientb");
  const principal = await login("hieutruong");
  const teacher = await login("giaovien");

  const eq = await api(staff, "inventory/equipment", "POST", { name: "Cân P18", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 10 }, 201);
  // Pick a future date within current month/next week so validation passes
  const d = new Date(Date.now() + 3 * 864e5);
  const dd = String(d.getDate()).padStart(2, "0"), mm = String(d.getMonth() + 1).padStart(2, "0"), yyyy = d.getFullYear();
  const vnDate = `${dd}/${mm}/${yyyy}`;

  // Record 1: Đã duyệt (toPrepare)
  const r1 = await api(teacher, "records", "POST", {
    teacherName: "Giáo viên P18", subjectId: "hoa-hoc", subjectName: "Hóa học", className: "8A1", borrowDate: vnDate, returnDate: vnDate,
    period: "Tiết 1", periods: ["Tiết 1"], usageType: "Thực hành", equipment: eq.name, quantity: 1, items: [{ equipmentId: eq.id, quantity: 1 }],
  }, 201);
  await api(staff, `records/${r1.id}/status`, "PATCH", { status: "Đã duyệt" });

  // Record 2: Sẵn sàng (readyToHandover)
  const r2 = await api(teacher, "records", "POST", {
    teacherName: "Giáo viên P18", subjectId: "hoa-hoc", subjectName: "Hóa học", className: "8A2", borrowDate: vnDate, returnDate: vnDate,
    period: "Tiết 2", periods: ["Tiết 2"], usageType: "Biểu diễn", equipment: eq.name, quantity: 1, items: [{ equipmentId: eq.id, quantity: 1 }],
  }, 201);
  await api(staff, `records/${r2.id}/status`, "PATCH", { status: "Đã duyệt" });
  await api(staff, `records/${r2.id}/status`, "PATCH", { status: "Sẵn sàng" });

  const from = `01/${mm}/${yyyy}`, to = `28/${mm}/${yyyy}`;
  const rep = await api(staff, `reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.equal(rep.summary.approved, 1, "Expected 1 approved record");
  assert.equal(rep.summary.ready, 1, "Expected 1 ready record");
  assert(Array.isArray(rep.byGroup) && rep.byGroup.length > 0, "Expected byGroup in report");
  const khtn = rep.byGroup.find((g) => g.group.includes("tự nhiên") || g.records >= 2);
  assert(khtn && khtn.records === 2 && khtn.practice === 1 && khtn.demo === 1 && khtn.teachers === 1, `Unexpected byGroup row: ${JSON.stringify(khtn)}`);

  const pOverview = await api(principal, "principal/overview");
  assert(Array.isArray(pOverview.byGroup) && pOverview.byGroup.length > 0, "Expected byGroup in principal overview");
  const pKhtn = pOverview.byGroup.find((g) => g.group === khtn.group);
  assert(pKhtn && pKhtn.records === 2 && pKhtn.practice === 1 && pKhtn.teachers === 1);

  const sOverview = await api(staff, "staff/overview");
  assert.equal(sOverview.toPrepare.length, 1, "Expected 1 toPrepare in staff overview");
  assert.equal(sOverview.readyToHandover.length, 1, "Expected 1 readyToHandover in staff overview");

  console.log("PASS p18-reports-stats");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("p18-reports-")) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}
