import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "node:url"
import { once } from "node:events"

const root = fileURLToPath(new URL("../backend/", import.meta.url))
const cwd = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "chat-privacy-"))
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
  const db = (await load("database")).default
  const { setEquipmentCatalog, formatDate, todayVN } = await load("equipment")
  const { runTool } = await load("chatTools")
  const date = formatDate(new Date(todayVN().getTime() + 4 * 86400000))
  const fixture = [
    { id: "eq-math", name: "Thước mẫu", subjectId: "toan-hoc", stock: 5, qtyGood: 5, targetStock: 9 },
    { id: "eq-other", name: "Thiết bị ngoài môn", subjectId: "tin-hoc", stock: 5, qtyGood: 5, targetStock: 9 },
  ]
  setEquipmentCatalog(fixture)
  await db.records.create({
    id: randomUUID(), status: "Mượn", createdAt: new Date().toISOString(), userId: "other",
    teacherName: "Tên người giữ kho", className: "8A3", items: [{ equipmentId: "eq-math", quantity: 2 }],
    borrowDate: date, returnDate: date, periods: ["S1"],
  })
  const user = { name: "Giáo viên mẫu", subjects: ["toan-hoc"] }
  const ctx = { user }
  const args = { equipmentIds: ["eq-math"], borrowDate: date }
  const av = await runTool("check_availability", args, ctx)
  assert.equal(av.items[0].available, 3)
  assert.equal((await runTool("check_availability", { ...args, slot: "S2" }, ctx)).items[0].available, 5)
  assert.equal("conflicts" in av.items[0], false)
  assert.ok((await runTool("check_availability", { ...args, equipmentIds: ["eq-other"] }, ctx)).error)
  assert.ok((await runTool("search_equipment", { subjectId: "tin-hoc" }, ctx)).error)
  assert.deepEqual((await runTool("search_equipment", {}, ctx)).results.map(x => x.id), ["eq-math"])
  assert.deepEqual((await runTool("suggest_shortages", {}, ctx)).items.map(x => x.id), ["eq-math"])
  const draftArgs = { subjectId: "toan-hoc", borrowDate: date, teacherName: "Sai tên", items: [{ equipmentId: "eq-math", quantity: 1 }] }
  assert.ok((await runTool("draft_borrow_request", { ...draftArgs, items: [{ equipmentId: "eq-other", quantity: 1 }] }, ctx)).error)
  assert.ok((await runTool("draft_borrow_request", draftArgs, ctx)).ok)
  assert.equal(ctx.draft.teacherName, user.name)
  assert.equal("draft" in await runTool("draft_borrow_request", draftArgs, ctx), false)

  const originalFetch = globalThis.fetch
  const payloads = []
  let providerError = false
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://provider.invalid/")) return originalFetch(url, init)
    payloads.push(JSON.parse(init.body))
    if (providerError) return Response.json({ error: { message: "fake" } }, { status: 401 })
    const message = payloads.length === 1
      ? { content: "", tool_calls: [{ id: "tc", type: "function", function: { name: "check_availability", arguments: JSON.stringify(args) } }] }
      : { content: "Có 3 chiếc." }
    return Response.json({ choices: [{ message }] })
  }
  try {
    process.env.DEEPSEEK_API_KEY = "test-key"
    process.env.DEEPSEEK_BASE_URL = "https://provider.invalid"
    const query = "Tra kho cho 8A3, email test@example.com, số 0912345678"
    const body = { messages: [{ role: "user", content: query + " ngày " + date }] }
    process.env.AI_PROVIDER = "off"
    const offline = await api(teacher, "chat", "POST", body)
    assert.equal(offline.mode, "manual")
    assert.match(offline.reply, /Đăng ký mượn/)
    assert.equal(payloads.length, 0)
    process.env.AI_PROVIDER = "deepseek"
    assert.equal((await api(teacher, "chat", "POST", body)).reply, "Có 3 chiếc.")
    assert.equal(payloads.length, 2)
    const sent = JSON.stringify(payloads)
    for (const value of ["Tên người giữ kho", "8A3", "test@example.com", "0912345678", "teacherName", "Nhân viên thiết bị (thử nghiệm)"]) {
      assert.ok(!sent.includes(value), value)
    }
    const tool = payloads[1].messages.find(message => message.role === "tool")
    assert.equal(JSON.parse(tool.content).items[0].available, 3)
    // Nhà cung cấp tiếp tục chọn ngày +4 dù giáo viên không cho ngày
    // hoặc đã nói rõ ngày khác. Không được trả số lượng theo ngày sai.
    for (const content of [query, query + " ngày " + formatDate(new Date(todayVN().getTime() + 5 * 86400000))]) {
      payloads.length = 0
      const result = await api(teacher, "chat", "POST", { messages: [{ role: "user", content }] })
      assert.doesNotMatch(result.reply, /3 chiếc/)
      const rejected = payloads[1].messages.find(message => message.role === "tool")
      const output = JSON.parse(rejected.content)
      assert.match(output.error, /ngày mượn/i)
      assert.equal(output.items, undefined)
    }
    providerError = true
    assert.equal((await api(teacher, "chat", "POST", body)).mode, "manual")
    assert.ok(Array.isArray(await api(teacher, "lessons")))
  } finally { globalThis.fetch = originalFetch }
  console.log("PASS chat-privacy: scoped tools, safe outbound payload, local draft, disabled and failed provider")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
