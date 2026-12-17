import { useEffect, useRef, useState } from "react";
import { applyRollover, fetchLastRollover, previewRollover, undoRollover } from "./api";
import { exportExcel } from "./Operations";

const field = "border border-gray-200 rounded-lg px-3 py-1.5 text-sm";
const btnPrimary = "px-3.5 py-1.5 rounded-lg text-sm font-medium bg-[#1a3670] text-white hover:bg-[#142a57] disabled:opacity-50";
const btnGhost = "px-3 py-1.5 rounded-lg text-sm font-medium border border-gray-200 hover:bg-gray-50 disabled:opacity-50";
const btnDanger = "px-3.5 py-1.5 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50";
const Err = ({ msg }: { msg: string }) => msg ? <div className="p-2.5 rounded-lg bg-red-50 text-red-700 text-sm">{msg}</div> : null;
const Ok = ({ msg }: { msg: string }) => msg ? <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-700 text-sm">{msg}</div> : null;

interface PreviewRow {
  row?: number;
  readerId?: string;
  cardId?: string;
  name?: string;
  oldClass?: string;
  newClass?: string;
  className?: string;
  openCodes?: string[];
  openTitles?: string[];
  reason?: string;
  count?: number;
  candidates?: string[];
}

interface PreviewRes {
  fromYear: string;
  toYear: string;
  outsideWindow?: boolean;
  alreadyDone?: boolean;
  promote?: PreviewRow[];
  repeat?: PreviewRow[];
  graduate?: PreviewRow[];
  graduateWithLoans?: PreviewRow[];
  notFound?: PreviewRow[];
  ambiguous?: PreviewRow[];
  notInFile?: PreviewRow[];
  invalid?: PreviewRow[];
}

interface LastRoll {
  id: string;
  fromYear: string;
  toYear: string;
  at: string;
  by: string;
  counts?: { promote?: number; repeat?: number; graduate?: number; graduateWithLoans?: number };
}

interface AppliedRes {
  id: string;
  fromYear: string;
  toYear: string;
  counts?: { promote?: number; repeat?: number; graduate?: number; graduateWithLoans?: number };
  graduateWithLoans?: PreviewRow[];
}

export function RolloverModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<{ cardId?: string; name: string; oldClass: string; newClass: string }[]>([]);
  const [pv, setPv] = useState<PreviewRes | null>(null);
  const [fromYear, setFromYear] = useState("");
  const [lastRoll, setLastRoll] = useState<LastRoll | null>(null);
  const [applied, setApplied] = useState<AppliedRes | null>(null);
  const [confirmTxt, setConfirmTxt] = useState("");
  const [backupAck, setBackupAck] = useState(false);
  const [undoTxt, setUndoTxt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const loadLast = () => {
    fetchLastRollover().then((r) => setLastRoll(r as LastRoll | null)).catch(() => {});
  };
  useEffect(() => { loadLast(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy && rows.length === 0) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy, rows.length]);

  const handleFile = async (file: File) => {
    setError(""); setOk(""); setApplied(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer());
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      const parsed = raw.map((r) => ({
        cardId: String(r["Mã thẻ"] ?? r["Ma the"] ?? "").trim(),
        name: String(r["Họ tên"] ?? r["Họ và tên"] ?? "").trim(),
        oldClass: String(r["Lớp cũ"] ?? r["Lop cu"] ?? "").trim(),
        newClass: String(r["Lớp mới"] ?? r["Lop moi"] ?? "").trim(),
      })).filter((r) => r.name || r.cardId || r.oldClass || r.newClass);
      setRows(parsed);
      setBusy(true);
      const res = (await previewRollover(parsed)) as unknown as PreviewRes;
      setPv(res);
      setFromYear(res.fromYear || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi đọc file");
    } finally {
      setBusy(false);
    }
  };

  const doApply = async () => {
    setError(""); setOk(""); setBusy(true);
    try {
      const res = (await applyRollover(rows, confirmTxt.trim(), pv?.outsideWindow ? fromYear : undefined)) as unknown as AppliedRes;
      setApplied(res);
      setConfirmTxt("");
      setOk(`Đã chuyển năm học ${res.fromYear} → ${res.toYear}`);
      loadLast();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi chuyển năm học");
    } finally {
      setBusy(false);
    }
  };

  const doUndo = async () => {
    if (!lastRoll?.id) return;
    setError(""); setOk(""); setBusy(true);
    try {
      const res = await undoRollover(lastRoll.id, undoTxt.trim());
      setOk(`Đã hoàn tác lần chuyển ${lastRoll.fromYear} → ${lastRoll.toYear} (${res.restored} bạn đọc)`);
      setUndoTxt("");
      setApplied(null);
      setPv(null);
      loadLast();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi hoàn tác");
    } finally {
      setBusy(false);
    }
  };

  const exportErrors = () => {
    if (!pv) return;
    const errRows = [
      ...(pv.invalid ?? []).map((x) => ({ "Loại": "Lỗi định dạng", "Dòng": x.row, "Mã thẻ": x.cardId || "", "Họ tên": x.name || "", "Lớp cũ": x.oldClass || "", "Lớp mới": x.newClass || "", "Chi tiết": x.reason || "" })),
      ...(pv.ambiguous ?? []).map((x) => ({ "Loại": "Trùng tên", "Dòng": x.row, "Mã thẻ": (x.candidates ?? []).join(", "), "Họ tên": x.name || "", "Lớp cũ": x.oldClass || "", "Lớp mới": x.newClass || "", "Chi tiết": `Có ${x.count} bạn đọc trùng — điền cột Mã thẻ` })),
      ...(pv.notFound ?? []).map((x) => ({ "Loại": "Không tìm thấy", "Dòng": x.row, "Mã thẻ": x.cardId || "", "Họ tên": x.name || "", "Lớp cũ": x.oldClass || "", "Lớp mới": x.newClass || "", "Chi tiết": "Không khớp bạn đọc đang học" })),
    ];
    exportExcel("Danh-sach-loi-chuyen-nam-hoc.xlsx", [{ name: "Lỗi chuyển năm học", rows: errRows }]);
  };

  const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));

  const printWaiting = (list: PreviewRow[]) => {
    const w = window.open("", "_blank");
    if (!w) return;
    const trs = list.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.readerId)}</td><td>${esc(x.name)}</td><td>${esc(x.oldClass)}</td><td>${esc((x.openCodes ?? []).join(", "))}</td><td>${esc((x.openTitles ?? []).join("; "))}</td></tr>`).join("");
    w.document.write(`<html><head><title>Danh sách học sinh chờ trả sách</title><style>body{font-family:sans-serif;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px;text-align:left}</style></head><body><h2>Danh sách học sinh lớp 9 chờ trả sách</h2><table><thead><tr><th>STT</th><th>Mã thẻ</th><th>Họ tên</th><th>Lớp</th><th>Mã ĐKCB</th><th>Tên sách</th></tr></thead><tbody>${trs}</tbody></table></body></html>`);
    w.document.close();
    w.print();
  };

  const baseY = Number((pv?.fromYear || "2026-2027").split("-")[0]) || 2026;
  const yearOptions = [`${baseY - 1}-${baseY}`, `${baseY}-${baseY + 1}`, `${baseY + 1}-${baseY + 2}`];
  const errCount = (pv?.invalid ?? []).length + (pv?.ambiguous ?? []).length + (pv?.notFound ?? []).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rollover-modal-title"
      onClick={(e) => { if (e.target === e.currentTarget && !busy && rows.length === 0) onClose(); }}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-2xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <h2 id="rollover-modal-title" className="text-lg font-bold text-gray-900">Chuyển năm học cho bạn đọc</h2>
          <button onClick={onClose} className={btnGhost}>Đóng</button>
        </div>

        <Err msg={error} /><Ok msg={ok} />

        {lastRoll && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 text-sm">
            <div className="font-medium text-amber-900">
              Lần chuyển gần nhất: {lastRoll.fromYear} → {lastRoll.toYear}, lúc {new Date(lastRoll.at).toLocaleString("vi-VN")}, bởi {lastRoll.by}, lên lớp {lastRoll.counts?.promote ?? 0} / ở lại {lastRoll.counts?.repeat ?? 0} / ra trường {lastRoll.counts?.graduate ?? 0} / chờ trả sách {lastRoll.counts?.graduateWithLoans ?? 0}
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <input className={`${field} max-w-[180px]`} placeholder="Gõ HOAN-TAC" value={undoTxt} onChange={(e) => setUndoTxt(e.target.value)} />
              <button disabled={busy || undoTxt.trim() !== "HOAN-TAC"} onClick={doUndo} className={btnDanger}>Hoàn tác lần chuyển này</button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2 items-center">
          <button onClick={() => exportExcel("Mau-chuyen-nam-hoc.xlsx", [{ name: "ChuyenNamHoc", rows: [
            { "Mã thẻ": "", "Họ tên": "Nguyễn Văn A", "Lớp cũ": "6A1", "Lớp mới": "7A1" },
            { "Mã thẻ": "", "Họ tên": "Trần Thị B", "Lớp cũ": "7A1", "Lớp mới": "7A1" },
            { "Mã thẻ": "", "Họ tên": "Lê Văn C", "Lớp cũ": "9A1", "Lớp mới": "Ra trường" },
          ] }])} className={btnGhost}>Tải file mẫu</button>
          <button disabled={busy} onClick={() => fileRef.current?.click()} className={btnPrimary}>Chọn file Excel danh sách</button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }} />
        </div>

        {pv && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-3 items-center bg-gray-50 p-3 rounded-xl">
              <span>Năm học: <strong>{pv.outsideWindow ? fromYear : pv.fromYear} → {pv.outsideWindow && fromYear ? `${Number(fromYear.split("-")[0]) + 1}-${Number(fromYear.split("-")[0]) + 2}` : pv.toYear}</strong></span>
              {pv.outsideWindow && (
                <label className="flex items-center gap-2 text-amber-800">
                  <span>Ngoài kỳ 15/5–31/8, chọn năm chuyển:</span>
                  <select className={field} value={fromYear} onChange={async (e) => {
                    const nextY = e.target.value;
                    setFromYear(nextY);
                    if (rows.length) {
                      try { setPv((await previewRollover(rows, nextY)) as unknown as PreviewRes); } catch {}
                    }
                  }}>
                    {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </label>
              )}
              {errCount > 0 && <button onClick={exportErrors} className={btnGhost}>Xuất danh sách lỗi ({errCount})</button>}
              {(pv.graduateWithLoans ?? []).length > 0 && <button onClick={() => printWaiting(pv.graduateWithLoans ?? [])} className={btnGhost}>In danh sách chờ trả sách ({(pv.graduateWithLoans ?? []).length})</button>}
            </div>

            {pv.alreadyDone && <div className="p-2 bg-red-50 text-red-700 rounded-lg">Năm học {pv.toYear} đã được chuyển trước đó.</div>}

            {[
              { title: "Lỗi định dạng", list: pv.invalid ?? [], open: true },
              { title: "Trùng tên (Điền cột Mã thẻ)", list: pv.ambiguous ?? [], open: true },
              { title: "Không tìm thấy", list: pv.notFound ?? [], open: true },
              { title: "Lên lớp", list: pv.promote ?? [], open: false },
              { title: "Ở lại lớp", list: pv.repeat ?? [], open: false },
              { title: "Ra trường", list: pv.graduate ?? [], open: false },
              { title: "Chờ trả sách (lớp 9 còn sách)", list: pv.graduateWithLoans ?? [], open: false },
              { title: "Không có trong file", list: pv.notInFile ?? [], open: false },
            ].map((g) => g.list.length > 0 && (
              <details key={g.title} open={g.open} className="border rounded-xl p-3">
                <summary className="font-semibold cursor-pointer">{g.title} ({g.list.length})</summary>
                <ul className="mt-2 space-y-1 text-xs text-gray-700 max-h-40 overflow-y-auto">
                  {g.list.slice(0, 50).map((x, i) => (
                    <li key={i}>
                      {x.row ? `Dòng ${x.row}: ` : ""}{x.readerId ? `[${x.readerId}] ` : ""}{x.name || x.cardId} ({x.oldClass || x.className}{x.newClass ? ` → ${x.newClass}` : ""})
                      {x.reason ? ` — ${x.reason}` : ""}
                      {x.candidates?.length ? ` — Điền cột Mã thẻ: ${x.candidates.join(", ")}` : ""}
                      {x.openCodes?.length ? ` — Đang mượn: ${x.openCodes.join(", ")}` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            ))}

            {!applied && (
              <div className="space-y-2 pt-2 border-t">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={backupAck} onChange={(e) => setBackupAck(e.target.checked)} />
                  Tôi đã tải bản sao lưu trước khi chuyển năm học
                </label>
                <div className="flex flex-wrap gap-2 items-center">
                  <input className={`${field} max-w-[220px]`} placeholder="Gõ CHUYEN-NAM-HOC" value={confirmTxt} onChange={(e) => setConfirmTxt(e.target.value)} />
                  <button disabled={busy || !backupAck || pv.alreadyDone || (pv.invalid ?? []).length > 0 || (pv.ambiguous ?? []).length > 0 || confirmTxt.trim() !== "CHUYEN-NAM-HOC"} onClick={doApply} className={btnPrimary}>
                    Áp dụng chuyển năm học
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default RolloverModal;
