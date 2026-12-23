import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type * as schema from './db/schema';

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  ASSETS: Fetcher;
  BOT_USERNAME: string;
  // Secrets (`npx wrangler secret put NAME`, or .dev.vars locally).
  BOT_TOKEN?: string;
  /** Comma-separated Telegram user ids of the store owners, e.g. "12345,67890". */
  ADMIN_IDS?: string;
  SESSION_SECRET: string;
  /** Telegram sends it back in a header on every webhook call, so only Telegram can reach /bot/webhook. */
  WEBHOOK_SECRET?: string;
  /**
   * WhatsApp mode (no Telegram needed): the owner's WhatsApp number in international form without + or 00,
   * e.g. "212730504962". When set, every website order opens WhatsApp on the customer's phone with the order
   * pre-written to this number. A plain var in wrangler.jsonc (it is public anyway: the customer sees it).
   */
  WHATSAPP_ORDER_NUMBER?: string;
  /** Owner dashboard password (secret: `npx wrangler secret put ADMIN_PASSWORD`). Enables /admin login without Telegram. */
  ADMIN_PASSWORD?: string;
  /** "1" only in .dev.vars: shows a one-click admin login on localhost. */
  DEV_LOGIN?: string;

  // ---------- Built-in add-ons: ON by default, zero setup for the shop owner (docs/6-combo.md) ----------
  /**
   * Cloudflare Workers AI binding ("ai" in wrangler.jsonc). No key: it runs on the same free Cloudflare account the
   * shop is deployed on (10,000 free Neurons per day). Missing when the binding is not configured or in local dev
   * without remote bindings: every AI feature then falls back to the no-AI path.
   */
  AI?: AiBinding;
  /** Text model (menu text -> products, descriptions, Darija summary). Default @cf/google/gemma-4-26b-a4b-it */
  AI_TEXT_MODEL?: string;
  /** Vision model (menu photo -> products). Default @cf/google/gemma-4-26b-a4b-it */
  AI_VISION_MODEL?: string;
  /** Speech-to-text model (voice notes). Default @cf/openai/whisper-large-v3-turbo */
  AI_STT_MODEL?: string;
  /** "1" only in .dev.vars: fake AI answers so the dashboard can be tried offline. Never set it on Cloudflare. */
  AI_MOCK?: string;

  // ---------- Optional advanced overrides (never needed; the owner is never asked for them) ----------
  /** Orders -> spreadsheet: a Zapier "Catch Hook" / Make / n8n / Whalesync webhook URL. Secret (it is a password-like URL). */
  ORDERS_WEBHOOK_URL?: string;
  /** IANA time zone for dates sent to the spreadsheet, e.g. "Africa/Casablanca". Default UTC. */
  SHOP_TIMEZONE?: string;
  /** Optional shared secret sent as the X-Webhook-Secret header, for n8n/Make to verify the caller. */
  ORDERS_WEBHOOK_SECRET?: string;
  /** "1" = also POST when an order's status changes (event "order.status_changed"). Default: new orders only. */
  ORDERS_WEBHOOK_STATUS_UPDATES?: string;
  /** Optional Caimex (OpenAI-compatible gateway) key: when set it is used instead of Workers AI for text. */
  CAIMEX_API_KEY?: string;
  /** Default https://api.caimex.ai/v1 */
  CAIMEX_BASE_URL?: string;
  /** Default caimex/auto */
  CAIMEX_MODEL?: string;
  /** Optional Cohere key: when set it is used instead of Workers AI Whisper for voice notes. */
  COHERE_API_KEY?: string;
  /** Default cohere-transcribe-2.0 (or cohere-transcribe-2.0-nano). */
  COHERE_TRANSCRIBE_MODEL?: string;
  /** ISO-639-1 code or "auto". Default "ar". */
  COHERE_LANGUAGE?: string;
  /** Default https://api.cohere.com (overridable only for local tests). */
  COHERE_BASE_URL?: string;
  /** Where voice notes go: a chat/group id. Empty = every id in ADMIN_IDS. */
  OWNER_CHAT_ID?: string;
  /** Default https://api.telegram.org (overridable only for local tests or a self-hosted Bot API server). */
  TELEGRAM_API_URL?: string;
}

/**
 * The small part of the Workers AI binding we use. Typed by hand on purpose: the generated `Ai` type only knows the
 * models that existed when @cloudflare/workers-types was published, and model ids are configurable.
 * https://developers.cloudflare.com/workers-ai/configuration/bindings/
 */
export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface Session {
  role: 'customer' | 'admin';
  /** Telegram user id; missing for an admin signed in with the local dev login or the password. */
  tg?: string;
  /** Password logins: a short fingerprint of the password, so changing ADMIN_PASSWORD signs every device out. */
  pw?: string;
  /** customers.id for Telegram shoppers. */
  cid?: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { db: DrizzleD1Database<typeof schema>; session: Session | null };
};
