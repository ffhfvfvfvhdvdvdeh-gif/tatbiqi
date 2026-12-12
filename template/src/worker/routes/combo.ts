// Owner-only endpoints for the built-in add-ons: status, menu import (text or photo), AI description, test webhook.
// Everything works with zero setup (Workers AI binding); each AI call has a no-AI fallback.
import { Hono } from 'hono';
import { asc, count, eq } from 'drizzle-orm';
import { categories, products } from '../db/schema';
import type { AppEnv } from '../env';
import { requireAdmin } from '../auth';
import { getSettings } from './store';
import { cleanProducts, parseMenuText } from '../combo/menuParser';
import { buildOrderPayload } from '../combo/orderPayload';
import { aiErrorMessage, comboStatus, menuFromPhoto, sendOrderWebhook, structureMenuWithAi, writeArabicDescription } from '../combo/integrations';
import { toBase64 } from '../combo/ai';

export const combo = new Hono<AppEnv>();
combo.use('*', requireAdmin);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Which add-ons are on. Only booleans and model names: never a key or a URL. */
combo.get('/status', async (c) => c.json({ ...(await comboStatus(c.env)), tv: { path: '/tv' } }));

/** Sends a fake order to the spreadsheet webhook so the owner can map columns in Zapier/Make. */
combo.post('/test-sheet', async (c) => {
  if (!c.env.ORDERS_WEBHOOK_URL) return c.json({ error: 'أضف ORDERS_WEBHOOK_URL أولاً' }, 400);
  const s = await getSettings(c);
  const ok = await sendOrderWebhook(
    c.env,
    buildOrderPayload(
      'test',
      {
        id: 0, status: 'new', source: 'web', name: 'زبون تجريبي', phone: '0612345678', address: 'القنيطرة، حي الخبازات، زنقة 5',
        notes: 'طلب تجريبي، احذفه من الجدول', payment: 'cod', subtotal: 165, deliveryFee: 20, total: 185, createdAt: Math.floor(Date.now() / 1000),
      },
      [{ name: 'شباكية بالعسل', qty: 1, price: 90 }, { name: 'غريبة اللوز', qty: 1, price: 75 }],
      { shopName: s.name, origin: new URL(c.req.url).origin, currency: s.currency, timeZone: c.env.SHOP_TIMEZONE },
    ),
  );
  return ok ? c.json({ ok: true }) : c.json({ error: 'الرابط لم يقبل الطلب. تأكد من رابط الـ webhook.' }, 502);
});

/** Raw menu text -> product rows to review. Workers AI (or the optional Caimex key), otherwise the offline parser. */
combo.post('/import/parse', async (c) => {
  const body = await c.req.json<{ text?: string; engine?: 'auto' | 'regex' }>();
  const raw = text(body.text, 20_000);
  if (raw.length < 3) return c.json({ error: 'الصق نص المنيو أولاً' }, 400);
  if (body.engine === 'regex') return c.json({ products: parseMenuText(raw), engine: 'regex' });
  const existing = (await c.get('db').select({ name: categories.name }).from(categories)).map((r) => r.name);
  try {
    const { currency } = await getSettings(c);
    const result = await structureMenuWithAi(c.env, raw, { categories: existing, currency });
    if (result.products.length) return c.json({ products: result.products, engine: result.engine });
    return c.json({ products: parseMenuText(raw), engine: 'regex', warning: 'الذكاء الاصطناعي لم يجد منتجات. استعملنا الطريقة البسيطة.' });
  } catch (error) {
    return c.json({ products: parseMenuText(raw), engine: 'regex', warning: aiErrorMessage(error) });
  }
});

const PHOTO_TYPES = /^image\/(jpeg|png|webp)$/;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** Menu photo (taken with the phone, uploaded in the dashboard) -> product rows to review. No PC tool needed. */
combo.post('/import/photo', async (c) => {
  const form = await c.req.formData();
  const photo = form.get('photo');
  if (!(photo instanceof File)) return c.json({ error: 'اختر صورة المنيو' }, 400);
  if (!PHOTO_TYPES.test(photo.type)) return c.json({ error: 'الصورة يجب أن تكون JPG أو PNG أو WEBP' }, 400);
  if (photo.size > MAX_PHOTO_BYTES) return c.json({ error: 'الصورة كبيرة بزاف (الحد 4 ميغا)' }, 400);
  const existing = (await c.get('db').select({ name: categories.name }).from(categories)).map((r) => r.name);
  try {
    const { currency } = await getSettings(c);
    const products = await menuFromPhoto(c.env, { base64: toBase64(await photo.arrayBuffer()), mime: photo.type }, { categories: existing, currency });
    if (!products.length) return c.json({ error: 'ما قدرناش نقراو حتى منتج فهاد الصورة. صوّر المنيو من قريب وبضوء مزيان، ولا الصق النص.' }, 422);
    return c.json({ products, engine: 'workers-ai-vision' });
  } catch (error) {
    return c.json({ error: aiErrorMessage(error).replace('استعملنا الطريقة البسيطة.', 'الصق نص المنيو بلاصة الصورة.') }, 503);
  }
});

/** Saves reviewed rows: creates missing categories by name, skips names that already exist. */
combo.post('/import/commit', async (c) => {
  const body = await c.req.json<{ products?: unknown; available?: boolean }>();
  const rows = cleanProducts(body.products);
  if (!rows.length) return c.json({ error: 'لا توجد منتجات صالحة (اسم + سعر)' }, 400);
  const missing = rows.filter((r) => r.review || r.price <= 0);
  if (missing.length) return c.json({ error: `أكمل السعر قبل الحفظ: ${missing.map((r) => r.name).join('، ')}` }, 400);
  const db = c.get('db');
  const cats = await db.select().from(categories).orderBy(asc(categories.sort));
  const byName = new Map(cats.map((cat) => [cat.name.trim(), cat.id]));
  const existingNames = new Set((await db.select({ name: products.name }).from(products)).map((p) => p.name.trim().toLowerCase()));
  let [{ n: catCount }] = await db.select({ n: count() }).from(categories);
  let [{ n: sort }] = await db.select({ n: count() }).from(products);

  const created: { id: number; name: string }[] = [];
  const skipped: string[] = [];
  const newCategories: string[] = [];
  for (const row of rows) {
    if (existingNames.has(row.name.toLowerCase())) {
      skipped.push(row.name);
      continue;
    }
    let categoryId = byName.get(row.category);
    if (!categoryId) {
      const [cat] = await db.insert(categories).values({ name: row.category, sort: catCount++ }).returning();
      categoryId = cat.id;
      byName.set(row.category, cat.id);
      newCategories.push(row.category);
    }
    const [p] = await db
      .insert(products)
      .values({ name: row.name, description: row.description, price: row.price, categoryId, images: [], available: body.available !== false, sort: sort++ })
      .returning({ id: products.id, name: products.name });
    created.push(p);
    existingNames.add(row.name.toLowerCase());
  }
  return c.json({ created, skipped, newCategories });
});

/** Short Arabic product description (Workers AI, or the optional Caimex key). */
combo.post('/describe', async (c) => {
  const body = await c.req.json<{ name?: string; categoryId?: number | null; notes?: string }>();
  const name = text(body.name, 120);
  if (name.length < 2) return c.json({ error: 'اكتب اسم المنتج أولاً' }, 400);
  const db = c.get('db');
  const [cat] = Number.isInteger(body.categoryId)
    ? await db.select({ name: categories.name }).from(categories).where(eq(categories.id, body.categoryId!))
    : [];
  const s = await getSettings(c);
  try {
    const description = await writeArabicDescription(c.env, { name, category: cat?.name, notes: text(body.notes, 500), shopName: s.name, tagline: s.tagline });
    return c.json({ description });
  } catch (error) {
    return c.json({ error: aiErrorMessage(error).replace(' استعملنا الطريقة البسيطة.', ' اكتب الوصف بيدك هاد المرة.') }, 503);
  }
});
