// Free combo 5: in-shop TV menu board at /tv (for screenRIG or any TV browser / signage player).
// Landscape 1920x1080, scaled to any screen. Light, one accent colour (the shop colour), one Arabic font,
// no emoji, no gradients. Rotates through the categories and re-reads the live products every 5 minutes.
// Query options: ?rotate=12 (seconds per page) &refresh=300 (seconds) &cats=1,3 (category ids)
//                &layout=auto|cards|list &soldout=1 (show sold-out items, marked)
import { Hono } from 'hono';
import { asc, desc, eq } from 'drizzle-orm';
import { categories, products, settings } from '../db/schema';
import type { AppEnv } from '../env';

export const tv = new Hono<AppEnv>();

async function tvData(c: { get: (k: 'db') => AppEnv['Variables']['db'] }, origin: string) {
  const db = c.get('db');
  const [[s], cats, items] = await Promise.all([
    db.select().from(settings).where(eq(settings.id, 1)),
    db.select({ id: categories.id, name: categories.name }).from(categories).orderBy(asc(categories.sort), asc(categories.id)),
    db
      .select({
        id: products.id,
        categoryId: products.categoryId,
        name: products.name,
        description: products.description,
        price: products.price,
        oldPrice: products.oldPrice,
        images: products.images,
        available: products.available,
      })
      .from(products)
      .orderBy(asc(products.sort), desc(products.id)),
  ]);
  return {
    store: {
      name: s?.name ?? '',
      tagline: s?.tagline ?? '',
      logo: s?.logoKey ?? null,
      color: /^#[0-9a-fA-F]{6}$/.test(s?.color ?? '') ? s!.color : '#1a73c9',
      currency: s?.currency ?? 'درهم',
      announcement: s?.announcement ?? '',
      host: new URL(origin).host,
    },
    categories: cats,
    products: items.map((p) => ({ ...p, image: p.images[0] ?? null, images: undefined })),
    at: Date.now(),
  };
}

tv.get('/data.json', async (c) => c.json(await tvData(c, new URL(c.req.url).origin), 200, { 'cache-control': 'no-store' }));

tv.get('/', async (c) => {
  const data = await tvData(c, new URL(c.req.url).origin);
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const color = data.store.color;
  return c.html(page(json, nonce, color, data.store.name), 200, {
    'cache-control': 'no-store',
    // Signage players (screenRIG "web page") may show it inside a frame: allow framing, nothing else.
    'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors *; base-uri 'none'`,
    'referrer-policy': 'no-referrer',
  });
});

/** The accent colour mixed 9% into white, computed here because older TV browsers lack color-mix(). */
function tint(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v: number) => Math.round(255 - (255 - v) * 0.09).toString(16).padStart(2, '0');
  return `#${mix(n >> 16)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

const FONT_ARABIC = 'U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC';
const FONT_LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const fontFaces = [400, 600, 700]
  .flatMap((w) => [
    `@font-face{font-family:Plex;font-weight:${w};font-display:block;src:url(/fonts/plex-arabic-arabic-${w}.woff2) format('woff2');unicode-range:${FONT_ARABIC}}`,
    `@font-face{font-family:Plex;font-weight:${w};font-display:block;src:url(/fonts/plex-arabic-latin-${w}.woff2) format('woff2');unicode-range:${FONT_LATIN}}`,
  ])
  .join('\n');

function page(json: string, nonce: string, color: string, name: string) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(name)} · قائمة الشاشة</title>
<style>
${fontFaces}
:root{--accent:${color};--ink:#16202c;--muted:#5d6b7c;--line:#dbe4ee;--bg:#f4f8fc;--card:#ffffff;--tint:${tint(color)}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;background:var(--bg);font-family:Plex,system-ui,sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased}
#stage{position:absolute;top:0;left:0;width:1920px;height:1080px;transform-origin:0 0;display:flex;flex-direction:column;padding:56px 80px 40px}
header{display:flex;align-items:center;gap:28px;height:120px}
.logo{width:96px;height:96px;border-radius:24px;background:var(--card);border:2px solid var(--line);object-fit:contain;padding:10px}
.brand{flex:1;min-width:0}
.brand h1{font-size:60px;font-weight:700;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand p{font-size:28px;color:var(--muted);margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.clock{text-align:left;direction:ltr}
.clock b{display:block;font-size:64px;font-weight:600;font-variant-numeric:tabular-nums;line-height:1}
.clock span{display:block;font-size:26px;color:var(--muted);margin-top:8px;direction:rtl;text-align:left}
.titlebar{display:flex;align-items:baseline;justify-content:space-between;margin:36px 0 28px;border-bottom:3px solid var(--line);padding-bottom:12px}
.titlebar h2{font-size:68px;font-weight:700;color:var(--accent);line-height:1.3}
.titlebar span{font-size:30px;color:var(--muted);font-variant-numeric:tabular-nums}
main{flex:1;position:relative}
.page{position:absolute;inset:0;opacity:0;transition:opacity .8s ease}
.page.on{opacity:1}
.cards{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(2,minmax(0,1fr));gap:32px 40px;height:100%}
.card{display:flex;align-items:center;gap:32px;background:var(--card);border:2px solid var(--line);border-radius:28px;padding:20px;overflow:hidden;min-height:0}
.card img,.ph{width:230px;height:230px;border-radius:22px;object-fit:cover;flex:none;background:var(--tint)}
.ph{display:grid;place-items:center;font-size:96px;font-weight:700;color:var(--accent)}
.info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
.info h3{font-size:44px;font-weight:700;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.info p{font-size:27px;color:var(--muted);line-height:1.6;margin-top:4px;max-height:3.2em;overflow:hidden}
.price{margin-top:12px;font-size:52px;font-weight:700;line-height:1.3;color:var(--accent);font-variant-numeric:tabular-nums;white-space:nowrap}
.price s{font-size:30px;color:var(--muted);font-weight:400;margin-inline-start:14px}
.out{opacity:.45}
.out .price{color:var(--muted);font-size:34px}
.list{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:min-content;gap:24px 96px;align-content:start;height:100%}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:0 24px;padding-bottom:18px;border-bottom:2px solid var(--line)}
.row h3{font-size:42px;font-weight:600;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .price{margin:0;font-size:46px}
.row p{grid-column:1/-1;font-size:25px;line-height:1.5;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
footer{display:flex;align-items:center;justify-content:space-between;gap:40px;height:84px;margin-top:28px;font-size:30px;color:var(--muted)}
footer b{color:var(--ink);font-weight:600;direction:ltr;unicode-bidi:isolate}
.note{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.bar{position:absolute;left:80px;right:80px;bottom:28px;height:6px;border-radius:3px;background:var(--line);overflow:hidden}
.bar i{display:block;height:100%;width:0;background:var(--accent)}
.empty{display:grid;place-items:center;height:100%;font-size:48px;color:var(--muted)}
</style>
</head>
<body>
<div id="stage">
  <header><img class="logo" id="logo" alt="" hidden><div class="brand"><h1 id="name"></h1><p id="tagline"></p></div><div class="clock"><b id="time"></b><span id="date"></span></div></header>
  <div class="titlebar"><h2 id="cat"></h2><span id="count"></span></div>
  <main id="pages"></main>
  <footer><span class="note" id="note"></span><span>اطلب من الموقع: <b id="host"></b></span></footer>
  <div class="bar"><i id="bar"></i></div>
</div>
<script type="application/json" id="tvdata">${json}</script>
<script nonce="${nonce}">
(function () {
  var q = new URLSearchParams(location.search);
  var num = function (k, d, lo, hi) { var v = Number(q.get(k)); return v >= lo && v <= hi ? v : d; };
  var ROTATE = num('rotate', 12, 5, 300) * 1000, REFRESH = num('refresh', 300, 60, 3600) * 1000;
  var CATS = (q.get('cats') || '').split(',').map(Number).filter(Boolean);
  var LAYOUT = q.get('layout') || 'auto', SOLDOUT = q.get('soldout') === '1';
  var data = JSON.parse(document.getElementById('tvdata').textContent);
  var pages = [], index = 0, timer = null;
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var img = function (key) { return key.charAt(0) === '/' ? key : '/img/' + key; };
  var money = function (n) { return Number(n).toLocaleString('en-US') + ' ' + data.store.currency; };

  function fit() {
    var s = Math.min(innerWidth / 1920, innerHeight / 1080), st = $('stage');
    st.style.transform = 'translate(' + (innerWidth - 1920 * s) / 2 + 'px,' + (innerHeight - 1080 * s) / 2 + 'px) scale(' + s + ')';
  }

  function build() {
    var s = data.store;
    document.documentElement.style.setProperty('--accent', s.color);
    $('name').textContent = s.name; $('tagline').textContent = s.tagline;
    $('note').textContent = s.announcement; $('host').textContent = s.host;
    if (s.logo) { $('logo').src = img(s.logo); $('logo').hidden = false; } else $('logo').hidden = true;
    var groups = data.categories.filter(function (c) { return !CATS.length || CATS.indexOf(c.id) >= 0; })
      .map(function (c) { return { name: c.name, items: [] }; });
    var byId = {}; data.categories.forEach(function (c, i) { byId[c.id] = c; });
    var other = { name: 'منتجات أخرى', items: [] };
    data.products.forEach(function (p) {
      if (!p.available && !SOLDOUT) return;
      var g = groups.filter(function (x) { return byId[p.categoryId] && x.name === byId[p.categoryId].name; })[0];
      if (g) g.items.push(p); else if (!CATS.length) other.items.push(p);
    });
    groups.push(other);
    pages = [];
    groups.forEach(function (g) {
      if (!g.items.length) return;
      var withPhoto = g.items.filter(function (p) { return p.image; }).length;
      var cards = LAYOUT === 'cards' || (LAYOUT !== 'list' && withPhoto * 2 >= g.items.length);
      var size = cards ? 4 : 8, total = Math.ceil(g.items.length / size);
      for (var i = 0; i < total; i++) pages.push({ name: g.name, cards: cards, items: g.items.slice(i * size, i * size + size), n: i + 1, of: total });
    });
    var box = $('pages'); box.textContent = '';
    if (!pages.length) { box.appendChild(el('div', 'empty', 'لا توجد منتجات للعرض الآن')); $('cat').textContent = ''; $('count').textContent = ''; return; }
    pages.forEach(function (pg) {
      var wrap = el('section', 'page ' + (pg.cards ? 'cards' : 'list'));
      pg.items.forEach(function (p) {
        var item = el('article', (pg.cards ? 'card' : 'row') + (p.available ? '' : ' out'));
        var price = el('div', 'price', p.available ? money(p.price) : 'غير متوفر اليوم');
        if (p.available && p.oldPrice && p.oldPrice > p.price && pg.cards) price.appendChild(el('s', null, money(p.oldPrice)));
        if (pg.cards) {
          if (p.image) { var im = el('img'); im.src = img(p.image); im.alt = ''; item.appendChild(im); }
          else item.appendChild(el('div', 'ph', p.name.trim().charAt(0)));
          var info = el('div', 'info'); info.appendChild(el('h3', null, p.name));
          if (p.description) info.appendChild(el('p', null, p.description));
          info.appendChild(price); item.appendChild(info);
        } else {
          item.appendChild(el('h3', null, p.name)); item.appendChild(price);
          if (p.description) item.appendChild(el('p', null, p.description));
        }
        wrap.appendChild(item);
      });
      box.appendChild(wrap);
    });
    index = index % pages.length;
    show(index);
  }

  function show(i) {
    var nodes = $('pages').children;
    for (var k = 0; k < nodes.length; k++) nodes[k].classList.toggle('on', k === i);
    var pg = pages[i];
    $('cat').textContent = pg.name;
    $('count').textContent = pg.of > 1 ? pg.n + ' / ' + pg.of : '';
    var bar = $('bar'); bar.style.transition = 'none'; bar.style.width = '0';
    void bar.offsetWidth;
    if (pages.length > 1) { bar.style.transition = 'width ' + ROTATE + 'ms linear'; bar.style.width = '100%'; }
    clearTimeout(timer);
    timer = setTimeout(function () { index = (index + 1) % pages.length; show(index); }, ROTATE);
  }

  function clock() {
    var d = new Date();
    $('time').textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    $('date').textContent = d.toLocaleDateString('ar-MA-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function refresh() {
    fetch('/tv/data.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (fresh) { if (fresh && fresh.products) { data = fresh; build(); } })
      .catch(function () { /* offline: keep showing the last menu */ });
  }

  addEventListener('resize', fit);
  fit(); clock(); build();
  setInterval(clock, 15000);
  setInterval(refresh, REFRESH);
  // Pick up a new version of this page twice a day, only when online.
  setTimeout(function () { if (navigator.onLine) location.reload(); }, 12 * 3600 * 1000);
})();
</script>
</body>
</html>`;
}
