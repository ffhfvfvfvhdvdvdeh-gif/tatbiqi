import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useApp } from '../state';
import { Button, Field, Notice, ProductImage } from '../components/ui';
import { BankIcon, CashIcon, CheckIcon, CloseIcon, ImageIcon, TagIcon } from '../components/icons';
import { deliveryFor, money } from '../lib/format';
import { api } from '../lib/api';
import { haptic } from '../lib/telegram';
import { shrinkImage } from '../lib/image';
import { rememberOrder } from '../lib/myOrders';
import { FreeShippingBar } from './CartPage';
import { forgetPromoCode, savedPromoCode } from '../lib/promoCode';
import type { Quote } from '../types';

export const CITIES = [
  'الرياض', 'جدة', 'مكة المكرمة', 'المدينة المنورة', 'الدمام', 'الخبر', 'الظهران', 'الأحساء', 'الطائف', 'تبوك',
  'بريدة', 'عنيزة', 'حائل', 'أبها', 'خميس مشيط', 'جازان', 'نجران', 'الباحة', 'الجبيل', 'ينبع', 'القطيف', 'حفر الباطن',
  'سكاكا', 'عرعر', 'القريات', 'الخرج', 'الدوادمي', 'المجمعة',
];

const OTHER_CITY = 'أخرى';

/** 05xxxxxxxx / 5xxxxxxxx / 9665xxxxxxxx → +9665xxxxxxxx. Anything else is sent as typed. */
function normalizePhone(raw: string) {
  const digits = raw.replace(/[^\d+]/g, '');
  const bare = digits.replace(/^\+/, '');
  if (/^9665\d{8}$/.test(bare)) return `+${bare}`;
  if (/^05\d{8}$/.test(bare)) return `+966${bare.slice(1)}`;
  if (/^5\d{8}$/.test(bare)) return `+966${bare}`;
  return digits;
}
const displayPhone = (phone: string) => (/^\+9665\d{8}$/.test(phone) ? phone.slice(4) : phone);

export function CheckoutPage() {
  const { data, session, cartLines, subtotal, clearCart } = useApp();
  const navigate = useNavigate();
  const { store } = data!;
  const savedAddress = session.customer?.address ?? '';

  const [name, setName] = useState(session.user?.name ?? '');
  const [phone, setPhone] = useState(displayPhone(session.customer?.phone ?? ''));
  const [useSaved, setUseSaved] = useState(Boolean(savedAddress));
  const [city, setCity] = useState('');
  const [otherCity, setOtherCity] = useState('');
  const [district, setDistrict] = useState('');
  const [details, setDetails] = useState('');
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState<'cod' | 'transfer'>('cod');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const placed = useRef(false);
  // Promo / referral code: typed here, or kept from a shared link (?ref=CODE).
  const [codeInput, setCodeInput] = useState(savedPromoCode);
  const [code, setCode] = useState(savedPromoCode);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const chosenCityForQuote = useSaved ? '' : city === OTHER_CITY ? otherCity.trim() : city;
  const cartKey = cartLines.map(({ key, qty }) => `${key}:${qty}`).join(',');

  // The server's own prices: timed sales, the code check and the delivery fee for the chosen city.
  useEffect(() => {
    if (!cartKey) return;
    let live = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      api<{ quote: Quote }>('/quote', {
        json: {
          items: cartLines.map(({ product, qty, size, color }) => ({ id: product.id, qty, size, color })),
          code,
          phone: normalizePhone(phone),
          city: chosenCityForQuote,
        },
      })
        .then((r) => live && setQuote(r.quote))
        .catch(() => live && setQuote(null))
        .finally(() => live && setQuoting(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartKey, code, chosenCityForQuote, phone.length >= 9 ? normalizePhone(phone) : '']);

  useEffect(() => () => void (receiptPreview && URL.revokeObjectURL(receiptPreview)), [receiptPreview]);

  // Inside Telegram the sign-in may finish after this page opens: fill whatever is still empty.
  useEffect(() => {
    if (session.user) setName((v) => v || session.user!.name);
    if (session.customer) {
      setPhone((v) => v || displayPhone(session.customer!.phone));
      if (session.customer.address) setUseSaved(true);
    }
  }, [session.user, session.customer]);

  // After placing the order the cart empties; don't bounce to the empty cart on the way to the order page.
  if (cartLines.length === 0) return placed.current ? null : <Navigate to="/cart" replace />;
  // Shown from the server quote; the local rule is only a fallback while it loads (the server decides at the end).
  const shownSubtotal = quote?.subtotal ?? subtotal;
  const delivery = quote?.deliveryFee ?? deliveryFor(subtotal, store, chosenCityForQuote);
  const codeDiscount = quote?.codeDiscount ?? 0;
  const total = quote?.total ?? subtotal + delivery;
  const codeError = code ? quote?.codeError ?? null : null;

  async function pickReceipt(file: File | undefined) {
    if (!file) return;
    try {
      const small = await shrinkImage(file, 1800);
      setReceipt(small);
      setReceiptPreview(URL.createObjectURL(small));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!useSaved && !city) return setError('اختر المدينة');
    const chosenCity = city === OTHER_CITY ? otherCity.trim() : city;
    if (!useSaved && chosenCity.length < 2) return setError('اكتب اسم المدينة');
    if (payment === 'transfer' && !receipt) return setError('أرفق صورة إيصال التحويل');
    const address = useSaved ? savedAddress : [chosenCity, district && `حي ${district}`, details].filter(Boolean).join('، ');
    setBusy(true);
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        items: cartLines.map(({ product, qty, size, color }) => ({ id: product.id, qty, size, color })),
        name,
        phone: normalizePhone(phone),
        address,
        // Its own field for the owner's stats per city (empty with a saved address: the server reads it from the text).
        city: useSaved ? '' : chosenCity,
        notes,
        payment,
        code: codeError ? '' : code,
      }),
    );
    if (payment === 'transfer' && receipt) form.set('receipt', receipt);
    try {
      const { token, id, whatsappUrl } = await api<{ token: string; id: number; whatsappUrl: string | null }>('/orders', { form });
      haptic('success');
      rememberOrder({ id, token, total, createdAt: Math.floor(Date.now() / 1000) });
      if (code && !codeError) forgetPromoCode();
      placed.current = true;
      // WhatsApp mode: the success page opens WhatsApp with the order written (see OrderPage).
      navigate(`/o/${token}?new=1${whatsappUrl ? '&wa=1' : ''}`, { replace: true });
      clearCart();
    } catch (e) {
      haptic('error');
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl font-bold">إتمام الطلب</h1>
      <form onSubmit={submit} className="mt-5 gap-6 lg:grid lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Step n={1} title="بياناتك">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="الاسم">
                <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} maxLength={60} />
              </Field>
              <Field label="رقم الجوال">
                <div className="flex" dir="ltr">
                  <span className="grid place-items-center rounded-s-[10px] border border-e-0 border-line bg-paper px-3 text-sm text-muted">+966</span>
                  <input
                    className="field rounded-s-none"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="5XXXXXXXX"
                    required
                  />
                </div>
              </Field>
            </div>
          </Step>

          <Step n={2} title="عنوان التوصيل">
            {savedAddress && (
              <div className="mb-4 space-y-2">
                <Choice checked={useSaved} onSelect={() => setUseSaved(true)} title="عنواني السابق">
                  <p className="mt-1 text-sm text-muted">{savedAddress}</p>
                </Choice>
                <Choice checked={!useSaved} onSelect={() => setUseSaved(false)} title="عنوان جديد" />
              </div>
            )}
            {!useSaved && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="المدينة">
                  <select className="field" value={city} onChange={(e) => setCity(e.target.value)} required>
                    <option value="">اختر المدينة</option>
                    {CITIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                    <option value={OTHER_CITY}>أخرى</option>
                  </select>
                </Field>
                {city === OTHER_CITY && (
                  <Field label="اسم المدينة">
                    <input className="field" value={otherCity} onChange={(e) => setOtherCity(e.target.value)} required minLength={2} maxLength={60} autoComplete="address-level2" />
                  </Field>
                )}
                <Field label="الحي">
                  <input className="field" value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="مثلاً: النرجس" maxLength={60} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="العنوان التفصيلي">
                    <input
                      className="field"
                      value={details}
                      onChange={(e) => setDetails(e.target.value)}
                      autoComplete="street-address"
                      placeholder="الشارع، رقم المبنى، أو العنوان الوطني المختصر"
                      required
                      minLength={3}
                      maxLength={200}
                    />
                  </Field>
                </div>
              </div>
            )}
            <div className="mt-4">
              <Field label="ملاحظات للتوصيل (اختياري)">
                <input className="field" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="مثلاً: اتصل قبل الوصول" />
              </Field>
            </div>
          </Step>

          <Step n={3} title="طريقة الدفع">
            <div className="space-y-2">
              <Choice checked={payment === 'cod'} onSelect={() => setPayment('cod')} title="الدفع عند الاستلام" icon={<CashIcon />} />
              {store.transferInfo && (
                <Choice checked={payment === 'transfer'} onSelect={() => setPayment('transfer')} title="تحويل بنكي" icon={<BankIcon />}>
                  <p className="mt-2 whitespace-pre-line rounded-lg bg-paper p-3 text-sm leading-relaxed">{store.transferInfo}</p>
                </Choice>
              )}
            </div>
            {payment === 'transfer' && (
              <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-line bg-card p-3 hover:border-brand">
                {receiptPreview ? (
                  <img src={receiptPreview} alt="صورة الإيصال" className="size-16 rounded-lg object-cover" />
                ) : (
                  <span className="grid size-16 place-items-center rounded-lg bg-paper text-muted">
                    <ImageIcon />
                  </span>
                )}
                <span className="text-sm">
                  <span className="block font-semibold">{receipt ? 'تم إرفاق الإيصال' : 'أرفق صورة إيصال التحويل'}</span>
                  <span className="text-muted">{receipt ? 'اضغط لتغييره' : 'لقطة شاشة من تطبيق البنك'}</span>
                </span>
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => pickReceipt(e.target.files?.[0])} />
              </label>
            )}
          </Step>
        </div>

        <aside className="mt-4 h-fit space-y-4 lg:sticky lg:top-28 lg:mt-0">
          {store.freeShippingEnabled && store.freeShippingOver > 0 && <FreeShippingBar subtotal={quote?.subtotal ?? subtotal} />}
          <section className="card p-5">
            <h2 className="text-lg font-bold">ملخص الطلب</h2>
            <ul className="mt-4 space-y-3">
              {cartLines.map(({ key, product, qty, size, color }) => (
                <li key={key} className="flex items-center gap-3 text-sm">
                  <span className="relative shrink-0">
                    <ProductImage name={product.name} image={product.images[0]} className="size-12 rounded-lg border border-line" />
                    <span className="price absolute -top-1.5 -start-1.5 grid size-5 place-items-center rounded-full bg-ink text-[11px] text-white">{qty}</span>
                  </span>
                  <span className="flex-1">
                    <span className="line-clamp-2">{product.name}</span>
                    {(size || color) && <span className="block text-xs text-muted">{[size, color].filter(Boolean).join(' · ')}</span>}
                  </span>
                  <span className="price shrink-0">{money(product.price * qty, store.currency)}</span>
                </li>
              ))}
            </ul>
            <PromoCodeBox
              value={codeInput}
              onChange={setCodeInput}
              applied={code && !codeError && quote?.codeDiscount ? code : ''}
              error={codeError}
              busy={quoting && Boolean(codeInput) && codeInput === code}
              onApply={() => setCode(codeInput.trim().toUpperCase())}
              onRemove={() => {
                setCode('');
                setCodeInput('');
                forgetPromoCode();
              }}
            />
            <dl className="mt-4 space-y-2 border-t border-line pt-4 text-[15px]" aria-busy={quoting}>
              <div className="flex justify-between">
                <dt className="text-muted">مجموع المنتجات</dt>
                <dd className="price">{money(shownSubtotal, store.currency)}</dd>
              </div>
              {!!quote?.promoDiscount && (
                <div className="flex justify-between text-sale">
                  <dt>{quote.promo?.name ? `وفّرت مع ${quote.promo.name}` : 'وفّرت مع التخفيض'}</dt>
                  <dd className="price">{money(quote.promoDiscount, store.currency)}</dd>
                </div>
              )}
              {codeDiscount > 0 && (
                <div className="flex justify-between text-bean" data-testid="code-discount">
                  <dt>
                    الكود <span dir="ltr">{quote!.code}</span>
                  </dt>
                  <dd className="price">− {money(codeDiscount, store.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-muted">الشحن</dt>
                <dd className={`price ${delivery ? '' : 'text-bean'}`}>{delivery ? money(delivery, store.currency) : 'مجاني'}</dd>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-3">
                <dt className="font-bold">الإجمالي</dt>
                <dd className="price text-2xl">{money(total, store.currency)}</dd>
              </div>
            </dl>
            {error && (
              <div className="mt-4">
                <Notice tone="error">{error}</Notice>
              </div>
            )}
            <Button type="submit" className="mt-4 w-full" busy={busy}>
              {store.orderWhatsapp ? 'تأكيد الطلب عبر واتساب' : 'تأكيد الطلب'}
            </Button>
            {store.orderWhatsapp && (
              <p className="mt-2 text-center text-xs leading-relaxed text-muted">
                الطلب كيتسجل عند المتجر، ومن بعد كيتحل ليك واتساب فيه الطلب مكتوب. غير ضغط «إرسال».
              </p>
            )}
          </section>
        </aside>
      </form>
    </main>
  );
}

/** Checkout really is a sequence, so the sections carry their step number. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="card p-4 sm:p-5">
      <legend className="sr-only">{title}</legend>
      <h2 className="mb-4 flex items-center gap-2.5 text-lg font-bold" aria-hidden>
        <span className="grid size-7 place-items-center rounded-full bg-brand text-sm text-on-brand">{n}</span>
        {title}
      </h2>
      {children}
    </fieldset>
  );
}

function Choice({ checked, onSelect, title, icon, children }: { checked: boolean; onSelect: () => void; title: string; icon?: ReactNode; children?: ReactNode }) {
  return (
    <label className={`block cursor-pointer rounded-xl border p-3.5 transition ${checked ? 'border-brand bg-brand/[0.04]' : 'border-line hover:border-ink/30'}`}>
      <span className="flex items-center gap-3">
        <input type="radio" name={title} className="sr-only" checked={checked} onChange={onSelect} />
        <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${checked ? 'border-brand bg-brand text-on-brand' : 'border-line'}`}>
          {checked && <CheckIcon width={12} height={12} strokeWidth={3.5} />}
        </span>
        {icon && <span className="text-brand">{icon}</span>}
        <span className="font-semibold">{title}</span>
      </span>
      {checked && children}
    </label>
  );
}

function PromoCodeBox({
  value,
  onChange,
  applied,
  error,
  busy,
  onApply,
  onRemove,
}: {
  value: string;
  onChange: (v: string) => void;
  applied: string;
  error: string | null;
  busy: boolean;
  onApply: () => void;
  onRemove: () => void;
}) {
  if (applied) {
    return (
      <div className="mt-4 flex items-center justify-between rounded-xl bg-bean/10 px-3 py-2.5 text-sm text-bean">
        <span className="flex items-center gap-2 font-semibold">
          <TagIcon width={18} height={18} /> تطبّق الكود <span dir="ltr">{applied}</span>
        </span>
        <button type="button" onClick={onRemove} className="grid size-8 place-items-center rounded-lg hover:bg-bean/10" aria-label="حيّد الكود">
          <CloseIcon width={16} height={16} />
        </button>
      </div>
    );
  }
  return (
    <div className="mt-4">
      <label htmlFor="promo-code" className="mb-1.5 block text-sm font-semibold">
        عندك كود التخفيض؟
      </label>
      <div className="flex gap-2">
        <input
          id="promo-code"
          className="field uppercase"
          dir="ltr"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (value.trim()) onApply();
            }
          }}
          placeholder="SALE10"
          maxLength={24}
          autoComplete="off"
        />
        <Button type="button" variant="plain" className="shrink-0" busy={busy} disabled={!value.trim()} onClick={onApply}>
          طبّق
        </Button>
      </div>
      {error && (
        <p className="mt-1.5 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
