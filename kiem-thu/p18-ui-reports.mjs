import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const pwPath = "C:/Users/phamn/chup-giao-dien/pw/node_modules/playwright/index.mjs";
const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { chromium } = await import(pathToFileURL(pwPath).href);
const XLSX = await import("xlsx").catch(() => null);

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const backendSrc = path.join(repoRoot, "backend");
const distDir = path.join(repoRoot, "dist");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "p18-ui-reports-"));

process.env = {
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  NODE_ENV: "test",
  TEST_ACCOUNTS: "1",
  DATABASE_URL: "",
  AI_PROVIDER: "off",
  SERPAPI_KEY: "test-only",
};

let server;
let browser;
const realFetch = globalThis.fetch;

try {
  for (const f of fs.readdirSync(backendSrc)) {
    if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f)) {
      fs.cpSync(path.join(backendSrc, f), path.join(temp, f), { recursive: true });
    }
  }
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
    await new Promise((r) => setTimeout(r, 100));
  }

  // Login via API to get session cookie
  const loginRes = await realFetch(`${apiBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "nhanvientb", password: "Test@2026" }),
  });
  assert.equal(loginRes.status, 200, "login nhanvientb");
  const setCookie = loginRes.headers.get("set-cookie");
  assert(setCookie, "missing set-cookie");
  const cookiePair = setCookie.split(";")[0];

  const mime = (p) => {
    if (p.endsWith(".html")) return "text/html; charset=utf-8";
    if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
    if (p.endsWith(".css")) return "text/css; charset=utf-8";
    if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
    if (p.endsWith(".png")) return "image/png";
    if (p.endsWith(".svg")) return "image/svg+xml";
    return "application/octet-stream";
  };

  browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(chromePath) ? chromePath : undefined,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  let reportMode = "fail-once";
  let failedOnce = false;
  let hk1DelayHit = false;
  let hk2FastHit = false;

  await page.route("**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname !== "school.test") return route.abort();

    if (!u.pathname.startsWith("/api/")) {
      const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
      const filePath = path.join(distDir, rel);
      const finalPath = fs.existsSync(filePath) && fs.statSync(filePath).isFile()
        ? filePath
        : path.join(distDir, "index.html");
      return route.fulfill({
        status: 200,
        contentType: mime(finalPath),
        body: fs.readFileSync(finalPath),
      });
    }

    if (u.pathname === "/api/reports") {
      if (reportMode === "fail-once" && !failedOnce) {
        failedOnce = true;
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Lỗi máy chủ thử nghiệm" }),
        });
      }
      if (reportMode === "race") {
        const from = u.searchParams.get("from") || "";
        const to = u.searchParams.get("to") || "";
        const makeReport = (records, qs) => ({
          from,
          to,
          summary: {
            records,
            pending: 0,
            approved: 0,
            ready: 0,
            borrowing: 0,
            returned: records,
            rejected: 0,
            teachers: 1,
            lateReturns: 0,
            overdueNow: 0,
            damaged: 0,
            lost: 0,
            compensation: 0,
            purchaseTotal: 0,
            maintenanceCost: 0,
            inventoryValue: 0,
          },
          qualityStats: qs,
          bySubject: [],
          byGroup: [],
          byEquipment: [],
          unusedEquipment: [],
          manualRecords: 0,
          usageBySubject: [],
          byTeacher: [],
          records: [],
          inventory: [],
          invBySubject: [],
          purchases: [],
          maintenance: [],
        });

        if (from.startsWith("01/09/")) {
          hk1DelayHit = true;
          await new Promise((r) => setTimeout(r, 600));
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(makeReport(111, {
              extensionCount: 1,
              earlyReturnCount: 0,
              feedbackCount: 1,
              feedbackByCondition: { "Tốt": 1, "Cần kiểm tra": 0, "Hỏng nhẹ": 0 },
            })),
          });
        }
        if (from.startsWith("16/01/")) {
          hk2FastHit = true;
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(makeReport(222, {
              extensionCount: 4,
              earlyReturnCount: 3,
              feedbackCount: 2,
              feedbackByCondition: { "Tốt": 1, "Cần kiểm tra": 1, "Hỏng nhẹ": 0 },
            })),
          });
        }
      }
    }

    const headers = { cookie: cookiePair };
    const ct = req.headers()["content-type"];
    if (ct) headers["content-type"] = ct;
    const res = await realFetch(`${apiBase}${u.pathname}${u.search}`, {
      method: req.method(),
      headers,
      body: req.postDataBuffer() || undefined,
    });
    const body = Buffer.from(await res.arrayBuffer());
    return route.fulfill({
      status: res.status,
      contentType: res.headers.get("content-type") || "application/json",
      body,
    });
  });

  await page.goto("http://school.test/");
  const consentBtn = page.getByRole("button", { name: "Tôi đã đọc và đồng ý" });
  if (await consentBtn.waitFor({ state: "visible", timeout: 5000 }).then(() => true).catch(() => false)) {
    await consentBtn.click();
    await consentBtn.waitFor({ state: "hidden" });
  }
  await page.getByRole("button", { name: "Kế hoạch – báo cáo" }).click();
  await page.getByRole("button", { name: "Báo cáo tổng hợp" }).click();

  // 1) Initial load error shows error + Retry button, NOT loading status
  const retryBtn = page.getByRole("button", { name: "Thử lại" });
  await retryBtn.waitFor({ state: "visible" });
  assert.equal(await page.getByText("Đang tổng hợp số liệu báo cáo…").count(), 0, "Must not show loading when initial fetch failed");
  assert.equal(await page.getByText("Lỗi máy chủ thử nghiệm").count() > 0, true, "Must show server error message");
  assert.equal(await page.getByRole("button", { name: "Xuất Excel" }).isDisabled(), true, "Export must be disabled on initial error");

  reportMode = "real";
  await retryBtn.click();
  await page.getByText("Chất lượng sử dụng thiết bị trong kỳ").waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Xuất Excel" }).isDisabled(), false, "Export should be enabled after retry succeeds");

  // 2) Rapid semester switch: delayed HK1 must NOT overwrite fast HK2
  reportMode = "race";
  await page.getByRole("button", { name: "Học kỳ I", exact: true }).click();
  await page.waitForTimeout(50);
  await page.getByRole("button", { name: "Học kỳ II", exact: true }).click();
  await page.waitForTimeout(950);
  assert.equal(hk1DelayHit, true, "HK1 request should have been intercepted");
  assert.equal(hk2FastHit, true, "HK2 request should have been intercepted");
  const kpiText = await page.locator("div.text-2xl").first().innerText();
  assert.equal(kpiText.trim(), "222", `Expected HK2 (222) to stay displayed, got ${kpiText}`);
  assert.equal(await page.getByRole("button", { name: "Học kỳ II", exact: true }).getAttribute("aria-pressed"), "true");

  // 3) Invalid date range: error shown, stale KPI/qualityStats hidden & Export button disabled
  reportMode = "real";
  await page.locator("#r-from").fill("2040-01-01");
  await page.locator("#r-to").fill("2027-05-31");
  await page.getByText("Khoảng ngày không hợp lệ: Từ ngày phải nhỏ hơn hoặc bằng Đến ngày.").waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Xuất Excel" }).isDisabled(), true, "Export must be disabled on invalid date range");
  assert.equal(await page.getByText("Chất lượng sử dụng thiết bị trong kỳ").count(), 0, "Stale qualityStats must be hidden on invalid range");
  assert.equal(await page.locator("div.text-2xl").count(), 0, "Stale KPI cards must be hidden on invalid range");

  // 3b) API 500 when switching to a new valid period: stale KPI/qualityStats hidden, Retry shown
  await page.getByRole("button", { name: /Năm học/ }).click();
  await page.getByText("Chất lượng sử dụng thiết bị trong kỳ").waitFor({ state: "visible" });
  reportMode = "fail-once";
  failedOnce = false;
  await page.getByRole("button", { name: "Tháng này", exact: true }).click();
  await page.getByRole("button", { name: "Thử lại" }).waitFor({ state: "visible" });
  assert.equal(await page.getByText("Chất lượng sử dụng thiết bị trong kỳ").count(), 0, "Stale qualityStats must be hidden on API error");
  assert.equal(await page.locator("div.text-2xl").count(), 0, "Stale KPI cards must be hidden on API error");
  assert.equal(await page.getByRole("button", { name: "Xuất Excel" }).isDisabled(), true, "Export must be disabled on API error");
  reportMode = "real";
  await page.getByRole("button", { name: "Thử lại" }).click();
  await page.getByText("Chất lượng sử dụng thiết bị trong kỳ").waitFor({ state: "visible" });

  // 4) Valid period -> Export Excel works & includes qualityStats
  await page.getByRole("button", { name: /Năm học/ }).click();
  const exportBtn = page.getByRole("button", { name: "Xuất Excel" });
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Xuất Excel");
    return btn && !btn.disabled;
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    exportBtn.click(),
  ]);
  const filename = download.suggestedFilename();
  assert.match(filename, /^Bao-cao-thiet-bi_\d{2}-\d{2}-\d{4}_\d{2}-\d{2}-\d{4}\.xlsx$/, `Unexpected filename: ${filename}`);

  if (XLSX) {
    const savePath = path.join(temp, filename);
    await download.saveAs(savePath);
    const wb = XLSX.read(fs.readFileSync(savePath), { type: "buffer" });
    const summarySheet = wb.Sheets["Tổng hợp"];
    assert(summarySheet, "Missing Tổng hợp sheet");
    const rows = XLSX.utils.sheet_to_json(summarySheet);
    const labels = rows.map((row) => row["Chỉ tiêu"]);
    assert(labels.includes("Số lần gia hạn"), "Excel missing Số lần gia hạn");
    assert(labels.includes("Số phiếu báo trả sớm"), "Excel missing Số phiếu báo trả sớm");
    assert(labels.includes("Đánh giá sau sử dụng (Tốt / Cần kiểm tra / Hỏng nhẹ)"), "Excel missing Đánh giá sau sử dụng");
  }

  // Mobile overflow check (390px)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false, "Mobile 390px must not overflow horizontally");

  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  console.log("PASS p18-ui-reports");
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  process.chdir(repoRoot);
  fs.rmSync(temp, { recursive: true, force: true });
}
