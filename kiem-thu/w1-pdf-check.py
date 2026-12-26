import re
import sys
from pathlib import Path
from pypdf import PdfReader


def normalize_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    if len(sys.argv) < 4:
        print(
            "Usage: python kiem-thu/w1-pdf-check.py <pdf_path> <min_pages> <landscape|portrait> [required_token ...]",
            file=sys.stderr,
        )
        sys.exit(2)

    pdf_path = Path(sys.argv[1])
    min_pages = int(sys.argv[2])
    orientation = sys.argv[3].strip().lower()
    required_tokens = sys.argv[4:]

    if orientation not in ("landscape", "portrait"):
        print(f"FAIL {pdf_path.name}: invalid orientation '{orientation}' (expected landscape|portrait)", file=sys.stderr)
        sys.exit(2)

    reader = PdfReader(str(pdf_path))
    pages = len(reader.pages)
    if pages < min_pages:
        print(f"FAIL {pdf_path.name}: expected >= {min_pages} pages, got {pages}", file=sys.stderr)
        sys.exit(1)

    box = reader.pages[0].mediabox
    width = round(float(box.width))
    height = round(float(box.height))
    if orientation == "landscape" and not (float(box.width) > float(box.height)):
        print(f"FAIL {pdf_path.name}: expected landscape (width > height), got {width}x{height}", file=sys.stderr)
        sys.exit(1)
    if orientation == "portrait" and not (float(box.height) > float(box.width)):
        print(f"FAIL {pdf_path.name}: expected portrait (height > width), got {width}x{height}", file=sys.stderr)
        sys.exit(1)

    raw_text = "\n".join((p.extract_text() or "") for p in reader.pages)
    norm_text = normalize_ws(raw_text)
    if not re.search(r"[\u00C0-\u024F\u1E00-\u1EFF]", norm_text):
        print(f"FAIL {pdf_path.name}: no Vietnamese diacritic characters extracted from PDF text", file=sys.stderr)
        sys.exit(1)

    missing = [tok for tok in required_tokens if normalize_ws(tok) not in norm_text]
    if missing:
        print(f"FAIL {pdf_path.name}: missing required tokens {missing}", file=sys.stderr)
        sys.exit(1)

    print(f"OK {pdf_path.name}: pages={pages}, size={width}x{height} ({orientation}), tokens={len(required_tokens)}")


if __name__ == "__main__":
    main()
