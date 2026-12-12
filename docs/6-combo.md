# Built-in add-ons: ON by default, zero setup for the shop owner

The template ships these add-ons **switched on**. The shop owner does nothing: no account, no key, no install.
The seller deploys the shop once (`5-deploy.md`) and they work. **Never ask the shop owner for a key or an account**
(golden rule 10 in `AGENTS.md`). Darija guide for owners: `COMBO.md`.

| # | Add-on | Where | Powered by | Needs |
|---|---|---|---|---|
| 1 | Stats / analytics | dashboard «الإحصائيات», `/admin/stats` | the shop's own orders (D1) + optional Workers AI summary in Darija | nothing |
| 2 | Orders export Excel / CSV | «الطلبات», «الإحصائيات», «الإضافات» | built-in `.xlsx` writer (`src/worker/analytics/xlsx.ts`) | nothing. **Replaces Google Sheets by default** |
| 3 | AI description writer + menu text → products | product form, «استيراد المنيو» | Workers AI text model | nothing (the `"ai"` binding) |
| 4 | Menu photo → products | «استيراد المنيو» → «صوّر ولا اختار تصويرة» | Workers AI vision model | nothing |
| 5 | Voice notes → text in the bot | Telegram bot | Workers AI Whisper | the bot (already part of stage 6) |
| 6 | In-shop TV menu | `/tv` | live products | nothing (screenRIG optional) |
| 7 | City at checkout | checkout page | `orders.city` column (migration `0001_order_city.sql`) | nothing |

## v3: settings tabs and «العروض» (promotions)

Also built in, no setup. Migration `drizzle/0002_promotions_theme.sql` (tables `promotions`, `promo_codes`,
`code_redemptions`; new `orders` and `settings` columns).

- **Settings, 5 tabs**: المتجر · الألوان والخط (primary/secondary/background/text colours, font, button style; live preview,
  applied to the shop at once) · الصور (logo and app icon saved on pick, used by the manifest; banners) · التوصيل والإعلان ·
  التواصل (WhatsApp, socials, footer text, bank transfer info).
- **Delivery**: flat fee (0 = always free), optional fee per city, and a **free-shipping switch**: on → orders at or above
  the threshold ship free, **threshold 0 = free for every order**; off → delivery is always charged. The threshold is read on
  the subtotal after sales, before the code. Migration 0002 turns a v2 threshold of 0 (which meant "no offer") into switch off.
- **Announcement bar**: hidden, **auto** (owner text + a delivery sentence that always matches the settings; fixes the v2 bar
  that could advertise an offer that no longer existed) or **custom** (owner text only).
- **«العروض» (`/admin/promos`)**:
  - Timed sales: % or fixed, on everything / categories / products; once between start and end (e.g. Black Friday) or every
    weekend (Sat–Sun or Fri–Sun) on the shop clock (`SHOP_TIMEZONE`); shop banner + countdown (optional); stops by itself
    when it ends. Best sale per product applies.
  - Promo codes: % or fixed, min order, max uses in total, once per customer (same phone, last 9 digits), optional start/expiry.
    Applied on the sale subtotal; cancelled orders do not count as uses.
  - Referral: each customer gets a personal code (order page, and Telegram when confirmed). Friend's first order gets a
    discount; when the owner confirms it, the referrer gets a one-time reward code valid N days (Telegram message if possible).
  - Pause / resume / edit / delete everything; deleting never changes past orders.
- Stats show discounts given (per sale and per code); orders, Telegram alerts and the Excel export carry the discount lines.
- Demo seed: «تخفيض الويكاند» (paused) and `HANAE10` (-10% from 150 DH, 100 uses, once per customer). `npm run demo:orders`
  adds a few orders using it.
- **Known limit:** max uses and once-per-customer are checked before the order is written (not atomic), so two orders sent
  at the very same moment can go one over the limit (rare). Referral rewards are first-writer-wins (never granted twice).
- Code: `src/shared/shop-rules.ts` (pure, `tests/promotions.test.ts`), `src/worker/promos/service.ts`, `routes/promos.ts`,
  `analytics/discounts.ts`, `src/client/admin/PromotionsPage.tsx`, `SettingsPage.tsx`. QA screenshots: `qa_v3/`.

## Workers AI (no key)

`wrangler.jsonc` → `"ai": { "binding": "AI", "remote": true }`. It runs on the Cloudflare account the shop is deployed on.
Models are `vars` (change only if Cloudflare retires one): `AI_TEXT_MODEL` and `AI_VISION_MODEL`
(`@cf/google/gemma-4-26b-a4b-it`), `AI_STT_MODEL` (`@cf/openai/whisper-large-v3-turbo`). Voice language: `COHERE_LANGUAGE`
(`ar` or `auto`; the name is historical, Whisper uses it too). Code: `src/worker/combo/ai.ts`.

**Honest limits (tell the user):**
- Free allocation: **10,000 Neurons per day, resets at 00:00 UTC**. Rough estimate only: several hundred descriptions
  or stats summaries, or about 200 minutes of voice notes per day.
- When it runs out (error 3036 / HTTP 429) the shop keeps working: menu text uses the offline parser
  (`menuParser.ts`), the stats summary uses plain rules, voice notes are forwarded without text, the description and
  photo buttons ask the owner to type it. The quota flag is kept in KV until the next 00:00 UTC; «الإضافات» shows
  «سالات الحصة ديال اليوم».
- **Darija transcription is not guaranteed** (mixed Darija/French especially); the owner listens when in doubt.
- **Prices read from a menu photo are not guaranteed**; every imported row is reviewed before saving, and rows without
  a price cannot be saved.
- **A real Workers AI call has not been tested yet** (nothing deployed, no account used). Tested: unit tests with a fake
  binding, `AI_MOCK=1`, and the no-AI fallbacks. Verify after the first deploy (checklist below).
- The stats summary is cached 6 hours in KV per period and figures, so reopening the page costs nothing.

**Status in «الإضافات»** (`aiState`): `on` «خدامة», `quota`, `error` (last call failed, retries by itself), `local`,
`mock`, `off` (binding removed from `wrangler.jsonc`).

## Running locally

| Command | AI status | What happens |
|---|---|---|
| `npm run dev` | `local` | Offline. No login needed. AI buttons use their fallback; this is expected |
| `npm run dev:ai` (= `vite --mode ai`) | `on` after the first real answer | Real Workers AI from the PC. The **seller** runs `npx wrangler login` first; it uses that account's free Neurons |
| `AI_MOCK=1` in `.dev.vars`, then `npm run dev` | `mock` | Fake answers, to try the AI buttons offline. Never set on Cloudflare |

`npm run demo:orders` adds ~60 realistic fake orders (last ~45 days; Moroccan names, cities and +212 phones when the currency is درهم, Saudi otherwise) to the **local** D1 only, so
`/admin/stats` has something to show; `npm run demo:orders:clear` removes only those (token prefix `demo_`).
`--count=N` changes the number. Neither ever touches `--remote`.

## Stats (`/admin/stats`)

API: `GET /api/admin/analytics?period=today|7d|30d|all&tz=<minutes>`, `GET /api/admin/analytics/summary` (AI or rules),
`POST /api/admin/analytics/export-link` → one-time `/api/export/<token>/<file>` link valid 5 minutes (works in the
Telegram Mini App and on phones). Shows revenue, orders, customers, average basket, repeat rate, sales chart, best
products, cities (stored `city`, or guessed from the address text for older orders, `analytics/cities.ts`),
customers list, and «شنو خاصك تجيب» (restock suggestion from the last 14 days). Computation is pure
(`analytics/compute.ts`) and unit-tested. Export kinds: orders or customers, `.xlsx` (RTL sheet) or `.csv`. Dates use
`SHOP_TIMEZONE` (`wrangler.jsonc`, e.g. `Africa/Casablanca`).

## In-shop TV menu (`/tv`)

`https://<shop>/tv`: 1920×1080 landscape board scaled to any screen, RTL, shop colour only, rotates categories
(4 photo cards or 8 text rows per page), refreshes every 5 minutes, keeps the last menu offline. Options: `?rotate=12`,
`?refresh=300`, `?cats=1,3`, `?layout=cards|list`, `?soldout=1`. Data: `/tv/data.json`. «الإضافات» shows the link and
a QR code. Optional: screenRIG (free) → playlist → **Web page** with the `/tv` URL.

## Optional advanced overrides (seller only, never asked of the shop owner)

All empty by default; set as secrets in `.dev.vars`, then `npm run secrets:push` + `npm run deploy` (only filled ones
are pushed). Remove with `npx wrangler secret delete NAME`.

- `CAIMEX_API_KEY` (+ vars `CAIMEX_BASE_URL`, `CAIMEX_MODEL`): text features use Caimex instead of Workers AI
  (OpenAI-compatible; paid credits; 401 wrong key, 402 no credit).
- `COHERE_API_KEY` (+ var `COHERE_TRANSCRIBE_MODEL`): voice notes use Cohere Transcribe instead of Whisper.
- `ORDERS_WEBHOOK_URL` (+ `ORDERS_WEBHOOK_SECRET`, var `ORDERS_WEBHOOK_STATUS_UPDATES=1`): every new order is also
  POSTed as flat JSON (`order_id`, `date`, `status`, `customer`, `phone`, `city`, `address`, `items_text`, `total`,
  `currency`, `admin_url`…) to Google Apps Script (`tools/sheets/orders_apps_script.gs`), Make, n8n… Fire-and-forget,
  10 s timeout, never blocks an order. Test button in «الإضافات» → «إعدادات متقدمة». Zapier webhooks need a paid plan.
- `tools/import_menu.py` (PC tool, Docling + Tesseract `ara`+`fra`, offline): menu photo/PDF → `products.json` to upload
  in «استيراد المنيو». Uses Caimex only if `CAIMEX_API_KEY` is set (`--no-ai` to skip). Tested on
  `tools/samples/menu_sample.png`: 9/9 items, 7/9 prices read. VisionPsy2 was evaluated and not wired in (no Arabic
  output in the 490M model).
- `OWNER_CHAT_ID` (var): send voice notes to a group instead of the owners in `ADMIN_IDS`.

«الإضافات» lists active overrides under «إعدادات متقدمة» (never the values).

## Files

`src/worker/combo/*` (AI, integrations, menu parser, order payload, TV), `src/worker/analytics/*` (compute, cities,
xlsx), `src/worker/routes/combo.ts` (`/api/admin/combo/*`), `routes/stats.ts` (`/api/admin/analytics/*`,
`/api/export/*`), `src/client/admin/combo/*`, `src/client/admin/stats/*`, `scripts/demo-orders.mjs`, `tools/*`,
`tests/*`. Hooks into the core: `routes/store.ts` (city + optional webhook), `routes/admin.ts`, `routes/bot.ts`
(voice notes), `index.ts`, `public/sw.js` (never caches `/tv`), `vite.config.ts` (`--mode ai`).

Tests: `npm test` (Node ≥ 22.18: AI with a fake binding, analytics, xlsx, menu parser, order payload, promotions) and
`npm run test:py` (PC tool).

## After the first deploy (agent checklist, no user action)

1. «الإضافات»: AI lines show «local»/«خدامة»; the export buttons download a file.
2. Product form → «اكتب الوصف بالذكاء الاصطناعي» → a description appears and the AI line becomes «خدامة».
   If it errors, check `npx wrangler tail` (never print secrets) and the model names in `wrangler.jsonc`.
3. `/admin/stats` → the summary card says it is from AI (or rules when there are no orders yet).
4. Send a voice note to the bot from the owner's account → text comes back.
5. Note in `PROGRESS.md` that the real Workers AI call was verified (or what failed).
