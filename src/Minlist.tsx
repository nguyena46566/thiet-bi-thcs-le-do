// Đối chiếu danh mục thiết bị dạy học tối thiểu (Thông tư 38/2021, sửa đổi bởi Thông tư 26/2023) với kho của trường
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { MoreHorizontal } from "lucide-react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { GenericStatusBadge } from "./StatusBadge"
import { EqImg } from "@/EqImage"
import { fetchMinlist, saveMinSettings, linkMinItem, deleteMinItem, importMinlist, reseedMinlist, fetchInventory, fold, setMinSiteState, bulkMinlist, autoLinkMinlist, type MinItem, type MinSettings, type Equipment, type MinlistImportDryRunResult } from "@/api"
import { printDoc } from "./Operations"
import { exportExcel, formulaCell, numCell, colLetter, readExcelTable, type ExcelValue } from "./excel"

const card = "ui-card min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm"
const field = "ui-field w-full min-w-0 border border-slate-300 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/30 focus:border-teal-700 bg-white disabled:bg-slate-50 disabled:text-slate-500"
const label = "block text-sm font-semibold text-slate-700 mb-1.5"
const btnPrimary = "ui-btn-primary inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const btnGhost = "ui-btn-secondary inline-flex items-center justify-center min-h-10 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const normText = (i: MinItem) => i.norm || `${String(i.normQty).padStart(2, "0")}${i.normPer === "trường" ? "" : "/" + i.normPer}`
const target = (i: MinItem) => [i.forTeacher && "GV", i.forStudent && "HS"].filter(Boolean).join(", ")

// Cột file mẫu (giống bảng trong Thông tư)
const COLS: [string, string][] = [["Môn", "mon"], ["STT", "stt"], ["Nhóm", "group"], ["Chủ đề dạy học", "topic"], ["Tên thiết bị", "name"], ["Mục đích sử dụng", "purpose"],
  ["Đối tượng sử dụng (GV/HS)", "target"], ["Đơn vị", "unit"], ["Số lượng (VD: 01/GV)", "norm"], ["Dùng cho lớp", "grades"], ["Ghi chú", "note"]]

export function MinlistTab({ subjects: siteSubjects }: { subjects: { id: string; name: string }[] }) {
  const [d, setD] = useState<{ subjects: string[]; amended?: string[]; settings: MinSettings; items: MinItem[] } | null>(null)
  const [mon, setMon] = useState("Toán")
  const [onlyAmended, setOnlyAmended] = useState(false)
  const [inv, setInv] = useState<Equipment[]>([])
  const [linking, setLinking] = useState<MinItem | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [st, setSt] = useState<MinSettings | null>(null)
  const [msg, setMsg] = useState("")
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const [error, setError] = useState("")
  const [importPreview, setImportPreview] = useState<{ fileName: string; rows: Record<string, unknown>[]; skippedSummary: number; replace: boolean; result: MinlistImportDryRunResult } | null>(null)
  const [importBusy, setImportBusy] = useState(false)
  const [importModalErr, setImportModalErr] = useState("")
  const [rowMenu, setRowMenu] = useState<{ item: MinItem; top: number; right: number; openUp: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!importPreview) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !importBusy) { setImportModalErr(""); setImportPreview(null) } }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [importPreview, importBusy])
  useEffect(() => {
    if (!showSettings) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (d) setSt(d.settings)
        setShowSettings(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [showSettings, d])
  useEffect(() => {
    if (!rowMenu) return
    const close = () => setRowMenu(null)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    window.addEventListener("keydown", onKey)
    window.addEventListener("scroll", close, true)
    window.addEventListener("resize", close)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("scroll", close, true)
      window.removeEventListener("resize", close)
    }
  }, [rowMenu])
  const load = useCallback(() => { fetchMinlist().then((x) => { setD(x); setSt(x.settings) }).catch((e) => setError(e.message)); fetchInventory().then(setInv).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])

  const summary = useMemo(() => {
    const out: Record<string, { total: number; ok: number; short: number; none: number; unlinked: number }> = {}
    for (const i of d?.items || []) {
      const s = (out[i.mon] ||= { total: 0, ok: 0, short: 0, none: 0, unlinked: 0 })
      if (i.status === "Không áp dụng") continue // nhà trường không dạy: không tính vào mức đáp ứng
      s.total++
      if (i.status === "Đủ") s.ok++; else if (i.status === "Thiếu") s.short++; else if (i.status === "Chưa có") s.none++; else s.unlinked++
    }
    return out
  }, [d])
  if (!d || !st) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const items = d.items.filter((i) => i.mon === mon && (!onlyAmended || i.amendedBy))
  const amendedCount = d.items.filter((i) => i.amendedBy).length
  const all = d.items.filter((i) => i.status !== "Không áp dụng").length, ok = d.items.filter((i) => i.status === "Đủ").length

  // Rà soát nhanh: đánh dấu hàng loạt các dòng chưa xử lý của môn đang chọn
  const bulk = (action: "none" | "na") => {
    const n = d.items.filter((i) => i.mon === mon && !i.siteState && !i.linkedEquipmentIds.length).length
    if (!n) { setError("Môn này không còn dòng nào chưa xử lý"); return }
    setDlg({
      title: action === "none" ? "Đánh dấu trường chưa có?" : "Đánh dấu không áp dụng?",
      message: action === "none" ? `Ghi ${n} dòng chưa liên kết của ${mon} là “trường chưa có”? (Bạn vẫn đổi lại từng dòng được.)` : `Ghi ${n} dòng chưa liên kết của ${mon} là “không áp dụng” (nhà trường không dạy)? Các dòng này sẽ không tính vào mức đáp ứng.`,
      onConfirm: async () => { setError(""); const r = await bulkMinlist(mon, action); setMsg(`Đã ghi ${r.updated} dòng.`); load() },
    })
  }
  const autoLink = async () => {
    setError("")
    try {
      const r = await autoLinkMinlist(mon, false)
      if (!r.count) { setMsg("Không tìm thấy thiết bị nào khớp tên với các dòng chưa liên kết của môn này."); return }
      const sample = r.suggestions.slice(0, 8).map((x) => `• ${x.stt}: ${x.item.slice(0, 45)} ⇄ ${x.equipment.slice(0, 40)} (${x.match}%)`).join("\n")
      setDlg({
        title: `Tìm được ${r.count} dòng có thể ghép`,
        message: `${sample}${r.count > 8 ? "\n…" : ""}\n\nLiên kết tất cả?`,
        confirmText: "Liên kết tất cả",
        onConfirm: async () => { const a = await autoLinkMinlist(mon, true); setMsg(`Đã liên kết ${a.count} dòng.`); load() },
      })
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }
  const downloadTemplate = () => exportExcel("Mau-nhap-danh-muc-toi-thieu-TT38.xlsx", [{ name: "Danh mục", rows: [
    Object.fromEntries(COLS.map(([h, k]) => [h, ({ mon: "Khoa học tự nhiên", stt: "1", group: "I. Tranh ảnh", topic: "Chủ đề …", name: "Tên thiết bị theo Thông tư", purpose: "…", target: "GV, HS", unit: "Bộ", norm: "08/GV", grades: "6", note: "" } as Record<string, string>)[k]])),
  ] }])
  const runMinlistDryRun = async (fileName: string, rows: Record<string, unknown>[], skippedSummary: number, replace: boolean) => {
    setImportBusy(true); setError(""); setImportModalErr("")
    try {
      const result = await importMinlist(rows, replace, true)
      setImportPreview({ fileName, rows, skippedSummary, replace, result })
    } catch (e) {
      const m = e instanceof Error ? e.message : "Lỗi kiểm tra file TT38"
      if (importPreview) setImportModalErr(m)
      else setError(m)
    } finally {
      setImportBusy(false)
    }
  }

  const onFile = async (f: File) => {
    setError(""); setMsg(""); setImportModalErr("")
    try {
      const parsed = await readExcelTable(f, {
        preferredSheets: ["Chi tiết", "Danh mục"],
        requiredHeaders: [["Tên thiết bị"], ["Môn"]],
        headerAliases: {
          mon: ["Môn"],
          stt: ["STT"],
          group: ["Nhóm"],
          topic: ["Chủ đề dạy học", "Chủ đề"],
          name: ["Tên thiết bị"],
          purpose: ["Mục đích sử dụng"],
          target: ["Đối tượng sử dụng (GV/HS)", "Đối tượng"],
          unit: ["Đơn vị", "ĐVT"],
          norm: ["Số lượng (VD: 01/GV)", "Định mức", "Số lượng"],
          grades: ["Dùng cho lớp", "Lớp", "Khối"],
          note: ["Ghi chú"],
        },
      })
      const rows = parsed.rows.map((r) => ({ _row: r._row, ...r.data }))
      if (!rows.length) { setError("Không đọc được dòng dữ liệu nào từ file Excel."); return }
      if (rows.length > 2000) { setError(`File vượt quá giới hạn 2.000 dòng (${rows.length} dòng). Hãy chia nhỏ tệp.`); return }
      await runMinlistDryRun(f.name, rows, parsed.skippedSummary, false)
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi đọc file") }
  }

  const commitMinlistImport = async () => {
    if (!importPreview || importBusy || !importPreview.result.canCommit) return
    setImportBusy(true); setImportModalErr("")
    try {
      const r = await importMinlist(importPreview.rows, importPreview.replace, false)
      const totalSkipped = importPreview.skippedSummary + r.skippedSummary
      setImportPreview(null)
      setMsg(`Đã nhập ${r.imported} dòng TT38${totalSkipped ? ` (bỏ qua ${totalSkipped} dòng tổng kết)` : ""}.`)
      load()
    } catch (e) { setImportModalErr(e instanceof Error ? e.message : "Lỗi nhập danh mục TT38") }
    finally { setImportBusy(false) }
  }

  const exportReport = () => {
    const activeSubjects = d.subjects.filter((m) => summary[m] && summary[m].total > 0)
    const sumSheetRows: Record<string, ExcelValue>[] = activeSubjects.map((m, idx) => {
      const r = idx + 2
      const s = summary[m]
      return {
        "Môn": m,
        "Số dòng danh mục": numCell(s.total, "#,##0"),
        "Đủ": numCell(s.ok, "#,##0"),
        "Thiếu": numCell(s.short, "#,##0"),
        "Chưa có": numCell(s.none, "#,##0"),
        "Chưa liên kết / khai báo": numCell(s.unlinked, "#,##0"),
        "Tỉ lệ đủ (%)": formulaCell(`IFERROR(${colLetter(2)}${r}/${colLetter(1)}${r},0)`, s.total ? s.ok / s.total : 0, "0%"),
      }
    })
    if (activeSubjects.length > 0) {
      const n = activeSubjects.length + 1
      const totRow = n + 1
      const totTotal = activeSubjects.reduce((a, m) => a + summary[m].total, 0)
      const totOk = activeSubjects.reduce((a, m) => a + summary[m].ok, 0)
      const totShort = activeSubjects.reduce((a, m) => a + summary[m].short, 0)
      const totNone = activeSubjects.reduce((a, m) => a + summary[m].none, 0)
      const totUnlinked = activeSubjects.reduce((a, m) => a + summary[m].unlinked, 0)
      sumSheetRows.push({
        "Môn": "Tổng cộng",
        "Số dòng danh mục": formulaCell(`SUM(${colLetter(1)}2:${colLetter(1)}${n})`, totTotal, "#,##0"),
        "Đủ": formulaCell(`SUM(${colLetter(2)}2:${colLetter(2)}${n})`, totOk, "#,##0"),
        "Thiếu": formulaCell(`SUM(${colLetter(3)}2:${colLetter(3)}${n})`, totShort, "#,##0"),
        "Chưa có": formulaCell(`SUM(${colLetter(4)}2:${colLetter(4)}${n})`, totNone, "#,##0"),
        "Chưa liên kết / khai báo": formulaCell(`SUM(${colLetter(5)}2:${colLetter(5)}${n})`, totUnlinked, "#,##0"),
        "Tỉ lệ đủ (%)": formulaCell(`IFERROR(${colLetter(2)}${totRow}/${colLetter(1)}${totRow},0)`, totTotal ? totOk / totTotal : 0, "0%"),
      })
    }

    const detailCols = [
      "Môn", "STT", "Nhóm", "Chủ đề dạy học", "Tên thiết bị", "Mục đích sử dụng",
      "Đối tượng sử dụng (GV/HS)", "Đơn vị", "Số lượng (VD: 01/GV)", "Dùng cho lớp",
      "Cần có", "Đang có (tốt)", "Còn thiếu", "Trạng thái", "Thiết bị liên kết", "Ghi chú",
    ]
    const reqCol = colLetter(10) // K: Cần có
    const haveCol = colLetter(11) // L: Đang có (tốt)
    const missCol = colLetter(12) // M: Còn thiếu
    const statusCol = colLetter(13) // N: Trạng thái
    let totRequired = 0, totHave = 0, totMissing = 0
    const detailRows: Record<string, ExcelValue>[] = d.items.map((i, idx) => {
      const r = idx + 2
      const missingVal = i.status === "Không áp dụng" ? 0 : Math.max(0, i.required - i.have)
      totRequired += i.required
      totHave += i.have
      totMissing += missingVal
      return {
        "Môn": i.mon,
        "STT": i.stt,
        "Nhóm": i.group || "",
        "Chủ đề dạy học": i.topic || "",
        "Tên thiết bị": i.name,
        "Mục đích sử dụng": i.purpose || "",
        "Đối tượng sử dụng (GV/HS)": target(i),
        "Đơn vị": i.unit || "",
        "Số lượng (VD: 01/GV)": normText(i),
        "Dùng cho lớp": (i.grades || []).join(", "),
        "Cần có": numCell(i.required, "#,##0.##"),
        "Đang có (tốt)": numCell(i.have, "#,##0.##"),
        "Còn thiếu": formulaCell(`IF(${statusCol}${r}="Không áp dụng",0,MAX(0,${reqCol}${r}-${haveCol}${r}))`, missingVal, "#,##0.##"),
        "Trạng thái": i.status,
        "Thiết bị liên kết": i.linkedEquipmentIds.map((id) => inv.find((e) => e.id === id)?.name || id).join("; "),
        "Ghi chú": i.note || "",
      }
    })
    if (d.items.length > 0) {
      const n = d.items.length + 1
      detailRows.push({
        "Môn": "Tổng cộng",
        "STT": "",
        "Nhóm": "",
        "Chủ đề dạy học": "",
        "Tên thiết bị": "",
        "Mục đích sử dụng": "",
        "Đối tượng sử dụng (GV/HS)": "",
        "Đơn vị": "",
        "Số lượng (VD: 01/GV)": "",
        "Dùng cho lớp": "",
        "Cần có": formulaCell(`SUM(${reqCol}2:${reqCol}${n})`, totRequired, "#,##0.##"),
        "Đang có (tốt)": formulaCell(`SUM(${haveCol}2:${haveCol}${n})`, totHave, "#,##0.##"),
        "Còn thiếu": formulaCell(`SUM(${missCol}2:${missCol}${n})`, totMissing, "#,##0.##"),
        "Trạng thái": "",
        "Thiết bị liên kết": "",
        "Ghi chú": "",
      })
    }

    exportExcel("Muc-dap-ung-danh-muc-toi-thieu.xlsx", [
      { name: "Tổng hợp theo môn", rows: sumSheetRows },
      { name: "Chi tiết", rows: detailRows, columns: detailCols },
    ])
  }
  const printBook = () => printDoc(`SỔ PHÂN ĐỊNH THIẾT BỊ DẠY HỌC TỐI THIỂU – MÔN ${mon.toUpperCase()}`, `Theo Thông tư 38/2021/TT-BGDĐT (sửa đổi bởi Thông tư 26/2023/TT-BGDĐT) · năm học ${new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1}–${new Date().getMonth() >= 8 ? new Date().getFullYear() + 1 : new Date().getFullYear()}`,
    ["STT", "Chủ đề / bài dạy", "Tên thiết bị", "Đối tượng", "ĐVT", "Định mức", "Cần có", "Hiện có", "Ghi chú"],
    items.map((i) => [i.stt, i.topic, i.name, target(i), i.unit, normText(i), i.required, i.have, [i.grades.length ? `Lớp ${i.grades.join(", ")}` : "", i.note].filter(Boolean).join(". ")]), true, { cover: true })

  return (
    <div className="space-y-6">
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">{error}</div>}
      {msg && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm">{msg}</div>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white border border-[#e5e2da] rounded-md px-4 py-3"><div className="text-2xl font-bold">{all ? Math.round((ok / all) * 100) : 0}%</div><div className="text-xs text-gray-500">Dòng danh mục đã đủ ({ok}/{all})</div></div>
        <div className="bg-amber-50 border border-amber-200 rounded-md px-4 py-3 text-amber-800"><div className="text-2xl font-bold">{d.items.filter((i) => i.status === "Thiếu").length}</div><div className="text-xs">Đang thiếu</div></div>
        <div className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-red-800"><div className="text-2xl font-bold">{d.items.filter((i) => i.status === "Chưa có").length}</div><div className="text-xs">Chưa có</div></div>
        <div className="bg-gray-50 border border-[#e5e2da] rounded-md px-4 py-3 text-gray-700"><div className="text-2xl font-bold">{d.items.filter((i) => i.status === "Chưa liên kết" || i.status === "Chưa khai báo số GV").length}</div><div className="text-xs">Chưa liên kết / khai báo</div></div>
      </div>

      <div className={`${card} p-4 flex flex-wrap gap-2 items-center`}>
        <button onClick={() => { setSt(d.settings); setShowSettings(true) }} className={btnGhost}>Khai báo số giáo viên, số lớp</button>
        <button onClick={downloadTemplate} className={btnGhost}>Tải file mẫu Excel</button>
        <button onClick={() => fileRef.current?.click()} className={btnGhost}>Nhập từ Excel</button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = "" }} />
        <label className="flex items-center gap-1.5 text-sm ml-2"><input type="checkbox" checked={onlyAmended} onChange={(e) => setOnlyAmended(e.target.checked)} />Chỉ mục đã sửa đổi ({amendedCount})</label>
        <button onClick={exportReport} className={`${btnPrimary} ml-auto`}>Xuất báo cáo mức đáp ứng</button>
      </div>

      {showSettings && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) { setSt(d.settings); setShowSettings(false) } }}>
          <div role="dialog" aria-modal="true" aria-label="Khai báo số giáo viên, số lớp" className="bg-white rounded-lg shadow-2xl w-full max-w-3xl my-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-gray-100">
              <div>
                <h2 className="font-bold text-gray-900">Khai báo số giáo viên, số lớp</h2>
                <p className="text-xs text-gray-500 mt-0.5">Cơ sở tính số lượng cần có theo Thông tư 38/2021.</p>
              </div>
              <button type="button" onClick={() => { setSt(d.settings); setShowSettings(false) }} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Đóng">✕</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-xs text-gray-600 bg-[#faf9f5] border border-[#e5e2da] rounded-lg px-3.5 py-2.5">
                Định mức “/GV” nhân với số giáo viên trực tiếp dạy môn; “/HS” (hoặc “/6HS”, “/2 HS”) tính theo số học sinh mỗi phòng (tối đa 45 HS); “/lớp”, “/05 lớp” tính theo số lớp; số không ghi đơn vị ở KHTN, Công nghệ, Tin học, Mĩ thuật nhân với số phòng bộ môn.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {d.subjects.map((m) => (
                  <div key={m} className="flex items-center justify-between gap-2 border border-gray-100 rounded-lg px-3 py-2 bg-gray-50/50">
                    <span className="text-xs font-semibold text-gray-700 truncate" title={m}>{m}</span>
                    <div className="flex gap-1.5 shrink-0">
                      <input type="number" min={0} aria-label={`Số giáo viên ${m}`} className="w-20 border border-[#e5e2da] rounded-md px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50" value={st.teachers[m] ?? ""} placeholder="Số GV" onChange={(e) => setSt({ ...st, teachers: { ...st.teachers, [m]: Number(e.target.value) } })} />
                      <input type="number" min={1} aria-label={`Số phòng bộ môn ${m}`} className="w-20 border border-[#e5e2da] rounded-md px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50" value={st.rooms?.[m] ?? ""} placeholder="Phòng" onChange={(e) => setSt({ ...st, rooms: { ...(st.rooms || {}), [m]: Number(e.target.value) } })} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
                {[6, 7, 8, 9].map((g) => (
                  <div key={g}>
                    <label className={label}>Số lớp khối {g}</label>
                    <input type="number" min={0} className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50" value={st.classes[g] ?? 0} onChange={(e) => setSt({ ...st, classes: { ...st.classes, [g]: Number(e.target.value) } })} />
                  </div>
                ))}
                <div>
                  <label className={label}>HS / phòng</label>
                  <input type="number" min={1} max={45} className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50" value={st.hsPerRoom} onChange={(e) => setSt({ ...st, hsPerRoom: Number(e.target.value) })} />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-gray-100 bg-gray-50/50">
              <button type="button" onClick={() => { setSt(d.settings); setShowSettings(false) }} className={btnGhost}>Hủy</button>
              <button type="button" onClick={async () => { try { await saveMinSettings(st); setShowSettings(false); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Lưu</button>
            </div>
          </div>
        </div>
      )}

      <div className="sm:hidden">
        <label className={label} htmlFor="minlist-subject">Chọn môn hoặc nhóm thiết bị</label>
        <select id="minlist-subject" className={field} value={mon} onChange={(e) => setMon(e.target.value)}>
          {d.subjects.map((m) => <option key={m} value={m}>{m}{summary[m] ? ` (${summary[m].ok}/${summary[m].total})` : ""}</option>)}
        </select>
      </div>
      <div className="hidden sm:flex flex-wrap gap-2" aria-label="Chọn môn hoặc nhóm thiết bị">
        {d.subjects.map((m) => (
          <button key={m} onClick={() => setMon(m)} aria-pressed={mon === m} className={`min-h-10 px-3 py-2 rounded-lg text-sm font-medium ${mon === m ? "bg-[#14264b] text-white" : summary[m] ? "bg-gray-100 text-gray-800 hover:bg-gray-200" : "bg-white border border-dashed border-gray-300 text-gray-500"}`}>
            {m}{summary[m] ? ` (${summary[m].ok}/${summary[m].total})` : ""}
          </button>
        ))}
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-gray-900">{mon === "Thiết bị dùng chung" ? mon : `Môn ${mon}`}{st.teachers[mon] ? ` · ${st.teachers[mon]} giáo viên` : ""} <span className="text-sm font-normal text-gray-500">· {items.length} dòng</span></h2>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => bulk("none")} className={btnGhost} title="Các dòng chưa liên kết thiết bị được ghi là trường chưa có">Trường chưa có (cả môn)</button>
            <button onClick={() => bulk("na")} className={btnGhost} title="Môn, mô-đun nhà trường không dạy">Không áp dụng (cả môn)</button>
            <button onClick={autoLink} className={btnGhost} title="Ghép thiết bị trong kho với các dòng danh mục theo tên">Gợi ý liên kết tự động</button>
            <button onClick={() => setDlg({
              title: "Khôi phục danh mục gốc",
              message: `Khôi phục danh mục gốc của ${mon} theo Thông tư 38/2021?\nCác dòng hiện có của môn này (kể cả liên kết thiết bị) sẽ bị thay thế.`,
              danger: true,
              confirmText: "Khôi phục",
              onConfirm: async () => { try { const r = await reseedMinlist(mon); setMsg(`Đã khôi phục ${r.imported} dòng của ${mon}.`); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } },
            })} className={btnGhost}>Khôi phục danh mục gốc</button>
            <button onClick={printBook} disabled={!items.length} className={btnGhost}>In sổ phân định (Mẫu 3)</button>
          </div>
        </div>
        {d.amended?.includes(mon) && <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-100 text-xs text-amber-900">Một số mục của {mon === "Thiết bị dùng chung" ? "phần này" : "môn này"} đã được <strong>Thông tư 26/2023/TT-BGDĐT</strong> (hiệu lực 12/02/2024) sửa đổi, bổ sung. Danh mục trên chép theo bản gốc năm 2021, cần đối chiếu các mục được sửa.</div>}
        {items.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Chưa có danh mục môn này. Tải file mẫu, chép bảng của môn từ Thông tư 38/2021 rồi bấm “Nhập từ Excel”.</p> : (
          <>
          <ul className="md:hidden divide-y divide-slate-200">
            {items.map((i) => (
              <li key={i.id} className="p-4 space-y-2">
                {i.group && <p className="text-xs font-semibold text-teal-700">{i.group}</p>}
                <div className="flex items-start justify-between gap-2">
                  <h3 className="min-w-0 font-semibold text-slate-900 break-words">{i.stt}. {i.name}</h3>
                  <GenericStatusBadge status={i.status} label={`${i.status}${i.status === "Thiếu" ? ` ${i.missing}` : ""}`} />
                </div>
                {i.topic && <p className="text-sm text-slate-600">{i.topic}</p>}
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div><dt className="text-slate-500">Cần có</dt><dd className="font-semibold">{i.required} {i.unit}</dd></div>
                  <div><dt className="text-slate-500">Đang có</dt><dd className="font-semibold">{i.have} {i.unit}</dd></div>
                </dl>
                <details className="text-sm text-slate-600">
                  <summary className="cursor-pointer font-semibold text-slate-700 py-1">Thông tin chi tiết</summary>
                  <p>Đối tượng: {target(i) || "—"}</p><p>Định mức: {normText(i) || "—"}</p>
                  {i.grades.length > 0 && <p>Lớp: {i.grades.join(", ")}</p>}
                  {i.note && <p>Ghi chú: {i.note}</p>}
                  {i.amendedBy && <p>Sửa đổi theo TT 26/2023</p>}
                  {i.linkedEquipmentIds.map((id) => <p key={id}>Liên kết: {inv.find((e) => e.id === id)?.name || id}</p>)}
                </details>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setLinking(i)} className={btnGhost}>Liên kết thiết bị</button>
                  <button type="button" className={btnGhost} aria-label={`Thao tác khác cho ${i.name}`} aria-haspopup="menu" aria-expanded={rowMenu?.item.id === i.id} onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    const openUp = window.innerHeight - rect.bottom < 160
                    setRowMenu({ item: i, top: openUp ? rect.top - 4 : rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right), openUp })
                  }}>Thao tác khác</button>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden md:block overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="bg-gray-50">{["STT", "Chủ đề", "Tên thiết bị", "Đối tượng", "ĐVT", "Định mức", "Cần có", "Đang có", "Trạng thái", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-50">{items.map((i, k) => (
              <Fragment key={i.id}>
              {(k === 0 || items[k - 1].group !== i.group) && i.group && <tr className="bg-[#f7f6f2]"><td colSpan={10} className="px-4 py-3 text-xs font-bold text-[#14264b]">{i.group}</td></tr>}
              <tr>
                <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{i.stt}</td>
                <td className="px-4 py-3 text-xs text-gray-600 min-w-[160px]">{i.topic}</td>
                <td className="px-4 py-3 min-w-[220px]"><div className="font-medium text-gray-900">{i.name}</div>
                  <div className="text-xs text-gray-500">{[i.grades.length ? `Lớp ${i.grades.join(", ")}` : "", i.note].filter(Boolean).join(" · ")}</div>
                  {i.amendedBy && <div className="text-xs font-semibold text-amber-800 bg-amber-50 rounded px-1.5 py-0.5 mt-0.5 inline-block" title={i.amendedBy}>Sửa đổi theo TT 26/2023</div>}
                  {i.linkedEquipmentIds.length > 0 && <div className="mt-1 space-y-1">{i.linkedEquipmentIds.map((id) => { const eq = inv.find((e) => e.id === id); return <div key={id} className="flex items-center gap-2 text-xs text-[#14264b]"><EqImg name={eq?.name || id} imageUrl={eq?.imageUrl} size={40} /><span>↳ {eq?.name || id}</span></div> })}</div>}</td>
                <td className="px-4 py-3 text-xs">{target(i)}</td>
                <td className="px-4 py-3 text-xs">{i.unit}</td>
                <td className="px-4 py-3 text-xs whitespace-nowrap">{normText(i)}</td>
                <td className="px-4 py-3 font-semibold">{i.required}</td>
                <td className="px-4 py-3 font-semibold">{i.have}</td>
                <td className="px-3 py-2"><GenericStatusBadge status={i.status} label={`${i.status}${i.status === "Thiếu" ? ` ${i.missing}` : ""}`} /></td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    <button type="button" onClick={() => setLinking(i)} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-800">Liên kết</button>
                    <button
                      type="button"
                      aria-label={`Thao tác khác cho ${i.name}`}
                      aria-haspopup="menu"
                      aria-expanded={rowMenu?.item.id === i.id}
                      onClick={(e) => {
                        if (rowMenu?.item.id === i.id) { setRowMenu(null); return }
                        const rect = e.currentTarget.getBoundingClientRect()
                        const openUp = window.innerHeight - rect.bottom < 160
                        setRowMenu({
                          item: i,
                          top: openUp ? rect.top - 4 : rect.bottom + 4,
                          right: Math.max(8, window.innerWidth - rect.right),
                          openUp,
                        })
                      }}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                    >
                      <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </tr>
              </Fragment>
            ))}</tbody>
          </table></div>
          </>
        )}
      </div>
      {rowMenu && (
        <div className="fixed inset-0 z-50" onMouseDown={() => setRowMenu(null)}>
          <div
            role="menu"
            style={{
              position: "fixed",
              right: `${rowMenu.right}px`,
              ...(rowMenu.openUp ? { bottom: `${window.innerHeight - rowMenu.top}px` } : { top: `${rowMenu.top}px` }),
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-44 bg-white rounded-lg shadow-lg border border-gray-200 py-1 text-sm"
          >
            {rowMenu.item.siteState ? (
              <button
                type="button"
                role="menuitem"
                onClick={async () => { const id = rowMenu.item.id; setRowMenu(null); await setMinSiteState(id, ""); load() }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                Bỏ đánh dấu
              </button>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => { const id = rowMenu.item.id; setRowMenu(null); await setMinSiteState(id, "none"); load() }}
                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Đánh dấu: Chưa có
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => { const id = rowMenu.item.id; setRowMenu(null); await setMinSiteState(id, "na"); load() }}
                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Đánh dấu: Không áp dụng
                </button>
              </>
            )}
            <div className="my-1 border-t border-gray-100" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetItem = rowMenu.item
                setRowMenu(null)
                setDlg({
                  title: "Xóa dòng danh mục",
                  message: `Xóa dòng “${targetItem.name}” khỏi danh mục?`,
                  danger: true,
                  confirmText: "Xóa",
                  onConfirm: async () => { await deleteMinItem(targetItem.id); load() },
                })
              }}
              className="w-full text-left px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
            >
              Xóa dòng
            </button>
          </div>
        </div>
      )}
      {linking && <LinkDialog item={linking} inv={inv} siteSubjects={siteSubjects} onClose={() => setLinking(null)} onSaved={() => { setLinking(null); load() }} />}
      {importPreview && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget && !importBusy) { setImportModalErr(""); setImportPreview(null) } }}>
          <div role="dialog" aria-modal="true" aria-label="Xem trước nhập TT38" className="bg-white rounded-lg shadow-2xl w-full max-w-3xl my-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-gray-100">
              <h2 className="font-bold text-gray-900 break-words">Xem trước nhập TT38 — {importPreview.fileName}</h2>
              <button type="button" disabled={importBusy} onClick={() => { setImportModalErr(""); setImportPreview(null) }} className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Đóng">✕</button>
            </div>
            <div className="p-5 space-y-4 text-sm">
              {importModalErr && <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{importModalErr}</div>}
              <div className="flex flex-wrap gap-3 items-center">
                <span className="font-semibold text-gray-700">Chế độ nhập:</span>
                <label className="inline-flex items-center gap-2 min-h-[44px] cursor-pointer"><input type="radio" name="ml-mode" checked={!importPreview.replace} disabled={importBusy} onChange={() => runMinlistDryRun(importPreview.fileName, importPreview.rows, importPreview.skippedSummary, false)} />Thêm vào danh mục hiện có</label>
                <label className="inline-flex items-center gap-2 min-h-[44px] cursor-pointer"><input type="radio" name="ml-mode" checked={importPreview.replace} disabled={importBusy} onChange={() => runMinlistDryRun(importPreview.fileName, importPreview.rows, importPreview.skippedSummary, true)} />Thay thế danh mục của các môn trong file</label>
              </div>
              {importPreview.result.subjects.length > 0 && (
                <div className="text-xs text-gray-600">
                  Môn trong file ({importPreview.result.subjects.length}): <strong className="text-gray-800">{importPreview.result.subjects.join(", ")}</strong>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2"><div className="text-lg font-bold text-emerald-800">{importPreview.result.validCount}</div><div className="text-xs text-emerald-700">Dòng hợp lệ</div></div>
                <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2"><div className="text-lg font-bold text-gray-800">{importPreview.skippedSummary + importPreview.result.skippedSummary}</div><div className="text-xs text-gray-600">Dòng tổng bỏ qua</div></div>
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2"><div className="text-lg font-bold text-amber-800">{importPreview.result.willReplaceCount}</div><div className="text-xs text-amber-700">Dòng sẽ thay thế</div></div>
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2"><div className="text-lg font-bold text-rose-800">{importPreview.result.errors.length + importPreview.result.duplicates.length}</div><div className="text-xs text-rose-700">Lỗi / trùng lặp</div></div>
              </div>
              {importPreview.replace && importPreview.result.willLoseLinksCount > 0 && (
                <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Cảnh báo: Chế độ <strong>Thay thế danh mục của các môn trong file</strong> sẽ làm mất liên kết kho của <strong>{importPreview.result.willLoseLinksCount}</strong> dòng đang có thiết bị liên kết.
                </div>
              )}
              {(importPreview.result.errors.length > 0 || importPreview.result.duplicates.length > 0) && (
                <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1 max-h-40 overflow-y-auto">
                  <div className="font-semibold">Phát hiện lỗi / trùng lặp — chưa thể nhập:</div>
                  {[...importPreview.result.errors, ...importPreview.result.duplicates].map((err, idx) => <div key={idx}>• {err}</div>)}
                </div>
              )}
              {importPreview.result.preview.length > 0 && (
                <div className="overflow-x-auto max-h-56 border border-gray-200 rounded-md">
                  <table className="w-full text-xs">
                    <thead><tr className="bg-gray-50"><th className="px-3 py-2 text-left">Dòng</th><th className="px-3 py-2 text-left">Môn</th><th className="px-3 py-2 text-left">STT</th><th className="px-3 py-2 text-left">Tên thiết bị</th><th className="px-3 py-2 text-left">Định mức</th></tr></thead>
                    <tbody className="divide-y divide-gray-100">
                      {importPreview.result.preview.map((row) => (
                        <tr key={`${row.rowNo}-${row.mon}-${row.stt}`}>
                          <td className="px-3 py-1.5 tabular-nums">{row.rowNo}</td>
                          <td className="px-3 py-1.5">{row.mon}</td>
                          <td className="px-3 py-1.5">{row.stt}</td>
                          <td className="px-3 py-1.5">{row.name}</td>
                          <td className="px-3 py-1.5">{row.norm}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button type="button" disabled={importBusy} onClick={() => setImportPreview(null)} className={`${btnGhost} min-h-[44px]`}>Hủy</button>
                <button type="button" disabled={importBusy || !importPreview.result.canCommit} onClick={commitMinlistImport} className={`${btnPrimary} min-h-[44px]`}>
                  {importBusy ? "Đang xử lý…" : `Xác nhận nhập (${importPreview.result.validCount} dòng)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function LinkDialog({ item, inv, siteSubjects, onClose, onSaved }: { item: MinItem; inv: Equipment[]; siteSubjects: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [sel, setSel] = useState<string[]>(item.linkedEquipmentIds)
  const [q, setQ] = useState("")
  const [subject, setSubject] = useState(item.siteSubjectId)
  // gợi ý theo các từ trong tên danh mục
  const words = fold(item.name).split(/[^a-z0-9]+/).filter((w) => w.length > 3)
  const score = (e: Equipment) => words.filter((w) => fold(e.name).includes(w)).length
  const list = inv.filter((e) => (!subject || e.subjectId === subject) && (!q || fold(`${e.name} ${e.id}`).includes(fold(q)))).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name, "vi"))
  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Liên kết thiết bị" className="bg-white rounded-lg shadow-2xl w-full max-w-xl p-5 my-8">
        <h2 className="font-bold text-gray-900 mb-1">Liên kết thiết bị trong kho</h2>
        <p className="text-sm text-gray-600 mb-3">{item.mon} · {item.name} · định mức {normText(item)}</p>
        <div className="flex gap-2 mb-3">
          <input type="search" className={field} placeholder="Tìm (không cần dấu)…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Môn" className="border border-[#e5e2da] rounded-lg px-2 text-sm" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">Mọi môn</option>{siteSubjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </div>
        <ul className="max-h-80 overflow-y-auto divide-y divide-gray-50 border border-gray-100 rounded-md">
          {list.length === 0 && <li className="px-4 py-3 text-sm text-gray-500">Không có thiết bị phù hợp. Có thể thêm thiết bị ở mục Danh mục thiết bị.</li>}
          {list.map((e) => (
            <li key={e.id}><label className="flex items-center gap-3 px-4 py-2.5 text-sm cursor-pointer hover:bg-gray-50">
              <input type="checkbox" checked={sel.includes(e.id)} onChange={(ev) => setSel(ev.target.checked ? [...sel, e.id] : sel.filter((x) => x !== e.id))} />
              <span className="flex-1">{e.name}{score(e) > 0 && <span className="ml-2 text-xs font-bold text-emerald-700">gợi ý</span>}</span>
              <span className="text-xs text-gray-500 whitespace-nowrap">tốt {e.qtyGood}</span>
            </label></li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 mt-4"><button onClick={onClose} className={btnGhost}>Hủy</button><button onClick={async () => { await linkMinItem(item.id, sel); onSaved() }} className={btnPrimary}>Lưu ({sel.length})</button></div>
      </div>
    </div>
  )
}
