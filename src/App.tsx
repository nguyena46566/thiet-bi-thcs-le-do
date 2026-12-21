import { Fragment, useState, useEffect, useCallback, useRef } from "react"
import logoImg from "@/imports/Logo.jpg"
import { AuthProvider, useAuth } from "@/AuthContext"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { ToastHost, showToast } from "./Toast"
import { EmptyState } from "./UiHelpers"
import { InventoryTab, PurchasesTab, PointsTab, ReturnDialog, MyPointsCard } from "./Inventory"
import { AuditTab, MaintenanceTab, ReportsTab, YearEndReportTab, EquipmentPage, Dashboard, DisposalTab, BooksTab, LossTab, isOverduePending } from "./Operations"
import { RoomsTab, ProposalsTab, MyProposals } from "./School"
import { MinlistTab } from "./Minlist"
import { ChemicalsTab, PlansTab, DecisionsTab } from "./Planning"
import { LoginPage, PendingPage, PrincipalPage, HeadPage, UsersTab, ChangePassword } from "./Roles"
import { SystemTab, LoginLogTab, CsdlExportTab, EvidenceTab } from "./Ops"
import { PrivacyPage, ConsentGate, ProfilePage, GuestPage, GuestSlipPage, GuestsTab, DataRequestsTab } from "./Privacy"
import { CirculationTab, ReadersTab, ReadingPeriodsTab, StocktakeTab, LibraryStatsTab, OpacPage, MyLibraryLoans, LibraryRulesNotice } from "./Circulation"
import { Avatar } from "@/Avatar"
import { SUBJECTS, badgeColor } from "./subjects"
import { NAV_ICON } from "./navIcons"
import { NotificationBell } from "./NotificationBell"
import { ChevronDown, Search as SearchIcon } from "lucide-react"
import { TeacherHome, BorrowPage, SubjectsPage, InfoPage } from "./Teacher"
import { EquipmentStaffPage, LibrarianPage, SysadminPage } from "./StaffPages"
import { PointsRulesText } from "./Inventory"
import { ReceiptsTab, BooksTab as LibBooksTab, ShelvesTab, LibraryLedgerTab, BookCopyPage, ShelfPage } from "./Library"
import ChatWidget from "@/ChatWidget"
import {
  fetchRecords,
  fetchMyRecords,
  updateRecordStatus,
  rejectStaleRecords,
  deleteRecord,
  fetchNotifications,
  fetchUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  type BorrowRecord,
  type BorrowDraft,
  type RecordStatus,
  type Notification,
  sendRemindersNow,
  fetchAvailable,
  fold,
  fetchDemoActive,
} from "@/api"

type Page = "home" | "admin" | "noiquy" | "mine" | string


// ============ TIỆN ÍCH NGÀY THÁNG ============
/** "DD/MM/YYYY" -> Date (00:00 giờ máy) hoặc null */
function parseVN(d?: string): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((d || "").trim())
  if (!m) return null
  const dt = new Date(0)
  dt.setFullYear(+m[3], +m[2] - 1, +m[1]) // setFullYear: năm < 100 không bị đổi thành 19xx
  dt.setHours(0, 0, 0, 0)
  return dt.getDate() === +m[1] ? dt : null
}
/** "DD/MM/YYYY" -> "YYYY-MM-DD" cho ô chọn ngày */
const vnToIso = (d: string) => { const dt = parseVN(d); return dt ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}` : "" }
/** "YYYY-MM-DD" -> "DD/MM/YYYY" */
const isoToVn = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}` : "" }
const todayStart = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t }
const tomorrowVN = () => { const t = todayStart(); t.setDate(t.getDate() + 1); return `${String(t.getDate()).padStart(2, "0")}/${String(t.getMonth() + 1).padStart(2, "0")}/${t.getFullYear()}` }
/** Phiếu đang mượn đã quá ngày trả */
const isOverdue = (r: BorrowRecord) => r.status === "Mượn" && (parseVN(r.returnDate)?.getTime() ?? Infinity) < todayStart().getTime()
/** Phiếu chưa được duyệt mà đã qua ngày mượn */
const isStalePending = (r: BorrowRecord) => r.status === "Chờ duyệt" && (parseVN(r.borrowDate)?.getTime() ?? Infinity) < todayStart().getTime()

const STATUS_LABEL: Record<string, string> = { "Chờ duyệt": "Chờ duyệt", "Mượn": "Đang mượn", "Trả": "Đã trả", "Từ chối": "Từ chối" }
const STATUS_CLS: Record<string, string> = { "Chờ duyệt": "bg-amber-50 text-amber-800 border-amber-200", "Mượn": "bg-blue-50 text-blue-800 border-blue-200", "Trả": "bg-emerald-50 text-emerald-800 border-emerald-200", "Từ chối": "bg-rose-50 text-rose-700 border-rose-200" }

function StatusBadge({ r }: { r: BorrowRecord; small?: boolean }) {
  const overdue = isOverdue(r)
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium whitespace-nowrap ${overdue ? "bg-rose-50 text-rose-700 border-rose-200" : STATUS_CLS[r.status] || "bg-slate-50 text-slate-600 border-slate-200"}`}>
      {overdue ? "Quá hạn trả" : STATUS_LABEL[r.status] || r.status}
      {isStalePending(r) && <span className="ml-1 font-normal opacity-80" title="Đã qua ngày mượn mà chưa được duyệt">· quá ngày</span>}
    </span>
  )
}

/** Báo cho các thành phần khác (badge trên thanh điều hướng) rằng thông báo vừa thay đổi */
const notifyNotifsChanged = () => window.dispatchEvent(new Event("notifs-changed"))

// ============ NAV ============
// ============ KHUNG TRANG: THANH BÊN TRÁI (máy tính) + THANH TRÊN (điện thoại) ============
function Sidebar({ page, setPage }: { page: Page; setPage: (p: Page) => void }) {
  const { user, login, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const inAdmin = page.startsWith("admin")
  const adminSection = inAdmin ? page.split("/")[1] || "tong-quan" : ""

  useEffect(() => {
    if (!user?.isAdmin) return
    const refresh = () => { if (document.visibilityState === "visible") fetchUnreadCount().then(setUnreadCount).catch(() => {}) }
    refresh()
    const interval = setInterval(refresh, 30000)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("notifs-changed", refresh)
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("notifs-changed", refresh) }
  }, [user?.isAdmin])
  useEffect(() => { setOpen(false) }, [page])

  const go = (p: Page) => { setPage(p); setOpen(false) }
  const badge = unreadCount > 99 ? "99+" : String(unreadCount)
  const item = (key: string, label: string, active: boolean, onClick: () => void, _dot?: string, extra?: React.ReactNode, hidden?: boolean) => {
    const Icon = NAV_ICON[key]
    return (
      <button key={key} onClick={onClick} aria-current={active ? "page" : undefined} hidden={hidden}
        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-md text-[15px] text-left transition-colors ${active ? "bg-[#233d73] text-white font-semibold" : "text-[#d4dce9] hover:bg-white/8 hover:text-white"}`}>
        {Icon && <Icon aria-hidden="true" className={`w-[18px] h-[18px] flex-shrink-0 ${active ? "text-[#f2c45a]" : "text-[#8ea1c4]"}`} strokeWidth={1.8} />}
        <span className="flex-1 min-w-0 truncate">{label}</span>
        {extra}
      </button>
    )
  }
  const groupTitle = (t: string) => <div className="px-3.5 pt-6 pb-2 text-xs font-semibold uppercase tracking-wider text-[#95a8ca]">{t}</div>
  // Khu quản lý: nhóm thu gọn được (mở sẵn nhóm đang làm việc), có ô tìm chức năng
  const [closed, setClosed] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("menu-closed") || "{}") } catch { return {} } })
  const [personalOpen, setPersonalOpen] = useState(() => { try { return sessionStorage.getItem("menu-personal-open") === "1" } catch { return false } })
  const [menuQ, setMenuQ] = useState("")
  useEffect(() => { setMenuQ("") }, [user?.id])
  const togglePersonal = () => { const next = !personalOpen; setPersonalOpen(next); try { sessionStorage.setItem("menu-personal-open", next ? "1" : "0") } catch { /* bỏ qua */ } }
  const toggleGroup = (g: string, nowClosed: boolean) => { const next = { ...closed, [g]: !nowClosed }; setClosed(next); try { localStorage.setItem("menu-closed", JSON.stringify(next)) } catch { /* bỏ qua */ } }
  const qf = fold(menuQ.trim())

  const content = (
    <div className="flex flex-col h-full bg-[#14264b] text-[#f3f1ea]">
      <button onClick={() => go("home")} className="flex items-center gap-3 px-4 py-4 border-b border-white/10 text-left hover:bg-white/5" aria-label="Trường THCS Lê Độ – Trang chủ">
        <img src={logoImg} alt="" className="h-9 w-9 rounded-md object-cover bg-white" />
        <span className="leading-tight min-w-0">
          <span className="block text-sm font-bold text-white truncate">THCS Lê Độ</span>
          <span className="block text-xs text-[#a8b8d4] truncate">Thiết bị dạy học</span>
        </span>
      </button>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-4 sidebar-scroll" aria-label="Điều hướng chính">
        {(user?.isSysadmin || user?.isEquipment || user?.isPrincipal) ? (
          <>
            {groupTitle("Vai trò của tôi")}
            {user?.isEquipment && item("nv-thiet-bi", "Nhân viên thiết bị", page === "nv-thiet-bi", () => go("nv-thiet-bi"))}
            {user?.isPrincipal && item("bgh", "Ban giám hiệu", page === "bgh", () => go("bgh"))}
            {user?.isHead && item("to-truong", `Tổ trưởng – ${user.group?.replace(/^Tổ /, "") || "tổ"}`, page === "to-truong", () => go("to-truong"))}
            {user?.isSysadmin && item("quan-tri", "Quản trị hệ thống", page === "quan-tri", () => go("quan-tri"))}

            {user && (
              <label key={user.id} className="relative block mt-3 mx-0.5">
                <span className="sr-only">Tìm chức năng</span>
                <SearchIcon aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8ea1c4]" />
                <input type="search" name="menu-search" autoComplete="off" data-lpignore="true" data-1p-ignore spellCheck={false} aria-label="Tìm chức năng" value={menuQ} onChange={(e) => setMenuQ(e.target.value)} placeholder="Tìm chức năng…" className="w-full rounded-md border border-white/15 bg-white/8 placeholder-[#8ea1c4] text-white text-xs pl-8 pr-2 py-1.5 focus:bg-white/12 focus:border-[#d99b26] focus:outline-none" />
              </label>
            )}

            {ADMIN_MENU.filter((g) => g.group !== "Thư viện" && g.items.some((it) => menuAllowed(user, g.group, it.id))).map((g) => {
              const name = g.group || "Điều hành"
              const items = g.items.filter((it) => menuAllowed(user, g.group, it.id))
              const hasActive = inAdmin && items.some((it) => it.id === adminSection)
              const match = (label: string) => !qf || fold(label).includes(qf)
              if (qf && !items.some((it) => match(it.label))) return null
              const defaultOpen =
                (user?.isSysadmin && name === "Hệ thống") ||
                (user?.isEquipment && ["Điều hành", "Nghiệp vụ", "Danh mục"].includes(name)) ||
                (user?.isPrincipal && !user?.isEquipment && name === "Điều hành")
              const isClosed = !qf && !hasActive && (closed[name] ?? !defaultOpen)
              return (
                <div key={name}>
                  <button onClick={() => toggleGroup(name, isClosed)} aria-expanded={!isClosed} className="w-full flex items-center justify-between px-3 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8ea1c4] hover:text-white">
                    <span>{name}</span><ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 transition-transform ${isClosed ? "-rotate-90" : ""}`} />
                  </button>
                  {items.map((it) => item(it.id, it.label, inAdmin && adminSection === it.id, () => { setMenuQ(""); go(`admin/${it.id}`) }, undefined,
                    it.id === "thong-bao" && unreadCount > 0 ? <span className="text-[11px] font-semibold rounded px-1.5 py-0.5 bg-rose-600 text-white">{badge}</span> : null, isClosed || !match(it.label)))}
                </div>
              )
            })}

            {(() => {
              const inPersonal = ["home", "muon", "mine", "mon-hoc"].includes(page) || SUBJECTS.some((s) => s.id === page)
              const personalShown = personalOpen || inPersonal
              return (
                <div>
                  <button onClick={togglePersonal} aria-expanded={personalShown} className="w-full flex items-center justify-between px-3 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8ea1c4] hover:text-white">
                    <span>Cá nhân</span><ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 transition-transform ${personalShown ? "" : "-rotate-90"}`} />
                  </button>
                  {item("home", "Lịch mượn của tôi", page === "home", () => go("home"), "", null, !personalShown)}
                  {item("muon", "Đăng ký mượn", page === "muon", () => go("muon"), "", null, !personalShown)}
                  {item("mine", "Phiếu của tôi", page === "mine", () => go("mine"), "", null, !personalShown)}
                  {item("mon-hoc", "Thiết bị theo môn", page === "mon-hoc" || SUBJECTS.some((s) => s.id === page), () => go("mon-hoc"), "", null, !personalShown)}
                </div>
              )
            })()}
            {groupTitle("Thông tin")}
            {item("thong-tin", "Nội quy & hướng dẫn", page === "thong-tin" || page === "noiquy", () => go("thong-tin"))}
          </>
        ) : (
          <>
            {user?.isHead && <>
              {groupTitle("Vai trò của tôi")}
              {item("to-truong", `Tổ trưởng – ${user.group?.replace(/^Tổ /, "") || "tổ"}`, page === "to-truong", () => go("to-truong"))}
            </>}
            {groupTitle(user ? "Thiết bị dạy học" : "Tra cứu")}
            {item("home", user ? "Lịch mượn của tôi" : "Trang chủ", page === "home", () => go("home"))}
            {user && item("muon", "Đăng ký mượn", page === "muon", () => go("muon"))}
            {user && item("mine", "Phiếu của tôi", page === "mine", () => go("mine"))}
            {item("mon-hoc", "Thiết bị theo môn", page === "mon-hoc" || SUBJECTS.some((s) => s.id === page), () => go("mon-hoc"))}
            {groupTitle("Thông tin")}
            {item("thong-tin", "Nội quy & hướng dẫn", page === "thong-tin" || page === "noiquy", () => go("thong-tin"))}
          </>
        )}
      </nav>
      <div className="p-3 border-t border-white/10">
        {user ? (() => {
          const roleLabel = user.isSysadmin ? "Quản trị hệ thống" : user.isPrincipal ? "Ban giám hiệu" : user.isEquipment ? "Nhân viên thiết bị" : user.isHead ? "Tổ trưởng" : "Giáo viên"
          return (
          <div className="flex items-center gap-2 px-1 py-1">
            <Avatar user={user} size={30} />
            <button onClick={() => go("ho-so")} title={`${user.name} · ${roleLabel}${user.test ? " · thử nghiệm" : ""}`} className="flex-1 min-w-0 text-left">
              <span className="block text-xs font-semibold text-white truncate">{user.name}</span>
              <span className="block text-[11px] text-[#a8b8d4] truncate">{roleLabel} · Hồ sơ</span>
            </button>
            <button onClick={() => { setMenuQ(""); logout() }} className="text-xs text-[#d4dce9] hover:text-white px-2 py-1 rounded border border-white/15 hover:bg-white/10">Thoát</button>
          </div>
          )
        })() : (
          <button onClick={login} className="w-full px-4 py-3 rounded-md bg-[#d99b26] text-[#14264b] font-semibold text-sm hover:bg-[#e3a935]">Đăng nhập</button>
        )}
      </div>
    </div>
  )

  return (
    <>
      <aside aria-label="Menu chính" className="hidden lg:block fixed inset-y-0 left-0 w-64 bg-[#14264b] z-40">{content}</aside>
      <header className="lg:hidden fixed top-0 inset-x-0 z-40 h-14 bg-[#14264b] text-white flex items-center px-3 gap-2">
        <button onClick={() => go("home")} className="flex items-center gap-2 flex-1 min-w-0" aria-label="THCS Lê Độ – Trang chủ">
          <img src={logoImg} alt="" className="h-8 w-8 rounded-md object-cover bg-white" />
          <span className="font-bold text-sm truncate">THCS Lê Độ · Thiết bị</span>
        </button>
        {user?.isAdmin && unreadCount > 0 && <span className="text-xs font-semibold rounded px-1.5 py-0.5 bg-rose-600 text-white">{badge}</span>}
        <button onClick={() => setOpen(true)} className="p-2 rounded-md text-white/80 hover:bg-white/10" aria-label="Mở menu" aria-expanded={open}>
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
      </header>
      {open && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-slate-900/45" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 max-w-[85vw] bg-[#14264b] shadow-lg">{content}</div>
        </div>
      )}
    </>
  )
}

/** Tiêu đề trang thống nhất: không dùng kicker phía trên h1 */
function PageHeader({ kicker, title, right, back }: { kicker?: React.ReactNode; title: string; right?: React.ReactNode; back?: { label: string; onClick: () => void } }) {
  return (
    <div className="mb-7 pb-5 border-b border-[#e5e2da]">
      {back && <button onClick={back.onClick} className="text-sm font-medium text-[#555b66] hover:text-[#14264b] mb-2 inline-flex items-center gap-1">‹ {back.label}</button>}
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">{title}</h1>
          {kicker && <span className="text-sm text-[#555b66]">{kicker}</span>}
        </div>
        {right}
      </div>
    </div>
  )
}

// ============ NỘI QUY PAGE ============
/** Nội quy mượn – trả thiết bị: hiển thị trong mục Thông tin thêm */
function NoiQuyContent() {
  return (
    <div className="space-y-6 text-sm text-gray-700 leading-relaxed">

            <section>
              <h2 className="text-lg font-bold text-[#14264b] mb-3 flex items-center gap-2">
                <span className="w-7 h-7 bg-[#14264b] text-white rounded-full flex items-center justify-center text-xs font-bold">1</span>
                Quy định chung
              </h2>
              <ul className="space-y-2 ml-9">
                <li>- Thiết bị dạy học là tài sản của nhà trường, phục vụ công tác giảng dạy và học tập.</li>
                <li>- Giáo viên có trách nhiệm bảo quản thiết bị trong suốt thời gian mượn.</li>
                <li>- Mọi hành vi làm hỏng, mất thiết bị phải báo cáo ngay và chịu trách nhiệm bồi thường.</li>
                <li>- Không được cho người khác mượn lại thiết bị đã đăng ký.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-[#14264b] mb-3 flex items-center gap-2">
                <span className="w-7 h-7 bg-[#14264b] text-white rounded-full flex items-center justify-center text-xs font-bold">2</span>
                Quy trình đăng ký mượn
              </h2>
              <ul className="space-y-2 ml-9">
                <li className="font-semibold text-red-600">- Đăng ký mượn phải thực hiện trước ít nhất 24 giờ so với thời gian cần sử dụng.</li>
                <li>- Quản trị viên (nhân viên thiết bị) sẽ đăng ký trên hệ thống theo yêu cầu của giáo viên.</li>
                <li>- Giáo viên cung cấp đầy đủ thông tin: họ tên, lớp dạy, tên thiết bị, số lượng, ngày mượn, ngày trả.</li>
                <li>- Sau khi đăng ký thành công, hệ thống sẽ gửi thông báo xác nhận.</li>
                <li>- Giáo viên nhận thiết bị tại phòng thiết bị vào ngày đã đăng ký.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-[#14264b] mb-3 flex items-center gap-2">
                <span className="w-7 h-7 bg-[#14264b] text-white rounded-full flex items-center justify-center text-xs font-bold">3</span>
                Quy định trả thiết bị
              </h2>
              <ul className="space-y-2 ml-9">
                <li>- Trả thiết bị đúng hạn đã đăng ký.</li>
                <li>- Kiểm tra tình trạng thiết bị trước khi trả, đảm bảo đầy đủ và nguyên vẹn.</li>
                <li>- Vệ sinh thiết bị sạch sẽ trước khi trả (đặc biệt thiết bị thí nghiệm).</li>
                <li>- Nếu cần gia hạn, phải thông báo trước khi hết hạn.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-[#14264b] mb-3 flex items-center gap-2">
                <span className="w-7 h-7 bg-[#14264b] text-white rounded-full flex items-center justify-center text-xs font-bold">4</span>
                Xử lý vi phạm
              </h2>
              <ul className="space-y-2 ml-9">
                <li>- Trả trễ: nhắc nhở lần 1, lần 2 trở đi sẽ bị hạn chế quyền mượn.</li>
                <li>- Làm hỏng thiết bị: bồi thường theo giá trị hoặc mua mới thay thế.</li>
                <li>- Làm mất thiết bị: bồi thường 100% giá trị thiết bị.</li>
              </ul>
            </section>

            <div className="bg-amber-50 border border-amber-200 rounded-md p-5 mt-6">
              <h3 className="font-bold text-amber-800 mb-2 flex items-center gap-2">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
                Lưu ý quan trọng
              </h3>
              <p className="text-amber-700 text-sm">
                Phải đăng ký mượn <strong>trước ít nhất 24 giờ</strong>. Hệ thống sẽ không chấp nhận đăng ký nếu ngày mượn cách thời điểm hiện tại chưa đủ 24 giờ.
              </p>
            </div>
    </div>
  )
}

// ============ HOME PAGE (public - hiển thị danh sách cho mọi người xem) ============
const WEEKDAYS = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"]
/** "Thứ Sáu, 06/11" */
const dayLabel = (d: Date) => `${WEEKDAYS[d.getDay()]}, ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`
const SLOT_OPTIONS = [1, 2, 3, 4, 5].map((n) => [`S${n}`, `Sáng – tiết ${n}`]).concat([1, 2, 3, 4, 5].map((n) => [`C${n}`, `Chiều – tiết ${n}`]))
const card = "bg-white rounded-lg border border-[#e5e2da]"

function HomePage({ setPage, onQuick }: { setPage: (p: Page) => void; onQuick: (d: BorrowDraft) => void }) {
  const { user, login } = useAuth()
  const [records, setRecords] = useState<BorrowRecord[]>([])
  const [mine, setMine] = useState<BorrowRecord[] | null>(null)
  const [shown, setShown] = useState(8)
  const [groupFilter, setGroupFilter] = useState("Tất cả")
  // Mặc định ngày kia: ngày mai tiết sớm thường không đủ 24 giờ theo nội quy
  const [quick, setQuick] = useState(() => { const t = todayStart(); t.setDate(t.getDate() + 2); if (t.getDay() === 6) t.setDate(t.getDate() + 2); else if (t.getDay() === 0) t.setDate(t.getDate() + 1); return { subjectId: SUBJECTS[0].id, date: t.toLocaleDateString("sv-SE"), slot: "S1" } })

  useEffect(() => { fetchRecords().then(setRecords).catch(console.error) }, [])
  useEffect(() => { if (user) fetchMyRecords().then(setMine).catch(() => setMine([])) }, [user])

  const today = todayStart()
  const sameDay = (s: string) => parseVN(s)?.getTime() === today.getTime()
  const lending = records.filter((r) => r.status === "Mượn").length
  const dueToday = records.filter((r) => r.status === "Mượn" && sameDay(r.returnDate)).length
  const pendingAll = records.filter((r) => r.status === "Chờ duyệt")
  const pendingStale = pendingAll.filter(isStalePending).length
  const pending = pendingAll.length - pendingStale
  const overdue = records.filter(isOverdue).length
  const upcoming = (mine || [])
    .filter((r) => (r.status === "Chờ duyệt" || r.status === "Mượn") && (parseVN(r.returnDate)?.getTime() ?? 0) >= today.getTime())
    .sort((a, b) => (parseVN(a.borrowDate)?.getTime() || 0) - (parseVN(b.borrowDate)?.getTime() || 0))
  const quickDate = parseVN(isoToVn(quick.date))
  const firstName = user?.name.trim().split(/\s+/).pop()

  const groups = ["Tất cả", ...Array.from(new Set(SUBJECTS.map((s) => s.group)))]
  const visibleSubjects = groupFilter === "Tất cả" ? SUBJECTS : SUBJECTS.filter((s) => s.group === groupFilter)

  const submitQuick = () => {
    if (!user) { login(); return }
    const s = SUBJECTS.find((x) => x.id === quick.subjectId)!
    onQuick({ subjectId: s.id, subjectName: s.name, teacherName: "", className: "", equipment: "", items: [], borrowDate: isoToVn(quick.date), returnDate: isoToVn(quick.date), period: "", periods: [quick.slot], periodPPCT: "", notes: "", missing: [] })
  }
  const openAI = (prompt?: string) => window.dispatchEvent(new CustomEvent("open-chat-widget", { detail: prompt || "" }))
  const selectCls = "w-full border border-[#d6d2c8] rounded-md px-3.5 py-2.5 text-[15px] bg-white text-[#181a1f] focus:outline-none focus:border-[#14264b] focus:ring-1 focus:ring-[#14264b]"

  const aiPrompts = [
    "Bài Áp suất chất lỏng (Vật lí 8) cần những thiết bị nào?",
    "Kiểm tra kính hiển vi sinh học còn trống thứ Sáu tuần này không?",
    "Soạn phiếu mượn bộ thí nghiệm Hóa học lớp 8A sáng thứ Tư tiết 2",
  ]

  return (
    <main className="pt-18 lg:pt-9 pb-24 px-5 lg:px-10">
      <div className="max-w-[1380px] mx-auto space-y-8">
        <header className="pb-6 border-b border-[#e5e2da] flex flex-wrap items-end justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <h1 className="text-[28px] font-bold text-[#181a1f] tracking-tight">
              {user ? (user.isAdmin ? `Xin chào, ${user.name}` : `Xin chào thầy/cô ${firstName}`) : "Sổ theo dõi & đăng ký mượn thiết bị dạy học"}
            </h1>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[15px] text-[#555b66] tabular-nums">
              <span>{dayLabel(new Date())}</span>
              <span aria-hidden="true" className="text-[#d6d2c8]">·</span>
              <span><strong className="text-[#181a1f] font-semibold">{lending}</strong> đang cho mượn</span>
              <span><strong className={dueToday > 0 ? "text-amber-700 font-semibold" : "text-[#181a1f] font-semibold"}>{dueToday}</strong> cần trả hôm nay</span>
              <span><strong className="text-[#181a1f] font-semibold">{pending}</strong> chờ duyệt{pendingStale > 0 ? ` (+${pendingStale} quá ngày)` : ""}</span>
              {overdue > 0 && <span className="text-rose-700 font-semibold">{overdue} quá hạn trả</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button onClick={() => setPage(user ? "muon" : "dang-nhap")} className="px-5 py-2.5 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white font-medium text-[15px]">
              {user ? "Đăng ký mượn thiết bị" : "Đăng nhập"}
            </button>
            <button onClick={() => openAI()} className="px-4 py-2.5 rounded-md border border-[#d6d2c8] bg-white hover:bg-[#faf9f5] text-[#181a1f] font-medium text-[15px]">
              Hỏi Trợ lý AI
            </button>
            <button onClick={() => setPage("noiquy")} className="px-3.5 py-2.5 rounded-md text-[#555b66] hover:text-[#14264b] text-[15px] font-medium">
              Nội quy
            </button>
          </div>
        </header>

        <section className={`${card} px-6 py-5`} aria-labelledby="quick-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <h2 id="quick-title" className="text-base font-semibold text-[#181a1f]">Đăng ký mượn nhanh theo tiết dạy</h2>
            <span className="text-sm text-[#555b66]">Đăng ký trước giờ dạy tối thiểu 24 giờ</span>
          </div>
          <div className="grid gap-4 md:grid-cols-[1.2fr_1fr_1fr_auto] md:items-end">
            <label className="block">
              <span className="block text-sm font-medium text-[#555b66] mb-1.5">Môn học</span>
              <select aria-label="Môn học" className={selectCls} value={quick.subjectId} onChange={(e) => setQuick({ ...quick, subjectId: e.target.value })}>
                {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="block text-sm font-medium text-[#555b66] mb-1.5">Ngày sử dụng {quickDate && <span className="font-normal">({dayLabel(quickDate)})</span>}</span>
              <input aria-label="Ngày sử dụng" type="date" className={selectCls} min={user?.isAdmin ? undefined : vnToIso(tomorrowVN())} value={quick.date} onChange={(e) => setQuick({ ...quick, date: e.target.value })} />
            </label>
            <label className="block">
              <span className="block text-sm font-medium text-[#555b66] mb-1.5">Tiết học</span>
              <select aria-label="Tiết học" className={selectCls} value={quick.slot} onChange={(e) => setQuick({ ...quick, slot: e.target.value })}>
                {SLOT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <button onClick={submitQuick} className="h-[44px] px-5 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white font-medium text-[15px] whitespace-nowrap">
              {user ? "Xem thiết bị trống" : "Đăng nhập để đăng ký"}
            </button>
          </div>
        </section>

        <section className={`${card} overflow-hidden`} aria-labelledby="subjects-title">
          <div className="px-6 py-4 bg-[#faf9f5] border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
            <h2 id="subjects-title" className="text-base font-semibold text-[#181a1f]">Danh mục thiết bị theo 12 môn học</h2>
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc theo tổ chuyên môn">
              {groups.map((g) => (
                <button
                  key={g}
                  role="tab"
                  aria-selected={groupFilter === g}
                  onClick={() => setGroupFilter(g)}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${groupFilter === g ? "bg-[#14264b] text-white" : "text-[#555b66] hover:bg-[#efede6] hover:text-[#181a1f]"}`}
                >
                  {g.replace(/^Tổ /, "")}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[15px]">
              <thead>
                <tr className="border-b border-[#e5e2da] text-sm font-semibold text-[#555b66] bg-white">
                  <th className="py-3.5 px-6 w-48">Môn học</th>
                  <th className="py-3.5 px-4 w-52">Tổ chuyên môn</th>
                  <th className="py-3.5 px-4">Nhóm thiết bị chính</th>
                  <th className="py-3.5 px-4 w-40 text-right">Hiện trạng</th>
                  <th className="py-3.5 px-6 w-32 text-right">Lịch tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede6]">
                {visibleSubjects.map((s) => {
                  const busy = records.filter((r) => r.subjectId === s.id && r.status === "Mượn").length
                  const pend = records.filter((r) => r.subjectId === s.id && r.status === "Chờ duyệt").length
                  return (
                    <tr key={s.id} className="group cursor-pointer" onClick={() => setPage(s.id)}>
                      <td className="py-3.5 px-6 font-semibold text-[#181a1f] group-hover:text-[#14264b] whitespace-nowrap">{s.name}</td>
                      <td className="py-3.5 px-4 text-sm text-[#555b66] whitespace-nowrap">{s.group}</td>
                      <td className="py-3.5 px-4 text-sm text-[#555b66] max-w-md truncate">{s.desc}</td>
                      <td className="py-3.5 px-4 text-right text-sm tabular-nums whitespace-nowrap">
                        {busy > 0 ? (
                          <span className="font-semibold text-[#14264b]">{busy} đang mượn</span>
                        ) : pend > 0 ? (
                          <span className="font-medium text-amber-700">{pend} chờ duyệt</span>
                        ) : (
                          <span className="text-[#8a8f9b]">Trống lịch</span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setPage(s.id) }} className="text-sm font-semibold text-[#14264b] hover:underline">
                          Xem lịch →
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid gap-7 lg:grid-cols-12 items-start">
          <section className={`lg:col-span-7 ${card} overflow-hidden`}>
            <div className="px-6 py-4 flex items-center justify-between border-b border-[#e5e2da] bg-[#faf9f5]">
              <h2 className="text-base font-semibold text-[#181a1f]">Sổ đăng ký gần đây</h2>
              <span className="text-sm text-[#555b66] tabular-nums">{records.length} phiếu</span>
            </div>
            {records.length === 0 ? (
              <p className="px-6 py-12 text-center text-[15px] text-[#555b66]">Chưa có đăng ký nào.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#e5e2da] text-sm font-semibold text-[#555b66]">
                      <th className="py-3 px-4">Môn · Lớp</th>
                      <th className="py-3 px-3">Thiết bị</th>
                      <th className="py-3 px-3 whitespace-nowrap">Ngày · Tiết</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#efede6]">
                    {records.slice(0, shown).map((r) => (
                      <tr key={r.id}>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-medium text-[#181a1f]">{r.subjectName}</div>
                          <div className="text-xs text-[#555b66]">{r.teacherName || "Đã có lịch"}{r.className ? ` · ${r.className}` : ""}</div>
                        </td>
                        <td className="py-3.5 px-3 text-sm text-[#181a1f] max-w-[12rem] truncate" title={r.equipment}>{r.equipment || "Thiết bị dạy học"}</td>
                        <td className="py-3.5 px-3 text-xs text-[#555b66] tabular-nums whitespace-nowrap">{r.borrowDate}{r.period ? ` · ${r.period}` : ""}</td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap"><StatusBadge r={r} small /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {records.length > shown && (
              <div className="px-6 py-3.5 border-t border-[#e5e2da] bg-[#faf9f5] text-center">
                <button onClick={() => setShown(shown + 20)} className="text-sm font-semibold text-[#14264b] hover:underline">Xem thêm ({records.length - shown} phiếu)</button>
              </div>
            )}
          </section>

          <div className="lg:col-span-5 space-y-6">
            <section className={`${card} overflow-hidden`}>
              <div className="px-6 py-4 border-b border-[#e5e2da] bg-[#faf9f5] flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#181a1f]">Trợ lý AI soạn phiếu nhanh</h2>
                <button onClick={() => openAI()} className="text-sm font-semibold text-[#14264b] hover:underline">Mở khung chat</button>
              </div>
              <div className="p-5 space-y-2.5">
                <p className="text-sm text-[#555b66] leading-relaxed mb-3">
                  Chọn nhanh một câu hỏi mẫu hoặc nhập tên bài dạy — Trợ lý AI tra cứu tồn kho thực tế và điền sẵn phiếu mượn.
                </p>
                {aiPrompts.map((q) => (
                  <button
                    key={q}
                    onClick={() => openAI(q)}
                    className="w-full text-left px-4 py-3 rounded-md border border-[#e5e2da] bg-[#faf9f5] hover:bg-[#f0eee6] hover:border-[#14264b]/40 text-sm text-[#181a1f] transition-colors flex items-center justify-between gap-3"
                  >
                    <span className="truncate">{q}</span>
                    <span className="text-[#14264b] shrink-0" aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </section>

            <section className={`${card} p-6`}>
              <h2 className="text-base font-semibold text-[#181a1f] mb-3">{user ? "Phiếu sắp tới của tôi" : "Lưu ý khi mượn thiết bị"}</h2>
              {!user ? (
                <ul className="space-y-2.5 text-sm text-[#555b66] leading-relaxed list-disc pl-5">
                  <li>Đăng nhập bằng tài khoản nhà trường hoặc Google để gửi phiếu mượn.</li>
                  <li>Đăng ký trước giờ dạy tối thiểu 24 giờ để nhân viên thiết bị chuẩn bị dụng cụ.</li>
                  <li>Nhận và hoàn trả thiết bị đúng hạn tại phòng thiết bị; báo hỏng qua mã QR nếu phát sinh sự cố.</li>
                </ul>
              ) : mine === null ? (
                <p className="text-sm text-[#555b66]">Đang tải…</p>
              ) : upcoming.length === 0 ? (
                <p className="text-sm text-[#555b66]">Chưa có phiếu sắp tới. Dùng thanh đăng ký nhanh ở trên để tạo phiếu.</p>
              ) : (
                <ul className="divide-y divide-[#efede6]">{upcoming.slice(0, 5).map((r) => (
                  <li key={r.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-[#181a1f] truncate">{r.equipment}</div>
                      <div className="text-sm text-[#555b66] tabular-nums">{r.borrowDate} · {r.subjectName} · {r.className}</div>
                    </div>
                    <StatusBadge r={r} small />
                  </li>
                ))}</ul>
              )}
              {user && upcoming.length > 0 && <button onClick={() => setPage("mine")} className="mt-4 text-sm font-semibold text-[#14264b] hover:underline">Xem tất cả phiếu của tôi →</button>}
            </section>
          </div>
        </div>
      </div>
    </main>
  )
}

// ============ TRANG MÔN HỌC ============

/** Các tiết một phiếu chiếm (phiếu cũ "Tiết n" = buổi sáng) */
const recSlots = (r: BorrowRecord) => (r.periods?.length ? r.periods : /^Tiết (\d)$/.test(r.period || "") ? [`S${r.period!.slice(-1)}`] : [])

/** Lịch sử dụng trong tuần dạng thời khóa biểu: Thứ 2–6 × tiết */
function WeekGrid({ records }: { records: BorrowRecord[] }) {
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<{ key: string; list: BorrowRecord[] } | null>(null)
  const monday = todayStart(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7)
  const days = [0, 1, 2, 3, 4].map((i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d })
  const active = records.filter((r) => r.status !== "Từ chối")
  const isLongTerm = (r: BorrowRecord) => Boolean(r.borrowDate && r.returnDate && r.borrowDate !== r.returnDate && recSlots(r).length >= 10)
  const longTerm = active.filter((r) => {
    if (!isLongTerm(r)) return false
    const bd = parseVN(r.borrowDate), rd = parseVN(r.returnDate)
    return Boolean(bd && rd && rd >= days[0] && bd <= days[4])
  })
  const gridActive = active.filter((r) => !isLongTerm(r))
  const ORDER = ["S1", "S2", "S3", "S4", "S5", "C1", "C2", "C3", "C4", "C5"]
  /** "use" = tiết dạy đã chọn; "hold" = thiết bị đang ở chỗ giáo viên (mượn nhiều ngày) nhưng không phải tiết dạy */
  const kind = (r: BorrowRecord, d: Date, slot: string): "use" | "hold" | null => {
    const bd = parseVN(r.borrowDate), rd = parseVN(r.returnDate)
    if (!bd || !rd || d < bd || d > rd) return null
    const sl = recSlots(r)
    if (!sl.length) return "use"
    if (sl.includes(slot)) return "use"
    if (bd.getTime() === rd.getTime()) return null
    const i = ORDER.indexOf(slot)
    if (d.getTime() === bd.getTime()) return i >= ORDER.indexOf(sl[0]) ? "hold" : null
    if (d.getTime() === rd.getTime()) return i <= ORDER.indexOf(sl[sl.length - 1]) ? "hold" : null
    return "hold"
  }
  const at = (d: Date, slot: string) => gridActive.filter((r) => kind(r, d, slot) === "use")
  const held = (d: Date, slot: string) => gridActive.filter((r) => kind(r, d, slot) === "hold")
  const hasAfternoon = days.some((d) => [1, 2, 3, 4, 5].some((n) => at(d, `C${n}`).length || held(d, `C${n}`).length))
  const [showPM, setShowPM] = useState(false)
  const rows = [1, 2, 3, 4, 5].map((n) => `S${n}`).concat(showPM || hasAfternoon ? [1, 2, 3, 4, 5].map((n) => `C${n}`) : [])
  const fmt = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`
  const isToday = (d: Date) => d.getTime() === todayStart().getTime()

  return (
    <section className="bg-white rounded-lg border border-[#e5e2da] mb-6" aria-labelledby="week-title">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-gray-100">
        <div>
          <h2 id="week-title" className="font-semibold text-gray-900">Lịch sử dụng {offset === 0 ? "tuần này" : offset === 1 ? "tuần sau" : offset === -1 ? "tuần trước" : "tuần " + fmt(days[0])}</h2>
          <p className="text-sm text-gray-500">Tuần {fmt(days[0])}–{fmt(days[4])}. Chọn ô có lớp để xem thiết bị.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:flex items-center gap-3 text-xs text-gray-500 mr-2"><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#14264b]" />Đã có lớp</span><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-300" />Chờ duyệt</span><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#14264b]/15 border border-[#14264b]/30" />Đang giữ (mượn nhiều ngày)</span></span>
          <button onClick={() => setOffset(offset - 1)} className="w-9 h-9 rounded-lg bg-gray-100 hover:bg-gray-200" aria-label="Tuần trước">‹</button>
          {offset !== 0 && <button onClick={() => setOffset(0)} className="px-3 h-9 rounded-lg bg-gray-100 hover:bg-gray-200 text-sm">Tuần này</button>}
          <button onClick={() => setOffset(offset + 1)} className="w-9 h-9 rounded-lg bg-gray-100 hover:bg-gray-200" aria-label="Tuần sau">›</button>
        </div>
      </div>
      {longTerm.length > 0 && (
        <div className="px-6 py-2.5 bg-indigo-50/70 border-b border-indigo-100 text-xs text-indigo-950">
          <strong>Mượn dài hạn:</strong>{" "}
          {longTerm.map((r) => `lớp ${r.className || "—"}, ${r.equipment}, từ ${r.borrowDate} đến ${r.returnDate}`).join(" · ")}
        </div>
      )}
      <div className="overflow-x-auto px-6 py-5">
        <table className="w-full min-w-[34rem] border-separate border-spacing-1.5 table-fixed">
          <thead><tr>
            <th className="w-20" />
            {days.map((d) => <th key={d.getTime()} className={`text-sm font-semibold pb-1 ${isToday(d) ? "text-[#14264b]" : "text-gray-700"}`}>{WEEKDAYS[d.getDay()].replace("Thứ ", "Thứ ")}<span className="block text-xs font-normal text-gray-500">{fmt(d)}</span></th>)}
          </tr></thead>
          <tbody>
            {rows.map((slot) => (
              <tr key={slot}>
                <th className="text-left text-sm font-medium text-gray-600 pr-2 whitespace-nowrap">{slot[0] === "S" ? "" : "Chiều "}Tiết {slot.slice(1)}</th>
                {days.map((d) => {
                  const list = at(d, slot)
                  const holding = list.length ? [] : held(d, slot)
                  const key = `${d.getTime()}-${slot}`
                  const pending = list.length > 0 && list.every((r) => r.status === "Chờ duyệt")
                  return (
                    <td key={key} className="p-0">
                      {list.length ? (
                        <button onClick={() => setPicked(picked?.key === key ? null : { key, list })} aria-expanded={picked?.key === key}
                          className={`w-full h-11 rounded-lg text-sm font-semibold truncate px-2 ${pending ? "bg-amber-100 text-amber-900 hover:bg-amber-200" : "bg-[#14264b] text-white hover:bg-[#23468e]"} ${picked?.key === key ? "ring-2 ring-offset-1 ring-[#F5B841]" : ""}`}>
                          {[...new Set(list.map((r) => r.className))].join(", ")}
                        </button>
                      ) : holding.length ? (
                        <button onClick={() => setPicked(picked?.key === key ? null : { key, list: holding })} aria-expanded={picked?.key === key}
                          title="Thiết bị đang ở chỗ giáo viên (mượn nhiều ngày), không phải tiết dạy"
                          className={`w-full h-11 rounded-lg text-xs font-medium truncate px-2 bg-[#14264b]/10 text-[#14264b] border border-dashed border-[#14264b]/30 hover:bg-[#14264b]/15 ${picked?.key === key ? "ring-2 ring-offset-1 ring-[#F5B841]" : ""}`}>
                          đang giữ
                        </button>
                      ) : <div className={`h-11 rounded-lg ${isToday(d) ? "bg-[#14264b]/[.06]" : "bg-[#efede6]"}`} />}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!hasAfternoon && <button onClick={() => setShowPM(!showPM)} className="mt-2 text-sm text-[#14264b] font-semibold hover:underline">{showPM ? "Ẩn buổi chiều" : "Hiện buổi chiều"}</button>}
        {picked && (
          <div className="mt-4 rounded-md border border-[#e5e2da] divide-y divide-gray-100">
            {picked.list.map((r) => (
              <div key={r.id} className="px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className="font-semibold text-gray-900">{r.className} · {r.teacherName}</span>
                <span className="text-gray-600 flex-1 min-w-[12rem]">{r.equipment}</span>
                {r.roomName && <span className="text-gray-500">{r.roomName}</span>}
                <StatusBadge r={r} small />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function SubjectPage({ subjectId, setPage, refreshKey = 0, onBorrow }: {
  onBorrow: (subjectId: string) => void
  subjectId: string
  setPage: (p: Page) => void
  refreshKey?: number
}) {
  const subject = SUBJECTS.find((s) => s.id === subjectId)!
  const [records, setRecords] = useState<BorrowRecord[]>([])
  const [eqCount, setEqCount] = useState<number | null>(null)
  const [shown, setShown] = useState(8)
  const { user } = useAuth()

  const loadData = useCallback(() => { fetchRecords({ subjectId }).then(setRecords).catch(console.error) }, [subjectId])
  useEffect(() => { loadData() }, [loadData, refreshKey])
  useEffect(() => { if (user) fetchAvailable(subjectId, "", "").then((l) => setEqCount(l.length)).catch(() => {}) }, [subjectId, user])

  return (
    <main className="pt-20 lg:pt-8 pb-24 px-4 lg:px-8">
      <div className="max-w-[1440px] mx-auto">
        <PageHeader back={{ label: "Thiết bị theo môn", onClick: () => setPage("mon-hoc") }}
          kicker={<span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: subject.color }} />{subject.group}{eqCount !== null ? ` · ${eqCount} loại thiết bị` : ""}</span>}
          title={subject.name}
          right={<button onClick={() => onBorrow(subjectId)} className="px-5 py-3 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white font-semibold text-[15px]">+ Đăng ký mượn</button>} />

        <WeekGrid records={records} />


        {records.length > 0 && (
          <section className="bg-white rounded-lg border border-[#e5e2da] overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between"><h2 className="font-semibold text-gray-900">Lịch sử mượn – trả</h2><span className="text-sm text-gray-500">{records.length} phiếu</span></div>
            <ul className="divide-y divide-gray-100">{records.slice(0, shown).map((r) => (
              <li key={r.id} className="px-6 py-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-medium text-gray-900 w-40 truncate">{r.teacherName}</span>
                <span className="text-sm text-gray-500 w-16">{r.className}</span>
                <span className="text-sm text-gray-700 flex-1 min-w-[12rem] truncate" title={r.equipment}>{r.equipment}</span>
                <span className="text-sm text-gray-500 tabular-nums whitespace-nowrap">{r.borrowDate}{r.period ? ` · ${r.period}` : ""}</span>
                <StatusBadge r={r} small />
              </li>
            ))}</ul>
            {records.length > shown && <div className="px-6 py-3 border-t border-gray-100 text-center"><button onClick={() => setShown(shown + 20)} className="text-sm font-semibold text-[#14264b] hover:underline">Xem thêm ({records.length - shown} phiếu)</button></div>}
          </section>
        )}
      </div>
    </main>
  )
}

// ============ ADMIN PAGE ============
// Menu trang quản trị (bố cục kiểu phần mềm quản lý: thanh bên trái chia nhóm nghiệp vụ)
const ADMIN_MENU: { group: string; items: { id: string; label: string; tab: string }[] }[] = [
  { group: "", items: [{ id: "tong-quan", label: "Tổng quan", tab: "dashboard" }] },
  { group: "Nghiệp vụ", items: [
    { id: "muon-tra", label: "Mượn – trả thiết bị", tab: "records" },
    { id: "ghi-tang", label: "Ghi tăng (nhập kho)", tab: "purchases" },
    { id: "ghi-giam", label: "Ghi giảm (thanh lý, mất)", tab: "disposals" },
    { id: "kiem-ke", label: "Kiểm kê", tab: "audit" },
    { id: "bao-tri", label: "Bảo trì – sửa chữa", tab: "maintenance" },
    { id: "hoa-chat", label: "Hóa chất – vật tư tiêu hao", tab: "chemicals" },
    { id: "xac-nhan-mat", label: "Xác nhận mất thiết bị", tab: "loss" },
    { id: "de-xuat", label: "Đề xuất mua sắm", tab: "proposals" },
  ] },
  { group: "Danh mục", items: [{ id: "danh-muc", label: "Danh mục thiết bị", tab: "inventory" }, { id: "phong", label: "Phòng bộ môn", tab: "rooms" }, { id: "toi-thieu", label: "Danh mục tối thiểu (TT 38)", tab: "minlist" }] },
  { group: "Thư viện", items: [
    { id: "muon-tra-sach", label: "Mượn – trả sách", tab: "lib-circ" },
    { id: "ban-doc", label: "Bạn đọc, thẻ thư viện", tab: "lib-readers" },
    { id: "tiet-doc", label: "Tiết đọc thư viện", tab: "lib-periods" },
    { id: "nhan-sach", label: "Nhận sách theo hóa đơn", tab: "lib-receipts" },
    { id: "kho-sach", label: "Kho sách", tab: "lib-books" },
    { id: "ke-sach", label: "Kệ sách, xếp giá", tab: "lib-shelves" },
    { id: "kiem-ke-sach", label: "Kiểm kê – thanh lọc", tab: "lib-stock" },
    { id: "thong-ke-thu-vien", label: "Thống kê thư viện", tab: "lib-stats" },
    { id: "so-thu-vien", label: "Sổ thư viện", tab: "lib-ledger" },
  ] },
  { group: "Kế hoạch", items: [
    { id: "ke-hoach", label: "Kế hoạch năm học", tab: "plans" },
    { id: "quyet-dinh", label: "Quyết định thành lập", tab: "decisions" },
  ] },
  { group: "Giáo viên", items: [{ id: "thi-dua", label: "Điểm thi đua", tab: "points" }] },
  { group: "Báo cáo", items: [
    { id: "bao-cao", label: "Báo cáo tổng hợp", tab: "reports" },
    { id: "cuoi-nam", label: "Báo cáo cuối năm", tab: "year-end" },
    { id: "so-sach", label: "Sổ sách, biểu mẫu", tab: "books" },
    { id: "minh-chung", label: "Minh chứng kiểm định", tab: "evidence" },
    { id: "du-lieu-nganh", label: "Xuất dữ liệu CSDL ngành", tab: "csdl" },
  ] },
  { group: "Hệ thống", items: [
    { id: "thong-bao", label: "Thông báo", tab: "notifications" },
    { id: "khach-vang-lai", label: "Sổ khách vãng lai", tab: "guests" },
    { id: "nguoi-dung", label: "Người dùng và phân quyền", tab: "users" },
    { id: "du-lieu-ca-nhan", label: "Yêu cầu dữ liệu cá nhân", tab: "datareq" },
    { id: "nhat-ky-dang-nhap", label: "Nhật ký đăng nhập", tab: "loginlog" },
    { id: "he-thong", label: "Sao lưu, trạng thái hệ thống", tab: "system" },
  ] },
]
const ADMIN_ITEMS = ADMIN_MENU.flatMap((g) => g.items)
/** Cảnh báo khi đang bật dữ liệu mẫu: số liệu, báo cáo có lẫn dữ liệu mẫu nên không dùng cho báo cáo chính thức */
function DemoBanner({ go }: { go: (section: string) => void }) {
  const { user } = useAuth()
  const [active, setActive] = useState(false)
  useEffect(() => { let on = true; fetchDemoActive().then((r) => { if (on) setActive(r.active) }).catch(() => {}); return () => { on = false } }, [])
  if (!active) return null
  return (
    <div role="status" className="mb-4 rounded-md bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2.5 text-sm flex flex-wrap items-center justify-between gap-2">
      <span><strong>Đang bật dữ liệu mẫu.</strong> Số liệu và báo cáo trên các trang này có lẫn dữ liệu mẫu (tên có “(mẫu)”), chỉ dùng để trình chiếu, không dùng cho báo cáo chính thức.</span>
      {user?.isSysadmin && <button onClick={() => go("he-thong")} className="font-semibold underline">Quản lý dữ liệu mẫu</button>}
    </div>
  )
}

/** Các mục quản trị chỉ quản trị hệ thống dùng */
const SYSTEM_ITEMS = ["nguoi-dung", "du-lieu-ca-nhan", "nhat-ky-dang-nhap", "he-thong"]
/** Ban giám hiệu: xem và ra quyết định (duyệt mất, mua sắm, thanh lý, kế hoạch, điểm thi đua), xem báo cáo */
const PRINCIPAL_ITEMS = ["tong-quan", "muon-tra", "xac-nhan-mat", "de-xuat", "ghi-giam", "ke-hoach", "thi-dua", "toi-thieu", "thong-ke-thu-vien", "bao-cao", "so-sach", "minh-chung", "thong-bao"]
/**
 * Mỗi người chỉ thấy mục việc của mình (một người có thể nhiều vai trò thì cộng các mục lại):
 *  - Nhân viên thiết bị: toàn bộ nghiệp vụ thiết bị và thư viện (thường kiêm nhiệm), sổ khách
 *  - Nhân viên thư viện: nhóm Thư viện và Sổ khách
 *  - Ban giám hiệu: các mục ra quyết định và báo cáo
 *  - Quản trị hệ thống: người dùng, nhật ký, sao lưu, yêu cầu dữ liệu cá nhân
 */
function menuAllowed(user: ReturnType<typeof useAuth>["user"], group: string, id: string) {
  if (!user) return false
  if (id === "cuoi-nam" && (user.isEquipment || user.isLibrarian || user.isPrincipal || user.isSysadmin)) return true
  if (user.isEquipment && !SYSTEM_ITEMS.includes(id)) return true
  if (user.isLibrarian && (group === "Thư viện" || id === "khach-vang-lai")) return true
  if (user.isPrincipal && PRINCIPAL_ITEMS.includes(id)) return true
  if (user.isSysadmin && SYSTEM_ITEMS.includes(id)) return true
  // tài khoản Google cũ chỉ có cờ quản lý, chưa gán vai trò: giữ nguyên quyền cũ
  if (user.isAdmin && (!user.roles || user.roles.length === 0) && !SYSTEM_ITEMS.includes(id)) return true
  return false
}

function AdminPage({ section = "tong-quan", go }: { section?: string; go: (section: string) => void }) {
  const { user } = useAuth()
  const current = ADMIN_ITEMS.find((i) => i.id === section) || ADMIN_ITEMS[0]
  const tab = current.tab
  // Nhân viên thư viện chỉ được vào nhóm Thư viện và Sổ khách: các mục khác chuyển về trang mượn – trả sách
  const currentGroup = ADMIN_MENU.find((g) => g.items.some((i) => i.id === current.id))?.group || ""
  const blocked = !menuAllowed(user, currentGroup, current.id)
  const firstAllowed = ADMIN_MENU.flatMap((g) => g.items.map((it) => ({ g: g.group, id: it.id }))).find((x) => menuAllowed(user, x.g, x.id))?.id
  useEffect(() => { if (blocked && firstAllowed) go(firstAllowed) }, [blocked, firstAllowed, go])
  useEffect(() => { if (tab === "notifications") loadNotifsRef.current?.() }, [tab])
  const loadNotifsRef = useRef<(() => void) | null>(null)
  const [returning, setReturning] = useState<BorrowRecord | null>(null)
  const [records, setRecords] = useState<BorrowRecord[]>([])
  const [filterSubject, setFilterSubject] = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [notifs, setNotifs] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [rejectStaleIds, setRejectStaleIds] = useState<string[] | null>(null)
  const [rejectStaleReason, setRejectStaleReason] = useState("Quá ngày sử dụng nhưng chưa được duyệt")
  const [rejectStaleBusy, setRejectStaleBusy] = useState(false)
  const [rejectStaleErr, setRejectStaleErr] = useState("")
  const [recDlg, setRecDlg] = useState<{ kind: "approve_special" | "reject" | "delete" | "error" | "info"; id?: string; title: string; label?: string; requireNote?: boolean; msg?: string } | null>(null)
  const [recNote, setRecNote] = useState("")
  const [recBusy, setRecBusy] = useState(false)
  const [recErr, setRecErr] = useState("")

  const isAdmin = !!user?.isAdmin
  const latestRequest = useRef<AbortController | null>(null)

  // Chờ người dùng ngừng gõ 300ms rồi mới tìm, tránh gọi API sau mỗi phím
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  const loadData = useCallback(() => {
    if (!isAdmin) return
    latestRequest.current?.abort() // hủy request cũ để kết quả không bị ghi đè lộn xộn
    const ctrl = new AbortController()
    latestRequest.current = ctrl
    setLoading(true)
    const status = filterStatus === "overdue" ? "Mượn" : filterStatus === "stale_pending" ? "Chờ duyệt" : filterStatus
    fetchRecords({ subjectId: filterSubject || undefined, status: status || undefined, search: debouncedSearch || undefined }, ctrl.signal)
      .then((list) => setRecords(filterStatus === "overdue" ? list.filter(isOverdue) : filterStatus === "stale_pending" ? list.filter((r) => isOverduePending(r)) : list))
      .catch((err) => { if (err?.name !== "AbortError") console.error(err) })
      .finally(() => { if (latestRequest.current === ctrl) setLoading(false) })
  }, [isAdmin, filterSubject, filterStatus, debouncedSearch])

  const loadNotifs = useCallback(() => {
    if (!isAdmin) return
    fetchNotifications().then(setNotifs).catch(console.error)
    fetchUnreadCount().then((n) => { setUnreadCount(n); notifyNotifsChanged() }).catch(() => {})
  }, [isAdmin])

  const [recordLimit, setRecordLimit] = useState(20)
  useEffect(() => { setRecordLimit(20) }, [filterSubject, filterStatus, search])
  useEffect(() => { loadData() }, [loadData])
  useEffect(() => { loadNotifs() }, [loadNotifs])
  loadNotifsRef.current = loadNotifs
  useEffect(() => () => latestRequest.current?.abort(), [])

  if (blocked) return null
  if (!(user?.isAdmin || user?.isStaff)) {
    return (
      <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10">
        <div className="max-w-md mx-auto text-center py-20">
          <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728L5.636 5.636" /></svg>
          </div>
          <h2 className="text-xl font-bold text-gray-900 mb-2">Không có quyền truy cập</h2>
          <p className="text-gray-500 text-sm">Trang quản trị chỉ dành cho quản trị viên.</p>
        </div>
      </main>
    )
  }

  const handleStatusChange = async (id: string, newStatus: RecordStatus) => {
    const rec = records.find((r) => r.id === id)
    if (newStatus === "Mượn" && rec?.needsSpecialApproval) {
      setRecNote(""); setRecErr("")
      setRecDlg({ kind: "approve_special", id, title: "Xác nhận duyệt đặc biệt", label: `${rec.specialReason}. Ghi xác nhận đã được Ban giám hiệu đồng ý (bắt buộc):`, requireNote: true })
      return
    }
    if (newStatus === "Từ chối") {
      setRecNote(""); setRecErr("")
      setRecDlg({ kind: "reject", id, title: "Từ chối phiếu mượn", label: "Lý do từ chối (sẽ gửi cho giáo viên, có thể để trống):" })
      return
    }
    try { await updateRecordStatus(id, newStatus); loadData(); loadNotifs() }
    catch (err) { setRecErr(""); setRecDlg({ kind: "error", title: "Không thể cập nhật phiếu", msg: err instanceof Error ? err.message : "Lỗi" }) }
  }
  const handleDelete = (id: string) => {
    setRecNote(""); setRecErr("")
    setRecDlg({ kind: "delete", id, title: "Xác nhận xóa phiếu mượn", msg: "Phiếu mượn này sẽ bị xóa vĩnh viễn khỏi danh sách." })
  }

  const selectCls = "border border-[#e5e2da] rounded-md px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#14264b]/50 bg-white text-gray-700"

  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10">
      <div className="max-w-[1500px] mx-auto">
        <div>
        <section className="flex-1 min-w-0">
        <DemoBanner go={go} />
        <div className="mb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <nav aria-label="Vị trí" className="flex items-center gap-1.5 text-sm text-gray-500 mb-1"><span>Trung tâm điều hành</span><ChevronDown aria-hidden="true" className="w-3.5 h-3.5 -rotate-90" /><span className="font-medium text-gray-600">{ADMIN_MENU.find((g) => g.items.includes(current))?.group || "Tổng quan"}</span></nav>
            <h1 className="text-[28px] sm:text-3xl font-bold text-[#181a1f] tracking-tight">{current.label}</h1>
          </div>
          <select aria-label="Chọn chức năng" className="lg:hidden w-full sm:w-auto border border-[#e5e2da] rounded-md px-4 py-3 text-sm bg-white" value={current.id} onChange={(e) => go(e.target.value)}>
            {ADMIN_MENU.filter((g) => g.items.some((it) => menuAllowed(user, g.group, it.id))).map((g) => (
              <optgroup key={g.group || "home"} label={g.group || "Chung"}>
                {g.items.filter((it) => menuAllowed(user, g.group, it.id)).map((it) => <option key={it.id} value={it.id}>{it.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>

        {tab === "dashboard" && <Dashboard go={go} />}
        {tab === "disposals" && <DisposalTab subjects={SUBJECTS} />}
        {tab === "books" && <BooksTab subjects={SUBJECTS} />}
        {tab === "loss" && <LossTab />}
        {tab === "rooms" && <RoomsTab subjects={SUBJECTS} />}
        {tab === "minlist" && <MinlistTab subjects={SUBJECTS} />}
        {tab === "chemicals" && <ChemicalsTab go={go} />}
        {tab === "plans" && <PlansTab />}
        {tab === "decisions" && <DecisionsTab />}
        {tab === "guests" && <GuestsTab />}
        {tab === "evidence" && <EvidenceTab go={go} />}
        {tab === "csdl" && <CsdlExportTab subjects={SUBJECTS} />}
        {tab === "loginlog" && (user?.isSysadmin ? <LoginLogTab /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "system" && (user?.isSysadmin ? <SystemTab /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "datareq" && (user?.isSysadmin ? <DataRequestsTab /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "lib-circ" && <CirculationTab />}
        {tab === "lib-readers" && <ReadersTab />}
        {tab === "lib-periods" && <ReadingPeriodsTab />}
        {tab === "lib-stock" && <StocktakeTab />}
        {tab === "lib-stats" && <LibraryStatsTab />}
        {tab === "lib-receipts" && <ReceiptsTab />}
        {tab === "lib-books" && <LibBooksTab />}
        {tab === "lib-shelves" && <ShelvesTab />}
        {tab === "lib-ledger" && <LibraryLedgerTab />}
        {tab === "users" && (user?.isSysadmin ? <UsersTab /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống quản lý người dùng.</p>)}
        {tab === "proposals" && <ProposalsTab subjects={SUBJECTS} />}
        {tab === "records" && <AdminSummary onPick={(st) => { setFilterStatus(st); setFilterSubject(""); setSearch("") }} active={filterStatus} refreshKey={records} />}
        {tab === "records" && (
          <div className="flex justify-end -mt-2 mb-3">
            <button onClick={async () => {
              try { const r = await sendRemindersNow(); setRecDlg({ kind: "info", title: "Kết quả gửi email nhắc hạn", msg: `Đã kiểm tra: ${r.due} phiếu sắp đến hạn, ${r.overdue} phiếu quá hạn. Đã gửi ${r.sent} email nhắc.${r.sent < r.due + r.overdue ? "\nMột số phiếu không gửi được (chưa cấu hình email hoặc phiếu cũ không có email giáo viên)." : ""}` }) }
              catch (e) { setRecDlg({ kind: "error", title: "Lỗi gửi email nhắc hạn", msg: e instanceof Error ? e.message : "Lỗi" }) }
            }} className="text-xs font-semibold text-[#14264b] hover:underline">Gửi email nhắc hạn trả ngay</button>
          </div>
        )}

        {tab === "records" && (
          <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-3 items-center">
              <input type="search" aria-label="Tìm kiếm" placeholder="Tìm giáo viên, lớp, đồ dùng..." className="border border-[#e5e2da] rounded-md px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#14264b]/50 bg-white w-full sm:w-64 placeholder:text-gray-500" value={search} onChange={(e) => setSearch(e.target.value)} />
              <select aria-label="Lọc theo môn" className={selectCls} value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)}>
                <option value="">Tất cả môn</option>
                {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select aria-label="Lọc theo trạng thái" className={selectCls} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="">Tất cả</option>
                <option value="Chờ duyệt">Chờ duyệt</option>
                <option value="Mượn">Đang mượn</option>
                <option value="Trả">Đã trả</option>
                <option value="Từ chối">Từ chối</option>
                <option value="overdue">Quá hạn trả</option><option value="stale_pending">Quá ngày, chưa duyệt</option>
              </select>
              <span className="text-sm text-gray-500 ml-auto">{loading ? "..." : `${records.length} kết quả`}</span>
            </div>
            {records.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <svg aria-hidden="true" className="w-10 h-10 mx-auto mb-3 text-gray-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                <p className="text-sm">Trống</p>
              </div>
            ) : (() => {
              const btn = "px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap"
              const renderActions = (r: (typeof records)[number]) => (
                <>
                  {r.status === "Chờ duyệt" && <button onClick={() => handleStatusChange(r.id, "Mượn")} className={`${btn} bg-green-700 hover:bg-green-800 text-white`}>Duyệt</button>}
                  {r.status === "Chờ duyệt" && <button onClick={() => handleStatusChange(r.id, "Từ chối")} className={`${btn} bg-red-50 hover:bg-red-100 text-red-700`}>Từ chối</button>}
                  {r.status === "Mượn" && <button onClick={() => setReturning(r)} className={`${btn} bg-[#14264b] hover:bg-[#1d3566] text-white`}>Đã trả</button>}
                  {r.status === "Trả" && <button onClick={() => handleStatusChange(r.id, "Mượn")} className={`${btn} bg-gray-100 hover:bg-gray-200 text-gray-700`}>Hoàn tác</button>}
                  <button onClick={() => handleDelete(r.id)} className={`${btn} text-gray-500 hover:text-red-600 hover:bg-red-50`} aria-label="Xóa phiếu" title="Xóa phiếu">Xóa</button>
                </>
              )
              const stalePendingCount = records.filter((r) => isOverduePending(r)).length
              const groupStale = filterStatus === "" || filterStatus === "Chờ duyệt"
              const orderedRecords = groupStale ? [
                ...records.filter((r) => r.status === "Chờ duyệt" && !isOverduePending(r)),
                ...records.filter((r) => isOverduePending(r)),
                ...records.filter((r) => r.status !== "Chờ duyệt"),
              ] : records
              const shownRecords = orderedRecords.slice(0, recordLimit)
              const firstStaleIdx = groupStale ? shownRecords.findIndex((r) => isOverduePending(r)) : -1
              return (
                <>
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="bg-gray-50 border-b border-gray-100">
                        {["Giáo viên", "Lớp", "Môn", "Tiết", "Đồ dùng", "Mượn", "Trả", "Trạng thái", "Thao tác"].map((h) => <th key={h} className="px-4 py-3 text-left text-sm font-semibold text-gray-600 bg-[#faf9f5] whitespace-nowrap">{h}</th>)}
                      </tr></thead>
                      <tbody className="divide-y divide-gray-50">
                        {shownRecords.map((r, idx) => {
                          const sub = SUBJECTS.find((s) => s.id === r.subjectId)
                          return (
                            <Fragment key={r.id}>
                              {idx === firstStaleIdx && (
                                <tr className="bg-amber-50/70">
                                  <td colSpan={9} className="px-4 py-3 text-xs font-bold text-amber-900">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span>Quá ngày, chưa duyệt ({stalePendingCount})</span>
                                      {(user?.isEquipment || user?.isPrincipal) && (
                                        <button type="button" onClick={() => { setRejectStaleErr(""); setRejectStaleIds(shownRecords.filter((x) => isOverduePending(x)).map((x) => x.id)) }} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                                          Từ chối tất cả ({stalePendingCount})
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                              <tr className={isOverdue(r) ? "bg-rose-50/50" : "hover:bg-gray-50/60"}>
                              <td className="px-3 py-3 font-medium text-gray-900 whitespace-nowrap">{r.teacherName}{(r.code || r.roomName) && <div className="text-xs text-gray-500 font-normal">{[r.code, r.roomName].filter(Boolean).join(" · ")}</div>}{r.needsSpecialApproval && <div className="text-xs font-bold text-violet-700" title={r.specialReason}>{r.specialApproval ? "Đã duyệt đặc biệt" : "Cần duyệt đặc biệt"}</div>}</td>
                              <td className="px-3 py-3 text-gray-600">{r.className}</td>
                              <td className="px-3 py-3"><span className="px-2 py-0.5 rounded-full text-xs font-bold text-white whitespace-nowrap" style={{ backgroundColor: badgeColor(sub?.color) }}>{r.subjectName}</span></td>
                              <td className="px-3 py-3 text-gray-600 text-xs whitespace-nowrap">{r.period || "-"}</td>
                              <td className="px-3 py-3 text-gray-700 min-w-[180px] max-w-[280px]">
                                <div className="line-clamp-2" title={r.equipment}>{r.equipment}</div>
                                {r.notes && <div className="text-xs text-gray-500 truncate" title={r.notes}>Ghi chú: {r.notes}</div>}
                              </td>
                              <td className="px-3 py-3 text-gray-600 whitespace-nowrap text-xs">{r.borrowDate}</td>
                              <td className="px-3 py-3 text-gray-600 whitespace-nowrap text-xs">{r.returnDate}</td>
                              <td className="px-3 py-3"><StatusBadge r={r} small />
                                {r.returnReport && (r.returnReport.items.length > 0 || r.returnReport.lateDays > 0) && (
                                  <div className="text-xs text-rose-600 mt-1 whitespace-nowrap" title={r.returnReport.note || undefined}>
                                    {[r.returnReport.lateDays > 0 && `trễ ${r.returnReport.lateDays} ngày`, r.returnReport.items.some((x) => x.damaged) && `hỏng ${r.returnReport.items.reduce((a, x) => a + x.damaged, 0)}`, r.returnReport.items.some((x) => x.lost) && `mất ${r.returnReport.items.reduce((a, x) => a + x.lost, 0)}`].filter(Boolean).join(" · ")}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex gap-1.5">{renderActions(r)}</div>
                              </td>
                            </tr>
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="sm:hidden p-3 space-y-2">
                    {shownRecords.map((r, idx) => (
                      <Fragment key={r.id}>
                        {idx === firstStaleIdx && (
                          <div className="rounded-lg bg-amber-50/70 px-3 py-1.5 text-xs font-bold text-amber-900 flex flex-wrap items-center gap-2">
                            <span>Quá ngày, chưa duyệt ({stalePendingCount})</span>
                            {(user?.isEquipment || user?.isPrincipal) && (
                              <button type="button" onClick={() => { setRejectStaleErr(""); setRejectStaleIds(shownRecords.filter((x) => isOverduePending(x)).map((x) => x.id)) }} className="px-2 py-0.5 rounded bg-rose-600 text-white text-xs font-semibold">
                                Từ chối tất cả ({stalePendingCount})
                              </button>
                            )}
                          </div>
                        )}
                        <div className={`rounded-md border border-[#e5e2da] p-3 space-y-1.5 ${isOverdue(r) ? "bg-rose-50/50" : "bg-white"}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-gray-900 text-sm">{r.teacherName}</div>
                          <StatusBadge r={r} small />
                        </div>
                        <div className="text-xs text-gray-600">{[r.className, r.subjectName, r.code].filter(Boolean).join(" · ")}</div>
                        <div className="text-xs text-gray-500">Mượn: {r.borrowDate}{r.period ? ` · ${r.period}` : ""} · Trả: {r.returnDate}</div>
                        <div className="text-xs text-gray-700">{r.equipment}{r.notes && <span className="block text-xs text-gray-500">Ghi chú: {r.notes}</span>}</div>
                        <div className="flex flex-wrap gap-1.5 pt-1 [&_button]:min-h-[40px] [&_button]:px-3">{renderActions(r)}</div>
                      </div>
                      </Fragment>
                    ))}
                  </div>
                  {records.length > recordLimit && (
                    <div className="p-3 border-t border-gray-100 text-center">
                      <button onClick={() => setRecordLimit((n) => n + 20)} className="px-4 py-2 rounded-md border border-[#e5e2da] bg-white hover:bg-gray-50 text-xs font-semibold text-[#14264b]">
                        Xem thêm {Math.min(20, records.length - recordLimit)} phiếu (còn {records.length - recordLimit})
                      </button>
                    </div>
                  )}
                </>
              )
            })()}
          </div>
        )}

        {tab === "inventory" && <InventoryTab subjects={SUBJECTS} />}
        {tab === "purchases" && <PurchasesTab subjects={SUBJECTS} />}
        {tab === "points" && <PointsTab />}
        {tab === "audit" && <AuditTab subjects={SUBJECTS} />}
        {tab === "maintenance" && <MaintenanceTab subjects={SUBJECTS} />}
        {tab === "reports" && <ReportsTab />}
        {tab === "year-end" && <YearEndReportTab />}
        {returning && <ReturnDialog record={returning} subjects={SUBJECTS} onClose={() => setReturning(null)} onDone={() => { setReturning(null); showToast("Đã xác nhận trả thiết bị"); loadData(); loadNotifs() }} />}

        {tab === "notifications" && (
          <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="font-bold text-gray-900">Thông báo ({notifs.length})</h2>
              {unreadCount > 0 && <button onClick={async () => { await markAllNotificationsRead(); loadNotifs() }} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Đọc hết</button>}
            </div>
            {notifs.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <svg aria-hidden="true" className="w-10 h-10 mx-auto mb-3 text-gray-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" /></svg>
                <p className="text-sm">Trống</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-50">
                {notifs.map((n) => (
                  <div key={n.id} className={`px-5 py-4 flex items-start gap-3 ${n.read ? "" : "bg-blue-50/40"}`}>
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs ${n.type === "borrow" ? "bg-blue-100 text-blue-600" : n.type === "return" ? "bg-green-100 text-green-600" : "bg-gray-100 text-gray-600"}`}>
                      {n.type === "borrow" ? "📥" : n.type === "return" ? "📤" : "ℹ️"}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className={`text-sm ${n.read ? "text-gray-700" : "font-bold text-gray-900"}`}>{n.title}</h4>
                      <p className="text-xs text-gray-500 mt-0.5">{n.message}</p>
                      <p className="text-xs text-gray-500 mt-1">{new Date(n.createdAt).toLocaleString("vi-VN")}</p>
                    </div>
                    {!n.read && <button onClick={async () => { await markNotificationRead(n.id); loadNotifs() }} className="text-xs text-blue-500 font-bold">OK</button>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </section>
        </div>
      </div>
      {recDlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="rec-dlg-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !recBusy) setRecDlg(null) }} onClick={(e) => { if (e.target === e.currentTarget && !recBusy) setRecDlg(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="rec-dlg-title" className="text-base font-bold text-gray-900">{recDlg.title}</h3>
            {recDlg.msg && <p className={`text-sm whitespace-pre-line ${recDlg.kind === "error" ? "text-rose-600 font-medium" : "text-gray-600"}`}>{recDlg.msg}</p>}
            {recDlg.label && (
              <div>
                <label htmlFor="rec-dlg-note" className="block text-xs font-medium text-gray-700 mb-1">{recDlg.label}</label>
                <input id="rec-dlg-note" className="w-full border border-[#e5e2da] rounded-md px-4 py-3 text-sm" value={recNote} onChange={(e) => setRecNote(e.target.value)} />
              </div>
            )}
            {recErr && <div className="text-xs text-rose-600 font-medium">{recErr}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={recBusy} onClick={() => setRecDlg(null)} className="px-3.5 py-2 rounded-md border border-[#e5e2da] text-sm font-medium hover:bg-gray-50">{recDlg.kind === "error" || recDlg.kind === "info" ? "Đóng" : "Hủy"}</button>
              {recDlg.kind !== "error" && recDlg.kind !== "info" && (
                <button
                  type="button"
                  disabled={recBusy || (recDlg.requireNote && !recNote.trim())}
                  onClick={async () => {
                    if (!recDlg.id) return
                    setRecBusy(true); setRecErr("")
                    try {
                      if (recDlg.kind === "delete") { await deleteRecord(recDlg.id); showToast("Đã xóa phiếu mượn") }
                      else if (recDlg.kind === "reject") { await updateRecordStatus(recDlg.id, "Từ chối", recNote.trim()); showToast("Đã từ chối phiếu mượn") }
                      else { await updateRecordStatus(recDlg.id, "Mượn", undefined, recNote.trim()); showToast("Đã duyệt phiếu mượn") }
                      setRecDlg(null); loadData(); loadNotifs()
                    } catch (e) { setRecErr(e instanceof Error ? e.message : "Lỗi") }
                    finally { setRecBusy(false) }
                  }}
                  className={`px-3.5 py-2 rounded-md text-white text-sm font-semibold disabled:opacity-50 ${recDlg.kind === "delete" || recDlg.kind === "reject" ? "bg-rose-600 hover:bg-rose-700" : "bg-[#14264b] hover:bg-[#1d3566]"}`}
                >
                  {recBusy ? "Đang xử lý…" : "Xác nhận"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {rejectStaleIds && (
        <div role="dialog" aria-modal="true" aria-labelledby="reject-stale-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !rejectStaleBusy) setRejectStaleIds(null) }} onClick={(e) => { if (e.target === e.currentTarget && !rejectStaleBusy) setRejectStaleIds(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="reject-stale-title" className="text-base font-bold text-gray-900">Từ chối {rejectStaleIds.length} phiếu quá ngày?</h3>
            <p className="text-xs text-gray-600">Các phiếu quá ngày đang hiển thị sẽ chuyển sang trạng thái Từ chối.</p>
            <div>
              <label htmlFor="reject-stale-reason" className="block text-xs font-medium text-gray-700 mb-1">Lý do từ chối</label>
              <input id="reject-stale-reason" className="w-full border border-[#e5e2da] rounded-md px-4 py-3 text-sm" value={rejectStaleReason} onChange={(e) => setRejectStaleReason(e.target.value)} />
            </div>
            {rejectStaleErr && <div className="text-xs text-rose-600 font-medium">{rejectStaleErr}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={rejectStaleBusy} onClick={() => setRejectStaleIds(null)} className="px-3.5 py-2 rounded-md border border-[#e5e2da] text-sm font-medium hover:bg-gray-50">Hủy</button>
              <button
                type="button"
                disabled={rejectStaleBusy}
                onClick={async () => {
                  setRejectStaleBusy(true)
                  setRejectStaleErr("")
                  try {
                    await rejectStaleRecords(rejectStaleIds, rejectStaleReason)
                    setRejectStaleIds(null)
                    loadData()
                  } catch (e) {
                    setRejectStaleErr(e instanceof Error ? e.message : "Lỗi từ chối hàng loạt")
                  } finally {
                    setRejectStaleBusy(false)
                  }
                }}
                className="px-3.5 py-2 rounded-md bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50"
              >
                {rejectStaleBusy ? "Đang xử lý…" : `Xác nhận từ chối (${rejectStaleIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

// ============ ADMIN: Ô TÓM TẮT VIỆC CẦN LÀM ============
function AdminSummary({ onPick, active, refreshKey }: { onPick: (status: string) => void; active: string; refreshKey: unknown }) {
  const [all, setAll] = useState<BorrowRecord[]>([])
  useEffect(() => { fetchRecords().then(setAll).catch(() => {}) }, [refreshKey])
  const stalePending = all.filter((r) => isOverduePending(r)).length
  const items: { key: string; label: string; value: number; cls: string; sub?: string }[] = [
    { key: "Chờ duyệt", label: "Chờ duyệt", value: all.filter((r) => r.status === "Chờ duyệt" && !isOverduePending(r)).length, cls: "border-amber-200 bg-amber-50 text-amber-800", sub: stalePending > 0 ? `+${stalePending} quá ngày` : undefined },
    { key: "overdue", label: "Quá hạn trả", value: all.filter(isOverdue).length, cls: "border-rose-200 bg-rose-50 text-rose-800" },
    { key: "Mượn", label: "Đang mượn", value: all.filter((r) => r.status === "Mượn").length, cls: "border-blue-200 bg-blue-50 text-blue-800" },
    { key: "", label: "Tất cả phiếu", value: all.length, cls: "border-[#e5e2da] bg-white text-gray-700" },
  ]
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      {items.map((it) => (
        <button key={it.label} onClick={() => onPick(it.key)} aria-pressed={active === it.key}
          className={`text-left border rounded-md px-4 py-3 transition-shadow hover:shadow-md ${it.cls} ${active === it.key ? "ring-2 ring-[#14264b]/40" : ""}`}>
          <div className="text-2xl font-bold">{it.value}</div>
          <div className="text-xs font-medium">{it.label}</div>
          {it.sub && <div className="text-xs opacity-80">{it.sub}</div>}
        </button>
      ))}
    </div>
  )
}

// ============ PHIẾU CỦA TÔI (giáo viên) ============
function MyRecordsPage({ setPage }: { setPage: (p: Page) => void }) {
  const { user, login } = useAuth()
  const [records, setRecords] = useState<BorrowRecord[] | null>(null)
  const [error, setError] = useState("")

  const load = useCallback(() => {
    if (!user) return
    fetchMyRecords().then(setRecords).catch((e) => setError(e.message))
  }, [user])
  useEffect(() => { load() }, [load])

  if (!user) {
    return (
      <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10">
        <div className="max-w-md mx-auto text-center py-16">
          <h2 className="text-xl font-bold text-gray-900 mb-2">Đăng nhập để xem phiếu của bạn</h2>
          <button onClick={login} className="mt-3 px-6 py-3 rounded-md bg-[#14264b] text-white font-semibold text-sm">Đăng nhập bằng Google</button>
        </div>
      </main>
    )
  }

  const [cancelDlg, setCancelDlg] = useState<ConfirmDialogState | null>(null)
  const cancel = (r: BorrowRecord) => {
    setCancelDlg({
      title: "Hủy yêu cầu mượn?",
      message: `Hủy yêu cầu mượn "${r.equipment}" ngày ${r.borrowDate}?`,
      danger: true,
      confirmText: "Hủy yêu cầu",
      onConfirm: async () => { await deleteRecord(r.id); load() },
    })
  }

  const list = records || []
  const overdue = list.filter(isOverdue)

  return (
    <main className="pt-20 lg:pt-8 pb-24 px-4 lg:px-8">
      <ConfirmDialog state={cancelDlg} onClose={() => setCancelDlg(null)} />
      <div className="max-w-5xl mx-auto">
        <div className="mb-6 bg-white rounded-lg border border-[#e5e2da] px-5 sm:px-6 py-4 sm:py-5">
          <h1 className="text-2xl sm:text-[28px] font-bold text-[#181a1f] tracking-tight">Phiếu của tôi</h1>
          <p className="text-gray-500 text-sm mt-1">Theo dõi các yêu cầu mượn thiết bị bạn đã gửi.</p>
        </div>
        <MyPointsCard />
        {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded-md px-4 py-3 text-sm mb-4">{error}</div>}
        {overdue.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-md px-4 py-3 text-sm mb-4">
            Bạn có <strong>{overdue.length}</strong> phiếu đã quá ngày trả. Vui lòng mang thiết bị trả phòng thiết bị sớm.
          </div>
        )}
        {records === null ? (
          <p className="text-sm text-gray-500">Đang tải...</p>
        ) : list.length === 0 ? (
          <div className="bg-white rounded-lg border border-gray-100">
            <EmptyState title="Chưa có phiếu mượn nào" hint="Chọn thiết bị và tiết dạy để gửi yêu cầu mượn." action={<button onClick={() => setPage("muon")} className="px-4 py-2 rounded-md bg-[#14264b] text-white text-sm font-semibold hover:bg-[#1d3566]">Đăng ký mượn</button>} />
          </div>
        ) : (
          <div className="space-y-3">
            {list.map((r) => {
              const sub = SUBJECTS.find((s) => s.id === r.subjectId)
              return (
                <div key={r.id} className={`bg-white rounded-lg border p-4 sm:p-5 ${isOverdue(r) ? "border-rose-200" : "border-gray-100"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold text-white" style={{ backgroundColor: badgeColor(sub?.color) }}>{r.subjectName}</span>
                        <span className="text-xs text-gray-500">Lớp {r.className}</span>
                      </div>
                      <div className="font-semibold text-gray-900">{r.equipment}</div>
                    </div>
                    <StatusBadge r={r} />
                  </div>
                  <div className="mt-2 text-sm text-gray-600 flex flex-wrap gap-x-5 gap-y-1">
                    <span>Mượn: <strong className="font-medium text-gray-800">{r.borrowDate}</strong>{r.period ? ` (${r.period})` : ""}</span>
                    <span>Trả: <strong className="font-medium text-gray-800">{r.returnDate}</strong></span>
                    {r.periodPPCT && <span>PPCT: {r.periodPPCT}</span>}
                  </div>
                  {r.status === "Từ chối" && r.adminNote && <p className="mt-2 text-sm text-red-700">Lý do từ chối: {r.adminNote}</p>}
                  {r.returnReport && (r.returnReport.items.length > 0 || r.returnReport.lateDays > 0) && (
                    <p className="mt-2 text-sm text-rose-700">
                      Biên bản trả ngày {r.returnReport.returnedOn}: {[r.returnReport.lateDays > 0 && `trễ ${r.returnReport.lateDays} ngày`, ...r.returnReport.items.map((x) => [x.damaged && `hỏng ${x.damaged} ${x.name}`, x.lost && `báo mất ${x.lost} ${x.name} (${x.lostStatus || "đã ghi mất"})`].filter(Boolean).join(", "))].filter(Boolean).join("; ")}
                      {r.returnReport.pointsDeducted < 0 && ` · trừ ${-r.returnReport.pointsDeducted} điểm`}
                      {r.returnReport.compensation > 0 && ` · bồi thường ${r.returnReport.compensation.toLocaleString("vi-VN")} đ`}
                    </p>
                  )}
                  {r.status === "Chờ duyệt" && (
                    <div className="mt-3">
                      <button onClick={() => cancel(r)} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#e5e2da] text-gray-700 hover:border-red-300 hover:text-red-700">Hủy yêu cầu</button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
        <MyProposals subjects={SUBJECTS} />
        <MyLibraryLoans />
        {user?.authType === "password" && <ChangePassword />}
      </div>
    </main>
  )
}

// ============ MAIN APP ============
const PAGES = new Set<string>(["home", "noiquy", "admin", "mine", "dang-nhap", "cho-duyet", "bgh", "to-truong", "bao-mat", "ho-so", "khach", "tra-cuu-sach", "muon", "mon-hoc", "thong-tin", "nv-thiet-bi", "thu-thu", "quan-tri", ...SUBJECTS.map((s) => s.id)])
function readHash(): Page {
  const h = decodeURIComponent(window.location.hash.replace(/^#\/?/, ""))
  if (/^admin\/[a-z-]+$/.test(h)) return h // các mục trong trang quản trị
  if (/^thiet-bi\/[\w.-]+$/.test(h)) return h // trang chi tiết thiết bị (mở từ mã QR)
  if (/^(sach|ke)\/[\w.-]+$/i.test(h)) return h // quyển sách, kệ sách (mở từ mã QR)
  if (/^khach\/[\w-]+$/i.test(h)) return h // phiếu khách vãng lai
  return PAGES.has(h) ? h : "home"
}

function AppContent() {
  const { loading, user, login, slow, offline, pending } = useAuth()
  // Trang hiện tại lưu trên URL (#vat-li, #admin...) để tải lại trang không bị mất,
  // nút Back của trình duyệt hoạt động và có thể gửi link cho người khác.
  const [page, setPageState] = useState<Page>(readHash)
  useEffect(() => {
    const onHash = () => { setPageState(readHash()); window.scrollTo(0, 0) }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])
  const setPage = useCallback((p: Page) => {
    if (p === readHash()) { window.scrollTo(0, 0); return }
    window.location.hash = p === "home" ? "" : p
  }, [])
  useEffect(() => {
    const name = page === "home" ? "" : page === "muon" ? "Đăng ký mượn" : page === "thong-tin" || page === "noiquy" ? "Thông tin thêm" : page.startsWith("admin") ? "Quản trị" : page === "mine" ? "Phiếu của tôi" : page.startsWith("thiet-bi/") ? "Thiết bị" : SUBJECTS.find((s) => s.id === page)?.name
    document.title = (name ? `${name} – ` : "") + "Quản lý thiết bị THCS Lê Độ"
  }, [page])
  const [refreshKey, setRefreshKey] = useState(0)
  // Mở phiếu đăng ký mượn: theo ngày chọn, nhân bản phiếu cũ, hoặc theo môn
  const [borrowPreset, setBorrowPreset] = useState<{ date?: string; clone?: BorrowRecord; subjectId?: string; draft?: BorrowDraft; key?: number } | null>(null)
  const openBorrow = useCallback((o: { date?: string; clone?: BorrowRecord; subjectId?: string; draft?: BorrowDraft }) => { setBorrowPreset({ ...o, key: Date.now() }); setPage("muon") }, [setPage])

  // Trợ lý AI, đăng ký nhanh, trang thiết bị: đều mở chung một phiếu đăng ký
  const fillFormFromChat = useCallback((draft: BorrowDraft) => { setBorrowPreset({ draft, key: Date.now() }); setPage("muon") }, [setPage])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="w-10 h-10 border-4 border-[#14264b] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-gray-500">Đang tải...</p>
          {slow && <p className="text-sm text-gray-500 mt-3 max-w-xs mx-auto">Máy chủ đang khởi động lại sau thời gian không có người dùng. Lần mở đầu có thể mất đến 1 phút, trang sẽ tự hiện khi sẵn sàng.</p>}
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#f7f6f2] font-sans">
        {offline && (
          <div role="alert" className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <span>Chưa kết nối được máy chủ (có thể đang khởi động lại). Vui lòng tải lại sau ít giây.</span>
            <button onClick={() => window.location.reload()} className="font-semibold underline">Tải lại</button>
          </div>
        )}
        {pending ? <PendingPage /> : <LoginPage go={setPage} />}
        <ToastHost />
      </div>
    )
  }

  const currentSubjectId = SUBJECTS.find((s) => s.id === page)?.id

  return (
    <div className="min-h-screen bg-[#f7f6f2] font-sans lg:pl-64">
      <Sidebar page={page} setPage={setPage} />
      <NotificationBell go={setPage} />
      {offline && (
        <div role="alert" className="fixed top-14 lg:top-0 inset-x-0 lg:left-64 z-30 bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span>Chưa kết nối được máy chủ (có thể đang khởi động hoặc cơ sở dữ liệu đang tạm dừng).</span>
          <button onClick={() => window.location.reload()} className="font-semibold underline">Tải lại</button>
        </div>
      )}
      <>
      {page === "dang-nhap" && <TeacherHome go={setPage} onBorrow={openBorrow} onDraft={fillFormFromChat} />}
      {page === "bao-mat" && <PrivacyPage />}
      {page === "tra-cuu-sach" && <OpacPage />}
      {page === "ho-so" && <ProfilePage go={setPage} />}
      {page === "khach" && <GuestPage />}
      {/^khach\//i.test(page) && <GuestSlipPage key={page} code={page.slice(6).toUpperCase()} />}
      {page === "cho-duyet" && <PendingPage />}
      {page === "bgh" && (user?.isPrincipal ? <PrincipalPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho Ban giám hiệu.</main>)}
      {page === "nv-thiet-bi" && (user?.isEquipment ? <EquipmentStaffPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho nhân viên thiết bị.</main>)}
      {page === "thu-thu" && (user?.isLibrarian || user?.isEquipment ? <LibrarianPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho nhân viên thư viện.</main>)}
      {page === "quan-tri" && (user?.isSysadmin ? <SysadminPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho quản trị hệ thống.</main>)}
      {page === "to-truong" && (user?.isHead ? <HeadPage WeekGrid={WeekGrid} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho tổ trưởng chuyên môn.</main>)}
      {page === "home" && <TeacherHome go={setPage} onBorrow={openBorrow} onDraft={fillFormFromChat} />}
      {page === "muon" && <BorrowPage key={borrowPreset?.key || 0} go={setPage} preset={borrowPreset} onDone={() => { setBorrowPreset(null); setPage("home") }} />}
      {page === "mon-hoc" && <SubjectsPage go={setPage} />}
      {(page === "thong-tin" || page === "noiquy") && <InfoPage go={setPage} equipmentRules={<NoiQuyContent />} libraryRules={<LibraryRulesNotice />} pointsRules={user ? <PointsRulesText /> : undefined} isLibrarian={!!(user?.isLibrarian || user?.isSysadmin)} />}
      {page.startsWith("admin") && <AdminPage section={page.split("/")[1]} go={(sec) => setPage(`admin/${sec}`)} />}
      {page === "mine" && <MyRecordsPage setPage={setPage} />}
      {/^sach\//i.test(page) && <BookCopyPage key={page} code={page.slice(5).toUpperCase()} />}
      {/^ke\//i.test(page) && <ShelfPage key={page} code={page.slice(3).toUpperCase()} />}
      {page.startsWith("thiet-bi/") && <EquipmentPage key={page} id={page.slice(9)} isAdmin={!!user?.isAdmin} loggedIn={!!user} login={login} onBorrow={fillFormFromChat} goHome={() => setPage("home")} />}
      {SUBJECTS.some((s) => s.id === page) && (
        <SubjectPage
          key={page}
          subjectId={page}
          setPage={setPage}
          refreshKey={refreshKey}
          onBorrow={(sid) => openBorrow({ subjectId: sid })}
        />
      )}
      </>
      <ConsentGate />
      <ToastHost />
      <ChatWidget
        key={user?.id || "anon"}
        subjectId={currentSubjectId}
        onFillForm={fillFormFromChat}
        onRecordCreated={() => setRefreshKey((k) => k + 1)}
      />
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  )
}
