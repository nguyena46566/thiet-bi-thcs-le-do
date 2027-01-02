import type { ReactNode } from "react"

export function LoadingSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2" role="status" aria-busy="true" aria-label="Đang tải dữ liệu">
      <span className="sr-only">Đang tải dữ liệu</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} aria-hidden="true" className="h-11 rounded-xl bg-slate-100 motion-safe:animate-pulse" />
      ))}
    </div>
  )
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-9 text-center space-y-2">
      <p className="text-base font-semibold text-slate-700">{title}</p>
      {hint && <p className="mx-auto max-w-md text-sm text-slate-600">{hint}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}
