import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "asset-qr-"))
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, NODE_ENV: "test" }
const cwd = process.cwd()
let server
try {
  for (const f of fs.readdirSync(root)) {
    if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
      fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true })
  }
  const load = f => import(pathToFileURL(path.join(temp, f + ".js")))
  const inv = await load("inventory")
  const op = await load("operations")
  const user = { id: "staff", name: "Test", isAdmin: true }
  await inv.initInventory()
  const eq = (await inv.listInventory()).find(e => e.qtyGood >= 2 && e.kind === "Thiết bị")
  const id = eq.id
  const issue = serialNo => inv.saveAsset(id, { serialNo, location: "A" }, user)
  const [one, two] = await Promise.all([issue("001"), issue("002")])
  const a = one.value.id, b = two.value.id
  assert.notEqual(a, b)
  assert.equal((await issue("001")).status, 409)
  assert.equal((await inv.saveAsset(id, { id: a, location: "B", serialNo: "001" }, user)).value.id, a)
  assert.equal((await op.equipmentDetail(id, user, a)).value.asset.location, "B")
  assert.equal((await op.equipmentDetail(id, user, b)).value.asset.location, "A")
  assert.equal((await op.equipmentDetail(id, user, "unknown")).status, 404)
  assert.equal((await inv.equipmentCol().get(id)).qtyGood, eq.qtyGood)
  const audit = (await op.startAudit(user, { equipmentIds: [id] })).value
  const save = scanned => op.saveAuditCounts(audit.id, { items: [{ equipmentId: id, scanned, countGood: scanned.length, countBroken: 0 }] })
  assert.ok((await save([a, a])).error)
  assert.ok((await save(["unknown"])).error)
  assert.ok((await save([a, b])).value)
  assert.deepEqual((await op.getAudit(audit.id)).value.items[0].scanned, [a, b])
  const sent = await op.createMaintenance({ equipmentId: id, source: "good", kind: "Bảo dưỡng", quantity: 1 }, user)
  assert.equal((await op.finishAudit(audit.id, user)).status, 409)
  const result = await op.completeMaintenance(sent.value.id, { disposed: 1, repaired: 0 }, user)
  const proposal = result.value.disposalId
  const undo = await inv.undoReturn({ returnReport: { items: [{ equipmentId: id, damaged: 1, lost: 0 }], lossReportIds: [] } })
  assert.equal(undo.status, 409)
  const report = async () => (await op.buildReport({})).value.summary.disposedCount
  assert.equal(await report(), 0)
  assert.equal((await op.decideDisposal(proposal, true, "QD-1", "", user)).value.status, "Đã duyệt")
  assert.equal(await report(), 1)
  assert.equal((await op.decideDisposal(proposal, true, "QD-1", "", user)).status, 409)
  console.log("PASS: distinct assets, relabel, duplicate scans, saved counts, changed inventory, disposal totals")
  // Dùng máy chủ thật trong bản sao, chỉ đổi cổng nghe và bộ hẹn giờ khởi động.
  process.chdir(temp)
  process.env.TEST_ACCOUNTS = "1"
  const entry = path.join(temp, "server.js")
  const source = fs.readFileSync(entry, "utf8")
  assert.ok(source.includes("app.listen(PORT,"))
  fs.writeFileSync(entry, source
    .replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"))
  server = (await load("server")).listener
  if (!server.listening) await new Promise(resolve => server.once("listening", resolve))
  const base = "http://127.0.0.1:" + server.address().port + "/api/"
  const { TEST_PASSWORD } = await load("users")
  const login = async username => {
    const res = await fetch(base + "auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: TEST_PASSWORD }) })
    assert.equal(res.status, 200, await res.text())
    return res.headers.get("set-cookie").split(";")[0]
  }
  for (let i = 0; i < 50; i++) {
    const ready = await fetch(base + "auth/me")
    await ready.text()
    if (ready.ok) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const staff = await login("nhanvientb")
  const teacher = await login("giaovien")
  async function api(route, body, expected, cookie = staff) {
    const method = !body ? "GET" : route.endsWith("/status") || route.startsWith("records/") ? "PATCH" : "POST"
    const res = await fetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    const data = await res.json()
    assert.equal(res.status, expected, route + " " + JSON.stringify(data))
    return data
  }
  const { formatDate, todayVN } = await load("equipment")
  const date = formatDate(new Date(todayVN().getTime() + 7 * 86400000))
  const row = assetIds => ({ equipmentId: id, assetIds })
  const book = (assetIds, expected = 201, quantity = 1) => api("records", {
    subjectId: eq.subjectId, equipment: eq.name, teacherName: "Test", className: "6A1",
    periods: ["S1"], borrowDate: date, returnDate: date, items: [{ ...row(assetIds), quantity }]
  }, expected, teacher)
  const change = (loan, status, fields = {}, expected = 200) =>
    api("records/" + loan.id + "/status", { status, ...fields }, expected)
  const detail = code => api("inventory/equipment/" + id + "/detail" + (code ? "?asset=" + code : ""), undefined, 200)
  const maintain = (assetIds, expected) => api("maintenance", { ...row(assetIds), quantity: 1, kind: "Bảo dưỡng", source: "good" }, expected)
  await book([a, b], 400)
  await book([a, a], 400, 2)
  await book(["unknown"], 400)
  const other = (await inv.listInventory()).find(e => e.id !== id && e.qtyGood && e.kind === "Thiết bị")
  const foreign = (await inv.saveAsset(other.id, { serialNo: "OTHER", location: "C" }, user)).value.id
  await book([foreign], 400)
  await maintain([foreign], 400)
  await maintain([a, b], 400)
  const first = await book([a])
  assert.deepEqual(first.items[0].assetIds, [a])
  const edited = await api("records/" + first.id, { notes: "Giữ nguyên tem" }, 200, teacher)
  assert.deepEqual(edited.items[0].assetIds, [a])
  await maintain([a], 409)
  await book([a], 409)
  await change(first, "Đã duyệt")
  await change(first, "Sẵn sàng")
  await change(first, "Mượn")
  await change(first, "Trả", { returnReport: { items: [row([b])] } }, 400)
  const returned = await change(first, "Trả", { returnReport: { items: [row([a])] } })
  assert.deepEqual(returned.returnReport.items[0].assetIds, [a])
  const repair = await maintain([a], 201)
  await maintain([a], 409)
  await book([a], 409)
  const second = await book()
  await change(second, "Đã duyệt")
  await change(second, "Sẵn sàng")
  await change(second, "Mượn", { items: [row([foreign])] }, 400)
  await change(second, "Mượn", { items: [row([a])] }, 409)
  const handed = await change(second, "Mượn", { items: [row([b])] })
  assert.deepEqual(handed.items[0].assetIds, [b])
  await change(second, "Trả")
  const byA = await detail(a), byB = await detail(b)
  assert.deepEqual(byA.history.map(x => x.id), [first.id])
  assert.equal(byA.lastReturn.code, first.code)
  assert.equal(byB.lastReturn.code, second.code)
  assert.deepEqual(byA.maintenance.map(x => x.id), [repair.id])
  assert.equal(byB.maintenance.length, 0)
  await api("maintenance/" + repair.id + "/complete", { repaired: 1 }, 200)
  const third = await book()
  await change(third, "Đã duyệt")
  await change(third, "Sẵn sàng")
  await change(third, "Mượn")
  await change(third, "Trả", { returnReport: { items: [row([a])] } })
  assert.equal((await detail(a)).lastReturn.code, third.code)
  assert.equal((await detail(b)).history.length, 1)
  assert.equal((await detail()).history.length, 3)
  const legacy = await book()
  await change(legacy, "Đã duyệt")
  await change(legacy, "Sẵn sàng")
  await change(legacy, "Mượn")
  await change(legacy, "Trả")
  assert.equal((await detail()).history.length, 4)
  assert.equal((await detail(a)).lastReturn.code, third.code)
  const concurrent = await Promise.allSettled([book([b]), book([b])])
  assert.equal(concurrent.filter(x => x.status === "fulfilled").length, 1)
  assert.equal(concurrent.find(x => x.status === "rejected").reason.actual, 409)
  console.log("PASS P1-TRACE HTTP: booking, handover, returns, maintenance and history")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
