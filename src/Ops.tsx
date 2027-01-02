// Vận hành: trạng thái hệ thống, sao lưu – khôi phục, nhật ký đăng nhập, xuất dữ liệu CSDL ngành, minh chứng kiểm định
import { useCallback, useEffect, useRef, useState } from "react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import {
  fetchSystemStatus, fetchBackups, downloadBackup, restoreBackup, fetchLoginLog, fetchRooms, fetchInventory, fetchMinlist, fetchLibStats,
  fetchAudits, fetchMaintenance, fetchDecisions, fetchStocktakes, fetchReadingPeriods, fetchDemoStatus, createDemoData, removeDemoData, removeDemoLibraryData, resetDemoPasswords, fetchEvidenceCodes, saveEvidenceCodes, fetchCapabilities, fetchSystemConfig, saveSystemConfig,
  type SystemStatus, type BackupEntry, type LoginEntry, type SystemConfig,
} from "@/api"
import { exportExcel, formulaCell, numCell, type ExcelValue } from "./excel"

const card = "ui-card"
const btnPrimary = "ui-btn-primary"
const btnGhost = "ui-btn-secondary"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const vnTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.ceil(n / 1024).toLocaleString("vi-VN")} KB`)
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)
const Ok = ({ msg }: { msg: string }) => (msg ? <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)
const TABLE_NAMES: Record<string, string> = {
  __records: "Phiếu mượn thiết bị", equipment: "Thiết bị", users: "Người dùng", minlist: "Danh mục tối thiểu", changelog: "Nhật ký thay đổi", audits: "Kiểm kê thiết bị",
  booktitles: "Đầu sách", bookcopies: "Bản sách", bookloans: "Lượt mượn sách", readers: "Bạn đọc", guests: "Khách vãng lai", __notifications: "Thông báo",
}

// TRẠNG THÁI HỆ THỐNG, SAO LƯU, KHÔI PHỤC
export function SystemTab({ initialFilter = "" }: { initialFilter?: string }) {
  const backupHeading = useRef<HTMLHeadingElement>(null)
  const [s, setS] = useState<SystemStatus | null>(null)
  const [cfg, setCfg] = useState<SystemConfig | null>(null)
  const [classesText, setClassesText] = useState("")
  const [groupsText, setGroupsText] = useState("")
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [preview, setPreview] = useState<{ file: File; createdAt?: string; counts: Record<string, number>; current?: Record<string, number> } | null>(null)
  const [confirmText, setConfirmText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(""), [ok, setOk] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const load = useCallback(() => {
    fetchSystemStatus().then(setS).catch((e) => setError(e.message))
    fetchBackups().then(setBackups).catch(() => {})
    fetchSystemConfig().then((c) => { setCfg(c); setClassesText(c.classes.join(", ")); setGroupsText(c.groups.join("\n")) }).catch(() => {})
  }, [])
  useEffect(() => { load() }, [load])
  const statusReady = !!s
  useEffect(() => {
    if (initialFilter !== "backup" || !statusReady) return
    backupHeading.current?.focus({ preventScroll: true })
    backupHeading.current?.scrollIntoView({ block: "start" })
  }, [initialFilter, statusReady])
  if (!s) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const act = async (fn: () => Promise<string>) => { setBusy(true); setError(""); setOk(""); try { setOk(await fn()); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) } }
  const passed = s.checks.filter((c) => c.ok).length
  return (
    <div className="space-y-6">
      <Err msg={error} /><Ok msg={ok} />
      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 xl:grid-cols-4 gap-3">
        {([["Lưu trữ", s.storage], ["Sao lưu gần nhất", s.lastBackup ? vnTime(s.lastBackup.at) : "Chưa có"], ["Đăng nhập 24 giờ", `${s.logins24h.ok} thành công · ${s.logins24h.failed} lỗi`], ["Máy chủ đã chạy", `${s.uptimeMinutes} phút · Node ${s.node}`]] as const).map(([l, v]) => (
          <div key={l} className={`${card} px-4 py-4`}><div className="text-sm text-slate-600">{l}</div><div className="mt-1 font-semibold text-[#14264b] break-words">{v}</div></div>
        ))}
      </div>
      <DemoPanel onChange={load} />
      {cfg && (
        <div className={`${card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-gray-900">Cấu hình năm học, lớp, tổ chuyên môn & dịch vụ</h2>
              <p className="text-xs text-gray-500 mt-0.5">{cfg.updatedAt ? `Cập nhật gần nhất: ${vnTime(cfg.updatedAt)} bởi ${cfg.updatedBy}` : "Đang dùng cấu hình mặc định của Trường THCS Lê Độ"}</p>
            </div>
            <button
              disabled={busy}
              onClick={() => act(async () => {
                const saved = await saveSystemConfig({
                  schoolName: cfg.schoolName,
                  schoolYear: cfg.schoolYear,
                  classes: classesText.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean),
                  groups: groupsText.split(/\n+/).map((x) => x.trim()).filter(Boolean),
                  emailEnabled: cfg.emailEnabled,
                  notifyOverdue: cfg.notifyOverdue,
                  aiEnabled: cfg.aiEnabled,
                })
                setCfg(saved)
                return "Đã lưu cấu hình hệ thống"
              })}
              className={btnPrimary}
            >Lưu cấu hình</button>
          </div>
          <div className="grid md:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="cfg-school">Tên trường</label>
              <input id="cfg-school" className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm" value={cfg.schoolName} onChange={(e) => setCfg({ ...cfg, schoolName: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="cfg-year">Năm học hiện hành (VD: 2026-2027)</label>
              <input id="cfg-year" className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm" value={cfg.schoolYear} onChange={(e) => setCfg({ ...cfg, schoolYear: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="cfg-classes">Danh sách lớp (phân cách bằng dấu phẩy)</label>
              <textarea id="cfg-classes" rows={3} className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm" value={classesText} onChange={(e) => setClassesText(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="cfg-groups">Tổ chuyên môn (mỗi dòng 1 tổ)</label>
              <textarea id="cfg-groups" rows={3} className="w-full border border-[#e5e2da] rounded-lg px-3 py-2 text-sm" value={groupsText} onChange={(e) => setGroupsText(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-5 pt-1 text-sm text-gray-700">
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={cfg.emailEnabled} onChange={(e) => setCfg({ ...cfg, emailEnabled: e.target.checked })} /> Bật gửi email thông báo</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={cfg.notifyOverdue} onChange={(e) => setCfg({ ...cfg, notifyOverdue: e.target.checked })} /> Cho phép gửi nhắc quá hạn khi chạy thủ công</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={cfg.aiEnabled} onChange={(e) => setCfg({ ...cfg, aiEnabled: e.target.checked })} /> Bật trợ lý AI soạn phiếu</label>
          </div>
        </div>
      )}
      <div className={`${card} p-5`}>
        <h2 className="font-bold text-gray-900 mb-1">Kiểm tra trước khi vận hành chính thức ({passed}/{s.checks.length})</h2>
        <ul className="grid md:grid-cols-2 gap-x-6 gap-y-1.5 mt-3 text-sm">{s.checks.map((c) => <li key={c.label} className="flex gap-2"><span aria-hidden="true" className={c.ok ? "text-green-600" : "text-red-600"}>{c.ok ? "✓" : "✗"}</span><span className={c.ok ? "text-gray-700" : "text-gray-900 font-medium"}>{c.label}</span><span className="sr-only">{c.ok ? "đạt" : "chưa đạt"}</span></li>)}</ul>
      </div>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className={`${card} p-5`}>
          <h2 ref={backupHeading} tabIndex={-1} className="scroll-mt-24 font-bold text-gray-900 mb-1">Sao lưu</h2>
          <p className="text-sm text-gray-600 mb-3">{s.backupEncrypted ? "Bản sao lưu được nén và mã hóa bằng BACKUP_KEY." : "Chưa đặt BACKUP_KEY: bản tải về chỉ nén, KHÔNG mã hóa (có mật khẩu đã mã hóa và họ tên người dùng) – cất giữ cẩn thận, không gửi qua mạng xã hội."} Sao lưu tự động hằng đêm do GitHub Actions thực hiện (tệp <code>.github/workflows/sao-luu.yml</code>), giữ 30 ngày.</p>
          <button disabled={busy} onClick={() => act(async () => `Đã tải ${await downloadBackup()}`)} className={btnPrimary}>Tải bản sao lưu ngay</button>
          {backups.length > 0 && <ul className="mt-4 divide-y divide-gray-100 text-sm max-h-60 overflow-y-auto">{backups.map((b) => <li key={b.id} className="py-1.5 flex justify-between gap-2"><span>{vnTime(b.at)} · {b.kind} · {b.by}</span><span className="text-xs text-gray-500">{kb(b.size)}{b.encrypted ? " · mã hóa" : ""}</span></li>)}</ul>}
        </div>
        <div className={`${card} p-5`}>
          <h2 className="font-bold text-gray-900 mb-1">Khôi phục từ bản sao lưu</h2>
          <p className="text-sm text-gray-600 mb-3">Thay <strong>toàn bộ</strong> dữ liệu hiện tại bằng dữ liệu trong bản sao lưu. Hãy tải một bản sao lưu hiện tại trước. Nếu lỗi giữa chừng, hệ thống tự quay lại dữ liệu cũ.</p>
          <input ref={fileRef} type="file" accept=".tbk,.gz" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) act(async () => { const r = await restoreBackup(f, true); setPreview({ file: f, ...r }); setConfirmText(""); return "Đã đọc bản sao lưu – kiểm tra số liệu trước khi khôi phục" }) }} />
          <button disabled={busy} onClick={() => fileRef.current?.click()} className={btnGhost}>Chọn tệp sao lưu…</button>
          {preview && (
            <div className="mt-4">
              <p className="text-sm">Bản sao lưu lúc <strong>{vnTime(preview.createdAt)}</strong> ({preview.file.name})</p>
              <table className="w-full text-sm mt-2"><thead><tr className="bg-gray-50">{["Dữ liệu", "Hiện tại", "Trong bản sao lưu"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{Object.keys(TABLE_NAMES).map((k) => <tr key={k}><td className="px-3 py-1.5">{TABLE_NAMES[k]}</td><td className="px-3 py-1.5">{preview.current?.[k] ?? 0}</td><td className={`px-3 py-1.5 font-semibold ${(preview.counts[k] ?? 0) < (preview.current?.[k] ?? 0) ? "text-red-700" : ""}`}>{preview.counts[k] ?? 0}</td></tr>)}</tbody></table>
              <label className="block text-xs font-semibold text-gray-600 mt-3 mb-1" htmlFor="rs-confirm">Gõ <code>KHOI-PHUC</code> để xác nhận</label>
              <div className="flex gap-2"><input id="rs-confirm" className="border border-[#e5e2da] rounded-lg px-4 py-3 text-sm flex-1" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
                <button disabled={busy || confirmText !== "KHOI-PHUC"} onClick={() => act(async () => { const r = await restoreBackup(preview.file, false); setPreview(null); return `Đã khôi phục dữ liệu từ bản ${vnTime(r.restoredFrom)}. Người dùng nên tải lại trang.` })} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50">Khôi phục</button></div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// NHẬT KÝ ĐĂNG NHẬP
export function LoginLogTab({ initialFilter = "" }: { initialFilter?: string }) {
  const [list, setList] = useState<LoginEntry[] | null>(null)
  const preset = initialFilter === "failed24h" ? initialFilter : ""
  const [q, setQ] = useState(""), [result, setResult] = useState(preset)
  const [error, setError] = useState("")
  useEffect(() => { setResult(preset) }, [preset])
  useEffect(() => {
    let cancelled = false
    setList(null)
    setError("")
    const timer = setTimeout(async () => {
      try {
        const rows = await fetchLoginLog(q, result)
        if (!cancelled) setList(rows)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Không tải được nhật ký")
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [q, result])
  return (
    <div className="space-y-6">
      <Err msg={error} />
      <div className={`${card} p-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] sm:items-end`}>
        <div><label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="login-log-search">Tìm nhật ký</label>
          <input id="login-log-search" type="search" className="ui-field" placeholder="Tên, email hoặc IP" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div><label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="login-log-result">Kết quả</label>
          <select id="login-log-result" className="ui-field" value={result} onChange={(e) => setResult(e.target.value)}>
            <option value="">Mọi kết quả</option>
            <option value="failed24h">Đăng nhập lỗi (24 giờ)</option>
            {["Thành công", "Sai mật khẩu", "Không có tài khoản", "Tạm khóa do sai nhiều lần", "Chờ duyệt", "Tài khoản bị khóa", "Tài khoản thử nghiệm đã tắt"].map((r) => <option key={r}>{r}</option>)}
          </select></div>
        <button disabled={!list?.length} onClick={() => list && exportExcel("Nhat-ky-dang-nhap.xlsx", [{ name: "Đăng nhập", rows: list.map((x) => ({ "Thời gian": vnTime(x.at), "Người dùng": x.name || x.username || x.email || "", "Cách": x.method, "Kết quả": x.result, "IP": x.ip, "Thiết bị": x.ua || "" })) }])} className={`${btnGhost} h-[46px]`}>Xuất Excel</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {list?.length === 500 && <p role="status" className="p-3 text-sm text-slate-600">Danh sách và tệp Excel giới hạn ở 500 lượt gần nhất theo bộ lọc.</p>}
        {!list ? (!error && <p className="p-6 text-sm text-gray-500">Đang tải…</p>) : list.length === 0 ? <p className="p-6 text-sm text-gray-500">Không có lượt đăng nhập phù hợp.</p> : (
          <><div className="space-y-3 p-4 md:hidden">{list.map((x) => (
            <article key={x.id} className="rounded-xl border border-slate-200 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold text-[#14264b]">{x.name || x.username || x.email || "Không rõ"}</h3>
                <span className={x.result === "Thành công" ? "text-green-700" : "text-red-700"}>{x.result}</span></div>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-slate-600"><div><dt>Thời gian</dt><dd>{vnTime(x.at)}</dd></div><div><dt>Cách</dt><dd>{x.method}</dd></div><div><dt>IP</dt><dd className="font-mono">{x.ip}</dd></div></dl>
            </article>
          ))}</div><div className="hidden md:block overflow-x-auto max-h-[36rem]"><table className="w-full text-sm"><thead className="sticky top-0"><tr className="bg-gray-50">{["Thời gian", "Người dùng", "Cách", "Kết quả", "IP"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-50">{list.map((x) => <tr key={x.id} className={x.result !== "Thành công" ? "bg-red-50/40" : ""}><td className="px-3 py-1.5 text-xs whitespace-nowrap">{vnTime(x.at)}</td><td className="px-3 py-1.5">{x.name || x.username || x.email}</td><td className="px-3 py-1.5 text-xs">{x.method}</td><td className={`px-3 py-1.5 text-xs font-semibold ${x.result === "Thành công" ? "text-green-700" : "text-red-700"}`}>{x.result}</td><td className="px-3 py-1.5 text-xs font-mono">{x.ip}</td></tr>)}</tbody></table></div></>
        )}
      </div>
      <p className="text-xs text-gray-500">Nhật ký đăng nhập lưu 180 ngày rồi tự xóa. Nhiều lần “Sai mật khẩu” liên tiếp từ cùng một IP là dấu hiệu dò mật khẩu: khóa tài khoản liên quan và yêu cầu đổi mật khẩu.</p>
    </div>
  )
}

// XUẤT DỮ LIỆU CSVC – TBDH (cập nhật cơ sở dữ liệu ngành)
export function CsdlExportTab({ subjects }: { subjects: { id: string; name: string }[] }) {
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true); setError(""); setOk("")
    try {
      const [rooms, inv, ml, lib] = await Promise.all([fetchRooms(), fetchInventory(), fetchMinlist(), fetchLibStats().catch(() => null)])
      const sName = (id: string) => subjects.find((s) => s.id === id)?.name || id
      const bySubjectData = subjects.map((s) => {
        const l = inv.filter((e) => e.subjectId === s.id)
        return {
          name: s.name,
          types: l.length,
          good: l.reduce((a, e) => a + e.qtyGood, 0),
          brokenRepair: l.reduce((a, e) => a + e.qtyBroken + e.qtyRepair, 0),
          lost: l.reduce((a, e) => a + e.qtyLost, 0),
          val: l.reduce((a, e) => a + (e.qtyGood + e.qtyBroken + e.qtyRepair) * (e.unitPrice || 0), 0),
        }
      })
      const bySubject: Record<string, ExcelValue>[] = bySubjectData.map((x) => ({
        "Môn": x.name,
        "Số loại thiết bị": numCell(x.types, "#,##0"),
        "Số lượng tốt": numCell(x.good, "#,##0"),
        "Hỏng / đang sửa": numCell(x.brokenRepair, "#,##0"),
        "Mất": numCell(x.lost, "#,##0"),
        "Giá trị (đ)": numCell(x.val, "#,##0"),
      }))
      if (bySubjectData.length > 0) {
        const n = bySubjectData.length + 1
        bySubject.push({
          "Môn": "Tổng cộng",
          "Số loại thiết bị": formulaCell(`SUM(B2:B${n})`, bySubjectData.reduce((a, x) => a + x.types, 0), "#,##0"),
          "Số lượng tốt": formulaCell(`SUM(C2:C${n})`, bySubjectData.reduce((a, x) => a + x.good, 0), "#,##0"),
          "Hỏng / đang sửa": formulaCell(`SUM(D2:D${n})`, bySubjectData.reduce((a, x) => a + x.brokenRepair, 0), "#,##0"),
          "Mất": formulaCell(`SUM(E2:E${n})`, bySubjectData.reduce((a, x) => a + x.lost, 0), "#,##0"),
          "Giá trị (đ)": formulaCell(`SUM(F2:F${n})`, bySubjectData.reduce((a, x) => a + x.val, 0), "#,##0"),
        })
      }

      const minByData = ml.subjects
        .map((m) => {
          const it = ml.items.filter((i) => i.mon === m && i.status !== "Không áp dụng")
          return {
            mon: m,
            total: it.length,
            ok: it.filter((i) => i.status === "Đủ").length,
            short: it.filter((i) => i.status === "Thiếu").length,
            none: it.filter((i) => i.status === "Chưa có").length,
            unlinked: it.filter((i) => i.status === "Chưa liên kết" || i.status === "Chưa khai báo số GV").length,
          }
        })
        .filter((r) => r.total > 0)
      const minBy: Record<string, ExcelValue>[] = minByData.map((x, idx) => {
        const r = idx + 2
        return {
          "Môn (TT 38/2021)": x.mon,
          "Số dòng danh mục": numCell(x.total, "#,##0"),
          "Đủ": numCell(x.ok, "#,##0"),
          "Thiếu": numCell(x.short, "#,##0"),
          "Chưa có": numCell(x.none, "#,##0"),
          "Chưa liên kết / khai báo": numCell(x.unlinked, "#,##0"),
          "Tỉ lệ đủ (%)": formulaCell(`IFERROR(C${r}/B${r},0)`, x.total ? x.ok / x.total : 0, "0%"),
        }
      })
      if (minByData.length > 0) {
        const n = minByData.length + 1
        const totRow = n + 1
        const totTotal = minByData.reduce((a, x) => a + x.total, 0)
        const totOk = minByData.reduce((a, x) => a + x.ok, 0)
        minBy.push({
          "Môn (TT 38/2021)": "Tổng cộng",
          "Số dòng danh mục": formulaCell(`SUM(B2:B${n})`, totTotal, "#,##0"),
          "Đủ": formulaCell(`SUM(C2:C${n})`, totOk, "#,##0"),
          "Thiếu": formulaCell(`SUM(D2:D${n})`, minByData.reduce((a, x) => a + x.short, 0), "#,##0"),
          "Chưa có": formulaCell(`SUM(E2:E${n})`, minByData.reduce((a, x) => a + x.none, 0), "#,##0"),
          "Chưa liên kết / khai báo": formulaCell(`SUM(F2:F${n})`, minByData.reduce((a, x) => a + x.unlinked, 0), "#,##0"),
          "Tỉ lệ đủ (%)": formulaCell(`IFERROR(C${totRow}/B${totRow},0)`, totTotal ? totOk / totTotal : 0, "0%"),
        })
      }
      const sheets = [
        { name: "Phòng học bộ môn", rows: rooms.map((r) => ({ "Tên phòng": r.name, "Loại": r.kind, "Môn sử dụng": (r.subjectIds || []).map(sName).join(", ") || "Mọi môn", "Phòng ghép": (r.subjectIds || []).length > 1 ? "Có" : "Không", "Ghi chú": r.note })) },
        { name: "Thiết bị theo môn", rows: bySubject },
        { name: "Mức đáp ứng TT38", rows: minBy },
        ...(lib ? [{ name: "Thư viện", rows: [{ "Năm học": lib.schoolYear, "Đầu tài liệu": lib.collection.titles, "Bản đang lưu hành": lib.collection.copies, ...Object.fromEntries(Object.entries(lib.collection.byKind).map(([k, v]) => [`Bản ${k}`, v])), "Bạn đọc học sinh": lib.readers.students, "Bạn đọc giáo viên": lib.readers.teachers, "Tỉ lệ HS mượn sách (%)": lib.readers.studentPct, "Lượt lưu thông": lib.loans.total, "Tiết đọc đã tổ chức": lib.readingPeriods.done }] }] : []),
      ]
      await exportExcel(`Du-lieu-CSVC-TBDH-${new Date().toLocaleDateString("sv-SE")}.xlsx`, sheets)
      setOk("Đã xuất tệp Excel.")
    } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) }
  }
  return (
    <div className="space-y-6 max-w-3xl">
      <Err msg={error} /><Ok msg={ok} />
      <div className={`${card} p-5`}>
        <h2 className="font-bold text-gray-900 mb-1">Dữ liệu cơ sở vật chất, thiết bị dạy học, thư viện</h2>
        <p className="text-sm text-gray-600 mb-3">Bảng tổng hợp để cán bộ phụ trách nhập vào cơ sở dữ liệu ngành giáo dục (Thông tư 42/2021/TT-BGDĐT) và báo cáo thống kê định kỳ. Website không kết nối trực tiếp với hệ thống của Bộ; biểu mẫu nhập liệu thực tế do Sở / Phòng GD&ĐT hướng dẫn, nên đối chiếu tên cột trước khi nhập.</p>
        <p className="text-sm text-gray-600 mb-4">Gồm 4 trang: phòng học bộ môn (có đánh dấu phòng ghép), thiết bị theo môn (số loại, số lượng tốt, hỏng, mất, giá trị), mức đáp ứng danh mục tối thiểu theo môn, số liệu thư viện.</p>
        <button disabled={busy} onClick={run} className={btnPrimary}>{busy ? "Đang tổng hợp…" : "Xuất tệp Excel"}</button>
      </div>
    </div>
  )
}

// MINH CHỨNG KIỂM ĐỊNH (Tiêu chuẩn 3 – Thông tư 18/2018, sửa đổi bởi Thông tư 22/2024)
export function EvidenceTab({ go }: { go: (section: string) => void }) {
  const [d, setD] = useState<Record<string, { have: boolean; text: string }> | null>(null)
  const [codes, setCodes] = useState<Record<string, string>>({})
  const [canEdit, setCanEdit] = useState(false)
  const [msg, setMsg] = useState("")
  useEffect(() => { fetchEvidenceCodes().then(setCodes).catch(() => {}); fetchCapabilities().then((c) => setCanEdit(c.canOperate)).catch(() => {}) }, [])
  const HINT: Record<string, string> = {
    minlist: "Vào Danh mục tối thiểu: liên kết thiết bị, hoặc đánh dấu “trường chưa có” / “không áp dụng” cho từng môn",
    decision: "Vào Quyết định thành lập, lập quyết định thành lập tổ kiểm kê", audit: "Vào Kiểm kê, mở đợt kiểm kê, nhập số đếm và bấm kết thúc",
    repair: "Vào Bảo trì – sửa chữa, ghi mỗi lần gửi sửa, bảo dưỡng", libStats: "Nhập sách theo hóa đơn, lập thẻ bạn đọc, cho mượn sách để có số liệu",
    reading: "Vào Tiết đọc thư viện, xếp và ghi tiết đọc (tối thiểu 3 tiết/học kỳ/lớp)", libStock: "Vào Kiểm kê – thanh lọc, kiểm kê kho sách",
  }
  useEffect(() => {
    const t = new Date(), sy = t.getMonth() >= 8 ? t.getFullYear() : t.getFullYear() - 1, from = `${sy}-09-01`
    Promise.all([fetchMinlist().catch(() => null), fetchAudits().catch(() => []), fetchMaintenance().catch(() => []), fetchDecisions().catch(() => []), fetchLibStats().catch(() => null), fetchStocktakes().catch(() => []), fetchReadingPeriods().catch(() => null)])
      .then(([ml, au, mt, dc, lib, st, rp]) => {
        const items = ml?.items || [], okN = items.filter((i) => i.status === "Đủ").length
        const auY = au.filter((a) => a.status === "Hoàn tất" && (a.finishedAt || "") >= from)
        const toIso = (v: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : "" }
        const mtY = mt.filter((m) => toIso(m.date) >= from)
        const dcY = dc.filter((x) => x.type === "Tổ kiểm kê" && x.date >= from)
        const stY = st.filter((x) => x.status === "Hoàn tất" && (x.finishedAt || "") >= from)
        setD({
          minlist: (() => {
            const apply = items.filter((i) => i.status !== "Không áp dụng"), todo = apply.filter((i) => i.status === "Chưa liên kết" || i.status === "Chưa khai báo số GV").length
            return { have: apply.length > 0 && todo === 0, text: apply.length ? `${okN}/${apply.length} dòng đủ (${Math.round((okN / apply.length) * 100)}%)${todo ? `; còn ${todo} dòng chưa rà soát` : "; đã rà soát xong"}` : "Chưa có" }
          })(),
          audit: { have: auY.length > 0, text: `${auY.length} đợt kiểm kê hoàn tất trong năm học` },
          decision: { have: dcY.length > 0, text: `${dcY.length} quyết định thành lập tổ kiểm kê` },
          repair: { have: mtY.length > 0, text: `${mtY.length} lượt bảo trì, sửa chữa` },
          libStats: { have: !!lib && lib.collection.copies > 0, text: lib ? `${lib.collection.copies} bản; ${lib.readers.studentPct}% HS, ${lib.readers.teacherPct}% GV đã mượn sách` : "Chưa có" },
          reading: { have: !!rp && rp.summary.length > 0 && rp.summary.every((s) => s.ok1 || s.ok2), text: rp ? `${rp.summary.filter((s) => s.ok1).length}/${rp.summary.length} lớp đủ tiết đọc HK I` : "Chưa có" },
          libStock: { have: stY.length > 0, text: `${stY.length} đợt kiểm kê kho sách` },
        })
      })
  }, [])
  const rows: [string, string, string, string, string][] = [
    ["3.5 b", "Có đủ thiết bị dạy học đáp ứng yêu cầu tối thiểu theo quy định", "Báo cáo mức đáp ứng danh mục tối thiểu (TT 38/2021, sửa đổi TT 26/2023); sổ phân định thiết bị", "minlist", "toi-thieu"],
    ["3.5 c", "Hằng năm các thiết bị được kiểm kê", "Quyết định thành lập tổ kiểm kê", "decision", "quyet-dinh"],
    ["3.5 c", "Hằng năm các thiết bị được kiểm kê", "Biên bản kiểm kê (Mẫu 6) kèm phụ lục", "audit", "kiem-ke"],
    ["3.5 c", "Hằng năm các thiết bị được sửa chữa", "Sổ theo dõi sửa chữa, biên bản kiểm tra hư hỏng", "repair", "bao-tri"],
    ["3.6", "Thư viện", "Báo cáo thống kê thư viện; sổ đăng ký tổng quát, cá biệt", "libStats", "thong-ke-thu-vien"],
    ["3.6", "Thư viện", "Sổ theo dõi tiết đọc thư viện (tối thiểu 3 tiết/học kỳ/lớp – TT 16/2022)", "reading", "tiet-doc"],
    ["3.6", "Thư viện", "Biên bản kiểm kê kho sách", "libStock", "kiem-ke-sach"],
  ]
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-500">Tiêu chuẩn 3 – tiêu chí 3.5 (thiết bị) và 3.6 (thư viện). Mã minh chứng do Hội đồng tự đánh giá đánh số; nhập vào cột “Mã minh chứng” rồi bấm Lưu.</p>
        {canEdit && <div className="flex items-center gap-2">{msg && <span className="text-xs text-green-700">{msg}</span>}<button onClick={async () => { try { await saveEvidenceCodes(codes); setMsg("Đã lưu mã minh chứng") } catch (e) { setMsg(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Lưu mã minh chứng</button></div>}
      </div>
      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="bg-gray-50">{["Tiêu chí", "Yêu cầu", "Minh chứng trên website", "Năm học này", "Mã minh chứng", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-50">{rows.map(([c, req, ev, k, sec], i) => (
            <tr key={i}><td className="px-4 py-3 font-semibold whitespace-nowrap">{c}</td><td className="px-4 py-3 text-xs text-gray-600 min-w-[180px]">{req}</td><td className="px-4 py-3 min-w-[220px]">{ev}</td>
              <td className={`px-4 py-3 text-xs font-semibold min-w-[160px] ${d?.[k]?.have ? "text-green-700" : "text-amber-700"}`}>{d ? `${d[k].have ? "✓" : "✗"} ${d[k].text}` : "…"}{d && !d[k].have && <span className="block font-normal text-gray-600 mt-0.5">Cần làm: {HINT[k]}</span>}</td>
              <td className="px-3 py-2">{canEdit ? <input aria-label={`Mã minh chứng ${ev}`} className="w-28 border border-[#e5e2da] rounded-md px-2 py-1 text-xs" placeholder="VD: H1.3.5.02" value={codes[k] || ""} onChange={(e) => setCodes({ ...codes, [k]: e.target.value })} /> : <span className="text-xs text-gray-600">{codes[k] || "—"}</span>}</td><td className="px-3 py-2"><button onClick={() => go(sec)} className="text-xs font-semibold text-[#14264b] hover:underline whitespace-nowrap">Mở để in</button></td></tr>
          ))}</tbody></table></div>
      </div>
    </div>
  )
}

const ROLE_OF: Record<string, string> = { "tb.mau": "Nhân viên thiết bị", "tv.mau": "Thủ thư", "bgh.mau": "Ban giám hiệu", "tt.mau": "Tổ trưởng KHTN" }
/** Dữ liệu mẫu để chạy thử và trình chiếu: an toàn trên web đang chạy thật (xóa chỉ xóa phần mẫu) */
function DemoPanel({ onChange }: { onChange: () => void }) {
  const [st, setSt] = useState<{ active: boolean; at: string | null; summary: Record<string, number> | null } | null>(null)
  const [pw, setPw] = useState<Record<string, string> | null>(null)
  const [common, setCommon] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(""), [ok, setOk] = useState("")
  const load = useCallback(() => { fetchDemoStatus().then(setSt).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  if (!st) return null
  const act = async (fn: () => Promise<string>) => { setBusy(true); setError(""); setOk(""); try { setOk(await fn()); load(); onChange() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } finally { setBusy(false) } }
  const copyAll = () => navigator.clipboard?.writeText(Object.entries(pw || {}).map(([u, p]) => `${u}\t${p}`).join("\n")).then(() => setOk("Đã chép danh sách tài khoản và mật khẩu"))
  const totalDemo = st.summary ? Object.values(st.summary).reduce((a, b) => a + b, 0) : 0
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="font-semibold text-sm text-gray-900">Dữ liệu mẫu trình chiếu</h3>
          <span className="text-xs text-amber-900">
            {st.active ? `Đang bật (${vnTime(st.at)}${totalDemo ? ` · ${totalDemo} bản ghi` : ""})` : "Chưa bật · Dữ liệu thật không bị ảnh hưởng"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {st.active ? (
            <>
              <button disabled={busy} onClick={() => act(async () => { const r = await resetDemoPasswords(); setPw(r.passwords); setCommon(null); return "Đã đặt lại mật khẩu các tài khoản giáo viên mẫu" })} className="px-3 py-1.5 rounded-md border border-[#d6d2c8] bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold disabled:opacity-50">Đặt lại MK mẫu</button>
              <button disabled={busy} onClick={() => setDlg({
                title: "Xóa thư viện mẫu",
                message: "Chỉ xóa sách, bạn đọc và nghiệp vụ thư viện thuộc bản kê mẫu. Giữ dữ liệu thiết bị và dữ liệu thật.",
                danger: true,
                confirmText: "Xóa thư viện mẫu",
                onConfirm: async () => { await act(async () => { const r = await removeDemoLibraryData(); return `Đã xóa ${Object.values(r.removed).reduce((a, b) => a + b, 0)} bản ghi thư viện mẫu.` }) },
              })} className="px-3 py-1.5 rounded-md border border-[#d6d2c8] bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold disabled:opacity-50">Xóa thư viện mẫu</button>
              <button disabled={busy} onClick={() => setDlg({
                title: "Xóa dữ liệu mẫu",
                message: "Xóa toàn bộ dữ liệu mẫu? Dữ liệu thật giữ nguyên.",
                danger: true,
                confirmText: "Xóa dữ liệu mẫu",
                onConfirm: async () => { await act(async () => { const r = await removeDemoData(); setPw(null); setCommon(null); return `Đã xóa dữ liệu mẫu (${Object.values(r.removed).reduce((a, b) => a + b, 0)} bản ghi). Dữ liệu thật giữ nguyên.` }) },
              })} className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50">Xóa dữ liệu mẫu</button>
            </>
          ) : (
            <button disabled={busy} onClick={() => setDlg({
              title: "Tạo dữ liệu mẫu",
              message: "Tạo dữ liệu mẫu? Dữ liệu thật không bị thay đổi; bạn có thể xóa riêng phần mẫu bất cứ lúc nào.",
              confirmText: "Tạo dữ liệu mẫu",
              onConfirm: async () => { await act(async () => { const r = await createDemoData(); setPw(r.passwords); setCommon(r.commonPassword); return `Đã tạo dữ liệu mẫu: ${Object.values(r.summary).reduce((a, b) => a + b, 0)} bản ghi` }) },
            })} className="px-3 py-1.5 rounded-md bg-[#14264b] hover:bg-[#1d3566] text-white text-xs font-semibold disabled:opacity-50">{busy ? "Đang tạo…" : "Tạo dữ liệu mẫu"}</button>
          )}
        </div>
      </div>
      <p className="text-xs text-gray-700 mt-1">
        {st.active
          ? "Báo cáo hiện có lẫn dữ liệu mẫu (tb.mau, bgh.mau, tt.mau, 12 GV); bấm “Xóa dữ liệu mẫu” sau khi trình chiếu."
          : "Tạo tài khoản mẫu theo từng vai trò (tb.mau, bgh.mau, tt.mau) và dữ liệu thử nghiệm; xóa riêng phần mẫu bất cứ lúc nào."}
      </p>
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-xs mt-2">{error}</div>}
      {ok && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-3 py-2 text-xs mt-2">{ok}</div>}
      {pw && <div className="bg-white border border-amber-300 rounded-md p-3 mt-2">
        <div className="flex flex-wrap justify-between gap-2 mb-1"><strong className="text-xs">Tài khoản giáo viên mẫu — mật khẩu chỉ hiện lúc này, hãy chép lại</strong><button onClick={copyAll} className="px-2.5 py-1 rounded border border-[#d6d2c8] text-xs font-semibold text-gray-700 hover:bg-gray-50">Chép tất cả</button></div>
        <ul className="grid sm:grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-0.5 text-xs font-mono">{Object.entries(pw).map(([u, p]) => <li key={u} className={ROLE_OF[u] ? "font-bold" : ""}>{u} · {p}{ROLE_OF[u] ? ` (${ROLE_OF[u]})` : ""}</li>)}</ul>
      </div>}
      {common && <p className="text-xs text-gray-700 mt-2">Đang bật tài khoản thử nghiệm: giáo viên mẫu dùng mật khẩu chung <code>{common}</code>.</p>}
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
    </div>
  )
}
