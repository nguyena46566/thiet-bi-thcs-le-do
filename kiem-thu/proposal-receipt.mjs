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
  // P16: Duplicate warning (including when one proposal omits equipmentId) + staff stock check + privacy for teachers
  const dupProposal = await api(teacher, "proposals", "POST", { items: [
    { name: device.name, subjectId: "hoa-hoc", quantity: 1, estPrice: 50 }
  ] }, 201);
  await api(principal, `proposals/${proposal.id}/staff-check`, "POST", { note: "Thử" }, 403);
  await api(teacher, `proposals/${proposal.id}/staff-check`, "POST", { note: "Thử" }, 403);
  const checked = await api(staff, `proposals/${proposal.id}/staff-check`, "POST", { note: "Đã đối chiếu tồn kho và báo giá" }, 200);
  assert.equal(checked.staffCheck.note, "Đã đối chiếu tồn kho và báo giá");
  assert.equal(checked.staffCheck.stockSnapshot[0].qtyGood, 0);
  assert.ok(checked.duplicateWarnings.some(w => w.equipmentId === device.id && w.matches.some(m => m.id === dupProposal.id)));
  const beforeList = await api(principal, "proposals");
  assert.ok(beforeList.proposals.find(p => p.id === proposal.id).duplicateWarnings.length >= 1);
  // Teacher API MUST NOT leak other users' names/proposal IDs in duplicateWarnings
  const teacherList = await api(teacher, "proposals?mine=1");
  const myDup = teacherList.proposals.find(p => p.id === dupProposal.id);
  assert.deepEqual(myDup.duplicateWarnings, []);
  if (myDup.staffCheck) assert.deepEqual(myDup.staffCheck.duplicateWarnings, []);
  // Head overview and review API MUST NOT leak staffCheck.duplicateWarnings
  const head = await login("totruong");
  const headOv = await api(head, "head/overview");
  const headProp = headOv.proposals.find(p => p.id === proposal.id);
  assert.deepEqual(headProp.duplicateWarnings, []);
  assert.deepEqual(headProp.staffCheck.duplicateWarnings, []);
  const reviewedProp = await api(head, `proposals/${proposal.id}/review`, "POST", { opinion: "Đồng ý", note: "Đúng nhu cầu tổ" }, 200);
  assert.deepEqual(reviewedProp.duplicateWarnings, []);
  assert.deepEqual(reviewedProp.staffCheck.duplicateWarnings, []);

  // Multi-group proposal: KHTN head MUST NOT see Toán equipment/stock in staffCheck.stockSnapshot
  const mathDevice = await api(staff, "inventory/equipment", "POST", { name: "Compa Toán bí mật", subjectId: "toan-hoc", kind: "Thiết bị", qtyGood: 9 }, 201);
  const mixedProp = await api(staff, "proposals", "POST", { items: [
    { name: device.name, subjectId: "hoa-hoc", equipmentId: device.id, quantity: 1, estPrice: 50 },
    { name: mathDevice.name, subjectId: "toan-hoc", equipmentId: mathDevice.id, quantity: 2, estPrice: 30 },
  ] }, 201);
  await api(staff, `proposals/${mixedProp.id}/staff-check`, "POST", { note: "Đối chiếu hỗn hợp" }, 200);
  const headOvMixed = await api(head, "head/overview");
  const headMixed = headOvMixed.proposals.find(p => p.id === mixedProp.id);
  assert.equal(headMixed.staffCheck.stockSnapshot.length, 1);
  assert.equal(headMixed.staffCheck.stockSnapshot[0].equipmentId, device.id);
  const headMixedReview = await api(head, `proposals/${mixedProp.id}/review`, "POST", { opinion: "Đồng ý", note: "Phần KHTN OK" }, 200);
  assert.equal(headMixedReview.staffCheck.stockSnapshot.length, 1);
  assert.equal(headMixedReview.staffCheck.stockSnapshot[0].equipmentId, device.id);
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
