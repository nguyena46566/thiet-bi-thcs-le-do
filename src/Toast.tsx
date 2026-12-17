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

  if (!items.length) return null
  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 pointer-events-none max-w-sm">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto rounded-xl bg-[#1a3670] text-white px-4 py-2.5 text-sm font-medium shadow-lg border border-white/10">
          {t.msg}
        </div>
      ))}
    </div>
  )
}
