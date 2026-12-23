const TONE_MAP: Record<string, string> = {
  "Chờ duyệt": "bg-amber-50 text-amber-800 border-amber-200",
  "Kế hoạch": "bg-amber-50 text-amber-800 border-amber-200",
  "Đang kiểm kê": "bg-amber-50 text-amber-800 border-amber-200",
  "Chờ xử lý": "bg-amber-50 text-amber-800 border-amber-200",
  "Đang xử lý": "bg-amber-50 text-amber-800 border-amber-200",
  "Chờ trả sách": "bg-amber-50 text-amber-800 border-amber-200",
  "Chờ kiểm đếm": "bg-amber-50 text-amber-800 border-amber-200",
  "Thiếu": "bg-amber-50 text-amber-800 border-amber-200",
  "Mượn": "bg-blue-50 text-blue-800 border-blue-200",
  "Đang mượn": "bg-blue-50 text-blue-800 border-blue-200",
  "Chưa khai báo số GV": "bg-blue-50 text-blue-800 border-blue-200",
  "Đã duyệt": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Sẵn sàng": "bg-teal-50 text-teal-800 border-teal-200",
  "Sẵn sàng nhận": "bg-teal-50 text-teal-800 border-teal-200",
  "Đã mua": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Đã nhận đủ": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Hoàn tất": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Đã trả": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Đã dạy": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Hoàn thành": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Đã xử lý": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Trên giá": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Đủ": "bg-emerald-50 text-emerald-800 border-emerald-200",
  "Từ chối": "bg-rose-50 text-rose-700 border-rose-200",
  "Quá hạn": "bg-rose-50 text-rose-700 border-rose-200",
  "Quá hạn trả": "bg-rose-50 text-rose-700 border-rose-200",
  "Mất": "bg-rose-50 text-rose-700 border-rose-200",
  "Hỏng": "bg-rose-50 text-rose-700 border-rose-200",
  "Chưa có": "bg-rose-50 text-rose-700 border-rose-200",
  "Nhận có chênh lệch": "bg-rose-50 text-rose-700 border-rose-200",
  "Trả lại": "bg-rose-50 text-rose-700 border-rose-200",
  "Hủy": "bg-slate-50 text-slate-600 border-slate-200",
  "Nháp": "bg-slate-50 text-slate-600 border-slate-200",
  "Chưa liên kết": "bg-slate-50 text-slate-600 border-slate-200",
  "Không áp dụng": "bg-slate-50 text-slate-600 border-slate-200",
  "Thanh lý": "bg-slate-50 text-slate-600 border-slate-200",
  "Đã thanh lý": "bg-slate-50 text-slate-600 border-slate-200",
  "Ra trường": "bg-slate-50 text-slate-600 border-slate-200",
}

const TONE_CLASSES: Record<"blue" | "emerald" | "amber" | "rose" | "gray", string> = {
  blue: "bg-blue-50 text-blue-800 border-blue-200",
  emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
  amber: "bg-amber-50 text-amber-800 border-amber-200",
  rose: "bg-rose-50 text-rose-700 border-rose-200",
  gray: "bg-slate-50 text-slate-600 border-slate-200",
}

export function GenericStatusBadge({ status, label, note, tone }: { status: string; label?: string; note?: string; tone?: keyof typeof TONE_CLASSES }) {
  if (import.meta.env.DEV && !TONE_MAP[status] && !tone) console.warn("[StatusBadge] thiếu màu:", status)
  const cls = (tone && TONE_CLASSES[tone]) || TONE_MAP[status] || "bg-slate-50 text-slate-700 border-slate-200"
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium whitespace-nowrap ${cls}`}>
      {label || status}
      {note && <span className="ml-1 font-normal opacity-80">{note}</span>}
    </span>
  )
}
