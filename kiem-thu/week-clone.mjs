import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "node:url"
import { once } from "node:events"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const cwd = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "role-scope-"))
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, NODE_ENV: "test", TEST_ACCOUNTS: "1" }
let server
try {
  for (const f of fs.readdirSync(root)) {
    if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
      fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true })
  }
  process.chdir(temp)
  const load = name => import(pathToFileURL(path.join(temp, name + ".js")))
  // Chỉ chỉnh cổng nghe và hẹn giờ trong bản sao tạm.
  const entry = path.join(temp, "server.js")
  const source = fs.readFileSync(entry, "utf8")
  assert(source.includes("app.listen(PORT,"))
  fs.writeFileSync(entry, source.replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"))
  server = (await load("server")).listener
  if (!server.listening) await once(server, "listening")
  const base = "http://127.0.0.1:" + server.address().port + "/api/"
  for (let i = 0; i < 100; i++) {
    const res = await fetch(base + "auth/me")
    await res.text()
    if (res.ok) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const { TEST_PASSWORD } = await load("users")
  async function api(cookie, route, method = "GET", body, expected = 200) {
    const res = await fetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    const data = await res.json()
    assert.equal(res.status, expected, route + " " + (data.error || res.status))
    return route === "auth/login" ? res.headers.get("set-cookie").split(";")[0] : data
  }
  const login = (username, password = TEST_PASSWORD) => api("", "auth/login", "POST", { username, password })
  const teacher = await login("giaovien")
  const staff = await login("nhanvientb")
  const principal = await login("hieutruong")
  const { default: db } = await load("database")
  const { todayVN, formatDate, hoursUntilBorrow } = await load("equipment")
  const { listInventory, equipmentCol, refreshCache } = await load("inventory")
  const date = n => formatDate(new Date(todayVN().getTime() + n * 86400000))
  const [eq, chemical] = (await listInventory()).filter(e => e.qtyGood >= 2 && e.qtyGood < 100 && e.kind === "Thiết bị")
  const row = (e, quantity = 1) => ({ equipmentId: e.id, quantity })
  const fromWeekStart = date(7), toWeekStart = date(14)
  const plan = { fromWeekStart, toWeekStart }
  const clone = (options = {}, status = 200, who = teacher) =>
    api(who, "records/clone-week", "POST", { ...plan, ...options }, status)
  const booking = (day, periods, items = [row(eq)]) => ({
    subjectId: eq.subjectId, equipment: eq.name, teacherName: "Test", className: "7A1",
    borrowDate: date(day), returnDate: date(day), periods, items,
  })
  const book = data => api(teacher, "records", "POST", data, 201)
  const approve = (id, who = staff, extra = {}, status = 200) =>
    api(who, "records/" + id + "/status", "PATCH", { status: "Đã duyệt", ...extra }, status)
  await clone({}, 401, "")
  await clone({ toWeekStart: "31/02/2026" }, 400)
  await clone({ dryRun: "false" }, 400)
  await clone({ skipIds: "x" }, 400)
  const first = await book(booking(7, ["S1"]))
  const approved = await approve(first.id)
  assert(approved.approvedBy && approved.approvedById && approved.approvedAt)
  const blocked = await book(booking(7, ["S2", "S3"]))
  await book(booking(14, ["S3"], [row(eq, eq.qtyGood)]))
  const skipped = await book(booking(13, ["C1"]))
  const refused = await book(booking(9, ["S1"]))
  await api(staff, "records/" + refused.id + "/status", "PATCH", { status: "Từ chối" })
  await api(staff, "records", "POST", booking(8, ["C3"]), 201)
  const expiring = await book(booking(10, ["S4"], [row(chemical)]))
  await equipmentCol().update(chemical.id, { kind: "Hóa chất", expiry: date(12) })
  await refreshCache()
  const count = async () => (await db.records.findAll()).length
  const before = await count()
  const preview = await clone()
  assert.equal(await count(), before)
  assert.deepEqual(preview.ready.map(r => r.sourceId).sort(), [first.id, skipped.id].sort())
  assert.equal(preview.ready.find(r => r.sourceId === skipped.id).borrowDate, date(20))
  assert.equal(preview.conflicts.length, 2)
  assert.deepEqual(preview.conflicts.find(r => r.sourceId === blocked.id).conflicts.map(c => c.slot), ["S3"])
  assert.match(preview.conflicts.find(r => r.sourceId === expiring.id).reason, /hết hạn/)
  const create = () => clone({ dryRun: false, skipIds: [skipped.id] })
  const runs = await Promise.all([create(), create()])
  const created = runs.flatMap(r => r.ready)
  assert.equal(created.length, 1)
  assert.equal(created[0].borrowDate, date(14))
  assert.equal(created[0].status, "Chờ duyệt")
  assert(!created[0].approvedById && !created[0].returnReport)
  assert.equal(await count(), before + 1)

  const multi = await book({ ...booking(28, ["C1"]), returnDate: date(29) })
  await book(booking(35, ["S1"], [row(eq, eq.qtyGood)]))
  const pair = { fromWeekStart: date(28), toWeekStart: date(35) }
  const overnight = await clone(pair)
  assert.equal(overnight.ready[0].sourceId, multi.id)
  assert.equal(overnight.ready[0].returnDate, date(36))
  await book(booking(35, ["C2"], [row(eq, eq.qtyGood)]))
  const rechecked = await clone({ ...pair, dryRun: false })
  assert.equal(rechecked.ready.length, 0)
  assert.equal(rechecked.conflicts[0].conflicts[0].slot, "C2")

  // Hai phiếu nguồn cùng tiết vẫn đủ, nhưng tuần mới chỉ còn một chiếc.
  const pair1 = await book(booking(42, ["S2"]))
  const pair2 = await book(booking(42, ["S2"]))
  await book(booking(49, ["S2"], [row(eq, eq.qtyGood - 1)]))
  const batch = await clone({ fromWeekStart: date(42), toWeekStart: date(49) })
  assert.equal(batch.ready.length, 1)
  assert.equal(batch.conflicts.length, 1)
  assert.deepEqual([batch.ready[0].sourceId, batch.conflicts[0].sourceId].sort(), [pair1.id, pair2.id].sort())

  const urgentDay = hoursUntilBorrow(date(0), ["C5"]) > 0 ? 0 : 1
  const urgentSlot = urgentDay ? "S1" : "C5"
  const urgent = booking(urgentDay, [urgentSlot])
  await api(teacher, "records", "POST", urgent, 400)
  const fast = await book({ ...urgent, urgentReason: "Đổi tiết" })
  assert.equal(fast.urgentReason, "Đổi tiết")
  assert(fast.needsSpecialApproval)
  await approve(fast.id, principal, {}, 409)
  const signed = await approve(fast.id, principal, { specialApprovalNote: "Đồng ý" })
  assert.equal(signed.approvedById, (await api(principal, "auth/me")).user.id)
  const old = { ...booking(urgentDay - 7, [urgentSlot]), id: randomUUID(), status: "Trả", userId: first.userId, createdAt: new Date().toISOString() }
  await db.records.create(old)
  const short = await clone({ fromWeekStart: old.borrowDate, toWeekStart: date(urgentDay), dryRun: true })
  assert.match(short.conflicts.find(c => c.sourceId === old.id).reason, /24 giờ/)
  console.log("PASS week-clone: scope, preview, slots, expiry, skip, duplicate submission, urgent reason and approval")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
