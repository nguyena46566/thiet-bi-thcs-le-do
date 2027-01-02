// Đăng nhập, chờ duyệt, trang Ban giám hiệu, trang tổ trưởng, quản lý người dùng
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { GenericStatusBadge } from "./StatusBadge"
import { Avatar } from "@/Avatar"
import {
  changeMyPassword, fetchUsers, approveUser, rejectUser, updateUser, createUser, resetUserPassword,
  fetchPrincipalOverview, fetchHeadOverview, confirmLoss, rejectLoss, decideProposal, decideAudit, updateRecordStatus, fold, decideDisposal, reviewProposal, reportIssue, requestMaintenance, aggregateHeadProposals, createPlan, submitPlan,
  type AppUser, type RoleLog, type BorrowRecord, type Proposal, type ShortageItem, type PrincipalApprovalCounts, type PrincipalOverview, type HeadOverview,
} from "@/api"
import { useAuth } from "./AuthContext"
import { printDoc, exportExcel } from "./Operations"
import { CalendarDays, BookOpen, ClockAlert, ClipboardList, Users } from "lucide-react"
import { DashboardGrid, StatCard, Panel } from "@/Dashboard"

const card = "ui-card min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm"
const field = "ui-field w-full min-w-0 border border-slate-300 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/30 focus:border-teal-700 bg-white disabled:bg-slate-50 disabled:text-slate-500"
const label = "block text-sm font-semibold text-slate-700 mb-1.5"
const btnPrimary = "ui-btn-primary inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const btnGhost = "ui-btn-secondary inline-flex items-center justify-center min-h-10 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-rose-50 border border-rose-200 text-rose-700 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)
const Ok = ({ msg }: { msg: string }) => (msg ? <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)
const vnTime = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")
const ROLE_CLS: Record<string, string> = { librarian: "bg-cyan-50 text-cyan-800 border border-cyan-200", sysadmin: "bg-violet-50 text-violet-800 border border-violet-200", equipment: "bg-blue-50 text-blue-800 border border-blue-200", principal: "bg-amber-50 text-amber-800 border border-amber-200", head: "bg-emerald-50 text-emerald-800 border border-emerald-200", teacher: "bg-[#faf9f5] text-[#555b66] border border-[#e5e2da]" }
const Head = ({ kicker, title, right }: { kicker: string; title: string; right?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div className="min-w-0">
      <p className="text-sm font-semibold text-teal-700 mb-1">{kicker}</p>
      <h1 className="ui-title text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight break-words">{title}</h1>
    </div>
    {right}
  </div>
)


// Tạo tài khoản: chuẩn hóa tên đăng nhập, kiểm tra ngay trên form
const noMark = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
/** Gõ "Trần Mai" -> "tranmai": bỏ dấu, chữ thường, bỏ khoảng trắng và ký tự lạ */
export const toUsername = (x: string) => noMark(x).toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9._]/g, "").slice(0, 30)
/** Gợi ý từ họ tên: "Trần Thị Mai" -> "maitt" */
export const suggestUsername = (name: string) => {
  const w = noMark(name).toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean)
  if (!w.length) return ""
  return (w[w.length - 1] + w.slice(0, -1).map((x) => x[0]).join("")).slice(0, 30)
}
const randomPassword = () => { const A = "abcdefghjkmnpqrstuvwxyz23456789"; return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => A[b % A.length]).join("") }
function newUserErrors(nu: { name: string; username: string; email: string; password: string; roles: string[]; group: string }, users: AppUser[]) {
  const e: Record<string, string> = {}
  if (!nu.name.trim()) e.name = "Nhập họ và tên"
  if (nu.username.length < 3) e.username = "Tên đăng nhập cần ít nhất 3 ký tự"
  else if (users.some((u) => u.username === nu.username)) e.username = `Tên đăng nhập “${nu.username}” đã có người dùng, thêm số vào sau, VD: ${nu.username}2`
  if (nu.password.length < 8) e.password = "Mật khẩu tối thiểu 8 ký tự"
  if (nu.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nu.email)) e.email = "Email chưa đúng dạng"
  if (!nu.roles.length) e.roles = "Chọn ít nhất một vai trò"
  else if (nu.roles.includes("head") && !nu.group) e.group = "Tổ trưởng chuyên môn cần chọn tổ ở ô “— Tổ —”"
  return e
}

// ĐĂNG NHẬP / ĐĂNG KÝ
/** Đổi mật khẩu (tài khoản đăng nhập bằng mật khẩu) */
export function ChangePassword() {
  const [f, setF] = useState({ current: "", password: "", password2: "" })
  const [msg, setMsg] = useState(""), [error, setError] = useState("")
  return (
    <section className={`${card} p-5 mt-6 max-w-lg`}>
      <h2 className="font-semibold text-gray-900 mb-3">Đổi mật khẩu</h2>
      <Err msg={error} /><Ok msg={msg} />
      <div className="space-y-2">
        {([["current", "Mật khẩu hiện tại"], ["password", "Mật khẩu mới (tối thiểu 8 ký tự)"], ["password2", "Nhập lại mật khẩu mới"]] as const).map(([k, l]) => (
          <div key={k}><label className={label} htmlFor={`cp-${k}`}>{l}</label><input id={`cp-${k}`} type="password" className={field} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
        ))}
      </div>
      <button onClick={async () => { setError(""); setMsg(""); if (f.password !== f.password2) return setError("Mật khẩu mới không khớp"); try { await changeMyPassword(f.current, f.password); setMsg("Đã đổi mật khẩu"); setF({ current: "", password: "", password2: "" }) } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={`${btnPrimary} mt-3`}>Đổi mật khẩu</button>
    </section>
  )
}

// TRANG BAN GIÁM HIỆU
export function PrincipalPage({ go }: { go: (p: string) => void }) {
  const { user } = useAuth()
  const [d, setD] = useState<PrincipalOverview | null>(null)
  const [error, setError] = useState("")
  const [approvalTab, setApprovalTab] = useState<keyof PrincipalApprovalCounts>("losses")
  const [approvalTabInit, setApprovalTabInit] = useState(false)
  const [pDlg, setPDlg] = useState<{ kind: "proposal"; id: string; approve: boolean } | { kind: "special"; id: string; approve: boolean } | null>(null)
  const [cDlg, setCDlg] = useState<ConfirmDialogState | null>(null)
  const [pNote, setPNote] = useState("")
  const [pBusy, setPBusy] = useState(false)
  const [pErr, setPErr] = useState("")
  const load = useCallback(() => { fetchPrincipalOverview().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const auditRows = d?.audits || []
  const counts: PrincipalApprovalCounts = d
    ? {
        losses: d.approvalCounts?.losses ?? d.losses.length,
        proposals: d.approvalCounts?.proposals ?? d.proposals.length,
        plans: d.approvalCounts?.plans ?? d.plans.length,
        disposals: d.approvalCounts?.disposals ?? d.disposals.length,
        special: d.approvalCounts?.special ?? d.special.filter((r) => r.userId !== user?.id).length,
        audits: d.approvalCounts?.audits ?? auditRows.length,
      }
    : { losses: 0, proposals: 0, plans: 0, disposals: 0, special: 0, audits: 0 }
  const total = d ? (d.approvalTotal ?? (counts.losses + counts.proposals + counts.plans + counts.disposals + counts.special + (counts.audits || 0))) : 0
  const approvalTabs: { key: keyof PrincipalApprovalCounts; label: string; route: string; count: number }[] = d
    ? [
        { key: "losses", label: "Xác nhận mất", route: "admin/xac-nhan-mat", count: counts.losses },
        { key: "proposals", label: "Đề xuất mua sắm", route: "admin/de-xuat", count: counts.proposals },
        { key: "special", label: "Mượn đặc biệt", route: "admin/muon-tra?filter=Chờ duyệt", count: counts.special },
        { key: "disposals", label: "Thanh lý / ghi giảm", route: "admin/ghi-giam", count: counts.disposals },
        { key: "plans", label: "Kế hoạch", route: "admin/ke-hoach", count: counts.plans },
        { key: "audits", label: "Kết quả kiểm kê", route: "admin/kiem-ke", count: counts.audits || 0 },
      ]
    : []
  useEffect(() => {
    if (!d || approvalTabInit) return
    const firstNonEmpty = (["losses", "proposals", "special", "disposals", "plans", "audits"] as const).find((k) => {
      if (k === "losses") return d.losses.length > 0
      if (k === "proposals") return d.proposals.length > 0
      if (k === "special") return d.special.length > 0
      if (k === "disposals") return d.disposals.length > 0
      if (k === "plans") return d.plans.length > 0
      return (d.audits || []).length > 0
    })
    if (firstNonEmpty) setApprovalTab(firstNonEmpty)
    setApprovalTabInit(true)
  }, [d, approvalTabInit])
  const activeApprovalGroup = approvalTabs.find((g) => g.key === approvalTab) || approvalTabs[0]
  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className="max-w-[1600px] mx-auto">
      <Head kicker="Trang Ban giám hiệu" title={d ? (total ? `${total} việc chờ thầy/cô quyết định` : "Không có việc chờ quyết định") : "Đang tải…"} />
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="ui-stat-grid">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-32 rounded-xl bg-gray-100 motion-safe:animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          <DashboardGrid className="ui-stat-grid">
            <StatCard icon={<CalendarDays size={20} />} label="Lượt mượn tháng này" value={d.stats.monthRecords} tone="neutral" onClick={() => go("admin/bao-cao?filter=month")} />
            <StatCard icon={<BookOpen size={20} />} label="Đang cho mượn" value={d.stats.borrowing} tone="neutral" onClick={() => go("admin/muon-tra?filter=Mượn")} />
            <StatCard icon={<ClockAlert size={20} />} label="Quá hạn trả" value={d.stats.overdue} tone={d.stats.overdue > 0 ? "danger" : "ok"} onClick={() => go("admin/muon-tra?filter=overdue")} />
            <StatCard icon={<ClipboardList size={20} />} label="Phiếu chờ duyệt" value={d.stats.pending} tone={d.stats.pending > 0 ? "warn" : "ok"} onClick={() => go("admin/muon-tra?filter=Chờ duyệt")} />
          </DashboardGrid>

          <section aria-label="Cần phê duyệt" className={`${card} overflow-hidden`}>
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold text-[#181a1f]">Cần phê duyệt</h2>
                <span className={`px-2 py-0.5 rounded text-xs font-bold tabular-nums ${total > 0 ? "bg-[#14264b] text-white" : "border border-[#e5e2da] bg-white text-[#555b66]"}`}>{total}</span>
              </div>
              {activeApprovalGroup && (
                <button type="button" onClick={() => go(activeApprovalGroup.route)} className="text-sm font-semibold text-[#14264b] hover:underline">
                  Xem tất cả →
                </button>
              )}
            </div>
            <div className="px-5 pt-3.5 pb-3 border-b border-[#e5e2da]/70">
              <div className="sm:hidden">
                <label className={label} htmlFor="approval-group">Nhóm cần phê duyệt</label>
                <select id="approval-group" className={field} value={approvalTab} onChange={(e) => setApprovalTab(e.target.value as keyof PrincipalApprovalCounts)}>
                  {approvalTabs.map((g) => <option key={g.key} value={g.key}>{g.label} ({g.count})</option>)}
                </select>
              </div>
              <div role="tablist" aria-label="Lọc mục cần phê duyệt" className="hidden sm:flex flex-wrap gap-1.5">
                {approvalTabs.map((g) => {
                  const active = approvalTab === g.key
                  return (
                    <button
                      key={g.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setApprovalTab(g.key)}
                      className={`inline-flex items-center gap-2 min-h-10 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors ${active ? "bg-[#14264b] text-white shadow-sm" : "bg-[#f7f6f2] text-[#181a1f] hover:bg-[#efede6] border border-[#e5e2da]"}`}
                    >
                      <span>{g.label}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${active ? "bg-white/20 text-white" : g.count > 0 ? "bg-[#14264b] text-white" : "bg-gray-200 text-gray-600"}`}>{g.count}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            <div role="tabpanel" className="p-5">
              {approvalTab === "losses" && (
                d.losses.length === 0 ? <p className="text-sm text-[#555b66]">Không có đề nghị xác nhận mất nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {d.losses.slice(0, 5).map((x) => (
                      <li key={x.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{x.name} × {x.quantity}</div><div className="text-xs text-gray-500">{x.source === "audit" ? `Kiểm kê: ${x.auditTitle}` : `Phiếu mượn của ${x.teacherName}`}{x.verification ? ` · đã xác minh: ${x.verification.findings || x.verification.searchScope}` : " · chưa ghi xác minh"}</div></div>
                        <div className="flex gap-2"><button onClick={() => setCDlg({ title: "Tìm thấy thiết bị", inputLabel: "Ghi chú (tìm thấy ở đâu…)", onConfirm: async (n) => { await rejectLoss(x.id, n); load() } })} className={`${btnGhost} min-h-[40px]`}>Tìm thấy</button><button onClick={() => setCDlg({ title: "Xác nhận mất thiết bị", inputLabel: "Ghi chú xác nhận mất (không bắt buộc)", danger: true, confirmText: "Xác nhận mất", onConfirm: async (n) => { await confirmLoss(x.id, n); load() } })} className="min-h-[40px] px-3.5 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold">Xác nhận mất</button></div>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {approvalTab === "proposals" && (
                d.proposals.length === 0 ? <p className="text-sm text-[#555b66]">Không có đề xuất mua sắm nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {d.proposals.slice(0, 5).map((p) => (
                      <li key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{p.userName}: {p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</div>{(p.headReviews || []).map((h) => <div key={h.group} className="text-xs mt-0.5"><span className="text-gray-500">{h.group}:</span> <strong className={h.opinion === "Đồng ý" ? "text-green-700" : "text-red-700"}>{h.opinion}</strong>{h.note ? <span className="text-gray-600"> – {h.note}</span> : null}</div>)}<div className="text-xs text-gray-500">{p.total.toLocaleString("vi-VN")} đ{p.purpose ? ` · ${p.purpose}` : ""}</div></div>
                        <div className="flex gap-2"><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "proposal", id: p.id, approve: false }) }} className={btnGhost}>Không duyệt</button><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "proposal", id: p.id, approve: true }) }} className={btnPrimary}>Duyệt</button></div>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {approvalTab === "special" && (
                d.special.length === 0 ? <p className="text-sm text-[#555b66]">Không có phiếu mượn dài ngày thiết bị giá trị cao nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {d.special.slice(0, 5).map((r) => (
                      <li key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{r.teacherName} · lớp {r.className}</div><div className="text-xs text-gray-500">{r.equipment} · {r.borrowDate} → {r.returnDate}</div></div>
                        {r.userId === user?.id ? (
                          <span className="text-xs text-gray-500 px-2 py-1">Phiếu của bạn</span>
                        ) : (
                          <div className="flex gap-2"><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "special", id: r.id, approve: false }) }} className={btnGhost}>Từ chối</button><button onClick={() => { setPNote("Ban giám hiệu đồng ý"); setPErr(""); setPDlg({ kind: "special", id: r.id, approve: true }) }} className={btnPrimary}>Duyệt</button></div>
                        )}
                      </li>
                    ))}
                  </ul>
                )
              )}
              {approvalTab === "disposals" && (
                d.disposals.length === 0 ? <p className="text-sm text-[#555b66]">Không có đề nghị thanh lý (ghi giảm) nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {d.disposals.slice(0, 5).map((x) => (
                      <li key={x.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{x.name} × {x.quantity}</div><div className="text-xs text-gray-500">{x.reason} · lập bởi {x.createdBy} · giá trị {x.value.toLocaleString("vi-VN")} đ{x.note ? ` · ${x.note}` : ""}</div></div>
                        <div className="flex gap-2"><button onClick={() => setCDlg({ title: "Không duyệt đề nghị thanh lý", inputLabel: "Lý do không duyệt", required: true, onConfirm: async (n) => { await decideDisposal(x.id, false, "", n); load() } })} className={btnGhost}>Không duyệt</button><button onClick={() => setCDlg({ title: "Duyệt đề nghị thanh lý", inputLabel: "Số quyết định thanh lý của Hiệu trưởng", required: true, onConfirm: async (no) => { await decideDisposal(x.id, true, no, ""); load() } })} className={btnPrimary}>Duyệt</button></div>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {approvalTab === "plans" && (
                d.plans.length === 0 ? <p className="text-sm text-[#555b66]">Không có kế hoạch nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {d.plans.slice(0, 5).map((p) => (
                      <li key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div><div className="font-medium text-gray-900 text-sm">{p.title}</div><div className="text-xs text-gray-500">Trình bởi {p.createdBy}{p.group ? ` · ${p.group}` : ""} · {vnTime(p.submittedAt)}</div></div>
                        <button onClick={() => go("admin/ke-hoach")} className={btnPrimary}>Mở để duyệt</button>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {approvalTab === "audits" && (
                auditRows.length === 0 ? <p className="text-sm text-[#555b66]">Không có kết quả kiểm kê nào chờ duyệt.</p> : (
                  <ul className="divide-y divide-gray-100 -my-2">
                    {auditRows.slice(0, 5).map((a) => (
                      <li key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-gray-900 text-sm">{a.title}</div>
                          <div className="text-xs text-gray-500">Hoàn tất {vnTime(a.finishedAt)} bởi {a.finishedBy || "—"} · Chênh lệch: {a.summary?.discrepancies ?? 0} (thiếu {a.summary?.missing ?? 0}, thừa {a.summary?.surplus ?? 0})</div>
                        </div>
                        <div className="flex gap-2">
                          <button onClick={() => setCDlg({ title: "Yêu cầu đối soát lại kiểm kê", inputLabel: "Lý do / yêu cầu đối soát", required: true, onConfirm: async (n) => { await decideAudit(a.id, false, n); load() } })} className={btnGhost}>Đối soát lại</button>
                          <button onClick={() => setCDlg({ title: "Phê duyệt kết quả kiểm kê", inputLabel: "Ghi chú phê duyệt (không bắt buộc)", confirmText: "Phê duyệt", onConfirm: async (n) => { await decideAudit(a.id, true, n); load() } })} className={btnPrimary}>Duyệt</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          </section>

          {(d.assetSummary || d.tt38Summary) && (
            <section aria-label="Giám sát tài sản và TT38" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {d.assetSummary && (
                <div className={`${card} p-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-bold text-[#181a1f]">Tổng quan tài sản toàn trường</h2>
                    <button type="button" onClick={() => go("admin/bao-cao")} className="text-xs font-semibold text-[#14264b] hover:underline">Xem báo cáo</button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
                    <div><div className="text-lg font-bold tabular-nums text-[#181a1f]">{d.assetSummary.types}</div><div className="text-xs text-[#555b66]">Loại TB</div></div>
                    <div><div className="text-lg font-bold tabular-nums text-emerald-700">{d.assetSummary.good}</div><div className="text-xs text-[#555b66]">Đang tốt</div></div>
                    <div><div className="text-lg font-bold tabular-nums text-amber-700">{d.assetSummary.broken}</div><div className="text-xs text-[#555b66]">Hỏng</div></div>
                    <div><div className="text-lg font-bold tabular-nums text-blue-700">{d.assetSummary.repair}</div><div className="text-xs text-[#555b66]">Đang sửa</div></div>
                    <div><div className="text-lg font-bold tabular-nums text-rose-700">{d.assetSummary.lost}</div><div className="text-xs text-[#555b66]">Mất</div></div>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[#e5e2da] text-xs text-[#555b66] flex flex-wrap items-center justify-between gap-2">
                    <span>Tổng nguyên giá ước tính: <strong className="text-[#14264b] tabular-nums">{d.assetSummary.totalValue.toLocaleString("vi-VN")} đ</strong></span>
                  </div>
                </div>
              )}
              {d.tt38Summary && (
                <div className={`${card} p-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-bold text-[#181a1f]">Đáp ứng danh mục tối thiểu (TT 38)</h2>
                    <button type="button" onClick={() => go("admin/toi-thieu")} className="text-xs font-semibold text-[#14264b] hover:underline">Chi tiết TT38</button>
                  </div>
                  <div className="flex items-end justify-between gap-4 mb-2">
                    <div className="text-3xl font-bold tabular-nums text-[#14264b]">{d.tt38Summary.rate}%</div>
                    <div className="text-xs text-[#555b66] tabular-nums">Đủ {d.tt38Summary.ok}/{d.tt38Summary.total} · Thiếu {d.tt38Summary.lacking} · Chưa có {d.tt38Summary.notHave}</div>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-[#efede6] overflow-hidden">
                    <div className="h-full bg-[#14264b] transition-all" style={{ width: `${Math.min(100, Math.max(0, d.tt38Summary.rate))}%` }} />
                  </div>
                </div>
              )}
            </section>
          )}

          {(d.byGroup?.length || 0) > 0 && (
            <DashboardGrid>
              <Panel title="Hiệu quả sử dụng thiết bị theo tổ" count={d.byGroup!.length} className="md:col-span-2 xl:col-span-12">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="bg-gray-50">{["Tổ chuyên môn", "Lượt mượn", "Số GV", "Tiết thực hành", "Trả trễ"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-gray-50">
                      {d.byGroup!.map((g) => (
                        <tr key={g.group}>
                          <td className="px-3 py-2 font-medium text-gray-900">{g.group}</td>
                          <td className="px-3 py-2 font-semibold tabular-nums">{g.records}</td>
                          <td className="px-3 py-2 tabular-nums">{g.teachers}</td>
                          <td className="px-3 py-2 font-semibold tabular-nums">{g.practice}</td>
                          <td className={`px-3 py-2 tabular-nums ${g.late ? "text-rose-600 font-semibold" : "text-gray-500"}`}>{g.late}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </DashboardGrid>
          )}

          {d.directEdits.length > 0 && (
            <DashboardGrid>
              <Panel title="Giám sát: sửa tay làm giảm số lượng (30 ngày qua)" count={d.directEdits.length} className="md:col-span-2 xl:col-span-12">
                <ul className="divide-y divide-gray-50 text-sm -my-2">
                  {d.directEdits.slice(0, 5).map((x) => (
                    <li key={x.id} className="py-2 flex flex-wrap justify-between gap-2">
                      <span>{x.name} · {Object.entries(x.diff).map(([k, v]) => `${k.replace("qty", "")}: ${v > 0 ? "+" : ""}${v}`).join(", ")}</span>
                      <span className="text-xs text-gray-500">{x.by} · {vnTime(x.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </DashboardGrid>
          )}
        </div>
      )}
      {pDlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="bgh-dlg-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !pBusy) setPDlg(null) }} onClick={(e) => { if (e.target === e.currentTarget && !pBusy) setPDlg(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="bgh-dlg-title" className="text-base font-bold text-gray-900">
              {pDlg.kind === "proposal" ? (pDlg.approve ? "Duyệt đề xuất mua sắm" : "Không duyệt đề xuất mua sắm") : (pDlg.approve ? "Duyệt phiếu mượn dài ngày" : "Từ chối phiếu mượn dài ngày")}
            </h3>
            <div>
              <label htmlFor="bgh-dlg-note" className="block text-xs font-medium text-gray-700 mb-1">
                {pDlg.kind === "proposal" ? (pDlg.approve ? "Ý kiến (có thể để trống)" : "Lý do không duyệt") : (pDlg.approve ? "Ghi chú duyệt" : "Lý do từ chối")}
              </label>
              <input id="bgh-dlg-note" className={field} value={pNote} onChange={(e) => setPNote(e.target.value)} />
            </div>
            {pErr && <div className="text-xs text-rose-600 font-medium">{pErr}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={pBusy} onClick={() => setPDlg(null)} className={btnGhost}>Hủy</button>
              <button
                type="button"
                disabled={pBusy}
                onClick={async () => {
                  setPBusy(true); setPErr("")
                  try {
                    if (pDlg.kind === "proposal") await decideProposal(pDlg.id, pDlg.approve, pNote)
                    else if (pDlg.approve) await updateRecordStatus(pDlg.id, "Đã duyệt", undefined, pNote.trim() || "Ban giám hiệu đồng ý")
                    else await updateRecordStatus(pDlg.id, "Từ chối", pNote)
                    setPDlg(null); load()
                  } catch (e) { setPErr(e instanceof Error ? e.message : "Lỗi") }
                  finally { setPBusy(false) }
                }}
                className={btnPrimary}
              >
                {pBusy ? "Đang xử lý…" : "Xác nhận"}
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog state={cDlg} onClose={() => setCDlg(null)} />
    </div></main>
  )
}

// TRANG TỔ TRƯỞNG CHUYÊN MÔN
export function HeadPage({ WeekGrid }: { WeekGrid: (p: { records: BorrowRecord[] }) => React.ReactElement }) {
  const { user } = useAuth()
  const [d, setD] = useState<HeadOverview | null>(null)
  const [subject, setSubject] = useState("")
  const [tab, setTab] = useState<"overview" | "shortages" | "proposals">("overview")
  const [error, setError] = useState("")
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [issueDlg, setIssueDlg] = useState<{ item: ShortageItem; qty: number; note: string; err: string; busy: boolean } | null>(null)
  const [maintDlg, setMaintDlg] = useState<{ item: ShortageItem; qty: number; kind: "Sửa chữa" | "Bảo dưỡng"; note: string; err: string; busy: boolean } | null>(null)
  const [planDlg, setPlanDlg] = useState<{ term: "HK1" | "HK2" | "Cả năm"; targets: Record<string, number>; err: string; busy: boolean } | null>(null)
  const [aggIds, setAggIds] = useState<string[]>([])
  const [issueOk, setIssueOk] = useState("")
  const submitIssue = async () => {
    if (!issueDlg) return
    const qty = Math.floor(Number(issueDlg.qty) || 0)
    const note = issueDlg.note.trim()
    if (qty < 1 || qty > issueDlg.item.qtyGood) { setIssueDlg({ ...issueDlg, err: `Số lượng từ 1 đến ${issueDlg.item.qtyGood}.` }); return }
    if (!note) { setIssueDlg({ ...issueDlg, err: "Ghi mô tả tình trạng hỏng." }); return }
    setIssueDlg({ ...issueDlg, busy: true, err: "" })
    try {
      await reportIssue(issueDlg.item.id, qty, note)
      setIssueOk(`Đã báo hỏng ${qty} “${issueDlg.item.name}” cho nhân viên thiết bị.`)
      setIssueDlg(null)
    } catch (e) { setIssueDlg((cur) => (cur ? { ...cur, busy: false, err: e instanceof Error ? e.message : "Lỗi báo hỏng" } : null)) }
  }
  const submitMaint = async () => {
    if (!maintDlg) return
    const qty = Math.floor(Number(maintDlg.qty) || 0)
    const note = maintDlg.note.trim()
    if (qty < 1) { setMaintDlg({ ...maintDlg, err: "Số lượng tối thiểu là 1." }); return }
    if (!note) { setMaintDlg({ ...maintDlg, err: "Ghi nội dung đề nghị bảo trì." }); return }
    setMaintDlg({ ...maintDlg, busy: true, err: "" })
    try {
      await requestMaintenance({ equipmentId: maintDlg.item.id, quantity: qty, kind: maintDlg.kind, note })
      setIssueOk(`Đã gửi đề nghị ${maintDlg.kind.toLowerCase()} ${qty} “${maintDlg.item.name}” cho nhân viên thiết bị.`)
      setMaintDlg(null)
      loadHead()
    } catch (e) { setMaintDlg((cur) => (cur ? { ...cur, busy: false, err: e instanceof Error ? e.message : "Lỗi gửi đề nghị" } : null)) }
  }
  const loadHead = useCallback(() => { fetchHeadOverview().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { loadHead() }, [loadHead])
  const submitGroupPlan = async (autoSubmit: boolean) => {
    if (!planDlg || !d) return
    setPlanDlg({ ...planDlg, busy: true, err: "" })
    try {
      const created = await createPlan({ scope: "group", term: planDlg.term, practiceTargets: planDlg.targets, sections: { chiTieu: d.subjects.map((s) => `${s.name}: ${planDlg.targets[s.id] || 0} tiết`).join("; ") } })
      if (autoSubmit) await submitPlan(created.id)
      setIssueOk(autoSubmit ? `Đã lập và trình duyệt kế hoạch ${planDlg.term} của tổ.` : `Đã lưu nháp kế hoạch ${planDlg.term} của tổ.`)
      setPlanDlg(null)
      loadHead()
    } catch (e) { setPlanDlg((cur) => (cur ? { ...cur, busy: false, err: e instanceof Error ? e.message : "Lỗi lập kế hoạch" } : null)) }
  }
  const aggregateSelected = async () => {
    if (aggIds.length < 2) return
    setError(""); setIssueOk("")
    try {
      await aggregateHeadProposals(aggIds)
      setAggIds([])
      setIssueOk(`Đã tổng hợp ${aggIds.length} đề xuất thành 1 đề xuất chung của tổ.`)
      loadHead()
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi tổng hợp đề xuất") }
  }
  // Tổ trưởng cho ý kiến về đề xuất của tổ; Ban giám hiệu thấy ý kiến này khi duyệt
  const review = (id: string, opinion: "Đồng ý" | "Không đồng ý") => setDlg({
    title: opinion === "Không đồng ý" ? "Không đồng ý đề xuất" : "Đồng ý đề xuất",
    inputLabel: opinion === "Không đồng ý" ? "Lý do không đồng ý" : "Ghi chú (không bắt buộc)",
    required: opinion === "Không đồng ý",
    danger: opinion === "Không đồng ý",
    confirmText: opinion,
    onConfirm: async (note) => {
      setError("")
      try { await reviewProposal(id, opinion, note || ""); loadHead() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
    },
  })
  const recs = useMemo(() => (d?.records || []).filter((r) => !subject || r.subjectId === subject), [d, subject])
  const filteredShortages = useMemo(() => (d?.shortages || []).filter((x) => !subject || x.subjectId === subject), [d, subject])
  const filteredProposals = useMemo(() => (d?.proposals || []).filter((p) => !subject || p.items.some((i) => i.subjectId === subject)), [d, subject])
  const subjectName = useCallback((id: string) => d?.subjects.find((s) => s.id === id)?.name || id, [d])
  const byTeacher = useMemo(() => {
    const m = new Map<string, { n: number; late: number; practice: number }>()
    for (const r of recs) { if (r.status === "Từ chối") continue; const x = m.get(r.teacherName) || { n: 0, late: 0, practice: 0 }; x.n++; if (r.usageType === "Thực hành") x.practice++; m.set(r.teacherName, x) }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n)
  }, [recs])
  const printBook = () => printDoc(`SỔ MƯỢN TRẢ THIẾT BỊ – ${(d?.group || "").toUpperCase()}`, `${subject ? d?.subjects.find((s) => s.id === subject)?.name : "Tất cả môn của tổ"}`,
    ["STT", "Giáo viên", "Môn", "Lớp", "Ngày mượn", "Tiết", "Thiết bị", "Bài dạy", "Loại tiết", "Trạng thái", "Ký"],
    recs.filter((r) => r.status !== "Từ chối").map((r, i) => [i + 1, r.teacherName, r.subjectName || "", r.className, r.borrowDate, r.period || "", r.equipment, r.lessonName || "", r.usageType || "", r.status, ""]), true)
  const exportHeadExcel = () => d && exportExcel(`Bao-cao-to_${(d.group || "to").replace(/\s+/g, "-")}.xlsx`, [
    { name: "Tổng hợp tổ", rows: recs.filter((r) => r.status !== "Từ chối").map((r) => ({ "Giáo viên": r.teacherName, "Môn": r.subjectName || "", "Lớp": r.className, "Ngày mượn": r.borrowDate, "Tiết": r.period || "", "Thiết bị": r.equipment, "Bài dạy": r.lessonName || "", "Loại tiết": r.usageType || "", "Trạng thái": r.status })) },
    { name: "Theo giáo viên", rows: byTeacher.map(([name, x]) => ({ "Giáo viên": name, "Lượt mượn": x.n, "Tiết thực hành": x.practice })) },
    { name: "Thiết bị thiếu – hỏng", rows: filteredShortages.map((x) => ({ "Thiết bị": x.name, "Môn": subjectName(x.subjectId), "Còn tốt": x.qtyGood, "Hỏng": x.broken, "Mất": x.lost, "Đang sửa": x.qtyRepair ?? 0, "Cần bổ sung": x.netShortage ?? x.needed, "Ghi chú": x.reason })) },
  ])
  const pending = recs.filter((r) => r.status === "Chờ duyệt")
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
  const pendingOverdue = pending.filter((r) => r.borrowDate && r.borrowDate.split("/").reverse().join("-") < todayIso).length
  const overdue = recs.filter((r) => r.status === "Mượn" && r.returnDate && r.returnDate.split("/").reverse().join("-") < todayIso)
  const loans = recs.filter((r) => r.status !== "Từ chối")
  const [detail, setDetail] = useState<"loans" | "pending" | "overdue" | "teachers" | null>(null)
  const detailOpener = useRef<HTMLElement | null>(null)
  const selectedRecords = detail === "pending" ? pending : detail === "overdue" ? overdue : loans
  const detailTitle = detail === "pending" ? "Phiếu đang chờ duyệt" : detail === "overdue" ? "Phiếu quá hạn trả" : "Phiếu mượn của tổ"
  const openDetail = (key: NonNullable<typeof detail>) => {
    detailOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDetail(key)
    requestAnimationFrame(() => document.getElementById("head-detail-close")?.focus())
  }
  const closeDetail = () => {
    setDetail(null)
    detailOpener.current?.focus()
  }
  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className="max-w-[1600px] mx-auto">
      <Head kicker={`Trang tổ trưởng · ${user?.name}`} title={d ? (d.group || "Chưa được gán tổ") : "Đang tải…"} right={d ? <div className="flex flex-wrap gap-2"><button onClick={exportHeadExcel} className={btnGhost}>Xuất Excel báo cáo tổ</button><button onClick={printBook} className={btnGhost}>In sổ mượn trả của tổ</button></div> : undefined} />
      <Err msg={error} />
      <Ok msg={issueOk} />
      {issueDlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="head-issue-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !issueDlg.busy) setIssueDlg(null) }} onClick={(e) => { if (e.target === e.currentTarget && !issueDlg.busy) setIssueDlg(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="head-issue-title" className="text-base font-bold text-gray-900">Báo hỏng thiết bị</h3>
            <p className="text-sm text-gray-600">{issueDlg.item.name} · đang tốt <strong>{issueDlg.item.qtyGood}</strong></p>
            <div>
              <label htmlFor="head-issue-qty" className={label}>Số lượng hỏng</label>
              <input id="head-issue-qty" type="number" min={1} max={issueDlg.item.qtyGood} className={field} value={issueDlg.qty} onChange={(e) => setIssueDlg({ ...issueDlg, qty: Math.max(1, Math.min(issueDlg.item.qtyGood, Math.floor(Number(e.target.value) || 1))), err: "" })} />
            </div>
            <div>
              <label htmlFor="head-issue-note" className={label}>Mô tả tình trạng hỏng *</label>
              <textarea id="head-issue-note" rows={3} className={field} value={issueDlg.note} onChange={(e) => setIssueDlg({ ...issueDlg, note: e.target.value, err: "" })} placeholder="VD: Nứt ống, hỏng khóa van…" />
            </div>
            {issueDlg.err && <div role="alert" className="text-xs text-rose-600 font-medium">{issueDlg.err}</div>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={issueDlg.busy} onClick={() => setIssueDlg(null)} className={btnGhost}>Hủy</button>
              <button type="button" disabled={issueDlg.busy} onClick={submitIssue} className={btnPrimary}>{issueDlg.busy ? "Đang gửi…" : "Gửi báo hỏng"}</button>
            </div>
          </div>
        </div>
      )}
      {!d && !error && (
        <DashboardGrid className="ui-stat-grid">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-32 rounded-xl bg-gray-100 motion-safe:animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Mục trang tổ trưởng" className="flex flex-wrap gap-1.5">
              {([
                ["overview", "Tổng quan & Lịch tuần", pending.length],
                ["shortages", "Thiết bị thiếu & Bảo trì", filteredShortages.length],
                ["proposals", "Đề xuất & Kế hoạch", filteredProposals.length],
              ] as const).map(([k, lbl, cnt]) => {
                const active = tab === k
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(k)}
                    className={`inline-flex items-center gap-2 min-h-10 px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors ${active ? "bg-[#14264b] text-white shadow-sm" : "bg-white text-[#181a1f] hover:bg-[#efede6] border border-[#e5e2da]"}`}
                  >
                    <span>{lbl}</span>
                    {cnt > 0 && <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${active ? "bg-white/20 text-white" : "bg-[#f7f6f2] text-[#14264b] border border-[#e5e2da]"}`}>{cnt}</span>}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setSubject("")} aria-pressed={!subject} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${!subject ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700"}`}>Cả tổ</button>
              {d.subjects.map((s) => <button key={s.id} onClick={() => setSubject(s.id)} aria-pressed={subject === s.id} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${subject === s.id ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700"}`}>{s.name}</button>)}
            </div>
          </div>

          {tab === "overview" && (
            <div role="tabpanel" className="space-y-6">
              <DashboardGrid className="ui-stat-grid">
                <StatCard icon={<BookOpen size={20} />} label="Phiếu mượn của tổ" value={loans.length} onClick={() => openDetail("loans")} />
                <StatCard icon={<ClipboardList size={20} />} label="Chờ duyệt" value={pending.length} sub={pendingOverdue > 0 ? `${pendingOverdue} phiếu đã quá ngày` : undefined} tone={pending.length > 0 ? "warn" : "ok"} onClick={() => openDetail("pending")} />
                <StatCard icon={<ClockAlert size={20} />} label="Quá hạn trả" value={overdue.length} tone={overdue.length > 0 ? "danger" : "ok"} onClick={() => openDetail("overdue")} />
                <StatCard icon={<Users size={20} />} label="Giáo viên có phiếu" value={byTeacher.length} onClick={() => openDetail("teachers")} />
              </DashboardGrid>

              {detail && (
                <div id="head-summary-detail" className="scroll-mt-20 rounded-xl">
                  <div className="flex justify-end mb-2">
                    <button id="head-detail-close" type="button" className={btnGhost} onClick={closeDetail}>Đóng danh sách</button>
                  </div>
                  {detail === "teachers" ? (
                    <Panel title="Sử dụng thiết bị theo giáo viên" count={byTeacher.length} emptyText="Chưa có giáo viên đăng ký">
                      {byTeacher.length > 0 && (
                        <div className="max-h-80 overflow-auto">
                          <table className="w-full text-sm">
                            <thead><tr className="bg-gray-50">{["Giáo viên", "Số phiếu", "Tiết thực hành"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                            <tbody className="divide-y divide-gray-50">{byTeacher.map(([n, x]) => <tr key={n}><td className="px-3 py-2">{n}</td><td className="px-4 py-3 font-semibold">{x.n}</td><td className="px-3 py-2">{x.practice}</td></tr>)}</tbody>
                          </table>
                        </div>
                      )}
                    </Panel>
                  ) : (
                    <Panel title={detailTitle} count={selectedRecords.length} emptyText="Không có phiếu phù hợp">
                      {selectedRecords.length > 0 && (
                        <ul className="max-h-80 overflow-auto divide-y divide-gray-100">
                          {selectedRecords.map((r) => (
                            <li key={r.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
                              <div>
                                <p className="font-semibold">{r.teacherName} · {r.className} · {r.code || r.subjectName}</p>
                                <p className="text-slate-600">{r.equipment}</p>
                              </div>
                              <div className="text-right">
                                <p>{r.status === "Mượn" ? "Đang mượn" : r.status}</p>
                                <p className="text-slate-600">{r.borrowDate} {r.period} · Hạn trả {r.returnDate}</p>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Panel>
                  )}
                </div>
              )}
              <WeekGrid records={recs} />
            </div>
          )}

          {tab === "shortages" && (
            <div role="tabpanel" className="space-y-6">
              <div id="head-shortages">
                <Panel title="Thiết bị thiếu / hỏng của tổ" count={filteredShortages.length} emptyText="Không có thiết bị thiếu hoặc hỏng">
                  {filteredShortages.length > 0 && (<>
                    <div className="sm:hidden divide-y divide-gray-100">
                      {filteredShortages.map((x) => (
                        <div key={x.id} className="py-3 space-y-1 text-sm">
                          <div className="font-semibold text-gray-900">{x.name}</div>
                          <div className="text-xs text-gray-500">{subjectName(x.subjectId)}</div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700 tabular-nums">
                            <span>Còn tốt: <strong>{x.qtyGood}</strong></span>
                            <span>Hỏng: <strong>{x.broken}</strong></span>
                            <span>Mất: <strong>{x.lost}</strong></span>
                            <span>Đang sửa: <strong>{x.qtyRepair ?? 0}</strong></span>
                            <span className="text-rose-700">Cần bổ sung: <strong>{x.netShortage ?? x.needed}</strong></span>
                          </div>
                          {x.reason && <div className="text-xs text-gray-500">{x.reason}</div>}
                          {x.qtyGood > 0 && <button type="button" onClick={() => { setIssueOk(""); setIssueDlg({ item: x, qty: 1, note: "", err: "", busy: false }) }} className="mt-1 text-xs font-semibold text-[#14264b] hover:underline">Báo hỏng</button>}
                        </div>
                      ))}
                    </div>
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead><tr className="bg-gray-50">{["Thiết bị", "Môn", "Còn tốt", "Hỏng / Mất", "Đang sửa", "Cần bổ sung", "Ghi chú", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
                        <tbody className="divide-y divide-gray-50">
                          {filteredShortages.map((x) => (
                            <tr key={x.id}>
                              <td className="px-3 py-2 font-medium text-gray-900">{x.name}</td>
                              <td className="px-3 py-2 whitespace-nowrap text-gray-700">{subjectName(x.subjectId)}</td>
                              <td className="px-3 py-2 tabular-nums">{x.qtyGood}</td>
                              <td className="px-3 py-2 tabular-nums whitespace-nowrap">{x.broken} / {x.lost}</td>
                              <td className="px-3 py-2 tabular-nums">{x.qtyRepair ?? 0}</td>
                              <td className="px-3 py-2 tabular-nums font-semibold text-rose-700">{x.netShortage ?? x.needed}</td>
                              <td className="px-3 py-2 text-xs text-gray-600">{x.reason}</td>
                              <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                                {x.qtyGood > 0 && <button type="button" onClick={() => { setIssueOk(""); setIssueDlg({ item: x, qty: 1, note: "", err: "", busy: false }) }} className="text-xs font-semibold text-[#14264b] hover:underline">Báo hỏng</button>}
                                <button type="button" onClick={() => { setIssueOk(""); setMaintDlg({ item: x, qty: Math.max(1, x.broken || 1), kind: "Sửa chữa", note: "", err: "", busy: false }) }} className="text-xs font-semibold text-amber-800 hover:underline">Đề nghị bảo trì</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>)}
                </Panel>
              </div>
              <Panel title="Kiểm kê & Đề nghị bảo trì của tổ" count={(d.audits || []).length + (d.maintenanceRequests || []).length} emptyText="Chưa có kiểm kê hoặc đề nghị bảo trì">
                {(d.audits || []).length > 0 && (
                  <div className="mb-3">
                    <div className="text-xs font-semibold text-gray-500 uppercase mb-1.5">Kết quả kiểm kê (chỉ xem)</div>
                    <ul className="divide-y divide-gray-50 text-xs">
                      {(d.audits || []).slice(0, 4).map((a) => (
                        <li key={a.id} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="font-medium text-gray-900">{a.title}</span>
                          <span className="text-gray-600 tabular-nums">Lệch {a.discrepancies} · {a.approvalStatus}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(d.maintenanceRequests || []).length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-gray-500 uppercase mb-1.5">Bảo trì / đề nghị bảo trì</div>
                    <ul className="divide-y divide-gray-50 text-xs">
                      {(d.maintenanceRequests || []).slice(0, 5).map((m) => (
                        <li key={m.id} className="py-1.5 flex items-center justify-between gap-2">
                          <span><strong>{m.name}</strong> × {m.quantity} · {m.kind}</span>
                          <GenericStatusBadge status={m.status} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Panel>
            </div>
          )}

          {tab === "proposals" && (
            <div role="tabpanel" className="space-y-6">
              <Panel title="Đề xuất mua sắm của tổ" count={filteredProposals.length} emptyText="Chưa có đề xuất">
                {filteredProposals.filter((p) => p.status === "Chờ duyệt" && !p.aggregatedByGroup?.[d.group]).length >= 2 && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 bg-[#faf9f5] border border-[#e5e2da] rounded-md px-3 py-2 text-xs">
                    <span className="text-[#555b66]">Chọn ≥ 2 đề xuất chờ duyệt để tổng hợp thành 1 đề xuất chung của tổ (đã chọn: <strong>{aggIds.length}</strong>).</span>
                    <button type="button" disabled={aggIds.length < 2} onClick={aggregateSelected} className="px-3 py-1.5 rounded-md bg-[#14264b] text-white font-semibold disabled:opacity-40">Tổng hợp ({aggIds.length})</button>
                  </div>
                )}
                {filteredProposals.length > 0 && (<>
                  <div className="sm:hidden divide-y divide-gray-100">
                    {filteredProposals.map((p) => {
                      const mine = (p.headReviews || []).find((x) => x.group === d.group)
                      const aggDone = !!p.aggregatedByGroup?.[d.group]
                      return (
                        <div key={p.id} className="p-4 space-y-2 text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <label className="inline-flex items-center gap-2 font-semibold text-gray-900">
                              {p.status === "Chờ duyệt" && !aggDone && <input type="checkbox" checked={aggIds.includes(p.id)} onChange={(e) => setAggIds((cur) => e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id))} />}
                              <span>{p.userName}</span>
                            </label>
                            <GenericStatusBadge status={aggDone ? "Đã tổng hợp" : p.status} tone={p.status === "Đã duyệt" ? "blue" : undefined} />
                          </div>
                          <div className="text-gray-700">{p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</div>
                          <div className="text-xs text-gray-500">Dự kiến: <strong className="text-gray-900">{p.total.toLocaleString("vi-VN")} đ</strong></div>
                          {mine ? (
                            <div className="text-xs"><strong className={mine.opinion === "Đồng ý" ? "text-green-700" : "text-red-700"}>{mine.opinion}</strong>{mine.note ? ` – ${mine.note}` : ""}</div>
                          ) : p.status === "Chờ duyệt" ? (
                            <div className="flex gap-2 pt-1">
                              <button onClick={() => review(p.id, "Đồng ý")} className="min-h-[40px] flex-1 px-4 py-3 rounded-lg bg-[#14264b] text-white text-xs font-semibold">Đồng ý</button>
                              <button onClick={() => review(p.id, "Không đồng ý")} className="min-h-[40px] flex-1 px-4 py-3 rounded-lg bg-gray-100 text-gray-700 text-xs font-semibold">Không đồng ý</button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                  <div className="hidden sm:block overflow-x-auto"><table className="w-full text-sm"><thead><tr className="bg-gray-50">{["Chọn", "Người đề xuất", "Thiết bị", "Dự kiến", "Trạng thái", "Ý kiến của tổ"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-gray-50">{filteredProposals.map((p) => { const aggDone = !!p.aggregatedByGroup?.[d.group]; return <tr key={p.id}><td className="px-3 py-2">{p.status === "Chờ duyệt" && !aggDone ? <input type="checkbox" aria-label={`Chọn đề xuất của ${p.userName}`} checked={aggIds.includes(p.id)} onChange={(e) => setAggIds((cur) => e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id))} /> : ""}</td><td className="px-3 py-2">{p.userName}</td><td className="px-3 py-2">{p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</td><td className="px-4 py-3 whitespace-nowrap">{p.total.toLocaleString("vi-VN")} đ</td><td className="px-4 py-3 text-xs font-semibold">{aggDone ? "Đã tổng hợp (tổ)" : p.status}</td><td className="px-4 py-3 text-xs">{(() => { const mine = (p.headReviews || []).find((x) => x.group === d.group); return mine ? <span><strong className={mine.opinion === "Đồng ý" ? "text-green-700" : "text-red-700"}>{mine.opinion}</strong>{mine.note ? ` – ${mine.note}` : ""}</span> : p.status === "Chờ duyệt" && !aggDone ? <span className="flex gap-1.5"><button onClick={() => review(p.id, "Đồng ý")} className="px-2 py-1 rounded-md bg-[#14264b] text-white font-semibold">Đồng ý</button><button onClick={() => review(p.id, "Không đồng ý")} className="px-2 py-1 rounded-md bg-gray-100 font-semibold">Không đồng ý</button></span> : "—" })()}</td></tr> })}</tbody></table></div>
                </>)}
              </Panel>
              <Panel title="Kế hoạch học kỳ & Tiến độ thực hành" count={(d.plans || []).length} emptyText="Chưa có kế hoạch học kỳ của tổ">
                <div className="mb-3 flex justify-end">
                  <button type="button" onClick={() => setPlanDlg({ term: "HK1", targets: Object.fromEntries(d.subjects.map((s) => [s.id, 10])), err: "", busy: false })} className="px-3 py-1.5 rounded-md bg-[#14264b] text-white text-xs font-semibold">+ Lập kế hoạch học kỳ</button>
                </div>
                {(d.practiceProgress || []).length > 0 && (
                  <div className="space-y-2 mb-4">
                    {(d.practiceProgress || []).filter((x) => !subject || x.subjectId === subject).map((row) => {
                      const pct = row.target > 0 ? Math.min(100, Math.round((row.actual / row.target) * 100)) : 0
                      return (
                        <div key={row.subjectId} className="text-xs">
                          <div className="flex justify-between mb-1"><span className="font-medium text-gray-800">{row.subjectName}</span><span className="tabular-nums text-gray-600">{row.actual}{row.target > 0 ? ` / ${row.target} tiết (${pct}%)` : " tiết thực hành"}</span></div>
                          <div className="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div className="h-full bg-[#14264b]" style={{ width: `${row.target > 0 ? pct : (row.actual > 0 ? 100 : 0)}%` }} /></div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {(d.plans || []).length > 0 && (
                  <ul className="divide-y divide-gray-50 text-xs">
                    {(d.plans || []).slice(0, 5).map((p) => (
                      <li key={p.id} className="py-2 flex items-center justify-between gap-2">
                        <div><div className="font-medium text-gray-900">{p.title}</div><div className="text-gray-500">{p.term || "Cả năm"} · {p.schoolYear}</div></div>
                        <div className="flex items-center gap-2">
                          <GenericStatusBadge status={p.status} />
                          {(p.status === "Nháp" || p.status === "Trả lại") && <button type="button" onClick={async () => { try { await submitPlan(p.id); setIssueOk("Đã gửi BGH duyệt kế hoạch"); loadHead() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className="text-[#14264b] font-semibold hover:underline">Gửi duyệt</button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          )}
        </div>
      )}
      {maintDlg && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-base font-bold text-gray-900">Đề nghị bảo trì thiết bị tổ</h3>
            <p className="text-sm text-gray-600">{maintDlg.item.name}</p>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={label}>Hình thức</label><select className={field} value={maintDlg.kind} onChange={(e) => setMaintDlg({ ...maintDlg, kind: e.target.value as "Sửa chữa" | "Bảo dưỡng" })}><option>Sửa chữa</option><option>Bảo dưỡng</option></select></div>
              <div><label className={label}>Số lượng</label><input type="number" min={1} className={field} value={maintDlg.qty} onChange={(e) => setMaintDlg({ ...maintDlg, qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></div>
            </div>
            <div><label className={label}>Nội dung đề nghị *</label><textarea rows={3} className={field} value={maintDlg.note} onChange={(e) => setMaintDlg({ ...maintDlg, note: e.target.value, err: "" })} placeholder="VD: Bảo dưỡng định kỳ trước HK2…" /></div>
            {maintDlg.err && <div role="alert" className="text-xs text-rose-600 font-medium">{maintDlg.err}</div>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={maintDlg.busy} onClick={() => setMaintDlg(null)} className={btnGhost}>Hủy</button>
              <button type="button" disabled={maintDlg.busy} onClick={submitMaint} className={btnPrimary}>{maintDlg.busy ? "Đang gửi…" : "Gửi đề nghị"}</button>
            </div>
          </div>
        </div>
      )}
      {planDlg && d && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-base font-bold text-gray-900">Lập kế hoạch sử dụng thiết bị theo học kỳ</h3>
            <div><label className={label}>Học kỳ</label><select className={field} value={planDlg.term} onChange={(e) => setPlanDlg({ ...planDlg, term: e.target.value as "HK1" | "HK2" | "Cả năm" })}><option value="HK1">HK1</option><option value="HK2">HK2</option><option value="Cả năm">Cả năm</option></select></div>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-gray-600">Chỉ tiêu số tiết thực hành theo môn</div>
              {d.subjects.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{s.name}</span>
                  <input type="number" min={0} max={500} className="w-24 border border-[#d6d2c8] rounded-md px-2.5 py-1.5 text-sm text-right" value={planDlg.targets[s.id] ?? 0} onChange={(e) => setPlanDlg({ ...planDlg, targets: { ...planDlg.targets, [s.id]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} />
                </div>
              ))}
            </div>
            {planDlg.err && <div role="alert" className="text-xs text-rose-600 font-medium">{planDlg.err}</div>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={planDlg.busy} onClick={() => setPlanDlg(null)} className={btnGhost}>Hủy</button>
              <button type="button" disabled={planDlg.busy} onClick={() => submitGroupPlan(false)} className={btnGhost}>Lưu nháp</button>
              <button type="button" disabled={planDlg.busy} onClick={() => submitGroupPlan(true)} className={btnPrimary}>Lưu & Gửi BGH duyệt</button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
    </div></main>
  )
}

// QUẢN TRỊ HỆ THỐNG: NGƯỜI DÙNG VÀ PHÂN QUYỀN
export function UsersTab({ initialFilter = "", onClearFilter }: { initialFilter?: string; onClearFilter: () => void }) {
  const { user: me } = useAuth()
  const [uDlg, setUDlg] = useState<ConfirmDialogState | null>(null)
  const [d, setD] = useState<{ users: AppUser[]; roles: Record<string, string>; groups: string[]; positions?: string[]; subjects?: { id: string; name: string }[]; assignmentOnly?: boolean; logs: RoleLog[]; testAccounts: boolean } | null>(null)
  const [q, setQ] = useState("")
  const [limit, setLimit] = useState(20)
  const [draft, setDraft] = useState<Record<string, { roles: string[]; group: string; position: string; subjects: string[] }>>({})
  const [editUser, setEditUser] = useState<{ user: AppUser; roles: string[]; group: string; position: string; subjects: string[]; busy: boolean; err: string } | null>(null)
  const [nu, setNu] = useState<{ name: string; username: string; email: string; password: string; roles: string[]; group: string; position: string; subjects: string[]; test: boolean } | null>(null)
  const [error, setError] = useState(""), [ok, setOk] = useState("")
  const [nuErr, setNuErr] = useState(""), [nuTried, setNuTried] = useState(false), [nuUserEdited, setNuUserEdited] = useState(false)
  const [created, setCreated] = useState<{ name: string; username: string; password: string } | null>(null)
  const load = useCallback(() => { fetchUsers().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const act = async (fn: () => Promise<unknown>, msg = "") => { setError(""); setOk(""); try { await fn(); setOk(msg); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }
  if (!d) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const assignOnly = !!d.assignmentOnly
  const positions = d.positions || []
  const subjectOpts = d.subjects || []
  const pending = assignOnly ? [] : d.users.filter((u) => u.status === "pending")
  const activeOnly = !assignOnly && initialFilter === "active"
  const pendingOnly = !assignOnly && initialFilter === "pending"
  const others = d.users.filter((u) => (activeOnly ? u.status === "active" : u.status !== "pending") && (!q || fold(`${u.name} ${u.email || ""} ${u.username || ""} ${u.position || ""}`).includes(fold(q))))
  const roleBoxes = (val: string[], set: (r: string[]) => void, idp: string) => (
    <div className="flex flex-wrap gap-1.5">{Object.entries(d.roles).map(([k, l]) => (
      <label key={k} className={`flex items-center gap-2 text-sm min-h-10 px-3 py-2 rounded-lg border cursor-pointer ${val.includes(k) ? "border-[#14264b] bg-[#14264b]/5" : "border-[#e5e2da]"}`}><input type="checkbox" aria-label={`${l} ${idp}`} checked={val.includes(k)} onChange={(e) => set(e.target.checked ? [...val, k] : val.filter((x) => x !== k))} />{l}</label>
    ))}</div>
  )
  const groupSel = (val: string, set: (g: string) => void) => <select aria-label="Tổ chuyên môn" className="border border-[#e5e2da] rounded-lg px-3.5 py-2.5 text-xs" value={val} onChange={(e) => set(e.target.value)}><option value="">— Tổ —</option>{val && !d.groups.includes(val) && <option value={val}>{val} (đã gán)</option>}{d.groups.map((g) => <option key={g}>{g}</option>)}</select>
  const posSel = (val: string, set: (p: string) => void, idp: string, allowEmpty = false) => (
    <select aria-label={`Chức vụ ${idp}`} className="border border-[#e5e2da] rounded-lg px-3 py-2 text-xs bg-white" value={positions.includes(val) ? val : ""} onChange={(e) => { if (allowEmpty || e.target.value) set(e.target.value) }}>
      <option value="" disabled={!allowEmpty}>— Chọn chức vụ —</option>
      {positions.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  )
  const subjectBoxes = (val: string[], set: (s: string[]) => void, idp: string) => (
    <div className="flex flex-wrap gap-1">{subjectOpts.map((s) => {
      const checked = val.includes(s.id)
      return (
        <label key={s.id} className={`inline-flex items-center gap-2 text-sm min-h-10 px-3 py-2 rounded-lg border cursor-pointer focus-within:ring-2 focus-within:ring-teal-700 ${checked ? "border-[#14264b] bg-[#14264b] text-white" : "border-[#e5e2da] bg-white text-gray-700"}`}>
          <input type="checkbox" className="sr-only" aria-label={`Môn ${s.name} ${idp}`} checked={checked} onChange={(e) => set(e.target.checked ? [...val, s.id] : val.filter((x) => x !== s.id))} />
          {s.name}
        </label>
      )
    })}</div>
  )
  const subjectLabelMap = new Map(subjectOpts.map((s) => [s.id, s.name]))
  const openEditModal = (u: AppUser) => setEditUser({
    user: u,
    roles: [...(u.roles || [])],
    group: u.group || "",
    position: u.position || "",
    subjects: [...(u.subjects || [])],
    busy: false,
    err: "",
  })
  const saveEditModal = async () => {
    if (!editUser) return
    const { user: target, roles, group, position, subjects } = editUser
    if (!assignOnly && roles.length === 0) {
      setEditUser({ ...editUser, err: "Chọn ít nhất một vai trò." })
      return
    }
    if (!assignOnly && roles.includes("head") && !group) {
      setEditUser({ ...editUser, err: "Tổ trưởng cần chọn tổ chuyên môn." })
      return
    }
    const patch: Partial<AppUser> = {}
    if (!assignOnly) {
      patch.roles = roles
      patch.group = roles.includes("head") ? group : (target.group || "")
    }
    if (position && position !== (target.position || "")) patch.position = position
    if (subjectOpts.length > 0) patch.subjects = subjects
    setEditUser({ ...editUser, busy: true, err: "" })
    setError(""); setOk("")
    try {
      await updateUser(target.id, patch)
      setOk(`Đã cập nhật thông tin cho ${target.name}`)
      setEditUser(null)
      load()
    } catch (e) {
      setEditUser((cur) => (cur ? { ...cur, busy: false, err: e instanceof Error ? e.message : "Lỗi cập nhật" } : null))
    }
  }
  const summarizeGroupPos = (u: AppUser) => {
    const parts = [u.group, u.position].filter(Boolean)
    const subNames = (u.subjects || []).map((id) => subjectLabelMap.get(id) || id)
    return { parts, subNames }
  }
  return (
    <div className="space-y-5">
      <Err msg={error} /><Ok msg={ok} />
      {d.testAccounts && !assignOnly && <div className="bg-amber-50 border border-amber-200 rounded-md px-4 py-3 text-sm text-amber-900">Đang bật <strong>tài khoản thử nghiệm</strong> (biến TEST_ACCOUNTS=1). Xóa biến này trên Render khi đưa vào sử dụng thật: các tài khoản thử nghiệm sẽ không đăng nhập được nữa.</div>}
      {(activeOnly || pendingOnly) && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-teal-800">{activeOnly ? "Tài khoản đang hoạt động" : "Tài khoản chờ duyệt"}</span>
          <button type="button" className={btnGhost} onClick={onClearFilter}>Xem tất cả tài khoản</button>
        </div>
      )}
      {!assignOnly && !activeOnly && <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100"><h2 className="font-semibold text-gray-900">Yêu cầu chờ duyệt ({pending.length})</h2></div>
        {pending.length === 0 ? <p className="px-5 py-6 text-sm text-gray-500">Không có yêu cầu</p> : (
          <ul className="divide-y divide-gray-50">{pending.map((u) => {
            const dr = draft[u.id] || { roles: u.requestedRoles?.length ? u.requestedRoles : ["teacher"], group: u.requestedGroup || "", position: "", subjects: [] }
            return (
              <li key={u.id} className="px-5 py-3.5 space-y-2">
                <div className="flex flex-wrap justify-between gap-2"><div><div className="font-medium text-gray-900">{u.name}</div><div className="text-xs text-gray-500">{u.authType === "google" ? `Google · ${u.email}` : `Tên đăng nhập: ${u.username}${u.email ? ` · ${u.email}` : ""}`} · {vnTime(u.createdAt)}</div></div>
                  <div className="flex gap-2"><button onClick={() => setUDlg({ title: "Từ chối yêu cầu tài khoản", message: `Từ chối yêu cầu của ${u.name}?`, danger: true, confirmText: "Từ chối", onConfirm: () => act(() => rejectUser(u.id), "Đã từ chối") })} className={btnGhost}>Từ chối</button>
                    <button onClick={() => act(() => approveUser(u.id, dr.roles, dr.group, { ...(dr.position ? { position: dr.position } : {}), ...(dr.subjects.length ? { subjects: dr.subjects } : {}) }), `Đã duyệt ${u.name}`)} className={btnPrimary}>Duyệt</button></div></div>
                <div className="flex flex-wrap items-center gap-2">{roleBoxes(dr.roles, (roles) => setDraft({ ...draft, [u.id]: { ...dr, roles } }), u.name)}{dr.roles.includes("head") && groupSel(dr.group, (group) => setDraft({ ...draft, [u.id]: { ...dr, group } }))}{positions.length > 0 && posSel(dr.position, (position) => setDraft({ ...draft, [u.id]: { ...dr, position } }), u.name, true)}</div>
                {subjectOpts.length > 0 && <div className="pt-1"><span className="block text-xs text-gray-500 mb-1">Môn phụ trách (tùy chọn):</span>{subjectBoxes(dr.subjects, (subjects) => setDraft({ ...draft, [u.id]: { ...dr, subjects } }), u.name)}</div>}
              </li>
            )
          })}</ul>
        )}
      </section>}
      {!pendingOnly && <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100 flex flex-wrap gap-2 items-center justify-between">
          <h2 className="font-semibold text-gray-900">{assignOnly ? `Phân công chức vụ & môn phụ trách (${others.length})` : `Người dùng (${others.length})`}</h2>
          <div className="flex flex-wrap gap-2 w-full sm:w-auto"><input type="search" name="user-search" autoComplete="off" data-lpignore="true" data-1p-ignore aria-label="Tìm người dùng" className={`${field} sm:w-60`} placeholder="Tìm tên, email…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(20) }} />
            {!assignOnly && <button onClick={() => { setNu({ name: "", username: "", email: "", password: randomPassword(), roles: ["teacher"], group: "", position: "", subjects: [], test: false }); setNuUserEdited(false); setNuTried(false); setNuErr(""); setCreated(null) }} className={btnPrimary}>+ Tạo tài khoản</button>}</div>
        </div>
        {nu && (() => {
          const errs = newUserErrors(nu, d.users)
          const firstErr = Object.values(errs)[0] || ""
          const hint = (k: string, h: string) => <p className={`text-xs mt-1 ${errs[k] && nuTried ? "text-red-600" : "text-gray-500"}`}>{errs[k] && nuTried ? errs[k] : h}</p>
          const submit = async () => {
            setNuTried(true); setNuErr("")
            if (firstErr) return
            try {
              const { position, subjects, ...base } = nu
              await createUser({ ...base, ...(position ? { position } : {}), ...(subjects.length ? { subjects } : {}) })
              setCreated({ name: nu.name, username: nu.username, password: nu.password }); setNu(null); setNuTried(false); setOk(""); load()
            }
            catch (e) { setNuErr(e instanceof Error ? e.message : "Lỗi") }
          }
          return (
          <div className="px-5 py-4 border-b border-gray-100 bg-[#f7f6f2] space-y-3" role="group" aria-label="Tạo tài khoản mới">
            <p className="text-sm text-gray-600">Dùng cho người <strong>không đăng nhập bằng Google</strong>. Ai có Gmail thì chỉ cần bảo họ bấm “Đăng nhập bằng Google”, rồi duyệt ở mục “Yêu cầu chờ duyệt” phía trên.</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div><label htmlFor="nu-name" className={label}>Họ và tên *</label>
                <input id="nu-name" className={field} placeholder="VD: Trần Thị Mai" value={nu.name} onChange={(e) => { const name = e.target.value; setNu({ ...nu, name, username: nuUserEdited ? nu.username : suggestUsername(name) }) }} />{hint("name", "Có dấu bình thường")}</div>
              <div><label htmlFor="nu-user" className={label}>Tên đăng nhập *</label>
                <input id="nu-user" className={field} placeholder="VD: maitt" autoComplete="off" value={nu.username} onChange={(e) => { setNuUserEdited(true); setNu({ ...nu, username: toUsername(e.target.value) }) }} />{hint("username", "Tự bỏ dấu, viết liền; chỉ chữ thường, số, dấu chấm")}</div>
              <div><label htmlFor="nu-pass" className={label}>Mật khẩu *</label>
                <div className="flex gap-1.5"><input id="nu-pass" className={field} value={nu.password} autoComplete="new-password" onChange={(e) => setNu({ ...nu, password: e.target.value })} /><button type="button" onClick={() => setNu({ ...nu, password: randomPassword() })} className="px-2.5 rounded-md bg-white border border-[#e5e2da] text-xs font-semibold text-[#14264b] whitespace-nowrap">Tạo ngẫu nhiên</button></div>{hint("password", "Tối thiểu 8 ký tự")}</div>
              <div><label htmlFor="nu-mail" className={label}>Email</label>
                <input id="nu-mail" className={field} placeholder="Không bắt buộc" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value.trim() })} />{hint("email", "Để nhận email nhắc hạn trả")}</div>
            </div>
            <div><div className={label}>Vai trò *</div>
              <div className="flex flex-wrap items-center gap-2">{roleBoxes(nu.roles, (roles) => setNu({ ...nu, roles }), "tài khoản mới")}{nu.roles.includes("head") && groupSel(nu.group, (group) => setNu({ ...nu, group }))}{positions.length > 0 && posSel(nu.position, (position) => setNu({ ...nu, position }), "tài khoản mới", true)}
                <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={nu.test} onChange={(e) => setNu({ ...nu, test: e.target.checked })} />Tài khoản thử nghiệm</label></div>
              {subjectOpts.length > 0 && <div className="mt-2"><span className="block text-xs text-gray-500 mb-1">Môn phụ trách (tùy chọn):</span>{subjectBoxes(nu.subjects, (subjects) => setNu({ ...nu, subjects }), "tài khoản mới")}</div>}
              {(errs.roles || errs.group) && nuTried && <p className="text-xs mt-1 text-red-600">{errs.roles || errs.group}</p>}</div>
            {(nuErr || (nuTried && firstErr)) && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-md px-4 py-2.5 text-sm">{nuErr || `Chưa tạo được: ${firstErr}`}</div>}
            <div className="flex gap-2 justify-end"><button onClick={() => { setNu(null); setNuErr(""); setNuTried(false) }} className={btnGhost}>Hủy</button><button onClick={submit} className={btnPrimary}>Tạo tài khoản</button></div>
          </div>)
        })()}
        {created && (
          <div className="px-5 py-4 border-b border-gray-100 bg-emerald-50" role="status">
            <div className="font-semibold text-emerald-900 mb-1">Đã tạo tài khoản cho {created.name}</div>
            <div className="text-sm text-emerald-900">Gửi cho người dùng: tên đăng nhập <code className="font-mono font-bold">{created.username}</code> · mật khẩu <code className="font-mono font-bold">{created.password}</code>. Họ bấm <strong>Đăng nhập</strong> (góc dưới menu), nhập tên đăng nhập và mật khẩu này, sau đó nên tự đổi mật khẩu ở “Hồ sơ của tôi”.</div>
            <div className="flex gap-2 mt-2"><button onClick={() => navigator.clipboard?.writeText(`Tên đăng nhập: ${created.username}\nMật khẩu: ${created.password}`)} className={btnGhost}>Chép</button><button onClick={() => setCreated(null)} className={btnGhost}>Đóng</button></div>
          </div>
        )}
        <div className="sm:hidden divide-y divide-gray-100">
          {others.slice(0, limit).map((u) => {
            const { parts, subNames } = summarizeGroupPos(u)
            return (
              <div key={u.id} className={`p-4 space-y-2 ${u.status === "locked" ? "bg-gray-50 opacity-80" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar user={u} size={32} />
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 text-sm truncate">{u.name}{u.test && <span className="ml-1 text-xs font-bold text-amber-700">THỬ NGHIỆM</span>}{u.id === me?.id && <span className="ml-1 text-xs text-gray-500">(bạn)</span>}</div>
                      <div className="text-xs text-gray-500 truncate">{u.authType === "google" ? `Google · ${u.email || ""}` : `Mật khẩu · ${u.username}`}</div>
                    </div>
                  </div>
                  <button type="button" onClick={() => openEditModal(u)} className={`${btnGhost} shrink-0 min-h-9 px-3 py-1.5 text-xs`}>Sửa</button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {u.status === "locked" && <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-50 text-red-700">Đã khóa</span>}
                  {u.roles.map((r) => <span key={r} className={`px-2 py-0.5 rounded text-xs font-medium ${ROLE_CLS[r] || ROLE_CLS.teacher}`}>{d.roles[r] || r}</span>)}
                </div>
                {(parts.length > 0 || subNames.length > 0) && (
                  <div className="text-xs text-gray-600">
                    {parts.join(" · ")}{parts.length > 0 && subNames.length > 0 ? " · " : ""}{subNames.length > 0 ? `Môn: ${subNames.join(", ")}` : ""}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="hidden sm:block overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="bg-gray-50">{["Tên", "Đăng nhập", "Vai trò", "Tổ / Chức vụ", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-50">{others.slice(0, limit).map((u) => {
            const { parts, subNames } = summarizeGroupPos(u)
            return (
              <tr key={u.id} className={u.status === "locked" ? "bg-gray-50 [&_.font-medium]:text-gray-500" : ""}>
                <td className="px-4 py-3 min-w-[200px]">
                  <div className="flex items-center gap-2.5">
                    <Avatar user={u} size={32} />
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 flex flex-wrap items-center gap-1.5">
                        <span>{u.name}</span>
                        {u.test && <span className="text-xs font-bold text-amber-700">THỬ NGHIỆM</span>}
                        {u.id === me?.id && <span className="text-xs text-gray-500">(bạn)</span>}
                        {u.status === "locked" && <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-xs font-semibold">Đã khóa</span>}
                      </div>
                      <div className="text-xs text-gray-500 truncate">{u.email || u.username}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-xs whitespace-nowrap">
                  <div>{u.authType === "google" ? "Google" : <>Mật khẩu · <span className="font-mono">{u.username}</span></>}</div>
                  <div className="text-gray-500">{u.lastLoginAt ? `lần cuối ${vnTime(u.lastLoginAt)}` : "chưa đăng nhập"}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {u.roles.map((r) => (
                      <span key={r} className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${ROLE_CLS[r] || ROLE_CLS.teacher}`}>
                        {d.roles[r] || r}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-gray-700 max-w-[260px]">
                  {parts.length > 0 ? <div className="font-medium text-gray-900">{parts.join(" · ")}</div> : <div className="text-gray-400">Chưa gán tổ / chức vụ</div>}
                  {subNames.length > 0 && (
                    <div className="text-gray-500 truncate" title={subNames.join(", ")}>
                      Môn: {subNames.length <= 3 ? subNames.join(", ") : `${subNames.slice(0, 2).join(", ")} +${subNames.length - 2}`}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => openEditModal(u)} className={`${btnGhost} px-3 py-1.5 text-xs`}>Sửa</button>
                </td>
              </tr>
            )
          })}</tbody>
        </table></div>
        {others.length > limit && (
          <div className="px-5 py-3 border-t border-gray-100 text-center">
            <button onClick={() => setLimit((n) => n + 20)} className="px-4 py-2 rounded-md border border-[#e5e2da] bg-white hover:bg-gray-50 text-xs font-semibold text-[#14264b]">
              Xem thêm {Math.min(20, others.length - limit)} người (còn {others.length - limit})
            </button>
          </div>
        )}
      </section>}
      {!assignOnly && !activeOnly && !pendingOnly && <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100"><h2 className="font-semibold text-gray-900">Nhật ký phân quyền</h2></div>
        {d.logs.length === 0 ? <p className="px-5 py-6 text-sm text-gray-500">Chưa có</p> : <ul className="divide-y divide-gray-50 max-h-72 overflow-y-auto">{d.logs.map((l) => <li key={l.id} className="px-5 py-2 text-sm"><span className="text-xs text-gray-500 mr-2">{vnTime(l.createdAt)}</span><strong>{l.by}</strong> · {l.action} · {l.targetName}{l.detail ? ` – ${l.detail}` : ""}</li>)}</ul>}
      </section>}
      <p className="text-xs text-gray-500">Vai trò: <span className={`px-1.5 rounded ${ROLE_CLS.sysadmin}`}>Quản trị hệ thống</span> quản lý tài khoản · <span className={`px-1.5 rounded ${ROLE_CLS.equipment}`}>Nhân viên thiết bị</span> nghiệp vụ phòng thiết bị · <span className={`px-1.5 rounded ${ROLE_CLS.principal}`}>Ban giám hiệu</span> xác nhận mất, duyệt mua sắm, kế hoạch · <span className={`px-1.5 rounded ${ROLE_CLS.head}`}>Tổ trưởng</span> theo dõi tổ · <span className={`px-1.5 rounded ${ROLE_CLS.teacher}`}>Giáo viên</span> đăng ký mượn. Email trong ADMIN_EMAILS luôn có quyền quản trị (tài khoản dự phòng).</p>
      {editUser && (
        <div role="dialog" aria-modal="true" aria-labelledby="edit-user-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !editUser.busy) setEditUser(null) }} onClick={(e) => { if (e.target === e.currentTarget && !editUser.busy) setEditUser(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-xl w-full max-h-[90dvh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar user={editUser.user} size={40} />
                <div className="min-w-0">
                  <h3 id="edit-user-title" className="text-base font-bold text-gray-900 truncate">{editUser.user.name}</h3>
                  <p className="text-xs text-gray-500 truncate">{editUser.user.authType === "google" ? `Google · ${editUser.user.email || ""}` : `Mật khẩu · ${editUser.user.username}`}</p>
                </div>
              </div>
              {!assignOnly && (
                <span className={`px-2 py-0.5 rounded-full text-xs font-bold shrink-0 ${editUser.user.status === "active" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
                  {editUser.user.status === "active" ? "Hoạt động" : "Đã khóa"}
                </span>
              )}
            </div>
            {!assignOnly && (
              <div className="space-y-3">
                <div>
                  <span className={label}>Vai trò</span>
                  {roleBoxes(editUser.roles, (roles) => setEditUser({ ...editUser, roles, err: "" }), `sửa ${editUser.user.name}`)}
                </div>
                {editUser.roles.includes("head") && (
                  <div>
                    <label className={label}>Tổ chuyên môn</label>
                    {groupSel(editUser.group, (group) => setEditUser({ ...editUser, group, err: "" }))}
                  </div>
                )}
              </div>
            )}
            {positions.length > 0 && (
              <div>
                <label className={label}>Chức vụ</label>
                {posSel(editUser.position, (position) => setEditUser({ ...editUser, position, err: "" }), `sửa ${editUser.user.name}`)}
              </div>
            )}
            {subjectOpts.length > 0 && (
              <div>
                <span className={label}>Môn phụ trách</span>
                {subjectBoxes(editUser.subjects, (subjects) => setEditUser({ ...editUser, subjects, err: "" }), `sửa ${editUser.user.name}`)}
              </div>
            )}
            {!assignOnly && (
              <div className="pt-2 border-t border-gray-100 flex flex-wrap gap-2">
                {editUser.user.authType === "password" && (
                  <button type="button" onClick={() => setUDlg({ title: `Đặt lại mật khẩu cho ${editUser.user.name}`, inputLabel: "Mật khẩu mới (≥ 8 ký tự)", inputType: "password", minLength: 8, required: true, onConfirm: (p) => act(() => resetUserPassword(editUser.user.id, p), "Đã đặt lại mật khẩu") })} className={`${btnGhost} text-xs px-3 py-1.5 text-[#14264b]`}>
                    Đặt lại mật khẩu
                  </button>
                )}
                {editUser.user.avatar && (
                  <button type="button" onClick={async () => { await act(async () => { const r = await fetch(`/api/users/${encodeURIComponent(editUser.user.id)}/avatar`, { method: "DELETE" }); if (!r.ok) throw new Error("Lỗi xóa ảnh") }, "Đã xóa ảnh đại diện"); setEditUser(null) }} className={`${btnGhost} text-xs px-3 py-1.5`}>
                    Xóa ảnh đại diện
                  </button>
                )}
                <button type="button" onClick={async () => { const next = editUser.user.status === "active" ? "locked" : "active"; await act(() => updateUser(editUser.user.id, { status: next }), next === "locked" ? "Đã khóa tài khoản" : "Đã mở khóa"); setEditUser(null) }} className={`${btnGhost} text-xs px-3 py-1.5`}>
                  {editUser.user.status === "active" ? "Khóa tài khoản" : "Mở khóa tài khoản"}
                </button>
              </div>
            )}
            {editUser.err && <div role="alert" className="text-xs text-rose-600 font-medium">{editUser.err}</div>}
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" disabled={editUser.busy} onClick={() => setEditUser(null)} className={btnGhost}>Hủy</button>
              <button type="button" disabled={editUser.busy} onClick={saveEditModal} className={btnPrimary}>{editUser.busy ? "Đang lưu…" : "Lưu thay đổi"}</button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog state={uDlg} onClose={() => setUDlg(null)} />
    </div>
  )
}
