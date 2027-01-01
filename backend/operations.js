import { proposalForGroup } from "./rolepages.js";
/**
 * Phân hệ vận hành kho (đợt 2 + 3):
 *  - Kiểm kê định kỳ: đếm thực tế, so với sổ sách, tự điều chỉnh kho
 *  - Bảo trì / bảo dưỡng: gửi sửa -> hoàn thành (sửa được / thanh lý)
 *  - Báo cáo tổng hợp theo khoảng thời gian
 *  - Nhắc hạn trả tự động qua email
 *  - Trang chi tiết thiết bị (dùng khi quét mã QR)
 */
import db, { newId } from "./database.js";
import { SUBJECTS } from "./chatTools.js";
import { analyzeShortages, parseDate, formatDate, todayVN, getEquipment, committedStock, availabilityOf, normalizeSlots, slotLabel, requestCells, recordCovers, recordSlots, isExpired as isExpiredEq } from "./equipment.js";
import { checkAssets, listInventory, listPurchases, serial, applyDelta, refreshCache, withDerived, equipmentCol, purchaseCol, penaltyCol, int, str, activeSchoolYear, createLossReport, listLossReports, confirmLoss, rejectLoss, logChange, listChanges, lossCol, planLotConsumption, applyLotConsumption } from "./inventory.js";
import { principalConfigured, canDecide, canBorrow } from "./auth.js";
import notifications from "./notifications.js";
import { sendReminderEmail } from "./mailer.js";
import { compare } from "./minlist.js";
import { validSchoolYear } from "./systemConfig.js";

const auditCol = () => db.collection("audits");
const maintCol = () => db.collection("maintenance");
const disposalCol = () => db.collection("disposals");
const DAY = 864e5;

/** Số lượng đang nằm ngoài phòng thiết bị (phiếu "Mượn" có mã thiết bị) */
async function lentOut() {
  const out = new Map();
  for (const r of await db.records.findActive()) {
    if (r.status !== "Mượn") continue;
    for (const it of r.items || []) out.set(it.equipmentId, (out.get(it.equipmentId) || 0) + (Number(it.quantity) || 0));
  }
  return out;
}

// KIỂM KÊ
export const listAudits = async () =>
  (await auditCol().all()).map(({ items, ...a }) => ({ ...a, itemCount: items.length, countedCount: items.filter((i) => i.countGood !== null).length }));

export function startAudit(user, body = {}) {
  return serial(async () => {
    const drafts = (await auditCol().all()).filter((a) => a.status === "Đang kiểm kê");
    if (drafts.length) return { error: "Đang có một đợt kiểm kê chưa hoàn tất", status: 409, id: drafts[0].id };
    const subjectId = SUBJECTS.some((s) => s.id === body.subjectId) ? body.subjectId : "";
    const only = Array.isArray(body.equipmentIds) && body.equipmentIds.length ? new Set(body.equipmentIds) : null; // kiểm kê một phần theo danh sách thiết bị
    const list = (await listInventory()).filter((e) => (!subjectId || e.subjectId === subjectId) && (!only || only.has(e.id)));
    const out = await lentOut();
    const doc = {
      id: newId(), status: "Đang kiểm kê", title: str(body.title, 120) || `Kiểm kê ${formatDate(todayVN())}`, subjectId,
      createdAt: new Date().toISOString(), createdBy: user.name,
      items: list.map((e) => ({
        equipmentId: e.id, name: e.name, subjectId: e.subjectId, location: e.location,
        assetIds: e.assets.map(asset => asset.id), scanned: [], sysGood: e.qtyGood, sysBroken: e.qtyBroken, sysRepair: e.qtyRepair || 0, out: out.get(e.id) || 0,
        countGood: null, countBroken: null, note: "",
      })),
    };
    await auditCol().insert(doc);
    return { value: doc };
  });
}

export async function getAudit(id) {
  const a = await auditCol().get(id);
  if (!a) return { error: "Không tìm thấy đợt kiểm kê", status: 404 };
  const [changes, records] = await Promise.all([listChanges(), db.records.findAll()]);
  const updates = new Map(), returns = new Map();
  for (const change of changes) {
    const prev = updates.get(change.equipmentId);
    if (!prev || change.createdAt > prev.createdAt) updates.set(change.equipmentId, change);
  }
  for (const record of records) {
    if (record.status !== "Trả" || !record.returnedAt) continue;
    for (const row of [...(record.items || []), ...(record.returnReport?.items || [])]) {
      const prev = returns.get(row.equipmentId);
      if (!prev || record.returnedAt > prev.returnedAt) returns.set(row.equipmentId, record);
    }
  }
  // Người cập nhật kho và phiếu trả gần nhất có thể thuộc hai sự kiện khác nhau.
  const items = a.items.map(row => {
    const change = updates.get(row.equipmentId);
    const last = returns.get(row.equipmentId);
    const lastTrace = change || last ? {
      by: change?.by || last?.returnReport?.receivedBy,
      kind: change?.kind || "Trả thiết bị",
      at: last?.returnedAt || change?.createdAt,
      code: last?.code,
    } : null;
    return { ...row, sysRepair: row.sysRepair ?? 0, lastTrace };
  });
  return { value: { ...a, items } };
}

export function saveAuditCounts(id, body) {
  return serial(async () => {
    const a = await auditCol().get(id);
    if (!a) return { error: "Không tìm thấy đợt kiểm kê", status: 404 };
    if (a.status !== "Đang kiểm kê") return { error: "Đợt kiểm kê đã kết thúc", status: 409 };
    const rows = structuredClone(a.items);
    const byId = new Map(rows.map((i) => [i.equipmentId, i]));
    for (const it of Array.isArray(body?.items) ? body.items.slice(0, 2000) : []) {
      const row = byId.get(it?.equipmentId);
      if (!row) continue;
      const g = it.countGood === null || it.countGood === "" ? null : int(it.countGood);
      const b = it.countBroken === null || it.countBroken === "" ? null : int(it.countBroken);
      if ((it.countGood !== null && it.countGood !== "" && g === null) || (it.countBroken !== null && it.countBroken !== "" && b === null)) {
        return { error: `“${row.name}”: số đếm phải là số nguyên từ 0 trở lên` };
      }
      if (it.scanned !== undefined) {
        if (!Array.isArray(it.scanned) || new Set(it.scanned).size !== it.scanned.length || it.scanned.length > (g || 0))
          return { error: "Trùng tem hoặc số đếm ít hơn số tem đã quét." };
        for (const code of it.scanned) {
          if (typeof code !== "string" || !row.assetIds?.includes(code))
            return { error: "Tem không thuộc dòng kiểm kê này." };
        }
        row.scanned = it.scanned;
      }
      row.countGood = g;
      row.countBroken = b;
      if (it.note !== undefined) row.note = str(it.note, 200);
    }
    const updated = await auditCol().update(id, { items: rows, updatedAt: new Date().toISOString() });
    return { value: updated };
  });
}

/**
 * Hoàn tất kiểm kê. Với mỗi thiết bị đã đếm:
 *   phải có trong phòng = tốt (sổ) − đang cho mượn + hỏng (sổ)
 *   đếm được           = tốt (đếm) + hỏng (đếm)
 *   thiếu  -> cộng vào "mất";  thừa -> cộng vào "tốt"
 * Số liệu sổ sách lấy tại thời điểm hoàn tất (phòng khi có mượn/trả trong lúc kiểm kê).
 */
export function finishAudit(id, user) {
  return serial(async () => {
    const a = await auditCol().get(id);
    if (!a) return { error: "Không tìm thấy đợt kiểm kê", status: 404 };
    if (a.status !== "Đang kiểm kê") return { error: "Đợt kiểm kê đã kết thúc", status: 409 };
    const counted = a.items.filter((i) => i.countGood !== null);
    if (!counted.length) return { error: "Chưa nhập số đếm cho thiết bị nào" };
    const out = await lentOut();
    for (const row of counted) {
      const eq = await equipmentCol().get(row.equipmentId);
      if (eq && (eq.qtyGood !== row.sysGood || eq.qtyBroken !== row.sysBroken || (out.get(eq.id) || 0) !== row.out))
        return { error: "Tồn kho đã thay đổi trong lúc kiểm kê. Hãy kiểm đếm lại trong đợt mới: " + eq.name, status: 409 };
    }
    let missing = 0, surplus = 0;
    for (const row of counted) {
      const eq = await equipmentCol().get(row.equipmentId);
      if (!eq) { row.result = "Thiết bị đã bị xóa"; continue; }
      const lent = out.get(eq.id) || 0;
      const countBroken = row.countBroken ?? eq.qtyBroken;
      const expected = Math.max(0, eq.qtyGood - lent) + eq.qtyBroken;
      const diff = row.countGood + countBroken - expected;
      row.expected = expected;
      row.diff = diff;
      row.out = lent;
      if (diff < 0) missing += -diff; else surplus += diff;
      // Thiếu khi kiểm kê: ghi "chờ xác nhận mất", Ban giám hiệu xác nhận mới tính là mất
      if (diff < 0) {
        const lr = await createLossReport({ equipmentId: eq.id, name: eq.name, quantity: -diff, unitPrice: eq.unitPrice || 0,
          source: "audit", auditId: a.id, auditTitle: a.title, note: row.note || "", reportedBy: user.name });
        row.lossReportId = lr.id;
      }
      const afterAudit = {
        ...eq,
        qtyGood: row.countGood + lent,
        qtyBroken: countBroken,
        qtyLostPending: (eq.qtyLostPending || 0) + Math.max(0, -diff),
      };
      await logChange(eq, afterAudit, { kind: "Kiểm kê", refId: a.id, by: user.name, note: `${a.title}: phải có ${expected}, đếm được ${row.countGood + countBroken}${row.note ? ` – ${row.note}` : ""}`, always: true });
      await equipmentCol().update(eq.id, {
        qtyGood: row.countGood + lent,
        qtyBroken: countBroken,
        qtyLostPending: (eq.qtyLostPending || 0) + Math.max(0, -diff),
        lastAuditAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    await refreshCache();
    const summary = { counted: counted.length, notCounted: a.items.length - counted.length, missing, surplus, discrepancies: counted.filter((r) => r.diff).length };
    const doc = await auditCol().update(id, { items: a.items, status: "Hoàn tất", finishedAt: new Date().toISOString(), finishedBy: user.name, summary });
    await notifications.createNotification({ event: "audit.finished", type: "system",
      title: "Kết quả kiểm kê chờ duyệt", message: user.name + ' hoàn tất "' + a.title + '" · thiếu ' + missing + ', thừa ' + surplus,
      userId: user.id, userName: user.name,
    }).catch(() => {});
    return { value: doc };
  });
}

export async function cancelAudit(id) {
  const a = await auditCol().get(id);
  if (!a) return { error: "Không tìm thấy đợt kiểm kê", status: 404 };
  if (a.status !== "Đang kiểm kê") return { error: "Không hủy được đợt kiểm kê đã hoàn tất", status: 409 };
  await auditCol().remove(id);
  return { value: true };
}

// BẢO TRÌ / BẢO DƯỠNG
export const listMaintenance = () => maintCol().all();

async function reservedForDisposal(id, source) {
  return (await disposalCol().all())
    .filter(d => d.status === "Chờ duyệt" && d.equipmentId === id && d.source === source)
    .reduce((sum, d) => sum + d.quantity, 0);
}

export async function maintenanceLimits(eq) {
  const held = committedStock(eq, await db.records.findActive());
  const good = Math.max(0, eq.qtyGood - held - await reservedForDisposal(eq.id, "good"));
  const broken = Math.max(0, eq.qtyBroken - await reservedForDisposal(eq.id, "broken"));
  return { good, broken, held };
}

export function createMaintenance(body, user) {
  return serial(async () => {
    const eq = await equipmentCol().get(body?.equipmentId);
    if (!eq) return { error: "Chọn thiết bị cần bảo trì" };
    const qty = int(body.quantity, 1, 10000);
    if (qty === null) return { error: "Số lượng không hợp lệ" };
    const source = body.source === "good" ? "qtyGood" : "qtyBroken";
    const conflict = await checkAssets([{ equipmentId: eq.id, quantity: qty, assetIds: body.assetIds }]);
    if (conflict) return conflict;
    const limits = await maintenanceLimits(eq);
    const max = source === "qtyGood" ? limits.good : limits.broken;
    if (qty > max) return { status: 409, error: `Chỉ có thể gửi ${max} thiết bị ${source === "qtyGood" ? "tốt" : "hỏng"}. Đã trừ số đang mượn, giữ lịch hoặc chờ ghi giảm.` };
    const maintenanceId = newId();
    const date = parseDate(body.date) || todayVN();
    await applyDelta(eq.id, { [source]: -qty, qtyRepair: qty }, { kind: "Gửi bảo trì", refId: maintenanceId, byId: user.id, by: user.name, note: str(body.content, 200) });
    const doc = {
      ...(body.assetIds !== undefined && { assetIds: body.assetIds }),
      id: maintenanceId, equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: qty,
      source: source === "qtyGood" ? "good" : "broken", kind: body.kind === "Bảo dưỡng" ? "Bảo dưỡng" : "Sửa chữa",
      content: str(body.content, 300), vendor: str(body.vendor, 150), date: formatDate(date),
      status: "Đang thực hiện", cost: 0, createdBy: user.name, createdAt: new Date().toISOString(),
    };
    await maintCol().insert(doc);
    await refreshCache();
    return { value: doc };
  });
}

export function completeMaintenance(id, body, user) {
  return serial(async () => {
    const m = await maintCol().get(id);
    if (!m) return { error: "Không tìm thấy phiếu bảo trì", status: 404 };
    if (m.status === "Đề nghị bảo trì") return { error: "Đề nghị bảo trì chưa được tiếp nhận", status: 409 };
    if (m.status !== "Đang thực hiện") return { error: "Phiếu bảo trì đã hoàn thành", status: 409 };
    const repaired = int(body?.repaired ?? m.quantity, 0, m.quantity);
    const disposed = int(body?.disposed ?? 0, 0, m.quantity);
    const cost = int(body?.cost ?? 0, 0, 1_000_000_000);
    if (repaired === null || disposed === null || cost === null || repaired + disposed !== m.quantity) {
      return { error: `Số sửa được + số không sửa được phải bằng ${m.quantity}` };
    }
    const eq = await equipmentCol().get(m.equipmentId);
    if (!eq || eq.qtyRepair < m.quantity) return { status: 409, error: "Số đang bảo trì đã thay đổi. Kiểm tra lại phiếu." };
    // Số không sửa được vẫn thuộc kho hỏng cho tới khi có quyết định.
    await applyDelta(eq.id, { qtyRepair: -m.quantity, qtyGood: repaired, qtyBroken: disposed },
      { kind: "Hoàn thành bảo trì", refId: m.id, by: user.name, byId: user.id, note: `Sửa được ${repaired}, đề nghị thanh lý ${disposed}` });
    const proposal = disposed ? await insertProposal(eq, disposed, {
      source: "broken", reason: "Hư hỏng không sửa được", note: "Từ phiếu bảo trì " + m.id, maintenanceId: m.id,
    }, user) : null;
    const doc = await maintCol().update(id, {
      status: "Hoàn thành", repaired, disposed: 0, proposedDisposal: disposed, disposalId: proposal?.id || null, cost, resultNote: str(body?.note, 300),
      finishedAt: new Date().toISOString(), finishedOn: formatDate(todayVN()), finishedBy: user.name,
    });
    if (m.issueId) {
      const linkedIssue = await db.collection("issues").get(m.issueId);
      if (linkedIssue) {
        await db.collection("issues").update(m.issueId, {
          maintenanceStatus: "Hoàn thành",
          maintenanceFinishedAt: doc.finishedAt,
        });
      }
    }
    await refreshCache();
    return { value: doc };
  });
}

// GHI GIẢM THIẾT BỊ (thanh lý, mất, điều chuyển)
const DISPOSAL_REASONS = ["Thanh lý", "Mất", "Điều chuyển", "Hư hỏng không sửa được", "Tiêu hủy (hóa chất hết hạn)", "Khác"];
const BUCKETS = { good: "qtyGood", broken: "qtyBroken", lost: "qtyLost" };

export const listDisposals = () => disposalCol().all();

async function resolveLossReportLink(body, user) {
  if (body?.lossReportId === undefined || body?.lossReportId === null || body?.lossReportId === "") return { link: null };
  if (typeof body.lossReportId !== "string") return { error: "Mã báo mất không hợp lệ.", status: 400 };
  if (!user?.isEquipment) return { error: "Chỉ nhân viên thiết bị được lập phiếu ghi giảm từ báo mất.", status: 403 };
  const lr = await lossCol().get(body.lossReportId);
  if (!lr) return { error: "Không tìm thấy báo mất.", status: 404 };
  if (lr.status !== "Đã xác nhận mất") return { error: "Chỉ lập phiếu ghi giảm từ báo mất đã xác nhận mất.", status: 409 };
  if ((await disposalCol().all()).some((d) => d.lossReportId === lr.id && d.status !== "Từ chối")) {
    return { error: "Báo mất này đã có phiếu ghi giảm.", status: 409 };
  }
  return { link: { lossReportId: lr.id, equipmentId: lr.equipmentId, source: "lost", quantity: lr.quantity, reason: "Mất" } };
}

export function createDisposal(body, user) {
  return serial(async () => {
    const resolved = await resolveLossReportLink(body, user);
    if (resolved.error) return resolved;
    const input = resolved.link ? { ...body, ...resolved.link } : body;
    const eq = await equipmentCol().get(input?.equipmentId);
    if (!eq) return { error: "Chọn thiết bị cần ghi giảm" };
    const qty = int(input.quantity, 1, 10000);
    if (qty === null) return { error: "Số lượng không hợp lệ" };
    const source = input.source in BUCKETS ? input.source : "broken";
    const key = BUCKETS[source];
    const pending = await reservedForDisposal(eq.id, source);
    const held = source === "good" ? committedStock(eq, await db.records.findActive()) : 0;
    const avail = Math.max(0, (eq[key] || 0) - pending - held);
    if (avail < qty) return { error: `Chỉ còn ${avail} thiết bị ở nhóm đã chọn${held ? ` (đã trừ ${held} đang mượn/đặt trước)` : ""}` };
    const reason = DISPOSAL_REASONS.includes(input.reason) ? input.reason : "Thanh lý";
    const date = parseDate(input.date) || todayVN();
    const docId = newId();
    await applyDelta(eq.id, { [key]: -qty, qtyDisposed: qty }, { kind: "Ghi giảm", refId: docId, by: user.name, byId: user.id, note: `${reason}${input.decisionNo ? ` – QĐ ${str(input.decisionNo, 60)}` : ""}` });
    const doc = {
      id: docId, lossReportId: resolved.link?.lossReportId || null, equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: qty, source,
      reason, decisionNo: str(input.decisionNo, 60), note: str(input.note, 300), date: formatDate(date),
      unitPrice: eq.unitPrice || 0, value: qty * (eq.unitPrice || 0), createdBy: user.name, createdAt: new Date().toISOString(),
    };
    await disposalCol().insert(doc);
    await refreshCache();
    return { value: doc };
  });
}

/**
 * Đề nghị thanh lý (khi trường đã có Ban giám hiệu): nhân viên thiết bị lập đề nghị, kho CHƯA bị trừ.
 * Ban giám hiệu duyệt kèm số quyết định thì mới ghi giảm; không duyệt thì phải nêu lý do.
 */
export function requestDisposal(body, user) {
  return serial(async () => {
    const resolved = await resolveLossReportLink(body, user);
    if (resolved.error) return resolved;
    const input = resolved.link ? { ...body, ...resolved.link } : body;
    const eq = await equipmentCol().get(input?.equipmentId);
    if (!eq) return { error: "Chọn thiết bị cần ghi giảm" };
    const qty = int(input.quantity, 1, 10000);
    if (qty === null) return { error: "Số lượng không hợp lệ" };
    if (!DISPOSAL_REASONS.includes(input.reason)) return { error: "Chọn lý do ghi giảm" };
    const source = input.source in BUCKETS ? input.source : "broken";
    const key = BUCKETS[source];
    const pending = (await disposalCol().all()).filter((d) => d.status === "Chờ duyệt" && d.equipmentId === eq.id && (BUCKETS[d.source] || "qtyBroken") === key).reduce((a, d) => a + d.quantity, 0);
    const held = source === "good" ? committedStock(eq, await db.records.findActive()) : 0;
    const avail = Math.max(0, (eq[key] || 0) - pending - held);
    if (avail < qty) return { error: `Chỉ còn ${avail} thiết bị ở nhóm đã chọn${pending ? ` (đã trừ ${pending} đang chờ duyệt thanh lý)` : ""}${held ? ` (đã trừ ${held} đang mượn/đặt trước)` : ""}` };
    return { value: await insertProposal(eq, qty, { ...input, maintenanceId: null }, user) };
  });
}

async function insertProposal(eq, qty, body, user) {
  const date = parseDate(body.date) || todayVN();
  const doc = {
    id: newId(), maintenanceId: body.maintenanceId || null, lossReportId: body.lossReportId || null, status: "Chờ duyệt", equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: qty, source: body.source in BUCKETS ? body.source : "broken",
    reason: body.reason, decisionNo: "", note: str(body.note, 300), date: formatDate(date), unitPrice: eq.unitPrice || 0, value: qty * (eq.unitPrice || 0),
    createdBy: user.name, createdById: user.id, createdAt: new Date().toISOString(),
  };
  await disposalCol().insert(doc);
  await notifications.createNotification({ event: "disposal.request", type: "system", title: "Đề nghị ghi giảm chờ duyệt", message: `${user.name} đề nghị ghi giảm ${qty} ${eq.name} (${doc.reason})`, userId: user.id, userName: user.name }).catch(() => {});
  return doc;
}

export function decideDisposal(id, approve, decisionNo, note, user) {
  return serial(async () => {
    const d = await disposalCol().get(id);
    if (!d) return { error: "Không tìm thấy đề nghị thanh lý", status: 404 };
    if (d.status !== "Chờ duyệt") return { error: "Đề nghị đã được xử lý", status: 409 };
    const stamp = { decidedById: user.id, decidedBy: user.name, decidedAt: new Date().toISOString() };
    if (!approve) {
      if (!str(note, 300)) return { error: "Không duyệt cần ghi lý do", status: 400 };
      return { value: await disposalCol().update(id, { ...stamp, status: "Từ chối", decisionNote: str(note, 300) }) };
    }
    const no = str(decisionNo, 60);
    if (!no) return { error: "Duyệt thanh lý cần ghi số quyết định", status: 400 };
    const eq = await equipmentCol().get(d.equipmentId);
    const source = d.source in BUCKETS ? d.source : "broken";
    const key = BUCKETS[source];
    const held = eq && source === "good" ? committedStock(eq, await db.records.findActive()) : 0;
    const avail = eq ? Math.max(0, (eq[key] || 0) - held) : 0;
    if (!eq || avail < d.quantity) return { error: held ? `Chỉ còn ${avail} thiết bị chưa đặt/mượn để thanh lý` : "Số lượng thiết bị trong kho không còn đủ để thanh lý", status: 409 };
    await applyDelta(eq.id, { [key]: -d.quantity, qtyDisposed: d.quantity }, { kind: "Ghi giảm", by: user.name, byId: user.id, refId: d.id, note: `${d.reason} – QĐ ${no}; đề nghị bởi ${d.createdBy}` });
    await refreshCache();
    return { value: await disposalCol().update(id, { ...stamp, status: "Đã duyệt", effectiveDate: formatDate(todayVN()), decisionNo: no, decisionNote: str(note, 300) }) };
  });
}

// BÁO CÁO TỔNG HỢP
const inRange = (d, from, to) => { const x = parseDate(d); return !!x && x >= from && x <= to; };
const isoIn = (iso, from, to) => { const x = parseDate(new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" })); return !!x && x >= from && x <= to; };

/** Kỳ báo cáo dùng ngày lịch Việt Nam. Khoảng ngày trực tiếp được ưu tiên để giữ tương thích. */
function reportRange(q, today, activeYear) {
  const year = q.schoolYear || activeYear;
  if (!validSchoolYear(year)) return { error: "Năm học không hợp lệ (YYYY-YYYY)" };
  const period = q.period || (q.month ? "month" : q.semester ? "semester" : q.schoolYear ? "year" : "");
  if (period && !["month", "semester", "year"].includes(period)) return { error: "Kỳ báo cáo không hợp lệ" };
  const start = Number(year.slice(0, 4)), end = start + 1;
  let from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), to = today;
  if (period === "month") {
    const month = q.month || `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}`;
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1900)
      return { error: "Tháng không hợp lệ (YYYY-MM)" };
    const [y, m] = month.split("-").map(Number);
    from = new Date(Date.UTC(y, m - 1, 1));
    to = new Date(Date.UTC(y, m, 0));
  } else if (period === "semester") {
    const semester = q.semester || (today < new Date(Date.UTC(end, 0, 16)) ? "HK1" : "HK2");
    if (!["HK1", "HK2"].includes(semester)) return { error: "Học kỳ phải là HK1 hoặc HK2" };
    from = semester === "HK1" ? new Date(Date.UTC(start, 8, 1)) : new Date(Date.UTC(end, 0, 16));
    to = semester === "HK1" ? new Date(Date.UTC(end, 0, 15)) : new Date(Date.UTC(end, 4, 31));
  } else if (period === "year") {
    from = new Date(Date.UTC(start, 8, 1));
    to = new Date(Date.UTC(end, 7, 31));
  }
  if (q.from !== undefined && q.from !== "") {
    from = typeof q.from === "string" ? parseDate(q.from) : null;
    if (!from) return { error: "Ngày bắt đầu không hợp lệ" };
  }
  if (q.to !== undefined && q.to !== "") {
    to = typeof q.to === "string" ? parseDate(q.to) : null;
    if (!to) return { error: "Ngày kết thúc không hợp lệ" };
  }
  if (to < from) return { error: "Ngày kết thúc phải sau ngày bắt đầu" };
  return { from, to, year };
}

export async function buildReport(q = {}) {
  const today = todayVN();
  const range = reportRange(q, today, await activeSchoolYear());
  if (range.error) return range;
  const { from, to, year } = range;

  const all = await db.records.findAll();
  const records = all.filter((r) => inRange(r.borrowDate, from, to));
  const inventory = await refreshCache();
  const nameOf = new Map(inventory.map((e) => [e.id, e.name]));
  const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;

  const statusCount = (st) => records.filter((r) => r.status === st).length;
  const returned = records.filter((r) => r.returnReport);
  const late = returned.filter((r) => r.returnReport.lateDays > 0);
  const sumRep = (k) => returned.reduce((s, r) => s + (r.returnReport.items || []).reduce((a, x) => a + (x[k] || 0), 0), 0);
  const compensation = returned.reduce((s, r) => s + (r.returnReport.compensation || 0), 0);
  const overdueNow = all.filter((r) => r.status === "Mượn" && (parseDate(r.returnDate)?.getTime() ?? Infinity) < today.getTime()).length;

  const bySubject = SUBJECTS.map((s) => {
    const list = records.filter((r) => r.subjectId === s.id);
    return { subjectId: s.id, name: s.name, count: list.length, quantity: list.reduce((a, r) => a + (r.quantity || 1), 0), rejected: list.filter((r) => r.status === "Từ chối").length };
  });

  const eqMap = new Map();
  let manual = 0;
  for (const r of records) {
    if (r.status === "Từ chối") continue;
    if (!r.items?.length) { manual++; continue; }
    for (const it of r.items) {
      const e = eqMap.get(it.equipmentId) || { equipmentId: it.equipmentId, name: nameOf.get(it.equipmentId) || `${it.equipmentId} (đã xóa khỏi kho)`, times: 0, quantity: 0 };
      e.times++; e.quantity += it.quantity || 0; eqMap.set(it.equipmentId, e);
    }
  }
  const byEquipment = [...eqMap.values()].sort((a, b) => b.times - a.times || b.quantity - a.quantity);
  const unusedEquipment = inventory.filter((e) => !eqMap.has(e.id)).map((e) => ({ equipmentId: e.id, name: e.name, subject: subjectName(e.subjectId) }));

  const tMap = new Map();
  for (const r of records) {
    const k = r.teacherName || "(không rõ)";
    const t = tMap.get(k) || { teacherName: k, count: 0, late: 0, damaged: 0, lost: 0 };
    t.count++;
    if (r.returnReport?.lateDays > 0) t.late++;
    for (const x of r.returnReport?.items || []) { t.damaged += x.damaged || 0; t.lost += x.lost || 0; }
    tMap.set(k, t);
  }
  const byTeacher = [...tMap.values()].sort((a, b) => b.count - a.count);

  const groups = [...new Set(SUBJECTS.map((s) => s.group).filter(Boolean))];
  const groupOf = new Map(SUBJECTS.map((s) => [s.id, s.group]));
  const byGroup = groups.map((group) => {
    const list = records.filter((r) => r.status !== "Từ chối" && (r.group || groupOf.get(r.subjectId)) === group);
    const teachers = new Set(list.map((r) => r.teacherName || "(không rõ)")).size;
    let practice = 0, demo = 0, lateG = 0, damaged = 0, lost = 0;
    for (const r of list) {
      const slots = Math.max(1, recordSlots(r).length);
      if ((r.usageType || "Biểu diễn") === "Thực hành") practice += slots; else demo += slots;
      if (r.returnReport?.lateDays > 0) lateG++;
      for (const x of r.returnReport?.items || []) { damaged += x.damaged || 0; lost += x.lost || 0; }
    }
    return { group, records: list.length, teachers, practice, demo, late: lateG, damaged, lost };
  }).sort((a, b) => b.records - a.records || a.group.localeCompare(b.group, "vi"));

  const months = new Map();
  for (const r of records) { const d = parseDate(r.borrowDate); const k = `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`; months.set(k, (months.get(k) || 0) + 1); }
  const byMonth = [...months.entries()].map(([month, count]) => ({ month, count })).sort((a, b) => a.month.slice(3).localeCompare(b.month.slice(3)) || a.month.localeCompare(b.month));

  const purchases = (await purchaseCol().all()).filter((p) => inRange(p.date, from, to));
  const maintenance = (await maintCol().all()).filter((m) => inRange(m.date, from, to));
  const penalties = (await penaltyCol().all()).filter((p) => isoIn(p.createdAt, from, to));
  const disposals = (await disposalCol().all())
    .filter(d => !d.status || d.status === "Đã duyệt")
    .map(d => ({ ...d, date: d.effectiveDate || d.date }))
    .filter(d => inRange(d.date, from, to));

  const invBySubject = SUBJECTS.map((s) => {
    const list = inventory.filter((e) => e.subjectId === s.id);
    const sum = (k) => list.reduce((a, e) => a + (e[k] || 0), 0);
    return { subjectId: s.id, name: s.name, types: list.length, good: sum("qtyGood"), broken: sum("qtyBroken"), repair: sum("qtyRepair"), lost: sum("qtyLost"), disposed: sum("qtyDisposed"),
      value: list.reduce((a, e) => a + (e.qtyGood + e.qtyBroken + e.qtyRepair) * (e.unitPrice || 0), 0) };
  });

  return { value: {
    from: formatDate(from), to: formatDate(to), generatedAt: new Date().toISOString(), schoolYear: year,
    summary: {
      records: records.length, pending: statusCount("Chờ duyệt"), approved: statusCount("Đã duyệt"), ready: statusCount("Sẵn sàng"), borrowing: statusCount("Mượn"), returned: statusCount("Trả"), rejected: statusCount("Từ chối"),
      teachers: tMap.size, lateReturns: late.length, overdueNow, damaged: sumRep("damaged"), lost: sumRep("lost"), compensation,
      purchaseTotal: purchases.reduce((s, p) => s + p.total, 0), purchaseCount: purchases.length,
      maintenanceCount: maintenance.length, maintenanceCost: maintenance.reduce((s, m) => s + (m.cost || 0), 0),
      pointsDeducted: penalties.filter((p) => p.points < 0).reduce((s, p) => s + p.points, 0),
      inventoryValue: invBySubject.reduce((s, x) => s + x.value, 0),
      disposedCount: disposals.reduce((s, d) => s + d.quantity, 0), disposedValue: disposals.reduce((s, d) => s + d.value, 0),
    },
    // Các chỉ số dùng cùng tập phiếu lọc theo ngày mượn của báo cáo.
    qualityStats: records.filter(r => r.status !== "Từ chối").reduce((stats, r) => {
      stats.extensionCount += Array.isArray(r.extensions) ? r.extensions.length : 0;
      if (r.earlyReturn?.requestedAt) stats.earlyReturnCount++;
      const condition = r.postUseFeedback?.condition;
      if (Object.hasOwn(stats.feedbackByCondition, condition)) {
        stats.feedbackCount++;
        stats.feedbackByCondition[condition]++;
      }
      return stats;
    }, { extensionCount: 0, earlyReturnCount: 0, feedbackCount: 0,
      feedbackByCondition: { "Tốt": 0, "Cần kiểm tra": 0, "Hỏng nhẹ": 0 } }),
    bySubject, byGroup, byEquipment, unusedEquipment, manualRecords: manual, byTeacher, byMonth, invBySubject,
    usageBySubject: SUBJECTS.map((s) => {
      const list = records.filter((r) => r.subjectId === s.id && r.status !== "Từ chối");
      const n = (t) => list.filter((r) => (r.usageType || "Biểu diễn") === t).reduce((a, r) => a + Math.max(1, recordSlots(r).length), 0);
      return { subjectId: s.id, name: s.name, group: s.group, practice: n("Thực hành"), demo: n("Biểu diễn") };
    }),
    records: records.map((r) => ({ code: r.code || "", createdOn: formatDate(parseDate(new Date(r.createdAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }))),
      group: r.group || SUBJECTS.find((s) => s.id === r.subjectId)?.group || "", lessonName: r.lessonName || r.periodPPCT || "", usageType: r.usageType || "", roomName: r.roomName || "",
      borrowDate: r.borrowDate, returnDate: r.returnDate, teacherName: r.teacherName, className: r.className, subject: r.subjectName, period: r.period,
      equipment: r.equipment, quantity: r.quantity, status: r.status, lateDays: r.returnReport?.lateDays || 0,
      damaged: (r.returnReport?.items || []).reduce((a, x) => a + x.damaged, 0), lost: (r.returnReport?.items || []).reduce((a, x) => a + x.lost, 0) })),
    inventory: inventory.map((e) => ({ code: e.id, unit: e.unit || "", origin: e.origin || "", yearInUse: e.yearInUse || "", fundSource: e.fundSource || "", name: e.name, subject: subjectName(e.subjectId), good: e.qtyGood, broken: e.qtyBroken, repair: e.qtyRepair, lost: e.qtyLost, disposed: e.qtyDisposed || 0, unitPrice: e.unitPrice || 0, location: e.location })),
    purchases, maintenance, disposals,
  } };
}

// NHẮC HẠN TRẢ
let lastAutoRun = "";

export async function runReminders() {
  const cfg = await db.collection("settings").get("systemConfig");
  const today = todayVN();
  const tomorrow = new Date(today.getTime() + DAY);
  const todayStr = formatDate(today);
  const res = { date: todayStr, due: 0, overdue: 0, sent: 0, noEmail: 0 };
  if (cfg?.emailEnabled === false) return res;
  for (const r of await db.records.findActive()) {
    if (r.status !== "Mượn") continue;
    const due = parseDate(r.returnDate);
    if (!due) continue;
    if (due.getTime() === tomorrow.getTime() && r.remindedDue !== todayStr) {
      res.due++;
      if (!r.userEmail) { res.noEmail++; continue; }
      if (await sendReminderEmail(r, "due")) { res.sent++; await db.records.update(r.id, { remindedDue: todayStr }); }
    } else if (due < today && cfg?.notifyOverdue !== false) {
      const lateDays = Math.round((today - due) / DAY);
      const last = parseDate(r.lastOverdueReminder);
      if (last && today - last < 2 * DAY) continue; // nhắc quá hạn 2 ngày một lần
      res.overdue++;
      if (!r.userEmail) { res.noEmail++; continue; }
      if (await sendReminderEmail(r, "overdue", lateDays)) { res.sent++; await db.records.update(r.id, { lastOverdueReminder: todayStr }); }
    }
  }
  lastAutoRun = todayStr;
  console.log(`[Nhắc hạn] ${todayStr}: ${res.due} sắp đến hạn, ${res.overdue} quá hạn, đã gửi ${res.sent} email`);
  return res;
}

/** Khi server đang chạy: mỗi 30 phút kiểm tra, sau 7 giờ sáng (giờ VN) chạy nhắc một lần mỗi ngày */
export function startReminderScheduler(isReady) {
  const tick = () => {
    const vnHour = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false }));
    if (isReady() && vnHour >= 7 && lastAutoRun !== formatDate(todayVN())) runReminders().catch((e) => console.error("[Nhắc hạn] Lỗi:", e.message));
  };
  setInterval(tick, 30 * 60 * 1000).unref();
  setTimeout(tick, 60 * 1000).unref();
}

// CHI TIẾT THIẾT BỊ (quét mã QR)
export async function equipmentDetail(id, user, assetId, lotCode) {
  const eq = getEquipment(id);
  if (!eq) return { error: "Không tìm thấy thiết bị", status: 404 };
  const active = await db.records.findActive();
  const today = todayVN();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(today.getTime() + i * DAY);
    days.push({ date: formatDate(d), available: availabilityOf(eq, d, d, active).available });
  }
  const { unitPrice, ...pub } = withDerived(eq);
  const out = { equipment: user.isAdmin ? { ...pub, unitPrice } : pub, subjectName: SUBJECTS.find((s) => s.id === eq.subjectId)?.name, days };
  if (lotCode !== undefined) {
    const code = typeof lotCode === "string" ? lotCode.trim().toUpperCase() : "";
    const lot = code && await db.collection("lots").get(code);
    if (lot?.equipmentId !== id) return { error: "Không tìm thấy lô của vật tư này.", status: 404 };
    const { qtyInitial, qtyConsumed, qtyRemaining, expiry } = lot;
    out.lot = { ...(user.isAdmin ? lot : { id: code, code, equipmentId: id, qtyInitial, qtyConsumed, qtyRemaining, expiry }), unit: eq.unit };
  }
  if (assetId) {
    const asset = await db.collection("assets").get(assetId);
    if (asset?.equipmentId !== id) return { error: "Không tìm thấy tem của thiết bị này.", status: 404 };
    out.asset = asset;
  }
  if (user.isAdmin) {
    const all = await db.records.findAll();
    const matches = row => row.equipmentId === id && (!assetId || row.assetIds?.includes(assetId));
    const records = all.filter(r => r.items?.some(matches) || (assetId && r.returnReport?.items?.some(matches)));
    const last = records.filter(r => r.status === "Trả" && r.returnedAt)
      .sort((a, b) => b.returnedAt.localeCompare(a.returnedAt))[0];
    if (last) out.lastReturn = { at: last.returnedAt, code: last.code, by: last.returnReport?.receivedBy };
    out.history = records.slice(0, 10)
      .map((r) => ({ id: r.id, teacherName: r.teacherName, className: r.className, borrowDate: r.borrowDate, returnDate: r.returnDate, status: r.status,
        quantity: assetId ? 1 : r.items?.find(matches)?.quantity }));
    out.maintenance = (await maintCol().all()).filter(matches).slice(0, 10);
  }
  return { value: out };
}

// ĐỊNH TUYẾN
export function registerOperationRoutes(app, { requireAuth, requireAdmin, wrap }) {
  const send = (res, r, ok = 200) => (r.error ? res.status(r.status || 400).json({ error: r.error, ...(r.id ? { id: r.id } : {}) }) : res.status(ok).json(r.value));

  app.get("/api/inventory/equipment/:id/detail", requireAuth, wrap(async (req, res) => send(res, await equipmentDetail(req.params.id, req.session.user, req.query.asset, req.query.lot))));

  // Hóa chất, vật tư tiêu hao (UC33, R10)
  app.get("/api/inventory/alerts", requireAdmin, wrap(async (req, res) => {
    const list = await refreshCache();
    const today = todayVN(), soon = new Date(today.getTime() + 30 * DAY);
    const exp = (e) => (e.expiry ? parseDate(e.expiry) : null);
    res.json({
      expired: list.filter((e) => e.kind === "Hóa chất" && exp(e) && exp(e) < today),
      expiringSoon: list.filter((e) => e.kind === "Hóa chất" && exp(e) && exp(e) >= today && exp(e) <= soon),
      lowStock: list.filter((e) => e.minStock > 0 && e.qtyGood < e.minStock),
      noExpiry: list.filter((e) => e.kind === "Hóa chất" && !e.expiry),
    });
  }));
  const consumeCol = () => db.collection("consumptions");
  const consumeReqCol = () => db.collection("consumerequests");
  app.get("/api/inventory/consumptions", requireAdmin, wrap(async (req, res) => res.json(await consumeCol().all())));
  app.post("/api/inventory/consume", requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const r = await serial(async () => {
      const eq = await equipmentCol().get(b.equipmentId);
      if (!eq) return { error: "Chọn hóa chất / vật tư" };
      if ((eq.kind || "Thiết bị") === "Thiết bị") return { error: "Chỉ xuất dùng được hóa chất hoặc vật tư tiêu hao; thiết bị phải đăng ký mượn – trả" };
      const qty = int(b.quantity, 1, 100000);
      if (qty === null) return { error: "Số lượng không hợp lệ" };
      if ((eq.qtyGood || 0) < qty) return { error: `Chỉ còn ${eq.qtyGood || 0} ${eq.unit || ""}` };
      const allocation = await planLotConsumption(eq, qty);
      if (allocation?.error) return { error: allocation.error };
      if (!allocation && isExpiredEq(eq)) return { error: "Hóa chất đã hết hạn sử dụng, không xuất dùng được (cần tiêu hủy)" };
      const date = parseDate(b.date) || todayVN();
      const lots = allocation?.value;
      const doc = { id: newId(), equipmentId: eq.id, name: eq.name, unit: eq.unit || "", quantity: qty, receiver: str(b.receiver, 80), purpose: str(b.purpose, 200), date: formatDate(date), createdBy: req.session.user.name, createdAt: new Date().toISOString(), ...(lots && { lots }) };
      const lotNote = lots?.map(l => `${l.lotCode} × ${l.quantity}`).join(", ");
      await applyDelta(eq.id, { qtyGood: -qty, qtyConsumed: qty }, { kind: "Xuất dùng", refId: doc.id, by: req.session.user.name, byId: req.session.user.id, ...(lots && { lots }), note: [doc.receiver, doc.purpose, lotNote].filter(Boolean).join(" – ") });
      if (lots) await applyLotConsumption(lots, req.session.user);
      await consumeCol().insert(doc);
      await refreshCache();
      return { value: doc };
    });
    send(res, r, 201);
  }));
  // Đề nghị xuất hóa chất / vật tư (Giáo viên & Tổ trưởng đề nghị -> Nhân viên thiết bị duyệt & xuất kho)
  app.get("/api/inventory/consume-requests", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!canBorrow(u) && !u.isAdmin) return res.status(403).json({ error: "Quản trị hệ thống thuần không truy cập đề nghị xuất hóa chất" });
    const all = (await consumeReqCol().all()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (u.isEquipment || u.isPrincipal) return res.json(all);
    if (u.isHead && u.group) {
      const ids = new Set(SUBJECTS.filter((s) => s.group === u.group).map((s) => s.id));
      return res.json(all.filter((x) => x.requesterId === u.id || ids.has(x.subjectId)));
    }
    res.json(all.filter((x) => x.requesterId === u.id));
  }));
  app.post("/api/inventory/consume-requests", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!canBorrow(u)) return res.status(403).json({ error: "Quản trị hệ thống thuần không gửi đề nghị xuất hóa chất" });
    const b = req.body || {};
    const eq = await equipmentCol().get(b.equipmentId);
    if (!eq) return res.status(400).json({ error: "Chọn hóa chất / vật tư" });
    if ((eq.kind || "Thiết bị") === "Thiết bị") return res.status(400).json({ error: "Chỉ đề nghị xuất hóa chất hoặc vật tư tiêu hao" });
    const qty = int(b.quantity, 1, 100000);
    if (qty === null) return res.status(400).json({ error: "Số lượng không hợp lệ" });
    const purpose = str(b.purpose, 200);
    if (!purpose) return res.status(400).json({ error: "Nhập mục đích / bài thực hành sử dụng" });
    const date = parseDate(b.expectedDate) || todayVN();
    const doc = await consumeReqCol().insert({
      id: newId(), status: "Chờ xử lý", equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId || "", unit: eq.unit || "",
      quantity: qty, purpose, expectedDate: formatDate(date), requesterId: u.id, requesterName: u.name, group: u.group || "",
      createdAt: new Date().toISOString(),
    });
    await notifications.createNotification({ event: "chemical.request", type: "system", title: "Đề nghị xuất hóa chất", message: `${u.name} đề nghị xuất ${qty} ${eq.unit || ""} ${eq.name} (${purpose})`, userId: u.id, userName: u.name }).catch(() => {});
    res.status(201).json(doc);
  }));
  app.post("/api/inventory/consume-requests/:id/decide", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được duyệt xuất hóa chất" });
    const out = await serial(async () => {
      const item = await consumeReqCol().get(req.params.id);
      if (!item) return { error: "Không tìm thấy đề nghị xuất hóa chất", status: 404 };
      if (item.status !== "Chờ xử lý") return { error: "Đề nghị đã được xử lý", status: 409 };
      const approve = !!req.body?.approve;
      const note = str(req.body?.note, 300);
      const stamp = { decidedBy: u.name, decidedById: u.id, decidedAt: new Date().toISOString(), decisionNote: note };
      if (!approve) {
        if (!note) return { error: "Từ chối cần ghi lý do", status: 400 };
        return { value: await consumeReqCol().update(item.id, { ...stamp, status: "Từ chối" }) };
      }
      const eq = await equipmentCol().get(item.equipmentId);
      if (!eq) return { error: "Không tìm thấy hóa chất / vật tư", status: 404 };
      if ((eq.qtyGood || 0) < item.quantity) return { error: `Chỉ còn ${eq.qtyGood || 0} ${eq.unit || ""}`, status: 409 };
      const allocation = await planLotConsumption(eq, item.quantity);
      if (allocation?.error) return { error: allocation.error, status: 409 };
      if (!allocation && isExpiredEq(eq)) return { error: "Hóa chất đã hết hạn sử dụng, không xuất dùng được", status: 409 };
      const lots = allocation?.value;
      const cDoc = {
        id: newId(), equipmentId: eq.id, name: eq.name, unit: eq.unit || "", quantity: item.quantity,
        receiver: item.requesterName, purpose: item.purpose, date: item.expectedDate || formatDate(todayVN()),
        requestId: item.id, createdBy: u.name, createdAt: stamp.decidedAt, ...(lots && { lots }),
      };
      const lotNote = lots?.map((l) => `${l.lotCode} × ${l.quantity}`).join(", ");
      await applyDelta(eq.id, { qtyGood: -item.quantity, qtyConsumed: item.quantity }, {
        kind: "Xuất dùng", refId: cDoc.id, by: u.name, byId: u.id, ...(lots && { lots }),
        note: [cDoc.receiver, cDoc.purpose, lotNote].filter(Boolean).join(" – "),
      });
      if (lots) await applyLotConsumption(lots, u);
      await consumeCol().insert(cDoc);
      await refreshCache();
      return { value: await consumeReqCol().update(item.id, { ...stamp, status: "Đã xuất", consumptionId: cDoc.id }) };
    });
    send(res, out);
  }));
  // Nhật ký thay đổi trong khoảng thời gian (dùng cho Sổ theo dõi tình trạng thiết bị – Mẫu 1)
  app.get("/api/inventory/changes", requireAdmin, wrap(async (req, res) => {
    // Ngày dạng YYYY-MM-DD (cả ngày, giờ Việt Nam) hoặc YYYY-MM-DDTHH:mm[:ss]; sai định dạng thì báo 400 thay vì lỗi máy chủ
    const day = (v, end) => {
      if (!v) return end ? "9999" : "0000";
      const s = String(v);
      if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(s)) return null;
      const t = s.length === 10 ? new Date(`${s}T${end ? "23:59:59.999" : "00:00:00"}+07:00`) : new Date(s);
      return isNaN(t) ? null : t.toISOString();
    };
    const from = day(req.query.from, false), to = day(req.query.to, true);
    if (from === null || to === null) return res.status(400).json({ error: "Ngày không hợp lệ, hãy dùng dạng YYYY-MM-DD" });
    res.json((await listChanges()).filter((c) => c.createdAt >= from && c.createdAt <= to));
  }));

  // Truy vết lịch sử một thiết bị (UC31)
  app.get("/api/inventory/equipment/:id/history", requireAdmin, wrap(async (req, res) => {
    const id = req.params.id;
    const eq = await equipmentCol().get(id);
    const changes = await listChanges(id);
    if (!eq && !changes.length) return res.status(404).json({ error: "Không tìm thấy thiết bị" });
    const all = await db.records.findAll();
    const loans = all.filter((r) => (r.items || []).some((x) => x.equipmentId === id)).map((r) => {
      const it = r.items.find((x) => x.equipmentId === id);
      const ret = (r.returnReport?.items || []).find((x) => x.equipmentId === id);
      const assetIds = [...new Set([...(it.assetIds || []), ...(ret?.assetIds || [])])];
      return { id: r.id, code: r.code || "", teacherName: r.teacherName, className: r.className, subjectName: r.subjectName, borrowDate: r.borrowDate, returnDate: r.returnDate,
        period: r.period || "", status: r.status, quantity: it.quantity, assetIds, createdAt: r.createdAt, approvedAt: r.approvedAt || null, approvedBy: r.approvedBy || "",
        returnedAt: r.returnedAt || null, damaged: ret?.damaged || 0, lost: ret?.lost || 0, ...(ret?.missingAccessories && { missingAccessories: ret.missingAccessories }),
        lostStatus: ret?.lostStatus || "", roomName: r.roomName || "" };
    });
    const losses = (await lossCol().all()).filter((x) => x.equipmentId === id).map(({ emailToken, emailTokenExpires, ...x }) => x);
    // Mốc cuối cùng thiết bị còn được xác nhận đủ: kiểm kê không chênh lệch, hoặc lần trả không thiếu
    const audits = (await auditCol().all()).filter((a) => a.status === "Hoàn tất");
    const okAudit = audits.map((a) => ({ at: a.finishedAt, title: a.title, row: (a.items || []).find((i) => i.equipmentId === id) }))
      .filter((x) => x.row && x.row.countGood !== null && !x.row.diff).sort((a, b) => b.at.localeCompare(a.at))[0];
    const okReturn = loans.filter((l) => l.status === "Trả" && !l.lost && !l.missingAccessories?.length && l.returnedAt).sort((a, b) => b.returnedAt.localeCompare(a.returnedAt))[0];
    const since = [okAudit?.at, okReturn?.returnedAt].filter(Boolean).sort().pop() || null;
    const candidates = loans.filter((l) => l.status !== "Từ chối" && l.status !== "Chờ duyệt" && (!since || (l.approvedAt || l.createdAt) >= since))
      .sort((a, b) => (b.approvedAt || b.createdAt).localeCompare(a.approvedAt || a.createdAt));
    res.json({ equipment: eq ? withDerived(eq) : { id, name: changes[0]?.name || id, deleted: true }, changes, loans, losses,
      trace: { lastAuditOk: okAudit ? { at: okAudit.at, title: okAudit.title } : null, lastReturnOk: okReturn ? { at: okReturn.returnedAt, teacherName: okReturn.teacherName, code: okReturn.code } : null, since, candidates } });
  }));

  // Ghi kết quả xác minh báo mất (UC32)
  app.patch("/api/loss-reports/:id/verify", requireAdmin, wrap(async (req, res) => {
    if (!req.session.user?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được ghi xác minh báo mất" });
    const lr = await lossCol().get(req.params.id);
    if (!lr) return res.status(404).json({ error: "Không tìm thấy báo mất" });
    const b = req.body || {};
    const verification = { searchScope: str(b.searchScope, 500), involved: str(b.involved, 500), findings: str(b.findings, 1000), by: req.session.user.name, at: new Date().toISOString() };
    if (!verification.searchScope && !verification.findings) return res.status(400).json({ error: "Ghi ít nhất phạm vi tìm kiếm hoặc kết quả xác minh" });
    const { emailToken, emailTokenExpires, ...doc } = await lossCol().update(lr.id, { verification });
    res.json(doc);
  }));

  app.get("/api/audits", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isAdmin && !u.isHead) return res.status(403).json({ error: "Bạn không có quyền xem kiểm kê" });
    res.json(await listAudits());
  }));
  app.post("/api/audits", requireAdmin, wrap(async (req, res) => send(res, await startAudit(req.session.user, req.body || {}), 201)));
  app.get("/api/audits/:id", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isAdmin && !u.isHead) return res.status(403).json({ error: "Bạn không có quyền xem kiểm kê" });
    const r = await getAudit(req.params.id);
    if (!r.error && u.isHead && !u.isAdmin && u.group) {
      const ids = new Set(SUBJECTS.filter((s) => s.group === u.group).map((s) => s.id));
      return res.json({ ...r.value, items: (r.value.items || []).filter((it) => ids.has(it.subjectId)) });
    }
    send(res, r);
  }));
  app.patch("/api/audits/:id", requireAdmin, wrap(async (req, res) => send(res, await saveAuditCounts(req.params.id, req.body || {}))));
  app.post("/api/audits/:id/finish", requireAdmin, wrap(async (req, res) => send(res, await finishAudit(req.params.id, req.session.user))));
  app.post("/api/audits/:id/decide", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (!canDecide(u)) return res.status(403).json({ error: "Chỉ Ban giám hiệu được phê duyệt kết quả kiểm kê" });
    const cur = await auditCol().get(req.params.id);
    if (!cur) return res.status(404).json({ error: "Không tìm thấy đợt kiểm kê" });
    if (cur.status !== "Hoàn tất") return res.status(409).json({ error: "Chỉ duyệt đợt kiểm kê đã hoàn tất" });
    if (cur.approvalStatus && cur.approvalStatus !== "Chờ duyệt") {
      return res.status(409).json({ error: cur.approvalStatus === "Đã duyệt" ? "Đợt kiểm kê đã được phê duyệt" : "Đợt kiểm kê đang chờ đối soát lại, cần nhân viên thiết bị gửi lại trước khi duyệt" });
    }
    const approve = !!req.body?.approve;
    const note = str(req.body?.note, 400);
    if (!approve && !note) return res.status(400).json({ error: "Yêu cầu đối soát lại cần ghi rõ lý do" });
    const updated = await auditCol().update(cur.id, {
      approvalStatus: approve ? "Đã duyệt" : "Yêu cầu đối soát",
      approvedBy: u.name,
      approvedAt: new Date().toISOString(),
      approvalNote: note,
    });
    res.json(updated);
  }));
  // Nhân viên thiết bị gửi lại đợt kiểm kê sau khi đối soát theo yêu cầu BGH (cho phép hiệu chỉnh số đếm theo delta, bảo toàn lịch sử)
  app.post("/api/audits/:id/resubmit", requireAdmin, wrap((req, res) => serial(async () => {
    const u = req.session.user;
    if (!u.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị gửi lại kiểm kê sau đối soát" });
    const cur = await auditCol().get(req.params.id);
    if (!cur) return res.status(404).json({ error: "Không tìm thấy đợt kiểm kê" });
    if (cur.status !== "Hoàn tất" || cur.approvalStatus !== "Yêu cầu đối soát") {
      return res.status(409).json({ error: "Đợt kiểm kê không ở trạng thái yêu cầu đối soát lại" });
    }
    const note = str(req.body?.note, 500);
    if (!note) return res.status(400).json({ error: "Ghi rõ kết quả đối soát trước khi gửi lại Ban giám hiệu" });

    const now = new Date().toISOString();
    const incoming = Array.isArray(req.body?.items) ? new Map(req.body.items.map((x) => [x?.equipmentId, x])) : null;
    const updatedItems = [...(cur.items || [])];
    const adjustments = [];

    // Pha 1: kiểm tra toàn bộ dòng (số lượng, tồn kho, trạng thái báo mất liên kết) trước khi ghi bất kỳ thay đổi nào
    const pendingOps = [];
    if (incoming) {
      for (let idx = 0; idx < updatedItems.length; idx++) {
        const row = updatedItems[idx];
        const patch = incoming.get(row.equipmentId);
        if (!patch) continue;
        const oldGood = row.countGood;
        const oldBroken = row.countBroken ?? row.sysBroken;
        const expected = row.expected ?? Math.max(0, row.sysGood - row.out) + row.sysBroken;
        const oldDiff = row.diff ?? (oldGood !== null ? (oldGood + oldBroken) - expected : 0);
        const rawGoodBlank = patch.countGood === null || patch.countGood === "" || patch.countGood === undefined;
        const rawBrokenBlank = patch.countBroken === null || patch.countBroken === "" || patch.countBroken === undefined;
        const newGood = rawGoodBlank ? oldGood : int(patch.countGood, 0, 100000);
        const newBroken = rawBrokenBlank ? oldBroken : int(patch.countBroken, 0, 100000);
        if ((!rawGoodBlank && newGood === null) || (!rawBrokenBlank && newBroken === null)) {
          return res.status(400).json({ error: `Số lượng đối soát không hợp lệ ở “${row.name}”` });
        }
        const newNote = patch.note !== undefined ? str(patch.note, 200) : row.note;
        if (newGood === null) {
          pendingOps.push({ idx, row, eq: null, noteOnly: true, newNote });
          continue;
        }
        const newDiff = (newGood + newBroken) - expected;
        const deltaGood = oldGood !== null ? (newGood - oldGood) : (newGood - Math.max(0, row.sysGood - row.out));
        const deltaBroken = oldGood !== null ? (newBroken - oldBroken) : (newBroken - row.sysBroken);
        const deltaLostPending = oldGood !== null ? (Math.max(0, -newDiff) - Math.max(0, -oldDiff)) : Math.max(0, -newDiff);
        let eq = null;
        let nextGood = 0, nextBroken = 0, nextLostPending = 0;
        let lossDoc = null;
        if (deltaGood !== 0 || deltaBroken !== 0 || deltaLostPending !== 0) {
          eq = await equipmentCol().get(row.equipmentId);
          if (!eq) return res.status(404).json({ error: `Không tìm thấy thiết bị “${row.name}”` });
          nextGood = (eq.qtyGood || 0) + deltaGood;
          nextBroken = (eq.qtyBroken || 0) + deltaBroken;
          nextLostPending = (eq.qtyLostPending || 0) + deltaLostPending;
          if (nextGood < 0 || nextBroken < 0 || nextLostPending < 0) {
            return res.status(409).json({ error: `Điều chỉnh vượt tồn kho hiện tại ở “${row.name}”` });
          }
          if (row.lossReportId && deltaLostPending !== 0) {
            lossDoc = await lossCol().get(row.lossReportId);
            if (lossDoc && lossDoc.status !== "Chờ xác nhận") {
              return res.status(409).json({ error: `Báo mất của “${row.name}” đã được xử lý (${lossDoc.status}), không thể đổi chênh lệch kiểm kê` });
            }
          }
        }
        pendingOps.push({ idx, row, eq, oldGood, oldBroken, oldDiff, newGood, newBroken, newDiff, newNote, deltaGood, deltaBroken, deltaLostPending, nextGood, nextBroken, nextLostPending, lossDoc });
      }

      // Pha 2: áp dụng toàn bộ thay đổi tồn kho và đồng bộ báo mất liên kết
      for (const op of pendingOps) {
        if (op.noteOnly) {
          updatedItems[op.idx] = { ...op.row, note: op.newNote };
          continue;
        }
        const { idx, row, eq, oldGood, oldBroken, oldDiff, newGood, newBroken, newDiff, newNote, deltaGood, deltaBroken, deltaLostPending, nextGood, nextBroken, nextLostPending, lossDoc } = op;
        let lossReportId = row.lossReportId ?? null;
        if (eq) {
          const after = { ...eq, qtyGood: nextGood, qtyBroken: nextBroken, qtyLostPending: nextLostPending, updatedAt: now };
          await logChange(eq, after, { kind: "Đối soát kiểm kê", refId: cur.id, by: u.name, note: `${cur.title}: ${oldGood ?? "—"}→${newGood} tốt, ${oldBroken}→${newBroken} hỏng (${note})`, always: true });
          await equipmentCol().update(eq.id, { qtyGood: nextGood, qtyBroken: nextBroken, qtyLostPending: nextLostPending, lastAuditAt: now, updatedAt: now });
          if (deltaLostPending !== 0) {
            if (newDiff < 0) {
              if (lossDoc) {
                await lossCol().update(lossDoc.id, { quantity: -newDiff, note: newNote || lossDoc.note, updatedAt: now });
              } else {
                const createdLoss = await createLossReport({
                  equipmentId: eq.id, name: eq.name, quantity: -newDiff, unitPrice: eq.unitPrice || 0,
                  source: "audit", auditId: cur.id, auditTitle: cur.title, note: newNote || note, reportedBy: u.name,
                });
                lossReportId = createdLoss.id;
              }
            } else if (lossDoc) {
              await lossCol().update(lossDoc.id, {
                status: "Không mất (đã tìm thấy)",
                decidedBy: u.name,
                decidedAt: now,
                decisionNote: `Đối soát kiểm kê: ${note}`,
              });
              lossReportId = null;
            }
          }
          adjustments.push({ equipmentId: row.equipmentId, name: row.name, oldGood, newGood, oldBroken, newBroken, oldDiff, newDiff });
        }
        updatedItems[idx] = { ...row, countGood: newGood, countBroken: newBroken, diff: newDiff, note: newNote, lossReportId };
      }
      if (adjustments.length) await refreshCache();
    }

    const counted = updatedItems.filter((r) => r.countGood !== null);
    const missing = counted.filter((r) => r.diff < 0).reduce((s, r) => s + Math.abs(r.diff), 0);
    const surplus = counted.filter((r) => r.diff > 0).reduce((s, r) => s + r.diff, 0);
    const summary = { counted: counted.length, notCounted: updatedItems.length - counted.length, missing, surplus, discrepancies: counted.filter((r) => r.diff).length };
    const recheckHistory = [...(cur.recheckHistory || []), {
      at: now, by: u.name, note, approvalNote: cur.approvalNote || "", prevSummary: cur.summary || null, adjustments,
    }];
    const updated = await auditCol().update(cur.id, {
      items: updatedItems,
      summary,
      recheckHistory,
      approvalStatus: "Chờ duyệt",
      resubmitNote: note,
      resubmittedBy: u.name,
      resubmittedAt: now,
    });
    await notifications.createNotification({ event: "audit.resubmitted",
      type: "system",
      title: "Đã đối soát lại kiểm kê",
      message: `${u.name} gửi lại đợt "${cur.title}"${adjustments.length ? ` (hiệu chỉnh ${adjustments.length} dòng)` : ""}: ${note}`,
      userId: u.id,
      userName: u.name,
    }).catch(() => {});
    res.json(updated);
  })));
  app.delete("/api/audits/:id", requireAdmin, wrap(async (req, res) => send(res, await cancelAudit(req.params.id))));

  // Báo hỏng thiết bị: giáo viên (hoặc người có quyền mượn) báo, nhân viên thiết bị xác nhận
  const issueCol = () => db.collection("issues");
  app.post("/api/inventory/equipment/:id/issues", requireAuth, wrap((req, res) => serial(async () => {
    const u = req.session.user;
    if (!canBorrow(u)) return res.status(403).json({ error: "Quản trị hệ thống thuần không thực hiện báo hỏng/mất thiết bị" });
    const eq = await equipmentCol().get(req.params.id);
    if (!eq) return res.status(404).json({ error: "Không tìm thấy thiết bị" });
    const qty = int(req.body?.quantity, 1, 1000), note = str(req.body?.note, 300);
    if (qty === null) return res.status(400).json({ error: "Số lượng hỏng không hợp lệ" });
    if (!note) return res.status(400).json({ error: "Ghi mô tả tình trạng hỏng" });
    const recordId = req.body?.recordId;
    const kind = req.body?.kind ?? "Hỏng";
    if (!["Hỏng", "Mất", "Thiếu phụ kiện"].includes(kind) || (kind !== "Hỏng" && !recordId)) {
      return res.status(400).json({ error: "Loại sự cố cần gắn với phiếu mượn" });
    }
    let record;
    if (recordId !== undefined) {
      if (typeof recordId !== "string" || !recordId) return res.status(400).json({ error: "Mã phiếu không hợp lệ" });
      record = await db.records.findById(recordId);
      if (!record || record.userId !== u.id) return res.status(404).json({ error: "Không tìm thấy phiếu mượn của bạn" });
      if (record.status !== "Mượn") return res.status(409).json({ error: "Chỉ báo sự cố trên phiếu đang mượn" });
      const borrowed = (record.items || []).filter(item => item.equipmentId === eq.id).reduce((sum, item) => sum + item.quantity, 0);
      if (qty > borrowed) return res.status(400).json({ error: "Số lượng báo vượt số đã mượn" });
    } else if (qty > (eq.qtyGood || 0)) {
      return res.status(409).json({ error: `Chỉ có ${eq.qtyGood || 0} thiết bị đang tốt` });
    }
    if ((await issueCol().all()).some((i) => i.status === "Chờ xử lý" && i.equipmentId === eq.id && i.reporterId === u.id && i.recordId === recordId && (i.kind || "Hỏng") === kind)) {
      return res.status(409).json({ error: "Sự cố này đang chờ nhân viên thiết bị xử lý" });
    }
    const doc = await issueCol().insert({ id: newId(), status: "Chờ xử lý", equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: qty, note, kind, ...(record && { recordId: record.id, recordCode: record.code }), reporterId: u.id, reporterName: u.name, createdAt: new Date().toISOString() });
    await notifications.createNotification({ event: "incident.report", type: "system", title: `Báo sự cố thiết bị · ${kind}`, message: `${u.name}: ${qty} ${eq.name} · ${note}`, ...(record && { recordId: record.id }), userId: u.id, userName: u.name }).catch(() => {});
    res.status(201).json(doc);
  })));
  app.get("/api/issues", requireAdmin, wrap(async (req, res) => res.json((await issueCol().all()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))));
  app.get("/api/issues/mine", requireAuth, wrap(async (req, res) => res.json((await issueCol().all()).filter((i) => i.reporterId === req.session.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))));
  app.post("/api/issues/:id/resolve", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được xử lý báo hỏng" });
    const out = await serial(async () => {
      const i = await issueCol().get(req.params.id);
      if (!i) return { error: "Không tìm thấy báo hỏng", status: 404 };
      if (i.status !== "Chờ xử lý") return { error: "Báo hỏng đã được xử lý", status: 409 };
      const note = str(req.body?.note, 300), stamp = { resolvedBy: u.name, resolvedAt: new Date().toISOString(), resolution: note };
      if (!req.body?.accept) {
        if (!note) return { error: "Không xác nhận cần ghi lý do", status: 400 };
        return { value: await issueCol().update(i.id, { ...stamp, status: "Không xác nhận" }) };
      }
      // Sự cố trên phiếu đang mượn được đối chiếu khi nhận trả để chỉ cập nhật tồn một lần.
      if (i.recordId) return { value: await issueCol().update(i.id, { ...stamp, status: "Đã xác nhận" }) };
      const eq = await equipmentCol().get(i.equipmentId);
      if (!eq || (eq.qtyGood || 0) < i.quantity) return { error: "Số thiết bị tốt trong kho không còn đủ để chuyển sang hỏng", status: 409 };
      const limits = await maintenanceLimits(eq);
      if (i.quantity > limits.good) {
        return { status: 409, error: `Chỉ có thể xác nhận hỏng ${limits.good} thiết bị tốt. Đã trừ số đang mượn, giữ lịch hoặc chờ ghi giảm.` };
      }
      const shouldMaintain = !!req.body?.createMaintenance;
      await applyDelta(eq.id, { qtyGood: -i.quantity, qtyBroken: i.quantity }, { kind: "Báo hỏng", by: u.name, note: `${i.reporterName}: ${i.note}` });
      let maintId = null;
      if (shouldMaintain) {
        maintId = newId();
        await applyDelta(eq.id, { qtyBroken: -i.quantity, qtyRepair: i.quantity }, { kind: "Gửi bảo trì", refId: maintId, byId: u.id, by: u.name, note: i.note });
        await maintCol().insert({
          id: maintId, issueId: i.id, equipmentId: eq.id, name: eq.name, subjectId: eq.subjectId, quantity: i.quantity,
          source: "broken", kind: "Sửa chữa", content: str(req.body?.maintenanceContent, 300) || i.note, vendor: str(req.body?.vendor, 150),
          date: formatDate(todayVN()), status: "Đang thực hiện", cost: 0, createdBy: u.name, createdAt: stamp.resolvedAt,
        });
      }
      await refreshCache();
      return { value: await issueCol().update(i.id, { ...stamp, status: "Đã xác nhận", ...(maintId ? { maintenanceId: maintId, maintenanceStatus: "Đang thực hiện" } : {}) }) };
    });
    send(res, out);
  }));

  app.get("/api/maintenance/limits/:id", requireAdmin, wrap(async (req, res) => {
    const eq = await equipmentCol().get(req.params.id);
    if (!eq) return res.status(404).json({ error: "Không tìm thấy thiết bị" });
    res.json(await maintenanceLimits(eq));
  }));
  app.get("/api/maintenance", requireAdmin, wrap(async (req, res) => res.json(await listMaintenance())));
  app.post("/api/maintenance", requireAdmin, wrap(async (req, res) => {
    if (!req.session.user?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được lập phiếu bảo trì" });
    send(res, await createMaintenance(req.body || {}, req.session.user), 201);
  }));
  app.post("/api/maintenance/:id/complete", requireAdmin, wrap(async (req, res) => {
    if (!req.session.user?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được hoàn thành bảo trì" });
    send(res, await completeMaintenance(req.params.id, req.body || {}, req.session.user));
  }));
  // Nhân viên thiết bị tiếp nhận hoặc từ chối đề nghị bảo trì từ tổ chuyên môn
  app.post("/api/maintenance/:id/accept", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u?.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được tiếp nhận đề nghị bảo trì" });
    const out = await serial(async () => {
      const m = await maintCol().get(req.params.id);
      if (!m) return { error: "Không tìm thấy đề nghị bảo trì", status: 404 };
      if (m.status !== "Đề nghị bảo trì") return { error: "Đề nghị bảo trì đã được xử lý", status: 409 };
      const accept = !!req.body?.accept;
      const note = str(req.body?.note, 300);
      const now = new Date().toISOString();
      if (!accept) {
        if (!note) return { error: "Từ chối đề nghị bảo trì cần ghi rõ lý do", status: 400 };
        return { value: await maintCol().update(m.id, { status: "Từ chối", decisionNote: note, decidedBy: u.name, decidedAt: now }) };
      }
      const eq = await equipmentCol().get(m.equipmentId);
      if (!eq) return { error: "Không tìm thấy thiết bị", status: 404 };
      const source = req.body?.source === "good" ? "qtyGood" : "qtyBroken";
      const limits = await maintenanceLimits(eq);
      const max = source === "qtyGood" ? limits.good : limits.broken;
      if (m.quantity > max) {
        return { status: 409, error: `Chỉ có thể gửi ${max} thiết bị ${source === "qtyGood" ? "tốt" : "hỏng"}. Đã trừ số đang mượn, giữ lịch hoặc chờ ghi giảm.` };
      }
      await applyDelta(eq.id, { [source]: -m.quantity, qtyRepair: m.quantity }, {
        kind: "Gửi bảo trì", refId: m.id, byId: u.id, by: u.name, note: note || m.content,
      });
      await refreshCache();
      return {
        value: await maintCol().update(m.id, {
          status: "Đang thực hiện",
          source: source === "qtyGood" ? "good" : "broken",
          vendor: str(req.body?.vendor, 150) || m.vendor || "",
          acceptedBy: u.name,
          acceptedById: u.id,
          acceptedAt: now,
          ...(note ? { decisionNote: note } : {}),
        }),
      };
    });
    send(res, out);
  }));
  // Đề nghị bảo trì / bảo dưỡng từ Tổ trưởng chuyên môn (hoặc NVTB)
  app.post("/api/maintenance/request", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isHead && !u.isEquipment) return res.status(403).json({ error: "Chỉ tổ trưởng chuyên môn hoặc nhân viên thiết bị gửi đề nghị bảo trì" });
    const b = req.body || {};
    const eq = await equipmentCol().get(b.equipmentId);
    if (!eq) return res.status(404).json({ error: "Không tìm thấy thiết bị" });
    if (u.isHead && !u.isEquipment) {
      const groupIds = new Set(SUBJECTS.filter((s) => u.group && s.group === u.group).map((s) => s.id));
      if (!groupIds.has(eq.subjectId)) return res.status(403).json({ error: "Thiết bị không thuộc môn của tổ chuyên môn" });
    }
    const qty = int(b.quantity, 1, 1000);
    if (qty === null) return res.status(400).json({ error: "Số lượng không hợp lệ" });
    const note = str(b.note || b.content, 300);
    if (!note) return res.status(400).json({ error: "Ghi rõ lý do / nội dung đề nghị bảo trì" });
    const doc = await maintCol().insert({
      id: newId(),
      equipmentId: eq.id,
      name: eq.name,
      subjectId: eq.subjectId,
      group: u.group || "",
      quantity: qty,
      source: "broken",
      kind: b.kind === "Bảo dưỡng" ? "Bảo dưỡng" : "Sửa chữa",
      content: note,
      vendor: "",
      date: formatDate(todayVN()),
      status: "Đề nghị bảo trì",
      cost: 0,
      requestedBy: u.name,
      requestedById: u.id,
      createdBy: u.name,
      createdAt: new Date().toISOString(),
    });
    await notifications.createNotification({ event: "maintenance.request",
      type: "system",
      title: "Đề nghị bảo trì từ tổ chuyên môn",
      message: `${u.name} đề nghị ${doc.kind.toLowerCase()} ${qty} ${eq.name}: ${note}`,
      userId: u.id,
      userName: u.name,
    }).catch(() => {});
    res.status(201).json(doc);
  }));

  // Báo mất thiết bị: chỉ Ban giám hiệu (PRINCIPAL_EMAILS) xác nhận; chưa cấu hình thì quản trị viên xác nhận
  const canConfirm = (u) => (principalConfigured() ? !!u?.isPrincipal : !!u?.isAdmin);
  app.get("/api/loss-reports", requireAdmin, wrap(async (req, res) => {
    const disposals = (await listDisposals()).filter((d) => d.lossReportId && d.status !== "Từ chối");
    const byLoss = new Map();
    for (const d of disposals) {
      const prev = byLoss.get(d.lossReportId);
      const st = d.status === "Đã duyệt" || !d.status ? "Đã duyệt" : "Chờ duyệt";
      if (!prev || st === "Đã duyệt") byLoss.set(d.lossReportId, { id: d.id, status: st });
    }
    const reports = (await listLossReports()).map(({ emailToken, emailTokenExpires, ...r }) => {
      const disp = byLoss.get(r.id) || null;
      const stage = r.status === "Chờ xác nhận"
        ? "Đang tìm kiếm"
        : r.status === "Không mất (đã tìm thấy)"
          ? "Đã tìm thấy"
          : disp?.status === "Đã duyệt"
            ? "Đã ghi giảm"
            : disp?.status === "Chờ duyệt"
              ? "Chờ duyệt ghi giảm"
              : "Đã xác nhận mất";
      return { ...r, disposalId: disp?.id || null, disposalStatus: disp?.status || null, stage };
    });
    res.json({ reports, canConfirm: canConfirm(req.session.user), principalConfigured: principalConfigured() });
  }));
  for (const [path, fn] of [["confirm", confirmLoss], ["reject", rejectLoss]]) {
    app.post(`/api/loss-reports/:id/${path}`, requireAdmin, wrap(async (req, res) => {
      if (!canConfirm(req.session.user)) return res.status(403).json({ error: "Chỉ Ban giám hiệu được xác nhận thiết bị bị mất" });
      send(res, await fn(req.params.id, req.session.user, req.body?.note, req.body || {}));
    }));
  }

  // Danh sách thiết bị của một môn kèm số còn trống theo ngày (cho form đăng ký mượn)
  app.get("/api/inventory/available", requireAuth, wrap(async (req, res) => {
    const from = parseDate(req.query.from) || todayVN();
    const to = parseDate(req.query.to) || from;
    const active = await db.records.findActive();
    const slots = normalizeSlots(String(req.query.periods || "").split(","));
    const list = (await refreshCache()).filter((e) => !req.query.subjectId || e.subjectId === req.query.subjectId)
      .map((e) => ({ id: e.id, name: e.name, imageUrl: e.imageUrl || "", subjectId: e.subjectId, kind: e.kind || "Thiết bị", topic: e.topic || "", grades: e.grades || [], unit: e.unit || "", location: e.location || "", good: e.qtyGood,
        available: availabilityOf(e, from, to < from ? from : to, active, slots).available }));
    res.json(list);
  }));

  // Phòng bộ môn
  const roomCol = () => db.collection("rooms");
  const validRoom = (b) => {
    const name = str(b?.name, 80);
    if (!name) return { error: "Tên phòng không được để trống" };
    const subjectIds = (Array.isArray(b.subjectIds) ? b.subjectIds : []).filter((x) => SUBJECTS.some((s) => s.id === x));
    // Thông tư 23/2024/TT-BGDĐT: cho phép ghép phòng học bộ môn có chức năng tương đồng, phải bảo đảm đủ thiết bị và thời gian dạy học
    return { value: { name, kind: str(b.kind, 60), subjectIds, combined: subjectIds.length > 1, note: str(b.note, 200) } };
  };
  app.get("/api/rooms", requireAuth, wrap(async (req, res) => res.json((await roomCol().all()).sort((a, b) => a.name.localeCompare(b.name, "vi")))));
  app.post("/api/rooms", requireAdmin, wrap(async (req, res) => {
    const v = validRoom(req.body); if (v.error) return res.status(400).json(v);
    res.status(201).json(await roomCol().insert({ id: newId(), ...v.value, createdAt: new Date().toISOString() }));
  }));
  app.patch("/api/rooms/:id", requireAdmin, wrap(async (req, res) => {
    if (!(await roomCol().get(req.params.id))) return res.status(404).json({ error: "Không tìm thấy phòng" });
    const v = validRoom(req.body); if (v.error) return res.status(400).json(v);
    res.json(await roomCol().update(req.params.id, v.value));
  }));
  app.delete("/api/rooms/:id", requireAdmin, wrap(async (req, res) => {
    const active = await db.records.findActive();
    if (active.some((r) => r.roomId === req.params.id)) return res.status(409).json({ error: "Phòng đang có lịch đăng ký, chưa xóa được" });
    res.json(await roomCol().remove(req.params.id));
  }));
  // Phòng trống / bận theo ngày + tiết (cho form đăng ký)
  app.get("/api/rooms/availability", requireAuth, wrap(async (req, res) => {
    const from = parseDate(req.query.from) || todayVN();
    const to = parseDate(req.query.to) || from;
    const cells = requestCells(from, to < from ? from : to, String(req.query.periods || "").split(","));
    const active = await db.records.findActive();
    const rooms = await roomCol().all();
    res.json(rooms.map((rm) => {
      const clash = active.find((r) => r.roomId === rm.id && cells.some(([d, sl]) => recordCovers(r, d, sl)));
      return { ...rm, busy: !!clash, busyBy: clash ? `${clash.teacherName} (${clash.className}, ${clash.period})` : "" };
    }).sort((a, b) => a.name.localeCompare(b.name, "vi")));
  }));
  // Sổ nhật ký sử dụng phòng bộ môn
  app.get("/api/rooms/:id/log", requireAdmin, wrap(async (req, res) => {
    const rm = await roomCol().get(req.params.id);
    if (!rm) return res.status(404).json({ error: "Không tìm thấy phòng" });
    const from = parseDate(req.query.from), to = parseDate(req.query.to);
    const list = (await db.records.findAll()).filter((r) => r.roomId === rm.id && r.status !== "Từ chối" && (!from || parseDate(r.borrowDate) >= from) && (!to || parseDate(r.borrowDate) <= to))
      .sort((a, b) => parseDate(a.borrowDate) - parseDate(b.borrowDate));
    // Phòng ghép: thời lượng sử dụng của từng môn (số tiết) để chứng minh bảo đảm thời gian dạy học
    const share = {};
    for (const r of list) { const k = r.subjectName || r.subjectId; share[k] = (share[k] || 0) + Math.max(1, (r.periods || []).length || 1); }
    res.json({ room: rm, share, entries: list.map((r) => ({ date: r.borrowDate, period: r.period, className: r.className, teacherName: r.teacherName, subject: r.subjectName,
      lessonName: r.lessonName || r.periodPPCT || "", equipment: r.equipment, status: r.status,
      condition: r.returnReport ? ((r.returnReport.items || []).map((x) => [x.damaged && `hỏng ${x.damaged}`, x.lost && `mất ${x.lost}`].filter(Boolean).join(", ")).filter(Boolean).join("; ") || "Bình thường") : "" })) });
  }));

  // Đề xuất mua sắm
  const propCol = () => db.collection("proposals");
  app.get("/api/inventory/shortages", requireAuth, wrap(async (req, res) => {
    const category = ["teaching", "shared"].includes(req.query.category) ? req.query.category : undefined;
    const count = Number(req.query.classCount);
    const classCount = Number.isFinite(count) && count > 0 ? count : undefined;
    res.json(analyzeShortages({ category, classCount, proposals: await propCol().all() }));
  }));
  const normProposalName = (v) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  const proposalItemsMatch = (a, b) => {
    if (a.equipmentId && b.equipmentId && a.equipmentId === b.equipmentId) return true;
    return (a.subjectId || "") === (b.subjectId || "") && !!normProposalName(a.name) && normProposalName(a.name) === normProposalName(b.name);
  };
  const findProposalDuplicates = (proposal, all) => {
    const openOthers = all.filter((o) => o.id !== proposal.id && ["Chờ duyệt", "Đã duyệt", "Đã mua"].includes(o.status));
    const warnings = [];
    for (const it of proposal.items || []) {
      const hits = openOthers.filter((o) => (o.items || []).some((x) => proposalItemsMatch(it, x)));
      if (hits.length) {
        warnings.push({
          name: it.name,
          equipmentId: it.equipmentId || null,
          matches: hits.map((h) => ({ id: h.id, status: h.status, userName: h.userName })),
        });
      }
    }
    return warnings;
  };
  app.get("/api/proposals", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    const all = await propCol().all();
    // Không trả mã xác nhận qua email (chỉ Ban giám hiệu có trong hộp thư)
    const receipts = new Map((await listPurchases()).filter(p => p.proposalId).map(p => [p.proposalId, p.id]));
    const safe = (all.filter((p) => (u.isAdmin && req.query.mine !== "1") || p.userId === u.id)).map(({ emailToken, emailTokenExpires, staffCheck, ...p }) => ({
      ...p,
      ...(staffCheck ? { staffCheck: u.isAdmin ? staffCheck : { ...staffCheck, duplicateWarnings: [] } } : {}),
      purchaseId: receipts.get(p.id) || null,
      duplicateWarnings: u.isAdmin && p.status === "Chờ duyệt" ? findProposalDuplicates(p, all) : [],
    }));
    res.json({ proposals: safe, canDecide: canConfirm(u) });
  }));
  // Nhân viên thiết bị đối chiếu tồn kho & báo giá trước khi BGH duyệt (cảnh báo mua trùng)
  app.post("/api/proposals/:id/staff-check", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị đối chiếu tồn kho và báo giá" });
    const p = await propCol().get(req.params.id);
    if (!p) return res.status(404).json({ error: "Không tìm thấy đề xuất" });
    if (p.status !== "Chờ duyệt") return res.status(409).json({ error: "Chỉ đối chiếu đề xuất đang chờ duyệt" });
    const all = await propCol().all();
    const inv = await refreshCache();
    const byId = new Map(inv.map((e) => [e.id, e]));
    const stockSnapshot = (p.items || []).map((it) => {
      const eq = it.equipmentId ? byId.get(it.equipmentId) : null;
      return {
        name: it.name,
        subjectId: it.subjectId || eq?.subjectId || "",
        equipmentId: it.equipmentId || null,
        qtyGood: eq?.qtyGood ?? 0,
        qtyBroken: eq?.qtyBroken ?? 0,
        qtyRepair: eq?.qtyRepair ?? 0,
      };
    });
    const duplicateWarnings = findProposalDuplicates(p, all);
    const staffCheck = {
      by: u.name,
      byId: u.id,
      at: new Date().toISOString(),
      note: str(req.body?.note, 400),
      stockSnapshot,
      duplicateWarnings,
    };
    const updated = await propCol().update(p.id, { staffCheck, updatedAt: staffCheck.at });
    res.json({ ...updated, duplicateWarnings });
  }));
  // Tra giá tham khảo từ Google Shopping qua SerpApi. Kết quả không được AI suy đoán
  // và chỉ lưu nguồn khi người lập chọn mức giá trước khi gửi.
  app.get("/api/proposals/seller-search", requireAuth, wrap(async (req, res) => {
    const query = str(req.query.query, 150).replace(/\[\s*mẫu\s*\]|\(\s*mẫu\s*\)/giu, "").replace(/\s+/g, " ").trim();
    const subjectId = str(req.query.subjectId, 40).trim();
    const user = req.session.user;
    const scoped = !user.isAdmin && Array.isArray(user.subjects) && user.subjects.length > 0;
    if (query.length < 2) return res.status(400).json({ error: "Nhập tên thiết bị cần tìm giá" });
    if (subjectId && !SUBJECTS.some((s) => s.id === subjectId)) return res.status(400).json({ error: "Môn học không hợp lệ" });
    if (scoped && (!subjectId || !(subjectId === "dung-chung" || user.subjects.includes(subjectId))))
      return res.status(403).json({ error: "Chỉ tìm giá thiết bị dùng chung hoặc thuộc môn được phân công" });
    const key = process.env.SERPAPI_KEY || process.env.SERPAPI_API_KEY;
    if (!key) return res.status(503).json({ error: "Chưa cấu hình dịch vụ tìm giá. Quản trị viên cần thêm SERPAPI_KEY để tra nơi bán và giá trực tuyến." });

    const params = new URLSearchParams({ engine: "google_shopping", q: query, api_key: key, gl: "vn", hl: "vi", location: "Da Nang, Vietnam", num: "20" });
    let response;
    try {
      response = await fetch(`https://serpapi.com/search.json?${params}`, { signal: AbortSignal.timeout(15000) });
    } catch (err) {
      const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      return res.status(timeout ? 504 : 502).json({ error: timeout ? "Dịch vụ tìm giá hết thời gian chờ. Vui lòng thử lại." : "Không kết nối được dịch vụ tìm giá. Vui lòng thử lại." });
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.error) return res.status(502).json({ error: "Dịch vụ tìm giá đang gặp sự cố. Thử lại sau." });
    // Giữ các kết quả có đủ từ khóa tên thiết bị. Khi tên quá cụ thể, người dùng có thể rút gọn để tìm lại.
    const words = value => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
      .replace(/(\d)\s+(ml|kg|mg|g|l|m)\b/g, "$1$2").match(/[a-z0-9]+/g) || [];
    const ignored = new Set(["bo", "hop", "cai", "va"]);
    const required = [...new Set(words(query).filter(w => !ignored.has(w)))];
    const seen = new Set(), hosts = new Set();
    const sellerKeyOf = value => value.toLowerCase().replace(/^www\./, "").replace(/\.(?:com\.vn|co\.uk|com|vn|net|org)$/i, "").replace(/[^\p{L}\p{N}]/gu, "");
    const offers = (Array.isArray(payload.shopping_results) ? payload.shopping_results : []).flatMap((row) => {
      // Google Shopping exposes product_link for product listings; inline results
      // may instead expose link. The former opens Google's seller comparison page.
      const url = typeof row.product_link === "string" ? row.product_link : typeof row.link === "string" ? row.link : "";
      let host = "";
      try { const parsed = new URL(url); if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return []; host = parsed.hostname.toLowerCase().replace(/^www\./, ""); } catch { return []; }
      const titleWords = new Set(words(typeof row.title === "string" ? row.title : ""));
      if (!required.length || !required.every(w => titleWords.has(w))) return [];
      const seller = str(row.source || host, 100).trim();
      const price = Number(row.extracted_price);
      const sellerKey = sellerKeyOf(seller);
      const sellerHost = /(^|\.)google\.[a-z.]+$|(^|\.)googleusercontent\.com$/i.test(host) ? "" : host;
      if (!host || seen.has(sellerKey) || (sellerHost && hosts.has(sellerHost)) || !seller || !Number.isFinite(price) || price <= 0 || !row.title) return [];
      seen.add(sellerKey);
      if (sellerHost) hosts.add(sellerHost);
      return [{ title: str(row.title, 200), seller, url, price: Math.round(price), rating: row.rating != null && Number.isFinite(Number(row.rating)) ? Number(row.rating) : null, reviews: row.reviews != null && Number.isFinite(Number(row.reviews)) ? Number(row.reviews) : null }];
    }).slice(0, 5);
    res.json({ query, fetchedAt: new Date().toISOString(), offers, notice: offers.length ? "Tìm thấy " + offers.length + " nơi bán phù hợp từ khóa. Giá tham khảo, cần kiểm tra quy cách trường học và xác nhận với nơi bán." : "Chưa có kết quả phù hợp từ khóa. Có thể rút gọn tên thiết bị hoặc nhập giá báo giá thủ công." });
  }));
  // Báo giá do người lập chọn. Chỉ lưu liên kết tham khảo, không truy cập URL này.
  function proposalSellerReference(ref, price) {
    if (!ref || typeof ref !== "object" || !Number.isSafeInteger(price) || price <= 0 || ref.price !== price) return {};
    try {
      const url = new URL(ref.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.href.length > 1500) return {};
      const fetchedAt = typeof ref.fetchedAt === "string" && Number.isFinite(Date.parse(ref.fetchedAt)) ? new Date(ref.fetchedAt).toISOString() : "";
      if (!fetchedAt || !str(ref.seller, 100)) return {};
      return { sellerReference: { seller: str(ref.seller, 100), title: str(ref.title, 200), url: url.href, price, fetchedAt } };
    } catch { return {}; }
  }
  app.post("/api/proposals", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!canBorrow(u)) return res.status(403).json({ error: "Vai trò hiện tại không gửi đề xuất mua sắm" });
    const rows = Array.isArray(req.body?.items) ? req.body.items : [];
    const scoped = !u.isAdmin && u.subjects?.length > 0;
    if (scoped) {
      const allowed = new Set(["dung-chung", ...u.subjects]);
      for (const row of rows) {
        const eq = getEquipment(row?.equipmentId);
        if (!allowed.has(row?.subjectId ?? eq?.subjectId) || (eq && !allowed.has(eq.subjectId)))
          return res.status(403).json({ error: "Chỉ được đề xuất thiết bị dùng chung hoặc thuộc môn được phân công." });
        if (row.equipmentId && (!eq || (row.subjectId != null && eq.subjectId !== row.subjectId)))
          return res.status(400).json({ error: "Mã thiết bị không khớp môn học." });
      }
    }
    const items = rows.slice(0, 30).map((it) => ({
      name: str(it?.name, 150), subjectId: SUBJECTS.some((s) => s.id === it?.subjectId) ? it.subjectId : (scoped ? getEquipment(it?.equipmentId)?.subjectId : ""),
      equipmentId: getEquipment(it?.equipmentId) ? it.equipmentId : null,
      quantity: int(it?.quantity, 1, 10000), estPrice: int(it?.estPrice ?? 0, 0, 1_000_000_000) ?? 0, reason: str(it?.reason, 300),
      ...proposalSellerReference(it?.sellerReference, it?.estPrice),
    })).filter((it) => it.name);
    if (!items.length || items.some((it) => !it.quantity)) return res.status(400).json({ error: "Cần ít nhất một thiết bị, số lượng từ 1 trở lên" });
    const doc = { id: newId(), status: "Chờ duyệt", items, total: items.reduce((a, it) => a + it.quantity * it.estPrice, 0), purpose: str(req.body?.purpose, 300),
      userId: u.id, userName: u.name, createdAt: new Date().toISOString() };
    await propCol().insert(doc);
    await notifications.createNotification({ event: "procurement.request", recipientGroups: [...new Set(items.map(it => SUBJECTS.find(s => s.id === it.subjectId)?.group).filter(Boolean))], type: "system", title: "Đề xuất mua sắm mới", message: `${u.name} đề xuất ${items.length} thiết bị (dự kiến ${doc.total.toLocaleString("vi-VN")} đ)`, userId: u.id, userName: u.name });
    res.status(201).json(doc);
  }));

  app.get("/api/proposals/suggest", requireAdmin, wrap(async (req, res) => {
    const inv = await equipmentCol().all();
    const byId = new Map(inv.map((e) => [e.id, e]));
    const validSubj = new Set(SUBJECTS.map((s) => s.id));
    const mapMon = (mon) => {
      const m = String(mon || "").trim().replace(/\s+/g, " ").toLowerCase();
      if (m === "toán") return "toan-hoc";
      if (m === "ngữ văn" || m === "giáo dục công dân") return "ngu-van-gdcd";
      if (m === "ngoại ngữ" || m === "tiếng anh") return "tieng-anh";
      if (m === "lịch sử và địa lí") return "lich-su-dia-li";
      if (m === "công nghệ") return "cong-nghe";
      if (m === "giáo dục thể chất") return "gdtc";
      if (m === "tin học") return "tin-hoc";
      if (m === "âm nhạc") return "am-nhac";
      if (m === "mĩ thuật" || m === "mỹ thuật") return "mi-thuat";
      return "";
    };
    const raw = [];
    // Bổ sung hóa chất và vật tư dưới mức tối thiểu, đã trừ lượng được duyệt mua.
    const shortage = analyzeShortages({ proposals: await propCol().all() });
    for (const row of shortage.items) {
      const eq = byId.get(row.id);
      if (!eq || !["Hóa chất", "Vật tư tiêu hao"].includes(eq.kind) || row.netShortage <= 0) continue;
      raw.push({ source: "Hóa chất/vật tư thiếu", mon: "", name: eq.name,
        subjectId: validSubj.has(eq.subjectId) ? eq.subjectId : "", equipmentId: eq.id,
        quantity: Math.ceil(row.netShortage), estPrice: Number(eq.unitPrice) || 0,
        reason: `Tồn sử dụng ${row.qtyGood}, mức cần ${row.targetStock}, đã duyệt mua ${row.orderedQty || 0}` });
    }
    // 1 & 2. TT38 Thiếu / Chưa có
    const mlItems = await db.collection("minlist").all();
    const mlSet = (await db.collection("settings").get("school")) || {};
    for (const row of compare(mlItems, mlSet, inv)) {
      if (row.status !== "Thiếu" && row.status !== "Chưa có") continue;
      const eqId = row.linkedEquipmentIds?.[0] || null;
      const eq = eqId ? byId.get(eqId) : null;
      const subj = (eq?.subjectId && validSubj.has(eq.subjectId)) ? eq.subjectId
        : (row.siteSubjectId && validSubj.has(row.siteSubjectId)) ? row.siteSubjectId
        : mapMon(row.mon);
      raw.push({
        source: row.status === "Thiếu" ? "TT38 thiếu" : "TT38 chưa có",
        mon: row.mon || "",
        name: row.name,
        subjectId: subj,
        equipmentId: eq ? eq.id : null,
        quantity: Math.max(1, Math.ceil(Number(row.missing) || 1)),
        estPrice: Number(eq?.unitPrice) || 0,
        reason: `TT38 – ${row.mon}: cần ${row.required}, có ${row.have}, thiếu ${row.missing}`,
      });
    }
    // 3. Hỏng chưa sửa
    const inMaint = new Set((await maintCol().all()).filter((m) => m.status === "Đang thực hiện").map((m) => m.equipmentId));
    for (const eq of inv) {
      if ((eq.qtyBroken || 0) > 0 && !inMaint.has(eq.id)) {
        raw.push({
          source: "Hỏng chưa sửa",
          mon: "",
          name: eq.name,
          subjectId: validSubj.has(eq.subjectId) ? eq.subjectId : "",
          equipmentId: eq.id,
          quantity: eq.qtyBroken,
          estPrice: Number(eq.unitPrice) || 0,
          reason: "Thay thế thiết bị hỏng",
        });
      }
    }
    // 4. Kiểm kê thiếu đã xác nhận mất
    const audits = (await auditCol().all()).filter((a) => a.status === "Hoàn tất").sort((a, b) => (b.finishedAt || "").localeCompare(a.finishedAt || ""));
    if (audits.length) {
      const lossMap = new Map((await lossCol().all()).map((l) => [l.id, l]));
      for (const it of audits[0].items || []) {
        if ((it.diff || 0) < 0 && it.lossReportId && lossMap.get(it.lossReportId)?.status === "Đã xác nhận mất") {
          const eq = byId.get(it.equipmentId);
          raw.push({
            source: "Kiểm kê thiếu",
            mon: "",
            name: eq?.name || it.name,
            subjectId: (eq?.subjectId && validSubj.has(eq.subjectId)) ? eq.subjectId : "",
            equipmentId: eq ? eq.id : null,
            quantity: Math.abs(it.diff),
            estPrice: Number(eq?.unitPrice) || 0,
            reason: `Kiểm kê thiếu (${audits[0].title})`,
          });
        }
      }
    }
    // Gộp trùng theo equipmentId (hoặc tên nếu chưa liên kết)
    const merged = new Map();
    for (const r of raw) {
      const k = r.equipmentId ? `id:${r.equipmentId}` : `name:${String(r.name || "").trim().toLowerCase()}`;
      const cur = merged.get(k);
      if (!cur) {
        merged.set(k, { ...r, sources: [r.source], reasons: [r.reason] });
      } else {
        cur.quantity = Math.max(cur.quantity, r.quantity);
        if (!cur.estPrice && r.estPrice) cur.estPrice = r.estPrice;
        if (!cur.subjectId && r.subjectId) cur.subjectId = r.subjectId;
        if (!cur.mon && r.mon) cur.mon = r.mon;
        if (!cur.sources.includes(r.source)) cur.sources.push(r.source);
        if (!cur.reasons.includes(r.reason)) cur.reasons.push(r.reason);
      }
    }
    const order = { "Hỏng chưa sửa": 0, "Kiểm kê thiếu": 1, "TT38 thiếu": 2, "TT38 chưa có": 3 };
    const out = [...merged.values()]
      .map(({ sources, reasons, ...x }) => ({ ...x, source: sources[0], sources, reason: reasons.join("; ").slice(0, 300) }))
      .sort((a, b) => (order[a.source] ?? 9) - (order[b.source] ?? 9));
    res.json(out);
  }));

  app.get("/api/reports/year-end", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isEquipment && !u.isPrincipal && !u.isSysadmin) {
      return res.status(403).json({ error: "Không có quyền xem báo cáo cuối năm" });
    }
    const sy = String(req.query.schoolYear || await activeSchoolYear());
    const y0 = Number(sy.split("-")[0]) || new Date().getFullYear();
    const inSy = (d) => d && d >= `${y0}-09-01` && d <= `${y0 + 1}-08-31`;

    const inv = await equipmentCol().all();
    const lent = await lentOut();
    const eqBySubj = SUBJECTS.map((s) => {
      const list = inv.filter((e) => e.subjectId === s.id);
      return {
        subjectId: s.id,
        name: s.name,
        category: s.category || (s.id === "dung-chung" ? "shared" : "teaching"),
        types: list.length,
        good: list.reduce((a, e) => a + (e.qtyGood || 0), 0),
        broken: list.reduce((a, e) => a + (e.qtyBroken || 0), 0),
        repair: list.reduce((a, e) => a + (e.qtyRepair || 0), 0),
        lent: list.reduce((a, e) => a + (lent.get(e.id) || 0), 0),
        lostConfirmed: list.reduce((a, e) => a + (e.qtyLost || 0), 0),
        lostPending: list.reduce((a, e) => a + (e.qtyLostPending || 0), 0),
        disposed: list.reduce((a, e) => a + (e.qtyDisposed || 0), 0),
        remainingValue: list.reduce((a, e) => a + ((e.qtyGood || 0) + (e.qtyBroken || 0) + (e.qtyRepair || 0)) * (e.unitPrice || 0), 0),
      };
    });
    const eqTotals = eqBySubj.reduce((a, x) => ({
      types: a.types + x.types, good: a.good + x.good, broken: a.broken + x.broken, repair: a.repair + x.repair,
      lent: a.lent + x.lent, lostConfirmed: a.lostConfirmed + x.lostConfirmed, lostPending: a.lostPending + x.lostPending,
      disposed: a.disposed + x.disposed, remainingValue: a.remainingValue + x.remainingValue,
    }), { types: 0, good: 0, broken: 0, repair: 0, lent: 0, lostConfirmed: 0, lostPending: 0, disposed: 0, remainingValue: 0 });

    const audits = (await auditCol().all()).filter((a) => a.status === "Hoàn tất" && inSy(String(a.finishedAt || "").slice(0, 10))).sort((a, b) => (b.finishedAt || "").localeCompare(a.finishedAt || ""));
    const latestAudit = audits.length ? {
      id: audits[0].id,
      title: audits[0].title,
      finishedAt: audits[0].finishedAt,
      scope: SUBJECTS.find((s) => s.id === audits[0].subjectId)?.name || "Toàn trường",
      missing: audits[0].summary?.missing || 0,
      surplus: audits[0].summary?.surplus || 0,
    } : null;

    const mlItems = await db.collection("minlist").all();
    const mlSet = (await db.collection("settings").get("school")) || {};
    const compared = compare(mlItems, mlSet, inv);
    const enough = compared.filter((x) => x.status === "Đủ").length;
    const shortage = compared.filter((x) => x.status === "Thiếu").length;
    const none = compared.filter((x) => x.status === "Chưa có").length;
    const minlist = { enough, shortage, none, other: compared.length - enough - shortage - none, total: compared.length };

    res.json({ schoolYear: sy, equipment: { bySubject: eqBySubj, totals: eqTotals }, latestAudit, minlist });
  }));
  const decideProposal = async (id, approve, note, user) => {
    const p = await propCol().get(id);
    if (!p) return { error: "Không tìm thấy đề xuất", status: 404 };
    if (p.status !== "Chờ duyệt") return { error: "Đề xuất đã được xử lý", status: 409 };
    return { value: await propCol().update(p.id, { status: approve ? "Đã duyệt" : "Từ chối", decisionNote: str(note, 300), decidedBy: user.name, decidedAt: new Date().toISOString() }) };
  };
  app.post("/api/proposals/:id/decide", requireAdmin, wrap(async (req, res) => {
    if (!canConfirm(req.session.user)) return res.status(403).json({ error: "Chỉ Ban giám hiệu được duyệt đề xuất mua sắm" });
    send(res, await decideProposal(req.params.id, !!req.body?.approve, req.body?.note, req.session.user));
  }));
  // Ban giám hiệu bấm nút trong email (không cần đăng nhập)
  // Tổ trưởng cho ý kiến về đề xuất của tổ mình trước khi Ban giám hiệu quyết định (không chặn quy trình)
  app.post("/api/proposals/:id/review", requireAuth, wrap((req, res) => serial(async () => {
    const u = req.session.user;
    if (!u.isHead) return res.status(403).json({ error: "Chỉ tổ trưởng chuyên môn cho ý kiến về đề xuất của tổ" });
    const p = await propCol().get(req.params.id);
    if (!p) return res.status(404).json({ error: "Không tìm thấy đề xuất" });
    if (p.status !== "Chờ duyệt") return res.status(409).json({ error: "Đề xuất đã được xử lý, không cho ý kiến nữa" });
    if (!proposalForGroup(p, u.group)) return res.status(403).json({ error: "Đề xuất này không thuộc môn của tổ thầy/cô" });
    const opinion = ["Đồng ý", "Không đồng ý"].includes(req.body?.opinion) ? req.body.opinion : null;
    if (!opinion) return res.status(400).json({ error: "Chọn Đồng ý hoặc Không đồng ý" });
    const note = str(req.body?.note, 300);
    if (opinion === "Không đồng ý" && !note) return res.status(400).json({ error: "Không đồng ý cần ghi lý do" });
    const reviews = [...(p.headReviews || []).filter((r) => r.group !== u.group), { group: u.group, by: u.name, userId: u.id, opinion, note, at: new Date().toISOString() }];
    res.json(proposalForGroup(await propCol().update(p.id, { headReviews: reviews }), u.group));
  })));
  app.post("/api/proposals/:id/purchased", requireAdmin, wrap(async (req, res) => {
    if (!req.session.user.isEquipment) return res.status(403).json({ error: "Chỉ nhân viên thiết bị được đánh dấu đã mua" });
    const p = await propCol().get(req.params.id);
    if (!p) return res.status(404).json({ error: "Không tìm thấy đề xuất" });
    if (p.status !== "Đã duyệt") return res.status(409).json({ error: "Chỉ đề xuất đã duyệt mới đánh dấu đã mua" });
    res.json(await propCol().update(p.id, { status: "Đã mua", purchaseNote: str(req.body?.note, 300), purchasedBy: req.session.user.name, purchasedAt: new Date().toISOString() }));
  }));
  // Tổ trưởng tổng hợp nhiều đề xuất lẻ của giáo viên cùng tổ thành 1 đề xuất chung của tổ
  app.post("/api/head/proposals/aggregate", requireAuth, wrap((req, res) => serial(async () => {
    const u = req.session.user;
    if (!u.isHead || !u.group) return res.status(403).json({ error: "Chỉ tổ trưởng chuyên môn được tổng hợp đề xuất của tổ" });
    const ids = Array.isArray(req.body?.proposalIds) ? [...new Set(req.body.proposalIds.map((x) => String(x || "")).filter(Boolean))] : [];
    if (ids.length < 2) return res.status(400).json({ error: "Chọn ít nhất 2 đề xuất để tổng hợp" });
    const subjects = new Set(SUBJECTS.filter((s) => s.group === u.group).map((s) => s.id));
    const sources = [];
    for (const id of ids) {
      const p = await propCol().get(id);
      if (!p || p.status !== "Chờ duyệt" || p.aggregatedInto || p.aggregatedByGroup?.[u.group]) {
        return res.status(409).json({ error: "Có đề xuất không ở trạng thái Chờ duyệt hoặc đã được tổ tổng hợp" });
      }
      if (!(p.items || []).some((it) => subjects.has(it.subjectId))) return res.status(403).json({ error: "Có đề xuất không thuộc tổ của thầy/cô" });
      sources.push(p);
    }
    const merged = new Map();
    for (const p of sources) {
      for (const it of (p.items || []).filter((x) => subjects.has(x.subjectId))) {
        const key = it.equipmentId || `${it.subjectId}::${String(it.name).trim().toLowerCase()}`;
        const prev = merged.get(key);
        if (prev) {
          prev.quantity += Number(it.quantity) || 0;
          if (!prev.estPrice && it.estPrice) prev.estPrice = it.estPrice;
          prev.reason = [prev.reason, it.reason].filter(Boolean).join("; ").slice(0, 300);
        } else {
          merged.set(key, { ...it, quantity: Number(it.quantity) || 1 });
        }
      }
    }
    const items = [...merged.values()];
    if (!items.length) return res.status(400).json({ error: "Không có thiết bị hợp lệ để tổng hợp" });
    const now = new Date().toISOString();
    const doc = await propCol().insert({
      id: newId(),
      status: "Chờ duyệt",
      items,
      total: items.reduce((sum, it) => sum + it.quantity * (it.estPrice || 0), 0),
      purpose: str(req.body?.purpose, 300) || `Tổng hợp nhu cầu mua sắm ${u.group} (${sources.length} đề xuất)`,
      group: u.group,
      aggregatedFrom: sources.map((p) => p.id),
      headReviews: [{ group: u.group, by: u.name, userId: u.id, opinion: "Đồng ý", note: `Tổng hợp từ ${sources.length} đề xuất`, at: now }],
      userId: u.id,
      userName: u.name,
      createdAt: now,
    });
    for (const p of sources) {
      const aggregatedByGroup = { ...(p.aggregatedByGroup || {}), [u.group]: doc.id };
      const movedItems = (p.items || []).filter((it) => subjects.has(it.subjectId));
      const remainingItems = (p.items || []).filter((it) => !subjects.has(it.subjectId));
      const aggregatedItems = [...(p.aggregatedItems || []), ...movedItems.map((it) => ({ ...it, aggregatedGroup: u.group, aggregatedInto: doc.id, aggregatedAt: now }))];
      if (!remainingItems.length) {
        await propCol().update(p.id, {
          status: "Đã tổng hợp",
          aggregatedInto: doc.id,
          aggregatedByGroup,
          aggregatedItems,
          updatedAt: now,
        });
      } else {
        await propCol().update(p.id, {
          items: remainingItems,
          total: remainingItems.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.estPrice) || 0), 0),
          aggregatedByGroup,
          aggregatedItems,
          updatedAt: now,
        });
      }
    }
    await notifications.createNotification({ event: "procurement.aggregated",
      type: "system",
      title: "Tổ trưởng tổng hợp đề xuất mua sắm",
      message: `${u.group} đã tổng hợp ${sources.length} đề xuất thành 1 đề xuất mới (${doc.total.toLocaleString("vi-VN")} đ)`,
      userId: u.id,
      userName: u.name,
    }).catch(() => {});
    res.status(201).json(doc);
  })));

  app.get("/api/disposals", requireAdmin, wrap(async (req, res) => res.json(await listDisposals())));
  // Có Ban giám hiệu: nhân viên chỉ lập đề nghị, Ban giám hiệu duyệt mới trừ kho. Chưa có Ban giám hiệu: ghi giảm ngay như trước.
  app.post("/api/disposals", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    send(res, await (principalConfigured() && !u.isPrincipal ? requestDisposal(req.body || {}, u) : createDisposal(req.body || {}, u)), 201);
  }));
  app.post("/api/disposals/:id/decide", requireAdmin, wrap(async (req, res) => {
    if (!canDecide(req.session.user)) return res.status(403).json({ error: "Chỉ Ban giám hiệu được duyệt thanh lý" });
    send(res, await decideDisposal(req.params.id, !!req.body?.approve, req.body?.decisionNo, req.body?.note, req.session.user));
  }));

  app.get("/api/reports", requireAdmin, wrap(async (req, res) => {
    const u = req.session.user;
    if (u.isSysadmin && !u.isEquipment && !u.isPrincipal)
      return res.status(403).json({ error: "Quản trị hệ thống thuần không có quyền xem báo cáo nghiệp vụ" });
    send(res, await buildReport(req.query || {}));
  }));

  // Phiếu mô phỏng chỉ tồn tại trong yêu cầu thử, không đọc hoặc cập nhật kho.
  app.post("/api/cron/reminders/test", wrap(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.get("x-cron-secret") !== secret) {
      return res.status(403).json({ error: "Không có quyền" });
    }
    const { recipient, testId } = req.body || {};
    if (typeof recipient !== "string" || recipient.length > 254 ||
        !/^[a-z0-9][a-z0-9.+_-]*@gmail\.com$/i.test(recipient) ||
        typeof testId !== "string" || !/^TEST-[0-9]{1,24}$/.test(testId)) {
      return res.status(400).json({ error: "Cần một địa chỉ Gmail và mã phiếu thử hợp lệ." });
    }
    const cfg = await db.collection("settings").get("systemConfig");
    if (cfg?.emailEnabled === false) {
      return res.status(409).json({ error: "Hệ thống đang tắt email." });
    }
    const today = todayVN();
    const sample = {
      userEmail: recipient,
      teacherName: "Tài khoản kiểm thử",
      equipment: `[${testId}] Phiếu mẫu - Bộ thước thực hành`,
      className: "Mẫu",
      borrowDate: formatDate(today),
      returnDate: formatDate(new Date(today.getTime() + DAY)),
    };
    if (!await sendReminderEmail(sample, "due")) {
      return res.status(502).json({ error: "SMTP chưa nhận email thử.", testId });
    }
    res.json({ testId, sent: 1 });
  }));

  // Nhắc hạn trả: quản trị viên bấm tay, hoặc dịch vụ hẹn giờ (GitHub Actions) gọi kèm CRON_SECRET
  app.post("/api/cron/reminders", wrap(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    const bySecret = secret && req.get("x-cron-secret") === secret;
    if (!bySecret && !req.session?.user?.isAdmin) return res.status(403).json({ error: "Không có quyền" });
    res.json(await runReminders());
  }));
}
