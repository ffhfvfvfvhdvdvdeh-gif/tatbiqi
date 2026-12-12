# Stage 4: building the user's idea on the template

## Create the project

```bash
cp -R template projects/<slug>     # Windows PowerShell: Copy-Item -Recurse template projects\<slug>
cd projects/<slug>
npm install
npm run setup                       # .dev.vars + local database with demo data
```

`projects/` is ignored by this repository's git, so the user's work stays theirs. Write `PROGRESS.md` there with the approved plan.

## Stack (do not swap it)

React + Vite + TypeScript + Tailwind (client) · Hono on **one** Cloudflare Worker (API + bot webhook + static files) · D1 (SQLite) with Drizzle · Workers KV for images · PWA (manifest from the Worker + `public/sw.js`). Everything runs locally with `npm run dev` exactly like production, except Workers AI: plain `npm run dev` is offline (AI status «local», features use their no-AI fallback). `npm run dev:ai` reaches the real Workers AI after the seller's `npx wrangler login`; `AI_MOCK=1` in `.dev.vars` gives fake answers offline. `npm run demo:orders` / `npm run demo:orders:clear` add/remove ~60 fake local orders to see `/admin/stats` with data.

## Core: reuse as is (change only if you must, and keep the behaviour)

| File | What it guarantees |
|---|---|
| `src/worker/auth.ts` | Telegram sign-in: verifies `initData` with the bot token (HMAC) and freshness; sessions; `requireAdmin`; owners = `ADMIN_IDS` |
| `src/worker/telegram.ts` | Bot API calls (no-op without BOT_TOKEN locally), notifications |
| `src/worker/routes/bot.ts` | Webhook (checks the secret header), `/start`, owner dashboard button, `/admin` one-time browser login link, inline-button callbacks |
| `src/worker/images.ts` + `/img/*` | Image upload to KV (type/size checks), immutable caching |
| `src/worker/index.ts` | CSRF protection, `/manifest.webmanifest` from settings, share previews on `/p/:id`, error handling |
| `src/client/lib/telegram.ts`, `lib/install.ts` | Telegram WebApp helpers, back button, haptics, home-screen shortcut, PWA install, offline state |
| `src/client/lib/api.ts`, `lib/image.ts` | API calls with the Telegram token; images shrunk in the browser before upload |
| `src/client/admin/AdminApp.tsx` | Dashboard shell: collapsible sidebar, Telegram/web/dev sign-in, stats badge |
| `public/sw.js`, `public/_headers` | Service worker rules and security headers (CSP allows only telegram.org scripts) |
| `scripts/*` | setup, bot check, secrets, bot setup, icons: all secret-safe |
| `src/shared/shop-rules.ts`, `src/worker/promos/*`, `routes/promos.ts`, `src/client/admin/PromotionsPage.tsx`, `SettingsPage.tsx`, `analytics/discounts.ts`, `drizzle/0002_promotions_theme.sql` | v3: «العروض» (timed sales once/every weekend with countdown, promo codes, referral + reward codes; pause/resume/edit/delete) and the 5-tab settings (live theme, logo/icon, per-city fees, free-shipping switch where 0 = free for all, auto/custom announcement bar). Pure rules are unit-tested (`tests/promotions.test.ts`); every total is computed in `promos/service.ts → priceCart` on the server. If you rename `products`/`categories`/`orders`, update these too |
| `src/worker/combo/*`, `src/worker/analytics/*`, `routes/combo.ts`, `routes/stats.ts`, `src/client/admin/combo/*`, `src/client/admin/stats/*`, `scripts/demo-orders.mjs`, `tools/*`, `tests/*` | Built-in add-ons, **ON by default with zero setup** (Workers AI `"ai"` binding, no key): AI descriptions, menu text/photo import, voice notes → text, stats `/admin/stats` with Excel/CSV export, `/tv` board, city at checkout. Optional advanced overrides (Caimex, Cohere, orders webhook) are seller-only. Never ask the owner for a key. See `6-combo.md`. Keep them when you adapt the domain; if you rename `products`/`categories`/`orders`, update `routes/combo.ts`, `routes/stats.ts`, `analytics/compute.ts`, `combo/tv.ts`, `combo/orderPayload.ts` and `scripts/demo-orders.mjs` too |

## Domain: replace with the user's idea

`src/worker/db/schema.ts` (tables), `src/worker/routes/store.ts` (public API), `src/worker/routes/admin.ts` (owner API), `src/client/shop/*` (customer pages), `src/client/admin/*Page.tsx` (dashboard pages), `seed/seed.sql` (demo data), `public/demo/*` (demo pictures).

Steps:
1. **Schema**: edit `schema.ts`, then delete `drizzle/` and run `npm run db:generate` (first version only; after the first deploy, never delete migrations, just generate new ones). Then reset local data: delete `.wrangler/state/v3/d1` and run `npm run db:migrate:local && npm run db:seed:local`.
2. **API**: validate every input on the server; **recompute every price/total on the server**, never trust the browser; owner routes go under `/api/admin` (already behind `requireAdmin`).
3. **Pages**: keep the layout pieces (header, drawer, footer, cards, cart-like flows) and rename them to the idea. Arabic RTL, simple MSA, logical CSS (`ms-/me-/ps-/pe-/start-/end-`).
4. **Bot**: keep the patterns: notify owners on the main action (with confirm/cancel buttons), notify the customer on status changes.
5. **Demo data**: rewrite `seed/seed.sql` for the idea (names, prices, 6–12 items) so the first look is convincing. Demo pictures can be simple SVGs in `public/demo/` (see `scripts/demo-art.py` for an example); real photos are uploaded later from the dashboard.
6. **Identity**: `python3 scripts/brand-art.py --color "#hex" --glyph <bag|cup|calendar|book|star|chat|heart>` then `npm run icons`. Put the name/tagline/color in `seed/seed.sql`, and the name in `index.html` (`<title>`, `og:title`, `apple-mobile-web-app-title`).
7. **Check**: `npm run typecheck`, `npm run build` and `npm test` must pass.
8. **Add-ons**: they stay ON; nothing to configure. If the idea has no products/menu (e.g. bookings), keep the ones that still fit (stats, export, voice notes) and remove the nav items «استيراد المنيو» and the `/tv` link from `AdminApp.tsx`/`AddonsPage.tsx` rather than leaving broken screens. Set `SHOP_TIMEZONE` in `wrangler.jsonc` to the user's country, and keep the checkout city list (`CITIES` in `CheckoutPage.tsx`, `analytics/cities.ts`) in the user's country. Run `npm run demo:orders` and open `/admin/stats` to check the stats with data.

## Lessons already learned (do not repeat them)

- `useEffect(() => window.scrollTo(0, 0))` returns a value in new browsers and crashes React: always use a block body `useEffect(() => { … })`.
- After placing an order, navigate to the result **before** clearing the cart, or the checkout page redirects to the empty cart.
- Drizzle `sql` subqueries: write the outer column fully qualified (`"orders"."id"`), or it binds to the inner table.
- Two timestamps need two column names (`created_at`, `updated_at`); a shared helper once mapped both to one column.
- Node scripts in folders with non-English names: use `fileURLToPath(new URL(...))`, never `.pathname`.
- Setting bot commands resets the default menu button: `setMyCommands` **before** `setChatMenuButton` (done in `bot:setup`).
- When the D1 `database_id` changes in `wrangler.jsonc`, local data starts empty: run `npm run db:migrate:local && npm run db:seed:local` again.
- `/tv` must stay out of the service worker's navigation cache (`public/sw.js`), or it replaces the cached store page.
- The Bot API URL contains the token: never log a fetch error or URL from `telegram.ts`/`combo/integrations.ts`.
- Plain `npm run dev` cannot reach Workers AI (it is offline): «local» in «الإضافات» is expected, not a bug. Use `npm run dev:ai` (after `npx wrangler login`) or `AI_MOCK=1`; never ask the shop owner for a key to "fix" it.
- Never log AI inputs (menu photos, voice notes, customer data) from `combo/ai.ts`.
- Before v3 a free-shipping threshold of 0 meant "no offer"; now the offer has its own switch and 0 = free for all. Migration `0002` keeps old shops' meaning (0 → switch off). Never reuse 0 as "off" again.
- Promo code limits (max uses, once per customer) are checked before the order insert, not atomically: two simultaneous orders can exceed them by one (rare, accepted). Referral rewards are first-writer-wins.
- New `*.workers.dev` addresses need 1–3 minutes for HTTPS after the first deploy: wait and retry, don't change anything.
