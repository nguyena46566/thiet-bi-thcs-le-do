import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "p12-rbac-"));
const desktop = process.env.P12_DESKTOP_DIST;
const browserModule = process.env.P12_PLAYWRIGHT_MODULE;
const browserExecutable = process.env.P12_CHROME_PATH;
const browserEnv = { ...process.env };
process.env = {
  TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off", SERPAPI_KEY: "test-only",
};
const realFetch = globalThis.fetch;
let server, browser;
try {
  for (const f of fs.readdirSync(root)) if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
    fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
  const entry = path.join(temp, "server.js");
  let src = fs.readFileSync(entry, "utf8");
  if (desktop) {
    fs.cpSync(desktop, path.join(temp, "dist"), { recursive: true });
    src = src.replace('const distPath = path.join(__dirname, "..", "dist");', 'const distPath = path.join(__dirname, "dist");')
      .replace(/if \(isProd\) \{(\r?\n  \/\/ File trong \/assets)/, "if (true) {$1")
      .replace(/if \(isProd\) \{(\r?\n  app\.get\("\*",)/, "if (true) {$1");
  }
  fs.writeFileSync(entry, src.replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"));
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  for (let i = 0; i < 100; i++) { const r = await realFetch(base + "auth/me"); await r.text(); if (r.ok) break; await new Promise(r => setTimeout(r, 100)); }

  async function api(cookie, route, method = "GET", body, expected = 200) {
    const r = await realFetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    assert.equal(r.status, expected, `${method} ${route} expected ${expected} got ${r.status}: ${data.error || ""}`);
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }
  const login = username => api("", "auth/login", "POST", { username, password: "Test@2026" });
  const sysadmin = await login("quantri");
  const staff = await login("nhanvientb");
  const principal = await login("hieutruong");
  const head = await login("totruong");
  const teacher = await login("giaovien");

  // 1. Pure sysadmin CANNOT register personal borrow, clone-week, or report broken equipment
  const borrowPayload = {
    subjectId: "vat-li", teacherName: "QTHT", className: "8/1",
    equipment: "Nhiệt kế", borrowDate: "10/01/2090", returnDate: "10/01/2090", periods: ["S1"],
  };
  await api(sysadmin, "records", "POST", borrowPayload, 403);
  await api(sysadmin, "records/clone-week", "POST", { fromWeekStart: "06/01/2090", toWeekStart: "13/01/2090", dryRun: true }, 403);

  // Teacher / Head / Staff / Principal CAN register personal borrow
  const createdByTeacher = await api(teacher, "records", "POST", { ...borrowPayload, teacherName: "GV A" }, 201);
  assert.ok(createdByTeacher.id);

  // 2. Sysadmin CANNOT access warehouse/inventory/reports; CAN manage system config
  await api(sysadmin, "inventory/equipment", "GET", undefined, 403);
  await api(sysadmin, "reports", "GET", undefined, 403);
  const cfg = await api(sysadmin, "admin/config", "GET", undefined, 200);
  assert.ok(cfg.schoolName);
  const savedCfg = await api(sysadmin, "admin/config", "PUT", {
    schoolName: "Trường THCS Lê Độ",
    schoolYear: "2026-2027",
    classes: ["6/1", "6/2", "7/1", "8/1", "9/1"],
    groups: ["Tổ Khoa học tự nhiên", "Tổ Khoa học xã hội"],
    emailEnabled: true,
    notifyOverdue: true,
    aiEnabled: true,
  }, 200);
  assert.equal(savedCfg.schoolYear, "2026-2027");
  assert.equal(savedCfg.classes.length, 5);
  await api(staff, "admin/config", "PUT", { schoolYear: "2099-2100" }, 403);
  await api(teacher, "config/public", "GET", undefined, 200);

  // 3. Chemical consumption requests (GV/Head request -> Staff approves & consumes; Sysadmin blocked; Principal views)
  const chem = await api(staff, "inventory/equipment", "POST", {
    subjectId: "hoa-hoc", name: "Dung dịch NaOH thử nghiệm", kind: "Hóa chất", unit: "lọ", qtyGood: 10, minStock: 2, expiry: "01/01/2090",
  }, 201);
  assert.ok(chem.id, "Created test chemical item");
  await api(sysadmin, `inventory/equipment/${chem.id}/issues`, "POST", { quantity: 1, note: "Thử" }, 403);
  await api(sysadmin, "inventory/consume-requests", "POST", { equipmentId: chem.id, quantity: 1, purpose: "Thử" }, 403);
  const chemReq = await api(teacher, "inventory/consume-requests", "POST", { equipmentId: chem.id, quantity: 1, purpose: "Thực hành lớp 8/1" }, 201);
  assert.equal(chemReq.status, "Chờ xử lý");
  const headList = await api(head, "inventory/consume-requests", "GET");
  assert.ok(Array.isArray(headList));
  const principalList = await api(principal, "inventory/consume-requests", "GET");
  assert.ok(principalList.some(x => x.id === chemReq.id));
  await api(principal, `inventory/consume-requests/${chemReq.id}/decide`, "POST", { approve: true }, 403);
  const decided = await api(staff, `inventory/consume-requests/${chemReq.id}/decide`, "POST", { approve: true }, 200);
  assert.equal(decided.status, "Đã xuất");
  assert.ok(decided.consumptionId);

  // 4. Head CAN view audits (read-only); CANNOT start or modify audits
  const headAudits = await api(head, "audits", "GET", undefined, 200);
  assert.ok(Array.isArray(headAudits));
  await api(head, "audits", "POST", { title: "Kiểm kê thử" }, 403);

  // 5. Staff overview includes new Today's Work counters
  const ov = await api(staff, "staff/overview", "GET");
  assert.ok(Array.isArray(ov.toPrepare));
  assert.ok(Array.isArray(ov.readyToHandover));
  assert.ok(Array.isArray(ov.extensionRequests));
  assert.ok(Array.isArray(ov.earlyReturns));
  assert.equal(typeof ov.consumeRequestsWaiting, "number");

  const customGroup = "Tổ thử cấu hình";
  const canonicalGroup = "Tổ Khoa học tự nhiên";
  await api(sysadmin, "admin/config", "PUT", { schoolYear: "2088-2090" }, 400);
  await api(sysadmin, "admin/config", "PUT", { schoolYear: "2088-2089", classes: ["8A9"], groups: [canonicalGroup, customGroup] });
  const publicCfg = await api(teacher, "config/public");
  assert.deepEqual(publicCfg.classes, ["8A9"]);
  assert.equal(publicCfg.schoolYear, "2088-2089");
  assert.deepEqual((await api("", "auth/options")).groups, [canonicalGroup, customGroup]);
  assert.deepEqual((await api(sysadmin, "users")).groups, [canonicalGroup, customGroup]);
  await api(teacher, "records", "POST", borrowPayload, 400);
  const updatedLegacy = await api(teacher, `records/${createdByTeacher.id}`, "PATCH", { notes: "Giữ lớp lịch sử" });
  assert.equal(updatedLegacy.className, "8/1");
  const newSlip = await api(teacher, "records", "POST", { ...borrowPayload, className: "8A9", periods: ["S2"] }, 201);
  assert.equal(newSlip.schoolYear, "2088-2089");
  assert.match(newSlip.code, /^PM8889-/);
  const plan = await api(staff, "plans", "POST", {}, 201);
  assert.equal(plan.schoolYear, "2088-2089");
  assert.equal((await api(teacher, "points/me")).schoolYear, "2088-2089");
  assert.equal((await api(staff, "reports?from=01/09/2088&to=31/08/2089")).schoolYear, "2088-2089");

  const dualUser = await api(sysadmin, "users", "POST", {
    username: "qa.kiem.nhiem", password: "Test@2026", name: "QA Kiêm nhiệm", group: canonicalGroup, roles: ["head", "equipment"],
  }, 201);
  const tempGroupUser = await api(sysadmin, "users", "POST", {
    username: "qa.to.cau.hinh", password: "Test@2026", name: "QA Tổ cấu hình", group: customGroup, roles: ["teacher"],
  }, 201);
  assert.equal(tempGroupUser.group, customGroup);
  await api(sysadmin, `users/${tempGroupUser.id}`, "PATCH", { group: "Tổ ngoài danh sách" }, 400);
  const dual = await login(dualUser.username);

  // Mỗi dòng kiểm tra một nghiệp vụ trước khi chỉnh dữ liệu. 400/404 ở ô
  // được cấp quyền chứng minh request đã tới validate nghiệp vụ hoặc tra cứu.
  const missing = "qa-unknown";
  const denied = 403;
  const actors = [teacher, head, staff, principal, sysadmin, dual];
  const cases = [
    ["Đăng ký mượn", "POST", "records", [400,400,400,400,denied,400]],
    ["Tổng quan tổ trưởng", "GET", "head/overview", [denied,200,denied,denied,denied,200]],
    ["Tổng quan nhân viên thiết bị", "GET", "staff/overview", [denied,denied,200,denied,denied,200]],
    ["Tổng quan BGH", "GET", "principal/overview", [denied,denied,denied,200,denied,denied]],
    ["Cấu hình hệ thống", "GET", "admin/config", [denied,denied,denied,denied,200,denied]],
    ["Xem tồn kho", "GET", "inventory/equipment", [denied,denied,200,200,denied,200]],
    ["Nhập kho", "POST", "inventory/purchases", [denied,denied,400,denied,denied,400]],
    ["Xem kiểm kê", "GET", "audits", [denied,200,200,200,denied,200]],
    ["Sửa kiểm kê", "PATCH", `audits/${missing}`, [denied,denied,404,denied,denied,404]],
    ["Gửi sửa chữa", "POST", "maintenance", [denied,denied,400,denied,denied,400]],
    ["Lập đề xuất mua", "POST", "proposals", [400,400,400,400,denied,400]],
    ["Góp ý chuyên môn", "POST", `proposals/${missing}/review`, [denied,404,denied,denied,denied,404]],
    ["Đánh dấu đã mua", "POST", `proposals/${missing}/purchased`, [denied,denied,404,denied,denied,404]],
    ["Duyệt đề xuất", "POST", `proposals/${missing}/decide`, [denied,denied,denied,404,denied,denied]],
    ["Xác nhận mất", "POST", `loss-reports/${missing}/confirm`, [denied,denied,denied,404,denied,denied]],
    ["Duyệt ghi giảm", "POST", `disposals/${missing}/decide`, [denied,denied,denied,404,denied,denied]],
    ["Xem báo cáo toàn trường", "GET", "reports?from=01/09/2088&to=31/08/2089", [denied,denied,200,200,denied,200]],
    ["Xem quản lý tài khoản / phân công", "GET", "users", [denied,denied,denied,200,200,denied]],
  ];
  for (const [label, method, route, statuses] of cases) {
    for (const [index, cookie] of actors.entries()) {
      try { await api(cookie, route, method, method === "GET" ? undefined : {}, statuses[index]); }
      catch (error) { throw new Error(`${label}, tài khoản số ${index + 1}: ${error.message}`); }
    }
  }
  const ownSlip = await api(dual, "records", "POST", { ...borrowPayload, className: "8A9", periods: ["S3"] }, 201);
  await api(dual, `records/${ownSlip.id}/status`, "PATCH", {status:"Đã duyệt"}, 403);
  await api(dual, `records/${newSlip.id}/status`, "PATCH", {status:"Đã duyệt"}, 200);
  console.log("PASS ma trận 18 nghiệp vụ × 6 tài khoản, gồm kiêm nhiệm và chặn tự duyệt");
  if (desktop) {
    assert(browserModule && browserExecutable, "Cần P12_PLAYWRIGHT_MODULE và P12_CHROME_PATH");
    const { chromium } = await import(pathToFileURL(browserModule).href);
    browser = await chromium.launch({ executablePath: browserExecutable, env: browserEnv, headless: true });
    const origin = new URL(base).origin;
    const pages = [
      ["to-truong", /Trang tổ trưởng/, [1,5]],
      ["nv-thiet-bi", /Công việc hôm nay · Nhân viên thiết bị/, [2,5]],
      ["bgh", /Trang Ban giám hiệu/, [3]],
      ["quan-tri", /Trang quản trị hệ thống/, [4]],
    ];
    const errors = [];
    for (const [index, cookie] of actors.entries()) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const split = cookie.indexOf("=");
      await ctx.addCookies([{name: cookie.slice(0, split), value: cookie.slice(split+1), url: origin}]);
      const page = await ctx.newPage();
      page.on("pageerror", error => errors.push(error.message));
      for (const [route, allowedText, allowed] of pages) {
        await page.goto(`${origin}/#${route}`);
        const main = page.locator("main");
        const expected = allowed.includes(index) ? allowedText : /Trang dành cho/;
        await main.getByText(expected).first().waitFor({ timeout: 10000 });
      }
      await page.goto(`${origin}/#muon`);
      if (index === 4) {
        await page.getByText("Tài khoản quản trị hệ thống thuần không đăng ký mượn thiết bị.").waitFor();
        assert.equal(await page.locator("#b-class").count(), 0);
      } else {
        await page.locator("#configured-classes option[value='8A9']").waitFor({ state: "attached", timeout: 10000 });
      }
      await ctx.close();
    }
    assert.deepEqual(errors, []);
    console.log("PASS desktop 1440×900: 6 tài khoản, trang vai trò và lớp cấu hình");
  }
  console.log("PASS p12-rbac-matrix");
} finally {
  globalThis.fetch = realFetch;
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("p12-rbac-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
