// Hóa chất – vật tư tiêu hao (UC33), Kế hoạch năm học (UC35), Quyết định thành lập tổ / hội đồng (UC36)
import { useAuth } from "@/AuthContext"
import { useCallback, useEffect, useState } from "react"
import { ChevronDown } from "lucide-react"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { GenericStatusBadge } from "./StatusBadge"
import {
  fetchAlerts, fetchConsumptions, consume, fetchConsumeRequests, decideConsumeRequest, fetchInventory, fetchPlans, createPlan, updatePlan, submitPlan, decidePlan, deletePlan,
  fetchDecisions, saveDecision, deleteDecision, fetchMinlist, fetchReport, fold,
  type Equipment, type Consumption, type ConsumeRequest, type Plan, type PlanTask, type Decision, type Report,
} from "@/api"
import { SUBJECTS } from "./subjects"
import { printHtml, preparePrintWindow, esc, para, table, dots } from "./printing"

const card = "ui-card min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm"
const field = "ui-field w-full min-w-0 border border-slate-300 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/30 focus:border-teal-700 bg-white disabled:bg-slate-50 disabled:text-slate-500"
const label = "block text-sm font-semibold text-slate-700 mb-1.5"
const btnPrimary = "ui-btn-primary inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const btnGhost = "ui-btn-secondary inline-flex items-center justify-center min-h-10 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const todayIso = () => new Date().toLocaleDateString("sv-SE")
const isoToVn = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : "" }
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)

// HÓA CHẤT – VẬT TƯ TIÊU HAO
export function ChemicalsTab({ expiryOnly = false }: { expiryOnly?: boolean }) {
  const { user } = useAuth()
  const [al, setAl] = useState<{ expired: Equipment[]; expiringSoon: Equipment[]; lowStock: Equipment[]; noExpiry: Equipment[] } | null>(null)
  const [inv, setInv] = useState<Equipment[]>([])
  const [list, setList] = useState<Consumption[]>([])
  const [reqs, setReqs] = useState<ConsumeRequest[]>([])
  const [reqDlg, setReqDlg] = useState<ConfirmDialogState | null>(null)
  const [f, setF] = useState({ equipmentId: "", quantity: 1, receiver: "", purpose: "", date: todayIso() })
  const [error, setError] = useState("")
  const [ok, setOk] = useState("")
  const [chemQ, setChemQ] = useState("")
  const [chemSubj, setChemSubj] = useState("")
  const [chemGrade, setChemGrade] = useState("")
  const [chemKind, setChemKind] = useState("")
  const [alertFilter, setAlertFilter] = useState<"" | "expired" | "expiringSoon" | "lowStock" | "noExpiry">("")
  const [invErr, setInvErr] = useState("")
  const [invBusy, setInvBusy] = useState(false)
  const load = useCallback(() => {
    setInvBusy(true); setInvErr("")
    fetchAlerts().then(setAl).catch((e) => setError(e.message))
    fetchInventory()
      .then((r) => { setInv(r); setInvBusy(false) })
      .catch((e) => { setInvErr(e instanceof Error ? e.message : "Không tải được danh mục hóa chất"); setInvBusy(false) })
    fetchConsumptions().then(setList).catch(() => {})
    fetchConsumeRequests().then(setReqs).catch(() => {})
  }, [])
  useEffect(() => { load() }, [load])
  const consumables = inv.filter((e) => e.kind === "Hóa chất" || e.kind === "Vật tư tiêu hao")
  const expiryIds = new Set([...(al?.expired || []), ...(al?.expiringSoon || [])].map((e) => e.id))
  const alertIds = alertFilter && al ? new Set(al[alertFilter].map((e) => e.id)) : null
  const filteredConsumables = consumables.filter((e) => {
    if (expiryOnly && !expiryIds.has(e.id)) return false
    if (alertIds && !alertIds.has(e.id)) return false
    if (chemSubj && e.subjectId !== chemSubj) return false
    if (chemGrade && !(e.grades || []).includes(Number(chemGrade))) return false
    if (chemKind && e.kind !== chemKind) return false
    const q = fold(chemQ.trim())
    if (!q) return true
    return fold(`${e.name} ${e.location || ""} ${e.topic || ""} ${e.hazard || ""} ${(e.keywords || []).join(" ")}`).includes(q)
  })
  const subjName = (id: string) => SUBJECTS.find((s) => s.id === id)?.name || id
  const sel = consumables.find((e) => e.id === f.equipmentId)
  const alertCard = (key: "expired" | "expiringSoon" | "lowStock" | "noExpiry", title: string, items: Equipment[], cls: string) => {
    const active = alertFilter === key
    return (
      <button
        type="button"
        onClick={() => setAlertFilter(active ? "" : key)}
        aria-pressed={active}
        className={`text-left border rounded-xl p-4 transition-all ${cls} ${active ? "ring-2 ring-[#14264b] shadow-sm" : "hover:brightness-[0.98]"}`}
      >
        <div className="text-sm font-semibold">{title}</div>
        <div className="mt-1 text-2xl font-bold tabular-nums">{items.length}</div>
        <div className="mt-1 text-xs opacity-80">
          {items.length === 0 ? "Không có" : active ? "Đang lọc · bấm để bỏ" : "Bấm để lọc danh sách →"}
        </div>
      </button>
    )
  }
  return (
    <div className="space-y-6">
      {al && (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          {alertCard("expired", "Đã hết hạn", al.expired, "bg-red-50 border-red-200 text-red-800")}
          {alertCard("expiringSoon", "Sắp hết hạn (30 ngày)", al.expiringSoon, "bg-amber-50 border-amber-200 text-amber-900")}
          {alertCard("lowStock", "Dưới mức tồn tối thiểu", al.lowStock, "bg-orange-50 border-orange-200 text-orange-900")}
          {alertCard("noExpiry", "Chưa ghi hạn dùng", al.noExpiry, "bg-slate-50 border-slate-200 text-slate-800")}
        </div>
      )}
      <ConfirmDialog state={reqDlg} onClose={() => setReqDlg(null)} />
      {reqs.filter((r) => r.status === "Chờ xử lý").length > 0 && (
        <div className={`${card} p-5`}>
          <h2 className="font-bold text-gray-900 mb-3">Đề nghị xuất hóa chất / vật tư chờ duyệt ({reqs.filter((r) => r.status === "Chờ xử lý").length})</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {reqs.filter((r) => r.status === "Chờ xử lý").map((rq) => (
              <li key={rq.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-gray-900">{rq.name} × {rq.quantity} {rq.unit}</div>
                  <div className="text-xs text-gray-500">{rq.requesterName}{rq.group ? ` (${rq.group})` : ""} · dự kiến {rq.expectedDate} · {rq.purpose}</div>
                </div>
                {user?.isEquipment && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setReqDlg({ title: "Từ chối đề nghị xuất hóa chất", inputLabel: "Lý do từ chối", required: true, onConfirm: async (n) => { await decideConsumeRequest(rq.id, false, n); setOk("Đã từ chối đề nghị"); load() } })} className={btnGhost}>Từ chối</button>
                    <button type="button" onClick={async () => { setError(""); setOk(""); try { await decideConsumeRequest(rq.id, true); setOk(`Đã xuất ${rq.quantity} ${rq.unit} ${rq.name}`); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Duyệt & Xuất kho</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={`${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-gray-900">Danh mục hóa chất – vật tư tiêu hao ({filteredConsumables.length}/{consumables.length})</h2>
            <p className="text-xs text-gray-500 mt-0.5">Nguồn tham chiếu danh mục hóa chất THCS (Sinh học 7, Hóa học 8 &amp; 9). Mục mới khởi tạo tồn 0 và chưa ghi hạn dùng — cần kiểm kê/xác nhận nhãn lô và ghi tăng trước khi xuất dùng.</p>
          </div>
          <div className="flex flex-wrap gap-2 items-center w-full lg:w-auto">
            <input
              type="search"
              aria-label="Tìm hóa chất, công thức, vị trí"
              placeholder="Tìm tên, công thức (HCl, NaOH…), vị trí…"
              value={chemQ}
              onChange={(e) => setChemQ(e.target.value)}
              className="flex-1 min-w-[200px] lg:w-64 border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14264b]/50"
            />
            <select aria-label="Lọc theo môn" value={chemSubj} onChange={(e) => setChemSubj(e.target.value)} className="border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Tất cả môn</option>
              <option value="hoa-hoc">Hóa học</option>
              <option value="sinh-hoc">Sinh học</option>
            </select>
            <select aria-label="Lọc theo khối" value={chemGrade} onChange={(e) => setChemGrade(e.target.value)} className="border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Tất cả khối</option>
              <option value="7">Lớp 7</option>
              <option value="8">Lớp 8</option>
              <option value="9">Lớp 9</option>
            </select>
            <select aria-label="Lọc theo loại" value={chemKind} onChange={(e) => setChemKind(e.target.value)} className="border border-[#e5e2da] rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Mọi loại</option>
              <option value="Hóa chất">Hóa chất</option>
              <option value="Vật tư tiêu hao">Vật tư tiêu hao</option>
            </select>
          </div>
        </div>
        {invErr ? (
          <div role="alert" className="m-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex flex-wrap items-center justify-between gap-3">
            <span>Không tải được danh mục hóa chất: {invErr}</span>
            <button type="button" disabled={invBusy} onClick={load} className="px-3 py-1.5 rounded-md bg-white border border-rose-300 text-rose-800 font-semibold hover:bg-rose-50 disabled:opacity-50">
              {invBusy ? "Đang tải…" : "Thử lại"}
            </button>
          </div>
        ) : invBusy && consumables.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-500">Đang tải danh mục hóa chất…</p>
        ) : filteredConsumables.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-500">Không có hóa chất hoặc vật tư phù hợp bộ lọc.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  {["Hóa chất / Vật tư", "Môn & Khối", "Loại", "Tồn kho", "Hạn dùng", "Lưu ý an toàn", ""].map((h, i) => (
                    <th key={i} className={`${th} ${h === "Tồn kho" ? "text-right tabular-nums" : ""}`}>{h || <span className="sr-only">Thao tác</span>}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filteredConsumables.map((e) => {
                  const low = (e.minStock || 0) > 0 && e.qtyGood < (e.minStock || 0)
                  return (
                    <tr key={e.id} className={e.expired ? "bg-red-50/40" : low ? "bg-amber-50/40" : ""}>
                      <td className="px-4 py-3 min-w-[220px]">
                        <div className="font-medium text-gray-900">{e.name}</div>
                        <div className="text-xs text-gray-500">{[e.concentration, e.location].filter(Boolean).join(" · ") || e.topic || "—"}</div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <div className="font-medium text-gray-800">{subjName(e.subjectId)}</div>
                        <div className="text-gray-500">{(e.grades || []).length ? `Lớp ${(e.grades || []).join(", ")}` : "—"}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${e.kind === "Hóa chất" ? "bg-emerald-50 text-emerald-800" : "bg-blue-50 text-blue-800"}`}>{e.kind}</span>
                      </td>
                      <td className={`px-4 py-3 text-right tabular-nums whitespace-nowrap font-semibold ${low ? "text-amber-700" : "text-gray-900"}`}>
                        {e.qtyGood} {e.unit || ""}
                      </td>
                      <td className={`px-4 py-3 text-xs whitespace-nowrap ${e.expired ? "text-red-700 font-semibold" : "text-gray-600"}`}>
                        {e.expiry || (e.kind === "Hóa chất" ? "Chưa ghi" : "—")}
                      </td>
                      <td className="px-4 py-3 text-xs text-red-700 min-w-[180px]">{e.hazard || <span className="text-gray-400">—</span>}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!!e.expired || e.qtyGood <= 0}
                          onClick={() => {
                            setF((cur) => ({ ...cur, equipmentId: e.id }))
                            const el = document.getElementById("c-eq")
                            if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.focus({ preventScroll: true }) }
                          }}
                          className="px-3 py-1.5 rounded-lg border border-[#cbd3e2] bg-[#f7f9fc] hover:bg-[#edf2fa] text-[#14264b] text-xs font-semibold disabled:opacity-40"
                        >
                          Chọn xuất
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="grid lg:grid-cols-5 gap-5 items-start">
        <div className={`min-w-0 lg:col-span-2 ${card} p-5`}>
          <h2 className="font-bold text-gray-900 mb-1">Phiếu xuất dùng</h2>
          <p className="text-xs text-gray-500 mb-4">Xuất hóa chất, vật tư cho tiết thực hành mà không phải trả lại. Khi giáo viên mượn qua phiếu, phần đã dùng được ghi lúc xác nhận trả.</p>
          <Err msg={error} />
          {ok && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-3">{ok}</div>}
          <div className="space-y-3">
            <div><label className={label} htmlFor="c-eq">Hóa chất / vật tư *</label>
              <select id="c-eq" className={field} value={f.equipmentId} onChange={(e) => setF({ ...f, equipmentId: e.target.value })}>
                <option value="">Chọn…</option>
                {consumables.map((e) => <option key={e.id} value={e.id} disabled={e.expired}>{e.name} – còn {e.qtyGood} {e.unit || ""}{e.expired ? " (HẾT HẠN)" : e.expiry ? ` · hạn ${e.expiry}` : ""}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={label} htmlFor="c-qty">Số lượng {sel?.unit ? `(${sel.unit})` : ""}</label><input id="c-qty" type="number" min={1} className={field} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></div>
              <div><label className={label} htmlFor="c-date">Ngày</label><input id="c-date" type="date" className={field} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
            </div>
            <div><label className={label} htmlFor="c-rec">Người nhận</label><input id="c-rec" className={field} value={f.receiver} onChange={(e) => setF({ ...f, receiver: e.target.value })} placeholder="VD: cô Ngọc Hồng" /></div>
            <div><label className={label} htmlFor="c-pur">Dùng cho</label><input id="c-pur" className={field} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="VD: lớp 9A2 – Bài 5 thực hành" /></div>
            {sel?.hazard && <p className="text-xs text-red-700 font-semibold">Lưu ý an toàn: {sel.hazard}</p>}
          </div>
          <div className="flex justify-end mt-4"><button disabled={!f.equipmentId} onClick={async () => { setError(""); setOk(""); try { const r = await consume({ ...f, date: isoToVn(f.date) }); setOk(`Đã xuất ${r.quantity} ${r.unit} ${r.name}.`); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Xuất dùng</button></div>
        </div>
        <div className={`lg:col-span-3 ${card} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Sổ theo dõi tiêu hao</h2></div>
          {list.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Chưa có phiếu xuất dùng</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="bg-gray-50">{["Ngày", "Hóa chất / vật tư", "SL", "Người nhận", "Dùng cho", "Người xuất"].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-50">{list.map((c) => <tr key={c.id}><td className="px-4 py-3 text-xs whitespace-nowrap">{c.date}</td><td className="px-3 py-2">{c.name}</td><td className="px-3 py-2">{c.quantity} {c.unit}</td><td className="px-3 py-2">{c.receiver}</td><td className="px-4 py-3 text-xs">{c.purpose}</td><td className="px-4 py-3 text-xs">{c.createdBy}</td></tr>)}</tbody>
            </table></div>
          )}
        </div>
      </div>
    </div>
  )
}

// KẾ HOẠCH NĂM HỌC (UC35)
const SECTIONS: [string, string, string][] = [
  ["canCu", "Căn cứ", "Công văn hướng dẫn nhiệm vụ giáo dục trung học của Sở; kế hoạch giáo dục nhà trường; Thông tư 14/2020, Thông tư 38/2021 (sửa đổi bởi Thông tư 26/2023)…"],
  ["thuanLoi", "I.1. Thuận lợi", ""], ["khoKhan", "I.2. Khó khăn", ""],
  ["mucTieu", "II.1. Mục tiêu", ""], ["yeuCau", "II.2. Yêu cầu (cán bộ thiết bị, giáo viên)", ""],
  ["chiTieu", "III.1. Chỉ tiêu *", "VD: 100% giờ dạy khối 6–9 dùng thiết bị theo yêu cầu bài dạy; trả đúng hạn ≥ 95%…"],
  ["chiDao", "III.2.1. Chỉ đạo của cán bộ quản lý", ""], ["canBoThietBi", "III.2.2. Cán bộ quản lý thiết bị", ""],
  ["kinhPhi", "Dự toán kinh phí", "Lấy từ đề xuất mua sắm đã duyệt và kế hoạch sửa chữa"],
]

async function autoSituation() {
  // Điền gợi ý phần tình hình từ số liệu trên web
  const [inv, ml] = await Promise.all([fetchInventory(), fetchMinlist().catch(() => null)])
  const good = inv.reduce((a, e) => a + e.qtyGood, 0), broken = inv.reduce((a, e) => a + e.qtyBroken + e.qtyRepair, 0)
  const items = ml?.items || [], ok = items.filter((i) => i.status === "Đủ").length
  return {
    thuanLoi: `Nhà trường quản lý ${inv.length} loại thiết bị với ${good} thiết bị còn tốt trên hệ thống quản lý thiết bị trực tuyến; giáo viên đăng ký mượn theo tiết, có lịch sử dụng phòng học bộ môn.`,
    khoKhan: `${broken} thiết bị đang hỏng hoặc đang sửa.${items.length ? ` Đối chiếu danh mục tối thiểu: ${ok}/${items.length} dòng đã đủ.` : ""}`,
  }
}

export function PlansTab() {
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const { user } = useAuth()
  const canEdit = !!user?.isEquipment
  const [d, setD] = useState<{ plans: Plan[]; canDecide: boolean } | null>(null)
  const [cur, setCur] = useState<Plan | null>(null)
  const [openParts, setOpenParts] = useState<{ p1: boolean; p2: boolean; p3: boolean }>({ p1: true, p2: false, p3: false })
  const [error, setError] = useState("")
  const [saved, setSaved] = useState("")
  const load = useCallback(() => { fetchPlans().then((x) => { setD(x); setCur((c) => (c ? x.plans.find((p) => p.id === c.id) || null : null)) }).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const openPlan = (p: Plan) => {
    setCur(p)
    setOpenParts(p.status === "Đã duyệt" ? { p1: false, p2: false, p3: true } : { p1: true, p2: false, p3: false })
    setError(""); setSaved("")
  }
  if (!d) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const editable = cur && (cur.status === "Nháp" || cur.status === "Trả lại")
  const act = async (fn: () => Promise<unknown>, msg = "") => { setError(""); setSaved(""); try { await fn(); setSaved(msg); load() } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }
  const setTask = (i: number, p: Partial<PlanTask>) => cur && setCur({ ...cur, tasks: cur.tasks.map((t, j) => (j === i ? { ...t, ...p } : t)) })
  const printPlan = (p: Plan) => printHtml({
    title: "Kế hoạch", subtitle: p.title.replace(/^Kế hoạch\s*/i, ""), number: p.number || "…/KH-THCSLĐ",
    body: `${p.sections.canCu ? `<p><i>Căn cứ:</i></p>${para(p.sections.canCu)}` : ""}
      <h2>I. ĐẶC ĐIỂM TÌNH HÌNH</h2><h2>1. Thuận lợi</h2>${para(p.sections.thuanLoi) || dots(2)}<h2>2. Khó khăn</h2>${para(p.sections.khoKhan) || dots(2)}
      <h2>II. MỤC TIÊU VÀ YÊU CẦU</h2><h2>1. Mục tiêu</h2>${para(p.sections.mucTieu) || dots(2)}<h2>2. Yêu cầu</h2>${para(p.sections.yeuCau) || dots(2)}
      <h2>III. NỘI DUNG</h2><h2>1. Chỉ tiêu</h2>${para(p.sections.chiTieu)}<h2>2. Kế hoạch thực hiện</h2><h2>2.1. Chỉ đạo của cán bộ quản lý</h2>${para(p.sections.chiDao) || dots(2)}
      <h2>2.2. Cán bộ quản lý thiết bị</h2>${para(p.sections.canBoThietBi) || dots(2)}
      <h2>2.3. Lịch công tác</h2>${table(["STT", "Nội dung công việc", "Thời gian", "Người thực hiện"], p.tasks.map((t, i) => [i + 1, t.name, t.start === t.end ? isoToVn(t.start) : `${isoToVn(t.start)} – ${isoToVn(t.end)}`, t.owner]))}
      ${p.sections.kinhPhi ? `<h2>IV. DỰ TOÁN KINH PHÍ</h2>${para(p.sections.kinhPhi)}` : ""}
      ${p.status === "Đã duyệt" ? `<p><i>Kế hoạch đã được duyệt bởi ${esc(p.decidedBy)}${p.decisionNote ? `: ${esc(p.decisionNote)}` : ""}.</i></p>` : ""}`,
    signs: [["Người lập kế hoạch", "(Ký, ghi rõ họ tên)"], ["Duyệt của Hiệu trưởng", "(Ký, đóng dấu)"]],
  })

  if (cur) {
    const done = cur.tasks.filter((t) => t.done).length
    const p1Keys = new Set(["canCu", "thuanLoi", "khoKhan"])
    const p1Sections = SECTIONS.filter(([k]) => p1Keys.has(k))
    const p2Sections = SECTIONS.filter(([k]) => !p1Keys.has(k))
    const filledCount = (secs: [string, string, string][]) => secs.filter(([k]) => Boolean((cur.sections[k] || "").trim())).length
    return (
      <div className="space-y-4">
        <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
        <div className={`${card} p-5 flex flex-wrap items-center justify-between gap-3`}>
          <div className="min-w-0"><div className="text-xs text-gray-500 flex items-center gap-1.5 flex-wrap"><span>Năm học {cur.schoolYear} ·</span><GenericStatusBadge status={cur.status} />{cur.decisionNote ? <span>· Ý kiến: {cur.decisionNote}</span> : null}</div>
            <h2 className="font-bold text-gray-900">{cur.title}</h2></div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setCur(null)} className={btnGhost}>Đóng</button>
            <button onClick={() => printPlan(cur)} className={btnGhost}>In kế hoạch</button>
            {editable && <button onClick={() => act(() => updatePlan(cur.id, cur), "Đã lưu")} className={btnGhost}>Lưu</button>}
            {editable && <button onClick={() => act(async () => { await updatePlan(cur.id, cur); await submitPlan(cur.id) }, "Đã trình duyệt")} className={btnPrimary}>Trình duyệt</button>}
            {cur.status === "Chờ duyệt" && d.canDecide && <>
              <button onClick={() => setDlg({ title: "Trả lại kế hoạch", inputLabel: "Ý kiến khi trả lại (bắt buộc)", required: true, onConfirm: (n) => act(() => decidePlan(cur.id, false, n)) })} className={btnGhost}>Trả lại</button>
              <button onClick={() => setDlg({ title: "Duyệt kế hoạch", inputLabel: "Ý kiến khi duyệt (có thể để trống)", onConfirm: (n) => act(() => decidePlan(cur.id, true, n), "Đã duyệt") })} className={btnPrimary}>Duyệt</button></>}
            {cur.status === "Đã duyệt" && <button onClick={() => act(() => updatePlan(cur.id, { tasks: cur.tasks }), "Đã lưu tiến độ")} className={btnPrimary}>Lưu tiến độ</button>}
          </div>
        </div>
        <Err msg={error} />
        {saved && <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm">{saved}</div>}

        <div className={`${card} overflow-hidden`}>
          <button
            type="button"
            aria-expanded={openParts.p1}
            onClick={() => setOpenParts((s) => ({ ...s, p1: !s.p1 }))}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left bg-slate-50 hover:bg-slate-100 transition-colors"
          >
            <div>
              <span className="font-bold text-gray-900">1. Thông tin chung &amp; Đặc điểm tình hình</span>
              <span className="ml-2.5 text-xs text-gray-500">Đã điền {filledCount(p1Sections)}/{p1Sections.length} mục</span>
            </div>
            <ChevronDown aria-hidden="true" className={`w-4 h-4 text-gray-500 shrink-0 transition-transform ${openParts.p1 ? "" : "-rotate-90"}`} />
          </button>
          {openParts.p1 && (
            <div className="p-5 space-y-3 border-t border-gray-100">
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2"><label className={label} htmlFor="plan-title">Tên kế hoạch</label><input id="plan-title" disabled={!editable} className={field} value={cur.title} onChange={(e) => setCur({ ...cur, title: e.target.value })} /></div>
                <div><label className={label} htmlFor="plan-number">Số kế hoạch</label><input id="plan-number" disabled={!editable} className={field} value={cur.number} placeholder="VD: 15/KH-THCSLĐ" onChange={(e) => setCur({ ...cur, number: e.target.value })} /></div>
              </div>
              {editable && <button type="button" onClick={async () => { const s = await autoSituation(); setCur({ ...cur, sections: { ...cur.sections, ...Object.fromEntries(Object.entries(s).filter(([k]) => !cur.sections[k])) } }) }} className="text-sm font-semibold text-[#14264b] hover:underline">Điền gợi ý phần tình hình từ số liệu trên web</button>}
              {p1Sections.map(([k, l, ph]) => (
                <div key={k}><label className={label} htmlFor={`plan-section-${k}`}>{l}</label><textarea id={`plan-section-${k}`} disabled={!editable} rows={k === "canCu" ? 3 : 2} className={field} placeholder={ph} value={cur.sections[k] || ""} onChange={(e) => setCur({ ...cur, sections: { ...cur.sections, [k]: e.target.value } })} /></div>
              ))}
            </div>
          )}
        </div>

        <div className={`${card} overflow-hidden`}>
          <button
            type="button"
            aria-expanded={openParts.p2}
            onClick={() => setOpenParts((s) => ({ ...s, p2: !s.p2 }))}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left bg-slate-50 hover:bg-slate-100 transition-colors"
          >
            <div>
              <span className="font-bold text-gray-900">2. Mục tiêu, Yêu cầu &amp; Nội dung thực hiện</span>
              <span className="ml-2.5 text-xs text-gray-500">Đã điền {filledCount(p2Sections)}/{p2Sections.length} mục</span>
            </div>
            <ChevronDown aria-hidden="true" className={`w-4 h-4 text-gray-500 shrink-0 transition-transform ${openParts.p2 ? "" : "-rotate-90"}`} />
          </button>
          {openParts.p2 && (
            <div className="p-5 space-y-3 border-t border-gray-100">
              {p2Sections.map(([k, l, ph]) => (
                <div key={k}><label className={label} htmlFor={`plan-section-${k}`}>{l}</label><textarea id={`plan-section-${k}`} disabled={!editable} rows={k === "chiTieu" ? 3 : 2} className={field} placeholder={ph} value={cur.sections[k] || ""} onChange={(e) => setCur({ ...cur, sections: { ...cur.sections, [k]: e.target.value } })} /></div>
              ))}
            </div>
          )}
        </div>

        <div className={`${card} overflow-hidden`}>
          <button
            type="button"
            aria-expanded={openParts.p3}
            onClick={() => setOpenParts((s) => ({ ...s, p3: !s.p3 }))}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left bg-slate-50 hover:bg-slate-100 transition-colors"
          >
            <div>
              <span className="font-bold text-gray-900">3. Lịch công tác</span>
              <span className="ml-2.5 text-xs text-gray-500">Đã xong {done}/{cur.tasks.length} việc</span>
            </div>
            <ChevronDown aria-hidden="true" className={`w-4 h-4 text-gray-500 shrink-0 transition-transform ${openParts.p3 ? "" : "-rotate-90"}`} />
          </button>
          {openParts.p3 && (
            <div className="border-t border-gray-100">
              <div className="md:hidden p-4 space-y-3">
                {cur.tasks.map((t, i) => (
                  <div key={t.id} className="rounded-xl border border-slate-200 p-3 space-y-3">
                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" className="accent-teal-700" checked={t.done} disabled={cur.status !== "Đã duyệt"} onChange={(e) => setTask(i, { done: e.target.checked })} />Đã xong</label>
                    <div><label className={label} htmlFor={`task-name-${t.id}`}>Nội dung</label>{editable ? <input id={`task-name-${t.id}`} className={field} value={t.name} onChange={(e) => setTask(i, { name: e.target.value })} /> : <p>{t.name}</p>}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div><label className={label} htmlFor={`task-start-${t.id}`}>Bắt đầu</label>{editable ? <input id={`task-start-${t.id}`} type="date" className={field} value={t.start} onChange={(e) => setTask(i, { start: e.target.value })} /> : <p>{isoToVn(t.start)}</p>}</div>
                      <div><label className={label} htmlFor={`task-end-${t.id}`}>Kết thúc</label>{editable ? <input id={`task-end-${t.id}`} type="date" className={field} value={t.end} onChange={(e) => setTask(i, { end: e.target.value })} /> : <p>{isoToVn(t.end)}</p>}</div>
                    </div>
                    <div><label className={label} htmlFor={`task-owner-${t.id}`}>Người thực hiện</label>{editable ? <input id={`task-owner-${t.id}`} className={field} value={t.owner} onChange={(e) => setTask(i, { owner: e.target.value })} /> : <p>{t.owner}</p>}</div>
                    {editable && <button type="button" onClick={() => setCur({ ...cur, tasks: cur.tasks.filter((_, j) => j !== i) })} className="min-h-10 px-3 text-sm font-semibold text-red-700 hover:bg-red-50 rounded-lg">Xóa việc</button>}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="bg-gray-50">{["Xong", "Nội dung", "Bắt đầu", "Kết thúc", "Người thực hiện", ""].map((h) => <th key={h} className={th}>{h || <span className="sr-only">Thao tác</span>}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-50">{cur.tasks.map((t, i) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2"><input type="checkbox" aria-label={`Đã xong: ${t.name}`} checked={t.done} disabled={cur.status !== "Đã duyệt"} onChange={(e) => setTask(i, { done: e.target.checked })} /></td>
                    <td className="px-4 py-3 min-w-[240px]">{editable ? <input className={field} value={t.name} onChange={(e) => setTask(i, { name: e.target.value })} /> : t.name}</td>
                    <td className="px-3 py-2">{editable ? <input type="date" className={field} value={t.start} onChange={(e) => setTask(i, { start: e.target.value })} /> : isoToVn(t.start)}</td>
                    <td className="px-3 py-2">{editable ? <input type="date" className={field} value={t.end} onChange={(e) => setTask(i, { end: e.target.value })} /> : isoToVn(t.end)}</td>
                    <td className="px-4 py-3 min-w-[150px]">{editable ? <input className={field} value={t.owner} onChange={(e) => setTask(i, { owner: e.target.value })} /> : t.owner}</td>
                    <td className="px-3 py-2">{editable && <button onClick={() => setCur({ ...cur, tasks: cur.tasks.filter((_, j) => j !== i) })} className="text-xs text-gray-500 hover:text-red-600">Xóa</button>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              {editable && <div className="px-5 py-3 border-t border-gray-100"><button onClick={() => setCur({ ...cur, tasks: [...cur.tasks, { id: `new-${Date.now()}`, name: "", start: todayIso(), end: todayIso(), owner: "", done: false }] })} className="text-sm font-semibold text-[#14264b] hover:underline">+ Thêm việc</button></div>}
            </div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
      <Err msg={error} />
      <div className="flex justify-between items-center flex-wrap gap-2">
        <p className="text-sm text-gray-600">Nhân viên thiết bị lập kế hoạch, trình duyệt; Hiệu trưởng duyệt hoặc trả lại kèm ý kiến; sau khi duyệt, đánh dấu từng việc đã xong.</p>
        {canEdit && <button onClick={() => act(async () => { const p = await createPlan(); openPlan(p) })} className={btnPrimary}>+ Lập kế hoạch năm học</button>}
      </div>
      <div className={`${card} overflow-hidden`}>
        {d.plans.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Chưa có kế hoạch nào</p> : (
          <ul className="divide-y divide-gray-50">{d.plans.map((p) => (
            <li key={p.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div><div className="font-medium text-gray-900">{p.title}</div><div className="text-xs text-gray-500">{p.number || "Chưa có số"} · lập bởi {p.createdBy} · {p.tasks.filter((t) => t.done).length}/{p.tasks.length} việc đã xong</div></div>
              <div className="flex items-center gap-2"><GenericStatusBadge status={p.status} />
                <button onClick={() => openPlan(p)} className={btnGhost}>Mở</button>
                {canEdit && p.status !== "Đã duyệt" && <button onClick={() => setDlg({ title: "Xóa kế hoạch này?", danger: true, confirmText: "Xóa", onConfirm: () => act(() => deletePlan(p.id)) })} className="min-h-[40px] px-2 text-xs text-gray-500 hover:text-red-600">Xóa</button>}</div>
            </li>
          ))}</ul>
        )}
      </div>
    </div>
  )
}

// QUYẾT ĐỊNH THÀNH LẬP TỔ KIỂM KÊ / HỘI ĐỒNG (UC36)
const DEC_DUTIES: Record<string, string> = {
  "Tổ kiểm kê": "Kiểm kê toàn bộ thiết bị dạy học, hóa chất, vật tư theo sổ sách và thực tế; đánh giá chất lượng; lập biên bản kiểm kê và danh mục thiết bị hỏng, mất, đề nghị thanh lý; báo cáo Hiệu trưởng.",
  "Hội đồng thanh lý": "Kiểm tra thực tế các thiết bị đề nghị thanh lý; đánh giá tình trạng, giá trị còn lại; lập biên bản đề xuất hình thức thanh lý; trình Hiệu trưởng ra quyết định.",
  "Hội đồng tiếp nhận, bàn giao": "Kiểm tra, đối soát thiết bị được giao với danh mục, số lượng, thông số kỹ thuật, nhà sản xuất; lập biên bản tiếp nhận và bàn giao cho bộ phận quản lý, sử dụng.",
}
const emptyDec = (): Partial<Decision> => ({ type: "Tổ kiểm kê", number: "", date: todayIso(), scope: "", from: "", to: "", duties: DEC_DUTIES["Tổ kiểm kê"], members: [{ name: "", position: "Phó hiệu trưởng", duty: "Tổ trưởng" }, { name: "", position: "Nhân viên thiết bị", duty: "Thư ký" }, { name: "", position: "Tổ trưởng chuyên môn", duty: "Thành viên" }] })

export function printDecision(x: Decision) {
  const d = new Date(x.date)
  printHtml({
    title: "Quyết định", subtitle: `Về việc thành lập ${x.type} ${x.type === "Tổ kiểm kê" ? "tài sản, thiết bị dạy học" : "thiết bị dạy học"}`, number: x.number || "…/QĐ-THCSLĐ",
    body: `<p style="text-align:center;font-weight:bold;margin-top:8px">HIỆU TRƯỞNG TRƯỜNG THCS LÊ ĐỘ</p>
      <p><i>Căn cứ Thông tư 32/2020/TT-BGDĐT ngày 15/9/2020 của Bộ trưởng Bộ Giáo dục và Đào tạo ban hành Điều lệ trường trung học cơ sở, trường trung học phổ thông và trường phổ thông có nhiều cấp học;</i></p>
      <p><i>Căn cứ Thông tư 14/2020/TT-BGDĐT ngày 26/5/2020 của Bộ trưởng Bộ Giáo dục và Đào tạo quy định phòng học bộ môn của cơ sở giáo dục phổ thông;</i></p>
      <p><i>Căn cứ Luật Quản lý, sử dụng tài sản công và Nghị định 186/2025/NĐ-CP ngày 01/7/2025 của Chính phủ quy định chi tiết một số điều của Luật Quản lý, sử dụng tài sản công;</i></p>
      <p><i>Căn cứ tình hình thực tế của nhà trường,</i></p>
      <p style="text-align:center;font-weight:bold;margin:10px 0">QUYẾT ĐỊNH:</p>
      <p><b>Điều 1.</b> Thành lập ${esc(x.type)}${x.scope ? ` (${esc(x.scope)})` : ""}${x.from ? `, làm việc từ ngày ${esc(isoToVn(x.from))}${x.to ? ` đến ngày ${esc(isoToVn(x.to))}` : ""}` : ""}, gồm các ông (bà) có tên sau:</p>
      ${table(["STT", "Họ và tên", "Chức vụ", "Nhiệm vụ"], x.members.map((m, i) => [i + 1, m.name, m.position, m.duty]))}
      <p><b>Điều 2.</b> ${esc(x.duties || DEC_DUTIES[x.type] || "")} ${esc(x.type)} tự giải thể sau khi hoàn thành nhiệm vụ.</p>
      <p><b>Điều 3.</b> Quyết định có hiệu lực kể từ ngày ký. Các ông (bà) có tên tại Điều 1 và các bộ phận liên quan chịu trách nhiệm thi hành Quyết định này.</p>
      <p style="margin-top:10px;font-size:12px"><i>Nơi nhận:</i> Như Điều 3; Lưu VT. (Quyết định ký ngày ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()})</p>`,
    signs: [["Hiệu trưởng", "(Ký, ghi rõ họ tên, đóng dấu)"]],
  })
}

export function DecisionsTab() {
  const [dDlg, setDDlg] = useState<ConfirmDialogState | null>(null)
  const [list, setList] = useState<Decision[]>([])
  const [f, setF] = useState<Partial<Decision> | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(() => { fetchDecisions().then(setList).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!f) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setF(null) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [f])
  const setM = (i: number, p: Partial<Decision["members"][number]>) => f && setF({ ...f, members: (f.members || []).map((m, j) => (j === i ? { ...m, ...p } : m)) })
  return (
    <div className="space-y-6">
      <ConfirmDialog state={dDlg} onClose={() => setDDlg(null)} />
      {!f && <Err msg={error} />}
      <div className="flex justify-between flex-wrap gap-2 items-center">
        <p className="text-sm text-gray-600">Quyết định thành lập tổ kiểm kê (hằng năm), hội đồng thanh lý, hội đồng tiếp nhận – bàn giao; in theo thể thức văn bản để Hiệu trưởng ký.</p>
        <button onClick={() => { setError(""); setF(emptyDec()) }} className={btnPrimary}>+ Lập quyết định</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {list.length === 0 ? <p className="p-8 text-center text-sm text-gray-500">Chưa có quyết định</p> : (
          <ul className="divide-y divide-gray-50">{list.map((x) => (
            <li key={x.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
              <div><div className="font-medium text-gray-900">{x.type}{x.number ? ` – ${x.number}` : ""}</div><div className="text-xs text-gray-500">{isoToVn(x.date)} · {x.members.length} thành viên{x.scope ? ` · ${x.scope}` : ""}</div></div>
              <div className="flex gap-2">
                <button onClick={() => printDecision(x)} className={btnGhost}>In</button>
                <button onClick={() => { setError(""); setF(x) }} className={btnGhost}>Sửa</button>
                <button onClick={() => setDDlg({ title: "Xóa quyết định này?", danger: true, confirmText: "Xóa", onConfirm: async () => { await deleteDecision(x.id); load() } })} className="min-h-[40px] px-2 text-xs text-gray-500 hover:text-red-600">Xóa</button>
              </div>
            </li>
          ))}</ul>
        )}
      </div>

      {f && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-start sm:items-center justify-center p-3 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) setF(null) }}>
          <div role="dialog" aria-modal="true" aria-label={f.id ? "Cập nhật quyết định" : "Lập quyết định mới"} className="bg-white rounded-lg shadow-2xl w-full max-w-3xl my-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-gray-100">
              <h2 className="font-bold text-gray-900">{f.id ? "Cập nhật quyết định" : "Lập quyết định mới"}</h2>
              <button type="button" onClick={() => setF(null)} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Đóng">✕</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <Err msg={error} />
              <div className="grid sm:grid-cols-3 gap-3">
                <div><label className={label}>Loại</label><select className={field} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, duties: DEC_DUTIES[e.target.value] })}>{Object.keys(DEC_DUTIES).map((t) => <option key={t}>{t}</option>)}</select></div>
                <div><label className={label}>Số quyết định</label><input className={field} value={f.number} placeholder="VD: 12/QĐ-THCSLĐ" onChange={(e) => setF({ ...f, number: e.target.value })} /></div>
                <div><label className={label}>Ngày ký</label><input type="date" className={field} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div><label className={label}>Phạm vi</label><input className={field} value={f.scope} placeholder="VD: toàn bộ kho, phòng KHTN" onChange={(e) => setF({ ...f, scope: e.target.value })} /></div>
                <div><label className={label}>Từ ngày</label><input type="date" className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
                <div><label className={label}>Đến ngày</label><input type="date" className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`${label} !mb-0`}>Thành viên ({(f.members || []).length})</span>
                  <button type="button" onClick={() => setF({ ...f, members: [...(f.members || []), { name: "", position: "", duty: "Thành viên" }] })} className="text-xs font-semibold text-[#14264b] hover:underline">+ Thêm thành viên</button>
                </div>
                <div className="space-y-2">
                  {(f.members || []).map((m, i) => (
                    <div key={i} className="grid grid-cols-12 gap-2 items-center">
                      <input className={`${field} col-span-4 !py-2`} placeholder="Họ và tên" value={m.name} onChange={(e) => setM(i, { name: e.target.value })} />
                      <input className={`${field} col-span-4 !py-2`} placeholder="Chức vụ" value={m.position} onChange={(e) => setM(i, { position: e.target.value })} />
                      <select className={`${field} col-span-3 !py-2 !px-2 whitespace-nowrap`} value={m.duty} onChange={(e) => setM(i, { duty: e.target.value })}>{["Tổ trưởng", "Chủ tịch", "Phó", "Thư ký", "Thành viên"].map((x) => <option key={x}>{x}</option>)}</select>
                      <button type="button" onClick={() => setF({ ...f, members: (f.members || []).filter((_, j) => j !== i) })} className="col-span-1 h-9 flex items-center justify-center rounded-md text-gray-500 hover:text-red-600 hover:bg-red-50" aria-label="Xóa thành viên">✕</button>
                    </div>
                  ))}
                </div>
              </div>
              <div><label className={label}>Nhiệm vụ (Điều 2)</label><textarea rows={3} className={field} value={f.duties} onChange={(e) => setF({ ...f, duties: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-gray-100 bg-gray-50/50">
              <button type="button" onClick={() => setF(null)} className={btnGhost}>Hủy</button>
              <button type="button" onClick={async () => { setError(""); try { const x = await saveDecision(f); setF(null); load(); printDecision(x) } catch (e) { setError(e instanceof Error ? e.message : "Lỗi") } }} className={btnPrimary}>Lưu và in</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// BÁO CÁO TỔNG KẾT / SƠ KẾT (UC39)
export async function printSummaryReport(kind: "year" | "hk1") {
  const w = preparePrintWindow("Đang tổng hợp báo cáo…")
  try {
    const t = new Date(), sy = t.getMonth() >= 8 ? t.getFullYear() : t.getFullYear() - 1
    const from = `01/09/${sy}`, to = kind === "year" ? `31/08/${sy + 1}` : `15/01/${sy + 1}`
    const [r, ml, inv] = await Promise.all([fetchReport(from, to), fetchMinlist().catch(() => null), fetchInventory()])
    const byGroup = new Map<string, number>()
    for (const x of r.records as Report[]) if (x.status !== "Từ chối") byGroup.set(x.group || "(chưa có tổ)", (byGroup.get(x.group || "(chưa có tổ)") || 0) + 1)
    const s = r.summary, cls = ml?.settings.classes || {}
    const used = (r.records as Report[]).filter((x) => x.status !== "Từ chối" && x.status !== "Chờ duyệt").length
    const okMin = ml ? ml.items.filter((i) => i.status === "Đủ").length : 0
    printHtml({
      targetWindow: w,
      title: kind === "year" ? "Báo cáo tổng kết" : "Báo cáo sơ kết",
      subtitle: `Công tác quản lý – sử dụng thiết bị dạy học ${kind === "year" ? "" : "học kỳ I "}năm học ${sy} – ${sy + 1}`,
      number: "…/BC-THCSLĐ",
      body: `<h2>I. ĐẶC ĐIỂM TÌNH HÌNH</h2>
        <p>Số lớp: khối 6: ${cls[6] ?? "…"}, khối 7: ${cls[7] ?? "…"}, khối 8: ${cls[8] ?? "…"}, khối 9: ${cls[9] ?? "…"}. Nhà trường quản lý ${inv.length} loại thiết bị, hóa chất, vật tư trên hệ thống quản lý thiết bị trực tuyến.</p>
        <h2>1. Thuận lợi</h2>${dots(2)}<h2>2. Khó khăn</h2>${dots(2)}
        <h2>II. TỔ CHỨC THỰC HIỆN QUẢN LÝ, SỬ DỤNG THIẾT BỊ</h2>
        <p>1. Quản lý thiết bị: sổ quản lý thiết bị, sổ mượn trả, nhật ký phòng học bộ môn được cập nhật trên hệ thống; mọi thay đổi số lượng đều có nhật ký người thực hiện. ${s.purchaseCount} phiếu ghi tăng, tổng ${s.purchaseTotal.toLocaleString("vi-VN")} đồng; ${s.disposedCount || 0} thiết bị ghi giảm.</p>
        <p>2. Sử dụng thiết bị: ${s.records} phiếu đăng ký, ${used} lượt đã giao thiết bị; ${s.lateReturns} lượt trả trễ; khi trả ghi nhận ${s.damaged} thiết bị hỏng, ${s.lost} thiết bị mất.</p>
        <p>3. Bảo quản, sửa chữa: ${s.maintenanceCount} lượt bảo trì – sửa chữa, chi phí ${s.maintenanceCost.toLocaleString("vi-VN")} đồng.</p>
        <h2>III. KẾT QUẢ THỰC HIỆN CỤ THỂ</h2>
        ${table(["Tổ chuyên môn", "Số lượt mượn"], [...byGroup.entries()].map(([g, n]) => [g, n]).concat([["Toàn trường", s.records - s.rejected]]))}
        ${table(["Môn", "Tiết thực hành", "Tiết biểu diễn"], (r.usageBySubject as Report[]).filter((u) => u.practice + u.demo > 0).map((u) => [u.name, u.practice, u.demo]))}
        ${ml && ml.items.length ? `<p>Đối chiếu danh mục thiết bị dạy học tối thiểu (Thông tư 38/2021): ${okMin}/${ml.items.length} dòng đã đủ.</p>` : ""}
        <h2>IV. KẾT LUẬN, KIẾN NGHỊ – ĐỀ XUẤT</h2>${dots(4)}`,
      signs: [["Xác nhận của nhà trường", "(Ký, ghi rõ họ tên)"], ["Cán bộ thiết bị", "(Ký, ghi rõ họ tên)"]],
    })
  } catch (e) {
    if (w && !w.closed) w.close()
    throw e
  }
}
