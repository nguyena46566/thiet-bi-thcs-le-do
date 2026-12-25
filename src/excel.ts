export type ExcelCell =
  | { t: "n"; f?: string; v: number; z?: string }
  | { t: "s"; v: string }
  | { t: "b"; v: boolean }
  | { t: "z" }

export type ExcelValue = string | number | boolean | null | undefined | ExcelCell

export interface ExcelSheet {
  name: string
  rows: Record<string, ExcelValue>[]
  columns?: string[]
}

export interface ParsedExcelRow {
  _row: number
  data: Record<string, unknown>
}

export interface ReadExcelOptions {
  preferredSheets?: string[]
  requiredHeaders: string[][]
  headerAliases: Record<string, string[]>
}

export interface ReadExcelResult {
  sheetName: string
  headerRow: number
  rows: ParsedExcelRow[]
  skippedSummary: number
}

type XlsxModule = typeof import("xlsx")

const POST_2007_FN_RE =
  /(?:^|[^A-Z0-9_.])(XLOOKUP|XMATCH|FILTER|UNIQUE|SORT|SORTBY|SEQUENCE|LET|LAMBDA|IFS|TEXTJOIN|MAXIFS|MINIFS|SWITCH|CONCAT|RANDARRAY|TEXTSPLIT|TEXTBEFORE|TEXTAFTER|TOCOL|TOROW|CHOOSECOLS|CHOOSEROWS|TAKE|DROP|MAP|REDUCE|SCAN|BYROW|BYCOL|MAKEARRAY)\s*\(/i

const isExcelCell = (v: unknown): v is ExcelCell =>
  typeof v === "object" && v !== null && "t" in v && ["n", "s", "b", "z"].includes(String((v as { t: unknown }).t))

export function foldHeader(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

export function colLetter(index0: number): string {
  if (!Number.isFinite(index0) || index0 < 0) {
    throw new RangeError(`colLetter index must be >= 0, got ${index0}`)
  }
  let n = Math.floor(index0)
  let out = ""
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out
    n = Math.floor(n / 26) - 1
  }
  return out
}

export function numCell(value: number, z = "#,##0"): ExcelCell {
  const v = Number.isFinite(value) ? value : 0
  return z ? { t: "n", v, z } : { t: "n", v }
}

export function formulaCell(formula: string, cachedValue: number, z?: string): ExcelCell {
  const f = String(formula ?? "").replace(/^=+/, "").trim()
  if (!f) throw new Error("Công thức Excel không được rỗng")
  if (typeof cachedValue !== "number" || !Number.isFinite(cachedValue)) {
    throw new TypeError(`formulaCell cachedValue must be a finite number, got ${cachedValue}`)
  }
  const withoutStrings = f.replace(/"(?:[^"]|"")*"/g, '""')
  const disallowed = POST_2007_FN_RE.exec(withoutStrings)
  if (disallowed) {
    throw new Error(`Hàm Excel hậu-2007 không được phép khi chưa gắn tiền tố _xlfn.: ${disallowed[1].toUpperCase()}`)
  }
  return z ? { t: "n", f, v: cachedValue, z } : { t: "n", f, v: cachedValue }
}

export function sanitizeSheetName(raw: string, used: Set<string>): string {
  const cleanEdge = (s: string) => s.trim().replace(/^'+|'+$/g, "").trim()
  let base = cleanEdge(
    String(raw ?? "")
      .replace(/[\\/*?:[\]]/g, " ")
      .replace(/\s+/g, " "),
  )
  if (!base) base = "Sheet"
  const usedLower = new Set(Array.from(used, (u) => u.toLowerCase()))
  const name = cleanEdge(base.slice(0, 31)) || "Sheet"
  if (!usedLower.has(name.toLowerCase())) {
    used.add(name)
    return name
  }
  let idx = 2
  while (idx < 1000) {
    const suffix = ` (${idx})`
    const stem = cleanEdge(base.slice(0, 31 - suffix.length)) || "Sheet"
    const candidate = `${stem}${suffix}`
    if (!usedLower.has(candidate.toLowerCase())) {
      used.add(candidate)
      return candidate
    }
    idx++
  }
  const fallback = `Sheet_${used.size + 1}`.slice(0, 31)
  used.add(fallback)
  return fallback
}

function cellDisplayText(cell: ExcelCell): string {
  if (cell.t === "z") return ""
  if (cell.t === "s") return cell.v
  if (cell.t === "b") return cell.v ? "TRUE" : "FALSE"
  if (cell.z && cell.z.includes("%")) return `${Math.round(cell.v * 100)}%`
  if (cell.z && cell.z.includes("#,##0")) return cell.v.toLocaleString("vi-VN")
  return String(cell.v)
}

function toExcelCell(val: ExcelValue): ExcelCell {
  if (val === null || val === undefined || val === "") return { t: "z" }
  if (isExcelCell(val)) return val
  if (typeof val === "number") return Number.isFinite(val) ? { t: "n", v: val } : { t: "z" }
  if (typeof val === "boolean") return { t: "b", v: val }
  // Always emit plain strings as t:"s" to prevent Excel formula injection (=, +, -, @, \t, \r)
  return { t: "s", v: String(val) }
}

export function buildWorkbook(XLSX: XlsxModule, sheets: ExcelSheet[]) {
  const wb = XLSX.utils.book_new()
  const usedNames = new Set<string>()

  for (const s of sheets) {
    const sheetName = sanitizeSheetName(s.name, usedNames)
    const ws: Record<string, unknown> = {}

    const headers: string[] = []
    const headerSet = new Set<string>()
    for (const col of s.columns || []) {
      if (!headerSet.has(col)) {
        headerSet.add(col)
        headers.push(col)
      }
    }
    for (const row of s.rows) {
      for (const k of Object.keys(row)) {
        if (!headerSet.has(k)) {
          headerSet.add(k)
          headers.push(k)
        }
      }
    }

    if (s.rows.length === 0 || headers.length === 0) {
      ws["A1"] = { t: "s", v: "Không có dữ liệu" }
      ws["!ref"] = "A1:A1"
      ws["!cols"] = [{ wch: 20 }]
      XLSX.utils.book_append_sheet(wb, ws, sheetName)
      continue
    }

    const colWidths = headers.map((h) => Math.max(...String(h).split(/\r?\n/).map((line) => line.length)))

    headers.forEach((h, cIdx) => {
      const addr = XLSX.utils.encode_cell({ r: 0, c: cIdx })
      ws[addr] = { t: "s", v: h }
    })

    s.rows.forEach((row, rIdx) => {
      headers.forEach((h, cIdx) => {
        const cell = toExcelCell(row[h])
        const addr = XLSX.utils.encode_cell({ r: rIdx + 1, c: cIdx })
        ws[addr] = cell
        const text = cellDisplayText(cell)
        if (text) {
          const maxLine = Math.max(...text.split(/\r?\n/).map((line) => line.length))
          if (maxLine > colWidths[cIdx]) colWidths[cIdx] = maxLine
        }
      })
    })

    ws["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: s.rows.length, c: headers.length - 1 },
    })
    ws["!cols"] = colWidths.map((w) => ({ wch: Math.max(8, Math.min(60, w + 2)) }))
    XLSX.utils.book_append_sheet(wb, ws, sheetName)
  }

  return wb
}

export async function exportExcel(filename: string, sheets: ExcelSheet[]): Promise<void> {
  const XLSX = await import("xlsx")
  const wb = buildWorkbook(XLSX, sheets)
  XLSX.writeFile(wb, filename)
}

function isRowBlank(rawRow: unknown[]): boolean {
  return rawRow.every((cell) => cell === "" || cell === null || cell === undefined || String(cell).trim() === "")
}

export async function readExcelTable(
  file: File | ArrayBuffer | Uint8Array,
  opts: ReadExcelOptions,
): Promise<ReadExcelResult> {
  const XLSX = await import("xlsx")
  const buf = file instanceof ArrayBuffer ? file : file instanceof Uint8Array ? file : await file.arrayBuffer()
  const wb = XLSX.read(buf, { codepage: 65001, raw: true })
  if (!wb.SheetNames.length) {
    throw new Error("Tệp Excel không có trang tính (sheet) nào.")
  }

  const preferred = (opts.preferredSheets || []).map(foldHeader)
  const orderedNames = [
    ...wb.SheetNames.filter((n) => preferred.includes(foldHeader(n))),
    ...wb.SheetNames.filter((n) => !preferred.includes(foldHeader(n))),
  ]

  const aliasLookup = new Map<string, string>()
  for (const [key, aliases] of Object.entries(opts.headerAliases)) {
    aliasLookup.set(foldHeader(key), key)
    for (const a of aliases) aliasLookup.set(foldHeader(a), key)
  }

  const requiredFolded = opts.requiredHeaders.map((group) => group.map(foldHeader))

  for (const sheetName of orderedNames) {
    const ws = wb.Sheets[sheetName]
    if (!ws) continue
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", raw: true })
    const scanLimit = Math.min(10, matrix.length)

    for (let rIdx = 0; rIdx < scanLimit; rIdx++) {
      const headerCells = (matrix[rIdx] || []).map(foldHeader)
      const matchesAllGroups = requiredFolded.every((group) => group.some((req) => headerCells.includes(req)))
      if (!matchesAllGroups) continue

      const colMap: { colIdx: number; key: string }[] = []
      headerCells.forEach((h, colIdx) => {
        const mapped = aliasLookup.get(h)
        if (mapped && !colMap.some((x) => x.key === mapped)) {
          colMap.push({ colIdx, key: mapped })
        }
      })

      const rows: ParsedExcelRow[] = []
      let skippedSummary = 0
      for (let i = rIdx + 1; i < matrix.length; i++) {
        const rawRow = matrix[i] || []
        if (isRowBlank(rawRow)) continue

        const data: Record<string, unknown> = {}
        for (const { colIdx, key } of colMap) {
          data[key] = rawRow[colIdx] ?? ""
        }
        const firstCells = [rawRow[0], rawRow[1], data.id, data.name, data.mon, data.stt]
        if (firstCells.some((v) => /^tong(\s+cong)?$/.test(foldHeader(v)))) {
          skippedSummary++
          continue
        }
        rows.push({ _row: i + 1, data })
      }

      return { sheetName, headerRow: rIdx + 1, rows, skippedSummary }
    }
  }

  throw new Error("Không tìm thấy bảng dữ liệu hợp lệ trong 10 dòng đầu của file Excel. Hãy kiểm tra lại tên cột tiêu đề.")
}
