import type { ReactNode } from "react"
import { ArrowUpRight } from "lucide-react"

export type StatTone = "neutral" | "warn" | "danger" | "ok"

const TONE_CLS: Record<StatTone, string> = {
  neutral: "text-[#14264b]",
  warn: "text-amber-800",
  danger: "text-red-600",
  ok: "text-emerald-700",
}

const TONE_SURFACE: Record<StatTone, string> = {
  neutral: "bg-[#eaf0f8] text-[#25416c]",
  warn: "bg-amber-50 text-amber-700",
  danger: "bg-rose-50 text-rose-700",
  ok: "bg-emerald-50 text-emerald-700",
}

export function DashboardGrid({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`max-w-[1440px] mx-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4 lg:gap-5 ${className}`}>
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
  pressed,
}: {
  label: string
  value?: string | number | null
  loading?: boolean
  tone?: StatTone
  icon?: ReactNode
  href?: string
  sub?: string
  onClick?: () => void
  pressed?: boolean
}) {
  const isLoading = loading || value === undefined || value === null
  const interactive = Boolean(href || onClick)
  const longValue = typeof value === "string" && value.length > 9
  const displayValue = typeof value === "string" ? value.replace(/ (đ|₫)$/, "\u00a0$1") : value
  const cardClass = "ui-card ui-stat-card h-full flex flex-col w-full text-left"
  const cls = interactive
    ? `${cardClass} group hover:border-[#a8c4c0] hover:bg-[#fcfefd] focus-visible:outline-2 focus-visible:outline-offset-2`
    : cardClass
  const inner = (
    <div className="flex flex-col gap-2 w-full h-full">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-semibold text-[#526177] leading-snug">{label}</div>
        {icon && <span aria-hidden="true" className={`ui-stat-icon shrink-0 inline-flex items-center justify-center ${TONE_SURFACE[tone]}`}>{icon}</span>}
      </div>
      <div className="min-w-0 flex-1">
        {isLoading ? (
          <div className="mt-2 h-8 w-16 rounded bg-slate-200 animate-pulse" aria-label="Đang tải" />
        ) : (
          <div className={`ui-stat-value ${longValue ? "ui-stat-value-long" : ""} font-bold tracking-tight tabular-nums ${TONE_CLS[tone]}`}>{displayValue}</div>
        )}
        {sub && !isLoading && <div className="mt-2 text-sm text-[#526177] leading-snug">{sub}</div>}
      </div>
      {interactive && <ArrowUpRight aria-hidden="true" size={17} className="ui-stat-link" />}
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
    <button type="button" aria-pressed={pressed} onClick={onClick} className={cls}>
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
    <section className={`ui-card print:shadow-none overflow-hidden flex flex-col ${className}`}>
      <div className="px-4 sm:px-5 py-3.5 border-b border-[#dce3ec] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="font-semibold text-[#182438] text-base">{title}</h2>
          {typeof count === "number" && (
            <span className="px-2 py-0.5 rounded border border-[#dce3ec] bg-[#f5f7fa] text-xs font-semibold tabular-nums text-[#526177]">{count}</span>
          )}
        </div>
        {(href || onMore) && (
          onMore ? (
            <button type="button" onClick={onMore} className="text-sm font-semibold text-[#14264b] hover:underline shrink-0">
              Xem tất cả{typeof count === "number" && count > 5 ? ` (${count})` : ""}
            </button>
          ) : (
            <a href={href} className="text-sm font-semibold text-[#14264b] hover:underline shrink-0">
              Xem tất cả{typeof count === "number" && count > 5 ? ` (${count})` : ""}
            </a>
          )
        )}
      </div>
      <div className="p-4 sm:p-5 flex-1">
        {hasChildren ? children : <p className="text-sm text-[#526177]">{emptyText}</p>}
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
                  <button type="button" onClick={it.onClick} className="inline-flex items-center justify-center min-w-[68px] px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold tabular-nums shrink-0">{it.count} →</button>
                ) : (
                  <a href={it.href || "#"} className="inline-flex items-center justify-center min-w-[68px] px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold tabular-nums shrink-0">{it.count} →</a>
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
                  className="inline-flex items-center justify-center min-w-[68px] px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold tabular-nums shrink-0"
                >
                  {it.count} →
                </button>
              ) : (
                <a
                  href={it.href || "#"}
                  className="inline-flex items-center justify-center min-w-[68px] px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold tabular-nums shrink-0"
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
                {okH > 0 && <div className={`w-full bg-[#14264b] ${failH > 0 ? "rounded-b" : "rounded"}`} style={{ height: `${Math.max(4, okH)}%` }} />}
                {okH === 0 && failH === 0 && <div className="w-full h-0.5 bg-gray-200 rounded" />}
              </div>
              <span className="text-xs text-gray-500 truncate">{d.label}</span>
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-4 text-xs text-gray-500">
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#14264b]" /> Thành công</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-red-500" /> Lỗi</span>
      </div>
    </div>
  )
}
