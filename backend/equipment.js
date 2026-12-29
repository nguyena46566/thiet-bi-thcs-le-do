/**
 * Danh mục thiết bị + tìm kiếm + kiểm tra tồn kho.
 * Dữ liệu tĩnh (equipment/lessons/rules) nằm trong backend/catalog/ (được commit lên git).
 * Dữ liệu mượn/trả lấy từ database.js (records.json).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import db from "./database.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const catalogDir = path.join(__dirname, "catalog");

// Danh mục chỉ đọc từ đĩa một lần rồi giữ trong bộ nhớ (sửa file catalog thì khởi động lại server).
const catalogCache = new Map();
function readCatalog(file) {
  if (catalogCache.has(file)) return catalogCache.get(file);
  let data = [];
  try {
    data = JSON.parse(fs.readFileSync(path.join(catalogDir, file), "utf-8"));
  } catch (err) {
    console.error(`Không đọc được catalog/${file}:`, err.message);
  }
  catalogCache.set(file, data);
  return data;
}

// Tiện ích văn bản / ngày

/** Bỏ dấu tiếng Việt, về chữ thường, chỉ giữ chữ-số. "Áp suất" -> "ap suat" */
export function normalize(str = "") {
  return String(str)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Từ quá phổ biến trong câu hỏi, không giúp phân biệt thiết bị
const STOP = new Set(
  ("cho cua va la can gi nao bai hoc day minh toi co khong the nhung cac mot tiet lop mon " +
    "thiet bi do dung muon tim xin hay giup em anh chi thay co cua o tai voi khi nao nhu").split(" ")
);

function tokens(str) {
  return normalize(str)
    .split(" ")
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Chấm điểm: token khớp nguyên từ trong tên (3), từ khóa (2), mô tả khác (1); khớp chuỗi con (>=4 ký tự) được 1. */
function scoreDetail(queryTokens, { name = "", keywords = "", extra = "" }) {
  const n = ` ${normalize(name)} `;
  const k = ` ${normalize(keywords)} `;
  const e = ` ${normalize(extra)} `;
  let score = 0;
  let hits = 0; // số token có khớp
  for (const t of queryTokens) {
    const w = ` ${t} `;
    let s = 0;
    if (n.includes(w)) s = 3;
    else if (k.includes(w)) s = 2;
    else if (e.includes(w)) s = 1;
    else if (t.length >= 4 && (n.includes(t) || k.includes(t))) s = 1;
    if (s) hits++;
    score += s;
  }
  return { score, hits };
}
const scoreMatch = (queryTokens, fields) => scoreDetail(queryTokens, fields).score;

/** Ngày dạng lịch (UTC 00:00) từ "DD/MM/YYYY" hoặc "YYYY-MM-DD". Sai định dạng -> null. */
export function parseDate(str) {
  if (!str) return null;
  const s = String(str).trim();
  let d, m, y, mt;
  if ((mt = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/))) {
    d = +mt[1]; m = +mt[2]; y = +mt[3];
  } else if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
    y = +mt[1]; m = +mt[2]; d = +mt[3];
  } else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

export function formatDate(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${p(date.getUTCDate())}/${p(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}

// Quy định: đăng ký trước ít nhất 24 giờ so với lúc cần dùng.
export const MIN_NOTICE_HOURS = 24;

// Giờ bắt đầu từng tiết (giờ Việt Nam). ĐÂY LÀ GIẢ ĐỊNH, hãy sửa theo thời khóa biểu thật của trường.
// Tiết học
// Mã tiết: S1..S5 (buổi sáng), C1..C5 (buổi chiều). Giờ bắt đầu theo lịch thông dụng, trường có thể sửa.
export const SLOT_START = {
  S1: "07:00", S2: "07:50", S3: "08:55", S4: "09:45", S5: "10:35",
  C1: "13:30", C2: "14:20", C3: "15:15", C4: "16:05", C5: "16:55",
};
export const ALL_SLOTS = Object.keys(SLOT_START);
// Phiếu cũ ghi "Tiết 1".."Tiết 5" = buổi sáng (S1..S5)
const legacySlot = (p) => { const m = /^Tiết (\d)$/.exec(p || ""); return m ? `S${m[1]}` : null; };

/** Chuẩn hóa danh sách tiết; bỏ mã sai, sắp theo thứ tự trong ngày */
export function normalizeSlots(periods) {
  const set = new Set((Array.isArray(periods) ? periods : []).map((p) => legacySlot(p) || String(p)).filter((p) => p in SLOT_START));
  return ALL_SLOTS.filter((x) => set.has(x));
}
/** "Sáng: 1, 2 · Chiều: 3" */
export function slotLabel(slots) {
  const s = normalizeSlots(slots);
  const part = (k, name) => { const n = s.filter((x) => x[0] === k).map((x) => x.slice(1)); return n.length ? `${name}: ${n.join(", ")}` : ""; };
  return [part("S", "Sáng"), part("C", "Chiều")].filter(Boolean).join(" · ");
}
/** Các tiết một phiếu chiếm; mảng rỗng = cả ngày */
export function recordSlots(r) {
  if (Array.isArray(r.periods) && r.periods.length) return normalizeSlots(r.periods);
  const l = legacySlot(r.period);
  return l ? [l] : [];
}
/** Phiếu có dùng (ngày, tiết) này không. Phiếu mượn nhiều ngày giữ thiết bị suốt các ngày đó. */
export function recordCovers(r, day, slot) {
  const bd = parseDate(r.borrowDate), rd = parseDate(r.returnDate);
  if (!bd || !rd || day < bd || day > rd) return false;
  const sl = recordSlots(r);
  if (!sl.length) return true; // không ghi tiết: giữ cả ngày
  if (bd.getTime() === rd.getTime()) return sl.includes(slot);
  // Mượn nhiều ngày: thiết bị ở ngoài phòng thiết bị từ tiết đầu của ngày mượn
  // đến tiết cuối của ngày trả; các ngày ở giữa giữ cả ngày.
  const i = ALL_SLOTS.indexOf(slot);
  if (day.getTime() === bd.getTime()) return i >= ALL_SLOTS.indexOf(sl[0]);
  if (day.getTime() === rd.getTime()) return i <= ALL_SLOTS.indexOf(sl[sl.length - 1]);
  return true;
}
const daysBetween = (from, to) => { const out = []; for (let t = from.getTime(); t <= to.getTime() && out.length < 400; t += 864e5) out.push(new Date(t)); return out; };
/** Các (ngày, tiết) mà một yêu cầu mượn cần: một ngày + có tiết -> đúng các tiết đó; còn lại -> mọi tiết */
export function requestCells(from, to, slots) {
  const days = daysBetween(from, to);
  const sl = from.getTime() === to.getTime() && normalizeSlots(slots).length ? normalizeSlots(slots) : ALL_SLOTS;
  return days.flatMap((d) => sl.map((s) => [d, s]));
}

/** Số giờ từ `now` đến lúc bắt đầu tiết sớm nhất. `period` là "Tiết n" hoặc mảng mã tiết. */
export function hoursUntilBorrow(borrowDate, period, now = new Date()) {
  const d = parseDate(borrowDate);
  if (!d) return null;
  const slots = Array.isArray(period) ? normalizeSlots(period) : normalizeSlots([period]);
  const start = new Date(`${d.toISOString().slice(0, 10)}T${SLOT_START[slots[0]] || "07:00"}:00+07:00`);
  return (start - now) / 3_600_000;
}

/** Hôm nay theo giờ Việt Nam (dạng ngày lịch UTC 00:00) */
export function todayVN() {
  return parseDate(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }));
}

// Thiết bị

// Danh mục thiết bị: lúc đầu đọc từ catalog/equipment.json; khi có phân hệ kho (inventory.js)
// thì được thay bằng dữ liệu trong CSDL qua setEquipmentCatalog().
export const listEquipment = () => readCatalog("equipment.json");
let equipmentById = null;
export function setEquipmentCatalog(list) {
  catalogCache.set("equipment.json", list);
  equipmentById = null;
}
/** Đọc file danh mục gốc (chỉ dùng để khởi tạo kho lần đầu) */
export function loadSeedEquipment() {
  const read = (name) => JSON.parse(fs.readFileSync(path.join(catalogDir, name), "utf-8"));
  const base = read("equipment.json");
  const extra = read("tt38-supplement.json");
  const ids = new Set(base.map((item) => item.id));
  return [...base, ...extra.filter((item) => !ids.has(item.id))];
}
export const getEquipment = (id) => {
  if (!equipmentById) equipmentById = new Map(listEquipment().map((e) => [e.id, e]));
  return equipmentById.get(id) || null;
};

const ACTIVE_STATUS = new Set(["Chờ duyệt", "Đã duyệt", "Sẵn sàng", "Mượn"]);

/** Số lượng thiết bị một phiếu giữ (theo mã nếu có, không thì đoán theo tên) */
export function qtyInRecord(eq, r, nameNorm) {
  if (Array.isArray(r.items) && r.items.length) return r.items.reduce((a, it) => a + (it.equipmentId === eq.id ? Number(it.quantity) || 1 : 0), 0);
  const text = ` ${normalize(r.equipment)} `;
  const i = text.indexOf(` ${nameNorm} `);
  if (i === -1) return 0;
  const qty = text.slice(i + nameNorm.length + 2).match(/^x(\d+)\b/);
  return qty ? Number(qty[1]) : 1;
}

/**
 * Số lượng bị giữ cao nhất tại một (ngày, tiết) trong yêu cầu, kèm các phiếu gây ra mức đó.
 * Tính theo từng tiết như phần mềm quản lý thiết bị: hai lớp dùng cùng thiết bị ở hai tiết khác nhau không trùng nhau.
 */
export function bookedQuantity(eq, from, to, records, slots = null, exceptId = null) {
  const nameNorm = normalize(eq.name);
  const using = [];
  for (const r of records) {
    if (!ACTIVE_STATUS.has(r.status) || r.id === exceptId) continue;
    const q = qtyInRecord(eq, r, nameNorm);
    if (q) using.push([r, q]);
  }
  let best = { booked: 0, day: null, slot: null, conflicts: [] };
  if (!using.length) return best;
  for (const [day, slot] of requestCells(from, to, slots)) {
    let sum = 0; const who = [];
    for (const [r, q] of using) if (recordCovers(r, day, slot)) { sum += q; who.push({ teacherName: r.teacherName, className: r.className, period: r.period || "", quantity: q, borrowDate: r.borrowDate }); }
    if (sum > best.booked) best = { booked: sum, day, slot, conflicts: who };
  }
  return best;
}

/** Hóa chất đã quá hạn sử dụng (R10) */
export function isExpired(eq, onDate = todayVN()) {
  if (eq.kind !== "Hóa chất" || !eq.expiry) return false;
  const d = parseDate(eq.expiry);
  return !!d && d < onDate;
}

function usableStock(eq) {
  // Hóa chất hết hạn: không cho mượn
  if (isExpired(eq)) return 0;
  // Có dữ liệu kho: chỉ tính số thiết bị còn tốt
  if (eq.qtyGood !== undefined) return Math.max(0, Number(eq.qtyGood) || 0);
  return /hỏng|đang sửa|thanh lý/i.test(eq.condition || "") ? 0 : Number(eq.stock) || 0;
}

// Khi chưa có ngày nhận lại, giữ đủ cho cả các lịch đã đặt trong tương lai.
// Mức cao nhất chỉ có thể tăng vào ngày bắt đầu một phiếu hoặc hôm nay.
export function committedStock(eq, records, today = todayVN()) {
  const days = new Set([today.getTime()]);
  const relevant = [];
  const name = normalize(eq.name);
  let lent = 0;
  for (const r of records) {
    if (!ACTIVE_STATUS.has(r.status)) continue;
    const qty = qtyInRecord(eq, r, name);
    if (!qty) continue;
    if (r.status === "Mượn") lent += qty;
    const start = parseDate(r.borrowDate);
    if (start && start >= today) {
      days.add(start.getTime());
      days.add(start.getTime() + 864e5); // từ ngày sau, phiếu nhiều ngày giữ cả buổi sáng
    }
    relevant.push(r);
  }
  let peak = lent;
  for (const time of days) {
    const day = new Date(time);
    peak = Math.max(peak, bookedQuantity(eq, day, day, relevant).booked);
  }
  return peak;
}

export function availabilityOf(eq, from, to, records, slots = null, exceptId = null) {
  const stock = usableStock(eq);
  const b = bookedQuantity(eq, from, to, records, slots, exceptId);
  return { stock, booked: b.booked, available: Math.max(0, stock - b.booked), conflicts: b.conflicts,
    at: b.day ? `${formatDate(b.day)} ${slotLabel([b.slot])}` : "" };
}

// Giữ nguyên thời lượng và tiết, không mang theo tem đã giao hay thông tin duyệt.
export function shiftBooking(source, offset) {
  const shift = value => {
    const day = parseDate(value);
    return day ? formatDate(new Date(day.getTime() + offset)) : "";
  };
  const { teacherName, className, equipment, subjectId, lessonName, usageType, notes, periodPPCT, roomId } = source;
  const items = source.items?.map(({ equipmentId, quantity }) => ({ equipmentId, quantity }));
  return { teacherName, className, equipment, subjectId, lessonName, usageType, notes, periodPPCT, roomId,
    items, periods: recordSlots(source), borrowDate: shift(source.borrowDate), returnDate: shift(source.returnDate) };
}

export function weekConflicts(draft, active) {
  const from = parseDate(draft.borrowDate), to = parseDate(draft.returnDate);
  const issues = [];
  if (!from || !to || to < from || !draft.periods.length || to - from >= 400 * 864e5)
    return [{ date: draft.borrowDate, reason: "Cần kiểm tra lại ngày hoặc tiết của phiếu gốc." }];
  // Phiếu cũ có thể chỉ có tên thiết bị.
  const items = draft.items?.length ? draft.items : listEquipment()
    .map(eq => ({ equipmentId: eq.id, quantity: qtyInRecord(eq, draft, normalize(eq.name)) }))
    .filter(it => it.quantity > 0);
  for (const [day, slot] of requestCells(from, to, draft.periods)) {
    if (!recordCovers(draft, day, slot)) continue;
    const date = formatDate(day);
    if (hoursUntilBorrow(date, [slot]) < MIN_NOTICE_HOURS)
      issues.push({ date, slot, reason: "Chưa đủ 24 giờ báo trước. Vui lòng đặt riêng nếu cần gấp." });
    if (draft.roomId && active.some(r => r.roomId === draft.roomId && recordCovers(r, day, slot)))
      issues.push({ date, slot, reason: "Phòng đã được đặt." });
    for (const { equipmentId, quantity } of items) {
      const eq = getEquipment(equipmentId);
      const row = { date, slot, equipmentId, quantity };
      if (!eq || isExpired(eq, day)) {
        issues.push({ ...row, reason: eq ? eq.name + " hết hạn sử dụng." : "Thiết bị không còn trong kho." });
        continue;
      }
      const { available } = availabilityOf(eq, day, day, active, [slot]);
      if (available < quantity) issues.push({ ...row, available, reason: eq.name + ": chỉ còn " + available + "/" + quantity });
    }
  }
  return issues;
}

export async function checkAvailability({ equipmentIds = [], borrowDate, returnDate }) {
  const from = parseDate(borrowDate);
  const to = parseDate(returnDate || borrowDate);
  if (!from || !to) return { error: "Ngày không hợp lệ, cần định dạng DD/MM/YYYY." };
  if (to < from) return { error: "Ngày trả phải sau hoặc bằng ngày mượn." };
  const records = await db.records.findActive();
  const items = equipmentIds.slice(0, 20).map((id) => {
    const eq = getEquipment(id);
    if (!eq) return { equipmentId: id, error: "Không có thiết bị với mã này trong danh mục." };
    return { equipmentId: id, name: eq.name, ...availabilityOf(eq, from, to, records) };
  });
  return { borrowDate: formatDate(from), returnDate: formatDate(to), items };
}

const categoryOf = (eq) => eq.category || (eq.subjectId === "dung-chung" ? "shared" : "teaching");
const brief = (eq) => ({
  id: eq.id, name: eq.name, subjectId: eq.subjectId, category: categoryOf(eq), grades: eq.grades,
  stock: eq.qtyGood ?? eq.stock, targetStock: eq.targetStock || null, perClass: eq.perClass || null,
  condition: eq.condition, location: eq.location,
  ...(eq.qtyBroken || eq.qtyRepair ? { broken: eq.qtyBroken || 0, inRepair: eq.qtyRepair || 0 } : {}),
});

export function searchEquipment({ query = "", subjectId, grade, category, limit = 8 } = {}) {
  const qt = tokens(query);
  let list = listEquipment();
  if (subjectId) list = list.filter((e) => e.subjectId === subjectId);
  if (category) list = list.filter((e) => categoryOf(e) === category);
  if (grade) list = list.filter((e) => !e.grades?.length || e.grades.includes(Number(grade)));
  if (!qt.length) return normalize(query) ? [] : list.slice(0, limit).map(brief); // có câu hỏi nhưng toàn từ phổ biến -> không đoán bừa
  return list
    .map((e) => ({ e, score: scoreMatch(qt, { name: e.name, keywords: [...(e.keywords || []), e.topic || ""].join(" ") }) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => brief(x.e));
}

// Phân tích thiếu hụt / đề xuất bổ sung (bàn ghế, thiết bị dùng chung & dạy học)

function approvedQuantities(equipment, proposals) {
  const key = (subject, name) => [subject || "", String(name).normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase()].join("\n");
  const names = new Map();
  for (const eq of equipment) {
    for (const subject of new Set(["", eq.subjectId || ""])) {
      const k = key(subject, eq.name);
      // Không tự phân bổ một đề xuất theo tên cho nhiều thiết bị trùng tên.
      names.set(k, names.has(k) ? null : eq.id);
    }
  }
  const totals = new Map();
  for (const proposal of proposals) {
    if (proposal.status !== "Đã duyệt" || proposal.purchasedAt) continue;
    for (const row of proposal.items || []) {
      const id = row.equipmentId || names.get(key(row.subjectId, row.name));
      const qty = Number(row.quantity);
      if (id && Number.isSafeInteger(qty) && qty > 0) totals.set(id, (totals.get(id) || 0) + qty);
    }
  }
  return totals;
}

export function analyzeShortages({ category, classCount, proposals = [] } = {}) {
  const orders = approvedQuantities(listEquipment(), proposals);
  const classes = readCatalog("classes.json");
  const useSample = classes.length > 0 && (!classCount || classCount === classes.length);
  const seating = useSample && category !== "teaching" ? {
    sample: true,
    classes,
    students: classes.reduce((sum, c) => sum + c.students, 0),
    // Mỗi phòng cần đủ chỗ riêng, không ghép hai lớp lẻ sĩ số.
    desks: classes.reduce((sum, c) => sum + Math.ceil(c.students / 2), 0),
    recorded: Boolean(getEquipment("dc-ban-ghe-hs")),
  } : null;
  const list = listEquipment().filter((e) => !category || categoryOf(e) === category);
  const items = [];
  for (const e of list) {
    const consumable = ["Hóa chất", "Vật tư tiêu hao"].includes(e.kind);
    const good = consumable && e.expired ? 0 : Number(e.qtyGood ?? e.stock ?? 0);
    const broken = Number(e.qtyBroken || 0);
    const lost = Number(e.qtyLost || 0);
    // Mức tối thiểu do trường khai báo. Khi chưa khai báo, chỉ cảnh báo hết hàng.
    const tracked = Number(e.minStock) > 0 || Number(e.qtyConsumed) > 0 || (e.expired && Number(e.qtyGood) > 0);
    const reorderTarget = consumable && tracked ? Math.max(1, Number(e.minStock) || 0) : 0;
    const computedTarget = Math.max(reorderTarget, seating && e.id === "dc-ban-ghe-hs" ? seating.desks : e.perClass && classCount ? e.perClass * classCount : (e.targetStock || 0));
    const deficit = computedTarget > good ? computedTarget - good : 0;
    const qtyRepair = Number(e.qtyRepair || 0);
    const orderedQty = orders.get(e.id) || 0;
    const replaceNeed = broken + lost;
    const needed = Math.max(deficit, replaceNeed);
    if (needed <= 0) continue;
    const reasons = [];
    if (consumable && e.expired) reasons.push("Đã hết hạn, không tính vào tồn sử dụng");
    if (consumable && good < reorderTarget) reasons.push("Hóa chất/vật tư dưới mức tồn tối thiểu");
    if (seating && e.id === "dc-ban-ghe-hs") reasons.push("Ước tính theo sĩ số mẫu, cần kiểm kê trước khi mua");
    if (deficit > 0) reasons.push(`Cần ${computedTarget}, hiện còn tốt ${good} (thiếu ${deficit})`);
    if (broken > 0) reasons.push(`${broken} hỏng`);
    if (lost > 0) reasons.push(`${lost} mất`);
    items.push({
      id: e.id,
      name: e.name,
      subjectId: e.subjectId,
      category: categoryOf(e),
      location: e.location || "",
      qtyGood: good,
      targetStock: computedTarget || null,
      qtyRepair,
      orderedQty,
      netShortage: Math.max(0, computedTarget - good - qtyRepair - orderedQty),
      broken,
      lost,
      needed,
      reason: reasons.join(" · "),
    });
  }
  items.sort((a, b) => (a.category === "shared" ? -1 : 1) - (b.category === "shared" ? -1 : 1) || b.needed - a.needed);
  return {
    seating,
    totalShortageTypes: items.length,
    totalUnitsNeeded: items.reduce((s, x) => s + x.needed, 0),
    sharedCount: items.filter((x) => x.category === "shared").length,
    teachingCount: items.filter((x) => x.category === "teaching").length,
    items,
  };
}

// Danh sách bài học (giáo án lớp 6–9)

const matchesGrade = (l, g) => (Array.isArray(l.grades) && l.grades.length ? l.grades.includes(g) : l.grade === g);

export function listLessons({ subjectId, grade } = {}) {
  let lessons = readCatalog("lessons.json");
  if (subjectId) lessons = lessons.filter((l) => l.subjectId === subjectId);
  if (grade) lessons = lessons.filter((l) => matchesGrade(l, Number(grade)));
  return lessons.map((l) => ({
    id: l.id,
    subjectId: l.subjectId,
    grade: grade ? Number(grade) : l.grade,
    grades: l.grades || [l.grade],
    title: l.title,
    periodHint: l.periodHint || "",
    aiTip: l.aiTip || "",
    equipment: (l.equipmentIds || []).map(getEquipment).filter(Boolean).map(brief),
  }));
}

// Gợi ý theo bài học (PPCT)

/**
 * Bước 1: tìm bài học khớp trong lessons.json -> lấy thiết bị khuyến nghị (luật/tri thức).
 * Bước 2 (dự phòng): không khớp bài nào -> tìm thiết bị theo từ khóa (content-based).
 * Sau này có thể thay bước 2 bằng embedding + cosine similarity mà không đổi giao diện hàm.
 */
export async function suggestForLesson({ subjectId, grade, topic = "", borrowDate, returnDate }, exactOnly = false) {
  const qt = tokens(topic);
  let lessons = readCatalog("lessons.json");
  if (subjectId) lessons = lessons.filter((l) => l.subjectId === subjectId);
  if (grade) lessons = lessons.filter((l) => matchesGrade(l, Number(grade)));

  // Ưu tiên tên bài đầy đủ. Chỉ dùng cụm từ trong phạm vi môn và khối đã lọc.
  const query = normalize(topic);
  const aliases = readCatalog("lesson-aliases.json");
  const contains = phrase => (" " + query + " ").includes(" " + normalize(phrase) + " ");
  const titles = lessons.filter(l => contains(l.title));
  // Không ghép từ qua dấu câu, ví dụ "bóng, chuyển hướng" khác "bóng chuyền".
  const parts = String(topic).split(/[,;.!?]+/).map(part => " " + normalize(part) + " ");
  const concepts = lessons.filter(l => aliases[l.id]?.some(phrase => {
    const key = " " + normalize(phrase) + " ";
    return parts.some(part => part.includes(key));
  }));
  let matches = titles.length ? titles : concepts;
  // Bỏ dấu khiến “độ lúc” trùng “đo lực”. Khi nhiều bài khớp,
  // loại cụm sai dấu nhưng giữ các cụm người dùng gõ hoàn toàn không dấu.
  if (!titles.length && concepts.length > 1) {
    const words = s => s.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+/gu) || [];
    const clauses = String(topic).split(/[,;.!?]+/).map(words);
    matches = concepts.filter(l => aliases[l.id].some(phrase => {
      const target = words(phrase);
      return clauses.some(tokens => tokens.some((_, start) =>
        target.every((word, i) => {
          const token = tokens[start + i];
          return token === word || token === normalize(word);
        })
      ));
    }));
    // Không xếp hạng lại nếu tất cả ứng viên đều sai dấu.
    if (!matches.length) matches = concepts;
  }
  // Giữ cách tìm tên rút gọn khi không nhận được cụm khái niệm.
  const ranked = exactOnly || matches.length || qt.length < 2 ? [] : lessons
    .map(l => ({ l, ...scoreDetail(qt, { name: l.title, keywords: (l.keywords || []).join(" ") }) }))
    .filter(x => x.hits >= 2 && x.score >= 3 && x.hits / qt.length >= 0.5)
    .sort((a, b) => b.score - a.score);
  const ambiguous = matches.length > 1 || (ranked.length > 1 && ranked[0].score === ranked[1].score);
  const best = ambiguous ? null : matches.length ? { l: matches[0] } : ranked[0];

  let source, lesson = null, equipment;
  if (best) {
    source = "lesson_plan";
    lesson = { id: best.l.id, title: best.l.title, grade: grade ? Number(grade) : best.l.grade, subjectId: best.l.subjectId, periodHint: best.l.periodHint || "", aiTip: best.l.aiTip || "" };
    equipment = best.l.equipmentIds.map(getEquipment).filter(Boolean);
  } else {
    source = "keyword_fallback";
    equipment = exactOnly || ambiguous || !query ? [] : searchEquipment({ query: topic, subjectId, grade, limit: 5 });
  }

  const from = parseDate(borrowDate);
  const to = parseDate(returnDate || borrowDate);
  const records = from && to ? await db.records.findActive() : null;
  return {
    source, // "lesson_plan" = có trong PPCT; "keyword_fallback" = chỉ đoán theo từ khóa
    lesson,
    equipment: equipment.map((eq) => ({ ...brief(eq), ...(records ? availabilityOf(eq, from, to, records) : {}) })),
    note: !lesson ? "Chưa xác định được một bài duy nhất. Hãy hỏi lại tên bài, môn và khối trước khi đề xuất."
      : equipment.length ? undefined : "Bài học chưa có thiết bị tương ứng trong kho.",
  };
}

// Nội quy (tra cứu đơn giản)

export function searchRules(query = "", limit = 2) {
  const rules = readCatalog("rules.json");
  const qt = tokens(query);
  // Nội dung điều khoản quan trọng hơn tiêu đề nên được chấm điểm cao hơn
  const scored = rules
    .map((r) => ({ r, score: qt.length ? scoreMatch(qt, { name: r.text.join(" "), keywords: r.title }) : 0 }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => ({ title: x.r.title, rules: x.r.text }));
  return scored.length ? scored : rules.map((r) => ({ title: r.title, rules: r.text })); // không khớp: trả toàn bộ (nội quy ngắn)
}
