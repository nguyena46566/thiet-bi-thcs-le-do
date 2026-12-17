const TONE_MAP: Record<string, string> = {
  "Chờ duyệt": "bg-amber-100 text-amber-800",
  "Kế hoạch": "bg-amber-100 text-amber-800",
  "Đang kiểm kê": "bg-amber-100 text-amber-800",
  "Chờ xử lý": "bg-amber-100 text-amber-800",
  "Đang xử lý": "bg-amber-100 text-amber-800",
  "Chờ trả sách": "bg-amber-100 text-amber-800",
  "Mượn": "bg-blue-100 text-blue-800",
  "Đang mượn": "bg-blue-100 text-blue-800",
  "Đã duyệt": "bg-emerald-100 text-emerald-800",
  "Đã trả": "bg-emerald-100 text-emerald-800",
  "Đã dạy": "bg-emerald-100 text-emerald-800",
  "Hoàn thành": "bg-emerald-100 text-emerald-800",
  "Đã xử lý": "bg-emerald-100 text-emerald-800",
  "Trên giá": "bg-emerald-100 text-emerald-800",
  "Đủ": "bg-emerald-100 text-emerald-800",
  "Từ chối": "bg-rose-100 text-rose-700",
  "Quá hạn": "bg-rose-100 text-rose-700",
  "Quá hạn trả": "bg-rose-100 text-rose-700",
  "Mất": "bg-rose-100 text-rose-700",
  "Hỏng": "bg-rose-100 text-rose-700",
  "Thiếu": "bg-rose-100 text-rose-700",
  "Hủy": "bg-gray-100 text-gray-600",
  "Thanh lý": "bg-gray-100 text-gray-600",
  "Đã thanh lý": "bg-gray-100 text-gray-600",
  "Ra trường": "bg-gray-100 text-gray-600",
}

export function GenericStatusBadge({ status, label, note }: { status: string; label?: string; note?: string }) {
  const cls = TONE_MAP[status] || "bg-gray-100 text-gray-700"
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold whitespace-nowrap ${cls}`}>
      {label || status}
      {note && <span className="ml-1 font-normal opacity-80">{note}</span>}
    </span>
  )
}
