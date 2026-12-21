// Đăng nhập, chờ duyệt, trang Ban giám hiệu, trang tổ trưởng, quản lý người dùng
import logoImg from "@/imports/Logo.jpg"
import { useCallback, useEffect, useMemo, useState } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { GenericStatusBadge } from "./StatusBadge"
import { Avatar } from "@/Avatar"
import {
  fetchAuthOptions, loginPassword, registerAccount, changeMyPassword, fetchUsers, approveUser, rejectUser, updateUser, createUser, resetUserPassword,
  fetchPrincipalOverview, fetchHeadOverview, confirmLoss, rejectLoss, decideProposal, updateRecordStatus, fold, decideDisposal, reviewProposal,
  type AuthOptions, type AppUser, type RoleLog, type BorrowRecord, type Proposal, type LossReport, type Plan,
} from "@/api"
import { useAuth } from "./AuthContext"
import { printDoc } from "./Operations"
import { DashboardGrid, StatCard, Panel, PendingSummary } from "@/Dashboard"

const card = "bg-white rounded-lg border border-[#e5e2da]"
const field = "w-full border border-[#d6d2c8] rounded-md px-4 py-3 text-sm focus:outline-none focus:border-[#14264b] focus:ring-1 focus:ring-[#14264b] bg-white"
const label = "block text-sm font-medium text-[#555b66] mb-1.5"
const btnPrimary = "px-4 py-2 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-medium disabled:opacity-50"
const btnGhost = "px-3.5 py-2 rounded-md border border-[#d6d2c8] bg-white hover:bg-[#faf9f5] text-[#181a1f] text-sm font-medium disabled:opacity-50"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-[#555b66] bg-[#faf9f5] whitespace-nowrap"
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-rose-50 border border-rose-200 text-rose-700 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)
const Ok = ({ msg }: { msg: string }) => (msg ? <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)
const vnTime = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")
const ROLE_CLS: Record<string, string> = { librarian: "bg-cyan-50 text-cyan-800 border border-cyan-200", sysadmin: "bg-violet-50 text-violet-800 border border-violet-200", equipment: "bg-blue-50 text-blue-800 border border-blue-200", principal: "bg-amber-50 text-amber-800 border border-amber-200", head: "bg-emerald-50 text-emerald-800 border border-emerald-200", teacher: "bg-[#faf9f5] text-[#555b66] border border-[#e5e2da]" }
const Main = ({ children }: { children: React.ReactNode }) => <main className="pt-18 lg:pt-7 pb-20 px-4 lg:px-8"><div className="max-w-[1380px] mx-auto">{children}</div></main>
const Head = ({ kicker, title, right }: { kicker: string; title: string; right?: React.ReactNode }) => (
  <div className="mb-6 pb-4 border-b border-[#e5e2da] flex flex-wrap items-baseline justify-between gap-3">
    <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">{title}</h1>
      <span className="text-xs text-[#555b66]">{kicker}</span>
    </div>
    {right}
  </div>
)


// ---- Tạo tài khoản: chuẩn hóa tên đăng nhập, kiểm tra ngay trên form ----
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

// ===================================================================
// ĐĂNG NHẬP / ĐĂNG KÝ
// ===================================================================
export function LoginPage({ go }: { go: (p: string) => void }) {
  const { loginGoogle, setLoggedIn } = useAuth()
  const [opt, setOpt] = useState<AuthOptions | null>(null)
  const [tab, setTab] = useState<"login" | "register">("login")
  const [f, setF] = useState({ username: "", password: "" })
  const [r, setR] = useState({ name: "", email: "", username: "", password: "", password2: "", requestedRoles: ["teacher"], group: "" })
  const [error, setError] = useState("")
  const [ok, setOk] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { fetchAuthOptions().then(setOpt).catch(() => {}) }, [])
  const doLogin = async (username = f.username, password = f.password) => {
    setError(""); setBusy(true)
    try { const res = await loginPassword(username, password); setLoggedIn(res.user); go(res.landing || "home") }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi đăng nhập") } finally { setBusy(false) }
  }
  const doRegister = async () => {
    setError(""); setOk("")
    if (r.password !== r.password2) { setError("Hai lần nhập mật khẩu không khớp"); return }
    setBusy(true)
    try { await registerAccount(r); setOk("Đã gửi yêu cầu. Quản trị hệ thống sẽ duyệt và gán vai trò, sau đó bạn đăng nhập bằng tên và mật khẩu vừa tạo."); setTab("login"); setF({ username: r.username, password: "" }) }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  return (
    <main className="min-h-screen flex items-center justify-center px-4 sm:px-6 py-6 sm:py-10">
      <div className="w-full max-w-5xl bg-white rounded-lg border border-[#e5e2da] overflow-hidden grid lg:grid-cols-12">
        <aside className="lg:col-span-5 bg-[#14264b] text-[#f3f1ea] p-6 sm:p-8 flex flex-col justify-between gap-6 sm:gap-8">
          <div className="space-y-4 sm:space-y-5">
            <div className="flex items-center gap-3.5">
              <img src={logoImg} alt="Logo Trường THCS Lê Độ" className="h-12 w-12 rounded-md bg-white object-cover shrink-0" />
              <div className="leading-tight">
                <div className="text-base font-bold text-white">Trường THCS Lê Độ</div>
                <div className="text-sm text-[#a8b8d4]">Phòng Thiết bị Dạy học</div>
              </div>
            </div>
            <h1 className="text-2xl sm:text-[26px] font-bold text-white leading-snug tracking-tight">
              Hệ thống quản lý mượn – trả thiết bị dạy học nội bộ
            </h1>
            <p className="text-[15px] text-[#d4dce9] leading-relaxed">
              Cổng dùng riêng cho cán bộ, giáo viên nhà trường. Hỗ trợ đặt lịch mượn theo tiết dạy, theo dõi tồn kho 12 môn học, tra cứu giáo án mẫu lớp 6–9 và hỏi Trợ lý AI trực tiếp.
            </p>
          </div>
          <div className="pt-5 border-t border-white/15 space-y-2 text-sm text-[#c7d3e8]">
            <p className="font-semibold text-white">Quy định tài khoản nội bộ</p>
            <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
              <li>Chỉ tài khoản đã được phê duyệt mới được truy cập dữ liệu của nhà trường.</li>
              <li>Giáo viên tự đăng ký mới sẽ ở trạng thái <strong>chờ duyệt</strong> cho đến khi Quản trị hệ thống xác nhận và gán vai trò.</li>
            </ul>
          </div>
        </aside>

        <section className="lg:col-span-7 p-6 sm:p-8 lg:p-10">
          <div className="flex flex-wrap gap-2 mb-6 border-b border-[#e5e2da] pb-4" role="tablist">
            {([["login", "Đăng nhập"], ["register", "Đăng ký tài khoản mới"]] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setError("") }} className={`min-h-[42px] px-4 py-2 rounded-md text-[15px] font-medium ${tab === k ? "bg-[#14264b] text-white" : "text-[#555b66] hover:bg-[#faf9f5] hover:text-[#181a1f]"}`}>{l}</button>
            ))}
          </div>
          <Err msg={error} /><Ok msg={ok} />
          {tab === "login" ? (
            <div className="space-y-6">
              {opt?.google !== false && (
                <>
                  <button onClick={loginGoogle} className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-md border border-[#d6d2c8] hover:bg-[#faf9f5] font-semibold text-[#181a1f]">
                    <svg className="w-5 h-5" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                    Đăng nhập bằng Google
                  </button>
                  <div className="flex items-center gap-3 text-xs text-[#555b66]"><span className="flex-1 h-px bg-[#e5e2da]" />hoặc tên đăng nhập<span className="flex-1 h-px bg-[#e5e2da]" /></div>
                </>
              )}
              <form onSubmit={(e) => { e.preventDefault(); doLogin() }} className="space-y-4">
                <div><label className={label} htmlFor="lg-user">Tên đăng nhập</label><input id="lg-user" autoComplete="username" className={field} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
                <div><label className={label} htmlFor="lg-pass">Mật khẩu</label><input id="lg-pass" type="password" autoComplete="current-password" className={field} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
                <button type="submit" disabled={busy || !f.username || !f.password} className={`${btnPrimary} w-full`}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
              </form>
              {opt?.google !== false && <p className="text-xs text-[#555b66]">Lần đầu đăng nhập bằng Google, tài khoản sẽ ở trạng thái <strong>chờ duyệt</strong> cho đến khi quản trị hệ thống gán vai trò.</p>}
            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); doRegister() }} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div><label className={label} htmlFor="rg-name">Họ và tên *</label><input id="rg-name" className={field} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></div>
                <div><label className={label} htmlFor="rg-email">Email</label><input id="rg-email" type="email" className={field} value={r.email} onChange={(e) => setR({ ...r, email: e.target.value })} /></div>
                <div><label className={label} htmlFor="rg-user">Tên đăng nhập *</label><input id="rg-user" className={field} value={r.username} placeholder="vd: nguyenvana" onChange={(e) => setR({ ...r, username: e.target.value.toLowerCase() })} /></div>
                <div />
                <div><label className={label} htmlFor="rg-p1">Mật khẩu * (tối thiểu 8 ký tự)</label><input id="rg-p1" type="password" autoComplete="new-password" className={field} value={r.password} onChange={(e) => setR({ ...r, password: e.target.value })} /></div>
                <div><label className={label} htmlFor="rg-p2">Nhập lại mật khẩu *</label><input id="rg-p2" type="password" autoComplete="new-password" className={field} value={r.password2} onChange={(e) => setR({ ...r, password2: e.target.value })} /></div>
              </div>
              <div><span className={label}>Vai trò đề nghị (quản trị hệ thống sẽ xem xét)</span>
                <div className="flex flex-wrap gap-2">{Object.entries(opt?.roles || {}).filter(([k]) => k !== "sysadmin" && k !== "librarian").map(([k, l]) => (
                  <label key={k} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-[#e5e2da]"><input type="checkbox" checked={r.requestedRoles.includes(k)} onChange={(e) => setR({ ...r, requestedRoles: e.target.checked ? [...r.requestedRoles, k] : r.requestedRoles.filter((x) => x !== k) })} />{l}</label>
                ))}</div></div>
              {r.requestedRoles.includes("head") && <div><label className={label} htmlFor="rg-g">Tổ chuyên môn</label><select id="rg-g" className={field} value={r.group} onChange={(e) => setR({ ...r, group: e.target.value })}><option value="">Chọn tổ…</option>{opt?.groups.map((g) => <option key={g}>{g}</option>)}</select></div>}
              <button type="submit" disabled={busy || !r.name || !r.username || !r.password} className={`${btnPrimary} w-full`}>Gửi yêu cầu tài khoản</button>
            </form>
          )}
          {opt && opt.testAccounts.length > 0 && (
            <div aria-label="Tài khoản thử nghiệm" className="mt-6 pt-5 border-t border-[#e5e2da]">
              <h2 className="text-sm font-semibold text-[#181a1f] mb-1">Tài khoản thử nghiệm (TEST_ACCOUNTS=1)</h2>
              <p className="text-xs text-[#555b66] mb-3">Mật khẩu chung: <code className="font-mono font-bold">{opt.testPassword}</code></p>
              <div className="grid sm:grid-cols-2 gap-2">{opt.testAccounts.filter((t) => t.username !== "thuvien").map((t) => (
                <button key={t.username} disabled={busy} onClick={() => doLogin(t.username, opt.testPassword || "")} className="text-left px-3 py-2 rounded-md bg-[#faf9f5] border border-[#e5e2da] hover:border-[#14264b] text-sm">
                  <span className="font-mono font-semibold text-[#14264b]">{t.username}</span>
                  <span className="block text-xs text-[#555b66]">{t.label}</span>
                </button>
              ))}</div>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

export function PendingPage() {
  const { pending, logout } = useAuth()
  return (
    <main className="min-h-screen flex items-center justify-center px-5 py-10">
      <section className={`${card} p-8 max-w-lg w-full space-y-4`}>
        <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">Tài khoản đang chờ duyệt</h1>
        <p className="text-[15px] text-[#374151] leading-relaxed">Tài khoản <strong>{pending?.name}</strong>{pending?.email ? ` (${pending.email})` : ""} đã được ghi nhận. Quản trị hệ thống sẽ xem xét phê duyệt và gán vai trò phù hợp (Giáo viên, Tổ trưởng, Nhân viên thiết bị, Ban giám hiệu).</p>
        <p className="text-sm text-[#555b66]">Đây là cổng nội bộ của Trường THCS Lê Độ — bạn chỉ có thể đăng nhập sau khi Quản trị viên kích hoạt tài khoản.</p>
        <div className="pt-2"><button onClick={logout} className={btnGhost}>Quay lại trang đăng nhập</button></div>
      </section>
    </main>
  )
}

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

// ===================================================================
// TRANG BAN GIÁM HIỆU
// ===================================================================
export function PrincipalPage({ go }: { go: (p: string) => void }) {
  const [d, setD] = useState<{ losses: LossReport[]; proposals: Proposal[]; plans: Plan[]; special: BorrowRecord[]; disposals: import("@/api").Disposal[]; directEdits: { id: string; name: string; by: string; createdAt: string; diff: Record<string, number>; note: string }[]; stats: { monthRecords: number; borrowing: number; overdue: number; pending: number } } | null>(null)
  const [error, setError] = useState("")
  const [pDlg, setPDlg] = useState<{ kind: "proposal"; id: string; approve: boolean } | { kind: "special"; id: string; approve: boolean } | null>(null)
  const [cDlg, setCDlg] = useState<ConfirmDialogState | null>(null)
  const [pNote, setPNote] = useState("")
  const [pBusy, setPBusy] = useState(false)
  const [pErr, setPErr] = useState("")
  const load = useCallback(() => { fetchPrincipalOverview().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }
  const total = d ? d.losses.length + d.proposals.length + d.plans.length + d.special.length + d.disposals.length : 0
  const zeroItems = d
    ? [
        ...(d.losses.length === 0 ? [{ label: "Xác nhận thiết bị bị mất", count: 0 }] : []),
        ...(d.proposals.length === 0 ? [{ label: "Đề xuất mua sắm", count: 0 }] : []),
        ...(d.special.length === 0 ? [{ label: "Phiếu mượn dài ngày thiết bị giá trị cao", count: 0 }] : []),
        ...(d.disposals.length === 0 ? [{ label: "Đề nghị thanh lý (ghi giảm)", count: 0 }] : []),
        ...(d.plans.length === 0 ? [{ label: "Kế hoạch chờ duyệt", count: 0 }] : []),
      ]
    : []
  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className="max-w-[1600px] mx-auto">
      <Head kicker="Trang Ban giám hiệu" title={d ? (total ? `${total} việc chờ thầy/cô quyết định` : "Không có việc chờ quyết định") : "Đang tải…"} />
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
          {[1, 2, 3, 4].map((i) => <div key={i} className="xl:col-span-3 h-24 rounded-lg bg-gray-100 animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
            <div className="xl:col-span-3"><StatCard label="Lượt mượn tháng này" value={d.stats.monthRecords} tone="neutral" onClick={() => go("admin/bao-cao")} /></div>
            <div className="xl:col-span-3"><StatCard label="Đang cho mượn" value={d.stats.borrowing} tone="neutral" onClick={() => go("admin/muon-tra")} /></div>
            <div className="xl:col-span-3"><StatCard label="Quá hạn trả" value={d.stats.overdue} tone={d.stats.overdue > 0 ? "danger" : "ok"} onClick={() => go("admin/muon-tra")} /></div>
            <div className="xl:col-span-3"><StatCard label="Phiếu chờ duyệt" value={d.stats.pending} tone={d.stats.pending > 0 ? "warn" : "ok"} onClick={() => go("admin/muon-tra")} /></div>
          </DashboardGrid>

          <DashboardGrid>
            {d.losses.length > 0 && (
              <Panel title="Xác nhận thiết bị bị mất" count={d.losses.length} onMore={() => go("admin/xac-nhan-mat")} className="xl:col-span-6">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.losses.slice(0, 5).map((x) => (
                    <li key={x.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{x.name} × {x.quantity}</div><div className="text-xs text-gray-500">{x.source === "audit" ? `Kiểm kê: ${x.auditTitle}` : `Phiếu mượn của ${x.teacherName}`}{x.verification ? ` · đã xác minh: ${x.verification.findings || x.verification.searchScope}` : " · chưa ghi xác minh"}</div></div>
                      <div className="flex gap-2"><button onClick={() => setCDlg({ title: "Tìm thấy thiết bị", inputLabel: "Ghi chú (tìm thấy ở đâu…)", onConfirm: async (n) => { await rejectLoss(x.id, n); load() } })} className={`${btnGhost} min-h-[40px]`}>Tìm thấy</button><button onClick={() => setCDlg({ title: "Xác nhận mất thiết bị", inputLabel: "Ghi chú xác nhận mất (không bắt buộc)", danger: true, confirmText: "Xác nhận mất", onConfirm: async (n) => { await confirmLoss(x.id, n); load() } })} className="min-h-[40px] px-3.5 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold">Xác nhận mất</button></div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {d.proposals.length > 0 && (
              <Panel title="Đề xuất mua sắm" count={d.proposals.length} onMore={() => go("admin/de-xuat")} className="xl:col-span-6">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.proposals.slice(0, 5).map((p) => (
                    <li key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{p.userName}: {p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</div>{(p.headReviews || []).map((h) => <div key={h.group} className="text-xs mt-0.5"><span className="text-gray-500">{h.group}:</span> <strong className={h.opinion === "Đồng ý" ? "text-green-700" : "text-red-700"}>{h.opinion}</strong>{h.note ? <span className="text-gray-600"> – {h.note}</span> : null}</div>)}<div className="text-xs text-gray-500">{p.total.toLocaleString("vi-VN")} đ{p.purpose ? ` · ${p.purpose}` : ""}</div></div>
                      <div className="flex gap-2"><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "proposal", id: p.id, approve: false }) }} className={btnGhost}>Không duyệt</button><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "proposal", id: p.id, approve: true }) }} className={btnPrimary}>Duyệt</button></div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {d.special.length > 0 && (
              <Panel title="Phiếu mượn dài ngày thiết bị giá trị cao" count={d.special.length} onMore={() => go("admin/muon-tra")} className="xl:col-span-6">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.special.slice(0, 5).map((r) => (
                    <li key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{r.teacherName} · lớp {r.className}</div><div className="text-xs text-gray-500">{r.equipment} · {r.borrowDate} → {r.returnDate}</div></div>
                      <div className="flex gap-2"><button onClick={() => { setPNote(""); setPErr(""); setPDlg({ kind: "special", id: r.id, approve: false }) }} className={btnGhost}>Từ chối</button><button onClick={() => { setPNote("Ban giám hiệu đồng ý"); setPErr(""); setPDlg({ kind: "special", id: r.id, approve: true }) }} className={btnPrimary}>Duyệt</button></div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {d.disposals.length > 0 && (
              <Panel title="Đề nghị thanh lý (ghi giảm)" count={d.disposals.length} onMore={() => go("admin/ghi-giam")} className="xl:col-span-6">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.disposals.slice(0, 5).map((x) => (
                    <li key={x.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0"><div className="font-medium text-gray-900 text-sm">{x.name} × {x.quantity}</div><div className="text-xs text-gray-500">{x.reason} · lập bởi {x.createdBy} · giá trị {x.value.toLocaleString("vi-VN")} đ{x.note ? ` · ${x.note}` : ""}</div></div>
                      <div className="flex gap-2"><button onClick={() => setCDlg({ title: "Không duyệt đề nghị thanh lý", inputLabel: "Lý do không duyệt", required: true, onConfirm: async (n) => { await decideDisposal(x.id, false, "", n); load() } })} className={btnGhost}>Không duyệt</button><button onClick={() => setCDlg({ title: "Duyệt đề nghị thanh lý", inputLabel: "Số quyết định thanh lý của Hiệu trưởng", required: true, onConfirm: async (no) => { await decideDisposal(x.id, true, no, ""); load() } })} className={btnPrimary}>Duyệt</button></div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {d.plans.length > 0 && (
              <Panel title="Kế hoạch chờ duyệt" count={d.plans.length} onMore={() => go("admin/ke-hoach")} className="xl:col-span-6">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.plans.slice(0, 5).map((p) => (
                    <li key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div><div className="font-medium text-gray-900 text-sm">{p.title}</div><div className="text-xs text-gray-500">Trình bởi {p.createdBy} · {vnTime(p.submittedAt)}</div></div>
                      <button onClick={() => go("admin/ke-hoach")} className={btnPrimary}>Mở để duyệt</button>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {zeroItems.length > 0 && (
              <div className="md:col-span-2 xl:col-span-6">
                <PendingSummary title="Các mục khác" items={zeroItems} showZero />
              </div>
            )}
          </DashboardGrid>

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
                    else if (pDlg.approve) await updateRecordStatus(pDlg.id, "Mượn", undefined, pNote.trim() || "Ban giám hiệu đồng ý")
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

// ===================================================================
// TRANG TỔ TRƯỞNG CHUYÊN MÔN
// ===================================================================
export function HeadPage({ WeekGrid }: { WeekGrid: (p: { records: BorrowRecord[] }) => React.ReactElement }) {
  const { user } = useAuth()
  const [d, setD] = useState<{ group: string; subjects: { id: string; name: string }[]; records: BorrowRecord[]; proposals: Proposal[] } | null>(null)
  const [subject, setSubject] = useState("")
  const [error, setError] = useState("")
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const loadHead = useCallback(() => { fetchHeadOverview().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { loadHead() }, [loadHead])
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
  const byTeacher = useMemo(() => {
    const m = new Map<string, { n: number; late: number; practice: number }>()
    for (const r of recs) { if (r.status === "Từ chối") continue; const x = m.get(r.teacherName) || { n: 0, late: 0, practice: 0 }; x.n++; if (r.usageType === "Thực hành") x.practice++; m.set(r.teacherName, x) }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n)
  }, [recs])
  const printBook = () => printDoc(`SỔ MƯỢN TRẢ THIẾT BỊ – ${(d?.group || "").toUpperCase()}`, `${subject ? d?.subjects.find((s) => s.id === subject)?.name : "Tất cả môn của tổ"}`,
    ["STT", "Giáo viên", "Môn", "Lớp", "Ngày mượn", "Tiết", "Thiết bị", "Bài dạy", "Loại tiết", "Trạng thái", "Ký"],
    recs.filter((r) => r.status !== "Từ chối").map((r, i) => [i + 1, r.teacherName, r.subjectName || "", r.className, r.borrowDate, r.period || "", r.equipment, r.lessonName || "", r.usageType || "", r.status, ""]), true)
  const pending = recs.filter((r) => r.status === "Chờ duyệt")
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
  const pendingOverdue = pending.filter((r) => r.borrowDate && r.borrowDate.split("/").reverse().join("-") < todayIso).length
  const pendingOnTime = pending.length - pendingOverdue
  const overdueCount = recs.filter((r) => r.status === "Mượn" && r.returnDate && r.returnDate.split("/").reverse().join("-") < todayIso).length
  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className="max-w-[1600px] mx-auto">
      <Head kicker={`Trang tổ trưởng · ${user?.name}`} title={d ? (d.group || "Chưa được gán tổ") : "Đang tải…"} right={d ? <button onClick={printBook} className={btnGhost}>In sổ mượn trả của tổ</button> : undefined} />
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
          {[1, 2, 3, 4].map((i) => <div key={i} className="xl:col-span-3 h-24 rounded-lg bg-gray-100 animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setSubject("")} aria-pressed={!subject} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${!subject ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700"}`}>Cả tổ</button>
            {d.subjects.map((s) => <button key={s.id} onClick={() => setSubject(s.id)} aria-pressed={subject === s.id} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${subject === s.id ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700"}`}>{s.name}</button>)}
          </div>

          <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
            <div className="xl:col-span-3"><StatCard label="Lượt mượn của tổ" value={recs.filter((r) => r.status !== "Từ chối").length} tone="neutral" onClick={() => document.getElementById("head-teachers")?.scrollIntoView({ behavior: "smooth" })} /></div>
            <div className="xl:col-span-3"><StatCard label="Chờ duyệt" value={pendingOnTime} sub={pendingOverdue > 0 ? `+${pendingOverdue} quá ngày` : undefined} tone={pending.length > 0 ? "warn" : "ok"} onClick={() => document.getElementById("head-pending")?.scrollIntoView({ behavior: "smooth" })} /></div>
            <div className="xl:col-span-3"><StatCard label="Quá hạn" value={overdueCount} tone={overdueCount > 0 ? "danger" : "ok"} onClick={() => document.getElementById("head-week")?.scrollIntoView({ behavior: "smooth" })} /></div>
            <div className="xl:col-span-3"><StatCard label="Số GV đã mượn" value={byTeacher.length} tone="neutral" onClick={() => document.getElementById("head-teachers")?.scrollIntoView({ behavior: "smooth" })} /></div>
          </DashboardGrid>

          <div id="head-week"><WeekGrid records={recs} /></div>

          <DashboardGrid>
            <div id="head-teachers" className="xl:col-span-6">
              <Panel title="Sử dụng thiết bị theo giáo viên" count={byTeacher.length} emptyText="Chưa có lượt mượn">
                {byTeacher.length > 0 && (
                  <table className="w-full text-sm"><thead><tr className="bg-gray-50">{["Giáo viên", "Lượt mượn", "Tiết thực hành"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-gray-50">{byTeacher.slice(0, 5).map(([n, x]) => <tr key={n}><td className="px-3 py-2">{n}</td><td className="px-4 py-3 font-semibold">{x.n}</td><td className="px-3 py-2">{x.practice}</td></tr>)}</tbody></table>
                )}
              </Panel>
            </div>
            <div id="head-pending" className="xl:col-span-6">
              <Panel title="Phiếu của tổ đang chờ duyệt" count={pending.length} emptyText="Không có">
                {pending.length > 0 && (
                  <ul className="divide-y divide-gray-50 -my-2">{pending.slice(0, 5).map((r) => <li key={r.id} className="py-2 text-sm"><span className="font-medium">{r.teacherName}</span> · {r.className} · {r.borrowDate} {r.period}<div className="text-xs text-gray-500 truncate">{r.equipment}</div></li>)}</ul>
                )}
              </Panel>
            </div>
            <Panel title="Đề xuất mua sắm của tổ" count={d.proposals.length} emptyText="Chưa có đề xuất" className="md:col-span-2 xl:col-span-12">
              {d.proposals.length > 0 && (<>
                <div className="sm:hidden divide-y divide-gray-100">
                  {d.proposals.map((p) => {
                    const mine = (p.headReviews || []).find((x) => x.group === d.group)
                    return (
                      <div key={p.id} className="p-4 space-y-2 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-gray-900">{p.userName}</div>
                          <GenericStatusBadge status={p.status} tone={p.status === "Đã duyệt" ? "blue" : undefined} />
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
                <div className="hidden sm:block overflow-x-auto"><table className="w-full text-sm"><thead><tr className="bg-gray-50">{["Người đề xuất", "Thiết bị", "Dự kiến", "Trạng thái", "Ý kiến của tổ"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-gray-50">{d.proposals.map((p) => <tr key={p.id}><td className="px-3 py-2">{p.userName}</td><td className="px-3 py-2">{p.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</td><td className="px-4 py-3 whitespace-nowrap">{p.total.toLocaleString("vi-VN")} đ</td><td className="px-4 py-3 text-xs font-semibold">{p.status}</td><td className="px-4 py-3 text-xs">{(() => { const mine = (p.headReviews || []).find((x) => x.group === d.group); return mine ? <span><strong className={mine.opinion === "Đồng ý" ? "text-green-700" : "text-red-700"}>{mine.opinion}</strong>{mine.note ? ` – ${mine.note}` : ""}</span> : p.status === "Chờ duyệt" ? <span className="flex gap-1.5"><button onClick={() => review(p.id, "Đồng ý")} className="px-2 py-1 rounded-md bg-[#14264b] text-white font-semibold">Đồng ý</button><button onClick={() => review(p.id, "Không đồng ý")} className="px-2 py-1 rounded-md bg-gray-100 font-semibold">Không đồng ý</button></span> : "—" })()}</td></tr>)}</tbody></table></div>
              </>)}
            </Panel>
          </DashboardGrid>
        </div>
      )}
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
    </div></main>
  )
}

// ===================================================================
// QUẢN TRỊ HỆ THỐNG: NGƯỜI DÙNG VÀ PHÂN QUYỀN
// ===================================================================
export function UsersTab() {
  const { user: me } = useAuth()
  const [uDlg, setUDlg] = useState<ConfirmDialogState | null>(null)
  const [d, setD] = useState<{ users: AppUser[]; roles: Record<string, string>; groups: string[]; logs: RoleLog[]; testAccounts: boolean } | null>(null)
  const [q, setQ] = useState("")
  const [limit, setLimit] = useState(20)
  const [draft, setDraft] = useState<Record<string, { roles: string[]; group: string }>>({})
  const [nu, setNu] = useState<{ name: string; username: string; email: string; password: string; roles: string[]; group: string; test: boolean } | null>(null)
  const [error, setError] = useState(""), [ok, setOk] = useState("")
  const [nuErr, setNuErr] = useState(""), [nuTried, setNuTried] = useState(false), [nuUserEdited, setNuUserEdited] = useState(false)
  const [created, setCreated] = useState<{ name: string; username: string; password: string } | null>(null)
  const load = useCallback(() => { fetchUsers().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const act = async (fn: () => Promise<unknown>, msg = "") => { setError(""); setOk(""); try { await fn(); setOk(msg); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }
  if (!d) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const pending = d.users.filter((u) => u.status === "pending")
  const others = d.users.filter((u) => u.status !== "pending" && (!q || fold(`${u.name} ${u.email} ${u.username || ""}`).includes(fold(q))))
  const roleBoxes = (val: string[], set: (r: string[]) => void, idp: string) => (
    <div className="flex flex-wrap gap-1.5">{Object.entries(d.roles).map(([k, l]) => (
      <label key={k} className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg border ${val.includes(k) ? "border-[#14264b] bg-[#14264b]/5" : "border-[#e5e2da]"}`}><input type="checkbox" aria-label={`${l} ${idp}`} checked={val.includes(k)} onChange={(e) => set(e.target.checked ? [...val, k] : val.filter((x) => x !== k))} />{l}</label>
    ))}</div>
  )
  const groupSel = (val: string, set: (g: string) => void) => <select aria-label="Tổ chuyên môn" className="border border-[#e5e2da] rounded-lg px-3.5 py-2.5 text-xs" value={val} onChange={(e) => set(e.target.value)}><option value="">— Tổ —</option>{d.groups.map((g) => <option key={g}>{g}</option>)}</select>
  return (
    <div className="space-y-5">
      <Err msg={error} /><Ok msg={ok} />
      {d.testAccounts && <div className="bg-amber-50 border border-amber-200 rounded-md px-4 py-3 text-sm text-amber-900">Đang bật <strong>tài khoản thử nghiệm</strong> (biến TEST_ACCOUNTS=1). Xóa biến này trên Render khi đưa vào sử dụng thật: các tài khoản thử nghiệm sẽ không đăng nhập được nữa.</div>}
      <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100"><h2 className="font-semibold text-gray-900">Yêu cầu chờ duyệt ({pending.length})</h2></div>
        {pending.length === 0 ? <p className="px-5 py-6 text-sm text-gray-500">Không có yêu cầu</p> : (
          <ul className="divide-y divide-gray-50">{pending.map((u) => {
            const dr = draft[u.id] || { roles: u.requestedRoles?.length ? u.requestedRoles : ["teacher"], group: u.requestedGroup || "" }
            return (
              <li key={u.id} className="px-5 py-3.5 space-y-2">
                <div className="flex flex-wrap justify-between gap-2"><div><div className="font-medium text-gray-900">{u.name}</div><div className="text-xs text-gray-500">{u.authType === "google" ? `Google · ${u.email}` : `Tên đăng nhập: ${u.username}${u.email ? ` · ${u.email}` : ""}`} · {vnTime(u.createdAt)}</div></div>
                  <div className="flex gap-2"><button onClick={() => setUDlg({ title: "Từ chối yêu cầu tài khoản", message: `Từ chối yêu cầu của ${u.name}?`, danger: true, confirmText: "Từ chối", onConfirm: () => act(() => rejectUser(u.id), "Đã từ chối") })} className={btnGhost}>Từ chối</button>
                    <button onClick={() => act(() => approveUser(u.id, dr.roles, dr.group), `Đã duyệt ${u.name}`)} className={btnPrimary}>Duyệt</button></div></div>
                <div className="flex flex-wrap items-center gap-2">{roleBoxes(dr.roles, (roles) => setDraft({ ...draft, [u.id]: { ...dr, roles } }), u.name)}{dr.roles.includes("head") && groupSel(dr.group, (group) => setDraft({ ...draft, [u.id]: { ...dr, group } }))}</div>
              </li>
            )
          })}</ul>
        )}
      </section>
      <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100 flex flex-wrap gap-2 items-center justify-between">
          <h2 className="font-semibold text-gray-900">Người dùng ({others.length})</h2>
          <div className="flex gap-2"><input type="search" name="user-search" autoComplete="off" data-lpignore="true" data-1p-ignore aria-label="Tìm người dùng" className="border border-[#e5e2da] rounded-lg px-3 py-1.5 text-sm" placeholder="Tìm tên, email…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(20) }} />
            <button onClick={() => { setNu({ name: "", username: "", email: "", password: randomPassword(), roles: ["teacher"], group: "", test: false }); setNuUserEdited(false); setNuTried(false); setNuErr(""); setCreated(null) }} className={btnPrimary}>+ Tạo tài khoản</button></div>
        </div>
        {nu && (() => {
          const errs = newUserErrors(nu, d.users)
          const firstErr = Object.values(errs)[0] || ""
          const hint = (k: string, h: string) => <p className={`text-xs mt-1 ${errs[k] && nuTried ? "text-red-600" : "text-gray-500"}`}>{errs[k] && nuTried ? errs[k] : h}</p>
          const submit = async () => {
            setNuTried(true); setNuErr("")
            if (firstErr) return
            try { await createUser(nu); setCreated({ name: nu.name, username: nu.username, password: nu.password }); setNu(null); setNuTried(false); setOk(""); load() }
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
              <div className="flex flex-wrap items-center gap-2">{roleBoxes(nu.roles, (roles) => setNu({ ...nu, roles }), "tài khoản mới")}{nu.roles.includes("head") && groupSel(nu.group, (group) => setNu({ ...nu, group }))}
                <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={nu.test} onChange={(e) => setNu({ ...nu, test: e.target.checked })} />Tài khoản thử nghiệm</label></div>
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
          {others.slice(0, limit).map((u) => (
            <div key={u.id} className={`p-4 space-y-2.5 ${u.status === "locked" ? "bg-gray-50 opacity-80" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar user={u} size={32} />
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900 text-sm truncate">{u.name}{u.test && <span className="ml-1 text-xs font-bold text-amber-700">THỬ NGHIỆM</span>}{u.id === me?.id && <span className="ml-1 text-xs text-gray-500">(bạn)</span>}</div>
                    <div className="text-xs text-gray-500 truncate">{u.email || u.username}</div>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-xs font-bold shrink-0 ${u.status === "active" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{u.status === "active" ? "Hoạt động" : "Đã khóa"}</span>
              </div>
              <div>{roleBoxes(u.roles, (roles) => act(() => updateUser(u.id, { roles }), "Đã cập nhật vai trò"), `${u.name} di động`)}</div>
              {u.roles.includes("head") && <div>{groupSel(u.group || "", (group) => act(() => updateUser(u.id, { group }), "Đã cập nhật tổ"))}</div>}
              <div className="flex flex-wrap gap-2 pt-1">
                {u.authType === "password" && <button onClick={() => setUDlg({ title: `Đặt lại mật khẩu cho ${u.name}`, inputLabel: "Mật khẩu mới (≥ 8 ký tự)", inputType: "password", minLength: 8, required: true, onConfirm: (p) => act(() => resetUserPassword(u.id, p), "Đã đặt lại mật khẩu") })} className="min-h-[40px] px-3 rounded-lg border border-[#e5e2da] text-xs font-semibold text-[#14264b]">Đặt lại mật khẩu</button>}
                {u.avatar && <button onClick={() => act(async () => { const r = await fetch(`/api/users/${encodeURIComponent(u.id)}/avatar`, { method: "DELETE" }); if (!r.ok) throw new Error("Lỗi xóa ảnh") }, "Đã xóa ảnh đại diện")} className="min-h-[40px] px-3 rounded-lg border border-[#e5e2da] text-xs font-semibold text-gray-600">Xóa ảnh</button>}
                <button onClick={() => act(() => updateUser(u.id, { status: u.status === "active" ? "locked" : "active" }), u.status === "active" ? "Đã khóa tài khoản" : "Đã mở khóa")} className="min-h-[40px] px-3 rounded-lg border border-[#e5e2da] text-xs font-semibold text-gray-700">{u.status === "active" ? "Khóa" : "Mở khóa"}</button>
              </div>
            </div>
          ))}
        </div>
        <div className="hidden sm:block overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="bg-gray-50">{["Người dùng", "Đăng nhập", "Vai trò", "Tổ", "Trạng thái"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-50">{others.slice(0, limit).map((u) => (
            <tr key={u.id} className={u.status === "locked" ? "bg-gray-50 [&_.font-medium]:text-gray-500" : ""}>
              <td className="px-3 py-2.5 min-w-[180px]"><div className="flex items-center gap-2.5"><Avatar user={u} size={32} /><div><div className="font-medium text-gray-900">{u.name}{u.test && <span className="ml-1 text-xs font-bold text-amber-700">THỬ NGHIỆM</span>}{u.id === me?.id && <span className="ml-1 text-xs text-gray-500">(bạn)</span>}</div><div className="text-xs text-gray-500">{u.email}</div></div></div></td>
              <td className="px-3 py-2.5 text-xs whitespace-nowrap">{u.authType === "google" ? "Google" : <>Mật khẩu · <span className="font-mono">{u.username}</span></>}<div className="text-gray-500">{u.lastLoginAt ? `lần cuối ${vnTime(u.lastLoginAt)}` : "chưa đăng nhập"}</div></td>
              <td className="px-3 py-2.5 min-w-[330px]">{roleBoxes(u.roles, (roles) => act(() => updateUser(u.id, { roles }), "Đã cập nhật vai trò"), u.name)}</td>
              <td className="px-3 py-2.5">{u.roles.includes("head") ? groupSel(u.group || "", (group) => act(() => updateUser(u.id, { group }), "Đã cập nhật tổ")) : <span className="text-xs text-gray-300">—</span>}</td>

              <td className="px-3 py-2.5 whitespace-nowrap"><div className="flex flex-col items-start gap-1"><span className={`px-2 py-0.5 rounded-full text-xs font-bold ${u.status === "active" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{u.status === "active" ? "Hoạt động" : "Đã khóa"}</span>
                {u.authType === "password" && <button onClick={() => setUDlg({ title: `Đặt lại mật khẩu cho ${u.name}`, inputLabel: "Mật khẩu mới (≥ 8 ký tự)", inputType: "password", minLength: 8, required: true, onConfirm: (p) => act(() => resetUserPassword(u.id, p), "Đã đặt lại mật khẩu") })} className="text-xs font-semibold text-[#14264b] hover:underline">Đặt lại mật khẩu</button>}
                {u.avatar && <button onClick={() => act(async () => { const r = await fetch(`/api/users/${encodeURIComponent(u.id)}/avatar`, { method: "DELETE" }); if (!r.ok) throw new Error("Lỗi xóa ảnh") }, "Đã xóa ảnh đại diện")} className="text-xs font-semibold text-gray-500 hover:text-red-600">Xóa ảnh</button>}
                <button onClick={() => act(() => updateUser(u.id, { status: u.status === "active" ? "locked" : "active" }), u.status === "active" ? "Đã khóa tài khoản" : "Đã mở khóa")} className="text-xs font-semibold text-gray-500 hover:text-red-600">{u.status === "active" ? "Khóa" : "Mở khóa"}</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
        {others.length > limit && (
          <div className="px-5 py-3 border-t border-gray-100 text-center">
            <button onClick={() => setLimit((n) => n + 20)} className="px-4 py-2 rounded-md border border-[#e5e2da] bg-white hover:bg-gray-50 text-xs font-semibold text-[#14264b]">
              Xem thêm {Math.min(20, others.length - limit)} người (còn {others.length - limit})
            </button>
          </div>
        )}
      </section>
      <section className={`${card} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-gray-100"><h2 className="font-semibold text-gray-900">Nhật ký phân quyền</h2></div>
        {d.logs.length === 0 ? <p className="px-5 py-6 text-sm text-gray-500">Chưa có</p> : <ul className="divide-y divide-gray-50 max-h-72 overflow-y-auto">{d.logs.map((l) => <li key={l.id} className="px-5 py-2 text-sm"><span className="text-xs text-gray-500 mr-2">{vnTime(l.createdAt)}</span><strong>{l.by}</strong> · {l.action} · {l.targetName}{l.detail ? ` – ${l.detail}` : ""}</li>)}</ul>}
      </section>
      <p className="text-xs text-gray-500">Vai trò: <span className={`px-1.5 rounded ${ROLE_CLS.sysadmin}`}>Quản trị hệ thống</span> quản lý tài khoản · <span className={`px-1.5 rounded ${ROLE_CLS.equipment}`}>Nhân viên thiết bị</span> nghiệp vụ phòng thiết bị · <span className={`px-1.5 rounded ${ROLE_CLS.principal}`}>Ban giám hiệu</span> xác nhận mất, duyệt mua sắm, kế hoạch · <span className={`px-1.5 rounded ${ROLE_CLS.head}`}>Tổ trưởng</span> theo dõi tổ · <span className={`px-1.5 rounded ${ROLE_CLS.teacher}`}>Giáo viên</span> đăng ký mượn. Email trong ADMIN_EMAILS luôn có quyền quản trị (tài khoản dự phòng).</p>
      <ConfirmDialog state={uDlg} onClose={() => setUDlg(null)} />
    </div>
  )
}
