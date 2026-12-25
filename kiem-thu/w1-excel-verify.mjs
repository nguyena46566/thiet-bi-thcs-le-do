import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
import * as XLSX from "xlsx";

const pwPath = "C:/Users/phamn/chup-giao-dien/pw/node_modules/playwright/index.mjs";
const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { chromium } = await import(pathToFileURL(pwPath).href);

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const backendSrc = path.join(repoRoot, "backend");
const distDir = path.join(repoRoot, "dist");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w1-excel-verify-"));
const dlDir = path.join(temp, "downloads");
fs.mkdirSync(dlDir, { recursive: true });

process.env = {
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  USERPROFILE: process.env.USERPROFILE,
  APPDATA: process.env.APPDATA,
  LOCALAPPDATA: process.env.LOCALAPPDATA,
  PYTHONUTF8: "1",
  NODE_ENV: "test",
  TEST_ACCOUNTS: "1",
  DATABASE_URL: "",
  AI_PROVIDER: "off",
  SERPAPI_KEY: "test-only",
};

const mime = (p) => {
  if (p.endsWith(".html")) return "text/html; charset=utf-8";
  if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (p.endsWith(".css")) return "text/css; charset=utf-8";
  if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
  if (p.endsWith(".png")) return "image/png";
  if (p.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
};

const readXlsx = (p) => XLSX.read(fs.readFileSync(p), { cellNF: true });
const writeXlsx = (wb, p) => fs.writeFileSync(p, XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

let server;
let browser;
const realFetch = globalThis.fetch;

try {
  // 1. Copy backend into isolated temp folder
  for (const f of fs.readdirSync(backendSrc)) {
    if (f.endsWith(".js") || ["package.json", "catalog"].includes(f)) {
      fs.cpSync(path.join(backendSrc, f), path.join(temp, f), { recursive: true });
    }
  }
  fs.symlinkSync(path.join(backendSrc, "node_modules"), path.join(temp, "node_modules"), "junction");
  const entry = path.join(temp, "server.js");
  fs.writeFileSync(
    entry,
    fs.readFileSync(entry, "utf8")
      .replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
      .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"),
  );
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  for (let i = 0; i < 100; i++) {
    const r = await realFetch(`${apiBase}/api/auth/me`);
    await r.text();
    if (r.ok) break;
    await delay(100);
  }

  // 2a. db.withTransaction unit checks: commit, throw-rollback, concurrency, mid-flush disk error rollback
  const { default: db } = await import(pathToFileURL(path.join(temp, "database.js")).href);
  const settingsFile = path.join(temp, "data", "settings.json");
  const rolelogFile = path.join(temp, "data", "rolelog.json");

  // Commit
  await db.withTransaction(["settings"], async (txDb) => {
    await txDb.collection("settings").insert({ id: "tx-commit-1", val: 42, createdAt: new Date().toISOString() });
  });
  assert.equal((await db.collection("settings").get("tx-commit-1"))?.val, 42, "withTransaction commit RAM");
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).find((x) => x.id === "tx-commit-1")?.val, 42, "withTransaction commit disk");

  // Throw-rollback
  await assert.rejects(
    () =>
      db.withTransaction(["settings"], async (txDb) => {
        await txDb.collection("settings").update("tx-commit-1", { val: 999 });
        await txDb.collection("settings").insert({ id: "tx-rollback-doc", val: 1, createdAt: new Date().toISOString() });
        throw new Error("simulated-tx-error");
      }),
    /simulated-tx-error/,
  );
  assert.equal((await db.collection("settings").get("tx-commit-1"))?.val, 42, "throw-rollback RAM update reverted");
  assert.equal(await db.collection("settings").get("tx-rollback-doc"), null, "throw-rollback RAM insert reverted");
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).find((x) => x.id === "tx-commit-1")?.val, 42, "throw-rollback disk update reverted");
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).find((x) => x.id === "tx-rollback-doc"), undefined, "throw-rollback disk insert reverted");

  // Concurrent regular write + tx serialization
  const order = [];
  const txPromise = db.withTransaction(["settings"], async (txDb) => {
    order.push("tx-start");
    const cur = await txDb.collection("settings").get("tx-commit-1");
    await delay(60);
    await txDb.collection("settings").update("tx-commit-1", { val: cur.val + 10 });
    order.push("tx-end");
  });
  const regPromise = db.collection("settings").insert({ id: "tx-concurrent-2", val: 77, createdAt: new Date().toISOString() }).then(() => {
    order.push("reg-done");
  });
  await Promise.all([txPromise, regPromise]);
  assert.deepEqual(order, ["tx-start", "tx-end", "reg-done"], "regular write must serialize behind in-flight transaction");
  assert.equal((await db.collection("settings").get("tx-commit-1"))?.val, 52);
  assert.equal((await db.collection("settings").get("tx-concurrent-2"))?.val, 77);

  // Real mid-flush disk error rollback restoring BOTH RAM and disk
  await db.collection("rolelog").insert({ id: "rl-init", note: "seed", createdAt: new Date().toISOString() });
  const settingsBeforeDisk = fs.readFileSync(settingsFile, "utf8");
  const rolelogBeforeDisk = fs.readFileSync(rolelogFile, "utf8");
  const blockerDir = path.join(temp, "data", "rolelog.json.tmp");
  fs.mkdirSync(blockerDir, { recursive: true });
  try {
    await assert.rejects(() =>
      db.withTransaction(["settings", "rolelog"], async (txDb) => {
        // settings flushes first (succeeds on disk), then rolelog flush fails with EISDIR
        await txDb.collection("settings").update("tx-commit-1", { val: 88888 });
        await txDb.collection("rolelog").insert({ id: "rl-bad", note: "should-rollback", createdAt: new Date().toISOString() });
      }),
    );
  } finally {
    fs.rmdirSync(blockerDir);
  }
  assert.equal((await db.collection("settings").get("tx-commit-1"))?.val, 52, "mid-flush error must restore RAM table 1");
  assert.equal(await db.collection("rolelog").get("rl-bad"), null, "mid-flush error must restore RAM table 2");
  assert.equal(fs.readFileSync(settingsFile, "utf8"), settingsBeforeDisk, "mid-flush error must restore flushed table 1 on disk");
  assert.equal(fs.readFileSync(rolelogFile, "utf8"), rolelogBeforeDisk, "mid-flush error must preserve table 2 on disk");

  await db.collection("settings").remove("tx-commit-1");
  await db.collection("settings").remove("tx-concurrent-2");
  await db.collection("rolelog").remove("rl-init");
  console.log("OK db.withTransaction (commit + throw-rollback + serialization + mid-flush disk-error rollback)");

  // 2b. Unit test parseUnitPrice (25+ cases)
  const { parseUnitPrice } = await import(pathToFileURL(path.join(temp, "inventory.js")).href);
  const priceCases = [
    [0, 0],
    [1500.5, 1500.5],
    [250000, 250000],
    ["0", 0],
    ["150000", 150000],
    ["1500.5", 1500.5],
    ["1500,5", 1500.5],
    ["1.500,5", 1500.5],
    ["1,500.5", 1500.5],
    ["150.000", 150000],
    ["1.500.000", 1500000],
    ["150,000", 150000],
    ["1,500,000", 1500000],
    ["1.234.567,89", 1234567.89],
    ["1,234,567.89", 1234567.89],
    ["150.000 đ", 150000],
    ["150.000đ", 150000],
    ["150.000 VNĐ", 150000],
    ["150.000 vnd", 150000],
    ["150.000₫", 150000],
    [" 150\u00a0000 đ ", 150000],
    ["", null],
    ["   ", null],
    [null, null],
    [undefined, null],
  ];
  for (const [input, expected] of priceCases) {
    assert.equal(parseUnitPrice(input), expected, `parseUnitPrice(${JSON.stringify(input)})`);
  }
  for (const bad of ["abc", "12.34.56", "1,23,456", "150k", "--100", NaN, Infinity]) {
    assert.ok(Number.isNaN(parseUnitPrice(bad)), `parseUnitPrice(${JSON.stringify(bad)}) must be NaN`);
  }
  console.log(`OK parseUnitPrice (${priceCases.length + 7} cases)`);

  async function api(cookie, route, method = "GET", body, expected = 200) {
    const r = await realFetch(`${apiBase}/api/${route}`, {
      method,
      headers: { cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    assert.equal(r.status, expected, `${method} ${route} expected ${expected} got ${r.status}: ${JSON.stringify(data)}`);
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }

  const staff = await api("", "auth/login", "POST", { username: "nhanvientb", password: "Test@2026" });
  const principal = await api("", "auth/login", "POST", { username: "hieutruong", password: "Test@2026" });
  const meta = await api("", "privacy/meta");
  await api(staff, "privacy/consent", "POST", { version: meta.version });
  await api(principal, "privacy/consent", "POST", { version: meta.version });

  // 3. Seed & verify /api/inventory/prices/import and /api/minlist/import
  let inv = await api(staff, "inventory/equipment");
  assert(inv.length >= 3, "seeded inventory required");
  // Ensure >= 2 items have unitPrice === 0 so priceTemplate always has >= 2 rows (for blank-row check)
  let zeroPriceItems = inv.filter((e) => !e.unitPrice);
  while (zeroPriceItems.length < 2) {
    const created = await api(staff, "inventory/equipment", "POST", {
      name: `Thiết bị chưa có giá W1-${zeroPriceItems.length + 1}`,
      subjectId: inv[0].subjectId,
      unit: "Cái",
      qtyGood: 2,
      unitPrice: 0,
    }, 201);
    zeroPriceItems.push(created);
  }
  inv = await api(staff, "inventory/equipment");
  const keepZeroIds = new Set(zeroPriceItems.slice(0, 2).map((z) => z.id));
  const candidates = inv.filter((e) => !keepZeroIds.has(e.id));
  const eq0 = candidates.find((e) => e.qtyGood >= 3 && e.kind === "Thiết bị") || candidates.find((e) => e.qtyGood >= 2);
  const eq1 = candidates.find((e) => e.id !== eq0.id && e.qtyGood >= 2 && e.kind === "Thiết bị") || candidates.find((e) => e.id !== eq0.id && e.qtyGood >= 2);
  const eq2 = candidates.find((e) => e.id !== eq0.id && e.id !== eq1.id);
  const origPrice0 = eq0.unitPrice || 0;
  const origYear0 = eq0.yearInUse || "";
  const origOrigin0 = eq0.origin || "";

  // 3a. >2000 row cap, dryRun with duplicates/invalid/notFound/unchanged/summary, atomic 400 rollback, clean 200 commit
  const tooManyPrices = Array.from({ length: 2001 }, () => ({ id: eq0.id, unitPrice: 1000 }));
  await api(staff, "inventory/prices/import", "POST", { rows: tooManyPrices, dryRun: true }, 400);

  const mixedDryRun = await api(staff, "inventory/prices/import", "POST", {
    rows: [
      { _row: 2, id: eq0.id, unitPrice: origPrice0 + 50000, yearInUse: 2024, origin: "Việt Nam" },
      { _row: 3, id: eq0.id, unitPrice: origPrice0 + 60000 }, // duplicate id
      { _row: 4, id: eq1.id, unitPrice: "khong-hop-le" }, // invalid
      { _row: 5, id: "KHONG-TON-TAI-W1", unitPrice: 10000 }, // notFound
      { _row: 6, id: eq2.id, unitPrice: "", yearInUse: "", origin: "" }, // unchanged
      { _row: 7, id: "Tổng cộng", unitPrice: 999999 }, // summary
    ],
    dryRun: true,
  }, 200);
  assert.equal(mixedDryRun.canCommit, false);
  assert.equal(mixedDryRun.validCount, 1);
  assert.equal(mixedDryRun.unchangedCount, 1);
  assert.equal(mixedDryRun.skippedSummary, 1);
  assert.equal(mixedDryRun.duplicates.length, 1);
  assert.equal(mixedDryRun.invalid.length, 1);
  assert.equal(mixedDryRun.notFound.length, 1);

  // Atomic 400 rollback = 0 writes in RAM and disk
  const rollbackRes = await api(staff, "inventory/prices/import", "POST", {
    rows: [
      { _row: 2, id: eq0.id, unitPrice: 777000 },
      { _row: 3, id: eq1.id, unitPrice: "khong-hop-le" },
    ],
    dryRun: false,
  }, 400);
  assert.equal(rollbackRes.invalid.length, 1);
  const invAfterRollback = await api(staff, "inventory/equipment");
  assert.equal(invAfterRollback.find((x) => x.id === eq0.id).unitPrice || 0, origPrice0, "RAM price must not change after rollback");
  const diskEqAfterRb = JSON.parse(fs.readFileSync(path.join(temp, "data", "equipment.json"), "utf8"));
  assert.equal(diskEqAfterRb.find((x) => x.id === eq0.id).unitPrice || 0, origPrice0, "Disk price must not change after rollback");

  // Clean atomic 200 commit setting non-zero prices on eq0, eq1, eq2
  const cleanPriceCommit = await api(staff, "inventory/prices/import", "POST", {
    rows: [
      { _row: 2, id: eq0.id, unitPrice: 250000, yearInUse: 2024, origin: "Việt Nam" },
      { _row: 3, id: eq1.id, unitPrice: 180000, yearInUse: 2023, origin: "Nhật Bản" },
      { _row: 4, id: eq2.id, unitPrice: 95000 },
    ],
    dryRun: false,
  }, 200);
  assert.ok(cleanPriceCommit.updated >= 1);
  const invAfterCommit = await api(staff, "inventory/equipment");
  assert.equal(invAfterCommit.find((x) => x.id === eq0.id).unitPrice, 250000);
  assert.equal(invAfterCommit.find((x) => x.id === eq1.id).unitPrice, 180000);
  const diskEqCommit = JSON.parse(fs.readFileSync(path.join(temp, "data", "equipment.json"), "utf8"));
  assert.equal(diskEqCommit.find((x) => x.id === eq0.id).unitPrice, 250000);
  assert.equal(diskEqCommit.find((x) => x.id === eq1.id).unitPrice, 180000);
  console.log("OK /api/inventory/prices/import (cap + dryRun + atomic 400 rollback + 200 commit)");

  // 3b. /api/minlist/import: cap, "Mỹ thuật" -> "Mĩ thuật", dryRun willReplaceCount/willLoseLinksCount, duplicates 400 rollback, clean commit
  const tooManyMin = Array.from({ length: 2001 }, (_, i) => ({ mon: "Toán", stt: String(i), name: `Item ${i}` }));
  await api(staff, "minlist/import", "POST", { rows: tooManyMin, replace: false, dryRun: true }, 400);

  const beforeMl = await api(staff, "minlist");
  const countBeforeMl = beforeMl.items.length;
  const artItem = beforeMl.items.find((x) => x.mon === "Mĩ thuật") || beforeMl.items[0];
  await api(staff, `minlist/${artItem.id}`, "PATCH", { linkedEquipmentIds: [eq0.id] }, 200);

  const replaceDry = await api(staff, "minlist/import", "POST", {
    rows: [
      { _row: 2, mon: "Mỹ thuật", stt: "DRY-1", name: "Bảng vẽ thử W1", norm: "01/GV", unit: "Cái", grades: "6" },
    ],
    replace: true,
    dryRun: true,
  }, 200);
  assert.equal(replaceDry.canCommit, true);
  assert.deepEqual(replaceDry.subjects, ["Mĩ thuật"], "Mỹ thuật must normalize to Mĩ thuật");
  assert.ok(replaceDry.willReplaceCount >= 1, "willReplaceCount must reflect existing Mĩ thuật rows");
  assert.ok(replaceDry.willLoseLinksCount >= 1, "willLoseLinksCount must warn about linked items");

  // Atomic 400 rollback on replace:true with error row
  await api(staff, "minlist/import", "POST", {
    rows: [
      { _row: 2, mon: "Mỹ thuật", stt: "TEST-1", name: "Giá vẽ thử nghiệm", norm: "01/GV", unit: "Cái", grades: "6" },
      { _row: 3, mon: "Môn không tồn tại", stt: "TEST-2", name: "Lỗi" },
    ],
    replace: true,
    dryRun: false,
  }, 400);
  assert.equal((await api(staff, "minlist")).items.length, countBeforeMl, "minlist replace rollback must delete 0 rows");

  // Intra-file duplicate ("Mỹ thuật" + "Mĩ thuật")
  const dupIntraDry = await api(staff, "minlist/import", "POST", {
    rows: [
      { _row: 2, mon: "Mỹ thuật", stt: "TEST-1", name: "Giá vẽ thử nghiệm", norm: "01/GV", unit: "Cái", grades: "6" },
      { _row: 3, mon: "Mĩ thuật", stt: "TEST-1", name: "Giá vẽ thử nghiệm", norm: "01/GV", unit: "Cái", grades: "6" },
    ],
    replace: false,
    dryRun: true,
  }, 200);
  assert.equal(dupIntraDry.canCommit, false);
  assert.equal(dupIntraDry.duplicates.length, 1, "Mỹ thuật and Mĩ thuật duplicate must be caught");
  await api(staff, "minlist/import", "POST", {
    rows: [
      { _row: 2, mon: "Mỹ thuật", stt: "TEST-1", name: "Giá vẽ thử nghiệm", norm: "01/GV", unit: "Cái", grades: "6" },
      { _row: 3, mon: "Mĩ thuật", stt: "TEST-1", name: "Giá vẽ thử nghiệm", norm: "01/GV", unit: "Cái", grades: "6" },
    ],
    replace: false,
    dryRun: false,
  }, 400);
  assert.equal((await api(staff, "minlist")).items.length, countBeforeMl);

  // DB duplicate in append mode
  await api(staff, "minlist/import", "POST", {
    rows: [{ _row: 2, mon: artItem.mon, stt: artItem.stt, name: artItem.name, norm: artItem.norm || "01/GV", unit: artItem.unit || "Cái" }],
    replace: false,
    dryRun: false,
  }, 400);
  assert.equal((await api(staff, "minlist")).items.length, countBeforeMl);

  // Clean atomic 200 commit on minlist
  const cleanMlCommit = await api(staff, "minlist/import", "POST", {
    rows: [
      { _row: 2, mon: "Mỹ thuật", stt: "API-W1", name: "Giá vẽ API W1", norm: "01/GV", unit: "Cái", grades: "6" },
    ],
    replace: false,
    dryRun: false,
  }, 200);
  assert.equal(cleanMlCommit.imported, 1);
  const mlAfterCommit = await api(staff, "minlist");
  assert.ok(mlAfterCommit.items.some((x) => x.mon === "Mĩ thuật" && x.name === "Giá vẽ API W1"), "minlist clean commit persisted");
  console.log("OK /api/minlist/import (cap + normalization + replace preview + intra/DB dup rollback + commit)");

  // 3c. Seed realistic maintenance, approved disposal, purchase, finished audit, and "Không áp dụng" minlist row
  const todayStr = new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
  const mCreated = await api(staff, "maintenance", "POST", {
    equipmentId: eq0.id, quantity: 1, source: "good", kind: "Sửa chữa", vendor: "Xưởng thử W1", content: "Hiệu chuẩn W1", date: todayStr,
  }, 201);
  await api(staff, `maintenance/${mCreated.id}/complete`, "POST", { repaired: 1, disposed: 0, cost: 320000, note: "Tốt" }, 200);

  const dCreated = await api(staff, "disposals", "POST", {
    equipmentId: eq1.id, quantity: 1, source: "good", reason: "Hư hỏng không sửa được", note: "Thử W1",
  }, 201);
  assert.equal(dCreated.value, 180000, "disposal value must be qty * unitPrice");
  await api(principal, `disposals/${dCreated.id}/decide`, "POST", { approve: true, decisionNo: "QĐ-W1/2026", note: "Duyệt W1" }, 200);

  await api(staff, "inventory/purchases", "POST", {
    supplier: "NCC Thử W1", date: todayStr, items: [{ equipmentId: eq0.id, quantity: 2, unitPrice: 120000 }],
  }, 201);
  // Restore eq0 price to 250000 if purchase updated it
  await api(staff, "inventory/prices/import", "POST", { rows: [{ _row: 2, id: eq0.id, unitPrice: 250000 }], dryRun: false }, 200);

  const audit = await api(staff, "audits", "POST", { equipmentIds: [eq0.id, eq1.id] }, 201);
  const eq0Now = (await api(staff, "inventory/equipment")).find((x) => x.id === eq0.id);
  await api(staff, `audits/${audit.id}`, "PATCH", { items: [{ equipmentId: eq0.id, countGood: eq0Now.qtyGood, countBroken: eq0Now.qtyBroken }] }, 200);
  await api(staff, `audits/${audit.id}/finish`, "POST", undefined, 200);

  const naTarget = mlAfterCommit.items.find((x) => x.mon === "Toán" && x.id !== artItem.id);
  assert(naTarget, "expected Toán minlist item for Không áp dụng test");
  await api(staff, `minlist/${naTarget.id}`, "PATCH", { siteState: "na" }, 200);

  // 4. Launch Playwright to download ALL exported Excel workbooks + run P1 #4/#5 UI round-trip checks
  browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(chromePath) ? chromePath : undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname !== "school.test") return route.abort();
    if (!u.pathname.startsWith("/api/")) {
      const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
      const fp = path.join(distDir, rel);
      const finalPath = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, "index.html");
      return route.fulfill({ status: 200, contentType: mime(finalPath), body: fs.readFileSync(finalPath) });
    }
    const upstream = await realFetch(`${apiBase}${u.pathname}${u.search}`, {
      method: req.method(),
      headers: { "Content-Type": req.headers()["content-type"] || "application/json", cookie: staff },
      body: ["GET", "HEAD"].includes(req.method()) ? undefined : req.postData(),
    });
    return route.fulfill({
      status: upstream.status,
      contentType: upstream.headers.get("content-type") || "application/json",
      body: Buffer.from(await upstream.arrayBuffer()),
    });
  });

  async function saveDownload(triggerFn, outName) {
    const [dl] = await Promise.all([page.waitForEvent("download"), triggerFn()]);
    const target = path.join(dlDir, outName);
    await dl.saveAs(target);
    return target;
  }

  // 4.1 InventoryTab exportList (16 cols) + priceTemplate
  await page.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr");
  assert.ok(await page.getByRole("button", { name: "Nhập đơn giá (Excel)" }).isVisible(), "Permanent toolbar button must be visible");
  const invXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất Excel" }).click(), "01-inventory-list.xlsx");
  const invWb = readXlsx(invXlsx);
  const invWs = invWb.Sheets["Danh mục thiết bị"];
  assert.equal(invWs["O2"].f, "(J2+K2+L2)*N2", "16-col InventoryTab exportList must put formula in col O");
  assert.equal(typeof invWs["O2"].v, "number");

  const tplXlsx = await saveDownload(() => page.getByRole("button", { name: "tải danh sách (Excel)" }).click(), "00-price-template.xlsx");

  // Round-trip 1 (exportList 16 cols N/O): modify row 2 price/year, keep Tổng cộng + remaining rows -> Preview Modal -> confirm!
  const editedInvPath = path.join(temp, "edited-inv.xlsx");
  invWs["N2"] = { t: "n", v: 456000, z: "#,##0" };
  invWs["H2"] = { t: "n", v: 2025, z: "0" };
  writeXlsx(invWb, editedInvPath);
  const invFileInput = page.locator('input[type="file"][accept=".xlsx,.xls,.csv"]');
  await invFileInput.setInputFiles(editedInvPath);
  const invDialog = page.getByRole("dialog", { name: "Xem trước nhập đơn giá (Excel)" });
  await invDialog.waitFor();
  assert.ok((await invDialog.textContent()).includes("Sẽ cập nhật"), "Preview modal must display Sẽ cập nhật");
  assert.match(await invDialog.locator("div.grid > div").nth(0).textContent(), /^1Sẽ cập nhật/);
  assert.match(await invDialog.locator("div.grid > div").nth(1).textContent(), /^[1-9]\d*Không đổi/);
  assert.match(await invDialog.locator("div.grid > div").nth(2).textContent(), /^[1-9]\d*Bỏ qua dòng tổng/);
  await invDialog.getByRole("button", { name: /Xác nhận cập nhật \(1\)/ }).click();
  await invDialog.waitFor({ state: "detached" });
  const rtId1 = invWs["B2"].v;
  const updatedInv1 = await api(staff, "inventory/equipment");
  assert.equal(updatedInv1.find((x) => x.id === rtId1).unitPrice, 456000, "Round-trip 1 price must persist");
  assert.equal(updatedInv1.find((x) => x.id === rtId1).yearInUse, 2025, "Round-trip 1 year must persist");

  // Round-trip 3 (priceTemplate blank rows classify as unchangedCount, and duplicate/invalid disables confirm)
  const tplWb = readXlsx(tplXlsx);
  const tplWs = tplWb.Sheets["Đơn giá"];
  tplWs["D2"] = { t: "n", v: 111000, z: "#,##0" }; // row 3+ left blank
  const editedTplPath = path.join(temp, "edited-tpl.xlsx");
  writeXlsx(tplWb, editedTplPath);
  await invFileInput.setInputFiles(editedTplPath);
  await invDialog.waitFor();
  assert.match(await invDialog.locator("div.grid > div").nth(0).textContent(), /^1Sẽ cập nhật/);
  assert.match(await invDialog.locator("div.grid > div").nth(1).textContent(), /^[1-9]\d*Không đổi/, "Blank rows in priceTemplate must classify as unchangedCount");
  assert.match(await invDialog.locator("div.grid > div").nth(3).textContent(), /^0Lỗi \/ không khớp/, "Blank rows must NOT be invalid");
  await invDialog.getByRole("button", { name: "Hủy" }).click();
  await invDialog.waitFor({ state: "detached" });

  // Duplicate/invalid file disables "Xác nhận cập nhật"
  const badPriceWb = XLSX.utils.book_new();
  const badPriceWs = XLSX.utils.aoa_to_sheet([
    ["Mã thiết bị", "Tên thiết bị", "Đơn giá (đ)"],
    [eq0.id, eq0.name, 123000],
    [eq0.id, eq0.name, 124000],
    [eq1.id, eq1.name, "khong-hop-le"],
  ]);
  XLSX.utils.book_append_sheet(badPriceWb, badPriceWs, "Đơn giá");
  const badPricePath = path.join(temp, "bad-price.xlsx");
  writeXlsx(badPriceWb, badPricePath);
  await invFileInput.setInputFiles(badPricePath);
  await invDialog.waitFor();
  assert.ok(await invDialog.getByRole("alert").isVisible(), "Error alert must be visible for duplicate/invalid price import");
  assert.equal(await invDialog.getByRole("button", { name: /Xác nhận cập nhật/ }).isDisabled(), true, "Confirm button must be disabled when errors exist");
  await invDialog.getByRole("button", { name: "Hủy" }).click();
  await invDialog.waitFor({ state: "detached" });

  // 4.2 BooksTab: assetBook (15 cols) + damageBook (8 cols split repair/disposal)
  await page.goto("http://school.test/#admin/so-sach", { waitUntil: "networkidle" });
  await page.waitForSelector("h1");
  const assetCard = page.locator("div.rounded-lg, div.border").filter({ has: page.getByRole("heading", { name: "Sổ quản lý thiết bị" }) }).first();
  const assetXlsx = await saveDownload(() => assetCard.getByRole("button", { name: "Xuất Excel" }).click(), "02-asset-book.xlsx");
  const assetWb = readXlsx(assetXlsx);
  const assetWs = assetWb.Sheets["Sổ quản lý thiết bị"];
  assert.equal(assetWs["N2"].f, "(I2+J2+K2)*M2", "15-col assetBook must put formula in col N");

  const damageCard = page.locator("div.rounded-lg, div.border").filter({ has: page.getByRole("heading", { name: "Sổ theo dõi sửa chữa, thanh lý" }) }).first();
  const damageXlsx = await saveDownload(() => damageCard.getByRole("button", { name: "Xuất Excel" }).click(), "03-damage-book.xlsx");

  // Codex P1 #4 CRITICAL CHECK (damageBook)
  const dmgWb = readXlsx(damageXlsx);
  const dmgWs = dmgWb.Sheets["Sửa chữa – thanh lý"];
  assert(dmgWs, "damageBook sheet 'Sửa chữa – thanh lý' must exist");
  const expectedDmgHeaders = ["STT", "Ngày", "Thiết bị", "Số lượng", "Nội dung", "Kết quả / ghi chú", "Chi phí sửa chữa (đ)", "Giá trị ghi giảm (đ)"];
  for (let c = 0; c < expectedDmgHeaders.length; c++) {
    const col = XLSX.utils.encode_col(c);
    assert.equal(dmgWs[`${col}1`]?.v, expectedDmgHeaders[c], `damageBook header ${col}1`);
  }
  const dmgRange = XLSX.utils.decode_range(dmgWs["!ref"]);
  const totRowNum = dmgRange.e.r + 1;
  assert.equal(dmgWs[`C${totRowNum}`]?.v, "Tổng cộng", "damageBook must end with Tổng cộng row");
  let maintRowCount = 0;
  let dispRowCount = 0;
  let expectedRepairSum = 0;
  let expectedDisposalSum = 0;
  for (let r = 2; r < totRowNum; r++) {
    const content = String(dmgWs[`E${r}`]?.v || "");
    const gCell = dmgWs[`G${r}`];
    const hCell = dmgWs[`H${r}`];
    const gEmpty = !gCell || gCell.t === "z" || gCell.v === "" || gCell.v == null;
    const hEmpty = !hCell || hCell.t === "z" || hCell.v === "" || hCell.v == null;
    if (content.startsWith("Ghi giảm:")) {
      dispRowCount++;
      assert.ok(gEmpty, `damageBook disposal row ${r} col G (repair cost) must be empty, got ${JSON.stringify(gCell)}`);
      assert.ok(hCell && typeof hCell.v === "number" && hCell.v > 0, `damageBook disposal row ${r} col H (disposal value) must be > 0`);
      expectedDisposalSum += hCell.v;
    } else {
      maintRowCount++;
      assert.ok(gCell && typeof gCell.v === "number" && gCell.v > 0, `damageBook maintenance row ${r} col G (repair cost) must be > 0`);
      assert.ok(hEmpty, `damageBook maintenance row ${r} col H (disposal value) must be empty, got ${JSON.stringify(hCell)}`);
      expectedRepairSum += gCell.v;
    }
  }
  assert.ok(maintRowCount >= 1, "damageBook must have >= 1 maintenance row");
  assert.ok(dispRowCount >= 1, "damageBook must have >= 1 disposal row");
  assert.equal(dmgWs[`G${totRowNum}`]?.f, `SUM(G2:G${totRowNum - 1})`, "damageBook col G total must be independent SUM");
  assert.equal(dmgWs[`H${totRowNum}`]?.f, `SUM(H2:H${totRowNum - 1})`, "damageBook col H total must be independent SUM");
  assert.equal(dmgWs[`G${totRowNum}`]?.v, expectedRepairSum, "damageBook repair SUM cached value");
  assert.equal(dmgWs[`H${totRowNum}`]?.v, expectedDisposalSum, "damageBook disposal SUM cached value");
  console.log("OK damageBook (8 headers + per-row G/H isolation + dual independent SUMs)");

  // Round-trip 2 (assetBook 15 cols M/N standardized headers "Nước sản xuất"/"Năm sử dụng"): modify price -> upload via InventoryTab -> commit!
  assert.equal(assetWs["F1"].v, "Nước sản xuất", "assetBook col F must be standardized 'Nước sản xuất'");
  assert.equal(assetWs["G1"].v, "Năm sử dụng", "assetBook col G must be standardized 'Năm sử dụng'");
  const editedAssetPath = path.join(temp, "edited-asset.xlsx");
  assetWs["M2"] = { t: "n", v: 567000, z: "#,##0" };
  assetWs["G2"] = { t: "n", v: 2022, z: "0" };
  writeXlsx(assetWb, editedAssetPath);
  await page.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr");
  await page.locator('input[type="file"][accept=".xlsx,.xls,.csv"]').setInputFiles(editedAssetPath);
  await invDialog.waitFor();
  await invDialog.getByRole("button", { name: /Xác nhận cập nhật \(/ }).click();
  await invDialog.waitFor({ state: "detached" });
  const rtId2 = assetWs["B2"].v;
  const updatedInv2 = await api(staff, "inventory/equipment");
  assert.equal(updatedInv2.find((x) => x.id === rtId2).unitPrice, 567000, "Round-trip 2 (assetBook) price must persist");
  assert.equal(updatedInv2.find((x) => x.id === rtId2).yearInUse, 2022, "Round-trip 2 (assetBook) yearInUse must persist");

  // Round-trip 2b: UTF-8 CSV without BOM with legacy short headers ("Năm SD", "Nước SX")
  // AND Vietnamese-formatted prices (Codex P0): 125.000 -> 125000, "12,50" -> 13, "1.234,56" -> 1235
  const rtId3 = assetWs["B3"].v;
  const rtId4 = assetWs["B4"].v;
  const csvNoBomPath = path.join(temp, "utf8-nobom-prices.csv");
  fs.writeFileSync(
    csvNoBomPath,
    [
      "Mã thiết bị,Tên thiết bị,Đơn giá (đ),Năm SD,Nước SX",
      `${rtId2},"${assetWs["C2"].v}",125.000,2023,Việt Nam`,
      `${rtId3},"${assetWs["C3"].v}","12,50",2023,Việt Nam`,
      `${rtId4},"${assetWs["C4"].v}","1.234,56",2023,Việt Nam`,
      "Tổng cộng,,126248,,",
    ].join("\n") + "\n",
    "utf8",
  );
  await page.locator('input[type="file"][accept=".xlsx,.xls,.csv"]').setInputFiles(csvNoBomPath);
  await invDialog.waitFor();
  await invDialog.getByRole("button", { name: /Xác nhận cập nhật \(3\)/ }).click();
  await invDialog.waitFor({ state: "detached" });
  const updatedInvCsv = await api(staff, "inventory/equipment");
  assert.equal(updatedInvCsv.find((x) => x.id === rtId2).unitPrice, 125000, "VN CSV '125.000' must persist as 125000 (not 125)");
  assert.equal(updatedInvCsv.find((x) => x.id === rtId2).yearInUse, 2023, "UTF-8 CSV legacy 'Năm SD' must persist");
  assert.equal(updatedInvCsv.find((x) => x.id === rtId3).unitPrice, 13, 'VN CSV "12,50" must persist as 13 (not 1250)');
  assert.equal(updatedInvCsv.find((x) => x.id === rtId4).unitPrice, 1235, 'VN CSV "1.234,56" must persist as 1235 (not 1)');

  // 4.3 ReportsTab (with disposedValue row separate from maintenanceCost)
  await page.goto("http://school.test/#admin/bao-cao", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("Xuất Excel"):not([disabled])');
  const repXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất Excel" }).click(), "04-reports.xlsx");
  const repWb = readXlsx(repXlsx);
  const sumAoA = XLSX.utils.sheet_to_json(repWb.Sheets["Tổng hợp"], { header: 1 });
  const maintRow = sumAoA.find((r) => r[0] === "Chi bảo trì (đ)");
  const dispRow = sumAoA.find((r) => r[0] === "Giá trị ghi giảm (đ)");
  assert.ok(maintRow && maintRow[1] === 320000, `ReportsTab Chi bảo trì (đ) expected 320000, got ${JSON.stringify(maintRow)}`);
  assert.ok(dispRow && dispRow[1] === 180000, `ReportsTab Giá trị ghi giảm (đ) expected 180000, got ${JSON.stringify(dispRow)}`);

  // 4.4 DisposalsTab
  await page.goto("http://school.test/#admin/ghi-giam", { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr");
  const dispXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất Excel" }).click(), "05-disposals.xlsx");
  assert.equal(readXlsx(dispXlsx).Sheets["Ghi giảm"]["G2"].f, "C2*F2");

  // 4.5 YearEndReportTab
  await page.goto("http://school.test/#admin/cuoi-nam", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("Xuất Excel")');
  const yeXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất Excel" }).click(), "06-year-end.xlsx");
  assert.equal(readXlsx(yeXlsx).Sheets["TT38"]["E2"].f, "SUM(A2:D2)");

  // 4.6 AuditTab
  await page.goto("http://school.test/#admin/kiem-ke", { waitUntil: "networkidle" });
  await page.waitForSelector("button");
  await page.getByRole("button", { name: /Xem biên bản|Tiếp tục/ }).first().click();
  await page.waitForSelector('button:has-text("Xuất Excel")');
  const audXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất Excel" }).click(), "07-audit.xlsx");
  const audWs = readXlsx(audXlsx).Sheets["Biên bản kiểm kê"];
  assert.equal(audWs["I2"].f, "MAX(0,E2-G2)+F2");
  assert.equal(audWs["L2"].f, "J2+K2-I2");

  // 4.7 CsdlExportTab
  await page.goto("http://school.test/#admin/du-lieu-nganh", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("Xuất tệp Excel")');
  const csdlXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất tệp Excel" }).click(), "08-csdl.xlsx");
  assert.equal(readXlsx(csdlXlsx).Sheets["Mức đáp ứng TT38"]["G2"].f, "IFERROR(C2/B2,0)");
  assert.equal(readXlsx(csdlXlsx).Sheets["Mức đáp ứng TT38"]["G2"].z, "0%");

  // 4.8 MinlistTab exportReport (2 sheets: Tổng hợp theo môn + Chi tiết 16 cols + IF formula) + Round-trip 4
  await page.goto("http://school.test/#admin/toi-thieu", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("Xuất báo cáo mức đáp ứng")');
  const mlXlsx = await saveDownload(() => page.getByRole("button", { name: "Xuất báo cáo mức đáp ứng" }).click(), "09-minlist.xlsx");
  const mlWb = readXlsx(mlXlsx);
  assert.deepEqual(mlWb.SheetNames, ["Tổng hợp theo môn", "Chi tiết"]);
  assert.equal(mlWb.Sheets["Tổng hợp theo môn"]["G2"].f, "IFERROR(C2/B2,0)");
  assert.equal(mlWb.Sheets["Chi tiết"]["M2"].f, 'IF(N2="Không áp dụng",0,MAX(0,K2-L2))');

  const mlInput = page.locator('input[type="file"][accept=".xlsx,.xls,.csv"]');
  const mlDialog = page.locator('[role="dialog"][aria-label="Xem trước nhập TT38"]');

  // Round-trip 4a: multi-sheet workbook with duplicate row blocks commit in append mode
  const detailAoA = XLSX.utils.sheet_to_json(mlWb.Sheets["Chi tiết"], { header: 1 });
  const dupMlWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(dupMlWb, mlWb.Sheets["Tổng hợp theo môn"], "Tổng hợp theo môn");
  XLSX.utils.book_append_sheet(dupMlWb, XLSX.utils.aoa_to_sheet([detailAoA[0], detailAoA[1]]), "Chi tiết");
  const dupMlPath = path.join(temp, "dup-minlist.xlsx");
  writeXlsx(dupMlWb, dupMlPath);
  await mlInput.setInputFiles(dupMlPath);
  await mlDialog.waitFor();
  assert.ok(await mlDialog.getByRole("alert").isVisible(), "Duplicate row in Minlist preview must show error alert");
  assert.equal(await mlDialog.getByRole("button", { name: /Xác nhận nhập/ }).isDisabled(), true, "Confirm must be disabled on duplicate in append mode");
  await mlDialog.getByRole("button", { name: "Hủy" }).click();
  await mlDialog.waitFor({ state: "detached" });

  // Round-trip 4b: multi-sheet workbook (sheet 0 = Tổng hợp, sheet 1 = Chi tiết) -> auto-picks Chi tiết, mode toggle shows willReplaceCount & willLoseLinksCount warning, replace commit succeeds!
  const rtMlWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(rtMlWb, mlWb.Sheets["Tổng hợp theo môn"], "Tổng hợp theo môn");
  const rtDetailWs = XLSX.utils.aoa_to_sheet([
    detailAoA[0],
    ["Mỹ thuật", "RT-99", "Nhóm thử", "Chủ đề thử", "Thiết bị TT38 round-trip W1", "Minh họa", "GV", "Bộ", "01/GV", "6", 1, 0, 1, "Chưa có", "", "Round-trip"],
    ["Tổng cộng", "", "", "", "", "", "", "", "", "", 1, 0, 1, "", "", ""],
  ]);
  XLSX.utils.book_append_sheet(rtMlWb, rtDetailWs, "Chi tiết");
  const rtMlPath = path.join(temp, "rt-minlist.xlsx");
  writeXlsx(rtMlWb, rtMlPath);

  await mlInput.setInputFiles(rtMlPath);
  await mlDialog.waitFor();
  assert.ok((await mlDialog.innerText()).includes("1\nDòng tổng bỏ qua"), "TT38 preview modal must include client-skipped summary row count");
  // Switch to replace mode to verify willReplaceCount & willLoseLinksCount warning
  const replaceRadio = mlDialog.getByLabel("Thay thế danh mục của các môn trong file");
  await replaceRadio.click();
  await mlDialog.getByRole("alert").waitFor();
  assert.equal(await replaceRadio.isChecked(), true, "Replace radio must become checked after dryRun");
  assert.ok((await mlDialog.getByRole("alert").textContent()).includes("sẽ làm mất liên kết kho"), "Replace mode must warn about willLoseLinksCount");
  await mlDialog.getByRole("button", { name: /Xác nhận nhập \(1 dòng\)/ }).click();
  await mlDialog.waitFor({ state: "detached" });
  const mlAfterRt = await api(staff, "minlist");
  assert.ok(mlAfterRt.items.some((x) => x.mon === "Mĩ thuật" && x.name === "Thiết bị TT38 round-trip W1"), "Minlist round-trip must import from 'Chi tiết', normalize Mỹ thuật -> Mĩ thuật, skip Tổng cộng, and commit replace");

  // 4.9 RBAC check: "Nhập đơn giá (Excel)" must be HIDDEN for viewOnlyAdmin (hieutruong + viewOnlyAdmin cap)
  const pCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pPage = await pCtx.newPage();
  await pPage.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname !== "school.test") return route.abort();
    if (!u.pathname.startsWith("/api/")) {
      const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
      const fp = path.join(distDir, rel);
      const finalPath = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, "index.html");
      return route.fulfill({ status: 200, contentType: mime(finalPath), body: fs.readFileSync(finalPath) });
    }
    const upstream = await realFetch(`${apiBase}${u.pathname}${u.search}`, {
      method: req.method(),
      headers: { "Content-Type": req.headers()["content-type"] || "application/json", cookie: principal },
      body: ["GET", "HEAD"].includes(req.method()) ? undefined : req.postData(),
    });
    return route.fulfill({
      status: upstream.status,
      contentType: upstream.headers.get("content-type") || "application/json",
      body: Buffer.from(await upstream.arrayBuffer()),
    });
  });
  await pPage.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await pPage.waitForSelector("h1");
  assert.equal(await pPage.getByRole("button", { name: "Nhập đơn giá (Excel)" }).count(), 0, "Nhập đơn giá (Excel) must be hidden for hieutruong");
  await pCtx.close();

  // Also test InventoryTab directly with viewOnlyAdmin: true capability flag
  const voCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const voPage = await voCtx.newPage();
  await voPage.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname !== "school.test") return route.abort();
    if (!u.pathname.startsWith("/api/")) {
      const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
      const fp = path.join(distDir, rel);
      const finalPath = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, "index.html");
      return route.fulfill({ status: 200, contentType: mime(finalPath), body: fs.readFileSync(finalPath) });
    }
    if (u.pathname === "/api/me/capabilities") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ principalConfigured: true, canDecide: true, canOperate: false, canLibrary: false, viewOnlyAdmin: true }),
      });
    }
    const upstream = await realFetch(`${apiBase}${u.pathname}${u.search}`, {
      method: req.method(),
      headers: { "Content-Type": req.headers()["content-type"] || "application/json", cookie: staff },
      body: ["GET", "HEAD"].includes(req.method()) ? undefined : req.postData(),
    });
    return route.fulfill({
      status: upstream.status,
      contentType: upstream.headers.get("content-type") || "application/json",
      body: Buffer.from(await upstream.arrayBuffer()),
    });
  });
  await voPage.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await voPage.waitForSelector("tbody tr");
  assert.equal(await voPage.getByRole("button", { name: "Nhập đơn giá (Excel)" }).count(), 0, "Nhập đơn giá (Excel) must be hidden when caps.viewOnlyAdmin is true");
  await voCtx.close();

  assert.equal(pageErrors.length, 0, `Unexpected pageErrors: ${JSON.stringify(pageErrors)}`);

  // 5. Run dual-pass Python openpyxl + independent formula recomputation on ALL downloaded workbooks
  const allXlsx = fs.readdirSync(dlDir).filter((f) => f.endsWith(".xlsx")).sort().map((f) => path.join(dlDir, f));
  assert.equal(allXlsx.length, 10, `Expected 10 downloaded .xlsx files (9 formula workbooks + priceTemplate), got ${allXlsx.length}`);
  const pyOut = execFileSync("python", [path.join(repoRoot, "kiem-thu", "w1-openpyxl-check.py"), ...allXlsx], { encoding: "utf8" });
  console.log(pyOut.trim());
  console.log("PASS w1-excel-verify (unit + API + rollback + 10 workbooks + openpyxl dual-pass + recomputation + round-trip UI + RBAC)");
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(os.tmpdir());
  const p = path.resolve(temp);
  if (path.dirname(p) === path.resolve(os.tmpdir()) && path.basename(p).startsWith("w1-excel-verify-")) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}
