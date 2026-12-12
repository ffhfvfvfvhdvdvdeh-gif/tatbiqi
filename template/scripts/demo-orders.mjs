// npm run demo:orders         -> adds ~60 realistic fake orders to the LOCAL database (for trying /admin/stats)
// npm run demo:orders:clear   -> removes them again (only the fake ones: their token starts with "demo_")
// Local only (--local). Never touches the live shop. Uses the products already in the local database.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const clear = process.argv.includes('--clear');
const COUNT = Number(process.argv.find((a) => /^--count=\d+$/.test(a))?.split('=')[1] ?? 60);

function wrangler(args) {
  return execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
}

// SQL always goes through a file with a short relative path (no spaces, no quotes on the command line), so the
// same command works in PowerShell, cmd.exe, macOS and Linux.
const TMP = '.wrangler/demo-orders.tmp.sql';

function runFile(sql, json = false) {
  mkdirSync('.wrangler', { recursive: true });
  writeFileSync(TMP, sql);
  try {
    return wrangler([...(json ? ['--json'] : []), `--file=${TMP}`]);
  } finally {
    rmSync(TMP, { force: true });
  }
}

function query(sql) {
  const out = runFile(sql, true);
  const parsed = JSON.parse(out.slice(out.indexOf('[')));
  return parsed[parsed.length - 1]?.results ?? [];
}

const CLEAR_SQL = `DELETE FROM code_redemptions WHERE order_id IN (SELECT id FROM orders WHERE token LIKE 'demo\\_%' ESCAPE '\\');
DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE token LIKE 'demo\\_%' ESCAPE '\\');
DELETE FROM orders WHERE token LIKE 'demo\\_%' ESCAPE '\\';`;

if (clear) {
  runFile(CLEAR_SQL);
  const [{ n }] = query('SELECT count(*) AS n FROM orders');
  console.log(`Demo orders removed. Orders left in the local database: ${n}`);
  process.exit(0);
}

let products;
let settings;
let demoCode;
try {
  products = query('SELECT id, name, price FROM products WHERE available = 1 ORDER BY sort, id');
  [settings] = query('SELECT currency, delivery_fee AS deliveryFee, free_shipping_over AS freeOver, free_shipping_enabled AS freeOn FROM settings WHERE id = 1');
  // v3 promotions: a few demo orders used the first owner code, so the stats page shows code usage.
  [demoCode] = query("SELECT id, code, kind, value, min_order AS minOrder FROM promo_codes WHERE source = 'owner' ORDER BY id LIMIT 1");
} catch {
  console.error('Could not read the local database. Run `npm run setup` first.');
  process.exit(1);
}
if (!products.length || !settings) {
  console.error('No products in the local database. Run `npm run setup` first.');
  process.exit(1);
}

// Deterministic random numbers: the same demo every time (handy for screenshots).
let seed = 20261211;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const weighted = (pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of pairs) if ((r -= w) <= 0) return value;
  return pairs[pairs.length - 1][0];
};

const moroccan = /درهم|dh|mad|د\.م/i.test(settings.currency);
const FIRST = moroccan
  ? ['فاطمة', 'خديجة', 'مريم', 'سلمى', 'نادية', 'حنان', 'سناء', 'إيمان', 'هاجر', 'كوثر', 'يوسف', 'محمد', 'أمين', 'ياسين', 'حمزة', 'عمر', 'أيوب', 'رشيد', 'سعيد', 'كريم']
  : ['نورة', 'سارة', 'ريم', 'هند', 'لمى', 'عبدالله', 'محمد', 'فهد', 'خالد', 'سلطان'];
const LAST = moroccan
  ? ['العلوي', 'بناني', 'التازي', 'الإدريسي', 'برادة', 'الفاسي', 'الشرقاوي', 'أمزيان', 'الوزاني', 'بوزيد', 'الحسني', 'الزياني']
  : ['العتيبي', 'القحطاني', 'الشمري', 'الدوسري', 'الحربي', 'الغامدي'];
const CITIES = moroccan
  ? [['القنيطرة', 30], ['الرباط', 14], ['سلا', 11], ['الدار البيضاء', 12], ['تمارة', 6], ['سيدي سليمان', 4], ['سيدي قاسم', 3], ['فاس', 5], ['مكناس', 4], ['طنجة', 4], ['مراكش', 3], ['المهدية', 3]]
  : [['الرياض', 30], ['جدة', 18], ['الدمام', 10], ['مكة المكرمة', 8], ['المدينة المنورة', 6], ['الخبر', 5]];
const DISTRICTS = moroccan ? ['الساكنية', 'المغرب العربي', 'أولاد أوجيه', 'الخبازات', 'بئر الرامي', 'حي السلام', 'المعمورة', 'الوفاء', 'النخيل'] : ['النرجس', 'الملقا', 'الياسمين', 'الروضة'];
const phone = () => (moroccan ? `+212${pick(['6', '7'])}${String(Math.floor(rand() * 1e8)).padStart(8, '0')}` : `+9665${String(Math.floor(rand() * 1e8)).padStart(8, '0')}`);

// About 38 customers for 60 orders: a third of them come back.
const people = Array.from({ length: Math.max(8, Math.round(COUNT * 0.63)) }, () => {
  const city = weighted(CITIES);
  return { name: `${pick(FIRST)} ${pick(LAST)}`, phone: phone(), city, district: pick(DISTRICTS) };
});
const loyal = people.slice(0, Math.max(3, Math.round(people.length * 0.3)));

// Products: the first one sells more and more lately ("selling fast"), the last two never sell (slow movers).
const sellable = products.length > 3 ? products.slice(0, -2) : products;
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const esc = (s) => `'${String(s).replace(/'/g, "''")}'`;
const token = () => `demo_${Math.floor(rand() * 1e12).toString(36)}${Math.floor(rand() * 1e12).toString(36)}`;

const rows = [];
for (let i = 0; i < COUNT; i++) {
  // More orders in recent weeks; spread over 45 days.
  const daysAgo = Math.floor(Math.pow(rand(), 1.6) * 45);
  const dayStart = now - daysAgo * DAY;
  const date = new Date(dayStart * 1000);
  // Busier on Friday/Saturday, evenings after 17:00 (UTC+1 shops: subtract 1h).
  const weekday = date.getUTCDay();
  if ((weekday === 2 || weekday === 3) && rand() < 0.45) {
    i--;
    continue;
  }
  const hour = weighted([[10, 2], [11, 3], [12, 3], [13, 2], [15, 2], [17, 4], [18, 6], [19, 7], [20, 6], [21, 4], [22, 2]]);
  const createdAt = Math.min(now - 60, Math.floor(dayStart / DAY) * DAY + (hour - 1) * 3600 + Math.floor(rand() * 3600));
  const person = rand() < 0.42 ? pick(loyal) : pick(people);

  const lineCount = weighted([[1, 5], [2, 4], [3, 2]]);
  const lines = new Map();
  for (let l = 0; l < lineCount; l++) {
    const boost = daysAgo < 7 ? 5 : daysAgo < 14 ? 2 : 1;
    const product = weighted(sellable.map((p, idx) => [p, idx === 0 ? 3 * boost : idx === 1 ? 3 : 1.5]));
    lines.set(product.id, { product, qty: (lines.get(product.id)?.qty ?? 0) + weighted([[1, 6], [2, 3], [3, 1]]) });
  }
  const subtotal = [...lines.values()].reduce((s, l) => s + l.product.price * l.qty, 0);
  const deliveryFee = settings.freeOn && subtotal >= settings.freeOver ? 0 : settings.deliveryFee;
  // Weekend orders of the last 3 weeks: some had the weekend sale (10%, already inside the prices).
  const promoDiscount = (weekday === 6 || weekday === 0) && daysAgo < 21 && rand() < 0.5 ? Math.round(subtotal / 9) : 0;
  const codeUse = demoCode && daysAgo < 30 && subtotal >= demoCode.minOrder && rand() < 0.22;
  const codeDiscount = codeUse ? (demoCode.kind === 'percent' ? Math.floor((subtotal * demoCode.value) / 100) : Math.min(demoCode.value, subtotal)) : 0;
  const status = daysAgo === 0 ? weighted([['new', 3], ['confirmed', 1]]) : daysAgo < 3 ? weighted([['confirmed', 2], ['shipping', 2], ['delivered', 2]]) : weighted([['delivered', 12], ['cancelled', 1]]);
  // Older orders: no stored city (before the field existed), the stats page infers it from the address.
  const storedCity = daysAgo > 38 ? '' : person.city;
  const address = `${person.city}، حي ${person.district}، ${moroccan ? 'زنقة' : 'شارع'} ${1 + Math.floor(rand() * 40)} رقم ${1 + Math.floor(rand() * 90)}`;
  rows.push({ createdAt, person, lines: [...lines.values()], subtotal, deliveryFee, status, storedCity, address, promoDiscount, codeDiscount });
}
rows.sort((a, b) => a.createdAt - b.createdAt);

let sql = `${CLEAR_SQL}\n`;
for (const r of rows) {
  const t = token();
  const promoName = r.promoDiscount ? 'تخفيض الويكاند' : '';
  const code = r.codeDiscount ? demoCode.code : '';
  sql += `INSERT INTO orders (token, status, source, name, phone, address, city, notes, payment, subtotal, delivery_fee, total, promo_name, promo_discount, code, code_id, code_discount, created_at, updated_at) VALUES (${esc(t)}, ${esc(r.status)}, ${esc(rand() < 0.3 ? 'telegram' : 'web')}, ${esc(r.person.name)}, ${esc(r.person.phone)}, ${esc(r.address)}, ${esc(r.storedCity)}, '', 'cod', ${r.subtotal}, ${r.deliveryFee}, ${r.subtotal - r.codeDiscount + r.deliveryFee}, ${esc(promoName)}, ${r.promoDiscount}, ${esc(code)}, ${r.codeDiscount ? demoCode.id : 'NULL'}, ${r.codeDiscount}, ${r.createdAt}, ${r.createdAt});\n`;
  if (r.codeDiscount) {
    sql += `INSERT INTO code_redemptions (code_id, order_id, customer_key, discount, created_at) SELECT ${demoCode.id}, id, ${esc(r.person.phone.slice(-9))}, ${r.codeDiscount}, ${r.createdAt} FROM orders WHERE token = ${esc(t)};\n`;
  }
  for (const l of r.lines) {
    sql += `INSERT INTO order_items (order_id, product_id, name, price, qty) SELECT id, ${l.product.id}, ${esc(l.product.name)}, ${l.product.price}, ${l.qty} FROM orders WHERE token = ${esc(t)};\n`;
  }
}
runFile(sql);
const [{ n }] = query("SELECT count(*) AS n FROM orders WHERE token LIKE 'demo\\_%' ESCAPE '\\'");
console.log(`Added ${n} demo orders (${people.length} customers) to the LOCAL database.`);
console.log('Open http://localhost:5174/admin/stats (npm run dev). Remove them with: npm run demo:orders:clear');
