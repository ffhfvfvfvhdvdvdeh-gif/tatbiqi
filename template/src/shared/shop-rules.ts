// Pure shop rules shared by the Worker (the source of truth at checkout) and the browser (display only):
// timed sales, promo / referral codes, delivery fee and the announcement bar text.
// No imports on purpose: `npm test` runs this file directly with Node.

export type DiscountKind = 'percent' | 'fixed';
export type Recurring = 'none' | 'sat_sun' | 'fri_sun';
export type SaleScope = 'all' | 'categories' | 'products';
export type RuleStatus = 'active' | 'paused';

// ---------------------------------------------------------------- numbers typed by the owner

const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/**
 * Reads a whole number typed by a person: accepts Arabic-Indic digits (٣٠٠ / ۳۰۰), spaces, a currency word
 * («300 درهم»), and an empty box (= 0). Returns null for negatives, decimals or anything that is not a number.
 */
export function readWholeNumber(value: unknown, max = 10_000_000): number | null {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
  if (typeof value !== 'string') return null;
  const latin = toLatinDigits(value).trim();
  if (latin === '') return 0;
  const bare = latin.replace(/[\s\u00a0,]/g, '').replace(/\p{L}+\.?/gu, '');
  if (!/^\d+$/.test(bare)) return null;
  const n = Number(bare);
  return n <= max ? n : null;
}

export const toLatinDigits = (value: string) => value.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

/** Same, for the browser's number boxes: keeps only digits (Arabic-Indic digits converted), never throws. */
export const digitsOnly = (value: string) => toLatinDigits(value).replace(/\D/g, '');

// ---------------------------------------------------------------- time zones (the shop's own clock)

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

export function safeZone(tz: string | undefined | null): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

export function zonedParts(unix: number, tz: string): ZonedParts {
  const zone = safeZone(tz);
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    });
    formatters.set(zone, f);
  }
  const parts: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(unix * 1000))) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
  };
}

/** "2026-11-27T00:00" read on the shop's clock → unix seconds. null if the text is not a date-time. */
export function zonedToUnix(local: string, tz: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wanted = Date.UTC(y, mo - 1, d, h, mi) / 1000;
  // Guess with the offset at that moment, then correct once (handles DST changes).
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(guess, tz);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000;
    const diff = wanted - seen;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** unix seconds → "2026-11-27T00:00" on the shop's clock (the value of an <input type="datetime-local">). */
export function unixToLocalInput(unix: number, tz: string) {
  const p = zonedParts(unix, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Midnight (shop clock) of the day `addDays` after the day containing `unix`. */
function dayStart(unix: number, tz: string, addDays = 0) {
  const p = zonedParts(unix, tz);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + addDays));
  return zonedToUnix(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T00:00`, tz)!;
}

// ---------------------------------------------------------------- timed sales

export interface SaleRule {
  id: number;
  name: string;
  kind: DiscountKind;
  value: number;
  scope: SaleScope;
  targetIds: number[];
  startsAt: number | null;
  endsAt: number | null;
  recurring: Recurring;
  status: RuleStatus;
  showBanner: boolean;
  showCountdown: boolean;
  bannerText: string;
}

export type SaleState = 'paused' | 'scheduled' | 'running' | 'waiting' | 'expired';

export const RECURRING_DAYS: Record<Exclude<Recurring, 'none'>, number[]> = {
  sat_sun: [6, 0],
  fri_sun: [5, 6, 0],
};

/**
 * Where a sale stands at `now`. `endsAt` is the end of the current window (for the countdown);
 * `nextStart` the next time it starts. A weekend sale runs whole days (00:00 → 00:00) on the shop's clock,
 * between its optional start and end dates. Expired sales stop by themselves.
 */
export function saleWindow(rule: SaleRule, now: number, tz: string): { state: SaleState; endsAt: number | null; nextStart: number | null } {
  if (rule.endsAt !== null && now >= rule.endsAt) return { state: 'expired', endsAt: rule.endsAt, nextStart: null };
  if (rule.status === 'paused') return { state: 'paused', endsAt: rule.endsAt, nextStart: null };
  if (rule.startsAt !== null && now < rule.startsAt && rule.recurring === 'none') return { state: 'scheduled', endsAt: rule.endsAt, nextStart: rule.startsAt };
  if (rule.recurring === 'none') return { state: 'running', endsAt: rule.endsAt, nextStart: null };

  const days = RECURRING_DAYS[rule.recurring];
  const from = rule.startsAt !== null && now < rule.startsAt ? rule.startsAt : now;
  const today = zonedParts(from, tz).weekday;
  if (from === now && days.includes(today)) {
    // Running: ends at midnight after the last weekend day.
    let k = 1;
    while (days.includes((today + k) % 7) && k < 7) k++;
    const end = dayStart(now, tz, k);
    return { state: 'running', endsAt: rule.endsAt !== null ? Math.min(end, rule.endsAt) : end, nextStart: null };
  }
  // Next weekend start on or after `from`.
  let k = days.includes(today) ? 0 : 1;
  while (!days.includes((today + k) % 7) && k < 8) k++;
  const nextStart = k === 0 ? from : dayStart(from, tz, k);
  if (rule.endsAt !== null && nextStart >= rule.endsAt) return { state: 'expired', endsAt: rule.endsAt, nextStart: null };
  return { state: rule.startsAt !== null && now < rule.startsAt ? 'scheduled' : 'waiting', endsAt: null, nextStart };
}

/** Units off one item for a discount rule; never more than the price itself. Prices are whole units. */
export function unitDiscount(price: number, kind: DiscountKind, value: number) {
  if (price <= 0 || value <= 0) return 0;
  const off = kind === 'percent' ? Math.round((price * Math.min(value, 100)) / 100) : value;
  return Math.max(0, Math.min(price, off));
}

export interface PricedProduct {
  id: number;
  categoryId: number | null;
  price: number;
}

export const saleApplies = (rule: SaleRule, product: PricedProduct) =>
  rule.scope === 'all' ||
  (rule.scope === 'products' && rule.targetIds.includes(product.id)) ||
  (rule.scope === 'categories' && product.categoryId !== null && rule.targetIds.includes(product.categoryId));

/** The best running sale for a product (largest discount), or null. `running` = rules already found running. */
export function bestSale(product: PricedProduct, running: SaleRule[]) {
  let best: { rule: SaleRule; off: number } | null = null;
  for (const rule of running) {
    if (!saleApplies(rule, product)) continue;
    const off = unitDiscount(product.price, rule.kind, rule.value);
    if (off > 0 && (!best || off > best.off)) best = { rule, off };
  }
  return best;
}

// ---------------------------------------------------------------- promo / referral / reward codes

export type CodeSource = 'owner' | 'referral' | 'reward';

export interface CodeRule {
  id: number;
  code: string;
  kind: DiscountKind;
  value: number;
  minOrder: number;
  /** null or 0 = unlimited */
  maxUses: number | null;
  oncePerCustomer: boolean;
  startsAt: number | null;
  expiresAt: number | null;
  status: RuleStatus;
  source: CodeSource;
  /** referral: the referrer (who may not use it); reward: the only customer who may use it. Phone key. */
  ownerKey: string | null;
}

export type CodeState = 'paused' | 'scheduled' | 'expired' | 'used_up' | 'active';

export function codeState(rule: CodeRule, now: number, uses: number): CodeState {
  if (rule.expiresAt !== null && now >= rule.expiresAt) return 'expired';
  if (rule.maxUses && uses >= rule.maxUses) return 'used_up';
  if (rule.status === 'paused') return 'paused';
  if (rule.startsAt !== null && now < rule.startsAt) return 'scheduled';
  return 'active';
}

export const normalizeCode = (code: unknown) =>
  typeof code === 'string' ? toLatinDigits(code).trim().toUpperCase().replace(/\s+/g, '').slice(0, 24) : '';

/** Same customer whatever way the phone was typed: the last 9 digits (06… / +2126… / 05… / +9665…). */
export const phoneKey = (phone: string) => toLatinDigits(phone).replace(/\D/g, '').slice(-9);

export interface CodeCheck {
  subtotal: number;
  now: number;
  /** confirmed-or-pending uses of this code (cancelled orders do not count) */
  uses: number;
  /** this customer already used this code */
  usedByCustomer: boolean;
  /** phone key of the buyer, '' when not known yet (quote before the phone is typed) */
  customerKey: string;
  /** the buyer already has a (non-cancelled) order in this shop */
  customerHasOrders: boolean;
  currency: string;
}

export type CodeResult = { ok: true; discount: number } | { ok: false; error: string };

/** Clear Darija messages: the customer reads them at checkout. */
export function checkCode(rule: CodeRule, x: CodeCheck): CodeResult {
  const state = codeState(rule, x.now, x.uses);
  if (state === 'expired') return { ok: false, error: 'هاد الكود سالات المدة ديالو.' };
  if (state === 'used_up') return { ok: false, error: 'هاد الكود تستعمل لعدد المرات المسموح بيه.' };
  if (state === 'paused') return { ok: false, error: 'هاد الكود متوقف دابا.' };
  if (state === 'scheduled') return { ok: false, error: 'هاد الكود مازال ما بداش.' };
  if (rule.source === 'referral' && x.customerKey && rule.ownerKey === x.customerKey)
    return { ok: false, error: 'هادا الكود ديالك، ما يمكنش تستعملو. صيفطو لصحابك.' };
  if (rule.source === 'referral' && x.customerHasOrders) return { ok: false, error: 'كود الصحاب غير للكليان الجداد (أول طلب).' };
  if (rule.source === 'reward' && x.customerKey && rule.ownerKey && rule.ownerKey !== x.customerKey)
    return { ok: false, error: 'هاد الكود خاص بمولاه (نفس رقم الهاتف).' };
  if (rule.oncePerCustomer && x.usedByCustomer) return { ok: false, error: 'سبق ليك استعملتي هاد الكود.' };
  if (x.subtotal < rule.minOrder) return { ok: false, error: `هاد الكود خاص الطلب يكون ${rule.minOrder} ${x.currency} ولا كثر.` };
  const discount = rule.kind === 'percent' ? Math.floor((x.subtotal * Math.min(rule.value, 100)) / 100) : Math.min(rule.value, x.subtotal);
  if (discount <= 0) return { ok: false, error: 'هاد الكود ما كيعطي حتى تخفيض على هاد الطلب.' };
  return { ok: true, discount };
}

// ---------------------------------------------------------------- delivery and the announcement bar

export interface DeliveryRules {
  deliveryFee: number;
  /** Free shipping offer on/off. */
  freeShippingEnabled: boolean;
  /** With the offer on: orders at or above this ship free. 0 = free delivery for every order. */
  freeShippingOver: number;
  /** Optional fee per city (overrides deliveryFee for that city). */
  cityFees: { city: string; fee: number }[];
}

export const sameCity = (a: string, b: string) =>
  a.trim().replace(/[\u064B-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة$/, 'ه').toLowerCase() ===
  b.trim().replace(/[\u064B-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة$/, 'ه').toLowerCase();

export function feeForCity(rules: DeliveryRules, city: string) {
  const match = city ? rules.cityFees.find((x) => sameCity(x.city, city)) : undefined;
  return match ? match.fee : rules.deliveryFee;
}

/** Free above the threshold (0 = free for all) when the offer is on; otherwise the city fee or the flat fee. */
export function deliveryFee(subtotal: number, rules: DeliveryRules, city = '') {
  if (rules.freeShippingEnabled && subtotal >= rules.freeShippingOver) return 0;
  return feeForCity(rules, city);
}

export interface AnnouncementRules extends DeliveryRules {
  announcementEnabled: boolean;
  /** auto: the owner's optional text + a delivery sentence that follows the settings; custom: the owner's text only */
  announcementMode: 'auto' | 'custom';
  announcement: string;
  currency: string;
}

export function deliverySentence(r: DeliveryRules & { currency: string }) {
  if (r.freeShippingEnabled && r.freeShippingOver <= 0) return 'التوصيل مجاني لجميع الطلبات';
  if (r.freeShippingEnabled) return `التوصيل مجاني للطلبات فوق ${r.freeShippingOver} ${r.currency}`;
  if (r.deliveryFee === 0 && r.cityFees.every((x) => x.fee === 0)) return 'التوصيل مجاني';
  return '';
}

/** The text of the thin bar above the header; '' hides it. */
export function announcementText(r: AnnouncementRules) {
  if (!r.announcementEnabled) return '';
  const own = r.announcement.trim();
  if (r.announcementMode === 'custom') return own;
  const auto = deliverySentence(r);
  return [own, auto].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- the whole cart (server-side totals)

export interface QuoteLine {
  productId: number;
  name: string;
  /** Normal price */
  basePrice: number;
  /** Price paid (after the timed sale) */
  price: number;
  qty: number;
  promoId: number | null;
}

export interface CartQuote {
  lines: QuoteLine[];
  baseSubtotal: number;
  /** After timed sales, before the code */
  subtotal: number;
  promoDiscount: number;
  promo: { id: number; name: string } | null;
  codeDiscount: number;
  codeError: string | null;
  deliveryFee: number;
  total: number;
}

/**
 * Prices a cart from database rows only: best running sale per product, then the code on the sale subtotal,
 * then delivery (free-shipping threshold read on the sale subtotal, before the code). total = subtotal - code + delivery.
 * `code`: null = none typed; { error } = not found / programme off; { rule, facts } = check it.
 */
export function quoteCart(input: {
  products: (PricedProduct & { name: string })[];
  wanted: Map<number, number>;
  running: SaleRule[];
  code: null | { error: string } | { rule: CodeRule; facts: Omit<CodeCheck, 'subtotal'> };
  delivery: DeliveryRules;
  city: string;
}): CartQuote {
  const byPromo = new Map<number, number>();
  const lines: QuoteLine[] = input.products
    .filter((p) => input.wanted.has(p.id))
    .map((p) => {
      const qty = input.wanted.get(p.id)!;
      const sale = bestSale(p, input.running);
      if (sale) byPromo.set(sale.rule.id, (byPromo.get(sale.rule.id) ?? 0) + sale.off * qty);
      return { productId: p.id, name: p.name, basePrice: p.price, price: p.price - (sale?.off ?? 0), qty, promoId: sale?.rule.id ?? null };
    });
  const baseSubtotal = lines.reduce((n, l) => n + l.basePrice * l.qty, 0);
  const subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const topId = [...byPromo.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const top = topId !== undefined ? input.running.find((r) => r.id === topId) : undefined;
  let codeDiscount = 0;
  let codeError: string | null = null;
  if (input.code && 'error' in input.code) codeError = input.code.error;
  else if (input.code) {
    const result = checkCode(input.code.rule, { ...input.code.facts, subtotal });
    if (result.ok) codeDiscount = result.discount;
    else codeError = result.error;
  }
  const fee = deliveryFee(subtotal, input.delivery, input.city);
  return {
    lines,
    baseSubtotal,
    subtotal,
    promoDiscount: baseSubtotal - subtotal,
    promo: top ? { id: top.id, name: top.name } : null,
    codeDiscount,
    codeError,
    deliveryFee: fee,
    total: subtotal - codeDiscount + fee,
  };
}
