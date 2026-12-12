import { Hono, type Context } from 'hono';
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { banners, categories, codeRedemptions, customers, orderItems, orders, products, settings } from '../db/schema';
import type { AppEnv } from '../env';
import { createSession, isAdminId, setAdminCookie, clearAdminCookie, verifyInitData } from '../auth';
import { notifyAdminsOfOrder } from '../telegram';
import { saveImage } from '../images';
import { buildOrderPayload } from '../combo/orderPayload';
import { sendOrderWebhook } from '../combo/integrations';
import { canonicalCity, inferCity } from '../analytics/cities';
import { announcementText, bestSale, deliveryFee, phoneKey } from '../../shared/shop-rules';
import {
  deliveryRules,
  discountLabel,
  nowSeconds,
  priceCart,
  referralCodeFor,
  referralConfig,
  rewardsFor,
  salesNow,
  shopZone,
} from '../promos/service';

export const store = new Hono<AppEnv>();

export async function getSettings(c: Context<AppEnv>) {
  const [row] = await c.get('db').select().from(settings).where(eq(settings.id, 1));
  if (!row) throw new Error('settings row missing: run the seed');
  return row;
}

/** Everything the storefront needs in one request: settings, categories and products. */
store.get('/store', async (c) => {
  const db = c.get('db');
  const tz = shopZone(c.env);
  const now = nowSeconds();
  const [s, cats, items, slides, sold, sales] = await Promise.all([
    getSettings(c),
    db.select().from(categories).orderBy(asc(categories.sort), asc(categories.id)),
    db.select().from(products).orderBy(asc(products.sort), desc(products.id)),
    db.select().from(banners).orderBy(asc(banners.sort), asc(banners.id)),
    // Best sellers: most units in orders that weren't cancelled.
    db
      .select({ id: orderItems.productId, n: sql<number>`sum(${orderItems.qty})` })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(ne(orders.status, 'cancelled'), isNotNull(orderItems.productId)))
      .groupBy(orderItems.productId)
      .orderBy(desc(sql`2`))
      .limit(12),
    salesNow(db, tz, now),
  ]);
  const running = sales.filter((x) => x.window.state === 'running');
  const rules = deliveryRules(s);
  const ref = referralConfig(s);
  return c.json({
    store: {
      name: s.name,
      tagline: s.tagline,
      logo: s.logoKey,
      icon: s.iconKey,
      color: s.color,
      color2: s.color2,
      bgColor: s.bgColor,
      textColor: s.textColor,
      font: s.font,
      buttonStyle: s.buttonStyle,
      currency: s.currency,
      deliveryFee: s.deliveryFee,
      freeShippingEnabled: s.freeShippingEnabled,
      freeShippingOver: s.freeShippingOver,
      cityFees: rules.cityFees,
      // The bar follows the settings live: the owner's text, plus the delivery sentence in "auto" mode.
      announcement: announcementText(rules),
      whatsapp: s.whatsapp,
      socials: s.socials ?? {},
      footerText: s.footerText,
      transferInfo: s.transferInfo,
      isOpen: s.isOpen,
      botUsername: c.env.BOT_USERNAME || null,
      referral: ref.enabled ? { friend: discountLabel(ref.friendKind, ref.friendValue, s.currency), reward: discountLabel(ref.rewardKind, ref.rewardValue, s.currency) } : null,
    },
    serverNow: now,
    // Running sales that show a strip on the shop (with a countdown when they have an end).
    sales: running
      .filter((x) => x.rule.showBanner)
      .map((x) => ({
        id: x.rule.id,
        name: x.rule.name,
        text: x.rule.bannerText,
        label: discountLabel(x.rule.kind, x.rule.value, s.currency),
        endsAt: x.rule.showCountdown ? x.window.endsAt : null,
      })),
    categories: cats,
    banners: slides,
    bestSellers: sold.map((row) => row.id!),
    // Sale prices are applied here (display); the order endpoint recomputes them anyway.
    products: items.map(({ createdAt, sort, ...p }) => {
      const sale = p.available ? bestSale(p, running.map((x) => x.rule)) : null;
      if (!sale) return { ...p, createdAt, saleId: null };
      const price = p.price - sale.off;
      return { ...p, price, oldPrice: Math.max(p.oldPrice ?? 0, p.price), createdAt, saleId: sale.rule.id };
    }),
  });
});

/** Inside Telegram: trade the signed initData for a session, creating the customer on first visit. */
store.post('/auth/telegram', async (c) => {
  const { initData } = await c.req.json<{ initData?: string }>();
  if (!c.env.BOT_TOKEN) return c.json({ error: 'البوت غير مضبوط بعد (BOT_TOKEN)' }, 500);
  const user = initData ? await verifyInitData(initData, c.env.BOT_TOKEN) : null;
  if (!user) return c.json({ error: 'تعذّر التحقق من حساب تيليجرام' }, 401);

  const db = c.get('db');
  const telegramId = String(user.id);
  const [customer] = await db
    .insert(customers)
    .values({ telegramId, firstName: user.first_name, username: user.username ?? null })
    .onConflictDoUpdate({
      target: customers.telegramId,
      set: { firstName: user.first_name, username: user.username ?? null },
    })
    .returning();

  const isAdmin = isAdminId(c.env, telegramId);
  const token = await createSession(c.env, { role: isAdmin ? 'admin' : 'customer', tg: telegramId, cid: customer.id });
  return c.json({
    token,
    user: { name: user.first_name, isAdmin },
    customer: { phone: customer.phone, address: customer.address },
  });
});

/** Website admin login: the one-time code the bot sends after /admin. */
store.post('/auth/admin-link', async (c) => {
  const { code } = await c.req.json<{ code?: string }>();
  const key = `login:${code ?? ''}`;
  const telegramId = code && /^[A-Za-z0-9_-]{20,}$/.test(code) ? await c.env.KV.get(key) : null;
  if (!telegramId || !isAdminId(c.env, telegramId)) {
    return c.json({ error: 'الرابط منتهي أو مستخدم. اكتب /admin للبوت لرابط جديد.' }, 401);
  }
  await c.env.KV.delete(key);
  await setAdminCookie(c, { role: 'admin', tg: telegramId });
  return c.json({ ok: true });
});

/** One-click admin login, only on localhost and only when .dev.vars sets DEV_LOGIN=1. */
store.post('/auth/dev-login', async (c) => {
  const host = new URL(c.req.url).hostname;
  if (c.env.DEV_LOGIN !== '1' || !['localhost', '127.0.0.1'].includes(host)) return c.json({ error: 'غير متاح' }, 404);
  await setAdminCookie(c, { role: 'admin' });
  return c.json({ ok: true });
});

store.get('/auth/dev-login', (c) => {
  const host = new URL(c.req.url).hostname;
  return c.json({ available: c.env.DEV_LOGIN === '1' && ['localhost', '127.0.0.1'].includes(host) });
});

store.post('/auth/logout', (c) => {
  clearAdminCookie(c);
  return c.json({ ok: true });
});

interface OrderInput {
  items: { id: number; qty: number }[];
  name: string;
  phone: string;
  address: string;
  city?: string;
  notes?: string;
  payment: 'cod' | 'transfer';
  code?: string;
}

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function readItems(raw: unknown) {
  const wanted = new Map<number, number>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const qty = Math.floor(Number(item?.qty));
    if (Number.isInteger(item?.id) && qty >= 1 && qty <= 50) wanted.set(item.id, (wanted.get(item.id) ?? 0) + qty);
  }
  return wanted;
}

/**
 * Checkout preview: the server's own prices (timed sales), the code check and the delivery fee for the city.
 * Body: { items, code?, phone?, city? }. Placing the order recomputes all of it again.
 */
store.post('/quote', async (c) => {
  const body = await c.req.json<Partial<OrderInput>>().catch(() => ({}) as Partial<OrderInput>);
  const wanted = readItems(body.items);
  if (wanted.size === 0 || wanted.size > 50) return c.json({ error: 'السلة فارغة' }, 400);
  const s = await getSettings(c);
  const quote = await priceCart(c.get('db'), s, shopZone(c.env), wanted, {
    code: clean(body.code, 24),
    phone: clean(body.phone, 20),
    city: canonicalCity(clean(body.city, 60)) || clean(body.city, 60),
  });
  if ('error' in quote) return c.json({ error: quote.error }, quote.status);
  return c.json({ quote });
});

/**
 * Places an order (multipart: `data` = JSON, optional `receipt` = transfer screenshot).
 * Prices, sales, codes and totals are always recomputed here from the database, never taken from the browser.
 */
store.post('/orders', async (c) => {
  const db = c.get('db');
  const session = c.get('session');
  const form = await c.req.formData();
  let input: OrderInput;
  try {
    input = JSON.parse(String(form.get('data') ?? ''));
  } catch {
    return c.json({ error: 'بيانات الطلب غير صالحة' }, 400);
  }

  const s = await getSettings(c);
  if (!s.isOpen) return c.json({ error: 'المتجر لا يستقبل طلبات الآن' }, 400);

  const name = clean(input.name, 60);
  const phone = clean(input.phone, 20).replace(/[\s-]/g, '');
  const address = clean(input.address, 300);
  const notes = clean(input.notes, 300);
  // The city is its own field (stats per city); saved addresses from older orders still carry it in the text.
  const city = canonicalCity(clean(input.city, 60)) || inferCity(address);
  if (name.length < 2) return c.json({ error: 'اكتب الاسم' }, 400);
  if (!/^\+?\d{9,15}$/.test(phone)) return c.json({ error: 'رقم الجوال غير صحيح' }, 400);
  if (address.length < 5) return c.json({ error: 'اكتب العنوان بالتفصيل' }, 400);
  if (input.payment !== 'cod' && input.payment !== 'transfer') return c.json({ error: 'اختر طريقة الدفع' }, 400);
  if (input.payment === 'transfer' && !s.transferInfo) return c.json({ error: 'التحويل غير متاح' }, 400);

  const wanted = readItems(input.items);
  if (wanted.size === 0 || wanted.size > 50) return c.json({ error: 'السلة فارغة' }, 400);

  const quote = await priceCart(db, s, shopZone(c.env), wanted, { code: clean(input.code, 24), phone, city });
  if ('error' in quote) return c.json({ error: quote.error }, quote.status);
  // A code that no longer works (expired, used up…) stops the order so the customer sees why and can remove it.
  if (quote.codeError) return c.json({ error: quote.codeError, field: 'code' }, 400);

  let receiptKey: string | null = null;
  const receipt = form.get('receipt');
  if (input.payment === 'transfer') {
    if (!(receipt instanceof File)) return c.json({ error: 'أرفق صورة التحويل' }, 400);
    const saved = await saveImage(c.env, receipt, 'rcpt');
    if ('error' in saved) return c.json({ error: saved.error }, 400);
    receiptKey = saved.key;
  }

  const lines = quote.lines.map((l) => ({ productId: l.productId, name: l.name, price: l.price, qty: l.qty }));
  const token = randomToken();
  const fromTelegram = Boolean(session?.tg);

  const [order] = await db
    .insert(orders)
    .values({
      token,
      source: fromTelegram ? 'telegram' : 'web',
      customerId: session?.cid ?? null,
      telegramChatId: session?.tg ?? null,
      name,
      phone,
      address,
      city,
      notes,
      payment: input.payment,
      receiptKey,
      subtotal: quote.subtotal,
      deliveryFee: quote.deliveryFee,
      total: quote.total,
      promoId: quote.promo?.id ?? null,
      promoName: quote.promo?.name ?? '',
      promoDiscount: quote.promoDiscount,
      codeId: quote.codeId,
      code: quote.codeId ? quote.code : '',
      codeDiscount: quote.codeDiscount,
    })
    .returning();
  await db.insert(orderItems).values(lines.map((line) => ({ ...line, orderId: order.id })));
  if (quote.codeId) {
    await db.insert(codeRedemptions).values({ codeId: quote.codeId, orderId: order.id, customerKey: phoneKey(phone), discount: quote.codeDiscount });
  }
  // Remember phone and address so the next Telegram order is pre-filled.
  if (session?.cid) await db.update(customers).set({ phone, address }).where(eq(customers.id, session.cid));

  const origin = new URL(c.req.url).origin;
  c.executionCtx.waitUntil(
    notifyAdminsOfOrder(c.env, origin, { ...order, items: lines }, s.currency).catch((e) => console.error(e)),
  );
  // Free combo 1: copy the order to a spreadsheet through a Zapier/Make/n8n webhook (off while ORDERS_WEBHOOK_URL is empty).
  if (c.env.ORDERS_WEBHOOK_URL) {
    c.executionCtx.waitUntil(
      sendOrderWebhook(c.env, buildOrderPayload('order.created', order, lines, { shopName: s.name, origin, currency: s.currency, timeZone: c.env.SHOP_TIMEZONE })),
    );
  }
  return c.json({ token, id: order.id });
});

/** A customer's own order page. The long random token in the link is what grants access. */
store.get('/orders/:token', async (c) => {
  const db = c.get('db');
  const [order] = await db.select().from(orders).where(eq(orders.token, c.req.param('token')));
  if (!order) return c.json({ error: 'لم نجد هذا الطلب' }, 404);
  const [items, s] = await Promise.all([db.select().from(orderItems).where(eq(orderItems.orderId, order.id)), getSettings(c)]);
  // Referral: the customer's personal code to share, and the rewards earned from friends' orders.
  const ref = referralConfig(s);
  const share = await referralCodeFor(db, s, order).catch(() => null);
  const rewards = ref.enabled ? await rewardsFor(db, order.phone) : [];
  const { receiptKey, customerId, telegramChatId, codeId, promoId, rewardCodeId, ...visible } = order;
  return c.json({
    order: { ...visible, followsOnTelegram: Boolean(telegramChatId) },
    items,
    referral: share
      ? {
          code: share.code,
          friend: discountLabel(ref.friendKind, ref.friendValue, s.currency),
          reward: discountLabel(ref.rewardKind, ref.rewardValue, s.currency),
          minOrder: ref.minOrder,
          rewards: rewards.map((r) => ({ ...r, label: discountLabel(r.kind, r.value, s.currency) })),
        }
      : null,
  });
});

/** "My orders" for shoppers inside Telegram. */
store.get('/my/orders', async (c) => {
  const cid = c.get('session')?.cid;
  if (!cid) return c.json({ orders: [] });
  const list = await c
    .get('db')
    .select({ id: orders.id, token: orders.token, status: orders.status, total: orders.total, createdAt: orders.createdAt })
    .from(orders)
    .where(eq(orders.customerId, cid))
    .orderBy(desc(orders.id))
    .limit(30);
  return c.json({ orders: list });
});

/** Free above the owner's threshold (0 = free for all), otherwise the city or flat fee. Same rule in the browser. */
export const deliveryFor = (subtotal: number, s: Parameters<typeof deliveryRules>[0], city = '') => deliveryFee(subtotal, deliveryRules(s), city);

export function randomToken(bytes = 18) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
