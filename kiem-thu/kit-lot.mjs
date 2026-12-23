import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { once } from "node:events"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const cwd = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-lot-"))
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
  const { todayVN, formatDate } = await load("equipment")
  const pathEq = "inventory/equipment"
  const create = (name, fields) => api(staff, pathEq, "POST", { name, subjectId: "toan-hoc", qtyGood: 10, ...fields }, 201)
  const part = (name, quantity = 1) => ({ name, quantity })
  const accessories = [part("Dây nối", 2), part("Kẹp")]
  const kit = await create("Bộ thực hành", { accessories })
  const kitPath = pathEq + "/" + kit.id
  assert.deepEqual(kit.accessories, accessories)
  const thirty = Array.from({ length: 30 }, (_, i) => part("Mục " + i))
  await api(staff, kitPath, "PATCH", { accessories: thirty })
  for (const invalid of [null, {}, [...thirty, part("Thừa")], [null], [part(" ")], [part("A", 0)],
    [part("A", 1.5)], [part("A"), part(" a ")]]) {
    await api(staff, kitPath, "PATCH", { accessories: invalid }, 400)
  }
  await api(staff, kitPath, "PATCH", { accessories })
  await api(staff, kitPath, "PATCH", { note: "Giữ phụ kiện" })
  assert.deepEqual((await api(teacher, kitPath + "/detail")).equipment.accessories, accessories)

  const date = formatDate(new Date(todayVN().getTime() + 7 * 86400000))
  const loan = await api(teacher, "records", "POST", {
    subjectId: kit.subjectId, equipment: kit.name, teacherName: "Test", className: "6A1",
    periods: ["S1"], borrowDate: date, returnDate: date, items: [{ equipmentId: kit.id, quantity: 2 }]
  }, 201)
  const status = "records/" + loan.id + "/status"
  await api(staff, status, "PATCH", { status: "Đã duyệt" })
  await api(staff, status, "PATCH", { status: "Sẵn sàng" })
  await api(staff, status, "PATCH", { status: "Mượn" })
  const receive = (missingAccessories, expected) => api(staff, status, "PATCH", {
    status: "Trả", returnReport: { items: [{ equipmentId: kit.id, missingAccessories }] }
  }, expected)
  for (const invalid of [[part("Dây nối", 5)], [part("Kẹp", -1)], [part("Lạ")], [part("Kẹp"), part("Kẹp")], null])
    await receive(invalid, 400)
  const missing = [part("Dây nối", 3)]
  const returned = await receive(missing, 200)
  assert.deepEqual(returned.returnReport.items[0].missingAccessories, missing)
  assert.equal(returned.returnReport.pointsDeducted, 0)
  const history = await api(staff, kitPath + "/history")
  assert.deepEqual(history.loans[0].missingAccessories, missing)
  assert.equal(history.trace.lastReturnOk, null)
  const changes = history.changes.filter(c => c.refId === loan.id)
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0].missingAccessories, missing)
  assert.deepEqual(changes[0].diff, {})
  assert.ok(changes[0].byId)
  assert.match(changes[0].note, /Dây nối/)

  const chemical = await create("Hóa chất mẫu", { kind: "Hóa chất", unit: "ml" })
  const supply = await create("Giấy", { kind: "Vật tư tiêu hao", unit: "Tờ" })
  const chemPath = pathEq + "/" + chemical.id
  const paperPath = pathEq + "/" + supply.id
  const lot = (path, body, expected = 201) => api(staff, path + "/lots", "POST", body, expected)
  await lot(kitPath, { qtyInitial: 5 }, 400)
  await api(teacher, chemPath + "/lots", "POST", { qtyInitial: 5 }, 403)
  for (const bad of [{ qtyInitial: 0 }, { qtyInitial: 1.5 }, { qtyConsumed: -1 }, { qtyConsumed: 6 },
    { qtyRemaining: 2 }, { expiry: "31/02/2030" }, { code: "LD-01" }])
    await lot(chemPath, { qtyInitial: 5, ...bad }, 400)
  const first = await lot(chemPath, { qtyInitial: 10, qtyConsumed: 2, expiry: "2030-04-01", supplier: "ABC", note: "Mẫu" })
  assert.match(first.code, /^LO-\d{6}-[A-Z0-9]{4}$/)
  assert.equal(first.qtyRemaining, 8)
  await lot(paperPath, { code: first.code.toLowerCase(), qtyInitial: 5 }, 409)
  await lot(paperPath, { id: first.id, qtyConsumed: 1 }, 404)
  const updated = await lot(chemPath, { id: first.id, qtyConsumed: 3 }, 200)
  assert.equal(updated.qtyRemaining, 7)
  assert.equal(updated.expiry, "01/04/2030")
  assert.equal(updated.supplier, "ABC")
  assert.equal(updated.note, "Mẫu")
  assert.deepEqual((await api(staff, chemPath + "/detail?lot=" + first.code)).lot, updated)
  const publicLot = (await api(teacher, chemPath + "/detail?lot=" + first.code)).lot
  assert.equal(publicLot.unit, "ml")
  assert.equal(publicLot.qtyRemaining, 7)
  assert.ok(!("note" in publicLot) && !("supplier" in publicLot))
  await api(staff, paperPath + "/detail?lot=" + first.code, "GET", undefined, 404)
  await api(staff, chemPath, "PATCH", { kind: "Thiết bị" }, 409)
  const submit = () => lot(paperPath, { code: "LO-PAPER-01", qtyInitial: 4 })
  const results = await Promise.allSettled([submit(), submit()])
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1)
  assert.equal(results.find(r => r.status === "rejected").reason.actual, 409)
  const inventory = await api(staff, pathEq)
  const find = eq => inventory.find(row => row.id === eq.id)
  assert.equal(find(kit).qtyGood, 10)
  assert.deepEqual(find(kit).accessories, accessories)
  assert.equal(find(chemical).qtyGood, 10)
  assert.equal(find(chemical).lots[0].qtyRemaining, 7)
  assert.equal(find(supply).lots.length, 1)
  assert.deepEqual((await api(staff, kitPath, "PATCH", { accessories: [] })).accessories, [])
  console.log("PASS kit-lot: validation, return, journal, stock, lot creation/update, QR, permissions, duplicate codes")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
