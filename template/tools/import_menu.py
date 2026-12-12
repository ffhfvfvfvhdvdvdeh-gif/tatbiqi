#!/usr/bin/env python3
"""Menu photo / PDF -> products for the shop (owner-side, runs on your own computer, offline).

    python tools/import_menu.py menu.jpg                  # writes tools/out/menu.products.json + menu.import.sql
    npx wrangler d1 execute DB --local  --file=tools/out/menu.import.sql   # load into the local database
    npx wrangler d1 execute DB --remote --file=tools/out/menu.import.sql   # or the online shop (after deploy)

Or open the dashboard -> «استيراد المنيو» and upload the .products.json to review the rows first (recommended).

Steps
1. Docling (open source, `pip install docling`) reads the PDF/image and runs OCR. For Arabic + French menus it uses the
   Tesseract CLI with `ara+fra` when installed (best for Arabic), otherwise Docling's default OCR engine.
2. The text pieces are put back into rows using their position on the page (a name on the right and its price on the
   left of the same line become one row), because menus are laid out in columns.
3. The rows become products {name, description, price (MAD), category}:
   - with Caimex (env CAIMEX_API_KEY, or the same line in .dev.vars) -> an AI model structures them;
   - without a key -> a simple offline rule parser (same rules as src/worker/combo/menuParser.ts).
4. Output: products JSON (for the dashboard) and a SQL file (for `wrangler d1 execute`).

Never prints keys. OCR is not perfect: always review prices before publishing.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CATEGORY = "منتجات مستوردة"

# ----------------------------------------------------------------------------- settings / keys

def read_dev_vars() -> dict[str, str]:
    """Reads KEY=value lines from .dev.vars without printing anything."""
    values: dict[str, str] = {}
    path = ROOT / ".dev.vars"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            m = re.match(r"^\s*([A-Z0-9_]+)\s*=\s*(.*)$", line)
            if m and m.group(2).strip():
                values[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return values


def setting(name: str, default: str = "") -> str:
    return os.environ.get(name) or read_dev_vars().get(name) or default

# ----------------------------------------------------------------------------- 1. Docling

def find_tessdata() -> str | None:
    """A tessdata folder that has Arabic (ara) and the tsv config, or None."""
    candidates = [os.environ.get("TESSDATA_PREFIX"), "/usr/share/tesseract-ocr/5/tessdata", "/usr/share/tesseract-ocr/4.00/tessdata",
                  "/usr/share/tessdata", "/opt/homebrew/share/tessdata", "/usr/local/share/tessdata",
                  r"C:\Program Files\Tesseract-OCR\tessdata"]
    for c in candidates:
        if c and (Path(c) / "ara.traineddata").exists() and (Path(c) / "configs" / "tsv").exists():
            return c
    return None


def prepare_image(path: Path, workdir: Path) -> Path:
    """Upscales small photos (OCR reads Arabic much better above ~2000 px wide)."""
    if path.suffix.lower() == ".pdf":
        return path
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    if im.width < 2000:
        factor = 2000 / im.width
        im = im.resize((round(im.width * factor), round(im.height * factor)), Image.LANCZOS)
    out = workdir / (path.stem + "_prepared.png")
    im.save(out)
    return out


def docling_rows(path: Path, langs: list[str]) -> tuple[list[str], str, str]:
    """Runs Docling and returns (rows rebuilt by position, markdown, ocr engine name)."""
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption

    opts = PdfPipelineOptions(do_ocr=True, do_table_structure=True)
    engine = "docling-default"
    tessdata = find_tessdata()
    if shutil.which("tesseract") and tessdata:
        from docling.datamodel.pipeline_options import TesseractCliOcrOptions
        os.environ["TESSDATA_PREFIX"] = tessdata
        opts.ocr_options = TesseractCliOcrOptions(lang=langs, force_full_page_ocr=True)
        engine = f"tesseract ({'+'.join(langs)})"
    else:
        print("! Tesseract with Arabic (ara) not found: using Docling's default OCR. Arabic may be read poorly.\n"
              "  Install: Ubuntu `sudo apt install tesseract-ocr tesseract-ocr-ara tesseract-ocr-fra`, macOS `brew install tesseract-lang`.",
              file=sys.stderr)
    converter = DocumentConverter(format_options={
        InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts),
        InputFormat.PDF: PdfFormatOption(pipeline_options=opts),
    })
    doc = converter.convert(str(path)).document
    markdown = doc.export_to_markdown()

    # Rebuild rows: group text pieces whose vertical centres line up, per page; read right-to-left.
    pieces = []
    for item in doc.texts:
        text = clean_bidi(getattr(item, "text", "") or "")
        if not text.strip() or not item.prov:
            continue
        prov = item.prov[0]
        bbox = prov.bbox.to_top_left_origin(page_height=doc.pages[prov.page_no].size.height)
        pieces.append((prov.page_no, bbox.t, bbox.b, bbox.l, bbox.r, text.strip()))
    pieces.sort(key=lambda p: (p[0], (p[1] + p[2]) / 2))
    rows: list[list[tuple]] = []
    for p in pieces:
        centre, height = (p[1] + p[2]) / 2, p[2] - p[1]
        if rows:
            last = rows[-1]
            lc = sum((q[1] + q[2]) / 2 for q in last) / len(last)
            lh = max(q[2] - q[1] for q in last)
            if p[0] == last[0][0] and abs(centre - lc) < 0.45 * max(height, lh):
                last.append(p)
                continue
        rows.append([p])
    lines = []
    for row in rows:
        row.sort(key=lambda q: -q[4])  # rightmost first (Arabic reading order)
        cells = [q[5] for q in row]
        price_cells = [c for c in cells if PRICE_CELL.search(normalize(c)) and len(re.sub(r"[\d\s.,]", "", c)) <= 8]
        names = [c for c in cells if c not in price_cells]
        if price_cells and names:
            lines.append(f"{'  '.join(names)} ..... {price_cells[-1]}")
        else:
            lines.append("  ".join(cells))
    return lines, markdown, engine

# ----------------------------------------------------------------------------- 2. offline parser (port of menuParser.ts)

def clean_bidi(s: str) -> str:
    return re.sub(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", s)


def normalize(s: str) -> str:
    s = clean_bidi(s).replace("&gt;", ">").replace("&lt;", "<").replace("&amp;", "&")
    s = s.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789"))
    return s.replace("٫", ".").replace("٬", "")


CUR = r"(?:دراهم|درهم|د\.?\s?م\.?|dhs?|mad|dirhams?|drh)"
NUM = r"(\d{1,5}(?:[.,]\d{1,2})?)"
PRICE_AFTER = re.compile(NUM + r"\s*" + CUR + r"(?![^\W\d_])", re.I)
PRICE_BEFORE = re.compile(r"(?<![^\W\d_])" + CUR + r"\s*" + NUM, re.I)
PRICE_TRAILING = re.compile(r"(?:\.{2,}|…|\s[-–—:|]\s?|\s{2,})\s*" + NUM + r"\s*$")
LEADER_ROW = re.compile(r"^(.*?[^\W\d_].*?)\s*(?:\.{3,}|…{2,})\s*(.+)$")
PRICE_ONLY = re.compile(r"^\s*" + NUM + r"\s*" + CUR + r"?\s*$", re.I)
PRICE_CELL = re.compile(r"\d{1,5}(?:[.,]\d{1,2})?")
ALWAYS_SKIP = re.compile(r"(?:\+?212|\b0[5-7])[\s.]?\d{2}(?:[\s.]?\d{2}){3}|livraison|delivery|commande|t[ée]l\b|whatsapp|instagram|facebook|www\.|https?:|التوصيل|توصيل|الطلب\s*:|الهاتف|واتساب", re.I)
TITLE_WORDS = re.compile(r"^(?:la carte|carte|menu|المنيو|قائمة الطعام)\b|\b(?:la carte|المنيو)\b", re.I)
ARABIC = re.compile(r"[\u0600-\u06FF]")
LETTERS = re.compile(r"[^\W\d_]{2,}")


def mostly_latin(s: str) -> bool:
    """More Latin letters than Arabic ones (OCR often sprinkles a stray Arabic letter into French lines)."""
    return len(re.findall(r"[A-Za-zÀ-ÿ]", s)) > 2 * len(ARABIC.findall(s))


def to_price(raw: str):
    try:
        v = round(float(raw.replace(",", ".")))
    except ValueError:
        return None
    return v if 0 < v <= 100000 else None


def extract_price(line: str):
    for rx in (PRICE_AFTER, PRICE_BEFORE, PRICE_TRAILING):
        m = rx.search(line)
        if m:
            p = to_price(m.group(1))
            if p is not None:
                return p, (line[: m.start()] + " " + line[m.end():]).strip()
    return None


def clean_name(s: str) -> str:
    s = re.sub(r"\s*\.{2,}\s*", " ", s)
    s = re.sub(r"^[\s.\-–—_:|·•*#>]+|[\s.\-–—_:|·•*]+$", "", s)
    return re.sub(r"\s{2,}", " ", s).strip()


def looks_like_header(lines: list[str], i: int) -> bool:
    line = lines[i]
    if len(line) > 60 or extract_price(line):
        return False
    nxt = lines[i + 1] if i + 1 < len(lines) else None
    after = lines[i + 2] if i + 2 < len(lines) else None
    if not nxt:
        return False
    if LEADER_ROW.match(nxt):
        return True
    ep = extract_price(nxt)
    if ep and LETTERS.search(ep[1]):
        return True
    if not ep and after and PRICE_ONLY.match(after):
        return True
    if not ep and ARABIC.search(line) and not ARABIC.search(nxt) and after:
        after_next = lines[i + 3] if i + 3 < len(lines) else None
        return bool(after_next and (extract_price(after) or extract_price(after_next) or PRICE_ONLY.match(after_next)))
    return False


def parse_menu_text(raw: str) -> list[dict]:
    lines = [re.sub(r"^#+\s*", "", l).strip() for l in normalize(raw).splitlines()]
    lines = [l for l in lines if l and not re.fullmatch(r"[-|:\s]+", l)]
    out: list[dict] = []
    category, pending_name, pending_price, last, last_line = DEFAULT_CATEGORY, None, None, None, -1

    def push(name, price, review=False):
        nonlocal last
        last = {"name": clean_name(name)[:120], "description": "", "price": price, "category": category}
        if review:
            last["review"] = True
        out.append(last)

    for i, line in enumerate(lines):
        if ALWAYS_SKIP.search(line) or (TITLE_WORDS.search(line) and not extract_price(line)):
            continue
        row = LEADER_ROW.match(line)
        if row and LETTERS.search(clean_name(row.group(1))):
            # Name on one side, price on the other. An unreadable price stays 0 + review, never guessed.
            right = row.group(2)
            ep = extract_price(" .." + right)
            digits = re.search(r"\d{1,5}(?:[.,]\d{1,2})?", right)
            price = ep[0] if ep else (to_price(digits.group(0)) if digits else None)
            push(row.group(1), price or 0, price is None)
            last_line, pending_name, pending_price = i, None, None
            continue
        only = PRICE_ONLY.match(line)
        if only:
            price = to_price(only.group(1))
            if price is None:
                continue
            if pending_name:
                push(pending_name, price); last_line = i; pending_name = None
            else:
                pending_price = price
            continue
        found = extract_price(line)
        if found and LETTERS.search(found[1]):
            price, rest = found
            if pending_name and not ARABIC.search(rest) and ARABIC.search(pending_name):
                push(pending_name, price); last["description"] = clean_name(rest)
            else:
                push(rest, price)
            last_line, pending_name, pending_price = i, None, None
            continue
        text = clean_name(line)
        if not LETTERS.search(text):
            continue
        if pending_price is not None:
            push(text, pending_price); last_line = i; pending_price = None
            continue
        if last and last_line == i - 1 and not pending_name and not last["description"] and ARABIC.search(last["name"]) and mostly_latin(text):
            last["description"] = text
            continue
        if looks_like_header(lines, i):
            m = re.search(r"[\u0600-\u06FF][\u0600-\u06FF\s]*[\u0600-\u06FF]", text)
            category = (m.group(0) if m else text).strip()[:60]
            pending_name = None
            continue
        if pending_name and ARABIC.search(pending_name) and not ARABIC.search(text):
            pending_name = f"{pending_name}\0{text}"
            continue
        pending_name = text
    for p in out:
        if "\0" in p["name"]:
            ar, fr = p["name"].split("\0", 1)
            p["name"] = clean_name(ar)
            p["description"] = p["description"] or clean_name(fr)
    return clean_products(out)


def clean_products(items) -> list[dict]:
    seen, out = set(), []
    for r in items if isinstance(items, list) else []:
        if not isinstance(r, dict):
            continue
        name = clean_name(normalize(str(r.get("name") or "")))[:120]
        m = re.search(r"\d{1,6}(?:[.,]\d{1,2})?", normalize(str(r.get("price") or "")))
        price = to_price(m.group(0)) if m else None
        review = price is None and r.get("review") is True
        if review:
            price = 0
        if len(name) < 2 or price is None or name.lower() in seen:
            continue
        seen.add(name.lower())
        row = {"name": name, "description": str(r.get("description") or "").strip()[:2000], "price": price,
               "category": (str(r.get("category") or "").strip() or DEFAULT_CATEGORY)[:60]}
        if review:
            row["review"] = True
        out.append(row)
    return out[:300]

# ----------------------------------------------------------------------------- 3. Caimex (optional)

def structure_with_caimex(text: str, key: str) -> list[dict]:
    base = setting("CAIMEX_BASE_URL", "https://api.caimex.ai/v1").rstrip("/")
    body = {
        "model": setting("CAIMEX_MODEL", "caimex/auto"),
        "temperature": 0.2,
        "max_tokens": 3000,
        "messages": [
            {"role": "system", "content": (
                "You turn raw text of a Moroccan shop menu (Arabic, Darija, French; it may come from OCR and be out of order) into products. "
                'Answer with JSON only: {"products":[{"name":"...","description":"...","price":90,"category":"..."}]}. '
                "price = whole number of Moroccan dirhams. name = as written, Arabic first if present. description = French name and/or size. "
                "category = the menu section, Arabic if available. Ignore delivery fees, phone numbers and titles. Never invent items or prices.")},
            {"role": "user", "content": text[:12000]},
        ],
    }
    req = urllib.request.Request(f"{base}/chat/completions", data=json.dumps(body).encode(), method="POST",
                                 headers={"content-type": "application/json", "authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = json.load(resp)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Caimex answered HTTP {e.code}") from None
    except Exception:
        raise RuntimeError("Caimex: network error") from None
    content = data["choices"][0]["message"]["content"]
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", content)
    content = m.group(1) if m else content
    start = min([i for i in (content.find("{"), content.find("[")) if i >= 0], default=-1)
    parsed = json.loads(content[start:content.rfind("}" if content[start] == "{" else "]") + 1])
    return clean_products(parsed["products"] if isinstance(parsed, dict) else parsed)

# ----------------------------------------------------------------------------- 4. output

def sql_quote(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def to_sql(products: list[dict]) -> str:
    out = ["-- Generated by tools/import_menu.py. Creates missing categories, skips products whose name already exists.",
           "-- Products have no photo yet: add photos from the dashboard."]
    for cat in dict.fromkeys(p["category"] for p in products if not p.get("review")):
        out.append(f"INSERT INTO categories (name, sort) SELECT {sql_quote(cat)}, (SELECT count(*) FROM categories) "
                   f"WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = {sql_quote(cat)});")
    for p in [p for p in products if p.get("review")]:
        out.append(f"-- SKIPPED (price unreadable, fix it in the JSON or the dashboard): {p['name']}")
    for p in [p for p in products if not p.get("review")]:
        out.append(
            "INSERT INTO products (category_id, name, description, price, images, available, sort) "
            f"SELECT (SELECT id FROM categories WHERE name = {sql_quote(p['category'])} LIMIT 1), {sql_quote(p['name'])}, "
            f"{sql_quote(p['description'])}, {int(p['price'])}, '[]', 1, (SELECT count(*) FROM products) "
            f"WHERE NOT EXISTS (SELECT 1 FROM products WHERE name = {sql_quote(p['name'])});")
    return "\n".join(out) + "\n"


def main():
    ap = argparse.ArgumentParser(description="Menu photo/PDF -> shop products (Docling + Caimex or offline parser)")
    ap.add_argument("menu", type=Path, help="menu .pdf / .jpg / .png, or a .txt with the menu text")
    ap.add_argument("--out", type=Path, default=ROOT / "tools" / "out", help="output folder (default tools/out)")
    ap.add_argument("--lang", default="ara,fra", help="OCR languages for Tesseract, default ara,fra")
    ap.add_argument("--no-ai", action="store_true", help="never call Caimex, use the offline parser")
    args = ap.parse_args()
    if not args.menu.exists():
        sys.exit(f"File not found: {args.menu}")
    args.out.mkdir(parents=True, exist_ok=True)
    started = time.time()

    if args.menu.suffix.lower() in (".txt", ".md"):
        lines, markdown, engine = normalize(args.menu.read_text(encoding="utf-8")).splitlines(), "", "text file"
    else:
        try:
            import docling  # noqa: F401
        except ImportError:
            sys.exit("Docling is not installed. Run: pip install docling   (first run downloads its models, ~1 GB)")
        with tempfile.TemporaryDirectory() as tmp:
            source = prepare_image(args.menu, Path(tmp))
            lines, markdown, engine = docling_rows(source, args.lang.split(","))
    text = "\n".join(normalize(l) for l in lines)
    stem = args.menu.stem
    (args.out / f"{stem}.text.txt").write_text(text + "\n", encoding="utf-8")
    if markdown:
        (args.out / f"{stem}.docling.md").write_text(markdown, encoding="utf-8")

    key = "" if args.no_ai else setting("CAIMEX_API_KEY")
    products, structurer = [], "offline parser"
    if key:
        try:
            products, structurer = structure_with_caimex(text, key), "Caimex " + setting("CAIMEX_MODEL", "caimex/auto")
        except Exception as e:  # never print the key: messages above contain only status codes
            print(f"! {e}. Falling back to the offline parser.", file=sys.stderr)
    if not products:
        products = parse_menu_text(text)

    (args.out / f"{stem}.products.json").write_text(json.dumps({"products": products}, ensure_ascii=False, indent=2), encoding="utf-8")
    (args.out / f"{stem}.import.sql").write_text(to_sql(products), encoding="utf-8")
    print(f"OCR: {engine} · structuring: {structurer} · {len(products)} products · {time.time() - started:.0f}s")
    for p in products:
        flag = "  <- السعر غير مقروء، راجعه" if p.get("review") else ""
        print(f"  {p['price']:>6} MAD  {p['name']}  [{p['category']}]  {p['description']}{flag}")
    print(f"\nReview:  {args.out / (stem + '.products.json')}  (dashboard -> استيراد المنيو -> upload)")
    print(f"Or load: npx wrangler d1 execute DB --local --file={args.out / (stem + '.import.sql')}")


if __name__ == "__main__":
    main()
