import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "proposal-receipt-"));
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


  const device = await api(staff, "inventory/equipment", "POST", { name: "Dụng cụ P16", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 0 }, 201);
  const other = await api(staff, "inventory/equipment", "POST", { name: "Dụng cụ khác", subjectId: "hoa-hoc", kind: "Thiết bị", qtyGood: 0 }, 201);
  const proposal = await api(staff, "proposals", "POST", { items: [
    { name: device.name, subjectId: "hoa-hoc", equipmentId: device.id, quantity: 2, estPrice: 50 },
    { name: other.name, subjectId: "hoa-hoc", quantity: 1, estPrice: 10 }
  ] }, 201);
  const receipt = { date: "23/12/2026", proposalId: proposal.id, items: [
    { proposalItemIndex: 0, equipmentId: device.id, quantity: 2, unitPrice: 60 },
    { proposalItemIndex: 1, equipmentId: other.id, quantity: 1, unitPrice: 10 }
  ] };
  const post = (body, status = 201, who = staff) => api(who, "inventory/purchases", "POST", body, status);
  await post(receipt, 409);
  await api(principal, "proposals/" + proposal.id + "/decide", "POST", { approve: true });
  await post(receipt, 409);
  await api(staff, "proposals/" + proposal.id + "/purchased", "POST", {});
  await post(receipt, 403, principal);
  await post(receipt, 403, teacher);
  await post({ ...receipt, items: [receipt.items[0]] }, 400);
  await post({ ...receipt, items: [{ ...receipt.items[0], equipmentId: other.id }, receipt.items[1]] }, 400);
  await post({ ...receipt, items: [{ ...receipt.items[0], quantity: 3 }, receipt.items[1]] }, 400);
  const stock = async () => (await api(staff, "inventory/equipment")).find(x => x.id === device.id).qtyGood;
  assert.equal(await stock(), 0);
  const responses = await Promise.all([1, 2].map(() => realFetch(base + "inventory/purchases", {
    method: "POST", headers: {cookie:staff, "Content-Type":"application/json"}, body:JSON.stringify(receipt)
  })));
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const saved = await responses.find(r => r.status === 201).json();
  await responses.find(r => r.status === 409).text();
  assert.equal(saved.proposalId, proposal.id);
  assert.equal(saved.total, 130);
  assert.equal(await stock(), 2);
  const list = await api(staff, "proposals");
  assert.equal(list.proposals.find(p => p.id === proposal.id).purchaseId, saved.id);
  assert.equal((await api(staff, "inventory/purchases")).filter(p => p.proposalId === proposal.id).length, 1);
  await post({ date: receipt.date, items: [{ equipmentId: device.id, quantity: 1 }] });
  assert.equal(await stock(), 3);
  console.log("PASS proposal-receipt");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("proposal-receipt-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
