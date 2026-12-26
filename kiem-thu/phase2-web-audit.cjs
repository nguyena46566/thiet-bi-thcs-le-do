    const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const OUT_DIR = process.env.PHASE2_OUT_DIR || "C:/Users/phamn/chup-giao-dien/pw/out-bao-cao";
fs.mkdirSync(OUT_DIR, { recursive: true });

async function inspectDesktop(page, label) {
  return await page.evaluate((lbl) => {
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
          by: (hit.tagName + " " + (hit.innerText || hit.getAttribute("aria-label") || "")).trim().slice(0, 50),
        });
      }
    }
    const h1 = document.querySelector("h1");
    const narrowTds = Array.from(document.querySelectorAll("tbody td"))
      .filter((td) => td.innerText.trim().length > 10 && td.getBoundingClientRect().width < 80)
      .map((td) => ({ text: td.innerText.trim().slice(0, 25), w: Math.round(td.getBoundingClientRect().width) }));
    const radios = Array.from(document.querySelectorAll('input[type="radio"]')).map((r) => {
      const lblEl = r.closest("label");
      return lblEl ? { text: lblEl.innerText.trim(), w: Math.round(lblEl.getBoundingClientRect().width), h: Math.round(lblEl.getBoundingClientRect().height) } : null;
    }).filter(Boolean);

    const tblWraps = Array.from(document.querySelectorAll("table")).map((t) => {
      const wrap = t.parentElement;
      return wrap ? { scrollW: wrap.scrollWidth, clientW: wrap.clientWidth, overflowX: wrap.scrollWidth > wrap.clientWidth + 2 } : null;
    }).filter(Boolean);

    return {
      label: lbl,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      tableOverflow: tblWraps.some((x) => x.overflowX),
      tableWraps: tblWraps,
      h1Text: h1 ? h1.innerText.trim() : null,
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
  page.on("pageerror", (e) => { errs.push("PAGEERROR: " + e.message); console.error("PAGEERROR:", e.message); });
  page.on("console", (m) => { if (m.type() === "error") { errs.push("CONSOLE: " + m.text()); console.error("CONSOLE:", m.text()); } });

  const eq = JSON.parse(fs.readFileSync(path.join(REPO, "backend/catalog/equipment.json"), "utf8"));
  const invData = eq.map((e, i) => ({
    ...e,
    qtyGood: e.stock || 6,
    qtyBroken: i < 4 ? 2 : 0,
    qtyLost: i === 0 ? 1 : 0,
    qtyRepair: 0,
    unitPrice: 120000,
  }));
  const mockAdmin = {
    id: "a1", name: "NV Thiết bị (tạm)", username: "nhanvientb",
    roles: ["equipment", "sysadmin", "principal"],
    isAdmin: true, isEquipment: true, isSysadmin: true, isPrincipal: true, isHead: false, consentAt: "2026-01-01",
  };
  const mockRecords = [
    {
      id: "r-1", code: "PM-2026-001", subjectId: invData[0].subjectId, subjectName: "Toán học",
      teacherName: "Cô Trần Thị Mai", className: "8A", equipment: `${invData[0].name} (x2)`,
      items: [{ equipmentId: invData[0].id, name: invData[0].name, quantity: 2 }],
      borrowDate: "21/12/2026", returnDate: "21/12/2026", period: "Sáng tiết 2", status: "Mượn", createdAt: "2026-12-21T01:00:00Z",
    },
    {
      id: "r-2", code: "PM-2026-002", subjectId: invData[1].subjectId, subjectName: "Toán học",
      teacherName: "Thầy Nguyễn Văn Hùng", className: "9B", equipment: `${invData[1].name} (x1)`,
      items: [{ equipmentId: invData[1].id, name: invData[1].name, quantity: 1 }],
      borrowDate: "22/12/2026", returnDate: "22/12/2026", period: "Chiều tiết 1", status: "Chờ duyệt", createdAt: "2026-12-21T02:00:00Z",
    },
  ];
  const mockPurchases = [
    {
      id: "p-1", date: "15/12/2026", supplier: "Công ty Thiết bị Giáo dục Miền Trung", note: "HĐ 00452",
      total: 2400000, createdBy: "NV Thiết bị (tạm)",
      items: [{ equipmentId: invData[0].id, name: invData[0].name, quantity: 10, unitPrice: 120000, amount: 1200000 }, { equipmentId: invData[1].id, name: invData[1].name, quantity: 10, unitPrice: 120000, amount: 1200000 }],
    },
  ];
  const mockDisposals = [
    {
      id: "d-1", status: "Chờ duyệt", equipmentId: invData[0].id, name: invData[0].name, subjectId: invData[0].subjectId,
      quantity: 1, source: "broken", reason: "Hư hỏng không sửa được", decisionNo: "", note: "Từ phiếu bảo trì m1",
      date: "20/12/2026", unitPrice: 120000, value: 120000, createdBy: "NV Thiết bị (tạm)", createdAt: "2026-12-20T05:00:00Z",
    },
    {
      id: "d-2", status: "Đã duyệt", equipmentId: invData[1].id, name: invData[1].name, subjectId: invData[1].subjectId,
      quantity: 1, source: "broken", reason: "Thanh lý", decisionNo: "QĐ-18/2026", note: "",
      date: "10/12/2026", unitPrice: 120000, value: 120000, createdBy: "NV Thiết bị (tạm)", decidedBy: "Hiệu trưởng", createdAt: "2026-12-10T05:00:00Z",
    },
  ];
  const mockAudits = [
    {
      id: "au-1", status: "Đang kiểm kê", title: "Kiểm kê cuối học kỳ I năm học 2026–2027", subjectId: "",
      createdAt: "2026-12-20T03:00:00Z", createdBy: "NV Thiết bị (tạm)",
      items: invData.slice(0, 6).map((e, i) => ({
        equipmentId: e.id, name: e.name, subjectId: e.subjectId, location: e.location || "Kho chính",
        sysGood: e.qtyGood, sysBroken: e.qtyBroken, out: i === 0 ? 2 : 0,
        countGood: i < 3 ? e.qtyGood - (i === 0 ? 1 : 0) : null, countBroken: i < 3 ? e.qtyBroken : null, note: i === 0 ? "Thiếu 1 đang kiểm tra" : "",
      })),
    },
  ];

  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url());
    const p = u.pathname;
    if (p.includes("/auth/me")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: mockAdmin, authConfigured: true, testAccounts: false }) });
    if (p.includes("/inventory/equipment")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(invData) });
    if (p.includes("/records/stats")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total: 2, pending: 1, borrowing: 1, overdue: 0 }) });
    if (p.includes("/records")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockRecords) });
    if (p.includes("/purchases")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockPurchases) });
    if (p.includes("/disposals")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockDisposals) });
    if (p.includes("/audits/")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAudits[0]) });
    if (p.includes("/audits")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAudits) });
    if (p.includes("/rules")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ latePerDay: 2, lateMaxPerRecord: 10, damagePerUnit: 5, lossPerUnit: 10 }) });
    if (p.includes("/notifications/unread")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ count: 2 }) });
    if (p.includes("/demo-status")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ active: false }) });
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  const report = [];

  // 1. Mượn – trả thiết bị (#admin/muon-tra) + ReturnDialog
  await page.goto(`${baseUrl}/#admin/muon-tra`, { waitUntil: "networkidle" });
  await page.waitForSelector("tbody tr", { timeout: 8000 });
  await page.waitForTimeout(250);
  report.push(await inspectDesktop(page, "muon-tra-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p2-muon-tra-1440.png"), fullPage: true });

  // Verify all key action buttons on Mượn – trả are inside viewport without horizontal scroll at 1440px
  const actionButtonsInView1440 = await page.evaluate(() => {
    const names = ["Duyệt", "Từ chối", "Đã trả"];
    return names.map((n) => {
      const btn = Array.from(document.querySelectorAll("tbody button")).find((b) => b.innerText.trim() === n);
      if (!btn) return { name: n, visible: false };
      const r = btn.getBoundingClientRect();
      const wrap = btn.closest(".overflow-x-auto")?.getBoundingClientRect();
      const inWrap = !wrap || (r.left >= wrap.left - 1 && r.right <= wrap.right + 1);
      return { name: n, visible: r.width > 0 && r.right <= window.innerWidth && inWrap };
    });
  });

  // Open ReturnDialog via "Nhận trả" / "Đã trả" button
  let returnDialogTested = false;
  let returnDialogEscClosed = false;
  const retBtn = page.getByRole("button", { name: /Nhận trả|Đã trả/i }).first();
  if (await retBtn.isVisible().catch(() => false)) {
    returnDialogTested = true;
    await retBtn.click();
    await page.waitForSelector('[role="dialog"]', { timeout: 4000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT_DIR, "p2-return-dialog-1440.png") });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    returnDialogEscClosed = !(await page.locator('[role="dialog"]').isVisible().catch(() => false));
    if (!returnDialogEscClosed) await page.getByRole("button", { name: "Hủy" }).click();
  }

  // 2. Ghi tăng / Nhập kho (#admin/ghi-tang)
  await page.evaluate(() => { location.hash = "#admin/ghi-tang"; });
  await page.waitForTimeout(450);
  report.push(await inspectDesktop(page, "ghi-tang-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p2-ghi-tang-1440.png"), fullPage: true });

  // 3. Ghi giảm / Thanh lý (#admin/ghi-giam)
  await page.evaluate(() => { location.hash = "#admin/ghi-giam"; });
  await page.waitForTimeout(450);
  report.push(await inspectDesktop(page, "ghi-giam-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p2-ghi-giam-1440.png"), fullPage: true });

  // 4. Kiểm kê (#admin/kiem-ke) - open active audit
  await page.evaluate(() => { location.hash = "#admin/kiem-ke"; });
  await page.waitForTimeout(450);
  report.push(await inspectDesktop(page, "kiem-ke-1440"));
  await page.screenshot({ path: path.join(OUT_DIR, "p2-kiem-ke-1440.png"), fullPage: true });

  // Check ALL 4 screens at 1280x800 laptop viewport
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [slug, lbl] of [["muon-tra", "muon-tra-1280"], ["ghi-tang", "ghi-tang-1280"], ["ghi-giam", "ghi-giam-1280"], ["kiem-ke", "kiem-ke-1280"]]) {
    await page.evaluate((s) => { location.hash = `#admin/${s}`; }, slug);
    await page.waitForTimeout(300);
    report.push(await inspectDesktop(page, lbl));
  }

  console.log("PHASE2_AUDIT_JSON:", JSON.stringify({ actionButtonsInView1440, returnDialogTested, returnDialogEscClosed, report, errors: errs }, null, 2));
  await browser.close();
  const allActionsVisible = actionButtonsInView1440.every((x) => x.visible);
  const fullWidthOverflow1440 = report.filter((r) => ["muon-tra-1440", "kiem-ke-1440"].includes(r.label) && r.tableOverflow);
  if (!returnDialogTested || !returnDialogEscClosed || !allActionsVisible || fullWidthOverflow1440.length > 0 || errs.length > 0) {
    console.error("PHASE2_AUDIT_FAILED:", { returnDialogTested, returnDialogEscClosed, actionButtonsInView1440, fullWidthOverflow1440, errors: errs });
    process.exit(1);
  }
})().catch((e) => { console.error(e); process.exit(1); });
