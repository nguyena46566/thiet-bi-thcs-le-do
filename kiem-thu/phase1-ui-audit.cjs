const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const OUT_DIR = process.env.PHASE1_OUT_DIR || path.join("C:/Users/phamn/chup-giao-dien/pw/out-bao-cao");
fs.mkdirSync(OUT_DIR, { recursive: true });

async function inspectPage(page, label) {
  return await page.evaluate((lbl) => {
    const btns = Array.from(document.querySelectorAll("button")).filter((b) => {
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      if (r.width <= 0 || r.height <= 0 || cs.visibility === "hidden" || cs.display === "none") return false;
      // Ignore buttons scrolled outside their scrollable ancestor (e.g. sidebar-scroll)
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
          by: (hit.tagName + " " + (hit.innerText || hit.getAttribute("aria-label") || "")).trim().slice(0, 50),
        });
      }
    }
    const h1 = document.querySelector("h1");
    const tds = Array.from(document.querySelectorAll("tbody td"));
    const narrowTds = tds
      .filter((td) => td.innerText.trim().length > 10 && td.getBoundingClientRect().width < 80)
      .map((td) => ({ text: td.innerText.trim().slice(0, 25), w: Math.round(td.getBoundingClientRect().width), h: Math.round(td.getBoundingClientRect().height) }));

    // Check cramped horizontal radio/checkbox labels
    const radios = Array.from(document.querySelectorAll('input[type="radio"]')).map((r) => {
      const lblEl = r.closest("label");
      return lblEl ? { text: lblEl.innerText.trim(), w: Math.round(lblEl.getBoundingClientRect().width), h: Math.round(lblEl.getBoundingClientRect().height) } : null;
    }).filter(Boolean);

    return {
      label: lbl,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      h1Text: h1 ? h1.innerText.trim() : null,
      h1Font: h1 ? getComputedStyle(h1).fontSize : null,
      checkedButtons: btns.length,
      occluded,
      narrowTds: narrowTds.slice(0, 5),
      radios,
    };
  }, label);
}

(async () => {
  const baseUrl = process.env.BASE_URL || "http://127.0.0.1:4173";
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on("pageerror", (e) => { errs.push("PAGEERROR: " + e.message); console.error("PAGEERROR:", e.stack || e.message); });
  page.on("console", (m) => { if (m.type() === "error") { errs.push("CONSOLE: " + m.text()); console.error("CONSOLE:", m.text()); } });

  const eq = JSON.parse(fs.readFileSync(path.join(REPO, "backend/catalog/equipment.json"), "utf8"));
  const mockAdmin = {
    id: "a1", name: "NV Thiết bị (tạm)", username: "nhanvientb",
    roles: ["equipment", "sysadmin", "principal"],
    isAdmin: true, isEquipment: true, isSysadmin: true, isPrincipal: true, isHead: false, consentAt: "2026-01-01",
  };
  const invData = eq.map((e, i) => ({
    ...e,
    qtyGood: e.stock || 5,
    qtyBroken: i < 3 ? 2 : 0,
    qtyLost: 0,
    qtyRepair: i === 0 ? 1 : 0,
    unitPrice: 120000,
  }));
  const mockMaintenance = [
    { id: "m1", equipmentId: invData[0].id, name: invData[0].name, quantity: 1, kind: "Bảo dưỡng", date: "20/12/2026", vendor: "Tổ KHTN", content: "Vệ sinh, hiệu chỉnh vạch chia", status: "Đang thực hiện", cost: 0 },
    { id: "m2", equipmentId: invData[1].id, name: invData[1].name, quantity: 2, kind: "Sửa chữa", date: "10/12/2026", finishedOn: "15/12/2026", vendor: "Công ty Thiết bị Đà Nẵng", content: "Thay khớp nối gãy", status: "Hoàn thành", repaired: 1, disposed: 1, cost: 350000, resultNote: "1 bộ hỏng nặng không sửa được" },
  ];
  const mockIssues = [
    { id: "iss1", equipmentId: invData[2].id, name: invData[2].name, quantity: 1, reporterName: "Cô Trần Thị Mai", createdAt: "2026-12-21T08:30:00Z", note: "Nứt mặt kính khi thực hành lớp 8A", status: "Chờ xử lý" },
  ];

  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url());
    const p = u.pathname;
    if (p.includes("/auth/me")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: mockAdmin, authConfigured: true, testAccounts: false }) });
    if (p.includes("/inventory/equipment/") && p.endsWith("/detail")) {
      const id = decodeURIComponent(p.split("/inventory/equipment/")[1].replace(/\/detail$/, ""));
      const found = invData.find((x) => x.id === id) || invData[0];
      const days = ["21/12/2026", "22/12/2026", "23/12/2026", "24/12/2026", "25/12/2026", "26/12/2026", "27/12/2026"].map((date, idx) => ({ date, available: idx === 2 ? 0 : (found.qtyGood || 5) }));
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          equipment: found,
          subjectName: "Toán học",
          days,
          history: [{ id: "r1", teacherName: "Cô Trần Thị Mai", className: "8A", quantity: 1, borrowDate: "19/12/2026", status: "Đã trả" }],
          maintenance: mockMaintenance,
        }),
      });
    }
    if (p.includes("/inventory/equipment/") && p.endsWith("/history")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ equipment: invData[0], borrows: [], maintenance: mockMaintenance, purchases: [] }) });
    if (p.includes("/inventory/equipment")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(invData) });
    if (p.includes("/maintenance")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockMaintenance) });
    if (p.includes("/issues")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockIssues) });
    if (p.includes("/notifications/unread")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ count: 2 }) });
    if (p.includes("/demo-status")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ active: false }) });
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  const report = [];

  // 1. KHO + TÌM KIẾM + QR BUTTON (1440)
  await page.goto(`${baseUrl}/#admin/danh-muc`, { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr", { timeout: 8000 });
  await page.waitForTimeout(250);
  report.push(await inspectPage(page, "kho-list-1440"));

  // Test search in Kho
  const searchInput = page.locator('input[type="search"][aria-label="Tìm thiết bị"]');
  await searchInput.fill("thuoc thang");
  await page.waitForTimeout(200);
  const searchRows = await page.locator("tbody tr").count();
  await searchInput.fill("khong-ton-tai-xyz");
  await page.waitForTimeout(200);
  const emptyResetVisible = await page.getByRole("button", { name: "Xóa bộ lọc" }).isVisible();
  await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
  await page.waitForTimeout(200);

  // Test Folder view (Thư mục)
  await page.getByRole("button", { name: "Thư mục" }).click();
  await page.waitForTimeout(250);
  report.push(await inspectPage(page, "kho-tree-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p1-kho-tree-1440.png") });
  await page.getByRole("button", { name: "Danh sách" }).click();
  await page.waitForTimeout(200);

  // Test QR Print popup HTML generation (intercept window.open)
  const qrHtmlLen = await page.evaluate(async () => {
    let written = "";
    const origOpen = window.open;
    window.open = () => ({
      document: { write: (s) => { written += s; }, close: () => {} },
      focus: () => {},
      print: () => {},
    });
    const btn = Array.from(document.querySelectorAll("button")).find((b) => b.innerText.includes("In nhãn QR"));
    if (btn) btn.click();
    await new Promise((r) => setTimeout(r, 900));
    window.open = origOpen;
    return written.length;
  });

  // Test Add Equipment modal
  await page.getByRole("button", { name: "+ Thêm thiết bị" }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 4000 });
  await page.waitForTimeout(200);
  report.push(await inspectPage(page, "kho-add-modal-1440"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  // Test Sidebar search
  const sideSearch = page.locator('input[placeholder*="Tìm chức năng"]');
  await sideSearch.fill("bao tri");
  await page.waitForTimeout(200);
  const sideMatch = await page.locator("aside nav button").count();
  await sideSearch.fill("");
  await page.waitForTimeout(150);

  // 2. QR LANDING PAGE (#thiet-bi/<id>) - 1440 & 390
  await page.goto(`${baseUrl}/#thiet-bi/${encodeURIComponent(invData[0].id)}`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  report.push(await inspectPage(page, "qr-page-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p1-qr-1440.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  report.push(await inspectPage(page, "qr-page-390"));
  await page.screenshot({ path: path.join(OUT_DIR, "p1-qr-390.png") });

  // 3. BẢO DƯỠNG (#admin/bao-tri) - 1440, 768, 390
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${baseUrl}/#admin/bao-tri`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  report.push(await inspectPage(page, "maintenance-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p1-maintenance-1440.png"), fullPage: true });

  // Open Hoàn thành modal
  let completeModalTested = false;
  let completeModalEscClosed = null;
  const doneBtn = page.getByRole("button", { name: "Hoàn thành" }).first();
  if (await doneBtn.isVisible().catch(() => false)) {
    completeModalTested = true;
    await doneBtn.click();
    await page.waitForSelector('[role="dialog"]', { timeout: 4000 });
    await page.waitForTimeout(200);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    completeModalEscClosed = !(await page.locator('[role="dialog"]').isVisible().catch(() => false));
    if (!completeModalEscClosed) {
      await page.getByRole("button", { name: "Hủy" }).click();
      await page.waitForTimeout(150);
    }
  }

  // Tablet 768
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(250);
  report.push(await inspectPage(page, "maintenance-768"));

  // Mobile 390
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  report.push(await inspectPage(page, "maintenance-390"));
  await page.screenshot({ path: path.join(OUT_DIR, "p1-maintenance-390.png"), fullPage: true });

  console.log("PHASE1_AUDIT_JSON:", JSON.stringify({
    searchChecks: { searchRows, emptyResetVisible, sideMatch, qrHtmlLen, completeModalTested, completeModalEscClosed },
    report,
    errors: errs,
  }, null, 2));

  await browser.close();
  if ((completeModalTested && !completeModalEscClosed) || errs.length > 0) {
    console.error("PHASE1_AUDIT_FAILED:", { completeModalTested, completeModalEscClosed, errors: errs });
    process.exit(1);
  }
})().catch((e) => { console.error(e); process.exit(1); });
