import { useEffect, useState } from "react"

export function showToast(msg: string) {
  window.dispatchEvent(new CustomEvent("app-toast", { detail: msg }))
}

export function ToastHost() {
  const [items, setItems] = useState<{ id: number; msg: string }[]>([])

  useEffect(() => {
    let seq = 1
    const onToast = (e: Event) => {
      const msg = (e as CustomEvent<string>).detail
      if (!msg) return
      const id = seq++
      setItems((prev) => [...prev.slice(-2), { id, msg }])
      setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 3500)
    }
    window.addEventListener("app-toast", onToast)
    return () => window.removeEventListener("app-toast", onToast)
  }, [])

  return (
    <div data-print-hide="1" aria-live="polite" aria-atomic="false" role="status" className="fixed top-4 left-1/2 -translate-x-1/2 sm:top-auto sm:left-auto sm:translate-x-0 sm:bottom-20 sm:right-4 z-[70] flex flex-col gap-2 pointer-events-none max-w-sm w-[calc(100vw-2rem)] sm:w-auto">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto rounded-md bg-[#14264b] text-white px-4 py-2.5 text-sm font-medium shadow-lg border border-white/10">
          {t.msg}
        </div>
      ))}
    </div>
  )
}
