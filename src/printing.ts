import { showToast } from "./Toast"

// In văn bản hành chính (biên bản, quyết định, kế hoạch, báo cáo) & sổ sách theo thể thức chung của nhà trường
export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
export const dots = (n: number) => `<div class="lines">${"<div></div>".repeat(n)}</div>`
export const para = (s: string) => (s ? s.split(/\n+/).map((l) => `<p>${esc(l)}</p>`).join("") : "")
export const vnDate = (d = new Date()) => `ngày ${d.getDate()} tháng ${d.getMonth() + 1} năm ${d.getFullYear()}`

export const table = (head: string[], rows: (string | number)[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${
    rows.length
      ? rows
          .map((r) => `<tr>${r.map((c) => `<td${typeof c === "number" ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`)
          .join("")
      : `<tr><td colspan="${head.length}" class="c">Không có dữ liệu</td></tr>`
  }</tbody></table>`

/**
 * Pha 1 (gọi đồng bộ ngay trong sự kiện click trước bất kỳ `await` nào):
 * mở cửa sổ mới kèm stub UTF-8 hợp lệ để không bị trình duyệt chặn popup sau async fetch / QR.
 */
export function preparePrintWindow(loadingText = "Đang chuẩn bị bản in…"): Window | null {
  try {
    const w = window.open("", "_blank")
    if (!w) return null
    w.document.open()
    w.document.write(
      `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(loadingText)}</title><style>body{font-family:"Be Vietnam Pro","Segoe UI",Arial,sans-serif;padding:24px;color:#181a1f;font-size:15px}</style></head><body><p>${esc(loadingText)}</p></body></html>`,
    )
    w.document.close()
    return w
  } catch {
    return null
  }
}

function schedulePrint(win: Window, doc?: Document | null, onAfterPrint?: () => void, loadTarget?: EventTarget | null) {
  let printed = false
  const targetDoc = doc ?? win.document
  const trigger = () => {
    if (printed) return
    printed = true
    const run = () => {
      try {
        win.focus()
        win.print()
      } catch {
        /* ignore print cancel */
      }
    }
    const raf = (cb: () => void) => {
      if (typeof win.requestAnimationFrame === "function") {
        win.requestAnimationFrame(() => cb())
      } else {
        window.setTimeout(cb, 16)
      }
    }
    const fontsReady = targetDoc?.fonts?.ready
    if (fontsReady && typeof fontsReady.then === "function") {
      fontsReady.then(() => raf(() => raf(run)), () => raf(run))
    } else {
      raf(() => raf(run))
    }
  }
  if (onAfterPrint) {
    win.addEventListener("afterprint", onAfterPrint, { once: true })
  }
  if (targetDoc?.readyState === "complete") {
    trigger()
  } else {
    win.addEventListener("load", trigger, { once: true })
    loadTarget?.addEventListener("load", trigger, { once: true })
    window.setTimeout(trigger, 600)
  }
}

/**
 * Pha 2: ghi HTML hoàn chỉnh vào cửa sổ đã mở (hoặc mở mới);
 * nếu trình duyệt chặn popup (`window.open` trả về `null`), tự động dự phòng bằng `<iframe>` ẩn 0×0.
 */
export function openPrintHtml(
  html: string,
  opts?: { autoPrint?: boolean; targetWindow?: Window | null; title?: string },
): "window" | "iframe" {
  let w: Window | null = opts?.targetWindow && !opts.targetWindow.closed ? opts.targetWindow : null
  if (!w) {
    try {
      w = window.open("", "_blank")
    } catch {
      w = null
    }
  }

  if (w) {
    w.document.open()
    w.document.write(html)
    w.document.close()
    if (opts?.title) {
      try {
        w.document.title = opts.title
      } catch {
        /* ignore */
      }
    }
    try {
      w.focus()
    } catch {
      /* ignore */
    }
    if (opts?.autoPrint) {
      schedulePrint(w, w.document)
    }
    return "window"
  }

  // Fallback hidden iframe 0x0 khi bị chặn popup
  const iframe = document.createElement("iframe")
  iframe.setAttribute("aria-hidden", "true")
  iframe.setAttribute("data-print-frame", "1")
  iframe.setAttribute("data-print-fallback", "true")
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none"
  document.body.appendChild(iframe)

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    iframe.remove()
  }
  const timer = window.setTimeout(cleanup, 60_000)
  const onDone = () => {
    window.clearTimeout(timer)
    cleanup()
  }

  const cw = iframe.contentWindow
  const doc = iframe.contentDocument || cw?.document
  if (cw && doc) {
    doc.open()
    doc.write(html)
    doc.close()
    showToast("Trình duyệt chặn cửa sổ mới — đang in trực tiếp.")
    schedulePrint(cw, doc, onDone, iframe)
  } else {
    onDone()
  }
  return "iframe"
}

/**
 * Mở cửa sổ in văn bản hành chính.
 * number: số văn bản (VD "12/QĐ-THCSLĐ"); signs: các khối chữ ký [chức danh, ghi chú].
 */
export function printHtml(opts: {
  title: string
  subtitle?: string
  number?: string
  body: string
  signs?: [string, string][]
  landscape?: boolean
  place?: string
  targetWindow?: Window | null
  autoPrint?: boolean
}): "window" | "iframe" {
  const signs = opts.signs || [["Người lập", "(Ký, ghi rõ họ tên)"], ["Hiệu trưởng", "(Ký, đóng dấu)"]]
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(opts.title)}</title><style>
    @page{size:A4 ${opts.landscape ? "landscape" : "portrait"};margin:16mm 15mm}
    body{font-family:"Times New Roman",serif;font-size:13.5px;color:#000;margin:0;line-height:1.45}
    .hd{display:flex;justify-content:space-between;text-align:center}.hd div{width:48%}.hd b{display:block}.hd .no{margin-top:6px}
    .place{text-align:right;font-style:italic;margin:8px 0 0}
    h1{text-align:center;font-size:17px;margin:14px 0 2px;text-transform:uppercase}.sub{text-align:center;font-weight:bold;margin-bottom:10px}
    h2{font-size:13.5px;margin:12px 0 4px}p{margin:3px 0;text-align:justify}
    table{width:100%;border-collapse:collapse;margin:6px 0}
    thead{display:table-header-group}tbody{break-inside:auto}
    tr,.sign{break-inside:avoid;page-break-inside:avoid}
    th,td{border:1px solid #000;padding:3px 5px;vertical-align:top;font-size:12.5px}th{background:#eee}td.n,td.c{text-align:center}td.r{text-align:right;font-variant-numeric:tabular-nums}
    .lines div{border-bottom:1px dotted #000;height:7mm}
    .sign{display:flex;justify-content:space-around;margin-top:22px;text-align:center}.sign div{flex:1}.sign i{display:block;font-size:12px}
    .bar{margin:8px 0}@media print{.bar{display:none}}</style></head><body>
    <div class="bar"><button onclick="window.print()">In</button></div>
    <div class="hd"><div>PHÒNG GIÁO DỤC VÀ ĐÀO TẠO<b>TRƯỜNG THCS LÊ ĐỘ</b>${opts.number ? `<div class="no">Số: ${esc(opts.number)}</div>` : ""}</div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
    <p class="place">${esc(opts.place || "…………")}, ${vnDate()}</p>
    <h1>${esc(opts.title)}</h1>${opts.subtitle ? `<div class="sub">${esc(opts.subtitle)}</div>` : ""}
    ${opts.body}
    <div class="sign">${signs.map(([a, b]) => `<div><b>${esc(a)}</b><i>${esc(b)}</i></div>`).join("")}</div>
    </body></html>`
  return openPrintHtml(html, { targetWindow: opts.targetWindow, autoPrint: opts.autoPrint, title: opts.title })
}

/**
 * In sổ theo dõi / danh mục nhiều trang (có tùy chọn trang bìa, nhận xét Hiệu trưởng, gom nhóm theo cột).
 */
export function printDoc(
  title: string,
  subtitle: string,
  head: string[],
  rows: (string | number)[][],
  landscape = true,
  opts: { cover?: boolean; comments?: boolean; groupCol?: number; targetWindow?: Window | null; autoPrint?: boolean } = {},
): "window" | "iframe" {
  const today = new Date()
  const colCount = opts.groupCol !== undefined ? head.length - 1 : head.length
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page{size:A4 ${landscape ? "landscape" : "portrait"};margin:12mm}
    body{font-family:"Times New Roman",serif;font-size:12px;color:#000;margin:0}
    .hd{display:flex;justify-content:space-between;text-align:center;margin-bottom:10px}.hd div{width:48%}.hd b{display:block}
    h1{text-align:center;font-size:16px;margin:12px 0 2px}.sub{text-align:center;font-style:italic;margin-bottom:10px}
    table{width:100%;border-collapse:collapse}
    thead{display:table-header-group}tbody{break-inside:auto}
    tr,.sign{break-inside:avoid;page-break-inside:avoid}
    th,td{border:1px solid #000;padding:3px 4px;vertical-align:top}th{background:#eee}
    td.c{text-align:center}td.r{text-align:right;font-variant-numeric:tabular-nums}
    .sign{display:flex;justify-content:space-around;margin-top:18px;text-align:center}.sign div{width:30%}.sign i{display:block}
    .bar{margin:8px 0}@media print{.bar{display:none}}
    .pb{break-after:page;page-break-after:always}
    .cover{box-sizing:border-box;min-height:${landscape ? "174mm" : "258mm"};display:flex;flex-direction:column;justify-content:space-between;text-align:center;border:3px double #000;padding:12mm}
    .cover h1{font-size:26px;margin:30mm 0 8mm}.lines div{border-bottom:1px dotted #000;height:9mm}tr.g td{background:#f3f3f3;font-weight:bold}</style></head><body>
    <div class="bar"><button onclick="window.print()">In</button></div>
    ${opts.cover ? `<div class="cover pb"><div>PHÒNG GIÁO DỤC VÀ ĐÀO TẠO<br><b>TRƯỜNG THCS LÊ ĐỘ</b></div><div><h1>${esc(title)}</h1><div class="sub">${esc(subtitle)}</div></div><div>Năm học ${today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1}–${today.getMonth() >= 8 ? today.getFullYear() + 1 : today.getFullYear()}</div></div>` : ""}
    <div class="hd"><div>PHÒNG GIÁO DỤC VÀ ĐÀO TẠO<b>TRƯỜNG THCS LÊ ĐỘ</b></div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
    <h1>${esc(title)}</h1><div class="sub">${esc(subtitle)}</div>
    <table><thead><tr>${head.filter((_, i) => i !== opts.groupCol).map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
    ${rows.length ? rows.map((r, k) => {
      const gc = opts.groupCol
      const g = gc !== undefined && (k === 0 || rows[k - 1][gc] !== r[gc]) ? `<tr class="g"><td colspan="${colCount}">${esc(r[gc])}</td></tr>` : ""
      return g + `<tr>${r.filter((_, i) => i !== gc).map((c, i) => `<td${i === 0 || typeof c === "number" ? ' class="c"' : ""}>${esc(c)}</td>`).join("")}</tr>`
    }).join("") : `<tr><td colspan="${colCount}" class="c">Không có dữ liệu</td></tr>`}
    </tbody></table>
    ${opts.comments ? `<div class="pb"></div><h1>NHẬN XÉT, Ý KIẾN CỦA HIỆU TRƯỞNG</h1><div class="sub">về việc sử dụng thiết bị dạy học của giáo viên</div><div class="lines">${"<div></div>".repeat(14)}</div>` : ""}
    <div class="sign"><div><b>Người lập</b><i>(Ký, ghi rõ họ tên)</i></div><div><b>Tổ trưởng chuyên môn</b><i>(Ký, ghi rõ họ tên)</i></div><div><i>Ngày ${today.getDate()} tháng ${today.getMonth() + 1} năm ${today.getFullYear()}</i><b>Hiệu trưởng</b><i>(Ký, đóng dấu)</i></div></div>
    </body></html>`
  return openPrintHtml(html, { targetWindow: opts.targetWindow, autoPrint: opts.autoPrint, title })
}
