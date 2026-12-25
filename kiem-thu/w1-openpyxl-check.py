import math
import re
import shutil
import subprocess
import sys
from pathlib import Path
import openpyxl
from openpyxl.utils import coordinate_to_tuple, get_column_letter

FORBIDDEN_FUNCS = re.compile(
    r"(?:^|[^A-Z0-9_.])("
    r"XLOOKUP|XMATCH|FILTER|UNIQUE|SORT|SORTBY|SEQUENCE|LET|LAMBDA|IFS|"
    r"TEXTJOIN|MAXIFS|MINIFS|SWITCH|CONCAT|RANDARRAY|TEXTSPLIT|TEXTBEFORE|"
    r"TEXTAFTER|TOCOL|TOROW|CHOOSECOLS|CHOOSEROWS|TAKE|DROP|MAP|REDUCE|SCAN|"
    r"BYROW|BYCOL|MAKEARRAY"
    r")\s*\(",
    re.I,
)
EXCEL_ERRORS = {"#REF!", "#NAME?", "#VALUE!", "#DIV/0!", "#N/A", "#NUM!"}
BAD_SHEET_CHARS_RE = re.compile(r"[\\/?*\[\]:]")

RE_SUM = re.compile(r"^SUM\(([A-Z]+\d+):([A-Z]+\d+)\)$")
RE_SUM3_MUL = re.compile(r"^\(([A-Z]+\d+)\+([A-Z]+\d+)\+([A-Z]+\d+)\)\*([A-Z]+\d+)$")
RE_MUL2 = re.compile(r"^([A-Z]+\d+)\*([A-Z]+\d+)$")
RE_ADD2 = re.compile(r"^([A-Z]+\d+)\+([A-Z]+\d+)$")
RE_AUDIT_EXP = re.compile(r"^MAX\(0,([A-Z]+\d+)-([A-Z]+\d+)\)\+([A-Z]+\d+)$")
RE_AUDIT_DIFF = re.compile(r"^([A-Z]+\d+)\+([A-Z]+\d+)-([A-Z]+\d+)$")
RE_MINLIST_MISS = re.compile(r'^IF\(([A-Z]+\d+)="([^"]*)",0,MAX\(0,([A-Z]+\d+)-([A-Z]+\d+)\)\)$')
RE_IFERROR_DIV = re.compile(r"^IFERROR\(([A-Z]+\d+)/([A-Z]+\d+),0\)$")


def read_num(ws_f, ws_v, coord: str, memo: dict[str, float]) -> float:
    if coord in memo:
        return memo[coord]
    vf = ws_f[coord].value
    if isinstance(vf, str) and vf.startswith("="):
        return eval_formula(ws_f, ws_v, coord, memo, set())
    vv = ws_v[coord].value
    if vv is None or vv == "":
        return 0.0
    if isinstance(vv, bool) or not isinstance(vv, (int, float)) or not math.isfinite(vv):
        raise ValueError(f"Non-numeric input cell {coord}: {vv!r}")
    return float(vv)


def read_str(ws_v, coord: str) -> str:
    vv = ws_v[coord].value
    return "" if vv is None else str(vv)


def eval_formula(ws_f, ws_v, coord: str, memo: dict[str, float], visiting: set[str]) -> float:
    if coord in memo:
        return memo[coord]
    if coord in visiting:
        raise ValueError(f"Circular formula reference at {coord}")
    visiting.add(coord)
    try:
        raw = ws_f[coord].value
        if not (isinstance(raw, str) and raw.startswith("=")):
            return read_num(ws_f, ws_v, coord, memo)
        expr = raw[1:].strip()

        m = RE_SUM.match(expr)
        if m:
            r1, c1 = coordinate_to_tuple(m.group(1))
            r2, c2 = coordinate_to_tuple(m.group(2))
            if r1 > r2:
                r1, r2 = r2, r1
            if c1 > c2:
                c1, c2 = c2, c1
            total = 0.0
            for r in range(r1, r2 + 1):
                for c in range(c1, c2 + 1):
                    total += read_num(ws_f, ws_v, f"{get_column_letter(c)}{r}", memo)
            memo[coord] = total
            return total

        m = RE_SUM3_MUL.match(expr)
        if m:
            a = read_num(ws_f, ws_v, m.group(1), memo)
            b = read_num(ws_f, ws_v, m.group(2), memo)
            c = read_num(ws_f, ws_v, m.group(3), memo)
            d = read_num(ws_f, ws_v, m.group(4), memo)
            val = (a + b + c) * d
            memo[coord] = val
            return val

        m = RE_MUL2.match(expr)
        if m:
            val = read_num(ws_f, ws_v, m.group(1), memo) * read_num(ws_f, ws_v, m.group(2), memo)
            memo[coord] = val
            return val

        m = RE_ADD2.match(expr)
        if m:
            val = read_num(ws_f, ws_v, m.group(1), memo) + read_num(ws_f, ws_v, m.group(2), memo)
            memo[coord] = val
            return val

        m = RE_AUDIT_EXP.match(expr)
        if m:
            g = read_num(ws_f, ws_v, m.group(1), memo)
            o = read_num(ws_f, ws_v, m.group(2), memo)
            b = read_num(ws_f, ws_v, m.group(3), memo)
            val = max(0.0, g - o) + b
            memo[coord] = val
            return val

        m = RE_AUDIT_DIFF.match(expr)
        if m:
            cg = read_num(ws_f, ws_v, m.group(1), memo)
            cb = read_num(ws_f, ws_v, m.group(2), memo)
            exp = read_num(ws_f, ws_v, m.group(3), memo)
            val = cg + cb - exp
            memo[coord] = val
            return val

        m = RE_MINLIST_MISS.match(expr)
        if m:
            st = read_str(ws_v, m.group(1))
            if st == m.group(2):
                val = 0.0
            else:
                req = read_num(ws_f, ws_v, m.group(3), memo)
                have = read_num(ws_f, ws_v, m.group(4), memo)
                val = max(0.0, req - have)
            memo[coord] = val
            return val

        m = RE_IFERROR_DIV.match(expr)
        if m:
            num = read_num(ws_f, ws_v, m.group(1), memo)
            den = read_num(ws_f, ws_v, m.group(2), memo)
            val = 0.0 if den == 0.0 else num / den
            memo[coord] = val
            return val

        raise ValueError(f"Unsupported formula pattern {raw!r}")
    finally:
        visiting.discard(coord)


def check_workbook(xlsx_path: Path) -> tuple[int, int]:
    wb_f = openpyxl.load_workbook(xlsx_path, data_only=False)
    wb_v = openpyxl.load_workbook(xlsx_path, data_only=True)
    sheet_count = len(wb_f.sheetnames)
    formula_count = 0
    errors: list[str] = []

    for name in wb_f.sheetnames:
        if len(name) > 31 or BAD_SHEET_CHARS_RE.search(name):
            errors.append(f"{xlsx_path.name}!{name!r}: invalid sheet name (>31 chars or forbidden char)")
        ws_f = wb_f[name]
        ws_v = wb_v[name]
        memo: dict[str, float] = {}
        for r in range(1, ws_f.max_row + 1):
            for c in range(1, ws_f.max_column + 1):
                cf = ws_f.cell(r, c)
                cv = ws_v.cell(r, c)
                val_f = cf.value
                val_v = cv.value
                if isinstance(val_f, str) and val_f in EXCEL_ERRORS:
                    errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: formula-pass error {val_f!r}")
                if isinstance(val_v, str) and val_v in EXCEL_ERRORS:
                    errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: cached error {val_v!r}")
                if isinstance(val_f, str) and val_f.startswith("="):
                    formula_count += 1
                    if val_f.startswith("=="):
                        errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: double '=' formula {val_f!r}")
                    stripped = re.sub(r'"(?:[^"]|"")*"', '""', val_f)
                    if FORBIDDEN_FUNCS.search(stripped):
                        errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: non-Excel-2007 function in {val_f!r}")
                    if val_v is None or isinstance(val_v, bool) or not isinstance(val_v, (int, float)) or not math.isfinite(val_v):
                        errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: formula {val_f!r} missing finite cached numeric value (got {val_v!r})")
                        continue
                    try:
                        expected = eval_formula(ws_f, ws_v, cf.coordinate, memo, set())
                        if abs(float(val_v) - expected) > 1e-6:
                            errors.append(
                                f"{xlsx_path.name}!{name}!{cf.coordinate}: formula {val_f!r} cached={val_v} != recomputed={expected}"
                            )
                    except Exception as exc:
                        errors.append(f"{xlsx_path.name}!{name}!{cf.coordinate}: {exc}")

    recalc_script = Path(__file__).resolve().parent.parent / ".agents" / "skills" / "xlsx" / "scripts" / "recalc.py"
    if shutil.which("soffice") and recalc_script.exists():
        proc = subprocess.run([sys.executable, str(recalc_script), str(xlsx_path)], capture_output=True, text=True)
        if proc.returncode != 0:
            errors.append(f"{xlsx_path.name}: recalc.py failed: {proc.stdout} {proc.stderr}")

    if errors:
        for e in errors:
            print("FAIL:", e, file=sys.stderr)
        sys.exit(1)
    print(f"OK {xlsx_path.name}: sheets={sheet_count} {wb_f.sheetnames}, formulas={formula_count}")
    return sheet_count, formula_count


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python kiem-thu/w1-openpyxl-check.py <xlsx-or-dir> [...]", file=sys.stderr)
        sys.exit(2)

    files: list[Path] = []
    for arg in sys.argv[1:]:
        p = Path(arg)
        if p.is_dir():
            files.extend(sorted(p.glob("*.xlsx")))
        elif p.is_file():
            files.append(p)
        else:
            print(f"FAIL: path not found: {p}", file=sys.stderr)
            sys.exit(1)

    if not files:
        print("FAIL: no .xlsx files provided/found", file=sys.stderr)
        sys.exit(1)

    total_sheets = 0
    total_formulas = 0
    for f in files:
        s, n = check_workbook(f)
        total_sheets += s
        total_formulas += n

    if total_formulas <= 0:
        print("FAIL: expected > 0 formulas verified across input workbooks", file=sys.stderr)
        sys.exit(1)

    print(
        f"PASS openpyxl dual-pass + independent recomputation "
        f"(workbooks={len(files)}, sheets={total_sheets}, formulas={total_formulas})"
    )


if __name__ == "__main__":
    main()
