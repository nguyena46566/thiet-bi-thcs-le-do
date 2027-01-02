import { lazy, Suspense, Fragment, useState, useEffect, useCallback, useRef } from "react"
import logoImg from "@/imports/Logo.jpg"
import { useAuth } from "@/AuthContext"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { ToastHost, showToast } from "./Toast"
import { EmptyState } from "./UiHelpers"
import { useDialogFocus } from "./useDialogFocus"
import { matchesPersonalStatus } from "./recordFilters"
import { flushSync } from "react-dom"
import { InventoryTab, PurchasesTab, PointsTab, BorrowDetails, ReturnDialog, HandoverDialog, MyPointsCard } from "./Inventory"
import { AuditTab, MaintenanceTab, ReportsTab, YearEndReportTab, EquipmentPage, Dashboard, DisposalTab, BooksTab, LossTab, isOverduePending, isDueToday } from "./Operations"
import { ChemicalsTab, PlansTab, DecisionsTab } from "./Planning"
import { PendingPage } from "./Login"
import { PrincipalPage, HeadPage, UsersTab, ChangePassword } from "./Roles"
import { PrivacyPage, ConsentGate, ProfilePage, DataRequestsTab } from "./Privacy"
import { Avatar } from "@/Avatar"
import { SUBJECTS, badgeColor } from "./subjects"
import { NAV_ICON } from "./navIcons"
import { NotificationBell } from "./NotificationBell"
import { ChevronDown, PanelLeftClose, Search as SearchIcon, SlidersHorizontal, MoreHorizontal, X } from "lucide-react"
import { TeacherHome, cancelNotificationWarning, TeacherRecordActions, BorrowPage, SubjectsPage, InfoPage } from "./Teacher"
import { PointsRulesText } from "./Inventory"
import ChatWidget from "@/ChatWidget"
import {
  fetchRecords,
  fetchMyRecords,
  fetchInventory,
  updateRecordStatus,
  decideExtension,
  rejectStaleRecords,
  deleteRecord,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  fetchNotifications,
  fetchUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  type Equipment,
  type AvailableItem,
  type BorrowRecord,
  type BorrowDraft,
  type RecordStatus,
  type Notification,
  type Proposal,
  type LossReport,
  fetchAvailable,
  fold,
  fetchDemoActive,
  fetchCapabilities,
} from "@/api"

type Page = "home" | "admin" | "noiquy" | "mine" | string


// TIỆN ÍCH NGÀY THÁNG
/** "DD/MM/YYYY" -> Date (00:00 giờ máy) hoặc null */
function parseVN(d?: string): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((d || "").trim())
  if (!m) return null
  const dt = new Date(0)
  dt.setFullYear(+m[3], +m[2] - 1, +m[1]) // setFullYear: năm < 100 không bị đổi thành 19xx
  dt.setHours(0, 0, 0, 0)
  return dt.getDate() === +m[1] ? dt : null
}
const todayStart = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t }
/** Phiếu đang mượn đã quá ngày trả */
const isOverdue = (r: BorrowRecord) => r.status === "Mượn" && (parseVN(r.returnDate)?.getTime() ?? Infinity) < todayStart().getTime()
/** Phiếu chưa được duyệt mà đã qua ngày mượn */
const isStalePending = (r: BorrowRecord) => r.status === "Chờ duyệt" && (parseVN(r.borrowDate)?.getTime() ?? Infinity) < todayStart().getTime()

const STATUS_LABEL: Record<string, string> = { "Chờ duyệt": "Chờ duyệt", "Đã duyệt": "Đã duyệt", "Sẵn sàng": "Sẵn sàng nhận", "Mượn": "Đang mượn", "Trả": "Đã trả", "Từ chối": "Từ chối" }
const STATUS_CLS: Record<string, string> = { "Chờ duyệt": "bg-amber-50 text-amber-800 border-amber-200", "Đã duyệt": "bg-indigo-50 text-indigo-800 border-indigo-200", "Sẵn sàng": "bg-teal-50 text-teal-800 border-teal-200", "Mượn": "bg-blue-50 text-blue-800 border-blue-200", "Trả": "bg-emerald-50 text-emerald-800 border-emerald-200", "Từ chối": "bg-rose-50 text-rose-700 border-rose-200" }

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

// NAV
// KHUNG TRANG: THANH BÊN TRÁI (máy tính) + THANH TRÊN (điện thoại)
function Sidebar({ page, setPage, collapsed, onToggleCollapse }: { page: Page; setPage: (p: Page) => void; collapsed: boolean; onToggleCollapse: () => void }) {
  const { user, login, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [desktop, setDesktop] = useState(() => window.matchMedia("(min-width: 1024px)").matches)
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)")
    const update = () => { setDesktop(media.matches); if (media.matches) setOpen(false) }
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  const desktopExpanded = desktop && !collapsed
  const menuDialogRef = useDialogFocus<HTMLDivElement>(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = previous }
  }, [open])
  const [unreadCount, setUnreadCount] = useState(0)
  const inAdmin = page.startsWith("admin")
  const adminSection = inAdmin ? page.split("?")[0].split("/")[1] || "tong-quan" : ""

  useEffect(() => {
    if (!user?.isAdmin) return
    const refresh = () => { if (document.visibilityState === "visible") fetchUnreadCount().then(setUnreadCount).catch(() => {}) }
    refresh()
    const interval = setInterval(refresh, 30000)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("notifs-changed", refresh)
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("notifs-changed", refresh) }
  }, [user?.isAdmin])

  const go = (p: Page) => { setPage(p); setOpen(false) }
  const badge = unreadCount > 99 ? "99+" : String(unreadCount)
  const item = (key: string, label: string, active: boolean, onClick: () => void, _dot?: string, extra?: React.ReactNode, hidden?: boolean) => {
    const Icon = NAV_ICON[key]
    return (
      <button key={key} onClick={onClick} aria-current={active ? "page" : undefined} hidden={hidden}
        className={`relative w-full flex items-center gap-3 px-3.5 py-2.5 rounded-md text-[15px] text-left motion-safe:transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0f766e] ${active ? "bg-[#e6f3f0] text-[#0f655e] font-semibold before:pointer-events-none before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-[#0f766e]" : "text-[#475569] hover:bg-[#f0f4f8] hover:text-[#14264b]"}`}>
        {Icon && <Icon aria-hidden="true" className={`w-[18px] h-[18px] flex-shrink-0 ${active ? "text-[#0f766e]" : "text-[#64748b]"}`} strokeWidth={1.8} />}
        <span className="flex-1 min-w-0 break-words">{label}</span>
        {extra}
      </button>
    )
  }
  const groupTitle = (t: string) => <div className="px-3.5 pt-4 pb-1 text-xs font-semibold uppercase tracking-wider text-[#64748b]">{t}</div>
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [advancedGroup, setAdvancedGroup] = useState("")
  const [personalOpen, setPersonalOpen] = useState(false)
  const [menuQ, setMenuQ] = useState("")
  useEffect(() => {
    setOpen(false)
    setMenuQ("")
    setPersonalOpen(["home", "muon", "mine", "mon-hoc"].includes(page) || page.startsWith("mine?") || SUBJECTS.some(s => s.id === page))
  }, [page, user?.id])

  const primaryIds = user?.isEquipment
    ? ["muon-tra", "danh-muc", "bao-tri", "kiem-ke", "bao-cao"]
    : user?.isPrincipal
      ? ["muon-tra", "tong-quan", "bao-cao", "nguoi-dung"]
      : ["nguoi-dung", "nhat-ky-dang-nhap", "he-thong"]
  const query = fold(menuQ.trim())
  const groups = ADMIN_MENU.map(({ group, items }) => ({
    group,
    items: items.filter(it => menuAllowed(user, group, it.id)),
  }))
  const allowed = groups.flatMap(g => g.items)
  const primary = allowed.filter(it => primaryIds.includes(it.id))
  const advanced = groups.map(({ group, items }) => ({
    group,
    items: items.filter(it => !primaryIds.includes(it.id)),
  })).filter(g => g.items.length)
  const searching = query.length > 0
  const matches = allowed.filter(it => fold(it.label).includes(query))
  const hasAdvancedSelection = advanced.some(g => g.items.some(it => it.id === adminSection))
  useEffect(() => {
    setAdvancedOpen(hasAdvancedSelection)
    setAdvancedGroup(hasAdvancedSelection ? advanced.find(g => g.items.some(it => it.id === adminSection))?.group || "" : "")
  }, [adminSection, hasAdvancedSelection]) // Nhóm được mở theo trang đang xem
  const adminItem = (it: (typeof ADMIN_ITEMS)[number]) => item(
    it.id, it.label, adminSection === it.id,
    () => { setMenuQ(""); go(`admin/${it.id}`) }, undefined,
    it.id === "thong-bao" && unreadCount > 0
      ? <span className="text-xs font-semibold rounded px-1.5 py-0.5 bg-rose-600 text-white">{badge}</span>
      : null,
  )

  const content = (
    <div className="flex flex-col h-full bg-white text-[#14264b]">
      <div className="flex items-center border-b border-[#dce3ec] pr-2">
        <button onClick={() => go("home")} className="flex-1 min-w-0 flex items-center gap-2.5 pl-4 py-3 text-left hover:bg-[#f3f6f9]" aria-label="Trường THCS Lê Độ – Trang chủ">
          <img src={logoImg} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover bg-white" />
          <span className="leading-tight min-w-0">
            <span className="block text-sm font-bold text-[#14264b] truncate">THCS Lê Độ</span>
            <span className="block text-xs text-[#64748b] truncate">Thiết bị dạy học</span>
          </span>
        </button>
        {desktopExpanded && <NotificationBell go={setPage} inline />}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Thu gọn thanh bên"
          title="Thu gọn thanh bên"
          className="hidden lg:flex w-9 h-9 shrink-0 items-center justify-center rounded-md text-[#475569] hover:text-[#14264b] hover:bg-[#edf2f7]"
        >
          <PanelLeftClose aria-hidden="true" className="w-5 h-5" />
        </button>
        <button data-dialog-autofocus type="button" onClick={() => setOpen(false)} aria-label="Đóng menu"
          className="lg:hidden w-10 h-10 shrink-0 flex items-center justify-center rounded-md text-[#475569] hover:bg-[#edf2f7]">
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-4 sidebar-scroll" aria-label="Điều hướng chính">
        {(user?.isSysadmin || user?.isEquipment || user?.isPrincipal) ? (
          <>
            {user && (
              <label key={user.id} className="relative block mt-3 mx-0.5">
                <span className="sr-only">Tìm chức năng</span>
                <SearchIcon aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b]" />
                <input type="search" name="menu-search" autoComplete="off" data-lpignore="true" data-1p-ignore spellCheck={false} aria-label="Tìm chức năng" value={menuQ} onChange={(e) => setMenuQ(e.target.value)} placeholder="Tìm chức năng…" className="w-full rounded-md border border-[#dce3ec] bg-[#f5f7fa] placeholder-[#64748b] text-[#14264b] text-xs pl-8 pr-2 py-1.5 focus:bg-white focus:border-[#0f766e] focus:outline-none" />
              </label>
            )}

            {searching ? (
              <>
                {groupTitle("Kết quả tìm kiếm")}
                {matches.map(adminItem)}
                {!matches.length && <p className="px-3 py-2 text-sm text-[#475569]">Chưa tìm thấy chức năng.</p>}
              </>
            ) : (
              <>
                <div className="mt-2 space-y-0.5">
                  {groupTitle("Tổng quan")}
                  {user?.isEquipment && item("nv-thiet-bi", "Công việc hôm nay", page === "nv-thiet-bi", () => go("nv-thiet-bi"))}
                  {user?.isPrincipal && item("bgh", "Ban giám hiệu", page === "bgh", () => go("bgh"))}
                  {user?.isHead && item("to-truong", `Tổ trưởng – ${user.group?.replace(/^Tổ /, "") || "tổ"}`, page === "to-truong", () => go("to-truong"))}
                  {user?.isSysadmin && item("quan-tri", "Quản trị hệ thống", page === "quan-tri", () => go("quan-tri"))}
                  {primary.length > 0 && groupTitle("Nghiệp vụ chính")}
                  {primary.map(adminItem)}
                </div>
                {advanced.length > 0 && (
                  <div className="mt-4 border-t border-[#dce3ec] pt-2">
                    <button onClick={() => setAdvancedOpen(!advancedOpen)} aria-expanded={advancedOpen}
                      className="w-full flex items-center justify-between px-3 py-2 font-medium text-[#475569] hover:text-[#14264b]">
                      Chức năng nâng cao
                      <ChevronDown aria-hidden="true" className={`size-4 ${advancedOpen ? "" : "-rotate-90"}`} />
                    </button>
                    {advancedOpen && advanced.map(g => (
                      <div key={g.group}>
                        <button type="button" aria-expanded={advancedGroup === g.group}
                          onClick={() => setAdvancedGroup(advancedGroup === g.group ? "" : g.group)}
                          className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-sm font-semibold text-[#526177] hover:bg-[#f0f4f8] rounded-lg">
                          {g.group}<ChevronDown aria-hidden="true" className={`size-4 transition-transform ${advancedGroup === g.group ? "" : "-rotate-90"}`} />
                        </button>
                        {advancedGroup === g.group && <div className="ml-2 border-l border-[#dce3ec] pl-1">{g.items.map(adminItem)}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {(!user?.isSysadmin || (user.roles || []).some((r) => r !== "sysadmin")) && (
                <div>
                  <button onClick={() => setPersonalOpen(!personalOpen)} aria-expanded={personalOpen} className="w-full flex items-center justify-between px-3 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748b] hover:text-[#14264b]">
                    <span>Cá nhân</span><ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 transition-transform ${personalOpen ? "" : "-rotate-90"}`} />
                  </button>
                  {item("home", "Lịch mượn của tôi", page === "home", () => go("home"), "", null, !personalOpen)}
                  {item("muon", "Đăng ký mượn", page === "muon", () => go("muon"), "", null, !personalOpen)}
                  {item("mon-hoc", "Thiết bị theo môn", page === "mon-hoc" || SUBJECTS.some((s) => s.id === page), () => go("mon-hoc"), "", null, !personalOpen)}
                </div>
            )}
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
            {item("mon-hoc", "Thiết bị theo môn", page === "mon-hoc" || SUBJECTS.some((s) => s.id === page), () => go("mon-hoc"))}
            {groupTitle("Thông tin")}
            {item("thong-tin", "Nội quy & hướng dẫn", page === "thong-tin" || page === "noiquy", () => go("thong-tin"))}
          </>
        )}
      </nav>
      <div className="p-3 border-t border-[#dce3ec]">
        {user ? (() => {
          const roleLabel = user.isSysadmin ? "Quản trị hệ thống" : user.isPrincipal ? "Ban giám hiệu" : user.isEquipment ? "Nhân viên thiết bị" : user.isHead ? "Tổ trưởng" : "Giáo viên"
          return (
          <div className="flex items-center gap-2 px-1 py-1">
            <Avatar user={user} size={30} />
            <button onClick={() => go("ho-so")} title={`${user.name} · ${roleLabel}${user.test ? " · thử nghiệm" : ""}`} className="flex-1 min-w-0 text-left">
              <span className="block text-sm font-semibold text-[#14264b] leading-snug break-words">{user.name}</span>
              <span className="block text-[11px] text-[#64748b] truncate">{roleLabel} · Hồ sơ</span>
            </button>
            <button
              onClick={() => { setMenuQ(""); logout() }}
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="w-8 h-8 flex items-center justify-center rounded-md border border-[#dce3ec] text-[#475569] hover:text-[#14264b] hover:bg-[#edf2f7] shrink-0"
            >
              <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </div>
          )
        })() : (
          <button onClick={login} className="w-full px-4 py-3 rounded-md bg-[#14264b] text-white font-semibold text-sm hover:bg-[#1d3566]">Đăng nhập</button>
        )}
      </div>
    </div>
  )

  return (
    <>
      <aside aria-label="Menu chính" className={`${collapsed ? "hidden" : "hidden lg:block"} fixed inset-y-0 left-0 w-72 bg-white border-r border-[#dce3ec] z-40`}>{content}</aside>
      <header className={`${collapsed ? "flex" : "lg:hidden flex"} fixed top-0 inset-x-0 z-40 h-14 bg-white border-b border-[#dce3ec] text-[#14264b] items-center px-3 gap-2`}>
        {collapsed && (
          <button
            onClick={onToggleCollapse}
            className="hidden lg:flex w-10 h-10 items-center justify-center rounded-md text-[#475569] hover:bg-[#e8eef4] shrink-0"
            aria-label="Mở thanh bên"
            title="Mở thanh bên"
            aria-expanded={false}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        )}
        <button onClick={() => go("home")} className="flex items-center gap-2 flex-1 min-w-0 mr-12 lg:mr-0" aria-label="THCS Lê Độ – Trang chủ">
          <img src={logoImg} alt="" className="h-8 w-8 rounded-md object-cover bg-white" />
          <span className="font-bold text-sm truncate">THCS Lê Độ<span className="hidden sm:inline"> · Thiết bị</span></span>
        </button>
        {!desktopExpanded && <NotificationBell go={setPage} inline />}
        <button
          onClick={() => setOpen(true)}
          className="lg:hidden min-w-11 flex items-center justify-center rounded-md text-[#475569] hover:bg-[#e8eef4]"
          aria-label="Mở menu"
          title="Mở menu"
          aria-expanded={open}
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
      </header>
      {open && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-slate-900/45" onClick={() => setOpen(false)} />
          <div ref={menuDialogRef} role="dialog" aria-modal="true" aria-label="Menu chính" className="absolute inset-y-0 left-0 w-72 max-w-[90vw] bg-white shadow-lg">{content}</div>
        </div>
      )}
    </>
  )
}

/** Tiêu đề trang thống nhất: không dùng kicker phía trên h1 */
function PageHeader({ kicker, title, right, back }: { kicker?: React.ReactNode; title: string; right?: React.ReactNode; back?: { label: string; onClick: () => void } }) {
  return (
    <div className="mb-6 pb-4 border-b border-[#dce3ec]">
      {back && <button onClick={back.onClick} className="text-sm font-medium text-[#526177] hover:text-[#14264b] mb-2 inline-flex items-center gap-1">‹ {back.label}</button>}
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="ui-title text-2xl lg:text-[30px]">{title}</h1>
          {kicker && <span className="text-sm text-[#526177]">{kicker}</span>}
        </div>
        {right}
      </div>
    </div>
  )
}

// NỘI QUY PAGE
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
                <li>- Giáo viên chủ động đăng ký mượn thiết bị trực tiếp trên website; nhân viên thiết bị (hoặc Ban giám hiệu đối với trường hợp đặc biệt) sẽ kiểm tra và duyệt phiếu trên hệ thống.</li>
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

const WEEKDAYS = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"]

// TRANG MÔN HỌC

/** Các tiết một phiếu chiếm (phiếu cũ "Tiết n" = buổi sáng) */
const recSlots = (r: BorrowRecord) => (r.periods?.length ? r.periods : /^Tiết (\d)$/.test(r.period || "") ? [`S${r.period!.slice(-1)}`] : [])

/** Lịch sử dụng trong tuần dạng thời khóa biểu: Thứ 2–6 × tiết */
function WeekGrid({ records, loading = false, error = false, onRetry }: { records: BorrowRecord[]; loading?: boolean; error?: boolean; onRetry?: () => void }) {
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<{ key: string; list: BorrowRecord[] } | null>(null)
  const monday = todayStart(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7)
  const days = [0, 1, 2, 3, 4, 5].map((i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d })
  const active = records.filter((r) => r.status !== "Từ chối")
  const isLongTerm = (r: BorrowRecord) => Boolean(r.borrowDate && r.returnDate && r.borrowDate !== r.returnDate && recSlots(r).length >= 10)
  const longTerm = active.filter((r) => {
    if (!isLongTerm(r)) return false
    const bd = parseVN(r.borrowDate), rd = parseVN(r.returnDate)
    return Boolean(bd && rd && rd >= days[0] && bd <= days[5])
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
  const hasMorning = days.some((d) => [1, 2, 3, 4, 5].some((n) => at(d, `S${n}`).length || held(d, `S${n}`).length))
  const hasBookings = hasMorning || hasAfternoon || longTerm.length > 0
  const changeWeek = (next: number) => { setOffset(next); setPicked(null) }
  const [showPM, setShowPM] = useState(false)
  const rows = [1, 2, 3, 4, 5].map((n) => `S${n}`).concat(showPM || hasAfternoon ? [1, 2, 3, 4, 5].map((n) => `C${n}`) : [])
  const fmt = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`
  const isToday = (d: Date) => d.getTime() === todayStart().getTime()

  return (
    <section className="bg-white rounded-lg border border-[#dce3ec] mb-6" aria-labelledby="week-title">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-gray-100">
        <div>
          <h2 id="week-title" className="font-semibold text-gray-900">Lịch sử dụng {offset === 0 ? "tuần này" : offset === 1 ? "tuần sau" : offset === -1 ? "tuần trước" : "tuần " + fmt(days[0])}</h2>
          <p className="text-sm text-gray-500">Tuần {fmt(days[0])}–{fmt(days[5])}{hasBookings && !loading && !error ? ". Chọn ô có lớp để xem thiết bị." : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:flex items-center gap-3 text-xs text-gray-500 mr-2"><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#14264b]" />Đã có lớp</span><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-300" />Chờ duyệt</span><span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#14264b]/15 border border-[#14264b]/30" />Đang giữ (mượn nhiều ngày)</span></span>
          <button onClick={() => changeWeek(offset - 1)} className="w-9 h-9 rounded-lg bg-gray-100 hover:bg-gray-200" aria-label="Tuần trước">‹</button>
          {offset !== 0 && <button onClick={() => changeWeek(0)} className="px-3 h-9 rounded-lg bg-gray-100 hover:bg-gray-200 text-sm">Tuần này</button>}
          <button onClick={() => changeWeek(offset + 1)} className="w-9 h-9 rounded-lg bg-gray-100 hover:bg-gray-200" aria-label="Tuần sau">›</button>
        </div>
      </div>
      {loading || error || !hasBookings ? (
        <div className="px-6 py-5 text-sm text-slate-600" role={error ? "alert" : "status"}>
          {loading ? "Đang tải lịch sử dụng…" : error ? "Không tải được lịch sử dụng." : "Chưa có lịch mượn trong tuần đang xem."}
          {error && onRetry && <button type="button" className="ml-3 font-semibold text-teal-800 underline" onClick={onRetry}>Tải lại lịch</button>}
        </div>
      ) : <>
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
            {days.map((d) => <th key={d.getTime()} className={`text-sm font-semibold pb-1.5 rounded-md ${isToday(d) ? "text-[#14264b] bg-[#14264b]/5" : "text-gray-700"}`}>{WEEKDAYS[d.getDay()]}<span className="block text-xs font-normal text-gray-500">{fmt(d)}</span></th>)}
          </tr></thead>
          <tbody>
            <tr>
              <th colSpan={days.length + 1} className="text-left text-xs font-bold uppercase tracking-wide text-[#14264b] bg-[#f1f5f9] px-2.5 py-1.5 rounded-md">Sáng:</th>
            </tr>
            {rows.map((slot) => (
              <Fragment key={slot}>
                {slot === "C1" && (
                  <tr key="pm-hdr">
                    <th colSpan={days.length + 1} className="text-left text-xs font-bold uppercase tracking-wide text-[#14264b] bg-[#f1f5f9] px-2.5 py-1.5 rounded-md pt-2">Chiều:</th>
                  </tr>
                )}
                <tr key={slot}>
                  <th className="text-left text-sm font-medium text-gray-600 pr-2 whitespace-nowrap">Tiết {slot.slice(1)}</th>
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
                      ) : <div className={`h-11 rounded-lg ${isToday(d) ? "bg-[#14264b]/[.06]" : "bg-[#e8eef4]"}`} />}
                    </td>
                  )
                })}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        {!hasAfternoon && <button type="button" onClick={() => setShowPM(!showPM)} className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#dce3ec] bg-[#f5f7fa] hover:bg-[#e8eef4] text-xs font-semibold text-[#14264b]">{showPM ? "Ẩn buổi chiều ▴" : "Hiện buổi chiều ▾"}</button>}
        {picked && (
          <div className="mt-4 rounded-md border border-[#dce3ec] divide-y divide-gray-100">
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
      </>}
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
  const [scheduleStatus, setScheduleStatus] = useState<"loading" | "ready" | "error">("loading")
  const [equipment, setEquipment] = useState<AvailableItem[] | null>(null)
  const [equipmentError, setEquipmentError] = useState(false)
  const [equipmentQuery, setEquipmentQuery] = useState("")
  const [showAllEquipment, setShowAllEquipment] = useState(false)
  const [shown, setShown] = useState(8)
  const { user } = useAuth()

  const loadData = useCallback(() => {
    setScheduleStatus("loading")
    fetchRecords({ subjectId }).then((items) => {
      setRecords(items)
      setScheduleStatus("ready")
    }).catch(() => setScheduleStatus("error"))
  }, [subjectId])
  useEffect(() => { loadData() }, [loadData, refreshKey])
  const loadEquipment = useCallback(() => {
    setEquipmentError(false)
    fetchAvailable(subjectId, "", "").then(setEquipment).catch(() => setEquipmentError(true))
  }, [subjectId])
  useEffect(() => { if (user) loadEquipment() }, [user, loadEquipment, refreshKey])
  const query = fold(equipmentQuery.trim())
  const matches = (equipment ?? []).filter((item) => fold(`${item.name} ${item.id} ${item.location}`).includes(query))
  const visibleEquipment = showAllEquipment ? matches : matches.slice(0, 6)

  return (
    <main className="pt-20 lg:pt-8 pb-24 px-4 lg:px-8">
      <div className="max-w-[1440px] mx-auto">
        <PageHeader back={{ label: "Thiết bị theo môn", onClick: () => setPage("mon-hoc") }}
          kicker={<span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: subject.color }} />{subject.group}</span>}
          title={subject.name}
          right={<button onClick={() => onBorrow(subjectId)} className="px-5 py-3 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white font-semibold text-[15px]">+ Đăng ký mượn</button>} />

        <section className="ui-card mb-6 px-5 py-4" aria-labelledby="subject-equipment-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="subject-equipment-title" className="font-semibold text-slate-900">Danh sách thiết bị{equipment ? ` (${equipment.length})` : ""}</h2>
            {!!equipment?.length && <input type="search" aria-label="Tìm thiết bị trong danh sách" className="ui-field w-full sm:!w-72" placeholder="Tìm tên, mã hoặc vị trí…" value={equipmentQuery} onChange={(e) => { setEquipmentQuery(e.target.value); setShowAllEquipment(false) }} />}
          </div>
          {!user ? <p className="mt-3 text-sm text-slate-600">Đăng nhập để xem danh sách thiết bị.</p>
            : equipmentError ? <p className="mt-3 text-sm text-rose-700" role="alert">Không tải được danh sách thiết bị. <button type="button" className="underline" onClick={loadEquipment}>Thử lại</button></p>
            : !equipment ? <p className="mt-3 text-sm text-slate-600" role="status">Đang tải thiết bị…</p>
            : !matches.length ? <p className="mt-3 text-sm text-slate-600">{query ? "Không tìm thấy thiết bị phù hợp." : "Chưa có thiết bị trong danh sách."}</p>
            : <>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {visibleEquipment.map((item) => <li key={item.id} className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <div className="min-w-0"><p className="break-words text-sm font-medium text-slate-900">{item.name}</p>{item.location && <p className="mt-0.5 text-xs text-slate-600">{item.location}</p>}</div>
                  <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium ${item.available > 0 ? "bg-teal-50 text-teal-800" : "bg-slate-200 text-slate-700"}`}>{item.available > 0 ? `${item.available} ${item.unit || "đơn vị"} trống` : "Không còn trống"}</span>
                </li>)}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>Số lượng trống tính theo hôm nay.</span>
                {matches.length > 6 && <button type="button" className="min-h-11 px-2 text-sm font-semibold text-teal-800 hover:underline" aria-expanded={showAllEquipment} onClick={() => setShowAllEquipment(!showAllEquipment)}>{showAllEquipment ? "Thu gọn danh sách" : `Xem tất cả ${matches.length} thiết bị`}</button>}
              </div>
            </>}
        </section>

        <WeekGrid records={records} loading={scheduleStatus === "loading"} error={scheduleStatus === "error"} onRetry={loadData} />


        {records.length > 0 && (
          <section className="bg-white rounded-lg border border-[#dce3ec] overflow-hidden">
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

// ADMIN PAGE
// Nhóm hiển thị độc lập với quyền truy cập từng chức năng.
const ADMIN_MENU: { group: string; items: { id: string; label: string; tab: string }[] }[] = [
  { group: "Vận hành thiết bị", items: [
    { id: "tong-quan", label: "Tổng quan kho", tab: "dashboard" },
    { id: "muon-tra", label: "Mượn – trả thiết bị", tab: "records" },
    { id: "thong-bao", label: "Thông báo", tab: "notifications" },
  ] },
  { group: "Kho thiết bị", items: [
    { id: "danh-muc", label: "Danh mục thiết bị", tab: "inventory" },
    { id: "ghi-tang", label: "Ghi tăng (nhập kho)", tab: "purchases" },
    { id: "ghi-giam", label: "Đề nghị ghi giảm", tab: "disposals" },
    { id: "phong", label: "Phòng bộ môn", tab: "rooms" },
    { id: "hoa-chat", label: "Hóa chất – vật tư tiêu hao", tab: "chemicals" },
  ] },
  { group: "Bảo trì và kiểm kê", items: [
    { id: "bao-tri", label: "Bảo trì – sửa chữa", tab: "maintenance" },
    { id: "kiem-ke", label: "Kiểm kê – đối soát", tab: "audit" },
    { id: "xac-nhan-mat", label: "Báo mất thiết bị", tab: "loss" },
  ] },
  { group: "Kế hoạch và báo cáo", items: [
    { id: "de-xuat", label: "Đề xuất mua sắm", tab: "proposals" },
    { id: "ke-hoach", label: "Kế hoạch năm học", tab: "plans" },
    { id: "quyet-dinh", label: "Quyết định thành lập", tab: "decisions" },
    { id: "thi-dua", label: "Điểm thi đua", tab: "points" },
    { id: "so-sach", label: "Sổ sách, biểu mẫu", tab: "books" },
    { id: "bao-cao", label: "Báo cáo tổng hợp", tab: "reports" },
    { id: "cuoi-nam", label: "Báo cáo cuối năm", tab: "year-end" },
    { id: "du-lieu-nganh", label: "Xuất dữ liệu CSDL ngành", tab: "csdl" },
  ] },
  { group: "Hệ thống", items: [
    { id: "nguoi-dung", label: "Người dùng và phân quyền", tab: "users" },
    { id: "du-lieu-ca-nhan", label: "Yêu cầu dữ liệu cá nhân", tab: "datareq" },
    { id: "nhat-ky-dang-nhap", label: "Nhật ký đăng nhập", tab: "loginlog" },
    { id: "he-thong", label: "Cấu hình, sao lưu, hệ thống", tab: "system" },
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
const PRINCIPAL_ITEMS = ["tong-quan", "muon-tra", "kiem-ke", "xac-nhan-mat", "de-xuat", "ghi-giam", "ke-hoach", "thi-dua", "bao-cao", "so-sach", "thong-bao", "nguoi-dung"]
function menuAllowed(user: ReturnType<typeof useAuth>["user"], _group: string, id: string) {
  if (!user) return false
  if (id === "cuoi-nam" && (user.isEquipment || user.isPrincipal || user.isSysadmin)) return true
  if (user.isEquipment && !SYSTEM_ITEMS.includes(id)) return true
  if (user.isPrincipal && PRINCIPAL_ITEMS.includes(id)) return true
  if (user.isSysadmin && SYSTEM_ITEMS.includes(id)) return true
  if (user.isAdmin && (!user.roles || user.roles.length === 0) && !SYSTEM_ITEMS.includes(id)) return true
  return false
}

function AdminPage({ section = "tong-quan", initialFilter = "", go }: { section?: string; initialFilter?: string; go: (section: string) => void }) {
  const { user } = useAuth()
  const current = ADMIN_ITEMS.find((i) => i.id === section) || ADMIN_ITEMS[0]
  const tab = current.tab
  const currentGroup = ADMIN_MENU.find((g) => g.items.some((i) => i.id === current.id))?.group || ""
  const blocked = !menuAllowed(user, currentGroup, current.id)
  const firstAllowed = ADMIN_MENU.flatMap((g) => g.items.map((it) => ({ g: g.group, id: it.id }))).find((x) => menuAllowed(user, x.g, x.id))?.id
  useEffect(() => { if (blocked && firstAllowed) go(firstAllowed) }, [blocked, firstAllowed, go])
  useEffect(() => { if (tab === "notifications") loadNotifsRef.current?.() }, [tab])
  const loadNotifsRef = useRef<(() => void) | null>(null)
  const [details, setDetails] = useState<BorrowRecord | null>(null)
  const [returning, setReturning] = useState<BorrowRecord | null>(null)
  const [draftPurchaseProposal, setDraftPurchaseProposal] = useState<Proposal | null>(null)
  const [focusPurchaseId, setFocusPurchaseId] = useState<string | null>(null)
  const [draftDisposalLoss, setDraftDisposalLoss] = useState<LossReport | null>(null)
  const [focusDisposalId, setFocusDisposalId] = useState<string | null>(null)
  const [records, setRecords] = useState<BorrowRecord[]>([])
  const [filterSubject, setFilterSubject] = useState("")
  const [filterStatus, setFilterStatus] = useState(initialFilter || "all")
  useEffect(() => {
    if (section === "muon-tra") setFilterStatus(initialFilter || "all")
  }, [section, initialFilter])
  const selectStatusFilter = useCallback((next: string) => {
    const normalized = next || "all"
    setFilterStatus(normalized)
    if (section === "muon-tra") {
      go(normalized === "all" ? "muon-tra" : `muon-tra?filter=${normalized}`)
    }
  }, [section, go])
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [recordsError, setRecordsError] = useState("")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [undoRecord, setUndoRecord] = useState<BorrowRecord | null>(null)
  const [notifs, setNotifs] = useState<Notification[]>([])
  const [notifCategory, setNotifCategory] = useState<NotificationCategory | "all">("all")
  const [unreadCount, setUnreadCount] = useState(0)
  const [rejectStaleIds, setRejectStaleIds] = useState<string[] | null>(null)
  const [rejectStaleReason, setRejectStaleReason] = useState("Quá ngày sử dụng nhưng chưa được duyệt")
  const [rejectStaleBusy, setRejectStaleBusy] = useState(false)
  const [rejectStaleErr, setRejectStaleErr] = useState("")
  const [recDlg, setRecDlg] = useState<{ kind: "approve_special" | "reject" | "delete" | "error" | "info"; id?: string; title: string; label?: string; requireNote?: boolean; msg?: string } | null>(null)
  const [handover, setHandover] = useState<{ record: BorrowRecord; inventory: Equipment[] } | null>(null)
  const [recNote, setRecNote] = useState("")
  const [recBusy, setRecBusy] = useState(false)
  const [recErr, setRecErr] = useState("")
  const [principalConfigured, setPrincipalConfigured] = useState(true)

  const isAdmin = !!user?.isAdmin
  const latestRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!isAdmin) return
    let on = true
    fetchCapabilities().then((c) => { if (on) setPrincipalConfigured(c.principalConfigured) }).catch(() => {})
    return () => { on = false }
  }, [isAdmin, user?.id])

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
    setRecordsError("")
    const status = (filterStatus === "overdue" || filterStatus === "due_today" || filterStatus === "return_queue" || filterStatus === "need_return" || filterStatus === "ext_pending" || filterStatus === "early_return" || filterStatus === "ext_early") ? "Mượn" : filterStatus === "stale_pending" ? "Chờ duyệt" : filterStatus
    fetchRecords({ subjectId: filterSubject || undefined, status: status === "all" || status === "prepare_queue" ? undefined : status || undefined, search: debouncedSearch || undefined }, ctrl.signal)
      .then((list) => { if (latestRequest.current !== ctrl) return; setRecords(
        filterStatus === "prepare_queue" ? list.filter(r => r.status === "Đã duyệt" || r.status === "Sẵn sàng")
        : filterStatus === "overdue" ? list.filter(isOverdue)
        : filterStatus === "due_today" ? list.filter((r) => isDueToday(r))
        : filterStatus === "return_queue" ? list.filter((r) => isDueToday(r) || !!r.earlyReturn?.requestedAt)
        : filterStatus === "need_return" ? list.filter((r) => isOverdue(r) || isDueToday(r) || !!r.earlyReturn?.requestedAt)
        : filterStatus === "ext_pending" ? list.filter((r) => r.extensionRequest?.status === "Chờ duyệt")
        : filterStatus === "early_return" ? list.filter((r) => !!r.earlyReturn?.requestedAt)
        : filterStatus === "ext_early" ? list.filter((r) => r.extensionRequest?.status === "Chờ duyệt" || !!r.earlyReturn?.requestedAt)
        : filterStatus === "stale_pending" ? list.filter((r) => isOverduePending(r))
        : list
      ) })
      .catch((err) => { if (err?.name !== "AbortError" && latestRequest.current === ctrl) { setRecords([]); setRecordsError("Không thể tải danh sách phiếu. Vui lòng thử lại.") } })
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
    if (newStatus === "Mượn" && rec?.status === "Sẵn sàng" && rec.items?.length) {
      let inv: Equipment[]
      try { inv = await fetchInventory() }
      catch (err) {
        setRecErr("")
        setRecDlg({ kind: "error", title: "Không thể tải danh mục thiết bị", msg: err instanceof Error ? err.message : "Không kiểm tra được danh sách tem. Vui lòng thử lại." })
        return
      }
      const hasAssets = rec.items.some((it) => (inv.find((e) => e.id === it.equipmentId)?.assets?.length || 0) > 0)
      if (hasAssets) { setHandover({ record: rec, inventory: inv }); return }
    }
    if (newStatus === "Đã duyệt" && rec?.status === "Chờ duyệt" && rec.needsSpecialApproval) {
      setRecNote(user?.isPrincipal ? "Ban giám hiệu đồng ý" : ""); setRecErr("")
      setRecDlg({ kind: "approve_special", id, title: "Xác nhận duyệt đặc biệt", label: `${rec.specialReason}. Ghi xác nhận duyệt mượn đặc biệt (bắt buộc):`, requireNote: true })
      return
    }
    if (newStatus === "Từ chối") {
      setRecNote(""); setRecErr("")
      setRecDlg({ kind: "reject", id, title: "Từ chối phiếu mượn", label: "Lý do từ chối (sẽ gửi cho giáo viên, có thể để trống):" })
      return
    }
    try {
      const result = await updateRecordStatus(id, newStatus)
      if (result.notificationFailed) showToast("Đã cập nhật phiếu, nhưng chưa gửi được thông báo.")
      const followApproval = newStatus === "Đã duyệt" && filterStatus === "Chờ duyệt"
      const followPreparation = newStatus === "Sẵn sàng" && filterStatus === "Đã duyệt"
      if (user?.isEquipment && (followApproval || followPreparation)) {
        setFilterStatus("prepare_queue")
        go("muon-tra?filter=prepare_queue")
        showToast("Đã chuyển sang danh sách chuẩn bị và bàn giao")
      } else {
        if (!result.notificationFailed && newStatus === "Sẵn sàng") showToast("Thiết bị đã sẵn sàng bàn giao")
        if (!result.notificationFailed && newStatus === "Mượn") showToast("Đã bàn giao thiết bị")
        loadData()
      }
      loadNotifs()
    }
    catch (err) { setRecErr(""); setRecDlg({ kind: "error", title: "Không thể cập nhật phiếu", msg: err instanceof Error ? err.message : "Lỗi" }) }
  }
  const handleDelete = (id: string) => {
    setRecNote(""); setRecErr("")
    setRecDlg({ kind: "delete", id, title: "Xác nhận xóa phiếu mượn", msg: "Phiếu mượn này sẽ bị xóa vĩnh viễn khỏi danh sách." })
  }

  const selectCls = "ui-field text-sm"

  return (
    <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10">
      <div className="max-w-[1500px] mx-auto">
        <div>
        <section className="flex-1 min-w-0">
        <DemoBanner go={go} />
        <div className="ui-page-heading mb-5">
          <div>
            <div className="ui-page-eyebrow">{currentGroup}</div>
            <h1 className="ui-title text-2xl sm:text-[30px]">{current.label}</h1>
          </div>
        </div>

        {tab === "dashboard" && <Dashboard go={go} onOpenRecords={(st) => { const next = st || "all"; setFilterStatus(next); setFilterSubject(""); setSearch(""); go(next === "all" ? "muon-tra" : `muon-tra?filter=${next}`) }} />}
        {tab === "disposals" && <DisposalTab subjects={SUBJECTS} lossReport={draftDisposalLoss} onClearLossReport={() => setDraftDisposalLoss(null)} focusDisposalId={focusDisposalId} onClearFocus={() => setFocusDisposalId(null)} />}
        {tab === "books" && <BooksTab subjects={SUBJECTS} />}
        {tab === "loss" && <LossTab initialFilter={initialFilter} onRequestDisposal={(r) => { setFocusDisposalId(null); setDraftDisposalLoss(r); go("ghi-giam") }} onOpenDisposal={(id) => { setDraftDisposalLoss(null); setFocusDisposalId(id); go("ghi-giam") }} />}
        {tab === "rooms" && <RoomsTab subjects={SUBJECTS} />}
        {tab === "chemicals" && <ChemicalsTab expiryOnly={initialFilter === "expiry"} />}
        {tab === "plans" && <PlansTab />}
        {tab === "decisions" && <DecisionsTab />}
        {tab === "csdl" && <CsdlExportTab subjects={SUBJECTS} />}
        {tab === "loginlog" && (user?.isSysadmin ? <LoginLogTab key={initialFilter} initialFilter={initialFilter} /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "system" && (user?.isSysadmin ? <SystemTab initialFilter={initialFilter} /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "datareq" && (user?.isSysadmin ? <DataRequestsTab /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống.</p>)}
        {tab === "users" && ((user?.isSysadmin || user?.isPrincipal) ? <UsersTab initialFilter={initialFilter} onClearFilter={() => go("nguoi-dung")} /> : <p className="text-sm text-gray-500">Chỉ quản trị hệ thống hoặc Ban giám hiệu quản lý phân công người dùng.</p>)}
        {tab === "proposals" && <ProposalsTab subjects={SUBJECTS} onCreatePurchase={(p) => { setFocusPurchaseId(null); setDraftPurchaseProposal(p); go("ghi-tang") }} onOpenPurchase={(id) => { setDraftPurchaseProposal(null); setFocusPurchaseId(id); go("ghi-tang") }} />}
        {tab === "records" && (() => {
          const hasActiveFilter = Boolean(search.trim() || filterSubject || filterStatus !== "all")
          const clearAllFilters = () => { setSearch(""); setFilterSubject(""); selectStatusFilter("all") }
          const mainTabs: { key: string; label: string; matches: string[] }[] = [
            { key: "all", label: "Tất cả", matches: ["all"] },
            { key: "Chờ duyệt", label: "Chờ duyệt", matches: ["Chờ duyệt", "stale_pending"] },
            { key: "prepare_queue", label: "Chuẩn bị & Giao", matches: ["prepare_queue", "Đã duyệt", "Sẵn sàng"] },
            { key: "Mượn", label: "Đang mượn", matches: ["Mượn"] },
            { key: "need_return", label: "Cần trả / Quá hạn", matches: ["need_return", "overdue", "due_today", "return_queue"] },
          ]
          const extPillActive = filterStatus === "ext_early" || filterStatus === "ext_pending" || filterStatus === "early_return"
          const subFilterLabels: Record<string, string> = {
            stale_pending: "Quá ngày, chưa duyệt",
            "Đã duyệt": "Đã duyệt",
            "Sẵn sàng": "Sẵn sàng nhận",
            overdue: "Quá hạn trả",
            due_today: "Đến hạn trả hôm nay",
            return_queue: "Cần nhận trả hôm nay / trả sớm",
            ext_pending: "Xin gia hạn chờ duyệt",
            early_return: "Giáo viên báo trả sớm",
            Trả: "Đã trả",
            "Từ chối": "Từ chối",
          }
          const subLabel = subFilterLabels[filterStatus]
          return (
          <div className="ui-card mb-4 p-3 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div role="search" aria-label="Tìm phiếu mượn" className="relative min-w-0 flex-1 basis-full sm:basis-64">
                <SearchIcon aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500" />
                <input type="search" aria-label="Tìm theo tên giáo viên, tên thiết bị hoặc mã phiếu"
                  placeholder="Tên, thiết bị, mã phiếu"
                  className="ui-field h-11 pl-10 text-base"
                  value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <button type="button" aria-expanded={filtersOpen} aria-controls="loan-filters" onClick={() => setFiltersOpen(!filtersOpen)}
                className="sm:hidden inline-flex min-h-11 items-center gap-2 rounded-md border border-[#cbd5e1] px-3 text-sm font-semibold text-[#14264b]">
                <SlidersHorizontal aria-hidden="true" className="h-4 w-4" /> Môn học{filterSubject ? " (1)" : ""}
              </button>
              <div id="loan-filters" className={`${filtersOpen ? "flex" : "hidden"} w-full flex-col gap-2 sm:flex sm:w-auto sm:flex-row sm:flex-wrap`}>
                <select aria-label="Lọc theo môn" className={selectCls} value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)}>
                  <option value="">Tất cả môn</option>
                  {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              {hasActiveFilter && <button type="button" onClick={clearAllFilters}
                className="min-h-11 px-2 text-sm font-semibold text-[#14264b] underline underline-offset-2">Xóa bộ lọc</button>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
              <div role="tablist" aria-label="Lọc theo trạng thái phiếu" className="flex flex-wrap items-center gap-1.5">
                {mainTabs.map((t) => {
                  const active = t.matches.includes(filterStatus)
                  return (
                    <button key={t.key} type="button" role="tab" aria-selected={active}
                      onClick={() => selectStatusFilter(t.key)}
                      className={`min-h-10 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors ${active ? "bg-[#14264b] text-white shadow-sm" : "bg-[#f1f5f9] text-gray-700 hover:bg-[#e8eef4] border border-[#dce3ec]"}`}>
                      {t.label}
                    </button>
                  )
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {subLabel && (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
                    Đang lọc: {subLabel}
                  </span>
                )}
                <button type="button" aria-pressed={extPillActive}
                  onClick={() => selectStatusFilter(extPillActive ? "all" : "ext_early")}
                  className={`min-h-9 px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${extPillActive ? "bg-indigo-700 text-white border-indigo-700" : "bg-indigo-50/70 text-indigo-800 border-indigo-200 hover:bg-indigo-100"}`}>
                  Gia hạn / Trả sớm
                </button>
              </div>
            </div>
          </div>
          )
        })()}

        {tab === "records" && (
          <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-4 py-2 border-b border-gray-100">
              <span role="status" className="text-sm text-gray-600">{loading ? "Đang tải…" : recordsError ? "Tải danh sách thất bại" : `${records.length} kết quả`}</span>
            </div>
            {recordsError ? (
              <div role="alert" className="p-5 text-sm text-rose-800">
                <p>{recordsError}</p>
                <button type="button" onClick={loadData} className="mt-2 min-h-11 rounded-md border border-rose-300 px-4 font-semibold">Thử lại</button>
              </div>
            ) : loading && records.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-600">Đang tải phiếu…</p>
            ) : records.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <svg aria-hidden="true" className="w-10 h-10 mx-auto mb-3 text-gray-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                <p className="text-sm">{search.trim() || filterSubject || filterStatus !== "all" ? "Không tìm thấy phiếu phù hợp." : "Chưa có phiếu trong danh sách này."}</p>
              </div>
            ) : (() => {
              const btn = "min-h-11 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap"
              const canDecide = (r: (typeof records)[number]) => {
                if (r.status !== "Chờ duyệt" || !user || r.userId === user.id) return false
                return r.needsSpecialApproval && principalConfigured ? !!user.isPrincipal : !!user.isEquipment
              }
              const canDelete = (r: (typeof records)[number]) => {
                if (!user) return false
                if (user.isEquipment) return r.status !== "Mượn" && r.status !== "Trả"
                return r.userId === user.id && r.status === "Chờ duyệt"
              }
              const renderActions = (r: (typeof records)[number], stacked = false) => {
                const primary = [
                  r.status === "Chờ duyệt" && canDecide(r) && <button key="approve" onClick={() => handleStatusChange(r.id, "Đã duyệt")} className={`${btn} bg-green-700 hover:bg-green-800 text-white`}>Duyệt</button>,
                  r.status === "Chờ duyệt" && canDecide(r) && <button key="reject" onClick={() => handleStatusChange(r.id, "Từ chối")} className={`${btn} bg-red-50 hover:bg-red-100 text-red-700`}>Từ chối</button>,
                  r.status === "Chờ duyệt" && r.userId === user?.id && <span key="own" className="px-2 py-1 text-xs text-gray-500 whitespace-nowrap">Phiếu của bạn</span>,
                  r.status === "Chờ duyệt" && r.needsSpecialApproval && principalConfigured && !user?.isPrincipal && user?.isEquipment && r.userId !== user?.id && <span key="bgh" className="px-2 py-1 text-xs text-violet-700 font-medium whitespace-nowrap">Chờ BGH duyệt</span>,
                  r.status === "Đã duyệt" && user?.isEquipment && <button key="ready" onClick={() => handleStatusChange(r.id, "Sẵn sàng")} className={`${btn} bg-teal-700 hover:bg-teal-800 text-white`}>Chuẩn bị xong</button>,
                  r.status === "Sẵn sàng" && user?.isEquipment && <button key="handover" onClick={() => handleStatusChange(r.id, "Mượn")} className={`${btn} bg-blue-700 hover:bg-blue-800 text-white`}>Bàn giao</button>,
                  r.status === "Mượn" && user?.isEquipment && r.extensionRequest?.status === "Chờ duyệt" && r.userId !== user?.id && (
                    <button key="ext" onClick={async () => { try { await decideExtension(r.id, true); showToast("Đã duyệt gia hạn"); loadData() } catch (e) { setRecDlg({ kind: "error", title: "Không duyệt được gia hạn", msg: e instanceof Error ? e.message : "Lỗi" }) } }} className={`${btn} bg-indigo-700 hover:bg-indigo-800 text-white`}>Duyệt gia hạn</button>
                  ),
                  r.status === "Mượn" && user?.isEquipment && <button key="return" onClick={() => setReturning(r)} className={`${btn} bg-[#14264b] hover:bg-[#1d3566] text-white`}>Nhận trả</button>,
                ].filter(Boolean)
                const secondary = (canDelete(r) || (r.status === "Trả" && user?.isEquipment)) && (
                  <details className="group">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md px-2 text-xs font-semibold text-gray-600 hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-[#14264b] [&::-webkit-details-marker]:hidden">
                      <MoreHorizontal aria-hidden="true" className="h-4 w-4" /> Thêm
                    </summary>
                    <div className="mt-1 flex flex-wrap gap-1 rounded-md border border-gray-200 bg-gray-50 p-1">
                      {r.status === "Trả" && user?.isEquipment && <button type="button" onClick={() => setUndoRecord(r)} className="min-h-11 rounded px-3 text-xs font-semibold text-gray-700 hover:bg-gray-200">Hoàn tác</button>}
                      {canDelete(r) && <button type="button" onClick={() => handleDelete(r.id)} className="min-h-11 rounded px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50" aria-label="Xóa phiếu">Xóa</button>}
                    </div>
                  </details>
                )
                const detail = <button type="button" onClick={() => setDetails(r)} className="min-h-11 rounded-md px-2 text-xs font-semibold text-[#14264b] hover:bg-blue-50">Xem chi tiết</button>
                return (
                  <div className="flex flex-wrap items-start gap-1">
                    {primary}{detail}{secondary}
                  </div>
                )
              }
              const stalePendingCount = records.filter((r) => isOverduePending(r)).length
              const groupStale = filterStatus === "all" || filterStatus === "Chờ duyệt"
              const orderedRecords = groupStale ? [
                ...records.filter((r) => r.status === "Chờ duyệt" && !isOverduePending(r)),
                ...records.filter((r) => isOverduePending(r)),
                ...records.filter((r) => r.status !== "Chờ duyệt"),
              ] : records
              const shownRecords = orderedRecords.slice(0, recordLimit)
              const staleDecidableIds = shownRecords.filter((x) => isOverduePending(x) && canDecide(x)).map((x) => x.id)
              const firstStaleIdx = groupStale ? shownRecords.findIndex((r) => isOverduePending(r)) : -1
              return (
                <>
                  <div className="hidden xl:block overflow-y-auto overflow-x-hidden max-h-[70vh]">
                    <table className="w-full table-fixed text-sm">
                      <thead><tr className="bg-gray-50 border-b border-gray-100">
                        {[
                          { label: "Giáo viên", cls: "w-[18%]" },
                          { label: "Lớp · Môn", cls: "w-[15%]" },
                          { label: "Đồ dùng", cls: "w-[25%]" },
                          { label: "Ngày", cls: "w-[10%]" },
                          { label: "Trạng thái", cls: "w-[14%]" },
                          { label: "Thao tác", cls: "w-[18%]" },
                        ].map((h) => <th key={h.label} className={`sticky top-0 z-10 px-2.5 py-2.5 text-left text-sm font-semibold text-gray-600 bg-[#f5f7fa] whitespace-nowrap ${h.cls}`}>{h.label}</th>)}
                      </tr></thead>
                      <tbody className="divide-y divide-gray-50">
                        {shownRecords.map((r, idx) => {
                          const sub = SUBJECTS.find((s) => s.id === r.subjectId)
                          return (
                            <Fragment key={r.id}>
                              {idx === firstStaleIdx && (
                                <tr className="bg-amber-50/70">
                                  <td colSpan={6} className="px-4 py-3 text-xs font-bold text-amber-900">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span>Quá ngày, chưa duyệt ({stalePendingCount})</span>
                                      {staleDecidableIds.length > 0 && (
                                        <button type="button" onClick={() => { setRejectStaleErr(""); setRejectStaleIds(staleDecidableIds) }} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                                          Từ chối tất cả ({staleDecidableIds.length})
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                              <tr className={isOverdue(r) ? "bg-rose-50/50" : "hover:bg-gray-50/60"}>
                              <td className="px-2.5 py-2.5 font-medium text-gray-900 align-top break-words">{r.teacherName}{(r.code || r.roomName) && <div className="text-xs text-gray-500 font-normal">{[r.code, r.roomName].filter(Boolean).join(" · ")}</div>}{r.needsSpecialApproval && <div className="text-xs font-bold text-violet-700" title={r.specialReason}>{r.specialApproval ? "Đã duyệt đặc biệt" : "Cần duyệt đặc biệt"}</div>}{r.urgentReason && <div className="text-xs text-amber-800 font-normal truncate" title={r.urgentReason}>Gấp: {r.urgentReason}</div>}{r.approvedBy && <div className="text-xs text-gray-500 font-normal">Duyệt: {r.approvedBy}</div>}</td>
                              <td className="px-2.5 py-2.5 text-gray-700 align-top">
                                <div className="font-medium truncate" title={`${r.className}${r.period ? ` · ${r.period}` : ""}`}>{r.className}{r.period ? ` · ${r.period}` : ""}</div>
                                <span className="mt-1 inline-block max-w-full truncate px-2 py-0.5 rounded-full text-xs font-bold text-white" style={{ backgroundColor: badgeColor(sub?.color) }} title={r.subjectName}>{r.subjectName}</span>
                              </td>
                              <td className="px-2.5 py-2.5 text-gray-700 align-top">
                                <div className="line-clamp-2 break-words" title={r.equipment}>{r.equipment}</div>
                                {r.notes && <div className="text-xs text-gray-500 truncate" title={r.notes}>Ghi chú: {r.notes}</div>}
                              </td>
                              <td className="px-2.5 py-2.5 text-gray-600 align-top whitespace-nowrap text-xs tabular-nums">
                                <div>{r.borrowDate}</div>
                                {r.returnDate && r.returnDate !== r.borrowDate && <div className="text-gray-500">→ {r.returnDate}</div>}
                              </td>
                              <td className="px-2.5 py-2.5 align-top [&_span]:whitespace-normal"><StatusBadge r={r} small />
                                {r.extensionRequest?.status === "Chờ duyệt" && <div className="text-xs text-indigo-700 font-medium mt-1" title={r.extensionRequest.reason}>Xin gia hạn → {r.extensionRequest.newReturnDate}</div>}
                                {r.earlyReturn?.requestedAt && r.status === "Mượn" && <div className="text-xs text-emerald-700 font-medium mt-1" title={r.earlyReturn.note || ""}>GV báo trả sớm</div>}
                                {r.postUseFeedback && <div className="text-xs text-slate-600 mt-1" title={r.postUseFeedback.note || ""}>Đánh giá: {r.postUseFeedback.condition}</div>}
                                {r.returnReport && (r.returnReport.items.length > 0 || r.returnReport.lateDays > 0) && (
                                  <div className="text-xs text-rose-600 mt-1" title={r.returnReport.note || undefined}>
                                    {[r.returnReport.lateDays > 0 && `trễ ${r.returnReport.lateDays} ngày`, r.returnReport.items.some((x) => x.damaged) && `hỏng ${r.returnReport.items.reduce((a, x) => a + x.damaged, 0)}`, r.returnReport.items.some((x) => x.lost) && `mất ${r.returnReport.items.reduce((a, x) => a + x.lost, 0)}`].filter(Boolean).join(" · ")}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2.5 align-top">
                                {renderActions(r, true)}
                              </td>
                            </tr>
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="xl:hidden p-3 space-y-3">
                    {shownRecords.map((r, idx) => (
                      <Fragment key={r.id}>
                        {idx === firstStaleIdx && (
                          <div className="rounded-lg bg-amber-50/70 px-3 py-1.5 text-xs font-bold text-amber-900 flex flex-wrap items-center gap-2">
                            <span>Quá ngày, chưa duyệt ({stalePendingCount})</span>
                            {staleDecidableIds.length > 0 && (
                              <button type="button" onClick={() => { setRejectStaleErr(""); setRejectStaleIds(staleDecidableIds) }} className="px-2 py-0.5 rounded bg-rose-600 text-white text-xs font-semibold">
                                Từ chối tất cả ({staleDecidableIds.length})
                              </button>
                            )}
                          </div>
                        )}
                        <div className={`rounded-md border border-[#dce3ec] p-3 space-y-1.5 ${isOverdue(r) ? "bg-rose-50/50" : "bg-white"}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0"><div className="font-bold text-gray-900 text-base">{r.teacherName}</div>{r.code && <div className="text-xs text-gray-600">Phiếu {r.code}</div>}</div>
                          <StatusBadge r={r} small />
                        </div>
                        <div className="text-xs text-gray-600">{[r.className, r.subjectName].filter(Boolean).join(" · ")}</div>
                        <div className="text-xs text-gray-500">Mượn: {r.borrowDate}{r.period ? ` · ${r.period}` : ""} · Trả: {r.returnDate}</div>
                        <div className="text-sm font-medium text-gray-800 break-words">{r.equipment}{r.notes && <span className="block text-xs text-gray-500">Ghi chú: {r.notes}</span>}</div>
                        <div className="border-t border-gray-100 pt-2">{renderActions(r)}</div>
                      </div>
                      </Fragment>
                    ))}
                  </div>
                  {records.length > recordLimit && (
                    <div className="p-3 border-t border-gray-100 text-center">
                      <button onClick={() => setRecordLimit((n) => n + 20)} className="px-4 py-2 rounded-md border border-[#dce3ec] bg-white hover:bg-gray-50 text-xs font-semibold text-[#14264b]">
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
        {tab === "purchases" && <PurchasesTab subjects={SUBJECTS} proposal={draftPurchaseProposal} onClearProposal={() => setDraftPurchaseProposal(null)} focusPurchaseId={focusPurchaseId} onClearFocus={() => setFocusPurchaseId(null)} />}
        {tab === "points" && <PointsTab />}
        {tab === "audit" && <AuditTab subjects={SUBJECTS} />}
        {tab === "maintenance" && <MaintenanceTab subjects={SUBJECTS} runningOnly={initialFilter === "running"} />}
        {tab === "reports" && <ReportsTab key={initialFilter} initialFilter={initialFilter} />}
        {tab === "year-end" && <YearEndReportTab />}
        {details && <BorrowDetails record={details} onClose={() => setDetails(null)} />}
        {returning && <ReturnDialog record={returning} subjects={SUBJECTS} onClose={() => setReturning(null)} onDone={(failed) => { setReturning(null); showToast(failed ? "Đã nhận trả thiết bị, nhưng chưa gửi được đầy đủ thông báo." : "Đã xác nhận trả thiết bị"); loadData(); loadNotifs() }} />}
        {handover && <HandoverDialog record={handover.record} inventory={handover.inventory} subjects={SUBJECTS} onClose={() => setHandover(null)} onDone={() => { setHandover(null); showToast("Đã bàn giao thiết bị"); loadData(); loadNotifs() }} />}

        {tab === "notifications" && (() => {
          const filteredNotifs = notifs.filter(n => notifCategory === "all" || n.category === notifCategory)
          return (
          <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <p className="text-sm text-gray-600">{filteredNotifs.length} thông báo</p>
              {unreadCount > 0 && <button onClick={async () => { try { await markAllNotificationsRead(); loadNotifs() } catch { showToast("Không thể đánh dấu đã đọc. Vui lòng thử lại.") } }} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Đọc hết</button>}
            </div>
            <div className="px-4 py-3 border-b border-gray-100">
              <label className="text-sm text-gray-600">Chức năng
                <select value={notifCategory} onChange={e => setNotifCategory(e.target.value as NotificationCategory | "all")} className="ml-2 rounded border border-gray-300 px-2 py-1">
                  <option value="all">Tất cả</option>
                  {Object.entries(NOTIFICATION_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
            </div>
            {filteredNotifs.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <svg aria-hidden="true" className="w-10 h-10 mx-auto mb-3 text-gray-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" /></svg>
                <p className="text-sm">{notifCategory !== "all" ? "Không có thông báo nào thuộc mục này." : "Chưa có thông báo nào."}</p>
                {notifCategory !== "all" && (
                  <button type="button" onClick={() => setNotifCategory("all")} className="mt-2 min-h-11 text-sm font-semibold text-[#14264b] underline">
                    Xem tất cả thông báo
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-gray-50">
                {filteredNotifs.map((n) => (
                  <div key={n.id} className={`px-5 py-4 flex items-start gap-3 ${n.read ? "" : "bg-blue-50/40"}`}>
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs ${n.type === "borrow" ? "bg-blue-100 text-blue-600" : n.type === "return" ? "bg-green-100 text-green-600" : "bg-gray-100 text-gray-600"}`}>
                      {n.type === "borrow" ? "📥" : n.type === "return" ? "📤" : "ℹ️"}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-gray-500">{NOTIFICATION_CATEGORIES[n.category || "system"]}</p>
                      <h4 className={`text-sm ${n.read ? "text-gray-700" : "font-bold text-gray-900"}`}>{n.title}</h4>
                      <p className="text-xs text-gray-500 mt-0.5">{n.message}</p>
                      <p className="text-xs text-gray-500 mt-1">{new Date(n.createdAt).toLocaleString("vi-VN")}</p>
                    </div>
                    {!n.read && <button onClick={async () => { try { await markNotificationRead(n.id); loadNotifs() } catch { showToast("Không thể đánh dấu đã đọc. Vui lòng thử lại.") } }} className="text-xs text-blue-500 font-bold">OK</button>}
                  </div>
                ))}
              </div>
            )}
          </div>
          )
        })()}
        </section>
        </div>
      </div>
      <ConfirmDialog state={undoRecord ? {
        title: "Hoàn tác xác nhận trả?",
        danger: true,
        message: `Phiếu ${undoRecord.code || undoRecord.id} của ${undoRecord.teacherName} sẽ chuyển từ Đã trả về Đang mượn. Kiểm tra lại tình trạng thiết bị trước khi tiếp tục.`,
        confirmText: "Xác nhận hoàn tác",
        onConfirm: async () => {
          const result = await updateRecordStatus(undoRecord.id, "Mượn")
          showToast(result.notificationFailed ? "Đã hoàn tác, nhưng chưa gửi được đầy đủ thông báo." : "Đã hoàn tác xác nhận trả")
          loadData(); loadNotifs()
        },
      } : null} onClose={() => setUndoRecord(null)} />
      {recDlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="rec-dlg-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !recBusy) setRecDlg(null) }} onClick={(e) => { if (e.target === e.currentTarget && !recBusy) setRecDlg(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="rec-dlg-title" className="text-base font-bold text-gray-900">{recDlg.title}</h3>
            {recDlg.msg && <p className={`text-sm whitespace-pre-line ${recDlg.kind === "error" ? "text-rose-600 font-medium" : "text-gray-600"}`}>{recDlg.msg}</p>}
            {recDlg.label && (
              <div>
                <label htmlFor="rec-dlg-note" className="block text-xs font-medium text-gray-700 mb-1">{recDlg.label}</label>
                <input id="rec-dlg-note" className="w-full border border-[#dce3ec] rounded-md px-4 py-3 text-sm" value={recNote} onChange={(e) => setRecNote(e.target.value)} />
              </div>
            )}
            {recErr && <div className="text-xs text-rose-600 font-medium">{recErr}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={recBusy} onClick={() => setRecDlg(null)} className="px-3.5 py-2 rounded-md border border-[#dce3ec] text-sm font-medium hover:bg-gray-50">{recDlg.kind === "error" || recDlg.kind === "info" ? "Đóng" : "Hủy"}</button>
              {recDlg.kind !== "error" && recDlg.kind !== "info" && (
                <button
                  type="button"
                  disabled={recBusy || (recDlg.requireNote && !recNote.trim())}
                  onClick={async () => {
                    if (!recDlg.id) return
                    setRecBusy(true); setRecErr("")
                    try {
                      if (recDlg.kind === "delete") {
                        const { notificationFailed } = await deleteRecord(recDlg.id)
                        showToast(notificationFailed ? "Đã xóa phiếu, nhưng chưa gửi được thông báo." : "Đã xóa phiếu mượn")
                      }
                      else if (recDlg.kind === "reject") { await updateRecordStatus(recDlg.id, "Từ chối", recNote.trim()); showToast("Đã từ chối phiếu mượn") }
                      else { await updateRecordStatus(recDlg.id, "Đã duyệt", undefined, recNote.trim()); showToast("Đã duyệt phiếu mượn") }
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
              <input id="reject-stale-reason" className="w-full border border-[#dce3ec] rounded-md px-4 py-3 text-sm" value={rejectStaleReason} onChange={(e) => setRejectStaleReason(e.target.value)} />
            </div>
            {rejectStaleErr && <div className="text-xs text-rose-600 font-medium">{rejectStaleErr}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={rejectStaleBusy} onClick={() => setRejectStaleIds(null)} className="px-3.5 py-2 rounded-md border border-[#dce3ec] text-sm font-medium hover:bg-gray-50">Hủy</button>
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

// PHIẾU CỦA TÔI (giáo viên)
function normalizeMyStatus(raw?: string): string {
  const s = (raw || "").trim()
  if (!s || s === "all" || s === "Tất cả") return ""
  if (s === "cho-duyet" || s === "Chờ duyệt") return "Chờ duyệt"
  if (s === "dang-muon" || s === "Đang mượn" || s === "Mượn") return "Mượn"
  if (s === "da-tra" || s === "Đã trả" || s === "Trả") return "Trả"
  return s
}

function MyRecordsPage({ setPage, onEdit, refreshKey, initialStatus = "" }: { refreshKey: number; setPage: (p: Page) => void; onEdit?: (r: BorrowRecord) => void; initialStatus?: string }) {
  const { user, login } = useAuth()
  const [records, setRecords] = useState<BorrowRecord[] | null>(null)
  const [error, setError] = useState("")
  const [statusFilter, setStatusFilter] = useState(() => normalizeMyStatus(initialStatus))
  useEffect(() => { setStatusFilter(normalizeMyStatus(initialStatus)) }, [initialStatus])
  const pickStatus = (next: string) => {
    setStatusFilter(next)
    setPage(next ? `mine?status=${next}` : "mine")
  }

  const load = useCallback(() => {
    if (!user) return
    fetchMyRecords().then((items) => { setRecords(items); setError("") }).catch((e) => setError(e.message))
  }, [user])
  useEffect(() => { load() }, [load, refreshKey])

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
      onConfirm: async () => {
        const { notificationFailed } = await deleteRecord(r.id)
        showToast(notificationFailed ? cancelNotificationWarning : "Đã hủy phiếu")
        load()
      },
    })
  }

  const list = records || []
  const overdue = list.filter(isOverdue)
  const filteredList = list.filter((r) => matchesPersonalStatus(r, statusFilter))

  return (
    <main className="pt-20 lg:pt-8 pb-24 px-4 lg:px-8">
      <ConfirmDialog state={cancelDlg} onClose={() => setCancelDlg(null)} />
      <div className="max-w-5xl mx-auto">
        <div className="ui-card mb-6 px-5 sm:px-6 py-4 sm:py-5">
          <h1 className="ui-title text-2xl sm:text-[28px]">Phiếu của tôi</h1>
          <p className="text-gray-500 text-sm mt-1">Theo dõi các yêu cầu mượn thiết bị bạn đã gửi.</p>
        </div>
        <MyPointsCard />
        {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded-md px-4 py-3 text-sm mb-4">{error}</div>}
        {overdue.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-md px-4 py-3 text-sm mb-4">
            Bạn có <strong>{overdue.length}</strong> phiếu đã quá ngày trả. Vui lòng mang thiết bị trả phòng thiết bị sớm.
          </div>
        )}
        {records !== null && list.length > 0 && (
          <div role="tablist" aria-label="Lọc phiếu của tôi" className="mb-4 flex flex-wrap items-center gap-1.5">
            {[
              { key: "", label: "Tất cả", count: list.length },
              { key: "Chờ duyệt", label: "Chờ duyệt", count: list.filter((r) => r.status === "Chờ duyệt").length },
              { key: "Mượn", label: "Đang mượn", count: list.filter((r) => r.status === "Mượn").length },
              { key: "due_soon", label: "Sắp đến hạn", count: list.filter((r) => matchesPersonalStatus(r, "due_soon")).length },
              { key: "Trả", label: "Đã trả", count: list.filter((r) => r.status === "Trả").length },
              ...(statusFilter === "returned_month" ? [{ key: "returned_month", label: "Đã trả tháng này", count: filteredList.length }] : []),
            ].map((t) => {
              const active = statusFilter === t.key
              return (
                <button key={t.key || "all"} type="button" role="tab" aria-selected={active}
                  onClick={() => pickStatus(t.key)}
                  className={`min-h-10 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors ${active ? "bg-[#14264b] text-white shadow-sm" : "bg-white text-gray-700 hover:bg-[#e8eef4] border border-[#dce3ec]"}`}>
                  {t.label} <span className={`ml-1 tabular-nums ${active ? "text-white/80" : "text-gray-500"}`}>({t.count})</span>
                </button>
              )
            })}
          </div>
        )}
        {records === null ? (
          <p className="text-sm text-gray-500">Đang tải...</p>
        ) : list.length === 0 ? (
          <div className="bg-white rounded-lg border border-gray-100">
            <EmptyState title="Chưa có phiếu mượn nào" hint="Chọn thiết bị và tiết dạy để gửi yêu cầu mượn." action={<button onClick={() => setPage("muon")} className="px-4 py-2 rounded-md bg-[#14264b] text-white text-sm font-semibold hover:bg-[#1d3566]">Đăng ký mượn</button>} />
          </div>
        ) : filteredList.length === 0 ? (
          <div className="bg-white rounded-lg border border-gray-100 px-6 py-10 text-center">
            <p className="text-sm text-gray-600">Không có phiếu nào ở trạng thái “{STATUS_LABEL[statusFilter] || statusFilter}”.</p>
            <button type="button" onClick={() => pickStatus("")} className="mt-3 px-4 py-2 rounded-md border border-[#dce3ec] text-sm font-semibold text-[#14264b] hover:bg-gray-50">
              Xem tất cả phiếu
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredList.map((r) => {
              const sub = SUBJECTS.find((s) => s.id === r.subjectId)
              return (
                <div key={r.id} className={`ui-card border p-4 sm:p-5 ${isOverdue(r) ? "border-rose-200" : "border-[#dce3ec]"}`}>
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
                    {(() => {
                      const tags = Array.from(new Set([
                        ...(r.items || []).flatMap((it) => it.assetIds || []),
                        ...(r.returnReport?.items || []).flatMap((it) => it.assetIds || []),
                      ]))
                      return tags.length > 0 ? <span className="font-mono text-xs text-[#14264b]">Tem: {tags.join(", ")}</span> : null
                    })()}
                  </div>
                  {r.status === "Từ chối" && r.adminNote && <p className="mt-2 text-sm text-red-700">Lý do từ chối: {r.adminNote}</p>}
                  {r.returnReport && (() => {
                    const rr = r.returnReport
                    const parts = [
                      rr.lateDays > 0 && `trễ ${rr.lateDays} ngày`,
                      ...rr.items.map((x) => [
                        x.damaged && `hỏng ${x.damaged} ${x.name}`,
                        x.lost && `báo mất ${x.lost} ${x.name} (${x.lostStatus || "đã ghi mất"})`,
                        x.missingAccessories?.length && `thiếu phụ kiện ${x.name}: ${x.missingAccessories.map((m) => `${m.name} ×${m.quantity}`).join(", ")}`,
                      ].filter(Boolean).join(", ")),
                    ].filter(Boolean)
                    if (!parts.length && rr.pointsDeducted >= 0 && !rr.compensation) return null
                    return (
                      <p className="mt-2 text-sm text-rose-700">
                        Biên bản trả ngày {rr.returnedOn}: {parts.join("; ")}
                        {rr.pointsDeducted < 0 && ` · trừ ${-rr.pointsDeducted} điểm`}
                        {rr.compensation > 0 && ` · bồi thường ${rr.compensation.toLocaleString("vi-VN")} đ`}
                      </p>
                    )
                  })()}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <TeacherRecordActions r={r} onEdit={onEdit} onCancel={cancel} onChanged={(m) => { showToast(m); load() }} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <MyProposals subjects={SUBJECTS} />
        {user?.authType === "password" && <ChangePassword />}
      </div>
    </main>
  )
}

// MAIN APP
const PAGES = new Set<string>(["home", "noiquy", "admin", "mine", "dang-nhap", "cho-duyet", "bgh", "to-truong", "bao-mat", "ho-so", "muon", "mon-hoc", "thong-tin", "nv-thiet-bi", "quan-tri", ...SUBJECTS.map((s) => s.id)])
function readHash(): Page {
  const h = decodeURIComponent(window.location.hash.replace(/^#\/?/, ""))
  if (/^admin\/[a-z-]+(?:\?filter=[^&]+)?$/.test(h)) return h // các mục trong trang quản trị (có thể kèm ?filter=...)
  if (/^mine(?:\?status=[^&]+)?$/.test(h)) return h // phiếu của tôi (có thể kèm ?status=...)
  if (/^thiet-bi\/[\w.-]+(?:\/(?:LD-[A-F0-9]{12}|LO-[A-Z0-9-]+))?$/i.test(h)) return h // trang chi tiết thiết bị (mở từ mã QR)
  return PAGES.has(h) ? h : "home"
}

const RoomsTab = lazy(() => import("./School").then(m => ({ default: m.RoomsTab })))
const ProposalsTab = lazy(() => import("./School").then(m => ({ default: m.ProposalsTab })))
const MyProposals = lazy(() => import("./School").then(m => ({ default: m.MyProposals })))
const SystemTab = lazy(() => import("./Ops").then(m => ({ default: m.SystemTab })))
const LoginLogTab = lazy(() => import("./Ops").then(m => ({ default: m.LoginLogTab })))
const CsdlExportTab = lazy(() => import("./Ops").then(m => ({ default: m.CsdlExportTab })))
const EquipmentStaffPage = lazy(() => import("./StaffPages").then(m => ({ default: m.EquipmentStaffPage })))
const SysadminPage = lazy(() => import("./StaffPages").then(m => ({ default: m.SysadminPage })))

export default function AppContent() {
  const { user, login, offline } = useAuth()
  // Trang hiện tại lưu trên URL (#vat-li, #admin...) để tải lại trang không bị mất,
  // nút Back của trình duyệt hoạt động và có thể gửi link cho người khác.
  const [page, setPageState] = useState<Page>(readHash)
  const currentPage = useRef(page)
  useEffect(() => {
    const onHash = () => {
      const next = readHash()
      const changedPage = currentPage.current.split("?")[0] !== next.split("?")[0]
      currentPage.current = next
      const update = () => { flushSync(() => setPageState(next)); window.scrollTo(0, 0) }
      if (changedPage && document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        document.startViewTransition(update)
      } else {
        update()
      }
    }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])
  const setPage = useCallback((p: Page) => {
    if (p === readHash()) { window.scrollTo(0, 0); return }
    window.location.hash = p === "home" ? "" : p
  }, [])
  useEffect(() => {
    const name = page === "home" ? "" : page === "muon" ? "Đăng ký mượn" : page === "thong-tin" || page === "noiquy" ? "Thông tin thêm" : page.startsWith("admin") ? "Quản trị" : page === "mine" || page.startsWith("mine?") ? "Phiếu của tôi" : page.startsWith("thiet-bi/") ? "Thiết bị" : SUBJECTS.find((s) => s.id === page)?.name
    document.title = (name ? `${name} – ` : "") + "Quản lý thiết bị THCS Lê Độ"
  }, [page])
  const [refreshKey, setRefreshKey] = useState(0)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => { try { return localStorage.getItem("sidebar-collapsed") === "1" } catch { return false } })
  const toggleSidebar = useCallback(() => setSidebarCollapsed((c) => { const next = !c; try { localStorage.setItem("sidebar-collapsed", next ? "1" : "0") } catch { /* bỏ qua */ }; return next }), [])
  // Mở phiếu đăng ký mượn: theo ngày chọn, nhân bản phiếu cũ, chỉnh sửa phiếu chờ duyệt, hoặc theo môn
  const [borrowPreset, setBorrowPreset] = useState<{ date?: string; clone?: BorrowRecord; edit?: BorrowRecord; subjectId?: string; draft?: BorrowDraft; key?: number } | null>(null)
  const openBorrow = useCallback((o: { date?: string; clone?: BorrowRecord; edit?: BorrowRecord; subjectId?: string; draft?: BorrowDraft }) => { setBorrowPreset({ ...o, key: Date.now() }); setPage("muon") }, [setPage])

  // Trợ lý AI, đăng ký nhanh, trang thiết bị: đều mở chung một phiếu đăng ký
  const fillFormFromChat = useCallback((draft: BorrowDraft) => { setBorrowPreset({ draft, key: Date.now() }); setPage("muon") }, [setPage])

  if (!user) return null

  const currentSubjectId = SUBJECTS.find((s) => s.id === page)?.id
  const canBorrowPersonally = user.roles?.length ? user.roles.some((role) => role !== "sysadmin") : !user.isSysadmin

  return (
    <div data-sidebar-collapsed={sidebarCollapsed ? "true" : "false"} className={`min-h-screen bg-[#f5f7fa] font-sans workspace ${sidebarCollapsed ? "pt-14" : "lg:pl-72"}`}>
      <Sidebar page={page} setPage={setPage} collapsed={sidebarCollapsed} onToggleCollapse={toggleSidebar} />
      {offline && (
        <div role="alert" className={`fixed top-14 inset-x-0 z-30 bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 ${sidebarCollapsed ? "" : "lg:top-0 lg:left-72"}`}>
          <span>Chưa kết nối được máy chủ (có thể đang khởi động hoặc cơ sở dữ liệu đang tạm dừng).</span>
          <button onClick={() => window.location.reload()} className="font-semibold underline">Tải lại</button>
        </div>
      )}
      <Suspense fallback={<main className="px-6 pt-24" role="status">Đang tải trang…</main>}>
      {page === "dang-nhap" && (canBorrowPersonally ? <TeacherHome refreshKey={refreshKey} go={setPage} onBorrow={openBorrow} onDraft={fillFormFromChat} /> : <SysadminPage go={setPage} />)}
      {page === "bao-mat" && <PrivacyPage />}
      {page === "ho-so" && <ProfilePage go={setPage} />}
      {page === "cho-duyet" && <PendingPage />}
      {page === "bgh" && (user?.isPrincipal ? <PrincipalPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho Ban giám hiệu.</main>)}
      {page === "nv-thiet-bi" && (user?.isEquipment ? <EquipmentStaffPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho nhân viên thiết bị.</main>)}
      {page === "quan-tri" && (user?.isSysadmin ? <SysadminPage go={setPage} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho quản trị hệ thống.</main>)}
      {page === "to-truong" && (user?.isHead ? <HeadPage WeekGrid={WeekGrid} /> : <main className="pt-24 px-6 text-sm text-gray-500">Trang dành cho tổ trưởng chuyên môn.</main>)}
      {page === "home" && (canBorrowPersonally ? <TeacherHome refreshKey={refreshKey} go={setPage} onBorrow={openBorrow} onDraft={fillFormFromChat} /> : <SysadminPage go={setPage} />)}
      {page === "muon" && (canBorrowPersonally ? <BorrowPage key={borrowPreset?.key || 0} go={setPage} preset={borrowPreset} onDone={() => { setBorrowPreset(null); setPage("home") }} /> : <main className="pt-24 px-6 text-sm text-gray-500">Tài khoản quản trị hệ thống thuần không đăng ký mượn thiết bị.</main>)}
      {page === "mon-hoc" && <SubjectsPage go={setPage} />}
      {(page === "thong-tin" || page === "noiquy") && <InfoPage go={setPage} equipmentRules={<NoiQuyContent />} pointsRules={user ? <PointsRulesText /> : undefined} />}
      {page.startsWith("admin") && (() => {
        const [pathPart, qs] = page.split("?")
        const sec = pathPart.split("/")[1]
        const initFilter = qs ? new URLSearchParams(qs).get("filter") || "" : ""
        return <AdminPage section={sec} initialFilter={initFilter} go={(next) => setPage(`admin/${next}`)} />
      })()}
      {(page === "mine" || page.startsWith("mine?")) && (() => {
        const qs = page.split("?")[1]
        const initStatus = qs ? new URLSearchParams(qs).get("status") || "" : ""
        return <MyRecordsPage refreshKey={refreshKey} setPage={setPage} initialStatus={initStatus} onEdit={(r) => openBorrow({ edit: r })} />
      })()}
      {page.startsWith("thiet-bi/") && (() => {
        const [, eqId, subCode] = page.split("/")
        const isLot = !!subCode && /^LO-/i.test(subCode)
        return <EquipmentPage key={page} id={eqId} asset={isLot ? undefined : subCode} lot={isLot ? subCode.toUpperCase() : undefined} isAdmin={!!user?.isAdmin} loggedIn={!!user} login={login} onBorrow={fillFormFromChat} goHome={() => setPage("home")} />
      })()}
      {SUBJECTS.some((s) => s.id === page) && (
        <SubjectPage
          key={page}
          subjectId={page}
          setPage={setPage}
          refreshKey={refreshKey}
          onBorrow={(sid) => openBorrow({ subjectId: sid })}
        />
      )}
      </Suspense>
      <ConsentGate />
      <ToastHost />
      <ChatWidget
        key={user?.id || "anon"}
        subjectId={currentSubjectId}
        collapsed={sidebarCollapsed}
        onFillForm={fillFormFromChat}
        onRecordCreated={() => setRefreshKey((k) => k + 1)}
      />
    </div>
  )
}
