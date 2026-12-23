import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const timestamp = (name: string) =>
  integer(name)
    .notNull()
    .default(sql`(unixepoch())`);

/** One row (id = 1): everything the owner can change about the store without touching code. */
export const settings = sqliteTable('settings', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  tagline: text('tagline').notNull().default(''),
  logoKey: text('logo_key'),
  color: text('color').notNull().default('#0f5c4d'),
  currency: text('currency').notNull().default('ر.س'),
  deliveryFee: integer('delivery_fee').notNull().default(0),
  // Orders at or above this subtotal ship free. 0 = no free-shipping offer.
  freeShippingOver: integer('free_shipping_over').notNull().default(0),
  // The thin bar above the header, e.g. "شحن مجاني للطلبات فوق 199 ر.س". Empty hides it.
  announcement: text('announcement').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  // Bank or wallet details shown at checkout. Empty means "transfer" is not offered.
  transferInfo: text('transfer_info').notNull().default(''),
  isOpen: integer('is_open', { mode: 'boolean' }).notNull().default(true),

  // ---- v3: look and feel (applied live, no redeploy) ----
  /** Secondary colour: footer, banner overlay, dark accents. */
  color2: text('color2').notNull().default('#16181c'),
  bgColor: text('bg_color').notNull().default('#f5f5f6'),
  textColor: text('text_color').notNull().default('#1d1f24'),
  /** plex | cairo | tajawal | almarai (all bundled, Arabic-safe). */
  font: text('font').notNull().default('plex'),
  /** rounded | pill | square */
  buttonStyle: text('button_style').notNull().default('rounded'),
  /** Square app icon / favicon (img_… in KV). Empty = the bundled icons. */
  iconKey: text('icon_key'),
  footerText: text('footer_text').notNull().default(''),
  /** {"instagram":"…","facebook":"…","tiktok":"…","youtube":"…","telegram":"…"} full links. */
  socials: text('socials', { mode: 'json' }).$type<Record<string, string>>().notNull().default(sql`'{}'`),
  /** [{"city":"القنيطرة","fee":0}] overrides deliveryFee for that city. */
  cityFees: text('city_fees', { mode: 'json' }).$type<{ city: string; fee: number }[]>().notNull().default(sql`'[]'`),
  /** Free shipping offer on/off. With it on, freeShippingOver 0 = free delivery for every order. */
  freeShippingEnabled: integer('free_shipping_enabled', { mode: 'boolean' }).notNull().default(true),
  announcementEnabled: integer('announcement_enabled', { mode: 'boolean' }).notNull().default(true),
  /** auto = owner text + delivery sentence that follows the settings; custom = owner text only. */
  announcementMode: text('announcement_mode', { enum: ['auto', 'custom'] }).notNull().default('custom'),
  /** Referral programme: {"enabled":true,"friendKind":"percent","friendValue":10,"rewardKind":"fixed","rewardValue":20,"minOrder":0,"rewardDays":60} */
  referral: text('referral', { mode: 'json' }).$type<ReferralConfig>().notNull().default(sql`'{}'`),
});

export interface ReferralConfig {
  enabled?: boolean;
  friendKind?: 'percent' | 'fixed';
  friendValue?: number;
  rewardKind?: 'percent' | 'fixed';
  rewardValue?: number;
  /** Minimum order for the friend's code and the reward code. */
  minOrder?: number;
  /** How long a reward code stays valid. */
  rewardDays?: number;
}

export const categories = sqliteTable('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  imageKey: text('image_key'),
  sort: integer('sort').notNull().default(0),
});

/** The sliding banners at the top of the home page. */
export const banners = sqliteTable('banners', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  imageKey: text('image_key').notNull(),
  title: text('title').notNull().default(''),
  subtitle: text('subtitle').notNull().default(''),
  buttonText: text('button_text').notNull().default(''),
  // Where a tap goes inside the store, e.g. "/c/2" or "/p/5". Empty = not clickable.
  link: text('link').notNull().default(''),
  sort: integer('sort').notNull().default(0),
});

export const products = sqliteTable(
  'products',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    // Prices are whole currency units (e.g. 85 = 85 SAR).
    price: integer('price').notNull(),
    oldPrice: integer('old_price'),
    // JSON array of image keys (KV uploads or bundled /demo/ files), first one is the cover.
    images: text('images', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    available: integer('available', { mode: 'boolean' }).notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamp('created_at'),
    /** Optional choices the customer must pick, e.g. ["S","M","L"]. Empty = no choice. */
    sizes: text('sizes', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Optional colours, e.g. ["أسود","أبيض"]. Empty = no choice. */
    colors: text('colors', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  },
  (t) => [index('products_category_idx').on(t.categoryId)],
);

/** Shoppers who opened the store inside Telegram. Website shoppers order as guests and have no row here. */
export const customers = sqliteTable('customers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  telegramId: text('telegram_id').notNull().unique(),
  firstName: text('first_name').notNull().default(''),
  username: text('username'),
  phone: text('phone').notNull().default(''),
  address: text('address').notNull().default(''),
  createdAt: timestamp('created_at'),
});

export const ORDER_STATUSES = ['new', 'confirmed', 'shipping', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // Secret, unguessable id used in the customer's order link (/o/<token>).
    token: text('token').notNull().unique(),
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('new'),
    source: text('source', { enum: ['web', 'telegram'] }).notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    // Where the bot sends status updates; set for Telegram orders or after "follow on Telegram".
    telegramChatId: text('telegram_chat_id'),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    address: text('address').notNull(),
    // Chosen from the checkout list (or typed after «أخرى»). Empty for orders placed before it existed:
    // the stats page then infers the city from the address text.
    city: text('city').notNull().default(''),
    notes: text('notes').notNull().default(''),
    payment: text('payment', { enum: ['cod', 'transfer'] }).notNull(),
    receiptKey: text('receipt_key'),
    subtotal: integer('subtotal').notNull(),
    deliveryFee: integer('delivery_fee').notNull(),
    total: integer('total').notNull(),
    // v3 promotions: what was applied, copied at order time (the sale or code may be deleted later).
    promoId: integer('promo_id'),
    promoName: text('promo_name').notNull().default(''),
    /** Saved by the timed sale: sum of (normal price - sale price) × qty. Already inside subtotal. */
    promoDiscount: integer('promo_discount').notNull().default(0),
    codeId: integer('code_id'),
    code: text('code').notNull().default(''),
    /** Taken off by the code: total = subtotal - codeDiscount + deliveryFee. */
    codeDiscount: integer('code_discount').notNull().default(0),
    /** Reward code created for the referrer once this (friend's) order was confirmed. */
    rewardCodeId: integer('reward_code_id'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [index('orders_status_idx').on(t.status), index('orders_customer_idx').on(t.customerId)],
);

export const orderItems = sqliteTable(
  'order_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    // Name and price are copied at order time so later product edits don't rewrite old orders.
    name: text('name').notNull(),
    price: integer('price').notNull(),
    qty: integer('qty').notNull(),
    /** The size / colour the customer picked ('' when the product has none). */
    size: text('size').notNull().default(''),
    color: text('color').notNull().default(''),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

// ---------------------------------------------------------------- v3: promotions

/** Timed sales: Black Friday, weekend sale… Prices on the shop drop while one runs. */
export const promotions = sqliteTable('promotions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['percent', 'fixed'] }).notNull(),
  value: integer('value').notNull(),
  scope: text('scope', { enum: ['all', 'categories', 'products'] }).notNull().default('all'),
  targetIds: text('target_ids', { mode: 'json' }).$type<number[]>().notNull().default(sql`'[]'`),
  startsAt: integer('starts_at'),
  endsAt: integer('ends_at'),
  recurring: text('recurring', { enum: ['none', 'sat_sun', 'fri_sun'] }).notNull().default('none'),
  status: text('status', { enum: ['active', 'paused'] }).notNull().default('active'),
  showBanner: integer('show_banner', { mode: 'boolean' }).notNull().default(true),
  showCountdown: integer('show_countdown', { mode: 'boolean' }).notNull().default(true),
  bannerText: text('banner_text').notNull().default(''),
  createdAt: timestamp('created_at'),
});

/** Promo codes typed at checkout: the owner's (HANAE10), personal referral codes and reward codes. */
export const promoCodes = sqliteTable(
  'promo_codes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    kind: text('kind', { enum: ['percent', 'fixed'] }).notNull(),
    value: integer('value').notNull(),
    minOrder: integer('min_order').notNull().default(0),
    /** null = unlimited */
    maxUses: integer('max_uses'),
    oncePerCustomer: integer('once_per_customer', { mode: 'boolean' }).notNull().default(true),
    startsAt: integer('starts_at'),
    expiresAt: integer('expires_at'),
    status: text('status', { enum: ['active', 'paused'] }).notNull().default('active'),
    source: text('source', { enum: ['owner', 'referral', 'reward'] }).notNull().default('owner'),
    /** referral: the referrer's phone key; reward: the only phone allowed to use it. */
    ownerKey: text('owner_key'),
    ownerName: text('owner_name').notNull().default(''),
    /** Telegram chat of the referrer, to tell them about their reward. */
    ownerChatId: text('owner_chat_id'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('promo_codes_owner_idx').on(t.ownerKey)],
);

/** One row per order that used a code (cancelled orders stop counting towards the limits). */
export const codeRedemptions = sqliteTable(
  'code_redemptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    codeId: integer('code_id')
      .notNull()
      .references(() => promoCodes.id, { onDelete: 'cascade' }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    customerKey: text('customer_key').notNull(),
    discount: integer('discount').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('code_redemptions_code_idx').on(t.codeId), index('code_redemptions_customer_idx').on(t.customerKey)],
);
