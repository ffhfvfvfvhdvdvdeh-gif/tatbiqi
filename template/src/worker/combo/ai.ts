// Cloudflare Workers AI through the `AI` binding (wrangler.jsonc → "ai": { "binding": "AI" }).
// Zero setup for the shop owner: no key, no account; it runs on the Cloudflare account the shop is deployed on and
// uses its free daily allocation (10,000 Neurons/day, resets at 00:00 UTC). Every caller has a no-AI fallback.
// Pure module (type-only imports) so `node --test` can exercise it with a fake binding.
// Docs: https://developers.cloudflare.com/workers-ai/configuration/bindings/
//       https://developers.cloudflare.com/workers-ai/platform/pricing/ (free allocation)
//       https://developers.cloudflare.com/workers-ai/platform/errors/ (3036 = daily free allocation used up)
import type { AiBinding } from '../env';

/** Google Gemma 4 (26B MoE, 4B active): multilingual incl. Arabic, reads images, cheap per token. */
export const DEFAULT_TEXT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const DEFAULT_VISION_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const DEFAULT_STT_MODEL = '@cf/openai/whisper-large-v3-turbo';

interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AiEnv {
  AI?: AiBinding;
  AI_MOCK?: string;
  AI_TEXT_MODEL?: string;
  AI_VISION_MODEL?: string;
  AI_STT_MODEL?: string;
  DEV_LOGIN?: string;
  KV?: KvLike;
}

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];
};

/** No binding (not configured, or local dev without remote bindings). */
export class AiUnavailable extends Error {
  constructor() {
    super('الذكاء الاصطناعي غير متاح هنا');
  }
}
/** The free daily allocation is used up; it comes back after 00:00 UTC. */
export class AiQuotaError extends Error {
  constructor() {
    super('سالات الحصة المجانية ديال اليوم، غترجع غدا');
  }
}
/** Anything else (model busy, bad answer...). */
export class AiFailed extends Error {}

/** The binding to use: a fake one when AI_MOCK=1 (local tries only), otherwise env.AI. */
export function resolveAi(env: AiEnv): AiBinding | null {
  if (env.AI_MOCK === '1') return mockAi;
  return env.AI ?? null;
}

const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const QUOTA_KEY = () => `ai:quota:${utcDay()}`;
const FAIL_KEY = 'ai:fail';
/** Seller PC only (DEV_LOGIN=1): set after a real Workers AI answer (npm run dev:ai), so the page can say «خدامة». */
const DEV_OK_KEY = 'ai:dev-ok';

/** Seconds until the next 00:00 UTC (when Workers AI resets the free allocation), at least 60. */
export function secondsToUtcMidnight(now = Date.now()) {
  const next = Math.floor(now / 86_400_000 + 1) * 86_400_000;
  return Math.max(60, Math.ceil((next - now) / 1000));
}

export async function quotaUsedUp(env: AiEnv) {
  if (!env.KV) return false;
  return (await env.KV.get(QUOTA_KEY()).catch(() => null)) === '1';
}

/** Error 3036 "You have used up your daily free allocation of 10,000 neurons" (HTTP 429). */
export function isQuotaError(error: unknown) {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /\b3036\b|daily free allocation|used up your daily/i.test(text);
}

async function remember(env: AiEnv, outcome: 'ok' | 'fail' | 'quota') {
  if (!env.KV) return;
  try {
    if (outcome === 'quota') await env.KV.put(QUOTA_KEY(), '1', { expirationTtl: secondsToUtcMidnight() + 60 });
    else if (outcome === 'fail') await env.KV.put(FAIL_KEY, String(Date.now()), { expirationTtl: 3600 });
    else {
      if (await env.KV.get(FAIL_KEY)) await env.KV.delete(FAIL_KEY); // one write only when it changes
      if (env.DEV_LOGIN === '1' && env.AI_MOCK !== '1') await env.KV.put(DEV_OK_KEY, '1', { expirationTtl: 3600 });
    }
  } catch {
    // Bookkeeping must never break the feature.
  }
}

/** Runs a model, turning the documented quota error into AiQuotaError. Never logs inputs (they can be private). */
async function run(env: AiEnv, model: string, inputs: Record<string, unknown>) {
  const ai = resolveAi(env);
  if (!ai) throw new AiUnavailable();
  if (await quotaUsedUp(env)) throw new AiQuotaError();
  try {
    const out = await ai.run(model, inputs);
    await remember(env, 'ok');
    return out;
  } catch (error) {
    if (isQuotaError(error)) {
      await remember(env, 'quota');
      throw new AiQuotaError();
    }
    // Local dev without remote bindings: the binding object exists but cannot run (not an outage).
    if (error instanceof Error && /run remotely|remote bindings|not logged in|CLOUDFLARE_API_TOKEN/i.test(error.message)) throw new AiUnavailable();
    await remember(env, 'fail');
    console.warn(`workers ai ${model} failed: ${error instanceof Error ? error.message.slice(0, 160) : 'unknown error'}`);
    throw new AiFailed('تعذّر استعمال الذكاء الاصطناعي هذه المرة');
  }
}

/** Text out of any Workers AI chat answer: `{response}` (classic models) or OpenAI-style `{choices}` (newer ones). */
export function extractText(out: unknown): string {
  if (typeof out === 'string') return stripThinking(out);
  if (!out || typeof out !== 'object') return '';
  const o = out as { response?: unknown; choices?: { message?: { content?: unknown } }[]; result?: unknown };
  if (typeof o.response === 'string') return stripThinking(o.response);
  if (o.response && typeof o.response === 'object') return JSON.stringify(o.response); // JSON mode
  const content = o.choices?.[0]?.message?.content;
  if (typeof content === 'string') return stripThinking(content);
  if (Array.isArray(content)) return stripThinking(content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join(''));
  if (o.result) return extractText(o.result);
  return '';
}

const stripThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

/** Reasoning models think first by default; for short shop texts we switch it off (faster, fewer Neurons). */
const supportsThinkingSwitch = (model: string) => /gemma-4|qwen3|glm-4\.7/.test(model);

export async function aiChat(env: AiEnv, messages: ChatMessage[], opts: { maxTokens: number; temperature?: number; model?: string }) {
  const model = opts.model || env.AI_TEXT_MODEL || DEFAULT_TEXT_MODEL;
  const inputs: Record<string, unknown> = { messages, max_tokens: opts.maxTokens, temperature: opts.temperature ?? 0.3 };
  if (supportsThinkingSwitch(model)) inputs.chat_template_kwargs = { enable_thinking: false };
  const text = extractText(await run(env, model, inputs));
  if (!text) throw new AiFailed('الذكاء الاصطناعي لم يرجع أي نص');
  return text;
}

/** One image + instructions to a vision model (OpenAI-style image_url with a base64 data URL). */
export async function aiVision(env: AiEnv, image: { base64: string; mime: string }, system: string, prompt: string, maxTokens = 3000) {
  const model = env.AI_VISION_MODEL || DEFAULT_VISION_MODEL;
  return aiChat(
    env,
    [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
        ],
      },
    ],
    { maxTokens, model, temperature: 0.1 },
  );
}

/** Whisper large v3 turbo takes the audio as a base64 string; Telegram OGG/Opus voice notes go in as they are. */
export async function aiTranscribe(env: AiEnv, audio: ArrayBuffer, language = 'ar') {
  const model = env.AI_STT_MODEL || DEFAULT_STT_MODEL;
  const out = (await run(env, model, {
    audio: toBase64(audio),
    task: 'transcribe',
    ...(language && language !== 'auto' ? { language } : {}),
    vad_filter: true,
  })) as { text?: unknown } | null;
  return typeof out?.text === 'string' ? out.text.trim() : '';
}

export function toBase64(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

// ---------------------------------------------------------------- status shown on «الإضافات»

export type AiState = 'on' | 'quota' | 'error' | 'local' | 'mock' | 'off';

/** On/off only, never a key. `local` = running on the seller's PC, where Workers AI is not reachable offline. */
export async function aiState(env: AiEnv): Promise<AiState> {
  if (env.AI_MOCK === '1') return 'mock';
  const dev = env.DEV_LOGIN === '1';
  if (await quotaUsedUp(env)) return 'quota';
  const recentFail = env.KV ? Boolean(await env.KV.get(FAIL_KEY).catch(() => null)) : false;
  if (!env.AI) return dev ? 'local' : 'off';
  if (dev) {
    // On the seller's PC the binding object exists but only reaches Cloudflare with `npm run dev:ai`.
    const devOk = env.KV ? Boolean(await env.KV.get(DEV_OK_KEY).catch(() => null)) : false;
    return devOk && !recentFail ? 'on' : 'local';
  }
  if (recentFail) return 'error';
  return 'on';
}

// ---------------------------------------------------------------- local fake (AI_MOCK=1 in .dev.vars only)

function lastUserText(inputs: Record<string, unknown>) {
  const messages = (inputs.messages as ChatMessage[] | undefined) ?? [];
  const last = [...messages].reverse().find((m) => m.role === 'user');
  if (!last) return '';
  return typeof last.content === 'string' ? last.content : last.content.map((p) => ('text' in p ? p.text : '')).join(' ');
}

/** Deterministic answers in the same shapes as the real models, clearly marked as local fakes. */
export const mockAi: AiBinding = {
  async run(model, inputs) {
    if (/whisper/.test(model)) return { text: '(تجربة محلية) السلام، بغيت نطلب جوج كيلو ديال الشباكية للقنيطرة' };
    const user = lastUserText(inputs);
    const system = String((inputs.messages as ChatMessage[] | undefined)?.find((m) => m.role === 'system')?.content ?? '');
    const hasImage = JSON.stringify(inputs.messages ?? '').includes('image_url');
    let content: string;
    if (hasImage) {
      content = JSON.stringify({
        products: [
          { name: 'شباكية بالعسل', description: 'Chebakia au miel (1 kg)', price: 90, category: 'حلويات تقليدية' },
          { name: 'غريبة اللوز', description: 'Ghriba aux amandes', price: 75, category: 'حلويات تقليدية' },
          { name: 'أتاي بالنعناع', description: '', price: 15, category: 'مشروبات' },
        ],
      });
    } else if (/"products"/.test(system)) {
      const products = user
        .split('\n')
        .map((line) => line.trim())
        .map((line) => ({ line, m: line.match(/(\d+)\s*(?:درهم|dh|mad)?\s*$/i) }))
        .filter((x) => x.m)
        .map(({ line, m }) => ({ name: line.slice(0, m!.index).replace(/[.\s:-]+$/, '').trim(), description: '', price: Number(m![1]), category: 'عام' }))
        .filter((p) => p.name.length > 1);
      content = JSON.stringify({ products });
    } else if (/دارجة|Darija/i.test(system)) {
      content = '(تجربة محلية) السيمانة كانت مزيانة: الطلبات طالعين، والشباكية هي اللي كتبيع بزاف. وجّد منها كثر قبل الويكاند، وجرّب عرض صغير على السلعة اللي واقفة.';
    } else {
      const name = user.match(/المنتج:\s*(.+)/)?.[1]?.trim() ?? 'المنتج';
      content = `(تجربة محلية) ${name} محضّر بعناية بمكونات طرية، مناسب للضيافة والمناسبات.`;
    }
    return { choices: [{ message: { role: 'assistant', content } }] };
  },
};
