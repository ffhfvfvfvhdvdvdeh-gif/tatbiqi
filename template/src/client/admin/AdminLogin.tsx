import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useApp } from '../state';
import { Button, Notice, Spinner } from '../components/ui';
import { api } from '../lib/api';

interface Methods {
  password: boolean;
  telegram: boolean;
  dev: boolean;
}

/**
 * Website login for the owner.
 * - Password (ADMIN_PASSWORD secret): works without Telegram, keeps the owner signed in for 7 days on this device.
 * - Telegram (optional, when the bot is set up): /admin in the bot sends a one-time link to /admin/login#code=…
 */
export function AdminLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const { data } = useApp();
  const navigate = useNavigate();
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
  const [error, setError] = useState<string | null>(null);
  const [exchanging, setExchanging] = useState(Boolean(code));
  const [methods, setMethods] = useState<Methods | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Methods>('/auth/methods').then(setMethods, () => setMethods({ password: false, telegram: true, dev: false }));
    if (!code) return;
    // Remove the code from the address bar right away; it only works once anyway.
    history.replaceState(null, '', '/admin');
    api('/auth/admin-link', { json: { code } })
      .then(() => {
        navigate('/admin', { replace: true });
        onSignedIn();
      })
      .catch((e) => {
        setError(e.message);
        setExchanging(false);
      });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api('/auth/password', { json: { password } });
      onSignedIn();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (exchanging || !methods) return <Spinner label="جارٍ تسجيل الدخول…" />;

  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-items-center px-6">
      <div className="w-full space-y-5">
        <div>
          <p className="text-muted">{data?.store.name}</p>
          <h1 className="mt-1 font-[family-name:var(--font-display)] text-3xl font-bold">لوحة التحكم</h1>
        </div>

        {methods.password && (
          <form onSubmit={submit} className="card space-y-4 p-5">
            <label className="block">
              <span className="mb-1.5 block font-semibold">كلمة السر</span>
              <input
                className="field"
                type="password"
                dir="ltr"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus
              />
            </label>
            <Button type="submit" className="w-full" busy={busy} disabled={!password}>
              دخول
            </Button>
            <p className="text-xs text-muted">كتبقى مسجّل فهاد الجهاز 7 أيام.</p>
          </form>
        )}

        {methods.telegram && (
          <>
            {methods.password && <p className="text-center text-sm text-muted">ولا من تيليجرام:</p>}
            <ol className="list-inside list-decimal space-y-2 card p-5 leading-relaxed">
              <li>افتح بوت المتجر في تيليجرام.</li>
              <li>
                أرسل الأمر <bdi className="rounded bg-ink/5 px-1.5 py-0.5 font-mono" dir="ltr">/admin</bdi>
              </li>
              <li>اضغط الرابط الذي يرسله البوت. يفتح لوحة التحكم هنا مباشرة.</li>
            </ol>
          </>
        )}

        {!methods.password && !methods.telegram && !methods.dev && (
          <Notice tone="error">ما كاين حتى طريقة دخول مفعّلة. زيد السر ADMIN_PASSWORD فـ Cloudflare (شوف WA_MODE.md).</Notice>
        )}

        {error && <Notice tone="error">{error}</Notice>}

        {methods.dev && (
          <div className="space-y-2 border-t border-line pt-5">
            <Button
              variant="plain"
              className="w-full"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                await api('/auth/dev-login', { json: {} });
                onSignedIn();
              }}
            >
              دخول تجريبي (على جهازك فقط)
            </Button>
            <p className="text-center text-xs text-muted">يظهر هذا الزر أثناء التطوير على localhost فقط.</p>
          </div>
        )}
      </div>
    </main>
  );
}
