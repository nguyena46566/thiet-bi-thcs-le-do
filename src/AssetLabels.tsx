import { useRef, useState } from "react"
import { saveAsset, type Asset, type Equipment } from "./api"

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
