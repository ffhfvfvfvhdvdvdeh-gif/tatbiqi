import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { sign, verify } from 'hono/jwt';
import type { AppEnv, Env, Session } from './env';

export const ADMIN_COOKIE = 'admin_session';
const SESSION_DAYS = 7;

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

const encoder = new TextEncoder();

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data));
}

const toHex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Checks that initData really comes from Telegram for this bot (the official HMAC check) and is fresh.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export async function verifyInitData(initData: string, botToken: string, maxAgeSeconds = 24 * 60 * 60) {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = await hmac(encoder.encode('WebAppData'), botToken);
  const expected = toHex(await hmac(secret, dataCheckString));
  if (!sameString(expected, hash)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSeconds) return null;

  try {
    const user = JSON.parse(params.get('user') ?? '') as TelegramUser;
    return typeof user?.id === 'number' ? user : null;
  } catch {
    return null;
  }
}

/** Short fingerprint of the owner password, kept in the session so a new password signs old devices out. */
export async function passwordFingerprint(password: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`tatbiqi-admin:${password}`));
  return toHex(digest).slice(0, 16);
}

/** Compares the typed password with the ADMIN_PASSWORD secret without leaking timing. */
export async function checkAdminPassword(env: Env, typed: string): Promise<boolean> {
  if (!env.ADMIN_PASSWORD || !typed) return false;
  const [a, b] = await Promise.all([passwordFingerprint(typed.trim()), passwordFingerprint(env.ADMIN_PASSWORD.trim())]);
  return sameString(a, b);
}

export function isAdminId(env: Env, telegramId: string | number): boolean {
  const ids = (env.ADMIN_IDS ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  return ids.includes(String(telegramId));
}

export async function createSession(env: Env, session: Session): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 24 * 60 * 60;
  return sign({ ...session, exp }, env.SESSION_SECRET, 'HS256');
}

/** Admin sessions in a normal browser live in an HttpOnly cookie that page scripts can't read. */
export async function setAdminCookie(c: Context<AppEnv>, session: Session) {
  setCookie(c, ADMIN_COOKIE, await createSession(c.env, session), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export const clearAdminCookie = (c: Context<AppEnv>) => deleteCookie(c, ADMIN_COOKIE, { path: '/' });

/** Reads the session from `Authorization: Bearer` (inside Telegram) or the admin cookie (website). */
export async function loadSession(c: Context<AppEnv>, next: Next) {
  const header = c.req.header('Authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : getCookie(c, ADMIN_COOKIE);
  let session: Session | null = null;
  if (token) {
    try {
      const payload = (await verify(token, c.env.SESSION_SECRET, 'HS256')) as unknown as Session;
      // An admin removed from ADMIN_IDS loses access right away, even with a valid token.
      let stillAdmin = payload.role !== 'admin' || !payload.tg || isAdminId(c.env, payload.tg);
      // A password login stops working once ADMIN_PASSWORD is changed or removed.
      if (payload.role === 'admin' && payload.pw) {
        stillAdmin = Boolean(c.env.ADMIN_PASSWORD) && payload.pw === (await passwordFingerprint(c.env.ADMIN_PASSWORD!.trim()));
      }
      if (stillAdmin) session = { role: payload.role, tg: payload.tg, cid: payload.cid, pw: payload.pw };
    } catch {
      session = null;
    }
  }
  c.set('session', session);
  await next();
}

export async function requireAdmin(c: Context<AppEnv>, next: Next) {
  if (c.get('session')?.role !== 'admin') return c.json({ error: 'سجّل الدخول كمدير أولاً' }, 401);
  await next();
}
