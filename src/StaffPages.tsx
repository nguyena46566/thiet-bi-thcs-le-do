// Trang riêng của từng người quản lý: nhân viên thiết bị, quản trị hệ thống
// (Ban giám hiệu và tổ trưởng có trang riêng ở Roles.tsx). Mỗi trang là "việc cần làm hôm nay" kèm lối tắt.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { fetchStaffOverview, fetchAdminOverview, fetchLoginLog, fetchUsers, fetchBackups, downloadBackup, fetchRecords, fetchCapabilities, resolveIssue, updateRecordStatus, decideExtension, type StaffOverview, type AdminOverview, type StaffRecord, type LoginEntry, type AppUser, type BackupEntry, type BorrowRecord } from "@/api"
import { DashboardGrid, StatCard, Panel, PendingSummary, MiniBars } from "@/Dashboard"
import { useAuth } from "./AuthContext"

const btnPrimary = "px-4 py-2.5 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-medium"
const btnGhost = "px-4 py-2.5 rounded-md border border-[#d6d2c8] bg-white hover:bg-[#faf9f5] text-[#181a1f] text-sm font-medium"
const vnTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" }) : "")
const vnDay = (iso: string) => { const [y, m, d] = (iso || "").split("-"); return d ? `${d}/${m}/${y}` : iso }

const Shell = ({ kicker, title, wide = false, children }: { kicker: string; title: string; wide?: boolean; children: ReactNode }) => (
  <main className="pt-18 lg:pt-7 pb-20 px-4 lg:px-8"><div className={wide ? "max-w-[1440px] mx-auto" : "max-w-[1380px] mx-auto"}>
    <div className="mb-6 pb-4 border-b border-[#e5e2da] flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h1 className="text-[26px] font-bold text-[#181a1f] tracking-tight">{title}</h1>
      <span className="text-xs text-[#555b66]">{kicker}</span>
    </div>
    {children}
  </div></main>
)
const Row = ({ main, sub, children }: { main: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <li className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"><div className="min-w-0"><div className="font-medium text-[#181a1f]">{main}</div>{sub && <div className="text-xs text-[#555b66]">{sub}</div>}</div>{children && <div className="flex flex-wrap gap-2">{children}</div>}</li>
)
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="mb-4 rounded-md bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2.5 text-sm">{msg}</div> : null)
const slotOf = (r: StaffRecord) => (r.periods?.length ? r.periods.join(", ") : r.period || "")

// NHÂN VIÊN THIẾT BỊ
export function EquipmentStaffPage({ go }: { go: (p: string) => void }) {
  const { user } = useAuth()
  const [d, setD] = useState<StaffOverview | null>(null)
  const [recs, setRecs] = useState<BorrowRecord[]>([])
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [error, setError] = useState("")
  const [principalConfigured, setPrincipalConfigured] = useState(true)
  const load = useCallback(() => {
    Promise.all([fetchStaffOverview(), fetchRecords().catch(() => [] as BorrowRecord[]), fetchCapabilities().catch(() => null)])
      .then(([ov, r, caps]) => { setD(ov); setRecs(r); if (caps) setPrincipalConfigured(caps.principalConfigured) })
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
  const toPrepare = d?.toPrepare || []
  const readyToHandover = d?.readyToHandover || []
  const extPending = d?.extensionRequests || []
  const chemAlerts = d ? d.alerts.expired + d.alerts.expiringSoon : 0
  const preparationCount = toPrepare.length + readyToHandover.length
  const todo = d ? pendingValid + d.overdue.length + preparationCount + d.dueToday.length + extPending.length + d.issues.length : 0
  return (
    <Shell title="Công việc hôm nay" kicker={d ? (todo ? `${todo} việc mượn trả và báo hỏng` : "Đã xử lý hết phiếu trong ngày") : "Đang tải…"} wide>
      <Err msg={error} />
      {!d && !error && (
        <DashboardGrid className="!grid-cols-2 md:!grid-cols-4">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-[120px] rounded-lg bg-gray-100 animate-pulse" />)}
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Phiếu quá hạn" value={d.overdue.length} tone={d.overdue.length > 0 ? "danger" : "ok"} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path strokeLinecap="round" d="M12 7v5l3 2" /></svg>} onClick={() => go("admin/muon-tra?filter=overdue")} />
            <StatCard label="Phiếu chờ duyệt" value={pendingValid} tone={pendingValid > 0 ? "warn" : "ok"} sub={pendingStale > 0 ? `+${pendingStale} quá ngày` : undefined} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>} onClick={() => go("admin/muon-tra?filter=Chờ duyệt")} />
            <StatCard label="Chuẩn bị và giao" value={preparationCount} tone={preparationCount > 0 ? "neutral" : "ok"} sub={readyToHandover.length > 0 ? `${readyToHandover.length} sẵn sàng giao` : undefined} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>} onClick={() => go("admin/muon-tra?filter=prepare_queue")} />
            <StatCard label="Cần nhận trả" value={d.dueToday.length} tone={d.dueToday.length > 0 ? "neutral" : "ok"} sub={(d.earlyReturns?.length || 0) > 0 ? `Trong đó ${d.earlyReturns?.length} trả sớm` : undefined} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h11a5 5 0 010 10H9m-6-10l4-4m-4 4l4 4" /></svg>} onClick={() => go("admin/muon-tra?filter=return_queue")} />
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Thao tác nhanh">
            <button className={btnPrimary} onClick={() => go("admin/muon-tra")}>Sổ mượn trả</button>
            <button className={btnGhost} onClick={() => go("admin/ghi-tang")}>Nhập kho</button>
            <button className={btnGhost} onClick={() => go("admin/kiem-ke")}>Kiểm kê</button>
          </div>

          {(d.pending.length > 0 || d.overdue.length > 0) && (
            <div className="grid gap-4">
            {d.pending.length > 0 && <Panel title="Phiếu mượn chờ duyệt" count={pendingValid} onMore={() => go("admin/muon-tra?filter=Chờ duyệt")} emptyText="Không có phiếu chờ duyệt">
                <ul className="divide-y divide-[#ece9e1] -my-2">
                  {d.pending.slice(0, 5).map((r) => {
                    const fullRec = recs.find((x) => x.id === r.id)
                    const ownerId = r.userId || fullRec?.userId
                    const isSelf = !!user && ownerId === user.id
                    const waitPrincipal = r.needsSpecialApproval && principalConfigured && !user?.isPrincipal
                    return (
                      <Row key={r.id} main={`${r.teacherName} · lớp ${r.className} · ${r.subjectName}`} sub={`${r.equipment} · ${r.borrowDate}${r.returnDate !== r.borrowDate ? ` → ${r.returnDate}` : ""} · ${slotOf(r)}${r.needsSpecialApproval ? (principalConfigured ? " · cần Ban giám hiệu duyệt" : " · cần ghi lý do duyệt đặc biệt") : ""}`}>
                        {isSelf ? (
                          <span className="text-xs text-gray-500 px-2 py-1">Phiếu của bạn</span>
                        ) : waitPrincipal ? (
                          <span className="text-xs text-violet-700 font-medium px-2 py-1">Chờ BGH duyệt</span>
                        ) : (
                          <>
                            <button onClick={() => setDlg({ title: "Từ chối phiếu mượn", inputLabel: "Lý do từ chối", required: true, onConfirm: async (n) => { await updateRecordStatus(r.id, "Từ chối", n); load() } })} className={btnGhost}>Từ chối</button>
                            <button onClick={() => r.needsSpecialApproval
                              ? setDlg({ title: "Xác nhận duyệt đặc biệt", inputLabel: "Lý do duyệt mượn đặc biệt (bắt buộc)", required: true, onConfirm: async (n) => { await updateRecordStatus(r.id, "Đã duyệt", undefined, n.trim()); load() } })
                              : act(() => updateRecordStatus(r.id, "Đã duyệt"))
                            } className={btnPrimary}>Duyệt</button>
                          </>
                        )}
                      </Row>
                    )
                  })}
                </ul>
            </Panel>}
            {d.overdue.length > 0 && <Panel title="Quá hạn trả" count={d.overdue.length} onMore={() => go("admin/muon-tra?filter=overdue")} emptyText="Không có phiếu quá hạn">
                <ul className="divide-y divide-[#ece9e1] -my-2">
                  {d.overdue.slice(0, 5).map((r) => (
                    <Row key={r.id} main={`${r.teacherName} · lớp ${r.className}`} sub={`${r.equipment} · hạn ${r.returnDate}`}>
                      <button onClick={() => go("admin/muon-tra?filter=overdue")} className={btnGhost}>Mở nhận trả</button>
                    </Row>
                  ))}
                </ul>
            </Panel>}
            </div>
          )}

          {(toPrepare.length > 0 || readyToHandover.length > 0 || extPending.length > 0) && (
            <div className="grid gap-4">
              {preparationCount > 0 && <Panel title="Chuẩn bị và giao" count={preparationCount} onMore={() => go("admin/muon-tra?filter=prepare_queue")} emptyText="Không có phiếu cần chuẩn bị">
                <ul className="divide-y divide-[#ece9e1] -my-2">
                  {[...toPrepare.slice(0, 3), ...readyToHandover.slice(0, 3)].map((r) => (
                    <Row key={r.id} main={`${r.teacherName} · lớp ${r.className}`} sub={`${r.equipment} · ${r.borrowDate} · ${r.status === "Đã duyệt" ? "Đã duyệt – chờ chuẩn bị" : "Sẵn sàng bàn giao"}`}>
                      {r.status === "Đã duyệt"
                        ? <button onClick={() => act(() => updateRecordStatus(r.id, "Sẵn sàng"))} className={btnPrimary}>Chuẩn bị xong</button>
                        : <button onClick={() => act(() => updateRecordStatus(r.id, "Mượn"))} className={btnGhost}>Bàn giao</button>}
                    </Row>
                  ))}
                </ul>
              </Panel>}
              {extPending.length > 0 && <Panel title="Yêu cầu gia hạn chờ duyệt" count={extPending.length} onMore={() => go("admin/muon-tra?filter=ext_pending")} emptyText="Không có yêu cầu gia hạn">
                <ul className="divide-y divide-[#ece9e1] -my-2">
                  {extPending.slice(0, 5).map((r) => (
                    <Row key={r.id} main={`${r.teacherName} · ${r.equipment}`} sub={`Xin gia hạn đến ${r.extensionRequest?.newReturnDate} · ${r.extensionRequest?.reason}`}>
                      <button onClick={() => setDlg({ title: "Từ chối gia hạn", inputLabel: "Lý do từ chối", required: true, onConfirm: async (n) => { await decideExtension(r.id, false, n); load() } })} className={btnGhost}>Từ chối</button>
                      <button onClick={() => act(() => decideExtension(r.id, true))} className={btnPrimary}>Duyệt gia hạn</button>
                    </Row>
                  ))}
                </ul>
              </Panel>}
            </div>
          )}

          {d.issues.length > 0 && (
            <DashboardGrid>
              <Panel title="Giáo viên báo hỏng thiết bị" count={d.issues.length} onMore={() => go("admin/bao-tri")} className="md:col-span-2 xl:col-span-12">
                <ul className="divide-y divide-[#ece9e1] -my-2">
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
          <PendingSummary
            title="Việc khác"
            items={[
              { label: "Đề nghị xuất hóa chất chờ duyệt", count: d.consumeRequestsWaiting || 0, onClick: () => go("admin/hoa-chat") },
              { label: "Đến hạn trả hôm nay / báo trả sớm", count: d.dueToday.length, onClick: () => go("admin/muon-tra?filter=return_queue") },
              { label: "Đề xuất đã duyệt, chờ mua", count: d.toBuy.length, onClick: () => go("admin/de-xuat") },
              { label: "Báo mất chờ Ban giám hiệu xác nhận", count: d.lossesWaiting.length, onClick: () => go("admin/xac-nhan-mat") },
              { label: "Đề nghị thanh lý chờ Ban giám hiệu duyệt", count: d.disposalsWaiting.length, onClick: () => go("admin/ghi-giam") },
            ]}
          />
          <section aria-label="Theo dõi kho" className="space-y-3">
            <h2 className="text-lg font-semibold text-[#14264b]">Theo dõi kho</h2>
            <div className="grid grid-cols-2 gap-3">
              <StatCard label="Hóa chất sắp hết hạn" value={chemAlerts} tone={chemAlerts > 0 ? "warn" : "ok"} sub={d.alerts.expired > 0 ? `${d.alerts.expired} đã hết hạn` : undefined} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 3h6m-5 0v5.5l-4.5 8A2 2 0 007.2 19.5h9.6a2 2 0 001.7-3l-4.5-8V3" /></svg>} onClick={() => go("admin/hoa-chat?filter=expiry")} />
              <StatCard label="Thiết bị đang sửa" value={d.maintenanceRunning} tone={d.maintenanceRunning > 0 ? "neutral" : "ok"} sub={d.issues.length > 0 ? `+${d.issues.length} báo hỏng mới` : undefined} icon={<svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M14.7 6.3a4 4 0 00-5.4 5.4l-5.6 5.6a1.5 1.5 0 102.1 2.1l5.6-5.6a4 4 0 005.4-5.4l-2.1 2.1-2.1-2.1 2.1-2.1z" /></svg>} onClick={() => go("admin/bao-tri?filter=running")} />
            </div>
          </section>
          <details className="rounded-lg border border-[#e5e2da] bg-white overflow-hidden">
            <summary className="px-5 py-3.5 min-h-[2.75rem] flex items-center justify-between font-semibold cursor-pointer text-[#14264b] hover:bg-[#faf9f5] select-none">Chi tiết kho và thống kê mượn</summary>
            <div className="px-5 pb-5 pt-2 grid gap-4">
            <Panel title="Kho thiết bị" onMore={() => go("admin/danh-muc")}>
              <ul className="text-sm space-y-2">
                <li className="flex justify-between"><span>Hóa chất hết hạn / sắp hết hạn (30 ngày)</span><strong className={d.alerts.expired ? "text-red-700" : ""}>{d.alerts.expired} / {d.alerts.expiringSoon}</strong></li>
                <li className="flex justify-between"><span>Dưới mức tồn tối thiểu</span><strong>{d.alerts.lowStock}</strong></li>
                <li className="flex justify-between"><span>Đợt kiểm kê đang làm / lượt bảo trì đang sửa</span><strong>{d.auditsRunning} / {d.maintenanceRunning}</strong></li>
                <li className="flex justify-between"><span>Thiết bị chưa có đơn giá</span><strong>{d.stats.noPrice} / {d.stats.types}</strong></li>
                <li className="flex justify-between"><span>Tốt · hỏng · đang sửa</span><strong>{d.stats.good} · {d.stats.broken} · {d.stats.repair}</strong></li>
              </ul>
            </Panel>
              <Panel title="Lượt mượn 14 ngày" count={bars14.reduce((s, x) => s + x.ok, 0)} onMore={() => go("admin/muon-tra")}>
                <MiniBars data={bars14} />
              </Panel>
            </div>
          </details>
        </div>
      )}
    </Shell>
  )
}

// QUẢN TRỊ HỆ THỐNG
export function SysadminPage({ go }: { go: (p: string) => void }) {
  const [d, setD] = useState<AdminOverview | null>(null)
  const [logins, setLogins] = useState<LoginEntry[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const [backups, setBackups] = useState<BackupEntry[]>([])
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
            <div key={i} className="xl:col-span-3 h-24 rounded-lg bg-gray-100 animate-pulse" />
          ))}
          <div className="xl:col-span-8 h-52 rounded-lg bg-gray-100 animate-pulse" />
          <div className="xl:col-span-4 h-52 rounded-lg bg-gray-100 animate-pulse" />
        </DashboardGrid>
      )}
      {d && (
        <div className="space-y-6">
          {d.demoActive && (
            <div role="status" className="rounded-md bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2.5 text-sm">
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

          <DashboardGrid>
            <div className="xl:col-span-5">
              <PendingSummary
                title="Việc khác cần xử lý"
                items={[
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

          <details className="rounded-xl border border-[#e5e2da] bg-white p-4">
            <summary className="font-semibold cursor-pointer text-[#14264b]">Thống kê đăng nhập và phân bổ vai trò</summary>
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
                      <div className="h-full rounded-full bg-[#14264b]" style={{ width: `${r.pct}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          </DashboardGrid>

          </details>
          <DashboardGrid>
            <section className="md:col-span-2 xl:col-span-12 bg-white rounded-lg border border-gray-100 shadow-sm p-4 space-y-6">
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-md bg-gray-50 p-3"><span className="text-gray-500 block">Lưu trữ</span><strong className="text-gray-900 inline-flex items-center gap-1"><svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>{d.storage}</strong></div>
                <div className="rounded-md bg-gray-50 p-3"><span className="text-gray-500 block">Máy chủ đã chạy</span><strong className="text-gray-900 inline-flex items-center gap-1"><svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>{d.uptimeMinutes} phút</strong></div>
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
