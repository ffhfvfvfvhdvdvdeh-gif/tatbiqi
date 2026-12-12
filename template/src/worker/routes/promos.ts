// Owner dashboard «العروض»: timed sales, promo codes and the referral programme (/api/admin/promos/*).
// Every sale and code can be paused, resumed, edited and deleted. Expired ones stop by themselves.
import { Hono } from 'hono';
import { desc, eq } from 'drizzle-orm';
import { promoCodes, promotions, settings } from '../db/schema';
import type { AppEnv } from '../env';
import { requireAdmin } from '../auth';
import { codeState, normalizeCode, readWholeNumber, saleWindow, unixToLocalInput, zonedToUnix } from '../../shared/shop-rules';
import { codeUses, nowSeconds, referralConfig, shopZone, toCodeRule, toSaleRule } from '../promos/service';
import { getSettings } from './store';

export const promos = new Hono<AppEnv>();
promos.use('*', requireAdmin);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
type Fail = { error: string; field: string };
const fail = (field: string, error: string): Fail => ({ field, error });

/** "" → null, a datetime-local string on the shop's clock → unix, anything else → error. */
function readLocal(value: unknown, tz: string, field: string, label: string): number | null | Fail {
  const raw = text(value, 20);
  if (!raw) return null;
  const unix = zonedToUnix(raw, tz);
  return unix === null ? fail(field, `${label} ماشي صحيح.`) : unix;
}
const isFail = (x: unknown): x is Fail => typeof x === 'object' && x !== null && 'error' in x;

function readDiscount(body: Record<string, unknown>) {
  const kind = body.kind === 'fixed' ? ('fixed' as const) : ('percent' as const);
  const value = readWholeNumber(body.value, 1_000_000);
  if (value === null || value < 1) return fail('value', 'قيمة التخفيض خاصها تكون رقم صحيح أكبر من 0.');
  if (kind === 'percent' && value > 90) return fail('value', 'النسبة خاصها تكون بين 1 و 90%.');
  return { kind, value };
}

export function readSale(body: Record<string, unknown>, tz: string, now: number) {
  const name = text(body.name, 60);
  if (name.length < 2) return fail('name', 'كتب سمية العرض (مثلاً: Black Friday).');
  const d = readDiscount(body);
  if (isFail(d)) return d;
  const scope = body.scope === 'categories' || body.scope === 'products' ? body.scope : 'all';
  const targetIds = Array.isArray(body.targetIds) ? [...new Set(body.targetIds.filter((x): x is number => Number.isInteger(x)))].slice(0, 500) : [];
  if (scope === 'categories' && !targetIds.length) return fail('targetIds', 'ختار على الأقل قسم واحد.');
  if (scope === 'products' && !targetIds.length) return fail('targetIds', 'ختار على الأقل منتج واحد.');
  const startsAt = readLocal(body.startsAt, tz, 'startsAt', 'تاريخ البداية');
  if (isFail(startsAt)) return startsAt;
  const endsAt = readLocal(body.endsAt, tz, 'endsAt', 'تاريخ النهاية');
  if (isFail(endsAt)) return endsAt;
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) return fail('endsAt', 'تاريخ النهاية خاصو يكون من بعد تاريخ البداية.');
  if (endsAt !== null && endsAt <= now) return fail('endsAt', 'تاريخ النهاية فات. بدّلو ولا خليه خاوي.');
  const recurring = body.recurring === 'sat_sun' || body.recurring === 'fri_sun' ? body.recurring : 'none';
  return {
    value: {
      name,
      ...d,
      scope: scope as 'all' | 'categories' | 'products',
      targetIds: scope === 'all' ? [] : targetIds,
      startsAt,
      endsAt,
      recurring: recurring as 'none' | 'sat_sun' | 'fri_sun',
      showBanner: body.showBanner !== false,
      showCountdown: body.showCountdown !== false,
      bannerText: text(body.bannerText, 120),
      status: body.status === 'paused' ? ('paused' as const) : ('active' as const),
    },
  };
}

export function readCode(body: Record<string, unknown>, tz: string) {
  const code = normalizeCode(body.code);
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return fail('code', 'الكود خاصو يكون من 3 حتى 20 حرف لاتيني ولا رقم، بلا فراغات (مثلاً HANAE10).');
  const d = readDiscount(body);
  if (isFail(d)) return d;
  const minOrder = readWholeNumber(body.minOrder);
  if (minOrder === null) return fail('minOrder', 'الحد الأدنى ديال الطلب خاصو يكون رقم صحيح (0 = بلا حد).');
  const maxUses = readWholeNumber(body.maxUses, 1_000_000);
  if (maxUses === null) return fail('maxUses', 'عدد المرات خاصو يكون رقم صحيح (0 = بلا حد).');
  const startsAt = readLocal(body.startsAt, tz, 'startsAt', 'تاريخ البداية');
  if (isFail(startsAt)) return startsAt;
  const expiresAt = readLocal(body.expiresAt, tz, 'expiresAt', 'تاريخ الانتهاء');
  if (isFail(expiresAt)) return expiresAt;
  if (startsAt !== null && expiresAt !== null && expiresAt <= startsAt) return fail('expiresAt', 'تاريخ الانتهاء خاصو يكون من بعد تاريخ البداية.');
  return {
    value: {
      code,
      ...d,
      minOrder,
      maxUses: maxUses || null,
      oncePerCustomer: body.oncePerCustomer !== false,
      startsAt,
      expiresAt,
      note: text(body.note, 120),
      status: body.status === 'paused' ? ('paused' as const) : ('active' as const),
    },
  };
}

promos.get('/', async (c) => {
  const db = c.get('db');
  const tz = shopZone(c.env);
  const now = nowSeconds();
  const [saleRows, codeRows, s] = await Promise.all([
    db.select().from(promotions).orderBy(desc(promotions.id)),
    db.select().from(promoCodes).orderBy(desc(promoCodes.id)).limit(500),
    getSettings(c),
  ]);
  const uses = await codeUses(db);
  const local = (unix: number | null) => (unix === null ? '' : unixToLocalInput(unix, tz));
  return c.json({
    timeZone: tz,
    now,
    sales: saleRows.map((row) => {
      const w = saleWindow(toSaleRule(row), now, tz);
      return { ...row, startsAt: local(row.startsAt), endsAt: local(row.endsAt), state: w.state, windowEndsAt: w.endsAt, nextStart: w.nextStart ? local(w.nextStart) : '' };
    }),
    codes: codeRows.map((row) => {
      const u = uses.get(row.id) ?? { uses: 0, discount: 0 };
      return {
        ...row,
        startsAt: local(row.startsAt),
        expiresAt: local(row.expiresAt),
        uses: u.uses,
        discountTotal: u.discount,
        state: codeState(toCodeRule(row), now, u.uses),
      };
    }),
    referral: referralConfig(s),
  });
});

// ---------- timed sales

promos.post('/sales', async (c) => {
  const parsed = readSale(await c.req.json(), shopZone(c.env), nowSeconds());
  if ('error' in parsed) return c.json(parsed, 400);
  const [row] = await c.get('db').insert(promotions).values(parsed.value).returning();
  return c.json({ sale: row });
});

promos.put('/sales/:id', async (c) => {
  const parsed = readSale(await c.req.json(), shopZone(c.env), nowSeconds());
  if ('error' in parsed) return c.json(parsed, 400);
  const [row] = await c.get('db').update(promotions).set(parsed.value).where(eq(promotions.id, Number(c.req.param('id')))).returning();
  if (!row) return c.json({ error: 'هاد العرض ماكاينش (يمكن تمسح).' }, 404);
  return c.json({ sale: row });
});

/** Pause / resume: body { status: 'paused' | 'active' } */
promos.patch('/sales/:id', async (c) => {
  const { status } = await c.req.json<{ status?: string }>();
  if (status !== 'paused' && status !== 'active') return c.json({ error: 'حالة غير معروفة' }, 400);
  const [row] = await c.get('db').update(promotions).set({ status }).where(eq(promotions.id, Number(c.req.param('id')))).returning();
  if (!row) return c.json({ error: 'هاد العرض ماكاينش (يمكن تمسح).' }, 404);
  return c.json({ sale: row });
});

promos.delete('/sales/:id', async (c) => {
  // Orders keep the sale's name and amount, so deleting a finished sale never changes old orders or stats.
  await c.get('db').delete(promotions).where(eq(promotions.id, Number(c.req.param('id'))));
  return c.json({ ok: true });
});

// ---------- promo codes

promos.post('/codes', async (c) => {
  const parsed = readCode(await c.req.json(), shopZone(c.env));
  if ('error' in parsed) return c.json(parsed, 400);
  const db = c.get('db');
  const [taken] = await db.select({ id: promoCodes.id }).from(promoCodes).where(eq(promoCodes.code, parsed.value.code));
  if (taken) return c.json(fail('code', 'هاد الكود كاين من قبل. ختار كود آخر.'), 400);
  const [row] = await db.insert(promoCodes).values({ ...parsed.value, source: 'owner' }).returning();
  return c.json({ code: row });
});

promos.put('/codes/:id', async (c) => {
  const parsed = readCode(await c.req.json(), shopZone(c.env));
  if ('error' in parsed) return c.json(parsed, 400);
  const db = c.get('db');
  const id = Number(c.req.param('id'));
  const [taken] = await db.select({ id: promoCodes.id }).from(promoCodes).where(eq(promoCodes.code, parsed.value.code));
  if (taken && taken.id !== id) return c.json(fail('code', 'هاد الكود كاين من قبل. ختار كود آخر.'), 400);
  const [row] = await db.update(promoCodes).set(parsed.value).where(eq(promoCodes.id, id)).returning();
  if (!row) return c.json({ error: 'هاد الكود ماكاينش (يمكن تمسح).' }, 404);
  return c.json({ code: row });
});

promos.patch('/codes/:id', async (c) => {
  const { status } = await c.req.json<{ status?: string }>();
  if (status !== 'paused' && status !== 'active') return c.json({ error: 'حالة غير معروفة' }, 400);
  const [row] = await c.get('db').update(promoCodes).set({ status }).where(eq(promoCodes.id, Number(c.req.param('id')))).returning();
  if (!row) return c.json({ error: 'هاد الكود ماكاينش (يمكن تمسح).' }, 404);
  return c.json({ code: row });
});

promos.delete('/codes/:id', async (c) => {
  // Orders keep the code text and the discount amount; only the usage rows go.
  await c.get('db').delete(promoCodes).where(eq(promoCodes.id, Number(c.req.param('id'))));
  return c.json({ ok: true });
});

// ---------- referral programme

promos.put('/referral', async (c) => {
  const r = await c.req.json<Record<string, unknown>>();
  const friendValue = readWholeNumber(r.friendValue, 100_000);
  const rewardValue = readWholeNumber(r.rewardValue, 100_000);
  const minOrder = readWholeNumber(r.minOrder);
  const rewardDays = readWholeNumber(r.rewardDays, 3650);
  if (friendValue === null || !friendValue) return c.json(fail('friendValue', 'تخفيض الصاحب خاصو يكون رقم صحيح أكبر من 0.'), 400);
  if (rewardValue === null || !rewardValue) return c.json(fail('rewardValue', 'الهدية خاصها تكون رقم صحيح أكبر من 0.'), 400);
  if (minOrder === null) return c.json(fail('minOrder', 'الحد الأدنى خاصو يكون رقم صحيح (0 = بلا حد).'), 400);
  if (rewardDays === null || !rewardDays) return c.json(fail('rewardDays', 'عدد الأيام خاصو يكون رقم صحيح أكبر من 0.'), 400);
  const friendKind = r.friendKind === 'fixed' ? 'fixed' : 'percent';
  const rewardKind = r.rewardKind === 'percent' ? 'percent' : 'fixed';
  if (friendKind === 'percent' && friendValue > 90) return c.json(fail('friendValue', 'النسبة خاصها تكون بين 1 و 90%.'), 400);
  if (rewardKind === 'percent' && rewardValue > 90) return c.json(fail('rewardValue', 'النسبة خاصها تكون بين 1 و 90%.'), 400);
  const referral = { enabled: r.enabled === true, friendKind, friendValue, rewardKind, rewardValue, minOrder, rewardDays } as const;
  await c.get('db').update(settings).set({ referral }).where(eq(settings.id, 1));
  return c.json({ referral });
});
