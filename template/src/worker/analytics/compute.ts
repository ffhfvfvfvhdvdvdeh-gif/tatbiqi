// The owner's stats page, computed from the shop's own orders. Pure (no Worker APIs, no runtime imports) so it is
// unit-tested with `node --test`; the route only loads rows from D1 and calls computeAnalytics().

export type Period = 'today' | '7d' | '30d' | 'all';
export const PERIODS: Period[] = ['today', '7d', '30d', 'all'];

export interface AOrder {
  id: number;
  status: string;
  name: string;
  phone: string;
  /** Stored city, '' for old orders. */
  city: string;
  address: string;
  total: number;
  /** unix seconds */
  createdAt: number;
}

export interface AItem {
  orderId: number;
  productId: number | null;
  name: string;
  price: number;
  qty: number;
}

export interface AProduct {
  id: number;
  name: string;
  price: number;
  available: boolean;
  /** unix seconds */
  createdAt: number;
}

export interface AnalyticsInput {
  orders: AOrder[];
  items: AItem[];
  products: AProduct[];
  period: Period;
  /** unix seconds */
  now: number;
  /** Browser offset in minutes, as Date#getTimezoneOffset() (UTC - local). Morocco (UTC+1) = -60. */
  tzOffset: number;
  currency: string;
  /** City guess for orders without a stored city (inferCity). */
  inferCity: (address: string) => string;
}

const DAY = 86_400;
export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** Same customer = same phone (last 9 digits: 06…, +2126…, 2126… are one person); no phone -> the name. */
export function customerKey(phone: string, name: string) {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : `n:${name.trim().toLowerCase()}`;
}

/** Local midnight (as unix seconds) of the day containing `t`, for a browser offset. */
export const localDayStart = (t: number, tzOffset: number) => {
  const shift = -tzOffset * 60; // seconds to add to UTC to get local
  return Math.floor((t + shift) / DAY) * DAY - shift;
};
const localParts = (t: number, tzOffset: number) => {
  const d = new Date((t - tzOffset * 60) * 1000);
  return { day: d.getUTCDay(), hour: d.getUTCHours(), iso: d.toISOString().slice(0, 10) };
};

/** [from, to) of a period and of the same-length period just before it (for the "vs before" arrows). */
export function periodRange(period: Period, now: number, tzOffset: number, firstOrder: number | null) {
  const today = localDayStart(now, tzOffset);
  const to = now + 1;
  if (period === 'today') return { from: today, to, prevFrom: today - DAY, prevTo: today, days: 1 };
  if (period === '7d') return { from: today - 6 * DAY, to, prevFrom: today - 13 * DAY, prevTo: today - 6 * DAY, days: 7 };
  if (period === '30d') return { from: today - 29 * DAY, to, prevFrom: today - 59 * DAY, prevTo: today - 29 * DAY, days: 30 };
  const from = firstOrder === null ? today : localDayStart(firstOrder, tzOffset);
  return { from, to, prevFrom: null as number | null, prevTo: null as number | null, days: Math.max(1, Math.round((today - from) / DAY) + 1) };
}

const pct = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

function headline(orders: AOrder[], lifetimeCount: Map<string, number>) {
  const revenue = orders.reduce((s, o) => s + o.total, 0);
  const keys = new Set(orders.map((o) => customerKey(o.phone, o.name)));
  // A repeat customer has at least 2 (non-cancelled) orders up to the end of the period.
  let repeat = 0;
  for (const key of keys) {
    const n = lifetimeCount.get(key) ?? 0;
    if (n >= 2) repeat++;
  }
  return {
    revenue,
    orders: orders.length,
    customers: keys.size,
    avgBasket: orders.length ? Math.round(revenue / orders.length) : 0,
    repeatCustomers: repeat,
    repeatRate: round(pct(repeat, keys.size), 3),
  };
}

export function computeAnalytics(input: AnalyticsInput) {
  const { period, now, tzOffset, currency } = input;
  const valid = input.orders.filter((o) => o.status !== 'cancelled');
  const firstOrder = valid.length ? Math.min(...valid.map((o) => o.createdAt)) : null;
  const range = periodRange(period, now, tzOffset, firstOrder);
  const inRange = (o: AOrder, from: number, to: number) => o.createdAt >= from && o.createdAt < to;

  const current = valid.filter((o) => inRange(o, range.from, range.to));
  const cancelled = input.orders.filter((o) => o.status === 'cancelled' && inRange(o, range.from, range.to)).length;
  const previous = range.prevFrom === null ? null : valid.filter((o) => inRange(o, range.prevFrom!, range.prevTo!));

  const lifetimeUpTo = (to: number) => {
    const m = new Map<string, number>();
    for (const o of valid) if (o.createdAt < to) m.set(customerKey(o.phone, o.name), (m.get(customerKey(o.phone, o.name)) ?? 0) + 1);
    return m;
  };
  const head = headline(current, lifetimeUpTo(range.to));
  const prevHead = previous ? headline(previous, lifetimeUpTo(range.prevTo!)) : null;

  // ---- items of the period
  const orderIds = new Set(current.map((o) => o.id));
  const itemsByOrder = new Map<number, AItem[]>();
  for (const it of input.items) {
    const list = itemsByOrder.get(it.orderId);
    if (list) list.push(it);
    else itemsByOrder.set(it.orderId, [it]);
  }
  const periodItems = input.items.filter((it) => orderIds.has(it.orderId));

  // ---- sales over time (by hour for today, by day otherwise, by month for long "all")
  const series: { key: string; label: string; revenue: number; orders: number }[] = [];
  if (period === 'today') {
    for (let h = 0; h < 24; h++) series.push({ key: String(h), label: `${h}`, revenue: 0, orders: 0 });
    for (const o of current) {
      const s = series[localParts(o.createdAt, tzOffset).hour];
      s.revenue += o.total;
      s.orders++;
    }
  } else if (range.days <= 120) {
    const index = new Map<string, (typeof series)[number]>();
    for (let t = range.from; t < range.to; t += DAY) {
      const { iso } = localParts(t + 3600, tzOffset);
      if (index.has(iso)) continue;
      const row = { key: iso, label: `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`, revenue: 0, orders: 0 };
      index.set(iso, row);
      series.push(row);
    }
    for (const o of current) {
      const row = index.get(localParts(o.createdAt, tzOffset).iso);
      if (row) {
        row.revenue += o.total;
        row.orders++;
      }
    }
  } else {
    const index = new Map<string, (typeof series)[number]>();
    for (const o of [...current].sort((a, b) => a.createdAt - b.createdAt)) {
      const month = localParts(o.createdAt, tzOffset).iso.slice(0, 7);
      let row = index.get(month);
      if (!row) {
        row = { key: month, label: `${Number(month.slice(5, 7))}/${month.slice(2, 4)}`, revenue: 0, orders: 0 };
        index.set(month, row);
        series.push(row);
      }
      row.revenue += o.total;
      row.orders++;
    }
  }

  // ---- busiest days / hours
  const weekdays = WEEKDAYS.map((label, day) => ({ day, label, orders: 0, revenue: 0 }));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, revenue: 0 }));
  for (const o of current) {
    const p = localParts(o.createdAt, tzOffset);
    weekdays[p.day].orders++;
    weekdays[p.day].revenue += o.total;
    hours[p.hour].orders++;
    hours[p.hour].revenue += o.total;
  }

  // ---- customers
  const allTimeCount = lifetimeUpTo(now + 1);
  const customers = new Map<
    string,
    { key: string; name: string; phone: string; city: string; orders: number; spent: number; lastOrder: number; firstOrder: number; lifetimeOrders: number }
  >();
  for (const o of [...current].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = customerKey(o.phone, o.name);
    const city = o.city || input.inferCity(o.address);
    const c = customers.get(key);
    if (c) {
      c.orders++;
      c.spent += o.total;
      c.lastOrder = o.createdAt;
      c.name = o.name || c.name; // latest name and city win
      if (city) c.city = city;
      c.phone = o.phone || c.phone;
    } else {
      customers.set(key, { key, name: o.name, phone: o.phone, city, orders: 1, spent: o.total, lastOrder: o.createdAt, firstOrder: o.createdAt, lifetimeOrders: allTimeCount.get(key) ?? 1 });
    }
  }
  const customerRows = [...customers.values()].sort((a, b) => b.spent - a.spent);

  // ---- cities
  const cities = new Map<string, { city: string; orders: number; revenue: number; inferred: number }>();
  for (const o of current) {
    const stored = o.city.trim();
    const city = stored || input.inferCity(o.address) || 'غير معروفة';
    const row = cities.get(city) ?? { city, orders: 0, revenue: 0, inferred: 0 };
    row.orders++;
    row.revenue += o.total;
    if (!stored) row.inferred++;
    cities.set(city, row);
  }
  const cityRows = [...cities.values()].sort((a, b) => b.revenue - a.revenue || b.orders - a.orders);

  // ---- products
  const productKey = (it: AItem) => (it.productId !== null ? `p${it.productId}` : `n:${it.name}`);
  const sold = new Map<string, { productId: number | null; name: string; qty: number; revenue: number; orders: number }>();
  for (const it of periodItems) {
    const k = productKey(it);
    const row = sold.get(k) ?? { productId: it.productId, name: it.name, qty: 0, revenue: 0, orders: 0 };
    row.qty += it.qty;
    row.revenue += it.qty * it.price;
    row.orders++;
    sold.set(k, row);
  }
  const productById = new Map(input.products.map((p) => [p.id, p]));
  for (const row of sold.values()) if (row.productId !== null && productById.has(row.productId)) row.name = productById.get(row.productId)!.name;
  const byQty = [...sold.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
  const byRevenue = [...sold.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);

  const validIds = new Set(valid.map((o) => o.id));
  const orderTime = new Map(valid.map((o) => [o.id, o.createdAt]));
  const lastSold = new Map<number, number>();
  for (const it of input.items) {
    if (it.productId === null || !validIds.has(it.orderId)) continue;
    const t = orderTime.get(it.orderId)!;
    if ((lastSold.get(it.productId) ?? 0) < t) lastSold.set(it.productId, t);
  }
  const soldInPeriod = new Set([...sold.values()].map((r) => r.productId).filter((id): id is number => id !== null));
  const slow = input.products
    .filter((p) => p.available && !soldInPeriod.has(p.id))
    .map((p) => ({ productId: p.id, name: p.name, price: p.price, lastSold: lastSold.get(p.id) ?? null }))
    .sort((a, b) => (a.lastSold ?? 0) - (b.lastSold ?? 0));
  const neverSold = input.products.filter((p) => !lastSold.has(p.id)).map((p) => ({ productId: p.id, name: p.name, available: p.available }));

  // ---- «شنو خاصك تجيب»: restock & advice from the last 14 days, whatever period is on screen
  const today = localDayStart(now, tzOffset);
  const last7From = today - 6 * DAY;
  const prev7From = today - 13 * DAY;
  const window = new Map<string, { productId: number | null; name: string; last7: number; prev7: number; last30: number }>();
  for (const o of valid) {
    if (o.createdAt < today - 29 * DAY) continue;
    for (const it of itemsByOrder.get(o.id) ?? []) {
      const k = productKey(it);
      const row = window.get(k) ?? { productId: it.productId, name: it.productId !== null ? productById.get(it.productId)?.name ?? it.name : it.name, last7: 0, prev7: 0, last30: 0 };
      row.last30 += it.qty;
      if (o.createdAt >= last7From) row.last7 += it.qty;
      else if (o.createdAt >= prev7From) row.prev7 += it.qty;
      window.set(k, row);
    }
  }
  const restock = [...window.values()]
    .filter((r) => r.last7 + r.prev7 >= 2)
    .map((r) => {
      const perDay = (r.last7 + r.prev7) / 14;
      const trend = r.prev7 > 0 ? r.last7 / r.prev7 : r.last7 > 0 ? 2 : 1;
      // Next week ≈ last week counts 3x more than the week before, plus 10% so the owner does not run short.
      const nextWeek = Math.ceil((0.75 * r.last7 + 0.25 * r.prev7) * 1.1);
      const available = r.productId !== null ? productById.get(r.productId)?.available ?? true : true;
      return { productId: r.productId, name: r.name, last7: r.last7, prev7: r.prev7, perDay: round(perDay, 1), nextWeek, trend: round(trend, 2), available };
    })
    .sort((a, b) => b.nextWeek - a.nextWeek)
    .slice(0, 10);

  const advice = buildAdvice({
    restock,
    byRevenue,
    window: [...window.values()],
    products: input.products,
    lastSold,
    now,
    weekdays,
    head,
    cityRows,
    currency,
    period,
  });

  return {
    period,
    range: { from: range.from, to: now, days: range.days },
    currency,
    headline: { ...head, cancelled },
    previous: prevHead,
    series,
    weekdays,
    hours,
    customers: customerRows,
    cities: cityRows,
    products: {
      bestByQty: byQty.slice(0, 10),
      bestByRevenue: byRevenue.slice(0, 10),
      slow: slow.slice(0, 15),
      neverSold,
      catalog: input.products.length,
    },
    restock,
    advice,
  };
}

export type Analytics = ReturnType<typeof computeAnalytics>;

export interface Advice {
  kind: 'fast' | 'top' | 'soldout' | 'drop' | 'slow' | 'day' | 'repeat' | 'city' | 'empty';
  tone: 'good' | 'warn' | 'info';
  text: string;
  productId?: number | null;
}

const money = (n: number, currency: string) => `${n.toLocaleString('en-US')} ${currency}`;

/** Plain rules, written in Moroccan Darija for the owner. No AI needed. */
function buildAdvice(ctx: {
  restock: { productId: number | null; name: string; last7: number; prev7: number; available: boolean }[];
  byRevenue: { productId: number | null; name: string; qty: number; revenue: number }[];
  window: { productId: number | null; name: string; last7: number; prev7: number; last30: number }[];
  products: AProduct[];
  lastSold: Map<number, number>;
  now: number;
  weekdays: { label: string; orders: number }[];
  head: { orders: number; customers: number; repeatRate: number };
  cityRows: { city: string; orders: number }[];
  currency: string;
  period: Period;
}): Advice[] {
  const out: Advice[] = [];
  const recent = new Map(ctx.window.filter((w) => w.productId !== null).map((w) => [w.productId!, w]));

  for (const r of ctx.restock.filter((x) => x.last7 >= 4 && x.last7 >= x.prev7 * 1.5).slice(0, 3)) {
    out.push({ kind: 'fast', tone: 'good', productId: r.productId, text: `«${r.name}» كيتباع بزربة: ${r.last7} هاد السيمانة مقابل ${r.prev7} اللي قبلها. وجّد منو كثر من العادة.` });
  }
  const top = ctx.byRevenue[0];
  if (top && top.revenue > 0) {
    out.push({ kind: 'top', tone: 'good', productId: top.productId, text: `«${top.name}» هو اللي جايب أكثر مدخول (${money(top.revenue, ctx.currency)}). ديما خليه متوفر وبيّنو فالأول.` });
  }
  for (const p of ctx.products) {
    const w = recent.get(p.id);
    if (!p.available && w && w.last30 > 0) {
      out.push({ kind: 'soldout', tone: 'warn', productId: p.id, text: `«${p.name}» مطفي فالمتجر، وطلبوه ${w.last30} مرة ف30 يوم. رجّعو للبيع إلا وجّدتيه.` });
    }
  }
  for (const w of ctx.window) {
    if (w.prev7 >= 4 && w.last7 <= w.prev7 / 2) {
      out.push({ kind: 'drop', tone: 'warn', productId: w.productId, text: `«${w.name}» نقص البيع ديالو: ${w.last7} هاد السيمانة مقابل ${w.prev7} اللي قبلها. ما تكثرش منو هاد الأيام.` });
    }
  }
  const monthAgo = ctx.now - 30 * DAY;
  const twoWeeksAgo = ctx.now - 14 * DAY;
  const sleepers = ctx.products.filter((p) => p.available && p.createdAt < twoWeeksAgo && (ctx.lastSold.get(p.id) ?? 0) < monthAgo);
  const anyRecentSale = ctx.window.length > 0; // a brand-new shop gets no "slow" advice
  if (sleepers.length && anyRecentSale) {
    const names = sleepers.slice(0, 3).map((p) => `«${p.name}»`).join('، ');
    out.push({
      kind: 'slow',
      tone: 'info',
      text: `${names}${sleepers.length > 3 ? ` و${sleepers.length - 3} آخرين` : ''} ما تباعوش ف30 يوم. دير عليهم عرض صغير ولا تصويرة جديدة، ولا حيّدهم باش يبان المنيو نقي.`,
    });
  }
  const busiest = [...ctx.weekdays].sort((a, b) => b.orders - a.orders)[0];
  const totalWeekday = ctx.weekdays.reduce((s, d) => s + d.orders, 0);
  if (busiest && totalWeekday >= 7 && busiest.orders >= (totalWeekday / 7) * 1.3) {
    out.push({ kind: 'day', tone: 'info', text: `نهار ${busiest.label} هو أكثر نهار كتجيك فيه الطلبات. وجّد السلعة نهار قبل، وصيفط العروض ديالك صباح ${busiest.label}.` });
  }
  if (ctx.head.customers >= 8 && ctx.head.repeatRate < 0.25) {
    out.push({ kind: 'repeat', tone: 'info', text: `غير ${Math.round(ctx.head.repeatRate * 100)}% من الكليان رجعو شراو عاوتاني. صيفط ليهم ميساج فالواتساب بعرض صغير باش يرجعو.` });
  }
  const topCity = ctx.cityRows[0];
  if (topCity && ctx.head.orders >= 5 && topCity.city !== 'غير معروفة') {
    const share = Math.round((topCity.orders / ctx.head.orders) * 100);
    if (share >= 40) out.push({ kind: 'city', tone: 'info', text: `${share}% من الطلبات جاية من ${topCity.city}. إلا بغيتي تكبر، جرّب التوصيل لمدن قريبة بثمن مزيان.` });
  }
  if (!out.length) {
    out.push({ kind: 'empty', tone: 'info', text: ctx.head.orders ? 'ما كاين حتى حاجة مقلقة دابا. كمّل هكا، وشوف هاد الصفحة كل سيمانة.' : 'باقي ما كايناش طلبات كافية باش نعطيوك نصائح. شارك رابط المتجر مع الكليان ديالك.' });
  }
  return out.slice(0, 8);
}

/** Short Darija summary used when Workers AI is unavailable or out of quota (and as the AI's factual base). */
export function fallbackSummary(a: Analytics) {
  const label = { today: 'اليوم', '7d': 'هاد 7 أيام', '30d': 'هاد 30 يوم', all: 'من النهار الأول' }[a.period];
  const h = a.headline;
  if (!h.orders) return `${label} باقي ما كاين حتى طلب. شارك رابط المتجر فالواتساب والفيسبوك باش تجيك الطلبات.`;
  const parts = [`${label} درتي ${money(h.revenue, a.currency)} ف${h.orders} طلب، مع ${h.customers} كليان، والمعدل ${money(h.avgBasket, a.currency)} للطلب.`];
  if (a.previous && a.previous.revenue > 0) {
    const change = Math.round(((h.revenue - a.previous.revenue) / a.previous.revenue) * 100);
    parts.push(change >= 0 ? `المدخول طلع ب${change}% على الفترة اللي قبل.` : `المدخول نقص ب${Math.abs(change)}% على الفترة اللي قبل.`);
  }
  const top = a.products.bestByQty[0];
  if (top) parts.push(`أكثر حاجة تباعت: «${top.name}» (${top.qty}).`);
  const city = a.cities[0];
  if (city && city.city !== 'غير معروفة') parts.push(`أكثر مدينة: ${city.city}.`);
  return parts.join(' ');
}
