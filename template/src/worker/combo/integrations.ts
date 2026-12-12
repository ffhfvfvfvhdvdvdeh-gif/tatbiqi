// The built-in add-ons. Default path = zero setup: Cloudflare Workers AI through the `AI` binding (no key, same free
// Cloudflare account as the shop). Caimex / Cohere / the orders webhook are OPTIONAL advanced overrides, used only
// when their key/URL happens to be set; the shop owner is never asked for them.
// Errors are logged WITHOUT the request URL or headers: URLs and keys must never reach the logs.
import type { Env } from '../env';
import { cleanProducts, parseMenuText, type ImportedProduct } from './menuParser';
import { telegramBase } from '../telegram';
import {
  AiFailed,
  AiQuotaError,
  AiUnavailable,
  aiChat,
  aiState,
  aiTranscribe,
  aiVision,
  DEFAULT_STT_MODEL,
  DEFAULT_TEXT_MODEL,
  DEFAULT_VISION_MODEL,
  type ChatMessage,
} from './ai';

export const DEFAULT_CAIMEX_BASE = 'https://api.caimex.ai/v1';
export const DEFAULT_CAIMEX_MODEL = 'caimex/auto';
export const DEFAULT_COHERE_MODEL = 'cohere-transcribe-2.0';

/** What the «الإضافات» page shows. Booleans, states and model names only: never a key or a URL. */
export async function comboStatus(env: Env) {
  const ai = await aiState(env);
  return {
    ai: {
      state: ai,
      textModel: env.AI_TEXT_MODEL || DEFAULT_TEXT_MODEL,
      visionModel: env.AI_VISION_MODEL || DEFAULT_VISION_MODEL,
      sttModel: env.AI_STT_MODEL || DEFAULT_STT_MODEL,
    },
    overrides: { caimex: Boolean(env.CAIMEX_API_KEY), cohere: Boolean(env.COHERE_API_KEY), webhook: Boolean(env.ORDERS_WEBHOOK_URL) },
    sheets: { enabled: Boolean(env.ORDERS_WEBHOOK_URL), statusUpdates: env.ORDERS_WEBHOOK_STATUS_UPDATES === '1' },
    voice: { language: env.COHERE_LANGUAGE || 'ar' },
    bot: { enabled: Boolean(env.BOT_TOKEN) },
  };
}

/** Owner-facing Arabic message for any AI error (quota, unavailable, failure). */
export function aiErrorMessage(error: unknown) {
  if (error instanceof AiQuotaError) return 'سالات الحصة المجانية ديال الذكاء الاصطناعي لليوم، غترجع غدا. استعملنا الطريقة البسيطة.';
  if (error instanceof AiUnavailable) return 'الذكاء الاصطناعي غير متاح هنا (يخدم بوحدو بعد النشر). استعملنا الطريقة البسيطة.';
  if (error instanceof AiError || error instanceof AiFailed) return `${error.message}. استعملنا الطريقة البسيطة.`;
  return 'تعذّر استعمال الذكاء الاصطناعي. استعملنا الطريقة البسيطة.';
}

/**
 * Chat for every text feature: Caimex only if its optional key is set (falls back to Workers AI when it fails),
 * otherwise Workers AI. Returns the text and which engine answered.
 */
export async function shopChat(env: Env, messages: ChatMessage[], maxTokens: number): Promise<{ text: string; engine: 'caimex' | 'workers-ai' }> {
  if (env.CAIMEX_API_KEY) {
    try {
      const plain = messages.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.map((p) => ('text' in p ? p.text : '')).join('\n') }));
      return { text: await caimexChat(env, plain, maxTokens), engine: 'caimex' };
    } catch {
      // Optional override failed: the built-in path below still works.
    }
  }
  return { text: await aiChat(env, messages, { maxTokens }), engine: 'workers-ai' };
}

async function withTimeout(ms: number, run: (signal: AbortSignal) => Promise<Response>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- 1. Orders -> spreadsheet webhook

/** POSTs one order as flat JSON. Returns true on a 2xx. Never throws. */
export async function sendOrderWebhook(env: Env, payload: Record<string, unknown>): Promise<boolean> {
  if (!env.ORDERS_WEBHOOK_URL) return false;
  try {
    const response = await withTimeout(10_000, (signal) =>
      fetch(env.ORDERS_WEBHOOK_URL!, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          ...(env.ORDERS_WEBHOOK_SECRET ? { 'X-Webhook-Secret': env.ORDERS_WEBHOOK_SECRET } : {}),
        },
        body: JSON.stringify(payload),
      }),
    );
    if (!response.ok) console.warn(`orders webhook answered ${response.status}`);
    return response.ok;
  } catch {
    console.warn('orders webhook: network error or timeout');
    return false;
  }
}

// ---------------------------------------------------------------- 2. Caimex (OpenAI-compatible chat)

type CaimexMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export class AiError extends Error {}

async function caimexChat(env: Env, messages: CaimexMessage[], maxTokens: number): Promise<string> {
  if (!env.CAIMEX_API_KEY) throw new AiError('الذكاء الاصطناعي غير مفعّل (CAIMEX_API_KEY فارغ)');
  const base = (env.CAIMEX_BASE_URL || DEFAULT_CAIMEX_BASE).replace(/\/+$/, '');
  let response: Response;
  try {
    response = await withTimeout(45_000, (signal) =>
      fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.CAIMEX_API_KEY}` },
        body: JSON.stringify({ model: env.CAIMEX_MODEL || DEFAULT_CAIMEX_MODEL, messages, max_tokens: maxTokens, temperature: 0.3 }),
      }),
    );
  } catch {
    throw new AiError('تعذّر الاتصال بخدمة Caimex. حاول مرة أخرى.');
  }
  const data = (await response.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[];
    error?: { message?: string } | string;
  } | null;
  if (!response.ok) {
    // 401 = wrong key, 402 = budget/credit, 429 = rate limit (https://api.caimex.ai/errors.md)
    console.warn(`caimex answered ${response.status}`);
    const hint = response.status === 401 ? 'المفتاح غير صحيح' : response.status === 402 ? 'الرصيد أو الميزانية انتهت' : response.status === 429 ? 'طلبات كثيرة، انتظر قليلاً' : `خطأ ${response.status}`;
    throw new AiError(`Caimex: ${hint}`);
  }
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new AiError('Caimex لم يرجع أي نص');
  return text;
}

/** Takes the first JSON value out of a model answer (models sometimes wrap it in ```json fences or prose). */
export function firstJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) return null;
  for (let end = body.length; end > start; end--) {
    const ch = body[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try {
      return JSON.parse(body.slice(start, end));
    } catch {
      // keep shrinking
    }
  }
  return null;
}

const menuRules = (ctx: { categories: string[]; currency: string }) =>
  'Answer with JSON only: {"products":[{"name":"...","description":"...","price":90,"category":"..."}]}. ' +
  `Rules: price = whole number in the shop currency (${ctx.currency}), no currency text. name = the item name as written, Arabic first if the menu has Arabic. ` +
  'description = the translated name and/or size/quantity if present, else empty. category = the menu section, in Arabic if available; ' +
  `prefer one of these existing categories when it fits: ${JSON.stringify(ctx.categories)}. ` +
  'Ignore delivery fees, phone numbers, addresses and titles. Never invent items or prices: if a price is unreadable, use 0 and add "review": true.';

/** Reads `{products:[...]}` or `[...]` out of a model answer and validates every row. */
export function productsFromAnswer(answer: string): ImportedProduct[] {
  const parsed = firstJson(answer) as { products?: unknown } | unknown[] | null;
  const list = Array.isArray(parsed) ? parsed : (parsed as { products?: unknown } | null)?.products;
  return cleanProducts(list);
}

export async function structureMenuWithAi(
  env: Env,
  rawText: string,
  ctx: { categories: string[]; currency: string },
): Promise<{ products: ImportedProduct[]; engine: 'caimex' | 'workers-ai' }> {
  const { text, engine } = await shopChat(
    env,
    [
      {
        role: 'system',
        content:
          'You turn the raw text of a small shop menu or price list (Arabic, Arabic dialects such as Moroccan Darija, French or English; ' +
          'it may come from OCR and be out of order) into products. ' +
          menuRules(ctx),
      },
      { role: 'user', content: rawText.slice(0, 12_000) },
    ],
    3000,
  );
  return { products: productsFromAnswer(text), engine };
}

/**
 * Menu photo -> products, in the owner dashboard (no PC tool). Workers AI vision model reads the picture and answers
 * JSON; if it answers plain text instead, the offline parser structures that text.
 */
export async function menuFromPhoto(
  env: Env,
  image: { base64: string; mime: string },
  ctx: { categories: string[]; currency: string },
): Promise<ImportedProduct[]> {
  const answer = await aiVision(
    env,
    image,
    'You read photos of small shop menus and price lists (Arabic, Moroccan Darija, French or English). ' + menuRules(ctx),
    'Read every item and its price on this menu photo. JSON only.',
  );
  const products = productsFromAnswer(answer);
  return products.length ? products : parseMenuText(answer);
}

export async function writeArabicDescription(
  env: Env,
  input: { name: string; category?: string; notes?: string; shopName: string; tagline?: string },
): Promise<string> {
  const { text: answer } = await shopChat(
    env,
    [
      {
        role: 'system',
        content:
          'أنت تكتب أوصاف منتجات قصيرة لمتجر صغير. اكتب بالعربية البسيطة، جملة أو جملتين، أقل من 220 حرفاً. ' +
          'بدون إيموجي، بدون مبالغة، بدون علامات تنصيص، ولا تخترع مكونات أو أوزاناً أو مدة صلاحية غير مذكورة في المعطيات. أرجع نص الوصف فقط.',
      },
      {
        role: 'user',
        content: `المتجر: ${input.shopName}${input.tagline ? ` (${input.tagline})` : ''}\nالمنتج: ${input.name}\nالقسم: ${input.category || 'غير محدد'}\nملاحظات صاحب المتجر: ${input.notes || 'لا شيء'}`,
      },
    ],
    300,
  );
  return answer.replace(/^["«“]+|["»”]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

// ---------------------------------------------------------------- 4. Voice notes -> text

/**
 * Voice note -> text. Default: Workers AI Whisper (no key). Cohere only if its optional key is set (Whisper is the
 * fallback when Cohere fails). Returns null when nothing could transcribe it; the audio is forwarded anyway.
 */
export async function transcribeVoice(
  env: Env,
  audio: ArrayBuffer,
  filename: string,
  mimeType: string,
): Promise<{ text: string | null; reason?: string }> {
  const language = env.COHERE_LANGUAGE || 'ar';
  if (env.COHERE_API_KEY) {
    const text = await transcribeWithCohere(env, audio, filename, mimeType);
    if (text !== null) return { text };
  }
  try {
    return { text: await aiTranscribe(env, audio, language) };
  } catch (error) {
    if (error instanceof AiQuotaError) return { text: null, reason: 'سالات الحصة ديال اليوم ديال التفريغ النصي، غترجع غدا. سمع التسجيل.' };
    if (error instanceof AiUnavailable) return { text: null, reason: 'التفريغ النصي غير متاح هنا، سمع التسجيل.' };
    return { text: null, reason: 'تعذّر التفريغ النصي هذه المرة، سمع التسجيل.' };
  }
}

// Optional override: Cohere Transcribe

const MAX_VOICE_BYTES = 20 * 1024 * 1024; // Telegram getFile limit for bots (Cohere accepts up to 25 MB)

/** Downloads a Telegram file into memory. Never logs the URL (it contains the bot token). */
export async function downloadTelegramFile(env: Env, fileId: string): Promise<{ bytes: ArrayBuffer; path: string } | null> {
  if (!env.BOT_TOKEN) return null;
  const base = telegramBase(env);
  try {
    const info = (await (
      await withTimeout(15_000, (signal) =>
        fetch(`${base}/bot${env.BOT_TOKEN}/getFile`, {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ file_id: fileId }),
        }),
      )
    ).json()) as { ok: boolean; result?: { file_path?: string; file_size?: number } };
    const path = info.result?.file_path;
    if (!info.ok || !path || (info.result?.file_size ?? 0) > MAX_VOICE_BYTES) return null;
    const file = await withTimeout(30_000, (signal) => fetch(`${base}/file/bot${env.BOT_TOKEN}/${path}`, { signal }));
    if (!file.ok) return null;
    return { bytes: await file.arrayBuffer(), path };
  } catch {
    console.warn('telegram file download failed');
    return null;
  }
}

/** Sends audio to Cohere's Audio Transcriptions API. Returns the text, or null when off/failed. */
export async function transcribeWithCohere(env: Env, audio: ArrayBuffer, filename: string, mimeType = 'audio/ogg'): Promise<string | null> {
  if (!env.COHERE_API_KEY) return null;
  const form = new FormData();
  form.set('model', env.COHERE_TRANSCRIBE_MODEL || DEFAULT_COHERE_MODEL);
  form.set('language', env.COHERE_LANGUAGE || 'ar');
  form.set('file', new File([audio], filename, { type: mimeType }));
  const base = (env.COHERE_BASE_URL || 'https://api.cohere.com').replace(/\/+$/, '');
  try {
    const response = await withTimeout(60_000, (signal) =>
      fetch(`${base}/v2/audio/transcriptions`, {
        method: 'POST',
        signal,
        headers: { authorization: `Bearer ${env.COHERE_API_KEY}` },
        body: form,
      }),
    );
    if (!response.ok) {
      console.warn(`cohere transcription answered ${response.status}`);
      return null;
    }
    const data = (await response.json()) as { text?: string };
    return typeof data.text === 'string' ? data.text.trim() : null;
  } catch {
    console.warn('cohere transcription: network error or timeout');
    return null;
  }
}
