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

  // P13: Teacher edit pending slip, teacher confirm receipt, extension request + staff approval, early return, post-use rating
  const testDevice = await api(staff, "inventory/equipment", "POST", {
    name: "Ampe kế hồi quy sự cố", subjectId: "vat-li", quantity: 1, qtyGood: 2,
  }, 201);
  // Cùng một lịch phải cho cùng kết quả dù phiếu nhiều ngày được gửi trước hay sau.
  const booking = (start, end, periods, status) => api(teacher, "records", "POST", {
    subjectId: "vat-li", teacherName: "GV Kiểm thử", className: "8/2", equipment: "Ampe kế",
    items: [{ equipmentId: testDevice.id, quantity: 2 }], borrowDate: start, returnDate: end, periods,
  }, status);
  for (const [month, multiFirst] of [["03", true], ["04", false]]) {
    const first = "01/" + month + "/2090", last = "03/" + month + "/2090";
    const multi = () => booking(first, last, ["S3", "C2"], 201);
    if (multiFirst) await multi();
    await booking(first, first, ["S2"], 201);
    await booking(last, last, ["C3"], 201);
    if (!multiFirst) await multi();
    await booking(first, first, ["S3"], 409);
    await booking("02/" + month + "/2090", "02/" + month + "/2090", ["C5"], 409);
    await booking(last, last, ["C2"], 409);
  }
  const tSlip = await api(teacher, "records", "POST", {
    subjectId: "vat-li", teacherName: "GV Kiểm thử", className: "8/2",
    equipment: "Ampe kế", items: [{ equipmentId: testDevice.id, quantity: 1 }], borrowDate: "12/01/2090", returnDate: "12/01/2090", periods: ["S2"],
  }, 201);
  for (const search of ["gv kiem thu", "ampe ke", tSlip.code.toLowerCase()]) {
    const found = await api(staff, "records?" + new URLSearchParams({ search, status: "Chờ duyệt", subjectId: "vat-li" }));
    assert(found.some(r => r.id === tSlip.id), search);
  }
  assert.deepEqual(await api(staff, "records?search=" + encodeURIComponent(tSlip.code) + "&status=" + encodeURIComponent("Trả")), []);
  // Edit pending slip by owner works; by other user fails
  await api(staff, `records/${tSlip.id}`, "PATCH", { className: "8/3" }, 403);
  const edited = await api(teacher, `records/${tSlip.id}`, "PATCH", { className: "8/3", notes: "Đổi lớp" }, 200);
  assert.equal(edited.className, "8/3");
  assert.equal(edited.notes, "Đổi lớp");
  assert.equal(edited.status, "Chờ duyệt");

  // Approve -> Ready -> Teacher confirms receipt -> Mượn
  await move(staff, tSlip.id, "Đã duyệt");
  // Cannot edit once approved
  await api(teacher, `records/${tSlip.id}`, "PATCH", { className: "8/4" }, 409);
  await move(staff, tSlip.id, "Sẵn sàng");
  // Non-owner cannot confirm receipt
  await api(staff, `records/${tSlip.id}/confirm-receipt`, "POST", {}, 403);
  const received = await api(teacher, `records/${tSlip.id}/confirm-receipt`, "POST", {}, 200);
  assert.equal(received.status, "Mượn");
  assert.ok(received.receivedAt);
  assert.equal(received.handoverMode, "teacher_confirmed");

  const issuePath = `inventory/equipment/${testDevice.id}/issues`;
  const issueData = { recordId: tSlip.id, kind: "Mất", quantity: 1, note: "Mẫu kiểm tra báo mất" };
  await api(staff, issuePath, "POST", issueData, 404);
  await api(teacher, issuePath, "POST", { ...issueData, quantity: 2 }, 400);
  const issue = await api(teacher, issuePath, "POST", issueData, 201);
  assert.equal(issue.recordId, tSlip.id);
  assert.equal(issue.kind, "Mất");
  await api(teacher, issuePath, "POST", issueData, 409);
  await api(staff, `issues/${issue.id}/resolve`, "POST", { accept: true }, 200);
  const stock = (await api(staff, "inventory/equipment")).find(x => x.id === testDevice.id);
  assert.equal(stock.qtyGood, 2);
  assert.equal(stock.qtyBroken, 0);
  assert.equal(stock.qtyLostPending ?? 0, 0);

  // Extension request -> Staff approves
  const extReq = await api(teacher, `records/${tSlip.id}/extend`, "POST", { newReturnDate: "14/01/2090", reason: "Chưa dạy xong tiết thực hành" }, 200);
  assert.equal(extReq.extensionRequest.status, "Chờ duyệt");
  await api(principal, `records/${tSlip.id}/extend/decide`, "POST", { approve: true }, 403);
  const extApproved = await api(staff, `records/${tSlip.id}/extend/decide`, "POST", { approve: true }, 200);
  assert.equal(extApproved.returnDate, "14/01/2090");
  assert.equal(extApproved.extensionRequest.status, "Đã duyệt");

  // Early return notice
  const early = await api(teacher, `records/${tSlip.id}/early-return`, "POST", { note: "Trả cuối buổi sáng" }, 200);
  assert.ok(early.earlyReturn?.requestedAt);

  // Return -> Teacher post-use rating
  await move(staff, tSlip.id, "Trả");
  const rated = await api(teacher, `records/${tSlip.id}/feedback`, "POST", { condition: "Cần kiểm tra", note: "Kim hơi lệch nhẹ" }, 200);
  assert.equal(rated.postUseFeedback.condition, "Cần kiểm tra");

  console.log("PASS loan-workflow");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("loan-workflow-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
