// Kiểm thử cô lập danh mục hóa chất THCS & thiết bị dạy học bổ sung (P8-CHEM-CATALOG)
// Tách rõ kiểm tra P8 (equipment.json) và danh mục hợp nhất (equipment.json + tt38-supplement.json)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const root = path.resolve("backend");
const baseCatalog = JSON.parse(fs.readFileSync(path.join(root, "catalog", "equipment.json"), "utf8"));
const tt38Catalog = JSON.parse(fs.readFileSync(path.join(root, "catalog", "tt38-supplement.json"), "utf8"));

// Khóa môi trường tiến trình cha trước mọi dynamic import để tuyệt đối không kết nối DB thật hay dịch vụ ngoài
process.env = {
  TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot || "", PATH: process.env.PATH || "",
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off",
};

// 1. Schema validation on P8 base catalog (equipment.json)
assert.equal(baseCatalog.length, 137, "equipment.json phải giữ 67 mục gốc + 70 mục P8 = 137");
const ids = new Set();
const bySubject = new Map();
for (const item of baseCatalog) {
  assert.ok(item.id && !ids.has(item.id), `Trùng hoặc thiếu id: ${item.id}`);
  ids.add(item.id);
  assert.ok(item.name && item.subjectId, `Thiếu name/subjectId: ${item.id}`);
  for (const g of item.grades || []) {
    assert.ok([6, 7, 8, 9].includes(g), `Khối lớp ngoài THCS (6-9): ${item.id} -> ${g}`);
  }
  if (item.expiry) {
    assert.match(item.expiry, /^\d{2}\/\d{2}\/\d{4}$/, `Hạn dùng sai định dạng: ${item.id} -> ${item.expiry}`);
  }
  bySubject.set(item.subjectId, (bySubject.get(item.subjectId) || 0) + 1);
}

// All 70 newly added P8 items must start unverified (stock=0, expiry="", minStock=0)
const p8Items = baseCatalog.slice(67);
assert.equal(p8Items.length, 70, "Phải có đúng 70 mục P8 mới");
for (const item of p8Items) {
  assert.equal(item.stock, 0, `Mục P8 mới phải khởi tạo stock=0: ${item.id}`);
  assert.equal(item.expiry || "", "", `Mục P8 mới phải để trống expiry: ${item.id}`);
  assert.equal(item.minStock || 0, 0, `Mục P8 mới phải khởi tạo minStock=0: ${item.id}`);
  assert.equal(item.condition, "Chưa xác nhận", `Mục P8 mới phải có condition="Chưa xác nhận": ${item.id}`);
}

const teachingSubjects = [
  "hoa-hoc", "vat-li", "sinh-hoc", "cong-nghe", "toan-hoc", "lich-su-dia-li",
  "gdtc", "ngu-van-gdcd", "tieng-anh", "tin-hoc", "am-nhac", "mi-thuat",
];
for (const sid of teachingSubjects) {
  assert.ok((bySubject.get(sid) || 0) >= 3, `Môn ${sid} phải có >= 3 thiết bị, hiện có ${bySubject.get(sid) || 0}`);
}

const consumables = baseCatalog.filter((x) => x.kind === "Hóa chất" || x.kind === "Vật tư tiêu hao");
assert.equal(consumables.length, 54, `Phải có đúng 54 hóa chất/vật tư THCS, hiện có ${consumables.length}`);
const chemOnlyCount = consumables.filter((x) => x.kind === "Hóa chất").length;
assert.equal(chemOnlyCount, 50);

for (const required of [
  "Carmin (0,5ml)", "Formol (Andehit formic) - 500ml", "Xanh Methylen (25g)", "Xanh Methylen (25ml)",
  "Axit clohydric (HCl) - 500ml", "Axit sunfuric (H2SO4) - 500ml", "Natri hydroxit (NaOH) - 500g", "Kali permanganat (KMnO4) - 500g",
  "Axit axetic (CH3COOH) - 500ml", "Bạc nitrat (AgNO3) - 10g", "Bari clorua (BaCl2) - 500g", "Canxi cacbua (CaC2) - 500g", "Dung dịch Brom (Br2) 3% - 500ml",
  "Giấy đo pH", "Giấy quỳ tím - hộp 5 tệp", "Nước cất 1 lần",
]) {
  assert.ok(consumables.some((x) => x.name === required), `Thiếu hóa chất mẫu từ vattubk.com: ${required}`);
}

function copyBackend(tmp) {
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of fs.readdirSync(root)) {
    // Allowlist strictly — exclude .env*, data/, logs, and any real-environment files
    if (!(f.endsWith(".js") || ["package.json", "catalog", "node_modules"].includes(f))) continue;
    fs.cpSync(path.join(root, f), path.join(tmp, f), { recursive: true });
  }
}

function freePort() {
  return new Promise((res, rej) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
    s.on("error", rej);
  });
}

const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), "chem-empty-"));
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "chem-legacy-"));
let proc = null;

try {
  // 2. Empty temp DB: loads merged seed (equipment.json + tt38-supplement.json)
  copyBackend(tmp1);
  const eqMod1 = await import(pathToFileURL(path.join(tmp1, "equipment.js")));
  const inv1 = await import(pathToFileURL(path.join(tmp1, "inventory.js")));
  const mergedSeed = eqMod1.loadSeedEquipment();
  assert.equal(mergedSeed.length, baseCatalog.length + tt38Catalog.filter((x) => !ids.has(x.id)).length);

  await inv1.initInventory();
  const rows1 = await inv1.listInventory();
  assert.equal(rows1.length, mergedSeed.length, `DB trống phải nạp đủ ${mergedSeed.length} mục hợp nhất`);
  const hcl1 = rows1.find((x) => x.id === "hc-hcl-500ml");
  assert.ok(hcl1, "Thiếu hc-hcl-500ml sau initInventory");
  assert.equal(hcl1.kind, "Hóa chất");
  assert.equal(hcl1.unit, "Chai");
  assert.equal(hcl1.qtyGood, 0, "Mục mới chưa xác nhận phải có qtyGood=0");
  assert.equal(hcl1.expiry, "", "Mục mới chưa xác nhận phải để trống expiry");
  assert.equal(hcl1.minStock, 0, "Mục mới chưa xác nhận phải có minStock=0");
  assert.ok(hcl1.hazard && hcl1.concentration, "Thiếu hazard/concentration của HCl");
  const tt38Sample = rows1.find((x) => x.id === tt38Catalog[0].id);
  assert.ok(tt38Sample && tt38Sample.sourceRef === tt38Catalog[0].sourceRef, "Phải giữ sourceRef của mục TT38");
  assert.equal(tt38Sample.qtyGood, 0, "Mục TT38 phải có qtyGood=0");

  // 3. Legacy temp DB (67 original items): preserves user stock/minStock & never recreates deleted seed items
  copyBackend(tmp2);
  const dbMod2 = await import(pathToFileURL(path.join(tmp2, "database.js")));
  const inv2 = await import(pathToFileURL(path.join(tmp2, "inventory.js")));
  const eqCol2 = dbMod2.default.collection("equipment");
  for (const e of baseCatalog.slice(0, 67)) {
    await eqCol2.insert({
      id: e.id, name: e.name, subjectId: e.subjectId,
      category: e.category || (e.subjectId === "dung-chung" ? "shared" : "teaching"),
      targetStock: e.targetStock || null, perClass: e.perClass || null,
      grades: e.grades || [], keywords: e.keywords || [],
      location: e.location || "", unitPrice: 0, unit: "Bộ",
      qtyGood: e.id === "hh-den-con" ? 77 : (Number(e.stock) || 0),
      qtyBroken: e.id === "hh-den-con" ? 4 : 0,
      qtyLost: e.id === "hh-den-con" ? 3 : 0,
      qtyRepair: e.id === "hh-den-con" ? 2 : 0,
      minStock: e.id === "hh-den-con" ? 0 : undefined,
    });
  }
  await inv2.initInventory();
  const rows2 = await inv2.listInventory();
  assert.equal(rows2.length, mergedSeed.length, `DB cũ phải bổ sung đủ lên ${mergedSeed.length} mục`);
  const lamp = rows2.find((x) => x.id === "hh-den-con");
  assert.equal(lamp.qtyGood, 77);
  assert.equal(lamp.qtyBroken, 4);
  assert.equal(lamp.qtyLost, 3);
  assert.equal(lamp.qtyRepair, 2);
  assert.equal(lamp.minStock, 0, "initInventory không được ghi đè minStock=0 do người dùng đặt");
  assert.ok(rows2.some((x) => x.id === "an-dan-organ"));
  assert.ok(rows2.some((x) => x.id === "mt-gia-ve"));
  assert.ok(rows2.some((x) => x.id === "th-tin-bo-may-tinh-thuc-hanh"));

  // Delete an imported seed item and re-run initInventory -> must NOT be recreated
  await eqCol2.remove("hc-hcl-500ml");
  // Set minStock=0 explicitly on an existing chemical item -> must remain 0
  await eqCol2.update("hc-h2so4-500ml", { minStock: 0, qtyGood: 3, expiry: "15/08/2028" });
  await inv2.initInventory();
  const rows2After = await inv2.listInventory();
  assert.equal(rows2After.some((x) => x.id === "hc-hcl-500ml"), false, "Mục seed đã xóa không được tự tạo lại");
  const h2so4 = rows2After.find((x) => x.id === "hc-h2so4-500ml");
  assert.equal(h2so4.minStock, 0, "Không được ghi đè minStock=0 sau lần sync thứ hai");
  assert.equal(h2so4.qtyGood, 3);
  assert.equal(h2so4.expiry, "15/08/2028");

  // 4. Live HTTP endpoints on tmp1
  const port = await freePort();
  proc = spawn(process.execPath, ["server.js"], {
    cwd: tmp1,
    env: { ...process.env, PORT: String(port) },
    stdio: "pipe",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "nhanvientb", password: "Test@2026" }),
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];

  const eqRes = await (await fetch(`${base}/api/inventory/equipment`, { headers: { Cookie: cookie } })).json();
  const eqList = Array.isArray(eqRes) ? eqRes : eqRes.items;
  assert.equal(eqList.filter((x) => x.kind === "Hóa chất" || x.kind === "Vật tư tiêu hao").length, consumables.length);

  const alerts = await (await fetch(`${base}/api/inventory/alerts`, { headers: { Cookie: cookie } })).json();
  assert.equal(alerts.expired.length, 0, "Không có hóa chất giả định hết hạn");
  assert.equal(alerts.lowStock.length, 0, "Mục mới minStock=0 không gây cảnh báo tồn thấp giả");
  assert.equal(alerts.noExpiry.length, chemOnlyCount, "50 hóa chất chưa xác nhận nhãn lô phải nằm trong noExpiry");

  console.log(`PASS chem-catalog: base=${baseCatalog.length}, merged=${mergedSeed.length}, p8=70(stock0/noExpiry), consumables=${consumables.length}, noRecreateDeleted=ok, keepMinStock0=ok, noExpiryAlerts=${alerts.noExpiry.length}`);
} finally {
  if (proc) proc.kill();
  for (const d of [tmp1, tmp2]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
