# WhatsApp mode (Telegram optional) — test shop

Example deploy: Live: https://tatbiqi-wa-test.ffhfvfvfvhdvdvdeh.workers.dev  · Admin: /admin (password = Worker secret ADMIN_PASSWORD)
Worker `tatbiqi-wa-test`, D1 `tatbiqi-wa-test` (1f99a2af-…), KV 818895db…, free plan. Owner number: `WHATSAPP_ORDER_NUMBER` in wrangler.jsonc.

## Flow
Checkout → order saved in D1 (/admin, statuses جديد/تم التأكيد/في الطريق/تم التسليم/ملغي, Confirm/Cancel in the list and on the order)
→ success screen «تسجل الطلب ديالك رقم #N» → opens `https://wa.me/<owner>?text=…` once by itself (button for a 2nd try).
Telegram alerts still run when BOT_TOKEN is set; nothing requires it. Admin order page has «راسل الزبون» (wa.me to customer, Darija, follows status).
Products can have optional sizes/colours (admin product form, comma separated); they appear in cart, order, WhatsApp text.

## Switch a client to WhatsApp mode
1. wrangler.jsonc → `"WHATSAPP_ORDER_NUMBER": "2126XXXXXXXX"` (no +, no 0).
2. `npx wrangler d1 migrations apply DB --remote` (adds 0003_whatsapp_mode.sql).
3. Password: put `ADMIN_PASSWORD=` in .dev.vars (or leave empty, `npm run secrets:push` creates one when BOT_TOKEN is empty), then `npm run secrets:push` (or `npx wrangler secret put ADMIN_PASSWORD`).
4. `npm run deploy`. Give the owner: shop URL, /admin URL, password. Changing ADMIN_PASSWORD signs all devices out.
To turn it off: empty WHATSAPP_ORDER_NUMBER + redeploy.

## Code changed
worker: whatsapp.ts (new: message builders), routes/store.ts (/auth/methods, /auth/password with 8 tries/15 min, sizes/colours, whatsappUrl), routes/admin.ts (list phone/city, customerWhatsapp, product sizes/colors), auth.ts (password fingerprint in session), env.ts, telegram.ts, db/schema.ts + drizzle/0003_whatsapp_mode.sql.
client: AdminLogin, OrdersPage (quick confirm/cancel), OrderDetail, ProductForm, ProductPage (chips), ProductCard, CartPage, CheckoutPage, OrderPage (success screen), state.tsx (cart per variant), types.ts, lib/telegram.ts.
Demo data: seed/wa_demo.sql, public/demo/tshirt-demo.jpg (AI-generated). Test: qa/e2e_wa.py, report qa/e2e_report.json, screenshots qa/*.png.

## Open issues
- WhatsApp only receives the order if the customer presses «إرسال»; the order is in /admin either way (owner should check /admin).
- Auto-open replaces the tab on desktop (back returns); some in-app browsers (Instagram) may ask before opening WhatsApp.
- Excel/CSV export and Sheets webhook don't include size/colour yet.
- Owner gets no push alert without Telegram: he sees orders in WhatsApp (when sent) or /admin (auto-refresh 30 s).
