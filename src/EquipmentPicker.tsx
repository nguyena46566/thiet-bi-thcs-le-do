import { useId, useMemo, useRef, useState } from "react"
import { ChevronDown, Search } from "lucide-react"
import type { Equipment } from "./api"
import type { Subject } from "./Inventory"
import { matchesEquipment } from "./equipmentSearch"

export function EquipmentPicker({ id, inventory, subjects, value, onChange, disabled = false }: {
  id: string
  inventory: Equipment[]
  subjects: Subject[]
  value: string
  onChange: (id: string) => void
  disabled?: boolean
}) {
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [display, setDisplay] = useState("")
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(-1)
  const selected = inventory.find(e => e.id === value)
  const subjectNames = useMemo(() => new Map(subjects.map(s => [s.id, s.name])), [subjects])
  const results = useMemo(() => {
    return inventory.filter(e => matchesEquipment(e, query, subjectNames.get(e.subjectId)))
  }, [inventory, query, subjectNames])

  const close = () => { setOpen(false); setActive(-1); setQuery("") }
  const show = () => {
    setDisplay(selected?.name || "")
    setQuery("")
    setActive(-1)
    setOpen(true)
  }
  const choose = (e: Equipment) => {
    onChange(e.id)
    setDisplay(e.name)
    close()
  }
  const move = (step: number) => {
    if (!results.length) return
    const next = active < 0 ? (step > 0 ? 0 : results.length - 1) : Math.max(0, Math.min(results.length - 1, active + step))
    setActive(next)
    const option = list.current?.querySelector<HTMLElement>(`[data-option-index="${next}"]`)
    if (option && list.current) {
      const box = list.current
      if (option.offsetTop < box.scrollTop) box.scrollTop = option.offsetTop
      else if (option.offsetTop + option.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = option.offsetTop + option.offsetHeight - box.clientHeight
    }
  }

  return <div className="relative min-w-0">
    <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-[22px] -translate-y-1/2 size-4 text-slate-500" />
    <input ref={input} id={id} type="text" role="combobox" autoComplete="off" disabled={disabled}
      aria-required="true" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
      className="ui-field w-full min-w-0 pl-9 pr-9" placeholder="Gõ tên, mã hoặc vị trí thiết bị…"
      value={open ? display : selected?.name || ""}
      onFocus={e => { show(); e.currentTarget.select() }}
      onClick={() => { if (!open) show() }}
      onBlur={close}
      onChange={e => {
        setDisplay(e.target.value); setQuery(e.target.value); setActive(-1)
        if (value) onChange("")
        if (!open) setOpen(true)
        if (list.current) list.current.scrollTop = 0
      }}
      onKeyDown={e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault()
          if (!open) show()
          else move(e.key === "ArrowDown" ? 1 : -1)
        } else if (e.key === "Enter" && open && active >= 0 && results[active]) {
          e.preventDefault(); choose(results[active])
        } else if (e.key === "Escape" && open) {
          e.preventDefault(); close()
        }
      }} />
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-[22px] -translate-y-1/2 size-4 text-slate-500" />
    {open && <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg">
      <div className="border-b border-slate-100 px-3 py-2 text-xs text-slate-600" role="status">{results.length} thiết bị phù hợp</div>
      <div ref={list} id={listId} role="listbox" aria-label="Thiết bị" className="relative max-h-64 overflow-y-auto overscroll-contain p-1">
        {results.map((e, index) => <div key={e.id} id={`${listId}-${index}`} data-option-index={index} role="option"
          aria-selected={value === e.id} onMouseDown={event => event.preventDefault()} onClick={() => choose(e)}
          className={`cursor-pointer rounded-md px-3 py-2 text-sm ${active === index ? "bg-teal-50 text-teal-900" : "text-slate-800 hover:bg-slate-50"}`}>
          <div className="font-semibold break-words">{e.name}</div>
          <div className="text-xs text-slate-600 break-words">{[subjectNames.get(e.subjectId), e.id, e.location].filter(Boolean).join(" · ")} · Tốt {e.qtyGood}, hỏng {e.qtyBroken}, mất {e.qtyLost}</div>
        </div>)}
        {!results.length && <div className="px-3 py-4 text-sm text-slate-600">Không tìm thấy thiết bị. Hãy thử tên, mã hoặc vị trí khác.</div>}
      </div>
    </div>}
  </div>
}
