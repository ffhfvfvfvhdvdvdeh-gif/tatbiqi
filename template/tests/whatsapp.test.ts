import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerMessage, localPhone, orderNumber, ownerMessage, waDigits, waLink } from '../src/worker/whatsapp.ts';

const order = {
  id: 7,
  name: 'سارة',
  phone: '+212612345678',
  city: 'القنيطرة',
  address: 'القنيطرة، حي الساكنية، زنقة 12',
  notes: 'عيط قبل',
  payment: 'cod' as const,
  subtotal: 240,
  deliveryFee: 20,
  total: 260,
  status: 'new',
};
const items = [{ name: 'تيشرت', price: 120, qty: 2, size: 'M', color: 'أسود' }];

test('waDigits: Moroccan local, +212, 00212 and Arabic-Indic digits', () => {
  assert.equal(waDigits('0612345678'), '212612345678');
  assert.equal(waDigits('+212 6 12 34 56 78'), '212612345678');
  assert.equal(waDigits('00212612345678'), '212612345678');
  assert.equal(waDigits('٠٦١٢٣٤٥٦٧٨'), '212612345678');
  assert.equal(waDigits('123'), '');
  assert.equal(waDigits(undefined), '');
});

test('orderNumber: off when the var is empty', () => {
  assert.equal(orderNumber({ WHATSAPP_ORDER_NUMBER: '' } as never), '');
  assert.equal(orderNumber({ WHATSAPP_ORDER_NUMBER: '+212730504962' } as never), '212730504962');
});

test('ownerMessage: every field, one per line, city not repeated in the address', () => {
  const text = ownerMessage(order, items, { shopName: 'متجري', currency: 'درهم', origin: 'https://x.workers.dev' });
  for (const part of ['*طلب رقم #7*', 'الاسم: سارة', 'الهاتف: 0612345678', 'المدينة: القنيطرة', 'العنوان: حي الساكنية، زنقة 12',
    'المقاس: M | اللون: أسود | الكمية: 2', 'الثمن: 240 درهم', 'التوصيل: 20 درهم', '*المجموع: 260 درهم*', 'عند الاستلام (COD)', 'ملاحظة: عيط قبل',
    'https://x.workers.dev/admin/orders/7']) {
    assert.ok(text.includes(part), part);
  }
});

test('waLink round-trips Arabic text and line breaks', () => {
  const text = ownerMessage(order, items, { shopName: 'متجري', currency: 'درهم', origin: 'https://x' });
  const url = new URL(waLink('212730504962', text));
  assert.equal(url.host, 'wa.me');
  assert.equal(url.pathname, '/212730504962');
  assert.equal(url.searchParams.get('text'), text);
  assert.ok(url.searchParams.get('text')!.includes('\n'));
});

test('customerMessage follows the status', () => {
  const opts = { shopName: 'متجري', currency: 'درهم' };
  assert.match(customerMessage(order, items, opts), /واش نأكدو/);
  assert.match(customerMessage({ ...order, status: 'confirmed' }, items, opts), /تأكد/);
  assert.match(customerMessage({ ...order, status: 'cancelled' }, items, opts), /تلغى/);
  assert.match(customerMessage(order, items, opts), /تيشرت \(M، أسود\) × 2/);
  assert.equal(localPhone('+212612345678'), '0612345678');
});
