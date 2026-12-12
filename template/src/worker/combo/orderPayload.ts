// Pure helpers (no Worker APIs) so they can be unit-tested with `node --test`.

export interface PayloadOrder {
  id: number;
  status: string;
  source: string;
  name: string;
  phone: string;
  address: string;
  /** Stored checkout city ('' for older orders). */
  city?: string;
  notes: string;
  payment: string;
  subtotal: number;
  deliveryFee: number;
  total: number;
  promoName?: string;
  promoDiscount?: number;
  code?: string;
  codeDiscount?: number;
  /** unix seconds */
  createdAt: number;
}

export interface PayloadItem {
  name: string;
  qty: number;
  price: number;
}

/**
 * One flat JSON object per order. Flat on purpose: Zapier/Make map each key to one spreadsheet column,
 * and line items also come as one readable text cell (`items_text`) because sheets handle arrays badly.
 */
export function buildOrderPayload(
  event: 'order.created' | 'order.status_changed' | 'test',
  order: PayloadOrder,
  items: PayloadItem[],
  opts: { shopName: string; origin: string; currency: string; timeZone?: string },
) {
  const created = new Date(order.createdAt * 1000);
  const currency = currencyCode(opts.currency);
  return {
    event,
    shop: opts.shopName,
    order_id: order.id,
    date: localDateTime(created, safeTimeZone(opts.timeZone)),
    date_iso: isoUtc(created),
    status: order.status,
    customer: order.name,
    phone: toInternationalMa(order.phone),
    address: order.address,
    city: order.city || guessCity(order.address),
    items_text: items.map((i) => `${i.name} x${i.qty} = ${i.price * i.qty} ${currency}`).join(' | '),
    items_count: items.reduce((n, i) => n + i.qty, 0),
    items: items.map((i) => ({ name: i.name, qty: i.qty, unit_price: i.price, line_total: i.price * i.qty })),
    subtotal: order.subtotal,
    delivery_fee: order.deliveryFee,
    promo: order.promoName ?? '',
    promo_discount: order.promoDiscount ?? 0,
    code: order.code ?? '',
    code_discount: order.codeDiscount ?? 0,
    total: order.total,
    currency,
    payment: order.payment === 'cod' ? 'cash_on_delivery' : 'bank_transfer',
    source: order.source,
    notes: order.notes,
    admin_url: `${opts.origin}/admin/orders/${order.id}`,
  };
}

/** The shop's currency text (settings) as an ISO code when we recognise it: درهم/DH -> MAD, ر.س -> SAR... */
export function currencyCode(text: string) {
  const t = text.trim().toLowerCase();
  if (/د\.?\s?إ|إمارات|^aed/.test(t)) return 'AED';
  if (/درهم|دراهم|^dh|^mad|د\.م/.test(t)) return 'MAD';
  if (/ر\.?\s?س|ريال سعودي|^sar/.test(t)) return 'SAR';
  if (/ج\.?\s?م|جنيه|^egp/.test(t)) return 'EGP';
  if (/د\.?\s?ج|دينار جزائري|^dzd/.test(t)) return 'DZD';
  if (/د\.?\s?ت|دينار تونسي|^tnd/.test(t)) return 'TND';
  if (/€|eur|يورو/.test(t)) return 'EUR';
  if (/\$|usd|دولار/.test(t)) return 'USD';
  return text.trim();
}

/** ISO-8601 UTC built by hand (same as toISOString, without relying on it). */
export function isoUtc(d: Date) {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}Z`;
}

/** A valid IANA zone or UTC (a typo in SHOP_TIMEZONE must never break orders). */
export function safeTimeZone(zone?: string) {
  if (!zone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
}

/** "2026-12-11 14:05" in the shop's time zone (SHOP_TIMEZONE, e.g. Africa/Casablanca). */
export function localDateTime(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** 0612345678 -> +212612345678 (keeps anything already international). */
export function toInternationalMa(phone: string) {
  const digits = phone.replace(/[^\d+]/g, '');
  if (/^0[5-7]\d{8}$/.test(digits)) return `+212${digits.slice(1)}`;
  if (/^212\d{9}$/.test(digits)) return `+${digits}`;
  return digits;
}

/** The checkout writes "City، حي ...، details": the first part is the city. */
export function guessCity(address: string) {
  return address.split(/[،,]/)[0]?.trim() ?? '';
}

/** Header row for the sample Google Sheet, in the same order as the payload keys above. */
export const SHEET_COLUMNS = [
  'order_id',
  'date',
  'status',
  'customer',
  'phone',
  'city',
  'address',
  'items_text',
  'items_count',
  'subtotal',
  'delivery_fee',
  'total',
  'currency',
  'payment',
  'source',
  'notes',
  'admin_url',
] as const;
