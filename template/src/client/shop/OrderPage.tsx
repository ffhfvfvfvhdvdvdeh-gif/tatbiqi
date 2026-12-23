import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useApp } from '../state';
import { Notice, Spinner } from '../components/ui';
import { CheckIcon, GiftIcon, TelegramIcon, WhatsAppIcon } from '../components/icons';
import { api } from '../lib/api';
import { dateTime, money, STATUS_LABELS, type OrderStatus } from '../lib/format';
import { inTelegram, openExternal, openTelegramLink } from '../lib/telegram';
import type { Order, OrderItem } from '../types';

type PublicOrder = Omit<Order, 'receiptKey' | 'telegramChatId'> & { followsOnTelegram: boolean };
interface Referral {
  code: string;
  friend: string;
  reward: string;
  minOrder: number;
  rewards: { code: string; label: string; expiresAt: number | null; used: boolean; minOrder: number }[];
}
type Result = { order: PublicOrder; items: OrderItem[]; referral: Referral | null; whatsappUrl: string | null };

const STEPS: OrderStatus[] = ['new', 'confirmed', 'shipping', 'delivered'];

export function OrderPage() {
  const { token } = useParams();
  const [search] = useSearchParams();
  const { data } = useApp();
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Result>(`/orders/${token}`).then(setResult, (e) => setError(e.message));
  }, [token]);

  // WhatsApp mode, right after checkout: open WhatsApp once by itself (the button below stays for a second try).
  const waStep = Boolean(search.get('new') && search.get('wa') && result?.whatsappUrl);
  useEffect(() => {
    if (!waStep || !result?.whatsappUrl) return;
    const flag = `wa-opened:${token}`;
    try {
      if (sessionStorage.getItem(flag)) return;
      sessionStorage.setItem(flag, '1');
    } catch {
      return;
    }
    const timer = setTimeout(() => openExternal(result.whatsappUrl!), 1200);
    return () => clearTimeout(timer);
  }, [waStep, result?.whatsappUrl, token]);

  if (error) return <main className="mx-auto max-w-md px-4 py-16"><Notice tone="error">{error}</Notice></main>;
  if (!result) return <Spinner />;

  const { order, items, referral } = result;
  const { currency, botUsername, whatsapp } = data!.store;
  const stepIndex = STEPS.indexOf(order.status);

  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      {waStep && (
        <section className="mb-6 rounded-2xl bg-card p-5 text-center ring-1 ring-line" data-testid="wa-success">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-bean/10 text-bean">
            <CheckIcon />
          </span>
          <h2 className="mt-3 text-xl font-bold">تسجل الطلب ديالك رقم #{order.id}</h2>
          <p className="mt-2 leading-relaxed text-ink/80">باقي خطوة وحدة: صيفط الطلب للمتجر فواتساب باش يتأكد. الرسالة مكتوبة، غير ضغط «إرسال».</p>
          <button
            onClick={() => openExternal(result.whatsappUrl!)}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#1FA855] px-5 font-semibold text-white"
          >
            <WhatsAppIcon /> صيفط الطلب فواتساب
          </button>
          <p className="mt-2 text-xs text-muted">إلا ما تحلّش واتساب بوحدو، ضغط على الزر.</p>
        </section>
      )}
      {search.get('new') && !waStep && (
        <div className="mb-6 flex items-center gap-3 rounded-2xl bg-bean px-4 py-4 text-white">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/20">
            <CheckIcon />
          </span>
          <div>
            <p className="font-semibold">وصلنا طلبك</p>
            <p className="text-sm opacity-90">سنتواصل معك لتأكيده قريباً.</p>
          </div>
        </div>
      )}

      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          طلب <span className="price">#{order.id}</span>
        </h1>
        <span className="text-sm text-muted">{dateTime(order.createdAt)}</span>
      </div>

      {order.status === 'cancelled' ? (
        <div className="mt-5">
          <Notice tone="error">تم إلغاء هذا الطلب. للاستفسار تواصل مع المتجر.</Notice>
        </div>
      ) : (
        <ol className="mt-6 grid grid-cols-4 gap-1.5" aria-label="حالة الطلب">
          {STEPS.map((step, i) => (
            <li key={step} aria-current={i === stepIndex ? 'step' : undefined}>
              <span className={`block h-1.5 rounded-full ${i <= stepIndex ? 'bg-brand' : 'bg-ink/10'}`} />
              <span className={`mt-2 block text-xs sm:text-sm ${i === stepIndex ? 'font-semibold text-ink' : 'text-muted'}`}>{STATUS_LABELS[step]}</span>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 flex flex-col gap-2">
        {botUsername && !order.followsOnTelegram && !inTelegram && (
          <button
            onClick={() => openTelegramLink(`https://t.me/${botUsername}?start=o_${order.token}`)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#229ED9] px-5 font-semibold text-white"
          >
            <TelegramIcon /> تابع طلبك على تيليجرام
          </button>
        )}
        {order.followsOnTelegram && <p className="text-center text-sm text-muted">سيصلك كل تحديث لهذا الطلب على تيليجرام.</p>}
        {whatsapp && !waStep && (
          <a
            href={`https://wa.me/${whatsapp.replace(/^\+/, '')}?text=${encodeURIComponent(`استفسار عن الطلب #${order.id}`)}`}
            target="_blank"
            rel="noopener"
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-card px-5 font-semibold ring-1 ring-line"
          >
            <WhatsAppIcon className="text-[#1FA855]" /> تواصل مع المتجر
          </a>
        )}
      </div>

      <section className="mt-6 card p-4">
        <h2 className="font-semibold">المنتجات</h2>
        <ul className="mt-3 space-y-1.5 text-sm">
          {items.map((item) => (
            <li key={item.id} className="flex justify-between gap-3">
              <span className="text-muted">
                {item.name}
                {(item.size || item.color) && ` (${[item.size, item.color].filter(Boolean).join('، ')})`} × {item.qty}
              </span>
              <span className="price shrink-0">{money(item.price * item.qty, currency)}</span>
            </li>
          ))}
          {!!order.promoDiscount && (
            <li className="flex justify-between gap-3 text-sale">
              <span>وفّرت مع {order.promoName || 'التخفيض'}</span>
              <span className="price">{money(order.promoDiscount, currency)}</span>
            </li>
          )}
          {!!order.codeDiscount && (
            <li className="flex justify-between gap-3 text-bean">
              <span>
                الكود <span dir="ltr">{order.code}</span>
              </span>
              <span className="price">− {money(order.codeDiscount, currency)}</span>
            </li>
          )}
          <li className="flex justify-between gap-3">
            <span className="text-muted">التوصيل</span>
            <span className="price">{order.deliveryFee ? money(order.deliveryFee, currency) : 'مجاني'}</span>
          </li>
        </ul>
        <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <span className="font-semibold">الإجمالي</span>
          <span className="price text-xl font-bold">{money(order.total, currency)}</span>
        </div>
      </section>

      <section className="mt-4 space-y-1 rounded-3xl bg-card p-4 text-sm leading-relaxed ring-1 ring-line/70">
        <h2 className="mb-2 text-base font-semibold">التوصيل إلى</h2>
        <p>{order.name}</p>
        <p dir="ltr" className="text-end">{order.phone}</p>
        <p className="text-muted">{order.address}</p>
        <p className="pt-1 text-muted">الدفع: {order.payment === 'cod' ? 'عند الاستلام' : 'تحويل'}</p>
      </section>

      {referral && <ReferralCard referral={referral} currency={currency} />}

      <Link to="/" className="mt-6 block text-center font-semibold text-brand">
        متابعة التسوق
      </Link>
    </main>
  );
}

/** Referral: the customer's personal code to share, and the reward codes earned when friends order. */
function ReferralCard({ referral, currency }: { referral: Referral; currency: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/?ref=${referral.code}`;
  const message = `جرّب هاد المتجر، وخود ${referral.friend} فأول طلب بالكود ${referral.code}: ${link}`;
  return (
    <section className="mt-4 rounded-3xl border border-brand/25 bg-brand/[0.05] p-4" aria-label="كود الصحاب">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <GiftIcon width={20} height={20} className="text-brand" /> شارك وربح
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink/80">
        عطي هاد الكود لصحابك: كياخدو <b><bdi dir="ltr">{referral.friend}</bdi></b> فأول طلب
        {referral.minOrder ? ` (فوق ${money(referral.minOrder, currency)})` : ''}، ونتا كتاخد هدية <b><bdi dir="ltr">{referral.reward}</bdi></b> ملي يتأكد الطلب ديالهم.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="price rounded-xl bg-card px-4 py-2 text-lg tracking-widest ring-1 ring-line" dir="ltr" data-testid="share-code">
          {referral.code}
        </span>
        <button
          type="button"
          className="rounded-xl bg-card px-3 py-2 text-sm font-semibold ring-1 ring-line hover:ring-brand"
          onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}
        >
          {copied ? 'تنسخ ✓' : 'نسخ الرابط'}
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener"
          className="flex items-center gap-1.5 rounded-xl bg-[#1FA855] px-3 py-2 text-sm font-semibold text-white"
        >
          <WhatsAppIcon width={18} height={18} /> صيفطو فواتساب
        </a>
      </div>
      {referral.rewards.length > 0 && (
        <div className="mt-4 border-t border-brand/15 pt-3">
          <p className="text-sm font-semibold">الهدايا ديالك</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {referral.rewards.map((r) => (
              <li key={r.code} className="flex flex-wrap items-center justify-between gap-2">
                <span className="price" dir="ltr">
                  {r.code}
                </span>
                <bdi dir="ltr" className={r.used ? 'text-muted line-through' : 'font-semibold text-bean'}>{r.label}</bdi>
                <span className="text-xs text-muted">{r.used ? 'تستعمل' : r.expiresAt ? `صالح حتى ${dateTime(r.expiresAt)}` : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
