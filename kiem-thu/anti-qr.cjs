// P1-RECHECK independent E2E verification on isolated temp DATA_DIR (no app code touched).
// Run: NODE_PATH="C:\Users\phamn\chup-giao-dien\pw\node_modules" node kiem-thu/anti-qr.cjs
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const REPO = path.resolve(__dirname, "..");
const DIST = path.join(REPO, "dist");

function vnDatePlus(days) {
  const d = new Date(Date.now() + days * 86400000);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function waitForReady(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Server not ready: " + url);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

function startProxyServer(uiPort, apiPort) {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/")) {
      const proxyReq = http.request(
        { hostname: "127.0.0.1", port: apiPort, path: req.url, method: req.method, headers: req.headers },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on("error", (e) => {
        res.writeHead(502);
        res.end(String(e));
      });
      req.pipe(proxyReq);
      return;
    }
    const cleanUrl = (req.url || "/").split("?")[0];
    let filePath = path.join(DIST, cleanUrl === "/" ? "index.html" : cleanUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST, "index.html");
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => server.listen(uiPort, "127.0.0.1", () => resolve(server)));
}

async function apiJson(base, cookie, method, route, body) {
  const res = await fetch(base + route, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, setCookie: res.headers.get("set-cookie")?.split(";")[0] || "" };
}

async function checkLayout(page, label) {
  return page.evaluate((lbl) => {
    const btns = Array.from(document.querySelectorAll("button")).filter((b) => {
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      if (r.width <= 0 || r.height <= 0 || cs.visibility === "hidden" || cs.display === "none") return false;
      let p = b.parentElement;
      while (p) {
        const pcs = getComputedStyle(p);
        if (/(auto|scroll|hidden)/.test(pcs.overflowY)) {
          const pr = p.getBoundingClientRect();
          if (r.bottom > pr.bottom - 1 || r.top < pr.top + 1) return false;
        }
        p = p.parentElement;
      }
      return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
    });
    const occluded = [];
    for (const b of btns) {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && !b.contains(hit) && !hit.contains(b)) {
        occluded.push({
          btn: (b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 40),
          by: (hit.tagName + " " + (hit.innerText || "")).trim().slice(0, 40),
        });
      }
    }
    return {
      label: lbl,
      w: window.innerWidth,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      occluded,
    };
  }, label);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anti-qr-recheck-"));
  const tmpBackend = path.join(tmp, "backend");
  fs.mkdirSync(tmpBackend, { recursive: true });
  let backendProc;
  let proxyServer;
  let browser;
  const results = {};

  try {
    // 1. Copy backend into isolated temp dir (junction node_modules for speed)
    const srcBackend = path.join(REPO, "backend");
    for (const f of fs.readdirSync(srcBackend)) {
      if (f.endsWith(".js") || f === "catalog" || f === "package.json") {
        fs.cpSync(path.join(srcBackend, f), path.join(tmpBackend, f), { recursive: true });
      }
    }
    fs.symlinkSync(path.join(srcBackend, "node_modules"), path.join(tmpBackend, "node_modules"), "junction");

    const apiPort = await freePort();
    const uiPort = await freePort();
    const base = `http://127.0.0.1:${uiPort}`;

    backendProc = spawn(process.execPath, [path.join(tmpBackend, "server.js")], {
      cwd: tmpBackend,
      env: {
        ...process.env,
        NODE_ENV: "development",
        PORT: String(apiPort),
        TEST_ACCOUNTS: "1",
        DATABASE_URL: "",
        SESSION_SECRET: "anti-qr-temp-secret",
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let backendStderr = "";
    backendProc.stderr.on("data", (d) => { backendStderr += d.toString(); });

    proxyServer = await startProxyServer(uiPort, apiPort);
    await waitForReady(`${base}/api/auth/options`, 15000);

    // Login via API for direct backend checks
    const adminLogin = await apiJson(base, "", "POST", "/api/auth/login", { username: "nhanvientb", password: "Test@2026" });
    assert.equal(adminLogin.status, 200, "Admin API login failed: " + JSON.stringify(adminLogin));
    const adminCookie = adminLogin.setCookie;

    const teacherLogin = await apiJson(base, "", "POST", "/api/auth/login", { username: "giaovien", password: "Test@2026" });
    assert.equal(teacherLogin.status, 200, "Teacher API login failed");
    const teacherCookie = teacherLogin.setCookie;

    // Accept privacy consent for fresh temp test accounts so UI isn't blocked by first-login modal
    const prof = await apiJson(base, adminCookie, "GET", "/api/me/profile");
    const ver = prof.data?.privacyVersion;
    assert(ver, "Missing privacyVersion");
    assert.equal((await apiJson(base, adminCookie, "POST", "/api/privacy/consent", { version: ver })).status, 200);
    assert.equal((await apiJson(base, teacherCookie, "POST", "/api/privacy/consent", { version: ver })).status, 200);

    // Launch browser
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errs = [];
    let expecting409 = false;
    page.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message));
    page.on("console", (m) => {
      if (m.type() === "error") {
        if (expecting409 && (m.text().includes("409") || m.text().includes("500"))) return;
        errs.push("CONSOLE: " + m.text());
      }
    });

    // Login via UI as nhanvientb
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.fill('input[autocomplete="username"]', "nhanvientb");
    await page.fill('input[autocomplete="current-password"]', "Test@2026");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await page.waitForTimeout(500);

    // =========================================================================
    // A. QR TỪNG CHIẾC & IN LẠI
    // =========================================================================
    await page.goto(`${base}/#admin/danh-muc`, { waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr", { timeout: 8000 });
    const invBefore = (await apiJson(base, adminCookie, "GET", "/api/inventory/equipment")).data;
    const targetEq = invBefore.find((e) => (!e.kind || e.kind === "Thiết bị") && e.qtyGood >= 4);
    assert(targetEq, "No suitable equipment found");

    // Verify both buttons exist
    assert(await page.getByRole("button", { name: /In nhãn QR theo loại/ }).isVisible(), "Missing In nhãn QR theo loại button");
    assert(await page.getByRole("button", { name: "QR từng chiếc", exact: true }).isVisible(), "Missing QR từng chiếc button");

    // Open AssetLabels dialog
    await page.getByRole("button", { name: "QR từng chiếc", exact: true }).click();
    const dlg = page.locator("dialog[open]");
    await dlg.waitFor({ state: "visible" });
    await dlg.locator("select").selectOption(targetEq.id);

    // Issue Asset #1
    await dlg.locator("input").nth(0).fill("SN-RECHECK-001");
    await dlg.locator("input").nth(1).fill("Tủ A1");
    await dlg.getByRole("button", { name: "Cấp mã riêng" }).click();
    await page.waitForFunction(() => {
      const s = document.querySelector('dialog[open] [role="status"]');
      return s && s.textContent.includes("Đã lưu LD-");
    });
    const status1 = (await dlg.locator('[role="status"]').textContent()).trim();
    const asset1Id = status1.match(/LD-[A-F0-9]{12}/)[0];
    assert(asset1Id, "Invalid asset1Id: " + status1);

    // Verify issuing asset did NOT increase inventory stock
    const invAfter1 = (await apiJson(base, adminCookie, "GET", "/api/inventory/equipment")).data;
    const eqAfter1 = invAfter1.find((e) => e.id === targetEq.id);
    assert.equal(eqAfter1.qtyGood, targetEq.qtyGood, "Issuing asset must not change qtyGood");
    assert.equal(eqAfter1.qtyBroken, targetEq.qtyBroken, "Issuing asset must not change qtyBroken");
    assert.equal(eqAfter1.qtyRepair, targetEq.qtyRepair, "Issuing asset must not change qtyRepair");
    assert.equal(eqAfter1.assets.length, 1, "Should have 1 asset");

    // Duplicate serial check (case-insensitive) -> 409
    expecting409 = true;
    await dlg.locator("input").nth(0).fill("sn-recheck-001");
    await dlg.locator("input").nth(1).fill("Tủ A1");
    await dlg.getByRole("button", { name: "Cấp mã riêng" }).click();
    await page.waitForFunction(() => {
      const s = document.querySelector('dialog[open] [role="status"]');
      return s && s.textContent.includes("in lại");
    });
    expecting409 = false;
    const dupMsg = (await dlg.locator('[role="status"]').textContent()).trim();

    // Issue Asset #2
    await dlg.locator("input").nth(0).fill("SN-RECHECK-002");
    await dlg.locator("input").nth(1).fill("Tủ A2");
    await dlg.getByRole("button", { name: "Cấp mã riêng" }).click();
    await page.waitForFunction((prev) => {
      const s = document.querySelector('dialog[open] [role="status"]');
      return s && s.textContent.includes("Đã lưu LD-") && !s.textContent.includes(prev);
    }, asset1Id);
    const asset2Id = (await dlg.locator('[role="status"]').textContent()).match(/LD-[A-F0-9]{12}/)[0];
    assert.notEqual(asset1Id, asset2Id);

    // Edit Asset #1 -> keeps same ID, updates location
    const row1 = dlg.locator("div.border-t", { hasText: asset1Id });
    await row1.getByRole("button", { name: "Sửa" }).click();
    await dlg.locator("input").nth(1).fill("Tủ A1-Mới");
    await dlg.getByRole("button", { name: "Lưu thay đổi" }).click();
    await page.waitForFunction((id) => {
      const s = document.querySelector('dialog[open] [role="status"]');
      return s && s.textContent.includes("Đã lưu " + id);
    }, asset1Id);
    assert.equal(await dlg.locator("div.border-t").count(), 2, "Edit must not create duplicate asset");
    assert(await row1.innerText().then((t) => t.includes("Tủ A1-Mới")), "Location not updated");

    // Test Reprint (In lại 1 tem & In tất cả 2 tem) by intercepting window.open
    const capturePrint = async (clickFn) => {
      await page.evaluate(() => {
        window.__printedHtml = "";
        window.__origOpen = window.open;
        window.open = () => ({
          document: { write: (s) => { window.__printedHtml += s; }, close: () => {} },
          focus: () => {},
          print: () => {},
        });
      });
      await clickFn();
      await page.waitForFunction(() => window.__printedHtml.includes("</html>"), { timeout: 8000 });
      const html = await page.evaluate(() => {
        window.open = window.__origOpen;
        return window.__printedHtml;
      });
      return html;
    };

    const reprintOneHtml = await capturePrint(() => row1.getByRole("button", { name: "In lại" }).click());
    assert(reprintOneHtml.includes("(1 nhãn)"), "Reprint 1 label count mismatch");
    assert(reprintOneHtml.includes(asset1Id), "Reprint 1 missing asset1Id");
    assert(reprintOneHtml.includes("SN-RECHECK-001"), "Reprint 1 missing serialNo");
    assert(reprintOneHtml.includes("Tủ A1-Mới"), "Reprint 1 missing updated location");
    assert(reprintOneHtml.includes("data:image/png;base64,"), "Reprint 1 missing QR image");

    const reprintAllHtml = await capturePrint(() => dlg.getByRole("button", { name: "In tất cả (2)" }).click());
    assert(reprintAllHtml.includes("(2 nhãn)"), "Reprint all count mismatch");
    assert(reprintAllHtml.includes(asset1Id) && reprintAllHtml.includes(asset2Id), "Reprint all missing asset IDs");

    // Close dialog & test old "In nhãn QR theo loại"
    await dlg.getByRole("button", { name: "Đóng" }).click();
    const typeQrHtml = await capturePrint(() => page.getByRole("button", { name: /In nhãn QR theo loại/ }).click());
    assert(typeQrHtml.includes("Loại: "), "Type QR missing 'Loại: ' prefix");
    assert(typeQrHtml.includes("data:image/png;base64,"), "Type QR missing QR image");

    // Search by asset serial in InventoryTab
    const searchBox = page.locator('input[type="search"][aria-label="Tìm thiết bị"]');
    await searchBox.fill("SN-RECHECK-001");
    await page.waitForTimeout(200);
    assert.equal(await page.locator("tbody tr").count(), 1, "Search by serial should match 1 row");
    await searchBox.fill("");
    await page.waitForTimeout(200);

    // Backend boundary checks: non-equipment rejected & stock cap enforced
    const chemRes = await apiJson(base, adminCookie, "POST", "/api/inventory/equipment", {
      name: "Hóa chất thử tạm", subjectId: targetEq.subjectId, kind: "Hóa chất", unit: "lọ", qtyGood: 5, location: "Tủ HC",
    });
    assert.equal(chemRes.status, 201, "Create chemical failed: " + JSON.stringify(chemRes));
    const chemAssetRes = await apiJson(base, adminCookie, "POST", `/api/inventory/equipment/${chemRes.data.id}/assets`, {
      serialNo: "HC-01", location: "Tủ HC",
    });
    assert.equal(chemAssetRes.status, 400, "Chemical must be rejected for individual asset QR");

    const oneEqRes = await apiJson(base, adminCookie, "POST", "/api/inventory/equipment", {
      name: "Máy chiếu thử tạm", subjectId: "dung-chung", kind: "Thiết bị", unit: "chiếc", qtyGood: 1, location: "Phòng 6A1",
    });
    assert.equal(oneEqRes.status, 201);
    const cap1 = await apiJson(base, adminCookie, "POST", `/api/inventory/equipment/${oneEqRes.data.id}/assets`, {
      serialNo: "MC-001", location: "Phòng 6A1",
    });
    assert.equal(cap1.status, 200);
    const cap2 = await apiJson(base, adminCookie, "POST", `/api/inventory/equipment/${oneEqRes.data.id}/assets`, {
      serialNo: "MC-002", location: "Phòng 6A1",
    });
    assert.equal(cap2.status, 409, "Exceeding inventory count must return 409");

    // Foreign assetId on detail endpoint -> 404
    const wrongDetail = await apiJson(base, adminCookie, "GET", `/api/inventory/equipment/${oneEqRes.data.id}/detail?asset=${asset1Id}`);
    assert.equal(wrongDetail.status, 404, "Mismatched assetId must return 404");

    // Changelog recorded Cấp tem & Cập nhật tem
    const changes = (await apiJson(base, adminCookie, "GET", "/api/inventory/changes")).data;
    assert(Array.isArray(changes), "Expected array from /api/inventory/changes");
    assert(changes.some((c) => c.kind === "Cấp tem" && c.refId === asset1Id), "Missing Cấp tem changelog");
    assert(changes.some((c) => c.kind === "Cập nhật tem" && c.refId === asset1Id), "Missing Cập nhật tem changelog");

    // QR Detail page for individual asset (logged in) + report issue locked qty=1
    await page.goto(`${base}/#thiet-bi/${encodeURIComponent(targetEq.id)}/${asset1Id}`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1");
    const detailText = await page.locator("main").innerText();
    assert(detailText.includes(asset1Id) && detailText.includes("SN-RECHECK-001") && detailText.includes("Tủ A1-Mới"), "Asset detail page missing info");
    const layoutDetail1440 = await checkLayout(page, "asset-detail-1440");

    await page.getByRole("button", { name: "Báo thiết bị hỏng" }).click();
    assert.equal(await page.locator("#iss-q").isDisabled(), true, "Asset issue quantity must be disabled (=1)");
    await page.locator("#iss-n").fill("Lỏng ốc vít thử nghiệm");
    await page.getByRole("button", { name: "Gửi báo hỏng" }).click();
    await page.waitForTimeout(300);
    const issuesAfter = (await apiJson(base, adminCookie, "GET", "/api/issues")).data;
    assert(issuesAfter.some((i) => i.note.startsWith(`[${asset1Id}]`) && i.quantity === 1), "Issue must prefix [assetId] and qty=1");

    // Mobile 390px check on asset detail page
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const layoutDetail390 = await checkLayout(page, "asset-detail-390");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Unauthenticated scan -> login -> stays on #thiet-bi/<eqId>/<asset1Id>
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    await p2.goto(`${base}/#thiet-bi/${encodeURIComponent(targetEq.id)}/${asset1Id}`, { waitUntil: "networkidle" });
    await p2.fill('input[autocomplete="username"]', "giaovien");
    await p2.fill('input[autocomplete="current-password"]', "Test@2026");
    await p2.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await p2.waitForSelector("h1");
    await p2.waitForTimeout(300);
    const landingHash = await p2.evaluate(() => window.location.hash);
    assert.equal(landingHash, `#thiet-bi/${encodeURIComponent(targetEq.id)}/${asset1Id}`, "Login must preserve #thiet-bi/ hash");
    await ctx2.close();

    results.qrAssets = {
      targetEqId: targetEq.id,
      asset1Id,
      asset2Id,
      dupMsg,
      reprintOneOk: true,
      reprintAllOk: true,
      typeQrOk: true,
      chemRejected400: true,
      stockCap409: true,
      wrongAsset404: true,
      changelogOk: true,
      issuePrefixOk: true,
      loginLandingHashOk: true,
    };

    // =========================================================================
    // B. KIỂM KÊ CHỐNG TRÙNG
    // =========================================================================
    await page.goto(`${base}/#admin/kiem-ke`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Bắt đầu kiểm kê" }).first().click();
    await page.waitForSelector("#au-scan", { timeout: 8000 });
    const scanInput = page.locator("#au-scan");
    const scanFormBtn = page.getByRole("button", { name: "Đếm thêm 1" });

    // 1) Scan full URL for asset1 -> countGood = 1
    await scanInput.fill(`${base}/#thiet-bi/${targetEq.id}/${asset1Id}`);
    await scanFormBtn.click();
    await page.waitForTimeout(150);
    assert(await page.locator("main").innerText().then((t) => t.includes("đã đếm 1")), "Scan asset1 should count 1");

    // 2) Scan asset1 AGAIN -> blocked!
    await scanInput.fill(asset1Id);
    await scanFormBtn.click();
    await page.waitForTimeout(150);
    assert(await page.locator('[role="alert"]').innerText().then((t) => t.includes("Đã đếm tem " + asset1Id)), "Duplicate asset scan must be blocked");

    // 3) Scan bare equipment type ID when equipment has assets -> blocked!
    await scanInput.fill(targetEq.id);
    await scanFormBtn.click();
    await page.waitForTimeout(150);
    assert(await page.locator('[role="alert"]').innerText().then((t) => t.includes("quét tem từng chiếc")), "Bare type ID scan must be blocked when assets exist");

    // 4) Scan mismatched equipmentId/asset2Id -> blocked!
    await scanInput.fill(`${base}/#thiet-bi/sai-ma-tb/${asset2Id}`);
    await scanFormBtn.click();
    await page.waitForTimeout(150);
    assert(await page.locator('[role="alert"]').innerText().then((t) => t.includes("không thuộc đợt kiểm kê")), "Mismatched eqId/assetId must be blocked");

    // 5) Scan asset2 -> countGood = 2
    await scanInput.fill(asset2Id);
    await scanFormBtn.click();
    await page.waitForTimeout(150);
    assert(await page.locator("main").innerText().then((t) => t.includes("đã đếm 2")), "Scan asset2 should count 2");

    // Save draft, reload page (AuditTab auto-reopens active draft), verify scanned list & anti-dup still work after reload!
    await page.getByRole("button", { name: "Lưu nháp" }).click();
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#au-scan", { timeout: 8000 });
    await page.locator("#au-scan").fill(asset1Id);
    await page.getByRole("button", { name: "Đếm thêm 1" }).click();
    await page.waitForTimeout(150);
    assert(await page.locator('[role="alert"]').innerText().then((t) => t.includes("Đã đếm tem " + asset1Id)), "Duplicate asset scan must stay blocked after reopening draft");

    const audits = (await apiJson(base, adminCookie, "GET", "/api/audits")).data;
    const activeAudit = audits.find((a) => a.status === "Đang kiểm kê");
    assert(activeAudit, "Active audit not found");
    const auditDetail = (await apiJson(base, adminCookie, "GET", `/api/audits/${activeAudit.id}`)).data;
    const rowInAudit = auditDetail.items.find((i) => i.equipmentId === targetEq.id);
    assert.equal(rowInAudit.countGood, 2, "Saved countGood should be 2");
    assert.deepEqual(rowInAudit.scanned, [asset1Id, asset2Id], "Saved scanned list mismatch");

    // API anti-duplicate & integrity validation on PATCH /api/audits/:id
    const badDup = await apiJson(base, adminCookie, "PATCH", `/api/audits/${activeAudit.id}`, {
      items: [{ equipmentId: targetEq.id, countGood: 2, countBroken: 0, scanned: [asset1Id, asset1Id] }],
    });
    assert.equal(badDup.status, 400, "API must reject duplicate scanned array");

    const badCount = await apiJson(base, adminCookie, "PATCH", `/api/audits/${activeAudit.id}`, {
      items: [{ equipmentId: targetEq.id, countGood: 1, countBroken: 0, scanned: [asset1Id, asset2Id] }],
    });
    assert.equal(badCount.status, 400, "API must reject scanned.length > countGood");

    const badForeign = await apiJson(base, adminCookie, "PATCH", `/api/audits/${activeAudit.id}`, {
      items: [{ equipmentId: targetEq.id, countGood: 1, countBroken: 0, scanned: ["LD-000000000000"] }],
    });
    assert.equal(badForeign.status, 400, "API must reject foreign asset code");

    const layoutAudit1440 = await checkLayout(page, "audit-1440");

    results.auditAntiDup = {
      firstScanCount: 1,
      dupBlockedUI: true,
      bareTypeBlockedUI: true,
      mismatchedUrlBlockedUI: true,
      secondScanCount: 2,
      draftSavedScanned: rowInAudit.scanned,
      apiDupRejected400: true,
      apiCountLtScannedRejected400: true,
      apiForeignRejected400: true,
    };

    // =========================================================================
    // C. BẢO DƯỠNG & HẠN MỨC
    // =========================================================================
    // Create active borrow (held = 2) for targetEq using teacherCookie
    const futureDate = vnDatePlus(7);
    const borrowRes = await apiJson(base, teacherCookie, "POST", "/api/records", {
      subjectId: targetEq.subjectId,
      teacherName: "Giáo viên (thử nghiệm)",
      className: "8A",
      equipment: `${targetEq.name} (x2)`,
      items: [{ equipmentId: targetEq.id, quantity: 2 }],
      borrowDate: futureDate,
      returnDate: futureDate,
      periods: ["S2"],
      notes: "Thử hạn mức bảo dưỡng",
    });
    assert.equal(borrowRes.status, 201, "Borrow creation failed: " + JSON.stringify(borrowRes));

    // Check /api/maintenance/limits/:id
    const lim1 = await apiJson(base, adminCookie, "GET", `/api/maintenance/limits/${targetEq.id}`);
    assert.equal(lim1.status, 200);
    assert.equal(lim1.data.held, 2, "held should be 2");
    assert.equal(lim1.data.good, targetEq.qtyGood - 2, "good limit should subtract held");

    // Over-limit maintenance via API -> 409
    const overMaint = await apiJson(base, adminCookie, "POST", "/api/maintenance", {
      equipmentId: targetEq.id, quantity: lim1.data.good + 1, source: "good", kind: "Bảo dưỡng", date: "22/12/2026",
    });
    assert.equal(overMaint.status, 409, "Over-limit maintenance must return 409");

    // UI MaintenanceTab flow: test Sửa chữa <-> Bảo dưỡng switch, then submit 2 units
    await page.goto(`${base}/#admin/bao-tri`, { waitUntil: "networkidle" });
    await page.waitForSelector("#m-kind");
    await page.selectOption("#m-kind", "Sửa chữa");
    await page.selectOption("#m-eq", targetEq.id);
    await page.waitForTimeout(250);
    const uiMaxBroken = await page.locator("#m-qty").getAttribute("max");
    // Switch to Bảo dưỡng -> source switches to good & max updates to limits.good
    await page.selectOption("#m-kind", "Bảo dưỡng");
    await page.waitForTimeout(250);
    const uiMax = await page.locator("#m-qty").getAttribute("max");
    assert.equal(Number(uiMax), lim1.data.good, `UI max (${uiMax}) must equal limits.good (${lim1.data.good})`);
    // Entering qty > maxQty disables submit button and shows warning
    await page.locator("#m-qty").fill(String(lim1.data.good + 2));
    assert.equal(await page.getByRole("button", { name: "Gửi bảo trì" }).isDisabled(), true, "Submit must be disabled when qty > maxQty");
    assert(await page.locator('p[role="status"]').innerText().then((t) => t.includes("tối đa " + lim1.data.good)), "Must show maxQty warning");

    await page.locator("#m-qty").fill("2");
    await page.locator("#m-content").fill("Bảo dưỡng định kỳ recheck");
    await page.getByRole("button", { name: "Gửi bảo trì" }).click();
    await page.waitForTimeout(400);

    // Open Complete modal -> test Escape closes it
    const completeBtn = page.getByRole("button", { name: "Hoàn thành" }).first();
    await completeBtn.waitFor({ state: "visible" });
    await completeBtn.click();
    const completeDialog = page.locator('[role="dialog"][aria-label="Hoàn thành bảo trì"]');
    await completeDialog.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const escClosed = (await completeDialog.count()) === 0;
    assert.equal(escClosed, true, "Maintenance Complete modal must close on Escape");

    // Re-open Complete modal -> complete with repaired=1, disposed=1 (unrepairable)
    await completeBtn.click();
    await completeDialog.waitFor({ state: "visible" });
    await page.locator("#c-rep").fill("1");
    await page.locator("#c-dis").fill("1");
    await completeDialog.getByRole("button", { name: "Lưu", exact: true }).click();
    await page.waitForTimeout(500);

    // Verify backend state: qtyBroken +1, qtyDisposed still 0, disposal proposal created, limits.broken subtracts pending disposal!
    const invAfterMaint = (await apiJson(base, adminCookie, "GET", "/api/inventory/equipment")).data.find((e) => e.id === targetEq.id);
    assert.equal(invAfterMaint.qtyDisposed || 0, targetEq.qtyDisposed || 0, "qtyDisposed must remain unchanged until approved");
    assert.equal(invAfterMaint.qtyBroken, targetEq.qtyBroken + 1, "Unrepairable unit must move to qtyBroken");
    assert.equal(invAfterMaint.qtyGood, targetEq.qtyGood - 1, "qtyGood should reflect 1 repaired of 2 sent");

    const disposals = (await apiJson(base, adminCookie, "GET", "/api/disposals")).data;
    const prop = disposals.find((d) => d.equipmentId === targetEq.id && d.status === "Chờ duyệt");
    assert(prop, "Pending disposal proposal should be created");

    const lim2 = await apiJson(base, adminCookie, "GET", `/api/maintenance/limits/${targetEq.id}`);
    assert.equal(lim2.data.broken, invAfterMaint.qtyBroken - prop.quantity, "limits.broken must subtract reserved pending disposal");

    // Verify report excludes pending disposal, and rejecting disposal releases reserved broken stock & stays excluded from report
    const repPending = await apiJson(base, adminCookie, "GET", "/api/reports?from=01/01/2026&to=31/12/2026");
    assert.equal(repPending.status, 200);
    assert.equal(repPending.data.summary.disposedCount, 0, "Pending disposal must not count in report");

    // Equipment staff cannot decide disposal (403); Principal (hieutruong) can reject -> releases reserved broken limit
    const staffDecide = await apiJson(base, adminCookie, "POST", `/api/disposals/${prop.id}/decide`, { approve: false, note: "Thử sai quyền" });
    assert.equal(staffDecide.status, 403, "Non-principal must get 403 on decideDisposal");
    const principalLogin = await apiJson(base, "", "POST", "/api/auth/login", { username: "hieutruong", password: "Test@2026" });
    assert.equal(principalLogin.status, 200);
    const rejRes = await apiJson(base, principalLogin.setCookie, "POST", `/api/disposals/${prop.id}/decide`, { approve: false, note: "Sửa lại đợt sau" });
    assert.equal(rejRes.status, 200, "Reject disposal failed: " + JSON.stringify(rejRes));
    assert.equal(rejRes.data.status, "Từ chối");
    const repRej = await apiJson(base, adminCookie, "GET", "/api/reports?from=01/01/2026&to=31/12/2026");
    assert.equal(repRej.data.summary.disposedCount, 0, "Rejected disposal must not count in report");
    const lim3 = await apiJson(base, adminCookie, "GET", `/api/maintenance/limits/${targetEq.id}`);
    assert.equal(lim3.data.broken, invAfterMaint.qtyBroken, "Rejecting disposal must release reserved broken limit");

    const layoutMaint1440 = await checkLayout(page, "maintenance-1440");

    results.maintenance = {
      held: lim1.data.held,
      uiMaxBroken: uiMaxBroken ? Number(uiMaxBroken) : 0,
      uiMax: Number(uiMax),
      switchMaintDisabledOverMax: true,
      overLimit409: true,
      completeEscClosed: escClosed,
      proposedDisposalId: prop.id,
      reservedBrokenSubtracted: true,
      rejectedDisposalReleasedLimit: true,
      reportExcludesPendingAndRejected: true,
    };

    // =========================================================================
    // E. P1-TRACE UI: HANDOVER, RETURN, MAINTENANCE, UNDO & PER-ASSET HISTORY
    // =========================================================================
    const traceDate = vnDatePlus(8);
    const traceBorrow = await apiJson(base, teacherCookie, "POST", "/api/records", {
      subjectId: targetEq.subjectId,
      equipment: targetEq.name,
      teacherName: "Giáo viên thử nghiệm",
      className: "7A1",
      items: [{ equipmentId: targetEq.id, quantity: 1 }],
      borrowDate: traceDate,
      returnDate: traceDate,
      periods: ["C1"],
      notes: "P1-TRACE UI test",
    });
    assert.equal(traceBorrow.status, 201, "Trace borrow failed: " + JSON.stringify(traceBorrow));

    // 1) Inventory 500 on Duyệt -> must show error dialog and NOT send PATCH status
    await page.goto(`${base}/#admin/muon-tra`, { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr", { timeout: 8000 });
    let patchSentOnInvErr = false;
    const onReqInvErr = (req) => { if (req.method() === "PATCH" && req.url().includes(`/api/records/${traceBorrow.data.id}/status`)) patchSentOnInvErr = true; };
    page.on("request", onReqInvErr);
    await page.route("**/api/inventory/equipment", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Lỗi tải kho tạm" }) }));
    expecting409 = true;
    const traceRow = page.locator("tbody tr", { hasText: "7A1" }).first();
    await traceRow.getByRole("button", { name: "Duyệt", exact: true }).click();
    const errDlg = page.locator('[role="dialog"]', { hasText: "Không thể tải danh mục thiết bị" });
    await errDlg.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(patchSentOnInvErr, false, "Must NOT send PATCH status when inventory fetch fails");
    await errDlg.getByRole("button", { name: "Đóng" }).click();
    await page.unroute("**/api/inventory/equipment");
    expecting409 = false;
    page.off("request", onReqInvErr);

    // 2) Retry Duyệt -> HandoverDialog opens, pick asset1Id
    await traceRow.getByRole("button", { name: "Duyệt", exact: true }).click();
    const handoverDlg = page.locator('[role="dialog"]', { hasText: "Duyệt và giao thiết bị" });
    await handoverDlg.waitFor({ state: "visible" });
    await handoverDlg.locator("label", { hasText: asset1Id }).click();
    await handoverDlg.getByRole("button", { name: "Xác nhận giao" }).click();
    await handoverDlg.waitFor({ state: "hidden", timeout: 8000 });

    // 3) MaintenanceTab: select 2 assets with qty=2 -> reduce qty to 1 -> blocked; uncheck 1 -> busy asset returns HTTP 409 & keeps draft
    await page.goto(`${base}/#admin/bao-tri`, { waitUntil: "networkidle" });
    await page.waitForSelector("#m-kind");
    await page.selectOption("#m-kind", "Bảo dưỡng");
    await page.selectOption("#m-eq", targetEq.id);
    await page.waitForTimeout(250);
    await page.locator("#m-qty").fill("2");
    await page.locator("label", { hasText: asset1Id }).click();
    await page.locator("label", { hasText: asset2Id }).click();
    await page.locator("#m-qty").fill("1");
    assert.equal(await page.getByRole("button", { name: "Gửi bảo trì" }).isDisabled(), true, "Must disable submit when selected assets > quantity");
    assert(await page.locator('[role="alert"]').first().innerText().then((t) => t.includes("vượt số lượng 1")), "Must warn when selected assets > quantity");
    await page.locator("label", { hasText: asset2Id }).click();
    await page.locator("#m-content").fill("Bảo dưỡng thử giữ nháp");
    assert.equal(await page.getByRole("button", { name: "Gửi bảo trì" }).isDisabled(), false, "Should re-enable after unchecking extra asset");

    expecting409 = true;
    const [maint409Res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/maintenance") && r.request().method() === "POST"),
      page.getByRole("button", { name: "Gửi bảo trì" }).click(),
    ]);
    assert.equal(maint409Res.status(), 409, "Expected HTTP 409 for busy asset in maintenance");
    await page.waitForSelector('[role="alert"]', { timeout: 5000 });
    expecting409 = false;
    const conflictErrText = await page.locator('[role="alert"]').first().innerText();
    assert.equal(await page.locator("#m-content").inputValue(), "Bảo dưỡng thử giữ nháp", "Must preserve draft input on 409");

    // 4) Return via UI ReturnDialog: verify asset1Id is locked, verify PATCH body returnReport.items[].assetIds
    await page.goto(`${base}/#admin/muon-tra`, { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr", { timeout: 8000 });
    const traceRow2 = page.locator("tbody tr", { hasText: "7A1" }).first();
    await traceRow2.getByRole("button", { name: "Đã trả" }).click();
    const retDlg = page.locator('[role="dialog"]', { hasText: "Xác nhận trả thiết bị" });
    await retDlg.waitFor({ state: "visible" });
    assert.equal(await retDlg.locator("label", { hasText: asset1Id }).locator("input").isDisabled(), true, "Handed asset must be locked in ReturnDialog");
    const [retReq] = await Promise.all([
      page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes(`/api/records/${traceBorrow.data.id}/status`)),
      retDlg.getByRole("button", { name: "Xác nhận đã trả" }).click(),
    ]);
    const retBody = retReq.postDataJSON();
    assert.deepEqual(retBody.returnReport.items[0].assetIds, [asset1Id], "PATCH returnReport must carry asset1Id");
    await retDlg.waitFor({ state: "hidden", timeout: 8000 });

    // 5) Send asset1Id to maintenance via UI -> succeeds and displays Tem: asset1Id
    await page.goto(`${base}/#admin/bao-tri`, { waitUntil: "networkidle" });
    await page.waitForSelector("#m-kind");
    await page.selectOption("#m-kind", "Bảo dưỡng");
    await page.selectOption("#m-eq", targetEq.id);
    await page.waitForTimeout(250);
    await page.locator("label", { hasText: asset1Id }).click();
    await page.locator("#m-content").fill("Bảo dưỡng riêng máy 1");
    await page.getByRole("button", { name: "Gửi bảo trì" }).click();
    await page.waitForTimeout(400);
    assert(await page.locator("main").innerText().then((t) => t.includes("Tem: " + asset1Id)), "Running maintenance should display assetId");

    // 6) Undo return (Trả -> Mượn) while asset1Id is busy in maintenance: must NOT open HandoverDialog and must show 409 error
    await page.goto(`${base}/#admin/muon-tra`, { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr", { timeout: 8000 });
    const traceRowReturned = page.locator("tbody tr", { hasText: "7A1" }).first();
    expecting409 = true;
    const [undoRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/records/${traceBorrow.data.id}/status`) && r.request().method() === "PATCH"),
      traceRowReturned.getByRole("button", { name: "Hoàn tác" }).click(),
    ]);
    assert.equal(undoRes.status(), 409, "Undo return while asset in maintenance must return 409");
    assert.equal(await page.locator('[role="dialog"]', { hasText: "Duyệt và giao thiết bị" }).count(), 0, "Undo return must NOT open HandoverDialog");
    const undoErrDlg = page.locator('[role="dialog"]', { hasText: "Không thể cập nhật phiếu" });
    await undoErrDlg.waitFor({ state: "visible", timeout: 5000 });
    await undoErrDlg.getByRole("button", { name: "Đóng" }).click();
    expecting409 = false;

    // 7) Verify per-asset detail pages & API lastReturn isolation (asset1 has lastReturn; asset2 has NO lastReturn)
    const d1Api = (await apiJson(base, adminCookie, "GET", `/api/inventory/equipment/${targetEq.id}/detail?asset=${asset1Id}`)).data;
    const d2Api = (await apiJson(base, adminCookie, "GET", `/api/inventory/equipment/${targetEq.id}/detail?asset=${asset2Id}`)).data;
    assert(d1Api.lastReturn && d1Api.lastReturn.code, "asset1 must have lastReturn");
    assert.equal(d2Api.lastReturn, undefined, "asset2 must NOT have lastReturn before any return");

    await page.goto(`${base}/#thiet-bi/${encodeURIComponent(targetEq.id)}/${asset1Id}`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1");
    const a1Text = await page.locator("main").innerText();
    assert(a1Text.includes("Lịch sử mượn của chiếc này"), "Missing per-asset history heading on asset1");
    assert(a1Text.includes("Lần trả gần nhất"), "Missing lastReturn on asset1");
    assert(a1Text.includes("7A1"), "Missing 7A1 borrow history on asset1");
    assert(a1Text.includes("Bảo trì của chiếc này") && a1Text.includes("Bảo dưỡng riêng máy 1"), "Missing per-asset maintenance on asset1");

    await page.goto(`${base}/#thiet-bi/${encodeURIComponent(targetEq.id)}/${asset2Id}`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1");
    const a2Text = await page.locator("main").innerText();
    assert(a2Text.includes("Lịch sử mượn của chiếc này") && a2Text.includes("Chưa có"), "asset2 should have no borrow history");
    assert(!a2Text.includes("Lần trả gần nhất"), "asset2 must not show lastReturn");
    assert(!a2Text.includes("Bảo dưỡng riêng máy 1"), "asset2 must not show asset1 maintenance");

    // 8) Handover 1 of 2 assets -> ReturnDialog locks asset1, allows supplementing asset2 on good return
    const runningMaint = (await apiJson(base, adminCookie, "GET", "/api/maintenance")).data.find((m) => m.status === "Đang thực hiện" && m.assetIds?.includes(asset1Id));
    assert(runningMaint, "Running maintenance for asset1 not found");
    assert.equal((await apiJson(base, adminCookie, "POST", `/api/maintenance/${runningMaint.id}/complete`, { repaired: 1, disposed: 0, cost: 0, note: "Xong" })).status, 200);

    const twoBorrow = await apiJson(base, teacherCookie, "POST", "/api/records", {
      subjectId: targetEq.subjectId,
      equipment: targetEq.name,
      teacherName: "Giáo viên thử nghiệm",
      className: "7A2",
      items: [{ equipmentId: targetEq.id, quantity: 2 }],
      borrowDate: vnDatePlus(9),
      returnDate: vnDatePlus(9),
      periods: ["C2"],
      notes: "Giao 1/2 tem, bổ sung tem 2 khi trả",
    });
    assert.equal(twoBorrow.status, 201, "Two-qty borrow failed: " + JSON.stringify(twoBorrow));
    await page.goto(`${base}/#admin/muon-tra`, { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr", { timeout: 8000 });
    const row7A2 = page.locator("tbody tr", { hasText: "7A2" }).first();
    await row7A2.getByRole("button", { name: "Duyệt", exact: true }).click();
    const ho2 = page.locator('[role="dialog"]', { hasText: "Duyệt và giao thiết bị" });
    await ho2.waitFor({ state: "visible" });
    await ho2.locator("label", { hasText: asset1Id }).click();
    await ho2.getByRole("button", { name: "Xác nhận giao" }).click();
    await ho2.waitFor({ state: "hidden", timeout: 8000 });

    await row7A2.getByRole("button", { name: "Đã trả" }).click();
    const ret2 = page.locator('[role="dialog"]', { hasText: "Xác nhận trả thiết bị" });
    await ret2.waitFor({ state: "visible" });
    assert.equal(await ret2.locator("label", { hasText: asset1Id }).locator("input").isDisabled(), true, "Handed asset1 must stay locked");
    await ret2.locator("label", { hasText: asset2Id }).click();
    const [ret2Req] = await Promise.all([
      page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes(`/api/records/${twoBorrow.data.id}/status`)),
      ret2.getByRole("button", { name: "Xác nhận đã trả" }).click(),
    ]);
    assert.deepEqual(ret2Req.postDataJSON().returnReport.items[0].assetIds, [asset1Id, asset2Id], "Good return must supplement asset2 alongside locked asset1");
    await ret2.waitFor({ state: "hidden", timeout: 8000 });

    results.traceUI = {
      inv500BlockedApproval: true,
      handoverPickedAsset1: true,
      maintOverQtyDisabledAndWarned: true,
      busyAssetMaint409AndDraftKept: conflictErrText,
      returnLockedAsset1AndPatchedPayload: true,
      maintWithAsset1Ok: true,
      undoReturnSkippedHandoverAnd409: true,
      asset1HistoryAndLastReturnIsolated: true,
      asset2NoLastReturnAndClean: true,
      returnSupplementedSecondAsset: true,
    };

    // =========================================================================
    // D. OLD UI REGRESSION SPOT-CHECK (1440)
    // =========================================================================
    await page.goto(`${base}/#admin/danh-muc`, { waitUntil: "networkidle" });
    await page.waitForSelector("tbody tr");
    const layoutKho1440 = await checkLayout(page, "kho-1440");

    results.layouts = [layoutKho1440, layoutDetail1440, layoutDetail390, layoutAudit1440, layoutMaint1440];
    results.errors = errs;

    assert.equal(errs.length, 0, "Browser errors found: " + JSON.stringify(errs));
    for (const l of results.layouts) {
      assert.equal(l.overflowX, false, `overflowX on ${l.label}`);
      assert.equal(l.occluded.length, 0, `occluded on ${l.label}: ${JSON.stringify(l.occluded)}`);
    }

    console.log("ANTI_QR_RECHECK: PASS");
    console.log(JSON.stringify(results, null, 2));
  } catch (e) {
    console.error("ANTI_QR_RECHECK: FAIL", e);
    if (results && Object.keys(results).length) console.error("PARTIAL:", JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (proxyServer) proxyServer.close();
    if (backendProc && !backendProc.killed) backendProc.kill("SIGKILL");
    if (path.dirname(tmp) === path.resolve(os.tmpdir()) && path.basename(tmp).startsWith("anti-qr-recheck-")) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
})();
