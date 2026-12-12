import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useApp } from '../../state';
import { Button, Notice, Spinner } from '../../components/ui';
import { DownloadIcon } from '../../components/icons';
import { api } from '../../lib/api';
import { money } from '../../lib/format';
import { downloadExport, type ExportFormat, type ExportKind } from '../../lib/download';
import { BarChart, HBars } from './charts';

type Period = 'today' | '7d' | '30d' | 'all';

interface Head {
  revenue: number;
  orders: number;
  customers: number;
  avgBasket: number;
  repeatCustomers: number;
  repeatRate: number;
}

interface Customer {
  key: string;
  name: string;
  phone: string;
  city: string;
  orders: number;
  spent: number;
  lastOrder: number;
  lifetimeOrders: number;
}

interface Sold {
  productId: number | null;
  name: string;
  qty: number;
  revenue: number;
  orders: number;
}

interface Analytics {
  period: Period;
  range: { from: number; to: number; days: number };
  currency: string;
  headline: Head & { cancelled: number };
  previous: Head | null;
  series: { key: string; label: string; revenue: number; orders: number }[];
  weekdays: { day: number; label: string; orders: number; revenue: number }[];
  hours: { hour: number; orders: number; revenue: number }[];
  customers: Customer[];
  cities: { city: string; orders: number; revenue: number; inferred: number }[];
  products: {
    bestByQty: Sold[];
    bestByRevenue: Sold[];
    slow: { productId: number; name: string; price: number; lastSold: number | null }[];
    neverSold: { productId: number; name: string; available: boolean }[];
    catalog: number;
  };
  restock: { productId: number | null; name: string; last7: number; prev7: number; perDay: number; nextWeek: number; trend: number; available: boolean }[];
  advice: { kind: string; tone: 'good' | 'warn' | 'info'; text: string; productId?: number | null }[];
  discounts?: Discounts;
}

interface Discounts {
  total: number;
  promo: number;
  code: number;
  orders: number;
  byCode: { code: string; uses: number; discount: number; revenue: number }[];
  byPromo: { name: string; orders: number; discount: number; revenue: number }[];
}

const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'اليوم' },
  { key: '7d', label: '7 أيام' },
  { key: '30d', label: '30 يوم' },
  { key: 'all', label: 'الكل' },
];

const shortDate = (unix: number) => new Date(unix * 1000).toLocaleDateString('ar-MA-u-nu-latn', { day: 'numeric', month: 'short', year: '2-digit' });

/** Owner analytics, computed by the Worker from the shop's own orders. */
export function StatsPage() {
  const { data } = useApp();
  const currency = data!.store.currency;
  const [period, setPeriod] = useState<Period>('30d');
  const [a, setA] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ text: string; source: 'ai' | 'rules'; state?: string } | null>(null);
  const tz = new Date().getTimezoneOffset();

  useEffect(() => {
    let live = true;
    setA(null);
    setSummary(null);
    setError(null);
    api<Analytics>(`/admin/analytics?period=${period}&tz=${tz}`).then(
      (r) => live && setA(r),
      (e) => live && setError(e.message),
    );
    // The AI summary is slower; it fills in when ready and never blocks the page.
    api<{ text: string; source: 'ai' | 'rules'; state?: string }>(`/admin/analytics/summary?period=${period}&tz=${tz}`).then(
      (r) => live && setSummary(r),
      () => live && setSummary({ text: '', source: 'rules' }),
    );
    return () => {
      live = false;
    };
  }, [period, tz]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="tablist" aria-label="الفترة">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              role="tab"
              aria-selected={period === p.key}
              onClick={() => setPeriod(p.key)}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${period === p.key ? 'bg-ink text-white' : 'bg-card ring-1 ring-line'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {a && <span className="text-xs text-muted">{a.period === 'today' ? 'من نص الليل حتى دابا' : `من ${shortDate(a.range.from)} حتى اليوم`}</span>}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {!a ? (
        !error && <Spinner />
      ) : (
        <>
          <Headline a={a} currency={currency} />

          <Card title="الخلاصة" aside={summary?.source === 'ai' ? <Chip>بالذكاء الاصطناعي</Chip> : summary ? <Chip muted>ملخص بسيط</Chip> : null}>
            {!summary ? (
              <p className="text-sm text-muted">كنحضّرو الخلاصة…</p>
            ) : (
              <>
                <p className="leading-8">{summary.text || '—'}</p>
                {summary.state === 'quota' && <p className="mt-1 text-xs text-muted">سالات الحصة ديال الذكاء الاصطناعي لليوم، غترجع غدا.</p>}
              </>
            )}
          </Card>

          <Restock a={a} />

          <Card title="المبيعات" aside={<span className="text-xs text-muted">{a.period === 'today' ? 'حسب الساعة' : a.series.length && a.series[0].key.length === 7 ? 'حسب الشهر' : 'حسب النهار'}</span>}>
            {a.headline.orders ? (
              <BarChart
                ariaLabel="المبيعات عبر الوقت"
                data={a.series.map((s) => ({ label: s.label, value: s.revenue, title: `${s.label}: ${money(s.revenue, currency)} · ${s.orders} طلب` }))}
              />
            ) : (
              <EmptyText />
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="أكثر الأيام طلبات">
              <BarChart ariaLabel="الطلبات حسب أيام الأسبوع" height={170} data={a.weekdays.map((d) => ({ label: d.label.replace('ال', ''), value: d.orders, title: `${d.label}: ${d.orders} طلب` }))} />
            </Card>
            <Card title="أكثر الساعات طلبات">
              <BarChart ariaLabel="الطلبات حسب الساعة" height={170} data={a.hours.map((h) => ({ label: `${h.hour}`, value: h.orders, title: `${h.hour}:00 → ${h.orders} طلب` }))} />
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="المدن" aside={<span className="text-xs text-muted">المدخول</span>}>
              <HBars rows={a.cities.slice(0, 10).map((c) => ({ key: c.city, label: c.city, value: c.revenue, note: `${c.orders} طلب` }))} unit={currency} />
              {a.cities.some((c) => c.inferred > 0) && <p className="mt-3 text-xs leading-6 text-muted">الطلبات القديمة بلا مدينة: خمّنّا المدينة من العنوان.</p>}
            </Card>
            <Products a={a} currency={currency} />
          </div>

          {a.discounts && <DiscountsCard d={a.discounts} currency={currency} />}

          <Customers a={a} currency={currency} period={period} />
        </>
      )}
    </div>
  );
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const Chip = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${muted ? 'bg-ink/5 text-muted' : 'bg-brand/10 text-brand'}`}>{children}</span>
);

const EmptyText = () => <p className="py-8 text-center text-sm text-muted">ما كاين حتى طلب فهاد الفترة.</p>;

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return null;
  if (before === 0) return now > 0 ? <span className="text-xs font-semibold text-bean">جديد</span> : null;
  const change = Math.round(((now - before) / before) * 100);
  if (change === 0) return <span className="text-xs text-muted">بحال قبل</span>;
  return (
    <span className={`price text-xs font-semibold ${change > 0 ? 'text-bean' : 'text-sale'}`} dir="ltr">
      {change > 0 ? '▲' : '▼'} {Math.abs(change)}%
    </span>
  );
}

function Headline({ a, currency }: { a: Analytics; currency: string }) {
  const h = a.headline;
  const p = a.previous ?? undefined;
  const cards = [
    { label: 'المدخول', value: money(h.revenue, currency), delta: <Delta now={h.revenue} before={p?.revenue} /> },
    { label: 'الطلبات', value: String(h.orders), delta: <Delta now={h.orders} before={p?.orders} />, note: h.cancelled ? `+ ${h.cancelled} ملغية` : undefined },
    { label: 'الكليان', value: String(h.customers), delta: <Delta now={h.customers} before={p?.customers} /> },
    { label: 'معدل الطلب', value: money(h.avgBasket, currency), delta: <Delta now={h.avgBasket} before={p?.avgBasket} /> },
    { label: 'كليان رجعو شراو', value: `${Math.round(h.repeatRate * 100)}%`, note: `${h.repeatCustomers} من ${h.customers}` },
  ];
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {cards.map((c, i) => (
        <div key={c.label} className={`card p-4 ${i === 0 ? 'col-span-2 lg:col-span-1' : ''}`}>
          <span className="block text-sm text-muted">{c.label}</span>
          <span className="price mt-1.5 block text-2xl">{c.value}</span>
          <span className="mt-1 flex min-h-5 items-center gap-2 text-xs text-muted">
            {c.delta}
            {c.note}
          </span>
        </div>
      ))}
    </section>
  );
}

function Restock({ a }: { a: Analytics }) {
  const icon = { good: 'bg-bean', warn: 'bg-sale', info: 'bg-brand' } as const;
  return (
    <Card title="شنو خاصك تجيب" aside={<span className="text-xs text-muted">على حساب آخر 14 يوم</span>}>
      <ul className="space-y-2.5">
        {a.advice.map((x, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-7">
            <span className={`mt-2.5 size-2 shrink-0 rounded-full ${icon[x.tone]}`} aria-hidden />
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
      {a.restock.length > 0 && (
        <div className="mt-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-start text-xs text-muted">
                <th className="py-2 text-start font-semibold">السلعة</th>
                <th className="w-16 px-1 py-2 text-center font-semibold sm:w-28">هاد السيمانة</th>
                <th className="w-16 px-1 py-2 text-center font-semibold sm:w-28">اللي قبلها</th>
                <th className="w-20 px-1 py-2 text-center font-semibold sm:w-36">وجّد للسيمانة الجاية</th>
              </tr>
            </thead>
            <tbody>
              {a.restock.map((r) => (
                <tr key={`${r.productId}-${r.name}`} className="border-b border-line/70 last:border-0">
                  <td className="py-2.5 pe-2 leading-6">
                    {r.name}
                    {!r.available && <span className="ms-2 rounded bg-sale/10 px-1.5 text-xs text-sale">مطفي</span>}
                  </td>
                  <td className="price py-2.5 text-center">{r.last7}</td>
                  <td className="price py-2.5 text-center text-muted">{r.prev7}</td>
                  <td className="price py-2.5 text-center font-bold">
                    ~{r.nextWeek}
                    {r.trend > 1.3 && <span className="ms-1 text-xs text-bean">▲</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">تقدير بسيط: آخر سيمانة كتحسب أكثر من اللي قبلها، وزدنا 10% باش ما تخصاكش السلعة.</p>
        </div>
      )}
    </Card>
  );
}

function Products({ a, currency }: { a: Analytics; currency: string }) {
  const [by, setBy] = useState<'qty' | 'revenue'>('qty');
  const list = by === 'qty' ? a.products.bestByQty : a.products.bestByRevenue;
  return (
    <Card
      title="أكثر السلع مبيعاً"
      aside={
        <div className="flex rounded-full bg-ink/5 p-0.5 text-xs font-semibold">
          {(['qty', 'revenue'] as const).map((k) => (
            <button key={k} onClick={() => setBy(k)} aria-pressed={by === k} className={`rounded-full px-3 py-1 ${by === k ? 'bg-card shadow-sm' : 'text-muted'}`}>
              {k === 'qty' ? 'بالعدد' : 'بالمدخول'}
            </button>
          ))}
        </div>
      }
    >
      <HBars
        rows={list.slice(0, 8).map((p) => ({ key: `${p.productId}-${p.name}`, label: p.name, value: by === 'qty' ? p.qty : p.revenue, note: by === 'qty' ? money(p.revenue, currency) : `${p.qty} قطعة` }))}
        unit={by === 'revenue' ? currency : undefined}
      />
      {(a.products.slow.length > 0 || a.products.neverSold.length > 0) && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">سلع واقفة فهاد الفترة ({a.products.slow.length})</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {a.products.slow.slice(0, 12).map((p) => (
              <li key={p.productId}>
                <Link to={`/admin/products/${p.productId}`} className="inline-block rounded-full bg-ink/5 px-3 py-1 text-xs hover:bg-ink/10">
                  {p.name}
                  <span className="text-muted"> · {p.lastSold ? `آخر بيع ${shortDate(p.lastSold)}` : 'عمرو ما تباع'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

type SortKey = 'name' | 'city' | 'orders' | 'spent' | 'lastOrder';

function Customers({ a, currency, period }: { a: Analytics; currency: string; period: Period }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'spent', desc: true });
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => {
    const sorted = [...a.customers].sort((x, y) => {
      const v = (c: Customer) => c[sort.key];
      const cmp = typeof v(x) === 'number' ? (v(x) as number) - (v(y) as number) : String(v(x)).localeCompare(String(v(y)), 'ar');
      return sort.desc ? -cmp : cmp;
    });
    return all ? sorted : sorted.slice(0, 25);
  }, [a.customers, sort, all]);

  const header = (key: SortKey, label: string, align = 'text-start') => (
    <th className={`py-2 font-semibold ${align}`} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'name' && key !== 'city' }))}>
        {label}
        <span className="text-[10px]">{sort.key === key ? (sort.desc ? '▼' : '▲') : '↕'}</span>
      </button>
    </th>
  );

  async function exportFile(kind: ExportKind, format: ExportFormat) {
    setBusy(format);
    setError(null);
    try {
      await downloadExport(kind, format, period);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card
      title={`الكليان (${a.customers.length})`}
      aside={
        <div className="flex gap-2">
          <Button type="button" variant="plain" className="min-h-9 px-3 text-sm" busy={busy === 'csv'} onClick={() => exportFile('customers', 'csv')}>
            <DownloadIcon width={16} height={16} /> CSV
          </Button>
          <Button type="button" variant="plain" className="min-h-9 px-3 text-sm" busy={busy === 'xlsx'} onClick={() => exportFile('customers', 'xlsx')}>
            <DownloadIcon width={16} height={16} /> Excel
          </Button>
        </div>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {a.customers.length === 0 ? (
        <EmptyText />
      ) : (
        <>
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  {header('name', 'الاسم')}
                  <th className="px-3 py-2 text-start font-semibold">الهاتف</th>
                  {header('city', 'المدينة')}
                  {header('orders', 'الطلبات', 'text-center')}
                  {header('spent', 'المجموع', 'text-end')}
                  {header('lastOrder', 'آخر طلب', 'text-end')}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.key} className="border-b border-line/70 last:border-0">
                    <td className="py-2.5 font-medium">
                      {c.name}
                      {c.lifetimeOrders >= 2 && <span className="ms-2 rounded bg-bean/10 px-1.5 text-[11px] text-bean">رجع شرا</span>}
                    </td>
                    <td className="price px-3 py-2.5">
                      <a href={`tel:${c.phone}`} dir="ltr" className="hover:text-brand">
                        {c.phone}
                      </a>
                    </td>
                    <td className="py-2.5">{c.city || '—'}</td>
                    <td className="price py-2.5 text-center">{c.orders}</td>
                    <td className="price py-2.5 text-end">{money(c.spent, currency)}</td>
                    <td className="py-2.5 text-end text-muted">{shortDate(c.lastOrder)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {a.customers.length > 25 && (
            <button onClick={() => setAll((v) => !v)} className="mt-3 text-sm font-semibold text-brand">
              {all ? 'بيّن غير 25' : `بيّن الكل (${a.customers.length})`}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

/** «العروض»: money given as discounts in the period, and which codes / sales were used (cancelled orders excluded). */
function DiscountsCard({ d, currency }: { d: Discounts; currency: string }) {
  return (
    <Card title="التخفيضات والأكواد" aside={<Link to="/admin/promos" className="text-sm font-semibold text-brand">العروض</Link>}>
      {d.orders === 0 ? (
        <p className="py-4 text-center text-sm text-muted">ما تستعمل حتى تخفيض ولا كود فهاد الفترة.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['مجموع التخفيضات', money(d.total, currency)],
              ['من العروض', money(d.promo, currency)],
              ['من الأكواد', money(d.code, currency)],
              ['طلبات فيها تخفيض', String(d.orders)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-paper p-3">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="price mt-1 text-lg">{value}</dd>
              </div>
            ))}
          </dl>
          {d.byCode.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="text-xs text-muted">
                  <tr className="text-start">
                    <th className="py-2 text-start font-medium">الكود</th>
                    <th className="py-2 text-start font-medium">مرات الاستعمال</th>
                    <th className="py-2 text-start font-medium">التخفيض</th>
                    <th className="py-2 text-start font-medium">مبيعات بالكود</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.byCode.slice(0, 10).map((x) => (
                    <tr key={x.code}>
                      <td className="py-2 font-semibold" dir="ltr">
                        <span className="float-right">{x.code}</span>
                      </td>
                      <td className="price py-2">{x.uses}</td>
                      <td className="price py-2">{money(x.discount, currency)}</td>
                      <td className="price py-2">{money(x.revenue, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {d.byPromo.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {d.byPromo.map((x) => (
                <li key={x.name} className="flex justify-between gap-3">
                  <span>{x.name}</span>
                  <span className="text-muted">
                    {x.orders} طلب · <span className="price">{money(x.discount, currency)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
