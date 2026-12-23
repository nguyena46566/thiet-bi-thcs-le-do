import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "node:url"
import { once } from "node:events"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const cwd = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-loss-quality-"))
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
  const { todayVN, formatDate } = await load("equipment")
  const inv = "inventory/equipment"
  const eq = await api(staff, inv, "POST", {
    name: "Bộ kiểm định", subjectId: "toan-hoc", qtyGood: 10, qtyBroken: 1, qtyRepair: 2
  }, 201)
  const equipmentId = eq.id
  const stock = async (good, broken, pending) => {
    const e = (await api(staff, inv)).find(row => row.id === equipmentId)
    assert.deepEqual([e.qtyGood, e.qtyBroken, e.qtyLostPending || 0, e.qtyRepair, e.qtyLost], [good, broken, pending, 2, 0])
  }
  const audit = await api(staff, "audits", "POST", { equipmentIds: [equipmentId] }, 201)
  const route = "audits/" + audit.id
  assert.equal(audit.items[0].sysRepair, 2)
  await api(staff, route, "PATCH", { items: [{ equipmentId, countGood: 7, countBroken: 1 }] })
  const finished = await api(staff, route + "/finish", "POST", {})
  assert.equal(finished.summary.missing, 3)
  assert.equal((await api(staff, route)).items[0].sysRepair, 2)
  const reports = db.collection("lossreports")
  const lossId = finished.items[0].lossReportId
  const reject = (id, body, expected = 200, who = principal) =>
    api(who, "loss-reports/" + id + "/reject", "POST", body, expected)
  await reject(lossId, {}, 403, teacher)
  for (const [foundGood, foundBroken] of [[-1,4], [1.5,1.5], ["2",1], [null,3], [true,2],
    [0,0], [1,1], [3,1], [undefined,3], [3,undefined]]) {
    await reject(lossId, { foundGood, foundBroken }, 400)
  }
  assert.equal((await reports.get(lossId)).status, "Chờ xác nhận")
  await stock(7, 1, 3)
  const decision = await reject(lossId, { foundGood: 1, foundBroken: 2, note: "Đã kiểm tra" })
  await reject(lossId, {}, 409)
  await stock(8, 3, 0)
  const saved = await reports.get(lossId)
  assert.deepEqual([saved.foundGood, saved.foundBroken, saved.decisionNote], [1, 2, "Đã kiểm tra"])
  const logs = (await api(staff, inv + "/" + equipmentId + "/history")).changes.filter(c => c.refId === lossId)
  assert.equal(logs.length, 1)
  assert.ok(decision.byId)
  assert.equal(logs[0].byId, decision.byId)
  assert.equal(logs[0].by, decision.decidedBy)
  assert.deepEqual(logs[0].diff, { qtyLostPending: -3, qtyGood: 1, qtyBroken: 2 })

  const date = formatDate(new Date(todayVN().getTime() + 7 * 86400000))
  for (const legacy of [false, true]) {
    const loan = await api(teacher, "records", "POST", {
      subjectId: eq.subjectId, equipment: eq.name, teacherName: "Test", className: "6A1",
      periods: [legacy ? "S2" : "S1"], borrowDate: date, returnDate: date, items: [{ equipmentId, quantity: 2 }]
    }, 201)
    const path = "records/" + loan.id + "/status"
    await api(staff, path, "PATCH", { status: "Đã duyệt" })
  await api(staff, path, "PATCH", { status: "Sẵn sàng" })
  await api(staff, path, "PATCH", { status: "Mượn" })
    const returned = await api(staff, path, "PATCH", {
      status: "Trả", returnReport: { items: [{ equipmentId, lost: 2 }] }
    })
    const lr = await reject(returned.returnReport.lossReportIds[0], legacy ? { note: "Đủ" } : { foundGood: 0, foundBroken: 2 })
    const rep = (await db.records.findById(loan.id)).returnReport
    for (const row of [lr, rep.items[0]]) {
      assert.deepEqual([row.foundGood, row.foundBroken], legacy ? [2, 0] : [0, 2])
    }
    assert.equal(rep.items[0].lostStatus, "Đã tìm thấy")
    assert.equal(rep.pointsDeducted, 0)
    await stock(6, 5, 0)
  }
  const oldId = randomUUID()
  await db.collection("audits").insert({ id: oldId, status: "Hoàn tất", items: [{ equipmentId }], createdAt: new Date().toISOString() })
  assert.equal((await api(staff, "audits/" + oldId)).items[0].sysRepair, 0)
  await db.collection("equipment").update(equipmentId, { qtyRepair: 8 })
  assert.equal((await api(staff, route)).items[0].sysRepair, 2)
  console.log("PASS audit-loss-quality: split, validation, stock, log, return report, legacy and repair snapshot")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
