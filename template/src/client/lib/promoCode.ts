// A promo or referral code the customer came with (a shared link like /?ref=R7KQ2MX), kept until checkout.
const KEY = 'promo:code';

export function savedPromoCode(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberPromoCode(code: string) {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  if (!clean) return;
  try {
    localStorage.setItem(KEY, clean);
  } catch {
    // storage blocked: the customer can still type it
  }
}

export function forgetPromoCode() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Reads ?ref= or ?code= from the address once (call at start). */
export function capturePromoFromUrl() {
  const params = new URLSearchParams(location.search);
  const code = params.get('ref') || params.get('code');
  if (code) rememberPromoCode(code);
}
