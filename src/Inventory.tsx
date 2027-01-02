// Phân hệ kho thiết bị (đợt 1): kho, nhập kho, trả thiết bị (hỏng/mất), điểm thi đua
import { EqImg, EQ_IMAGES } from "@/EqImage"
import { badgeColor } from "./subjects"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { useDialogFocus } from "./useDialogFocus"
import { EmptyState } from "./UiHelpers"
import { StatCard } from "./Dashboard"
import { Boxes, CheckCircle2, Wrench, CircleX, Wallet, Search } from "lucide-react"
import { showToast } from "./Toast"
import { printHtml, esc, table } from "./printing"
import {
  fetchInventory, createEquipment, updateEquipment, deleteEquipment, fetchPurchases, createPurchase,
  fetchMyPoints, fetchAllPoints, fetchTeacherPoints, adjustPoints, unlockTeacher, returnRecord, updateRecordStatus, fold, fetchCapabilities, importPrices,
  type Equipment, type Purchase, type Proposal, type PenaltyEntry, type PointRules, type TeacherScore, type BorrowRecord,
  type Capabilities, type PriceImportDryRunResult, type PriceImportRow,
} from "@/api"

import { AssetLabels, LotLabels } from "./AssetLabels"
import { printQrLabels, EquipmentHistoryDialog } from "./Operations"
import { exportExcel, formulaCell, numCell, colLetter, readExcelTable, type ExcelValue } from "./excel"

export type Subject = { id: string; name: string; color: string }

const money = (n: number) => `${(n || 0).toLocaleString("vi-VN")} đ`
const fieldBase = "ui-field min-w-0 border border-slate-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#14264b]/15 focus:border-[#14264b] bg-white"
const field = `w-full ${fieldBase}`
const label = "block text-sm font-semibold text-slate-700 mb-1.5"
const btnPrimary = "ui-btn-primary px-4 py-2.5 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold disabled:opacity-50"
const btnGhost = "ui-btn-secondary px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold"
const todayIso = () => new Date().toLocaleDateString("sv-SE")
const isoToVn = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}` : "" }
const fmtTime = (iso: string) => new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose)
  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start justify-center p-3 sm:py-6 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`ui-card bg-white rounded-2xl border border-slate-200 shadow-2xl w-full ${wide ? "max-w-3xl" : "max-w-lg"} my-auto max-h-[90vh] overflow-y-auto`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 className="font-semibold text-lg text-[#14264b]">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Đóng">✕</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function BorrowDetails({ record, onClose }: { record: BorrowRecord; onClose: () => void }) {
  const report = record.returnReport
  const time = (value?: string) => value && !Number.isNaN(Date.parse(value))
    ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value))
    : "Chưa ghi nhận"
  const slots = record.periods?.map(slot => `${slot.startsWith("C") ? "Chiều" : "Sáng"} ${slot.slice(1)}`).join(", ")
  const notes = report?.items?.flatMap(item => {
    const details = [
      item.damaged > 0 && `hỏng ${item.damaged}`,
      item.lost > 0 && `báo mất ${item.lost}${item.lostStatus ? ` (${item.lostStatus})` : ""}`,
      (item.consumed ?? 0) > 0 && `đã dùng ${item.consumed}`,
      item.missingAccessories?.length && `thiếu ${item.missingAccessories.map(a => `${a.name} ×${a.quantity}`).join(", ")}`,
      item.assetIds?.length && `tem trả ${item.assetIds.join(", ")}`,
    ].filter(Boolean)
    return details.length ? [`${item.name}: ${details.join(" · ")}`] : []
  }) || []
  const handoverTags = [...new Set(record.items?.flatMap(item => item.assetIds || []) || [])]
  const statusLabel = record.status === "Trả" ? "Đã trả" : record.status === "Mượn" ? "Đang mượn" : record.status === "Sẵn sàng" ? "Sẵn sàng nhận" : record.status
  const isLegacyHandover = !record.handedOverAt && (record.status === "Mượn" || record.status === "Trả")
  return (
    <Modal title={`Chi tiết phiếu ${record.code || "mượn thiết bị"}`} onClose={onClose} wide>
      <div className="space-y-4 text-sm break-words">
        <p className="font-semibold">{statusLabel}</p>
        <p>{record.teacherName} · Lớp {record.className} · {record.subjectName}</p>
        <p>{record.equipment}</p>
        <p>Mượn {record.borrowDate} · Hẹn trả {record.returnDate}{slots || record.period ? ` · ${slots || record.period}` : ""}</p>
        {record.notes && <p>Ghi chú phiếu · {record.notes}</p>}
        <section className="rounded-lg border border-gray-200 p-3">
          <h3 className="font-bold">Gửi phiếu</h3>
          <p>{time(record.createdAt)}</p>
        </section>
        <section className="rounded-lg border border-gray-200 p-3">
          <h3 className="font-bold">Duyệt phiếu</h3>
          <p>{time(record.approvedAt)}{record.approvedBy ? ` · ${record.approvedBy}` : ""}</p>
          {record.specialApproval?.note && <p>Xác nhận đặc biệt · {record.specialApproval.note}{record.specialApproval.by ? ` · ${record.specialApproval.by}` : ""}</p>}
          {record.status === "Từ chối" && record.adminNote && <p>Lý do từ chối · {record.adminNote}</p>}
        </section>
        <section className="rounded-lg border border-gray-200 p-3">
          <h3 className="font-bold">Chuẩn bị sẵn sàng</h3>
          <p>{record.readyAt ? time(record.readyAt) : "Chưa ghi nhận"}</p>
        </section>
        <section className="rounded-lg border border-gray-200 p-3">
          <h3 className="font-bold">Bàn giao thiết bị</h3>
          {record.handedOverAt ? (
            <p>{time(record.handedOverAt)}</p>
          ) : isLegacyHandover ? (
            <p className="text-gray-600">Phiếu lịch sử trước khi tách bước bàn giao</p>
          ) : (
            <p>Chưa ghi nhận</p>
          )}
          {handoverTags.length > 0 && <p>Tem giao · {handoverTags.join(", ")}</p>}
        </section>
        <section className="rounded-lg border border-gray-200 p-3">
          <h3 className="font-bold">Biên bản nhận trả</h3>
          <p>{record.returnedAt ? time(record.returnedAt) : report?.returnedOn || "Chưa ghi nhận"}{report?.receivedBy ? ` · ${report.receivedBy}` : ""}</p>
          {report ? <>
            <p>{report.lateDays > 0 ? `Trả trễ ${report.lateDays} ngày` : "Không trễ hạn"}</p>
            {report.note && <p>Ghi chú nhận trả · {report.note}</p>}
            {notes.length > 0 ? <ul className="list-disc pl-5">{notes.map((note, index) => <li key={index}>{note}</li>)}</ul> : <p>Không có hỏng, mất hoặc thiếu phụ kiện được ghi trong biên bản.</p>}
            {report.pointsDeducted < 0 && <p>Trừ {-report.pointsDeducted} điểm</p>}
            {report.compensation > 0 && <p>Bồi thường {report.compensation.toLocaleString("vi-VN")} đ</p>}
          </> : record.returnedAt && <p>Phiếu không có biên bản chi tiết.</p>}
        </section>
      </div>
    </Modal>
  )
}

const ErrorBox = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)

function useRules() {
  const [rules, setRules] = useState<PointRules | null>(null)
  useEffect(() => { fetch("/api/points/rules").then((r) => r.json()).then(setRules).catch(() => {}) }, [])
  return rules
}

// BÀN GIAO THIẾT BỊ: chọn tem từng chiếc (tùy chọn) khi chuyển Sẵn sàng → Đang mượn
export function HandoverDialog({
  record, inventory, subjects, onClose, onDone,
}: {
  record: BorrowRecord; inventory: Equipment[]; subjects: Subject[]; onClose: () => void; onDone: () => void
}) {
  const byId = useMemo(() => new Map(inventory.map((e) => [e.id, e])), [inventory])
  const [picked, setPicked] = useState<Record<string, string[]>>(() =>
    Object.fromEntries((record.items || []).map((it) => [it.equipmentId, it.assetIds || []])),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const toggle = (eqId: string, assetId: string, max: number) => {
    setPicked((prev) => {
      const cur = prev[eqId] || []
      if (cur.includes(assetId)) return { ...prev, [eqId]: cur.filter((x) => x !== assetId) }
      if (cur.length >= max) return prev
      return { ...prev, [eqId]: [...cur, assetId] }
    })
  }

  const save = async () => {
    setBusy(true); setError("")
    try {
      const items = (record.items || [])
        .filter((it) => (byId.get(it.equipmentId)?.assets?.length || 0) > 0 || (it.assetIds?.length || 0) > 0)
        .map((it) => ({ equipmentId: it.equipmentId, assetIds: picked[it.equipmentId] || [] }))
      await updateRecordStatus(record.id, "Mượn", undefined, undefined, items)
      onDone()
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }

  return (
    <Modal title="Bàn giao thiết bị" onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="text-sm text-gray-700 mb-4 space-y-1">
        <div><strong>{record.teacherName}</strong> · lớp {record.className} · {subjects.find((s) => s.id === record.subjectId)?.name}</div>
        <div className="text-gray-500">{record.equipment}</div>
        <div>Ngày mượn: <strong>{record.borrowDate}</strong> → <strong>{record.returnDate}</strong></div>
      </div>
      <div className="space-y-3 mb-4">
        {(record.items || []).map((it) => {
          const eq = byId.get(it.equipmentId)
          const assets = eq?.assets || []
          const cur = picked[it.equipmentId] || []
          return (
            <div key={it.equipmentId} className="border border-gray-200 rounded-md p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-gray-900 mb-1">
                <span>{eq?.name || it.equipmentId} (SL: {it.quantity})</span>
                {assets.length > 0 && <span className="text-xs font-normal text-gray-500">Đã chọn {cur.length}/{it.quantity} tem</span>}
              </div>
              {assets.length === 0 ? (
                <p className="text-xs text-gray-500">Chưa cấp tem riêng — giao theo số lượng.</p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {assets.map((a) => {
                    const checked = cur.includes(a.id)
                    const disabled = !checked && cur.length >= it.quantity
                    return (
                      <label key={a.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer ${checked ? "bg-[#14264b] text-white border-[#14264b]" : disabled ? "bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed" : "bg-white text-gray-800 border-gray-300 hover:bg-gray-50"}`}>
                        <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={() => toggle(it.equipmentId, a.id, it.quantity)} />
                        <span className="font-mono font-semibold">{a.id}</span>
                        <span className="opacity-80">· {a.serialNo}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Hủy</button>
        <button type="button" onClick={save} disabled={busy} className={btnPrimary}>{busy ? "Đang lưu…" : "Xác nhận bàn giao"}</button>
      </div>
    </Modal>
  )
}

// TRẢ THIẾT BỊ: ghi hỏng / mất
export function ReturnDialog({ record, subjects, onClose, onDone }: { record: BorrowRecord; subjects: Subject[]; onClose: () => void; onDone: (notificationFailed: boolean) => void }) {
  const rules = useRules()
  const [inventory, setInventory] = useState<Equipment[]>([])
  const [rows, setRows] = useState<{ equipmentId: string; borrowed?: number; damaged: number; lost: number; consumed: number; handedIds: string[]; assetIds: string[]; missingAcc: Record<string, number> }[]>(
    (record.items || []).map((it) => ({ equipmentId: it.equipmentId, borrowed: it.quantity, damaged: 0, lost: 0, consumed: 0, handedIds: it.assetIds || [], assetIds: it.assetIds || [], missingAcc: {} })),
  )
  const [consumedInit, setConsumedInit] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { fetchInventory().then(setInventory).catch((e) => setError(e.message)) }, [])
  const byId = useMemo(() => new Map(inventory.map((e) => [e.id, e])), [inventory])
  const isConsumable = (id: string) => { const k = byId.get(id)?.kind; return k === "Hóa chất" || k === "Vật tư tiêu hao" }
  // Hóa chất, vật tư: mặc định coi như đã dùng hết số đã mượn (sửa nếu có dư trả lại)
  useEffect(() => { if (!consumedInit && inventory.length) { setRows((rs) => rs.map((r) => (isConsumable(r.equipmentId) ? { ...r, consumed: r.borrowed ?? 0 } : r))); setConsumedInit(true) } }, [inventory]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ngày trễ (ước tính phía giao diện; máy chủ tính lại khi lưu)
  const lateDays = (() => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(record.returnDate)
    if (!m) return 0
    const due = new Date(+m[3], +m[2] - 1, +m[1]); const t = new Date(); t.setHours(0, 0, 0, 0)
    return Math.max(0, Math.round((t.getTime() - due.getTime()) / 864e5))
  })()
  const damaged = rows.reduce((s, r) => s + r.damaged, 0), lost = rows.reduce((s, r) => s + r.lost, 0)
  const comp = rows.reduce((s, r) => s + (r.damaged + r.lost) * (byId.get(r.equipmentId)?.unitPrice || 0), 0)
  const subjectEq = inventory.filter((e) => e.subjectId === record.subjectId && !rows.some((r) => r.equipmentId === e.id))

  const save = async () => {
    setBusy(true); setError("")
    try {
      const payloadItems = rows.flatMap(({ equipmentId, damaged, lost, consumed, assetIds, missingAcc }) => {
        const missingAccessories = Object.entries(missingAcc).filter(([, q]) => q > 0).map(([name, quantity]) => ({ name, quantity }))
        if (!damaged && !lost && !consumed && !assetIds.length && !missingAccessories.length) return []
        return [{ equipmentId, damaged, lost, consumed, ...(assetIds.length ? { assetIds } : {}), ...(missingAccessories.length ? { missingAccessories } : {}) }]
      })
      const result = await returnRecord(record.id, { items: payloadItems, note })
      onDone(!!result.notificationFailed)
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }

  return (
    <Modal title="Nhận trả thiết bị" onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="text-sm text-gray-700 mb-4 space-y-1">
        <div><strong>{record.teacherName}</strong> · lớp {record.className} · {subjects.find((s) => s.id === record.subjectId)?.name}</div>
        <div className="text-gray-500">{record.equipment}</div>
        <div>Hạn trả: <strong>{record.returnDate}</strong>{lateDays > 0 && <span className="ml-2 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-xs font-bold">Trễ {lateDays} ngày</span>}</div>
      </div>

      <div className="text-xs font-semibold text-gray-600 mb-2">Thiết bị hỏng / mất khi trả (để 0 nếu đầy đủ, nguyên vẹn)</div>
      <div className="space-y-3 mb-4">
            {rows.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Phiếu nhập tay không có mã thiết bị. Nếu có hỏng/mất, thêm thiết bị ở ô bên dưới.</p>}
            {rows.map((r, i) => {
              const eqAssets = byId.get(r.equipmentId)?.assets || []
              const eqAcc = byId.get(r.equipmentId)?.accessories || []
              const maxAssets = r.borrowed ?? 999
              const toggleAsset = (aid: string) => setRows(rows.map((x, j) => {
                if (j !== i) return x
                if (x.handedIds.includes(aid)) return x
                if (x.assetIds.includes(aid)) return { ...x, assetIds: x.assetIds.filter((a) => a !== aid) }
                if (x.assetIds.length >= maxAssets) return x
                return { ...x, assetIds: [...x.assetIds, aid] }
              }))
              return (
              <article key={r.equipmentId} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-slate-900 break-words">{byId.get(r.equipmentId)?.name || r.equipmentId}</h3>
                    <p className="text-xs text-slate-600">{r.borrowed === undefined ? "Thiết bị bổ sung" : `Đã mượn ${r.borrowed}`}</p>
                  </div>
                  {r.borrowed === undefined && <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="text-sm font-semibold text-red-700 hover:underline" aria-label="Bỏ dòng">Bỏ</button>}
                </div>
                <div>
                  {eqAssets.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {eqAssets.map((a) => {
                        const locked = r.handedIds.includes(a.id)
                        const checked = locked || r.assetIds.includes(a.id)
                        const disabled = locked || (!checked && r.assetIds.length >= maxAssets)
                        return (
                          <label key={a.id} title={locked ? "Tem đã ghi nhận khi giao (cố định)" : undefined} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs ${locked ? "bg-[#14264b]/85 text-white border-[#14264b] cursor-default" : checked ? "bg-[#14264b] text-white border-[#14264b] cursor-pointer" : disabled ? "bg-gray-50 text-gray-400 border-gray-200 cursor-not-allowed" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50 cursor-pointer"}`}>
                            <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={() => toggleAsset(a.id)} />
                            <span className="font-mono">{a.id}</span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                  {eqAcc.length > 0 && r.borrowed !== undefined && (
                    <div className="mt-2 rounded bg-gray-50 border border-gray-200 p-2 space-y-1">
                      <div className="text-[11px] font-semibold text-gray-600">Phụ kiện thiếu (nếu có):</div>
                      {eqAcc.map((acc) => {
                        const maxMiss = acc.quantity * r.borrowed!
                        const cur = r.missingAcc[acc.name] || 0
                        return (
                          <div key={acc.name} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-700 truncate">{acc.name} (tối đa {maxMiss})</span>
                            <input type="number" min={0} max={maxMiss} aria-label={`Thiếu ${acc.name}`} className="w-16 border border-gray-300 rounded px-2 py-0.5 text-xs bg-white" value={cur}
                              onChange={(e) => {
                                const v = Math.min(maxMiss, Math.max(0, Math.floor(Number(e.target.value) || 0)))
                                setRows(rows.map((x, j) => (j === i ? { ...x, missingAcc: { ...x.missingAcc, [acc.name]: v } } : x)))
                              }} />
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
                {(["damaged", "lost"] as const).map((k) => (
                  <label key={k} className="min-w-0 text-xs font-semibold text-slate-700">{k === "damaged" ? "Số hỏng" : "Số mất"}<input type="number" min={0} max={r.borrowed ?? 999} aria-label={k === "damaged" ? "Số hỏng" : "Số mất"} className={`${field} mt-1`} value={r[k]}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : x)))} /></label>
                ))}
                {isConsumable(r.equipmentId) && <label className="min-w-0 text-xs font-semibold text-slate-700">Đã dùng hết<input type="number" min={0} max={r.borrowed ?? 999} aria-label="Số đã dùng hết" className={`${field} mt-1`} value={r.consumed} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, consumed: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : x)))} /></label>}
                </div>
              </article>
              )
            })}
      </div>
      {subjectEq.length > 0 && (
        <details className="mb-3 rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">Ghi nhận hỏng hoặc mất ngoài phiếu</summary>
          <select className={`${field} mt-2`} value="" aria-label="Thêm thiết bị hỏng hoặc mất" onChange={(e) => e.target.value && setRows([...rows, { equipmentId: e.target.value, damaged: 0, lost: 0, consumed: 0, handedIds: [], assetIds: [], missingAcc: {} }])}>
            <option value="">Chọn thiết bị cùng môn</option>
            {subjectEq.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </details>
      )}
      <label className={label} htmlFor="ret-note">Ghi chú tình trạng</label>
      <textarea id="ret-note" className={`${field} mb-4`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: vỡ 1 vật kính, đã lập biên bản" />

      {rules && (lateDays > 0 || damaged > 0 || lost > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-md px-4 py-3 text-sm text-amber-900 mb-4 space-y-1">
          <div className="font-semibold">Theo quy chế, khi lưu hệ thống sẽ:</div>
          {lateDays > 0 && <div>• Trả trễ {lateDays} ngày: nhắc nhở nếu là lần đầu trong năm học; từ lần 2 trừ {Math.min(rules.lateMaxPerRecord, lateDays * rules.latePerDay)} điểm.</div>}
          {damaged > 0 && <div>• Làm hỏng {damaged} thiết bị: trừ {damaged * rules.damagePerUnit} điểm.</div>}
          {lost > 0 && <div>• Báo mất {lost} thiết bị: chuyển sang <strong>chờ Ban giám hiệu xác nhận</strong>; khi được xác nhận mới trừ {lost * rules.lossPerUnit} điểm.</div>}
          {comp > 0 && <div>• Giá trị bồi thường theo đơn giá: <strong>{money(comp)}</strong>.</div>}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className={btnGhost}>Hủy</button>
        <button onClick={save} disabled={busy} className={btnPrimary}>{busy ? "Đang lưu…" : "Xác nhận đã nhận"}</button>
      </div>
    </Modal>
  )
}

// KHO THIẾT BỊ
const emptyEq = (subjectId: string): Partial<Equipment> => ({ name: "", subjectId, grades: [], keywords: [], location: "", unitPrice: 0, qtyGood: 0, qtyBroken: 0, qtyLost: 0, qtyRepair: 0, note: "", unit: "Cái", origin: "Việt Nam", fundSource: "Ngân sách", yearInUse: new Date().getFullYear() })

function EquipmentForm({ initial, subjects, onClose, onSaved }: { initial: Partial<Equipment>; subjects: Subject[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Partial<Equipment>>(initial)
  const [kw, setKw] = useState((initial.keywords || []).join(", "))
  const [tab, setTab] = useState<"basic" | "stock" | "media">("basic")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const num = (k: keyof Equipment) => (
    <input id={`eq-${k}`} type="number" min={0} className={field} value={Number(f[k] ?? 0)} onChange={(e) => setF({ ...f, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
  )
  const save = async () => {
    setBusy(true); setError("")
    try {
      const accessories = (f.accessories || []).map((a) => ({ name: a.name.trim(), quantity: Math.max(1, Math.floor(Number(a.quantity) || 1)) })).filter((a) => a.name)
      const body = { ...f, keywords: kw.split(",").map((s) => s.trim()).filter(Boolean), accessories }
      if (initial.id) await updateEquipment(initial.id, body); else await createEquipment(body)
      showToast("Đã lưu thiết bị")
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const accCount = (f.accessories || []).length
  return (
    <Modal title={initial.id ? "Sửa thiết bị" : "Thêm thiết bị"} onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="flex flex-wrap gap-1.5 p-1 bg-[#faf9f5] border border-[#e5e2da] rounded-lg mb-4" role="group" aria-label="Nhóm thông tin thiết bị">
        {([
          ["basic", "1. Cơ bản"],
          ["stock", "2. Kho & Hóa chất"],
          ["media", accCount > 0 ? `3. Phụ kiện & Ảnh (${accCount})` : "3. Phụ kiện & Ảnh"],
        ] as const).map(([k, text]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}
            className={`flex-1 min-w-[140px] px-3 py-2 rounded-md text-sm font-medium transition ${tab === k ? "bg-[#14264b] text-white shadow-sm" : "text-[#555b66] hover:bg-[#efede6] hover:text-[#181a1f]"}`}>
            {text}
          </button>
        ))}
      </div>

      {tab === "basic" && (
        <div className="space-y-3">
          <div><label className={label} htmlFor="field-1">Tên thiết bị *</label><input id="field-1" className={field} value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className={label} htmlFor="field-2">Loại</label><select id="field-2" className={field} value={f.kind || "Thiết bị"} onChange={(e) => setF({ ...f, kind: e.target.value as Equipment["kind"] })}>
              <option>Thiết bị</option><option>Hóa chất</option><option>Vật tư tiêu hao</option></select></div>
            <label className="flex items-center gap-2 text-sm sm:pt-5"><input type="checkbox" checked={!!f.highValue} onChange={(e) => setF({ ...f, highValue: e.target.checked })} />Giá trị cao (mượn nhiều ngày cần duyệt đặc biệt)</label>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className={label} htmlFor="field-3">Môn học *</label>
              <select id="field-3" className={field} value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </div>
            <div><label className={label} htmlFor="eq-unitPrice">Đơn giá (đồng)</label>{num("unitPrice")}</div>
          </div>
          <div>
            <span className={label}>Khối lớp sử dụng</span>
            <div className="flex flex-wrap gap-4 py-1">{[6, 7, 8, 9].map((g) => (
              <label key={g} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={(f.grades || []).includes(g)} onChange={(e) => setF({ ...f, grades: e.target.checked ? [...(f.grades || []), g].sort() : (f.grades || []).filter((x) => x !== g) })} />Lớp {g}</label>
            ))}</div>
          </div>
          <div><label className={label} htmlFor="field-4">Chủ đề / bài theo chương trình (dùng cho thư mục)</label><input id="field-4" className={field} value={f.topic || ""} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="VD: Áp suất chất lỏng; Hình học trực quan" /></div>
          <div><label className={label} htmlFor="field-5">Từ khóa (giúp trợ lý AI tìm, cách nhau bằng dấu phẩy)</label><input id="field-5" className={field} value={kw} onChange={(e) => setKw(e.target.value)} /></div>
          <div><label className={label} htmlFor="field-6">Ghi chú</label><input id="field-6" className={field} value={f.note || ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        </div>
      )}

      {tab === "stock" && (
        <div className="space-y-4">
          <div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div><label className={label} htmlFor="eq-qtyGood">Tốt</label>{num("qtyGood")}</div>
              <div><label className={label} htmlFor="eq-qtyBroken">Hỏng</label>{num("qtyBroken")}</div>
              <div><label className={label} htmlFor="eq-qtyRepair">Đang sửa</label>{num("qtyRepair")}</div>
              <div><label className={label} htmlFor="eq-qtyLost">Mất</label>{num("qtyLost")}</div>
            </div>
            {initial.id && <p className="text-xs text-gray-500 mt-1.5">Số lượng sửa ở đây là điều chỉnh trực tiếp. Mua thêm nên dùng “Nhập kho” để lưu chứng từ.</p>}
          </div>
          <div><label className={label} htmlFor="field-7">Vị trí cất</label><input id="field-7" className={field} value={f.location || ""} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="VD: Phòng thiết bị – Tủ Lí 2" /></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div><label className={label} htmlFor="field-8">Đơn vị tính</label><input id="field-8" className={field} value={f.unit ?? ""} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="Cái, Bộ…" /></div>
            <div><label className={label} htmlFor="field-9">Nước sản xuất</label><input id="field-9" className={field} value={f.origin ?? ""} onChange={(e) => setF({ ...f, origin: e.target.value })} /></div>
            <div><label className={label} htmlFor="field-10">Năm sử dụng</label><input id="field-10" type="number" min={1990} max={2100} className={field} value={f.yearInUse ?? ""} onChange={(e) => setF({ ...f, yearInUse: e.target.value ? Number(e.target.value) : null })} /></div>
            <div><label className={label} htmlFor="field-11">Nguồn kinh phí</label><select id="field-11" className={field} value={f.fundSource || "Ngân sách"} onChange={(e) => setF({ ...f, fundSource: e.target.value })}>{["Ngân sách", "Xã hội hóa", "Tài trợ", "Khác"].map((x) => <option key={x}>{x}</option>)}</select></div>
          </div>
          {(f.kind === "Hóa chất" || f.kind === "Vật tư tiêu hao") ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-amber-50/50 border border-amber-100 rounded-md p-3">
              {f.kind === "Hóa chất" && <div><label className={label} htmlFor="field-12">Hạn sử dụng</label><input id="field-12" type="date" className={field} value={(() => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(f.expiry || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : "" })()} onChange={(e) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.target.value); setF({ ...f, expiry: m ? `${m[3]}/${m[2]}/${m[1]}` : "" }) }} /></div>}
              {f.kind === "Hóa chất" && <div><label className={label} htmlFor="field-13">Nồng độ</label><input id="field-13" className={field} value={f.concentration || ""} onChange={(e) => setF({ ...f, concentration: e.target.value })} placeholder="VD: 1M, 10%" /></div>}
              {f.kind === "Hóa chất" && <div><label className={label} htmlFor="field-14">Cảnh báo an toàn</label><input id="field-14" className={field} value={f.hazard || ""} onChange={(e) => setF({ ...f, hazard: e.target.value })} placeholder="Độc, dễ cháy, ăn mòn…" /></div>}
              <div><label className={label} htmlFor="field-15">Tồn tối thiểu</label><input id="field-15" type="number" min={0} className={field} value={f.minStock ?? 0} onChange={(e) => setF({ ...f, minStock: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></div>
            </div>
          ) : (
            <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-md px-3 py-2">
              Các thông số hạn sử dụng, nồng độ, cảnh báo và tồn tối thiểu sẽ hiển thị khi chọn Loại là “Hóa chất” hoặc “Vật tư tiêu hao” ở tab 1.
            </p>
          )}
        </div>
      )}

      {tab === "media" && (
        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className={label + " mb-0"}>Ảnh minh họa</span>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <EqImg name={f.name || "Thiết bị"} imageUrl={f.imageUrl} size={28} />
                <span>{(f.imageUrl || "/thiet-bi/mac-dinh.webp").replace("/thiet-bi/", "").replace(".webp", "")}</span>
              </div>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5 max-h-44 overflow-y-auto p-2 border border-[#e5e2da] rounded-md bg-gray-50/50">
              {EQ_IMAGES.map((url) => {
                const active = (f.imageUrl || "/thiet-bi/mac-dinh.webp") === url
                return (
                  <button key={url} type="button" onClick={() => setF({ ...f, imageUrl: url })} title={url.replace("/thiet-bi/", "").replace(".webp", "")}
                    className={`p-0.5 rounded-lg border-2 transition ${active ? "border-blue-600 bg-blue-50" : "border-transparent hover:border-gray-300"}`}>
                    <img src={url} alt="" loading="lazy" className="w-8 h-8 rounded object-cover" />
                  </button>
                )
              })}
            </div>
          </div>
          <div className="border-t border-gray-100 pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className={label + " mb-0"}>Phụ kiện theo bộ (tùy chọn, tối đa 30)</span>
              <button type="button" disabled={(f.accessories || []).length >= 30} onClick={() => setF({ ...f, accessories: [...(f.accessories || []), { name: "", quantity: 1 }] })} className="text-xs font-semibold text-[#14264b] hover:underline disabled:opacity-40">+ Thêm phụ kiện</button>
            </div>
            {(f.accessories || []).length === 0 ? (
              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-md px-3 py-2">Chưa có phụ kiện đi kèm. Bấm “+ Thêm phụ kiện” nếu thiết bị gồm nhiều chi tiết cần kiểm đếm khi trả.</p>
            ) : (
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {(f.accessories || []).map((acc, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input aria-label={`Tên phụ kiện ${idx + 1}`} placeholder="VD: Dây nối, pin, ống nghiệm…" maxLength={120} className={`${field} flex-1`} value={acc.name} onChange={(e) => setF({ ...f, accessories: (f.accessories || []).map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)) })} />
                    <input aria-label={`Số lượng phụ kiện ${idx + 1}`} type="number" min={1} className={`${field} w-24`} value={acc.quantity} onChange={(e) => setF({ ...f, accessories: (f.accessories || []).map((x, j) => (j === idx ? { ...x, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : x)) })} />
                    <button type="button" aria-label={`Xóa phụ kiện ${idx + 1}`} onClick={() => setF({ ...f, accessories: (f.accessories || []).filter((_, j) => j !== idx) })} className="px-2 py-2 text-gray-500 hover:text-red-600">✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 mt-5 pt-4 border-t border-gray-100">
        <button onClick={onClose} className={btnGhost}>Hủy</button>
        <button onClick={save} disabled={busy} className={btnPrimary}>{busy ? "Đang lưu…" : "Lưu"}</button>
      </div>
    </Modal>
  )
}

export function InventoryTab({ subjects }: { subjects: Subject[] }) {
  const [list, setList] = useState<Equipment[] | null>(null)
  const [q, setQ] = useState("")
  const [catFilter, setCatFilter] = useState<"all" | "teaching" | "shared">("all")
  const [subject, setSubject] = useState("")
  const [stockFilter, setStockFilter] = useState("all")
  const toggleStock = (key: string) => setStockFilter(current => current === key ? "all" : key)
  const [editing, setEditing] = useState<Partial<Equipment> | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [view, setView] = useState<"list" | "tree">("list")
  const [error, setError] = useState("")
  const [pageNo, setPageNo] = useState(1)
  const priceFile = useRef<HTMLInputElement>(null)
  const [priceMsg, setPriceMsg] = useState("")
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [pricePreview, setPricePreview] = useState<{
    fileName: string
    rows: PriceImportRow[]
    skippedSummary: number
    result: PriceImportDryRunResult
  } | null>(null)
  const [priceBusy, setPriceBusy] = useState(false)
  const [priceModalErr, setPriceModalErr] = useState("")
  const [actionsOpen, setActionsOpen] = useState(false)
  const actionsRef = useRef<HTMLDivElement>(null)
  const assetWrapRef = useRef<HTMLDivElement>(null)
  const lotWrapRef = useRef<HTMLDivElement>(null)
  const canEditPrices = caps !== null && !caps.viewOnlyAdmin
  const PAGE = 20
  const load = useCallback(() => { fetchInventory().then(setList).catch((e) => setError(e.message)) }, [])
  useEffect(() => { setPageNo(1) }, [q, subject, catFilter, stockFilter])
  useEffect(() => { load() }, [load])
  useEffect(() => { fetchCapabilities().then(setCaps).catch(() => {}) }, [])
  useEffect(() => {
    if (!actionsOpen) return
    const onDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setActionsOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionsOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [actionsOpen])

  const matching = (list || []).filter((e) =>
    (catFilter === "all" || (catFilter === "shared" ? e.subjectId === "dung-chung" : e.subjectId !== "dung-chung")) &&
    (!subject || e.subjectId === subject) &&
    (!q || fold([e.name, e.location, e.id, e.topic, ...(e.assets || []).flatMap(a => [a.id, a.serialNo, a.location]), ...(e.lots || []).flatMap(l => [l.code, l.supplier || ""]), ...(e.keywords || [])].join(" ")).includes(fold(q))))
  const shown = matching.filter(e => {
    switch (stockFilter) {
      case "good": return e.qtyGood > 0
      case "repair": return e.qtyBroken > 0 || e.qtyRepair > 0
      case "lost": return e.qtyLost > 0
      case "pending": return (e.qtyLostPending || 0) > 0
      case "issue": return e.qtyBroken + e.qtyRepair + e.qtyLost + (e.qtyLostPending || 0) > 0
      case "unpriced": return !e.unitPrice
      default: return true
    }
  })
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const pageItems = shown.slice((pageNo - 1) * PAGE, pageNo * PAGE)
  const exportList = () => {
    const head = [
      "STT", "Mã thiết bị", "Tên thiết bị", "Môn", "Khối", "ĐVT",
      "Nước sản xuất", "Năm sử dụng", "Nguồn KP", "Tốt", "Hỏng", "Đang sửa", "Mất",
      "Đơn giá (đ)", "Thành tiền (đ)", "Vị trí",
    ]
    const cGood = colLetter(9)
    const cBroken = colLetter(10)
    const cRepair = colLetter(11)
    const cLost = colLetter(12)
    const cPrice = colLetter(13)
    const cAmt = colLetter(14)
    const rows: Record<string, ExcelValue>[] = shown.map((e, i) => {
      const r = i + 2
      const amt = (e.qtyGood + e.qtyBroken + e.qtyRepair) * (e.unitPrice || 0)
      return {
        "STT": i + 1,
        "Mã thiết bị": e.id,
        "Tên thiết bị": e.name,
        "Môn": subjects.find((s) => s.id === e.subjectId)?.name || "",
        "Khối": (e.grades || []).join(", "),
        "ĐVT": e.unit || "",
        "Nước sản xuất": e.origin || "",
        "Năm sử dụng": typeof e.yearInUse === "number" ? numCell(e.yearInUse, "0") : (e.yearInUse || ""),
        "Nguồn KP": e.fundSource || "",
        "Tốt": numCell(e.qtyGood, "#,##0"),
        "Hỏng": numCell(e.qtyBroken, "#,##0"),
        "Đang sửa": numCell(e.qtyRepair, "#,##0"),
        "Mất": numCell(e.qtyLost, "#,##0"),
        "Đơn giá (đ)": numCell(e.unitPrice || 0, "#,##0"),
        "Thành tiền (đ)": formulaCell(`(${cGood}${r}+${cBroken}${r}+${cRepair}${r})*${cPrice}${r}`, amt, "#,##0"),
        "Vị trí": e.location || "",
      }
    })
    if (shown.length > 0) {
      const n = shown.length + 1
      rows.push({
        "STT": "",
        "Mã thiết bị": "",
        "Tên thiết bị": "Tổng cộng",
        "Môn": "",
        "Khối": "",
        "ĐVT": "",
        "Nước sản xuất": "",
        "Năm sử dụng": "",
        "Nguồn KP": "",
        "Tốt": formulaCell(`SUM(${cGood}2:${cGood}${n})`, shown.reduce((s, e) => s + e.qtyGood, 0), "#,##0"),
        "Hỏng": formulaCell(`SUM(${cBroken}2:${cBroken}${n})`, shown.reduce((s, e) => s + e.qtyBroken, 0), "#,##0"),
        "Đang sửa": formulaCell(`SUM(${cRepair}2:${cRepair}${n})`, shown.reduce((s, e) => s + e.qtyRepair, 0), "#,##0"),
        "Mất": formulaCell(`SUM(${cLost}2:${cLost}${n})`, shown.reduce((s, e) => s + e.qtyLost, 0), "#,##0"),
        "Đơn giá (đ)": "",
        "Thành tiền (đ)": formulaCell(`SUM(${cAmt}2:${cAmt}${n})`, shown.reduce((s, e) => s + (e.qtyGood + e.qtyBroken + e.qtyRepair) * (e.unitPrice || 0), 0), "#,##0"),
        "Vị trí": "",
      })
    }
    return exportExcel("Danh-muc-thiet-bi.xlsx", [{ name: "Danh mục thiết bị", rows, columns: head }])
  }
  const sum = (k: "qtyGood" | "qtyBroken" | "qtyLost" | "qtyRepair") => matching.reduce((s, e) => s + e[k], 0)
  const value = matching.reduce((s, e) => s + (e.qtyGood + e.qtyBroken + e.qtyRepair) * (e.unitPrice || 0), 0)
  const noPrice = matching.filter((e) => !e.unitPrice).length
  const lost = sum("qtyLost")
  const broken = sum("qtyBroken")
  const repair = sum("qtyRepair")
  // Nhập đơn giá hàng loạt: tải danh sách có sẵn mã, điền cột "Đơn giá (đ)", nhập lại; khớp theo mã (hoặc tên)
  const priceTemplate = () => exportExcel("Don-gia-thiet-bi-can-nhap.xlsx", [{
    name: "Đơn giá",
    columns: ["Mã thiết bị", "Tên thiết bị", "Môn", "Đơn giá (đ)", "Năm sử dụng", "Nước sản xuất"],
    rows: (list || []).filter((e) => !e.unitPrice).map((e) => ({
      "Mã thiết bị": e.id,
      "Tên thiết bị": e.name,
      "Môn": subjects.find((s) => s.id === e.subjectId)?.name || "",
      "Đơn giá (đ)": "",
      "Năm sử dụng": typeof e.yearInUse === "number" ? numCell(e.yearInUse, "0") : (e.yearInUse || ""),
      "Nước sản xuất": e.origin || "",
    })),
  }])
  const importPriceFile = async (f: File) => {
    setPriceMsg("Đang đọc và kiểm tra file…"); setError("")
    try {
      const parsed = await readExcelTable(f, {
        preferredSheets: ["Đơn giá", "Danh mục thiết bị", "Sổ quản lý thiết bị"],
        requiredHeaders: [
          ["Mã thiết bị", "Mã", "Kí hiệu / mã", "Tên thiết bị", "Thiết bị"],
          ["Đơn giá (đ)", "Đơn giá", "Năm sử dụng", "Năm SD", "Nước sản xuất", "Nước SX"],
        ],
        headerAliases: {
          id: ["Mã thiết bị", "Mã", "Kí hiệu / mã"],
          name: ["Tên thiết bị", "Thiết bị"],
          unitPrice: ["Đơn giá (đ)", "Đơn giá"],
          yearInUse: ["Năm sử dụng", "Năm SD"],
          origin: ["Nước sản xuất", "Nước SX"],
        },
      })
      const rows: PriceImportRow[] = parsed.rows.map((r) => ({ _row: r._row, ...r.data }))
      if (rows.length > 2000) {
        setPriceMsg("")
        setError(`Tệp Excel có ${rows.length.toLocaleString("vi-VN")} dòng dữ liệu, vượt quá giới hạn tối đa 2.000 dòng mỗi lần nhập.`)
        return
      }
      const preview = await importPrices(rows, true)
      setPriceMsg(""); setPriceModalErr("")
      setPricePreview({ fileName: f.name, rows, skippedSummary: parsed.skippedSummary, result: preview })
    } catch (e) { setPriceMsg(""); setError(e instanceof Error ? e.message : "Lỗi đọc file Excel") }
  }
  const commitPriceImport = async () => {
    if (!pricePreview || priceBusy || !pricePreview.result.canCommit) return
    setPriceBusy(true); setPriceModalErr("")
    try {
      const r = await importPrices(pricePreview.rows, false)
      const totalSkipped = pricePreview.skippedSummary + r.skippedSummary
      setPricePreview(null)
      setPriceMsg(`Đã cập nhật ${r.updated} thiết bị${r.unchangedCount ? ` (${r.unchangedCount} dòng không đổi)` : ""}${totalSkipped ? `, bỏ qua ${totalSkipped} dòng tổng kết` : ""}.`)
      load()
    } catch (e) { setPriceModalErr(e instanceof Error ? e.message : "Không thể cập nhật đơn giá") }
    finally { setPriceBusy(false) }
  }

  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const remove = (e: Equipment) => {
    setDlg({
      title: `Xóa thiết bị “${e.name}” khỏi kho?`,
      danger: true,
      confirmText: "Xóa",
      onConfirm: async () => { await deleteEquipment(e.id); load() },
    })
  }

  return (
    <div>
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
      <div className="grid ui-stat-grid-five inventory-summary gap-3 mb-5">
        <StatCard label="Loại thiết bị" value={matching.length} icon={<Boxes size={20} />}
          pressed={stockFilter === "all"} onClick={() => setStockFilter("all")} />
        <StatCard label="Còn tốt" value={sum("qtyGood")} tone="ok" icon={<CheckCircle2 size={20} />}
          pressed={stockFilter === "good"} onClick={() => toggleStock("good")} />
        <StatCard label="Hỏng / đang sửa" value={`${broken} / ${repair}`} tone={broken + repair ? "warn" : "neutral"} icon={<Wrench size={20} />}
          pressed={stockFilter === "repair"} onClick={() => toggleStock("repair")} />
        <StatCard label="Đã xác nhận mất" value={lost} tone={lost ? "danger" : "neutral"} icon={<CircleX size={20} />}
          pressed={stockFilter === "lost"} onClick={() => toggleStock("lost")} />
        <StatCard label="Giá trị tài sản" value={!matching.length ? "—" : noPrice === matching.length ? "Chưa có giá" : money(value)} icon={<Wallet size={20} />}
          sub={noPrice ? `${noPrice} loại thiếu giá` : undefined}
          pressed={noPrice ? stockFilter === "unpriced" : undefined} onClick={noPrice ? () => toggleStock("unpriced") : undefined} />
      </div>
      {noPrice > 0 && <p className="text-xs text-gray-500 mb-3">{noPrice} thiết bị chưa có đơn giá, nên giá trị tài sản và tiền bồi thường chưa đầy đủ. Bấm “Sửa” từng dòng, hoặc <button onClick={priceTemplate} className="font-semibold text-[#14264b] hover:underline">tải danh sách (Excel)</button>{canEditPrices && <>, điền cột đơn giá rồi <button onClick={() => priceFile.current?.click()} className="font-semibold text-[#14264b] hover:underline">nhập lại</button></>}.{priceMsg && <span className="block mt-1 text-emerald-700" role="status">{priceMsg}</span>}</p>}
      {noPrice === 0 && priceMsg && <p className="text-xs text-emerald-700 mb-3" role="status">{priceMsg}</p>}
      {pricePreview && (() => {
        const res = pricePreview.result
        const errList = [...res.invalid, ...res.duplicates, ...res.notFound]
        const totalSkipped = pricePreview.skippedSummary + res.skippedSummary
        return (
          <Modal title="Xem trước nhập đơn giá (Excel)" onClose={() => { if (!priceBusy) { setPriceModalErr(""); setPricePreview(null) } }} wide>
            <div className="flex flex-col max-h-[75vh] space-y-3 text-sm">
              <p className="text-xs text-gray-500 truncate">Tệp: <span className="font-medium text-gray-700">{pricePreview.fileName}</span></p>
              {priceModalErr && <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{priceModalErr}</div>}
              <div className="overflow-y-auto space-y-4 pr-1 min-h-0 flex-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2">
                    <div className="text-lg font-bold text-emerald-800 tabular-nums">{res.validCount}</div>
                    <div className="text-xs text-emerald-700">Sẽ cập nhật</div>
                  </div>
                  <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
                    <div className="text-lg font-bold text-gray-800 tabular-nums">{res.unchangedCount}</div>
                    <div className="text-xs text-gray-600">Không đổi</div>
                  </div>
                  <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
                    <div className="text-lg font-bold text-gray-800 tabular-nums">{totalSkipped}</div>
                    <div className="text-xs text-gray-600">Bỏ qua dòng tổng</div>
                  </div>
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2">
                    <div className="text-lg font-bold text-rose-800 tabular-nums">{errList.length}</div>
                    <div className="text-xs text-rose-700">Lỗi / không khớp</div>
                  </div>
                </div>
                {errList.length > 0 && (
                  <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1 max-h-40 overflow-y-auto">
                    <div className="font-semibold">Phát hiện lỗi — cần sửa trong file Excel trước khi ghi (không ghi dở dang):</div>
                    {errList.map((err, idx) => <div key={idx}>• {err}</div>)}
                  </div>
                )}
                {res.preview.length > 0 ? (
                  <div className="overflow-x-auto max-h-64 border border-gray-200 rounded-md">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-gray-50">
                          <th className="px-3 py-2 text-left whitespace-nowrap">Dòng</th>
                          <th className="px-3 py-2 text-left">Thiết bị</th>
                          <th className="px-3 py-2 text-right whitespace-nowrap">Đơn giá (cũ → mới)</th>
                          <th className="px-3 py-2 text-left whitespace-nowrap">Năm SD (cũ → mới)</th>
                          <th className="px-3 py-2 text-left whitespace-nowrap">Nước SX (cũ → mới)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {res.preview.map((row) => (
                          <tr key={`${row.rowNo}-${row.id}`}>
                            <td className="px-3 py-1.5 tabular-nums">{row.rowNo}</td>
                            <td className="px-3 py-1.5 min-w-[140px]">
                              <div className="font-medium text-gray-900">{row.name}</div>
                              <div className="text-gray-500 font-mono">{row.id}</div>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">
                              {row.oldPrice.toLocaleString("vi-VN")} → <strong className="text-gray-900">{row.newPrice.toLocaleString("vi-VN")}</strong>
                            </td>
                            <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">{row.oldYear || "—"} → {row.newYear || "—"}</td>
                            <td className="px-3 py-1.5 whitespace-nowrap">{row.oldOrigin || "—"} → {row.newOrigin || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : errList.length === 0 && (
                  <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-md px-3 py-2">
                    Không có thay đổi nào cần cập nhật (tất cả các dòng hợp lệ đều giữ nguyên giá trị hiện tại).
                  </p>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-gray-100 shrink-0">
                <button type="button" disabled={priceBusy} onClick={() => setPricePreview(null)} className={`${btnGhost} min-h-[44px]`}>Hủy</button>
                <button type="button" disabled={priceBusy || !res.canCommit} onClick={commitPriceImport} className={`${btnPrimary} min-h-[44px]`}>
                  {priceBusy ? "Đang lưu…" : `Xác nhận cập nhật (${res.validCount})`}
                </button>
              </div>
            </div>
          </Modal>
        )
      })()}
      <input ref={priceFile} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importPriceFile(f); e.target.value = "" }} />
      <ErrorBox msg={error} />
      <div className="ui-card bg-white rounded-xl border border-slate-200 shadow-sm">
        <div className="inventory-tabs" role="tablist" aria-label="Phân nhóm thiết bị">
          {([
            ["all", "Tất cả thiết bị", (list || []).length],
            ["teaching", "Thiết bị dạy học (12 môn)", (list || []).filter((e) => e.subjectId !== "dung-chung").length],
            ["shared", "Thiết bị dùng chung trong trường", (list || []).filter((e) => e.subjectId === "dung-chung").length],
          ] as const).map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={catFilter === k} onClick={() => { setCatFilter(k); if (k === "shared") setSubject("dung-chung"); else if (subject === "dung-chung") setSubject("") }}
              className="inventory-tab">
              {l} <span className="inventory-tab-count">{n}</span>
            </button>
          ))}
        </div>
        <div className="inventory-toolbar">
          <div className="inventory-filters">
          <div className="inventory-search">
            <Search aria-hidden="true" size={18} />
            <input type="search" aria-label="Tìm thiết bị" placeholder="Tìm mã, tên hoặc chủ đề…" className={`${fieldBase} w-full`} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select aria-label="Lọc theo môn" className={fieldBase} value={subject} onChange={(e) => {
            const next = e.target.value
            setSubject(next)
            if ((catFilter === "shared" && next !== "dung-chung") || (catFilter === "teaching" && next === "dung-chung")) setCatFilter("all")
          }}>
            <option value="">Tất cả môn</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className="ui-field text-sm" aria-label="Lọc tình trạng thiết bị" value={stockFilter} onChange={e => setStockFilter(e.target.value)}>
            <option value="all">Tất cả tình trạng</option>
            <option value="good">Còn tốt</option>
            <option value="issue">Có hỏng, mất hoặc đang sửa</option>
            <option value="repair">Hỏng hoặc đang sửa</option>
            <option value="pending">Chờ xác nhận mất</option>
            <option value="lost">Đã xác nhận mất</option>
            <option value="unpriced">Thiếu đơn giá</option>
          </select>
          </div>
          <div className="inventory-actions">
            <div className="flex rounded-lg bg-gray-100 p-0.5" role="group" aria-label="Kiểu xem">
              {([["list", "Danh sách"], ["tree", "Thư mục"]] as const).map(([k, l]) => <button key={k} onClick={() => setView(k)} aria-pressed={view === k} className={`px-3 py-1.5 rounded-md text-sm font-medium ${view === k ? "bg-white shadow-sm text-[#14264b]" : "text-gray-600"}`}>{l}</button>)}
            </div>
            <div ref={actionsRef} className="relative">
              <button type="button" onClick={() => setActionsOpen((o) => !o)} aria-expanded={actionsOpen} aria-haspopup="menu"
                className={`${btnGhost} border border-[#e5e2da] inline-flex items-center gap-1.5`}>
                Thao tác <span aria-hidden="true" className="text-xs">▾</span>
              </button>
              {actionsOpen && (
                <div role="menu" aria-label="Thao tác kho thiết bị"
                  className="absolute right-0 top-full mt-1.5 w-60 bg-white rounded-lg shadow-lg border border-[#e5e2da] py-1.5 z-30">
                  <button type="button" role="menuitem" disabled={!shown.length}
                    onClick={() => { setActionsOpen(false); exportList() }}
                    className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-[#faf9f5] hover:text-[#14264b] disabled:opacity-40 disabled:pointer-events-none">
                    Xuất Excel
                  </button>
                  {canEditPrices && (
                    <button type="button" role="menuitem"
                      onClick={() => { setActionsOpen(false); priceFile.current?.click() }}
                      className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-[#faf9f5] hover:text-[#14264b]">
                      Nhập đơn giá (Excel)
                    </button>
                  )}
                  <div className="my-1 border-t border-gray-100" />
                  <button type="button" role="menuitem" disabled={!shown.length}
                    onClick={() => { setActionsOpen(false); printQrLabels(shown, subjects) }}
                    className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-[#faf9f5] hover:text-[#14264b] disabled:opacity-40 disabled:pointer-events-none flex items-center justify-between">
                    <span>In QR theo loại</span>
                    <span className="text-xs text-gray-400 tabular-nums">({shown.length})</span>
                  </button>
                  <button type="button" role="menuitem" disabled={!shown.some((e) => !e.kind || e.kind === "Thiết bị")}
                    onClick={() => { setActionsOpen(false); assetWrapRef.current?.querySelector("button")?.click() }}
                    className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-[#faf9f5] hover:text-[#14264b] disabled:opacity-40 disabled:pointer-events-none">
                    QR từng chiếc
                  </button>
                  <button type="button" role="menuitem" disabled={!shown.some((e) => e.kind === "Hóa chất" || e.kind === "Vật tư tiêu hao")}
                    onClick={() => { setActionsOpen(false); lotWrapRef.current?.querySelector("button")?.click() }}
                    className="w-full text-left px-3.5 py-2 text-sm text-gray-700 hover:bg-[#faf9f5] hover:text-[#14264b] disabled:opacity-40 disabled:pointer-events-none">
                    Lô vật tư / QR
                  </button>
                </div>
              )}
            </div>
            <div ref={assetWrapRef} className="[&>button]:hidden">
              <AssetLabels rows={shown} onPrint={items => printQrLabels(items, subjects)}
                onUpdate={asset => setList(prev => prev?.map(e => e.id !== asset.equipmentId ? e : {
                  ...e, assets: [asset, ...(e.assets || []).filter(a => a.id !== asset.id)]
                }) || null)} />
            </div>
            <div ref={lotWrapRef} className="[&>button]:hidden">
              <LotLabels rows={shown} onPrint={items => printQrLabels(items, subjects)} onSaved={load} />
            </div>
            <button onClick={() => setEditing(emptyEq(subject || subjects[0].id))} className={btnPrimary}>+ Thêm thiết bị</button>
          </div>
        </div>
        {list === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : shown.length === 0 ? (
          <EmptyState title="Không tìm thấy thiết bị phù hợp" action={<button onClick={() => { setQ(""); setSubject(""); setStockFilter("all"); setCatFilter("all") }} className={btnGhost}>Xóa bộ lọc</button>} />
        ) : view === "tree" ? (
          <TreeView items={shown} subjects={subjects} onHistory={setHistoryId} onEdit={setEditing} />
        ) : (
          <div>
            <div className="md:hidden divide-y divide-slate-100">
              {pageItems.map((e) => {
                const subjectName = subjects.find((s) => s.id === e.subjectId)?.name
                return (
                  <article key={e.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <EqImg name={e.name} imageUrl={e.imageUrl} size={44} />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-semibold text-slate-900 break-words">{e.name}</h3>
                        <p className="text-xs text-slate-600 break-words">{e.id} · {subjectName}</p>
                        {e.kind && e.kind !== "Thiết bị" && <span className="text-xs text-amber-800">{e.kind}</span>}
                        {e.expired && <span className="ml-2 text-xs text-red-700">Hết hạn</span>}
                        {e.highValue && <span className="ml-2 text-xs text-violet-700">Giá trị cao</span>}
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm text-slate-700">
                      <div><dt className="text-xs text-slate-500">Còn tốt</dt><dd className="font-semibold text-emerald-700">{e.qtyGood} {e.unit}</dd></div>
                      <div><dt className="text-xs text-slate-500">Hỏng / đang sửa / mất</dt><dd>{e.qtyBroken} / {e.qtyRepair} / {e.qtyLost}{e.qtyLostPending ? ` (+${e.qtyLostPending} chờ xác nhận)` : ""}</dd></div>
                      <div><dt className="text-xs text-slate-500">Đơn giá</dt><dd>{e.unitPrice ? money(e.unitPrice) : "Chưa có"}</dd></div>
                      <div><dt className="text-xs text-slate-500">Vị trí</dt><dd className="break-words">{e.location || "Chưa ghi"}</dd></div>
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setHistoryId(e.id)} className={btnGhost}>Lịch sử</button>
                      <button type="button" onClick={() => setEditing(e)} className={btnGhost}>Sửa</button>
                      <button type="button" onClick={() => remove(e)} className="px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 rounded-lg">Xóa</button>
                    </div>
                  </article>
                )
              })}
            </div>
            <div className="relative overflow-x-auto hidden md:block">
            <table className="w-full text-sm">
              <thead><tr className="bg-gray-50 border-b border-gray-100">
                {["Mã", "Thiết bị", "Môn", "ĐVT", "Tốt", "Hỏng", "Đang sửa", "Mất", "Đơn giá", "Vị trí", ""].map((h, idx) => (
                  <th
                    key={idx}
                    className={`px-3 py-2.5 text-[13px] font-semibold text-gray-600 bg-[#faf9f5] whitespace-nowrap ${["Tốt", "Hỏng", "Đang sửa", "Mất", "Đơn giá"].includes(h) ? "text-right tabular-nums" : "text-left"} ${h === "" ? "sticky right-0 z-10 shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]" : ""}`}
                  >
                    {h || <span className="sr-only">Thao tác</span>}
                  </th>
                ))}
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {pageItems.map((e) => {
                  const s = subjects.find((x) => x.id === e.subjectId)
                  return (
                    <tr key={e.id} className="group hover:bg-gray-50/60">
                      <td className="px-3 py-2.5 text-xs text-gray-500 font-mono whitespace-nowrap">{e.id}</td>
                      <td className="px-3 py-2.5 font-medium text-gray-900 min-w-[17rem]">
                        <div className="flex items-center gap-2.5">
                          <EqImg name={e.name} imageUrl={e.imageUrl} size={40} />
                          <div>{e.name}
                        {e.kind && e.kind !== "Thiết bị" && <span className="ml-1.5 px-1.5 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-800 align-middle">{e.kind}</span>}
                        {e.expired && <span className="ml-1 px-1.5 py-0.5 rounded text-xs font-bold bg-red-100 text-red-700 align-middle">Hết hạn</span>}
                        {e.highValue && <span className="ml-1 px-1.5 py-0.5 rounded text-xs font-bold bg-violet-100 text-violet-700 align-middle">Giá trị cao</span>}
                        {(e.grades?.length || e.expiry) ? <span className="block text-xs text-gray-500">{[e.grades?.length ? `Lớp ${e.grades.join(", ")}` : "", e.expiry ? `hạn ${e.expiry}` : ""].filter(Boolean).join(" · ")}</span> : null}</div></div></td>
                      <td className="px-3 py-2.5"><span className="px-2 py-0.5 rounded-full text-xs font-bold text-white whitespace-nowrap" style={{ backgroundColor: badgeColor(s?.color) }}>{s?.name}</span></td>
                      <td className="px-3 py-2.5 text-xs text-gray-500">{e.unit || ""}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-green-700">{e.qtyGood}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${e.qtyBroken ? "text-amber-700 font-semibold" : "text-gray-500"}`}>{e.qtyBroken}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${e.qtyRepair ? "text-amber-700 font-semibold" : "text-gray-500"}`}>{e.qtyRepair}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${e.qtyLost ? "text-rose-700 font-semibold" : "text-gray-500"}`}>{e.qtyLost}{e.qtyLostPending ? <span className="block text-xs text-amber-700 font-semibold whitespace-nowrap">+{e.qtyLostPending} chờ xác nhận</span> : null}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap text-gray-600">{e.unitPrice ? money(e.unitPrice) : <span className="text-gray-500 italic">chưa có</span>}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-500 min-w-[140px]">{e.location}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap sticky right-0 bg-white group-hover:bg-gray-50 shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
                        <button onClick={() => setHistoryId(e.id)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 mr-1">Lịch sử</button>
                        <button onClick={() => setEditing(e)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700">Sửa</button>
                        <button onClick={() => remove(e)} className="ml-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-gray-500 hover:text-red-600 hover:bg-red-50">Xóa</button>
                      </td>
                    </tr>
                  )
                })}
                {shown.length === 0 && <tr><td colSpan={11} className="px-3 py-8 text-center text-gray-500">Không có thiết bị phù hợp</td></tr>}
              </tbody>
            </table>
            </div>
            {pages > 1 && (
              <div className="px-4 sm:px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-gray-500">{(pageNo - 1) * PAGE + 1}–{Math.min(pageNo * PAGE, shown.length)} / {shown.length} thiết bị</span>
                <div className="flex gap-1">
                  <button disabled={pageNo === 1} onClick={() => setPageNo(pageNo - 1)} className="px-3 py-1 rounded-lg bg-gray-100 disabled:opacity-40">‹ Trước</button>
                  <span className="px-3 py-1">Trang {pageNo}/{pages}</span>
                  <button disabled={pageNo === pages} onClick={() => setPageNo(pageNo + 1)} className="px-3 py-1 rounded-lg bg-gray-100 disabled:opacity-40">Sau ›</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {historyId && <EquipmentHistoryDialog id={historyId} onClose={() => setHistoryId(null)} />}
      {editing && <EquipmentForm initial={editing} subjects={subjects} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </div>
  )
}

// NHẬP KHO (MUA MỚI)
type PurchaseRow = { equipmentId: string; eqQuery?: string; quantity: number; unitPrice: number; lotCode: string; expiry: string; proposalItemIndex?: number; proposalName?: string; proposalSubjectId?: string; lockedEquipment?: boolean }
const blankPurchaseRow = (): PurchaseRow => ({ equipmentId: "", eqQuery: "", quantity: 1, unitPrice: 0, lotCode: "", expiry: "" })
export function PurchasesTab({ subjects, proposal, onClearProposal, focusPurchaseId, onClearFocus }: { subjects: Subject[]; proposal?: Proposal | null; onClearProposal?: () => void; focusPurchaseId?: string | null; onClearFocus?: () => void }) {
  const [inventory, setInventory] = useState<Equipment[]>([])
  const [list, setList] = useState<Purchase[] | null>(null)
  const [subTab, setSubTab] = useState<"create" | "history">("create")
  const [date, setDate] = useState(todayIso())
  const [supplier, setSupplier] = useState("")
  const [note, setNote] = useState("")
  const [rows, setRows] = useState<PurchaseRow[]>([blankPurchaseRow()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [ok, setOk] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => {
    fetchInventory().then(setInventory).catch(() => {})
    fetchPurchases().then(setList).catch((e) => setError(e.message))
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!proposal) return
    setSubTab("create")
    setRows(proposal.items.map((it, idx) => ({
      equipmentId: it.equipmentId || "",
      eqQuery: "",
      quantity: it.quantity,
      unitPrice: it.estPrice || 0,
      lotCode: "",
      expiry: "",
      proposalItemIndex: idx,
      proposalName: it.name,
      proposalSubjectId: it.subjectId,
      lockedEquipment: Boolean(it.equipmentId),
    })))
    setNote(proposal.purchaseNote || `Theo đề xuất: ${proposal.purpose || proposal.id}`)
    setError(""); setOk("")
  }, [proposal])
  useEffect(() => {
    if (!focusPurchaseId) return
    setOpen(focusPurchaseId)
    setSubTab("history")
    onClearFocus?.()
  }, [focusPurchaseId, onClearFocus])

  const isLotKind = (equipmentId: string) => {
    const kind = inventory.find((x) => x.id === equipmentId)?.kind
    return kind === "Hóa chất" || kind === "Vật tư tiêu hao"
  }
  const total = rows.reduce((s, r) => s + r.quantity * r.unitPrice, 0)
  const setRow = (i: number, patch: Partial<PurchaseRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const clearProposalLink = () => {
    setRows([blankPurchaseRow()]); setSupplier(""); setNote(""); setError(""); setOk("")
    onClearProposal?.()
  }
  const save = async () => {
    setBusy(true); setError(""); setOk("")
    try {
      const targetRows = proposal ? rows : rows.filter((r) => r.equipmentId)
      const items = targetRows.map((r) => {
        const base = {
          equipmentId: r.equipmentId,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          ...(proposal && r.proposalItemIndex !== undefined ? { proposalItemIndex: r.proposalItemIndex } : {}),
        }
        if (!isLotKind(r.equipmentId)) return base
        const lotCode = r.lotCode.trim()
        const expiry = isoToVn(r.expiry)
        return { ...base, ...(lotCode ? { lotCode } : {}), ...(expiry ? { expiry } : {}) }
      })
      const p = await createPurchase({ date: isoToVn(date), supplier, note, ...(proposal ? { proposalId: proposal.id } : {}), items })
      setOk(`Đã nhập kho ${p.items.length} thiết bị, tổng ${money(p.total)}.`)
      setOpen(p.id)
      setRows([blankPurchaseRow()]); setSupplier(""); setNote("")
      if (proposal) onClearProposal?.()
      load()
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  const grandTotal = (list || []).reduce((s, p) => s + p.total, 0)
  const suppliers = Array.from(new Set((list || []).map((p) => (p.supplier || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, "vi"))
  const printAcceptance = (p: Purchase) => printHtml({
    title: "Biên bản nghiệm thu thiết bị dạy học",
    number: p.note || undefined,
    body: `<p>Hôm nay, ngày ${esc(p.date)}, tại Trường THCS Lê Độ, Ban giám hiệu, nhân viên thiết bị và đại diện đơn vị cung cấp tiến hành nghiệm thu thiết bị nhập kho.</p>
      <p><b>Đơn vị cung cấp:</b> ${esc(p.supplier || "Không ghi")}${p.note ? ` · <b>Chứng từ:</b> ${esc(p.note)}` : ""}</p>
      ${table(["STT", "Tên thiết bị", "Số lượng", "Đơn giá (đ)", "Thành tiền (đ)"], p.items.map((it, i) => [i + 1, [it.name || "", it.lotCode ? `Lô: ${it.lotCode}` : "", it.expiry ? `Hạn: ${it.expiry}` : ""].filter(Boolean).join(" · "), it.quantity || 0, (it.unitPrice || 0).toLocaleString("vi-VN"), (it.amount || 0).toLocaleString("vi-VN")]))}
      <p><b>Tổng giá trị nghiệm thu:</b> ${esc(money(p.total))}. Các thiết bị đúng chủng loại, số lượng và đạt yêu cầu đưa vào sử dụng.</p>`,
    signs: [["Đại diện nhà cung cấp", "(Ký, ghi rõ họ tên)"], ["Nhân viên thiết bị", "(Ký, ghi rõ họ tên)"], ["Ban giám hiệu", "(Ký, đóng dấu)"]],
  })

  return (
    <div className="bg-white rounded-lg border border-[#e5e2da] overflow-hidden">
      <div className="px-5 py-3 bg-[#faf9f5] border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Phân hệ nhập kho">
          <button type="button" role="tab" aria-selected={subTab === "create"} onClick={() => setSubTab("create")}
            className={`px-3.5 py-2 rounded-md text-sm font-medium ${subTab === "create" ? "bg-[#14264b] text-white" : "text-[#555b66] hover:bg-[#efede6] hover:text-[#181a1f]"}`}>
            Lập phiếu nhập
          </button>
          <button type="button" role="tab" aria-selected={subTab === "history"} onClick={() => setSubTab("history")}
            className={`px-3.5 py-2 rounded-md text-sm font-medium ${subTab === "history" ? "bg-[#14264b] text-white" : "text-[#555b66] hover:bg-[#efede6] hover:text-[#181a1f]"}`}>
            Lịch sử nhập kho <span className="ml-1 opacity-80 tabular-nums">({list?.length ?? 0})</span>
          </button>
        </div>
        <div className="text-sm text-gray-500">Tổng chi: <strong className="text-gray-800 tabular-nums">{money(grandTotal)}</strong></div>
      </div>

      {subTab === "create" ? (
        <div className="p-5 sm:p-6">
          <div className="mb-4">
            <h2 className="font-bold text-gray-900 mb-1">Lập phiếu nhập kho</h2>
            <p className="text-xs text-gray-500">Dùng khi mua mới hoặc được cấp thêm thiết bị. Số lượng được cộng vào mục “Tốt”, đơn giá của thiết bị được cập nhật.</p>
          </div>
          {proposal && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3.5 py-2.5 text-xs mb-4 space-y-1">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <strong>Lập từ đề xuất:</strong> {proposal.userName}{proposal.purpose ? ` – ${proposal.purpose}` : ""}
                </div>
                <button type="button" onClick={clearProposalLink} className="shrink-0 font-semibold underline hover:text-amber-700">Hủy liên kết</button>
              </div>
              <p>Lưu ý: Nếu đề xuất cũ đã được ghi tăng thủ công trước đây, hãy đối chiếu ở tab Lịch sử nhập kho để tránh nhập trùng.</p>
            </div>
          )}
          <ErrorBox msg={error} />
          {ok && (
            <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-4 flex flex-wrap items-center justify-between gap-2">
              <span>{ok}</span>
              <button type="button" onClick={() => setSubTab("history")} className="font-semibold underline hover:text-green-900">Xem lịch sử nhập kho →</button>
            </div>
          )}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
            <div><label className={label} htmlFor="p-date">Ngày nhập *</label><input id="p-date" type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div><label className={label} htmlFor="p-sup">Nhà cung cấp</label><input id="p-sup" list="sup-list" className={field} value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Chọn hoặc nhập tên nhà cung cấp" /><datalist id="sup-list">{suppliers.map((s) => <option key={s} value={s} />)}</datalist></div>
            <div className="sm:col-span-2 lg:col-span-1"><label className={label} htmlFor="p-note">Ghi chú / số chứng từ</label><input id="p-note" className={field} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>

          <div className="space-y-3 mb-3">
            {rows.map((r, i) => {
              const selectedEq = inventory.find((x) => x.id === r.equipmentId)
              const showLot = selectedEq?.kind === "Hóa chất" || selectedEq?.kind === "Vật tư tiêu hao"
              const locked = Boolean(proposal && r.lockedEquipment)
              const selectableSubjects = proposal && !r.lockedEquipment && r.proposalSubjectId ? subjects.filter((s) => s.id === r.proposalSubjectId) : subjects
              const qNorm = fold((r.eqQuery || "").trim())
              const matchedGroups = selectableSubjects
                .map((s) => ({
                  subject: s,
                  items: inventory.filter((e) =>
                    e.subjectId === s.id &&
                    (!qNorm || e.id === r.equipmentId || fold([e.name, e.id, e.topic || "", ...(e.keywords || [])].join(" ")).includes(qNorm))
                  ),
                }))
                .filter((g) => g.items.length > 0)
              return (
                <div key={i} className="border border-gray-200 rounded-lg p-3.5 bg-[#faf9f5]/40">
                  {proposal && !r.lockedEquipment && r.proposalName && (
                    <p className="text-xs text-gray-600 mb-2">Đề xuất: <strong>{r.proposalName}</strong></p>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    {!locked && (
                      <div className="md:col-span-4">
                        <label className={label} htmlFor={`p-eq-filter-${i}`}>Tìm thiết bị (không dấu)</label>
                        <input
                          id={`p-eq-filter-${i}`}
                          type="search"
                          className={field}
                          value={r.eqQuery || ""}
                          onChange={(e) => setRow(i, { eqQuery: e.target.value })}
                          placeholder="Gõ tên, mã thiết bị…"
                        />
                      </div>
                    )}
                    <div className={locked ? "md:col-span-7" : "md:col-span-4"}>
                      <label className={label} htmlFor={`p-eq-${i}`}>Thiết bị *</label>
                      <select
                        id={`p-eq-${i}`}
                        aria-label="Thiết bị"
                        className={field}
                        value={r.equipmentId}
                        disabled={locked}
                        onChange={(e) => {
                          const nextEq = inventory.find((x) => x.id === e.target.value)
                          const nextIsLot = nextEq?.kind === "Hóa chất" || nextEq?.kind === "Vật tư tiêu hao"
                          setRow(i, { equipmentId: e.target.value, unitPrice: proposal ? r.unitPrice : (nextEq?.unitPrice || 0), ...(e.target.value === r.equipmentId && nextIsLot ? {} : { lotCode: "", expiry: "" }) })
                        }}
                      >
                        <option value="">Chọn thiết bị…</option>
                        {matchedGroups.map((g) => (
                          <optgroup key={g.subject.id} label={g.subject.name}>
                            {g.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                          </optgroup>
                        ))}
                        {qNorm && matchedGroups.length === 0 && (
                          <option value="" disabled>Không có thiết bị khớp “{r.eqQuery}”</option>
                        )}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className={label}>Số lượng</label>
                      <input type="number" min={1} disabled={Boolean(proposal)} className={field} value={r.quantity} onChange={(e) => setRow(i, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
                    </div>
                    <div className={locked ? "md:col-span-3 flex gap-2 items-end" : "md:col-span-2 flex gap-2 items-end"}>
                      <div className="flex-1 min-w-0">
                        <label className={label}>Đơn giá (đ)</label>
                        <input type="number" min={0} className={field} value={r.unitPrice} onChange={(e) => setRow(i, { unitPrice: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                      </div>
                      {!proposal && rows.length > 1 && <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="px-2.5 py-3 text-gray-500 hover:text-red-600" aria-label="Xóa dòng">✕</button>}
                    </div>
                  </div>
                  {showLot && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 bg-amber-50/60 rounded-md p-3 border border-amber-100">
                      <div>
                        <label className={label} htmlFor={`p-lot-${i}`}>Mã lô (tùy chọn)</label>
                        <input id={`p-lot-${i}`} className={field} value={r.lotCode} onChange={(e) => setRow(i, { lotCode: e.target.value })} placeholder="LO-… (để trống tự sinh nếu có hạn)" />
                      </div>
                      <div>
                        <label className={label} htmlFor={`p-exp-${i}`}>Hạn sử dụng (tùy chọn)</label>
                        <input id={`p-exp-${i}`} type="date" className={field} value={r.expiry} onChange={(e) => setRow(i, { expiry: e.target.value })} />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {!proposal && <button type="button" onClick={() => setRows([...rows, blankPurchaseRow()])} className="text-sm font-semibold text-[#14264b] hover:underline mb-4">+ Thêm dòng</button>}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-gray-100">
            <div className="text-sm">Tổng tiền phiếu: <strong className="text-base text-[#14264b] tabular-nums">{money(total)}</strong></div>
            <button onClick={save} disabled={busy || (proposal ? !rows.every((r) => r.equipmentId) : !rows.some((r) => r.equipmentId))} className={btnPrimary}>{busy ? "Đang lưu…" : "Lưu phiếu nhập"}</button>
          </div>
        </div>
      ) : (
        <div>
          {list === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : list.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Chưa có phiếu nhập kho nào</p> : (
            <ul className="divide-y divide-gray-100">
              {list.map((p) => (
                <li key={p.id} className="px-5 py-3.5">
                  <button onClick={() => setOpen(open === p.id ? null : p.id)} className="w-full text-left flex flex-wrap items-center justify-between gap-2" aria-expanded={open === p.id}>
                    <span><strong className="text-gray-900">{p.date}</strong> · {p.supplier || "Không ghi nhà cung cấp"} {p.proposalId && <span className="inline-block ml-1 px-1.5 py-0.5 text-[11px] font-medium rounded bg-emerald-50 text-emerald-700 border border-emerald-200">Từ đề xuất</span>} <span className="text-gray-500 text-xs">({p.items.length} thiết bị, người lập: {p.createdBy})</span></span>
                    <span className="font-semibold text-[#14264b] tabular-nums">{money(p.total)}</span>
                  </button>
                  {open === p.id && (
                    <table className="w-full text-sm mt-2 bg-gray-50 rounded-lg">
                      <tbody>{p.items.map((it, i) => (
                        <tr key={i}>
                          <td className="px-3 py-1.5">
                            <div>{it.name}</div>
                            {(it.lotCode || it.expiry) && (
                              <div className="text-xs text-gray-500">
                                {[it.lotCode ? `Lô: ${it.lotCode}` : "", it.expiry ? `Hạn: ${it.expiry}` : ""].filter(Boolean).join(" · ")}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{it.quantity} × {money(it.unitPrice)}</td>
                          <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{money(it.amount || 0)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  )}
                  {open === p.id && p.note && <p className="text-xs text-gray-500 mt-1.5">Ghi chú: {p.note}</p>}
                  {open === p.id && <div className="mt-2 flex justify-end"><button onClick={() => printAcceptance(p)} className={btnGhost}>In biên bản nghiệm thu</button></div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

// ĐIỂM THI ĐUA
const KIND_LABEL: Record<string, string> = { late: "Trả trễ", damage: "Làm hỏng", loss: "Làm mất", manual: "Điều chỉnh" }

function History({ items }: { items: PenaltyEntry[] }) {
  if (!items.length) return <p className="text-sm text-gray-500">Chưa có lần trừ/cộng điểm nào trong năm học.</p>
  return (
    <ul className="divide-y divide-gray-100 text-sm">
      {items.map((p) => (
        <li key={p.id} className="py-2 flex items-start justify-between gap-3">
          <div><span className="text-xs font-semibold text-gray-500 mr-2">{KIND_LABEL[p.kind]}</span>{p.reason}
            <div className="text-xs text-gray-500">{fmtTime(p.createdAt)}{p.compensation ? ` · bồi thường ${money(p.compensation)}` : ""}{p.createdBy ? ` · ${p.createdBy}` : ""}</div>
          </div>
          <span className={`font-bold whitespace-nowrap ${p.points < 0 ? "text-rose-600" : p.points > 0 ? "text-green-600" : "text-gray-500"}`}>{p.points > 0 ? "+" : ""}{p.points}</span>
        </li>
      ))}
    </ul>
  )
}

/** Quy chế điểm thi đua – chỉ hiển thị ở mục Thông tin thêm */
export function PointsRulesText() {
  const [rules, setRules] = useState<PointRules | null>(null)
  useEffect(() => { fetchMyPoints().then((d) => setRules(d.rules)).catch(() => {}) }, [])
  return rules ? <RulesBox rules={rules} /> : <p className="text-sm text-gray-500">Đăng nhập để xem quy chế điểm thi đua.</p>
}
function RulesBox({ rules }: { rules: PointRules }) {
  return (
    <div className="space-y-1">
      <div>Đầu năm học mỗi giáo viên có {rules.startPoints} điểm. Dưới {rules.lockBelow} điểm tạm khóa quyền đăng ký mượn.</div>
      <div>Trả trễ: lần đầu nhắc nhở; từ lần 2 trừ {rules.latePerDay} điểm/ngày, tối đa {rules.lateMaxPerRecord} điểm/phiếu.</div>
      <div>Làm hỏng: trừ {rules.damagePerUnit} điểm/thiết bị. Làm mất: trừ {rules.lossPerUnit} điểm/thiết bị. Kèm bồi thường theo đơn giá.</div>
    </div>
  )
}

export function PointsTab() {
  const [data, setData] = useState<{ teachers: TeacherScore[]; rules: PointRules; schoolYear: string } | null>(null)
  const [error, setError] = useState("")
  const [detail, setDetail] = useState<{ t: TeacherScore; history: PenaltyEntry[] } | null>(null)
  const [adjust, setAdjust] = useState<TeacherScore | null>(null)
  const [canDecide, setCanDecide] = useState(false)
  useEffect(() => { fetchCapabilities().then((c) => setCanDecide(c.canDecide)).catch(() => {}) }, [])
  const [pts, setPts] = useState(-5)
  const [reason, setReason] = useState("")
  const [filter, setFilter] = useState<"all" | "violations" | "locked">("all")
  const load = useCallback(() => { fetchAllPoints().then(setData).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])

  const [pDlg, setPDlg] = useState<ConfirmDialogState | null>(null)
  const openDetail = async (t: TeacherScore) => {
    try { const r = await fetchTeacherPoints(t.userId); setDetail({ t, history: r.history }) } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }
  const unlock = (t: TeacherScore) => {
    setPDlg({
      title: `Mở khóa quyền mượn cho ${t.teacherName}?`,
      message: `Điểm sẽ được đưa về ${data?.rules.lockBelow}.`,
      onConfirm: async () => { await unlockTeacher({ userId: t.userId, teacherName: t.teacherName }); load() },
    })
  }
  const saveAdjust = async () => {
    if (!adjust) return
    try { await adjustPoints({ userId: adjust.userId, teacherName: adjust.teacherName, points: pts, reason }); setAdjust(null); setReason(""); load() }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }

  if (!data) return <div className="text-sm text-gray-500">{error || "Đang tải…"}</div>
  const shown = data.teachers.filter((t) =>
    filter === "locked" ? t.locked : filter === "violations" ? (t.late > 0 || t.damaged > 0 || t.lost > 0 || t.score < data.rules.startPoints) : true
  )
  const doExport = () => exportExcel(`Thi-dua-thiet-bi_${data.schoolYear}.xlsx`, [{
    name: "Thi đua",
    rows: shown.map((t) => ({
      "Giáo viên": t.teacherName,
      "Số phiếu": t.records,
      "Trễ hạn": t.late,
      "Hỏng": t.damaged,
      "Mất": t.lost,
      "Điểm": t.score,
      "Trạng thái": t.locked ? "Tạm khóa" : "Bình thường",
    })),
  }])
  return (
    <div className="space-y-6">
      <ConfirmDialog state={pDlg} onClose={() => setPDlg(null)} />
      <ErrorBox msg={error} />
      <div className="bg-white rounded-lg shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-gray-900">Điểm thi đua năm học {data.schoolYear}</h2>
            <span className="text-xs text-gray-500">Hiển thị {shown.length}/{data.teachers.length} giáo viên</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {([["all", "Tất cả"], ["violations", "Có vi phạm"], ["locked", "Đang bị khóa"]] as const).map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${filter === k ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>{lbl}</button>
            ))}
            <button type="button" onClick={doExport} disabled={shown.length === 0} className={btnGhost}>Xuất Excel thi đua</button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-gray-50 border-b border-gray-100">{["Giáo viên", "Số phiếu", "Trễ hạn", "Hỏng", "Mất", "Điểm", ""].map((h) => <th key={h} className="px-4 py-3 text-left text-sm font-semibold text-gray-600 bg-[#faf9f5] whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-50">
              {shown.map((t) => (
                <tr key={t.userId} className={t.locked ? "bg-rose-50/50" : ""}>
                  <td className="px-3 py-2.5 font-medium text-gray-900">{t.teacherName}{t.locked && <span className="ml-2 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-xs font-bold">Tạm khóa</span>}</td>
                  <td className="px-3 py-2.5 text-gray-600">{t.records}</td>
                  <td className="px-3 py-2.5 text-gray-600">{t.late}</td>
                  <td className="px-3 py-2.5 text-gray-600">{t.damaged}</td>
                  <td className="px-3 py-2.5 text-gray-600">{t.lost}</td>
                  <td className={`px-3 py-2.5 font-bold ${t.score < data.rules.lockBelow ? "text-rose-600" : t.score < data.rules.startPoints ? "text-amber-600" : "text-green-700"}`}>{t.score}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <button onClick={() => openDetail(t)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700">Lịch sử</button>
                    {canDecide && <button onClick={() => { setAdjust(t); setPts(-5); setReason("") }} className="ml-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700">Điều chỉnh</button>}
                    {t.locked && canDecide && <button onClick={() => unlock(t)} className="ml-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-green-700 hover:bg-green-800 text-white">Mở khóa</button>}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-gray-500">Không có giáo viên phù hợp</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {detail && <Modal title={`Lịch sử điểm – ${detail.t.teacherName}`} onClose={() => setDetail(null)}><History items={detail.history} /></Modal>}
      {adjust && (
        <Modal title={`Điều chỉnh điểm – ${adjust.teacherName}`} onClose={() => setAdjust(null)}>
          <p className="text-sm text-gray-600 mb-3">Điểm hiện tại: <strong>{adjust.score}</strong>. Nhập số âm để trừ, số dương để cộng.</p>
          <div className="grid grid-cols-3 gap-3 mb-3">
            <div><label className={label} htmlFor="adj-pts">Số điểm</label><input id="adj-pts" type="number" min={-100} max={100} className={field} value={pts} onChange={(e) => setPts(Math.trunc(Number(e.target.value) || 0))} /></div>
            <div className="col-span-2"><label className={label} htmlFor="adj-r">Lý do *</label><input id="adj-r" className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="VD: Vi phạm nội quy phòng thiết bị" /></div>
          </div>
          <div className="flex justify-end gap-2"><button onClick={() => setAdjust(null)} className={btnGhost}>Hủy</button><button onClick={saveAdjust} disabled={!reason.trim() || !pts} className={btnPrimary}>Lưu</button></div>
        </Modal>
      )}
    </div>
  )
}

// Thẻ điểm của giáo viên trên trang “Phiếu của tôi”
export function MyPointsCard() {
  const [d, setD] = useState<{ score: number; locked: boolean; history: PenaltyEntry[]; rules: PointRules; schoolYear: string } | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { fetchMyPoints().then(setD).catch(() => {}) }, [])
  if (!d) return null
  return (
    <div className={`rounded-lg border p-4 sm:p-5 mb-4 ${d.locked ? "bg-rose-50 border-rose-200" : "bg-white border-gray-100"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-gray-500">Điểm thi đua năm học {d.schoolYear}</div>
          <div className={`text-3xl font-extrabold ${d.locked ? "text-rose-600" : d.score < d.rules.startPoints ? "text-amber-600" : "text-green-700"}`}>{d.score}<span className="text-base text-gray-500 font-semibold">/{d.rules.startPoints}</span></div>
        </div>
        <button onClick={() => setOpen(!open)} className="text-sm font-semibold text-[#14264b] hover:underline" aria-expanded={open}>{open ? "Ẩn chi tiết" : "Xem chi tiết và quy chế"}</button>
      </div>
      {d.locked && <p className="text-sm text-rose-700 mt-2">Tài khoản đang tạm khóa quyền đăng ký mượn do điểm dưới {d.rules.lockBelow}. Vui lòng liên hệ phòng thiết bị.</p>}
      {open && <div className="mt-4 space-y-3"><History items={d.history} /></div>}
    </div>
  )
}

/** Thư mục: Môn → Khối lớp → Chủ đề → Thiết bị (theo cách trình bày của danh mục tối thiểu) */
function TreeView({ items, subjects, onHistory, onEdit }: { items: Equipment[]; subjects: Subject[]; onHistory: (id: string) => void; onEdit: (e: Equipment) => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }))
  const groups = subjects.map((s) => {
    const list = items.filter((e) => e.subjectId === s.id)
    const grades = [6, 7, 8, 9].map((g) => ({ g, list: list.filter((e) => (e.grades || []).includes(g)) })).filter((x) => x.list.length)
    const noGrade = list.filter((e) => !(e.grades || []).length)
    return { s, list, grades, noGrade }
  }).filter((x) => x.list.length)
  const byTopic = (list: Equipment[]) => {
    const m = new Map<string, Equipment[]>()
    for (const e of list) { const k = e.topic || "Chưa ghi chủ đề"; m.set(k, [...(m.get(k) || []), e]) }
    return [...m.entries()].sort((a, b) => (a[0] === "Chưa ghi chủ đề" ? 1 : b[0] === "Chưa ghi chủ đề" ? -1 : a[0].localeCompare(b[0], "vi")))
  }
  const row = (e: Equipment) => (
    <li key={e.id} className="flex items-center gap-3 py-1.5 pl-2 text-sm">
      <span className="flex-1 min-w-0 truncate">{e.name}</span>
      <span className="text-xs text-green-700 whitespace-nowrap">tốt {e.qtyGood}</span>
      {(e.qtyBroken > 0 || e.qtyRepair > 0) && <span className="text-xs text-amber-700 whitespace-nowrap">hỏng/sửa {e.qtyBroken + e.qtyRepair}</span>}
      <span className="hidden md:inline text-xs text-gray-500 truncate max-w-[180px]">{e.location}</span>
      <button onClick={() => onHistory(e.id)} className="text-xs font-semibold text-[#14264b] hover:underline">Lịch sử</button>
      <button onClick={() => onEdit(e)} className="text-xs font-semibold text-gray-500 hover:underline">Sửa</button>
    </li>
  )
  const branch = (key: string, title: string, count: number, children: ReactNode, level: number) => (
    <li key={key}>
      <button onClick={() => toggle(key)} aria-expanded={!!open[key]} className={`w-full flex items-center gap-2 text-left py-1.5 ${level === 0 ? "font-semibold text-gray-900" : level === 1 ? "font-medium text-gray-800" : "text-gray-700"} hover:text-[#14264b]`}>
        <span className="w-4 text-gray-500" aria-hidden="true">{open[key] ? "▾" : "▸"}</span>{title}<span className="text-xs text-gray-500 font-normal">({count})</span>
      </button>
      {open[key] && <ul className="pl-6 border-l border-gray-100 ml-2">{children}</ul>}
    </li>
  )
  return (
    <ul className="p-5">
      {groups.map(({ s, list, grades, noGrade }) => branch(s.id, s.name, list.length, <>
        {grades.map(({ g, list: gl }) => branch(`${s.id}-${g}`, `Lớp ${g}`, gl.length, byTopic(gl).map(([t, tl]) => branch(`${s.id}-${g}-${t}`, t, tl.length, tl.map(row), 2)), 1))}
        {noGrade.length > 0 && branch(`${s.id}-none`, "Chưa ghi khối lớp", noGrade.length, noGrade.map(row), 1)}
      </>, 0))}
      {groups.length === 0 && <li className="text-sm text-gray-500">Không có thiết bị phù hợp</li>}
    </ul>
  )
}
