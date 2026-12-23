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
  console.log("PASS role-overviews");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("role-overviews-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
