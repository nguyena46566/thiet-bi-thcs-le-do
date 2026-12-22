import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "node:url"
import { once } from "node:events"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const cwd = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-forecast-"))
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
  const { refreshCache } = await load("inventory")
  const { analyzeShortages } = await load("equipment")
  const id = randomUUID(), other = randomUUID(), empty = randomUUID()
  const name = "Bộ đo P5", subjectId = "toan-hoc"
  for (const [equipmentId, label] of [[id, name], [other, "Bộ phụ"], [empty, "Không lịch sử"]]) {
    await db.collection("equipment").insert({ id: equipmentId, name: label, subjectId, kind: "Thiết bị",
      qtyGood: 4, qtyRepair: 2, qtyBroken: 1, qtyLost: 0, targetStock: 12, createdAt: new Date().toISOString() })
  }
  await refreshCache()
  const audit = await api(staff, "audits", "POST", { equipmentIds: [id, other, empty] }, 201)
  const route = "audits/" + audit.id
  await api(teacher, route, "GET", undefined, 403)
  await api(staff, "audits/not-found", "GET", undefined, 404)
  const when = day => "2026-10-0" + day + "T07:00:00.000Z"
  for (const day of [5, 1]) await db.collection("changelog").insert({
    id: randomUUID(), equipmentId: id, createdAt: when(day), by: "Kho " + day, kind: "Kiểm tra"
  })
  for (const day of [3, 2, 6]) await db.records.create({
    id: randomUUID(), code: "PM" + day, createdAt: when(day), returnedAt: when(day),
    status: day === 6 ? "Mượn" : "Trả", items: [{ equipmentId: id, quantity: 1 }],
    returnReport: { receivedBy: "Người nhận", items: [{ equipmentId: other }] }
  })
  const detail = await api(staff, route)
  const trace = key => detail.items.find(row => row.equipmentId === key).lastTrace
  assert.deepEqual(trace(id), { by: "Kho 5", kind: "Kiểm tra", at: when(3), code: "PM3" })
  assert.deepEqual(trace(other), { by: "Người nhận", kind: "Trả thiết bị", at: when(3), code: "PM3" })
  assert.equal(trace(empty), null)
  assert.ok((await db.collection("audits").get(audit.id)).items.every(row => !("lastTrace" in row)))
  const forecast = "inventory/shortages?category=teaching&classCount=20"
  const getRow = async () => (await api(staff, forecast)).items.find(e => e.id === id)
  const old = (await api(staff, "equipment/shortages?category=teaching&classCount=20")).items.find(e => e.id === id)
  assert.equal(old.needed, 8)
  assert.equal((await getRow()).netShortage, 6)
  const propose = async items => api(staff, "proposals", "POST", { items }, 201)
  const decide = (p, approve) => api(principal, "proposals/" + p.id + "/decide", "POST", { approve })
  const row = { name, equipmentId: id, subjectId, quantity: 2 }
  const first = await propose([row, { ...row, equipmentId: other, quantity: 20 }])
  await decide(await propose([row]), false)
  assert.equal((await getRow()).orderedQty, 0)
  await decide(first, true)
  await decide(await propose([{ name: " BỘ  ĐO P5 ", subjectId, quantity: 3 }]), true)
  const result = await getRow()
  assert.deepEqual(result, { ...old, qtyRepair: 2, orderedQty: 5, netShortage: 1 })
  await api(staff, "proposals/" + first.id + "/purchased", "POST", {})
  assert.equal((await getRow()).orderedQty, 3)
  await decide(await propose([{ ...row, quantity: 9 }]), true)
  assert.equal((await getRow()).netShortage, 0)
  const shared = await api(staff, "inventory/shortages?category=shared")
  assert.deepEqual(shared.seating, analyzeShortages({ category: "shared" }).seating)
  assert.ok(shared.items.every(e => e.category === "shared"))
  console.log("PASS audit-forecast: trace sources, isolation, approval, purchase, name/ID match, net floor and seating")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
