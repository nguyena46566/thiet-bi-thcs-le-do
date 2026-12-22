import { useRef, useState } from "react"
import { saveAsset, saveLot, type Asset, type Equipment, type EquipmentLot } from "./api"

type Props = {
  rows: Equipment[]
  onPrint: (rows: (Equipment & { assetCode: string })[]) => void
  onUpdate: (asset: Asset) => void
}

const button = "rounded-lg border border-gray-300 px-3 py-2 font-semibold text-[#14264b] disabled:opacity-50"
const field = "block w-full rounded-lg border border-gray-400 px-3 py-2 mt-1"

export function AssetLabels({ rows, onPrint, onUpdate }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState("")
  const [draft, setDraft] = useState({ id: "", serialNo: "", location: "" })
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const equipment = rows.filter(e => !e.kind || e.kind === "Thiết bị")
  const eq = equipment.find(e => e.id === selected)
  const assets = eq?.assets || []
  const choose = (row?: Equipment) => {
    select(row?.id || "")
    setDraft({ id: "", serialNo: "", location: row?.location || "" })
    setMessage("")
  }
  const print = (items: Asset[]) => {
    if (eq) onPrint(items.map(a => ({ ...eq, location: a.location, assetCode: a.id, name: eq.name + " · " + a.serialNo })))
  }
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!eq || busy) return
    setBusy(true)
    try {
      const saved = await saveAsset(eq.id, draft)
      onUpdate(saved)
      choose(eq)
      setMessage("Đã lưu " + saved.id)
    } catch (err) { setMessage(err instanceof Error ? err.message : "Không lưu được tem.") }
    finally { setBusy(false) }
  }
  return <>
    <button className={button} disabled={!equipment.length} onClick={() => { choose(equipment[0]); dialog.current?.showModal() }}>QR từng chiếc</button>
    <dialog ref={dialog} className="m-auto rounded-xl p-5 w-[min(94vw,640px)] max-h-[88dvh] overflow-y-auto backdrop:bg-black/40" aria-labelledby="asset-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="asset-title" className="text-xl font-bold">Tem QR từng chiếc</h2>
        <button className={button} onClick={() => dialog.current?.close()}>Đóng</button>
      </div>
      <p className="my-3">Mỗi chiếc chỉ cấp mã một lần. Khi thay tem, chọn In lại.</p>
      <label>Thiết bị trong kết quả tìm kiếm
        <select className={field} value={selected} disabled={busy} onChange={ev => choose(equipment.find(e => e.id === ev.target.value))}>
          {equipment.map(e => <option value={e.id} key={e.id}>{e.name} · {e.id}</option>)}
        </select>
      </label>
      {eq && <form onSubmit={submit} className="my-4 space-y-3">
        <label className="block">Số tài sản hoặc sê-ri
          <input className={field} required maxLength={80} value={draft.serialNo} onChange={e => setDraft({ ...draft, serialNo: e.target.value })} />
        </label>
        <label className="block">Vị trí
          <input className={field} required maxLength={120} value={draft.location} onChange={e => setDraft({ ...draft, location: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} className="rounded-lg bg-[#14264b] text-white px-4 py-2 font-semibold">{draft.id ? "Lưu thay đổi" : "Cấp mã riêng"}</button>
          {draft.id && <button type="button" className={button} onClick={() => choose(eq)}>Hủy sửa</button>}
          {!!assets.length && <button type="button" className={button} onClick={() => print(assets)}>In tất cả ({assets.length})</button>}
        </div>
        <p role="status">{message}</p>
      </form>}
      {assets.map(a => <div key={a.id} className="flex flex-wrap gap-2 items-center border-t py-3">
        <div className="flex-1 min-w-36 break-words">
          <a href={"#thiet-bi/" + a.equipmentId + "/" + a.id} className="font-bold underline">{a.id}</a>
          <p>{a.serialNo} · {a.location}</p>
        </div>
        <button className={button} disabled={busy} onClick={() => { setDraft(a); setMessage("Đang sửa " + a.id) }}>Sửa</button>
        <button className={button} onClick={() => print([a])}>In lại</button>
      </div>)}
    </dialog>
  </>
}

const vnToIsoDate = (v: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : "" }

export function LotLabels({ rows, onPrint, onSaved }: {
  rows: Equipment[]
  onPrint: (rows: (Equipment & { assetCode: string })[]) => void
  onSaved: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState("")
  const [draft, setDraft] = useState({ id: "", code: "", qtyInitial: 1, qtyConsumed: 0, expiry: "", supplier: "", note: "" })
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const items = rows.filter((e) => e.kind === "Hóa chất" || e.kind === "Vật tư tiêu hao")
  const eq = items.find((e) => e.id === selected) || items[0]
  const lots = eq?.lots || []
  const reset = (row?: Equipment) => {
    select(row?.id || "")
    setDraft({ id: "", code: "", qtyInitial: 1, qtyConsumed: 0, expiry: "", supplier: "", note: "" })
    setMessage("")
  }
  const print = (list: EquipmentLot[]) => {
    if (eq) onPrint(list.map((l) => ({ ...eq, assetCode: l.code, name: eq.name + (l.expiry ? " · HSD " + l.expiry : "") })))
  }
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!eq || busy) return
    setBusy(true)
    try {
      const body = draft.id
        ? { id: draft.id, qtyInitial: draft.qtyInitial, qtyConsumed: draft.qtyConsumed, expiry: draft.expiry, supplier: draft.supplier, note: draft.note }
        : { ...(draft.code.trim() ? { code: draft.code.trim().toUpperCase() } : {}), qtyInitial: draft.qtyInitial, qtyConsumed: draft.qtyConsumed, expiry: draft.expiry, supplier: draft.supplier, note: draft.note }
      const saved = await saveLot(eq.id, body)
      onSaved()
      setDraft({ id: "", code: "", qtyInitial: 1, qtyConsumed: 0, expiry: "", supplier: "", note: "" })
      setMessage("Đã lưu lô " + saved.code)
    } catch (err) { setMessage(err instanceof Error ? err.message : "Không lưu được lô.") }
    finally { setBusy(false) }
  }
  return <>
    <button className={button} disabled={!items.length} onClick={() => { reset(items[0]); dialog.current?.showModal() }}>Lô vật tư / QR</button>
    <dialog ref={dialog} className="m-auto rounded-xl p-5 w-[min(94vw,680px)] max-h-[88dvh] overflow-y-auto backdrop:bg-black/40" aria-labelledby="lot-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="lot-title" className="text-xl font-bold">Lô hóa chất / vật tư tiêu hao</h2>
        <button type="button" className={button} onClick={() => dialog.current?.close()}>Đóng</button>
      </div>
      <p className="my-3 text-sm text-gray-600">Sổ theo dõi chi tiết theo từng lô (nhập, tiêu hao, còn lại, hạn dùng). Không tự cộng vào tổng tồn kho chung.</p>
      <label className="block">Vật tư / hóa chất
        <select className={field} value={eq?.id || ""} disabled={busy} onChange={(ev) => reset(items.find((e) => e.id === ev.target.value))}>
          {items.map((e) => <option value={e.id} key={e.id}>{e.name} · {e.unit || "đơn vị"}</option>)}
        </select>
      </label>
      {eq && <form onSubmit={submit} className="my-4 space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block">Mã lô {draft.id ? "(cố định)" : "(bỏ trống tự cấp LO-...)"}
            <input className={field} disabled={!!draft.id || busy} maxLength={60} placeholder="VD: LO-202612-01" value={draft.id || draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} />
          </label>
          <label className="block">Hạn sử dụng
            <input type="date" className={field} disabled={busy} value={draft.expiry} onChange={(e) => setDraft({ ...draft, expiry: e.target.value })} />
          </label>
          <label className="block">Số lượng nhập * ({eq.unit || "đơn vị"})
            <input type="number" min={1} required className={field} disabled={busy} value={draft.qtyInitial} onChange={(e) => setDraft({ ...draft, qtyInitial: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
          </label>
          <label className="block">Tổng đã tiêu hao (còn {Math.max(0, draft.qtyInitial - draft.qtyConsumed)})
            <input type="number" min={0} max={draft.qtyInitial} className={field} disabled={busy} value={draft.qtyConsumed} onChange={(e) => setDraft({ ...draft, qtyConsumed: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
          </label>
          <label className="block">Nhà cung cấp
            <input className={field} maxLength={150} disabled={busy} value={draft.supplier} onChange={(e) => setDraft({ ...draft, supplier: e.target.value })} />
          </label>
          <label className="block">Ghi chú
            <input className={field} maxLength={300} disabled={busy} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || draft.qtyConsumed > draft.qtyInitial} className="rounded-lg bg-[#14264b] text-white px-4 py-2 font-semibold disabled:opacity-50">{draft.id ? "Lưu thay đổi" : "Tạo lô mới"}</button>
          {draft.id && <button type="button" className={button} onClick={() => reset(eq)}>Hủy sửa</button>}
          {!!lots.length && <button type="button" className={button} onClick={() => print(lots)}>In tất cả ({lots.length})</button>}
        </div>
        <p role="status">{message}</p>
      </form>}
      {lots.map((l) => <div key={l.id} className="flex flex-wrap gap-2 items-center border-t py-3">
        <div className="flex-1 min-w-40 break-words text-sm">
          <a href={"#thiet-bi/" + l.equipmentId + "/" + l.code} className="font-bold underline">{l.code}</a>
          <p>Nhập {l.qtyInitial} · Tiêu hao {l.qtyConsumed} · <strong>Còn {l.qtyRemaining}</strong> {eq?.unit || ""}{l.expiry ? ` · HSD ${l.expiry}` : ""}</p>
          {(l.supplier || l.note) && <p className="text-xs text-gray-500">{[l.supplier, l.note].filter(Boolean).join(" · ")}</p>}
        </div>
        <button type="button" className={button} disabled={busy} onClick={() => { setDraft({ id: l.id, code: l.code, qtyInitial: l.qtyInitial, qtyConsumed: l.qtyConsumed, expiry: vnToIsoDate(l.expiry), supplier: l.supplier || "", note: l.note || "" }); setMessage("Đang sửa " + l.code) }}>Sửa</button>
        <button type="button" className={button} onClick={() => print([l])}>In QR lô</button>
      </div>)}
    </dialog>
  </>
}
