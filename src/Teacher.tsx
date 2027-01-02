// Trang dành cho thầy cô, làm theo cách của MISA EMIS Thiết bị:
// vào là thấy lịch tuần của mình; một phiếu đăng ký duy nhất (tiết, môn, lớp, tiết PPCT, mục đích);
// chọn thiết bị bằng tìm kiếm / lọc môn với nút + −; mượn theo tiết hoặc dài hạn; nhân bản phiếu; hủy khi chưa duyệt
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { fetchSchoolConfig, fetchMyRecords, createRecord, updateRecord, deleteRecord, confirmReceipt, requestExtension, reportEarlyReturn, submitRecordFeedback, reportIssue, fetchAvailable, fetchRoomsAvailability, fetchLessons, cloneWeekRecords, fold, type IssueKind, type BorrowRecord, type AvailableItem, type Room, type BorrowItem, type BorrowDraft, type LessonPlan, type CloneWeekResult } from "@/api"
import { useAuth } from "./AuthContext"
import { SUBJECTS, TEACHING_SUBJECTS, SHARED_SUBJECT } from "./subjects"
import { DashboardGrid, StatCard } from "@/Dashboard"
import { EqImg } from "@/EqImage"

const card = "bg-white rounded-lg border border-slate-200"
const field = "w-full border border-slate-300 rounded-md px-4 py-3 text-sm focus:outline-none focus:border-[#14264b] focus:ring-1 focus:ring-[#14264b] bg-white"
const label = "block text-sm font-medium text-[#555b66] mb-1.5"
const btnPrimary = "px-4 py-2 rounded-md bg-[#14264b] hover:bg-[#132954] text-white text-sm font-medium disabled:opacity-50"
const btnGhost = "px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium disabled:opacity-50"
const MORNING = ["S1", "S2", "S3", "S4", "S5"], AFTERNOON = ["C1", "C2", "C3", "C4", "C5"], ALL_SLOTS = [...MORNING, ...AFTERNOON]
const SLOT_START: Record<string, string> = {
  S1: "07:00", S2: "07:50", S3: "08:55", S4: "09:45", S5: "10:35",
  C1: "13:30", C2: "14:20", C3: "15:15", C4: "16:05", C5: "16:55",
}
const hoursUntilBorrow = (isoDate: string, periods: string[], now = new Date()) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null
  const ordered = ALL_SLOTS.filter((s) => periods.includes(s))
  const start = new Date(`${isoDate}T${SLOT_START[ordered[0]] || "07:00"}:00+07:00`)
  return (start.getTime() - now.getTime()) / 3_600_000
}
const BORROW_SLOT_KEY = "borrow-preset-slot"
const WD = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"]
const iso = (d: Date) => d.toLocaleDateString("sv-SE")
const atStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const fromIso = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d) }
const fromVn = (s: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || ""); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null }
const toVn = (s: string) => { const [y, m, d] = s.split("-"); return `${d}/${m}/${y}` }
const ddmm = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`
const mondayOf = (d: Date) => { const x = atStart(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }
const slotText = (slots: string[] = []) => {
  if (slots.length === 10) return "Cả ngày"
  const part = (k: string, n: string) => { const s = slots.filter((x) => x[0] === k).map((x) => x.slice(1)); return s.length ? `${n} tiết ${s.join(", ")}` : "" }
  return [part("S", "Sáng"), part("C", "Chiều")].filter(Boolean).join(" · ")
}
/** Ngày gợi ý đầu tiên đăng ký được (đăng ký trước tối thiểu 24 giờ): ngày kia, bỏ qua Chủ nhật */
const firstBookable = () => { let d = addDays(atStart(new Date()), 2); if (d.getDay() === 0) d = addDays(d, 1); return d }
/** Nhãn trạng thái dễ hiểu cho thầy cô */
function statusOf(r: BorrowRecord) {
  const due = fromVn(r.returnDate)
  if (r.status === "Mượn" && due && due < atStart(new Date())) return ["Quá hạn trả", "bg-red-50 text-red-700 ring-red-200"]
  return ({ "Chờ duyệt": ["Chờ duyệt", "bg-amber-50 text-amber-800 ring-amber-200"], "Đã duyệt": ["Đã duyệt", "bg-indigo-50 text-indigo-800 ring-indigo-200"], "Sẵn sàng": ["Sẵn sàng nhận", "bg-teal-50 text-teal-800 ring-teal-200"], "Mượn": ["Đã mượn", "bg-blue-50 text-blue-700 ring-blue-200"], "Trả": ["Đã trả", "bg-emerald-50 text-emerald-700 ring-emerald-200"], "Từ chối": ["Bị từ chối", "bg-gray-100 text-gray-600 ring-gray-200"] } as Record<string, string[]>)[r.status] || [r.status, "bg-gray-100 text-gray-600 ring-gray-200"]
}
const covers = (r: BorrowRecord, d: Date) => { const a = fromVn(r.borrowDate), b = fromVn(r.returnDate) || a; return !!a && !!b && a <= d && d <= b }

// Hành động theo trạng thái phiếu cho Giáo viên (dùng chung ở Lịch của tôi & Phiếu của tôi)
export function TeacherRecordActions({ r, onChanged, onEdit, onCancel }: {
  r: BorrowRecord
  onChanged: (msg: string) => void
  onEdit?: (r: BorrowRecord) => void
  onCancel?: (r: BorrowRecord) => void
}) {
  const [modal, setModal] = useState<null | "extend" | "early" | "feedback" | "issue">(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [extDate, setExtDate] = useState(() => {
    const d = fromVn(r.returnDate) || new Date()
    return iso(addDays(d, 2))
  })
  const [extReason, setExtReason] = useState("")
  const [earlyNote, setEarlyNote] = useState("")
  const [fbCond, setFbCond] = useState<"Tốt" | "Cần kiểm tra" | "Hỏng nhẹ">("Tốt")
  const [fbNote, setFbNote] = useState("")
  const [issueEqId, setIssueEqId] = useState(() => r.items?.[0]?.equipmentId || "")
  const [issueQty, setIssueQty] = useState(1)
  const [issueNote, setIssueNote] = useState("")
  const [issueKind, setIssueKind] = useState<IssueKind>("Hỏng")

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true); setErr("")
    try { await fn(); setModal(null); onChanged(okMsg) }
    catch (e) { setErr(e instanceof Error ? e.message : "Có lỗi xảy ra") }
    finally { setBusy(false) }
  }

  const smBtn = "min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors"
  return (
    <>
      {r.status === "Chờ duyệt" && onEdit && (
        <button type="button" onClick={() => onEdit(r)} className={`${smBtn} border-[#14264b]/30 text-[#14264b] hover:bg-[#14264b]/5`}>Chỉnh sửa</button>
      )}
      {r.status === "Chờ duyệt" && onCancel && (
        <button type="button" onClick={() => onCancel(r)} className={`${smBtn} border-[#e5e2da] text-gray-700 hover:border-red-300 hover:text-red-700`}>Hủy</button>
      )}
      {r.status === "Sẵn sàng" && (
        <button type="button" disabled={busy} onClick={() => run(() => confirmReceipt(r.id), "Đã xác nhận nhận thiết bị")} className={`${smBtn} bg-teal-700 border-teal-700 text-white hover:bg-teal-800`}>
          Xác nhận đã nhận TB
        </button>
      )}
      {r.status === "Mượn" && r.extensionRequest?.status !== "Chờ duyệt" && (
        <button type="button" onClick={() => { setErr(""); setModal("extend") }} className={`${smBtn} border-blue-200 text-blue-800 bg-blue-50/60 hover:bg-blue-100`}>
          Xin gia hạn
        </button>
      )}
      {r.status === "Mượn" && !r.earlyReturn?.requestedAt && (
        <button type="button" onClick={() => { setErr(""); setModal("early") }} className={`${smBtn} border-emerald-200 text-emerald-800 bg-emerald-50/60 hover:bg-emerald-100`}>
          Báo trả sớm
        </button>
      )}
      {r.status === "Mượn" && (r.items?.length || 0) > 0 && (
        <button type="button" onClick={() => { setErr(""); setIssueEqId(r.items?.[0]?.equipmentId || ""); setIssueQty(1); setIssueNote(""); setIssueKind("Hỏng"); setModal("issue") }} className={`${smBtn} border-rose-200 text-rose-700 bg-rose-50/60 hover:bg-rose-100`}>
          Báo hỏng / mất / thiếu phụ kiện
        </button>
      )}
      {r.status === "Trả" && !r.postUseFeedback && (
        <button type="button" onClick={() => { setErr(""); setFbCond("Tốt"); setFbNote(""); setModal("feedback") }} className={`${smBtn} border-amber-300 text-amber-900 bg-amber-50 hover:bg-amber-100`}>
          Đánh giá thiết bị
        </button>
      )}
      {r.postUseFeedback && (
        <span className="px-2 py-1 rounded text-xs font-medium bg-slate-100 text-slate-700" title={r.postUseFeedback.note || ""}>
          Đánh giá: {r.postUseFeedback.condition}
        </span>
      )}
      {r.extensionRequest?.status === "Chờ duyệt" && (
        <span className="px-2 py-1 rounded text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200">
          Chờ duyệt gia hạn → {r.extensionRequest.newReturnDate}
        </span>
      )}
      {r.earlyReturn?.requestedAt && r.status === "Mượn" && (
        <span className="px-2 py-1 rounded text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
          Đã báo trả sớm
        </span>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-lg border border-[#e5e2da] shadow-xl max-w-md w-full p-5 space-y-3">
            {modal === "extend" && (
              <>
                <h3 className="font-bold text-gray-900">Yêu cầu gia hạn mượn thiết bị</h3>
                <p className="text-xs text-gray-600">{r.equipment} · hạn hiện tại: <strong>{r.returnDate}</strong></p>
                {err && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{err}</div>}
                <div>
                  <label className={label} htmlFor={`ext-d-${r.id}`}>Ngày trả mới</label>
                  <input id={`ext-d-${r.id}`} type="date" className={field} value={extDate} onChange={(e) => setExtDate(e.target.value)} />
                </div>
                <div>
                  <label className={label} htmlFor={`ext-r-${r.id}`}>Lý do gia hạn</label>
                  <textarea id={`ext-r-${r.id}`} rows={2} className={field} placeholder="VD: Lớp đổi lịch tiết thực hành sang thứ Sáu…" value={extReason} onChange={(e) => setExtReason(e.target.value)} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className={btnGhost}>Đóng</button>
                  <button type="button" disabled={busy} onClick={() => run(() => requestExtension(r.id, toVn(extDate), extReason.trim()), "Đã gửi yêu cầu gia hạn cho phòng thiết bị")} className={btnPrimary}>Gửi yêu cầu</button>
                </div>
              </>
            )}
            {modal === "early" && (
              <>
                <h3 className="font-bold text-gray-900">Báo trả thiết bị sớm</h3>
                <p className="text-xs text-gray-600">{r.equipment} · Nhân viên thiết bị sẽ nhận được thông báo để tiếp nhận trả sớm.</p>
                {err && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{err}</div>}
                <div>
                  <label className={label} htmlFor={`early-n-${r.id}`}>Ghi chú thời gian mang trả (không bắt buộc)</label>
                  <input id={`early-n-${r.id}`} className={field} placeholder="VD: Mang trả cuối tiết 4 sáng nay" value={earlyNote} onChange={(e) => setEarlyNote(e.target.value)} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className={btnGhost}>Đóng</button>
                  <button type="button" disabled={busy} onClick={() => run(() => reportEarlyReturn(r.id, earlyNote.trim()), "Đã báo trả sớm cho phòng thiết bị")} className={btnPrimary}>Xác nhận báo trả sớm</button>
                </div>
              </>
            )}
            {modal === "feedback" && (
              <>
                <h3 className="font-bold text-gray-900">Đánh giá tình trạng thiết bị sau sử dụng</h3>
                <p className="text-xs text-gray-600">{r.equipment}</p>
                {err && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{err}</div>}
                <div className="grid grid-cols-3 gap-2">
                  {(["Tốt", "Cần kiểm tra", "Hỏng nhẹ"] as const).map((c) => (
                    <button key={c} type="button" onClick={() => setFbCond(c)} className={`py-2 px-2 rounded-md text-xs font-semibold border ${fbCond === c ? "bg-[#14264b] text-white border-[#14264b]" : "bg-white border-slate-300 text-slate-700"}`}>{c}</button>
                  ))}
                </div>
                <div>
                  <label className={label} htmlFor={`fb-n-${r.id}`}>Nhận xét {fbCond !== "Tốt" ? "(bắt buộc)" : "(không bắt buộc)"}</label>
                  <textarea id={`fb-n-${r.id}`} rows={2} className={field} placeholder="Mô tả tình trạng hoặc phụ kiện cần lưu ý…" value={fbNote} onChange={(e) => setFbNote(e.target.value)} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className={btnGhost}>Đóng</button>
                  <button type="button" disabled={busy} onClick={() => run(() => submitRecordFeedback(r.id, fbCond, fbNote.trim()), "Đã gửi đánh giá tình trạng thiết bị")} className={btnPrimary}>Gửi đánh giá</button>
                </div>
              </>
            )}
            {modal === "issue" && (
              <>
                <h3 className="font-bold text-gray-900">Báo sự cố thiết bị</h3>
                <label className={label}>Loại sự cố
                  <select className={field} value={issueKind} onChange={(e) => setIssueKind(e.target.value as IssueKind)}>
                    <option>Hỏng</option><option>Mất</option><option>Thiếu phụ kiện</option>
                  </select>
                </label>
                <p className="text-xs text-gray-600">Thông tin sẽ gửi ngay cho nhân viên thiết bị kiểm tra.</p>
                {err && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">{err}</div>}
                <div>
                  <label className={label} htmlFor={`iss-eq-${r.id}`}>Thiết bị</label>
                  <select id={`iss-eq-${r.id}`} className={field} value={issueEqId} onChange={(e) => setIssueEqId(e.target.value)}>
                    {(r.items || []).map((it) => <option key={it.equipmentId} value={it.equipmentId}>{it.equipmentId} (mượn {it.quantity})</option>)}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={`iss-q-${r.id}`}>Số lượng gặp sự cố</label>
                  <input id={`iss-q-${r.id}`} type="number" min={1} max={100} className={field} value={issueQty} onChange={(e) => setIssueQty(Math.max(1, Number(e.target.value) || 1))} />
                </div>
                <div>
                  <label className={label} htmlFor={`iss-n-${r.id}`}>Mô tả sự cố</label>
                  <textarea id={`iss-n-${r.id}`} rows={2} className={field} placeholder="VD: Vỡ ống nghiệm / thiếu dây dẫn…" value={issueNote} onChange={(e) => setIssueNote(e.target.value)} />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setModal(null)} className={btnGhost}>Đóng</button>
                  <button type="button" disabled={busy} onClick={() => run(() => reportIssue(issueEqId, issueQty, issueNote.trim(), { recordId: r.id, kind: issueKind }), "Đã gửi báo sự cố cho phòng thiết bị")} className={btnPrimary}>Gửi báo sự cố</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}

// LỊCH MƯỢN CỦA TÔI (trang đầu của thầy cô)
export const cancelNotificationWarning = "Đã hủy phiếu, nhưng chưa gửi được thông báo cho nhân viên thiết bị."

export function TeacherHome({ go, onBorrow, onDraft, refreshKey = 0 }: { refreshKey?: number; go: (p: string) => void; onBorrow: (o: { date?: string; clone?: BorrowRecord; edit?: BorrowRecord; subjectId?: string }) => void; onDraft?: (d: BorrowDraft) => void }) {
  const { user } = useAuth()
  const [list, setList] = useState<BorrowRecord[] | null>(null)
  const [subjectLessons, setLessons] = useState<LessonPlan[]>([])
  const [lessonsLoading, setLessonsLoading] = useState(true)
  const [lessonsError, setLessonsError] = useState("")
  const [lessonRetry, setLessonRetry] = useState(0)
  const scopedTeaching = (!user?.isAdmin && user?.subjects?.length)
    ? TEACHING_SUBJECTS.filter((s) => user.subjects!.includes(s.id))
    : TEACHING_SUBJECTS
  const availableSubjects = scopedTeaching.length ? scopedTeaching : TEACHING_SUBJECTS
  const [mainSubject, setMainSubject] = useState(() => {
    try {
      const saved = localStorage.getItem(`teacher-main-subject:${user?.id || ""}`)
      if (saved && availableSubjects.some((s) => s.id === saved)) return saved
    } catch { /* ignore */ }
    return availableSubjects[0].id
  })
  useEffect(() => {
    if (!availableSubjects.some((s) => s.id === mainSubject)) setMainSubject(availableSubjects[0].id)
  }, [availableSubjects, mainSubject])
  const [gradeFilter, setGradeFilter] = useState<number>(0)
  // Mỗi môn chỉ tải một lần khi chọn. Bài liên khối dùng lớp đang xem khi tạo phiếu.
  const lessons = gradeFilter
    ? subjectLessons.filter(l => (l.grades?.length ? l.grades : [l.grade]).includes(gradeFilter))
        .map(l => ({ ...l, grade: gradeFilter }))
    : subjectLessons
  const initialDay = () => { const t = atStart(new Date()); return t.getDay() === 0 ? addDays(t, 1) : t }
  const [day, setDay] = useState(initialDay)
  const [week, setWeek] = useState(() => mondayOf(initialDay()))
  const [msg, setMsg] = useState("")
  const [cloneOpen, setCloneOpen] = useState(false)
  const [cloneOffset, setCloneOffset] = useState(1)
  const [cloneSkip, setCloneSkip] = useState<string[]>([])
  const [cloneRes, setCloneRes] = useState<{ key: string; data: CloneWeekResult } | null>(null)
  const [cloneBusy, setCloneBusy] = useState(false)
  const [cloneErr, setCloneErr] = useState("")
  const cloneReqId = useRef(0)
  const cloneKeyOf = (fromW: Date, offsetWeeks: number, skipIds: string[]) =>
    `${toVn(iso(fromW))}|${toVn(iso(addDays(fromW, offsetWeeks * 7)))}|${[...skipIds].sort().join(",")}`
  const currentCloneKey = cloneKeyOf(week, cloneOffset, cloneSkip)
  const load = useCallback(() => { fetchMyRecords().then(setList).catch(() => setList([])) }, [])
  useEffect(() => { load() }, [load, refreshKey])
  const previewClone = useCallback(async (fromW: Date, offsetWeeks: number, skipIds: string[]) => {
    const reqId = ++cloneReqId.current
    const key = cloneKeyOf(fromW, offsetWeeks, skipIds)
    setCloneRes(null)
    setCloneBusy(true); setCloneErr("")
    try {
      const res = await cloneWeekRecords({
        fromWeekStart: toVn(iso(fromW)),
        toWeekStart: toVn(iso(addDays(fromW, offsetWeeks * 7))),
        dryRun: true,
        skipIds,
      })
      if (cloneReqId.current === reqId) setCloneRes({ key, data: res })
    } catch (e) {
      if (cloneReqId.current === reqId) {
        setCloneRes(null)
        setCloneErr(e instanceof Error ? e.message : "Không kiểm tra được lịch tuần")
      }
    }
    finally { if (cloneReqId.current === reqId) setCloneBusy(false) }
  }, [])
  useEffect(() => {
    if (!cloneOpen) return
    previewClone(week, cloneOffset, cloneSkip)
  }, [cloneOpen, week, cloneOffset, cloneSkip, previewClone])
  useEffect(() => {
    if (!cloneOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !cloneBusy) setCloneOpen(false) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [cloneOpen, cloneBusy])
  const validCloneData = cloneRes && cloneRes.key === currentCloneKey ? cloneRes.data : null
  const confirmClone = async () => {
    if (!validCloneData || cloneErr) return
    setCloneBusy(true); setCloneErr("")
    try {
      const toW = addDays(week, cloneOffset * 7)
      const res = await cloneWeekRecords({
        fromWeekStart: toVn(iso(week)),
        toWeekStart: toVn(iso(toW)),
        dryRun: false,
        skipIds: cloneSkip,
      })
      load()
      if (res.ready.length > 0 && res.conflicts.length === 0) {
        setCloneOpen(false)
        setMsg(`Đã sao chép ${res.ready.length} phiếu sang tuần ${ddmm(toW)} – ${ddmm(addDays(toW, 5))}.`)
      } else {
        setCloneRes({ key: currentCloneKey, data: res })
        if (res.ready.length > 0) setMsg(`Đã tạo ${res.ready.length} phiếu; còn ${res.conflicts.length} phiếu xung đột.`)
      }
    } catch (e) { setCloneErr(e instanceof Error ? e.message : "Không sao chép được lịch tuần") }
    finally { setCloneBusy(false) }
  }
  useEffect(() => {
    let cancelled = false
    setLessonsLoading(true)
    setLessonsError("")
    fetchLessons({ subjectId: mainSubject })
      .then((rows) => { if (!cancelled) { setLessons(rows); setLessonsLoading(false) } })
      .catch((e) => { if (!cancelled) { setLessons([]); setLessonsError(e instanceof Error ? e.message : "Không tải được danh sách giáo án"); setLessonsLoading(false) } })
    return () => { cancelled = true }
  }, [mainSubject, lessonRetry])
  const pickSubject = (sid: string) => {
    setMainSubject(sid)
    try { localStorage.setItem(`teacher-main-subject:${user?.id || ""}`, sid) } catch { /* bỏ qua */ }
  }
  const openLessonAI = (lesson: LessonPlan) => {
    const subName = SUBJECTS.find((s) => s.id === mainSubject)?.name || mainSubject
    const prompt = `Tôi dạy môn ${subName} lớp ${lesson.grade}, bài "${lesson.title}". Bài này chưa có thiết bị liên kết trong kho. Gợi ý dụng cụ thay thế và cách tổ chức tiết học.`
    window.dispatchEvent(new CustomEvent("open-chat-widget", { detail: prompt }))
  }
  const startBorrow = (opts: { date?: string; clone?: BorrowRecord; edit?: BorrowRecord; subjectId?: string }, slot?: string) => {
    try {
      if (slot) sessionStorage.setItem(BORROW_SLOT_KEY, JSON.stringify({ date: opts.date, slot }))
      else sessionStorage.removeItem(BORROW_SLOT_KEY)
    } catch { /* bỏ qua */ }
    onBorrow(opts)
  }
  const borrowFromLesson = (lesson: LessonPlan) => {
    const subName = SUBJECTS.find((s) => s.id === lesson.subjectId)?.name || lesson.subjectId
    const nextDay = toVn(iso(firstBookable()))
    if (onDraft) {
      const draft = {
        subjectId: lesson.subjectId,
        subjectName: subName,
        teacherName: user?.name || "",
        className: "",
        equipment: lesson.equipment.map((e) => e.name).join(", "),
        items: lesson.equipment.map((e) => ({ equipmentId: e.id, name: e.name, quantity: 1 })),
        borrowDate: nextDay,
        returnDate: nextDay,
        period: "",
        periods: ["S1"],
        periodPPCT: "",
        lessonName: lesson.title,
        notes: "",
        missing: [],
      } as BorrowDraft & { lessonName?: string }
      onDraft(draft)
    } else {
      startBorrow({ subjectId: lesson.subjectId })
    }
  }
  const days = Array.from({ length: 6 }, (_, i) => addDays(week, i))
  const mine = list || []
  const ofDay = mine.filter((r) => covers(r, day)).sort((a, b) => (a.periods?.[0] || "").localeCompare(b.periods?.[0] || ""))
  const overdue = mine.filter((r) => statusOf(r)[0] === "Quá hạn trả")
  const pending = mine.filter((r) => r.status === "Chờ duyệt").length
  const borrowingCount = mine.filter((r) => r.status === "Mượn").length
  const today = atStart(new Date())
  const in3Days = addDays(today, 3)
  const dueSoonCount = mine.filter((r) => {
    if (r.status !== "Mượn" || !r.returnDate) return false
    const rd = fromVn(r.returnDate)
    return rd ? rd >= today && rd <= in3Days : false
  }).length
  const thisMonthYm = today.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).slice(0, 7)
  const thisMonthPrefix = `/${String(today.getMonth() + 1).padStart(2, "0")}/${today.getFullYear()}`
  const returnedMonthCount = mine.filter((r) => {
    if (r.status !== "Trả") return false
    if (r.returnedAt) return new Date(r.returnedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).slice(0, 7) === thisMonthYm
    return (r.returnDate || "").includes(thisMonthPrefix)
  }).length
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const cancel = (r: BorrowRecord) => {
    setDlg({
      title: "Hủy phiếu mượn?",
      message: `Hủy phiếu mượn ngày ${r.borrowDate} (${r.equipment})?`,
      danger: true,
      confirmText: "Hủy phiếu",
      onConfirm: async () => {
        const { notificationFailed } = await deleteRecord(r.id)
        setMsg(notificationFailed ? cancelNotificationWarning : "Đã hủy phiếu")
        load()
      },
    })
  }
  return (
    <main className="pt-18 lg:pt-7 pb-24 px-4 lg:px-8">
      <div className="max-w-[1380px] mx-auto">
        <div className="flex flex-wrap items-baseline justify-between gap-3 mb-6 pb-4 border-b border-[#e5e2da] lg:pr-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">Lịch mượn của tôi</h1>
            <span className="text-sm text-[#555b66]">{user?.name}</span>
          </div>
          <button onClick={() => startBorrow({})} className={`${btnPrimary} min-h-[42px]`}>Đăng ký mượn thiết bị</button>
        </div>
        {overdue.length > 0 && <div role="alert" className="mb-4 rounded-md bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm">Thầy/cô có <strong>{overdue.length} phiếu quá hạn trả</strong>: {overdue.map((r) => r.equipment).join("; ")}. Vui lòng mang trả phòng thiết bị.</div>}
        {msg && <div role="status" className={`mb-4 rounded-md border px-4 py-3 text-sm ${msg === cancelNotificationWarning ? "bg-amber-50 border-amber-200 text-amber-900" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg}</div>}

        <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12 mb-4">
          <div className="xl:col-span-3"><StatCard label="Đang mượn" value={borrowingCount} tone="neutral" onClick={() => go("mine?status=Mượn")} /></div>
          <div className="xl:col-span-3"><StatCard label="Chờ duyệt" value={pending} tone={pending > 0 ? "warn" : "ok"} onClick={() => go("mine?status=Chờ duyệt")} /></div>
          <div className="xl:col-span-3"><StatCard label="Sắp đến hạn (3 ngày)" value={dueSoonCount} tone={dueSoonCount > 0 ? "warn" : "ok"} onClick={() => go("mine?status=due_soon")} /></div>
          <div className="xl:col-span-3"><StatCard label="Đã trả tháng này" value={returnedMonthCount} tone="ok" onClick={() => go("mine?status=Trả")} /></div>
        </DashboardGrid>

        <section className={`${card} p-4 mb-4`}>
          <div className="flex flex-wrap items-center justify-between mb-3">
            <button onClick={() => setWeek(addDays(week, -7))} aria-label="Tuần trước" className="w-11 h-11 rounded-lg hover:bg-gray-100 text-lg">‹</button>
            <div className="max-sm:order-first max-sm:w-full max-sm:text-center text-sm font-semibold text-gray-700">Tuần {ddmm(days[0])} – {ddmm(days[5])}</div>
            <div className="flex items-center gap-1">
              <button onClick={() => { setCloneOffset(1); setCloneSkip([]); setCloneRes(null); setCloneErr(""); setCloneOpen(true) }} className="px-3 py-2 rounded-lg text-xs font-semibold border border-[#e5e2da] text-[#14264b] hover:bg-gray-100">Sao chép tuần</button>
              <button onClick={() => { const d = initialDay(); setDay(d); setWeek(mondayOf(d)) }} className="px-3.5 py-2.5 rounded-lg text-xs font-semibold text-[#14264b] hover:bg-gray-100">Hôm nay</button>
              <button onClick={() => setWeek(addDays(week, 7))} aria-label="Tuần sau" className="w-11 h-11 rounded-lg hover:bg-gray-100 text-lg">›</button>
            </div>
          </div>
          <div className="grid grid-cols-3 min-[440px]:grid-cols-6 gap-1.5">
            {days.map((d) => {
              const n = mine.filter((r) => covers(r, d)).length, sel = iso(d) === iso(day), isToday = iso(d) === iso(today)
              return (
                <button key={iso(d)} onClick={() => setDay(d)} aria-pressed={sel} className={`rounded-md py-2.5 text-center transition-colors ${sel ? "bg-[#14264b] text-white" : "hover:bg-gray-50"}`}>
                  <div className={`text-xs ${sel ? "text-white/80" : "text-gray-500"}`}>{WD[d.getDay()]}</div>
                  <div className={`text-lg font-bold ${isToday && !sel ? "text-[#14264b]" : ""}`}>{d.getDate()}</div>
                  <div className="h-2 flex justify-center gap-0.5">{Array.from({ length: Math.min(n, 3) }, (_, i) => <span key={i} className={`w-1.5 h-1.5 rounded-full ${sel ? "bg-white" : "bg-emerald-500"}`} />)}</div>
                </button>
              )
            })}
          </div>
        </section>

        <section className={card}>
          <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2">
            <h2 className="font-semibold text-gray-900">{WD[day.getDay()]}, {day.toLocaleDateString("vi-VN")}</h2>
            {day >= firstBookable() && <button onClick={() => startBorrow({ date: iso(day) })} className="text-sm font-semibold text-[#14264b] hover:underline">＋ Mượn cho ngày này</button>}
          </div>
          {list !== null && ofDay.length > 0 && <DayRibbon records={ofDay} canBook={day >= firstBookable()} onBook={(slot) => startBorrow({ date: iso(day) }, slot)} />}
          {list === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : ofDay.length === 0 ? (
            <div className="p-6 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-500">Không có phiếu mượn trong ngày này.</p>
              {day >= firstBookable() && <button onClick={() => startBorrow({ date: iso(day) })} className={btnPrimary}>Đăng ký mượn</button>}
            </div>
          ) : (
            <ul className="divide-y divide-gray-100">{ofDay.map((r) => {
              const [st, cls] = statusOf(r)
              return (
                <li key={r.id} className="px-5 py-3.5 flex flex-wrap items-start gap-3">
                  <div className="w-28 shrink-0 text-sm font-semibold text-gray-700">{slotText(r.periods) || r.period}</div>
                  <div className="flex-1 min-w-[200px]">
                    <div className="font-medium text-gray-900">Lớp {r.className} · {r.subjectName}{r.roomName ? ` · ${r.roomName}` : ""}</div>
                    <div className="text-sm text-gray-600">{r.equipment}</div>
                    {r.borrowDate !== r.returnDate && <div className="text-xs text-gray-500">Mượn dài hạn {r.borrowDate} → {r.returnDate}</div>}
                    {r.status === "Từ chối" && r.adminNote && <div className="text-xs text-gray-500">Lý do: {r.adminNote}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ring-1 ${cls}`}>{st}</span>
                    <button onClick={() => startBorrow({ clone: r })} className="min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold border border-[#e5e2da] hover:border-[#14264b]">Nhân bản</button>
                    <TeacherRecordActions r={r} onEdit={(rec) => startBorrow({ edit: rec })} onCancel={cancel} onChanged={(m) => { setMsg(m); load() }} />
                  </div>
                </li>
              )
            })}</ul>
          )}
        </section>

        {/* Gợi ý thiết bị theo giáo án mẫu lớp 6–9 */}
        <details className={`${card} overflow-hidden mt-5 group`}>
          <summary className="cursor-pointer select-none px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#faf9f5]/80 list-none [&::-webkit-details-marker]:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sm text-[#14264b]">Gợi ý thiết bị theo giáo án mẫu lớp 6–9</span>
              <span className="px-2 py-0.5 rounded border border-[#e5e2da] bg-[#faf9f5] text-xs text-[#555b66]">GDPT 2018</span>
            </div>
            <span className="text-xs font-medium text-[#555b66] shrink-0 group-open:hidden">Mở rộng ▾</span>
            <span className="text-xs font-medium text-[#555b66] shrink-0 hidden group-open:inline">Thu gọn ▴</span>
          </summary>
          <div className="px-5 py-3 bg-[#faf9f5] border-y border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="teacher-main-sub">Môn dạy chính</label>
              <select
                id="teacher-main-sub"
                value={mainSubject}
                onChange={(e) => pickSubject(e.target.value)}
                className="min-h-[38px] border border-[#d6d2c8] rounded-md px-3 py-1.5 text-sm bg-white text-[#181a1f] font-medium focus:outline-none focus:border-[#14264b]"
              >
                {availableSubjects.map((s) => <option key={s.id} value={s.id}>Môn: {s.name}</option>)}
              </select>
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Lọc theo khối lớp">
                {[0, 6, 7, 8, 9].map((g) => (
                  <button
                    key={g}
                    type="button"
                    role="tab"
                    aria-selected={gradeFilter === g}
                    onClick={() => setGradeFilter(g)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium ${gradeFilter === g ? "bg-[#14264b] text-white" : "text-[#555b66] hover:bg-[#efede6] hover:text-[#181a1f]"}`}
                  >
                    {g === 0 ? "Tất cả" : `Lớp ${g}`}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-xs text-[#555b66]">{lessons.length} bài mẫu</span>
          </div>

          {lessonsLoading ? (
            <div className="px-5 py-6 text-sm text-[#555b66]">Đang tải danh sách giáo án mẫu…</div>
          ) : lessonsError ? (
            <div role="alert" className="px-5 py-5 flex flex-wrap items-center justify-between gap-4 bg-rose-50/60 text-rose-700 text-sm">
              <span>{lessonsError}</span>
              <button type="button" onClick={() => setLessonRetry((n) => n + 1)} className="font-semibold underline">Thử lại</button>
            </div>
          ) : lessons.length === 0 ? (
            <div className="px-5 py-6 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-[#555b66]">Chưa có bài mẫu phù hợp. Thầy cô có thể tự chọn thiết bị khi lập phiếu.</p>
              <button type="button" onClick={() => startBorrow({ subjectId: mainSubject })} className={btnPrimary}>Tạo phiếu mượn</button>
            </div>
          ) : (
            <>
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#e5e2da] text-xs font-semibold text-[#555b66] bg-white">
                      <th className="py-2.5 px-5 w-72">Bài học mẫu</th>
                      <th className="py-2.5 px-4 w-64">Thiết bị tham khảo</th>
                      <th className="py-2.5 px-4">Gợi ý khi lên lớp</th>
                      <th className="py-2.5 px-5 w-48 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#efede6]">
                    {lessons.map((l) => (
                      <tr key={l.id}>
                        <td className="py-3 px-5 align-top">
                          <div className="font-semibold text-[#181a1f]">{l.title}</div>
                          <div className="text-xs text-[#555b66] mt-0.5">Lớp {l.grade}{l.periodHint ? ` · ${l.periodHint}` : ""}</div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          {l.equipment.length === 0 ? (
                            <span className="text-xs text-[#555b66] italic">Chưa có thiết bị liên kết</span>
                          ) : (
                            <ul className="space-y-1 text-xs text-[#181a1f]">
                              {l.equipment.map((eq) => (
                                <li key={eq.id} className="flex items-baseline justify-between gap-2">
                                  <span>{eq.name}</span>
                                  <span className="text-[#555b66] tabular-nums whitespace-nowrap">Kho: {eq.stock}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-xs text-[#555b66] leading-relaxed">{l.aiTip}</td>
                        <td className="py-3 px-5 align-top text-right whitespace-nowrap">
                          {!l.equipment.length ? (
                            <button type="button" onClick={() => openLessonAI(l)} className="px-2.5 py-1.5 rounded-md border border-[#d6d2c8] bg-white hover:bg-[#faf9f5] text-[#14264b] text-xs font-medium">
                              Tra cứu nhanh
                            </button>
                          ) : (
                            <button type="button" onClick={() => borrowFromLesson(l)} className="px-3 py-1.5 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white text-xs font-medium">
                              Tạo phiếu
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="xl:hidden divide-y divide-[#efede6]">
                {lessons.map((l) => (
                  <li key={l.id} className="p-3.5 space-y-2">
                    <div>
                      <div className="font-semibold text-sm text-[#181a1f]">{l.title}</div>
                      <div className="text-xs text-[#555b66] mt-0.5">Lớp {l.grade}{l.periodHint ? ` · ${l.periodHint}` : ""}</div>
                    </div>
                    {l.equipment.length === 0 ? (
                      <div className="text-xs text-[#555b66] italic bg-[#faf9f5] rounded-md border border-[#e5e2da] px-3 py-2">Chưa có thiết bị liên kết</div>
                    ) : (
                      <ul className="space-y-1 text-xs text-[#181a1f] bg-[#faf9f5] rounded-md border border-[#e5e2da] px-3 py-2">
                        {l.equipment.map((eq) => (
                          <li key={eq.id} className="flex items-baseline justify-between gap-2">
                            <span>{eq.name}</span>
                            <span className="text-[#555b66] tabular-nums shrink-0">Kho: {eq.stock}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {l.aiTip && <p className="text-xs text-[#555b66] leading-relaxed">{l.aiTip}</p>}
                    <div className="grid pt-0.5">
                      {!l.equipment.length ? (
                        <button type="button" onClick={() => openLessonAI(l)} className="min-h-[38px] px-3 py-1.5 rounded-md border border-[#d6d2c8] bg-white text-[#14264b] text-xs font-medium">
                          Tra cứu nhanh
                        </button>
                      ) : (
                        <button type="button" onClick={() => borrowFromLesson(l)} className="min-h-[38px] px-3 py-1.5 rounded-md bg-[#14264b] text-white text-xs font-medium">
                          Tạo phiếu
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>

        <p className="text-sm text-[#555b66] mt-5"><button onClick={() => go("mine")} className="font-semibold hover:underline">Phiếu mượn và đề xuất</button> · <button onClick={() => go("thong-tin")} className="hover:underline">Nội quy và hướng dẫn</button></p>
        <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
        {cloneOpen && (
          <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-3" onMouseDown={(e) => { if (e.target === e.currentTarget && !cloneBusy) setCloneOpen(false) }}>
            <div role="dialog" aria-modal="true" aria-label="Sao chép lịch tuần" className="bg-white rounded-lg shadow-2xl w-full max-w-2xl max-h-[88dvh] overflow-y-auto p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-gray-900">Sao chép lịch tuần</h2>
                <button type="button" disabled={cloneBusy} onClick={() => setCloneOpen(false)} className={btnGhost}>Đóng</button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <span className={label}>Tuần nguồn</span>
                  <div className="border border-[#e5e2da] rounded-md px-3 py-2 bg-gray-50 font-medium">Tuần {ddmm(days[0])} – {ddmm(days[5])}</div>
                </div>
                <div>
                  <label className={label} htmlFor="cw-target">Sao chép sang</label>
                  <select id="cw-target" className={field} value={cloneOffset} disabled={cloneBusy} onChange={(e) => { setCloneOffset(Number(e.target.value)); setCloneSkip([]) }}>
                    {[1, 2, 3, 4].map((w) => {
                      const tw = addDays(week, w * 7)
                      return <option key={w} value={w}>Sau {w} tuần ({ddmm(tw)} – {ddmm(addDays(tw, 5))})</option>
                    })}
                  </select>
                </div>
              </div>
              {cloneErr && (
                <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2">
                  <span>{cloneErr}</span>
                  <button type="button" disabled={cloneBusy} onClick={() => previewClone(week, cloneOffset, cloneSkip)} className="px-2.5 py-1 rounded border border-red-300 bg-white text-xs font-semibold text-red-800 hover:bg-red-50">Thử lại</button>
                </div>
              )}
              {cloneBusy && !validCloneData && <p className="text-sm text-gray-500">Đang kiểm tra lịch và tồn kho từng tiết…</p>}
              {validCloneData && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-gray-900">Sẵn sàng tạo ({validCloneData.ready.length} phiếu)</h3>
                    {cloneSkip.length > 0 && <button type="button" disabled={cloneBusy} onClick={() => setCloneSkip([])} className="text-xs font-semibold text-[#14264b] hover:underline">Khôi phục {cloneSkip.length} phiếu đã bỏ chọn</button>}
                  </div>
                  {validCloneData.ready.length === 0 ? (
                    <p className="text-sm text-gray-500">Không có phiếu nào sẵn sàng tạo cho tuần đích.</p>
                  ) : (
                    <ul className="divide-y divide-gray-100 border border-[#e5e2da] rounded-md">
                      {validCloneData.ready.map((r) => (
                        <li key={r.sourceId} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                          <div className="min-w-0">
                            <div className="font-medium text-gray-900">{r.equipment}</div>
                            <div className="text-xs text-gray-500">{r.borrowDate}{r.returnDate !== r.borrowDate ? ` → ${r.returnDate}` : ""} · {slotText(r.periods)} · lớp {r.className}{r.roomName ? ` · ${r.roomName}` : ""}</div>
                          </div>
                          {!r.id && <button type="button" disabled={cloneBusy} onClick={() => setCloneSkip((s) => [...s, r.sourceId])} className="text-xs font-semibold text-gray-600 hover:text-red-700 px-2.5 py-1 rounded border border-[#e5e2da]">Bỏ chọn</button>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {validCloneData.conflicts.length > 0 && (
                    <div className="space-y-1.5">
                      <h3 className="text-sm font-semibold text-amber-900">Xung đột / không sao chép ({validCloneData.conflicts.length})</h3>
                      <ul className="divide-y divide-amber-100 border border-amber-200 bg-amber-50/70 rounded-md">
                        {validCloneData.conflicts.map((c, idx) => (
                          <li key={`${c.sourceId}-${idx}`} className="px-3.5 py-2.5 text-xs text-amber-950 space-y-1">
                            <div className="font-semibold">Ngày đích {c.date}: {c.reason}</div>
                            {c.conflicts?.map((d, j) => (
                              <div key={j} className="text-amber-800">• {[d.date, d.slot, d.reason].filter(Boolean).join(" · ")}</div>
                            ))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button type="button" disabled={cloneBusy} onClick={() => setCloneOpen(false)} className={btnGhost}>Hủy</button>
                <button type="button" disabled={cloneBusy || !!cloneErr || !validCloneData || validCloneData.ready.length === 0 || validCloneData.ready.every((x) => !!x.id)} onClick={confirmClone} className={btnPrimary}>
                  {cloneBusy ? "Đang xử lý…" : `Xác nhận sao chép (${validCloneData?.ready.filter((x) => !x.id).length || 0})`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}

// PHIẾU ĐĂNG KÝ MƯỢN (một trang, hỗ trợ tạo mới, nhân bản & chỉnh sửa phiếu chờ duyệt)
export function BorrowPage({ go, preset, onDone }: { go: (p: string) => void; preset: { date?: string; clone?: BorrowRecord; edit?: BorrowRecord; subjectId?: string; draft?: BorrowDraft } | null; onDone: () => void }) {
  const { user, login } = useAuth()
  const [configuredClasses, setConfiguredClasses] = useState<string[]>([])
  useEffect(() => {
    if (!user) return
    let active = true
    fetchSchoolConfig().then((cfg) => { if (active) setConfiguredClasses(cfg.classes) }).catch(() => {})
    return () => { active = false }
  }, [user])
  const [mineAll, setMineAll] = useState<BorrowRecord[]>([])
  const [mode, setMode] = useState<"day" | "long">("day")
  const [date, setDate] = useState(() => preset?.date || iso(firstBookable()))
  const [slots, setSlots] = useState<string[]>(() => {
    if (preset?.edit || preset?.clone || preset?.draft) return []
    try {
      const raw = sessionStorage.getItem(BORROW_SLOT_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as { date?: string; slot?: string }
        if (parsed.slot && ALL_SLOTS.includes(parsed.slot) && (!preset?.date || !parsed.date || parsed.date === preset.date)) {
          return [parsed.slot]
        }
      }
    } catch { /* bỏ qua */ }
    return []
  })
  useEffect(() => {
    try { sessionStorage.removeItem(BORROW_SLOT_KEY) } catch { /* bỏ qua */ }
  }, [preset])
  const [longTo, setLongTo] = useState("")
  const [subjectId, setSubjectId] = useState(preset?.subjectId || "")
  const [className, setClassName] = useState("")
  const [periodPPCT, setPeriodPPCT] = useState("")
  const [lessonName, setLessonName] = useState("")
  const [usageType, setUsageType] = useState("Thực hành")
  const [roomId, setRoomId] = useState("")
  const [notes, setNotes] = useState("")
  const [urgentReason, setUrgentReason] = useState("")
  const [qty, setQty] = useState<Record<string, number>>({})
  const [filter, setFilter] = useState("subject")
  const autoAllFilterRef = useRef(false)
  const [q, setQ] = useState("")
  const [avail, setAvail] = useState<AvailableItem[] | null>(null)
  const [rooms, setRooms] = useState<Room[]>([])
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState<BorrowRecord | null>(null)
  const submittingRef = useRef(false)
  const subjectTouchedRef = useRef(Boolean(preset?.subjectId || preset?.edit || preset?.clone || preset?.draft?.subjectId))

  useEffect(() => { if (user) fetchMyRecords().then(setMineAll).catch(() => {}) }, [user])
  // Môn mặc định: môn thầy cô mượn gần nhất (chỉ tự điền một lần khi chưa chọn tay)
  useEffect(() => {
    if (subjectTouchedRef.current || subjectId || !mineAll.length) return
    subjectTouchedRef.current = true
    setSubjectId(mineAll[0].subjectId)
  }, [mineAll, subjectId])
  // Nhân bản hoặc chỉnh sửa phiếu đang chờ duyệt
  useEffect(() => {
    const r = preset?.edit || preset?.clone; if (!r) return
    subjectTouchedRef.current = true
    setSubjectId(r.subjectId); setClassName(r.className); setSlots(r.periods?.length && r.periods.length < 10 ? r.periods : []); setLessonName(r.lessonName || ""); setPeriodPPCT(r.periodPPCT || "")
    setUsageType(r.usageType || "Thực hành"); setRoomId(r.roomId || ""); setNotes(r.notes || ""); setQty(Object.fromEntries((r.items || []).map((it) => [it.equipmentId, it.quantity])))
    const fd = fromVn(r.borrowDate), td = fromVn(r.returnDate)
    if (preset?.edit) {
      if (fd) setDate(iso(fd))
      if (td && r.borrowDate !== r.returnDate) { setMode("long"); setLongTo(iso(td)) }
      if (r.urgentReason) setUrgentReason(r.urgentReason)
    } else if (r.borrowDate !== r.returnDate) {
      setMode("long")
      if (fd && td && td > fd) {
        const baseDate = preset?.date || iso(firstBookable())
        const spanDays = Math.round((td.getTime() - fd.getTime()) / 86_400_000)
        setLongTo(iso(addDays(fromIso(baseDate), spanDays)))
      }
    }
  }, [preset])
  // Bản nháp do trợ lý AI hoặc ô "đăng ký nhanh" điền sẵn
  useEffect(() => {
    const d = preset?.draft as (BorrowDraft & { lessonName?: string }) | undefined; if (!d) return
    const isoOf = (v: string) => { const x = fromVn(v); return x ? iso(x) : "" }
    if (d.subjectId) { subjectTouchedRef.current = true; setSubjectId(d.subjectId) }
    if (d.className) setClassName(d.className)
    if (isoOf(d.borrowDate)) setDate(isoOf(d.borrowDate))
    if (d.returnDate && d.returnDate !== d.borrowDate && isoOf(d.returnDate)) { setMode("long"); setLongTo(isoOf(d.returnDate)) }
    if (d.periods?.length) setSlots(d.periods)
    if (d.periodPPCT) setPeriodPPCT(d.periodPPCT)
    if (d.lessonName) setLessonName(d.lessonName)
    if (d.notes) setNotes(d.notes)
    if (d.items?.length) setQty(Object.fromEntries(d.items.map((it) => [it.equipmentId, it.quantity])))
  }, [preset])
  const from = date, to = mode === "long" ? longTo || date : date
  const useSlots = mode === "long" ? ALL_SLOTS : slots
  const hrsUntil = hoursUntilBorrow(from, useSlots)
  const isUrgentWindow = !user?.isAdmin && hrsUntil !== null && hrsUntil > 0 && hrsUntil < 24
  useEffect(() => {
    if (!user) return
    const t = setTimeout(() => {
      fetchAvailable("", toVn(from), toVn(to), useSlots).then(setAvail).catch(() => setAvail([]))
      if (useSlots.length) fetchRoomsAvailability(toVn(from), toVn(to), useSlots).then(setRooms).catch(() => setRooms([])); else setRooms([])
    }, 250)
    return () => clearTimeout(t)
  }, [user, from, to, useSlots.join(",")]) // eslint-disable-line react-hooks/exhaustive-deps

  const [errField, setErrField] = useState<"" | "subject" | "class" | "slots" | "picked">("")
  const shown = useMemo(() => {
    const f = fold(q.trim())
    return (avail || []).filter((e) => (filter === "all" || e.subjectId === subjectId) && (!f || fold(`${e.name} ${e.topic || ""}`).includes(f)))
      .sort((a, b) => (b.available > 0 ? 1 : 0) - (a.available > 0 ? 1 : 0) || a.name.localeCompare(b.name, "vi"))
  }, [avail, q, filter, subjectId])
  const picked = Object.entries(qty).filter(([, n]) => n > 0)
  const nameOf = (id: string) => avail?.find((a) => a.id === id)?.name || (preset?.edit || preset?.clone)?.items?.find((i) => i.equipmentId === id)?.equipmentId || id
  const setN = (id: string, n: number) => setQty((s) => ({ ...s, [id]: Math.max(0, n) }))
  const toggleSlot = (s: string) => setSlots((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s].sort((a, b) => ALL_SLOTS.indexOf(a) - ALL_SLOTS.indexOf(b))))
  const preset2 = (kind: string) => {
    const d = fromIso(date)
    if (kind === "week") setLongTo(iso(addDays(mondayOf(d), 5)))
    if (kind === "month") setLongTo(iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)))
    if (kind === "term") setLongTo(d.getMonth() >= 7 ? `${d.getFullYear() + 1}-01-15` : `${d.getFullYear()}-05-31`)
  }

  if (!user) return <main className="pt-20 lg:pt-10 px-4 lg:px-10"><div className={`${card} p-8 max-w-lg mx-auto text-center`}><p className="mb-4">Đăng nhập để đăng ký mượn thiết bị</p><button onClick={login} className={btnPrimary}>Đăng nhập</button></div></main>
  if (done) return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className={`${card} p-8 max-w-lg mx-auto text-center`}>
      <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-700 text-2xl flex items-center justify-center mx-auto mb-3">✓</div>
      <h1 className="text-xl font-bold mb-1">Đã gửi phiếu {done.code || ""}</h1>
      <p className="text-sm text-gray-600 mb-5">{done.borrowDate}{done.borrowDate !== done.returnDate ? ` → ${done.returnDate}` : ""} · {slotText(done.periods)} · lớp {done.className}. Phòng thiết bị duyệt xong, thầy/cô sẽ nhận được thông báo.</p>
      <div className="flex flex-wrap justify-center gap-2"><button onClick={onDone} className={btnPrimary}>Về lịch của tôi</button><button onClick={() => { setDone(null); setDate(iso(addDays(fromIso(date), 7))); if (longTo) setLongTo(iso(addDays(fromIso(longTo), 7))) }} className={btnGhost}>Nhân bản sang tuần sau</button></div>
    </div></main>
  )

  const focusErr = (f: "subject" | "class" | "slots" | "picked", msg: string, id: string) => {
    setErrField(f)
    setError(msg)
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" })
      el.focus({ preventScroll: true })
    }
  }
  const minDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
  const submit = async () => {
    if (submittingRef.current) return
    setError("")
    setErrField("")
    if (!date || date < minDate) return setError("Không thể chọn ngày dạy trong quá khứ")
    if (!subjectId) return focusErr("subject", "Chọn môn học", "b-subject")
    if (!className.trim()) return focusErr("class", "Nhập lớp", "b-class")
    if (mode === "day" && !slots.length) return focusErr("slots", "Chọn ít nhất một tiết", "b-slots")
    if (mode === "long" && (!longTo || longTo < date)) return setError("Chọn ngày trả sau ngày mượn")
    if (!picked.length) return focusErr("picked", "Chọn ít nhất một thiết bị", "b-equip")
    const over = picked.find(([id, n]) => { const a = avail?.find((x) => x.id === id); return a && n > a.available })
    if (over) return setError(`“${nameOf(over[0])}” chỉ còn ${avail?.find((x) => x.id === over[0])?.available} trong thời gian này`)
    const items: BorrowItem[] = picked.map(([equipmentId, quantity]) => ({ equipmentId, quantity }))
    submittingRef.current = true
    setBusy(true)
    try {
      const hrsNow = hoursUntilBorrow(from, useSlots)
      const urgentNow = !user.isAdmin && hrsNow !== null && hrsNow > 0 && hrsNow < 24
      const ur = urgentNow ? urgentReason.trim() : ""
      const payload = { subjectId, subjectName: SUBJECTS.find((s) => s.id === subjectId)?.name, teacherName: user.name, className: className.trim().toUpperCase(),
        equipment: picked.map(([id, n]) => `${nameOf(id)} (x${n})`).join(", "), borrowDate: toVn(from), returnDate: toVn(to), notes, periods: useSlots, periodPPCT, lessonName, usageType, roomId: roomId || undefined, items, ...(ur ? { urgentReason: ur } : {}) }
      const r = preset?.edit ? await updateRecord(preset.edit.id, payload) : await createRecord(payload)
      setDone(r)
    } catch (e) { setError(e instanceof Error ? e.message : "Có lỗi xảy ra") } finally { submittingRef.current = false; setBusy(false) }
  }
  const SlotBtn = ({ s }: { s: string }) => <button type="button" onClick={() => { toggleSlot(s); if (errField === "slots") setErrField("") }} aria-pressed={slots.includes(s)} className={`w-full h-11 rounded-lg text-sm font-semibold border ${slots.includes(s) ? "bg-[#14264b] text-white border-[#14264b]" : "bg-white border-[#e5e2da] hover:border-[#14264b]"}`}>{s.slice(1)}</button>
  const recent = mineAll.filter((r) => r.items?.length).slice(0, 8)

  return (
    <main className="pt-20 lg:pt-8 pb-28 px-4 lg:px-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center gap-3 mb-5"><button onClick={() => go("home")} className="inline-flex items-center min-h-[40px] pr-3 text-sm text-gray-600 hover:text-gray-900">← Lịch của tôi</button></div>
        <h1 className="text-[28px] font-bold text-[#181a1f] tracking-tight mb-5">{preset?.edit ? `Chỉnh sửa phiếu ${preset.edit.code || ""}` : preset?.clone ? "Nhân bản phiếu mượn" : "Đăng ký mượn thiết bị"}</h1>
        <div className="grid xl:grid-cols-5 gap-5 items-start">
          <div className="xl:col-span-3 min-w-0 space-y-5">
            <section className={`${card} p-5`}>
              <div className="flex flex-wrap gap-2 mb-4">{([["day", "Mượn theo tiết"], ["long", "Mượn dài hạn"]] as const).map(([k, l]) => <button key={k} onClick={() => setMode(k)} aria-pressed={mode === k} className={`px-4 py-2 rounded-md text-sm font-semibold ${mode === k ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700"}`}>{l}</button>)}</div>
              {mode === "long" ? (
                <div className="space-y-3">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div><label className={label} htmlFor="b-date">Từ ngày</label><input id="b-date" type="date" min={minDate} className={field} value={date} onChange={(e) => setDate(e.target.value)} /></div>
                    <div><label className={label} htmlFor="b-to">Đến ngày</label><input id="b-to" type="date" min={date && date >= minDate ? date : minDate} className={field} value={longTo} onChange={(e) => setLongTo(e.target.value)} /></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[#555b66]">Chọn nhanh:</span>
                    {([["week", "Hết tuần"], ["month", "Hết tháng"], ["term", "Hết học kỳ"]] as const).map(([k, l]) => <button key={k} type="button" onClick={() => preset2(k)} className="px-3 py-1 rounded-md border border-[#e5e2da] bg-[#faf9f5] text-xs font-medium text-[#181a1f] hover:bg-[#efede6]">{l}</button>)}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div><label className={label} htmlFor="b-subject">Môn</label><select id="b-subject" aria-invalid={errField === "subject" ? "true" : undefined} className={`${field} ${errField === "subject" ? "border-red-400" : ""}`} value={subjectId} onChange={(e) => { subjectTouchedRef.current = true; setSubjectId(e.target.value); if (errField === "subject") setErrField("") }}><option value="">Chọn môn…</option>{SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                    <div><label className={label} htmlFor="b-class">Lớp</label><input id="b-class" list="configured-classes" aria-invalid={errField === "class" ? "true" : undefined} className={`${field} ${errField === "class" ? "border-red-400" : ""}`} value={className} placeholder="VD: 8A1" onChange={(e) => { setClassName(e.target.value); if (errField === "class") setErrField("") }} /><datalist id="configured-classes">{configuredClasses.map((c) => <option key={c} value={c} />)}</datalist></div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div><label className={label} htmlFor="b-date">Ngày dạy</label><input id="b-date" type="date" min={minDate} className={field} value={date} onChange={(e) => setDate(e.target.value)} /></div>
                    <div><label className={label} htmlFor="b-subject">Môn</label><select id="b-subject" aria-invalid={errField === "subject" ? "true" : undefined} className={`${field} ${errField === "subject" ? "border-red-400" : ""}`} value={subjectId} onChange={(e) => { subjectTouchedRef.current = true; setSubjectId(e.target.value); if (errField === "subject") setErrField("") }}><option value="">Chọn môn…</option>{SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                    <div><label className={label} htmlFor="b-class">Lớp</label><input id="b-class" list="configured-classes" aria-invalid={errField === "class" ? "true" : undefined} className={`${field} ${errField === "class" ? "border-red-400" : ""}`} value={className} placeholder="VD: 8A1" onChange={(e) => { setClassName(e.target.value); if (errField === "class") setErrField("") }} /><datalist id="configured-classes">{configuredClasses.map((c) => <option key={c} value={c} />)}</datalist></div>
                  </div>
                  <div>
                    <span className={label}>Tiết dạy</span>
                    <div id="b-slots" tabIndex={-1} aria-invalid={errField === "slots" ? "true" : undefined} className={`grid sm:grid-cols-2 gap-4 rounded-md p-1 -m-1 border ${errField === "slots" ? "border-red-400" : "border-transparent"}`}>
                      <div className="grid grid-cols-5 gap-1.5"><span className="col-span-5 text-xs text-gray-600">Sáng</span>{MORNING.map((s) => <SlotBtn key={s} s={s} />)}</div>
                      <div className="grid grid-cols-5 gap-1.5"><span className="col-span-5 text-xs text-gray-600">Chiều</span>{AFTERNOON.map((s) => <SlotBtn key={s} s={s} />)}</div>
                    </div>
                  </div>
                </div>
              )}
              <details className="mt-4 pt-3 border-t border-gray-100 group">
                <summary className="cursor-pointer select-none text-sm font-medium text-[#14264b] flex items-center justify-between gap-2 py-1 list-none [&::-webkit-details-marker]:hidden">
                  <span>
                    Thông tin tiết dạy (tùy chọn)
                    {(periodPPCT || lessonName || roomId || notes || usageType !== "Thực hành") && (
                      <span className="ml-2 text-xs font-normal text-[#555b66]">· đã nhập</span>
                    )}
                  </span>
                  <span className="text-xs text-gray-500 group-open:hidden">Mở rộng ▾</span>
                  <span className="text-xs text-gray-500 hidden group-open:inline">Thu gọn ▴</span>
                </summary>
                <div className="grid sm:grid-cols-2 gap-3 pt-3">
                  <div><label className={label} htmlFor="b-ppct">Tiết PPCT</label><input id="b-ppct" className={field} value={periodPPCT} placeholder="VD: Tiết 24" onChange={(e) => setPeriodPPCT(e.target.value)} /></div>
                  <div><label className={label} htmlFor="b-lesson">Tên bài</label><input id="b-lesson" className={field} value={lessonName} placeholder="VD: Bài 12: Khúc xạ ánh sáng" onChange={(e) => setLessonName(e.target.value)} /></div>
                  <div><span className={label}>Mục đích</span><div className="flex gap-2">{["Thực hành", "Biểu diễn"].map((u) => <button key={u} type="button" onClick={() => setUsageType(u)} aria-pressed={usageType === u} className={`flex-1 py-2.5 rounded-md text-sm font-medium border ${usageType === u ? "border-[#14264b] bg-[#14264b]/5 text-[#14264b]" : "border-[#e5e2da]"}`}>{u}</button>)}</div></div>
                  <div><label className={label} htmlFor="b-room">Phòng bộ môn</label><select id="b-room" className={field} value={roomId} onChange={(e) => setRoomId(e.target.value)}><option value="">Không dùng phòng</option>{rooms.map((r) => <option key={r.id} value={r.id} disabled={r.busy}>{r.name}{r.busy ? ` – bận (${r.busyBy || "đã có lớp"})` : ""}</option>)}</select></div>
                  <div className="sm:col-span-2"><label className={label} htmlFor="b-notes">Ghi chú</label><input id="b-notes" className={field} placeholder="Ghi chú cho phòng thiết bị (nếu có)" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                </div>
              </details>
            </section>

            <section id="b-equip" tabIndex={-1} aria-invalid={errField === "picked" ? "true" : undefined} className={`${card} ${errField === "picked" ? "border-red-400" : ""}`}>
              <div className="px-5 pt-4 pb-3 border-b border-gray-100 space-y-2">
                <h2 className="font-semibold text-gray-900">Chọn thiết bị</h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="search"
                    aria-label="Tìm thiết bị"
                    className={`${field} flex-1 min-w-[200px] py-2`}
                    placeholder="Tìm tên thiết bị (không cần dấu)…"
                    value={q}
                    onChange={(e) => {
                      const next = e.target.value
                      if (!q.trim() && next.trim() && filter === "subject") {
                        autoAllFilterRef.current = true
                        setFilter("all")
                      } else if (!next.trim() && autoAllFilterRef.current) {
                        autoAllFilterRef.current = false
                        setFilter("subject")
                      }
                      setQ(next)
                    }}
                  />
                  <select
                    aria-label="Lọc theo môn"
                    className="border border-[#e5e2da] rounded-md px-3 py-2.5 text-sm"
                    value={filter}
                    onChange={(e) => {
                      autoAllFilterRef.current = false
                      setFilter(e.target.value)
                    }}
                  >
                    <option value="subject">Môn của phiếu</option>
                    <option value="all">Tất cả môn</option>
                  </select>
                </div>
                {mode === "day" && !slots.length && <p className="text-xs text-amber-700">Chọn tiết để thấy số lượng còn trống chính xác.</p>}
              </div>
              {avail === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : shown.length === 0 ? <p className="p-6 text-sm text-gray-500">{subjectId || q ? "Không tìm thấy thiết bị." : "Chọn môn hoặc gõ tên thiết bị để tìm."}</p> : (
                <ul className="divide-y divide-gray-50 max-h-[28rem] overflow-y-auto">{shown.map((e) => {
                  const n = qty[e.id] || 0, out = e.available <= 0
                  return (
                    <li key={e.id} className={`px-5 py-2.5 flex items-center gap-3 ${out ? "opacity-50" : ""}`}>
                      <EqImg name={e.name} imageUrl={(e as { imageUrl?: string }).imageUrl} size={40} />
                      <div className="flex-1 min-w-0"><div className="text-sm font-medium text-gray-900">{e.name}</div><div className="text-xs text-gray-500">{filter === "all" || q ? `${SUBJECTS.find((s) => s.id === e.subjectId)?.name || ""} · ` : ""}{out ? (e.kind === "Hóa chất" ? "Hết hoặc quá hạn" : "Đã hết trong thời gian này") : `Còn ${e.available}${e.unit ? ` ${e.unit.toLowerCase()}` : ""}`}</div></div>
                      <div className="flex items-center gap-1.5">
                        {n > 0 && <><button onClick={() => setN(e.id, n - 1)} aria-label={`Bớt ${e.name}`} className="w-8 h-8 rounded-lg border border-[#e5e2da] text-lg leading-none">−</button><span className="w-6 text-center text-sm font-semibold">{n}</span></>}
                        <button disabled={out || n >= e.available} onClick={() => { setN(e.id, n + 1); if (errField === "picked") setErrField("") }} aria-label={`Thêm ${e.name}`} className="w-8 h-8 rounded-lg bg-[#14264b] text-white text-lg leading-none disabled:bg-gray-300">+</button>
                      </div>
                    </li>
                  )
                })}</ul>
              )}
            </section>
          </div>

          <aside aria-label="Phiếu mượn" className="xl:col-span-2 min-w-0 space-y-5">
            <section className={`${card} p-5`}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-semibold text-gray-900">Thiết bị đã chọn</h2>
                {picked.length > 0 && <span className="text-xs font-medium text-[#555b66] tabular-nums">{picked.reduce((s, [, n]) => s + n, 0)} món</span>}
              </div>
              {picked.length === 0 ? <p className="text-sm text-gray-500">Chưa chọn thiết bị</p> : (
                <ul className="border-t border-gray-100 pt-2.5 space-y-1.5">{picked.map(([id, n]) => <li key={id} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate">{nameOf(id)}</span><span className="flex items-center gap-2 shrink-0"><strong>×{n}</strong><button onClick={() => setN(id, 0)} aria-label={`Bỏ ${nameOf(id)}`} className="text-gray-500 hover:text-red-600">✕</button></span></li>)}</ul>
              )}
              {isUrgentWindow && (
                <div className="mt-3 rounded-md bg-amber-50 border border-amber-200 p-3 space-y-1.5">
                  <label htmlFor="b-urgent" className="block text-xs font-semibold text-amber-900">Lý do đặt gấp (nếu mượn dưới 24 giờ)</label>
                  <input id="b-urgent" maxLength={300} className={`${field} py-2 text-sm bg-white`} placeholder="VD: Dạy thay tiết đột xuất, đổi thời khóa biểu…" value={urgentReason} onChange={(e) => setUrgentReason(e.target.value)} />
                </div>
              )}
              {error && <div role="alert" className="mt-3 rounded-lg bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm">{error}</div>}
              <div className="bg-white sm:bg-transparent border-t sm:border-0 border-[#e5e2da] -mx-5 px-5 py-3 sm:mx-0 sm:p-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] mt-4">
                <button disabled={busy} onClick={submit} className={`${btnPrimary} w-full py-3 text-base`}>{busy ? "Đang gửi…" : "Gửi phiếu mượn"}</button>
              </div>
            </section>
            {recent.length > 0 && (
              <section className={`${card} p-5`}>
                <h2 className="font-semibold text-gray-900 mb-2 text-sm">Lấy lại thiết bị từ phiếu trước</h2>
                <ul className="space-y-1">{recent.map((r) => <li key={r.id}><button onClick={() => { subjectTouchedRef.current = true; setSubjectId(r.subjectId); setQty((s) => ({ ...s, ...Object.fromEntries((r.items || []).map((it) => [it.equipmentId, it.quantity])) })) }} className="w-full text-left text-xs px-3.5 py-2.5 rounded-lg hover:bg-gray-50"><span className="text-gray-500">{r.borrowDate} · {r.className}</span><span className="block truncate text-gray-800">{r.equipment}</span></button></li>)}</ul>
              </section>
            )}
          </aside>
        </div>
      </div>
    </main>
  )
}

// THIẾT BỊ DẠY HỌC & THIẾT BỊ DÙNG CHUNG TRONG TRƯỜNG
export function SubjectsPage({ go }: { go: (p: string) => void }) {
  return (
    <main className="pt-18 lg:pt-7 pb-20 px-4 lg:px-8">
      <div className="max-w-[1380px] mx-auto space-y-7">
        <div className="pb-4 border-b border-[#e5e2da] flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">Danh mục thiết bị trong trường</h1>
          <span className="text-sm text-[#555b66]">Phân tách 2 nhóm: Thiết bị dùng chung toàn trường và Thiết bị dạy học theo 12 môn</span>
        </div>

        {/* Nhóm 1: Thiết bị dùng chung trong trường */}
        <section className={`${card} overflow-hidden`}>
          <div className="px-6 py-4 bg-[#faf9f5] border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#181a1f]">1. Thiết bị dùng chung trong trường</h2>
              <p className="text-sm text-[#555b66] mt-0.5">{SHARED_SUBJECT.desc}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => go(SHARED_SUBJECT.id)} className={btnPrimary}>Xem lịch &amp; mượn thiết bị chung →</button>
            </div>
          </div>
        </section>

        {/* Nhóm 2: Thiết bị dạy học theo 12 môn học */}
        <section className={`${card} overflow-hidden`}>
          <div className="px-6 py-4 bg-[#faf9f5] border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#181a1f]">2. Thiết bị dạy học theo 12 môn học</h2>
            <span className="text-sm text-[#555b66]">Chọn môn để xem danh mục thiết bị và lịch sử dụng tuần</span>
          </div>
          <table className="w-full text-left border-collapse text-[15px]">
            <thead>
              <tr className="bg-white border-b border-[#e5e2da] text-sm font-semibold text-[#555b66]">
                <th className="py-3.5 px-6 w-48">Môn học</th>
                <th className="py-3.5 px-4 w-52">Tổ chuyên môn</th>
                <th className="py-3.5 px-4">Nhóm thiết bị chính</th>
                <th className="py-3.5 px-6 w-36 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efede6]">
              {TEACHING_SUBJECTS.map((s) => (
                <tr key={s.id} className="group cursor-pointer" onClick={() => go(s.id)}>
                  <td className="py-3.5 px-6 font-semibold text-[#181a1f] group-hover:text-[#14264b]">{s.name}</td>
                  <td className="py-3.5 px-4 text-sm text-[#555b66]">{s.group}</td>
                  <td className="py-3.5 px-4 text-sm text-[#555b66]">{s.desc}</td>
                  <td className="py-3.5 px-6 text-right"><button type="button" onClick={(e) => { e.stopPropagation(); go(s.id) }} className="text-sm font-semibold text-[#14264b] hover:underline whitespace-nowrap">Xem lịch →</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  )
}

// NỘI QUY & HƯỚNG DẪN (tập trung Thiết bị dạy học & AI Chatbot)
export function InfoPage({ equipmentRules, pointsRules, go }: { equipmentRules: React.ReactNode; libraryRules?: React.ReactNode; pointsRules?: React.ReactNode; isLibrarian?: boolean; go: (p: string) => void }) {
  const Sec = ({ t, children, open }: { t: string; children: React.ReactNode; open?: boolean }) => (
    <details open={open} className={`${card} px-5 py-3.5`}>
      <summary className="font-semibold text-sm text-[#181a1f] cursor-pointer">{t}</summary>
      <div className="mt-3 text-sm text-[#374151] space-y-2">{children}</div>
    </details>
  )
  return (
    <main className="pt-18 lg:pt-7 pb-20 px-4 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-3">
        <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight pb-4 mb-4 border-b border-[#e5e2da]">Nội quy &amp; hướng dẫn sử dụng</h1>
        <Sec t="Hướng dẫn nhanh cho thầy cô" open>
          <ol className="list-decimal pl-5 space-y-1">
            <li>Bấm <strong>Đăng ký mượn</strong> (hoặc hỏi <strong>Trợ lý AI</strong> ở góc phải dưới để soạn phiếu tự động).</li>
            <li>Chọn ngày, tiết, môn, lớp và số lượng thiết bị còn trống.</li>
            <li>Bấm <strong>Gửi phiếu mượn</strong>. Khi phòng thiết bị duyệt, thầy cô nhận thông báo trực tiếp trên hệ thống.</li>
            <li>Dạy lặp lại tuần sau: mở phiếu cũ trong <strong>Lịch mượn của tôi</strong>, bấm <strong>Nhân bản</strong>.</li>
            <li>Đổi ý: bấm <strong>Hủy</strong> khi phiếu còn ở trạng thái chờ duyệt.</li>
          </ol>
        </Sec>
        <Sec t="Nội quy mượn – trả thiết bị">{equipmentRules}</Sec>
        {pointsRules && <Sec t="Quy chế điểm thi đua">{pointsRules}</Sec>}
        <Sec t="Phân công và quyền hạn"><RolesMatrix /></Sec>
        <Sec t="Bảo vệ dữ liệu cá nhân"><p>Website chỉ thu thập thông tin cần cho việc mượn – trả thiết bị dạy học. Thầy cô xem, tải hoặc yêu cầu sửa, xóa dữ liệu của mình ở mục Hồ sơ.</p><p><button onClick={() => go("bao-mat")} className="font-semibold text-[#14264b] hover:underline">Đọc toàn văn thông báo xử lý dữ liệu cá nhân →</button></p></Sec>
        <Sec t="Căn cứ pháp lý">
          <ul className="list-disc pl-5 space-y-1 text-sm">
            <li>Thông tư 32/2020/TT-BGDĐT – Điều lệ trường THCS, THPT.</li>
            <li>Thông tư 38/2021/TT-BGDĐT – Danh mục thiết bị dạy học tối thiểu cấp THCS (sửa đổi bởi Thông tư 26/2023/TT-BGDĐT).</li>
            <li>Thông tư 14/2020/TT-BGDĐT – Phòng học bộ môn (sửa đổi bởi Thông tư 23/2024/TT-BGDĐT).</li>
            <li>Luật Quản lý, sử dụng tài sản công; Nghị định 186/2025/NĐ-CP.</li>
            <li>Luật Bảo vệ dữ liệu cá nhân 2025; Nghị định 356/2025/NĐ-CP.</li>
          </ul>
        </Sec>
        <Sec t="Cần hỗ trợ?"><p>Liên hệ phòng thiết bị dạy học của trường. Lỗi tài khoản, quên mật khẩu: liên hệ quản trị hệ thống.</p></Sec>
      </div>
    </main>
  )
}

// BẢNG PHÂN CÔNG – QUYỀN HẠN THEO VAI TRÒ (khớp với phân quyền ở máy chủ)
const ROLE_COLS = ["Giáo viên", "Tổ trưởng", "NV thiết bị", "Ban giám hiệu", "Quản trị hệ thống"]
// L = thực hiện · D = duyệt, quyết định · X = chỉ xem · Ý = cho ý kiến · – = không
const ROLE_ROWS: [string, string[]][] = [
  ["Đăng ký mượn thiết bị", ["L", "L", "L", "L", "–"]],
  ["Duyệt, từ chối phiếu mượn thường", ["–", "–", "D", "–", "–"]],
  ["Nhận trả thiết bị, ghi hỏng, mất", ["–", "–", "L", "–", "–"]],
  ["Nhập kho, kiểm kê, bảo trì, hóa chất, phòng bộ môn", ["–", "–", "L", "X", "–"]],
  ["Thanh lý thiết bị", ["–", "–", "Lập đề nghị", "D", "–"]],
  ["Xác nhận thiết bị bị mất", ["–", "–", "Xác minh", "D", "–"]],
  ["Mượn nhiều ngày thiết bị giá trị cao", ["–", "–", "–", "D", "–"]],
  ["Đề xuất mua sắm", ["Đề xuất", "Ý kiến của tổ", "Đánh dấu đã mua", "D", "–"]],
  ["Kế hoạch năm học, quyết định thành lập tổ", ["–", "–", "Soạn", "D (kế hoạch)", "–"]],
  ["Điểm thi đua: cộng, trừ, mở khóa", ["–", "–", "X", "D", "–"]],
  ["Báo cáo, sổ sách, minh chứng kiểm định", ["–", "–", "L", "X", "–"]],
  ["Tài khoản, phân quyền, sao lưu, nhật ký đăng nhập", ["–", "–", "–", "–", "L"]],
]
function RolesMatrix() {
  const cell = (v: string) => (v === "–" ? <span className="text-gray-300">–</span> : <span className={v.startsWith("D") ? "font-semibold text-[#14264b]" : v === "X" || v.startsWith("X ") ? "text-gray-500" : "text-gray-800"}>{v === "L" ? "Làm" : v === "D" ? "Duyệt" : v.startsWith("D (") ? `Duyệt${v.slice(1)}` : v === "X" ? "Xem" : v.startsWith("X (") ? `Xem${v.slice(1)}` : v}</span>)
  return (
    <div>
      <p className="text-sm text-gray-600 mb-3">Mỗi người chỉ thấy và làm được việc của vai trò mình. Một người có nhiều vai trò (ví dụ nhân viên thiết bị kiêm tổ trưởng) thì được cộng quyền các vai trò đó.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="bg-gray-50"><th className="text-left px-2 py-2 font-semibold text-gray-600">Việc</th>{ROLE_COLS.map((c) => <th key={c} className="px-2 py-2 font-semibold text-gray-600 whitespace-nowrap">{c}</th>)}</tr></thead>
        <tbody className="divide-y divide-gray-100">{ROLE_ROWS.map(([name, v]) => <tr key={name}><td className="px-3.5 py-2.5 text-gray-800 min-w-[220px]">{name}</td>{v.map((x, i) => <td key={i} className="px-3.5 py-2.5 text-center whitespace-nowrap">{cell(x)}</td>)}</tr>)}</tbody>
      </table></div>
      <ul className="list-disc pl-5 mt-3 text-sm text-gray-700 space-y-1">
        <li><strong>Người làm không tự duyệt việc của mình:</strong> phiếu mượn của chính mình phải do người khác duyệt; thanh lý, xác nhận mất, mua sắm do Ban giám hiệu duyệt.</li>
        <li><strong>Ban giám hiệu xem và quyết định,</strong> không tác nghiệp (nhập kho, nhận trả, kiểm kê…).</li>
        <li><strong>Quản trị hệ thống không làm nghiệp vụ.</strong> Nếu kiêm nhiệm, quản trị gán thêm vai trò tương ứng cho tài khoản đó.</li>
        <li>Trường chưa có tài khoản Ban giám hiệu thì nhân viên thiết bị tạm thời quyết định thay.</li>
      </ul>
    </div>
  )
}

// DẢI TIẾT HỌC TRONG NGÀY: 5 tiết sáng, 5 tiết chiều; mỗi ô là tiết đã mượn gì (theo trạng thái) hoặc còn trống
function DayRibbon({ records, canBook, onBook }: { records: BorrowRecord[]; canBook: boolean; onBook: (slot: string) => void }) {
  const longLoans = records.filter((r) => r.borrowDate !== r.returnDate || (r.periods?.length || 0) >= 10)
  const bySlot = (slot: string) => records.filter((r) => !longLoans.includes(r) && (r.periods || []).includes(slot))
  const tone = (r: BorrowRecord) => statusOf(r)[1]
  const Row = ({ name, slots }: { name: string; slots: string[] }) => (
    <div className="grid grid-cols-[3.25rem_repeat(5,minmax(0,1fr))] gap-1.5 items-stretch">
      <div className="text-xs font-semibold text-gray-500 self-center">{name}</div>
      {slots.map((s) => {
        const rs = bySlot(s)
        return rs.length ? (
          <div key={s} className={`rounded-lg ring-1 px-3.5 py-2.5 min-h-[58px] ${tone(rs[0])}`} title={rs.map((r) => `${r.className} · ${r.equipment}`).join("\n")}>
            <div className="text-xs font-semibold">Tiết {s.slice(1)}</div>
            <div className="text-[13px] font-semibold leading-tight truncate">{rs[0].className}</div>
            <div className="text-xs leading-tight truncate">{rs[0].subjectName}{rs.length > 1 ? ` +${rs.length - 1}` : ""}</div>
          </div>
        ) : canBook ? (
          <button key={s} onClick={() => onBook(s)} aria-label={`Mượn cho tiết ${s.slice(1)} buổi ${name.toLowerCase()}`} className="rounded-lg border border-dashed border-gray-300 min-h-[58px] text-gray-500 hover:border-[#14264b] hover:text-[#14264b] hover:bg-[#14264b]/[0.03] transition-colors flex flex-col items-center justify-center">
            <span className="text-xs font-medium">Tiết {s.slice(1)}</span><span className="text-base leading-none">+</span>
          </button>
        ) : (
          <div key={s} className="rounded-lg bg-gray-50 min-h-[58px] text-xs font-medium text-gray-500 flex items-center justify-center">Tiết {s.slice(1)}</div>
        )
      })}
    </div>
  )
  return (
    <div className="px-5 py-4 border-b border-gray-100 space-y-1.5" aria-label="Các tiết trong ngày">
      <Row name="Sáng" slots={MORNING} />
      <Row name="Chiều" slots={AFTERNOON} />
      {longLoans.length > 0 && <p className="text-xs text-gray-600 pt-1">Mượn dài hạn trong ngày này: {longLoans.map((r) => `${r.equipment} (lớp ${r.className})`).join("; ")}</p>}
    </div>
  )
}
