import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const pwPath = "C:/Users/phamn/chup-giao-dien/pw/node_modules/playwright/index.mjs";
const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { chromium } = await import(pathToFileURL(pwPath).href);

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const backendSrc = path.join(repoRoot, "backend");
const distDir = path.join(repoRoot, "dist");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w1-print-verify-"));
const pdfDir = path.join(temp, "pdfs");
fs.mkdirSync(pdfDir, { recursive: true });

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

function checkPdf(pdfPath, minPages, orientation, requiredTokens) {
  const out = execFileSync(
    "python",
    [
      path.join(repoRoot, "kiem-thu", "w1-pdf-check.py"),
      pdfPath,
      String(minPages),
      orientation,
      ...requiredTokens,
    ],
    { encoding: "utf8" },
  );
  console.log(out.trim());
}

let server;
let browser;
const realFetch = globalThis.fetch;

try {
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
    await new Promise((r) => setTimeout(r, 100));
  }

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
  const teacher = await api("", "auth/login", "POST", { username: "giaovien", password: "Test@2026" });
  const meta = await api("", "privacy/meta");
  await api(staff, "privacy/consent", "POST", { version: meta.version });
  await api(principal, "privacy/consent", "POST", { version: meta.version });
  await api(teacher, "privacy/consent", "POST", { version: meta.version });

  const inv = await api(staff, "inventory/equipment");
  assert(inv.length >= 25, `Expected >= 25 equipment items, got ${inv.length}`);

  const goodPool = inv.filter((e) => (e.qtyGood || 0) >= 1 && (e.unitPrice || 0) > 0);
  const maintPool = goodPool.length >= 50 ? goodPool : inv.filter((e) => (e.qtyGood || 0) >= 1);
  assert(maintPool.length >= 50, `Need >= 50 equipment items with qtyGood >= 1, got ${maintPool.length}`);

  const now = new Date();
  const todayVn = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;

  // Seed 48 Vietnamese-diacritic maintenance entries + complete first 2 with repair cost so damageBook has repair cost AND >= 3 pages
  for (let i = 0; i < 48; i++) {
    const eq = maintPool[i];
    const m = await api(staff, "maintenance", "POST", {
      equipmentId: eq.id,
      quantity: 1,
      source: "good",
      kind: "Sửa chữa",
      vendor: `Tổ kỹ thuật số ${i + 1}`,
      content: `Kiểm định, hiệu chuẩn thiết bị dạy học đợt ${i + 1} – Phòng thí nghiệm THCS Lê Độ`,
      date: todayVn,
    }, 201);
    if (i < 2) {
      await api(staff, `maintenance/${m.id}/complete`, "POST", {
        repaired: 1,
        disposed: 0,
        cost: 250000,
        note: `Đã kiểm định, thay linh kiện đợt ${i + 1}`,
      }, 200);
    }
  }

  // Seed 1 approved disposal via hieutruong so damageBook has BOTH repair cost and disposal value
  const dispTarget = maintPool[48];
  const dispReq = await api(staff, "disposals", "POST", {
    equipmentId: dispTarget.id,
    quantity: 1,
    source: "good",
    reason: "Thanh lý",
    note: "Thanh lý thiết bị cũ hết khấu hao",
    date: todayVn,
  }, 201);
  assert.equal(dispReq.status, "Chờ duyệt", "Disposal created by staff must await principal approval");
  const dispApproved = await api(principal, `disposals/${dispReq.id}/decide`, "POST", {
    approve: true,
    decisionNo: "12/QĐ-THCSLĐ",
    note: "Đồng ý thanh lý theo biên bản kiểm tra",
  }, 200);
  assert.equal(dispApproved.status, "Đã duyệt");

  // Seed 1 active borrow + 1 audit discrepancy on an item with qtyGood >= 2 so printLossMinutes renders BOTH tables
  const lossTarget = inv.find((e) => (e.qtyGood || 0) >= 2 && !maintPool.slice(0, 49).some((x) => x.id === e.id))
    || inv.find((e) => (e.qtyGood || 0) >= 2);
  assert(lossTarget, "Need at least 1 equipment item with qtyGood >= 2 for audit loss minutes");
  const futureDate = new Date(Date.now() + 3 * 86400_000);
  const futureVn = `${String(futureDate.getDate()).padStart(2, "0")}/${String(futureDate.getMonth() + 1).padStart(2, "0")}/${futureDate.getFullYear()}`;
  const loan = await api(teacher, "records", "POST", {
    subjectId: lossTarget.subjectId,
    teacherName: "GV Kiểm thử thất thoát",
    className: "8/1",
    equipment: lossTarget.name,
    items: [{ equipmentId: lossTarget.id, quantity: 1 }],
    borrowDate: futureVn,
    returnDate: futureVn,
    periods: ["S2"],
    urgentReason: "Kiểm thử in biên bản mất",
  }, 201);
  await api(staff, `records/${loan.id}/status`, "PATCH", { status: "Đã duyệt" }, 200);
  await api(staff, `records/${loan.id}/status`, "PATCH", { status: "Sẵn sàng" }, 200);
  await api(staff, `records/${loan.id}/status`, "PATCH", { status: "Mượn" }, 200);

  const au = await api(staff, "audits", "POST", {
    equipmentIds: [lossTarget.id],
    title: "Kiểm kê kiểm thử in biên bản mất",
  }, 201);
  const auItem = au.items[0];
  const expectedInRoom = Math.max(0, auItem.sysGood - auItem.out) + auItem.sysBroken;
  assert(expectedInRoom >= 1, "Audit target must have >= 1 expected item in room");
  await api(staff, `audits/${au.id}`, "PATCH", {
    items: [{
      equipmentId: lossTarget.id,
      countGood: Math.max(0, expectedInRoom - 1 - auItem.sysBroken),
      countBroken: auItem.sysBroken,
      note: "Thiếu 1 thiết bị khi kiểm kê phòng thí nghiệm",
    }],
  }, 200);
  await api(staff, `audits/${au.id}/finish`, "POST", {}, 200);

  browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(chromePath) ? chromePath : undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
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

  async function capturePrintPopupHtml(triggerFn) {
    await page.evaluate(() => {
      window.__printCapture = { html: "", closed: false };
      window.__origOpen = window.open;
      window.open = () => ({
        closed: false,
        document: {
          title: "",
          readyState: "complete",
          open() { window.__printCapture.html = ""; },
          write(s) { window.__printCapture.html += s; },
          close() {},
        },
        focus() {},
        print() {},
        addEventListener() {},
        requestAnimationFrame(cb) { cb(0); },
        close() { this.closed = true; },
      });
    });
    await triggerFn();
    await page.waitForFunction(() => {
      const h = window.__printCapture.html;
      return h.includes("</html>") && !h.includes("Đang chuẩn bị") && !h.includes("Đang tạo");
    }, { timeout: 12000 });
    return page.evaluate(() => {
      window.open = window.__origOpen;
      return window.__printCapture.html;
    });
  }

  async function renderAndVerifyPrintHtml(
    html,
    { pdfName, landscape, minPages, requiredTokens, checkQr = false, minImgs = 1, checkTwoTables = false },
  ) {
    const p = await context.newPage();
    await p.setContent(html, { waitUntil: "load" });
    await p.emulateMedia({ media: "print" });
    const domCheck = await p.evaluate(() => {
      const tables = Array.from(document.querySelectorAll("table"));
      const thead = document.querySelector("thead");
      const tr = document.querySelector("tbody tr");
      const sign = document.querySelector(".sign, .sig");
      const bar = document.querySelector(".bar");
      const imgs = Array.from(document.querySelectorAll("img"));
      const qrCard = document.querySelector(".l");
      const headerCells = Array.from(document.querySelectorAll("thead th")).map((x) => x.textContent?.trim() || "");
      return {
        lang: document.documentElement.lang,
        tableCount: tables.length,
        allTablesHaveHeadAndBody: tables.every((t) => Boolean(t.querySelector("thead")) && Boolean(t.querySelector("tbody"))),
        allTheadsRepeat: Array.from(document.querySelectorAll("thead")).every((th) => getComputedStyle(th).display === "table-header-group"),
        hasThead: Boolean(thead),
        theadDisplay: thead ? getComputedStyle(thead).display : null,
        trBreakInside: tr ? getComputedStyle(tr).breakInside : null,
        signBreakInside: sign ? getComputedStyle(sign).breakInside : null,
        barDisplay: bar ? getComputedStyle(bar).display : null,
        imgCount: imgs.length,
        allImgsDataPng: imgs.every((i) => i.src.startsWith("data:image/png;base64,")),
        allImgsLoaded: imgs.every((i) => i.complete && i.naturalWidth > 0),
        qrCardBreakInside: qrCard ? getComputedStyle(qrCard).breakInside : null,
        headerCells,
        hasAtPage: /@page\s*\{/.test(document.head.innerHTML) || Array.from(document.styleSheets).some((ss) => {
          try { return Array.from(ss.cssRules).some((r) => r.type === 6 || r.constructor?.name === "CSSPageRule"); } catch { return false; }
        }),
      };
    });

    assert.equal(domCheck.lang, "vi", `${pdfName}: <html lang="vi"> required`);
    assert.equal(domCheck.hasAtPage, true, `${pdfName}: @page rule required`);
    if (domCheck.barDisplay !== null) assert.equal(domCheck.barDisplay, "none", `${pdfName}: .bar must hide in print`);
    if (domCheck.hasThead) {
      assert.equal(domCheck.theadDisplay, "table-header-group", `${pdfName}: thead must repeat`);
      assert.equal(domCheck.allTheadsRepeat, true, `${pdfName}: all theads must repeat`);
    }
    if (domCheck.trBreakInside !== null) assert.equal(domCheck.trBreakInside, "avoid", `${pdfName}: tr must avoid split`);
    if (domCheck.signBreakInside !== null) assert.equal(domCheck.signBreakInside, "avoid", `${pdfName}: signature block must avoid split`);
    if (checkTwoTables) {
      assert.equal(domCheck.tableCount, 2, `${pdfName}: expected 2 tables (lost equipment + trace candidates)`);
      assert.equal(domCheck.allTablesHaveHeadAndBody, true, `${pdfName}: both tables must have <thead> and <tbody>`);
    }
    if (checkQr) {
      assert(domCheck.imgCount >= minImgs, `${pdfName}: expected >= ${minImgs} QR <img> tags, got ${domCheck.imgCount}`);
      assert.equal(domCheck.allImgsDataPng, true, `${pdfName}: all QR <img> src must be data:image/png;base64`);
      assert.equal(domCheck.allImgsLoaded, true, `${pdfName}: all QR <img> tags must decode with naturalWidth > 0`);
      if (domCheck.qrCardBreakInside !== null) assert.equal(domCheck.qrCardBreakInside, "avoid", `${pdfName}: .l QR label must avoid split`);
    }

    const pdfPath = path.join(pdfDir, pdfName);
    await p.pdf({ path: pdfPath, format: "A4", landscape, printBackground: true, preferCSSPageSize: true });
    await p.close();
    checkPdf(pdfPath, minPages, landscape ? "landscape" : "portrait", requiredTokens);
    return domCheck;
  }

  // 1. assetBook (A4 landscape PDF, >= 3 pages)
  await page.goto("http://school.test/#admin/so-sach", { waitUntil: "networkidle" });
  await page.waitForSelector("h2");
  const assetHtml = await capturePrintPopupHtml(() =>
    page.locator("div").filter({ has: page.locator("h2", { hasText: /^Sổ quản lý thiết bị$/ }) }).last().getByRole("button", { name: "Xem & in" }).click()
  );
  await renderAndVerifyPrintHtml(assetHtml, {
    pdfName: "01-asset-book-landscape.pdf",
    landscape: true,
    minPages: 3,
    requiredTokens: ["TRƯỜNG THCS LÊ ĐỘ", "SỔ QUẢN LÝ THIẾT BỊ", "Tổng cộng"],
  });

  // 2. damageBook (A4 landscape PDF, >= 3 pages, split repair/disposal columns + both non-zero totals)
  const damageHtml = await capturePrintPopupHtml(() =>
    page.locator("div").filter({ has: page.locator("h2", { hasText: /^Sổ theo dõi sửa chữa, thanh lý$/ }) }).last().getByRole("button", { name: "Xem & in" }).click()
  );
  const dmgDom = await renderAndVerifyPrintHtml(damageHtml, {
    pdfName: "02-damage-book-landscape.pdf",
    landscape: true,
    minPages: 3,
    requiredTokens: ["TRƯỜNG THCS LÊ ĐỘ", "Chi phí sửa chữa (đ)", "Giá trị ghi giảm (đ)", "500.000", "12/QĐ-THCSLĐ", "Tổng cộng"],
  });
  assert.equal(dmgDom.headerCells.length, 8, `damageBook must have 8 columns, got ${JSON.stringify(dmgDom.headerCells)}`);
  assert.equal(dmgDom.headerCells[6], "Chi phí sửa chữa (đ)");
  assert.equal(dmgDom.headerCells[7], "Giá trị ghi giảm (đ)");

  // 3. Empty grouped borrowBook (A4 landscape): empty-state colspan="16" (head.length - 1, not 17) + cover .cover
  const emptyBorrowHtml = await capturePrintPopupHtml(async () => {
    await page.locator("#b-from").fill("2099-01-01");
    await page.locator("#b-to").fill("2099-01-02");
    await page.locator("div").filter({ has: page.locator("h2", { hasText: /^Sổ mượn trả thiết bị$/ }) }).last().getByRole("button", { name: "Xem & in" }).click();
  });
  assert.ok(emptyBorrowHtml.includes('colspan="16"'), "Empty grouped borrowBook must use head.length - 1 colspan (16)");
  assert.ok(!emptyBorrowHtml.includes('colspan="17"'), "Empty grouped borrowBook must NOT use colspan 17");
  const borrowPage = await context.newPage();
  await borrowPage.setContent(emptyBorrowHtml, { waitUntil: "load" });
  await borrowPage.emulateMedia({ media: "print" });
  const borrowCheck = await borrowPage.evaluate(() => {
    const emptyTd = document.querySelector("tbody td");
    const cover = document.querySelector(".cover");
    const theadThs = document.querySelectorAll("thead th").length;
    return {
      theadCols: theadThs,
      colspan: emptyTd?.getAttribute("colspan"),
      emptyText: emptyTd?.textContent?.trim(),
      hasCover: Boolean(cover),
      coverHeight: cover?.getBoundingClientRect().height || 0,
      coverText: cover?.textContent || "",
    };
  });
  await borrowPage.close();
  assert.equal(borrowCheck.theadCols, 16, "Grouped borrowBook thead must omit groupCol (16 visible columns)");
  assert.equal(borrowCheck.colspan, "16", "Empty grouped borrowBook <td> must have colspan=16");
  assert.equal(borrowCheck.emptyText, "Không có dữ liệu");
  assert.equal(borrowCheck.hasCover, true, "Cover .cover must render when withCover is checked");
  assert(borrowCheck.coverHeight > 400, "Cover .cover must render with full A4 page height");
  assert.ok(borrowCheck.coverText.includes("SỔ MƯỢN TRẢ THIẾT BỊ DẠY HỌC"));
  console.log("OK 02b-empty-grouped-borrow-book: colspan=16, cover rendered cleanly");

  // 4. YearEndReportTab.printReport (A4 portrait PDF)
  await page.goto("http://school.test/#admin/cuoi-nam", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("In")');
  const yeHtml = await capturePrintPopupHtml(() => page.getByRole("button", { name: /^In$/ }).click());
  await renderAndVerifyPrintHtml(yeHtml, {
    pdfName: "03-year-end-portrait.pdf",
    landscape: false,
    minPages: 1,
    requiredTokens: ["TRƯỜNG THCS LÊ ĐỘ", "BÁO CÁO TỔNG KẾT", "Tổng cộng"],
  });

  // 5. printQrLabels (A4 portrait PDF, >= 2 pages, 25+ items)
  await page.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr");
  const qrHtml = await capturePrintPopupHtml(() => page.getByRole("button", { name: /In nhãn QR theo loại/ }).click());
  await renderAndVerifyPrintHtml(qrHtml, {
    pdfName: "04-qr-labels.pdf",
    landscape: false,
    minPages: 2,
    requiredTokens: ["Loại:"],
    checkQr: true,
    minImgs: 25,
  });

  // 6. Privacy.printPoster (A4 portrait PDF)
  const privacySrc = fs.readFileSync(path.join(repoRoot, "src", "Privacy.tsx"), "utf8");
  assert.match(
    privacySrc,
    /preparePrintWindow\([^)]*\)[\s\S]*?QR\.toDataURL[\s\S]*?openPrintHtml\(buildGuestPosterHtml/,
    "Privacy.printPoster must call preparePrintWindow before QR.toDataURL and finish with openPrintHtml(buildGuestPosterHtml(...))",
  );
  const QRMod = await import("qrcode");
  const qrDataUrl = await QRMod.toDataURL("http://school.test/#khach", { width: 600, margin: 1 });
  const posterMatch = privacySrc.match(/export function buildGuestPosterHtml\(imgDataUrl: string\)\s*\{\s*(?:const safeImg = \/\^data:image\\\/\/i\.test\(imgDataUrl\) \? esc\(imgDataUrl\) : ""\s*)?return `([\s\S]*?)`\s*\}/);
  assert.ok(posterMatch, "Could not extract buildGuestPosterHtml template from src/Privacy.tsx");
  const posterHtml = posterMatch[1].replace("${safeImg}", qrDataUrl).replace("${imgDataUrl}", qrDataUrl);
  await renderAndVerifyPrintHtml(posterHtml, {
    pdfName: "05-guest-poster.pdf",
    landscape: false,
    minPages: 1,
    requiredTokens: ["TRƯỜNG THCS LÊ ĐỘ", "quét mã để đăng ký"],
    checkQr: true,
    minImgs: 1,
  });

  // 7. printLossMinutes live check (A4 portrait PDF, both tables have thead + tbody)
  await page.goto("http://school.test/#admin/xac-nhan-mat", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "In biên bản" }).first().waitFor({ state: "visible" });
  const lossHtml = await capturePrintPopupHtml(() => page.getByRole("button", { name: "In biên bản" }).first().click());
  await renderAndVerifyPrintHtml(lossHtml, {
    pdfName: "06-loss-minutes.pdf",
    landscape: false,
    minPages: 1,
    requiredTokens: ["BIÊN BẢN XÁC MINH THIẾT BỊ THẤT THOÁT", lossTarget.name, "GV Kiểm thử thất thoát"],
    checkTwoTables: true,
  });

  // 8. Popup-blocked hidden 0x0 <iframe> fallback + toast + cleanup on afterprint
  await page.goto("http://school.test/#admin/cuoi-nam", { waitUntil: "networkidle" });
  await page.waitForSelector('button:has-text("In")');
  await page.evaluate(() => {
    window.__iframePrintCalled = false;
    window.__iframeHtmlLen = 0;
    window.__iframeTarget = null;
    window.__origOpen = window.open;
    window.open = () => null;
    const origAppend = document.body.appendChild.bind(document.body);
    document.body.appendChild = (node) => {
      const res = origAppend(node);
      if (node instanceof HTMLIFrameElement && node.getAttribute("data-print-frame") === "1") {
        window.__iframeTarget = node;
        const cw = node.contentWindow;
        if (cw) {
          cw.print = () => {
            window.__iframePrintCalled = true;
            window.__iframeHtmlLen = cw.document.documentElement.outerHTML.length;
          };
        }
      }
      return res;
    };
  });
  await page.getByRole("button", { name: /^In$/ }).click();
  await page.waitForFunction(() => window.__iframePrintCalled === true, { timeout: 6000 });
  const fb = await page.evaluate(() => {
    const iframe = document.querySelector('iframe[data-print-frame="1"][data-print-fallback="true"]');
    const rect = iframe ? iframe.getBoundingClientRect() : null;
    const toast = document.querySelector('[role="status"]')?.textContent || "";
    const innerHtml = iframe?.contentWindow?.document?.documentElement?.innerHTML || "";
    return {
      exists: Boolean(iframe),
      width: rect?.width ?? -1,
      height: rect?.height ?? -1,
      called: window.__iframePrintCalled,
      len: window.__iframeHtmlLen,
      hasSchoolHeader: innerHtml.includes("TRƯỜNG THCS LÊ ĐỘ"),
      toast,
    };
  });
  assert.equal(fb.exists, true, 'Hidden <iframe data-print-frame="1" data-print-fallback="true"> must be injected');
  assert.equal(fb.width, 0, "Fallback iframe width must be 0");
  assert.equal(fb.height, 0, "Fallback iframe height must be 0");
  assert.equal(fb.called, true, "iframe.contentWindow.print() must be called when popup is blocked");
  assert(fb.len > 500 && fb.hasSchoolHeader, "Fallback iframe must contain non-empty school print HTML");
  assert.ok(fb.toast.includes("Trình duyệt chặn cửa sổ mới"), `Expected popup-blocked toast, got: ${fb.toast}`);

  // Dispatch afterprint on iframe.contentWindow and verify iframe cleanup
  await page.evaluate(() => {
    const iframe = window.__iframeTarget;
    iframe?.contentWindow?.dispatchEvent(new iframe.contentWindow.Event("afterprint"));
    window.open = window.__origOpen;
  });
  await page.waitForFunction(() => !document.querySelector('iframe[data-print-frame="1"]'), { timeout: 5000 });
  console.log("OK 07-popup-blocked-iframe-fallback: 0x0 iframe injected, print() invoked, toast visible, removed on afterprint");

  // 9. Direct Ctrl+P (@media print) on #admin/danh-muc at 1366x768
  await page.goto("http://school.test/#admin/danh-muc", { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr");
  await page.emulateMedia({ media: "print" });
  const ctrlP = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    const header = document.querySelector("header");
    const hideEls = Array.from(document.querySelectorAll("[data-print-hide]"));
    const ws = document.querySelector(".workspace");
    return {
      hasAside: Boolean(aside),
      hasHeader: Boolean(header),
      asideDisplay: aside ? getComputedStyle(aside).display : null,
      headerDisplay: header ? getComputedStyle(header).display : null,
      hideCount: hideEls.length,
      allHidden: hideEls.every((el) => getComputedStyle(el).display === "none"),
      wsPadLeft: ws ? getComputedStyle(ws).paddingLeft : null,
      wsPadTop: ws ? getComputedStyle(ws).paddingTop : null,
    };
  });
  assert.equal(ctrlP.hasAside, true, "Expected aside in DOM");
  assert.equal(ctrlP.hasHeader, true, "Expected header in DOM");
  assert.equal(ctrlP.asideDisplay, "none", "aside must hide in @media print");
  assert.equal(ctrlP.headerDisplay, "none", "header must hide in @media print");
  assert(ctrlP.hideCount >= 2 && ctrlP.allHidden, "ChatWidget + ToastHost [data-print-hide] must hide in @media print");
  assert.equal(ctrlP.wsPadLeft, "0px", ".workspace padding-left must reset to 0px in @media print");
  assert.equal(ctrlP.wsPadTop, "0px", ".workspace padding-top must reset to 0px in @media print");
  console.log("OK 08-ctrl-p-print-media: aside/header/[data-print-hide] hidden, .workspace padding 0px");

  assert.equal(pageErrors.length, 0, `Unexpected pageErrors: ${JSON.stringify(pageErrors)}`);
  console.log("PASS w1-print-verify (all 9 print & PDF scenarios verified)");
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(os.tmpdir());
  const p = path.resolve(temp);
  if (path.dirname(p) === path.resolve(os.tmpdir()) && path.basename(p).startsWith("w1-print-verify-")) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}
