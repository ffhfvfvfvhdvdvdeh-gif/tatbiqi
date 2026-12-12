// Offline menu-text parser (no AI). Used when CAIMEX_API_KEY is empty, and as the shape every
// importer output is cleaned into. tools/import_menu.py has the same rules in Python.
// Pure module: no Worker APIs, unit-tested with `node --test tests/`.

export interface ImportedProduct {
  name: string;
  description: string;
  /** Whole dirhams (MAD). 0 only together with `review: true`. */
  price: number;
  category: string;
  /** The reader saw a product row but could not read its price: the owner must fill it in. */
  review?: boolean;
}

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export function normalizeDigits(text: string) {
  return text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] ?? d).replace(/٫/g, '.').replace(/٬/g, '');
}

const CURRENCY = String.raw`(?:دراهم|درهم|د\.?\s?م\.?|dhs?|mad|dirhams?|drh)`;
// "90 DH", "95,00 MAD", "60 درهم", "MAD 95", "درهم 60" (OCR of RTL text sometimes flips the order).
const PRICE_AFTER = new RegExp(String.raw`(\d{1,5}(?:[.,]\d{1,2})?)\s*${CURRENCY}(?![\p{L}])`, 'iu');
const PRICE_BEFORE = new RegExp(String.raw`(?<![\p{L}])${CURRENCY}\s*(\d{1,5}(?:[.,]\d{1,2})?)`, 'iu');
// A bare number at the end of a line with dot leaders: "Ghriba ........ 75"
const PRICE_TRAILING = /(?:\.{2,}|…|\s[-–—:|]\s?|\s{2,})\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*$/u;
// "name ..... price": dot leaders, also what tools/import_menu.py writes when it rebuilds rows from OCR.
const LEADER_ROW = /^(.*?\p{L}.*?)\s*(?:\.{3,}|…{2,})\s*(.+)$/u;
const PRICE_ONLY = new RegExp(String.raw`^\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*${CURRENCY}?\s*$`, 'iu');

function toPrice(raw: string) {
  const value = Math.round(Number(raw.replace(',', '.')));
  return Number.isFinite(value) && value > 0 && value <= 100000 ? value : null;
}

/** Finds a price in the line; returns it and the line without it. */
export function extractPrice(line: string): { price: number; rest: string } | null {
  for (const re of [PRICE_AFTER, PRICE_BEFORE, PRICE_TRAILING]) {
    const m = line.match(re);
    if (m) {
      const price = toPrice(m[1]);
      if (price !== null) return { price, rest: (line.slice(0, m.index) + ' ' + line.slice(m.index! + m[0].length)).trim() };
    }
  }
  return null;
}

const LEADERS = /^[\s.\-–—_:|·•*#>]+|[\s.\-–—_:|·•*]+$/gu;
const cleanName = (s: string) => s.replace(/\s*\.{2,}\s*/g, ' ').replace(LEADERS, '').replace(/\s{2,}/g, ' ').trim();
const hasArabic = (s: string) => /[\u0600-\u06FF]/.test(s);
/** More Latin letters than Arabic ones (OCR often sprinkles a stray Arabic letter into French lines). */
const mostlyLatin = (s: string) => (s.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0) > (s.match(/[\u0600-\u06FF]/g)?.length ?? 0) * 2;
const hasLetters = (s: string) => /\p{L}{2,}/u.test(s);

/** Lines that are never products: phone numbers, delivery/contact footers, links. */
const ALWAYS_SKIP = /(?:\+?212|\b0[5-7])[\s.]?\d{2}(?:[\s.]?\d{2}){3}|livraison|delivery|commande|t[ée]l\b|whatsapp|instagram|facebook|www\.|https?:|التوصيل|توصيل|الطلب\s*:|الهاتف|واتساب/iu;
/** Title words that are skipped unless the line also has a price ("Menu enfant 40 DH" stays). */
const TITLE_WORDS = /^(?:la carte|carte|menu|المنيو|قائمة الطعام)\b|\b(?:la carte|المنيو)\b/iu;

/**
 * Turns raw menu text (OCR or pasted) into products.
 * Rules: a line with a price is a product (or a price for the name just above it); a short line without a
 * price followed by products is a category; a Latin line right under an Arabic product is its description.
 */
export function parseMenuText(raw: string, defaultCategory = 'منتجات مستوردة'): ImportedProduct[] {
  const lines = normalizeDigits(raw)
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').replace(/^\|(.*)\|$/, '$1').replace(/\s*\|\s*/g, '  ').trim())
    .filter((l) => l && !/^[-|:\s]+$/.test(l));

  const out: ImportedProduct[] = [];
  let category = defaultCategory;
  let pendingName: string | null = null; // a name whose price is on a later line
  let pendingPrice: number | null = null; // a price whose name is on a later line
  let last: ImportedProduct | null = null;
  let lastLine = -1; // index of the line that produced `last`

  const push = (name: string, price: number, review = false) => {
    last = { name: cleanName(name).slice(0, 120), description: '', price, category, ...(review ? { review: true } : {}) };
    out.push(last);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ALWAYS_SKIP.test(line)) continue;
    if (TITLE_WORDS.test(line) && !extractPrice(line)) continue;

    const row = line.match(LEADER_ROW);
    if (row && hasLetters(cleanName(row[1]))) {
      // Name on one side, price on the other. An unreadable price is kept as 0 + review, never guessed.
      const right = row[2];
      const price = extractPrice(` ..${right}`)?.price ?? toPrice((right.match(/\d{1,5}(?:[.,]\d{1,2})?/) ?? [''])[0]);
      push(row[1], price ?? 0, price === null);
      lastLine = i;
      pendingName = null;
      pendingPrice = null;
      continue;
    }

    const only = line.match(PRICE_ONLY);
    if (only) {
      const price = toPrice(only[1]);
      if (price === null) continue;
      if (pendingName) {
        push(pendingName, price);
        lastLine = i;
        pendingName = null;
      } else pendingPrice = price;
      continue;
    }

    const found = extractPrice(line);
    if (found && hasLetters(found.rest)) {
      if (pendingName && !hasArabic(found.rest) && hasArabic(pendingName)) {
        // "مقروط بالتمر" then "Makrout aux dattes 60 DH": one product, French part as description.
        push(pendingName, found.price);
        last!.description = cleanName(found.rest);
      } else {
        push(found.rest, found.price);
      }
      lastLine = i;
      pendingName = null;
      pendingPrice = null;
      continue;
    }

    // No price on this line.
    const text = cleanName(line);
    if (!hasLetters(text)) continue;
    const lastProduct = last as ImportedProduct | null;
    if (pendingPrice !== null) {
      push(text, pendingPrice);
      lastLine = i;
      pendingPrice = null;
      continue;
    }
    // A Latin line right under an Arabic product line = its French translation / size.
    if (lastProduct && lastLine === i - 1 && !pendingName && !lastProduct.description && hasArabic(lastProduct.name) && mostlyLatin(text)) {
      lastProduct.description = text;
      continue;
    }
    if (looksLikeHeader(lines, i)) {
      // Bilingual headers ("حلويات تقليدية  Pâtisserie traditionnelle"): keep the Arabic part.
      category = (text.match(/[\u0600-\u06FF][\u0600-\u06FF\s]*[\u0600-\u06FF]/)?.[0] ?? text).trim().slice(0, 60);
      pendingName = null;
      continue;
    }
    if (pendingName && hasArabic(pendingName) && !hasArabic(text)) {
      // French name of a pending Arabic one: keep it as the future description.
      pendingName = `${pendingName}\u0000${text}`;
      continue;
    }
    pendingName = text;
  }

  // Split "arabic\0french" pending names that got a price.
  for (const p of out) {
    if (p.name.includes('\u0000')) {
      const [ar, fr] = p.name.split('\u0000');
      p.name = cleanName(ar);
      p.description ||= cleanName(fr);
    }
  }
  return cleanProducts(out);
}

/** A header is a short, price-less line whose next meaningful line starts a product (has or gets a price). */
function looksLikeHeader(lines: string[], i: number) {
  const line = lines[i];
  if (line.length > 60 || extractPrice(line)) return false;
  const next = lines[i + 1];
  const after = lines[i + 2];
  if (!next) return false;
  if (LEADER_ROW.test(next)) return true;
  if (extractPrice(next) && hasLetters(extractPrice(next)!.rest)) return true;
  // name line then price line
  if (!extractPrice(next) && after && PRICE_ONLY.test(normalizeDigits(after))) return true;
  // Bilingual header written as two lines: "حلويات تقليدية" then "Pâtisserie traditionnelle", then a product.
  if (!extractPrice(next) && hasArabic(line) && !hasArabic(next) && after && (extractPrice(after) || hasArabic(after))) {
    const afterNext = lines[i + 3];
    return Boolean(afterNext && (extractPrice(after) || extractPrice(afterNext) || PRICE_ONLY.test(afterNext)));
  }
  return false;
}

/** Validates and trims whatever an importer (regex, Caimex, a JSON file) produced. */
export function cleanProducts(input: unknown, defaultCategory = 'منتجات مستوردة'): ImportedProduct[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: ImportedProduct[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === 'string' ? cleanName(normalizeDigits(r.name)).slice(0, 120) : '';
    const priceRaw = typeof r.price === 'number' ? String(r.price) : typeof r.price === 'string' ? normalizeDigits(r.price) : '';
    const parsed = toPrice((priceRaw.match(/\d{1,6}(?:[.,]\d{1,2})?/) ?? [''])[0]);
    const review = parsed === null && r.review === true;
    const price = review ? 0 : parsed;
    if (name.length < 2 || price === null) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      price,
      description: typeof r.description === 'string' ? r.description.trim().slice(0, 2000) : '',
      category: (typeof r.category === 'string' && r.category.trim() ? r.category.trim() : defaultCategory).slice(0, 60),
      ...(review ? { review: true } : {}),
    });
  }
  return out.slice(0, 300);
}
