import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "notification-scope-"));
process.env = {
  TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off",
};
let server;
try {
  for (const f of fs.readdirSync(root)) {
    if (f.endsWith(".js") || ["package.json", "catalog"].includes(f))
      fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
  }
  fs.symlinkSync(path.join(root, "node_modules"), path.join(temp, "node_modules"), "junction");
  const entry = path.join(temp, "server.js");
  fs.writeFileSync(entry, fs.readFileSync(entry, "utf8")
    .replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"));
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  for (let i = 0; i < 100; i++) {
    const r = await fetch(base + "auth/me"); await r.text();
    if (r.ok) break;
    await new Promise(r => setTimeout(r, 100));
  }
  async function api(cookie, route, method = "GET", body, status = 200) {
    const r = await fetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json();
    assert.equal(r.status, status, route + ": " + JSON.stringify(data));
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }
  const login = u => api("", "auth/login", "POST", { username: u, password: "Test@2026" });
  const [staff, principal, head, teacher, admin] = await Promise.all(
    ["nhanvientb", "hieutruong", "totruong", "giaovien", "quantri"].map(login));
  const { createNotification } = await import(pathToFileURL(path.join(temp, "notifications.js")).href);
  const make = (event, extra = {}) => createNotification({ event, type: "system", title: event, message: "test", ...extra });
  const procurement = await make("procurement.request", { recipientGroups: ["Tổ Khoa học tự nhiên"] });
  const loss = await make("loss.report");
  const chemical = await make("chemical.request");
  const account = await make("account.request");
  const list = cookie => api(cookie, "notifications?limit=200");
  const ids = async cookie => (await list(cookie)).map(n => n.id);
  assert((await ids(staff)).includes(chemical.id));
  assert(!(await ids(staff)).includes(loss.id));
  assert((await ids(principal)).includes(loss.id));
  assert(!(await ids(principal)).includes(chemical.id));
  assert((await ids(head)).includes(procurement.id));
  assert(!(await ids(teacher)).includes(procurement.id));
  assert((await ids(admin)).includes(account.id));
  assert(!(await ids(staff)).includes(account.id));
  await api(staff, "notifications/" + loss.id + "/read", "PATCH", undefined, 404);
  await api(staff, "notifications/" + procurement.id + "/read", "PATCH");
  assert((await list(staff)).find(n => n.id === procurement.id).read);
  assert(!(await list(principal)).find(n => n.id === procurement.id).read);
  await api(head, "notifications/mark-all-read", "POST");
  assert((await list(head)).every(n => n.read));
  assert(!(await list(principal)).find(n => n.id === procurement.id).read);
  assert.equal((await list(staff)).find(n => n.id === chemical.id).category, "chemical");
  const eq = await api(staff, "inventory/equipment", "POST",
    { name: "Thiết bị kiểm kê thử", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 4 }, 201);
  const audit = await api(staff, "audits", "POST", { equipmentIds: [eq.id] }, 201);
  await api(staff, "audits/" + audit.id, "PATCH", { items: [{ equipmentId: eq.id, countGood: 4, countBroken: 0 }] });
  await api(staff, "audits/" + audit.id + "/finish", "POST", {});
  assert((await list(principal)).some(n => n.event === "audit.finished" && n.category === "audit"));
  assert(!(await list(staff)).some(n => n.event === "audit.finished"));
  const { setPrincipalActive } = await import(pathToFileURL(path.join(temp, "auth.js")).href);
  setPrincipalActive(false);
  assert((await ids(staff)).includes(loss.id));
  assert((await list(staff)).some(n => n.event === "audit.finished"));
  assert(!(await ids(teacher)).includes(loss.id));
  console.log("PASS notification-scope");
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const p = path.resolve(temp);
  if (path.dirname(p) === path.resolve(os.tmpdir()) && path.basename(p).startsWith("notification-scope-"))
    fs.rmSync(p, { recursive: true, force: true });
}
