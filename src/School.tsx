// Phòng bộ môn và đề xuất mua sắm
import { useCallback, useEffect, useRef, useState } from "react"
import { useAuth } from "./AuthContext"
import { ConfirmDialog, type ConfirmDialogState } from "./ConfirmDialog"
import { GenericStatusBadge } from "./StatusBadge"
import { EmptyState } from "./UiHelpers"
import { showToast } from "./Toast"
import {
  fetchRooms, createRoom, updateRoom, deleteRoom, fetchProposals, fetchProposalSuggestions, createProposal, staffCheckProposal, decideProposal, markProposalPurchased, fetchShortages,
  type Room, type Proposal, type ProposalItem, type ProposalSuggestion, type ShortageReport, type SellerSearchResult,
  searchProposalSellers,
} from "@/api"
import type { Subject } from "./Inventory"

const money = (n: number) => `${(n || 0).toLocaleString("vi-VN")} đ`
const th = "relative px-4 py-3 text-left text-sm font-semibold text-slate-600 bg-slate-50 whitespace-nowrap"
const field = "ui-field w-full min-w-0 border border-slate-300 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/30 focus:border-teal-700 bg-white disabled:bg-slate-50 disabled:text-slate-500"
const label = "block text-sm font-semibold text-slate-700 mb-1.5"
const btnPrimary = "ui-btn-primary inline-flex items-center justify-center min-h-10 px-4 py-2 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const btnGhost = "ui-btn-secondary inline-flex items-center justify-center min-h-10 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
const card = "ui-card min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm"
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "")
const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-3">{msg}</div> : null)

// PHÒNG BỘ MÔN (danh mục)
export function RoomsTab({ subjects }: { subjects: Subject[] }) {
  const [list, setList] = useState<Room[] | null>(null)
  const [f, setF] = useState<Partial<Room> & { id?: string }>({ name: "", kind: "Phòng học bộ môn", subjectIds: [], note: "" })
  const [error, setError] = useState("")
  const load = useCallback(() => { fetchRooms().then(setList).catch((e) => setError(e.message)) }, [])
  useEffect(() => { load() }, [load])
  const save = async () => {
    setError("")
    try { if (f.id) await updateRoom(f.id, f); else await createRoom(f); setF({ name: "", kind: "Phòng học bộ môn", subjectIds: [], note: "" }); load() }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
  }
  // Tạo nhanh các phòng thường gặp của trường THCS (sửa tên, môn sau nếu cần)
  const COMMON = [
    { name: "Phòng học bộ môn KHTN", kind: "Phòng học bộ môn", subjectIds: ["vat-li", "hoa-hoc", "sinh-hoc"], note: "Phòng ghép 3 phân môn" },
    { name: "Phòng học bộ môn Công nghệ", kind: "Phòng học bộ môn", subjectIds: ["cong-nghe"], note: "" },
    { name: "Phòng Tin học", kind: "Phòng học bộ môn", subjectIds: ["tin-hoc"], note: "" },
    { name: "Phòng học bộ môn Ngoại ngữ", kind: "Phòng học bộ môn", subjectIds: ["tieng-anh"], note: "" },
    { name: "Phòng đa năng", kind: "Phòng học bộ môn", subjectIds: [], note: "Dùng chung" },
  ]
  const [dlg, setDlg] = useState<ConfirmDialogState | null>(null)
  const quickCreate = () => {
    const have = new Set((list || []).map((r) => r.name.toLowerCase()))
    const todo = COMMON.filter((r) => !have.has(r.name.toLowerCase()))
    if (!todo.length) { setError("Đã có đủ các phòng thường gặp"); return }
    setDlg({
      title: `Tạo ${todo.length} phòng?`,
      message: todo.map((r) => r.name).join(", "),
      onConfirm: async () => { for (const r of todo) await createRoom(r); load() },
    })
  }
  const remove = (r: Room) => {
    setDlg({
      title: `Xóa “${r.name}”?`,
      danger: true,
      confirmText: "Xóa",
      onConfirm: async () => { await deleteRoom(r.id); load() },
    })
  }
  return (
    <div className="grid lg:grid-cols-5 gap-5 items-start">
      <ConfirmDialog state={dlg} onClose={() => setDlg(null)} />
      <div className={`min-w-0 lg:col-span-2 ${card} p-5`}>
        <h2 className="font-bold text-gray-900 mb-1">{f.id ? "Sửa phòng" : "Thêm phòng bộ môn"}</h2>
        <p className="text-xs text-gray-500 mb-4">Giáo viên chọn phòng khi đăng ký mượn; hệ thống không cho hai lớp dùng cùng phòng ở cùng tiết.</p>
        <Err msg={error} />
        <div className="space-y-3">
          <div><label className={label} htmlFor="rm-name">Tên phòng *</label><input id="rm-name" className={field} value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="VD: Phòng thực hành Vật lí" /></div>
          <div><label className={label} htmlFor="rm-kind">Loại</label><select id="rm-kind" className={field} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{["Phòng học bộ môn", "Phòng thí nghiệm", "Phòng Tin học", "Phòng đa chức năng", "Nhà đa năng / sân tập", "Khác"].map((k) => <option key={k}>{k}</option>)}</select></div>
          <div><span className={label}>Dùng cho môn</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{subjects.map((s) => (
              <label key={s.id} className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-700 cursor-pointer"><input className="mt-0.5 accent-teal-700" type="checkbox" checked={(f.subjectIds || []).includes(s.id)} onChange={(e) => setF({ ...f, subjectIds: e.target.checked ? [...(f.subjectIds || []), s.id] : (f.subjectIds || []).filter((x) => x !== s.id) })} />{s.name}</label>
            ))}</div>
          </div>
          <div><label className={label} htmlFor="rm-note">Ghi chú</label><input id="rm-note" className={field} value={f.note || ""} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="VD: Tầng 2 nhà B, 45 chỗ" /></div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          {f.id && <button onClick={() => setF({ name: "", kind: "Phòng học bộ môn", subjectIds: [], note: "" })} className={btnGhost}>Hủy sửa</button>}
          <button onClick={save} disabled={!f.name?.trim()} className={btnPrimary}>{f.id ? "Lưu" : "Thêm phòng"}</button>
        </div>
      </div>
      <div className={`lg:col-span-3 ${card} overflow-hidden`}>
        <div className="px-5 py-4 border-b border-gray-100"><h2 className="font-bold text-gray-900">Danh sách phòng ({list?.length ?? 0})</h2></div>
        {list === null ? <p className="p-6 text-sm text-gray-500">Đang tải…</p> : list.length === 0 ? <div className="p-8 text-center"><p className="text-sm text-gray-500 mb-3">Chưa có phòng nào</p><button onClick={quickCreate} className="px-4 py-2 rounded-lg bg-[#14264b] hover:bg-[#1d3566] text-white text-sm font-semibold">Tạo nhanh 5 phòng thường gặp</button></div> : (
          <ul className="divide-y divide-gray-50">{list.map((r) => (
            <li key={r.id} className="px-4 sm:px-5 py-4 flex flex-wrap items-start justify-between gap-3 [&>div:first-child]:min-w-0">
              <div><div className="font-medium text-gray-900">{r.name} <span className="text-xs text-gray-500 font-normal">· {r.kind}</span>{r.subjectIds.length > 1 && <span className="ml-1.5 px-1.5 py-0.5 rounded text-xs font-bold bg-violet-100 text-violet-700" title="Thông tư 23/2024/TT-BGDĐT cho phép ghép phòng học bộ môn có chức năng tương đồng, phải bảo đảm đủ thiết bị và thời gian dạy học">Phòng ghép {r.subjectIds.length} môn</span>}</div>
                <div className="text-xs text-gray-500">{r.subjectIds.map((id) => subjects.find((s) => s.id === id)?.name).filter(Boolean).join(", ") || "Mọi môn"}{r.note ? ` · ${r.note}` : ""}</div></div>
              <div className="flex gap-1"><button onClick={() => setF(r)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200">Sửa</button><button onClick={() => remove(r)} className="px-2.5 py-1 rounded-lg text-xs font-semibold text-gray-500 hover:text-red-600 hover:bg-red-50">Xóa</button></div>
            </li>
          ))}</ul>
        )}
      </div>
    </div>
  )
}

// ĐỀ XUẤT MUA SẮM
const emptyItem = (subjectId = ""): ProposalItem => ({ name: "", subjectId, quantity: 1, estPrice: 0, reason: "" })

/** Form giáo viên / tổ trưởng gửi đề xuất + danh sách đề xuất của mình */
function ProposalForm({ subjects, initialItems, initialPurpose = "", onCancel, onDone }: { subjects: Subject[]; initialItems?: ProposalItem[]; initialPurpose?: string; onCancel: () => void; onDone: () => void }) {
  const { user } = useAuth()
  const scoped = !user?.isAdmin && (user?.subjects?.length || 0) > 0
  const allowedSubjects = scoped ? subjects.filter((s) => s.id === "dung-chung" || user!.subjects!.includes(s.id)) : subjects
  const defaultSubjectId = scoped ? (allowedSubjects[0]?.id || "") : ""
  const [purpose, setPurpose] = useState(initialPurpose)
  const [items, setItems] = useState<ProposalItem[]>(initialItems?.length ? initialItems : [emptyItem(defaultSubjectId)])
  const [sellerSearch, setSellerSearch] = useState<Record<number, SellerSearchResult>>({})
  const [sellerBusy, setSellerBusy] = useState<Record<number, boolean>>({})
  const [sellerErrors, setSellerErrors] = useState<Record<number, string>>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const setItem = (i: number, p: Partial<ProposalItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const searchSellers = async (i: number) => {
    const item = items[i]
    const query = item?.name.trim() || ""
    if (query.length < 2) return
    setSellerBusy({ ...sellerBusy, [i]: true }); setSellerErrors({ ...sellerErrors, [i]: "" })
    try {
      const result = await searchProposalSellers(query, item.subjectId)
      setSellerSearch({ ...sellerSearch, [i]: result })
    } catch (e) { setSellerErrors({ ...sellerErrors, [i]: e instanceof Error ? e.message : "Không tìm được nơi bán" }) }
    finally { setSellerBusy((v) => ({ ...v, [i]: false })) }
  }
  const send = async () => {
    setError(""); setBusy(true)
    try { await createProposal({ purpose, items: items.filter((x) => x.name.trim()) }); showToast("Đã gửi đề xuất mua sắm"); onDone() }
    catch (e) { setError(e instanceof Error ? e.message : "Lỗi") }
    finally { setBusy(false) }
  }
  return (
    <div className="border border-gray-100 rounded-md p-4 mb-3 space-y-3 bg-white">
      <Err msg={error} />
      {scoped && <p className="text-xs text-[#14264b] bg-[#14264b]/5 border border-[#14264b]/15 rounded-md px-3 py-2">Phạm vi đề xuất: <strong>Thiết bị dùng chung</strong> và các môn bạn được phân công phụ trách.</p>}
      <div><label className={label} htmlFor="pp-purpose">Mục đích</label><input id="pp-purpose" className={field} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="VD: Bổ sung thiết bị thực hành lớp 7" /></div>
      {items.map((it, i) => {
        const found = sellerSearch[i]?.query === it.name.trim() ? sellerSearch[i] : null
        return <div key={i} className="space-y-3 rounded-xl border border-slate-200 p-3 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
            <div className="sm:col-span-2"><label className={label}>Tên thiết bị *</label><input aria-label="Tên thiết bị" className={field} value={it.name} onChange={(e) => setItem(i, { name: e.target.value, equipmentId: null, sellerReference: undefined })} /></div>
            <div><label className={label}>Môn</label><select aria-label="Môn" className={field} value={it.subjectId} onChange={(e) => setItem(i, { subjectId: e.target.value, equipmentId: null, sellerReference: undefined })}>{!scoped && <option value="">—</option>}{allowedSubjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div><label className={label}>Số lượng</label><input aria-label="Số lượng" type="number" min={1} className={field} value={it.quantity} onChange={(e) => setItem(i, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></div>
            <div><label className={label}>Đơn giá dự kiến</label><input aria-label="Đơn giá dự kiến" type="number" min={0} className={field} value={it.estPrice} onChange={(e) => setItem(i, { estPrice: Math.max(0, Math.floor(Number(e.target.value) || 0)), sellerReference: undefined })} /></div>
            <div><label className={label}>Lý do</label><input aria-label="Lý do" className={field} value={it.reason} onChange={(e) => setItem(i, { reason: e.target.value })} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={sellerBusy[i] || it.name.trim().length < 2} onClick={() => searchSellers(i)} className="px-3 py-2 rounded-lg border border-[#cbd3e2] bg-[#f7f9fc] text-[#14264b] text-sm font-semibold disabled:opacity-50">{sellerBusy[i] ? "Đang tìm nơi bán…" : "Tìm 5 nơi bán & giá"}</button>
            {found && <span className="text-xs text-gray-500">Tra lúc {fmt(found.fetchedAt)} · giá tham khảo, cần xác nhận lại với nơi bán</span>}
          </div>
          {it.sellerReference && <p className="text-sm text-[#14264b]">Báo giá đã chọn · <a href={it.sellerReference.url} target="_blank" rel="noopener noreferrer" className="underline">{it.sellerReference.seller}</a> · {money(it.sellerReference.price)}</p>}
          {sellerErrors[i] && <p role="alert" className="text-sm text-rose-700">{sellerErrors[i]}</p>}
          {found && <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {found.offers.map((offer, n) => <article key={`${offer.url}-${n}`} className="rounded-lg border border-[#e5e2da] p-3 bg-[#fcfbf8]">
              <p className="font-semibold text-sm text-gray-900 break-words">{offer.title}</p>
              <p className="mt-1 text-xs text-gray-600">{offer.seller}{offer.rating ? ` · ★ ${offer.rating}${offer.reviews ? ` (${offer.reviews})` : ""}` : ""}</p>
              <p className="mt-2 text-lg font-bold tabular-nums text-[#14264b]">{money(offer.price)}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                <a href={offer.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">Xem giá và nơi bán</a>
                <button type="button" onClick={() => setItem(i, { estPrice: offer.price, sellerReference: { ...offer, fetchedAt: found.fetchedAt } })} className="font-semibold text-[#14264b] underline">Dùng giá này</button>
              </div>
            </article>)}
            {!found.offers.length && <p className="text-sm text-gray-600">Không tìm thấy kết quả có giá công khai cho tên này. Hãy thử tên cụ thể hơn hoặc nhập giá báo giá thủ công.</p>}
            {found.notice && <p className="sm:col-span-2 xl:col-span-3 text-xs text-amber-800">{found.notice}</p>}
          </div>}
        </div>
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => setItems([...items, emptyItem(defaultSubjectId)])} className="text-sm font-semibold text-[#14264b] hover:underline">+ Thêm dòng</button>
      </div>
      <div className="sticky bottom-0 sm:static bg-white sm:bg-transparent border-t sm:border-0 border-[#e5e2da] -mx-4 px-4 -mb-4 py-3 sm:mx-0 sm:px-0 sm:mb-0 sm:py-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] pr-20 sm:pr-0 flex flex-wrap items-center justify-end gap-2">
        <span className="text-sm w-full sm:w-auto">Dự kiến: <strong>{money(items.reduce((a, x) => a + x.quantity * x.estPrice, 0))}</strong></span>
        <button type="button" disabled={busy} onClick={onCancel} className={btnGhost}>Hủy</button>
        <button type="button" onClick={send} disabled={busy || !items.some((x) => x.name.trim())} className={btnPrimary}>{busy ? "Đang gửi…" : "Gửi đề xuất"}</button>
      </div>
    </div>
  )
}

export function MyProposals({ subjects }: { subjects: Subject[] }) {
  const [list, setList] = useState<Proposal[] | null>(null)
  const [open, setOpen] = useState(false)
  const load = useCallback(() => { fetchProposals(true).then((r) => setList(r.proposals)).catch(() => setList([])) }, [])
  useEffect(() => { load() }, [load])
  return (
    <div className={`${card} p-4 sm:p-5 mt-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div><h2 className="font-bold text-gray-900">Đề xuất mua sắm thiết bị</h2><p className="text-xs text-gray-500">Thiếu hoặc hỏng thiết bị cho bài dạy? Gửi đề xuất để Ban giám hiệu xem xét.</p></div>
        {!open && <button onClick={() => setOpen(true)} className={btnPrimary}>+ Đề xuất mới</button>}
      </div>
      {open && <ProposalForm subjects={subjects} onCancel={() => setOpen(false)} onDone={() => { setOpen(false); load() }} />}
      {list && list.length > 0 && (
        <ul className="divide-y divide-gray-50">{list.map((p) => (
          <li key={p.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2 text-sm">
            <div className="min-w-0"><div className="font-medium text-gray-900">{p.items.map((x) => `${x.name} ×${x.quantity}`).join(", ")}</div>
              <div className="text-xs text-gray-500">{fmt(p.createdAt)} · {money(p.total)}{p.decisionNote ? ` · BGH: ${p.decisionNote}` : ""}</div></div>
            <GenericStatusBadge status={p.status} tone={p.status === "Đã duyệt" ? "blue" : undefined} />
          </li>
        ))}</ul>
      )}
    </div>
  )
}

/** Trang quản trị: danh sách đề xuất, Ban giám hiệu duyệt, nhân viên thiết bị đánh dấu đã mua */
export function ProposalsTab({ subjects = [], onCreatePurchase, onOpenPurchase }: { subjects?: Subject[]; onCreatePurchase?: (p: Proposal) => void; onOpenPurchase?: (purchaseId: string) => void }) {
  const { user } = useAuth()
  const [d, setD] = useState<{ proposals: Proposal[]; canDecide: boolean } | null>(null)
  const [filter, setFilter] = useState("Chờ duyệt")
  const [createOpen, setCreateOpen] = useState(false)
  const [draftItems, setDraftItems] = useState<ProposalItem[] | undefined>(undefined)
  const [draftPurpose, setDraftPurpose] = useState("")
  const [sugOpen, setSugOpen] = useState(false)
  const [sugList, setSugList] = useState<ProposalSuggestion[] | null>(null)
  const [sugSel, setSugSel] = useState<Record<number, boolean>>({})
  const [sugQty, setSugQty] = useState<Record<number, number>>({})
  const [sugSrc, setSugSrc] = useState("")
  const [sugSubj, setSugSubj] = useState("")
  const [sugErr, setSugErr] = useState("")
  const [dlg, setDlg] = useState<{ kind: "decide"; p: Proposal; approve: boolean } | { kind: "bought"; p: Proposal } | { kind: "check"; p: Proposal } | null>(null)
  const [dlgNote, setDlgNote] = useState("")
  const [dlgBusy, setDlgBusy] = useState(false)
  const [dlgErr, setDlgErr] = useState("")
  const [error, setError] = useState("")
  const [shortage, setShortage] = useState<ShortageReport | null>(null)
  const [shortageBusy, setShortageBusy] = useState(false)
  const [shortageErr, setShortageErr] = useState("")
  const shortageReqRef = useRef(0)
  const [classCount, setClassCount] = useState(20)
  const load = useCallback(() => { fetchProposals().then(setD).catch((e) => setError(e.message)) }, [])
  const loadShortage = useCallback((cc: number) => {
    const reqId = ++shortageReqRef.current
    setShortageBusy(true); setShortageErr("")
    fetchShortages({ classCount: cc })
      .then((r) => { if (shortageReqRef.current === reqId) { setShortage(r); setShortageBusy(false) } })
      .catch((e) => { if (shortageReqRef.current === reqId) { setShortageErr(e instanceof Error ? e.message : "Không thể tải dự báo thiếu"); setShortageBusy(false) } })
  }, [])
  useEffect(() => { loadShortage(classCount) }, [classCount, loadShortage])
  useEffect(() => { load() }, [load])
  const submitDlg = async () => {
    if (!dlg) return
    setDlgBusy(true); setDlgErr("")
    try {
      if (dlg.kind === "decide") await decideProposal(dlg.p.id, dlg.approve, dlgNote)
      else if (dlg.kind === "check") await staffCheckProposal(dlg.p.id, dlgNote)
      else await markProposalPurchased(dlg.p.id, dlgNote)
      setDlg(null); load(); loadShortage(classCount)
    } catch (e) { setDlgErr(e instanceof Error ? e.message : "Lỗi") }
    finally { setDlgBusy(false) }
  }
  const openSuggest = async () => {
    setSugOpen(true); setSugErr(""); setSugList(null); setSugSrc(""); setSugSubj("")
    try {
      const list = await fetchProposalSuggestions()
      setSugList(list)
      const q: Record<number, number> = {}
      list.forEach((x, i) => { q[i] = x.quantity })
      setSugQty(q); setSugSel({})
    } catch (e) { setSugErr(e instanceof Error ? e.message : "Lỗi tải gợi ý"); setSugList([]) }
  }
  const decide = (p: Proposal, approve: boolean) => { setDlgNote(""); setDlgErr(""); setDlg({ kind: "decide", p, approve }) }
  const staffCheck = (p: Proposal) => { setDlgNote(p.staffCheck?.note || ""); setDlgErr(""); setDlg({ kind: "check", p }) }
  const bought = (p: Proposal) => { setDlgNote(""); setDlgErr(""); setDlg({ kind: "bought", p }) }
  if (!d) return <p className="text-sm text-gray-500">{error || "Đang tải…"}</p>
  const shown = d.proposals.filter((p) => !filter || p.status === filter)
  const total = shown.reduce((a, p) => a + p.total, 0)
  return (
    <div className="space-y-6">
      <Err msg={error} />
      {shortage?.seating && (
        <details open className={card}>
          <summary className="cursor-pointer px-5 py-4 font-semibold text-[#14264b]">
            Sĩ số mẫu · {shortage.seating.classes.length} lớp · {shortage.seating.students} học sinh
          </summary>
          <div className="px-5 pb-5">
            <p className="text-sm mb-3">Cần {shortage.seating.desks} bộ bàn ghế hai chỗ, làm tròn lên theo từng lớp. Đây là số liệu mô phỏng.
              {!shortage.seating.recorded && " Kho chưa ghi nhận bàn ghế học sinh nên chưa thể tính số bộ còn thiếu."}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[6,7,8,9].map(grade => (
                <table key={grade} className="w-full text-sm tabular-nums text-right">
                  <caption className="text-left font-semibold pb-2">Khối {grade}</caption>
                  <thead><tr><th className="text-left">Lớp</th><th>Sĩ số</th><th>Bộ bàn ghế</th></tr></thead>
                  <tbody>{shortage.seating?.classes.filter(c => c.className.startsWith(String(grade))).map(c => (
                    <tr key={c.className} className="border-t border-[#e5e2da]">
                      <th scope="row" className="text-left py-1.5 font-medium">{c.className}</th>
                      <td>{c.students}</td><td>{Math.ceil(c.students / 2)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              ))}
            </div>
          </div>
        </details>
      )}
      {shortageErr && (
        <div role="alert" className={`${card} px-5 py-3.5 bg-rose-50/60 border-rose-200 flex flex-wrap items-center justify-between gap-3 text-sm text-rose-800`}>
          <span>Không tải được dự báo thiếu thiết bị: {shortageErr}</span>
          <button type="button" disabled={shortageBusy} onClick={() => loadShortage(classCount)} className="px-3 py-1.5 rounded-md bg-white border border-rose-300 text-rose-800 font-semibold hover:bg-rose-50 disabled:opacity-50">
            {shortageBusy ? "Đang tải…" : "Thử lại"}
          </button>
        </div>
      )}
      {shortage && shortage.items.length > 0 && (() => {
        const netTotal = shortage.items.reduce((sum, x) => sum + Math.max(0, x.netShortage ?? x.needed), 0)
        const netItems = shortage.items.filter((x) => (x.netShortage ?? x.needed) > 0)
        return (
        <section className={`${card} overflow-hidden`}>
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#181a1f]">Đề xuất bổ sung thiết bị thiếu (bàn ghế, CSVC dùng chung &amp; thiết bị dạy học)</h2>
              <p className="text-sm text-[#555b66] mt-0.5">
                Phát hiện <strong>{shortage.totalShortageTypes}</strong> mục thiếu định mức ({shortage.sharedCount} thiết bị dùng chung, {shortage.teachingCount} thiết bị dạy học · cần mua thực tế <strong>{netTotal}</strong> đơn vị{netTotal !== shortage.totalUnitsNeeded ? ` / ${shortage.totalUnitsNeeded} trước khấu trừ` : ""}).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-sm text-[#555b66] flex items-center gap-1.5">
                <span>Số lớp:</span>
                <input type="number" min={1} max={60} value={classCount} onChange={(e) => setClassCount(Math.max(1, Math.min(60, Number(e.target.value) || 20)))} className="w-16 border border-[#d6d2c8] rounded-md px-2 py-1 text-sm bg-white tabular-nums" />
              </label>
              {!d.canDecide && (
                <button
                  type="button"
                  disabled={shortageBusy || !!shortageErr || netItems.length === 0}
                  onClick={() => {
                    setDraftItems(netItems.map((x) => ({ name: x.name, subjectId: x.subjectId, equipmentId: x.id, quantity: x.netShortage ?? x.needed, estPrice: 0, reason: x.reason })))
                    setDraftPurpose(`Bổ sung thiết bị thiếu cho ${classCount} lớp học (bàn ghế, thiết bị dùng chung & dạy học)`)
                    setCreateOpen(true)
                  }}
                  className={btnPrimary}
                >
                  {shortageBusy ? "Đang cập nhật…" : "Tạo đề xuất từ danh sách thiếu"}
                </button>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#e5e2da] text-[#555b66] bg-white">
                  <th className="py-2.5 px-4">Thiết bị</th>
                  <th className="py-2.5 px-3">Phân loại</th>
                  <th className="py-2.5 px-3 text-right">Còn tốt</th>
                  <th className="py-2.5 px-3 text-right">Đang sửa</th>
                  <th className="py-2.5 px-3 text-right">Đã duyệt mua</th>
                  <th className="py-2.5 px-3 text-right">Định mức</th>
                  <th className="py-2.5 px-3 text-right">Cần mua thực tế</th>
                  <th className="py-2.5 px-4">Lý do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede6]">
                {shortage.items.slice(0, 8).map((x) => {
                  const net = x.netShortage ?? x.needed
                  return (
                  <tr key={x.id}>
                    <td className="py-2.5 px-4 font-medium text-[#181a1f]">{x.name}</td>
                    <td className="py-2.5 px-3 text-[#555b66]">{x.category === "shared" ? "Dùng chung trường" : "Thiết bị dạy học"}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{x.qtyGood}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-amber-700">{x.qtyRepair ?? 0}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-blue-700">{x.orderedQty ?? 0}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{x.targetStock ?? "—"}</td>
                    <td className={`py-2.5 px-3 text-right font-semibold tabular-nums ${net > 0 ? "text-rose-700" : "text-green-700"}`}>{net > 0 ? `+${net}` : "0"}</td>
                    <td className="py-2.5 px-4 text-[#555b66]">{x.reason}</td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
        )
      })()}
      <div className="flex flex-wrap gap-2 items-center">
        {["Chờ duyệt", "Đã duyệt", "Đã mua", "Từ chối", ""].map((s) => (
          <button key={s || "all"} onClick={() => setFilter(s)} aria-pressed={filter === s} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === s ? "bg-[#14264b] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>
            {s || "Tất cả"} ({d.proposals.filter((p) => !s || p.status === s).length})
          </button>
        ))}
        {!createOpen && subjects.length > 0 ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-sm text-gray-500">Tổng dự kiến: <strong className="text-gray-800">{money(total)}</strong></span>
            {!d.canDecide && <button type="button" onClick={openSuggest} className={btnGhost}>Gợi ý từ kiểm kê &amp; TT38</button>}
            <button type="button" onClick={() => { setDraftItems(undefined); setDraftPurpose(""); setCreateOpen(true) }} className={btnPrimary}>+ Lập đề xuất</button>
          </div>
        ) : (
          <span className="ml-auto text-sm text-gray-500">Tổng dự kiến: <strong className="text-gray-800">{money(total)}</strong></span>
        )}
      </div>
      {createOpen && <ProposalForm subjects={subjects} initialItems={draftItems} initialPurpose={draftPurpose} onCancel={() => { setCreateOpen(false); setDraftItems(undefined) }} onDone={() => { setCreateOpen(false); setDraftItems(undefined); load(); loadShortage(classCount) }} />}
      {sugOpen && (() => {
        const list = sugList || []
        const subjOpts = [...new Set(list.map((x) => x.mon ? `mon:${x.mon}` : x.subjectId ? `id:${x.subjectId}` : "").filter(Boolean))]
        const filtered = list.map((x, i) => ({ x, i })).filter(({ x }) => (!sugSrc || (x.sources || [x.source]).includes(sugSrc)) && (!sugSubj || (sugSubj.startsWith("mon:") ? x.mon === sugSubj.slice(4) : x.subjectId === sugSubj.slice(3))))
        const picked = list.map((x, i) => ({ x, i })).filter(({ i }) => sugSel[i])
        const estSum = picked.reduce((a, { x, i }) => a + (sugQty[i] || x.quantity) * x.estPrice, 0)
        const noPriceCount = filtered.filter(({ x }) => !x.estPrice).length
        return (
          <div role="dialog" aria-modal="true" aria-labelledby="sug-dlg-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape") setSugOpen(false) }} onClick={(e) => { if (e.target === e.currentTarget) setSugOpen(false) }}>
            <div className="bg-white rounded-lg shadow-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-2">
                <h3 id="sug-dlg-title" className="text-base font-bold text-gray-900">Gợi ý đề xuất mua sắm</h3>
                <button type="button" onClick={() => setSugOpen(false)} aria-label="Đóng" className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-gray-100 text-gray-500">✕</button>
              </div>
              <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap gap-2 items-center bg-gray-50">
                <select aria-label="Lọc theo nguồn" className="border border-[#e5e2da] rounded-lg px-3.5 py-2.5 text-sm bg-white" value={sugSrc} onChange={(e) => setSugSrc(e.target.value)}>
                  <option value="">Mọi nguồn</option>
                  {["TT38 thiếu", "TT38 chưa có", "Hỏng chưa sửa", "Kiểm kê thiếu", "Hóa chất/vật tư thiếu"].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select aria-label="Lọc theo môn" className="border border-[#e5e2da] rounded-lg px-3.5 py-2.5 text-sm bg-white" value={sugSubj} onChange={(e) => setSugSubj(e.target.value)}>
                  <option value="">Mọi môn</option>
                  {subjOpts.map((k) => <option key={k} value={k}>{k.startsWith("mon:") ? k.slice(4) : (subjects.find((s) => s.id === k.slice(3))?.name || k.slice(3))}</option>)}
                </select>
                <span className="ml-auto text-xs text-gray-600">Đã chọn: <strong>{picked.length}</strong> dòng · Dự kiến: <strong>{money(estSum)}</strong></span>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                <Err msg={sugErr} />
                {sugList === null ? <p className="text-sm text-gray-500">Đang tải gợi ý…</p> : filtered.length === 0 ? <p className="text-sm text-gray-500">Không có dòng gợi ý phù hợp.</p> : (
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-gray-50"><tr><th className={th}><span className="sr-only">Chọn</span></th><th className={th}>Thiết bị</th><th className={th}>Nguồn &amp; lý do</th><th className={`${th} text-right`}>SL</th><th className={`${th} text-right`}>Đơn giá</th></tr></thead>
                    <tbody className="divide-y divide-gray-50">
                      {filtered.map(({ x, i }) => (
                        <tr key={i}>
                          <td className="px-2 py-2"><input type="checkbox" aria-label={`Chọn ${x.name}`} checked={!!sugSel[i]} onChange={(e) => setSugSel({ ...sugSel, [i]: e.target.checked })} /></td>
                          <td className="px-2 py-2 font-medium text-gray-900">{x.name}{x.mon ? <div className="text-xs text-gray-500">{x.mon}</div> : null}</td>
                          <td className="px-2 py-2 text-xs text-gray-600"><span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold mr-1">{(x.sources || [x.source]).join(", ")}</span>{x.reason}</td>
                          <td className="px-2 py-2 text-right"><input type="number" min={1} aria-label={`Số lượng ${x.name}`} className="w-20 border border-[#e5e2da] rounded-lg px-2 py-1 text-sm text-right" value={sugQty[i] ?? x.quantity} onChange={(e) => setSugQty({ ...sugQty, [i]: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></td>
                          <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap text-xs">{x.estPrice ? money(x.estPrice) : <span className="text-gray-500 italic">chưa có giá</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="px-5 py-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                {picked.length > 30 ? <span className="text-xs text-rose-600 font-medium">Mỗi đề xuất tối đa 30 dòng ({picked.length}/30), hãy bỏ bớt để chia đợt.</span> : <span className="text-xs text-gray-500">{noPriceCount > 0 ? `${noPriceCount} dòng chưa có giá, cần nhập giá trước khi gửi. ` : ""}Chọn xong sẽ điền sẵn vào form để bạn kiểm tra trước khi gửi.</span>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setSugOpen(false)} className={btnGhost}>Đóng</button>
                  <button
                    type="button"
                    disabled={picked.length === 0 || picked.length > 30}
                    onClick={() => {
                      setDraftItems(picked.map(({ x, i }) => ({ name: x.name, subjectId: x.subjectId, equipmentId: x.equipmentId, quantity: sugQty[i] || x.quantity, estPrice: x.estPrice, reason: x.reason })))
                      setDraftPurpose("Bổ sung thiết bị theo kết quả kiểm kê và danh mục TT38")
                      setSugOpen(false); setCreateOpen(true)
                    }}
                    className={btnPrimary}
                  >
                    Đưa vào đề xuất ({picked.length})
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}
      {dlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="prop-dlg-title" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === "Escape" && !dlgBusy) setDlg(null) }} onClick={(e) => { if (e.target === e.currentTarget && !dlgBusy) setDlg(null) }}>
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
            <h3 id="prop-dlg-title" className="text-base font-bold text-gray-900">
              {dlg.kind === "decide" ? (dlg.approve ? "Duyệt đề xuất mua sắm" : "Không duyệt đề xuất mua sắm") : dlg.kind === "check" ? "Đối chiếu tồn kho & báo giá" : "Đánh dấu đã mua sắm"}
            </h3>
            <div>
              <label htmlFor="prop-dlg-note" className="block text-xs font-medium text-gray-700 mb-1">
                {dlg.kind === "decide" ? (dlg.approve ? "Ý kiến khi duyệt (có thể để trống)" : "Lý do không duyệt") : dlg.kind === "check" ? "Ghi chú đối chiếu tồn kho, báo giá (tự động chụp số liệu kho & cảnh báo mua trùng)" : "Ghi chú mua sắm (số hợp đồng, ngày giao…)"}
              </label>
              <input id="prop-dlg-note" className={field} value={dlgNote} onChange={(e) => setDlgNote(e.target.value)} />
            </div>
            {dlgErr && <div className="text-xs text-rose-600 font-medium">{dlgErr}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={dlgBusy} onClick={() => setDlg(null)} className={btnGhost}>Hủy</button>
              <button type="button" disabled={dlgBusy} onClick={submitDlg} className={btnPrimary}>{dlgBusy ? "Đang xử lý…" : "Xác nhận"}</button>
            </div>
          </div>
        </div>
      )}
      {!d.canDecide && <p className="text-xs text-gray-500">Duyệt hoặc không duyệt do Ban giám hiệu thực hiện. Sau khi mua về, đánh dấu “Đã mua” và lập phiếu Ghi tăng.</p>}
      <div className={`${card} overflow-hidden`}>
        {shown.length === 0 ? <EmptyState title="Chưa có đề xuất nào" hint="Các đề xuất mua sắm thiết bị sẽ hiển thị tại đây." action={!d.canDecide ? <button onClick={() => { setDraftItems(undefined); setDraftPurpose(""); setCreateOpen(true) }} className={btnPrimary}>+ Lập đề xuất</button> : undefined} /> : (
          <ul className="divide-y divide-gray-50">{shown.map((p) => (
            <li key={p.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><div className="font-medium text-gray-900">{p.userName} <span className="text-xs text-gray-500 font-normal">· {fmt(p.createdAt)}</span></div>{p.purpose && <div className="text-sm text-gray-600">{p.purpose}</div>}</div>
                <GenericStatusBadge status={p.status} tone={p.status === "Đã duyệt" ? "blue" : undefined} />
              </div>
              {(() => {
                const steps = [
                  { label: "1. Đề xuất", done: true },
                  { label: "2. Tổ CM", done: (p.headReviews || []).length > 0 || p.status !== "Chờ duyệt" },
                  { label: "3. Đối chiếu kho", done: !!p.staffCheck || p.status !== "Chờ duyệt" },
                  { label: "4. BGH duyệt", done: ["Đã duyệt", "Đã mua"].includes(p.status) },
                  { label: "5. Đã mua", done: p.status === "Đã mua" },
                  { label: "6. Nhập kho", done: !!p.purchaseId },
                ]
                return (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    {steps.map((st) => (
                      <span key={st.label} className={`px-2 py-0.5 rounded-full border font-medium ${st.done ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-gray-50 border-gray-200 text-gray-500"}`}>{st.done ? "✓ " : ""}{st.label}</span>
                    ))}
                  </div>
                )
              })()}
              {(p.duplicateWarnings?.length || 0) > 0 && (
                <div className="mt-2 rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                  <strong>Cảnh báo mua trùng:</strong>{" "}
                  {p.duplicateWarnings!.map((w) => `${w.name} (trùng ${w.matches.length} đề xuất đang mở: ${w.matches.map((m) => `${m.userName} – ${m.status}`).join(", ")})`).join("; ")}
                </div>
              )}
              {p.staffCheck && (
                <div className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5">
                  <strong>Đã đối chiếu kho</strong> ({p.staffCheck.by} · {fmt(p.staffCheck.at)}){p.staffCheck.note ? `: ${p.staffCheck.note}` : ""}
                  {p.staffCheck.stockSnapshot?.length > 0 && (
                    <span className="ml-2 text-slate-500">[{p.staffCheck.stockSnapshot.map((s) => `${s.name}: tốt ${s.qtyGood}/hỏng ${s.qtyBroken}`).join("; ")}]</span>
                  )}
                </div>
              )}
              <table className="w-full text-sm mt-2"><tbody>{p.items.map((it, i) => (
                <tr key={i} className="border-t border-gray-50"><td className="py-1.5">{it.name}{it.reason && <span className="block text-xs text-gray-500">{it.reason}</span>}{it.sellerReference && <a className="block text-sm text-blue-700 underline" href={it.sellerReference.url} target="_blank" rel="noopener noreferrer">Báo giá · {it.sellerReference.seller}</a>}</td><td className="py-1.5 text-right tabular-nums whitespace-nowrap">{it.quantity} × {money(it.estPrice)}</td><td className="py-1.5 text-right tabular-nums font-semibold whitespace-nowrap w-32">{money(it.quantity * it.estPrice)}</td></tr>
              ))}</tbody></table>
              <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                <span className="text-xs text-gray-500">{p.decidedBy ? `BGH: ${p.decidedBy}${p.decisionNote ? ` – ${p.decisionNote}` : ""}` : ""}{p.purchaseNote ? ` · Mua: ${p.purchaseNote}` : ""}</span>
                <div className="flex flex-wrap gap-2">
                  {p.status === "Chờ duyệt" && user?.isEquipment && <button onClick={() => staffCheck(p)} className={btnGhost}>{p.staffCheck ? "Cập nhật đối chiếu kho" : "Đối chiếu tồn kho"}</button>}
                  {p.status === "Chờ duyệt" && d.canDecide && <><button onClick={() => decide(p, false)} className={btnGhost}>Không duyệt</button><button onClick={() => decide(p, true)} className={btnPrimary}>Duyệt</button></>}
                  {p.status === "Đã duyệt" && (user?.isEquipment
                    ? <button onClick={() => bought(p)} className={btnPrimary}>Đánh dấu đã mua</button>
                    : <span className="text-xs text-gray-500 self-center">Chờ nhân viên thiết bị đánh dấu đã mua</span>)}
                  {p.status === "Đã mua" && (p.purchaseId
                    ? (user?.isEquipment
                      ? <button onClick={() => onOpenPurchase?.(p.purchaseId!)} className={btnGhost}>Xem phiếu nhập</button>
                      : <span className="text-xs text-emerald-700 font-medium self-center">Đã lập phiếu nhập</span>)
                    : (user?.isEquipment && <button onClick={() => onCreatePurchase?.(p)} className={btnPrimary}>Lập phiếu nhập</button>))}
                </div>
              </div>
            </li>
          ))}</ul>
        )}
      </div>
    </div>
  )
}
