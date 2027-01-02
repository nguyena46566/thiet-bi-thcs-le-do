// Kiểm kê, bảo trì, báo cáo tổng hợp, nhãn QR và trang chi tiết thiết bị
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { useDialogFocus } from "./useDialogFocus"
import { EmptyState, LoadingSkeleton } from "./UiHelpers"
import { showToast } from "./Toast"
import { useAuth } from "./AuthContext"
import { EqImg } from "@/EqImage"
import { StatCard } from "./Dashboard"
import {
  CalendarClock, ClipboardCheck, ClipboardList, Clock3, FileClock, FlaskConical,
  HandCoins, PackageMinus, PackagePlus, PackageSearch, PackageX,
  Scale, Truck, Wrench,
} from "lucide-react"
import { EquipmentPicker } from "./EquipmentPicker"
import {
  fetchAudits, startAudit, fetchAudit, saveAudit, finishAudit, resubmitAudit, cancelAudit,
  fetchInventory, fetchMaintenanceLimits, fetchMaintenance, createMaintenance, acceptMaintenance, completeMaintenance, fetchReport, fetchEquipmentDetail,
  fetchSchoolConfig, fetchDisposals, createDisposal, decideDisposal, fetchCapabilities, type Capabilities, reportIssue, fetchIssues, fetchMyIssues, resolveIssue, type EquipmentIssue, fetchRecords, fetchNotifications, fetchLossReports, confirmLoss, rejectLoss, fetchRooms, fetchRoomLog,
  fetchEquipmentHistory, verifyLoss, fetchAlerts, fetchChanges, fetchYearEndReport, fold, type EquipmentHistory, type YearEndReport,
  type Audit, type AuditItem, type Equipment, type Maintenance, type Report, type BorrowDraft, type Disposal, type BorrowRecord, type Notification, type LossReport, type Room,
} from "@/api"
import type { Subject } from "./Inventory"
import { printHtml, printDoc, preparePrintWindow, openPrintHtml, esc, table, dots } from "./printing"
export { printDoc } from "./printing"
import { printSummaryReport } from "./Planning"
import { exportExcel, formulaCell, numCell, colLetter, type ExcelSheet, type ExcelValue } from "./excel"
export { exportExcel } from "./excel"

const money = (n: number) => `${(n || 0).toLocaleString("vi-VN")} đ`
const fieldBase = "ui-field min-h-11"
const field = `w-full ${fieldBase}`
const label = "block text-xs font-semibold text-gray-600 mb-1"
const btnPrimary = "ui-btn-primary"
const btnGhost = "ui-btn-secondary"
const card = "ui-card"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const todayIso = () => new Date().toLocaleDateString("sv-SE")
const isoToVn = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}` : "" }
const fmtTime = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)

// KIỂM KÊ
export function AuditTab({ subjects }: { subjects: Subject[] }) {
  const { user } = useAuth()
  const [list, setList] = useState<Audit[] | null>(null)
  const [current, setCurrent] = useState<Audit | null>(null)
  const [subjectId, setSubjectId] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [auditFilter, setAuditFilter] = useState<"all" | "uncounted" | "diff" | "ok" | "counted" | "missing" | "surplus">("all")
  useEffect(() => { setAuditFilter("all") }, [current?.id])
  const [scan, setScan] = useState("")
  const [scanMsg, setScanMsg] = useState("")

  const load = useCallback(async () => {
    try {
      const l = await fetchAudits(); setList(l)
      const draft = l.find((a) => a.status === "Đang kiểm kê")
      if (draft && !current) setCurrent(await fetchAudit(draft.id))
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }, [current])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setBusy(true); setError("")
    try { setCurrent(await startAudit({ subjectId })); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const expected = (i: AuditItem) => Math.max(0, i.sysGood - i.out) + i.sysBroken
  const diffOf = (i: AuditItem) => (i.countGood === null ? null : i.countGood + (i.countBroken ?? i.sysBroken) - expected(i))
  const setItem = (id: string, patch: Partial<AuditItem>) => current && setCurrent({ ...current, items: current.items.map((i) => (i.equipmentId === id ? { ...i, ...patch } : i)) })
  const numOrNull = (v: string) => (v === "" ? null : Math.max(0, Math.floor(Number(v) || 0)))
  const payload = () => current!.items.map(({ equipmentId, countGood, countBroken, note, scanned }) => ({ equipmentId, countGood, countBroken, note, scanned }))

  const save = async () => { if (!current) return; setBusy(true); setError(""); try { await saveAudit(current.id, payload()); setCurrent(await fetchAudit(current.id)); showToast("Đã lưu nháp kiểm kê") } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) } }
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const finish = () => {
    if (!current) return
    const notCounted = current.items.filter((i) => i.countGood === null).length
    setDlg({
      title: "Hoàn tất kiểm kê?",
      message: `Hoàn tất kiểm kê? Kho sẽ được cập nhật theo số đếm.${notCounted ? `\n${notCounted} thiết bị chưa đếm sẽ được giữ nguyên.` : ""}`,
      onConfirm: async () => {
        setBusy(true); setError("")
        try { await saveAudit(current.id, payload()); setCurrent(await finishAudit(current.id)); showToast("Đã hoàn tất kiểm kê, kho đã cập nhật"); load() } finally { setBusy(false) }
      },
    })
  }
  const cancel = () => {
    if (!current) return
    setDlg({
      title: "Hủy đợt kiểm kê này?",
      message: "Số đã nhập sẽ mất.",
      danger: true,
      confirmText: "Hủy kiểm kê",
      onConfirm: async () => { await cancelAudit(current.id); setCurrent(null); load() },
    })
  }
  // Quét nhãn QR (hoặc gõ mã) từng thiết bị: mỗi lần quét đếm thêm 1 thiết bị tốt đang có mặt
  const onScan = (ev: React.FormEvent) => {
    ev.preventDefault(); if (!current) return
    const raw = scan.trim(); if (!raw) return
    setScan("")
    setScanMsg("")
    const parts = raw.split("#").pop()!.split("/")
    const code = parts[parts.length - 1] || ""
    const asset = /^LD-[A-F0-9]{12}$/i.test(code) ? code.toUpperCase() : ""
    const it = current.items.find(x => asset ? x.assetIds?.includes(asset) : x.equipmentId === code)
    if (!it || (asset && parts.length > 1 && parts[parts.length - 2] !== it.equipmentId)) {
      setError("Mã không thuộc đợt kiểm kê này")
      return
    }
    if (asset && it.scanned?.includes(asset)) {
      setError("Đã đếm tem " + asset + " trong đợt này.")
      return
    }
    if (!asset && it.assetIds?.length) {
      setError("Hãy quét tem từng chiếc hoặc nhập tổng số đếm trực tiếp.")
      return
    }
    setError("")
    const n = (it.countGood ?? 0) + 1
    const scanned = asset ? [...(it.scanned || []), asset] : it.scanned
    setCurrent({ ...current, items: current.items.map(x => x === it ? { ...x, countGood: n, scanned } : x) })
    setScanMsg(`${it.name}: đã đếm ${n}`)
  }
  const fillBook = () => current && setCurrent({ ...current, items: current.items.map((i) => (i.countGood === null ? { ...i, countGood: Math.max(0, i.sysGood - i.out), countBroken: i.sysBroken } : i)) })
  const exportAudit = (a: Audit) => {
    const cGood = colLetter(4), cBroken = colLetter(5), cOut = colLetter(6), cRepair = colLetter(7)
    const cExp = colLetter(8), cCntGood = colLetter(9), cCntBroken = colLetter(10), cDiff = colLetter(11)
    const dataRows: Record<string, ExcelValue>[] = a.items.map((i, n) => {
      const r = n + 2
      const expVal = expected(i)
      const cntBroken = i.countBroken ?? (i.countGood === null ? null : i.sysBroken)
      const diffVal = diffOf(i)
      return {
        "STT": n + 1,
        "Thiết bị": i.name,
        "Môn": subjects.find((s) => s.id === i.subjectId)?.name || "",
        "Vị trí": i.location || "",
        "Tốt (sổ)": numCell(i.sysGood, "#,##0"),
        "Hỏng (sổ)": numCell(i.sysBroken, "#,##0"),
        "Đang cho mượn": numCell(i.out, "#,##0"),
        "Đang gửi sửa": numCell(i.sysRepair ?? 0, "#,##0"),
        "Phải có trong phòng": formulaCell(`MAX(0,${cGood}${r}-${cOut}${r})+${cBroken}${r}`, expVal, "#,##0"),
        "Đếm được – tốt": i.countGood === null ? "" : numCell(i.countGood, "#,##0"),
        "Đếm được – hỏng": cntBroken === null ? "" : numCell(cntBroken, "#,##0"),
        "Chênh lệch": i.countGood !== null ? formulaCell(`${cCntGood}${r}+${cCntBroken}${r}-${cExp}${r}`, diffVal ?? 0, "#,##0") : "",
        "Ghi chú": i.note || "",
      }
    })
    if (a.items.length > 0) {
      const rEnd = a.items.length + 1
      const sumSysGood = a.items.reduce((s, i) => s + i.sysGood, 0)
      const sumSysBroken = a.items.reduce((s, i) => s + i.sysBroken, 0)
      const sumOut = a.items.reduce((s, i) => s + i.out, 0)
      const sumRepair = a.items.reduce((s, i) => s + (i.sysRepair ?? 0), 0)
      const sumExp = a.items.reduce((s, i) => s + expected(i), 0)
      const sumCntGood = a.items.reduce((s, i) => s + (i.countGood ?? 0), 0)
      const sumCntBroken = a.items.reduce((s, i) => s + (i.countBroken ?? (i.countGood === null ? 0 : i.sysBroken)), 0)
      const sumDiff = a.items.reduce((s, i) => s + (i.countGood !== null ? (diffOf(i) ?? 0) : 0), 0)
      dataRows.push({
        "STT": "",
        "Thiết bị": "Tổng cộng",
        "Môn": "",
        "Vị trí": "",
        "Tốt (sổ)": formulaCell(`SUM(${cGood}2:${cGood}${rEnd})`, sumSysGood, "#,##0"),
        "Hỏng (sổ)": formulaCell(`SUM(${cBroken}2:${cBroken}${rEnd})`, sumSysBroken, "#,##0"),
        "Đang cho mượn": formulaCell(`SUM(${cOut}2:${cOut}${rEnd})`, sumOut, "#,##0"),
        "Đang gửi sửa": formulaCell(`SUM(${cRepair}2:${cRepair}${rEnd})`, sumRepair, "#,##0"),
        "Phải có trong phòng": formulaCell(`SUM(${cExp}2:${cExp}${rEnd})`, sumExp, "#,##0"),
        "Đếm được – tốt": formulaCell(`SUM(${cCntGood}2:${cCntGood}${rEnd})`, sumCntGood, "#,##0"),
        "Đếm được – hỏng": formulaCell(`SUM(${cCntBroken}2:${cCntBroken}${rEnd})`, sumCntBroken, "#,##0"),
        "Chênh lệch": formulaCell(`SUM(${cDiff}2:${cDiff}${rEnd})`, sumDiff, "#,##0"),
        "Ghi chú": "",
      })
    }
    exportExcel(`Bien-ban-kiem-ke-${(a.finishedAt || a.createdAt).slice(0, 10)}.xlsx`, [{ name: "Biên bản kiểm kê", rows: dataRows }])
  }

  if (current) {
    const done = current.status === "Hoàn tất"
    const rechecking = done && current.approvalStatus === "Yêu cầu đối soát" && !!user?.isEquipment
    const editable = !done || rechecking
    const rowDiff = (i: AuditItem) => (done && !rechecking ? i.diff ?? null : diffOf(i))
    const counts = {
      all: current.items.length,
      uncounted: current.items.filter((i) => i.countGood === null).length,
      diff: current.items.filter((i) => { const d = rowDiff(i); return i.countGood !== null && d !== null && d !== 0 }).length,
      ok: current.items.filter((i) => i.countGood !== null && rowDiff(i) === 0).length,
    }
    const items = current.items.filter((i) => {
      if (auditFilter === "counted") return i.countGood !== null
      if (auditFilter === "missing") return i.countGood !== null && (rowDiff(i) ?? 0) < 0
      if (auditFilter === "surplus") return i.countGood !== null && (rowDiff(i) ?? 0) > 0
      if (auditFilter === "uncounted") return i.countGood === null
      if (auditFilter === "diff") { const d = rowDiff(i); return i.countGood !== null && d !== null && d !== 0 }
      if (auditFilter === "ok") return i.countGood !== null && rowDiff(i) === 0
      return true
    })
    const counted = current.items.filter((i) => i.countGood !== null).length
    const missing = current.items.reduce((sum, item) => sum + Math.max(0, -(rowDiff(item) ?? 0)), 0)
    const surplus = current.items.reduce((sum, item) => sum + Math.max(0, rowDiff(item) ?? 0), 0)
    return (
      <div>
        <Err msg={error} />
        <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
        {!done && (
          <form onSubmit={onScan} className={`${card} p-4 mb-4 flex flex-wrap items-center gap-2`}>
            <label htmlFor="au-scan" className="text-sm font-semibold text-gray-700">Quét mã QR thiết bị</label>
            <input id="au-scan" autoComplete="off" className="flex-1 min-w-[220px] border border-[#e5e2da] rounded-lg px-4 py-3 text-sm" placeholder="Quét tem hoặc nhập mã rồi nhấn Enter" value={scan} onChange={(e) => setScan(e.target.value)} />
            <button type="submit" className={btnGhost}>Đếm thêm 1</button>
            <p className="w-full text-sm text-gray-600">Mỗi tem riêng chỉ đếm một lần. Xóa số đếm tốt của dòng để quét lại từ đầu.</p>
            {scanMsg && <span role="status" className="w-full text-sm text-green-700">{scanMsg}</span>}
          </form>
        )}
        <div className={`${card} p-5 mb-4 flex flex-wrap items-center gap-3 justify-between`}>
          <div>
            <h2 className="font-bold text-gray-900">{current.title} {current.subjectId ? `– ${subjects.find((s) => s.id === current.subjectId)?.name}` : "– tất cả môn"}</h2>
            <p className="text-xs text-gray-500">{done ? `Hoàn tất ${fmtTime(current.finishedAt)}` : `Bắt đầu ${fmtTime(current.createdAt)} · đã đếm ${counted}/${current.items.length} thiết bị`}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!done && <button onClick={fillBook} className={btnGhost} title="Điền số đếm bằng số sổ sách cho các dòng chưa đếm, sau đó chỉ sửa dòng có chênh lệch">Điền theo sổ sách</button>}
            {!done && <button onClick={save} disabled={busy} className={btnGhost}>Lưu nháp</button>}
            {!done && <button onClick={cancel} className={btnGhost}>Hủy đợt</button>}
            {!done && <button onClick={finish} disabled={busy || counted === 0} className={btnPrimary}>Hoàn tất kiểm kê</button>}
            {done && current.approvalStatus === "Yêu cầu đối soát" && user?.isEquipment && (
              <button
                onClick={() => setDlg({
                  title: "Gửi lại kết quả đối soát kiểm kê",
                  inputLabel: "Ghi rõ kết quả đối soát (các số đếm vừa chỉnh sẽ được cập nhật theo chênh lệch)",
                  required: true,
                  confirmText: "Gửi lại BGH",
                  onConfirm: async (note) => {
                    const updated = await resubmitAudit(
                      current.id,
                      note,
                      current.items.map((x) => ({ equipmentId: x.equipmentId, countGood: x.countGood, countBroken: x.countBroken, note: x.note })),
                    )
                    setCurrent(updated)
                    showToast("Đã lưu số liệu đối soát và gửi lại Ban giám hiệu duyệt")
                    load()
                  },
                })}
                className={btnPrimary}
              >Gửi lại BGH duyệt</button>
            )}
            {done && <button onClick={() => printAuditMinutes(current, subjects)} className={btnGhost}>In biên bản kiểm kê (Mẫu 6)</button>}
            {done && <button onClick={() => exportAudit(current)} className={btnGhost}>Xuất Excel</button>}
            {done && <button onClick={() => setCurrent(null)} className={btnGhost}>Đóng</button>}
          </div>
        </div>
        {done && current.approvalStatus === "Yêu cầu đối soát" && (
          <div role="alert" className="mb-4 rounded-md bg-amber-50 border border-amber-300 text-amber-900 px-4 py-3 text-sm">
            <strong>Ban giám hiệu yêu cầu đối soát lại:</strong> {current.approvalNote || "Vui lòng kiểm tra lại số liệu chênh lệch trước khi gửi lại."}
          </div>
        )}
        {done && current.summary && (
          <div className="grid ui-stat-grid gap-4 mb-6">
            <StatCard label="Đã kiểm" value={counted} icon={<ClipboardCheck size={20} />}
              pressed={auditFilter === "counted"} onClick={() => setAuditFilter("counted")} />
            <StatCard label="Có chênh lệch" value={counts.diff} icon={<Scale size={20} />}
              tone={counts.diff ? "warn" : "neutral"} pressed={auditFilter === "diff"} onClick={() => setAuditFilter("diff")} />
            <StatCard label="Thiếu khi kiểm kê" value={missing} icon={<PackageMinus size={20} />}
              tone={missing ? "danger" : "neutral"} pressed={auditFilter === "missing"} onClick={() => setAuditFilter("missing")} />
            <StatCard label="Thừa khi kiểm kê" value={surplus} icon={<PackagePlus size={20} />}
              pressed={auditFilter === "surplus"} onClick={() => setAuditFilter("surplus")} />
          </div>
        )}
        {!done && <p className="text-xs text-gray-500 mb-3">“Phải có” = tốt theo sổ − đang cho mượn + hỏng theo sổ. Nhập số đếm thực tế; ô “Hỏng” để trống nghĩa là giữ như sổ. Thiếu sẽ lập báo mất chờ xác nhận, thừa cộng vào số tốt.</p>}
        <div role="tablist" aria-label="Lọc danh sách kiểm kê" className="flex flex-wrap gap-2 mb-3">
          {([
            ["all", `Tất cả (${counts.all})`],
            ["uncounted", `Chưa đếm (${counts.uncounted})`],
            ["diff", `Lệch (${counts.diff})`],
            ["ok", `Đủ (${counts.ok})`],
          ] as const).map(([key, labelText]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={auditFilter === key}
              onClick={() => setAuditFilter(key)}
              className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${auditFilter === key ? "bg-[#14264b] text-white" : "bg-white border border-[#e5e2da] text-gray-700 hover:bg-gray-50"}`}
            >
              {labelText}
            </button>
          ))}
        </div>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className={th}>Thiết bị</th>
                <th className={`${th} text-right tabular-nums`}>Phải có</th>
                <th className={`${th} text-center`}>Đếm Tốt/Hỏng</th>
                <th className={`${th} text-right tabular-nums`}>Lệch</th>
                <th className={th}>Ghi chú</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {items.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-gray-500">Không có thiết bị nào trong mục lọc này.</td></tr>
              ) : items.map((i) => {
                const d = rowDiff(i)
                return (
                  <tr key={i.equipmentId} className={d ? (d < 0 ? "bg-rose-50/60" : "bg-amber-50/60") : ""}>
                    <td className="px-4 py-3 min-w-[220px]">
                      <div className="font-medium text-gray-900">{i.name}</div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {i.location ? `${i.location} · ` : ""}Tốt sổ {i.sysGood} · Mượn {i.out} · Sửa {i.sysRepair ?? 0} · Hỏng sổ {i.sysBroken}
                      </div>
                      {d !== null && d < 0 && i.lastTrace && (
                        <div className="text-[11px] text-rose-800 mt-1 space-y-0.5">
                          {(i.lastTrace.by || i.lastTrace.kind) && (
                            <div>Cập nhật: <strong>{i.lastTrace.by || "—"}</strong>{i.lastTrace.kind ? ` (${i.lastTrace.kind})` : ""}</div>
                          )}
                          {i.lastTrace.code ? (
                            <div>Phiếu trả gần nhất: <span className="font-mono font-semibold">{i.lastTrace.code}</span>{i.lastTrace.at ? ` · ${fmtTime(i.lastTrace.at)}` : ""}</div>
                          ) : i.lastTrace.at ? (
                            <div>Lúc: {fmtTime(i.lastTrace.at)}</div>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap">{i.expected ?? expected(i)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {editable ? (
                        <div className="flex items-center justify-center gap-2">
                          <div className="w-20">
                            <input type="number" min={0} aria-label={`Đếm tốt: ${i.name}`} placeholder="Tốt" className={`${field} !px-2 !py-2 text-center tabular-nums`} value={i.countGood ?? ""} onChange={(e) => setItem(i.equipmentId, { countGood: numOrNull(e.target.value), ...(e.target.value === "" && { scanned: [] }) })} />
                          </div>
                          <span className="text-gray-400">/</span>
                          <div className="w-20">
                            <input type="number" min={0} aria-label={`Đếm hỏng: ${i.name}`} placeholder={String(i.sysBroken)} className={`${field} !px-2 !py-2 text-center tabular-nums`} value={i.countBroken ?? ""} onChange={(e) => setItem(i.equipmentId, { countBroken: numOrNull(e.target.value) })} />
                          </div>
                        </div>
                      ) : (
                        <div className="text-center tabular-nums">{i.countGood ?? "–"} / {i.countBroken ?? "–"}</div>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-right tabular-nums font-bold whitespace-nowrap ${d === null ? "text-gray-300" : d < 0 ? "text-rose-600" : d > 0 ? "text-amber-600" : "text-green-600"}`}>{d === null ? "–" : d > 0 ? `+${d}` : d}</td>
                    <td className="px-4 py-3 min-w-[160px]">{editable ? <input aria-label={`Ghi chú: ${i.name}`} className={`${field} !px-3 !py-2`} value={i.note} onChange={(e) => setItem(i.equipmentId, { note: e.target.value })} /> : <span className="text-xs text-gray-500">{i.note}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!done && (
          <div className="sm:hidden sticky bottom-0 bg-white border-t border-[#e5e2da] rounded-md mt-2 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pr-20 flex flex-wrap gap-2 shadow-sm">
            <button onClick={save} disabled={busy} className={btnGhost}>Lưu nháp</button>
            <button onClick={finish} disabled={busy || counted === 0} className={btnPrimary}>Hoàn tất kiểm kê</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <Err msg={error} />
      <div className={`${card} p-5`}>
        <h2 className="font-bold text-gray-900 mb-1">Bắt đầu đợt kiểm kê mới</h2>
        <p className="text-xs text-gray-500 mb-3">Hệ thống chụp lại số liệu sổ sách hiện tại, sau đó bạn nhập số đếm thực tế từng thiết bị. Có thể lưu nháp và làm tiếp sau.</p>
        <div className="flex flex-wrap gap-3 items-end">
          <div><label className={label} htmlFor="au-sub">Phạm vi</label>
            <select id="au-sub" className={fieldBase} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Toàn bộ kho</option>{subjects.map((s) => <option key={s.id} value={s.id}>Môn {s.name}</option>)}
            </select>
          </div>
          <button onClick={start} disabled={busy} className={btnPrimary}>Bắt đầu kiểm kê</button>
        </div>
      </div>
      <div className={`${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Các đợt kiểm kê</h2></div>
        {list === null ? <LoadingSkeleton /> : list.length === 0 ? <EmptyState title="Chưa có đợt kiểm kê nào" hint="Chọn phạm vi phía trên để bắt đầu kiểm kê." /> : (
          <ul className="divide-y divide-gray-50">
            {list.map((a) => (
              <li key={a.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-gray-900">
                    {a.title}{" "}
                    <span className={`ml-2 px-2 py-0.5 rounded-full text-xs font-bold ${a.status === "Hoàn tất" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>{a.status}</span>
                    {a.approvalStatus && (
                      <span className={`ml-1.5 px-2 py-0.5 rounded-full text-xs font-bold ${a.approvalStatus === "Đã duyệt" ? "bg-blue-50 text-blue-700" : a.approvalStatus === "Yêu cầu đối soát" ? "bg-rose-50 text-rose-700" : "bg-gray-100 text-gray-700"}`}>{a.approvalStatus}</span>
                    )}
                  </div>
                  <div className="text-xs text-gray-500">{a.subjectId ? subjects.find((s) => s.id === a.subjectId)?.name : "Toàn bộ kho"} · {a.countedCount}/{a.itemCount} thiết bị · {a.createdBy} · {fmtTime(a.finishedAt || a.createdAt)}
                    {a.summary && ` · thiếu ${a.summary.missing}, thừa ${a.summary.surplus}`}
                    {a.approvalStatus === "Yêu cầu đối soát" && a.approvalNote ? ` · BGH: ${a.approvalNote}` : ""}</div>
                </div>
                <button onClick={async () => setCurrent(await fetchAudit(a.id))} className={btnGhost}>{a.status === "Hoàn tất" ? "Xem biên bản" : "Tiếp tục"}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

// BẢO TRÌ / BẢO DƯỠNG
export function MaintenanceTab({ subjects, runningOnly = false }: { subjects: Subject[]; runningOnly?: boolean }) {
  const [inventory, setInventory] = useState<Equipment[]>([])
  const [list, setList] = useState<Maintenance[] | null>(null)
  const [tab, setTab] = useState<"create" | "list">(runningOnly ? "list" : "create")
  const [eqQ, setEqQ] = useState("")
  const [listQ, setListQ] = useState("")
  const [f, setF] = useState({ equipmentId: "", quantity: 1, source: "broken", kind: "Sửa chữa", content: "", vendor: "", date: todayIso(), assetIds: [] as string[] })
  const [done, setDone] = useState<Maintenance | null>(null)
  const [res, setRes] = useState({ repaired: 0, disposed: 0, cost: 0, note: "" })
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    fetchInventory().then(setInventory).catch(() => {})
    fetchMaintenance().then(setList).catch((e) => setError(e.message))
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!done) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDone(null) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [done])
  const eq = inventory.find((e) => e.id === f.equipmentId)
  const [limits, setLimits] = useState<{ id: string; good: number; broken: number; held: number }>()
  useEffect(() => {
    let active = true
    setLimits(undefined)
    if (eq) fetchMaintenanceLimits(eq.id)
      .then(data => { if (active) setLimits({ ...data, id: eq.id }) })
      .catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [eq])
  const available = limits && limits.id === eq?.id ? limits : undefined
  const maxQty = (f.source === "good" ? available?.good : available?.broken) ?? 0
  const [issues, setIssues] = useState<EquipmentIssue[]>([])
  const [mDlg, setMDlg] = useState<ConfirmDialogState | null>(null)
  const loadIssues = useCallback(() => { fetchIssues().then(setIssues).catch(() => {}) }, [])
  useEffect(() => { loadIssues() }, [loadIssues])
  const resolve = (i: EquipmentIssue, accept: boolean, createMaint = false) => {
    if (accept) {
      setError("")
      resolveIssue(i.id, true, "", createMaint)
        .then(() => {
          if (i.recordId) {
            showToast("Đã ghi nhận sự cố. Hãy đối chiếu trên phiếu khi nhận trả.")
            loadIssues(); load()
            return
          }
          if (createMaint) {
            showToast(`Đã xác nhận hỏng và lập phiếu sửa chữa cho ${i.quantity} “${i.name}”`)
            loadIssues(); load()
            return
          }
          setF((cur) => ({ ...cur, equipmentId: i.equipmentId, quantity: i.quantity, source: "broken", kind: "Sửa chữa", content: i.note || cur.content, assetIds: [] }))
          setTab("create")
          showToast(`Đã xác nhận hỏng ${i.quantity} “${i.name}” — đã điền sẵn biểu mẫu gửi sửa`)
          loadIssues(); load()
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Lỗi"))
      return
    }
    setMDlg({
      title: "Không xác nhận báo hỏng",
      inputLabel: "Lý do không xác nhận",
      required: true,
      onConfirm: async (note) => { await resolveIssue(i.id, false, note); loadIssues(); load() },
    })
  }
  const pendingIssues = issues.filter((i) => i.status === "Chờ xử lý")

  const create = async () => {
    setBusy(true); setError("")
    try {
      const { assetIds, ...rest } = f
      await createMaintenance({ ...rest, date: isoToVn(f.date), ...(assetIds.length ? { assetIds } : {}) })
      setF({ ...f, equipmentId: "", quantity: 1, content: "", vendor: "", assetIds: [] })
      showToast("Đã lập phiếu bảo trì")
      setTab("list")
      load()
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const complete = async () => {
    if (!done) return
    setBusy(true); setError("")
    try { await completeMaintenance(done.id, res); setDone(null); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const requested = (list || []).filter((m) => m.status === "Đề nghị bảo trì")
  const runningAll = (list || []).filter((m) => m.status === "Đang thực hiện")
  const finishedAll = (list || []).filter((m) => m.status === "Hoàn thành")
  const sourceInventory = inventory.filter((e) => e.id === f.equipmentId || (f.source === "broken" ? e.qtyBroken > 0 : e.qtyGood > 0))
  const fq = fold(eqQ.trim())
  const filteredInventory = fq ? sourceInventory.filter((e) => e.id === f.equipmentId || fold(`${e.name} ${e.id} ${e.location || ""}`).includes(fq)) : sourceInventory
  const lq = fold(listQ.trim())
  const running = lq ? runningAll.filter((m) => fold(`${m.name} ${m.vendor} ${m.content} ${m.kind}`).includes(lq)) : runningAll
  const finished = lq ? finishedAll.filter((m) => fold(`${m.name} ${m.vendor} ${m.content} ${m.resultNote || ""} ${m.kind}`).includes(lq)) : finishedAll
  const totalCost = finishedAll.reduce((s, m) => s + (m.cost || 0), 0)
  const broken = inventory.filter((e) => e.qtyBroken > 0)

  const handleMaintRequest = (m: Maintenance, accept: boolean) => {
    if (accept) {
      setError("")
      acceptMaintenance(m.id, true, { source: m.kind === "Bảo dưỡng" ? "good" : "broken" })
        .then(() => { showToast(`Đã tiếp nhận và chuyển “${m.name}” sang đang sửa`); load() })
        .catch((e) => setError(e instanceof Error ? e.message : "Lỗi tiếp nhận đề nghị"))
      return
    }
    setMDlg({
      title: "Từ chối đề nghị bảo trì",
      inputLabel: "Lý do từ chối",
      required: true,
      onConfirm: async (note) => { await acceptMaintenance(m.id, false, { note }); load() },
    })
  }

  return (
    <div className="space-y-5">
    <ConfirmDialog state={mDlg} onClose={() => setMDlg(null)} />
    {requested.length > 0 && (
      <section className={`${card} overflow-hidden border-indigo-200`}>
        <div className="px-5 py-3.5 border-b border-gray-100 bg-indigo-50/70">
          <h2 className="font-semibold text-gray-900">Đề nghị bảo trì từ tổ chuyên môn ({requested.length})</h2>
          <p className="text-xs text-gray-600">Tiếp nhận sẽ kiểm tra tồn kho và chuyển số lượng tương ứng sang “đang sửa”.</p>
        </div>
        <ul className="divide-y divide-gray-50">
          {requested.map((m) => (
            <li key={m.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium text-gray-900">{m.name} × {m.quantity} · {m.kind}</div>
                <div className="text-xs text-gray-500">{m.requestedBy || m.createdBy} · {m.date} · {m.content}</div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => handleMaintRequest(m, false)} className={btnGhost}>Từ chối</button>
                <button type="button" onClick={() => handleMaintRequest(m, true)} className={btnPrimary}>Tiếp nhận & Gửi sửa</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    )}
    {pendingIssues.length > 0 && (
      <section className={`${card} overflow-hidden border-amber-200`}>
        <div className="px-5 py-3.5 border-b border-gray-100 bg-amber-50"><h2 className="font-semibold text-gray-900">Báo sự cố chờ xử lý ({pendingIssues.length})</h2><p className="text-xs text-gray-600">Sự cố từ phiếu đang mượn được đối chiếu khi nhận trả. Báo hỏng trực tiếp có thể chuyển thiết bị sang nhóm hỏng để gửi sửa.</p></div>
        <ul className="divide-y divide-gray-50">{pendingIssues.map((i) => (
          <li key={i.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="min-w-0"><div className="font-medium text-gray-900">{i.name} × {i.quantity} · {i.kind || "Hỏng"}{i.recordCode && ` · ${i.recordCode}`}</div><div className="text-xs text-gray-500">{i.reporterName} · {fmtTime(i.createdAt)} · {i.note}</div></div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => resolve(i, false)} className={btnGhost}>Không xác nhận</button>
              <button onClick={() => resolve(i, true)} className={btnGhost}>{i.recordId ? "Ghi nhận sự cố" : "Xác nhận hỏng"}</button>
              {!i.recordId && <button onClick={() => resolve(i, true, true)} className={btnPrimary}>Xác nhận & Gửi sửa ngay</button>}
            </div>
          </li>
        ))}</ul>
      </section>
    )}

    <div role="tablist" aria-label="Chế độ bảo trì" className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
      <button type="button" role="tab" aria-selected={tab === "create"} onClick={() => setTab("create")} className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === "create" ? "bg-[#14264b] text-white" : "bg-white border border-[#e5e2da] text-gray-700 hover:bg-gray-50"}`}>
        Lập phiếu
      </button>
      <button type="button" role="tab" aria-selected={tab === "list"} onClick={() => setTab("list")} className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === "list" ? "bg-[#14264b] text-white" : "bg-white border border-[#e5e2da] text-gray-700 hover:bg-gray-50"}`}>
        Danh sách ({runningAll.length} đang sửa · {finishedAll.length} xong)
      </button>
    </div>

    {tab === "create" ? (
      <div className={`${card} p-6 max-w-4xl`}>
        <h2 className="font-bold text-gray-900 mb-1">Gửi bảo trì / bảo dưỡng</h2>
        <p className="text-xs text-gray-500 mb-4">Thiết bị gửi đi chuyển sang trạng thái “đang sửa”, không cho mượn được cho đến khi hoàn thành.</p>
        <Err msg={error} />
        {broken.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mb-4 space-y-2">
            <p className="text-xs font-medium text-amber-800">Đang có {broken.reduce((s, e) => s + e.qtyBroken, 0)} thiết bị hỏng chờ xử lý ({broken.length} loại) — bấm để chọn nhanh:</p>
            <div className="flex flex-wrap gap-1.5">
              {broken.map((e) => {
                const selected = f.equipmentId === e.id
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      setEqQ("")
                      setF((cur) => ({ ...cur, kind: "Sửa chữa", source: "broken", equipmentId: e.id, quantity: e.qtyBroken, assetIds: [] }))
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${selected ? "bg-amber-700 text-white border-amber-700" : "bg-white text-amber-900 border-amber-300 hover:bg-amber-100"}`}
                  >
                    {e.name} ({e.qtyBroken})
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className={label} htmlFor="m-kind">Loại công việc</label><select id="m-kind" className={field} value={f.kind} onChange={(e) => setF({ ...f, quantity: 1, kind: e.target.value, source: e.target.value === "Bảo dưỡng" ? "good" : "broken" })}><option>Sửa chữa</option><option>Bảo dưỡng</option></select></div>
            <div><label className={label} htmlFor="m-date">Ngày gửi</label><input id="m-date" type="date" className={field} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="m-eq-search">Tìm thiết bị (không cần dấu)</label>
              <input id="m-eq-search" type="search" className={field} placeholder="Gõ tên, mã hoặc vị trí…" value={eqQ} onChange={(e) => setEqQ(e.target.value)} />
            </div>
            <div>
              <label className={label} htmlFor="m-eq">Thiết bị *</label>
              <select id="m-eq" className={field} value={f.equipmentId} onChange={(e) => setF({ ...f, quantity: 1, equipmentId: e.target.value, assetIds: [] })}>
                <option value="">Chọn thiết bị… ({filteredInventory.length} mục)</option>
                {subjects.map((s) => {
                  const subItems = filteredInventory.filter((e) => e.subjectId === s.id)
                  return subItems.length > 0 ? (
                    <optgroup key={s.id} label={s.name}>{subItems.map((e) => <option key={e.id} value={e.id}>{e.name} (tốt {e.qtyGood}, hỏng {e.qtyBroken})</option>)}</optgroup>
                  ) : null
                })}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><span className={label}>Lấy từ nhóm</span>
              <div className="flex flex-wrap gap-4 text-sm pt-2">
                <label className="flex items-center gap-1.5"><input type="radio" checked={f.source === "broken"} onChange={() => setF({ ...f, quantity: 1, source: "broken" })} />Đang hỏng</label>
                <label className="flex items-center gap-1.5"><input type="radio" checked={f.source === "good"} onChange={() => setF({ ...f, quantity: 1, source: "good" })} />Đang tốt</label>
              </div>
            </div>
            <div><label className={label} htmlFor="m-qty">Số lượng {eq && `(tối đa ${maxQty})`}</label><input id="m-qty" type="number" min={1} max={maxQty || undefined} className={field} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></div>
          </div>
          {eq && available && <p role="status" className="text-sm text-gray-700">
            {f.source === "good" && available.held > 0 && "Đang mượn hoặc giữ lịch: " + available.held + ". "}
            {maxQty === 0 ? "Không còn thiết bị có thể gửi từ nhóm này." : f.quantity > maxQty ? "Chỉ có thể gửi tối đa " + maxQty + "." : ""}
          </p>}
          {!!eq?.assets?.length && (
            <div>
              <span className={label}>Chọn tem từng chiếc (tùy chọn, tối đa {f.quantity})</span>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {eq.assets.map((a) => {
                  const checked = f.assetIds.includes(a.id)
                  const disabled = !checked && f.assetIds.length >= f.quantity
                  return (
                    <label key={a.id} className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs cursor-pointer ${checked ? "bg-[#14264b] text-white border-[#14264b]" : disabled ? "bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed" : "bg-white text-gray-800 border-gray-300 hover:bg-gray-50"}`}>
                      <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={() => setF((prev) => ({
                        ...prev,
                        assetIds: checked ? prev.assetIds.filter((x) => x !== a.id) : [...prev.assetIds, a.id],
                      }))} />
                      <span className="font-mono font-semibold">{a.id}</span>
                      <span className="opacity-80">· {a.serialNo}</span>
                    </label>
                  )
                })}
              </div>
              {f.assetIds.length > f.quantity && (
                <p role="alert" className="text-xs text-rose-700 mt-1.5">
                  Đã chọn {f.assetIds.length} tem, vượt số lượng {f.quantity}. Hãy bỏ bớt tem hoặc tăng số lượng.
                </p>
              )}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className={label} htmlFor="m-content">Nội dung</label><input id="m-content" className={field} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} placeholder="VD: thay bóng đèn, hiệu chỉnh vạch chia" /></div>
            <div><label className={label} htmlFor="m-vendor">Đơn vị thực hiện</label><input id="m-vendor" className={field} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} placeholder="VD: Tổ Vật lí / Công ty…" /></div>
          </div>
        </div>
        <div className="flex justify-end mt-5"><button onClick={create} disabled={busy || !f.equipmentId || f.quantity > maxQty || f.assetIds.length > f.quantity} className={btnPrimary}>Gửi bảo trì</button></div>
      </div>
    ) : (
      <div className="space-y-6">
        <Err msg={error} />
        <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
          <input
            type="search"
            aria-label="Tìm phiếu bảo trì không dấu"
            className="w-full sm:w-80 border border-[#e5e2da] rounded-lg px-4 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50"
            placeholder="Tìm thiết bị, đơn vị, nội dung (không dấu)…"
            value={listQ}
            onChange={(e) => setListQ(e.target.value)}
          />
          <span className="text-sm text-gray-500">Tổng chi phí hoàn thành: <strong className="text-gray-800">{money(totalCost)}</strong></span>
        </div>
        <div className={`${card} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Đang thực hiện ({running.length})</h2></div>
          {running.length === 0 ? <p className="p-6 text-center text-sm text-gray-500">{lq ? "Không có phiếu đang thực hiện khớp bộ lọc" : "Không có thiết bị nào đang bảo trì"}</p> : (
            <ul className="divide-y divide-gray-50">
              {running.map((m) => (
                <li key={m.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div><div className="font-medium text-gray-900">{m.name} × {m.quantity}</div><div className="text-xs text-gray-500">{m.kind} · gửi {m.date}{m.vendor ? ` · ${m.vendor}` : ""}{m.content ? ` · ${m.content}` : ""}{m.assetIds?.length ? ` · Tem: ${m.assetIds.join(", ")}` : ""}</div></div>
                  <button onClick={() => { setDone(m); setRes({ repaired: m.quantity, disposed: 0, cost: 0, note: "" }) }} className={btnPrimary}>Hoàn thành</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={`${card} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-gray-100 flex justify-between"><h2 className="font-bold text-gray-900">Đã hoàn thành ({finished.length})</h2></div>
          {runningOnly ? <p className="p-6 text-center text-sm text-gray-500">Đang lọc phiếu đang thực hiện</p> : finished.length === 0 ? <p className="p-6 text-center text-sm text-gray-500">{lq ? "Không có phiếu đã hoàn thành khớp bộ lọc" : "Chưa có"}</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[520px]">
              <thead><tr className="bg-gray-50">{["Thiết bị", "Thời gian", "Kết quả", "Chi phí", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-50">{finished.map((m) => (
                <tr key={m.id}><td className="px-4 py-3 font-medium min-w-[200px]">{m.name}{m.resultNote && <div className="text-xs text-gray-500">{m.resultNote}</div>}</td><td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap"><div className="font-medium text-gray-700">{m.kind}</div>{m.date} → {m.finishedOn}</td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap"><div className="text-green-700 font-semibold">{m.repaired} sửa được</div>{m.proposedDisposal ? <div className="text-amber-700 font-semibold">{m.proposedDisposal} đề nghị thanh lý</div> : null}{(m.disposed || !m.proposedDisposal) ? <div className={m.disposed ? "text-rose-600 font-semibold" : "text-gray-500"}>{m.disposed || 0} thanh lý</div> : null}</td><td className="px-4 py-3 whitespace-nowrap">{money(m.cost)}</td><td className="px-4 py-3 whitespace-nowrap"><button onClick={() => printDamageMinutes(m, inventory.find((e) => e.id === m.equipmentId))} className="text-xs font-semibold text-[#14264b] hover:underline whitespace-nowrap">In biên bản</button></td></tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      </div>
    )}

    {done && (
      <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) setDone(null) }}>
        <div role="dialog" aria-modal="true" aria-label="Hoàn thành bảo trì" className="bg-white rounded-lg shadow-2xl w-full max-w-md p-5">
          <h2 className="font-bold text-gray-900 mb-1">Hoàn thành: {done.name} × {done.quantity}</h2>
          <p className="text-xs text-gray-500 mb-4">Thiết bị sửa được quay về nhóm “tốt”; không sửa được sẽ chuyển về nhóm “hỏng” và tạo đề nghị thanh lý chờ Ban giám hiệu duyệt.</p>
          <Err msg={error} />
          <div className="grid grid-cols-3 gap-3 mb-3">
            <div><label className={label} htmlFor="c-rep">Sửa được</label><input id="c-rep" type="number" min={0} max={done.quantity} className={field} value={res.repaired} onChange={(e) => { const v = Math.min(done.quantity, Math.max(0, Math.floor(Number(e.target.value) || 0))); setRes({ ...res, repaired: v, disposed: done.quantity - v }) }} /></div>
            <div><label className={label} htmlFor="c-dis">Không sửa được</label><input id="c-dis" type="number" min={0} max={done.quantity} className={field} value={res.disposed} onChange={(e) => { const v = Math.min(done.quantity, Math.max(0, Math.floor(Number(e.target.value) || 0))); setRes({ ...res, disposed: v, repaired: done.quantity - v }) }} /></div>
            <div><label className={label} htmlFor="c-cost">Chi phí (đ)</label><input id="c-cost" type="number" min={0} className={field} value={res.cost} onChange={(e) => setRes({ ...res, cost: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></div>
          </div>
          <div className="mb-4"><label className={label} htmlFor="c-note">Kết quả / ghi chú</label><input id="c-note" className={field} value={res.note} onChange={(e) => setRes({ ...res, note: e.target.value })} /></div>
          <div className="flex justify-end gap-2"><button onClick={() => setDone(null)} className={btnGhost}>Hủy</button><button onClick={complete} disabled={busy} className={btnPrimary}>Lưu</button></div>
        </div>
      </div>
    )}
    </div>
  )
}

// BÁO CÁO TỔNG HỢP
function presets(schoolYear?: string) {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth()
  const iso = (d: Date) => d.toLocaleDateString("sv-SE")
  const syStart = schoolYear ? Number(schoolYear.slice(0, 4)) : (m >= 8 ? y : y - 1)
  return [
    { k: "month", l: "Tháng này", from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) },
    { k: "hk1", l: "Học kỳ I", from: `${syStart}-09-01`, to: `${syStart + 1}-01-15` },
    { k: "hk2", l: "Học kỳ II", from: `${syStart + 1}-01-16`, to: `${syStart + 1}-05-31` },
    { k: "year", l: `Năm học ${syStart}–${syStart + 1}`, from: `${syStart}-09-01`, to: `${syStart + 1}-08-31` },
  ]
}

export function ReportsTab({ initialFilter = "" }: { initialFilter?: string }) {
  const [schoolYear, setSchoolYear] = useState<string>()
  const ps = useMemo(() => presets(schoolYear), [schoolYear])
  const initialPeriod = initialFilter === "month" ? ps[0] : ps[3]
  const [from, setFrom] = useState(initialPeriod.from)
  const [to, setTo] = useState(initialPeriod.to)
  useEffect(() => {
    let active = true
    fetchSchoolConfig().then((cfg) => {
      if (!active) return
      setSchoolYear(cfg.schoolYear)
      if (initialFilter === "month") return
      const defaultYear = presets()[3]
      const configuredYear = presets(cfg.schoolYear)[3]
      setFrom((old) => old === defaultYear.from ? configuredYear.from : old)
      setTo((old) => old === defaultYear.to ? configuredYear.to : old)
    }).catch(() => {})
    return () => { active = false }
  }, [initialFilter])
  const [r, setR] = useState<Report | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const reqSeqRef = useRef(0)
  const rangeValid = Boolean(from && to && from <= to)
  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current
    if (!rangeValid) {
      setBusy(false)
      setError("Khoảng ngày không hợp lệ: Từ ngày phải nhỏ hơn hoặc bằng Đến ngày.")
      return
    }
    setBusy(true); setError("")
    try {
      const data = await fetchReport(isoToVn(from), isoToVn(to))
      if (seq !== reqSeqRef.current) return
      setR(data)
    } catch (e) {
      if (seq !== reqSeqRef.current) return
      setError(e instanceof Error ? e.message : "Lỗi")
    } finally {
      if (seq === reqSeqRef.current) setBusy(false)
    }
  }, [from, to, rangeValid])
  useEffect(() => { load() }, [load])

  const qs = r?.qualityStats as { extensionCount?: number; earlyReturnCount?: number; feedbackCount?: number; feedbackByCondition?: Record<string, number> } | undefined
  const loadedMatchesRange = Boolean(r && rangeValid && r.from === isoToVn(from) && r.to === isoToVn(to))
  const showReport = Boolean(r && loadedMatchesRange && !error && rangeValid)
  const canExport = Boolean(showReport && !busy)

  const doExport = () => {
    if (!canExport || !r) return
    const summaryRows: Record<string, ExcelValue>[] = [
      { "Chỉ tiêu": "Kỳ báo cáo", "Giá trị": `${r.from} – ${r.to}` },
      { "Chỉ tiêu": "Tổng số phiếu mượn", "Giá trị": numCell(r.summary.records || 0, "#,##0") },
      { "Chỉ tiêu": "Chờ duyệt / Đang mượn / Đã trả / Từ chối", "Giá trị": `${r.summary.pending} / ${r.summary.borrowing} / ${r.summary.returned} / ${r.summary.rejected}` },
      { "Chỉ tiêu": "Số giáo viên mượn", "Giá trị": numCell(r.summary.teachers || 0, "#,##0") },
      { "Chỉ tiêu": "Số lần trả trễ", "Giá trị": numCell(r.summary.lateReturns || 0, "#,##0") },
      { "Chỉ tiêu": "Đang quá hạn (thời điểm xuất)", "Giá trị": numCell(r.summary.overdueNow || 0, "#,##0") },
      { "Chỉ tiêu": "Thiết bị hỏng / mất khi trả", "Giá trị": `${r.summary.damaged} / ${r.summary.lost}` },
      { "Chỉ tiêu": "Giá trị bồi thường (đ)", "Giá trị": numCell(r.summary.compensation || 0, "#,##0") },
      { "Chỉ tiêu": "Chi mua mới (đ)", "Giá trị": numCell(r.summary.purchaseTotal || 0, "#,##0") },
      { "Chỉ tiêu": "Chi bảo trì (đ)", "Giá trị": numCell(r.summary.maintenanceCost || 0, "#,##0") },
      { "Chỉ tiêu": "Giá trị ghi giảm (đ)", "Giá trị": numCell(r.summary.disposedValue || 0, "#,##0") },
      { "Chỉ tiêu": "Giá trị tài sản hiện tại (đ)", "Giá trị": numCell(r.summary.inventoryValue || 0, "#,##0") },
    ]
    if (qs) {
      summaryRows.push(
        { "Chỉ tiêu": "Số lần gia hạn", "Giá trị": numCell(qs.extensionCount ?? 0, "#,##0") },
        { "Chỉ tiêu": "Số phiếu báo trả sớm", "Giá trị": numCell(qs.earlyReturnCount ?? 0, "#,##0") },
        { "Chỉ tiêu": "Đánh giá sau sử dụng (Tốt / Cần kiểm tra / Hỏng nhẹ)", "Giá trị": `${qs.feedbackByCondition?.["Tốt"] ?? 0} / ${qs.feedbackByCondition?.["Cần kiểm tra"] ?? 0} / ${qs.feedbackByCondition?.["Hỏng nhẹ"] ?? 0}` },
      )
    }

    const bySubjList = (r.bySubject || []) as Report[]
    const bySubjectRows: Record<string, ExcelValue>[] = bySubjList.map((s) => ({
      "Môn": s.name,
      "Số phiếu": numCell(s.count || 0, "#,##0"),
      "Tổng số lượng": numCell(s.quantity || 0, "#,##0"),
      "Bị từ chối": numCell(s.rejected || 0, "#,##0"),
    }))
    if (bySubjectRows.length) {
      const n = bySubjectRows.length + 1
      const cCnt = colLetter(1), cQty = colLetter(2), cRej = colLetter(3)
      bySubjectRows.push({
        "Môn": "Tổng cộng",
        "Số phiếu": formulaCell(`SUM(${cCnt}2:${cCnt}${n})`, bySubjList.reduce((a, s) => a + (s.count || 0), 0), "#,##0"),
        "Tổng số lượng": formulaCell(`SUM(${cQty}2:${cQty}${n})`, bySubjList.reduce((a, s) => a + (s.quantity || 0), 0), "#,##0"),
        "Bị từ chối": formulaCell(`SUM(${cRej}2:${cRej}${n})`, bySubjList.reduce((a, s) => a + (s.rejected || 0), 0), "#,##0"),
      })
    }

    const byGroupList = (r.byGroup || []) as Report[]
    const byGroupRows: Record<string, ExcelValue>[] = byGroupList.map((g) => ({
      "Tổ chuyên môn": g.group,
      "Lượt mượn": numCell(g.records || 0, "#,##0"),
      "Số giáo viên": numCell(g.teachers || 0, "#,##0"),
      "Tiết thực hành": numCell(g.practice || 0, "#,##0"),
      "Tiết biểu diễn": numCell(g.demo || 0, "#,##0"),
      "Trả trễ": numCell(g.late || 0, "#,##0"),
      "Hỏng": numCell(g.damaged || 0, "#,##0"),
      "Mất": numCell(g.lost || 0, "#,##0"),
    }))
    if (byGroupRows.length) {
      const n = byGroupRows.length + 1
      const cRec = colLetter(1), cPrac = colLetter(3), cDemo = colLetter(4), cLate = colLetter(5), cDmg = colLetter(6), cLost = colLetter(7)
      byGroupRows.push({
        "Tổ chuyên môn": "Tổng cộng",
        "Lượt mượn": formulaCell(`SUM(${cRec}2:${cRec}${n})`, byGroupList.reduce((a, g) => a + (g.records || 0), 0), "#,##0"),
        "Số giáo viên": "",
        "Tiết thực hành": formulaCell(`SUM(${cPrac}2:${cPrac}${n})`, byGroupList.reduce((a, g) => a + (g.practice || 0), 0), "#,##0"),
        "Tiết biểu diễn": formulaCell(`SUM(${cDemo}2:${cDemo}${n})`, byGroupList.reduce((a, g) => a + (g.demo || 0), 0), "#,##0"),
        "Trả trễ": formulaCell(`SUM(${cLate}2:${cLate}${n})`, byGroupList.reduce((a, g) => a + (g.late || 0), 0), "#,##0"),
        "Hỏng": formulaCell(`SUM(${cDmg}2:${cDmg}${n})`, byGroupList.reduce((a, g) => a + (g.damaged || 0), 0), "#,##0"),
        "Mất": formulaCell(`SUM(${cLost}2:${cLost}${n})`, byGroupList.reduce((a, g) => a + (g.lost || 0), 0), "#,##0"),
      })
    }

    const usageList = (r.usageBySubject || []) as Report[]
    const cUsageP = colLetter(2), cUsageD = colLetter(3), cUsageTot = colLetter(4)
    const usageRows: Record<string, ExcelValue>[] = usageList.map((u, idx) => {
      const row = idx + 2
      return {
        "Tổ bộ môn": u.group,
        "Môn": u.name,
        "Số tiết thực hành": numCell(u.practice || 0, "#,##0"),
        "Số tiết biểu diễn": numCell(u.demo || 0, "#,##0"),
        "Tổng": formulaCell(`${cUsageP}${row}+${cUsageD}${row}`, (u.practice || 0) + (u.demo || 0), "#,##0"),
      }
    })
    if (usageRows.length) {
      const n = usageRows.length + 1
      const sumP = usageList.reduce((a, u) => a + (u.practice || 0), 0)
      const sumD = usageList.reduce((a, u) => a + (u.demo || 0), 0)
      usageRows.push({
        "Tổ bộ môn": "Tổng cộng",
        "Môn": "",
        "Số tiết thực hành": formulaCell(`SUM(${cUsageP}2:${cUsageP}${n})`, sumP, "#,##0"),
        "Số tiết biểu diễn": formulaCell(`SUM(${cUsageD}2:${cUsageD}${n})`, sumD, "#,##0"),
        "Tổng": formulaCell(`SUM(${cUsageTot}2:${cUsageTot}${n})`, sumP + sumD, "#,##0"),
      })
    }

    const invList = (r.inventory || []) as Report[]
    const cInvG = colLetter(2), cInvB = colLetter(3), cInvR = colLetter(4), cInvL = colLetter(5), cInvD = colLetter(6), cInvP = colLetter(7), cInvA = colLetter(8)
    const invRows: Record<string, ExcelValue>[] = invList.map((e, idx) => {
      const row = idx + 2
      const val = ((e.good || 0) + (e.broken || 0) + (e.repair || 0)) * (e.unitPrice || 0)
      return {
        "Thiết bị": e.name,
        "Môn": e.subject,
        "Tốt": numCell(e.good || 0, "#,##0"),
        "Hỏng": numCell(e.broken || 0, "#,##0"),
        "Đang sửa": numCell(e.repair || 0, "#,##0"),
        "Mất": numCell(e.lost || 0, "#,##0"),
        "Đã thanh lý": numCell(e.disposed || 0, "#,##0"),
        "Đơn giá (đ)": numCell(e.unitPrice || 0, "#,##0"),
        "Thành tiền (đ)": formulaCell(`(${cInvG}${row}+${cInvB}${row}+${cInvR}${row})*${cInvP}${row}`, val, "#,##0"),
        "Vị trí": e.location || "",
      }
    })
    if (invRows.length) {
      const n = invRows.length + 1
      invRows.push({
        "Thiết bị": "Tổng cộng",
        "Môn": "",
        "Tốt": formulaCell(`SUM(${cInvG}2:${cInvG}${n})`, invList.reduce((a, e) => a + (e.good || 0), 0), "#,##0"),
        "Hỏng": formulaCell(`SUM(${cInvB}2:${cInvB}${n})`, invList.reduce((a, e) => a + (e.broken || 0), 0), "#,##0"),
        "Đang sửa": formulaCell(`SUM(${cInvR}2:${cInvR}${n})`, invList.reduce((a, e) => a + (e.repair || 0), 0), "#,##0"),
        "Mất": formulaCell(`SUM(${cInvL}2:${cInvL}${n})`, invList.reduce((a, e) => a + (e.lost || 0), 0), "#,##0"),
        "Đã thanh lý": formulaCell(`SUM(${cInvD}2:${cInvD}${n})`, invList.reduce((a, e) => a + (e.disposed || 0), 0), "#,##0"),
        "Đơn giá (đ)": "",
        "Thành tiền (đ)": formulaCell(`SUM(${cInvA}2:${cInvA}${n})`, invList.reduce((a, e) => a + ((e.good || 0) + (e.broken || 0) + (e.repair || 0)) * (e.unitPrice || 0), 0), "#,##0"),
        "Vị trí": "",
      })
    }

    const purchFlat = ((r.purchases || []) as Report[]).flatMap((p) => (p.items || []).map((it: Report) => ({ p, it })))
    const cPurQ = colLetter(3), cPurP = colLetter(4), cPurA = colLetter(5)
    const purchRows: Record<string, ExcelValue>[] = purchFlat.map(({ p, it }, idx) => {
      const row = idx + 2
      const qty = it.quantity || 0
      const price = it.unitPrice || 0
      const computed = qty * price
      const amt = it.amount ?? computed
      return {
        "Ngày": p.date,
        "Nhà cung cấp": p.supplier,
        "Thiết bị": it.name,
        "Số lượng": numCell(qty, "#,##0"),
        "Đơn giá (đ)": numCell(price, "#,##0"),
        "Thành tiền (đ)": amt === computed ? formulaCell(`${cPurQ}${row}*${cPurP}${row}`, computed, "#,##0") : numCell(amt, "#,##0"),
        "Người lập": p.createdBy || "",
      }
    })
    if (purchRows.length) {
      const n = purchRows.length + 1
      purchRows.push({
        "Ngày": "",
        "Nhà cung cấp": "",
        "Thiết bị": "Tổng cộng",
        "Số lượng": formulaCell(`SUM(${cPurQ}2:${cPurQ}${n})`, purchFlat.reduce((a, { it }) => a + (it.quantity || 0), 0), "#,##0"),
        "Đơn giá (đ)": "",
        "Thành tiền (đ)": formulaCell(`SUM(${cPurA}2:${cPurA}${n})`, purchFlat.reduce((a, { it }) => a + (it.amount ?? (it.quantity || 0) * (it.unitPrice || 0)), 0), "#,##0"),
        "Người lập": "",
      })
    }

    const maintList = (r.maintenance || []) as Report[]
    const maintRows: Record<string, ExcelValue>[] = maintList.map((m) => ({
      "Ngày gửi": m.date,
      "Thiết bị": m.name,
      "Số lượng": numCell(m.quantity || 0, "#,##0"),
      "Loại": m.kind,
      "Nội dung": m.content || "",
      "Đơn vị": m.vendor || "",
      "Trạng thái": m.status,
      "Sửa được": m.repaired == null ? "" : numCell(m.repaired, "#,##0"),
      "Đề nghị thanh lý": m.proposedDisposal == null ? "" : numCell(m.proposedDisposal, "#,##0"),
      "Đã thanh lý trực tiếp": m.disposed == null ? "" : numCell(m.disposed, "#,##0"),
      "Chi phí (đ)": numCell(m.cost || 0, "#,##0"),
    }))
    if (maintRows.length) {
      const n = maintRows.length + 1
      const cMQ = colLetter(2), cMRep = colLetter(7), cMProp = colLetter(8), cMDisp = colLetter(9), cMCost = colLetter(10)
      maintRows.push({
        "Ngày gửi": "",
        "Thiết bị": "Tổng cộng",
        "Số lượng": formulaCell(`SUM(${cMQ}2:${cMQ}${n})`, maintList.reduce((a, m) => a + (m.quantity || 0), 0), "#,##0"),
        "Loại": "",
        "Nội dung": "",
        "Đơn vị": "",
        "Trạng thái": "",
        "Sửa được": formulaCell(`SUM(${cMRep}2:${cMRep}${n})`, maintList.reduce((a, m) => a + (m.repaired || 0), 0), "#,##0"),
        "Đề nghị thanh lý": formulaCell(`SUM(${cMProp}2:${cMProp}${n})`, maintList.reduce((a, m) => a + (m.proposedDisposal || 0), 0), "#,##0"),
        "Đã thanh lý trực tiếp": formulaCell(`SUM(${cMDisp}2:${cMDisp}${n})`, maintList.reduce((a, m) => a + (m.disposed || 0), 0), "#,##0"),
        "Chi phí (đ)": formulaCell(`SUM(${cMCost}2:${cMCost}${n})`, maintList.reduce((a, m) => a + (m.cost || 0), 0), "#,##0"),
      })
    }

    exportExcel(`Bao-cao-thiet-bi_${r.from.replace(/\//g, "-")}_${r.to.replace(/\//g, "-")}.xlsx`, [
      { name: "Tổng hợp", rows: summaryRows },
      { name: "Theo môn", rows: bySubjectRows },
      { name: "Theo tổ chuyên môn", rows: byGroupRows },
      { name: "Theo thiết bị", rows: r.byEquipment.map((e: Report, i: number) => ({ "Hạng": i + 1, "Thiết bị": e.name, "Số lượt mượn": numCell(e.times || 0, "#,##0"), "Tổng số lượng": numCell(e.quantity || 0, "#,##0") })) },
      { name: "Chưa được mượn", rows: r.unusedEquipment.map((e: Report) => ({ "Thiết bị": e.name, "Môn": e.subject })) },
      { name: "Tiết thực hành – biểu diễn", rows: usageRows },
      { name: "Theo giáo viên", rows: r.byTeacher.map((t: Report) => ({ "Giáo viên": t.teacherName, "Số phiếu": numCell(t.count || 0, "#,##0"), "Trả trễ": numCell(t.late || 0, "#,##0"), "Làm hỏng": numCell(t.damaged || 0, "#,##0"), "Làm mất": numCell(t.lost || 0, "#,##0") })) },
      { name: "Danh sách phiếu", rows: r.records.map((x: Report) => ({ "Ngày mượn": x.borrowDate, "Ngày trả": x.returnDate, "Giáo viên": x.teacherName, "Lớp": x.className, "Môn": x.subject, "Tiết": x.period, "Thiết bị": x.equipment, "Số lượng": numCell(x.quantity || 0, "#,##0"), "Trạng thái": x.status, "Trễ (ngày)": numCell(x.lateDays || 0, "#,##0"), "Hỏng": numCell(x.damaged || 0, "#,##0"), "Mất": numCell(x.lost || 0, "#,##0") })) },
      { name: "Kho hiện tại", rows: invRows },
      { name: "Nhập kho", rows: purchRows },
      { name: "Bảo trì", rows: maintRows },
    ])
  }

  const maxSubj = r ? Math.max(1, ...r.bySubject.map((s: Report) => s.count)) : 1
  const activePreset = ps.find((p) => p.from === from && p.to === to)?.k || "custom"
  return (
    <div className="space-y-6">
      <div className={`${card} p-5 flex flex-wrap items-end justify-between gap-4`}>
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#555b66]">Kỳ báo cáo chuẩn</div>
          <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg bg-[#f3f1ea] border border-[#e5e2da]" role="group" aria-label="Chọn kỳ báo cáo">
            {ps.map((p) => {
              const active = activePreset === p.k
              return (
                <button
                  key={p.k}
                  type="button"
                  onClick={() => { setFrom(p.from); setTo(p.to) }}
                  aria-pressed={active}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14264b] ${active ? "bg-[#14264b] text-white shadow-sm" : "text-[#374151] hover:bg-white hover:text-[#14264b]"}`}
                >{p.l}</button>
              )
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div><label className={label} htmlFor="r-from">Từ ngày</label><input id="r-from" type="date" className={`${fieldBase} tabular-nums`} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={label} htmlFor="r-to">Đến ngày</label><input id="r-to" type="date" className={`${fieldBase} tabular-nums`} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <button type="button" onClick={doExport} disabled={!canExport} className={`${btnPrimary} min-h-[44px]`}>{busy ? "Đang tải…" : "Xuất Excel"}</button>
        </div>
      </div>
      <Err msg={error} />
      {!showReport || !r ? (
        busy ? (
          <p className="text-sm text-[#555b66]" role="status">Đang tổng hợp số liệu báo cáo…</p>
        ) : !rangeValid ? (
          <div className={`${card} px-5 py-6`}>
            <p className="text-sm text-[#374151]">Vui lòng chọn Từ ngày nhỏ hơn hoặc bằng Đến ngày để xem báo cáo.</p>
          </div>
        ) : (
          <div className={`${card} px-5 py-6 flex flex-wrap items-center justify-between gap-4`}>
            <p className="text-sm text-[#374151]">{error ? "Không thể tải báo cáo cho kỳ đã chọn." : "Chưa có dữ liệu báo cáo."}</p>
            <button type="button" onClick={load} className={`${btnPrimary} min-h-[44px]`}>Thử lại</button>
          </div>
        )
      ) : (
        <>
          <div className="grid ui-stat-grid gap-3">
            <StatCard label="Tổng số phiếu" value={r.summary.records} icon={<ClipboardList size={20} />}
              sub={`${r.summary.borrowing + r.summary.returned} lượt đã giao · ${r.summary.teachers} giáo viên`} />
            <StatCard label="Trả trễ" value={r.summary.lateReturns} sub={`Đang quá hạn: ${r.summary.overdueNow}`}
              tone={r.summary.lateReturns ? "warn" : "neutral"} icon={<Clock3 size={20} />} />
            <StatCard label="Hỏng / mất khi trả" value={`${r.summary.damaged} / ${r.summary.lost}`}
              sub={`Bồi thường ${money(r.summary.compensation)}`} icon={<PackageX size={20} />}
              tone={r.summary.damaged || r.summary.lost ? "danger" : "neutral"} />
            <StatCard label="Chi phí" value={money(r.summary.purchaseTotal + r.summary.maintenanceCost)}
              sub={`Mua mới ${money(r.summary.purchaseTotal)} · Bảo trì ${money(r.summary.maintenanceCost)}`} icon={<HandCoins size={20} />} />
          </div>
          {qs && (
            <section aria-label="Chất lượng sử dụng thiết bị" className={`${card} px-5 py-4 flex flex-wrap items-center justify-between gap-4`}>
              <div>
                <h2 className="text-sm font-bold text-[#181a1f]">Chất lượng sử dụng thiết bị trong kỳ</h2>
                <p className="text-xs text-[#555b66] mt-0.5">Tổng hợp từ yêu cầu gia hạn, báo trả sớm và đánh giá của giáo viên sau khi trả.</p>
              </div>
              <dl className="flex flex-wrap gap-6 text-sm tabular-nums">
                <div><dt className="text-xs text-[#555b66]">Gia hạn</dt><dd className="text-lg font-bold text-[#14264b]">{qs.extensionCount ?? 0}</dd></div>
                <div><dt className="text-xs text-[#555b66]">Báo trả sớm</dt><dd className="text-lg font-bold text-emerald-700">{qs.earlyReturnCount ?? 0}</dd></div>
                <div><dt className="text-xs text-[#555b66]">Đánh giá (Tốt)</dt><dd className="text-lg font-bold text-[#181a1f]">{qs.feedbackByCondition?.["Tốt"] ?? 0}</dd></div>
                <div><dt className="text-xs text-[#555b66]">Cần kiểm tra</dt><dd className="text-lg font-bold text-amber-800">{qs.feedbackByCondition?.["Cần kiểm tra"] ?? 0}</dd></div>
                <div><dt className="text-xs text-[#555b66]">Hỏng nhẹ</dt><dd className="text-lg font-bold text-rose-700">{qs.feedbackByCondition?.["Hỏng nhẹ"] ?? 0}</dd></div>
              </dl>
            </section>
          )}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className={`${card} p-5`}>
              <h2 className="font-bold text-[#181a1f] mb-3">Lượt mượn theo môn</h2>
              <div className="space-y-2.5">{r.bySubject.map((s: Report) => (
                <div key={s.subjectId} className="flex items-center gap-3 text-sm">
                  <span className="w-32 shrink-0 text-[#374151]">{s.name}</span>
                  <div className="flex-1 bg-[#f3f1ea] rounded-full h-2.5 overflow-hidden"><div className="h-2.5 bg-[#14264b] rounded-full transition-all duration-300" style={{ width: `${(s.count / maxSubj) * 100}%` }} /></div>
                  <span className="w-8 text-right font-semibold tabular-nums text-[#181a1f]">{s.count}</span>
                </div>
              ))}</div>
            </div>
            <div className={`${card} p-5`}>
              <h2 className="font-bold text-[#181a1f] mb-3">Thiết bị được mượn nhiều nhất</h2>
              {r.byEquipment.length === 0 ? <p className="text-sm text-[#555b66]">Chưa có dữ liệu (phiếu nhập tay không có mã thiết bị: {r.manualRecords})</p> : (
                <ol className="space-y-2 text-sm">{r.byEquipment.slice(0, 8).map((e: Report, i: number) => (
                  <li key={e.equipmentId} className="flex justify-between gap-3"><span className="text-[#374151]"><span className="text-[#555b66] mr-2 tabular-nums">{i + 1}.</span>{e.name}</span><span className="font-semibold whitespace-nowrap tabular-nums text-[#181a1f]">{e.times} lượt</span></li>
                ))}</ol>
              )}
              <p className="text-xs text-[#555b66] mt-3">{r.unusedEquipment.length} loại thiết bị chưa được mượn lần nào trong kỳ (xem trong file Excel).</p>
            </div>
          </div>
          <div className={`${card} overflow-hidden`}>
            <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Hiệu quả sử dụng thiết bị theo tổ chuyên môn</h2></div>
            <div className="space-y-3 p-4 md:hidden">
              {(r.byGroup || []).map((g: Report) => (
                <article key={g.group} className="rounded-xl border border-slate-200 p-4">
                  <h3 className="font-semibold text-[#14264b]">{g.group}</h3>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    {([["Lượt mượn", g.records], ["Giáo viên", g.teachers], ["Thực hành", g.practice], ["Biểu diễn", g.demo], ["Trả trễ", g.late], ["Hỏng / mất", `${g.damaged} / ${g.lost}`]] as const).map(([name, value]) => (
                      <div key={name}><dt className="text-slate-600">{name}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
            <div className="relative hidden md:block overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="bg-gray-50">{["Tổ chuyên môn", "Lượt mượn", "Số GV", "Thực hành", "Biểu diễn", "Trả trễ", "Hỏng / Mất"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-50">{(r.byGroup || []).map((g: Report) => (
                <tr key={g.group}>
                  <td className="px-3 py-2 font-medium text-gray-900">{g.group}</td>
                  <td className="px-3 py-2 font-semibold tabular-nums">{g.records}</td>
                  <td className="px-3 py-2 tabular-nums">{g.teachers}</td>
                  <td className="px-3 py-2 font-semibold tabular-nums">{g.practice}</td>
                  <td className="px-3 py-2 tabular-nums">{g.demo}</td>
                  <td className={`px-3 py-2 tabular-nums ${g.late ? "text-rose-600 font-semibold" : "text-gray-500"}`}>{g.late}</td>
                  <td className="px-3 py-2 tabular-nums">{g.damaged} / {g.lost}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
          <div className={`${card} overflow-hidden`}>
            <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Số tiết sử dụng thiết bị: thực hành và biểu diễn</h2></div>
            <div className="relative overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="bg-gray-50">{["Tổ bộ môn", "Môn", "Thực hành", "Biểu diễn", "Tổng"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-50">{(r.usageBySubject || []).map((u: Report) => <tr key={u.subjectId}><td className="px-4 py-3 text-xs text-gray-500">{u.group}</td><td className="px-3 py-2">{u.name}</td><td className="px-4 py-3 font-semibold">{u.practice}</td><td className="px-3 py-2">{u.demo}</td><td className="px-4 py-3 font-semibold">{u.practice + u.demo}</td></tr>)}</tbody>
            </table></div>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <div className={`${card} overflow-hidden`}>
              <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Theo giáo viên</h2></div>
              <div className="overflow-x-auto max-h-80"><table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50"><tr className="bg-gray-50">{["Giáo viên", "Phiếu", "Trễ", "Hỏng", "Mất", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{r.byTeacher.map((t: Report) => <tr key={t.teacherName}><td className="px-3 py-2">{t.teacherName}</td><td className="px-3 py-2">{t.count}</td><td className={`px-4 py-3 ${t.late ? "text-rose-600 font-semibold" : "text-gray-500"}`}>{t.late}</td><td className="px-3 py-2">{t.damaged}</td><td className="px-3 py-2">{t.lost}</td><td className="px-4 py-3 text-right"><button onClick={() => { const rows = (r.records || []).filter((x: Report) => x.teacherName === t.teacherName); printHtml({ title: "Sổ theo dõi mượn trả thiết bị theo giáo viên", subtitle: `Giáo viên: ${t.teacherName}`, body: table(["STT", "Ngày mượn", "Ngày trả", "Lớp", "Môn", "Tiết", "Thiết bị", "SL", "Trạng thái"], rows.map((x: Report, i: number) => [i + 1, x.borrowDate, x.returnDate || "", x.className, x.subject, x.period || "", x.equipment, x.quantity, x.status])), signs: [["Giáo viên", "(Ký, ghi rõ họ tên)"], ["Nhân viên thiết bị", "(Ký, ghi rõ họ tên)"]], landscape: true }) }} className="text-xs font-semibold text-[#14264b] hover:underline whitespace-nowrap">In sổ</button></td></tr>)}</tbody>
              </table></div>
            </div>
            <div className={`${card} overflow-hidden`}>
              <div className="px-5 py-4 border-b border-gray-100 flex justify-between"><h2 className="font-bold text-gray-900">Tình trạng kho hiện tại</h2><span className="text-sm text-gray-500">{money(r.summary.inventoryValue)}</span></div>
              <div className="relative overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="bg-gray-50">{["Môn", "Tốt", "Hỏng", "Sửa", "Mất", "Giá trị"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{r.invBySubject.map((s: Report) => <tr key={s.subjectId}><td className="px-3 py-2">{s.name}</td><td className="px-4 py-3 text-green-700">{s.good}</td><td className="px-3 py-2">{s.broken}</td><td className="px-3 py-2">{s.repair}</td><td className="px-3 py-2">{s.lost}</td><td className="px-4 py-3 whitespace-nowrap text-xs">{money(s.value)}</td></tr>)}</tbody>
              </table></div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// NHÃN QR
export async function printQrLabels(items: (Equipment & { assetCode?: string })[], subjects: Subject[]) {
  const w = preparePrintWindow("Đang tạo nhãn QR…")
  try {
    const QR = await import("qrcode")
    const base = `${window.location.origin}${window.location.pathname}#thiet-bi/`
    const cells = await Promise.all(items.map(async (e) => {
      const img = await QR.toDataURL(base + encodeURIComponent(e.id) + (e.assetCode ? "/" + e.assetCode : ""), { margin: 4, width: 360, errorCorrectionLevel: "M" })
      return `<div class="l"><img src="${img}" alt=""><div><b>${esc(e.name)}</b><span>${esc(subjects.find((s) => s.id === e.subjectId)?.name || "")}${e.location ? " · " + esc(e.location) : ""}</span><code>${esc(e.assetCode || "Loại: " + e.id)}</code></div></div>`
    }))

    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Nhãn QR thiết bị</title><style>
      @page{size:A4 portrait;margin:10mm}
      body{font-family:"Be Vietnam Pro","Segoe UI",Arial,sans-serif;margin:10mm;color:#111}
      .bar{margin:0 0 10px}.bar h1{font-size:14px;margin:0 0 6px}.bar p{font-size:11px;color:#555;margin:0 0 8px}
      .g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4mm}
      .l{display:flex;gap:3mm;align-items:center;border:1px dashed #999;border-radius:2mm;padding:2.5mm;break-inside:avoid;page-break-inside:avoid}
      .l>div{min-width:0;overflow-wrap:anywhere}.l img{width:30mm;height:30mm;flex:none}.l b{display:block;font-size:10.5px;line-height:1.25}.l span{display:block;font-size:9px;color:#444;margin-top:1mm}.l code{display:block;font-size:11px;color:#111;margin-top:1mm}
      @media print{.bar{display:none}body{margin:0}}</style></head><body>
      <div class="bar"><h1>Nhãn QR thiết bị – Trường THCS Lê Độ (${items.length} nhãn)</h1><p>In ra giấy, cắt theo đường nét đứt và dán lên thiết bị/tủ. Quét bằng camera điện thoại để mở thông tin thiết bị.</p><button onclick="window.print()">In nhãn</button></div>
      <div class="g">${cells.join("")}</div></body></html>`
    openPrintHtml(html, { targetWindow: w, title: "Nhãn QR thiết bị" })
  } catch (e) {
    if (w && !w.closed) w.close()
    showToast(e instanceof Error ? e.message : "Không thể tạo nhãn QR.")
    throw e
  }
}

// TRANG CHI TIẾT THIẾT BỊ (mở khi quét QR)
type Detail = Awaited<ReturnType<typeof fetchEquipmentDetail>>
export function YearEndReportTab() {
  const [sy, setSy] = useState("")
  const [d, setD] = useState<YearEndReport | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    setBusy(true); setError("")
    fetchYearEndReport(sy || undefined)
      .then(setD)
      .catch((e) => setError(e instanceof Error ? e.message : "Không thể tải báo cáo cuối năm"))
      .finally(() => setBusy(false))
  }, [sy])
  useEffect(() => { load() }, [load])

  const exportAll = () => {
    if (!d) return
    const sheets: ExcelSheet[] = []
    if (d.equipment) {
      const eqBySubj = d.equipment.bySubject
      const eqRows: Record<string, ExcelValue>[] = eqBySubj.map((x) => ({
        "Môn": x.name, "Số loại": numCell(x.types, "#,##0"), "Tốt": numCell(x.good, "#,##0"), "Hỏng": numCell(x.broken, "#,##0"),
        "Đang sửa": numCell(x.repair, "#,##0"), "Đang cho mượn": numCell(x.lent, "#,##0"), "Mất (đã XN)": numCell(x.lostConfirmed, "#,##0"),
        "Chờ XN mất": numCell(x.lostPending, "#,##0"), "Đã thanh lý": numCell(x.disposed, "#,##0"), "Giá trị còn lại": numCell(x.remainingValue, "#,##0"),
      }))
      if (eqBySubj.length > 0) {
        const n = eqBySubj.length + 1
        const c1 = colLetter(1), c2 = colLetter(2), c3 = colLetter(3), c4 = colLetter(4), c5 = colLetter(5)
        const c6 = colLetter(6), c7 = colLetter(7), c8 = colLetter(8), c9 = colLetter(9)
        eqRows.push({
          "Môn": "Tổng cộng",
          "Số loại": formulaCell(`SUM(${c1}2:${c1}${n})`, eqBySubj.reduce((s, x) => s + x.types, 0), "#,##0"),
          "Tốt": formulaCell(`SUM(${c2}2:${c2}${n})`, eqBySubj.reduce((s, x) => s + x.good, 0), "#,##0"),
          "Hỏng": formulaCell(`SUM(${c3}2:${c3}${n})`, eqBySubj.reduce((s, x) => s + x.broken, 0), "#,##0"),
          "Đang sửa": formulaCell(`SUM(${c4}2:${c4}${n})`, eqBySubj.reduce((s, x) => s + x.repair, 0), "#,##0"),
          "Đang cho mượn": formulaCell(`SUM(${c5}2:${c5}${n})`, eqBySubj.reduce((s, x) => s + x.lent, 0), "#,##0"),
          "Mất (đã XN)": formulaCell(`SUM(${c6}2:${c6}${n})`, eqBySubj.reduce((s, x) => s + x.lostConfirmed, 0), "#,##0"),
          "Chờ XN mất": formulaCell(`SUM(${c7}2:${c7}${n})`, eqBySubj.reduce((s, x) => s + x.lostPending, 0), "#,##0"),
          "Đã thanh lý": formulaCell(`SUM(${c8}2:${c8}${n})`, eqBySubj.reduce((s, x) => s + x.disposed, 0), "#,##0"),
          "Giá trị còn lại": formulaCell(`SUM(${c9}2:${c9}${n})`, eqBySubj.reduce((s, x) => s + x.remainingValue, 0), "#,##0"),
        })
      }
      sheets.push({ name: "Thiết bị theo môn", rows: eqRows })
    }
    if (d.books) {
      const bkByKind = d.books.byKind
      const bkRows: Record<string, ExcelValue>[] = bkByKind.map((x) => ({
        "Loại": `${x.kind} – ${x.name}`, "Đầu sách": numCell(x.titles, "#,##0"), "Trên giá": numCell(x.onShelf, "#,##0"),
        "Chưa xếp giá": numCell(x.unshelved, "#,##0"), "Đang mượn": numCell(x.onLoan, "#,##0"), "Hỏng": numCell(x.damaged, "#,##0"),
        "Mất": numCell(x.lost, "#,##0"), "Thanh lý": numCell(x.weeded, "#,##0"), "Còn lưu hành": numCell(x.live, "#,##0"),
      }))
      if (bkByKind.length > 0) {
        const n = bkByKind.length + 1
        const c1 = colLetter(1), c2 = colLetter(2), c3 = colLetter(3), c4 = colLetter(4)
        const c5 = colLetter(5), c6 = colLetter(6), c7 = colLetter(7), c8 = colLetter(8)
        bkRows.push({
          "Loại": "Tổng cộng",
          "Đầu sách": formulaCell(`SUM(${c1}2:${c1}${n})`, bkByKind.reduce((s, x) => s + x.titles, 0), "#,##0"),
          "Trên giá": formulaCell(`SUM(${c2}2:${c2}${n})`, bkByKind.reduce((s, x) => s + x.onShelf, 0), "#,##0"),
          "Chưa xếp giá": formulaCell(`SUM(${c3}2:${c3}${n})`, bkByKind.reduce((s, x) => s + x.unshelved, 0), "#,##0"),
          "Đang mượn": formulaCell(`SUM(${c4}2:${c4}${n})`, bkByKind.reduce((s, x) => s + x.onLoan, 0), "#,##0"),
          "Hỏng": formulaCell(`SUM(${c5}2:${c5}${n})`, bkByKind.reduce((s, x) => s + x.damaged, 0), "#,##0"),
          "Mất": formulaCell(`SUM(${c6}2:${c6}${n})`, bkByKind.reduce((s, x) => s + x.lost, 0), "#,##0"),
          "Thanh lý": formulaCell(`SUM(${c7}2:${c7}${n})`, bkByKind.reduce((s, x) => s + x.weeded, 0), "#,##0"),
          "Còn lưu hành": formulaCell(`SUM(${c8}2:${c8}${n})`, bkByKind.reduce((s, x) => s + x.live, 0), "#,##0"),
        })
      }
      sheets.push({ name: "Sách thư viện", rows: bkRows })
    }
    if (!d.librarianOnly) {
      sheets.push({
        name: "Kiểm kê",
        rows: d.latestAudit ? [{ "Đợt kiểm kê": d.latestAudit.title, "Ngày": d.latestAudit.finishedAt.slice(0, 10), "Phạm vi": d.latestAudit.scope, "Thiếu": numCell(d.latestAudit.missing, "#,##0"), "Thừa": numCell(d.latestAudit.surplus, "#,##0") }] : [{ "Trạng thái": "Chưa kiểm kê trong năm học này" }],
      })
      if (d.minlist) {
        const mlTotal = d.minlist.enough + d.minlist.shortage + d.minlist.none + d.minlist.other
        sheets.push({
          name: "TT38",
          rows: [{
            "Đủ": numCell(d.minlist.enough, "#,##0"),
            "Thiếu": numCell(d.minlist.shortage, "#,##0"),
            "Chưa có": numCell(d.minlist.none, "#,##0"),
            "Khác": numCell(d.minlist.other, "#,##0"),
            "Tổng": formulaCell(`SUM(${colLetter(0)}2:${colLetter(3)}2)`, mlTotal, "#,##0"),
          }],
        })
      }
    }
    exportExcel(`Bao-cao-cuoi-nam-${d.schoolYear}.xlsx`, sheets)
  }

  const printReport = () => {
    if (!d) return
    const todayStr = new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
    const eqHtml = d.equipment ? `<h3>1. Thiết bị dạy học theo môn</h3><table><thead><tr><th>Môn</th><th>Loại</th><th>Tốt</th><th>Hỏng</th><th>Sửa</th><th>Cho mượn</th><th>Mất</th><th>Chờ XN</th><th>Thanh lý</th><th>Giá trị còn lại</th></tr></thead><tbody>${d.equipment.bySubject.map((x) => `<tr><td>${esc(x.name)}</td><td class="r">${x.types}</td><td class="r">${x.good}</td><td class="r">${x.broken}</td><td class="r">${x.repair}</td><td class="r">${x.lent}</td><td class="r">${x.lostConfirmed}</td><td class="r">${x.lostPending}</td><td class="r">${x.disposed}</td><td class="r">${esc(money(x.remainingValue))}</td></tr>`).join("")}<tr class="tot"><td>Tổng cộng</td><td class="r">${d.equipment.totals.types}</td><td class="r">${d.equipment.totals.good}</td><td class="r">${d.equipment.totals.broken}</td><td class="r">${d.equipment.totals.repair}</td><td class="r">${d.equipment.totals.lent}</td><td class="r">${d.equipment.totals.lostConfirmed}</td><td class="r">${d.equipment.totals.lostPending}</td><td class="r">${d.equipment.totals.disposed}</td><td class="r">${esc(money(d.equipment.totals.remainingValue))}</td></tr></tbody></table>` : ""
    const bkHtml = d.books ? `<h3>${d.equipment ? "2. " : "1. "}Thư viện theo loại sách</h3><table><thead><tr><th>Loại</th><th>Đầu sách</th><th>Trên giá</th><th>Chưa xếp</th><th>Đang mượn</th><th>Hỏng</th><th>Mất</th><th>Thanh lý</th><th>Còn lưu hành</th></tr></thead><tbody>${d.books.byKind.map((x) => `<tr><td>${esc(x.kind)} – ${esc(x.name)}</td><td class="r">${x.titles}</td><td class="r">${x.onShelf}</td><td class="r">${x.unshelved}</td><td class="r">${x.onLoan}</td><td class="r">${x.damaged}</td><td class="r">${x.lost}</td><td class="r">${x.weeded}</td><td class="r">${x.live}</td></tr>`).join("")}<tr class="tot"><td>Tổng cộng</td><td class="r">${d.books.totals.titles}</td><td class="r">${d.books.totals.onShelf}</td><td class="r">${d.books.totals.unshelved}</td><td class="r">${d.books.totals.onLoan}</td><td class="r">${d.books.totals.damaged}</td><td class="r">${d.books.totals.lost}</td><td class="r">${d.books.totals.weeded}</td><td class="r">${d.books.totals.live}</td></tr></tbody></table><p>Bạn đọc: <strong>${d.books.readers.students}</strong> học sinh, <strong>${d.books.readers.teachers}</strong> giáo viên · Lượt mượn trong năm: <strong>${d.books.loansInYear}</strong></p>` : ""
    const audHtml = d.librarianOnly ? "" : `<h3>${d.books ? "3" : "2"}. Kiểm kê cuối năm</h3>${d.latestAudit ? `<p>${esc(d.latestAudit.title)} · Ngày ${esc(d.latestAudit.finishedAt.slice(0, 10))} · Phạm vi: ${esc(d.latestAudit.scope)} · Thiếu: <strong>${d.latestAudit.missing}</strong> · Thừa: <strong>${d.latestAudit.surplus}</strong></p>` : `<p>Chưa kiểm kê trong năm học này</p>`}`
    const mlHtml = !d.librarianOnly && d.minlist ? `<h3>${d.books ? "4" : "3"}. Danh mục tối thiểu TT38</h3><p>Đủ: <strong>${d.minlist.enough}</strong> · Thiếu: <strong>${d.minlist.shortage}</strong> · Chưa có: <strong>${d.minlist.none}</strong> · Khác: <strong>${d.minlist.other}</strong></p>` : ""
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Báo cáo cuối năm ${esc(d.schoolYear)}</title><style>@page{size:A4 portrait;margin:14mm}body{font-family:"Times New Roman",serif;font-size:12px;color:#111}h2{text-align:center;margin:4px 0}h3{margin:14px 0 6px}table{width:100%;border-collapse:collapse;margin-bottom:8px}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}th,td{border:1px solid #888;padding:4px 6px;text-align:left}th{background:#f3f4f6}.r{text-align:right;font-variant-numeric:tabular-nums}.tot td{font-weight:bold;background:#f9fafb}.sig{display:flex;justify-content:space-between;margin-top:28px;text-align:center;break-inside:avoid;page-break-inside:avoid}.sig div{width:42%}.bar{margin:8px 0}@media print{.bar{display:none}}</style></head><body><div class="bar"><button onclick="window.print()">In</button></div><div><strong>TRƯỜNG THCS LÊ ĐỘ</strong></div><h2>BÁO CÁO TỔNG KẾT THIẾT BỊ${d.books ? " &amp; THƯ VIỆN" : ""} NĂM HỌC ${esc(d.schoolYear)}</h2><p style="text-align:center;margin:0 0 12px">Ngày lập: ${esc(todayStr)}</p>${eqHtml}${bkHtml}${audHtml}${mlHtml}<div class="sig"><div><strong>Người lập biểu</strong><br><br><br><br>(Ký, ghi rõ họ tên)</div><div><strong>Hiệu trưởng</strong><br><br><br><br>(Ký, đóng dấu)</div></div></body></html>`
    openPrintHtml(html, { autoPrint: true, title: `Báo cáo cuối năm ${d.schoolYear}` })
  }

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2">
          <span>Không tải được báo cáo cuối năm: {error}</span>
          <button type="button" disabled={busy} onClick={load} className="px-3 py-1.5 rounded-md bg-white border border-red-300 text-red-700 font-semibold hover:bg-red-50 disabled:opacity-50">{busy ? "Đang tải…" : "Thử lại"}</button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Năm học" className={fieldBase} value={sy} onChange={(e) => setSy(e.target.value)}>
          <option value="">Năm học hiện tại{d ? ` (${d.schoolYear})` : ""}</option>
          {(() => { const now = new Date(); const y0 = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1; return [0, 1, 2, 3].map((i) => `${y0 - i}-${y0 - i + 1}`); })().map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {d && (
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={exportAll} className={btnGhost}>Xuất Excel</button>
            <button type="button" onClick={printReport} className={btnPrimary}>In</button>
          </div>
        )}
      </div>
      {!d ? (error ? null : <p className="text-sm text-gray-500">Đang tải…</p>) : (
        <div className="space-y-6">
          {d.equipment && (
            <section className={`${card} overflow-hidden`}>
              <div className="px-5 py-3.5 border-b border-gray-100"><h2 className="font-bold text-gray-900">1. Thiết bị dạy học theo môn</h2></div>
              <div className="relative overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="bg-gray-50"><th className={th}>Môn</th>{["Loại", "Tốt", "Hỏng", "Đang sửa", "Cho mượn", "Mất", "Chờ XN", "Thanh lý", "Giá trị còn lại"].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {d.equipment.bySubject.map((x) => (
                    <tr key={x.subjectId}><td className="px-4 py-3 font-medium">{x.name}</td><td className="px-4 py-3 text-right tabular-nums">{x.types}</td><td className="px-4 py-3 text-right tabular-nums text-emerald-700">{x.good}</td><td className="px-4 py-3 text-right tabular-nums">{x.broken}</td><td className="px-4 py-3 text-right tabular-nums">{x.repair}</td><td className="px-4 py-3 text-right tabular-nums">{x.lent}</td><td className="px-4 py-3 text-right tabular-nums">{x.lostConfirmed}</td><td className="px-4 py-3 text-right tabular-nums">{x.lostPending}</td><td className="px-4 py-3 text-right tabular-nums">{x.disposed}</td><td className="px-4 py-3 text-right tabular-nums whitespace-nowrap" title={money(x.remainingValue)}>{money(x.remainingValue)}</td></tr>
                  ))}
                  <tr className="bg-gray-50 font-bold"><td className="px-3 py-2">Tổng cộng</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.types}</td><td className="px-4 py-3 text-right tabular-nums text-emerald-700">{d.equipment.totals.good}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.broken}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.repair}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.lent}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.lostConfirmed}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.lostPending}</td><td className="px-4 py-3 text-right tabular-nums">{d.equipment.totals.disposed}</td><td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{money(d.equipment.totals.remainingValue)}</td></tr>
                </tbody>
              </table></div>
            </section>
          )}
          {d.books && (
            <section className={`${card} overflow-hidden`}>
              <div className="px-5 py-3.5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-gray-900">{d.equipment ? "2. " : "1. "}Thư viện theo loại sách</h2>
                <span className="text-xs text-gray-600">Bạn đọc: <strong>{d.books.readers.students}</strong> HS · <strong>{d.books.readers.teachers}</strong> GV · Lượt mượn: <strong>{d.books.loansInYear}</strong></span>
              </div>
              <div className="relative overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="bg-gray-50"><th className={th}>Loại sách</th>{["Đầu sách", "Trên giá", "Chưa xếp giá", "Đang mượn", "Hỏng", "Mất", "Thanh lý", "Còn lưu hành"].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {d.books.byKind.map((x) => (
                    <tr key={x.kind}><td className="px-4 py-3 font-medium">{x.kind} – {x.name}</td><td className="px-4 py-3 text-right tabular-nums">{x.titles}</td><td className="px-4 py-3 text-right tabular-nums">{x.onShelf}</td><td className="px-4 py-3 text-right tabular-nums">{x.unshelved}</td><td className="px-4 py-3 text-right tabular-nums">{x.onLoan}</td><td className="px-4 py-3 text-right tabular-nums">{x.damaged}</td><td className="px-4 py-3 text-right tabular-nums">{x.lost}</td><td className="px-4 py-3 text-right tabular-nums">{x.weeded}</td><td className="px-4 py-3 text-right tabular-nums font-semibold text-[#14264b]">{x.live}</td></tr>
                  ))}
                  <tr className="bg-gray-50 font-bold"><td className="px-3 py-2">Tổng cộng</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.titles}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.onShelf}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.unshelved}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.onLoan}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.damaged}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.lost}</td><td className="px-4 py-3 text-right tabular-nums">{d.books.totals.weeded}</td><td className="px-4 py-3 text-right tabular-nums text-[#14264b]">{d.books.totals.live}</td></tr>
                </tbody>
              </table></div>
            </section>
          )}
          {!d.librarianOnly && (
            <div className="grid md:grid-cols-2 gap-4">
              <section className={`${card} p-5`}>
                <h2 className="font-bold text-gray-900 mb-2">3. Kiểm kê cuối năm</h2>
                {d.latestAudit ? (
                  <div className="text-sm text-gray-700 space-y-1">
                    <div className="font-medium text-gray-900">{d.latestAudit.title}</div>
                    <div className="text-xs text-gray-500">Ngày hoàn tất: {d.latestAudit.finishedAt.slice(0, 10)} · Phạm vi: {d.latestAudit.scope}</div>
                    <div className="pt-1 flex gap-4 text-xs"><span>Thiếu: <strong className="text-rose-600">{d.latestAudit.missing}</strong></span><span>Thừa: <strong className="text-emerald-700">{d.latestAudit.surplus}</strong></span></div>
                  </div>
                ) : <p className="text-sm text-gray-500">Chưa kiểm kê trong năm học này</p>}
              </section>
              {d.minlist && (
                <section className={`${card} p-5`}>
                  <h2 className="font-bold text-gray-900 mb-2">4. Danh mục tối thiểu TT38</h2>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-md bg-emerald-50 p-2.5"><div className="text-lg font-bold tabular-nums text-emerald-700">{d.minlist.enough}</div><div className="text-xs text-emerald-800">Đủ</div></div>
                    <div className="rounded-md bg-amber-50 p-2.5"><div className="text-lg font-bold tabular-nums text-amber-700">{d.minlist.shortage}</div><div className="text-xs text-amber-800">Thiếu</div></div>
                    <div className="rounded-md bg-rose-50 p-2.5"><div className="text-lg font-bold tabular-nums text-rose-700">{d.minlist.none}</div><div className="text-xs text-rose-800">Chưa có</div></div>
                  </div>
                  <div className="text-xs text-gray-500 mt-2">Khác: {d.minlist.other} (Không áp dụng / Chưa liên kết / Chưa khai báo)</div>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function EquipmentPage({ id, asset, lot, isAdmin, loggedIn, login, onBorrow, goHome }: { id: string; asset?: string; lot?: string; isAdmin: boolean; loggedIn: boolean; login: () => void; onBorrow: (d: BorrowDraft) => void; goHome: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState("")
  const [mine, setMine] = useState<EquipmentIssue[]>([])
  const [rep, setRep] = useState({ open: false, quantity: 1, note: "" })
  const [repMsg, setRepMsg] = useState("")
  const loadMine = useCallback(() => { fetchMyIssues().then((l) => setMine(l.filter((i) => i.equipmentId === id))).catch(() => {}) }, [id])
  useEffect(() => { if (loggedIn) { fetchEquipmentDetail(id, asset, lot).then(setD).catch((e) => setError(e.message)); loadMine() } }, [id, asset, lot, loggedIn, loadMine])
  const sendIssue = async () => {
    setRepMsg(""); setError("")
    try { await reportIssue(id, asset ? 1 : rep.quantity, asset ? "[" + asset + "] " + rep.note : rep.note); setRep({ open: false, quantity: 1, note: "" }); setRepMsg("Đã gửi báo hỏng. Nhân viên thiết bị sẽ kiểm tra và xác nhận."); loadMine() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }

  const wrap = (children: React.ReactNode) => <main className="pt-20 lg:pt-10 pb-24 px-4 lg:px-10"><div className="max-w-2xl mx-auto">{children}</div></main>
  if (!loggedIn) return wrap(<div className="text-center py-16"><h1 className="text-xl font-bold text-gray-900 mb-2">Đăng nhập để xem thông tin thiết bị</h1><button onClick={login} className={btnPrimary}>Đăng nhập bằng Google</button></div>)
  if (error) return wrap(<div className="text-center py-16"><p className="text-gray-600 mb-3">{error}</p><button onClick={goHome} className={btnGhost}>Về trang chủ</button></div>)
  if (!d) return wrap(<p className="text-sm text-gray-500">Đang tải…</p>)
  const e = d.equipment
  return wrap(
    <>
      <div className={`${card} p-5 mb-4`}>
        <div className="flex items-start gap-4 mb-4">
          <EqImg name={e.name} imageUrl={e.imageUrl} size={96} className="rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-gray-500 mb-1">{d.subjectName}{e.grades?.length ? ` · lớp ${e.grades.join(", ")}` : ""}</div>
            <h1 className="text-xl font-extrabold text-[#14264b] mb-1">{e.name}</h1>
            <p className="text-sm text-gray-600">Vị trí: {d.asset?.location || e.location || "chưa ghi"}</p>
            {d.asset && <p className="font-semibold break-all">{d.asset.id} · Số tài sản / sê-ri {d.asset.serialNo}</p>}
            {d.lot && <p className="font-semibold break-all text-[#14264b]">Lô {d.lot.code}{d.lot.expiry ? ` · HSD ${d.lot.expiry}` : ""}</p>}
          </div>
        </div>
        {d.lot && (
          <div className="mb-4 rounded-md border border-[#14264b]/20 bg-[#14264b]/5 p-3.5 text-sm space-y-1">
            <h2 className="font-semibold text-[#14264b]">Thông tin lô vật tư ({d.lot.code})</h2>
            <div className="grid grid-cols-3 gap-2 text-center pt-1">
              <div className="bg-white rounded py-1.5"><div className="font-bold">{d.lot.qtyInitial}</div><div className="text-xs text-gray-500">Nhập ({d.lot.unit || e.unit || "đv"})</div></div>
              <div className="bg-white rounded py-1.5"><div className="font-bold text-amber-700">{d.lot.qtyConsumed}</div><div className="text-xs text-gray-500">Tiêu hao</div></div>
              <div className="bg-white rounded py-1.5"><div className="font-bold text-green-700">{d.lot.qtyRemaining}</div><div className="text-xs text-gray-500">Còn lại</div></div>
            </div>
            <p className="text-xs text-gray-700 pt-1">Hạn sử dụng: <strong>{d.lot.expiry || "Không ghi"}</strong>{d.lot.supplier ? ` · NCC: ${d.lot.supplier}` : ""}{d.lot.note ? ` · ${d.lot.note}` : ""}</p>
          </div>
        )}
        {!!e.accessories?.length && (
          <div className="mb-4 rounded-md border border-gray-200 bg-gray-50/70 p-3.5 text-sm">
            <h2 className="font-semibold text-gray-900 mb-1.5">Phụ kiện trong mỗi bộ ({e.accessories.length})</h2>
            <ul className="grid sm:grid-cols-2 gap-1 text-xs text-gray-700">
              {e.accessories.map((a) => <li key={a.name}>• {a.name} <strong>×{a.quantity}</strong></li>)}
            </ul>
          </div>
        )}
        <h2 className="font-semibold mb-2">Tổng số theo loại thiết bị</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center mb-4">
          {[["Tốt", e.qtyGood, "text-green-700"], ["Hỏng", e.qtyBroken, "text-amber-700"], ["Đang sửa", e.qtyRepair, "text-amber-700"], ["Mất", e.qtyLost, "text-rose-700"]].map(([l, v, c]) => (
            <div key={String(l)} className="bg-gray-50 rounded-md py-2"><div className={`text-xl font-bold ${c}`}>{v}</div><div className="text-xs text-gray-500">{l}</div></div>
          ))}
        </div>
        <div className="text-xs font-semibold text-gray-600 mb-2">Còn trống 7 ngày tới</div>
        <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 mb-4">{d.days.map((x) => (
          <div key={x.date} className={`rounded-lg py-1.5 text-center ${x.available ? "bg-green-50 text-green-800" : "bg-rose-50 text-rose-700"}`}><div className="text-xs">{x.date.slice(0, 5)}</div><div className="font-bold">{x.available}</div></div>
        ))}</div>
        <button className={`${btnPrimary} w-full`} onClick={() => onBorrow({ subjectId: e.subjectId, subjectName: d.subjectName, teacherName: "", className: "", equipment: `${e.name} (x1)`, items: [{ equipmentId: e.id, quantity: 1 }], borrowDate: "", returnDate: "", period: "", periodPPCT: "", notes: "", missing: [] })}>
          Đăng ký mượn thiết bị này
        </button>
      </div>
      <div className={`${card} p-5 mb-4`}>
        <h2 className="font-bold text-gray-900 mb-1">Phát hiện thiết bị hỏng?</h2>
        <p className="text-xs text-gray-500 mb-3">Báo ngay để phòng thiết bị kiểm tra, không cho mượn nhầm thiết bị hỏng.</p>
        {repMsg && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-3">{repMsg}</div>}
        {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{error}</div>}
        {rep.open ? (
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3"><div><label htmlFor="iss-q" className="block text-sm font-semibold text-gray-600 mb-1">Số lượng hỏng</label><input id="iss-q" disabled={!!asset} type="number" min={1} max={e.qtyGood} className={field} value={rep.quantity} onChange={(x) => setRep({ ...rep, quantity: Math.max(1, Math.floor(Number(x.target.value) || 1)) })} /></div>
              <div><label htmlFor="iss-n" className="block text-sm font-semibold text-gray-600 mb-1">Tình trạng hỏng *</label><input id="iss-n" className={field} placeholder="VD: vỡ ống, gãy chân đế" value={rep.note} onChange={(x) => setRep({ ...rep, note: x.target.value })} /></div></div>
            <div className="flex gap-2 justify-end"><button onClick={() => setRep({ ...rep, open: false })} className={btnGhost}>Hủy</button><button disabled={!rep.note.trim()} onClick={sendIssue} className={btnPrimary}>Gửi báo hỏng</button></div>
          </div>
        ) : <button onClick={() => setRep({ ...rep, open: true })} disabled={e.qtyGood < 1} className={btnGhost}>Báo thiết bị hỏng</button>}
        {mine.length > 0 && <ul className="mt-3 divide-y divide-gray-100 text-sm">{mine.slice(0, 5).map((i) => <li key={i.id} className="py-1.5 flex justify-between gap-2"><span>{i.quantity} cái: {i.note}</span><span className={`text-xs font-semibold whitespace-nowrap ${i.status === "Đã xác nhận" ? "text-green-700" : i.status === "Không xác nhận" ? "text-gray-500" : "text-amber-700"}`}>{i.status}</span></li>)}</ul>}
      </div>
      {isAdmin && d.history && (
        <div className={`${card} p-5 mb-4`}>
          <h2 className="font-bold text-gray-900 mb-2">{d.asset ? "Lịch sử mượn của chiếc này" : "Lịch sử mượn của loại thiết bị này"}</h2>
          {d.lastReturn && <p className="mb-3">Lần trả gần nhất · {fmtTime(d.lastReturn.at)} {d.lastReturn.code} {d.lastReturn.by && "· Người nhận: " + d.lastReturn.by}</p>}
          {d.history.length === 0 ? <p className="text-sm text-gray-500">Chưa có</p> : <ul className="text-sm divide-y divide-gray-50">{d.history.map((h) => <li key={h.id} className="py-1.5 flex justify-between gap-2"><span>{h.teacherName} · {h.className} · ×{h.quantity}</span><span className="text-gray-500 text-xs whitespace-nowrap">{h.borrowDate} · {h.status}</span></li>)}</ul>}
          {!!d.maintenance?.length && (<><h2 className="font-bold text-gray-900 mt-4 mb-2">{d.asset ? "Bảo trì của chiếc này" : "Bảo trì theo loại thiết bị"}</h2><ul className="text-sm divide-y divide-gray-50">{d.maintenance.map((m) => <li key={m.id} className="py-1.5 flex justify-between gap-2"><span>{m.kind} ×{m.quantity}{m.content ? ` · ${m.content}` : ""}</span><span className="text-gray-500 text-xs whitespace-nowrap">{m.date} · {m.status}</span></li>)}</ul></>)}
        </div>
      )}
    </>,
  )
}

// TỔNG QUAN (bảng điều khiển)
const moneyShort = (v: number) => {
  const tr = Math.round(v / 100_000) / 10
  if (v >= 1_000_000_000 || tr >= 1000) {
    const ti = Math.round(v / 10_000_000) / 100
    return `${String(ti).replace(".", ",")} tỉ đ`
  }
  if (v >= 1_000_000) return `${String(tr).replace(".", ",")} triệu đ`
  return money(v)
}
const parseVnDate = (d: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((d || "").trim())
  if (!m) return null
  const dt = new Date(0)
  dt.setFullYear(+m[3], +m[2] - 1, +m[1])
  dt.setHours(0, 0, 0, 0)
  return dt.getDate() === +m[1] ? dt : null
}
export const isOverduePending = (r: BorrowRecord, t0?: Date) => {
  if (r.status !== "Chờ duyệt") return false
  const base = t0 || (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d })()
  const bd = parseVnDate(r.borrowDate)
  return !!bd && bd.getTime() < base.getTime()
}
const vietnamDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh" })
export const isDueToday = (r: BorrowRecord, date = new Date()) => {
  if (r.status !== "Mượn") return false
  const rd = parseVnDate(r.returnDate)
  if (!rd) return false
  const day = [rd.getDate(), rd.getMonth() + 1, rd.getFullYear()]
    .map((x) => String(x).padStart(2, "0")).join("/")
  return day === vietnamDate.format(date)
}

export function Dashboard({ go, onOpenRecords }: { go: (section: string) => void; onOpenRecords?: (status: string) => void }) {
  const { user } = useAuth()
  const [rep, setRep] = useState<Report | null>(null)
  const [records, setRecords] = useState<BorrowRecord[]>([])
  const [inv, setInv] = useState<Equipment[]>([])
  const [notifs, setNotifs] = useState<Notification[]>([])
  const [running, setRunning] = useState(0)
  const [lossPending, setLossPending] = useState(0)
  const [chemAlerts, setChemAlerts] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const load = useCallback(() => {
    setLoading(true); setError(false)
    Promise.all([
      fetchSchoolConfig().catch(() => null).then((cfg) => {
        const p = presets(cfg?.schoolYear)[3]
        return fetchReport(isoToVn(p.from), isoToVn(p.to))
      }).then(setRep),
      fetchRecords().then(setRecords),
      fetchInventory().then(setInv),
      fetchNotifications({ limit: 8 }).then(setNotifs),
      fetchMaintenance().then((l) => setRunning(l.filter((m) => m.status === "Đang thực hiện").length)),
      fetchAlerts().then((a) => setChemAlerts(new Set([...a.expired, ...a.expiringSoon].map((e) => e.id)).size)),
      fetchLossReports().then((r) => setLossPending(r.reports.filter((x) => x.status === "Chờ xác nhận").length)),
    ]).catch(() => setError(true)).finally(() => setLoading(false))
  }, [])
  useEffect(() => { load() }, [load])
  const t0 = new Date(); t0.setHours(0, 0, 0, 0)
  const pendingAll = records.filter((r) => r.status === "Chờ duyệt").sort((a, b) => (parseVnDate(a.borrowDate)?.getTime() || 0) - (parseVnDate(b.borrowDate)?.getTime() || 0))
  const pending = pendingAll.filter((r) => !isOverduePending(r, t0))
  const pendingExpired = pendingAll.filter((r) => isOverduePending(r, t0))
  const approved = records.filter((r) => r.status === "Đã duyệt")
  const ready = records.filter((r) => r.status === "Sẵn sàng")
  const overdue = records.filter((r) => r.status === "Mượn" && (parseVnDate(r.returnDate)?.getTime() ?? Infinity) < t0.getTime())
  const dueToday = records.filter((r) => isDueToday(r))
  const todayOut = records.filter((r) => r.status === "Mượn" && parseVnDate(r.borrowDate)?.getTime() === t0.getTime())
  const broken = inv.reduce((s, e) => s + e.qtyBroken, 0)
  const openRecords = (filter: string) => {
    if (onOpenRecords) onOpenRecords(filter)
    else go(`muon-tra?filter=${encodeURIComponent(filter)}`)
  }
  const months = rep?.byMonth || []
  const maxM = Math.max(1, ...months.map((m: Report) => m.count))
  const task = (r: BorrowRecord, extra: string) => (
    <li key={r.id} className="py-2 flex items-center justify-between gap-3 text-sm">
      <span className="min-w-0"><span className="font-medium text-gray-900">{r.teacherName}</span> <span className="text-gray-500">· {r.className} · {r.subjectName}</span><span className="block text-xs text-gray-500 truncate">{r.equipment}</span></span>
      <span className="text-xs whitespace-nowrap text-gray-600">{extra}</span>
    </li>
  )
  return (
    <div className="space-y-6">
      {error && !loading && (
        <div role="alert" className="rounded-md bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm flex items-center justify-between gap-3">
          <span>Không tải được dữ liệu</span>
          <button onClick={load} className="px-3 py-1 rounded-lg bg-white border border-red-200 font-semibold hover:bg-red-100">Thử lại</button>
        </div>
      )}
      <div className="grid ui-stat-grid auto-rows-fr gap-4">
        <StatCard loading={loading} label="Phiếu quá hạn" value={overdue.length} icon={<Clock3 size={20} />}
          tone={overdue.length ? "danger" : "neutral"} onClick={() => openRecords("overdue")} />
        <StatCard loading={loading} label="Chờ duyệt" value={pendingAll.length} icon={<FileClock size={20} />}
          sub={pendingExpired.length ? `${pendingExpired.length} phiếu quá ngày` : undefined}
          tone={pendingAll.length ? "warn" : "neutral"} onClick={() => openRecords("Chờ duyệt")} />
        <StatCard loading={loading} label="Cần chuẩn bị" value={approved.length} icon={<ClipboardList size={20} />}
          onClick={() => openRecords("Đã duyệt")} />
        <StatCard loading={loading} label="Sẵn sàng bàn giao" value={ready.length} icon={<Truck size={20} />}
          tone={ready.length ? "ok" : "neutral"} onClick={() => openRecords("Sẵn sàng")} />
        <StatCard loading={loading} label="Cần nhận trả hôm nay" value={dueToday.length} icon={<CalendarClock size={20} />}
          onClick={() => openRecords("due_today")} />
        <StatCard loading={loading} label="Hóa chất hết hạn / sắp hết hạn" value={chemAlerts} icon={<FlaskConical size={20} />}
          tone={chemAlerts ? "warn" : "neutral"} onClick={user?.isEquipment ? () => go("hoa-chat?filter=expiry") : undefined} />
        <StatCard loading={loading} label="Phiếu bảo trì đang xử lý" value={running} icon={<Wrench size={20} />}
          sub={broken ? `${broken} thiết bị hỏng chờ sửa` : undefined}
          onClick={user?.isEquipment ? () => go("bao-tri?filter=running") : undefined} />
        <StatCard loading={loading} label="Báo mất chờ xác nhận" value={lossPending} icon={<PackageSearch size={20} />}
          tone={lossPending ? "warn" : "neutral"} onClick={() => go("xac-nhan-mat?filter=pending")} />
      </div>
      <div className="grid items-start lg:grid-cols-3 gap-4">
        <div className={`${card} p-5 min-w-0 lg:col-span-2`}>
          <h2 className="mb-3 font-bold text-gray-900">Phiếu mượn cần xử lý</h2>
          {loading ? (
            <div className="space-y-2.5 py-2">{[1, 2, 3].map((i) => <div key={i} className="h-5 rounded bg-gray-100 animate-pulse" />)}</div>
          ) : pending.length + pendingExpired.length + approved.length + ready.length + overdue.length + todayOut.length === 0 ? <p className="text-sm text-gray-500 py-6 text-center">Không có phiếu mượn cần xử lý.</p> : (
            <div className="grid md:grid-cols-2 gap-4">
              <div><button type="button" onClick={() => go("muon-tra?filter=Chờ duyệt")} className="block text-left text-sm font-semibold text-amber-800 mb-1 hover:underline">Chờ duyệt ({pending.length})</button><ul className="divide-y divide-gray-50">{pending.slice(0, 5).map((r) => task(r, `mượn ${r.borrowDate}`))}</ul>
                {approved.length > 0 && <><button type="button" onClick={() => go("muon-tra?filter=Đã duyệt")} className="block text-left text-sm font-semibold text-indigo-800 mt-3 mb-1 hover:underline">Cần chuẩn bị ({approved.length})</button><ul className="divide-y divide-gray-50">{approved.slice(0, 4).map((r) => task(r, `mượn ${r.borrowDate}`))}</ul></>}
                {pendingExpired.length > 0 && <><button type="button" onClick={() => go("muon-tra?filter=stale_pending")} className="block text-left text-sm font-semibold text-gray-600 mt-3 mb-1 hover:underline">Quá ngày, chưa duyệt ({pendingExpired.length})</button><ul className="divide-y divide-gray-50">{pendingExpired.slice(0, 5).map((r) => task(r, `quá ngày · mượn ${r.borrowDate}`))}</ul></>}
              </div>
              <div><button type="button" onClick={() => go("muon-tra?filter=overdue")} className="block text-left text-sm font-semibold text-rose-800 mb-1 hover:underline">Quá hạn trả ({overdue.length})</button><ul className="divide-y divide-gray-50">{overdue.slice(0, 5).map((r) => task(r, `hạn ${r.returnDate}`))}</ul>
                {ready.length > 0 && <><button type="button" onClick={() => go("muon-tra?filter=Sẵn sàng")} className="block text-left text-sm font-semibold text-teal-800 mt-3 mb-1 hover:underline">Sẵn sàng bàn giao ({ready.length})</button><ul className="divide-y divide-gray-50">{ready.slice(0, 4).map((r) => task(r, r.period || r.borrowDate))}</ul></>}
                {todayOut.length > 0 && <><button type="button" onClick={() => go("muon-tra?filter=Mượn")} className="block text-left text-sm font-semibold text-blue-800 mt-3 mb-1 hover:underline">Giao trong hôm nay ({todayOut.length})</button><ul className="divide-y divide-gray-50">{todayOut.slice(0, 4).map((r) => task(r, r.period || ""))}</ul></>}
              </div>
            </div>
          )}
        </div>
        <div className={`${card} p-5`}>
          <h2 className="font-bold text-gray-900 mb-3">Hoạt động gần đây</h2>
          {loading ? (
            <div className="space-y-2.5">{[1, 2, 3].map((i) => <div key={i} className="h-5 rounded bg-gray-100 animate-pulse" />)}</div>
          ) : notifs.length === 0 ? <p className="text-sm text-gray-500">Chưa có</p> : (
            <ul className="space-y-2.5">{notifs.map((n) => <li key={n.id} className="text-sm"><div className="font-medium text-gray-800">{n.title}</div><div className="text-xs text-gray-500 truncate" title={n.message}>{n.message}</div><div className="text-xs text-gray-500">{fmtTime(n.createdAt)}</div></li>)}</ul>
          )}
        </div>
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className={`${card} p-5 min-w-0 lg:col-span-2`}>
          <h2 className="font-bold text-gray-900 mb-3">Lượt mượn theo tháng – năm học {rep?.schoolYear || ""}</h2>
          {months.length === 0 ? <p className="text-sm text-gray-500">Chưa có dữ liệu</p> : (
            <div className="flex items-end gap-3 h-40">{months.map((m: Report) => (
              <div key={m.month} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                <span className="text-sm font-medium text-[#555b66] mb-1.5">{m.count}</span>
                <div className="w-full max-w-12 bg-[#14264b] rounded-t" style={{ height: `${(m.count / maxM) * 100}%` }} />
                <span className="text-xs text-gray-500 mt-1">{m.month.slice(0, 5)}</span>
              </div>
            ))}</div>
          )}
        </div>
        <div className={`${card} p-5`}>
          <h2 className="font-bold text-gray-900 mb-3">Năm học này</h2>
          {rep ? (
            <dl className="text-sm space-y-2">
              {[["Phiếu mượn", rep.summary.records], ["Giáo viên đã mượn", rep.summary.teachers], ["Lần trả trễ", rep.summary.lateReturns], ["Hỏng / mất khi trả", `${rep.summary.damaged} / ${rep.summary.lost}`], ["Chi mua mới", money(rep.summary.purchaseTotal)], ["Chi bảo trì", money(rep.summary.maintenanceCost)], ["Ghi giảm", `${rep.summary.disposedCount || 0} thiết bị`]].map(([k, v]) => (
                <div key={String(k)} className="flex justify-between gap-3"><dt className="text-gray-500">{k}</dt><dd className="font-semibold text-gray-900">{v}</dd></div>
              ))}
            </dl>
          ) : <p className="text-sm text-gray-500">Đang tải…</p>}
        </div>
      </div>
    </div>
  )
}

// GHI GIẢM THIẾT BỊ
export function DisposalTab({ subjects, lossReport, onClearLossReport, focusDisposalId, onClearFocus }: { subjects: Subject[]; lossReport?: LossReport | null; onClearLossReport?: () => void; focusDisposalId?: string | null; onClearFocus?: () => void }) {
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [inventory, setInventory] = useState<Equipment[]>([])
  const [list, setList] = useState<Disposal[] | null>(null)
  const [tab, setTab] = useState<"create" | "list">(focusDisposalId ? "list" : "create")
  const [listQ, setListQ] = useState("")
  const [f, setF] = useState({ equipmentId: "", quantity: 1, source: "broken", reason: "Thanh lý", decisionNo: "", note: "", date: todayIso() })
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [ok, setOk] = useState("")
  const [busy, setBusy] = useState(false)
  const [caps, setCaps] = useState<Capabilities | null>(null)
  useEffect(() => {
    fetchCapabilities().then(setCaps).catch(() => setError("Không tải được quyền ghi giảm. Vui lòng tải lại trang."))
  }, [])
  // Đã có Ban giám hiệu: nhân viên chỉ lập đề nghị; Ban giám hiệu duyệt (kèm số quyết định) thì mới trừ kho
  const proposeOnly = !!caps?.principalConfigured && !caps.canDecide
  const load = useCallback(() => { fetchInventory().then(setInventory).catch(() => {}); fetchDisposals().then(setList).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!lossReport) return
    setF((cur) => ({
      ...cur,
      equipmentId: lossReport.equipmentId,
      quantity: lossReport.quantity,
      source: "lost",
      reason: "Mất",
      note: lossReport.decisionNote || lossReport.note || `Từ biên bản xác nhận mất ${lossReport.id}`,
    }))
    setTab("create")
    setError(""); setOk("")
  }, [lossReport])
  useEffect(() => {
    if (!focusDisposalId) return
    setHighlightId(focusDisposalId)
    setTab("list")
    onClearFocus?.()
  }, [focusDisposalId, onClearFocus])
  const eq = inventory.find((e) => e.id === f.equipmentId)
  const max = eq ? (f.source === "good" ? eq.qtyGood : f.source === "lost" ? eq.qtyLost : eq.qtyBroken) : 0
  const clearLossLink = () => {
    setF({ equipmentId: "", quantity: 1, source: "broken", reason: "Thanh lý", decisionNo: "", note: "", date: todayIso() })
    setError(""); setOk("")
    onClearLossReport?.()
  }
  const save = async () => {
    setBusy(true); setError(""); setOk("")
    try {
      const d = await createDisposal({ ...f, date: isoToVn(f.date), ...(lossReport ? { lossReportId: lossReport.id } : {}) })
      setOk(d.status === "Chờ duyệt" ? `Đã gửi đề nghị ghi giảm (${d.reason || f.reason}) ${d.quantity} “${d.name}”. Kho chưa bị trừ cho đến khi Ban giám hiệu duyệt.` : `Đã ghi giảm ${d.quantity} “${d.name}” (${d.reason}).`)
      setHighlightId(d.id)
      setF({ ...f, equipmentId: "", quantity: 1, source: "broken", reason: "Thanh lý", decisionNo: "", note: "" })
      if (lossReport) onClearLossReport?.()
      setTab("list")
      load()
    }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const approvedDisposals = (list || []).filter((d) => d.status !== "Chờ duyệt" && d.status !== "Từ chối")
  const total = approvedDisposals.reduce((s, d) => s + d.value, 0)
  const lq = fold(listQ.trim())
  const filteredList = list === null ? null : (lq ? list.filter((d) => fold(`${d.name} ${d.reason} ${d.decisionNo || ""} ${d.note || ""}`).includes(lq)) : list)
  const exportDisposals = () => {
    const items = approvedDisposals
    const cQty = colLetter(2), cPrice = colLetter(5), cVal = colLetter(6)
    const rows: Record<string, ExcelValue>[] = items.map((d, idx) => {
      const r = idx + 2
      const price = d.unitPrice || 0
      return {
        "Ngày": d.date,
        "Thiết bị": d.name,
        "Số lượng": numCell(d.quantity, "#,##0"),
        "Lý do": d.reason,
        "Số QĐ/BB": d.decisionNo || "",
        "Đơn giá (đ)": numCell(price, "#,##0"),
        "Giá trị (đ)": d.value === d.quantity * price ? formulaCell(`${cQty}${r}*${cPrice}${r}`, d.value, "#,##0") : numCell(d.value ?? 0, "#,##0"),
        "Ghi chú": d.note || "",
        "Người lập": d.createdBy || "",
      }
    })
    if (items.length > 0) {
      const n = items.length + 1
      rows.push({
        "Ngày": "",
        "Thiết bị": "Tổng cộng",
        "Số lượng": formulaCell(`SUM(${cQty}2:${cQty}${n})`, items.reduce((s, d) => s + d.quantity, 0), "#,##0"),
        "Lý do": "",
        "Số QĐ/BB": "",
        "Đơn giá (đ)": "",
        "Giá trị (đ)": formulaCell(`SUM(${cVal}2:${cVal}${n})`, items.reduce((s, d) => s + (d.value ?? 0), 0), "#,##0"),
        "Ghi chú": "",
        "Người lập": "",
      })
    }
    exportExcel("Ghi-giam-thiet-bi.xlsx", [{ name: "Ghi giảm", rows }])
  }
  return (
    <div className="space-y-5">
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
      <div role="tablist" aria-label="Chế độ ghi giảm" className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
        <button type="button" role="tab" aria-selected={tab === "create"} onClick={() => setTab("create")} className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === "create" ? "bg-[#14264b] text-white" : "bg-white border border-[#e5e2da] text-gray-700 hover:bg-gray-50"}`}>
          Lập phiếu
        </button>
        <button type="button" role="tab" aria-selected={tab === "list"} onClick={() => setTab("list")} className={`px-4 py-2 rounded-lg text-sm font-semibold ${tab === "list" ? "bg-[#14264b] text-white" : "bg-white border border-[#e5e2da] text-gray-700 hover:bg-gray-50"}`}>
          Danh sách ({list?.length ?? 0})
        </button>
      </div>

      <Err msg={error} />
      {ok && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm">{ok}</div>}

      {tab === "create" ? (
        <div className={`${card} p-6 max-w-4xl`}>
          <h2 className="font-bold text-gray-900 mb-1">{proposeOnly ? "Lập đề nghị ghi giảm" : "Lập chứng từ ghi giảm"}</h2>
          <p className="text-xs text-gray-500 mb-4">{proposeOnly ? "Đề nghị được gửi Ban giám hiệu. Ban giám hiệu duyệt và ghi số quyết định thì thiết bị mới rời khỏi số liệu kho." : "Dùng khi thanh lý, xác nhận mất, điều chuyển sang đơn vị khác. Thiết bị ghi giảm rời khỏi số liệu kho."}</p>
          {lossReport && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3.5 py-2.5 text-xs mb-4 flex items-start justify-between gap-2">
              <div><strong>Liên kết báo mất đã xác nhận:</strong> {lossReport.name} × {lossReport.quantity}</div>
              <button type="button" onClick={clearLossLink} className="shrink-0 font-semibold underline hover:text-amber-700">Hủy liên kết</button>
            </div>
          )}
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0"><label className={label} htmlFor="d-reason">Lý do</label><select id="d-reason" disabled={Boolean(lossReport)} className={field} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value, source: e.target.value === "Mất" ? "lost" : e.target.value === "Điều chuyển" ? "good" : "broken" })}>{["Thanh lý", "Mất", "Điều chuyển", "Hư hỏng không sửa được", "Khác"].map((r) => <option key={r}>{r}</option>)}</select></div>
              <div className="min-w-0"><label className={label} htmlFor="d-date">Ngày</label><input id="d-date" type="date" className={field} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
            </div>
            <div className="min-w-0">
              <label className={label} htmlFor="d-eq">Tìm và chọn thiết bị *</label>
              <EquipmentPicker id="d-eq" inventory={inventory} subjects={subjects} value={f.equipmentId}
                disabled={Boolean(lossReport)} onChange={(equipmentId) => setF({ ...f, equipmentId, quantity: 1 })} />
              {eq && <p className="mt-1.5 text-xs text-slate-600">Mã {eq.id} · Tốt {eq.qtyGood} · Hỏng {eq.qtyBroken} · Mất {eq.qtyLost}</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0"><label className={label} htmlFor="d-src">Lấy từ nhóm</label><select id="d-src" disabled={Boolean(lossReport)} className={field} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="broken">Đang hỏng</option><option value="lost">Đã ghi mất</option><option value="good">Đang tốt</option></select></div>
              <div className="min-w-0"><label className={label} htmlFor="d-qty">Số lượng {eq && `(tối đa ${max})`}</label><input id="d-qty" disabled={Boolean(lossReport)} type="number" min={1} className={field} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {caps && !proposeOnly && <div><label className={label} htmlFor="d-no">Số quyết định / biên bản</label><input id="d-no" className={field} value={f.decisionNo} onChange={(e) => setF({ ...f, decisionNo: e.target.value })} placeholder="VD: 12/QĐ-THCSLĐ" /></div>}
              <div className={proposeOnly ? "sm:col-span-2" : undefined}><label className={label} htmlFor="d-note">Ghi chú</label><input id="d-note" className={field} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
            </div>
          </div>
          <div className="flex justify-end mt-5"><button onClick={save} disabled={busy || !caps || !f.equipmentId || f.quantity > max || caps.viewOnlyAdmin} className={btnPrimary}>{proposeOnly ? "Gửi đề nghị" : "Ghi giảm"}</button></div>
        </div>
      ) : (
        <div className={`${card} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-bold text-gray-900">Lịch sử ghi giảm</h2>
              <input
                type="search"
                aria-label="Tìm lịch sử ghi giảm không dấu"
                className="w-full sm:w-72 border border-[#e5e2da] rounded-lg px-3.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50"
                placeholder="Tìm thiết bị, số QĐ, ghi chú (không dấu)…"
                value={listQ}
                onChange={(e) => setListQ(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-500">Giá trị: <strong className="text-gray-800">{money(total)}</strong></span>
              <button disabled={!approvedDisposals.length} onClick={exportDisposals} className={btnGhost}>Xuất Excel</button>
            </div>
          </div>
          {filteredList === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : filteredList.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">{lq ? "Không có chứng từ ghi giảm khớp bộ lọc" : "Chưa có chứng từ ghi giảm"}</p> : (
            <div className="relative overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="bg-gray-50">{["Ngày", "Thiết bị", "SL", "Lý do · Trạng thái", "Số QĐ · Giá trị", ""].map((h) => <th key={h} className={`${th} ${["SL", "Số QĐ · Giá trị"].includes(h) ? "text-right tabular-nums" : ""}`}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-50">{filteredList.map((d) => <tr key={d.id} className={highlightId === d.id ? "bg-amber-50/70" : undefined}><td className="px-4 py-3 text-xs whitespace-nowrap tabular-nums">{d.date}</td><td className="px-4 py-3 min-w-[200px]">{d.name}{d.lossReportId && <span className="inline-block ml-1.5 px-1.5 py-0.5 text-[11px] font-medium rounded bg-rose-50 text-rose-700 border border-rose-200">Từ báo mất</span>}{d.note && <div className="text-xs text-gray-500">{d.note}</div>}</td><td className="px-4 py-3 text-right tabular-nums font-semibold">{d.quantity}</td><td className="px-4 py-3"><div>{d.reason}</div><div className="text-xs mt-1">{d.status === "Chờ duyệt" ? (caps?.canDecide ? <span className="flex flex-wrap gap-1"><button onClick={() => setDlg({ title: "Duyệt đề nghị ghi giảm", inputLabel: "Số quyết định ghi giảm của Hiệu trưởng", required: true, onConfirm: async (no) => { await decideDisposal(d.id, true, no, ""); load() } })} className="px-2 py-1 rounded-md bg-[#14264b] text-white font-semibold">Duyệt</button><button onClick={() => setDlg({ title: "Không duyệt đề nghị ghi giảm", inputLabel: "Lý do không duyệt", required: true, onConfirm: async (n) => { await decideDisposal(d.id, false, "", n); load() } })} className="px-2 py-1 rounded-md bg-gray-100 font-semibold">Từ chối</button></span> : <span className="text-amber-700 font-semibold">Chờ Ban giám hiệu duyệt</span>) : d.status === "Từ chối" ? <div>
                  <span className="font-semibold text-red-700">Không duyệt</span>
                  {d.decisionNote && <p className="mt-1 break-words text-slate-600">{d.decisionNote}</p>}
                </div> : <span className="text-green-700 font-semibold">Đã ghi giảm</span>}</div></td><td className="px-4 py-3 text-right tabular-nums text-xs"><div>{d.decisionNo || <span className="text-gray-400">—</span>}</div><div className="font-semibold text-gray-800 mt-0.5">{money(d.value)}</div></td><td className="px-4 py-3 whitespace-nowrap"><button disabled={d.status === "Chờ duyệt" || d.status === "Từ chối"} onClick={() => printDisposalMinutes(d, inventory.find((e) => e.id === d.equipmentId))} className="text-xs font-semibold text-[#14264b] hover:underline disabled:opacity-40">In biên bản</button></td></tr>)}</tbody>
            </table></div>
          )}
        </div>
      )}
    </div>
  )
}

// SỔ SÁCH, BIỂU MẪU IN
export function BooksTab({ subjects }: { subjects: Subject[] }) {
  const ps = useMemo(() => presets(), [])
  const [from, setFrom] = useState(ps[3].from)
  const [to, setTo] = useState(ps[3].to)
  const [subjectId, setSubjectId] = useState("")
  const [error, setError] = useState("")
  const [printBy, setPrintBy] = useState("teacher")
  const [usage, setUsage] = useState("")
  const [withCover, setWithCover] = useState(true)
  const [rooms, setRooms] = useState<Room[]>([])
  const [roomId, setRoomId] = useState("")
  useEffect(() => { fetchRooms().then((l) => { setRooms(l); if (l[0]) setRoomId(l[0].id) }).catch(() => {}) }, [])
  const sName = (id: string) => subjects.find((s) => s.id === id)?.name || ""
  const scope = subjectId ? ` – môn ${sName(subjectId)}` : ""

  const borrowBook = async (excel: boolean) => {
    setError("")
    const w = !excel ? preparePrintWindow("Đang chuẩn bị sổ in…") : null
    try {
      const r = await fetchReport(isoToVn(from), isoToVn(to))
      const byKey = (x: Report) => (printBy === "teacher" ? x.teacherName : printBy === "group" ? x.group || "(chưa có tổ)" : x.subject)
      // Sổ theo kiểu phần mềm quản lý thiết bị: nhóm theo giáo viên / môn / tổ, trong nhóm xếp theo ngày mượn
      const list = (r.records as Report[])
        .filter((x) => x.status !== "Từ chối" && x.status !== "Chờ duyệt")
        .filter((x) => !subjectId || x.subject === sName(subjectId))
        .filter((x) => !usage || x.usageType === usage)
        .sort((a, b) => String(byKey(a)).localeCompare(String(byKey(b)), "vi") || (parseVnDate(a.borrowDate)?.getTime() || 0) - (parseVnDate(b.borrowDate)?.getTime() || 0))
      const head = ["Nhóm", "STT", "Họ tên giáo viên", "Tổ bộ môn", "Ngày mượn", "Ngày trả", "Số phiếu", "Ngày lập", "Thiết bị mượn sử dụng", "SL", "Tiết dạy", "Tên bài dạy", "Lớp", "Loại tiết", "Tình trạng khi trả", "Ký mượn", "Ký trả"]
      const rows = list.map((x, i) => [byKey(x), i + 1, x.teacherName, x.group, x.borrowDate, x.status === "Trả" ? x.returnDate : "", x.code, x.createdOn, x.equipment, x.quantity, x.period || "", x.lessonName, x.className, x.usageType,
        x.status === "Trả" ? ([x.damaged ? `Hỏng ${x.damaged}` : "", x.lost ? `Mất ${x.lost}` : ""].filter(Boolean).join(", ") || "BT") : "Đang mượn", "", ""])
      const title = "SỔ MƯỢN TRẢ THIẾT BỊ DẠY HỌC"
      const sub = `Từ ngày ${r.from} đến ngày ${r.to}${scope}${usage ? ` – tiết ${usage.toLowerCase()}` : ""}`
      if (excel) await exportExcel(`So-muon-tra-thiet-bi_${r.from.replace(/\//g, "-")}_${r.to.replace(/\//g, "-")}.xlsx`, [{ name: "Sổ mượn trả", rows: rows.map((row) => Object.fromEntries(head.map((h, i) => [h, row[i]]))) }])
      else printDoc(title, sub, head, rows, true, { cover: withCover, comments: withCover, groupCol: 0, targetWindow: w })
    } catch (e) {
      if (w && !w.closed) w.close()
      setError(e instanceof Error ? e.message : "Lỗi")
    }
  }
  const roomBook = async (excel: boolean) => {
    setError("")
    if (!roomId) { setError("Chọn phòng bộ môn để in sổ nhật ký"); return }
    const w = !excel ? preparePrintWindow("Đang chuẩn bị sổ in…") : null
    try {
      const r = await fetchRoomLog(roomId, isoToVn(from), isoToVn(to))
      const head = ["STT", "Ngày", "Tiết", "Lớp", "Giáo viên", "Môn", "Tên bài dạy", "Thiết bị sử dụng", "Tình trạng phòng/thiết bị sau tiết", "Ký"]
      const rows = r.entries.map((x, i) => [i + 1, x.date, x.period, x.className, x.teacherName, x.subject, x.lessonName, x.equipment, x.condition || (x.status === "Mượn" ? "Đang sử dụng" : ""), ""])
      if (excel) await exportExcel(`So-nhat-ky-${r.room.name.replace(/\s+/g, "-")}.xlsx`, [{ name: "Nhật ký phòng", rows: rows.map((row) => Object.fromEntries(head.map((h, i) => [h, row[i]]))) }])
      const shareText = r.share && Object.keys(r.share).length > 1 ? ` · Phòng ghép – số tiết theo môn: ${Object.entries(r.share).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""
      if (!excel) printDoc(`SỔ NHẬT KÝ SỬ DỤNG ${r.room.name.toUpperCase()}`, `Từ ngày ${isoToVn(from)} đến ngày ${isoToVn(to)}${shareText}`, head, rows, true, { cover: withCover, targetWindow: w })
    } catch (e) {
      if (w && !w.closed) w.close()
      setError(e instanceof Error ? e.message : "Lỗi")
    }
  }
  const assetBook = async (excel: boolean) => {
    setError("")
    const w = !excel ? preparePrintWindow("Đang chuẩn bị sổ in…") : null
    try {
      const inv = (await fetchInventory()).filter((e) => !subjectId || e.subjectId === subjectId)
      const head = ["STT", "Mã thiết bị", "Tên thiết bị", "Môn", "ĐVT", "Nước sản xuất", "Năm sử dụng", "Nguồn KP", "Tốt", "Hỏng", "Đang sửa", "Mất", "Đơn giá (đ)", "Thành tiền (đ)", "Vị trí"]
      const cGood = colLetter(8), cBroken = colLetter(9), cRepair = colLetter(10), cLost = colLetter(11), cPrice = colLetter(12), cAmt = colLetter(13)
      const sumGood = inv.reduce((s, e) => s + (e.qtyGood || 0), 0)
      const sumBroken = inv.reduce((s, e) => s + (e.qtyBroken || 0), 0)
      const sumRepair = inv.reduce((s, e) => s + (e.qtyRepair || 0), 0)
      const sumLost = inv.reduce((s, e) => s + (e.qtyLost || 0), 0)
      const sumAmt = inv.reduce((s, e) => s + ((e.qtyGood || 0) + (e.qtyBroken || 0) + (e.qtyRepair || 0)) * (e.unitPrice || 0), 0)
      if (excel) {
        const rows: Record<string, ExcelValue>[] = inv.map((e, i) => {
          const r = i + 2
          const good = e.qtyGood || 0, broken = e.qtyBroken || 0, repair = e.qtyRepair || 0, lost = e.qtyLost || 0
          const amt = (good + broken + repair) * (e.unitPrice || 0)
          return {
            "STT": i + 1,
            "Mã thiết bị": e.id,
            "Tên thiết bị": e.name,
            "Môn": sName(e.subjectId),
            "ĐVT": e.unit || "",
            "Nước sản xuất": e.origin || "",
            "Năm sử dụng": typeof e.yearInUse === "number" ? numCell(e.yearInUse, "0") : (e.yearInUse || ""),
            "Nguồn KP": e.fundSource || "",
            "Tốt": numCell(good, "#,##0"),
            "Hỏng": numCell(broken, "#,##0"),
            "Đang sửa": numCell(repair, "#,##0"),
            "Mất": numCell(lost, "#,##0"),
            "Đơn giá (đ)": numCell(e.unitPrice || 0, "#,##0"),
            "Thành tiền (đ)": formulaCell(`(${cGood}${r}+${cBroken}${r}+${cRepair}${r})*${cPrice}${r}`, amt, "#,##0"),
            "Vị trí": e.location || "",
          }
        })
        if (inv.length > 0) {
          const n = inv.length + 1
          rows.push({
            "STT": "", "Mã thiết bị": "", "Tên thiết bị": "Tổng cộng", "Môn": "", "ĐVT": "", "Nước sản xuất": "", "Năm sử dụng": "", "Nguồn KP": "",
            "Tốt": formulaCell(`SUM(${cGood}2:${cGood}${n})`, sumGood, "#,##0"),
            "Hỏng": formulaCell(`SUM(${cBroken}2:${cBroken}${n})`, sumBroken, "#,##0"),
            "Đang sửa": formulaCell(`SUM(${cRepair}2:${cRepair}${n})`, sumRepair, "#,##0"),
            "Mất": formulaCell(`SUM(${cLost}2:${cLost}${n})`, sumLost, "#,##0"),
            "Đơn giá (đ)": "",
            "Thành tiền (đ)": formulaCell(`SUM(${cAmt}2:${cAmt}${n})`, sumAmt, "#,##0"),
            "Vị trí": "",
          })
        }
        await exportExcel("So-quan-ly-thiet-bi.xlsx", [{ name: "Sổ quản lý thiết bị", rows, columns: head }])
      } else {
        const rows: (string | number)[][] = inv.map((e, i) => {
          const good = e.qtyGood || 0, broken = e.qtyBroken || 0, repair = e.qtyRepair || 0, lost = e.qtyLost || 0
          return [i + 1, e.id, e.name, sName(e.subjectId), e.unit || "", e.origin || "", e.yearInUse || "", e.fundSource || "", good, broken, repair, lost, (e.unitPrice || 0).toLocaleString("vi-VN"), ((good + broken + repair) * (e.unitPrice || 0)).toLocaleString("vi-VN"), e.location]
        })
        if (inv.length > 0) {
          rows.push(["", "", "Tổng cộng", "", "", "", "", "", sumGood, sumBroken, sumRepair, sumLost, "", sumAmt.toLocaleString("vi-VN"), ""])
        }
        printDoc("SỔ QUẢN LÝ THIẾT BỊ DẠY HỌC", `Tính đến ngày ${new Date().toLocaleDateString("vi-VN")}${scope}`, head, rows, true, { targetWindow: w })
      }
    } catch (e) {
      if (w && !w.closed) w.close()
      setError(e instanceof Error ? e.message : "Lỗi")
    }
  }
  const damageBook = async (excel: boolean) => {
    setError("")
    const w = !excel ? preparePrintWindow("Đang chuẩn bị sổ in…") : null
    try {
      const [m, d] = await Promise.all([fetchMaintenance(), fetchDisposals()])
      const inRange = (x: string) => { const t = parseVnDate(x); return !!t && t >= new Date(from) && t <= new Date(to + "T23:59:59") }
      const entries = [
        ...m
          .filter((x) => inRange(x.date) && (!subjectId || x.subjectId === subjectId))
          .map((x) => ({
            date: x.date,
            name: x.name,
            qty: x.quantity || 0,
            content: `${x.kind}: ${x.content || ""}`,
            result: x.status === "Hoàn thành"
              ? `Sửa được ${x.repaired}, ${x.proposedDisposal ? "đề nghị thanh lý " + x.proposedDisposal : "thanh lý " + (x.disposed || 0)}`
              : "Đang thực hiện",
            repairCost: x.cost || 0,
            disposalValue: null as number | null,
          })),
        ...d
          .filter((x) => !x.status || x.status === "Đã duyệt")
          .map((x) => ({ ...x, date: x.effectiveDate || x.date }))
          .filter((x) => inRange(x.date) && (!subjectId || x.subjectId === subjectId))
          .map((x) => ({
            date: x.date,
            name: x.name,
            qty: x.quantity || 0,
            content: `Ghi giảm: ${x.reason}${x.decisionNo ? ` (${x.decisionNo})` : ""}`,
            result: x.note || "",
            repairCost: null as number | null,
            disposalValue: x.value || 0,
          })),
      ].sort((a, b) => (parseVnDate(a.date)?.getTime() || 0) - (parseVnDate(b.date)?.getTime() || 0))

      const head = ["STT", "Ngày", "Thiết bị", "Số lượng", "Nội dung", "Kết quả / ghi chú", "Chi phí sửa chữa (đ)", "Giá trị ghi giảm (đ)"]
      const totalQty = entries.reduce((s, x) => s + x.qty, 0)
      const totalRepair = entries.reduce((s, x) => s + (x.repairCost ?? 0), 0)
      const totalDisposal = entries.reduce((s, x) => s + (x.disposalValue ?? 0), 0)

      if (excel) {
        const cQty = colLetter(3), cRepair = colLetter(6), cDisposal = colLetter(7)
        const rows: Record<string, ExcelValue>[] = entries.map((x, i) => ({
          "STT": i + 1,
          "Ngày": x.date,
          "Thiết bị": x.name,
          "Số lượng": numCell(x.qty, "#,##0"),
          "Nội dung": x.content,
          "Kết quả / ghi chú": x.result,
          "Chi phí sửa chữa (đ)": x.repairCost === null ? "" : numCell(x.repairCost, "#,##0"),
          "Giá trị ghi giảm (đ)": x.disposalValue === null ? "" : numCell(x.disposalValue, "#,##0"),
        }))
        if (entries.length > 0) {
          const rEnd = entries.length + 1
          rows.push({
            "STT": "",
            "Ngày": "",
            "Thiết bị": "Tổng cộng",
            "Số lượng": formulaCell(`SUM(${cQty}2:${cQty}${rEnd})`, totalQty, "#,##0"),
            "Nội dung": "",
            "Kết quả / ghi chú": "",
            "Chi phí sửa chữa (đ)": formulaCell(`SUM(${cRepair}2:${cRepair}${rEnd})`, totalRepair, "#,##0"),
            "Giá trị ghi giảm (đ)": formulaCell(`SUM(${cDisposal}2:${cDisposal}${rEnd})`, totalDisposal, "#,##0"),
          })
        }
        await exportExcel("So-sua-chua-thanh-ly.xlsx", [{ name: "Sửa chữa – thanh lý", rows, columns: head }])
      } else {
        const printRows: (string | number)[][] = entries.map((x, i) => [
          i + 1,
          x.date,
          x.name,
          x.qty,
          x.content,
          x.result,
          x.repairCost === null ? "" : x.repairCost.toLocaleString("vi-VN"),
          x.disposalValue === null ? "" : x.disposalValue.toLocaleString("vi-VN"),
        ])
        if (entries.length > 0) {
          printRows.push(["", "", "Tổng cộng", totalQty, "", "", totalRepair.toLocaleString("vi-VN"), totalDisposal.toLocaleString("vi-VN")])
        }
        printDoc("SỔ THEO DÕI SỬA CHỮA, THANH LÝ THIẾT BỊ", `Từ ngày ${isoToVn(from)} đến ngày ${isoToVn(to)}${scope}`, head, printRows, true, { targetWindow: w })
      }
    } catch (e) {
      if (w && !w.closed) w.close()
      setError(e instanceof Error ? e.message : "Lỗi")
    }
  }
  const conditionBook = async (excel: boolean) => {
    setError("")
    const w = !excel ? preparePrintWindow("Đang chuẩn bị sổ in…") : null
    try {
      const t = new Date(), sy = t.getMonth() >= 8 ? t.getFullYear() : t.getFullYear() - 1
      const [inv, ch] = await Promise.all([fetchInventory(), fetchChanges(`${sy}-09-01`, `${sy + 1}-08-31T23:59:59`)])
      const sum = (id: string, keys: string[], pos = true) => ch.filter((c) => c.equipmentId === id).reduce((a, c) => a + keys.reduce((b, k) => b + (pos ? Math.max(0, c.diff[k] || 0) : 0), 0), 0)
      const list = inv.filter((e) => !subjectId || e.subjectId === subjectId)
      const head = ["STT", "Tên thiết bị", "Năm SD", "Nước SX", "Kí hiệu / mã", "Ngày nhập kho", "Số lượng", "Chất lượng (%)", `Tổng số ${sy}–${sy + 1}`, "Nhập mới (SL)", "Hư hỏng, thất thoát (SL)"]
      const rows = list.map((e, i) => {
        const total = e.qtyGood + e.qtyBroken + e.qtyRepair + (e.qtyLostPending || 0)
        const newIn = ch.filter((c) => c.equipmentId === e.id && c.kind === "Ghi tăng").reduce((a, c) => a + (c.diff.qtyGood || 0), 0)
        return [i + 1, e.name, e.yearInUse || "", e.origin || "", e.id, e.updatedAt ? new Date((e as Equipment & { createdAt?: string }).createdAt || e.updatedAt).toLocaleDateString("vi-VN") : "",
          total, total ? Math.round((e.qtyGood / total) * 100) : 0, total, newIn, sum(e.id, ["qtyBroken", "qtyLostPending", "qtyLost"])]
      })
      if (excel) await exportExcel("So-theo-doi-tinh-trang-thiet-bi-Mau1.xlsx", [{ name: "Mẫu 1", rows: rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))) }])
      else printDoc("SỔ THEO DÕI TÌNH TRẠNG THIẾT BỊ DẠY HỌC", `Năm học ${sy} – ${sy + 1}${scope} · Chất lượng (%) = số tốt / tổng số`, head, rows, true, { cover: withCover, targetWindow: w })
    } catch (e) {
      if (w && !w.closed) w.close()
      setError(e instanceof Error ? e.message : "Lỗi")
    }
  }
  const books: [string, string, (excel: boolean) => void][] = [
    ["Sổ mượn trả thiết bị", "Nhóm theo giáo viên / môn / tổ: ngày mượn – trả, số phiếu, ngày lập phiếu, thiết bị, tiết dạy, tên bài dạy, lớp, loại tiết, tình trạng khi trả (BT/Hỏng/Mất), cột ký. Có trang bìa và trang nhận xét của Hiệu trưởng.", borrowBook],
    ["Sổ nhật ký sử dụng phòng bộ môn", "Theo từng phòng: ngày, tiết, lớp, giáo viên, bài dạy, thiết bị sử dụng, tình trạng sau tiết.", roomBook],
    ["Sổ quản lý thiết bị", "Danh mục toàn bộ thiết bị: mã, đơn vị tính, nước sản xuất, năm sử dụng, nguồn kinh phí, số lượng theo tình trạng, giá trị.", assetBook],
    ["Sổ theo dõi sửa chữa, thanh lý", "Các lần bảo trì, sửa chữa và chứng từ ghi giảm trong kỳ, kèm chi phí.", damageBook],
    ["Sổ theo dõi tình trạng thiết bị (Mẫu 1)", "Năm SX, nước SX, mã, ngày nhập kho, số lượng, chất lượng (%); năm học này: tổng số, nhập mới, hư hỏng – thất thoát (từ nhật ký thay đổi).", conditionBook],
    ["Báo cáo tổng kết năm học", "Theo mẫu báo cáo tổng kết công tác quản lý – sử dụng thiết bị: tình hình, tổ chức thực hiện, kết quả theo tổ, kiến nghị.", () => printSummaryReport("year")],
    ["Báo cáo sơ kết học kỳ I", "Số liệu từ 01/09 đến 15/01 theo cùng bố cục.", () => printSummaryReport("hk1")],
  ]
  return (
    <div className="space-y-6">
      <div className={`${card} p-5 flex flex-wrap items-end gap-3`}>
        <div className="flex flex-wrap gap-2">{ps.map((p) => <button key={p.k} onClick={() => { setFrom(p.from); setTo(p.to) }} aria-pressed={from === p.from && to === p.to} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${from === p.from && to === p.to ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>{p.l}</button>)}</div>
        <div><label className={label} htmlFor="b-from">Từ ngày</label><input id="b-from" type="date" className={fieldBase} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className={label} htmlFor="b-to">Đến ngày</label><input id="b-to" type="date" className={fieldBase} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div><label className={label} htmlFor="b-sub">Môn</label><select id="b-sub" className={fieldBase} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}><option value="">Tất cả</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label className={label} htmlFor="b-by">In theo</label><select id="b-by" className={fieldBase} value={printBy} onChange={(e) => setPrintBy(e.target.value)}><option value="teacher">Giáo viên</option><option value="subject">Môn học</option><option value="group">Tổ bộ môn</option></select></div>
        <div><label className={label} htmlFor="b-use">Loại tiết</label><select id="b-use" className={fieldBase} value={usage} onChange={(e) => setUsage(e.target.value)}><option value="">Tất cả</option><option>Thực hành</option><option>Biểu diễn</option></select></div>
        {rooms.length > 0 && <div><label className={label} htmlFor="b-room">Phòng (sổ nhật ký)</label><select id="b-room" className={fieldBase} value={roomId} onChange={(e) => setRoomId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
        <label className="flex items-center gap-1.5 text-sm text-gray-600 pb-2"><input type="checkbox" checked={withCover} onChange={(e) => setWithCover(e.target.checked)} />In trang bìa + trang nhận xét</label>
      </div>
      <Err msg={error} />
      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
        {books.map(([t, d, fn]) => (
          <div key={t} className={`${card} p-5 flex flex-col`}>
            <h2 className="font-bold text-gray-900 mb-1">{t}</h2>
            <p className="text-xs text-gray-500 flex-1 mb-4">{d}</p>
            <div className="flex gap-2"><button onClick={() => fn(false)} className={btnPrimary}>Xem & in</button><button onClick={() => fn(true)} className={btnGhost}>Xuất Excel</button></div>
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500">Biên bản kiểm kê được xuất trong mục Kiểm kê. Mẫu sổ in ra theo bố cục chung (quốc hiệu, tên trường, chữ ký); nếu trường có mẫu riêng theo quy định của Phòng/Sở, cần đối chiếu và điều chỉnh cột cho khớp.</p>
    </div>
  )
}

// XÁC NHẬN THIẾT BỊ BỊ MẤT (Ban giám hiệu)
export function LossTab({ initialFilter = "", onRequestDisposal, onOpenDisposal }: { initialFilter?: string; onRequestDisposal?: (r: LossReport) => void; onOpenDisposal?: (disposalId: string) => void }) {
  const { user } = useAuth()
  const [d, setD] = useState<{ reports: LossReport[]; canConfirm: boolean; principalConfigured: boolean } | null>(null)
  const [stageFilter, setStageFilter] = useState(initialFilter === "pending" ? "Đang tìm kiếm" : "all")
  useEffect(() => {
    setStageFilter(initialFilter === "pending" ? "Đang tìm kiếm" : "all")
  }, [initialFilter])
  const [traceId, setTraceId] = useState<string | null>(null)
  const [verifying, setVerifying] = useState<LossReport | null>(null)
  const [vf, setVf] = useState({ searchScope: "", involved: "", findings: "" })
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const load = useCallback(() => { fetchLossReports().then(setD).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const [lDlg, setLDlg] = useState<ConfirmDialogState | null>(null)
  const [foundDlg, setFoundDlg] = useState<{ r: LossReport; good: number; broken: number; note: string; err: string } | null>(null)
  const foundDialogRef = useDialogFocus<HTMLDivElement>(!!foundDlg, () => {
    if (foundDlg && busy !== foundDlg.r.id) setFoundDlg(null)
  })
  const act = (r: LossReport, ok: boolean) => {
    if (!ok) {
      setFoundDlg({ r, good: r.quantity, broken: 0, note: "", err: "" })
      return
    }
    setLDlg({
      title: `Xác nhận MẤT ${r.quantity} “${r.name}”?`,
      inputLabel: "Ghi chú (có thể để trống)",
      danger: true,
      confirmText: "Xác nhận mất",
      onConfirm: async (note) => {
        setBusy(r.id); setError("")
        try { await confirmLoss(r.id, note); load() } finally { setBusy("") }
      },
    })
  }
  const submitFound = async () => {
    if (!foundDlg) return
    const { r, good, broken, note } = foundDlg
    if (!Number.isInteger(good) || !Number.isInteger(broken) || good < 0 || broken < 0 || good + broken !== r.quantity) {
      setFoundDlg({ ...foundDlg, err: `Tổng số tốt + hỏng phải bằng đúng ${r.quantity}.` })
      return
    }
    setBusy(r.id); setFoundDlg({ ...foundDlg, err: "" })
    try {
      await rejectLoss(r.id, note, { foundGood: good, foundBroken: broken })
      setFoundDlg(null)
      load()
    } catch (e) {
      setFoundDlg((cur) => (cur ? { ...cur, err: e instanceof Error ? e.message : "Lỗi xử lý báo mất" } : null))
    } finally {
      setBusy("")
    }
  }
  if (!d) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const pending = d.reports.filter((r) => r.status === "Chờ xác nhận")
  const allDone = d.reports.filter((r) => r.status !== "Chờ xác nhận")
  const done = stageFilter === "all" ? allDone : allDone.filter((r) => (r.stage || r.status) === stageFilter)
  const countStage = (stage: string) => allDone.filter((r) => (r.stage || r.status) === stage).length
  const showPending = stageFilter === "all" || stageFilter === "Đang tìm kiếm"
  const src = (r: LossReport) => (r.source === "audit" ? `Kiểm kê: ${r.auditTitle || ""}` : `Phiếu mượn của ${r.teacherName || ""}`)
  return (
    <div className="space-y-6">
      <div role="group" aria-label="Lọc báo mất theo trạng thái" className="flex flex-wrap gap-2">
        {["all", "Đang tìm kiếm", "Đã xác nhận mất", "Chờ duyệt ghi giảm", "Đã ghi giảm", "Đã tìm thấy"].map((key) => {
          const count = key === "all" ? d.reports.length : key === "Đang tìm kiếm" ? pending.length : countStage(key)
          const active = stageFilter === key
          return (
            <button key={key} type="button" aria-pressed={active} aria-label={`${key === "all" ? "Tất cả" : key} (${count})`} onClick={() => setStageFilter(key)}
              className={`inline-flex items-center gap-2 min-h-11 px-3 py-2 rounded-lg text-sm font-semibold border ${active ? "bg-[#14264b] text-white border-[#14264b]" : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"}`}>
              {key === "all" ? "Tất cả" : key}
              <span className={`px-1.5 rounded text-xs tabular-nums ${active ? "bg-white/15" : "bg-slate-100"}`}>{count}</span>
            </button>
          )
        })}
      </div>
      {d.principalConfigured && !d.canConfirm && <p className="text-sm text-gray-500">Việc xác nhận mất do Ban giám hiệu thực hiện; nhân viên thiết bị ghi xác minh và in biên bản.</p>}
      <Err msg={error} />
      <ConfirmDialog state={lDlg} onClose={() => setLDlg(null)} />
      {foundDlg && (() => {
        const { r, good, broken, note, err } = foundDlg
        const valid = Number.isInteger(good) && Number.isInteger(broken) && good >= 0 && broken >= 0 && good + broken === r.quantity
        const isBusy = busy === r.id
        return (
          <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget && !isBusy) setFoundDlg(null) }}>
            <div ref={foundDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="found-dlg-title" className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
              <h3 id="found-dlg-title" className="text-base font-bold text-gray-900">Kiểm tra chất lượng thiết bị tìm thấy</h3>
              <p className="text-sm text-gray-600">{r.name} · tổng <strong>{r.quantity}</strong> đơn vị cần phân loại trước khi nhập lại kho.</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="found-good" className="block text-xs font-medium text-gray-700 mb-1">Còn tốt</label>
                  <input id="found-good" type="number" min={0} max={r.quantity} step={1} className={`${field} text-right tabular-nums`} value={good} onChange={(e) => { const g = Math.max(0, Math.min(r.quantity, Math.floor(Number(e.target.value) || 0))); setFoundDlg({ ...foundDlg, good: g, broken: r.quantity - g, err: "" }) }} />
                </div>
                <div>
                  <label htmlFor="found-broken" className="block text-xs font-medium text-gray-700 mb-1">Hỏng cần sửa</label>
                  <input id="found-broken" type="number" min={0} max={r.quantity} step={1} className={`${field} text-right tabular-nums`} value={broken} onChange={(e) => { const b = Math.max(0, Math.min(r.quantity, Math.floor(Number(e.target.value) || 0))); setFoundDlg({ ...foundDlg, broken: b, good: r.quantity - b, err: "" }) }} />
                </div>
              </div>
              <div>
                <label htmlFor="found-note" className="block text-xs font-medium text-gray-700 mb-1">Ghi chú (tìm thấy ở đâu, tình trạng…)</label>
                <input id="found-note" className={field} value={note} onChange={(e) => setFoundDlg({ ...foundDlg, note: e.target.value })} placeholder="VD: Tìm thấy ở phòng thí nghiệm 2, kiểm tra hỏng 1 chiếc" />
              </div>
              {err && <div role="alert" className="text-xs text-rose-600 font-medium">{err}</div>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" disabled={isBusy} onClick={() => setFoundDlg(null)} className={btnGhost}>Hủy</button>
                <button type="button" disabled={isBusy || !valid} onClick={submitFound} className={btnPrimary}>{isBusy ? "Đang lưu…" : "Xác nhận đã tìm thấy"}</button>
              </div>
            </div>
          </div>
        )
      })()}
      {showPending && <div className={`${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Chờ xác nhận ({pending.length})</h2></div>
        {pending.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Không có báo mất nào đang chờ</p> : (
          <ul className="divide-y divide-gray-50">{pending.map((r) => (
            <li key={r.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium text-gray-900">{r.name} × {r.quantity}<span className="ml-2 text-xs text-gray-500">({money(r.quantity * (r.unitPrice || 0))})</span></div>
                <div className="text-xs text-gray-500">{src(r)} · người báo: {r.reportedBy} · {fmtTime(r.createdAt)}{r.note ? ` · ${r.note}` : ""}</div>
                {r.verification && <div className="text-xs text-emerald-700 mt-0.5">Đã ghi xác minh ({r.verification.by}, {fmtTime(r.verification.at)}): {r.verification.findings || r.verification.searchScope}</div>}
              </div>
              <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                <button onClick={() => setTraceId(r.equipmentId)} className={btnGhost}>Truy vết</button>
                {user?.isEquipment && <button onClick={() => { setVerifying(r); setVf({ searchScope: r.verification?.searchScope || "", involved: r.verification?.involved || "", findings: r.verification?.findings || "" }) }} className={btnGhost}>{r.verification ? "Sửa xác minh" : "Ghi xác minh"}</button>}
                <button onClick={() => printLossMinutes(r)} className={btnGhost}>In biên bản</button>
              </div>
              {d.canConfirm ? (
                <div className="flex gap-2">
                  <button disabled={busy === r.id} onClick={() => act(r, false)} className={btnGhost}>Không mất (tìm thấy)</button>
                  <button disabled={busy === r.id} onClick={() => act(r, true)} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50">Xác nhận mất</button>
                </div>
              ) : <span className="text-xs font-semibold text-amber-700 bg-amber-50 rounded-full px-3 py-1">Chờ Ban giám hiệu</span>}
            </li>
          ))}</ul>
        )}
      </div>}
      {stageFilter !== "Đang tìm kiếm" && <div className={`${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Đã xử lý ({done.length})</h2></div>
        {done.length === 0 ? <p className="p-6 text-center text-sm text-gray-500">Chưa có</p> : (
          <div className="relative overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="bg-gray-50">{["Thiết bị", "SL", "Nguồn", "Kết quả", "Người xác nhận", "Thời gian"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-50">{done.map((r) => (
              <tr key={r.id}><td className="px-3 py-2">{r.name}{r.decisionNote && <div className="text-xs text-gray-500">{r.decisionNote}</div>}<div className="flex gap-2 mt-1"><button onClick={() => setTraceId(r.equipmentId)} className="text-xs font-semibold text-[#14264b] hover:underline">Truy vết</button><button onClick={() => printLossMinutes(r)} className="text-xs font-semibold text-[#14264b] hover:underline">In biên bản</button></div></td><td className="px-3 py-2">{r.quantity}</td><td className="px-4 py-3 text-xs">{src(r)}</td>
                <td className={`px-4 py-3 text-xs font-semibold ${r.status === "Đã xác nhận mất" ? (r.disposalStatus === "Đã duyệt" ? "text-emerald-700" : r.disposalStatus === "Chờ duyệt" ? "text-amber-700" : "text-red-600") : "text-green-700"}`}>
                  <div>{r.stage || r.status}</div>
                  {r.status === "Không mất (đã tìm thấy)" && (r.foundGood !== undefined || r.foundBroken !== undefined) && (
                    <div className="font-normal text-gray-600 mt-0.5">Tốt: {r.foundGood ?? r.quantity} · Hỏng: {r.foundBroken ?? 0}</div>
                  )}
                  {r.status === "Đã xác nhận mất" && (
                    <div className="mt-1.5">
                      {r.disposalId
                        ? (onOpenDisposal && <button type="button" onClick={() => onOpenDisposal(r.disposalId!)} className="text-xs font-semibold text-[#14264b] hover:underline">Xem phiếu ghi giảm</button>)
                        : (user?.isEquipment && onRequestDisposal && <button type="button" onClick={() => onRequestDisposal(r)} className="px-2.5 py-1 rounded-md bg-[#14264b] text-white text-xs font-semibold hover:bg-[#1d3566]">Lập đề nghị ghi giảm</button>)}
                    </div>
                  )}
                </td><td className="px-4 py-3 text-xs">{r.decidedBy}</td><td className="px-4 py-3 text-xs whitespace-nowrap">{fmtTime(r.decidedAt)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>}
      {traceId && <EquipmentHistoryDialog id={traceId} onClose={() => setTraceId(null)} />}
      {verifying && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) setVerifying(null) }}>
          <div role="dialog" aria-modal="true" aria-label="Ghi kết quả xác minh" className="bg-white rounded-lg shadow-2xl w-full max-w-lg p-5 space-y-3">
            <h2 className="font-bold text-gray-900">Xác minh: {verifying.name} × {verifying.quantity}</h2>
            <p className="text-xs text-gray-500">Dùng nút “Truy vết” để xem những ai giữ thiết bị kể từ lần cuối còn đủ. Nội dung ghi ở đây được in vào biên bản.</p>
            <div><label className={label} htmlFor="v-scope">Phạm vi đã tìm</label><textarea id="v-scope" rows={2} className={field} value={vf.searchScope} onChange={(e) => setVf({ ...vf, searchScope: e.target.value })} placeholder="VD: phòng KHTN, tủ T1–T3, lớp 8A2, phòng chuẩn bị" /></div>
            <div><label className={label} htmlFor="v-inv">Người liên quan đã làm việc</label><textarea id="v-inv" rows={2} className={field} value={vf.involved} onChange={(e) => setVf({ ...vf, involved: e.target.value })} placeholder="VD: cô Ngọc Hồng (người mượn), lớp trưởng 8A2" /></div>
            <div><label className={label} htmlFor="v-find">Kết quả xác minh</label><textarea id="v-find" rows={3} className={field} value={vf.findings} onChange={(e) => setVf({ ...vf, findings: e.target.value })} placeholder="VD: không tìm thấy; người mượn xác nhận làm rơi vỡ khi di chuyển" /></div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setVerifying(null)} className={btnGhost}>Hủy</button>
              <button onClick={async () => { try { await verifyLoss(verifying.id, vf); setVerifying(null); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Lưu</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// TRUY VẾT LỊCH SỬ THIẾT BỊ (UC31) VÀ BIÊN BẢN XÁC MINH MẤT (UC32)
const QTY_LABEL: Record<string, string> = { qtyGood: "Tốt", qtyBroken: "Hỏng", qtyRepair: "Đang sửa", qtyLostPending: "Chờ xác nhận mất", qtyLost: "Mất", qtyDisposed: "Đã ghi giảm" }
const diffText = (d: Record<string, number>) => Object.entries(d).map(([k, v]) => `${QTY_LABEL[k] || k} ${v > 0 ? "+" : "−"}${Math.abs(v)}`).join(", ")
const vnTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")

export function EquipmentHistoryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [h, setH] = useState<EquipmentHistory | null>(null)
  const [error, setError] = useState("")
  const [tab, setTab] = useState<"trace" | "changes" | "loans">("trace")
  useEffect(() => { fetchEquipmentHistory(id).then(setH).catch((e) => setError(e.message)) }, [id])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k) }, [onClose])
  const doExport = () => h && exportExcel(`Lich-su-${h.equipment.id}.xlsx`, [
    { name: "Nhật ký thay đổi", rows: h.changes.map((c) => ({ "Thời gian": vnTime(c.createdAt), "Nghiệp vụ": c.kind, "Thay đổi": diffText(c.diff), "Người thực hiện": c.by, "Ghi chú": c.note })) },
    { name: "Lịch sử mượn", rows: h.loans.map((l) => ({ "Số phiếu": l.code, "Giáo viên": l.teacherName, "Lớp": l.className, "Ngày mượn": l.borrowDate, "Ngày trả": l.returnDate, "Tiết": l.period, "Số lượng": l.quantity, "Trạng thái": l.status, "Duyệt lúc": vnTime(l.approvedAt), "Trả lúc": vnTime(l.returnedAt), "Hỏng": l.damaged, "Mất": l.lost })) },
  ])
  // Lý lịch thiết bị: thông tin, số lượng theo tình trạng, nhật ký thay đổi, lịch sử mượn; in để lưu hồ sơ
  const printProfile = () => { if (!h) return; const q = h.equipment; printHtml({
    title: "Lý lịch thiết bị", subtitle: `${q.name}${q.id ? ` (mã ${q.id})` : ""}`,
    body: `${table(["Nội dung", "Thông tin"], [["Tên thiết bị", q.name], ["Đơn vị tính", q.unit || ""], ["Vị trí", q.location || ""], ["Nước sản xuất", q.origin || ""], ["Năm đưa vào sử dụng", q.yearInUse || ""], ["Nguồn kinh phí", q.fundSource || ""], ["Đơn giá (đ)", (q.unitPrice || 0).toLocaleString("vi-VN")],
        ["Số lượng hiện có", `Tốt ${q.qtyGood} · Hỏng ${q.qtyBroken} · Đang sửa ${q.qtyRepair} · Mất ${q.qtyLost}`]])}
      <h2>Nhật ký thay đổi số lượng</h2>${h.changes.length ? table(["Thời gian", "Nghiệp vụ", "Thay đổi", "Người thực hiện", "Ghi chú"], h.changes.map((c) => [vnTime(c.createdAt), c.kind, diffText(c.diff), c.by, c.note || ""])) : "<p>Chưa có</p>"}
      <h2>Lịch sử mượn</h2>${h.loans.length ? table(["Số phiếu", "Giáo viên", "Lớp", "Ngày mượn", "Ngày trả", "Tình trạng"], h.loans.map((l) => [l.code || "", l.teacherName, l.className, l.borrowDate, l.returnDate, l.status])) : "<p>Chưa có</p>"}`,
    signs: [["Người lập", "(Ký, ghi rõ họ tên)"], ["Hiệu trưởng", "(Ký, đóng dấu)"]],
  }) }
  const e = h?.equipment
  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Lịch sử thiết bị" className="bg-white rounded-lg shadow-2xl w-full max-w-4xl my-8">
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-gray-100">
          <div className="min-w-0">
            <div className="text-xs text-gray-500 font-mono">{e?.id}</div>
            <h2 className="font-bold text-gray-900 text-lg">{e?.name || "Đang tải…"}{e?.deleted && <span className="ml-2 text-xs text-red-600">(đã xóa khỏi danh mục)</span>}</h2>
            {e && !e.deleted && <div className="text-sm text-gray-600 mt-0.5">Tốt {e.qtyGood} · Hỏng {e.qtyBroken} · Đang sửa {e.qtyRepair} · Mất {e.qtyLost}{e.qtyLostPending ? ` · chờ xác nhận mất ${e.qtyLostPending}` : ""}{e.location ? ` · ${e.location}` : ""}</div>}
          </div>
          <div className="flex gap-2 shrink-0">
            <button onClick={printProfile} disabled={!h} className={btnGhost}>In lý lịch</button>
            <button onClick={doExport} disabled={!h} className={btnGhost}>Xuất Excel</button>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Đóng">✕</button>
          </div>
        </div>
        <div className="px-6 pt-4">
          <Err msg={error} />
          <div className="flex gap-2 mb-4">
            {([["trace", "Truy vết"], ["changes", `Nhật ký thay đổi (${h?.changes.length ?? 0})`], ["loans", `Lịch sử mượn (${h?.loans.length ?? 0})`]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${tab === k ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>{l}</button>
            ))}
          </div>
        </div>
        <div className="px-6 pb-6">
          {!h ? <p className="text-sm text-gray-500">Đang tải…</p> : tab === "trace" ? (
            <div className="space-y-6">
              <div className="rounded-md bg-[#f7f6f2] p-4 text-sm space-y-1.5">
                <div><span className="text-gray-500">Kiểm kê gần nhất còn đủ:</span> <strong>{h.trace.lastAuditOk ? `${h.trace.lastAuditOk.title} (${vnTime(h.trace.lastAuditOk.at)})` : "chưa có"}</strong></div>
                <div><span className="text-gray-500">Lần trả gần nhất không thiếu:</span> <strong>{h.trace.lastReturnOk ? `${vnTime(h.trace.lastReturnOk.at)} – ${h.trace.lastReturnOk.teacherName} (${h.trace.lastReturnOk.code || "phiếu cũ"})` : "chưa có"}</strong></div>
                <div className="text-gray-600">{h.trace.since ? `Từ ${vnTime(h.trace.since)} đến nay, thiết bị đã qua tay những người dưới đây — đây là phạm vi cần xác minh khi phát hiện thiếu.` : "Chưa có mốc xác nhận đủ, phạm vi xác minh là toàn bộ lịch sử mượn."}</div>
              </div>
              {h.trace.candidates.length === 0 ? <p className="text-sm text-gray-500">Không có lượt mượn nào trong phạm vi này.</p> : (
                <div className="relative overflow-x-auto"><table className="w-full text-sm">
                  <thead><tr className="bg-gray-50">{["Số phiếu", "Giáo viên", "Lớp", "Mượn – trả", "Tiết", "SL", "Trạng thái", "Khi trả"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
                  <tbody className="divide-y divide-gray-50">{h.trace.candidates.map((l) => (
                    <tr key={l.id}><td className="px-4 py-3 text-xs font-mono">{l.code}{l.assetIds?.length ? <div className="text-[11px] text-[#14264b]">{l.assetIds.join(", ")}</div> : null}</td><td className="px-4 py-3 font-medium">{l.teacherName}</td><td className="px-3 py-2">{l.className}</td><td className="px-4 py-3 text-xs whitespace-nowrap">{l.borrowDate} – {l.returnDate}</td><td className="px-4 py-3 text-xs">{l.period}</td><td className="px-3 py-2">{l.quantity}</td><td className="px-4 py-3 text-xs">{l.status}</td>
                      <td className={`px-4 py-3 text-xs ${l.lost || l.missingAccessories?.length ? "text-red-600 font-semibold" : ""}`}>{l.status === "Trả" ? [l.damaged && `hỏng ${l.damaged}`, l.lost && `mất ${l.lost}${l.lostStatus ? ` (${l.lostStatus})` : ""}`, l.missingAccessories?.length && `thiếu PK: ${l.missingAccessories.map((m) => `${m.name} ×${m.quantity}`).join(", ")}`].filter(Boolean).join(", ") || "đủ" : "đang giữ"}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </div>
          ) : tab === "changes" ? (
            h.changes.length === 0 ? <p className="text-sm text-gray-500">Chưa có thay đổi nào được ghi (nhật ký bắt đầu từ bản cập nhật này).</p> : (
              <div className="overflow-x-auto max-h-[28rem]"><table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50"><tr className="bg-gray-50">{["Thời gian", "Nghiệp vụ", "Thay đổi", "Người thực hiện", "Ghi chú"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{h.changes.map((c) => (
                  <tr key={c.id}><td className="px-4 py-3 text-xs whitespace-nowrap">{vnTime(c.createdAt)}</td><td className="px-4 py-3 font-medium whitespace-nowrap">{c.kind}</td><td className="px-4 py-3 text-xs">{diffText(c.diff) || "—"}</td><td className="px-4 py-3 text-xs">{c.by}</td><td className="px-4 py-3 text-xs text-gray-600">{c.note}{c.missingAccessories?.length && !/thiếu phụ kiện/i.test(c.note || "") ? ` · Thiếu phụ kiện: ${c.missingAccessories.map((m) => `${m.name} ×${m.quantity}`).join(", ")}` : ""}</td></tr>
                ))}</tbody>
              </table></div>
            )
          ) : (
            h.loans.length === 0 ? <p className="text-sm text-gray-500">Chưa có lượt mượn nào có mã thiết bị này.</p> : (
              <div className="overflow-x-auto max-h-[28rem]"><table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50"><tr className="bg-gray-50">{["Số phiếu", "Giáo viên", "Lớp", "Ngày", "Tiết", "SL", "Trạng thái", "Duyệt", "Trả"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{h.loans.map((l) => (
                  <tr key={l.id}><td className="px-4 py-3 text-xs font-mono">{l.code}{l.assetIds?.length ? <div className="text-[11px] text-[#14264b]">{l.assetIds.join(", ")}</div> : null}</td><td className="px-3 py-2">{l.teacherName}</td><td className="px-3 py-2">{l.className}</td><td className="px-4 py-3 text-xs whitespace-nowrap">{l.borrowDate}</td><td className="px-4 py-3 text-xs">{l.period}</td><td className="px-3 py-2">{l.quantity}</td><td className="px-4 py-3 text-xs">{l.status}{l.missingAccessories?.length ? <div className="text-rose-700">Thiếu PK: {l.missingAccessories.map((m) => `${m.name} ×${m.quantity}`).join(", ")}</div> : null}</td><td className="px-4 py-3 text-xs whitespace-nowrap">{vnTime(l.approvedAt)}</td><td className="px-4 py-3 text-xs whitespace-nowrap">{vnTime(l.returnedAt)}</td></tr>
                ))}</tbody>
              </table></div>
            )
          )}
        </div>
      </div>
    </div>
  )
}

/** In biên bản xác minh thiết bị thất thoát (theo bố cục biên bản hư hỏng, thất thoát – Mẫu 7) */
export async function printLossMinutes(r: LossReport) {
  const w = preparePrintWindow("Đang chuẩn bị biên bản…")
  let h: EquipmentHistory | null = null
  try { h = await fetchEquipmentHistory(r.equipmentId) } catch { /* vẫn in phần đã có */ }
  const e = h?.equipment, v = r.verification
  const t = new Date()
  const cand = h?.trace.candidates || []
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Biên bản xác minh thiết bị thất thoát</title><style>
    @page{size:A4 portrait;margin:16mm}body{font-family:"Times New Roman",serif;font-size:13px;color:#000;margin:0;line-height:1.45}
    .hd{display:flex;justify-content:space-between;text-align:center}.hd div{width:48%}.hd b{display:block}h1{text-align:center;font-size:17px;margin:16px 0 4px}
    h2{font-size:13px;margin:12px 0 4px}table{width:100%;border-collapse:collapse;margin:4px 0}thead{display:table-header-group}tr,.sign{break-inside:avoid;page-break-inside:avoid}th,td{border:1px solid #000;padding:3px 5px;vertical-align:top}th{background:#eee}
    .lines div{border-bottom:1px dotted #000;height:7mm}.sign{display:flex;justify-content:space-between;margin-top:22px;text-align:center}.sign div{width:32%}.sign i{display:block;font-size:12px}
    .bar{margin:8px 0}@media print{.bar{display:none}}</style></head><body>
    <div class="bar"><button onclick="window.print()">In</button></div>
    <div class="hd"><div>PHÒNG GIÁO DỤC VÀ ĐÀO TẠO<b>TRƯỜNG THCS LÊ ĐỘ</b></div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
    <h1>BIÊN BẢN XÁC MINH THIẾT BỊ THẤT THOÁT</h1>
    <p style="text-align:center;font-style:italic;margin:0">Hôm nay, ngày ${t.getDate()} tháng ${t.getMonth() + 1} năm ${t.getFullYear()}, tại phòng thiết bị Trường THCS Lê Độ</p>
    <h2>I. Thành phần</h2>${dots(3)}
    <h2>II. Thiết bị thất thoát</h2>
    <table><thead><tr><th>Mã thiết bị</th><th>Tên thiết bị</th><th>ĐVT</th><th>Số lượng</th><th>Đơn giá (đ)</th><th>Thành tiền (đ)</th></tr></thead><tbody>
    <tr><td>${esc(r.equipmentId)}</td><td>${esc(r.name)}</td><td>${esc(e?.unit || "")}</td><td style="text-align:center">${r.quantity}</td><td style="text-align:right">${(r.unitPrice || 0).toLocaleString("vi-VN")}</td><td style="text-align:right">${((r.unitPrice || 0) * r.quantity).toLocaleString("vi-VN")}</td></tr></tbody></table>
    <h2>III. Phát hiện</h2>
    <p>Phát hiện khi: ${r.source === "audit" ? `kiểm kê (${esc(r.auditTitle || "")})` : `nhận lại thiết bị theo phiếu mượn của ${esc(r.teacherName || "")}`}; người báo: ${esc(r.reportedBy)}; thời điểm: ${esc(vnTime(r.createdAt))}.${r.note ? ` Ghi chú: ${esc(r.note)}.` : ""}</p>
    <h2>IV. Truy vết theo hệ thống</h2>
    <p>Lần kiểm kê gần nhất còn đủ: ${h?.trace.lastAuditOk ? esc(`${h.trace.lastAuditOk.title} (${vnTime(h.trace.lastAuditOk.at)})`) : "chưa có"}. Lần trả gần nhất không thiếu: ${h?.trace.lastReturnOk ? esc(`${vnTime(h.trace.lastReturnOk.at)}, ${h.trace.lastReturnOk.teacherName}`) : "chưa có"}.</p>
    ${cand.length ? `<table><thead><tr><th>Số phiếu</th><th>Giáo viên</th><th>Lớp</th><th>Mượn – trả</th><th>Tiết</th><th>SL</th><th>Tình trạng khi trả</th></tr></thead><tbody>${cand.map((l) => `<tr><td>${esc(l.code)}</td><td>${esc(l.teacherName)}</td><td>${esc(l.className)}</td><td>${esc(l.borrowDate)} – ${esc(l.returnDate)}</td><td>${esc(l.period)}</td><td style="text-align:center">${l.quantity}</td><td>${l.status === "Trả" ? esc([l.damaged ? `hỏng ${l.damaged}` : "", l.lost ? `mất ${l.lost}` : ""].filter(Boolean).join(", ") || "đủ") : "đang giữ"}</td></tr>`).join("")}</tbody></table>` : "<p>Không có lượt mượn trong phạm vi xác minh.</p>"}
    <h2>V. Kết quả xác minh</h2>
    <p><b>Phạm vi đã tìm:</b> ${v?.searchScope ? esc(v.searchScope) : ""}</p>${v?.searchScope ? "" : dots(2)}
    <p><b>Người liên quan đã làm việc:</b> ${v?.involved ? esc(v.involved) : ""}</p>${v?.involved ? "" : dots(2)}
    <p><b>Kết quả:</b> ${v?.findings ? esc(v.findings) : ""}</p>${v?.findings ? "" : dots(3)}
    <h2>VI. Kết luận và đề xuất xử lý</h2>
    <p>Trạng thái trên hệ thống: <b>${esc(r.status)}</b>${r.decidedBy ? ` (${esc(r.decidedBy)}, ${esc(vnTime(r.decidedAt))})` : ""}.</p>${dots(3)}
    <div class="sign"><div><b>Người lập biên bản</b><i>(Ký, ghi rõ họ tên)</i></div><div><b>Người liên quan</b><i>(Ký, ghi rõ họ tên)</i></div><div><b>Hiệu trưởng</b><i>(Ký, đóng dấu)</i></div></div>
    </body></html>`
  openPrintHtml(html, { targetWindow: w, title: "Biên bản xác minh thiết bị thất thoát" })
}

// BIÊN BẢN IN THEO MẪU
/** Biên bản kiểm kê vật tư thiết bị dạy học (Mẫu 6) kèm phụ lục đầu kỳ – kết quả kiểm kê */
export function printAuditMinutes(a: Audit, subjects: Subject[]) {
  const q = (good: number, broken: number) => { const t = good + broken; return t ? `${Math.round((good / t) * 100)}%` : "" }
  const counted = a.items.filter((i) => i.countGood !== null)
  const sum = a.summary
  const rows = counted.map((i, n) => [n + 1, i.name, i.sysGood + i.sysBroken, q(i.sysGood, i.sysBroken), (i.countGood ?? 0) + (i.countBroken ?? i.sysBroken) + i.out, q((i.countGood ?? 0) + i.out, i.countBroken ?? i.sysBroken), i.diff ? (i.diff > 0 ? `+${i.diff}` : String(i.diff)) : "", i.note])
  printHtml({
    title: "Biên bản kiểm kê vật tư thiết bị dạy học", subtitle: a.title + (a.subjectId ? ` – ${subjects.find((s) => s.id === a.subjectId)?.name}` : " – toàn bộ kho"),
    body: `<p>Tổ kiểm kê tài sản vật tư thiết bị dạy học được thành lập theo Quyết định số ……/QĐ-THCSLĐ của Hiệu trưởng đã tiến hành kiểm kê từ ${esc(new Date(a.createdAt).toLocaleDateString("vi-VN"))} đến ${esc(new Date(a.finishedAt || a.createdAt).toLocaleDateString("vi-VN"))}.</p>
      <h2>I. NHỮNG CÔNG VIỆC ĐÃ TIẾN HÀNH</h2><p>– Kiểm kê, đánh giá chất lượng thiết bị dạy học trong kho do ông (bà) …………………… phụ trách.</p><p>– Đối chiếu số lượng và chất lượng thiết bị so với sổ sách tại thời điểm kiểm kê (thiết bị đang cho mượn được tính riêng) và hóa đơn nhập, xuất.</p>
      <h2>II. KẾT QUẢ KIỂM TRA</h2><p>– Tổng số loại thiết bị được kiểm tra: <b>${sum?.counted ?? counted.length}</b>.</p><p>– Số thiết bị thiếu so với sổ sách (chuyển xác minh mất): <b>${sum?.missing ?? 0}</b>; thừa: <b>${sum?.surplus ?? 0}</b>; số loại có chênh lệch: <b>${sum?.discrepancies ?? 0}</b>.</p>
      <p>– Tổng số loại thiết bị không còn sử dụng được cần thanh lý: ……………</p>
      <h2>III. NHẬN XÉT</h2><p>– Công tác bảo quản: …………………………………………</p><p>– Hiệu quả sử dụng: …………………………………………</p>${dots(1)}
      <h2>IV. CÁC ĐỀ XUẤT, KIẾN NGHỊ</h2>${dots(3)}
      <h2 style="break-before:page;page-break-before:always">PHỤ LỤC KÈM THEO BIÊN BẢN</h2>
      ${table(["STT", "Tên thiết bị", "Sổ sách: số lượng", "Sổ sách: chất lượng", "Kiểm kê: số lượng", "Kiểm kê: chất lượng", "Chênh lệch", "Ghi chú"], rows)}`,
    signs: [["Hiệu trưởng", "(Ký, đóng dấu)"], ["Tổ kiểm kê", "(Ký, ghi rõ họ tên)"], ["Người phụ trách kho", "(Ký, ghi rõ họ tên)"]],
  })
}

/** Biên bản kiểm tra tình trạng hư hỏng của trang thiết bị (từ phiếu bảo trì) */
export function printDamageMinutes(m: Maintenance, e?: Equipment) {
  printHtml({
    title: "Biên bản kiểm tra tình trạng hư hỏng của trang thiết bị",
    body: `<h2>Thành phần</h2>${dots(3)}
      <h2>Nội dung kiểm tra</h2>
      ${table(["Tên thiết bị", "Mã", "Năm sử dụng", "Nước sản xuất", "Số lượng", "Tình trạng hư hỏng"], [[m.name, m.equipmentId, e?.yearInUse || "", e?.origin || "", m.quantity, m.content || ""]])}
      <p>Ngày phát hiện, gửi kiểm tra: ${esc(m.date)}. Hình thức: ${esc(m.kind)}${m.vendor ? `; đơn vị thực hiện: ${esc(m.vendor)}` : ""}.</p>
      <h2>Đề xuất</h2><p>${m.status === "Hoàn thành" ? `Kết quả: sửa được ${m.repaired ?? 0}, không sửa được (đề nghị thanh lý) ${m.proposedDisposal ?? m.disposed ?? 0}. ${esc(m.resultNote || "")}` : "Sửa chữa / thay thế / thanh lý: ………………"}</p>
      <p>Kinh phí: ${m.cost ? `${m.cost.toLocaleString("vi-VN")} đồng` : "……………… đồng"}.</p>${dots(2)}`,
    signs: [["Người sử dụng", "(Ký, ghi rõ họ tên)"], ["Nhân viên thiết bị", "(Ký, ghi rõ họ tên)"], ["Hiệu trưởng", "(Ký, đóng dấu)"]],
  })
}

/** Biên bản thanh lý / ghi giảm thiết bị */
export function printDisposalMinutes(d: Disposal, e?: Equipment) {
  printHtml({
    title: d.reason.startsWith("Tiêu hủy") ? "Biên bản tiêu hủy hóa chất" : "Biên bản thanh lý thiết bị dạy học", number: d.decisionNo ? `theo QĐ ${d.decisionNo}` : undefined,
    body: `<p><i>Căn cứ Luật Quản lý, sử dụng tài sản công và các văn bản sửa đổi, bổ sung; Nghị định 186/2025/NĐ-CP ngày 01/7/2025 của Chính phủ quy định chi tiết một số điều của Luật Quản lý, sử dụng tài sản công;</i></p>
      <p>Căn cứ ${d.decisionNo ? `Quyết định số ${esc(d.decisionNo)}` : "quyết định của Hiệu trưởng"} và kết quả kiểm tra thực tế, Hội đồng tiến hành ${d.reason.startsWith("Tiêu hủy") ? "tiêu hủy" : "thanh lý"} thiết bị sau:</p>
      <h2>I. Thành phần hội đồng</h2>${dots(3)}
      <h2>II. Danh mục</h2>
      ${table(["Mã", "Tên thiết bị", "ĐVT", "Năm sử dụng", "Số lượng", "Đơn giá (đ)", "Giá trị (đ)", "Lý do"], [[d.equipmentId, d.name, e?.unit || "", e?.yearInUse || "", d.quantity, d.unitPrice.toLocaleString("vi-VN"), d.value.toLocaleString("vi-VN"), d.reason]])}
      <p>Ngày thực hiện: ${esc(d.date)}.${d.note ? ` Ghi chú: ${esc(d.note)}.` : ""}</p>
      <h2>III. Hình thức ${d.reason.startsWith("Tiêu hủy") ? "tiêu hủy (bảo đảm an toàn, vệ sinh môi trường)" : "thanh lý"}</h2>${dots(2)}
      <h2>IV. Kết luận</h2>${dots(2)}`,
    signs: [["Thư ký", "(Ký, ghi rõ họ tên)"], ["Chủ tịch hội đồng", "(Ký, ghi rõ họ tên)"], ["Hiệu trưởng", "(Ký, đóng dấu)"]],
  })
}
