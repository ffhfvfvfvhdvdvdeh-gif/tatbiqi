import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMenuText, extractPrice, normalizeDigits, cleanProducts } from '../src/worker/combo/menuParser.ts';

test('prices in DH, MAD, درهم, Arabic digits and comma decimals', () => {
  assert.deepEqual(extractPrice('Ghriba 75 DH'), { price: 75, rest: 'Ghriba' });
  assert.equal(extractPrice('بريوات 95,00 MAD')!.price, 95);
  assert.equal(extractPrice('شباكية 90 درهم')!.price, 90);
  assert.equal(extractPrice('درهم 60 مقروط')!.price, 60);
  assert.equal(extractPrice(normalizeDigits('غريبة ٧٥ درهم'))!.price, 75);
  assert.equal(extractPrice('Fekkas ........ 50')!.price, 50);
  assert.equal(extractPrice('Fekkas aux amandes (500 g)'), null);
});

test('pasted bilingual menu with headers', () => {
  const text = `حلويات دار الهناء
La carte · المنيو
حلويات تقليدية
مقروط بالتمر  60 درهم
Makrout aux dattes (500 g)
كعب الغزال  120 DH
Cornes de gazelle (500 g)
مشروبات
أتاي بالنعناع ..... 15 DH
Commande : 06 12 34 56 78 · Livraison Kénitra 20 DH`;
  const products = parseMenuText(text);
  assert.deepEqual(products.map((p) => [p.name, p.price, p.category]), [
    ['مقروط بالتمر', 60, 'حلويات تقليدية'],
    ['كعب الغزال', 120, 'حلويات تقليدية'],
    ['أتاي بالنعناع', 15, 'مشروبات'],
  ]);
  assert.equal(products[0].description, 'Makrout aux dattes (500 g)');
});

test('OCR style: name line, then price alone on the next line', () => {
  const text = `## Boissons
Thé à la menthe
15 DH
Jus d'orange frais
20 DH`;
  const products = parseMenuText(text);
  assert.deepEqual(products.map((p) => [p.name, p.price, p.category]), [
    ['Thé à la menthe', 15, 'Boissons'],
    ["Jus d'orange frais", 20, 'Boissons'],
  ]);
});

test('delivery fee and phone lines are never products', () => {
  const products = parseMenuText('Tarte au citron 35 DH\nLivraison 20 DH\nTél 0612345678');
  assert.deepEqual(products.map((p) => p.name), ['Tarte au citron']);
});

test('cleanProducts drops invalid rows and duplicates', () => {
  const out = cleanProducts([
    { name: 'Millefeuille', price: '18 DH', category: 'Gâteaux' },
    { name: 'Millefeuille', price: 18 },
    { name: 'X', price: 10 },
    { name: 'Sans prix' },
    { name: 'كيكة', price: '١٨٠' },
  ]);
  assert.deepEqual(out.map((p) => [p.name, p.price]), [['Millefeuille', 18], ['كيكة', 180]]);
  assert.equal(out[1].category, 'منتجات مستوردة');
});

test('real Docling+Tesseract output of tools/samples/menu_sample.png (rows rebuilt by import_menu.py)', async () => {
  const { readFileSync } = await import('node:fs');
  const text = readFileSync(new URL('./fixtures/menu_sample.ocr.txt', import.meta.url), 'utf8');
  const products = parseMenuText(text);
  assert.equal(products.length, 9);
  const priced = Object.fromEntries(products.filter((p) => !p.review).map((p) => [p.name, p.price]));
  assert.equal(priced['كعب الغزال'], 120);
  assert.equal(priced['بريوات باللوز والعسل'], 95);
  assert.equal(priced['عصير البرتقال'], 20);
  // OCR dropped digits next to «درهم»: these rows must be flagged, never imported with a guessed price.
  assert.equal(products.filter((p) => p.review).length, 2);
  assert.ok(products.every((p) => p.review || p.price > 0));
});
