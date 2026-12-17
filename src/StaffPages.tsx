// Trang riêng của từng người quản lý: nhân viên thiết bị, thủ thư, quản trị hệ thống
// (Ban giám hiệu và tổ trưởng có trang riêng ở Roles.tsx). Mỗi trang là "việc cần làm hôm nay" kèm lối tắt.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { fetchStaffOverview, fetchLibraryOverview, fetchAdminOverview, fetchLoginLog, fetchUsers, fetchBackups, downloadBackup, fetchRecords, resolveIssue, updateRecordStatus, type StaffOverview, type LibraryOverview, type AdminOverview, type StaffRecord, type LoginEntry, type AppUser, type BackupEntry, type BorrowRecord } from "@/api"
import { DashboardGrid, StatCard, Panel, PendingSummary, MiniBars } from "@/Dashboard"

const card = "bg-white rounded-2xl border border-gray-200/80"
const btnPrimary = "px-3.5 py-2 rounded-lg bg-[#1a3670] hover:bg-[#132d5e] text-white text-xs font-semibold"
const btnGhost = "px-3.5 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold"
const vnTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" }) : "")
const vnDay = (iso: string) => { const [y, m, d] = (iso || "").split("-"); return d ? `${d}/${m}/${y}` : iso }

const Shell = ({ kicker, title, wide = false, children }: { kicker: string; title: string; wide?: boolean; children: ReactNode }) => (
  <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className={wide ? "max-w-[1600px] mx-auto" : "max-w-[1200px]"}>
    <div className="text-sm font-semibold text-gray-500 mb-1">{kicker}</div>
    <h1 className="text-[28px] sm:text-3xl font-bold text-[#1F2937] tracking-tight mb-5">{title}</h1>
    {children}
  </div></main>
)
const Stats = ({ items }: { items: [string, number | string, string?][] }) => (
  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">{items.map(([l, v, c]) => <div key={l} className={`${card} px-4 py-3`}><div className={`text-2xl font-bold tabular-nums ${c || ""}`}>{v}</div><div className="text-xs text-gray-500">{l}</div></div>)}</div>
)
const Box = ({ title, n, children, empty = "Không có việc chờ", tone = "amber" }: { title: string; n: number; children?: ReactNode; empty?: string; tone?: "amber" | "red" }) => (
  <section className={`${card} overflow-hidden`}>
    <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between"><h2 className="font-semibold text-gray-900">{title}</h2>
      <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${n ? (tone === "red" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800") : "bg-gray-100 text-gray-500"}`}>{n}</span></div>
    {n === 0 ? <p className="px-5 py-5 text-sm text-gray-500">{empty}</p> : <ul className="divide-y divide-gray-50">{children}</ul>}
  </section>
)
const Row = ({ main, sub, children }: { main: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <li className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-sm"><div className="min-w-0"><div className="font-medium text-gray-900">{main}</div>{sub && <div className="text-xs text-gray-500">{sub}</div>}</div>{children && <div className="flex gap-2">{children}</div>}</li>
)
const Shortcuts = ({ items, go }: { items: [string, string][]; go: (p: string) => void }) => (
  <section className="mt-5"><h2 className="font-semibold text-gray-900 mb-2 text-sm">Đi nhanh tới</h2><div className="flex flex-wrap gap-2">{items.map(([l, p]) => <button key={p} onClick={() => go(p)} className={btnGhost}>{l}</button>)}</div></section>
)
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="mb-4 rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm">{msg}</div> : null)
const slotOf = (r: StaffRecord) => (r.periods?.length ? r.periods.join(", ") : r.period || "")

// ===================================================================
// NHÂN VIÊN THIẾT BỊ
// ===================================================================
export function EquipmentStaffPage({ go }: { go: (p: string) => void }) {
  const [d, setD] = useState<StaffOverview | null>(null)
  const [recs, setRecs] = useState<BorrowRecord[]>([])
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(() => {
    Promise.all([fetchStaffOverview(), fetchRecords().catch(() => [] as BorrowRecord[])])
      .then(([ov, r]) => { setD(ov); setRecs(r) })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => { load() }, [load])
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }

  const bars14 = useMemo(() => {
    const days: { key: string; label: string; ok: number }[] = []
    for (let i = 13; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400e3)
      const key = dt.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
      const [, m, day] = key.split("-")
      days.push({ key, label: `${day}/${m}`, ok: 0 })
    }
    const map = new Map(days.map((x) => [x.key, x]))
    for (const r of recs) {
      if (!r.createdAt) continue
      const k = new Date(r.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
      const row = map.get(k)
      if (row) row.ok++
    }
    return days
  }, [recs])

  const pendingTotal = d ? (d.pendingTotal ?? d.pending.length) : 0
  const pendingStale = d?.pendingStale ?? 0
  const pendingValid = Math.max(0, pendingTotal - pendingStale)
  const todo = d ? pendingValid + d.overdue.length + d.dueToday.length + d.issues.length + d.toBuy.length : 0
  return (
    <Shell kicker="Trang nhân viên thiết bị" title={d ? (todo ? `${todo} việc cần làm hôm nay` : "Hôm nay không có việc tồn đọng") : "Đang tải…"} wide>
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
          {[1, 2, 3, 4].map((i) => <div key={i} className="xl:col-span-3 h-24 rounded-2xl bg-gray-100 animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-4">
          <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
            <div className="xl:col-span-3"><StatCard label="Phiếu mượn thiết bị chờ duyệt" value={pendingValid} tone={pendingValid > 0 ? "warn" : "ok"} sub={pendingStale > 0 ? `+${pendingStale} quá ngày` : undefined} onClick={() => go("admin/muon-tra")} /></div>
            <div className="xl:col-span-3"><StatCard label="Đến hạn trả hôm nay" value={d.dueToday.length} tone="neutral" onClick={() => go("admin/muon-tra")} /></div>
            <div className="xl:col-span-3"><StatCard label="Quá hạn trả" value={d.overdue.length} tone={d.overdue.length > 0 ? "danger" : "ok"} onClick={() => go("admin/muon-tra")} /></div>
            <div className="xl:col-span-3"><StatCard label="Báo hỏng chờ xử lý" value={d.issues.length} tone={d.issues.length > 0 ? "warn" : "ok"} onClick={() => go("admin/bao-tri")} /></div>
          </DashboardGrid>

          <DashboardGrid>
            <Panel title="Phiếu mượn chờ duyệt" count={pendingValid} onMore={() => go("admin/muon-tra")} emptyText="Không có phiếu chờ duyệt" className="md:col-span-2 xl:col-span-8">
              {d.pending.length > 0 && (
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.pending.slice(0, 5).map((r) => (
                    <Row key={r.id} main={`${r.teacherName} · lớp ${r.className} · ${r.subjectName}`} sub={`${r.equipment} · ${r.borrowDate}${r.returnDate !== r.borrowDate ? ` → ${r.returnDate}` : ""} · ${slotOf(r)}${r.needsSpecialApproval ? " · cần Ban giám hiệu duyệt" : ""}`}>
                      <button onClick={() => setDlg({ title: "Từ chối phiếu mượn", inputLabel: "Lý do từ chối", required: true, onConfirm: async (n) => { await updateRecordStatus(r.id, "Từ chối", n); load() } })} className={btnGhost}>Từ chối</button>
                      {!r.needsSpecialApproval && <button onClick={() => act(() => updateRecordStatus(r.id, "Mượn"))} className={btnPrimary}>Duyệt</button>}
                    </Row>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Quá hạn trả" count={d.overdue.length} onMore={() => go("admin/muon-tra")} emptyText="Không có phiếu quá hạn" className="md:col-span-2 xl:col-span-4">
              {d.overdue.length > 0 && (
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.overdue.slice(0, 5).map((r) => (
                    <Row key={r.id} main={`${r.teacherName} · lớp ${r.className}`} sub={`${r.equipment} · hạn ${r.returnDate}`}>
                      <button onClick={() => go("admin/muon-tra")} className={btnGhost}>Mở nhận trả</button>
                    </Row>
                  ))}
                </ul>
              )}
            </Panel>
          </DashboardGrid>

          {d.issues.length > 0 && (
            <DashboardGrid>
              <Panel title="Giáo viên báo hỏng thiết bị" count={d.issues.length} onMore={() => go("admin/bao-tri")} className="md:col-span-2 xl:col-span-12">
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.issues.slice(0, 5).map((i) => (
                    <Row key={i.id} main={`${i.name} × ${i.quantity}`} sub={`${i.reporterName} · ${vnTime(i.createdAt)} · ${i.note}`}>
                      <button onClick={() => setDlg({ title: "Không xác nhận báo hỏng", inputLabel: "Lý do không xác nhận", required: true, onConfirm: async (n) => { await resolveIssue(i.id, false, n); load() } })} className={btnGhost}>Không xác nhận</button>
                      <button onClick={() => act(() => resolveIssue(i.id, true))} className={btnPrimary}>Xác nhận hỏng</button>
                    </Row>
                  ))}
                </ul>
              </Panel>
            </DashboardGrid>
          )}

          <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
          <DashboardGrid>
            <div className="xl:col-span-5">
              <PendingSummary
                items={[
                  { label: "Đến hạn trả hôm nay", count: d.dueToday.length, onClick: () => go("admin/muon-tra") },
                  { label: "Giáo viên báo hỏng chờ xử lý", count: d.issues.length, onClick: () => go("admin/bao-tri") },
                  { label: "Đề xuất đã duyệt, chờ mua", count: d.toBuy.length, onClick: () => go("admin/de-xuat") },
                  { label: "Báo mất chờ Ban giám hiệu xác nhận", count: d.lossesWaiting.length, onClick: () => go("admin/xac-nhan-mat") },
                  { label: "Đề nghị thanh lý chờ Ban giám hiệu duyệt", count: d.disposalsWaiting.length, onClick: () => go("admin/ghi-giam") },
                ]}
              />
            </div>
            <Panel title="Kho thiết bị" onMore={() => go("admin/danh-muc")} className="xl:col-span-7">
              <ul className="text-sm space-y-2">
                <li className="flex justify-between"><span>Hóa chất hết hạn / sắp hết hạn (30 ngày)</span><strong className={d.alerts.expired ? "text-red-700" : ""}>{d.alerts.expired} / {d.alerts.expiringSoon}</strong></li>
                <li className="flex justify-between"><span>Dưới mức tồn tối thiểu</span><strong>{d.alerts.lowStock}</strong></li>
                <li className="flex justify-between"><span>Đợt kiểm kê đang làm / lượt bảo trì đang sửa</span><strong>{d.auditsRunning} / {d.maintenanceRunning}</strong></li>
                <li className="flex justify-between"><span>Thiết bị chưa có đơn giá</span><strong>{d.stats.noPrice} / {d.stats.types}</strong></li>
                <li className="flex justify-between"><span>Tốt · hỏng · đang sửa</span><strong>{d.stats.good} · {d.stats.broken} · {d.stats.repair}</strong></li>
              </ul>
            </Panel>
          </DashboardGrid>

          <DashboardGrid>
            <Panel title="Lượt mượn 14 ngày" count={bars14.reduce((s, x) => s + x.ok, 0)} onMore={() => go("admin/muon-tra")} className="md:col-span-2 xl:col-span-12">
              <MiniBars data={bars14} />
            </Panel>
          </DashboardGrid>
        </div>
      )}
    </Shell>
  )
}

// ===================================================================
// THỦ THƯ
// ===================================================================
export function LibrarianPage({ go }: { go: (p: string) => void }) {
  const [d, setD] = useState<LibraryOverview | null>(null)
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [error, setError] = useState("")
  useEffect(() => { fetchLibraryOverview().then(setD).catch((e) => setError(e.message)) }, [])
  const todo = d ? d.overdue.length + d.compensation.length + d.receiptsWaiting.length + d.readingLacking.length : 0
  return (
    <Shell kicker="Trang nhân viên thư viện" title={d ? (todo ? `${todo} việc cần làm hôm nay` : "Hôm nay không có việc tồn đọng") : "Đang tải…"} wide>
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
          {[1, 2, 3, 4].map((i) => <div key={i} className="xl:col-span-3 h-24 rounded-2xl bg-gray-100 animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-4">
          <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
            <div className="xl:col-span-3"><StatCard label="Đang mượn về nhà" value={d.stats.borrowing} tone="neutral" onClick={() => go("admin/muon-tra-sach")} /></div>
            <div className="xl:col-span-3"><StatCard label="Sách quá hạn" value={d.overdue.length} tone={d.overdue.length > 0 ? "danger" : "ok"} onClick={() => go("admin/muon-tra-sach")} /></div>
            <div className="xl:col-span-3"><StatCard label="Chờ bồi thường" value={d.compensation.length} tone={d.compensation.length > 0 ? "warn" : "ok"} onClick={() => go("admin/muon-tra-sach")} /></div>
            <div className="xl:col-span-3"><StatCard label="Phiếu nhập chờ kiểm đếm" value={d.receiptsWaiting.length} tone={d.receiptsWaiting.length > 0 ? "warn" : "ok"} onClick={() => go("admin/nhan-sach")} /></div>
          </DashboardGrid>

          <DashboardGrid>
            <Panel title="Sách quá hạn" count={d.overdue.length} onMore={() => go("admin/muon-tra-sach")} emptyText="Không có sách quá hạn" className="md:col-span-2 xl:col-span-6">
              {d.overdue.length > 0 && (
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.overdue.slice(0, 5).map((l) => (
                    <Row key={l.id} main={`${l.readerName}${l.className ? ` · lớp ${l.className}` : ` · ${l.readerType}`}`} sub={`${l.title || l.copyCode} · hạn ${vnDay(l.dueDate)} · quá ${l.overdueDays} ngày`}>
                      <button onClick={() => go("admin/muon-tra-sach")} className={btnGhost}>Mở mượn – trả</button>
                    </Row>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={`Lớp chưa đủ ${d.minReading} tiết đọc ${d.term}`} count={d.readingLacking.length} onMore={() => go("admin/tiet-doc")} emptyText="Mọi lớp đã đủ tiết đọc" className="md:col-span-2 xl:col-span-6">
              {d.readingLacking.length > 0 && (
                <ul className="divide-y divide-gray-50 -my-2">
                  {d.readingLacking.slice(0, 5).map((x) => (
                    <Row key={x.className} main={`Lớp ${x.className}`} sub={`Đã dạy ${x.done}/${d.minReading} tiết`}>
                      <button onClick={() => go("admin/tiet-doc")} className={btnGhost}>Xếp tiết</button>
                    </Row>
                  ))}
                </ul>
              )}
            </Panel>
          </DashboardGrid>

          <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
          <DashboardGrid>
            <div className="xl:col-span-5">
              <PendingSummary
                items={[
                  { label: "Phiếu nhập sách chờ kiểm đếm", count: d.receiptsWaiting.length, onClick: () => go("admin/nhan-sach") },
                  { label: "Sách mất, hỏng chờ bồi thường", count: d.compensation.length, onClick: () => go("admin/muon-tra-sach") },
                ]}
              />
            </div>
            <Panel title={`Kho sách & hôm nay (${vnDay(d.today)})`} onMore={() => go("admin/thong-ke-thu-vien")} className="xl:col-span-7">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
                {([["Lượt mượn", d.stats.loansToday], ["Lượt trả", d.stats.returnsToday], ["Tiết đọc", d.readingToday], ["Sách trên giá", `${d.stats.onShelf}/${d.stats.copies}`], ["Chưa xếp giá", d.stats.unshelved]] as const).map(([l, v]) => (
                  <div key={l}><div className="text-xl font-bold tabular-nums">{v}</div><div className="text-xs text-gray-500">{l}</div></div>
                ))}
              </div>
              <p className="text-xs text-gray-500 mt-3">{d.stats.titles} đầu sách · {d.stats.copies} bản · {d.stats.readers} bạn đọc</p>
            </Panel>
          </DashboardGrid>
        </div>
      )}
    </Shell>
  )
}

// ===================================================================
// QUẢN TRỊ HỆ THỐNG
// ===================================================================
export function SysadminPage({ go }: { go: (p: string) => void }) {
  const [d, setD] = useState<AdminOverview | null>(null)
  const [logins, setLogins] = useState<LoginEntry[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [error, setError] = useState("")
  const [backingUp, setBackingUp] = useState(false)

  useEffect(() => {
    Promise.all([
      fetchAdminOverview(),
      fetchLoginLog().catch(() => [] as LoginEntry[]),
      fetchUsers().then((r) => r.users).catch(() => [] as AppUser[]),
      fetchBackups().catch(() => [] as BackupEntry[]),
    ])
      .then(([ov, lg, us, bk]) => {
        setD(ov)
        setLogins(lg)
        setUsers(us)
        setBackups(bk)
      })
      .catch((e) => setError(e.message))
  }, [])

  const vnDateKey = (dt: Date | string) =>
    new Date(dt).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })
  const vnTimeHm = (dt: Date | string) =>
    new Date(dt).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false })
  const formatBackupShort = (iso?: string | null) => {
    if (!iso) return "Chưa có"
    const key = vnDateKey(iso)
    const today = vnDateKey(new Date())
    const yesterday = vnDateKey(new Date(Date.now() - 86400e3))
    if (key === today) return `Hôm nay ${vnTimeHm(iso)}`
    if (key === yesterday) return `Hôm qua ${vnTimeHm(iso)}`
    const [, m, d] = key.split("-")
    return `${d}/${m}`
  }

  const login7Days = useMemo(() => {
    const days: { key: string; label: string; ok: number; fail: number }[] = []
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400e3)
      const key = vnDateKey(dt)
      const [, m, d] = key.split("-")
      days.push({ key, label: `${d}/${m}`, ok: 0, fail: 0 })
    }
    const map = new Map(days.map((x) => [x.key, x]))
    for (const l of logins) {
      if (!l.at) continue
      const row = map.get(vnDateKey(l.at))
      if (!row) continue
      if (l.result === "Thành công") row.ok++
      else row.fail++
    }
    return days
  }, [logins])
  const login7Total = useMemo(() => login7Days.reduce((s, d) => s + d.ok + d.fail, 0), [login7Days])

  const roleCounts = useMemo(() => {
    const labels: [string, string][] = [
      ["teacher", "Giáo viên"],
      ["head", "Tổ trưởng"],
      ["equipment", "NV thiết bị"],
      ["librarian", "Thủ thư"],
      ["principal", "Ban giám hiệu"],
      ["sysadmin", "Quản trị"],
    ]
    const total = Math.max(1, users.length)
    return labels.map(([k, name]) => {
      const count = users.filter((u) => (u.roles || []).includes(k)).length
      return { key: k, name, count, pct: Math.round((count / total) * 100) }
    })
  }, [users])

  const backupAgeDays = d?.lastBackup?.at ? (Date.now() - new Date(d.lastBackup.at).getTime()) / 86400e3 : Infinity
  const backupTone = !d?.lastBackup ? "danger" : backupAgeDays < 2 ? "ok" : "danger"
  const title = !d
    ? "Đang tải tổng quan hệ thống…"
    : d.logins24h.failed > 0
      ? `Có ${d.logins24h.failed} lần đăng nhập lỗi cần xem`
      : d.pendingUsers.length + d.dataRequests.length + d.failedChecks.length > 0
        ? `${d.pendingUsers.length + d.dataRequests.length + d.failedChecks.length} việc cần xử lý`
        : "Hệ thống ổn định"

  return (
    <Shell kicker="Trang quản trị hệ thống" title={title} wide>
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="xl:col-span-3 h-24 rounded-2xl bg-gray-100 animate-pulse" />
          ))}
          <div className="xl:col-span-8 h-52 rounded-2xl bg-gray-100 animate-pulse" />
          <div className="xl:col-span-4 h-52 rounded-2xl bg-gray-100 animate-pulse" />
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-4">
          {d.demoActive && (
            <div role="status" className="rounded-xl bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2.5 text-sm">
              Đang bật dữ liệu mẫu. <button onClick={() => go("admin/he-thong")} className="font-semibold underline">Quản lý dữ liệu mẫu</button>
            </div>
          )}

          {/* Hàng 1: 4 StatCard bấm được */}
          <DashboardGrid className="!grid-cols-2 md:!grid-cols-2 xl:!grid-cols-12">
            <div className="xl:col-span-3">
              <StatCard label="Người dùng hoạt động" value={d.users.active} tone="neutral" sub={`${d.users.locked} đã khóa`} onClick={() => go("admin/nguoi-dung")} />
            </div>
            <div className="xl:col-span-3">
              <StatCard label="Chờ duyệt" value={d.pendingUsers.length} tone={d.pendingUsers.length > 0 ? "warn" : "ok"} sub="Tài khoản mới" onClick={() => go("admin/nguoi-dung")} />
            </div>
            <div className="xl:col-span-3">
              <StatCard label="Đăng nhập lỗi (24 giờ)" value={d.logins24h.failed} tone={d.logins24h.failed > 0 ? "danger" : "ok"} sub={`${d.logins24h.ok} thành công`} onClick={() => go("admin/nhat-ky-dang-nhap")} />
            </div>
            <div className="xl:col-span-3">
              <StatCard label="Sao lưu gần nhất" value={formatBackupShort(d.lastBackup?.at)} tone={backupTone} sub={d.backupEncrypted ? "Đã mã hóa" : "Chưa mã hóa"} onClick={() => go("admin/he-thong")} />
            </div>
          </DashboardGrid>

          {/* Hàng 2: Đăng nhập 7 ngày (8 cột) + Người dùng theo vai trò (4 cột) */}
          <DashboardGrid>
            <Panel title="Đăng nhập 7 ngày" count={login7Total} onMore={() => go("admin/nhat-ky-dang-nhap")} className="md:col-span-2 xl:col-span-8">
              <MiniBars data={login7Days} />
            </Panel>
            <Panel title="Người dùng theo vai trò" count={users.length} onMore={() => go("admin/nguoi-dung")} className="md:col-span-2 xl:col-span-4">
              <ul className="space-y-2.5">
                {roleCounts.map((r) => (
                  <li key={r.key} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-gray-700 font-medium">{r.name}</span>
                      <span className="text-gray-600 font-semibold">{r.count}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                      <div className="h-full rounded-full bg-[#1a3670]" style={{ width: `${r.pct}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          </DashboardGrid>

          {/* Hàng 3: Việc cần xử lý (gộp) + Đăng nhập gần đây (5 dòng) */}
          <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
          <DashboardGrid>
            <div className="xl:col-span-5">
              <PendingSummary
                items={[
                  { label: "Tài khoản chờ duyệt", count: d.pendingUsers.length, onClick: () => go("admin/nguoi-dung") },
                  { label: "Yêu cầu dữ liệu cá nhân", count: d.dataRequests.length, onClick: () => go("admin/du-lieu-ca-nhan") },
                  { label: "Cấu hình hệ thống còn thiếu", count: d.failedChecks.length, onClick: () => go("admin/he-thong") },
                ]}
              />
            </div>
            <Panel title="Đăng nhập gần đây" onMore={() => go("admin/nhat-ky-dang-nhap")} emptyText="Chưa có nhật ký đăng nhập" className="xl:col-span-7">
              {logins.length > 0 && (
                <ul className="divide-y divide-gray-100 -my-2">
                  {logins.slice(0, 5).map((l, idx) => {
                    const isErr = l.result !== "Thành công"
                    return (
                      <li key={`${l.at}-${idx}`} className={`py-2 px-2 rounded-lg flex items-center justify-between gap-2 text-xs ${isErr ? "bg-red-50 text-red-800" : ""}`}>
                        <div className="min-w-0">
                          <span className="font-semibold">{l.name || l.username || l.email || "(ẩn)"}</span>
                          <span className="text-gray-500 ml-2">{l.method}</span>
                        </div>
                        <div className="shrink-0 text-right">
                          <span className={`font-semibold ${isErr ? "text-red-700" : "text-emerald-700"}`}>{l.result}</span>
                          <span className="text-gray-500 ml-2">{vnTime(l.at)}</span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Panel>
          </DashboardGrid>

          {/* Hàng 4: Tình trạng hệ thống + Tải bản sao lưu + 3 lần sao lưu gần nhất */}
          <DashboardGrid>
            <section className="md:col-span-2 xl:col-span-12 bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-gray-900 text-sm">Tình trạng hệ thống</h2>
                <button
                  type="button"
                  disabled={backingUp}
                  onClick={async () => {
                    setBackingUp(true)
                    try {
                      await downloadBackup()
                      const [ov, bk] = await Promise.all([fetchAdminOverview(), fetchBackups().catch(() => backups)])
                      setD(ov)
                      setBackups(bk)
                    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi tải sao lưu") } finally { setBackingUp(false) }
                  }}
                  className={btnPrimary}
                >
                  {backingUp ? "Đang tải…" : "Tải bản sao lưu ngay"}
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-gray-50 p-3"><span className="text-gray-500 block">Lưu trữ</span><strong className="text-gray-900 inline-flex items-center gap-1"><svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>{d.storage}</strong></div>
                <div className="rounded-xl bg-gray-50 p-3"><span className="text-gray-500 block">Sao lưu mã hóa</span><strong className="text-gray-900 inline-flex items-center gap-1">{d.backupEncrypted ? <><svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>Có</> : "Chưa (BACKUP_KEY)"}</strong></div>
                <div className="rounded-xl bg-gray-50 p-3"><span className="text-gray-500 block">Máy chủ đã chạy</span><strong className="text-gray-900 inline-flex items-center gap-1"><svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>{d.uptimeMinutes} phút</strong></div>
                <div className="rounded-xl bg-gray-50 p-3"><span className="text-gray-500 block">Tài khoản</span><strong className="text-gray-900">{d.users.active} hoạt động · {d.users.locked} khóa · {d.users.pending} chờ duyệt</strong></div>
              </div>
              {backups.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-gray-500 mb-1.5">3 lần sao lưu gần nhất</div>
                  <ul className="divide-y divide-gray-100 text-xs">
                    {backups.slice(0, 3).map((b, i) => (
                      <li key={b.id || i} className="py-1.5 flex justify-between gap-2">
                        <span className="text-gray-700">{vnTime(b.at)} · {b.by || "Hệ thống"}</span>
                        <span className="text-gray-500">{b.size ? `${Math.round(b.size / 1024)} KB` : ""}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </DashboardGrid>
        </div>
      )}
    </Shell>
  )
}
