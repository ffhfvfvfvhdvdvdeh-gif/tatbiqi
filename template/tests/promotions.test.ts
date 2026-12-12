import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  announcementText,
  bestSale,
  checkCode,
  codeState,
  deliveryFee,
  normalizeCode,
  phoneKey,
  quoteCart,
  readWholeNumber,
  saleWindow,
  unitDiscount,
  unixToLocalInput,
  zonedToUnix,
  type AnnouncementRules,
  type CodeCheck,
  type CodeRule,
  type SaleRule,
} from '../src/shared/shop-rules.ts';
import { summarizeDiscounts } from '../src/worker/analytics/discounts.ts';

// A zone with a fixed offset (UTC+3, no DST) keeps the expected instants exact on every PC.
// Morocco (Africa/Casablanca) is checked separately with a round trip, because its offset depends on the
// tz data shipped with Node (Ramadan / winter time changes).
const TZ = 'Asia/Riyadh';
const utc = (iso: string) => Date.parse(iso) / 1000;
// Friday 2026-12-11 15:00 shop time
const FRIDAY = utc('2026-12-11T12:00:00Z');

const sale = (over: Partial<SaleRule> = {}): SaleRule => ({
  id: 1,
  name: 'Black Friday',
  kind: 'percent',
  value: 20,
  scope: 'all',
  targetIds: [],
  startsAt: null,
  endsAt: null,
  recurring: 'none',
  status: 'active',
  showBanner: true,
  showCountdown: true,
  bannerText: '',
  ...over,
});

const code = (over: Partial<CodeRule> = {}): CodeRule => ({
  id: 1,
  code: 'HANAE10',
  kind: 'percent',
  value: 10,
  minOrder: 0,
  maxUses: null,
  oncePerCustomer: true,
  startsAt: null,
  expiresAt: null,
  status: 'active',
  source: 'owner',
  ownerKey: null,
  ...over,
});

const check = (over: Partial<CodeCheck> = {}): CodeCheck => ({
  subtotal: 200,
  now: FRIDAY,
  uses: 0,
  usedByCustomer: false,
  customerKey: '612345678',
  customerHasOrders: false,
  currency: 'درهم',
  ...over,
});

const rules = (over: Partial<AnnouncementRules> = {}): AnnouncementRules => ({
  deliveryFee: 20,
  freeShippingEnabled: true,
  freeShippingOver: 300,
  cityFees: [],
  announcementEnabled: true,
  announcementMode: 'auto',
  announcement: 'توصيل في نفس اليوم داخل القنيطرة',
  currency: 'درهم',
  ...over,
});

// ---------------------------------------------------------------- numbers typed by the owner (the v2 bug)

test('settings numbers: 0, empty, Arabic-Indic digits and a currency word are accepted', () => {
  assert.equal(readWholeNumber(0), 0);
  assert.equal(readWholeNumber('0'), 0);
  assert.equal(readWholeNumber(''), 0);
  assert.equal(readWholeNumber(null), 0);
  assert.equal(readWholeNumber('٠'), 0);
  assert.equal(readWholeNumber('٣٠٠'), 300);
  assert.equal(readWholeNumber('۱۵'), 15);
  assert.equal(readWholeNumber(' 300 درهم '), 300);
  assert.equal(readWholeNumber('1 500'), 1500);
  assert.equal(readWholeNumber('-1'), null);
  assert.equal(readWholeNumber('0.5'), null);
  assert.equal(readWholeNumber(2.5), null);
  assert.equal(readWholeNumber('مجاني'), null);
});

// ---------------------------------------------------------------- delivery + the announcement bar

test('threshold 0 = free delivery for every order', () => {
  assert.equal(deliveryFee(10, rules({ freeShippingOver: 0 })), 0);
  assert.equal(deliveryFee(0, rules({ freeShippingOver: 0 })), 0);
});

test('threshold 300: below pays, at/above is free; offer off always pays', () => {
  assert.equal(deliveryFee(299, rules()), 20);
  assert.equal(deliveryFee(300, rules()), 0);
  assert.equal(deliveryFee(900, rules({ freeShippingEnabled: false })), 20);
  assert.equal(deliveryFee(10, rules({ freeShippingEnabled: false, freeShippingOver: 0 })), 20);
});

test('city fee overrides the flat fee (and free shipping still wins)', () => {
  const r = rules({ cityFees: [{ city: 'القنيطرة', fee: 10 }, { city: 'طنجة', fee: 35 }] });
  assert.equal(deliveryFee(100, r, 'القنيطرة'), 10);
  assert.equal(deliveryFee(100, r, 'طنجه'), 35); // ة/ه spelling
  assert.equal(deliveryFee(100, r, 'فاس'), 20);
  assert.equal(deliveryFee(300, r, 'طنجة'), 0);
});

test('announcement bar follows the settings live', () => {
  assert.equal(announcementText(rules()), 'توصيل في نفس اليوم داخل القنيطرة · التوصيل مجاني للطلبات فوق 300 درهم');
  assert.equal(announcementText(rules({ freeShippingOver: 0 })), 'توصيل في نفس اليوم داخل القنيطرة · التوصيل مجاني لجميع الطلبات');
  assert.equal(announcementText(rules({ announcement: '', freeShippingOver: 0 })), 'التوصيل مجاني لجميع الطلبات');
  assert.equal(announcementText(rules({ freeShippingEnabled: false })), 'توصيل في نفس اليوم داخل القنيطرة');
  assert.equal(announcementText(rules({ announcementMode: 'custom', announcement: 'عيد مبارك' })), 'عيد مبارك');
  assert.equal(announcementText(rules({ announcementMode: 'custom', announcement: '' })), '');
  assert.equal(announcementText(rules({ announcementEnabled: false })), '');
});

// ---------------------------------------------------------------- shop clock

test('shop time zone: local date-time <-> unix', () => {
  assert.equal(zonedToUnix('2026-11-27T00:00', TZ), utc('2026-11-26T21:00:00Z'));
  assert.equal(unixToLocalInput(utc('2026-11-26T21:00:00Z'), TZ), '2026-11-27T00:00');
  for (const local of ['2026-11-27T00:00', '2026-06-15T09:30', '2027-01-31T23:59']) {
    assert.equal(unixToLocalInput(zonedToUnix(local, 'Africa/Casablanca')!, 'Africa/Casablanca'), local);
  }
  assert.equal(zonedToUnix('2026-11-27T00:00', 'UTC'), utc('2026-11-27T00:00:00Z'));
  assert.equal(zonedToUnix('27/11/2026', TZ), null);
  assert.equal(zonedToUnix('2026-13-01T00:00', TZ), null);
});

// ---------------------------------------------------------------- timed sales

test('one-off sale: scheduled → running → expired (auto-stop), paused', () => {
  const s = sale({ startsAt: utc('2026-11-26T21:00:00Z'), endsAt: utc('2026-11-30T21:00:00Z') });
  assert.equal(saleWindow(s, utc('2026-11-26T20:59:00Z'), TZ).state, 'scheduled');
  const running = saleWindow(s, utc('2026-11-28T10:00:00Z'), TZ);
  assert.equal(running.state, 'running');
  assert.equal(running.endsAt, utc('2026-11-30T21:00:00Z'));
  assert.equal(saleWindow(s, utc('2026-11-30T21:00:00Z'), TZ).state, 'expired');
  assert.equal(saleWindow({ ...s, status: 'paused' }, utc('2026-11-28T10:00:00Z'), TZ).state, 'paused');
  // expired wins over paused (it never comes back by itself)
  assert.equal(saleWindow({ ...s, status: 'paused' }, utc('2026-12-05T10:00:00Z'), TZ).state, 'expired');
  // no dates = runs until paused, no countdown
  assert.deepEqual(saleWindow(sale(), FRIDAY, TZ), { state: 'running', endsAt: null, nextStart: null });
});

test('weekend sale Sat-Sun: waiting on Friday, running Saturday until Monday 00:00 shop time', () => {
  const s = sale({ recurring: 'sat_sun' });
  const fri = saleWindow(s, FRIDAY, TZ);
  assert.equal(fri.state, 'waiting');
  assert.equal(fri.nextStart, utc('2026-12-11T21:00:00Z')); // Saturday 00:00 shop time
  const sat = saleWindow(s, utc('2026-12-12T09:00:00Z'), TZ);
  assert.equal(sat.state, 'running');
  assert.equal(sat.endsAt, utc('2026-12-13T21:00:00Z')); // Monday 00:00 shop time
  const sunLate = saleWindow(s, utc('2026-12-13T20:59:00Z'), TZ); // Sunday 23:59 shop time
  assert.equal(sunLate.state, 'running');
  assert.equal(saleWindow(s, utc('2026-12-13T21:00:00Z'), TZ).state, 'waiting'); // Monday 00:00
  // Saturday 00:30 shop time is still Friday 21:30 UTC: the shop clock decides, not UTC.
  assert.equal(saleWindow(s, utc('2026-12-11T21:30:00Z'), TZ).state, 'running');
});

test('weekend sale Fri-Sun runs on Friday; bounded by its end date; paused stays off', () => {
  assert.equal(saleWindow(sale({ recurring: 'fri_sun' }), FRIDAY, TZ).state, 'running');
  const bounded = sale({ recurring: 'sat_sun', endsAt: utc('2026-12-12T12:00:00Z') });
  assert.equal(saleWindow(bounded, utc('2026-12-12T09:00:00Z'), TZ).endsAt, utc('2026-12-12T12:00:00Z'));
  // ends before the next weekend: nothing left → expired
  assert.equal(saleWindow(sale({ recurring: 'sat_sun', endsAt: utc('2026-12-16T12:00:00Z') }), utc('2026-12-14T09:00:00Z'), TZ).state, 'expired');
  assert.equal(saleWindow(sale({ recurring: 'sat_sun', status: 'paused' }), utc('2026-12-12T09:00:00Z'), TZ).state, 'paused');
  // starts later: scheduled until its first weekend
  const later = saleWindow(sale({ recurring: 'sat_sun', startsAt: utc('2026-12-20T00:00:00Z') }), FRIDAY, TZ);
  assert.equal(later.state, 'scheduled');
  assert.equal(later.nextStart, utc('2026-12-20T00:00:00Z'));
});

test('sale prices: percent rounds, fixed is capped, best sale wins, scope', () => {
  assert.equal(unitDiscount(75, 'percent', 10), 8); // 7.5 → 8
  assert.equal(unitDiscount(90, 'percent', 20), 18);
  assert.equal(unitDiscount(30, 'fixed', 50), 30);
  const product = { id: 3, categoryId: 1, price: 140 };
  const best = bestSale(product, [sale({ id: 1, value: 10 }), sale({ id: 2, kind: 'fixed', value: 30 }), sale({ id: 3, value: 50, scope: 'categories', targetIds: [2] })]);
  assert.equal(best?.rule.id, 2);
  assert.equal(best?.off, 30);
  assert.equal(bestSale(product, [sale({ scope: 'products', targetIds: [4] })]), null);
  assert.equal(bestSale(product, [sale({ scope: 'categories', targetIds: [1] })])?.off, 28);
});

// ---------------------------------------------------------------- codes

test('code limits: expiry, max uses, paused, scheduled, once per customer, min order', () => {
  assert.deepEqual(checkCode(code(), check()), { ok: true, discount: 20 });
  assert.equal(checkCode(code({ expiresAt: FRIDAY - 1 }), check()).ok, false);
  assert.equal(codeState(code({ expiresAt: FRIDAY }), FRIDAY, 0), 'expired');
  assert.equal(codeState(code({ maxUses: 3 }), FRIDAY, 3), 'used_up');
  assert.equal(codeState(code({ maxUses: 3 }), FRIDAY, 2), 'active');
  assert.equal(codeState(code({ maxUses: 0 }), FRIDAY, 999), 'active'); // 0 = unlimited
  assert.match((checkCode(code({ maxUses: 3 }), check({ uses: 3 })) as { error: string }).error, /المسموح/);
  assert.match((checkCode(code({ status: 'paused' }), check()) as { error: string }).error, /متوقف/);
  assert.match((checkCode(code({ startsAt: FRIDAY + 60 }), check()) as { error: string }).error, /ما بداش/);
  assert.match((checkCode(code(), check({ usedByCustomer: true })) as { error: string }).error, /سبق/);
  assert.equal(checkCode(code({ oncePerCustomer: false }), check({ usedByCustomer: true })).ok, true);
  assert.match((checkCode(code({ minOrder: 250 }), check({ subtotal: 249 })) as { error: string }).error, /250 درهم/);
  assert.equal(checkCode(code({ minOrder: 250 }), check({ subtotal: 250 })).ok, true);
});

test('code amounts: percent floors, fixed never above the subtotal', () => {
  assert.deepEqual(checkCode(code({ value: 15 }), check({ subtotal: 199 })), { ok: true, discount: 29 });
  assert.deepEqual(checkCode(code({ kind: 'fixed', value: 50 }), check({ subtotal: 30 })), { ok: true, discount: 30 });
});

test('referral and reward codes', () => {
  const ref = code({ code: 'R7KQ2MX', source: 'referral', ownerKey: '612345678' });
  assert.match((checkCode(ref, check({ customerKey: '612345678' })) as { error: string }).error, /ديالك/);
  assert.match((checkCode(ref, check({ customerKey: '698765432', customerHasOrders: true })) as { error: string }).error, /الجداد/);
  assert.equal(checkCode(ref, check({ customerKey: '698765432' })).ok, true);
  const reward = code({ code: 'GABC234', source: 'reward', ownerKey: '612345678', kind: 'fixed', value: 20, maxUses: 1 });
  assert.match((checkCode(reward, check({ customerKey: '698765432' })) as { error: string }).error, /بمولاه/);
  assert.deepEqual(checkCode(reward, check({ customerKey: '612345678', customerHasOrders: true })), { ok: true, discount: 20 });
  assert.equal(checkCode(reward, check({ customerKey: '612345678', uses: 1 })).ok, false);
});

test('codes and phones are normalised', () => {
  assert.equal(normalizeCode(' hanae 10 '), 'HANAE10');
  assert.equal(normalizeCode('hanae١٠'), 'HANAE10');
  assert.equal(phoneKey('+212612345678'), '612345678');
  assert.equal(phoneKey('06 12 34 56 78'), '612345678');
  assert.equal(phoneKey('+966501234567'), '501234567');
});

// ---------------------------------------------------------------- server-side totals

const catalog = [
  { id: 1, name: 'شباكية', categoryId: 1, price: 90 },
  { id: 2, name: 'غريبة', categoryId: 1, price: 75 },
  { id: 5, name: 'صابلي', categoryId: 2, price: 70 },
];

test('cart total = sale prices - code + delivery, computed from database rows only', () => {
  const q = quoteCart({
    products: catalog,
    wanted: new Map([
      [1, 2],
      [5, 1],
    ]),
    running: [sale({ id: 7, name: 'تخفيض الويكاند', value: 10, scope: 'categories', targetIds: [1] })],
    code: { rule: code(), facts: { now: FRIDAY, uses: 0, usedByCustomer: false, customerKey: '612345678', customerHasOrders: false, currency: 'درهم' } },
    delivery: rules(),
    city: '',
  });
  assert.equal(q.baseSubtotal, 250);
  assert.equal(q.subtotal, 81 * 2 + 70); // 232
  assert.equal(q.promoDiscount, 18);
  assert.deepEqual(q.promo, { id: 7, name: 'تخفيض الويكاند' });
  assert.equal(q.codeDiscount, 23); // floor(232 × 10%)
  assert.equal(q.deliveryFee, 20); // 232 < 300
  assert.equal(q.total, 232 - 23 + 20);
  assert.deepEqual(
    q.lines.map((l) => [l.productId, l.basePrice, l.price, l.promoId]),
    [
      [1, 90, 81, 7],
      [5, 70, 70, null],
    ],
  );
});

test('threshold 0 in the cart: free delivery even for a tiny order; a bad code gives no discount', () => {
  const q = quoteCart({
    products: catalog,
    wanted: new Map([[2, 1]]),
    running: [],
    code: { error: 'هاد الكود ماكاينش. تأكد من الحروف والأرقام.' },
    delivery: rules({ freeShippingOver: 0 }),
    city: 'فاس',
  });
  assert.equal(q.deliveryFee, 0);
  assert.equal(q.codeDiscount, 0);
  assert.match(q.codeError!, /ماكاينش/);
  assert.equal(q.total, 75);
});

test('discount stats: totals and usage per code / sale', () => {
  const d = summarizeDiscounts([
    { promoName: 'Black Friday', promoDiscount: 30, code: 'HANAE10', codeDiscount: 15, total: 155 },
    { promoName: '', promoDiscount: 0, code: 'HANAE10', codeDiscount: 10, total: 110 },
    { promoName: 'Black Friday', promoDiscount: 20, code: '', codeDiscount: 0, total: 100 },
  ]);
  assert.equal(d.total, 75);
  assert.equal(d.promo, 50);
  assert.equal(d.code, 25);
  assert.equal(d.orders, 3);
  assert.deepEqual(d.byCode, [{ code: 'HANAE10', uses: 2, discount: 25, revenue: 265 }]);
  assert.deepEqual(d.byPromo, [{ name: 'Black Friday', orders: 2, discount: 50, revenue: 255 }]);
});
