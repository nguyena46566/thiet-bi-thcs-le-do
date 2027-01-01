import { useEffect, useState } from "react"
import { useDialogFocus } from "./useDialogFocus"

export interface ConfirmDialogState {
  title: string
  message?: string
  inputLabel?: string
  inputType?: "text" | "password" | "number"
  inputDefault?: string
  inputPlaceholder?: string
  multiline?: boolean
  minLength?: number
  required?: boolean
  danger?: boolean
  confirmText?: string
  altText?: string
  onAlt?: () => Promise<void> | void
  infoOnly?: boolean
  onConfirm?: (value: string) => Promise<void> | void
}

export function ConfirmDialog({ state, onClose }: { state: ConfirmDialogState | null; onClose: () => void }) {
  const [val, setVal] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const dialogRef = useDialogFocus<HTMLDivElement>(!!state, () => { if (!busy) onClose() })

  useEffect(() => {
    if (!state) return
    setVal(state.inputDefault ?? "")
    setErr("")
    setBusy(false)
  }, [state])

  if (!state) return null

  const submit = async () => {
    if (state.infoOnly || !state.onConfirm) { onClose(); return }
    const trimmed = val.trim()
    if (state.required && !trimmed) { setErr("Vui lòng nhập nội dung"); return }
    if (state.minLength && trimmed.length < state.minLength) { setErr(`Cần tối thiểu ${state.minLength} ký tự`); return }
    setBusy(true); setErr("")
    try {
      await state.onConfirm(trimmed)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Đã xảy ra lỗi")
    } finally {
      setBusy(false)
    }
  }

  const runAlt = async () => {
    if (!state.onAlt) return
    setBusy(true); setErr("")
    try {
      await state.onAlt()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Đã xảy ra lỗi")
    } finally {
      setBusy(false)
    }
  }

  const inputCls = "w-full border border-slate-300 rounded-md px-4 py-3 text-sm focus:outline-none focus:border-[#14264b] focus:ring-1 focus:ring-[#14264b]"

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dlg-title"
      className="fixed inset-0 z-[70] bg-slate-900/45 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}
    >
      <div className="bg-white rounded-lg border border-slate-200 shadow-lg max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 space-y-3">
        <h3 id="confirm-dlg-title" className="text-base font-bold text-gray-900">{state.title}</h3>
        {state.message && <p className={`text-sm whitespace-pre-line ${state.infoOnly ? "text-rose-600 font-medium" : "text-gray-600"}`}>{state.message}</p>}
        {state.inputLabel !== undefined && (
          <div>
            <label htmlFor="confirm-dlg-input" className="block text-xs font-medium text-gray-700 mb-1">{state.inputLabel}</label>
            {state.multiline ? (
              <textarea
                data-dialog-autofocus
                id="confirm-dlg-input"
                rows={3}
                className={inputCls}
                placeholder={state.inputPlaceholder}
                value={val}
                onChange={(e) => setVal(e.target.value)}
              />
            ) : (
              <input
                data-dialog-autofocus
                id="confirm-dlg-input"
                type={state.inputType || "text"}
                className={inputCls}
                placeholder={state.inputPlaceholder}
                value={val}
                onChange={(e) => setVal(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !busy) submit() }}
              />
            )}
          </div>
        )}
        {err && <div role="alert" className="text-xs text-rose-600 font-medium">{err}</div>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {!state.infoOnly && (
            <button data-dialog-autofocus={state.danger && state.inputLabel === undefined ? true : undefined} type="button" disabled={busy} onClick={onClose} className="min-h-[38px] px-3.5 py-2 rounded-md border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Hủy
            </button>
          )}
          {state.altText && state.onAlt && (
            <button type="button" disabled={busy} onClick={runAlt} className="min-h-[38px] px-3.5 py-2 rounded-md border border-[#14264b] text-sm font-semibold text-[#14264b] hover:bg-[#14264b]/5">
              {state.altText}
            </button>
          )}
          <button
            data-dialog-autofocus={state.inputLabel === undefined && !state.danger ? true : undefined}
            type="button"
            disabled={busy}
            onClick={submit}
            className={`min-h-[38px] px-3.5 py-2 rounded-md text-white text-sm font-semibold disabled:opacity-50 ${state.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-[#14264b] hover:bg-[#1d3566]"}`}
          >
            {busy ? "Đang xử lý…" : state.infoOnly ? "Đóng" : (state.confirmText || "Xác nhận")}
          </button>
        </div>
      </div>
    </div>
  )
}
