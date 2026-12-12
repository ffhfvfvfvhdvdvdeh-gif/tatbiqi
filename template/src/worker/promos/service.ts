// Promotions on the server: timed sales, codes, referral rewards. The rules themselves are pure
// (src/shared/shop-rules.ts, unit-tested); this file reads and writes D1 around them.
// Every price and total a customer pays is computed here, never taken from the browser.
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import { codeRedemptions, orders, products, promoCodes, promotions, type ReferralConfig } from '../db/schema';
import {
  normalizeCode,
  phoneKey,
  quoteCart,
  saleWindow,
  type AnnouncementRules,
  type CartQuote,
  type CodeRule,
  type QuoteLine,
  type SaleRule,
} from '../../shared/shop-rules';

type Db = DrizzleD1Database<typeof schema>;
type SettingsRow = typeof schema.settings.$inferSelect;
type PromotionRow = typeof promotions.$inferSelect;
type CodeRow = typeof promoCodes.$inferSelect;

export const shopZone = (env: { SHOP_TIMEZONE?: string }) => env.SHOP_TIMEZONE || 'UTC';
export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const toSaleRule = (row: PromotionRow): SaleRule => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  value: row.value,
  scope: row.scope,
  targetIds: Array.isArray(row.targetIds) ? row.targetIds : [],
  startsAt: row.startsAt ?? null,
  endsAt: row.endsAt ?? null,
  recurring: row.recurring,
  status: row.status,
  showBanner: row.showBanner,
  showCountdown: row.showCountdown,
  bannerText: row.bannerText,
});

export const toCodeRule = (row: CodeRow): CodeRule => ({
  id: row.id,
  code: row.code,
  kind: row.kind,
  value: row.value,
  minOrder: row.minOrder,
  maxUses: row.maxUses ?? null,
  oncePerCustomer: row.oncePerCustomer,
  startsAt: row.startsAt ?? null,
  expiresAt: row.expiresAt ?? null,
  status: row.status,
  source: row.source,
  ownerKey: row.ownerKey ?? null,
});

export const deliveryRules = (s: SettingsRow): AnnouncementRules => ({
  deliveryFee: s.deliveryFee,
  freeShippingEnabled: s.freeShippingEnabled,
  freeShippingOver: s.freeShippingOver,
  cityFees: Array.isArray(s.cityFees) ? s.cityFees : [],
  announcementEnabled: s.announcementEnabled,
  announcementMode: s.announcementMode,
  announcement: s.announcement,
  currency: s.currency,
});

export const referralConfig = (s: SettingsRow): Required<ReferralConfig> => {
  const r = (s.referral ?? {}) as ReferralConfig;
  return {
    enabled: Boolean(r.enabled),
    friendKind: r.friendKind === 'fixed' ? 'fixed' : 'percent',
    friendValue: Number.isInteger(r.friendValue) ? r.friendValue! : 10,
    rewardKind: r.rewardKind === 'percent' ? 'percent' : 'fixed',
    rewardValue: Number.isInteger(r.rewardValue) ? r.rewardValue! : 20,
    minOrder: Number.isInteger(r.minOrder) ? r.minOrder! : 0,
    rewardDays: Number.isInteger(r.rewardDays) && r.rewardDays! > 0 ? r.rewardDays! : 60,
  };
};

export const discountLabel = (kind: 'percent' | 'fixed', value: number, currency: string) =>
  kind === 'percent' ? `-${value}%` : `-${value} ${currency}`;

/** All sales with where they stand now (for the shop and the dashboard). */
export async function salesNow(db: Db, tz: string, now = nowSeconds()) {
  const rows = await db.select().from(promotions);
  return rows.map((row) => {
    const rule = toSaleRule(row);
    return { row, rule, window: saleWindow(rule, now, tz) };
  });
}

export async function runningSales(db: Db, tz: string, now = nowSeconds()) {
  return (await salesNow(db, tz, now)).filter((s) => s.window.state === 'running');
}

/** Non-cancelled uses of each code. */
export async function codeUses(db: Db, ids?: number[]) {
  const rows = await db
    .select({ codeId: codeRedemptions.codeId, n: sql<number>`count(*)`, discount: sql<number>`coalesce(sum(${codeRedemptions.discount}), 0)` })
    .from(codeRedemptions)
    .innerJoin(orders, eq(orders.id, codeRedemptions.orderId))
    .where(and(ne(orders.status, 'cancelled'), ids && ids.length ? inArray(codeRedemptions.codeId, ids) : undefined))
    .groupBy(codeRedemptions.codeId);
  return new Map(rows.map((r) => [r.codeId, { uses: Number(r.n), discount: Number(r.discount) }]));
}

async function customerFacts(db: Db, codeId: number, key: string) {
  if (!key) return { usedByCustomer: false, customerHasOrders: false };
  const [used] = await db
    .select({ n: sql<number>`count(*)` })
    .from(codeRedemptions)
    .innerJoin(orders, eq(orders.id, codeRedemptions.orderId))
    .where(and(eq(codeRedemptions.codeId, codeId), eq(codeRedemptions.customerKey, key), ne(orders.status, 'cancelled')));
  const [prior] = await db
    .select({ n: sql<number>`count(*)` })
    .from(orders)
    .where(and(ne(orders.status, 'cancelled'), sql`substr(replace(replace(${orders.phone}, '+', ''), ' ', ''), -9) = ${key}`));
  return { usedByCustomer: Number(used?.n ?? 0) > 0, customerHasOrders: Number(prior?.n ?? 0) > 0 };
}

export type CartLine = QuoteLine;

export interface Quote extends CartQuote {
  code: string;
  codeId: number | null;
  codeSource: CodeRule['source'] | null;
}

export type QuoteFailure = { error: string; status: 400 | 409 };

/**
 * The one price calculation used by the checkout preview and by the order itself (pure part: quoteCart, tested).
 * `wanted` = productId → qty (already validated). `phone` may be '' for the preview.
 */
export async function priceCart(
  db: Db,
  s: SettingsRow,
  tz: string,
  wanted: Map<number, number>,
  opts: { code?: string; phone?: string; city?: string; now?: number },
): Promise<Quote | QuoteFailure> {
  const now = opts.now ?? nowSeconds();
  const found = await db
    .select({ id: products.id, name: products.name, price: products.price, categoryId: products.categoryId })
    .from(products)
    .where(and(inArray(products.id, [...wanted.keys()]), eq(products.available, true)));
  if (found.length !== wanted.size) return { error: 'بعض المنتجات لم تعد متاحة. حدّث السلة.', status: 409 };
  const running = (await runningSales(db, tz, now)).map((x) => x.rule);

  const codeText = normalizeCode(opts.code);
  let code: Parameters<typeof quoteCart>[0]['code'] = null;
  let row: CodeRow | undefined;
  if (codeText) {
    [row] = await db.select().from(promoCodes).where(eq(promoCodes.code, codeText));
    if (!row) code = { error: 'هاد الكود ماكاينش. تأكد من الحروف والأرقام.' };
    else {
      let rule = toCodeRule(row);
      const ref = referralConfig(s);
      if (rule.source === 'referral') {
        // Personal codes always follow the current programme settings.
        rule = { ...rule, kind: ref.friendKind, value: ref.friendValue, minOrder: ref.minOrder, maxUses: null, oncePerCustomer: true };
      }
      if (rule.source === 'referral' && !ref.enabled) code = { error: 'برنامج الصحاب متوقف دابا.' };
      else {
        const key = phoneKey(opts.phone ?? '');
        const uses = (await codeUses(db, [row.id])).get(row.id)?.uses ?? 0;
        const facts = await customerFacts(db, row.id, key);
        code = { rule, facts: { now, uses, customerKey: key, currency: s.currency, ...facts } };
      }
    }
  }
  const q = quoteCart({ products: found, wanted, running, code, delivery: deliveryRules(s), city: opts.city ?? '' });
  const ok = Boolean(row) && !q.codeError && q.codeDiscount > 0;
  return { ...q, code: codeText, codeId: ok ? row!.id : null, codeSource: ok ? row!.source : null };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(prefix: string, length = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return prefix + [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** The customer's personal share code (created on first need). null when the programme is off. */
export async function referralCodeFor(db: Db, s: SettingsRow, order: { name: string; phone: string; telegramChatId: string | null; status: string }) {
  const ref = referralConfig(s);
  if (!ref.enabled || order.status === 'cancelled') return null;
  const key = phoneKey(order.phone);
  if (!key) return null;
  const [existing] = await db
    .select()
    .from(promoCodes)
    .where(and(eq(promoCodes.source, 'referral'), eq(promoCodes.ownerKey, key)));
  if (existing) {
    if (order.telegramChatId && !existing.ownerChatId) await db.update(promoCodes).set({ ownerChatId: order.telegramChatId }).where(eq(promoCodes.id, existing.id));
    return existing;
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const [row] = await db
        .insert(promoCodes)
        .values({
          code: randomCode('R'),
          kind: ref.friendKind,
          value: ref.friendValue,
          minOrder: ref.minOrder,
          source: 'referral',
          ownerKey: key,
          ownerName: order.name,
          ownerChatId: order.telegramChatId,
          note: 'كود الصحاب الشخصي',
        })
        .returning();
      return row;
    } catch {
      // Same random code already taken (or created in parallel): look again, then retry.
      const [again] = await db.select().from(promoCodes).where(and(eq(promoCodes.source, 'referral'), eq(promoCodes.ownerKey, key)));
      if (again) return again;
    }
  }
  return null;
}

/** Reward codes earned by this customer (as a referrer). */
export async function rewardsFor(db: Db, phone: string) {
  const key = phoneKey(phone);
  if (!key) return [];
  const rows = await db.select().from(promoCodes).where(and(eq(promoCodes.source, 'reward'), eq(promoCodes.ownerKey, key)));
  const uses = await codeUses(db, rows.map((r) => r.id));
  return rows.map((r) => ({ code: r.code, kind: r.kind, value: r.value, minOrder: r.minOrder, expiresAt: r.expiresAt, used: (uses.get(r.id)?.uses ?? 0) > 0 }));
}

/**
 * Once a friend's order (placed with a personal referral code) is confirmed, the referrer gets a one-time reward code.
 * Idempotent: orders.reward_code_id is set once. Returns the new code (and who to tell) or null.
 */
export async function grantReferralReward(db: Db, s: SettingsRow, order: typeof orders.$inferSelect) {
  if (!order.codeId || order.rewardCodeId || order.status === 'new' || order.status === 'cancelled') return null;
  const [used] = await db.select().from(promoCodes).where(eq(promoCodes.id, order.codeId));
  if (!used || used.source !== 'referral' || !used.ownerKey) return null;
  const ref = referralConfig(s);
  if (!ref.enabled) return null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const [reward] = await db
        .insert(promoCodes)
        .values({
          code: randomCode('G'),
          kind: ref.rewardKind,
          value: ref.rewardValue,
          minOrder: ref.minOrder,
          maxUses: 1,
          oncePerCustomer: true,
          expiresAt: nowSeconds() + ref.rewardDays * 86400,
          source: 'reward',
          ownerKey: used.ownerKey,
          ownerName: used.ownerName,
          ownerChatId: used.ownerChatId,
          note: `هدية على طلب صاحبك #${order.id}`,
        })
        .returning();
      // Only the first writer wins (two confirmations at once cannot create two rewards).
      const [claimed] = await db
        .update(orders)
        .set({ rewardCodeId: reward.id })
        .where(and(eq(orders.id, order.id), sql`${orders.rewardCodeId} is null`))
        .returning({ id: orders.id });
      if (!claimed) {
        await db.delete(promoCodes).where(eq(promoCodes.id, reward.id));
        return null;
      }
      return { reward, chatId: used.ownerChatId };
    } catch {
      // random code collision: try another one
    }
  }
  return null;
}
