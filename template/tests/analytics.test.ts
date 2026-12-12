import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAnalytics, customerKey, fallbackSummary, periodRange, type AItem, type AOrder, type AProduct } from '../src/worker/analytics/compute.ts';
import { inferCity, canonicalCity } from '../src/worker/analytics/cities.ts';

const DAY = 86400;
// Friday 2026-12-11 12:00 UTC; Morocco = UTC+1 -> browser offset -60.
const NOW = Date.UTC(2026, 11, 11, 12, 0, 0) / 1000;
const TZ = -60;

const products: AProduct[] = [
  { id: 1, name: 'شباكية', price: 90, available: true, createdAt: NOW - 90 * DAY },
  { id: 2, name: 'غريبة', price: 75, available: true, createdAt: NOW - 90 * DAY },
  { id: 3, name: 'بريوات', price: 95, available: false, createdAt: NOW - 90 * DAY },
  { id: 4, name: 'فقاص', price: 50, available: true, createdAt: NOW - 90 * DAY },
];

let nextId = 1;
const orders: AOrder[] = [];
const items: AItem[] = [];
function order(daysAgo: number, who: [string, string], city: string, address: string, lines: [number, number][], status = 'delivered') {
  const id = nextId++;
  const total = lines.reduce((s, [pid, q]) => s + products.find((p) => p.id === pid)!.price * q, 0) + 20;
  orders.push({ id, status, name: who[0], phone: who[1], city, address, total, createdAt: NOW - daysAgo * DAY });
  for (const [pid, qty] of lines) items.push({ orderId: id, productId: pid, name: products.find((p) => p.id === pid)!.name, price: products.find((p) => p.id === pid)!.price, qty });
}

const fatima: [string, string] = ['فاطمة', '+212612345678'];
const youssef: [string, string] = ['يوسف', '0698765432'];
const amine: [string, string] = ['أمين', '+212700000001'];
order(0, fatima, 'القنيطرة', 'القنيطرة، حي الساكنية', [[1, 2]]);
order(1, youssef, 'الرباط', 'الرباط، أكدال', [[1, 3], [2, 1]]);
order(2, fatima, 'القنيطرة', 'القنيطرة', [[1, 1]]);
order(3, amine, '', 'Rue 5, Maarif, Casablanca', [[1, 2]]); // old order without city -> inferred
order(9, youssef, 'الرباط', 'الرباط', [[2, 1]]);
order(10, amine, '', 'سلا تابريكت', [[3, 2]]);
order(1, ['ملغي', '0611111111'], 'فاس', 'فاس', [[2, 5]], 'cancelled');

const run = (period: 'today' | '7d' | '30d' | 'all') =>
  computeAnalytics({ orders, items, products, period, now: NOW, tzOffset: TZ, currency: 'درهم', inferCity });

test('same customer whatever the phone format', () => {
  assert.equal(customerKey('+212698765432', 'x'), customerKey('0698765432', 'y'));
  assert.equal(customerKey('', 'Sara '), 'n:sara');
});

test('period ranges follow the owner local midnight', () => {
  const r = periodRange('7d', NOW, TZ, null);
  assert.equal(r.days, 7);
  // Local midnight in UTC+1 = 23:00 UTC the day before.
  assert.equal(new Date(r.from * 1000).toISOString(), '2026-12-04T23:00:00.000Z');
});

test('headline: revenue, orders, customers, basket, repeat rate (cancelled excluded)', () => {
  const a = run('7d');
  assert.equal(a.headline.orders, 4);
  assert.equal(a.headline.cancelled, 1);
  assert.equal(a.headline.revenue, 200 + 365 + 110 + 200);
  assert.equal(a.headline.customers, 3);
  assert.equal(a.headline.avgBasket, Math.round(875 / 4));
  // fatima 2 orders in period, youssef has an older order, amine has an older order -> all three are repeat customers.
  assert.equal(a.headline.repeatCustomers, 3);
  assert.equal(a.headline.repeatRate, 1);
  assert.ok(a.previous && a.previous.orders === 2);
});

test('cities: stored first, inferred from the address for old orders', () => {
  const a = run('all');
  const byCity = Object.fromEntries(a.cities.map((c) => [c.city, c]));
  assert.equal(byCity['القنيطرة'].orders, 2);
  assert.equal(byCity['الدار البيضاء'].inferred, 1);
  assert.equal(byCity['سلا'].orders, 1);
  assert.ok(!byCity['فاس'], 'cancelled orders do not count');
});

test('products: best sellers, slow movers, never sold', () => {
  const a = run('7d');
  assert.equal(a.products.bestByQty[0].name, 'شباكية');
  assert.equal(a.products.bestByQty[0].qty, 8);
  assert.deepEqual(a.products.slow.map((p) => p.name), ['فقاص']);
  assert.deepEqual(a.products.neverSold.map((p) => p.name), ['فقاص']);
});

test('series: one bar per day for 7d, by hour for today', () => {
  assert.equal(run('7d').series.length, 7);
  assert.equal(run('today').series.length, 24);
  assert.equal(run('7d').series.reduce((s, x) => s + x.orders, 0), 4);
});

test('restock + Darija advice', () => {
  const a = run('30d');
  const chebakia = a.restock.find((r) => r.name === 'شباكية')!;
  assert.equal(chebakia.last7, 8);
  assert.ok(chebakia.nextWeek >= 4);
  const kinds = a.advice.map((x) => x.kind);
  assert.ok(kinds.includes('fast'), 'chebakia is selling fast');
  assert.ok(kinds.includes('top'));
  assert.ok(kinds.includes('soldout'), 'بريوات is switched off but was ordered');
  assert.match(a.advice.find((x) => x.kind === 'fast')!.text, /كيتباع بزربة/);
});

test('customers table: totals per person in the period', () => {
  const a = run('all');
  const f = a.customers.find((c) => c.name === 'فاطمة')!;
  assert.equal(f.orders, 2);
  assert.equal(f.spent, 200 + 110);
  assert.equal(f.city, 'القنيطرة');
});

test('fallback summary (no AI) is plain Darija with the real numbers', () => {
  const text = fallbackSummary(run('7d'));
  assert.match(text, /هاد 7 أيام درتي 875 درهم ف4 طلب/);
  const empty = computeAnalytics({ orders: [], items: [], products, period: 'today', now: NOW, tzOffset: TZ, currency: 'درهم', inferCity });
  assert.match(fallbackSummary(empty), /باقي ما كاين حتى طلب/);
  assert.equal(empty.advice[0].kind, 'empty');
});

test('inferCity / canonicalCity', () => {
  assert.equal(inferCity('القنيطرة، حي الساكنية، زنقة 5'), 'القنيطرة');
  assert.equal(inferCity('ساكن فالقنيطرة قرب المحطة'), 'القنيطرة');
  assert.equal(inferCity('Appt 3, Bd Zerktouni, Casa'), 'الدار البيضاء');
  assert.equal(inferCity('Kénitra centre'), 'القنيطرة');
  assert.equal(inferCity('حي السلام زنقة 4 رقم 9'), '');
  assert.equal(inferCity('الرياض، حي النرجس'), 'الرياض'); // checkout format, any country
  assert.equal(canonicalCity('kenitra'), 'القنيطرة');
  assert.equal(canonicalCity('أصيلة'), 'أصيلة');
});
