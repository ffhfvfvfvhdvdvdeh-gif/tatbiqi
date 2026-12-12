import { Hono, type Context } from 'hono';
import { eq, isNull, and } from 'drizzle-orm';
import { orders, ORDER_STATUSES, type OrderStatus } from '../db/schema';
import type { AppEnv } from '../env';
import { isAdminId } from '../auth';
import { adminIds, botApi, sendMessage, STATUS_LABELS } from '../telegram';
import { downloadTelegramFile, transcribeVoice } from '../combo/integrations';
import { randomToken, getSettings } from './store';
import { changeOrderStatus } from './admin';

interface AudioFile {
  file_id: string;
  duration?: number;
  mime_type?: string;
  file_size?: number;
  file_name?: string;
}

interface Message {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number; first_name: string; last_name?: string; username?: string };
  text?: string;
  voice?: AudioFile;
  audio?: AudioFile;
}

interface Update {
  message?: Message;
  callback_query?: {
    id: string;
    from: { id: number };
    data?: string;
    message?: { chat: { id: number }; message_id: number; text?: string };
  };
}

export const bot = new Hono<AppEnv>();

/** Telegram calls this for every message the bot receives (registered by `npm run bot:setup`). */
bot.post('/webhook', async (c) => {
  if (!c.env.WEBHOOK_SECRET || c.req.header('X-Telegram-Bot-Api-Secret-Token') !== c.env.WEBHOOK_SECRET) {
    return c.text('forbidden', 403);
  }
  const update = await c.req.json<Update>();
  const origin = new URL(c.req.url).origin;

  try {
    const message = update.message;
    if (message?.text && message.chat.type === 'private' && message.from) {
      await onMessage(c, origin, message.chat.id, message.from.id, message.text);
    } else if ((message?.voice || message?.audio) && message.chat.type === 'private' && message.from) {
      // Built-in add-on: voice note -> text (Workers AI Whisper, no key) -> owner. Answer Telegram at once, work in the background.
      c.executionCtx.waitUntil(onVoice(c, message).catch(() => console.warn('voice note handling failed')));
    } else if (update.callback_query) {
      await onButton(c, update.callback_query);
    }
  } catch (error) {
    // Always answer 200, otherwise Telegram keeps re-sending the same update.
    console.error('bot update failed', error);
  }
  return c.json({ ok: true });
});

async function onMessage(c: Context<AppEnv>, origin: string, chatId: number, userId: number, text: string) {
  const env = c.env;
  const [command, payload] = text.trim().split(/\s+/, 2);
  const isAdmin = isAdminId(env, userId);

  if (command === '/start' && payload?.startsWith('o_')) {
    // "Follow your order on Telegram" from the website: link the order to this chat.
    const token = payload.slice(2);
    const [order] = await c
      .get('db')
      .update(orders)
      .set({ telegramChatId: String(chatId) })
      .where(and(eq(orders.token, token), isNull(orders.telegramChatId)))
      .returning();
    if (order) {
      return sendMessage(env, chatId, `تم ربط طلبك #${order.id}. سنرسل لك هنا كل تحديث.\nالحالة الآن: ${STATUS_LABELS[order.status]}`, [
        [{ text: 'تفاصيل الطلب', web_app: { url: `${origin}/o/${order.token}` } }],
      ]);
    }
  }

  if (command === '/admin') {
    if (!isAdmin) return sendMessage(env, chatId, 'هذا الأمر لصاحب المتجر فقط.');
    const code = randomToken(24);
    await env.KV.put(`login:${code}`, String(userId), { expirationTtl: 600 });
    return sendMessage(env, chatId, 'رابط دخول لوحة التحكم من المتصفح. صالح لمدة 10 دقائق ولمرة واحدة:', [
      [{ text: 'فتح لوحة التحكم في المتصفح', url: `${origin}/admin/login#code=${code}` }],
    ]);
  }

  const { name } = await getSettings(c);
  if (isAdmin) {
    // Owners get "Dashboard" next to the message box; everyone else keeps the default "Shop" button.
    await botApi(env, 'setChatMenuButton', {
      chat_id: chatId,
      menu_button: { type: 'web_app', text: 'لوحة التحكم', web_app: { url: `${origin}/admin` } },
    });
    return sendMessage(env, chatId, `أهلاً بك في إدارة ${name}.\nستصلك الطلبات الجديدة هنا. للدخول من الكمبيوتر اكتب /admin`, [
      [{ text: 'لوحة التحكم', web_app: { url: `${origin}/admin` } }],
      [{ text: 'المتجر', web_app: { url: origin } }],
    ]);
  }
  return sendMessage(env, chatId, `أهلاً بك في ${name} 👋\nاضغط الزر لتتصفح المنتجات وتطلب.`, [
    [{ text: 'افتح المتجر', web_app: { url: origin } }],
  ]);
}

async function onButton(c: Context<AppEnv>, query: NonNullable<Update['callback_query']>) {
  const env = c.env;
  const [kind, id, status] = (query.data ?? '').split(':');
  if (kind !== 'st' || !isAdminId(env, query.from.id) || !ORDER_STATUSES.includes(status as OrderStatus)) {
    return botApi(env, 'answerCallbackQuery', { callback_query_id: query.id, text: 'غير مسموح' });
  }
  const order = await changeOrderStatus(c, Number(id), status as OrderStatus);
  await botApi(env, 'answerCallbackQuery', {
    callback_query_id: query.id,
    text: order ? `الطلب #${id}: ${STATUS_LABELS[order.status]}` : 'الطلب غير موجود',
  });
  if (order && query.message) {
    // Replace the confirm/cancel buttons with the new status so nobody presses them twice.
    await botApi(env, 'editMessageText', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      text: `${query.message.text ?? ''}\n\nالحالة: ${STATUS_LABELS[order.status]}`,
      reply_markup: {
        inline_keyboard: [[{ text: 'فتح الطلب', web_app: { url: `${new URL(c.req.url).origin}/admin/orders/${order.id}` } }]],
      },
    });
  }
}

/** Whisper (Workers AI) and Cohere both take OGG/Opus voice notes, MP3, WAV and FLAC. Other files are forwarded only. */
const TRANSCRIBABLE = /^audio\/(ogg|opus|mpeg|mp3|mpga|mp4|m4a|x-m4a|aac|wav|x-wav|flac|x-flac|webm)$/;

function duration(seconds = 0) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function onVoice(c: Context<AppEnv>, message: Message) {
  const env = c.env;
  const from = message.from!;
  const file = (message.voice ?? message.audio)!;
  const mime = file.mime_type ?? (message.voice ? 'audio/ogg' : '');
  const isAdmin = isAdminId(env, from.id);

  let transcript: string | null = null;
  let reason = '';
  if (!TRANSCRIBABLE.test(mime)) reason = 'صيغة الملف لا تُحوَّل إلى نص، استمع للتسجيل.';
  else {
    const downloaded = await downloadTelegramFile(env, file.file_id);
    if (!downloaded) reason = 'تعذّر تحميل التسجيل من تيليجرام.';
    else {
      const result = await transcribeVoice(env, downloaded.bytes, message.voice ? 'voice.ogg' : file.file_name || 'audio', mime);
      transcript = result.text;
      if (transcript === null) reason = result.reason ?? 'تعذّر التفريغ النصي هذه المرة، استمع للتسجيل.';
      else if (!transcript) {
        transcript = null;
        reason = 'لم يُلتقط أي كلام في التسجيل.';
      }
    }
  }

  const body = transcript
    ? `النص (آلي، قد لا يكون دقيقاً مع الدارجة):\n«${transcript.slice(0, 3500)}»`
    : reason;

  if (isAdmin) {
    // The owner testing the feature: just answer with the text.
    await sendMessage(env, message.chat.id, body);
    return;
  }

  await sendMessage(env, message.chat.id, 'وصلتنا رسالتك الصوتية، سنرد عليك قريباً. شكراً لك.');
  const who = [from.first_name, from.last_name].filter(Boolean).join(' ');
  const header = `رسالة صوتية من ${who}${from.username ? ` (@${from.username})` : ''} · ${duration(file.duration)}\nمعرّف تيليجرام: ${from.id}`;
  const targets = env.OWNER_CHAT_ID ? [env.OWNER_CHAT_ID] : adminIds(env);
  for (const target of targets) {
    // The audio itself, so the owner can always listen to the original.
    await botApi(env, 'forwardMessage', { chat_id: target, from_chat_id: message.chat.id, message_id: message.message_id });
    await sendMessage(env, target, `${header}\n\n${body}`);
  }
}
