import type { BorrowRecord } from "./api"

const schoolDateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
})
const schoolDate = (date: Date) => schoolDateFormat.format(date)

function vnDateKey(value?: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value || "")
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""
}

export function matchesPersonalStatus(record: BorrowRecord, status: string, now = new Date()) {
  if (!status || status === "all") return true
  if (status !== "due_soon" && status !== "returned_month") return record.status === status
  const today = schoolDate(now)
  if (status === "due_soon") {
    const end = new Date(`${today}T00:00:00Z`)
    end.setUTCDate(end.getUTCDate() + 3)
    const due = vnDateKey(record.returnDate)
    return record.status === "Mượn" && !!due && due >= today && due <= end.toISOString().slice(0, 10)
  }
  if (status === "returned_month") {
    const timestamp = record.returnedAt ? new Date(record.returnedAt) : null
    const returned = timestamp && !Number.isNaN(timestamp.getTime()) ? schoolDate(timestamp) : vnDateKey(record.returnDate)
    return record.status === "Trả" && returned.slice(0, 7) === today.slice(0, 7)
  }
  return false
}
