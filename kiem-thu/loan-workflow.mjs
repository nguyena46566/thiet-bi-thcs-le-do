import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "loan-workflow-"));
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
  const make = (id, needsSpecialApproval = false) => db.records.create({
    id, status: "Chờ duyệt", subjectId: "hoa-hoc", equipment: "Thiết bị thử",
    borrowDate: "01/01/2090", returnDate: "01/01/2090", needsSpecialApproval,
  });
  const move = (who, id, status, expected = 200, extra = {}) =>
    api(who, `records/${id}/status`, "PATCH", { status, ...extra }, expected);
  await make("normal");
  await move(teacher, "normal", "Đã duyệt", 403);
  await move(principal, "normal", "Đã duyệt", 403);
  await move(staff, "normal", "Mượn", 409);
  const approved = await move(staff, "normal", "Đã duyệt");
  assert.ok(approved.approvedAt);
  assert.equal(approved.handedOverAt, undefined);
  assert.ok((await db.records.findActive()).some(r => r.id === "normal"));
  const ready = await move(staff, "normal", "Sẵn sàng");
  assert.ok(ready.readyAt);
  assert.ok((await db.records.findActive()).some(r => r.id === "normal"));
  await move(principal, "normal", "Mượn", 403);
  const delivered = await move(staff, "normal", "Mượn");
  assert.ok(delivered.handedOverAt);
  assert.equal(delivered.approvedAt, approved.approvedAt);
  await move(staff, "normal", "Mượn", 409);
  await make("special", true);
  await move(staff, "special", "Đã duyệt", 403);
  await move(principal, "special", "Đã duyệt", 409);
  const special = await move(principal, "special", "Đã duyệt", 200, { specialApprovalNote: "Kiểm thử" });
  assert.equal(special.specialApproval.note, "Kiểm thử");
  console.log("PASS loan-workflow");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("loan-workflow-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
