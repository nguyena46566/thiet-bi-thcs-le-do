/** Dữ liệu cho trang riêng của Ban giám hiệu và tổ trưởng chuyên môn */
import db from "./database.js";
import { SUBJECTS } from "./chatTools.js";
import { listLossReports, listChanges, refreshCache } from "./inventory.js";
import { analyzeShortages, parseDate, todayVN, recordSlots } from "./equipment.js";
import { compare as compareMinlist } from "./minlist.js";

const clean = ({ emailToken, emailTokenExpires, ...x }) => x;

export function proposalForGroup(proposal, group) {
  const subjects = new Set(SUBJECTS.filter(s => group && s.group === group).map(s => s.id));
  const items = (proposal.items || []).filter(item => subjects.has(item.subjectId));
  if (!items.length) return null;
  const { staffCheck, duplicateWarnings: _dup, ...base } = clean(proposal);
  const norm = (v) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  const allItems = proposal.items || [];
  const snapshotInGroup = (snapshot) => {
    if (snapshot.subjectId) return subjects.has(snapshot.subjectId);
    // Legacy snapshots must have an unambiguous match across the whole proposal.
    const matches = snapshot.equipmentId
      ? allItems.filter((it) => it.equipmentId === snapshot.equipmentId)
      : allItems.filter((it) => norm(snapshot.name) && norm(it.name) === norm(snapshot.name));
    return matches.length > 0 && matches.every((it) => subjects.has(it.subjectId));
  };
  const scopedStaffCheck = staffCheck
    ? {
        ...staffCheck,
        stockSnapshot: (staffCheck.stockSnapshot || []).filter(snapshotInGroup),
        duplicateWarnings: [],
      }
    : undefined;
  return {
    ...base,
    ...(scopedStaffCheck ? { staffCheck: scopedStaffCheck } : {}),
    duplicateWarnings: [],
    items,
    total: items.reduce((sum, item) => sum + item.quantity * (item.estPrice || 0), 0),
    headReviews: (proposal.headReviews || []).filter(review => review.group === group),
  };
}

export function registerRolePageRoutes(app, { requireAuth, wrap }) {
  app.get("/api/principal/overview", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isPrincipal) return res.status(403).json({ error: "Trang dành cho Ban giám hiệu" });
    const records = await db.records.findAll();
    const today = todayVN();
    const month = records.filter((r) => { const d = parseDate(r.borrowDate); return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear(); });
    const [lossReports, proposals, plans, disposals, changes, audits, inv, minItems, schoolSettings] = await Promise.all([
      listLossReports(), db.collection("proposals").all(), db.collection("plans").all(),
      db.collection("disposals").all(), listChanges(), db.collection("audits").all(),
      refreshCache(), db.collection("minlist").all(), db.collection("settings").get("school"),
    ]);
    const pendingAudits = audits.filter((a) => a.status === "Hoàn tất" && (!a.approvalStatus || a.approvalStatus === "Chờ duyệt")).map((a) => ({
      id: a.id, title: a.title, subjectId: a.subjectId, finishedAt: a.finishedAt, finishedBy: a.finishedBy, summary: a.summary || null,
    }));
    const pending = {
      losses: lossReports.filter(x => x.status === "Chờ xác nhận").map(clean),
      proposals: proposals.filter(x => x.status === "Chờ duyệt").map(clean),
      plans: plans.filter(x => x.status === "Chờ duyệt"),
      disposals: disposals.filter(x => x.status === "Chờ duyệt"),
      special: records.filter(x => x.needsSpecialApproval && x.status === "Chờ duyệt"),
      audits: pendingAudits,
    };
    const approvalCounts = Object.fromEntries(Object.entries(pending).map(([key, rows]) =>
      [key, key === "special" ? rows.filter(x => x.userId !== u.id).length : rows.length]));
    const assetSummary = inv.reduce((acc, e) => {
      const good = Number(e.qtyGood) || 0, broken = Number(e.qtyBroken) || 0, repair = Number(e.qtyRepair) || 0, lost = Number(e.qtyLost) || 0;
      const price = Number(e.unitPrice) || 0;
      acc.types++;
      acc.good += good;
      acc.broken += broken;
      acc.repair += repair;
      acc.lost += lost;
      acc.totalValue += (good + broken + repair) * price;
      return acc;
    }, { types: 0, good: 0, broken: 0, repair: 0, lost: 0, totalValue: 0 });
    const compared = compareMinlist(minItems, schoolSettings || { teachers: {}, hsPerRoom: 45, classes: { 6: 0, 7: 0, 8: 0, 9: 0 } }, inv);
    const applicable = compared.filter((x) => x.status !== "Không áp dụng");
    const tt38Ok = applicable.filter((x) => x.status === "Đủ").length;
    const tt38Lacking = applicable.filter((x) => x.status === "Thiếu").length;
    const tt38NotHave = applicable.filter((x) => x.status === "Chưa có").length;
    const tt38Summary = {
      total: applicable.length,
      ok: tt38Ok,
      lacking: tt38Lacking,
      notHave: tt38NotHave,
      rate: applicable.length ? Math.round((tt38Ok / applicable.length) * 100) : 0,
    };
    const groupOf = new Map(SUBJECTS.map((s) => [s.id, s.group]));
    const byGroup = [...new Set(SUBJECTS.map((s) => s.group).filter(Boolean))].map((group) => {
      const list = records.filter((r) => r.status !== "Từ chối" && (r.group || groupOf.get(r.subjectId)) === group);
      const teachers = new Set(list.map((r) => r.teacherName || "(không rõ)")).size;
      let practice = 0, late = 0;
      for (const r of list) {
        if ((r.usageType || "Biểu diễn") === "Thực hành") practice += Math.max(1, recordSlots(r).length);
        if (r.returnReport?.lateDays > 0) late++;
      }
      return { group, records: list.length, teachers, practice, late };
    }).sort((a, b) => b.records - a.records || a.group.localeCompare(b.group, "vi"));
    res.json({
      ...pending,
      approvalCounts,
      approvalTotal: Object.values(approvalCounts).reduce((sum, count) => sum + count, 0),
      assetSummary,
      tt38Summary,
      byGroup,
      // Giám sát: các lần sửa tay làm GIẢM số lượng trong 30 ngày qua (nơi dễ che giấu thất thoát)
      directEdits: changes.filter((c) => c.kind === "Sửa trực tiếp" && Object.values(c.diff || {}).some((v) => v < 0) && c.createdAt >= new Date(Date.now() - 30 * 864e5).toISOString()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20),
      stats: {
        monthRecords: month.filter((r) => ["Mượn", "Trả"].includes(r.status)).length,
        borrowing: records.filter((r) => r.status === "Mượn").length,
        overdue: records.filter((r) => r.status === "Mượn" && parseDate(r.returnDate) < today).length,
        pending: records.filter((r) => r.status === "Chờ duyệt").length,
      },
    });
  }));

  // Trang riêng của nhân viên thiết bị: việc cần làm hôm nay
  app.get("/api/staff/overview", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!(u.isEquipment || (u.isAdmin && !u.roles))) return res.status(403).json({ error: "Trang dành cho nhân viên thiết bị" });
    const today = todayVN(), soon = new Date(today.getTime() + 30 * 864e5);
    const records = await db.records.findAll();
    const strip = ({ userId, userEmail, ...x }) => x;
    const due = (r) => parseDate(r.returnDate);
    const inv = await refreshCache();
    const exp = (e) => (e.expiry ? parseDate(e.expiry) : null);
    const audits = await db.collection("audits").all(), maint = await db.collection("maintenance").all();
    const light = (r) => ({ id: r.id, code: r.code || "", teacherName: r.teacherName, className: r.className, subjectName: r.subjectName, equipment: r.equipment, borrowDate: r.borrowDate, returnDate: r.returnDate, period: r.period, periods: r.periods, status: r.status, needsSpecialApproval: !!r.needsSpecialApproval, extensionRequest: r.extensionRequest || null, earlyReturn: r.earlyReturn || null });
    const allPending = records.filter((r) => r.status === "Chờ duyệt");
    const consumeReqs = await db.collection("consumerequests").all();
    res.json({
      today: today.toISOString().slice(0, 10),
      pendingTotal: allPending.length,
      pendingStale: allPending.filter((r) => { const bd = parseDate(r.borrowDate); return !!bd && bd < today; }).length,
      pending: allPending.sort((a, b) => (parseDate(a.borrowDate) - parseDate(b.borrowDate))).slice(0, 15).map((r) => light(strip(r))),
      toPrepare: records.filter((r) => r.status === "Đã duyệt").map((r) => light(strip(r))),
      readyToHandover: records.filter((r) => r.status === "Sẵn sàng").map((r) => light(strip(r))),
      dueToday: records.filter((r) => r.status === "Mượn" && ((due(r) && due(r).getTime() === today.getTime()) || !!r.earlyReturn?.requestedAt)).map((r) => light(strip(r))),
      overdue: records.filter((r) => r.status === "Mượn" && due(r) && due(r) < today).map((r) => light(strip(r))),
      extensionRequests: records.filter((r) => r.status === "Mượn" && r.extensionRequest?.status === "Chờ duyệt").map((r) => light(strip(r))),
      earlyReturns: records.filter((r) => r.status === "Mượn" && !!r.earlyReturn?.requestedAt).map((r) => light(strip(r))),
      consumeRequestsWaiting: consumeReqs.filter((c) => c.status === "Chờ xử lý").length,
      issues: (await db.collection("issues").all()).filter((i) => i.status === "Chờ xử lý"),
      lossesWaiting: (await listLossReports()).filter((x) => x.status === "Chờ xác nhận").map(clean),
      disposalsWaiting: (await db.collection("disposals").all()).filter((d) => d.status === "Chờ duyệt"),
      toBuy: (await db.collection("proposals").all()).filter((p) => p.status === "Đã duyệt").map(clean),
      alerts: {
        expired: inv.filter((e) => e.kind === "Hóa chất" && exp(e) && exp(e) < today).length,
        expiringSoon: inv.filter((e) => e.kind === "Hóa chất" && exp(e) && exp(e) >= today && exp(e) <= soon).length,
        lowStock: inv.filter((e) => e.minStock > 0 && e.qtyGood < e.minStock).length,
      },
      auditsRunning: audits.filter((a) => a.status === "Đang kiểm kê").length,
      maintenanceRunning: maint.filter((m) => m.status === "Đang thực hiện").length,
      stats: { types: inv.length, good: inv.reduce((a, e) => a + (e.qtyGood || 0), 0), broken: inv.reduce((a, e) => a + (e.qtyBroken || 0), 0), repair: inv.reduce((a, e) => a + (e.qtyRepair || 0), 0), noPrice: inv.filter((e) => !e.unitPrice).length },
    });
  }));

  app.get("/api/head/overview", requireAuth, wrap(async (req, res) => {
    const u = req.session.user;
    if (!u.isHead) return res.status(403).json({ error: "Trang dành cho tổ trưởng chuyên môn" });
    const group = u.group;
    const subjects = SUBJECTS.filter((s) => group && s.group === group);
    const ids = new Set(subjects.map((s) => s.id));
    const records = (await db.records.findAll()).filter((r) => ids.has(r.subjectId)).map(({ userId, userEmail, ...r }) => r);
    const allProposals = await db.collection("proposals").all();
    const proposals = allProposals.map(p => proposalForGroup(p, group)).filter(Boolean);
    const [allPlans, allAudits, allMaint] = await Promise.all([
      db.collection("plans").all(),
      db.collection("audits").all(),
      db.collection("maintenance").all(),
      refreshCache(),
    ]);
    const plans = allPlans.filter((p) => p.scope === "group" && p.group === group).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const latestPlan = plans.find((p) => p.status === "Đã duyệt") || plans[0] || null;
    const practiceProgress = subjects.map((s) => {
      const actual = records
        .filter((r) => r.subjectId === s.id && r.status !== "Từ chối" && (r.usageType || "Biểu diễn") === "Thực hành")
        .reduce((sum, r) => sum + Math.max(1, recordSlots(r).length), 0);
      const target = Number(latestPlan?.practiceTargets?.[s.id]) || 0;
      return { subjectId: s.id, subjectName: s.name, actual, target };
    });
    const audits = allAudits
      .filter((a) => a.status === "Hoàn tất")
      .map((a) => {
        const items = (a.items || []).filter((it) => ids.has(it.subjectId));
        return {
          id: a.id, title: a.title, finishedAt: a.finishedAt, approvalStatus: a.approvalStatus || "Chờ duyệt",
          itemCount: items.length,
          discrepancies: items.filter((it) => it.diff).length,
          missing: items.filter((it) => it.diff < 0).reduce((s, it) => s + Math.abs(it.diff), 0),
        };
      })
      .filter((a) => a.itemCount > 0)
      .sort((a, b) => String(b.finishedAt || "").localeCompare(String(a.finishedAt || "")));
    const maintenanceRequests = allMaint
      .filter((m) => ids.has(m.subjectId))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const shortages = analyzeShortages({ proposals: allProposals }).items.filter(item => ids.has(item.subjectId));
    res.json({ group, subjects, records, proposals, shortages, plans, practiceProgress, audits, maintenanceRequests });
  }));
}
