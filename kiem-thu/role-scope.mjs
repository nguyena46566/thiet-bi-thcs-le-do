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
  const admin = await login("quantri")
  const principal = await login("hieutruong")
  const staff = await login("nhanvientb")
  const opts = await api("", "auth/options")
  assert(opts.positions.includes("Giáo viên"))
  assert(!opts.subjects.some(s => s.id === "dung-chung"))
  const [a, b] = opts.subjects.map(s => s.id)
  const fields = { position: "Giáo viên", subjects: [a] }
  const account = { username: "scope", name: "Test", password: randomUUID() }
  await api("", "auth/register", "POST", account, 201)
  const route = "users/pw-scope"
  const approve = (body, status) => api(admin, route + "/approve", "POST", { roles: ["teacher"], ...body }, status)
  await approve({ position: "Tự nhập" }, 400)
  await approve(fields, 200)
  const teacher = await login(account.username, account.password)
  const check = async subjects => {
    for (const url of ["auth/me", "me/profile"]) {
      const { user } = await api(teacher, url)
      assert.equal(user.position, fields.position)
      assert.deepEqual(user.subjects, subjects)
    }
  }
  await check([a])
  await api(teacher, "me/profile", "PATCH", { position: "Hiệu trưởng" }, 403)
  await api(teacher, "me/profile", "PATCH", { subjects: [] }, 403)
  await api(teacher, "me/profile", "PATCH", { name: "Cô Mai", position: fields.position })
  for (const actor of [staff, teacher]) await api(actor, route, "PATCH", fields, 403)
  for (const subjects of [["dung-chung"], ["unknown"], a]) await api(admin, route, "PATCH", { subjects }, 400)
  await api(principal, route, "PATCH", { roles: ["principal"] }, 403)
  const users = await api(principal, "users")
  assert(users.assignmentOnly && users.users.some(u => u.id === "pw-scope" && u.position === fields.position))
  const item = subjectId => ({ name: "Test", quantity: 1, subjectId })
  const propose = (items, status) => api(teacher, "proposals", "POST", { items }, status)
  await propose([item(a), item("dung-chung")], 201)
  await propose([item(a), item(b)], 403)
  await propose([item()], 403)
  const other = (await api(staff, "inventory/equipment")).find(e => e.subjectId === b)
  await propose([{ ...item(a), equipmentId: other.id }], 403)
  assert.equal((await api(teacher, "proposals")).proposals.length, 1)
  await api(principal, route, "PATCH", { subjects: [b, b] })
  await check([b])
  await propose([item(a)], 403)
  await propose([item(b)], 201)
  await api(admin, route, "PATCH", { subjects: [] })
  await check([])
  await propose([item(a)], 201)
  console.log("PASS role-scope: options, approval, profile, assignments, live session, proposals and legacy accounts")
} finally {
  server?.close()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
}
