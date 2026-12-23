import { Hono, type Context } from 'hono';
import { asc, count, desc, eq, inArray, sql, sum } from 'drizzle-orm';
import { banners, categories, ORDER_STATUSES, orderItems, orders, products, settings, type OrderStatus } from '../db/schema';
import { isImageKey } from '../imageKeys';
import type { AppEnv } from '../env';
import { requireAdmin } from '../auth';
import { saveImage, imageResponse } from '../images';
import { notifyCustomerOfStatus, sendMessage } from '../telegram';
import { getSettings } from './store';
import { customerMessage, waDigits, waLink } from '../whatsapp';
import { buildOrderPayload } from '../combo/orderPayload';
import { sendOrderWebhook } from '../combo/integrations';
import { readWholeNumber } from '../../shared/shop-rules';
import { discountLabel, grantReferralReward, referralCodeFor, referralConfig } from '../promos/service';

export const admin = new Hono<AppEnv>();
admin.use('*', requireAdmin);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const wholeNumber = (value: unknown) => readWholeNumber(value);

admin.get('/me', (c) => c.json({ ok: true }));

admin.get('/stats', async (c) => {
  const db = c.get('db');
  // "Today" in the owner's own time zone: the browser sends its offset (minutes, as getTimezoneOffset()).
  const offset = Math.max(-840, Math.min(840, Number(c.req.query('tz')) || 0)) * 60;
  const now = Math.floor(Date.now() / 1000);
  const startOfDay = Math.floor((now - offset) / 86400) * 86400 + offset;
  const weekAgo = startOfDay - 6 * 86400;
  const sales = (since: number) =>
    db
      .select({ n: count(), revenue: sum(orders.total) })
      .from(orders)
      .where(sql`${orders.createdAt} >= ${since} and ${orders.status} != 'cancelled'`);
  const [byStatus, [today], [week], [catalog]] = await Promise.all([
    db.select({ status: orders.status, n: count() }).from(orders).groupBy(orders.status),
    sales(startOfDay),
    sales(weekAgo),
    db.select({ total: count(), soldOut: sql<number>`sum(case when ${products.available} then 0 else 1 end)` }).from(products),
  ]);
  return c.json({
    byStatus: Object.fromEntries(byStatus.map((row) => [row.status, row.n])),
    today: { orders: today.n, revenue: Number(today.revenue ?? 0) },
    week: { orders: week.n, revenue: Number(week.revenue ?? 0) },
    products: { total: catalog.total, soldOut: Number(catalog.soldOut ?? 0) },
  });
});

// ---------- Orders ----------

admin.get('/orders', async (c) => {
  const db = c.get('db');
  const status = c.req.query('status') as OrderStatus | undefined;
  const where = status && ORDER_STATUSES.includes(status) ? eq(orders.status, status) : undefined;
  const list = await db
    .select({
      id: orders.id,
      status: orders.status,
      source: orders.source,
      name: orders.name,
      phone: orders.phone,
      city: orders.city,
      total: orders.total,
      payment: orders.payment,
      createdAt: orders.createdAt,
      itemCount: sql<number>`(select coalesce(sum(qty), 0) from order_items where order_items.order_id = "orders"."id")`,
    })
    .from(orders)
    .where(where)
    .orderBy(desc(orders.id))
    .limit(200);
  return c.json({ orders: list });
});

admin.get('/orders/:id', async (c) => {
  const db = c.get('db');
  const id = Number(c.req.param('id'));
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return c.json({ error: 'الطلب غير موجود' }, 404);
  const [items, s] = await Promise.all([db.select().from(orderItems).where(eq(orderItems.orderId, id)), getSettings(c)]);
  return c.json({ order, items, ...waLinks(order, items, s) });
});

/** «راسل الزبون»: wa.me to the customer with a Darija message that fits the order's status. */
function waLinks(order: typeof orders.$inferSelect, items: (typeof orderItems.$inferSelect)[], s: { name: string; currency: string }) {
  const customer = waDigits(order.phone);
  return { customerWhatsapp: customer ? waLink(customer, customerMessage(order, items, { shopName: s.name, currency: s.currency })) : null };
}

/** Updates the status and, when the customer follows the order on Telegram, tells them. */
export async function changeOrderStatus(c: Context<AppEnv>, id: number, status: OrderStatus) {
  const db = c.get('db');
  const [order] = await db
    .update(orders)
    .set({ status, updatedAt: sql`(unixepoch())` })
    .where(eq(orders.id, id))
    .returning();
  const origin = new URL(c.req.url).origin;
  if (order && status !== 'new' && status !== 'cancelled') {
    // Referral: the friend's order is confirmed → the referrer gets a reward code (once), told on Telegram if possible.
    c.executionCtx.waitUntil(
      (async () => {
        const s = await getSettings(c);
        const granted = await grantReferralReward(db, s, order);
        if (granted?.chatId) {
          const r = granted.reward;
          await sendMessage(
            c.env,
            granted.chatId,
            `🎁 صاحبك دار طلب عندنا! هادي هدية ليك: الكود ${r.code} (${discountLabel(r.kind, r.value, s.currency)}) على الطلب الجاي.` +
              (r.expiresAt ? `\nصالح حتى ${new Date(r.expiresAt * 1000).toISOString().slice(0, 10)}.` : ''),
          );
        }
      })().catch((e) => console.error('referral reward', e)),
    );
  }
  if (order?.telegramChatId) {
    c.executionCtx.waitUntil(
      (async () => {
        let extra = '';
        if (status === 'confirmed') {
          const s = await getSettings(c);
          const share = await referralCodeFor(db, s, order);
          const ref = referralConfig(s);
          if (share) extra = `\n\n🤝 الكود ديالك للصحاب: ${share.code}\nصاحبك ياخد ${discountLabel(ref.friendKind, ref.friendValue, s.currency)} فأول طلب، ونتا تاخد هدية ${discountLabel(ref.rewardKind, ref.rewardValue, s.currency)} ملي يتأكد الطلب ديالو.`;
        }
        await notifyCustomerOfStatus(c.env, origin, order.telegramChatId!, order, extra);
      })().catch((e) => console.error(e)),
    );
  }
  // Optional (ORDERS_WEBHOOK_STATUS_UPDATES=1): send the new status to the spreadsheet too.
  if (order && c.env.ORDERS_WEBHOOK_URL && c.env.ORDERS_WEBHOOK_STATUS_UPDATES === '1') {
    c.executionCtx.waitUntil(
      (async () => {
        const [items, s] = await Promise.all([db.select().from(orderItems).where(eq(orderItems.orderId, order.id)), getSettings(c)]);
        await sendOrderWebhook(c.env, buildOrderPayload('order.status_changed', order, items, { shopName: s.name, origin, currency: s.currency, timeZone: c.env.SHOP_TIMEZONE }));
      })().catch(() => console.warn('status webhook failed')),
    );
  }
  return order;
}

admin.patch('/orders/:id', async (c) => {
  const { status } = await c.req.json<{ status: OrderStatus }>();
  if (!ORDER_STATUSES.includes(status)) return c.json({ error: 'حالة غير معروفة' }, 400);
  const order = await changeOrderStatus(c, Number(c.req.param('id')), status);
  if (!order) return c.json({ error: 'الطلب غير موجود' }, 404);
  const [items, s] = await Promise.all([c.get('db').select().from(orderItems).where(eq(orderItems.orderId, order.id)), getSettings(c)]);
  return c.json({ order, ...waLinks(order, items, s) });
});

admin.get('/receipts/:key', async (c) => {
  const key = c.req.param('key');
  if (!key.startsWith('rcpt_')) return c.json({ error: 'غير موجود' }, 404);
  return imageResponse(c.env, key, 'private, max-age=3600');
});

// ---------- Products ----------

admin.get('/products', async (c) => {
  const list = await c.get('db').select().from(products).orderBy(asc(products.sort), desc(products.id));
  return c.json({ products: list });
});

/** "S, M, L" or ["S","M"] → ["S","M","L"]: trimmed, no duplicates, at most 20 short choices. */
function choiceList(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,،\n]/) : [];
  return [...new Set(parts.map((x) => text(x, 40)).filter(Boolean))].slice(0, 20);
}

function readProduct(body: Record<string, unknown>) {
  const name = text(body.name, 120);
  const price = wholeNumber(body.price);
  if (name.length < 2) return { error: 'اكتب اسم المنتج' } as const;
  if (price === null) return { error: 'السعر يجب أن يكون رقماً صحيحاً' } as const;
  const oldPrice = body.oldPrice === null || body.oldPrice === '' || body.oldPrice === undefined ? null : wholeNumber(body.oldPrice);
  const images = Array.isArray(body.images) ? body.images.filter(isImageKey).slice(0, 8) : [];
  return {
    value: {
      name,
      price,
      oldPrice: oldPrice && oldPrice > price ? oldPrice : null,
      description: text(body.description, 2000),
      categoryId: Number.isInteger(body.categoryId) ? (body.categoryId as number) : null,
      images,
      available: body.available !== false,
      sizes: choiceList(body.sizes),
      colors: choiceList(body.colors),
    },
  } as const;
}

admin.post('/products', async (c) => {
  const parsed = readProduct(await c.req.json());
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);
  const [product] = await c.get('db').insert(products).values(parsed.value).returning();
  return c.json({ product });
});

admin.put('/products/:id', async (c) => {
  const parsed = readProduct(await c.req.json());
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);
  const id = Number(c.req.param('id'));
  const db = c.get('db');
  const [before] = await db.select({ images: products.images }).from(products).where(eq(products.id, id));
  if (!before) return c.json({ error: 'المنتج غير موجود' }, 404);
  const [product] = await db.update(products).set(parsed.value).where(eq(products.id, id)).returning();
  // Free the space of photos removed from the product.
  const removed = before.images.filter((key) => key.startsWith('img_') && !parsed.value.images.includes(key));
  c.executionCtx.waitUntil(Promise.all(removed.map((key) => c.env.KV.delete(key))));
  return c.json({ product });
});

admin.delete('/products/:id', async (c) => {
  const db = c.get('db');
  const [product] = await db.delete(products).where(eq(products.id, Number(c.req.param('id')))).returning();
  if (product) c.executionCtx.waitUntil(Promise.all(product.images.filter((key) => key.startsWith('img_')).map((key) => c.env.KV.delete(key))));
  return c.json({ ok: true });
});

admin.post('/images', async (c) => {
  const file = (await c.req.formData()).get('file');
  if (!(file instanceof File)) return c.json({ error: 'اختر صورة' }, 400);
  const saved = await saveImage(c.env, file, 'img');
  if ('error' in saved) return c.json({ error: saved.error }, 400);
  return c.json(saved);
});

// ---------- Categories ----------

admin.post('/categories', async (c) => {
  const body = await c.req.json();
  const name = text(body.name, 60);
  if (name.length < 2) return c.json({ error: 'اكتب اسم القسم' }, 400);
  const db = c.get('db');
  const [{ n }] = await db.select({ n: count() }).from(categories);
  const imageKey = isImageKey(body.imageKey) ? body.imageKey : null;
  const [category] = await db.insert(categories).values({ name, imageKey, sort: n }).returning();
  return c.json({ category });
});

admin.put('/categories/:id', async (c) => {
  const body = await c.req.json();
  const name = text(body.name, 60);
  if (name.length < 2) return c.json({ error: 'اكتب اسم القسم' }, 400);
  const imageKey = isImageKey(body.imageKey) ? body.imageKey : null;
  const [category] = await c
    .get('db')
    .update(categories)
    .set({ name, imageKey })
    .where(eq(categories.id, Number(c.req.param('id'))))
    .returning();
  return c.json({ category });
});

admin.delete('/categories/:id', async (c) => {
  await c.get('db').delete(categories).where(eq(categories.id, Number(c.req.param('id'))));
  return c.json({ ok: true });
});

/** Saves a new order of categories: body = { ids: [3, 1, 2] }. */
admin.post('/categories/order', async (c) => {
  const { ids } = await c.req.json<{ ids: number[] }>();
  const db = c.get('db');
  const valid = (Array.isArray(ids) ? ids : []).filter(Number.isInteger);
  const existing = await db.select({ id: categories.id }).from(categories).where(inArray(categories.id, valid));
  if (existing.length) {
    await db.batch(
      valid.map((id, sort) => db.update(categories).set({ sort }).where(eq(categories.id, id))) as [any, ...any[]],
    );
  }
  return c.json({ ok: true });
});

// ---------- Banners ----------

function readBanner(body: Record<string, unknown>) {
  if (!isImageKey(body.imageKey)) return { error: 'اختر صورة البنر' } as const;
  const link = text(body.link, 100);
  return {
    value: {
      imageKey: body.imageKey,
      title: text(body.title, 80),
      subtitle: text(body.subtitle, 140),
      buttonText: text(body.buttonText, 30),
      // Only links inside the store, so a banner can't send shoppers to another site.
      link: /^\/(c|p)\/\d+$/.test(link) ? link : '',
    },
  } as const;
}

admin.post('/banners', async (c) => {
  const parsed = readBanner(await c.req.json());
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);
  const db = c.get('db');
  const [{ n }] = await db.select({ n: count() }).from(banners);
  const [banner] = await db.insert(banners).values({ ...parsed.value, sort: n }).returning();
  return c.json({ banner });
});

admin.put('/banners/:id', async (c) => {
  const parsed = readBanner(await c.req.json());
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);
  const [banner] = await c
    .get('db')
    .update(banners)
    .set(parsed.value)
    .where(eq(banners.id, Number(c.req.param('id'))))
    .returning();
  return c.json({ banner });
});

admin.delete('/banners/:id', async (c) => {
  const [banner] = await c.get('db').delete(banners).where(eq(banners.id, Number(c.req.param('id')))).returning();
  if (banner?.imageKey.startsWith('img_')) c.executionCtx.waitUntil(c.env.KV.delete(banner.imageKey));
  return c.json({ ok: true });
});

/** Saves a new order of banners: body = { ids: [3, 1, 2] }. */
admin.post('/banners/order', async (c) => {
  const { ids } = await c.req.json<{ ids: number[] }>();
  const db = c.get('db');
  const valid = (Array.isArray(ids) ? ids : []).filter(Number.isInteger);
  if (valid.length) {
    await db.batch(valid.map((id, sort) => db.update(banners).set({ sort }).where(eq(banners.id, id))) as [any, ...any[]]);
  }
  return c.json({ ok: true });
});

// ---------- Settings ----------

admin.get('/settings', async (c) => c.json({ settings: await getSettings(c) }));

const HEX = /^#[0-9a-fA-F]{6}$/;
const FONTS = ['plex', 'cairo', 'tajawal', 'almarai'] as const;
const BUTTONS = ['rounded', 'pill', 'square'] as const;
const SOCIALS: Record<string, string> = {
  instagram: 'https://instagram.com/',
  facebook: 'https://facebook.com/',
  tiktok: 'https://tiktok.com/@',
  youtube: 'https://youtube.com/@',
  telegram: 'https://t.me/',
};
const SOCIAL_NAMES: Record<string, string> = { instagram: 'إنستغرام', facebook: 'فيسبوك', tiktok: 'تيك توك', youtube: 'يوتيوب', telegram: 'تيليجرام' };

type Fail = { error: string; field: string };
const fail = (field: string, error: string): Fail => ({ field, error });

/** Validates the settings form. Errors are in Darija and name the field, so the page can point at it. */
export function readSettings(body: Record<string, unknown>) {
  const name = text(body.name, 60);
  if (name.length < 2) return fail('name', 'كتب سمية المتجر (حرفين على الأقل).');
  const colors: Record<string, string> = {};
  for (const [key, label] of [['color', 'اللون الرئيسي'], ['color2', 'اللون الثانوي'], ['bgColor', 'لون الخلفية'], ['textColor', 'لون الكتابة']] as const) {
    const v = typeof body[key] === 'string' ? (body[key] as string).trim() : '';
    if (!HEX.test(v)) return fail(key, `${label} ماشي صحيح. ختار لون من اللائحة.`);
    colors[key] = v.toLowerCase();
  }
  const deliveryFee = readWholeNumber(body.deliveryFee);
  if (deliveryFee === null) return fail('deliveryFee', 'ثمن التوصيل خاصو يكون رقم صحيح بلا فاصلة، مثلاً 20 (ولا 0 إلا كان فابور).');
  const freeShippingOver = readWholeNumber(body.freeShippingOver);
  if (freeShippingOver === null) return fail('freeShippingOver', 'حد التوصيل المجاني خاصو يكون رقم صحيح: 0 ولا كثر. 0 = التوصيل مجاني لجميع الطلبات.');
  const cityFees: { city: string; fee: number }[] = [];
  for (const row of Array.isArray(body.cityFees) ? body.cityFees.slice(0, 60) : []) {
    const city = text((row as { city?: unknown })?.city, 60);
    if (!city) continue;
    const fee = readWholeNumber((row as { fee?: unknown })?.fee);
    if (fee === null) return fail('cityFees', `ثمن التوصيل ديال «${city}» خاصو يكون رقم صحيح.`);
    if (cityFees.some((x) => x.city === city)) return fail('cityFees', `المدينة «${city}» مكتوبة جوج مرات.`);
    cityFees.push({ city, fee });
  }
  const whatsapp = text(body.whatsapp, 30).replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[^\d]/g, '');
  if (whatsapp && (whatsapp.length < 8 || whatsapp.length > 15)) return fail('whatsapp', 'رقم الواتساب خاصو يكون بالصيغة الدولية بلا 0 فالأول، مثلاً 212612345678.');
  const socials: Record<string, string> = {};
  const rawSocials = (body.socials && typeof body.socials === 'object' ? body.socials : {}) as Record<string, unknown>;
  for (const key of Object.keys(SOCIALS)) {
    let v = text(rawSocials[key], 200);
    if (!v) continue;
    if (/^@?[\w.]{2,60}$/.test(v)) v = SOCIALS[key] + v.replace(/^@/, '');
    if (!/^https:\/\/[^\s]+$/.test(v)) return fail(`socials.${key}`, `رابط ${SOCIAL_NAMES[key]} خاصو يبدا ب https:// (ولا كتب غير الاسم بحال @hanae).`);
    socials[key] = v;
  }
  const font = FONTS.includes(body.font as (typeof FONTS)[number]) ? (body.font as string) : 'plex';
  const buttonStyle = BUTTONS.includes(body.buttonStyle as (typeof BUTTONS)[number]) ? (body.buttonStyle as string) : 'rounded';
  return {
    value: {
      name,
      tagline: text(body.tagline, 120),
      ...colors,
      font,
      buttonStyle,
      currency: text(body.currency, 10) || 'ر.س',
      deliveryFee,
      freeShippingEnabled: body.freeShippingEnabled !== false,
      freeShippingOver,
      cityFees,
      announcementEnabled: body.announcementEnabled !== false,
      announcementMode: body.announcementMode === 'custom' ? ('custom' as const) : ('auto' as const),
      announcement: text(body.announcement, 160),
      whatsapp,
      socials,
      footerText: text(body.footerText, 200),
      transferInfo: text(body.transferInfo, 500),
      isOpen: body.isOpen !== false,
      logoKey: isImageKey(body.logoKey) ? body.logoKey : null,
      iconKey: isImageKey(body.iconKey) ? body.iconKey : null,
    },
  };
}

admin.put('/settings', async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'المعطيات ما وصلاتش مزيان. عاود جرب.' }, 400);
  const parsed = readSettings(body);
  if ('error' in parsed) return c.json({ error: parsed.error, field: parsed.field }, 400);
  const db = c.get('db');
  const [before] = await db.select({ logoKey: settings.logoKey, iconKey: settings.iconKey }).from(settings).where(eq(settings.id, 1));
  const [row] = await db.update(settings).set(parsed.value).where(eq(settings.id, 1)).returning();
  // Free the space of a replaced logo / icon.
  const old = [before?.logoKey, before?.iconKey].filter((k): k is string => !!k && k.startsWith('img_') && k !== row.logoKey && k !== row.iconKey);
  if (old.length) c.executionCtx.waitUntil(Promise.all(old.map((k) => c.env.KV.delete(k))));
  return c.json({ settings: row });
});
