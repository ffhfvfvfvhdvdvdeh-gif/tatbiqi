// Owner analytics (/admin/stats) + one-click exports (orders and customers as CSV or Excel).
// Everything is computed from the shop's own D1 orders: no external service, no key.
import { Hono, type Context } from 'hono';
import { asc, desc, gte, sql } from 'drizzle-orm';
import { orderItems, orders, products } from '../db/schema';
import type { AppEnv } from '../env';
import { requireAdmin } from '../auth';
import { getSettings, randomToken } from './store';
import { computeAnalytics, fallbackSummary, PERIODS, type Analytics, type Period } from '../analytics/compute';
import { inferCity } from '../analytics/cities';
import { toCsv, toXlsx, type Cell } from '../analytics/xlsx';
import { STATUS_LABELS } from '../telegram';
import { localDateTime, safeTimeZone } from '../combo/orderPayload';
import { aiChat, AiQuotaError, AiUnavailable } from '../combo/ai';
import { summarizeDiscounts } from '../analytics/discounts';

/** Plenty for a small shop; older orders beyond this are left out of "all". */
const MAX_ORDERS = 20_000;

const readPeriod = (value: string | undefined): Period => (PERIODS.includes(value as Period) ? (value as Period) : '30d');
const readTz = (value: string | undefined) => Math.max(-840, Math.min(840, Math.round(Number(value) || 0)));

async function loadRows(c: Context<AppEnv>) {
  const db = c.get('db');
  const orderRows = await db
    .select({
      id: orders.id,
      status: orders.status,
      name: orders.name,
      phone: orders.phone,
      city: orders.city,
      address: orders.address,
      total: orders.total,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .orderBy(desc(orders.id))
    .limit(MAX_ORDERS);
  const oldest = orderRows.length ? Math.min(...orderRows.map((o) => o.createdAt)) : 0;
  // A join instead of `id IN (...)`: D1 allows at most 100 bound parameters per query.
  const itemRows = orderRows.length
    ? await db
        .select({ orderId: orderItems.orderId, productId: orderItems.productId, name: orderItems.name, price: orderItems.price, qty: orderItems.qty })
        .from(orderItems)
        .innerJoin(orders, sql`${orders.id} = ${orderItems.orderId}`)
        .where(gte(orders.createdAt, oldest))
    : [];
  const productRows = await db
    .select({ id: products.id, name: products.name, price: products.price, available: products.available, createdAt: products.createdAt })
    .from(products)
    .orderBy(asc(products.sort));
  return { orderRows, itemRows, productRows };
}

export async function loadAnalytics(c: Context<AppEnv>, period: Period, tz: number): Promise<Analytics> {
  const [{ orderRows, itemRows, productRows }, s] = await Promise.all([loadRows(c), getSettings(c)]);
  return computeAnalytics({
    orders: orderRows,
    items: itemRows,
    products: productRows,
    period,
    now: Math.floor(Date.now() / 1000),
    tzOffset: tz,
    currency: s.currency,
    inferCity,
  });
}

export const stats = new Hono<AppEnv>();
stats.use('*', requireAdmin);

stats.get('/', async (c) => {
  const a = await loadAnalytics(c, readPeriod(c.req.query('period')), readTz(c.req.query('tz')));
  return c.json({ ...a, discounts: await discountStats(c, a.range.from, a.range.to) });
});

/** Promotions in the period: money given as discounts, and how much each code / sale was used (cancelled orders excluded). */
export async function discountStats(c: Context<AppEnv>, from: number, to: number) {
  const rows = await c
    .get('db')
    .select({ promoName: orders.promoName, promoDiscount: orders.promoDiscount, code: orders.code, codeDiscount: orders.codeDiscount, total: orders.total })
    .from(orders)
    .where(sql`${orders.createdAt} >= ${from} and ${orders.createdAt} < ${to} and ${orders.status} != 'cancelled' and (${orders.promoDiscount} > 0 or ${orders.codeDiscount} > 0)`);
  return summarizeDiscounts(rows);
}

/**
 * Short Darija summary by Workers AI from the computed figures (it never sees names or phone numbers).
 * Cached for 6 hours per period and figures, so opening the page again costs nothing. Falls back to plain rules.
 */
stats.get('/summary', async (c) => {
  const period = readPeriod(c.req.query('period'));
  const a = await loadAnalytics(c, period, readTz(c.req.query('tz')));
  const fallback = fallbackSummary(a);
  if (!a.headline.orders) return c.json({ text: fallback, source: 'rules' });
  const facts = {
    period,
    currency: a.currency,
    revenue: a.headline.revenue,
    orders: a.headline.orders,
    customers: a.headline.customers,
    avg_basket: a.headline.avgBasket,
    repeat_rate_percent: Math.round(a.headline.repeatRate * 100),
    previous_period_revenue: a.previous?.revenue ?? null,
    top_products: a.products.bestByQty.slice(0, 5).map((p) => ({ name: p.name, qty: p.qty, revenue: p.revenue })),
    top_cities: a.cities.slice(0, 3).map((x) => ({ city: x.city, orders: x.orders })),
    restock_next_week: a.restock.slice(0, 5).map((r) => ({ name: r.name, last7: r.last7, prev7: r.prev7, suggest: r.nextWeek })),
    rules: a.advice.map((x) => x.text),
  };
  const cacheKey = `ai:sum:${period}:${a.headline.orders}:${a.headline.revenue}:${a.products.bestByQty[0]?.qty ?? 0}`;
  const cached = await c.env.KV.get(cacheKey).catch(() => null);
  if (cached) return c.json({ text: cached, source: 'ai' });
  try {
    const text = await aiChat(
      c.env,
      [
        {
          role: 'system',
          content:
            'أنت مستشار تجاري لصاحب متجر صغير فالمغرب. كتب بالدارجة المغربية بحروف عربية، 3 حتى 4 جمل قصيرة وواضحة، بلا إيموجي وبلا عناوين. ' +
            'استعمل غير الأرقام اللي فالمعطيات (JSON)، ما تخترعش حتى رقم. قول شنو مزيان، شنو خاصو ينتبه ليه، وشنو خاصو يجيب ولا يوجّد للسيمانة الجاية. ' +
            'Write in Moroccan Darija (Arabic script) only.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      { maxTokens: 350, temperature: 0.4 },
    );
    const clean = text.replace(/^["«]+|["»]+$/g, '').trim().slice(0, 900);
    await c.env.KV.put(cacheKey, clean, { expirationTtl: 6 * 3600 }).catch(() => {});
    return c.json({ text: clean, source: 'ai' });
  } catch (error) {
    const state = error instanceof AiQuotaError ? 'quota' : error instanceof AiUnavailable ? 'unavailable' : 'error';
    return c.json({ text: fallback, source: 'rules', state });
  }
});

// ---------------------------------------------------------------- exports

type ExportKind = 'orders' | 'customers';
type ExportFormat = 'csv' | 'xlsx';
interface ExportJob {
  kind: ExportKind;
  format: ExportFormat;
  period: Period;
  tz: number;
}

/**
 * Step 1 (owner only): a one-time download link valid 5 minutes. A plain link works everywhere, including the
 * Telegram Mini App (Telegram.WebApp.downloadFile) and phones, where a JavaScript blob download often does not.
 */
stats.post('/export-link', async (c) => {
  const body = await c.req.json<Partial<ExportJob>>().catch(() => ({}) as Partial<ExportJob>);
  const job: ExportJob = {
    kind: body.kind === 'customers' ? 'customers' : 'orders',
    format: body.format === 'csv' ? 'csv' : 'xlsx',
    period: body.period && PERIODS.includes(body.period) ? body.period : 'all',
    tz: readTz(String(body.tz ?? 0)),
  };
  const token = randomToken(24);
  await c.env.KV.put(`export:${token}`, JSON.stringify(job), { expirationTtl: 300 });
  const day = new Date(Date.now() - job.tz * 60_000).toISOString().slice(0, 10);
  const fileName = `${job.kind === 'orders' ? 'orders' : 'customers'}-${day}.${job.format}`;
  return c.json({ url: `/api/export/${token}/${fileName}`, fileName });
});

/** Step 2 (public, the token is the permission): the file itself. */
export const exportFiles = new Hono<AppEnv>();

exportFiles.get('/:token/:file', async (c) => {
  const raw = await c.env.KV.get(`export:${c.req.param('token')}`);
  if (!raw) return c.text('انتهت صلاحية الرابط. ارجع للوحة التحكم واضغط «تحميل» مرة أخرى.', 410);
  const job = JSON.parse(raw) as ExportJob;
  const rows = job.kind === 'orders' ? await orderRows(c, job) : await customerRows(c, job);
  const file = c.req.param('file').replace(/[^\w.-]/g, '');
  const headers = {
    'content-disposition': `attachment; filename="${file}"`,
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  };
  if (job.format === 'csv') return c.body(toCsv(rows), 200, { ...headers, 'content-type': 'text/csv; charset=utf-8' });
  const bytes = toXlsx(job.kind === 'orders' ? 'الطلبات' : 'الكليان', rows, { rtl: true });
  return c.body(bytes.buffer as ArrayBuffer, 200, { ...headers, 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
});

function dateText(c: Context<AppEnv>, unix: number, tz: number) {
  const zone = c.env.SHOP_TIMEZONE ? safeTimeZone(c.env.SHOP_TIMEZONE) : null;
  if (zone && zone !== 'UTC') return localDateTime(new Date(unix * 1000), zone);
  return new Date((unix - tz * 60) * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

async function orderRows(c: Context<AppEnv>, job: ExportJob): Promise<Cell[][]> {
  const db = c.get('db');
  const s = await getSettings(c);
  const a = await loadAnalytics(c, job.period, job.tz);
  const from = job.period === 'all' ? 0 : a.range.from;
  const list = await db.select().from(orders).where(gte(orders.createdAt, from)).orderBy(desc(orders.id)).limit(MAX_ORDERS);
  const items = list.length
    ? await db
        .select({ orderId: orderItems.orderId, name: orderItems.name, qty: orderItems.qty, price: orderItems.price })
        .from(orderItems)
        .innerJoin(orders, sql`${orders.id} = ${orderItems.orderId}`)
        .where(gte(orders.createdAt, from))
    : [];
  const byOrder = new Map<number, typeof items>();
  for (const it of items) byOrder.set(it.orderId, [...(byOrder.get(it.orderId) ?? []), it]);
  const header: Cell[] = ['رقم الطلب', 'التاريخ', 'الحالة', 'الزبون', 'الهاتف', 'المدينة', 'العنوان', 'المنتجات', 'عدد القطع', 'المجموع الفرعي', 'العرض', 'تخفيض العرض', 'الكود', 'تخفيض الكود', 'التوصيل', 'المجموع', 'العملة', 'الدفع', 'المصدر', 'ملاحظات'];
  return [
    header,
    ...list.map((o) => {
      const its = byOrder.get(o.id) ?? [];
      return [
        o.id,
        dateText(c, o.createdAt, job.tz),
        STATUS_LABELS[o.status],
        o.name,
        o.phone,
        o.city || inferCity(o.address),
        o.address,
        its.map((i) => `${i.name} × ${i.qty}`).join(' | '),
        its.reduce((n, i) => n + i.qty, 0),
        o.subtotal,
        o.promoName,
        o.promoDiscount,
        o.code,
        o.codeDiscount,
        o.deliveryFee,
        o.total,
        s.currency,
        o.payment === 'cod' ? 'عند الاستلام' : 'تحويل',
        o.source === 'telegram' ? 'تيليجرام' : 'الموقع',
        o.notes,
      ];
    }),
  ];
}

async function customerRows(c: Context<AppEnv>, job: ExportJob): Promise<Cell[][]> {
  const a = await loadAnalytics(c, job.period, job.tz);
  return [
    ['الاسم', 'الهاتف', 'المدينة', 'عدد الطلبات', `مجموع المشتريات (${a.currency})`, 'آخر طلب', 'أول طلب', 'كل الطلبات من البداية'],
    ...a.customers.map((x) => [x.name, x.phone, x.city, x.orders, x.spent, dateText(c, x.lastOrder, job.tz), dateText(c, x.firstOrder, job.tz), x.lifetimeOrders]),
  ];
}
