// «العروض»: timed sales (Black Friday, weekend…), promo codes and the referral programme.
// Everything can be paused, resumed, edited and deleted; expired ones stop by themselves.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useApp } from '../state';
import { Button, Field, Notice, Spinner } from '../components/ui';
import { GiftIcon, PlusIcon, TagIcon, TrashIcon } from '../components/icons';
import { api, ApiError } from '../lib/api';
import { money } from '../lib/format';
import { confirmAction, haptic } from '../lib/telegram';
import { digitsOnly } from '../../shared/shop-rules';
import { Toggle } from './Toggle';

type Kind = 'percent' | 'fixed';
type SaleState = 'paused' | 'scheduled' | 'running' | 'waiting' | 'expired';
type CodeState = 'paused' | 'scheduled' | 'expired' | 'used_up' | 'active';

interface Sale {
  id: number;
  name: string;
  kind: Kind;
  value: number;
  scope: 'all' | 'categories' | 'products';
  targetIds: number[];
  startsAt: string;
  endsAt: string;
  recurring: 'none' | 'sat_sun' | 'fri_sun';
  status: 'active' | 'paused';
  showBanner: boolean;
  showCountdown: boolean;
  bannerText: string;
  state: SaleState;
  nextStart: string;
}

interface Code {
  id: number;
  code: string;
  kind: Kind;
  value: number;
  minOrder: number;
  maxUses: number | null;
  oncePerCustomer: boolean;
  startsAt: string;
  expiresAt: string;
  status: 'active' | 'paused';
  source: 'owner' | 'referral' | 'reward';
  ownerName: string;
  note: string;
  uses: number;
  discountTotal: number;
  state: CodeState;
}

interface Referral {
  enabled: boolean;
  friendKind: Kind;
  friendValue: number;
  rewardKind: Kind;
  rewardValue: number;
  minOrder: number;
  rewardDays: number;
}

interface PromoData {
  timeZone: string;
  sales: Sale[];
  codes: Code[];
  referral: Referral;
}

const SALE_STATE: Record<SaleState, [string, string]> = {
  running: ['خدام دابا', 'bg-bean/12 text-bean'],
  waiting: ['كيتسنى الويكاند', 'bg-brand/10 text-brand'],
  scheduled: ['مبرمج', 'bg-brand/10 text-brand'],
  paused: ['متوقف', 'bg-ink/8 text-muted'],
  expired: ['سالا', 'bg-ink/8 text-muted'],
};
const CODE_STATE: Record<CodeState, [string, string]> = {
  active: ['خدام', 'bg-bean/12 text-bean'],
  scheduled: ['مبرمج', 'bg-brand/10 text-brand'],
  paused: ['متوقف', 'bg-ink/8 text-muted'],
  expired: ['سالا', 'bg-ink/8 text-muted'],
  used_up: ['تستعمل كامل', 'bg-ink/8 text-muted'],
};
const RECURRING: Record<Sale['recurring'], string> = { none: 'مرة وحدة', sat_sun: 'كل ويكاند (السبت والأحد)', fri_sun: 'كل ويكاند (الجمعة حتى الأحد)' };

const label = (kind: Kind, value: number, currency: string) => (kind === 'percent' ? `-${value}%` : `-${money(value, currency)}`);
const when = (local: string) => (local ? local.replace('T', ' · ') : '');

type Tab = 'sales' | 'codes' | 'referral';

export function PromotionsPage() {
  const { data, reload } = useApp();
  const currency = data!.store.currency;
  const [tab, setTab] = useState<Tab>('sales');
  const [promo, setPromo] = useState<PromoData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editSale, setEditSale] = useState<Partial<Sale> | null>(null);
  const [editCode, setEditCode] = useState<Partial<Code> | null>(null);

  const load = useCallback(() => {
    api<PromoData>('/admin/promos').then(setPromo, (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      haptic('success');
      load();
      reload(); // shop prices / banner follow right away
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!promo) return error ? <Notice tone="error">{error}</Notice> : <Spinner />;

  if (editSale)
    return (
      <SaleForm
        draft={editSale}
        timeZone={promo.timeZone}
        currency={currency}
        onDone={() => {
          setEditSale(null);
          load();
          reload();
        }}
      />
    );
  if (editCode)
    return (
      <CodeForm
        draft={editCode}
        timeZone={promo.timeZone}
        currency={currency}
        onDone={() => {
          setEditCode(null);
          load();
        }}
      />
    );

  const ownerCodes = promo.codes.filter((c) => c.source === 'owner');
  const personal = promo.codes.filter((c) => c.source !== 'owner');

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold">العروض</h1>
        <p className="text-sm text-muted">تخفيضات بوقت (Black Friday، الويكاند…)، أكواد التخفيض، وبرنامج الصحاب. كلشي يتوقف، يرجع، يتبدل ولا يتمسح.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {(
          [
            ['sales', `التخفيضات (${promo.sales.length})`],
            ['codes', `أكواد التخفيض (${ownerCodes.length})`],
            ['referral', 'برنامج الصحاب'],
          ] as const
        ).map(([key, text]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${tab === key ? 'bg-ink text-white' : 'bg-card ring-1 ring-line'}`}
          >
            {text}
          </button>
        ))}
      </div>
      {error && <Notice tone="error">{error}</Notice>}

      {tab === 'sales' && (
        <>
          <div className="flex flex-wrap gap-2">
            <NewButton onClick={() => setEditSale({ name: 'Black Friday', kind: 'percent', value: 20, scope: 'all', recurring: 'none', showBanner: true, showCountdown: true, bannerText: 'على كل المتجر' })}>
              Black Friday
            </NewButton>
            <NewButton onClick={() => setEditSale({ name: 'تخفيض الويكاند', kind: 'percent', value: 10, scope: 'all', recurring: 'sat_sun', showBanner: true, showCountdown: true })}>
              تخفيض الويكاند
            </NewButton>
            <NewButton onClick={() => setEditSale({ name: '', kind: 'percent', value: 10, scope: 'all', recurring: 'none', showBanner: true, showCountdown: true })}>عرض خاص</NewButton>
          </div>
          {promo.sales.length === 0 ? (
            <Empty>ما كاين حتى تخفيض. ختار واحد من الفوق.</Empty>
          ) : (
            <ul className="space-y-3">
              {promo.sales.map((sale) => (
                <li key={sale.id} className="card p-4" data-testid="sale-row">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        <TagIcon width={18} height={18} className="text-sale" /> {sale.name}
                        <bdi dir="ltr" className="rounded-md bg-sale px-2 py-0.5 text-xs font-bold text-white">{label(sale.kind, sale.value, currency)}</bdi>
                        <Badge state={SALE_STATE[sale.state]} />
                      </p>
                      <p className="mt-1 text-sm text-muted">
                        {sale.scope === 'all' ? 'على كل السلع' : sale.scope === 'categories' ? `على ${sale.targetIds.length} قسم` : `على ${sale.targetIds.length} منتج`} · {RECURRING[sale.recurring]}
                      </p>
                      <p className="text-xs text-muted">
                        {sale.startsAt ? `من ${when(sale.startsAt)}` : 'من دابا'} {sale.endsAt ? `حتى ${when(sale.endsAt)}` : '· بلا نهاية'}
                        {sale.state === 'waiting' && sale.nextStart ? ` · كيبدا ${when(sale.nextStart)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {sale.state !== 'expired' && (
                        <Toggle
                          checked={sale.status === 'active'}
                          label={sale.status === 'active' ? 'شاعل' : 'طافي'}
                          onChange={(on) => act(() => api(`/admin/promos/sales/${sale.id}`, { method: 'PATCH', json: { status: on ? 'active' : 'paused' } }))}
                        />
                      )}
                    </div>
                  </div>
                  <RowActions
                    onEdit={() => setEditSale(sale)}
                    onDelete={async () => {
                      if (await confirmAction(`نمسح «${sale.name}»؟ الطلبات القديمة كتبقى كيف ما هي.`)) act(() => api(`/admin/promos/sales/${sale.id}`, { method: 'DELETE' }));
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {tab === 'codes' && (
        <>
          <NewButton onClick={() => setEditCode({ code: '', kind: 'percent', value: 10, minOrder: 0, maxUses: null, oncePerCustomer: true })}>كود جديد</NewButton>
          {ownerCodes.length === 0 ? <Empty>ما كاين حتى كود. زيد كود بحال SALE10.</Empty> : <CodeList codes={ownerCodes} currency={currency} act={act} onEdit={setEditCode} />}
          {personal.length > 0 && (
            <details className="card p-4">
              <summary className="cursor-pointer font-semibold">أكواد الصحاب والهدايا ({personal.length})</summary>
              <p className="mt-1 text-xs text-muted">كيتصاوبو بوحدهم: كود شخصي لكل زبون يشاركو، وكود هدية ملي يتأكد طلب صاحبو.</p>
              <div className="mt-3">
                <CodeList codes={personal} currency={currency} act={act} onEdit={setEditCode} />
              </div>
            </details>
          )}
        </>
      )}

      {tab === 'referral' && <ReferralForm initial={promo.referral} currency={currency} onSaved={load} />}
    </div>
  );
}

function CodeList({ codes, currency, act, onEdit }: { codes: Code[]; currency: string; act: (fn: () => Promise<unknown>) => void; onEdit: (c: Code) => void }) {
  return (
    <ul className="space-y-3">
      {codes.map((code) => (
        <li key={code.id} className="card p-4" data-testid="code-row">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="price rounded-lg bg-paper px-2.5 py-1 tracking-wider ring-1 ring-line" dir="ltr">
                  {code.code}
                </span>
                <bdi dir="ltr" className="font-bold text-sale">{label(code.kind, code.value, currency)}</bdi>
                <Badge state={CODE_STATE[code.state]} />
                {code.source !== 'owner' && <span className="text-xs text-muted">{code.source === 'referral' ? `كود ${code.ownerName}` : `هدية ل${code.ownerName}`}</span>}
              </p>
              <p className="mt-1 text-sm text-muted">
                تستعمل {code.uses}
                {code.maxUses ? ` / ${code.maxUses}` : ''} مرة · تخفيض {money(code.discountTotal, currency)}
                {code.minOrder ? ` · من ${money(code.minOrder, currency)}` : ''}
                {code.oncePerCustomer ? ' · مرة لكل زبون' : ''}
              </p>
              {(code.expiresAt || code.startsAt) && (
                <p className="text-xs text-muted">
                  {code.startsAt ? `من ${when(code.startsAt)} ` : ''}
                  {code.expiresAt ? `حتى ${when(code.expiresAt)}` : ''}
                </p>
              )}
            </div>
            {code.state !== 'expired' && code.state !== 'used_up' && (
              <Toggle
                checked={code.status === 'active'}
                label={code.status === 'active' ? 'شاعل' : 'طافي'}
                onChange={(on) => act(() => api(`/admin/promos/codes/${code.id}`, { method: 'PATCH', json: { status: on ? 'active' : 'paused' } }))}
              />
            )}
          </div>
          <RowActions
            onEdit={code.source === 'owner' ? () => onEdit(code) : undefined}
            onDelete={async () => {
              if (await confirmAction(`نمسح الكود ${code.code}؟ الطلبات القديمة كتبقى كيف ما هي.`)) act(() => api(`/admin/promos/codes/${code.id}`, { method: 'DELETE' }));
            }}
          />
        </li>
      ))}
    </ul>
  );
}

function SaleForm({ draft, timeZone, currency, onDone }: { draft: Partial<Sale>; timeZone: string; currency: string; onDone: () => void }) {
  const { data } = useApp();
  const [f, setF] = useState({
    name: draft.name ?? '',
    kind: draft.kind ?? ('percent' as Kind),
    value: String(draft.value ?? 10),
    scope: draft.scope ?? 'all',
    targetIds: draft.targetIds ?? [],
    startsAt: draft.startsAt ?? '',
    endsAt: draft.endsAt ?? '',
    recurring: draft.recurring ?? 'none',
    showBanner: draft.showBanner ?? true,
    showCountdown: draft.showCountdown ?? true,
    bannerText: draft.bannerText ?? '',
    status: draft.status ?? 'active',
  });
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const toggleTarget = (id: number) => set('targetIds', f.targetIds.includes(id) ? f.targetIds.filter((x) => x !== id) : [...f.targetIds, id]);
  const e = (field: string) => (err?.field === field ? err.text : null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, value: Number(digitsOnly(f.value) || 0) };
      await api(draft.id ? `/admin/promos/sales/${draft.id}` : '/admin/promos/sales', { method: draft.id ? 'PUT' : 'POST', json: body });
      haptic('success');
      onDone();
    } catch (x) {
      setErr({ field: (x as ApiError).field, text: (x as Error).message });
      setBusy(false);
    }
  }

  const choices = f.scope === 'categories' ? data!.categories.map((c) => ({ id: c.id, name: c.name })) : data!.products.map((p) => ({ id: p.id, name: p.name }));
  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-4" noValidate>
      <h1 className="text-xl font-semibold">{draft.id ? 'بدّل التخفيض' : 'تخفيض جديد'}</h1>
      <Field label="سمية العرض" hint="كتبان للزبون فوق الأثمنة (مثلاً Black Friday)." error={e('name')}>
        <input className="field" value={f.name} onChange={(x) => set('name', x.target.value)} maxLength={60} />
      </Field>
      <DiscountFields kind={f.kind} value={f.value} currency={currency} onKind={(k) => set('kind', k)} onValue={(v) => set('value', v)} error={e('value')} />
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-medium">على شنو؟</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['all', 'كل السلع'],
              ['categories', 'أقسام'],
              ['products', 'منتجات'],
            ] as const
          ).map(([key, text]) => (
            <Pill key={key} active={f.scope === key} onClick={() => setF({ ...f, scope: key, targetIds: [] })}>
              {text}
            </Pill>
          ))}
        </div>
        {f.scope !== 'all' && (
          <div className="card max-h-64 space-y-1 overflow-y-auto p-2">
            {choices.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-ink/5">
                <input type="checkbox" checked={f.targetIds.includes(c.id)} onChange={() => toggleTarget(c.id)} className="size-4 accent-[var(--brand)]" />
                {c.name}
              </label>
            ))}
          </div>
        )}
        {e('targetIds') && <p className="text-xs font-semibold text-danger">{e('targetIds')}</p>}
      </fieldset>
      <Field label="كيتعاود؟">
        <select className="field" value={f.recurring} onChange={(x) => set('recurring', x.target.value as Sale['recurring'])}>
          <option value="none">لا، مرة وحدة (بين البداية والنهاية)</option>
          <option value="sat_sun">كل ويكاند: السبت والأحد</option>
          <option value="fri_sun">كل ويكاند: الجمعة، السبت والأحد</option>
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="البداية (اختياري)" hint={`بتوقيت المتجر (${timeZone}). خاوي = من دابا.`} error={e('startsAt')}>
          <input type="datetime-local" className="field" dir="ltr" value={f.startsAt} onChange={(x) => set('startsAt', x.target.value)} />
        </Field>
        <Field label="النهاية (اختياري)" hint={f.recurring === 'none' ? 'ملي يوصل الوقت كيوقف بوحدو.' : 'آخر ويكاند. خاوي = كل ويكاند بلا نهاية.'} error={e('endsAt')}>
          <input type="datetime-local" className="field" dir="ltr" value={f.endsAt} onChange={(x) => set('endsAt', x.target.value)} />
        </Field>
      </div>
      <div className="card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">شريط العرض فالمتجر</span>
          <Toggle checked={f.showBanner} onChange={(v) => set('showBanner', v)} label={f.showBanner ? 'باين' : 'مخبي'} />
        </div>
        {f.showBanner && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-sm">العد التنازلي (حتى يسالي العرض)</span>
              <Toggle checked={f.showCountdown} onChange={(v) => set('showCountdown', v)} label={f.showCountdown ? 'باين' : 'مخبي'} />
            </div>
            <Field label="جملة قصيرة (اختياري)">
              <input className="field" value={f.bannerText} onChange={(x) => set('bannerText', x.target.value)} maxLength={120} placeholder="على كل المتجر، حتى نص الليل" />
            </Field>
          </>
        )}
      </div>
      {err && <Notice tone="error">{err.text}</Notice>}
      <FormButtons busy={busy} onCancel={onDone} />
    </form>
  );
}

function CodeForm({ draft, timeZone, currency, onDone }: { draft: Partial<Code>; timeZone: string; currency: string; onDone: () => void }) {
  const [f, setF] = useState({
    code: draft.code ?? '',
    kind: draft.kind ?? ('percent' as Kind),
    value: String(draft.value ?? 10),
    minOrder: String(draft.minOrder ?? 0),
    maxUses: draft.maxUses ? String(draft.maxUses) : '',
    oncePerCustomer: draft.oncePerCustomer ?? true,
    startsAt: draft.startsAt ?? '',
    expiresAt: draft.expiresAt ?? '',
    note: draft.note ?? '',
    status: draft.status ?? 'active',
  });
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const e = (field: string) => (err?.field === field ? err.text : null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, value: Number(digitsOnly(f.value) || 0), minOrder: Number(digitsOnly(f.minOrder) || 0), maxUses: Number(digitsOnly(f.maxUses) || 0) };
      await api(draft.id ? `/admin/promos/codes/${draft.id}` : '/admin/promos/codes', { method: draft.id ? 'PUT' : 'POST', json: body });
      haptic('success');
      onDone();
    } catch (x) {
      setErr({ field: (x as ApiError).field, text: (x as Error).message });
      setBusy(false);
    }
  }

  const random = () => set('code', Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''));
  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-4" noValidate>
      <h1 className="text-xl font-semibold">{draft.id ? 'بدّل الكود' : 'كود جديد'}</h1>
      <Field label="الكود" hint="حروف لاتينية وأرقام، بلا فراغات. مثلاً SALE10." error={e('code')}>
        <span className="flex gap-2">
          <input className="field uppercase" dir="ltr" value={f.code} onChange={(x) => set('code', x.target.value.toUpperCase())} maxLength={20} />
          <Button type="button" variant="plain" className="shrink-0" onClick={random}>
            عشوائي
          </Button>
        </span>
      </Field>
      <DiscountFields kind={f.kind} value={f.value} currency={currency} onKind={(k) => set('kind', k)} onValue={(v) => set('value', v)} error={e('value')} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`الحد الأدنى للطلب (${currency})`} hint="0 = بلا حد" error={e('minOrder')}>
          <input className="field price" inputMode="numeric" dir="ltr" value={f.minOrder} onChange={(x) => set('minOrder', digitsOnly(x.target.value))} />
        </Field>
        <Field label="شحال من مرة يتستعمل (فالمجموع)" hint="خاوي ولا 0 = بلا حد" error={e('maxUses')}>
          <input className="field price" inputMode="numeric" dir="ltr" value={f.maxUses} onChange={(x) => set('maxUses', digitsOnly(x.target.value))} />
        </Field>
      </div>
      <div className="card flex items-center justify-between px-4 py-3">
        <span className="text-sm">مرة وحدة لكل زبون (نفس رقم الهاتف)</span>
        <Toggle checked={f.oncePerCustomer} onChange={(v) => set('oncePerCustomer', v)} label={f.oncePerCustomer ? 'إيه' : 'لا'} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="البداية (اختياري)" hint={`بتوقيت المتجر (${timeZone})`} error={e('startsAt')}>
          <input type="datetime-local" className="field" dir="ltr" value={f.startsAt} onChange={(x) => set('startsAt', x.target.value)} />
        </Field>
        <Field label="ينتهي فـ (اختياري)" hint="ملي يوصل الوقت كيوقف بوحدو." error={e('expiresAt')}>
          <input type="datetime-local" className="field" dir="ltr" value={f.expiresAt} onChange={(x) => set('expiresAt', x.target.value)} />
        </Field>
      </div>
      <Field label="ملاحظة ليك (اختياري)">
        <input className="field" value={f.note} onChange={(x) => set('note', x.target.value)} maxLength={120} placeholder="مثلاً: للإنستغرام" />
      </Field>
      {err && <Notice tone="error">{err.text}</Notice>}
      <FormButtons busy={busy} onCancel={onDone} />
    </form>
  );
}

function ReferralForm({ initial, currency, onSaved }: { initial: Referral; currency: string; onSaved: () => void }) {
  const [f, setF] = useState({ ...initial, friendValue: String(initial.friendValue), rewardValue: String(initial.rewardValue), minOrder: String(initial.minOrder), rewardDays: String(initial.rewardDays) });
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api('/admin/promos/referral', {
        method: 'PUT',
        json: { ...f, friendValue: Number(digitsOnly(f.friendValue) || 0), rewardValue: Number(digitsOnly(f.rewardValue) || 0), minOrder: Number(digitsOnly(f.minOrder) || 0), rewardDays: Number(digitsOnly(f.rewardDays) || 0) },
      });
      haptic('success');
      setMsg({ tone: 'success', text: 'تسجّل برنامج الصحاب.' });
      onSaved();
    } catch (x) {
      setMsg({ tone: 'error', text: (x as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="card flex items-start gap-3 p-4">
        <GiftIcon className="mt-0.5 shrink-0 text-brand" />
        <div className="flex-1 text-sm leading-relaxed">
          <p className="font-semibold">كيفاش خدام؟</p>
          <p className="text-muted">
            كل زبون كيلقى كود شخصي فصفحة الطلب ديالو (وفتيليجرام ملي يتأكد الطلب). كيصيفطو لصحابو: الصاحب كياخد تخفيض فأول طلب، وملي تأكد نتا الطلب ديال الصاحب، الزبون الأول كياخد كود هدية لمرة وحدة.
          </p>
        </div>
        <Toggle checked={f.enabled} onChange={(v) => set('enabled', v)} label={f.enabled ? 'شاعل' : 'طافي'} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card space-y-3 p-4">
          <p className="font-semibold">الصاحب الجديد ياخد</p>
          <DiscountFields kind={f.friendKind} value={f.friendValue} currency={currency} onKind={(k) => set('friendKind', k)} onValue={(v) => set('friendValue', v)} />
        </div>
        <div className="card space-y-3 p-4">
          <p className="font-semibold">اللي شارك الكود ياخد (هدية)</p>
          <DiscountFields kind={f.rewardKind} value={f.rewardValue} currency={currency} onKind={(k) => set('rewardKind', k)} onValue={(v) => set('rewardValue', v)} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`الحد الأدنى للطلب (${currency})`} hint="0 = بلا حد">
          <input className="field price" inputMode="numeric" dir="ltr" value={f.minOrder} onChange={(x) => set('minOrder', digitsOnly(x.target.value))} />
        </Field>
        <Field label="الهدية صالحة شحال من نهار" hint="من بعد كتسالي بوحدها">
          <input className="field price" inputMode="numeric" dir="ltr" value={f.rewardDays} onChange={(x) => set('rewardDays', digitsOnly(x.target.value))} />
        </Field>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button type="submit" busy={busy} className="w-full sm:w-auto">
        حفظ
      </Button>
    </form>
  );
}

function DiscountFields({ kind, value, currency, onKind, onValue, error }: { kind: Kind; value: string; currency: string; onKind: (k: Kind) => void; onValue: (v: string) => void; error?: string | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">نوع التخفيض</legend>
        <div className="flex gap-2">
          <Pill active={kind === 'percent'} onClick={() => onKind('percent')}>
            نسبة %
          </Pill>
          <Pill active={kind === 'fixed'} onClick={() => onKind('fixed')}>
            مبلغ ({currency})
          </Pill>
        </div>
      </fieldset>
      <Field label={kind === 'percent' ? 'النسبة (1 حتى 90)' : `المبلغ (${currency})`} error={error}>
        <input className="field price" inputMode="numeric" dir="ltr" value={value} onChange={(x) => onValue(digitsOnly(x.target.value))} />
      </Field>
    </div>
  );
}

const Pill = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} aria-pressed={active} className={`rounded-full px-4 py-2 text-sm font-semibold ${active ? 'bg-ink text-white' : 'bg-card ring-1 ring-line'}`}>
    {children}
  </button>
);

const Badge = ({ state }: { state: [string, string] }) => <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state[1]}`}>{state[0]}</span>;

const Empty = ({ children }: { children: ReactNode }) => <p className="py-12 text-center text-muted">{children}</p>;

const NewButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-4 font-semibold text-on-brand">
    <PlusIcon width={18} height={18} /> {children}
  </button>
);

function RowActions({ onEdit, onDelete }: { onEdit?: () => void; onDelete: () => void }) {
  return (
    <div className="mt-3 flex gap-2 border-t border-line pt-3">
      {onEdit && (
        <button type="button" onClick={onEdit} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand hover:bg-brand/5">
          بدّل
        </button>
      )}
      <button type="button" onClick={onDelete} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger/5">
        <TrashIcon width={16} height={16} /> مسح
      </button>
    </div>
  );
}

function FormButtons({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return (
    <div className="flex gap-2">
      <Button type="submit" busy={busy} className="flex-1">
        حفظ
      </Button>
      <Button type="button" variant="plain" onClick={onCancel}>
        رجوع
      </Button>
    </div>
  );
}
