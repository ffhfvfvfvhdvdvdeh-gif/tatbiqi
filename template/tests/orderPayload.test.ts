import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderPayload, toInternationalMa, currencyCode, SHEET_COLUMNS } from '../src/worker/combo/orderPayload.ts';

test('order payload is flat, in MAD, dated in Morocco time', () => {
  const payload = buildOrderPayload(
    'order.created',
    { id: 7, status: 'new', source: 'web', name: 'سلمى', phone: '0612345678', address: 'القنيطرة، حي الخبازات، زنقة 5',
      notes: '', payment: 'cod', subtotal: 165, deliveryFee: 20, total: 185, createdAt: Date.UTC(2026, 11, 11, 13, 5) / 1000 },
    [{ name: 'شباكية', qty: 1, price: 90 }, { name: 'غريبة', qty: 1, price: 75 }],
    { shopName: 'حلويات دار الهناء', origin: 'https://x.workers.dev', currency: 'درهم', timeZone: 'Africa/Casablanca' },
  );
  assert.equal(payload.order_id, 7);
  assert.equal(payload.total, 185);
  assert.equal(payload.currency, 'MAD');
  assert.equal(payload.phone, '+212612345678');
  assert.equal(payload.city, 'القنيطرة');
  assert.equal(payload.payment, 'cash_on_delivery');
  assert.equal(payload.items_text, 'شباكية x1 = 90 MAD | غريبة x1 = 75 MAD');
  assert.equal(payload.date_iso, '2026-12-11T13:05:00Z');
  assert.match(payload.date, /^2026-12-11 1[34]:05$/); // Morocco is UTC+1 (UTC+0 during Ramadan)
  for (const col of SHEET_COLUMNS) assert.ok(col in payload, col);
});

test('phone normalisation', () => {
  assert.equal(toInternationalMa('07 12 34 56 78'), '+212712345678');
  assert.equal(toInternationalMa('+212612345678'), '+212612345678');
});

test('currency codes', () => {
  assert.equal(currencyCode('درهم'), 'MAD');
  assert.equal(currencyCode('ر.س'), 'SAR');
  assert.equal(currencyCode('د.إ'), 'AED');
});
