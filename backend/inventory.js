import { getSystemConfig, validSchoolYear } from "./systemConfig.js";
/**
 * Phân hệ kho thiết bị (đợt 1):
 *  - Danh mục thiết bị lưu trong CSDL, số lượng theo tình trạng: tốt / hỏng / mất / đang sửa, đơn giá
 *  - Phiếu nhập kho (mua mới)
 *  - Ghi nhận hỏng / mất khi trả thiết bị
 *  - Điểm thi đua giáo viên theo quy chế (trừ điểm trả trễ, làm hỏng, làm mất; khóa khi dưới ngưỡng)
 */
import db, { newId } from "./database.js";
import notifications from "./notifications.js";
import { SUBJECTS } from "./chatTools.js";
import { canDecide } from "./auth.js";
import { setEquipmentCatalog, loadSeedEquipment, parseDate, todayVN, formatDate, isExpired } from "./equipment.js";

// Quy chế điểm thi đua
export const RULES = {
  startPoints: 100,     // điểm đầu năm học
  lockBelow: 70,        // dưới mức này: tạm khóa quyền đăng ký mượn
  latePerDay: 2,        // trả trễ (từ lần thứ 2): trừ mỗi ngày
  lateMaxPerRecord: 10, // tối đa mỗi phiếu
  damagePerUnit: 5,     // làm hỏng: trừ mỗi thiết bị
  lossPerUnit: 10,      // làm mất: trừ mỗi thiết bị
};

const equipmentCol = () => db.collection("equipment");
const purchaseCol = () => db.collection("purchases");
const penaltyCol = () => db.collection("penalties");
const lossCol = () => db.collection("lossreports");

// Các thao tác thay đổi số lượng chạy lần lượt, tránh hai yêu cầu cùng sửa một thiết bị
let chain = Promise.resolve();
function serial(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

const int = (v, min = 0, max = 100000) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const str = (v, max) => String(v ?? "").trim().slice(0, max);

/** Thêm các trường mà phần trợ lý AI / tính tồn kho đang dùng */
function withDerived(eq) {
  const parts = [`tốt ${eq.qtyGood}`];
  if (eq.qtyBroken) parts.push(`hỏng ${eq.qtyBroken}`);
  if (eq.qtyRepair) parts.push(`đang sửa ${eq.qtyRepair}`);
  if (eq.qtyLost) parts.push(`mất ${eq.qtyLost}`);
  if (eq.qtyLostPending) parts.push(`chờ xác nhận mất ${eq.qtyLostPending}`);
  const expired = isExpired(eq);
  if (expired) parts.push("HẾT HẠN – không cho mượn");
  return { accessories: [], ...eq, kind: eq.kind || "Thiết bị", expired, stock: expired ? 0 : eq.qtyGood, condition: parts.join(", ") };
}

async function readCatalog(store) {
  const list = (await store.collection("equipment").all()).map(withDerived);
  list.sort((a, b) => a.subjectId.localeCompare(b.subjectId) || a.name.localeCompare(b.name, "vi"));
  return list;
}

async function refreshCache() {
  const list = await readCatalog(db);
  setEquipmentCatalog(list);
  return list;
}

/** Khởi tạo & đồng bộ danh mục thiết bị, hóa chất từ catalog/equipment.json & tt38-supplement.json vào CSDL */
export async function initInventory() {
  const seed = loadSeedEquipment();
  const now = new Date().toISOString();
  const settingsCol = () => db.collection("settings");
  const existing = await equipmentCol().all();
  const byId = new Map(existing.map((x) => [x.id, x]));
  const importedDoc = await settingsCol().get("seedCatalogImported");
  const imported = new Set([...(importedDoc?.ids || []), ...existing.map((x) => x.id)]);
  const toInsert = existing.length === 0 && !importedDoc ? seed : seed.filter((e) => !imported.has(e.id));

  for (const e of toInsert) {
    const kind = ["Thiết bị", "Hóa chất", "Vật tư tiêu hao"].includes(e.kind) ? e.kind : "Thiết bị";
    await equipmentCol().insert({
      id: e.id, name: e.name, subjectId: e.subjectId,
      category: e.category || (e.subjectId === "dung-chung" ? "shared" : "teaching"),
      kind,
      targetStock: e.targetStock || null, perClass: e.perClass || null,
      grades: e.grades || [], keywords: e.keywords || [],
      location: e.location || "", topic: e.topic || "", sourceRef: e.sourceRef || "",
      unitPrice: 0, unit: e.unit || "Bộ", origin: "", fundSource: "Ngân sách", yearInUse: null,
      expiry: e.expiry || "", hazard: e.hazard || "", concentration: e.concentration || "",
      minStock: Number(e.minStock) || 0,
      shared: e.category === "shared" || e.subjectId === "dung-chung",
      qtyGood: /hỏng|đang sửa|thanh lý|chưa xác nhận/i.test(e.condition || "") ? 0 : Number(e.stock) || 0,
      qtyBroken: 0, qtyLost: 0, qtyRepair: 0,
      note: e.sourceRef ? `Danh mục tham chiếu ${e.sourceRef}. Số lượng thực tế chưa được xác nhận.` : "", createdAt: now, updatedAt: now,
    });
  }
  const nextIds = [...new Set([...imported, ...toInsert.map((e) => e.id)])];
  if (!importedDoc) {
    await settingsCol().insert({ id: "seedCatalogImported", ids: nextIds, updatedAt: now });
  } else if (nextIds.length !== (importedDoc.ids || []).length) {
    await settingsCol().update("seedCatalogImported", { ids: nextIds, updatedAt: now });
  }
  if (toInsert.length) console.log(`[Kho] Đã bổ sung ${toInsert.length} thiết bị từ danh mục gốc`);

  // Đồng bộ metadata còn thiếu (không ghi đè số lượng hoặc giá trị 0/tùy chỉnh người dùng đã đặt)
  for (const e of seed) {
    const cur = byId.get(e.id);
    if (!cur) continue;
    const patch = {};
    if (!cur.category && e.category) patch.category = e.category;
    if (cur.targetStock == null && e.targetStock != null) patch.targetStock = e.targetStock;
    if (cur.perClass == null && e.perClass != null) patch.perClass = e.perClass;
    if (!cur.kind && e.kind) patch.kind = e.kind;
    if (!cur.unit && e.unit) patch.unit = e.unit;
    if (!cur.topic && e.topic) patch.topic = e.topic;
    if (!cur.sourceRef && e.sourceRef) patch.sourceRef = e.sourceRef;
    if (!cur.hazard && e.hazard) patch.hazard = e.hazard;
    if (!cur.concentration && e.concentration) patch.concentration = e.concentration;
    if (cur.minStock == null && e.minStock != null) patch.minStock = Number(e.minStock);
    if (!cur.expiry && e.expiry) patch.expiry = e.expiry;
    if (Object.keys(patch).length) await equipmentCol().update(cur.id, patch);
  }
  await refreshCache();
}

// Thiết bị

export async function listInventory() {
  const rows = await refreshCache();
  const groups = new Map();
  for (const asset of await db.collection("assets").all()) {
    if (!groups.has(asset.equipmentId)) groups.set(asset.equipmentId, []);
    groups.get(asset.equipmentId).push(asset);
  }
  const lots = new Map();
  for (const lot of await db.collection("lots").all()) {
    if (!lots.has(lot.equipmentId)) lots.set(lot.equipmentId, []);
    lots.get(lot.equipmentId).push(lot);
  }
  return rows.map(row => ({ ...row, assets: groups.get(row.id) || [], lots: lots.get(row.id) || [] }));
}

// Một tem đại diện cho một chiếc đã kiểm tra thực tế. Cấp tem không tăng tồn kho.
export function saveAsset(equipmentId, body, user) {
  return serial(async () => {
    const eq = await equipmentCol().get(equipmentId);
    if (!eq || (eq.kind && eq.kind !== "Thiết bị")) return { error: "Chỉ cấp mã riêng cho thiết bị." };
    const assets = db.collection("assets");
    const existing = body.id ? await assets.get(body.id) : null;
    if (body.id && existing?.equipmentId !== equipmentId) return { error: "Mã không thuộc thiết bị này.", status: 404 };
    const serialNo = str(body.serialNo, 80);
    const location = str(body.location, 120);
    if (!serialNo || !location) return { error: "Nhập số sê-ri hoặc số tài sản và vị trí." };
    const all = await assets.all();
    if (all.some(a => a.id !== existing?.id && a.serialNo.toUpperCase() === serialNo.toUpperCase()))
      return { error: "Số sê-ri hoặc số tài sản đã có tem. Hãy chọn in lại.", status: 409 };
    if (!existing && all.filter(a => a.equipmentId === equipmentId).length >= eq.qtyGood + eq.qtyBroken + eq.qtyRepair)
      return { error: "Đã cấp đủ mã theo số lượng trong kho.", status: 409 };
    const id = existing?.id || "LD-" + newId().replaceAll("-", "").slice(0, 12).toUpperCase();
    const now = new Date().toISOString();
    const fields = { serialNo, location, updatedAt: now };
    const value = existing ? await assets.update(id, fields) : await assets.insert({ id, equipmentId, ...fields, createdAt: now });
    await logChange(eq, eq, { kind: existing ? "Cập nhật tem" : "Cấp tem", refId: id, always: true,
      by: user.name, byId: user.id, note: [id, existing && existing.serialNo + " · " + existing.location, serialNo + " · " + location].filter(Boolean).join(" → ") });
    return { value };
  });
}

function validateAccessories(rows) {
  if (!Array.isArray(rows) || rows.length > 30) return { error: "Danh sách phụ kiện tối đa 30 mục." };
  const names = new Set();
  const value = [];
  for (const row of rows) {
    const name = typeof row?.name === "string" ? row.name.normalize("NFC").trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 120 || names.has(name.toLowerCase()))
      return { error: "Tên phụ kiện phải khác nhau và dài từ 1 đến 120 ký tự." };
    if (!Number.isSafeInteger(row.quantity) || row.quantity < 1)
      return { error: "Số lượng phụ kiện phải là số nguyên dương." };
    names.add(name.toLowerCase());
    value.push({ name, quantity: row.quantity });
  }
  return { value };
}

// Mã in trên tem là khóa duy nhất của lô. Chỉ cập nhật khi có id tường minh.
function saveLot(equipmentId, body, user) {
  return serial(async () => {
    const eq = await equipmentCol().get(equipmentId);
    if (!eq) return { error: "Không tìm thấy vật tư.", status: 404 };
    if (!["Hóa chất", "Vật tư tiêu hao"].includes(eq.kind))
      return { error: "Chỉ quản lý lô cho hóa chất hoặc vật tư tiêu hao." };

    const lots = db.collection("lots");
    const editing = body.id !== undefined;
    const requested = body.code ?? body.lotCode ?? "";
    if (typeof requested !== "string" || (editing && typeof body.id !== "string"))
      return { error: "Mã lô không hợp lệ." };
    const code = requested.trim().toUpperCase();
    const month = todayVN().toISOString().slice(0, 7).replace("-", "");
    const id = editing ? body.id.trim().toUpperCase() : code || `LO-${month}-${newId().slice(0, 4).toUpperCase()}`;
    if (!/^LO-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(id) || id.length > 60 || (code && code !== id))
      return { error: "Mã lô phải bắt đầu bằng LO- và không thể đổi sau khi cấp." };
    const prior = await lots.get(id);
    const duplicate = { error: "Mã lô đã tồn tại.", status: 409 };
    if (editing && prior?.equipmentId !== equipmentId) return { error: "Không tìm thấy lô.", status: 404 };
    if (!editing && prior) return duplicate;

    const qtyInitial = body.qtyInitial === undefined ? prior?.qtyInitial : body.qtyInitial;
    const qtyConsumed = body.qtyConsumed === undefined ? prior?.qtyConsumed ?? 0 : body.qtyConsumed;
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    if (!valid(qtyInitial) || !qtyInitial || !valid(qtyConsumed) || qtyConsumed > qtyInitial)
      return { error: "Số nhập phải là số nguyên dương, số tiêu hao từ 0 đến số nhập." };
    const qtyRemaining = qtyInitial - qtyConsumed;
    if (body.qtyRemaining !== undefined && body.qtyRemaining !== qtyRemaining)
      return { error: "Số còn lại phải bằng số nhập trừ số tiêu hao." };
    const expiry = body.expiry === undefined ? prior?.expiry ?? "" : body.expiry;
    if (typeof expiry !== "string" || (expiry && (!/^(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})$/.test(expiry) || !parseDate(expiry))))
      return { error: "Hạn dùng của lô không hợp lệ." };
    const now = new Date().toISOString();
    const lot = {
      id, code: id, equipmentId, qtyInitial, qtyConsumed, qtyRemaining,
      expiry: expiry ? formatDate(parseDate(expiry)) : "",
      supplier: str(body.supplier ?? prior?.supplier, 150), note: str(body.note ?? prior?.note, 300),
      createdAt: prior?.createdAt ?? now, createdBy: prior?.createdBy ?? user.name,
      updatedAt: now, updatedBy: user.name,
    };
    if (editing) await lots.update(id, lot);
    else {
      try { await lots.insert(lot); }
      catch (err) {
        if (err.code === "23505") return duplicate;
        throw err;
      }
    }
    // Theo dõi phân bổ lô độc lập với các phiếu ghi tăng, xuất dùng của kho.
    await logChange(eq, eq, { always: true, kind: editing ? "Sửa lô" : "Thêm lô", refId: id,
      by: user.name, byId: user.id, note: `${id} · nhập ${qtyInitial}, tiêu hao ${qtyConsumed}, còn ${qtyRemaining} ${eq.unit || ""}` });
    return { value: { ...lot, unit: eq.unit } };
  });
}

function validateEquipment(b, partial = false) {
  const out = {};
  if (b.accessories !== undefined) {
    const checked = validateAccessories(b.accessories);
    if (checked.error) return checked;
    out.accessories = checked.value;
  }
  if (!partial || b.name !== undefined) {
    out.name = str(b.name, 150);
    if (!out.name) return { error: "Tên thiết bị không được để trống" };
  }
  if (!partial || b.subjectId !== undefined) {
    if (!SUBJECTS.some((s) => s.id === b.subjectId)) return { error: "Môn học không hợp lệ" };
    out.subjectId = b.subjectId;
  }
  for (const k of ["qtyGood", "qtyBroken", "qtyLost", "qtyRepair"]) {
    if (b[k] === undefined) { if (!partial) out[k] = 0; continue; }
    const n = int(b[k]);
    if (n === null) return { error: "Số lượng phải là số nguyên từ 0 trở lên" };
    out[k] = n;
  }
  if (b.unitPrice !== undefined || !partial) {
    const p = int(b.unitPrice ?? 0, 0, 1_000_000_000);
    if (p === null) return { error: "Đơn giá không hợp lệ" };
    out.unitPrice = p;
  }
  if (b.location !== undefined || !partial) out.location = str(b.location, 120);
  // Thông tin quản lý tài sản (theo cách các phần mềm quản lý trường học ghi sổ)
  if (b.unit !== undefined || !partial) out.unit = str(b.unit, 20) || "Cái";
  if (b.topic !== undefined || !partial) out.topic = str(b.topic, 200); // chủ đề / bài theo chương trình
  // Loại: thiết bị (mượn – trả), hóa chất (có hạn dùng), vật tư tiêu hao (dùng hết, không trả)
  if (b.kind !== undefined || !partial) out.kind = ["Thiết bị", "Hóa chất", "Vật tư tiêu hao"].includes(b.kind) ? b.kind : "Thiết bị";
  if (b.expiry !== undefined || !partial) {
    out.expiry = b.expiry ? (parseDate(b.expiry) ? formatDate(parseDate(b.expiry)) : null) : "";
    if (out.expiry === null) return { error: "Hạn sử dụng không hợp lệ (DD/MM/YYYY)" };
  }
  if (b.hazard !== undefined || !partial) out.hazard = str(b.hazard, 80); // độc, dễ cháy, ăn mòn…
  if (b.concentration !== undefined || !partial) out.concentration = str(b.concentration, 40);
  if (b.minStock !== undefined || !partial) out.minStock = int(b.minStock ?? 0, 0, 100000) ?? 0; // dưới mức này thì cảnh báo
  if (b.highValue !== undefined || !partial) out.highValue = !!b.highValue; // giá trị cao: mượn nhiều ngày cần duyệt đặc biệt
  if (b.origin !== undefined || !partial) out.origin = str(b.origin, 60);
  if (b.fundSource !== undefined || !partial) out.fundSource = ["Ngân sách", "Xã hội hóa", "Tài trợ", "Khác"].includes(b.fundSource) ? b.fundSource : "Ngân sách";
  if (b.yearInUse !== undefined || !partial) {
    const y = b.yearInUse === "" || b.yearInUse == null ? null : int(b.yearInUse, 1990, 2100);
    if (b.yearInUse !== "" && b.yearInUse != null && y === null) return { error: "Năm đưa vào sử dụng không hợp lệ" };
    out.yearInUse = y;
  }
  if (b.shared !== undefined || !partial) out.shared = !!b.shared; // thiết bị dùng chung nhiều môn
  if (b.note !== undefined || !partial) out.note = str(b.note, 300);
  if (b.imageUrl !== undefined || !partial) {
    const u = str(b.imageUrl, 300);
    out.imageUrl = u && u.startsWith("/thiet-bi/") ? u : "";
  }
  if (b.grades !== undefined || !partial) out.grades = (Array.isArray(b.grades) ? b.grades : []).map(Number).filter((g) => g >= 6 && g <= 9);
  if (b.keywords !== undefined || !partial) {
    const kw = Array.isArray(b.keywords) ? b.keywords : String(b.keywords || "").split(",");
    out.keywords = kw.map((k) => str(k, 40)).filter(Boolean).slice(0, 15);
  }
  return { value: out };
}

const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function createEquipment(body, user) {
  return serial(async () => {
    const v = validateEquipment(body);
    if (v.error) return v;
    const now = new Date().toISOString();
    const eq = { id: `${slug(v.value.name) || "tb"}-${newId().slice(0, 4)}`, ...v.value, createdAt: now, updatedAt: now, createdBy: user.name };
    await equipmentCol().insert(eq);
    await logChange(null, eq, { kind: "Thêm thiết bị", by: user.name });
    await refreshCache();
    return { value: withDerived(eq) };
  });
}

export function updateEquipment(id, body, by) {
  return serial(async () => {
    if (!(await equipmentCol().get(id))) return { error: "Không tìm thấy thiết bị", status: 404 };
    const v = validateEquipment(body, true);
    if (v.error) return v;
    const before = await equipmentCol().get(id);
    if (v.value.kind === "Thiết bị" && before.kind !== v.value.kind && (await db.collection("lots").all()).some(l => l.equipmentId === id))
      return { error: "Không thể đổi vật tư đã có lô thành thiết bị.", status: 409 };
    // Số "mất" và "đang sửa" phát sinh từ phiếu xác nhận mất, bảo trì: không sửa tay để tránh che giấu thất thoát
    for (const k of ["qtyLost", "qtyRepair"]) {
      if (v.value[k] !== undefined && v.value[k] !== (before[k] || 0)) return { error: "Số thiết bị mất, đang sửa chỉ thay đổi qua phiếu xác nhận mất và phiếu bảo trì", status: 409 };
    }
    const eq = await equipmentCol().update(id, { ...v.value, updatedAt: new Date().toISOString() });
    await logChange(before, eq, { kind: "Sửa trực tiếp", by: by?.name || "" });
    await refreshCache();
    return { value: withDerived(eq) };
  });
}

export function deleteEquipment(id, by) {
  return serial(async () => {
    const before = await equipmentCol().get(id);
    if (!before) return { error: "Không tìm thấy thiết bị", status: 404 };
    const active = await db.records.findActive();
    if (active.some((r) => (r.items || []).some((it) => it.equipmentId === id))) {
      return { error: "Thiết bị đang có trong phiếu chờ duyệt hoặc đang mượn, chưa xóa được", status: 409 };
    }
    const left = (before.qtyGood || 0) + (before.qtyBroken || 0) + (before.qtyRepair || 0) + (before.qtyLostPending || 0);
    if (left > 0) return { error: `Còn ${left} thiết bị trong kho: hãy ghi giảm (thanh lý, điều chuyển) trước khi xóa khỏi danh mục`, status: 409 };
    if ((await db.collection("lots").all()).some(l => l.equipmentId === id))
      return { error: "Không thể xóa vật tư đã có lô.", status: 409 };
    await equipmentCol().remove(id);
    await logChange(before, { id: before.id, name: before.name }, { kind: "Xóa khỏi danh mục", by: by?.name || "", always: true });
    await refreshCache();
    return { value: true };
  });
}

/** Cộng/trừ số lượng theo tình trạng; không để số âm */
// Nhật ký thay đổi số lượng (mọi thay đổi kho đều ghi: ai, khi nào, vì sao)
const changeCol = () => db.collection("changelog");
const QTY_KEYS = ["qtyGood", "qtyBroken", "qtyRepair", "qtyLostPending", "qtyLost", "qtyDisposed", "qtyConsumed"];

/** Ghi nhật ký từ trạng thái trước và sau. meta = { kind, refId, by, note } */
export async function logChange(before, after, meta = {}, store = db) {
  if (!before && !after) return;
  const diff = {};
  for (const k of QTY_KEYS) {
    const d = (Number(after?.[k]) || 0) - (Number(before?.[k]) || 0);
    if (d) diff[k] = d;
  }
  if (!Object.keys(diff).length && !meta.always) return;
  const eq = after || before;
  await store.collection("changelog").insert({
    id: newId(), createdAt: new Date().toISOString(), equipmentId: eq.id, name: eq.name,
    kind: meta.kind || "khác", refId: meta.refId || null, by: meta.by || "", byId: meta.byId || null, note: str(meta.note, 300), diff,
    ...(meta.missingAccessories && { missingAccessories: meta.missingAccessories }),
    ...(meta.lots && { lots: meta.lots }),
    before: Object.fromEntries(QTY_KEYS.map(k => [k, before?.[k] || 0])),
    after: Object.fromEntries(QTY_KEYS.map(k => [k, after?.[k] || 0])),
  });
}

async function applyDelta(id, delta, meta = {}, store = db) {
  const eq = await store.collection("equipment").get(id);
  if (!eq) return null;
  const patch = { updatedAt: new Date().toISOString() };
  for (const [k, d] of Object.entries(delta)) {
    const next = (Number(eq[k]) || 0) + d;
    if (!Number.isSafeInteger(next) || next < 0) {
      throw Object.assign(new Error("Số lượng " + eq.name + " đã thay đổi. Hãy kiểm tra lại tồn kho."), { code: "STOCK_CONFLICT" });
    }
    patch[k] = next;
  }
  const after = await store.collection("equipment").update(id, patch);
  await logChange(eq, after, meta, store);
  return after;
}

export async function listChanges(equipmentId) {
  return (await changeCol().all()).filter((c) => !equipmentId || c.equipmentId === equipmentId);
}

// Gọi trong serial() để việc chọn và trừ lô không xen với một lần xuất khác.
export async function planLotConsumption(eq, quantity) {
  const lots = (await db.collection("lots").all()).filter(l => l.equipmentId === eq.id);
  if (!lots.length) return null;
  const today = todayVN();
  const eligible = lots.flatMap(l => {
    if (!Number.isSafeInteger(l.qtyRemaining) || l.qtyRemaining <= 0 ||
        !Number.isSafeInteger(l.qtyConsumed) || l.qtyConsumed < 0) return [];
    const expiry = l.expiry ? parseDate(l.expiry) : null;
    // Hóa chất chưa xác nhận hạn không được tính là còn hạn.
    if ((l.expiry && !expiry) || (expiry && expiry < today) || (!expiry && eq.kind === "Hóa chất")) return [];
    return [{ lot: l, date: expiry ? expiry.getTime() : Infinity }];
  }).sort((a, b) => a.date - b.date || a.lot.id.localeCompare(b.lot.id));
  const available = eligible.reduce((sum, x) => sum + x.lot.qtyRemaining, 0);
  if (quantity > available) return { error: `Chỉ còn ${available} ${eq.unit || ""} trong các lô còn hạn.` };
  let remaining = quantity;
  const value = [];
  for (const { lot } of eligible) {
    if (!remaining) break;
    const taken = Math.min(remaining, lot.qtyRemaining);
    value.push({ lotCode: lot.id, quantity: taken, expiry: lot.expiry || "" });
    remaining -= taken;
  }
  return { value };
}

export async function applyLotConsumption(allocations, user) {
  const lots = db.collection("lots");
  for (const allocation of allocations) {
    const lot = await lots.get(allocation.lotCode);
    await lots.update(lot.id, {
      qtyRemaining: lot.qtyRemaining - allocation.quantity,
      qtyConsumed: lot.qtyConsumed + allocation.quantity,
      updatedAt: new Date().toISOString(), updatedBy: user.name,
    });
  }
}

// Phiếu nhập kho (mua mới)

export async function listPurchases() {
  return purchaseCol().all();
}

export function createPurchase(body, user) {
  return serial(async () => {
    const date = parseDate(body.date);
    if (!date) return { error: "Ngày nhập không hợp lệ (DD/MM/YYYY)" };
    if (!Array.isArray(body.items) || !body.items.length) return { error: "Cần ít nhất một thiết bị" };
    let proposal = null;
    if (body.proposalId !== undefined && body.proposalId !== null && body.proposalId !== "") {
      if (typeof body.proposalId !== "string") return { error: "Mã đề xuất không hợp lệ." };
      if (!user.isEquipment) return { error: "Chỉ nhân viên thiết bị được nhập kho từ đề xuất.", status: 403 };
      proposal = await db.collection("proposals").get(body.proposalId);
      if (!proposal) return { error: "Không tìm thấy đề xuất.", status: 404 };
      if (proposal.status !== "Đã mua") return { error: "Chỉ lập phiếu nhập từ đề xuất đã mua.", status: 409 };
      if ((await listPurchases()).some(p => p.proposalId === proposal.id)) {
        return { error: "Đề xuất đã có phiếu nhập kho.", status: 409 };
      }
      if (body.items.length !== proposal.items?.length || body.items.length > 50) {
        return { error: "Phiếu nhập phải có đủ các dòng của đề xuất (tối đa 50 dòng)." };
      }
    }
    const proposalLines = new Set();
    const items = [], codes = new Set(), lots = db.collection("lots");
    for (const it of body.items.slice(0, 50)) {
      const eq = await equipmentCol().get(it?.equipmentId);
      const qty = int(it?.quantity, 1, 10000), price = int(it?.unitPrice ?? 0, 0, 1_000_000_000);
      if (!eq || qty === null || price === null) return { error: "Danh sách thiết bị nhập không hợp lệ" };
      if (proposal) {
        const index = it.proposalItemIndex;
        const approved = Number.isInteger(index) ? proposal.items[index] : null;
        if (!approved || proposalLines.has(index) || approved.quantity !== qty ||
            (approved.equipmentId && approved.equipmentId !== eq.id) ||
            (!approved.equipmentId && approved.subjectId && approved.subjectId !== eq.subjectId)) {
          return { error: "Thiết bị hoặc số lượng nhập không khớp dòng đề xuất." };
        }
        proposalLines.add(index);
      }
      const rawExpiry = it.expiry ?? "", rawCode = it.lotCode ?? "";
      if (typeof rawExpiry !== "string" || typeof rawCode !== "string") return { error: "Hạn dùng hoặc mã lô không hợp lệ." };
      const expiry = rawExpiry.trim();
      let code = rawCode.trim().toUpperCase();
      if ((expiry || code) && !["Hóa chất", "Vật tư tiêu hao"].includes(eq.kind)) return { error: "Chỉ nhập lô cho hóa chất hoặc vật tư tiêu hao." };
      if (expiry && (!/^(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})$/.test(expiry) || !parseDate(expiry))) return { error: "Hạn dùng không hợp lệ (DD/MM/YYYY)." };
      if (expiry && !code) code = "LO-" + todayVN().toISOString().slice(0, 7).replace("-", "") + "-" + newId().replaceAll("-", "").slice(0, 12).toUpperCase();
      if (code) {
        if (code.length > 60 || !/^LO-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code)) return { error: "Mã lô phải bắt đầu bằng LO-." };
        if (codes.has(code) || await lots.get(code)) return { error: "Mã lô đã tồn tại.", status: 409 };
        codes.add(code);
      }
      items.push({ equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: qty, unitPrice: price, amount: qty * price,
        ...(proposal && { proposalItemIndex: it.proposalItemIndex }),
        ...(code && { lotCode: code, expiry: expiry ? formatDate(parseDate(expiry)) : "" }) });
    }
    const purchaseId = newId();
    const now = new Date().toISOString();
    for (const it of items) {
      await applyDelta(it.equipmentId, { qtyGood: it.quantity }, { kind: "Ghi tăng", by: user.name, byId: user.id, refId: purchaseId,
        note: it.quantity + " × " + it.unitPrice.toLocaleString("vi-VN") + " đ" + (body.supplier ? " – " + str(body.supplier, 80) : "") });
      const patch = {};
      if (it.unitPrice > 0) patch.unitPrice = it.unitPrice;
      if (it.expiry) {
        const eq = await equipmentCol().get(it.equipmentId), old = parseDate(eq.expiry), next = parseDate(it.expiry);
        if (!old || isExpired(eq) || next > old) patch.expiry = it.expiry;
      }
      if (Object.keys(patch).length) await equipmentCol().update(it.equipmentId, patch);
      if (it.lotCode) await lots.insert({
        id: it.lotCode, code: it.lotCode, equipmentId: it.equipmentId, qtyInitial: it.quantity, qtyConsumed: 0, qtyRemaining: it.quantity,
        expiry: it.expiry, supplier: str(body.supplier, 150), note: str(body.note, 300),
        createdAt: now, createdBy: user.name, updatedAt: now, updatedBy: user.name
      });
    }
    const doc = { id: purchaseId, ...(proposal && { proposalId: proposal.id }), date: formatDate(date), supplier: str(body.supplier, 150), note: str(body.note, 300),
      items, total: items.reduce((s, it) => s + it.amount, 0), createdBy: user.name, createdAt: now };
    await purchaseCol().insert(doc);
    await refreshCache();
    return { value: doc };
  });
}

// Điểm thi đua

/**
 * Điểm gắn với ai: phiếu giáo viên tự gửi -> tài khoản Google của giáo viên;
 * phiếu quản trị viên đăng ký hộ -> theo họ tên giáo viên ghi trên phiếu.
 */
export const teacherKey = (r) => (r.createdByAdmin ? `ten:${slug(r.teacherName || "")}` : r.userId);

/** Năm học tính từ 01/09: tháng 9/2026 – tháng 8/2027 là "2026-2027" */
export function schoolYearOf(d = new Date()) {
  const y = d.getFullYear(), m = d.getMonth();
  return m >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

export async function activeSchoolYear() {
  const config = await getSystemConfig();
  return validSchoolYear(config?.schoolYear) ? config.schoolYear : schoolYearOf();
}

async function penaltiesOf(userId, year, store = db) {
  year ??= await activeSchoolYear();
  return (await store.collection("penalties").all()).filter((p) => p.userId === userId && p.schoolYear === year);
}

export async function scoreOf(userId) {
  const list = await penaltiesOf(userId);
  const score = RULES.startPoints + list.reduce((s, p) => s + (Number(p.points) || 0), 0);
  return { score, locked: score < RULES.lockBelow, history: list };
}

async function addPenalty(p, store = db, year) {
  const doc = { id: newId(), createdAt: new Date().toISOString(), schoolYear: year ?? await activeSchoolYear(), ...p };
  await store.collection("penalties").insert(doc);
  return doc;
}

/** Bảng điểm tất cả giáo viên có phiếu hoặc có điểm trong năm học */
export async function listScores() {
  const year = await activeSchoolYear();
  const map = new Map();
  const touch = (userId, name) => {
    if (!userId) return null;
    if (!map.has(userId)) map.set(userId, { userId, teacherName: name, points: 0, records: 0, late: 0, damaged: 0, lost: 0 });
    const t = map.get(userId);
    if (name && !t.teacherName) t.teacherName = name;
    return t;
  };
  for (const r of await db.records.findAll()) {
    const key = teacherKey(r);
    if (!key) continue;
    const date = parseDate(r.borrowDate);
    const recordYear = r.schoolYear || (date && schoolYearOf(new Date(date.getTime() + 12 * 3600000)));
    if (recordYear !== year) continue;
    const t = touch(key, r.createdByAdmin ? r.teacherName : r.userName || r.teacherName);
    t.records++;
  }
  for (const p of await penaltyCol().all()) {
    if (p.schoolYear !== year) continue;
    const t = touch(p.userId, p.teacherName);
    t.points += Number(p.points) || 0;
    if (p.kind === "late") t.late++;
    if (p.kind === "damage") t.damaged += p.quantity || 0;
    if (p.kind === "loss") t.lost += p.quantity || 0;
  }
  return [...map.values()]
    .map((t) => ({ ...t, score: RULES.startPoints + t.points, locked: RULES.startPoints + t.points < RULES.lockBelow }))
    .sort((a, b) => a.score - b.score || a.teacherName.localeCompare(b.teacherName, "vi"));
}

export async function adjustPoints({ userId, teacherName, points, reason }, admin) {
  const p = int(points, -100, 100);
  if (!userId || p === null || p === 0) return { error: "Số điểm phải từ -100 đến 100 và khác 0" };
  const why = str(reason, 200);
  if (!why) return { error: "Cần ghi lý do điều chỉnh" };
  return { value: await addPenalty({ userId, teacherName: str(teacherName, 80), kind: "manual", points: p, reason: why, createdBy: admin.name }) };
}

export async function unlockTeacher({ userId, teacherName }, admin) {
  const { score } = await scoreOf(userId);
  if (score >= RULES.lockBelow) return { error: "Giáo viên này không bị khóa" };
  return { value: await addPenalty({ userId, teacherName: str(teacherName, 80), kind: "manual", points: RULES.lockBelow - score, reason: "Quản trị viên mở khóa quyền mượn", createdBy: admin.name }) };
}

// Chạy trong serial từ lúc kiểm tra tem đến lúc lưu phiếu.
export async function checkAssets(items, exceptId, store = db) {
  const codes = new Set();
  for (const row of items) {
    if (row.assetIds === undefined) continue;
    if (!Array.isArray(row.assetIds) || row.assetIds.length > row.quantity)
      return { error: "Danh sách tem không hợp lệ hoặc vượt số lượng thiết bị." };
    for (const id of row.assetIds) {
      if (typeof id !== "string" || !id || codes.has(id))
        return { error: "Mã tem không hợp lệ hoặc bị trùng." };
      if ((await store.collection("assets").get(id))?.equipmentId !== row.equipmentId)
        return { error: "Tem không thuộc thiết bị đã chọn." };
      codes.add(id);
    }
  }
  if (!codes.size) return null;
  const busy = row => row.assetIds?.some(id => codes.has(id));
  const loans = await store.records.findActive();
  if (loans.some(r => r.id !== exceptId && r.items?.some(busy)))
    return { error: "Tem đã có trên phiếu chờ duyệt hoặc đang mượn.", status: 409 };
  const work = await store.collection("maintenance").all();
  if (work.some(m => m.status === "Đang thực hiện" && busy(m)))
    return { error: "Thiết bị đang bảo trì.", status: 409 };
  return null;
}

export async function assignAssets(record, rows, returning = false, store = db) {
  const items = (record.items || []).map(item => ({ ...item }));
  const seen = new Set();
  if (rows != null && !Array.isArray(rows)) return { error: "Danh sách thiết bị không hợp lệ." };
  for (const row of rows || []) {
    if (row?.assetIds === undefined) continue;
    const item = items.find(i => i.equipmentId === row.equipmentId);
    if (!item || seen.has(item.equipmentId) || !Array.isArray(row.assetIds))
      return { error: "Dòng thiết bị không thuộc phiếu, bị lặp hoặc sai định dạng tem." };
    seen.add(item.equipmentId);
    const ids = row.assetIds;
    if (new Set(ids).size !== ids.length) return { error: "Tem bị trùng." };
    // Trả cả phiếu: chỉ bổ sung danh tính còn thiếu, không thay thế chiếc đã giao.
    item.assetIds = returning ? [...new Set([...(item.assetIds || []), ...ids])] : ids;
  }
  const conflict = await checkAssets(items, record.id, store);
  return conflict || { value: items };
}

// Trả thiết bị: ghi hỏng / mất, tính điểm

/**
 * Kiểm tra báo cáo trả: [{ equipmentId, damaged, lost }]
 * Số hỏng + mất của mỗi thiết bị không vượt số lượng mượn (nếu phiếu có danh sách mã thiết bị).
 */
async function validateReturnItems(record, items, store) {
  if (Array.isArray(items) && items.length > 20 && items.some(i => i?.assetIds !== undefined || i?.missingAccessories !== undefined)) return { error: "Tối đa 20 dòng trả." };
  const tagged = await assignAssets(record, items, true, store);
  if (tagged.error) return tagged;
  const out = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 20)) {
    const damaged = int(it?.damaged ?? 0, 0, 1000), lost = int(it?.lost ?? 0, 0, 1000), consumed = int(it?.consumed ?? 0, 0, 100000);
    if (damaged === null || lost === null || consumed === null) return { error: "Số lượng hỏng/mất/đã dùng không hợp lệ" };
    const missing = validateAccessories(it?.missingAccessories === undefined ? [] : it.missingAccessories);
    if (missing.error) return missing;
    if (!damaged && !lost && !consumed && !it?.assetIds?.length && !missing.value.length) continue;
    const eq = await store.collection("equipment").get(it.equipmentId);
    if (!eq) return { error: "Thiết bị trong báo cáo trả không tồn tại" };
    if (out.some(row => row.equipmentId === eq.id) || damaged + lost + consumed > eq.qtyGood)
      return { error: "Kiểm tra mã bị trùng hoặc số lượng trả vượt tồn tốt.", status: 409 };
    const borrowed = (record.items || []).find((x) => x.equipmentId === eq.id)?.quantity;
    if (borrowed !== undefined && damaged + lost + consumed > borrowed) return { error: `"${eq.name}": số hỏng + mất + đã dùng vượt số lượng đã mượn (${borrowed})` };
    if (consumed && (eq.kind || "Thiết bị") === "Thiết bị") return { error: `"${eq.name}" là thiết bị, không ghi “đã dùng hết”` };
    for (const part of missing.value) {
      const spec = eq.accessories?.find(a => a.name.toLowerCase() === part.name.toLowerCase());
      if (!spec || !borrowed || part.quantity > spec.quantity * borrowed)
        return { error: "Phụ kiện không thuộc bộ đã mượn hoặc số thiếu vượt số đã giao." };
      part.name = spec.name;
    }
    out.push({ equipmentId: eq.id, name: eq.name, damaged, lost, consumed,
      ...(missing.value.length && { missingAccessories: missing.value }), ...(it.assetIds?.length && { assetIds: it.assetIds }), unitPrice: eq.unitPrice || 0 });
  }
  return { value: out };
}

export const processReturn = (record, body, admin) => serial(() => processReturnLocked(record, body, admin));
export function processReturnLocked(record, body, admin, changes) {
  return saveReturn(record, changes, (current, tx, pending) => applyReturn(current, body, admin, tx, pending));
}

// Phiếu, kho, điểm, báo mất và nhật ký cùng một giao dịch.
// Dữ liệu mẫu gọi không kèm changes và tự cập nhật trạng thái riêng.
async function saveReturn(record, changes, apply) {
  const pending = [];
  const tables = ["records", "equipment", "penalties", "changelog", "lossreports",
    "assets", "maintenance", "disposals", "settings"];
  const result = await db.withTransaction(tables, async tx => {
    await tx.advisoryLock("inventory_returns");
    const current = changes ? await tx.records.findById(record.id) : record;
    if (!current || current.status !== record.status || current.updatedAt !== record.updatedAt)
      return { error: "Phiếu đã thay đổi. Vui lòng tải lại.", status: 409 };
    const outcome = await apply(current, tx, pending);
    if (outcome.error) return outcome; // Chỉ các bước kiểm tra trước khi ghi mới trả lỗi.
    if (changes) {
      outcome.updated = await tx.records.update(current.id, { ...changes, ...outcome.value });
      if (!outcome.updated) throw new Error("Không thể lưu trạng thái trả thiết bị");
    }
    return { outcome, catalog: await readCatalog(tx) };
  });
  if (result.error) return result;
  setEquipmentCatalog(result.catalog);
  for (const report of pending) {
    try { await notifyLoss(report); }
    catch (err) {
      result.outcome.notificationFailed = true;
      console.error("loss.report notification failed:", err);
    }
  }
  return result.outcome;
}

async function applyReturn(record, body, admin, tx, pending) {
  const v = await validateReturnItems(record, body?.items, tx);
  if (v.error) return v;
  const items = v.value;
  const note = str(body?.note, 300);
  const today = todayVN();
  const due = parseDate(record.returnDate);
  const lateDays = due ? Math.max(0, Math.round((today - due) / 864e5)) : 0;
  const key = teacherKey(record);
  const who = { userId: key, teacherName: record.teacherName, recordId: record.id, createdBy: admin.name };
  const penalties = [];
  const configured = (await tx.collection("settings").get("systemConfig"))?.schoolYear;
  const year = validSchoolYear(configured) ? configured : schoolYearOf();

  if (key && lateDays > 0) {
    const priorLate = (await penaltiesOf(key, year, tx)).filter((p) => p.kind === "late").length;
    const pts = priorLate === 0 ? 0 : -Math.min(RULES.lateMaxPerRecord, lateDays * RULES.latePerDay);
    penalties.push(await addPenalty({ ...who, kind: "late", points: pts, lateDays,
      reason: priorLate === 0 ? `Trả trễ ${lateDays} ngày (nhắc nhở lần 1, không trừ điểm)` : `Trả trễ ${lateDays} ngày (lần ${priorLate + 1})` }, tx, year));
  }
  const lossReportIds = [];
  for (const it of items) {
    const shortage = it.missingAccessories?.map(a => `${a.name} × ${a.quantity}`).join(", ");
    // Thiết bị báo mất chưa tính là mất ngay: chờ Ban giám hiệu xác nhận
    await applyDelta(it.equipmentId, { qtyGood: -(it.damaged + it.lost + (it.consumed || 0)), qtyBroken: it.damaged, qtyLostPending: it.lost, qtyConsumed: it.consumed || 0 },
      { kind: "Trả thiết bị", refId: record.id, by: admin.name, byId: admin.id, always: true,
        missingAccessories: it.missingAccessories, note: `${shortage ? `Thiếu phụ kiện: ${shortage}. ` : ""}Phiếu ${record.code || ""} của ${record.teacherName}, lớp ${record.className}${note ? ` – ${note}` : ""}` }, tx);
    if (it.lost) {
      it.lostStatus = "Chờ xác nhận";
      const lr = await createLossReport({ equipmentId: it.equipmentId, name: it.name, quantity: it.lost, unitPrice: it.unitPrice,
        source: "return", recordId: record.id, teacherKey: key, teacherName: record.teacherName, note, reportedBy: admin.name }, tx, pending);
      lossReportIds.push(lr.id);
    }
    if (!key) continue;
    if (it.damaged) penalties.push(await addPenalty({ ...who, kind: "damage", quantity: it.damaged, points: -RULES.damagePerUnit * it.damaged,
      compensation: it.damaged * it.unitPrice, reason: `Làm hỏng ${it.damaged} ${it.name}` }, tx, year));
  }
  return { value: {
    returnReport: { items, note, lateDays, receivedBy: admin.name, receivedById: admin.id, returnedOn: formatDate(today),
      pointsDeducted: penalties.reduce((s, p) => s + p.points, 0),
      compensation: penalties.reduce((s, p) => s + (p.compensation || 0), 0),
      penaltyIds: penalties.map((p) => p.id), lossReportIds },
  } };
}

/** Hoàn tác "Đã trả": trả lại số lượng kho và xóa các mục trừ điểm của phiếu */
export const undoReturn = (record) => serial(() => undoReturnLocked(record));
export function undoReturnLocked(record, changes) {
  return saveReturn(record, changes, revertReturn);
}

async function revertReturn(record, tx) {
  const rep = record.returnReport;
  if (!rep) return { value: null };
  // Kiểm tra toàn bộ phiếu trước khi xóa báo mất hay hoàn lại bất kỳ dòng nào.
  const pending = (await tx.collection("disposals").all()).filter(d => d.status === "Chờ duyệt" && d.source === "broken");
  for (const it of rep.items || []) {
    const eq = await tx.collection("equipment").get(it.equipmentId);
    const reserved = pending.filter(d => d.equipmentId === it.equipmentId).reduce((n, d) => n + d.quantity, 0);
    const lostKey = rep.lossReportIds ? "qtyLostPending" : "qtyLost";
    if (!eq || (eq.qtyBroken || 0) - reserved < it.damaged || (eq[lostKey] || 0) < it.lost || (eq.qtyConsumed || 0) < (it.consumed || 0))
      return { error: "Không thể hoàn tác vì thiết bị đã được xử lý sau lần trả.", status: 409 };
  }
  if (rep.lossReportIds) {
    const reports = (await Promise.all(rep.lossReportIds.map((id) => tx.collection("lossreports").get(id)))).filter(Boolean);
    if (reports.length !== rep.lossReportIds.length || reports.some((r) => r.status !== "Chờ xác nhận")) {
      return { error: "Báo mất của phiếu này đã được Ban giám hiệu xử lý, không hoàn tác được", status: 409 };
    }
    for (const r of reports) await tx.collection("lossreports").remove(r.id);
    for (const it of rep.items || []) await applyDelta(it.equipmentId, { qtyGood: it.damaged + it.lost + (it.consumed || 0), qtyBroken: -it.damaged, qtyLostPending: -it.lost, qtyConsumed: -(it.consumed || 0) }, { kind: "Hoàn tác trả", refId: record.id, note: `Phiếu ${record.code || ""}` }, tx);
  } else {
    // Phiếu trả trước khi có quy trình xác nhận mất
    for (const it of rep.items || []) await applyDelta(it.equipmentId, { qtyGood: it.damaged + it.lost, qtyBroken: -it.damaged, qtyLost: -it.lost }, { kind: "Hoàn tác trả", refId: record.id }, tx);
  }
  for (const id of rep.penaltyIds || []) await tx.collection("penalties").remove(id);
  return { value: null };
}

// Báo mất: chờ Ban giám hiệu xác nhận

async function createLossReport(data, store = db, pending) {
  const doc = { id: newId(), status: "Chờ xác nhận", createdAt: new Date().toISOString(), ...data };
  await store.collection("lossreports").insert(doc);
  if (pending) pending.push(doc);
  else await notifyLoss(doc);
  return doc;
}

async function notifyLoss(data) {
  // Gửi email cho Ban giám hiệu để xác nhận ngay trong Gmail (không chờ gửi xong)
  await notifications.createNotification({ event: "loss.report",
    type: "system", title: "Báo mất thiết bị – chờ Ban giám hiệu xác nhận",
    message: `${data.quantity} ${data.name}${data.source === "audit" ? ` (kiểm kê: ${data.auditTitle || ""})` : ` (phiếu mượn của ${data.teacherName})`}`,
    recordId: data.recordId || null, userName: data.reportedBy,
  });
}

export async function listLossReports() {
  return lossCol().all();
}

/** Cập nhật trạng thái của dòng thiết bị tương ứng trong biên bản trả của phiếu mượn */
async function markRecordLoss(lr, patch) {
  if (lr.source !== "return" || !lr.recordId) return;
  const rec = await db.records.findById(lr.recordId);
  if (!rec?.returnReport) return;
  const rep = { ...rec.returnReport, items: rec.returnReport.items.map((it) => (it.equipmentId === lr.equipmentId ? { ...it, ...patch.item } : it)) };
  if (patch.penalty) {
    rep.pointsDeducted = (rep.pointsDeducted || 0) + patch.penalty.points;
    rep.compensation = (rep.compensation || 0) + (patch.penalty.compensation || 0);
    rep.penaltyIds = [...(rep.penaltyIds || []), patch.penalty.id];
  }
  await db.records.update(rec.id, { returnReport: rep });
}

export function confirmLoss(id, user, note) {
  return serial(async () => {
    const lr = await lossCol().get(id);
    if (!lr) return { error: "Không tìm thấy báo mất", status: 404 };
    if (lr.status !== "Chờ xác nhận") return { error: "Báo mất này đã được xử lý", status: 409 };
    await applyDelta(lr.equipmentId, { qtyLostPending: -lr.quantity, qtyLost: lr.quantity }, { kind: "Xác nhận mất", refId: lr.id, byId: user.id, by: user.name, note });
    let penalty = null;
    if (lr.source === "return" && lr.teacherKey) {
      penalty = await addPenalty({ userId: lr.teacherKey, teacherName: lr.teacherName, recordId: lr.recordId, createdBy: user.name,
        kind: "loss", quantity: lr.quantity, points: -RULES.lossPerUnit * lr.quantity, compensation: lr.quantity * (lr.unitPrice || 0),
        reason: `Làm mất ${lr.quantity} ${lr.name} (Ban giám hiệu đã xác nhận)` });
    }
    const doc = await lossCol().update(id, { status: "Đã xác nhận mất", decidedBy: user.name, decidedAt: new Date().toISOString(), decisionNote: str(note, 300), penaltyId: penalty?.id || null });
    await markRecordLoss(lr, { item: { lostStatus: "Đã xác nhận mất" }, penalty });
    await refreshCache();
    return { value: doc };
  });
}

export function rejectLoss(id, user, note, quality = {}) {
  return serial(async () => {
    const lr = await lossCol().get(id);
    if (!lr) return { error: "Không tìm thấy báo mất", status: 404 };
    if (lr.status !== "Chờ xác nhận") return { error: "Báo mất này đã được xử lý", status: 409 };
    const legacy = quality.foundGood === undefined && quality.foundBroken === undefined;
    const foundGood = legacy ? lr.quantity : quality.foundGood;
    const foundBroken = legacy ? 0 : quality.foundBroken;
    if (!Number.isSafeInteger(foundGood) || foundGood < 0 ||
        !Number.isSafeInteger(foundBroken) || foundBroken < 0 || foundGood + foundBroken !== lr.quantity)
      return { status: 400, error: "Số tốt và số hỏng phải là số nguyên không âm, tổng bằng số lượng báo mất." };

    const updated = await applyDelta(lr.equipmentId,
      { qtyLostPending: -lr.quantity, qtyGood: foundGood, qtyBroken: foundBroken },
      { kind: "Tìm thấy", refId: lr.id, byId: user.id, by: user.name, note });
    if (!updated) return { error: "Không tìm thấy thiết bị trong kho.", status: 409 };
    const doc = await lossCol().update(id, {
      status: "Không mất (đã tìm thấy)", foundGood, foundBroken, byId: user.id,
      decidedBy: user.name, decidedAt: new Date().toISOString(), decisionNote: str(note, 300),
    });
    await markRecordLoss(lr, { item: { lostStatus: "Đã tìm thấy", foundGood, foundBroken } });
    await refreshCache();
    return { value: doc };
  });
}

export function parseUnitPrice(raw) {
  if (raw === "" || raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  const s = String(raw)
    .trim()
    .replace(/(?:vnđ|vnd|đ|₫)$/i, "")
    .replace(/[\s\u00a0]+/g, "");
  if (!s) return null;
  if (!/^-?[\d.,]+$/.test(s)) return NaN;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      if (!/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) return NaN;
      return Number(s.replace(/\./g, "").replace(",", "."));
    }
    if (!/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) return NaN;
    return Number(s.replace(/,/g, ""));
  }
  if (hasDot) {
    const dots = (s.match(/\./g) || []).length;
    if (dots > 1) {
      if (!/^-?\d{1,3}(\.\d{3})+$/.test(s)) return NaN;
      return Number(s.replace(/\./g, ""));
    }
    if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(s)) return Number(s.replace(/\./g, ""));
    if (/^-?\d+\.\d+$/.test(s)) return Number(s);
    return NaN;
  }
  if (hasComma) {
    const commas = (s.match(/,/g) || []).length;
    if (commas > 1) {
      if (!/^-?\d{1,3}(,\d{3})+$/.test(s)) return NaN;
      return Number(s.replace(/,/g, ""));
    }
    if (/^-?[1-9]\d{0,2},\d{3}$/.test(s)) return Number(s.replace(/,/g, ""));
    if (/^-?\d+,\d+$/.test(s)) return Number(s.replace(",", "."));
    return NaN;
  }
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

function parseYearInUse(raw) {
  if (raw === "" || raw == null) return null;
  if (typeof raw === "number") return Number.isInteger(raw) && raw >= 1990 && raw <= 2100 ? raw : NaN;
  const s = String(raw).trim();
  if (!s) return null;
  if (!/^\d{4}$/.test(s)) return NaN;
  const y = Number(s);
  return y >= 1990 && y <= 2100 ? y : NaN;
}

// Dùng chung cho operations.js (kiểm kê, bảo trì, báo cáo)
export { serial, applyDelta, refreshCache, withDerived, equipmentCol, purchaseCol, penaltyCol, int, str, createLossReport };
export { lossCol };

// Định tuyến

export function registerInventoryRoutes(app, { requireAuth, requireAdmin, wrap }) {
  const send = (res, r, ok = 200) => (r.error ? res.status(r.status || 400).json({ error: r.error }) : res.status(ok).json(r.value));

  app.get("/api/inventory/equipment", requireAdmin, wrap(async (req, res) => res.json(await listInventory())));
  app.post("/api/inventory/equipment", requireAdmin, wrap(async (req, res) => send(res, await createEquipment(req.body || {}, req.session.user), 201)));
  app.post("/api/inventory/equipment/:id/lots", requireAdmin, wrap(async (req, res) =>
    send(res, await saveLot(req.params.id, req.body || {}, req.session.user), req.body?.id === undefined ? 201 : 200)));
  app.post("/api/inventory/equipment/:id/assets", requireAdmin, wrap(async (req, res) =>
    send(res, await saveAsset(req.params.id, req.body || {}, req.session.user))));
  app.patch("/api/inventory/equipment/:id", requireAdmin, wrap(async (req, res) => send(res, await updateEquipment(req.params.id, req.body || {}, req.session.user))));
  app.delete("/api/inventory/equipment/:id", requireAdmin, wrap(async (req, res) => send(res, await deleteEquipment(req.params.id, req.session.user))));

  app.get("/api/inventory/purchases", requireAdmin, wrap(async (req, res) => res.json(await listPurchases())));
  app.post("/api/inventory/purchases", requireAdmin, wrap(async (req, res) => send(res, await createPurchase(req.body || {}, req.session.user), 201)));

  app.get("/api/points/rules", requireAuth, (req, res) => res.json(RULES));
  app.get("/api/points/me", requireAuth, wrap(async (req, res) => res.json({ ...(await scoreOf(req.session.user.id)), rules: RULES, schoolYear: await activeSchoolYear() })));
  app.get("/api/points", requireAdmin, wrap(async (req, res) => res.json({ teachers: await listScores(), rules: RULES, schoolYear: await activeSchoolYear() })));
  app.get("/api/points/:userId", requireAdmin, wrap(async (req, res) => res.json(await scoreOf(req.params.userId))));
  // Nhập đơn giá (năm sử dụng, xuất xứ) hàng loạt từ Excel: tìm theo mã thiết bị, nếu không có thì theo tên (không phân biệt dấu)
  app.post("/api/inventory/prices/import", requireAdmin, wrap(async (req, res) => {
    if (!Array.isArray(req.body?.rows)) {
      return res.status(400).json({ error: "Dữ liệu nhập không hợp lệ (thiếu danh sách dòng)." });
    }
    const rows = req.body.rows;
    if (rows.length > 2000) {
      return res.status(400).json({ error: `File vượt quá giới hạn 2.000 dòng (${rows.length} dòng). Hãy chia nhỏ tệp.` });
    }
    const dryRun = Boolean(req.body?.dryRun);
    const fold = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/đ/g, "d").replace(/\s+/g, " ").trim();
    const isSummary = (ref, name) => /^tong(\s+cong)?$/.test(fold(ref)) || /^tong(\s+cong)?$/.test(fold(name));

    const validateAgainst = (all) => {
      const byId = new Map(all.map((e) => [e.id, e]));
      const byName = new Map(all.map((e) => [fold(e.name), e]));
      const seenIds = new Map();
      const valid = [];
      const notFound = [];
      const invalid = [];
      const duplicates = [];
      let unchangedCount = 0;
      let skippedSummary = 0;
      let totalRows = 0;

      for (const [n, r] of rows.entries()) {
        if (!r || typeof r !== "object") continue;
        const ref = String(r.id ?? r.ref ?? "").trim();
        const name = String(r.name ?? "").trim();
        const hasAny = [ref, name, r.unitPrice, r.yearInUse, r.origin].some((v) => v !== "" && v != null && String(v).trim() !== "");
        if (!hasAny) continue;
        if (isSummary(ref, name)) { skippedSummary++; continue; }
        totalRows++;
        const rowNo = Number.isInteger(r._row) && r._row > 0 ? r._row : n + 2;
        const e = byId.get(ref) || byName.get(fold(name)) || byName.get(fold(ref));
        if (!e) { notFound.push(`Dòng ${rowNo}: ${ref || name || "(trống)"}`); continue; }
        if (seenIds.has(e.id)) {
          duplicates.push(`Dòng ${rowNo}: trùng thiết bị "${e.id}" với dòng ${seenIds.get(e.id)}`);
          continue;
        }
        seenIds.set(e.id, rowNo);

        const price = parseUnitPrice(r.unitPrice);
        if (price !== null && (!Number.isFinite(price) || price < 0 || price > 5e9)) {
          invalid.push(`Dòng ${rowNo}: đơn giá "${r.unitPrice}" không hợp lệ`);
          continue;
        }
        const year = parseYearInUse(r.yearInUse);
        if (year !== null && (!Number.isFinite(year) || year < 1990 || year > 2100)) {
          invalid.push(`Dòng ${rowNo}: năm sử dụng "${r.yearInUse}" không hợp lệ (1990–2100)`);
          continue;
        }
        const origin = str(r.origin, 60);
        const patch = {};
        if (price !== null && Math.round(price) !== (e.unitPrice || 0)) patch.unitPrice = Math.round(price);
        if (year !== null && year !== (e.yearInUse || null)) patch.yearInUse = year;
        if (origin && origin !== (e.origin || "")) patch.origin = origin;
        if (!Object.keys(patch).length) { unchangedCount++; continue; }
        valid.push({
          rowNo,
          id: e.id,
          name: e.name,
          oldPrice: e.unitPrice || 0,
          newPrice: patch.unitPrice ?? (e.unitPrice || 0),
          oldYear: e.yearInUse || "",
          newYear: patch.yearInUse ?? (e.yearInUse || ""),
          oldOrigin: e.origin || "",
          newOrigin: patch.origin ?? (e.origin || ""),
          patch,
        });
      }
      const canCommit = invalid.length === 0 && duplicates.length === 0 && notFound.length === 0 && valid.length > 0;
      return { valid, notFound, invalid, duplicates, unchangedCount, skippedSummary, totalRows, canCommit };
    };

    if (dryRun) {
      const check = validateAgainst(await equipmentCol().all());
      return res.json({
        dryRun: true,
        canCommit: check.canCommit,
        totalRows: check.totalRows,
        validCount: check.valid.length,
        unchangedCount: check.unchangedCount,
        skippedSummary: check.skippedSummary,
        preview: check.valid.slice(0, 50).map(({ patch: _p, ...p }) => p),
        notFound: check.notFound.slice(0, 50),
        invalid: check.invalid.slice(0, 50),
        duplicates: check.duplicates.slice(0, 50),
      });
    }

    const result = await serial(async () => {
      const txRes = await db.withTransaction(["equipment"], async (txDb) => {
        await txDb.advisoryLock("inventory_prices_import");
        const eqCol = txDb.collection("equipment");
        const check = validateAgainst(await eqCol.all());
        if (check.invalid.length || check.duplicates.length || check.notFound.length) {
          return {
            status: 400,
            committed: false,
            body: {
              error: check.invalid[0] || check.duplicates[0] || check.notFound[0] || "Dữ liệu nhập có lỗi, chưa ghi bản ghi nào.",
              dryRun: false,
              canCommit: false,
              totalRows: check.totalRows,
              updated: 0,
              unchangedCount: check.unchangedCount,
              skippedSummary: check.skippedSummary,
              notFound: check.notFound.slice(0, 50),
              invalid: check.invalid.slice(0, 50),
              duplicates: check.duplicates.slice(0, 50),
            },
          };
        }
        const now = new Date().toISOString();
        for (const item of check.valid) {
          await eqCol.update(item.id, { ...item.patch, updatedAt: now });
        }
        return {
          status: 200,
          committed: check.valid.length > 0,
          body: {
            updated: check.valid.length,
            unchangedCount: check.unchangedCount,
            skippedSummary: check.skippedSummary,
            notFound: [],
            invalid: [],
            duplicates: [],
          },
        };
      });
      if (txRes.committed) await refreshCache();
      return txRes;
    });

    res.status(result.status).json(result.body);
  }));
  // Cộng, trừ điểm thủ công và mở khóa là quyết định thi đua: Ban giám hiệu làm (chưa có Ban giám hiệu thì nhân viên thiết bị)
  const needDecide = (req, res, next) => (canDecide(req.session.user) ? next() : res.status(403).json({ error: "Chỉ Ban giám hiệu được cộng, trừ điểm thi đua và mở khóa" }));
  app.post("/api/points/adjust", requireAdmin, needDecide, wrap(async (req, res) => send(res, await adjustPoints(req.body || {}, req.session.user), 201)));
  app.post("/api/points/unlock", requireAdmin, needDecide, wrap(async (req, res) => send(res, await unlockTeacher(req.body || {}, req.session.user), 201)));
}
