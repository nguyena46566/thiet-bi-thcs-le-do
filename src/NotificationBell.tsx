// Chuông thông báo ở góc trên bên phải màn hình; bấm vào mở bảng thông báo trượt từ bên phải.
// - Nhân viên thiết bị, Ban giám hiệu (có quyền đọc thông báo hệ thống): thông báo của máy chủ.
// - Người dùng khác (giáo viên, tổ trưởng, thủ thư, quản trị): thông báo về phiếu, báo hỏng của chính mình,
//   tính từ dữ liệu của họ; "đã đọc" lưu trên máy (localStorage) theo từng tài khoản.
import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Bell, X } from "lucide-react"
import { fetchNotifications, NOTIFICATION_CATEGORIES, type NotificationCategory, markNotificationRead, markAllNotificationsRead, fetchMyRecords, fetchMyIssues, type Notification, type BorrowRecord } from "@/api"
import { useAuth } from "./AuthContext"
import { showToast } from "./Toast"

type Tone = "info" | "ok" | "warn" | "bad"
interface Item { category?: NotificationCategory; id: string; title: string; message: string; at: string; read: boolean; go?: string; tone: Tone; serverId?: string }

const TONE_DOT: Record<Tone, string> = { info: "bg-blue-600", ok: "bg-green-700", warn: "bg-amber-600", bad: "bg-red-700" }
const DAY = 864e5
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (m < 1) return "vừa xong"
  if (m < 60) return `${m} phút trước`
  const h = Math.round(m / 60); if (h < 24) return `${h} giờ trước`
  const d = Math.round(h / 24); if (d < 30) return `${d} ngày trước`
  return new Date(iso).toLocaleDateString("vi-VN")
}
const vnToIso = (s: string, endOfDay = false) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || ""); return m ? new Date(+m[3], +m[2] - 1, +m[1], endOfDay ? 23 : 0, endOfDay ? 59 : 0).toISOString() : "" }
const readLocalIds = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]")
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Thông báo của máy chủ → mục hiển thị, kèm trang cần mở */
function fromServer(n: Notification, u: { isPrincipal?: boolean; isSysadmin?: boolean; isEquipment?: boolean; isHead?: boolean }): Item {
  const t = n.title || ""
  const category = n.category || "system"
  const principal = u.isPrincipal && !u.isEquipment
  const routes: Record<NotificationCategory, string | undefined> = {
    borrow: principal ? "bgh" : "admin/muon-tra",
    chemical: "admin/hoa-chat", incident: "admin/bao-tri", maintenance: "admin/bao-tri",
    loss: principal ? "bgh" : "admin/xac-nhan-mat",
    disposal: principal ? "bgh" : "admin/ghi-giam",
    procurement: principal ? "bgh" : u.isEquipment ? "admin/de-xuat" : u.isHead ? "to-truong" : "mine",
    audit: principal ? "bgh" : "admin/kiem-ke",
    accounts: u.isSysadmin ? "admin/nguoi-dung" : undefined,
    privacy: u.isSysadmin ? "admin/du-lieu-ca-nhan" : undefined, system: undefined,
  }
  const go = routes[category]
  const tone: Tone = n.type === "overdue" ? "bad" : n.type === "return" ? "ok" : n.type === "borrow" ? "info" : "warn"
  return { category, id: n.id, serverId: n.id, title: t, message: n.message, at: n.createdAt, read: n.read, go, tone }
}

/** Thông báo của chính người dùng, suy ra từ phiếu mượn và báo hỏng của họ trong 3 tuần gần đây */
function ownFeed(records: BorrowRecord[], issues: { id: string; name: string; status: string; resolvedAt?: string; resolution?: string }[], seen: number): Item[] {
  const since = Date.now() - 21 * DAY, out: Item[] = []
  const recent = (iso?: string) => !!iso && new Date(iso).getTime() >= since
  for (const r of records) {
    const code = r.code ? `Phiếu ${r.code}` : "Phiếu mượn"
    const approvedAt = r.approvedAt || (r.status === "Đã duyệt" ? r.updatedAt : undefined)
    if ((r.status === "Đã duyệt" || r.status === "Sẵn sàng" || r.status === "Mượn") && recent(approvedAt)) {
      out.push({ id: `ok-${r.id}`, title: `${code} đã được duyệt`, message: `${r.equipment} · ${r.borrowDate}`, at: approvedAt!, read: false, go: "home", tone: "ok" })
    }
    const readyAt = r.readyAt || (r.status === "Sẵn sàng" ? r.updatedAt : undefined)
    if ((r.status === "Sẵn sàng" || r.status === "Mượn") && recent(readyAt)) {
      out.push({ id: `ready-${r.id}`, title: `${code} đã sẵn sàng nhận`, message: `${r.equipment} · ${r.borrowDate}. Thầy/cô có thể nhận thiết bị hoặc xác nhận đã nhận.`, at: readyAt!, read: false, go: "home", tone: "ok" })
    }
    if (r.status === "Mượn" && recent(r.handedOverAt)) {
      out.push({ id: `handover-${r.id}`, title: `${code} đã bàn giao`, message: `${r.equipment} · ${r.borrowDate}`, at: r.handedOverAt!, read: false, go: "home", tone: "info" })
    }
    if (r.status === "Từ chối" && recent(r.updatedAt)) out.push({ id: `no-${r.id}`, title: `${code} bị từ chối`, message: r.adminNote ? `Lý do: ${r.adminNote}` : r.equipment, at: r.updatedAt!, read: false, go: "mine", tone: "bad" })
    const due = vnToIso(r.returnDate, true)
    if (r.status === "Mượn" && due && new Date(due).getTime() < Date.now()) out.push({ id: `late-${r.id}`, title: `${code} đã quá hạn trả`, message: `Hạn trả ${r.returnDate} · ${r.equipment}. Thầy/cô mang trả phòng thiết bị.`, at: due, read: false, go: "home", tone: "bad" })
    if (r.status === "Trả" && recent(r.returnedAt)) out.push({ id: `ret-${r.id}`, title: `${code} đã nhận trả`, message: r.equipment, at: r.returnedAt!, read: false, go: "mine", tone: "info" })
  }
  for (const i of issues) if (i.status !== "Chờ xử lý" && recent(i.resolvedAt)) out.push({ id: `iss-${i.id}`, title: `Báo hỏng ${i.name}: ${i.status.toLowerCase()}`, message: i.resolution || "", at: i.resolvedAt!, read: false, tone: i.status === "Đã xác nhận" ? "ok" : "info" })
  return out.map((x) => ({ ...x, category: x.id.startsWith("iss-") ? "incident" as const : "borrow" as const, read: new Date(x.at).getTime() <= seen })).sort((a, b) => b.at.localeCompare(a.at))
}

export function NotificationBell({ go, inline = false }: { go: (p: string) => void; inline?: boolean; collapsed?: boolean }) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Item[] | null>(null)
  const [unread, setUnread] = useState(0)
  const panel = useRef<HTMLDivElement>(null)
  const server = !!user
  const [category, setCategory] = useState<NotificationCategory | "all">("all")
  const seenKey = user ? `notif-seen-${user.id}` : ""
  const seen = () => Number(localStorage.getItem(seenKey) || 0)

  const load = useCallback(async () => {
    if (!user) return
    try {
      const list = await fetchNotifications({ limit: 200 }).catch(() => [])
      const mapped = list.map((n) => fromServer(n, user))
      if (!user.isAdmin) {
        const [recs, iss] = await Promise.all([fetchMyRecords().catch(() => []), fetchMyIssues().catch(() => [])])
        const readIds = readLocalIds(seenKey + "-ids")
        mapped.push(...ownFeed(recs, iss, seen()).map(x => ({ ...x, read: x.read || readIds.includes(x.id) })))
      }
      mapped.sort((a, b) => b.at.localeCompare(a.at))
      setItems(mapped); setUnread(mapped.filter(x => !x.read).length)
    } catch { setItems([]) }
  }, [user, server]) // eslint-disable-line react-hooks/exhaustive-deps

  // Số chưa đọc: làm mới định kỳ và khi chỗ khác báo có thay đổi
  useEffect(() => {
    if (!user) return
    const tick = () => { if (document.visibilityState !== "visible") return; load() }
    load(); const t = setInterval(tick, server ? 30000 : 60000)
    window.addEventListener("notifs-changed", load); document.addEventListener("visibilitychange", tick)
    return () => { clearInterval(t); window.removeEventListener("notifs-changed", load); document.removeEventListener("visibilitychange", tick) }
  }, [user, server, load])
  useEffect(() => { if (open) { load(); setTimeout(() => panel.current?.focus(), 0) } }, [open, load])
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k) }, [open])

  if (!user) return null
  const changed = () => window.dispatchEvent(new Event("notifs-changed"))
  const markAll = async () => {
    try { if (server) await markAllNotificationsRead() }
    catch { showToast("Không thể đánh dấu đã đọc. Vui lòng thử lại."); return }
    localStorage.setItem(seenKey, String(Date.now()))
    if (server) changed()
    setItems((l) => (l || []).map((x) => ({ ...x, read: true }))); setUnread(0)
  }
  const openItem = async (x: Item) => {
    if (!x.read) {
      if (server && x.serverId) {
        try { await markNotificationRead(x.serverId) }
        catch { showToast("Không thể đánh dấu đã đọc. Vui lòng thử lại."); return }
        changed()
      }
      else {
        const ids = readLocalIds(seenKey + "-ids")
        localStorage.setItem(seenKey + "-ids", JSON.stringify([...new Set([...ids, x.id])]))
      }
      setItems((l) => (l || []).map((y) => (y.id === x.id ? { ...y, read: true } : y))); setUnread((n) => Math.max(0, n - 1))
    }
    if (x.go) { setOpen(false); go(x.go) }
  }
  const label = unread > 0 ? `Thông báo, ${unread} chưa đọc` : "Thông báo"

  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={label} title={label} aria-haspopup="dialog"
        className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#14264b] hover:bg-slate-100 ${inline ? "" : "fixed z-[45] top-1.5 right-[3.75rem]"}`}>
        <Bell aria-hidden="true" className="w-5 h-5" strokeWidth={1.9} />
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-xs font-bold leading-[18px] text-center">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[70]">
          <div className="absolute inset-0 bg-slate-900/25" onClick={() => setOpen(false)} aria-hidden="true" />
          <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Thông báo"
            className="absolute inset-y-0 right-0 w-full sm:w-[420px] bg-white shadow-2xl flex flex-col outline-none notif-panel">
            <div className="px-5 pt-5 pb-3 border-b border-gray-100 flex items-center justify-between gap-2" style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top))" }}>
              <div><h2 className="text-lg font-bold text-gray-900">Thông báo</h2><p className="text-xs text-gray-500">{unread > 0 ? `${unread} chưa đọc` : "Đã đọc hết"}</p></div>
              <div className="flex items-center gap-1">
                {unread > 0 && <button onClick={markAll} className="px-3.5 py-2.5 rounded-lg text-xs font-semibold text-[#14264b] hover:bg-gray-100">Đánh dấu đã đọc tất cả</button>}
                <button onClick={() => setOpen(false)} aria-label="Đóng thông báo" className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100"><X aria-hidden="true" className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="px-5 py-3 border-b border-gray-100">
              <label className="flex flex-col gap-1 text-sm font-medium text-gray-600">Chức năng
                <select value={category} onChange={e => setCategory(e.target.value as NotificationCategory | "all")} className="ui-field text-sm text-gray-800">
                  <option value="all">Tất cả</option>
                  {Object.entries(NOTIFICATION_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
            </div>
            <div className="flex-1 overflow-y-auto">
              {items === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : items.filter(x => category === "all" || x.category === category).length === 0 ? (
                <div className="p-8 text-center"><Bell aria-hidden="true" className="w-8 h-8 mx-auto text-gray-300 mb-2" /><p className="text-sm text-gray-600">Chưa có thông báo nào.</p>
                  <p className="text-xs text-gray-500 mt-1">{server ? "Khi có phiếu mới, báo hỏng, đề nghị cần duyệt, thông báo sẽ hiện ở đây." : "Khi phiếu của thầy/cô được duyệt, bị từ chối hoặc quá hạn, thông báo sẽ hiện ở đây."}</p></div>
              ) : (
                <ul className="divide-y divide-gray-100">{items.filter(x => category === "all" || x.category === category).map((x) => (
                  <li key={x.id}>
                    <button onClick={() => openItem(x)} className={`w-full text-left px-5 py-3.5 flex gap-3 hover:bg-gray-50 ${x.read ? "" : "bg-amber-50/60"}`}>
                      <span aria-hidden="true" className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${x.read ? "bg-gray-300" : TONE_DOT[x.tone]}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs text-gray-500">{NOTIFICATION_CATEGORIES[x.category || "system"]}</span>
                        <span className={`block text-sm ${x.read ? "text-gray-700" : "font-semibold text-gray-900"}`}>{x.title}</span>
                        {x.message && <span className="block text-sm text-gray-600 mt-0.5">{x.message}</span>}
                        <span className="block text-xs text-gray-500 mt-1">{ago(x.at)}{x.go ? " · bấm để mở" : ""}{!x.read && <span className="sr-only"> (chưa đọc)</span>}</span>
                      </span>
                    </button>
                  </li>
                ))}</ul>
              )}
            </div>
            {(user.isEquipment || user.isPrincipal) && <div className="px-5 py-3 border-t border-gray-100"><button onClick={() => { setOpen(false); go("admin/thong-bao") }} className="text-sm font-semibold text-[#14264b] hover:underline">Xem tất cả thông báo</button></div>}
          </div>
        </div>, document.body
      )}
    </>
  )
}
