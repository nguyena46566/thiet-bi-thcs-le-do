import { useEffect, useRef, useState } from "react"
import { exportExcel } from "./Operations"

type RolloverPreview = {
  fromYear: string
  toYear: string
  alreadyDone: boolean
  promote: { readerId: string; name: string; oldClass: string; newClass: string }[]
  repeat: { readerId: string; name: string; oldClass: string; newClass: string }[]
  graduate: { readerId: string; name: string; oldClass: string }[]
  graduateWithLoans: { readerId: string; name: string; oldClass: string; openCodes: string[] }[]
  notFound: { row: number; name: string; oldClass: string; newClass: string }[]
  ambiguous: { row: number; name: string; oldClass: string; count: number }[]
  notInFile: { readerId: string; name: string; className: string }[]
  invalid: { row: number; name: string; oldClass: string; newClass: string; reason: string }[]
}

export function RolloverModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<{ name: string; oldClass: string; newClass: string }[]>([])
  const [pv, setPv] = useState<RolloverPreview | null>(null)
  const [backupAck, setBackupAck] = useState(false)
  const [confirmTxt, setConfirmTxt] = useState("")
  const [undoTxt, setUndoTxt] = useState("")
  const [applied, setApplied] = useState<{ id: string; counts: Record<string, number>; graduateWithLoans: RolloverPreview["graduateWithLoans"] } | null>(null)
  const [err, setErr] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    fetch("/api/library/readers/rollover/last").then((r) => r.ok ? r.json() : null).then((d) => { if (d && d.id) setApplied(d) }).catch(() => {})
  }, [])

  const handleFile = async (file: File) => {
    setErr(""); setPv(null); setApplied(null)
    try {
      const XLSX = await import("xlsx")
      const wb = XLSX.read(await file.arrayBuffer())
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" })
      const parsed = raw.map((r) => ({
        name: String(r["Họ tên"] ?? r["Họ và tên"] ?? "").trim(),
        oldClass: String(r["Lớp cũ"] ?? "").trim(),
        newClass: String(r["Lớp mới"] ?? "").trim(),
      }))
      setRows(parsed)
      setBusy(true)
      const res = await fetch("/api/library/readers/rollover/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: parsed }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || "Lỗi xem trước")
      setPv(d)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lỗi đọc tệp")
    } finally {
      setBusy(false)
    }
  }

  const apply = async () => {
    setErr(""); setBusy(true)
    try {
      const res = await fetch("/api/library/readers/rollover/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, confirm: confirmTxt.trim() }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || "Lỗi áp dụng")
      setApplied(d)
      onDone()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lỗi")
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    if (!applied) return
    setErr(""); setBusy(true)
    try {
      const res = await fetch(`/api/library/readers/rollover/${encodeURIComponent(applied.id)}/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: undoTxt.trim() }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || "Lỗi hoàn tác")
      setApplied(null); setPv(null); onDone(); onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lỗi")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Chuyển năm học cho bạn đọc</h2>
          <button onClick={onClose} className="text-sm text-gray-500 hover:text-gray-800">Đóng ✕</button>
        </div>
        {err && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-800 px-3 py-2 text-sm">{err}</div>}
        <div className="flex flex-wrap gap-2">
          <button onClick={() => exportExcel("Mau-chuyen-nam-hoc.xlsx", [{ name: "ChuyenNamHoc", rows: [{ "Họ tên": "Nguyễn Văn A", "Lớp cũ": "6A1", "Lớp mới": "7A1" }, { "Họ tên": "Trần Thị B", "Lớp cũ": "6A1", "Lớp mới": "6A1" }, { "Họ tên": "Lê Văn C", "Lớp cũ": "9A1", "Lớp mới": "Ra trường" }] }])} className="px-3 py-2 rounded-xl border border-gray-200 text-sm font-semibold hover:bg-gray-50">Tải file mẫu</button>
          <button onClick={() => fileRef.current?.click()} disabled={busy} className="px-3 py-2 rounded-xl bg-[#1a3670] text-white text-sm font-semibold">Chọn file Excel</button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = "" }} />
        </div>
        {pv && !applied && (
          <div className="space-y-3 text-sm">
            <div className="font-semibold">Năm học: {pv.fromYear} → {pv.toYear}{pv.alreadyDone && <span className="ml-2 text-red-600">(Đã chuyển rồi)</span>}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-emerald-50 p-2.5">Lên lớp: <strong>{pv.promote.length}</strong></div>
              <div className="rounded-xl bg-blue-50 p-2.5">Ở lại: <strong>{pv.repeat.length}</strong></div>
              <div className="rounded-xl bg-gray-100 p-2.5">Ra trường: <strong>{pv.graduate.length}</strong></div>
              <div className="rounded-xl bg-amber-50 p-2.5">Ra trường còn sách: <strong>{pv.graduateWithLoans.length}</strong></div>
              <div className="rounded-xl bg-gray-50 p-2.5">Không khớp: <strong>{pv.notFound.length}</strong></div>
              <div className="rounded-xl bg-rose-50 p-2.5">Trùng tên: <strong>{pv.ambiguous.length}</strong></div>
              <div className="rounded-xl bg-gray-50 p-2.5">Ngoài file: <strong>{pv.notInFile.length}</strong></div>
              <div className="rounded-xl bg-red-50 p-2.5">Lỗi: <strong>{pv.invalid.length}</strong></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={backupAck} onChange={(e) => setBackupAck(e.target.checked)} />Tôi đã tải bản sao lưu trước khi chuyển năm học</label>
            <div className="flex flex-wrap gap-2 items-center">
              <input className="border border-gray-200 rounded-xl px-3 py-2 text-sm" placeholder="Gõ CHUYEN-NAM-HOC" value={confirmTxt} onChange={(e) => setConfirmTxt(e.target.value)} />
              <button disabled={!backupAck || confirmTxt.trim() !== "CHUYEN-NAM-HOC" || pv.alreadyDone || pv.invalid.length > 0 || pv.ambiguous.length > 0 || busy} onClick={apply} className="px-4 py-2 rounded-xl bg-[#1a3670] text-white text-sm font-semibold disabled:opacity-40">Áp dụng</button>
            </div>
          </div>
        )}
        {applied && (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-900">Đã chuyển năm học thành công! Lên lớp: {applied.counts.promote}, ở lại: {applied.counts.repeat}, ra trường: {applied.counts.graduate}, chờ trả sách: {applied.counts.graduateWithLoans}.</div>
            {applied.graduateWithLoans.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <div className="font-semibold mb-1">Học sinh chờ trả sách ({applied.graduateWithLoans.length})</div>
                <ul className="text-xs space-y-1">{applied.graduateWithLoans.map((x) => <li key={x.readerId}>{x.name} ({x.oldClass}) – ĐKCB: {x.openCodes.join(", ")}</li>)}</ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2 items-center pt-2 border-t">
              <input className="border border-gray-200 rounded-xl px-3 py-2 text-sm" placeholder="Gõ HOAN-TAC" value={undoTxt} onChange={(e) => setUndoTxt(e.target.value)} />
              <button disabled={undoTxt.trim() !== "HOAN-TAC" || busy} onClick={undo} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold disabled:opacity-40">Hoàn tác lần chuyển này</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
