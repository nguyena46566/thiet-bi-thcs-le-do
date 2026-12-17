import { useEffect, useRef, useState } from "react"

export interface ConfirmDialogState {
  title: string
  message?: string
  inputLabel?: string
  inputDefault?: string
  inputPlaceholder?: string
  required?: boolean
  danger?: boolean
  confirmText?: string
  infoOnly?: boolean
  onConfirm?: (value: string) => Promise<void> | void
}

export function ConfirmDialog({ state, onClose }: { state: ConfirmDialogState | null; onClose: () => void }) {
  const [val, setVal] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!state) return
    setVal(state.inputDefault ?? "")
    setErr("")
    setBusy(false)
    setTimeout(() => {
      if (state.inputLabel !== undefined) inputRef.current?.focus()
      else btnRef.current?.focus()
    }, 20)
  }, [state])

  if (!state) return null

  const submit = async () => {
    if (state.infoOnly || !state.onConfirm) { onClose(); return }
    if (state.required && !val.trim()) { setErr("Vui lòng nhập nội dung"); return }
    setBusy(true); setErr("")
    try {
      await state.onConfirm(val.trim())
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Đã xảy ra lỗi")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dlg-title"
      className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose() }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}
    >
      <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-5 space-y-3">
        <h3 id="confirm-dlg-title" className="text-base font-bold text-gray-900">{state.title}</h3>
        {state.message && <p className={`text-sm ${state.infoOnly ? "text-rose-600 font-medium" : "text-gray-600"}`}>{state.message}</p>}
        {state.inputLabel !== undefined && (
          <div>
            <label htmlFor="confirm-dlg-input" className="block text-xs font-medium text-gray-700 mb-1">{state.inputLabel}</label>
            <input
              ref={inputRef}
              id="confirm-dlg-input"
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3670]/50"
              placeholder={state.inputPlaceholder}
              value={val}
              onChange={(e) => setVal(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !busy) submit() }}
            />
          </div>
        )}
        {err && <div role="alert" className="text-xs text-rose-600 font-medium">{err}</div>}
        <div className="flex justify-end gap-2 pt-1">
          {!state.infoOnly && (
            <button type="button" disabled={busy} onClick={onClose} className="min-h-[40px] px-3.5 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Hủy
            </button>
          )}
          <button
            ref={btnRef}
            type="button"
            disabled={busy}
            onClick={submit}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-white text-sm font-semibold disabled:opacity-50 ${state.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-[#1a3670] hover:bg-[#142a57]"}`}
          >
            {busy ? "Đang xử lý…" : state.infoOnly ? "Đóng" : (state.confirmText || "Xác nhận")}
          </button>
        </div>
      </div>
    </div>
  )
}
