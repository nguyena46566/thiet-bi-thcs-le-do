import { useEffect, useState } from "react"
import logoImg from "@/imports/Logo.jpg"
import { fetchAuthOptions, loginPassword, registerAccount, type AuthOptions } from "./api"
import { useAuth } from "./AuthContext"

const card = "bg-white rounded-lg border border-[#e5e2da]"
const field = "w-full min-h-11 border border-[#778398] rounded-md px-3.5 py-2.5 text-base focus:outline-none focus:border-[#14264b] focus:ring-2 focus:ring-[#14264b] bg-white"
const label = "block text-sm font-medium text-[#303b4e] mb-1.5"
const btnPrimary = "px-4 py-2.5 min-h-11 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white text-base font-medium disabled:bg-[#536480] disabled:cursor-not-allowed"
const btnGhost = "px-3.5 py-2.5 min-h-11 rounded-md border border-[#778398] bg-white hover:bg-[#faf9f5] text-[#181a1f] text-base font-medium disabled:opacity-50"
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-rose-50 border border-rose-200 text-rose-700 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)
const Ok = ({ msg }: { msg: string }) => (msg ? <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md px-4 py-2.5 text-sm mb-3">{msg}</div> : null)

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
    setError(""); setOk(""); setBusy(true)
    try { const res = await loginPassword(username, password); setLoggedIn(res.user); if (!window.location.hash.startsWith("#thiet-bi/")) go(res.landing || "home") }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi đăng nhập") } finally { setBusy(false) }
  }
  const doRegister = async () => {
    setError(""); setOk("")
    if (r.password !== r.password2) { setError("Hai lần nhập mật khẩu không khớp"); return }
    setBusy(true)
    try { await registerAccount(r); setOk("Đã gửi đăng ký. Bạn có thể đăng nhập sau khi quản trị viên duyệt tài khoản."); setR({ ...r, password: "", password2: "" }); setTab("login"); setF({ username: r.username, password: "" }) }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#f7f6f2] px-4 py-6 sm:px-6 sm:py-10">
      <div className={`w-full overflow-hidden rounded-2xl border border-[#e5e2da] bg-white shadow-md shadow-[#14264b]/5 ${tab === "login" ? "max-w-[34rem] lg:grid lg:max-w-4xl lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "max-w-3xl"}`}>
        <header className={`flex items-center gap-4 bg-[#14264b] px-5 py-5 text-white sm:px-8 ${tab === "login" ? "lg:flex-col lg:items-start lg:justify-center lg:gap-5 lg:p-10" : ""}`}>
          <img src={logoImg} alt="" className="size-12 shrink-0 rounded-lg bg-white object-contain lg:size-16" />
          <div>
            <p className="text-base font-semibold leading-tight sm:text-lg">Trường THCS Lê Độ</p>
            <p className="mt-1 text-sm text-[#d4dce9]">Quản lý thiết bị dạy học</p>
          </div>
        </header>
        <section className="min-w-0 border-t-2 border-[#d99b26] p-5 sm:px-8 sm:py-7">
          <h1 className="mb-5 text-xl font-bold text-[#14264b] sm:text-2xl">{tab === "login" ? "Đăng nhập" : "Đăng ký tài khoản"}</h1>
          {tab === "register" && <p className="mb-5 text-center text-sm sm:text-base text-[#303b4e]">Tài khoản mới cần được quản trị viên duyệt trước khi đăng nhập.</p>}
          <Err msg={error} /><Ok msg={ok} />
          {tab === "login" ? (
            <div className="space-y-4">
              {opt?.google !== false && (
                <>
                  <button onClick={() => {
                    if (location.hash.startsWith("#thiet-bi/")) sessionStorage.setItem("equipmentLanding", location.hash)
                    loginGoogle()
                  }} className="w-full flex items-center justify-center gap-2 min-h-11 px-3 py-2.5 text-base rounded-md border border-[#778398] hover:bg-[#faf9f5] font-semibold text-[#181a1f]">
                    <svg className="size-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                    Đăng nhập bằng Google
                  </button>
                  <div className="flex items-center gap-3 text-sm text-[#303b4e]"><span className="flex-1 h-px bg-[#e5e2da]" />hoặc<span className="flex-1 h-px bg-[#e5e2da]" /></div>
                </>
              )}
              <form onSubmit={(e) => { e.preventDefault(); doLogin() }} className="space-y-4">
                <div><label className={label} htmlFor="lg-user">Tên đăng nhập</label><input id="lg-user" autoComplete="username" className={field} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
                <div><label className={label} htmlFor="lg-pass">Mật khẩu</label><input id="lg-pass" type="password" autoComplete="current-password" className={field} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
                <button type="submit" disabled={busy || !f.username || !f.password} className={`${btnPrimary} w-full`}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
              </form>

            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); doRegister() }} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div><label className={label} htmlFor="rg-name">Họ và tên *</label><input id="rg-name" className={field} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></div>
                <div><label className={label} htmlFor="rg-email">Email</label><input id="rg-email" type="email" className={field} value={r.email} onChange={(e) => setR({ ...r, email: e.target.value })} /></div>
                <div className="sm:col-span-2"><label className={label} htmlFor="rg-user">Tên đăng nhập *</label><input id="rg-user" className={field} value={r.username} placeholder="vd: nguyenvana" onChange={(e) => setR({ ...r, username: e.target.value.toLowerCase() })} /></div>

                <div><label className={label} htmlFor="rg-p1">Mật khẩu * (tối thiểu 8 ký tự)</label><input id="rg-p1" type="password" autoComplete="new-password" className={field} value={r.password} onChange={(e) => setR({ ...r, password: e.target.value })} /></div>
                <div><label className={label} htmlFor="rg-p2">Nhập lại mật khẩu *</label><input id="rg-p2" type="password" autoComplete="new-password" className={field} value={r.password2} onChange={(e) => setR({ ...r, password2: e.target.value })} /></div>
              </div>
              <div><span className={label}>Vai trò đề nghị</span>
                <div className="flex flex-wrap gap-2">{Object.entries(opt?.roles || {}).filter(([k]) => k !== "sysadmin" && k !== "librarian").map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 text-sm px-3 py-2 min-h-11 cursor-pointer rounded-md border border-[#e5e2da]"><input type="checkbox" className="size-4 accent-[#14264b]" checked={r.requestedRoles.includes(k)} onChange={(e) => setR({ ...r, requestedRoles: e.target.checked ? [...r.requestedRoles, k] : r.requestedRoles.filter((x) => x !== k) })} />{l}</label>
                ))}</div></div>
              {r.requestedRoles.includes("head") && <div><label className={label} htmlFor="rg-g">Tổ chuyên môn</label><select id="rg-g" className={field} value={r.group} onChange={(e) => setR({ ...r, group: e.target.value })}><option value="">Chọn tổ…</option>{opt?.groups.map((g) => <option key={g}>{g}</option>)}</select></div>}
              <button type="submit" disabled={busy || !r.name || !r.username || !r.password} className={`${btnPrimary} w-full`}>Gửi yêu cầu tài khoản</button>
            </form>
          )}
          <div className="mt-3 text-center text-sm sm:text-base text-[#303b4e]">
            {tab === "login" ? "Chưa có tài khoản? " : "Đã có tài khoản? "}
            <button type="button" disabled={busy} className="min-h-11 font-semibold text-[#173d78] underline underline-offset-4"
              onClick={() => { setTab(tab === "login" ? "register" : "login"); setError(""); setOk("") }}>
              {tab === "login" ? "Đăng ký" : "Đăng nhập"}
            </button>
          </div>
          {opt && opt.testAccounts.length > 0 && (
            <details aria-label="Tài khoản thử nghiệm" className="mt-5 pt-4 border-t border-[#e5e2da]">
              <summary className="cursor-pointer select-none text-sm font-semibold text-[#14264b] hover:underline">
                Tài khoản thử nghiệm ({opt.testAccounts.filter((t) => t.username !== "thuvien").length}) · Mật khẩu: <code className="font-mono font-bold">{opt.testPassword}</code>
              </summary>
              <div className="mt-3 grid sm:grid-cols-2 gap-2">{opt.testAccounts.filter((t) => t.username !== "thuvien").map((t) => (
                <button key={t.username} type="button" disabled={busy} onClick={() => doLogin(t.username, opt.testPassword || "")} className="text-left px-3 py-2 min-h-11 rounded-md bg-[#faf9f5] border border-[#e5e2da] hover:border-[#14264b] text-sm">
                  <span className="font-mono font-semibold text-[#14264b]">{t.username}</span>
                  <span className="block text-xs text-[#303b4e]">{t.label}</span>
                </button>
              ))}</div>
            </details>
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
        <p className="text-base text-[#303b4e]">Đây là cổng nội bộ của Trường THCS Lê Độ — bạn chỉ có thể đăng nhập sau khi Quản trị viên kích hoạt tài khoản.</p>
        <div className="pt-2"><button onClick={logout} className={btnGhost}>Quay lại trang đăng nhập</button></div>
      </section>
    </main>
  )
}
