import type { ReactNode } from "react"

export type StatTone = "neutral" | "warn" | "danger" | "ok"

const TONE_CLS: Record<StatTone, string> = {
  neutral: "text-[#1a3670]",
  warn: "text-amber-600",
  danger: "text-red-600",
  ok: "text-emerald-700",
}

export function DashboardGrid({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`max-w-[1600px] mx-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4 ${className}`}>
      {children}
    </div>
  )
}

export function StatCard({
  label,
  value,
  loading = false,
  tone = "neutral",
  icon,
  href,
  sub,
  onClick,
}: {
  label: string
  value?: string | number | null
  loading?: boolean
  tone?: StatTone
  icon?: ReactNode
  href?: string
  sub?: string
  onClick?: () => void
}) {
  const isLoading = loading || value === undefined || value === null
  const interactive = Boolean(href || onClick)
  const cls = interactive
    ? "group block w-full text-left bg-white rounded-2xl border border-gray-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 hover:border-[#1a3670]/40 hover:shadow-md transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1a3670]"
    : "block w-full text-left bg-white rounded-2xl border border-gray-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4"
  const inner = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs font-medium text-gray-500">{label}</div>
        {isLoading ? (
          <div className="mt-2 h-7 w-16 rounded-lg bg-gray-200 animate-pulse" aria-label="Đang tải" />
        ) : (
          <div className={`mt-1 text-2xl font-bold tracking-tight tabular-nums ${TONE_CLS[tone]}`}>{value}</div>
        )}
        {sub && !isLoading && <div className="mt-1 text-xs text-gray-500 truncate">{sub}</div>}
      </div>
      {icon && (
        <div className="shrink-0 w-9 h-9 rounded-xl bg-gray-50 text-gray-500 group-hover:bg-[#1a3670]/10 group-hover:text-[#1a3670] flex items-center justify-center">
          {icon}
        </div>
      )}
    </div>
  )
  if (href && !onClick) {
    return (
      <a href={href} className={cls}>
        {inner}
      </a>
    )
  }
  if (!onClick) {
    return <div className={cls}>{inner}</div>
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  )
}

export function Panel({
  title,
  count,
  href,
  onMore,
  emptyText = "Không có dữ liệu",
  children,
  className = "",
}: {
  title: string
  count?: number
  href?: string
  onMore?: () => void
  emptyText?: string
  children?: ReactNode
  className?: string
}) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children)
  return (
    <section className={`bg-white rounded-2xl border border-gray-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col ${className}`}>
      <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-semibold text-gray-900 text-sm truncate">{title}</h2>
          {typeof count === "number" && (
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-700">{count}</span>
          )}
        </div>
        {(href || onMore) && (
          onMore ? (
            <button type="button" onClick={onMore} className="text-xs font-semibold text-[#1a3670] hover:underline shrink-0">
              Xem tất cả{typeof count === "number" && count > 5 ? ` (${count})` : ""}
            </button>
          ) : (
            <a href={href} className="text-xs font-semibold text-[#1a3670] hover:underline shrink-0">
              Xem tất cả{typeof count === "number" && count > 5 ? ` (${count})` : ""}
            </a>
          )
        )}
      </div>
      <div className="p-4 flex-1">
        {hasChildren ? children : <p className="text-sm text-gray-500">{emptyText}</p>}
      </div>
    </section>
  )
}

export function PendingSummary({
  items,
  title = "Việc cần xử lý",
  showZero = false,
}: {
  items: { label: string; count: number; href?: string; onClick?: () => void }[]
  title?: string
  showZero?: boolean
}) {
  const active = items.filter((i) => i.count > 0)
  const total = active.reduce((s, i) => s + i.count, 0)
  return (
    <Panel title={title} count={total}>
      {showZero ? (
        <ul className="divide-y divide-gray-100 -my-2">
          {items.map((it) => (
            <li key={it.label} className="py-2 flex items-center justify-between gap-2 text-sm">
              <span className={it.count === 0 ? "text-emerald-700 inline-flex items-center gap-1.5" : "text-gray-700"}>
                {it.count === 0 ? (
                  <>
                    <svg aria-hidden="true" className="w-4 h-4 shrink-0 text-emerald-600" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>
                    {`${it.label}: không có`}
                  </>
                ) : it.label}
              </span>
              {it.count > 0 && (
                it.onClick ? (
                  <button type="button" onClick={it.onClick} className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold shrink-0">{it.count} →</button>
                ) : (
                  <a href={it.href || "#"} className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold shrink-0">{it.count} →</a>
                )
              )}
            </li>
          ))}
        </ul>
      ) : active.length === 0 ? (
        <p className="text-sm font-medium text-emerald-700 inline-flex items-center gap-1.5">
          <svg aria-hidden="true" className="w-4 h-4 shrink-0 text-emerald-600" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>
          Không có việc tồn đọng
        </p>
      ) : (
        <ul className="divide-y divide-gray-100 -my-2">
          {active.map((it) => (
            <li key={it.label} className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-sm text-gray-700">{it.label}</span>
              {it.onClick ? (
                <button
                  type="button"
                  onClick={it.onClick}
                  className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold shrink-0"
                >
                  {it.count} →
                </button>
              ) : (
                <a
                  href={it.href || "#"}
                  className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold shrink-0"
                >
                  {it.count} →
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

export function MiniBars({
  data,
}: {
  data: { label: string; ok: number; fail?: number }[]
}) {
  const max = Math.max(1, ...data.map((d) => d.ok + (d.fail || 0)))
  return (
    <div className="space-y-2">
      <div className="h-32 flex items-end gap-2 pt-2">
        {data.map((d) => {
          const okH = Math.round((d.ok / max) * 100)
          const failH = Math.round(((d.fail || 0) / max) * 100)
          return (
            <div key={d.label} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${d.label}: ${d.ok} thành công${d.fail ? `, ${d.fail} lỗi` : ""}`}>
              <div className="w-full max-w-[28px] h-24 flex flex-col justify-end gap-0.5">
                {failH > 0 && <div className="w-full rounded-t bg-red-500" style={{ height: `${Math.max(4, failH)}%` }} />}
                {okH > 0 && <div className={`w-full bg-[#1a3670] ${failH > 0 ? "rounded-b" : "rounded"}`} style={{ height: `${Math.max(4, okH)}%` }} />}
                {okH === 0 && failH === 0 && <div className="w-full h-0.5 bg-gray-200 rounded" />}
              </div>
              <span className="text-xs text-gray-500 truncate">{d.label}</span>
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-4 text-xs text-gray-500">
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#1a3670]" /> Thành công</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-red-500" /> Lỗi</span>
      </div>
    </div>
  )
}
