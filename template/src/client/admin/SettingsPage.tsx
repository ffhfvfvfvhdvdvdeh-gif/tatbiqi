import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useApp } from '../state';
import { Button, Field, Notice, Spinner } from '../components/ui';
import { ImageIcon, PlusIcon, TrashIcon } from '../components/icons';
import { api, ApiError } from '../lib/api';
import { imageUrl, money } from '../lib/format';
import { shrinkImage, squareIcon } from '../lib/image';
import { haptic } from '../lib/telegram';
import { BUTTON_RADIUS, FONTS, themeVars } from '../lib/theme';
import { announcementText, digitsOnly } from '../../shared/shop-rules';
import { CITIES } from '../shop/CheckoutPage';
import { BannersPage } from './BannersPage';
import { Toggle } from './Toggle';

interface Settings {
  name: string;
  tagline: string;
  logoKey: string | null;
  iconKey: string | null;
  color: string;
  color2: string;
  bgColor: string;
  textColor: string;
  font: string;
  buttonStyle: string;
  currency: string;
  deliveryFee: number;
  freeShippingEnabled: boolean;
  freeShippingOver: number;
  cityFees: { city: string; fee: number }[];
  announcementEnabled: boolean;
  announcementMode: 'auto' | 'custom';
  announcement: string;
  whatsapp: string;
  socials: Record<string, string>;
  footerText: string;
  transferInfo: string;
  isOpen: boolean;
}

type Tab = 'shop' | 'look' | 'images' | 'delivery' | 'contact';
const TABS: { key: Tab; label: string }[] = [
  { key: 'shop', label: 'المتجر' },
  { key: 'look', label: 'الألوان والخط' },
  { key: 'images', label: 'الصور' },
  { key: 'delivery', label: 'التوصيل والإعلان' },
  { key: 'contact', label: 'التواصل' },
];
/** Which tab holds each field (to open it when the server points at an error). */
const FIELD_TAB: Record<string, Tab> = {
  name: 'shop',
  color: 'look',
  color2: 'look',
  bgColor: 'look',
  textColor: 'look',
  deliveryFee: 'delivery',
  freeShippingOver: 'delivery',
  cityFees: 'delivery',
  whatsapp: 'contact',
};

/** Ready palettes: main, secondary, background, text. */
const PALETTES: { name: string; colors: [string, string, string, string] }[] = [
  { name: 'أزرق هادئ', colors: ['#1a73c9', '#0b2748', '#f3f8fd', '#1d1f24'] },
  { name: 'نعناع', colors: ['#0f5c4d', '#16181c', '#f5f5f6', '#1d1f24'] },
  { name: 'زعفران', colors: ['#b45309', '#3b2416', '#fbf6ef', '#2a1f17'] },
  { name: 'وردي', colors: ['#be185d', '#3d1a2b', '#fdf4f7', '#2b1a22'] },
  { name: 'ليلي', colors: ['#f59e0b', '#0b0f17', '#151a23', '#eef1f5'] },
];

const SOCIALS: { key: string; label: string; placeholder: string }[] = [
  { key: 'instagram', label: 'إنستغرام', placeholder: '@my_shop' },
  { key: 'facebook', label: 'فيسبوك', placeholder: 'https://facebook.com/…' },
  { key: 'tiktok', label: 'تيك توك', placeholder: '@my_shop' },
  { key: 'youtube', label: 'يوتيوب', placeholder: '@channel' },
  { key: 'telegram', label: 'تيليجرام', placeholder: '@channel' },
];

export function SettingsPage() {
  const { reload, data } = useApp();
  const [form, setForm] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>('shop');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<'logo' | 'icon' | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);

  useEffect(() => {
    api<{ settings: Settings }>('/admin/settings').then((r) => setForm({ ...r.settings, socials: r.settings.socials ?? {}, cityFees: r.settings.cityFees ?? [] }));
  }, []);

  if (!form) return <Spinner />;
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setForm({ ...form, [key]: value });
    if (fieldError?.field === key) setFieldError(null);
  };
  const errorFor = (field: string) => (fieldError?.field === field ? fieldError.text : null);

  async function upload(kind: 'logo' | 'icon', file: File | undefined) {
    if (!file) return;
    setUploading(kind);
    setMessage(null);
    try {
      const body = new FormData();
      body.set('file', kind === 'icon' ? await squareIcon(file) : await shrinkImage(file, 512));
      const { key } = await api<{ key: string }>('/admin/images', { form: body });
      // Logo and icon are saved right away (the images tab has no save button).
      await persist({ ...form!, [kind === 'icon' ? 'iconKey' : 'logoKey']: key });
    } catch (e) {
      setMessage({ tone: 'error', text: (e as Error).message });
    } finally {
      setUploading(null);
    }
  }

  async function persist(next: Settings) {
    await api('/admin/settings', { method: 'PUT', json: next });
    setForm(next);
    haptic('success');
    reload();
    setMessage({ tone: 'success', text: 'تسجّلات الإعدادات. التغييرات بانو فالمتجر دابا.' });
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setSaving(true);
    setMessage(null);
    setFieldError(null);
    try {
      await persist(form!);
    } catch (e) {
      haptic('error');
      const err = e as ApiError;
      const field = err.field ?? guessField(err.message);
      if (field) {
        setFieldError({ field, text: err.message });
        const t = FIELD_TAB[field.split('.')[0]] ?? (field.startsWith('socials') ? 'contact' : null);
        if (t) setTab(t);
      }
      setMessage({ tone: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">إعدادات المتجر</h1>
          <p className="text-sm text-muted">كل تغيير كيبان فالمتجر مباشرة من بعد «حفظ»، بلا ما تعاود تنشر.</p>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="أقسام الإعدادات">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${tab === t.key ? 'bg-ink text-white' : 'bg-card ring-1 ring-line'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'images' ? (
        <div className="space-y-6">
          <Section title="الشعار وأيقونة التطبيق">
            <div className="grid gap-4 sm:grid-cols-2">
              <ImagePick
                label="الشعار"
                hint="كيبان حدا سمية المتجر."
                value={form.logoKey}
                busy={uploading === 'logo'}
                onPick={(f) => upload('logo', f)}
                onRemove={() => persist({ ...form, logoKey: null }).catch((e) => setMessage({ tone: 'error', text: (e as Error).message }))}
              />
              <ImagePick
                label="أيقونة التطبيق (favicon)"
                hint="صورة مربعة. كتبان فالمتصفح وفالتليفون ملي يتثبّت التطبيق."
                value={form.iconKey}
                busy={uploading === 'icon'}
                onPick={(f) => upload('icon', f)}
                onRemove={() => persist({ ...form, iconKey: null }).catch((e) => setMessage({ tone: 'error', text: (e as Error).message }))}
              />
            </div>
            <p className="text-xs text-muted">الشعار والأيقونة كيتسجلو مباشرة ملي تختارهم.</p>
            {message && <Notice tone={message.tone}>{message.text}</Notice>}
          </Section>
          <Section title="صور البنر (الواجهة)">
            <p className="-mt-2 text-sm text-muted">زيد، بدّل (اضغط على البنر)، حيّد، ولا بدّل الترتيب بالأسهم. كيتسجلو مباشرة.</p>
            <BannersPage />
          </Section>
        </div>
      ) : (
        // The banners editor has its own forms, so only the other tabs live inside this one.
        <form onSubmit={save} noValidate>
        <div className={tab === 'look' || tab === 'delivery' ? 'gap-6 lg:grid lg:grid-cols-[1fr_340px]' : ''}>
          <div className="space-y-5">
            {tab === 'shop' && (
              <>
                <div className="card flex items-center justify-between px-4 py-3">
                  <span>
                    <span className="block font-semibold">استقبال الطلبات</span>
                    <span className="text-sm text-muted">وقفو فالعطلة ولا ملي تسالي السلعة.</span>
                  </span>
                  <Toggle checked={form.isOpen} onChange={(v) => set('isOpen', v)} label={form.isOpen ? 'مفتوح' : 'مسدود'} />
                </div>
                <Field label="سمية المتجر" error={errorFor('name')}>
                  <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={60} />
                </Field>
                <Field label="وصف قصير (الشعار ديال المتجر)" hint="كيبان تحت سمية المتجر وفالفوتر.">
                  <input className="field" value={form.tagline} onChange={(e) => set('tagline', e.target.value)} maxLength={120} />
                </Field>
                <Field label="العملة">
                  <input className="field" value={form.currency} onChange={(e) => set('currency', e.target.value)} maxLength={10} placeholder="ر.س" />
                </Field>
              </>
            )}

            {tab === 'look' && (
              <>
                <Section title="ألوان جاهزة">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {PALETTES.map((p) => {
                      const active = [form.color, form.color2, form.bgColor, form.textColor].join() === p.colors.join();
                      return (
                        <button
                          key={p.name}
                          type="button"
                          onClick={() => setForm({ ...form, color: p.colors[0], color2: p.colors[1], bgColor: p.colors[2], textColor: p.colors[3] })}
                          className={`flex items-center gap-2 rounded-xl bg-card p-2.5 text-start text-sm ring-1 ${active ? 'ring-2 ring-ink' : 'ring-line hover:ring-ink/30'}`}
                          aria-pressed={active}
                        >
                          <span className="flex overflow-hidden rounded-lg ring-1 ring-line">
                            {p.colors.map((c) => (
                              <span key={c} className="h-7 w-4" style={{ background: c }} />
                            ))}
                          </span>
                          <span className="font-semibold">{p.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </Section>
                <Section title="ولا ختار الألوان بيديك">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                    <ColorField label="اللون الرئيسي" hint="الأزرار والروابط والشريط الفوقاني" value={form.color} onChange={(v) => set('color', v)} error={errorFor('color')} />
                    <ColorField label="اللون الثانوي" hint="الفوتر وظل البنر" value={form.color2} onChange={(v) => set('color2', v)} error={errorFor('color2')} />
                    <ColorField label="لون الخلفية" value={form.bgColor} onChange={(v) => set('bgColor', v)} error={errorFor('bgColor')} />
                    <ColorField label="لون الكتابة" value={form.textColor} onChange={(v) => set('textColor', v)} error={errorFor('textColor')} />
                  </div>
                  <Contrast bg={form.bgColor} text={form.textColor} />
                </Section>
                <Section title="الخط">
                  <div className="grid grid-cols-2 gap-2">
                    {Object.entries(FONTS).map(([key, f]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => set('font', key)}
                        aria-pressed={form.font === key}
                        className={`rounded-xl bg-card p-3 text-start ring-1 ${form.font === key ? 'ring-2 ring-ink' : 'ring-line hover:ring-ink/30'}`}
                        style={{ fontFamily: `${f.family}, system-ui` }}
                      >
                        <span className="block text-lg font-bold">{form.name || 'متجري'} 123</span>
                        <span className="block text-xs text-muted" dir="ltr">
                          {f.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </Section>
                <Section title="شكل الأزرار">
                  <div className="flex flex-wrap gap-2">
                    {[
                      ['rounded', 'مدوّر شوية'],
                      ['pill', 'مدوّر بزاف'],
                      ['square', 'مربع'],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => set('buttonStyle', key)}
                        aria-pressed={form.buttonStyle === key}
                        className={`bg-card px-4 py-2.5 text-sm font-semibold ring-1 ${form.buttonStyle === key ? 'ring-2 ring-ink' : 'ring-line'}`}
                        style={{ borderRadius: BUTTON_RADIUS[key] }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Section>
              </>
            )}

            {tab === 'delivery' && <DeliveryTab form={form} set={set} errorFor={errorFor} />}

            {tab === 'contact' && (
              <>
                <Field label="رقم واتساب" hint="بالصيغة الدولية بلا 0 فالأول، مثلاً 966501234567. كيبان للزبون زر التواصل." error={errorFor('whatsapp')}>
                  <input className="field text-left" dir="ltr" inputMode="tel" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} />
                </Field>
                <Section title="الحسابات ديالك">
                  <p className="-mt-2 text-sm text-muted">كتب الرابط كامل ولا غير الاسم (@…). كيبانو فالفوتر.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {SOCIALS.map((s) => (
                      <Field key={s.key} label={s.label} error={errorFor(`socials.${s.key}`)}>
                        <input
                          className="field text-left"
                          dir="ltr"
                          value={form.socials[s.key] ?? ''}
                          placeholder={s.placeholder}
                          onChange={(e) => {
                            setForm({ ...form, socials: { ...form.socials, [s.key]: e.target.value } });
                            if (fieldError?.field === `socials.${s.key}`) setFieldError(null);
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                </Section>
                <Field label="نص الفوتر" hint="كيبان لتحت فكل الصفحات. خليه خاوي باش يبان «© السنة، سمية المتجر».">
                  <input className="field" value={form.footerText} onChange={(e) => set('footerText', e.target.value)} maxLength={200} />
                </Field>
                <Field label="معلومات التحويل البنكي" hint="خليها خاوية إلا كان الخلاص غير عند الاستلام.">
                  <textarea
                    className="field min-h-24"
                    value={form.transferInfo}
                    onChange={(e) => set('transferInfo', e.target.value)}
                    maxLength={500}
                    placeholder="مثلاً: مصرف الراجحي، الآيبان SA..، باسم ..."
                  />
                </Field>
              </>
            )}
          </div>

          {(tab === 'look' || tab === 'delivery') && (
            <aside className="mt-6 lg:sticky lg:top-24 lg:mt-0 lg:h-fit">
              <p className="mb-2 text-sm font-semibold">معاينة مباشرة</p>
              <Preview form={form} logo={form.logoKey} sampleImage={data?.products.find((p) => p.images[0])?.images[0]} />
            </aside>
          )}
        </div>
        <div className="sticky bottom-0 z-20 -mx-4 mt-6 border-t border-line bg-card/95 p-3 backdrop-blur lg:-mx-6 lg:px-6">
          <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center">
            {message && (
              <div className="flex-1" role={message.tone === 'error' ? 'alert' : 'status'}>
                <Notice tone={message.tone}>{message.text}</Notice>
              </div>
            )}
            <Button type="submit" busy={saving} disabled={uploading !== null} className="sm:ms-auto sm:min-w-48">
              حفظ الإعدادات
            </Button>
          </div>
        </div>
        </form>
      )}
    </div>
  );
}

/** Older servers return only a message: map the known ones to their field. */
function guessField(message: string) {
  if (message.includes('التوصيل المجاني')) return 'freeShippingOver';
  if (message.includes('ثمن التوصيل')) return 'deliveryFee';
  return null;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-4 p-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ColorField({ label, hint, value, onChange, error }: { label: string; hint?: string; value: string; onChange: (v: string) => void; error?: string | null }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <span className="flex items-center gap-2 rounded-[10px] border border-line bg-card p-1.5">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="size-9 shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0" aria-label={label} />
        <input
          className="w-0 min-w-0 flex-1 bg-transparent px-1 font-mono text-sm uppercase outline-none"
          size={7}
          dir="ltr"
          value={value}
          maxLength={7}
          onChange={(e) => onChange(e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`)}
          aria-label={`${label} (HEX)`}
        />
      </span>
    </Field>
  );
}

/** Warns when the text would be hard to read on the background. */
function Contrast({ bg, text }: { bg: string; text: string }) {
  const ratio = contrast(bg, text);
  if (!ratio || ratio >= 4.5) return null;
  return <Notice tone="error">الكتابة صعيب تتقرا على هاد الخلفية (التباين {ratio.toFixed(1)}). ختار لون كتابة غامق على خلفية فاتحة، ولا العكس.</Notice>;
}

function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const x = lum(a);
  const y = lum(b);
  if (x === null || y === null) return null;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function ImagePick({ label, hint, value, busy, onPick, onRemove }: { label: string; hint: string; value: string | null; busy: boolean; onPick: (f: File | undefined) => void; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-4">
      <label className="grid size-20 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-2xl border-[1.5px] border-dashed border-line bg-card text-muted hover:border-brand">
        {busy ? (
          <span className="size-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : value ? (
          <img src={imageUrl(value)} alt={label} className="size-full object-contain p-1" />
        ) : (
          <ImageIcon />
        )}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => onPick(e.target.files?.[0])} aria-label={label} />
      </label>
      <div className="text-sm">
        <p className="font-semibold">{label}</p>
        <p className="text-muted">{hint}</p>
        <div className="mt-1 flex gap-3">
          <span className="text-xs text-muted">اضغط على الصورة باش تبدلها</span>
          {value && (
            <button type="button" className="text-xs font-semibold text-danger" onClick={onRemove}>
              حيّد
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function NumberBox({ value, onChange, label }: { value: number; onChange: (n: number) => void; label?: string }) {
  // Accepts Arabic-Indic digits (٣٠٠) typed on an Arabic keyboard; an empty box counts as 0.
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(digitsOnly(text) || 0) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      className="field price"
      inputMode="numeric"
      dir="ltr"
      aria-label={label}
      value={text}
      onChange={(e) => {
        const clean = digitsOnly(e.target.value);
        setText(clean);
        onChange(Number(clean || 0));
      }}
    />
  );
}

function DeliveryTab({
  form,
  set,
  errorFor,
}: {
  form: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  errorFor: (field: string) => string | null;
}) {
  const bar = announcementText(form);
  return (
    <>
      <Section title="التوصيل">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`ثمن التوصيل (${form.currency})`} hint="0 = التوصيل مجاني ديما" error={errorFor('deliveryFee')}>
            <NumberBox value={form.deliveryFee} onChange={(n) => set('deliveryFee', n)} />
          </Field>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-paper px-3 py-2.5">
          <span>
            <span className="block text-sm font-semibold">التوصيل المجاني</span>
            <span className="text-xs text-muted">ملي يكون شاعل: الطلبات اللي فوق الحد كيتوصلو فابور.</span>
          </span>
          <Toggle checked={form.freeShippingEnabled} onChange={(v) => set('freeShippingEnabled', v)} label={form.freeShippingEnabled ? 'شاعل' : 'طافي'} />
        </div>
        {form.freeShippingEnabled && (
          <Field
            label={`التوصيل مجاني للطلبات فوق (${form.currency})`}
            hint={form.freeShippingOver === 0 ? '0 = التوصيل مجاني لجميع الطلبات.' : `الطلبات من ${money(form.freeShippingOver, form.currency)} وفوق كيتوصلو فابور. كتب 0 باش يكون مجاني للجميع.`}
            error={errorFor('freeShippingOver')}
          >
            <NumberBox value={form.freeShippingOver} onChange={(n) => set('freeShippingOver', n)} />
          </Field>
        )}
        <CityFees form={form} set={set} error={errorFor('cityFees')} />
      </Section>

      <Section title="شريط الإعلان (الفوق)">
        <div className="flex items-center justify-between">
          <span className="text-sm">بيّن الشريط فالمتجر</span>
          <Toggle checked={form.announcementEnabled} onChange={(v) => set('announcementEnabled', v)} label={form.announcementEnabled ? 'باين' : 'مخبي'} />
        </div>
        {form.announcementEnabled && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['auto', 'أوتوماتيك', 'النص ديالك + جملة التوصيل اللي كتبدل مع الإعدادات'],
                  ['custom', 'النص ديالي فقط', 'كيبان غير داك النص اللي كتبتي'],
                ] as const
              ).map(([key, title, text]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => set('announcementMode', key)}
                  aria-pressed={form.announcementMode === key}
                  className={`rounded-xl bg-card p-3 text-start ring-1 ${form.announcementMode === key ? 'ring-2 ring-ink' : 'ring-line'}`}
                >
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-muted">{text}</span>
                </button>
              ))}
            </div>
            <Field
              label={form.announcementMode === 'auto' ? 'النص ديالك (اختياري)' : 'نص الشريط'}
              hint={form.announcementMode === 'auto' ? 'مثلاً: توصيل لجميع مدن المملكة. جملة التوصيل المجاني كتزاد بوحدها.' : 'خليه خاوي باش يتخبى الشريط.'}
            >
              <input className="field" value={form.announcement} onChange={(e) => set('announcement', e.target.value)} maxLength={160} />
            </Field>
            <div>
              <p className="mb-1 text-xs text-muted">هكذا غيبان:</p>
              {bar ? (
                <p className="rounded-lg bg-brand px-3 py-2 text-center text-[13px] font-medium text-on-brand" data-testid="bar-preview">
                  {bar}
                </p>
              ) : (
                <p className="rounded-lg bg-paper px-3 py-2 text-center text-xs text-muted">الشريط مخبي</p>
              )}
            </div>
          </>
        )}
      </Section>
    </>
  );
}

function CityFees({ form, set, error }: { form: Settings; set: <K extends keyof Settings>(key: K, value: Settings[K]) => void; error: string | null }) {
  const rows = form.cityFees;
  const update = (i: number, patch: Partial<{ city: string; fee: number }>) => set('cityFees', rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <p className="text-sm font-semibold">ثمن خاص لكل مدينة (اختياري)</p>
      <p className="text-xs text-muted">المدن اللي ماشي فاللائحة كتاخد الثمن العادي ديال التوصيل.</p>
      <datalist id="city-list">
        {CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <input className="field flex-1" list="city-list" value={row.city} placeholder="المدينة" onChange={(e) => update(i, { city: e.target.value })} aria-label="المدينة" />
          <div className="w-28">
            <NumberBox value={row.fee} onChange={(n) => update(i, { fee: n })} label="ثمن التوصيل" />
          </div>
          <button type="button" onClick={() => set('cityFees', rows.filter((_, j) => j !== i))} className="grid size-10 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger" aria-label="حيّد المدينة">
            <TrashIcon width={18} height={18} />
          </button>
        </div>
      ))}
      {error && (
        <p className="text-xs font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
      <button type="button" onClick={() => set('cityFees', [...rows, { city: '', fee: form.deliveryFee }])} className="flex items-center gap-1.5 text-sm font-semibold text-brand">
        <PlusIcon width={16} height={16} /> زيد مدينة
      </button>
    </div>
  );
}

/** A small shop drawn with the chosen colours, font and buttons (scoped CSS variables, nothing is saved). */
function Preview({ form, logo, sampleImage }: { form: Settings; logo: string | null; sampleImage?: string }) {
  const vars = useMemo(() => themeVars(form) as CSSProperties, [form]);
  const bar = announcementText(form);
  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-line" style={{ ...vars, background: 'var(--paper)', color: 'var(--ink)', fontFamily: 'var(--font)' }} data-testid="theme-preview">
      {bar && <p className="px-3 py-1.5 text-center text-[11px] font-medium" style={{ background: 'var(--brand)', color: 'var(--on-brand)' }}>{bar}</p>}
      <div className="flex items-center gap-2 border-b px-3 py-2.5" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
        {logo ? <img src={imageUrl(logo)} alt="" className="size-7 object-contain" /> : <span className="size-7 rounded-lg" style={{ background: 'var(--brand)' }} />}
        <span className="text-sm font-bold">{form.name}</span>
      </div>
      <div className="p-3">
        <div className="overflow-hidden rounded-xl border" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
          {sampleImage ? <img src={imageUrl(sampleImage)} alt="" className="aspect-[4/3] w-full object-cover" /> : <div className="aspect-[4/3]" style={{ background: 'var(--line)' }} />}
          <div className="p-2.5">
            <p className="text-sm font-medium">منتج للتجربة</p>
            <p className="mt-1 text-sm">
              <b>{money(90, form.currency)}</b> <s className="text-xs" style={{ color: 'var(--muted)' }}>{money(110, form.currency)}</s>
            </p>
            <span className="mt-2 block py-2 text-center text-xs font-semibold" style={{ background: 'var(--brand)', color: 'var(--on-brand)', borderRadius: 'var(--btn-radius)' }}>
              زيد للسلة
            </span>
          </div>
        </div>
      </div>
      <div className="px-3 py-3 text-[11px]" style={{ background: 'var(--secondary)', color: 'var(--on-secondary)' }}>
        <b>{form.name}</b>
        <span className="block opacity-75">{form.footerText || `© ${new Date().getFullYear()} ${form.name}`}</span>
      </div>
    </div>
  );
}
