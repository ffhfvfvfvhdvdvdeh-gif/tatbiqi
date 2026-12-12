import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../../state';
import { Button, Field, Notice } from '../../components/ui';
import { CameraIcon, TrashIcon } from '../../components/icons';
import { api } from '../../lib/api';
import { haptic } from '../../lib/telegram';
import { shrinkImage } from '../../lib/image';
import { aiLine, aiUsable, useComboStatus } from './useCombo';

interface Row {
  key: number;
  include: boolean;
  name: string;
  description: string;
  price: string;
  category: string;
  review?: boolean;
}

interface Parsed {
  products: { name: string; description: string; price: number; category: string; review?: boolean }[];
  engine?: 'caimex' | 'workers-ai' | 'workers-ai-vision' | 'regex';
  warning?: string;
}

let nextKey = 1;
const toRows = (list: Parsed['products']): Row[] =>
  list.map((p) => ({ key: nextKey++, include: true, name: p.name, description: p.description, price: p.review ? '' : String(p.price), category: p.category, review: p.review }));

const ENGINE_LABELS: Record<NonNullable<Parsed['engine']>, string> = {
  'workers-ai': 'الذكاء الاصطناعي (Cloudflare Workers AI)',
  'workers-ai-vision': 'قراءة الصورة بالذكاء الاصطناعي (Cloudflare Workers AI)',
  caimex: 'الذكاء الاصطناعي (Caimex، اختياري)',
  regex: 'القارئ البسيط بدون ذكاء اصطناعي',
};

/**
 * Built-in add-on: photograph the menu (or paste its text, or upload the JSON from the optional PC tool),
 * review the rows, add them to the shop. Photo and text use Workers AI with zero setup.
 */
export function ImportPage() {
  const { data, reload } = useApp();
  const status = useComboStatus();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [engine, setEngine] = useState<string | null>(null);
  const [busy, setBusy] = useState<'parse' | 'photo' | 'save' | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const categoryNames = useMemo(() => data!.categories.map((c) => c.name), [data]);
  const chosen = rows.filter((r) => r.include);
  const missingPrice = chosen.filter((r) => !/^\d+$/.test(r.price) || Number(r.price) <= 0);

  const update = (key: number, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function parse() {
    setBusy('parse');
    setError(null);
    setNotice(null);
    try {
      const result = await api<Parsed>('/admin/combo/import/parse', { json: { text } });
      setRows(toRows(result.products));
      setEngine(ENGINE_LABELS[result.engine ?? 'regex']);
      if (result.warning) setNotice(result.warning);
      if (!result.products.length) setError('لم نجد منتجات بسعر في هذا النص. تأكد أن كل منتج بجانبه سعره.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function readPhoto(file: File | undefined) {
    if (!file) return;
    setBusy('photo');
    setError(null);
    setNotice(null);
    try {
      // Smaller upload, same readability: 1600 px on the long side is plenty for a printed menu.
      const small = await shrinkImage(file, 1600, true);
      const form = new FormData();
      form.set('photo', small);
      const result = await api<Parsed>('/admin/combo/import/photo', { form });
      setRows(toRows(result.products));
      setEngine(ENGINE_LABELS[result.engine ?? 'workers-ai-vision']);
      setNotice('راجع كل سطر: الذكاء الاصطناعي يقدر يغلط فالسمية ولا الثمن.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadJson(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const json = JSON.parse(await file.text());
      const list = Array.isArray(json) ? json : json.products;
      if (!Array.isArray(list)) throw new Error();
      setRows(toRows(list));
      setEngine(`ملف ${file.name}`);
    } catch {
      setError('الملف ليس ملف منتجات صالحاً (products.json من أداة الاستيراد).');
    }
  }

  async function describe(row: Row) {
    setBusy(row.key);
    setError(null);
    const categoryId = data!.categories.find((c) => c.name === row.category)?.id ?? null;
    try {
      const { description } = await api<{ description: string }>('/admin/combo/describe', {
        json: { name: row.name, categoryId, notes: row.description },
      });
      update(row.key, { description });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('save');
    setError(null);
    try {
      const result = await api<{ created: unknown[]; skipped: string[]; newCategories: string[] }>('/admin/combo/import/commit', {
        json: { products: chosen.map((r) => ({ name: r.name, description: r.description, price: Number(r.price), category: r.category })) },
      });
      haptic('success');
      reload();
      setRows([]);
      setText('');
      setNotice(
        [
          `أضفنا ${result.created.length} منتجاً.`,
          result.newCategories.length ? `أقسام جديدة: ${result.newCategories.join('، ')}.` : '',
          result.skipped.length ? `تجاهلنا ${result.skipped.length} لأن اسمها موجود: ${result.skipped.join('، ')}.` : '',
          'أضف الصور من صفحة المنتجات.',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold">استيراد المنيو</h1>
        <p className="mt-1 text-sm text-muted">
          صوّر المنيو ولا لصق النص ديالو، راجع الأسماء والأثمنة، ومن بعد زيدهم للمتجر دفعة وحدة.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className={`rounded-full px-3 py-1 font-semibold ${aiUsable(status) ? 'bg-brand/10 text-brand' : 'bg-ink/5 text-muted'}`}>
          الذكاء الاصطناعي: {status ? aiLine(status.ai.state) : '…'}
        </span>
      </div>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">صوّر المنيو</h2>
        <p className="text-sm leading-7 text-ink/80">
          صوّر المنيو بالتيليفون (من قريب وبضوء مزيان) ولا اختار تصويرة. الذكاء الاصطناعي كيقرا الأسماء والأثمنة، ومن بعد كتراجعهم قبل ما يتزادو.
        </p>
        <label
          className={`inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-brand px-5 font-semibold text-on-brand ${busy === 'photo' ? 'pointer-events-none opacity-70' : ''}`}
        >
          <CameraIcon width={20} height={20} />
          {busy === 'photo' ? 'كنقراو الصورة…' : 'صوّر ولا اختار تصويرة'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              void readPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {status && !aiUsable(status) && <p className="text-xs leading-6 text-muted">ملي الذكاء الاصطناعي ما يكونش متاح، الصق نص المنيو تحت.</p>}
      </section>

      <section className="card space-y-3 p-4">
        <Field label="نص المنيو" hint="سطر لكل منتج مع سعره، مثل: شباكية بالعسل 90 درهم. العناوين بدون سعر تصبح أقساماً.">
          <textarea
            className="field min-h-40 font-mono text-sm"
            dir="auto"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'حلويات تقليدية\nمقروط بالتمر ..... 60 درهم\nكعب الغزال 120 DH\nمشروبات\nأتاي بالنعناع 15 DH'}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={parse} busy={busy === 'parse'} disabled={text.trim().length < 3}>
            حلّل النص
          </Button>
          <label className="inline-flex min-h-12 cursor-pointer items-center rounded-xl border border-line bg-card px-5 font-semibold hover:border-ink/30">
            ارفع ملف products.json
            <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => loadJson(e.target.files?.[0])} />
          </label>
        </div>
        <p className="text-xs leading-6 text-muted">
          اختياري للبائع فقط: أداة الحاسوب <code className="rounded bg-ink/5 px-1" dir="ltr">tools/import_menu.py</code> (Docling بدون إنترنت) كتخرج ملف products.json تقدر ترفعو هنا.
        </p>
      </section>

      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      {rows.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">
              راجع المنتجات ({chosen.length} من {rows.length})
            </h2>
            {engine && <span className="text-xs text-muted">المصدر: {engine}</span>}
          </div>
          {missingPrice.length > 0 && (
            <Notice tone="info">{`${missingPrice.length} منتج بدون سعر واضح (لم تُقرأ جيداً). اكتب السعر أو ألغِ تحديده.`}</Notice>
          )}
          <datalist id="import-categories">
            {categoryNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <ul className="card divide-y divide-line">
            {rows.map((row) => {
              const bad = row.include && (!/^\d+$/.test(row.price) || Number(row.price) <= 0);
              return (
                <li key={row.key} className={`grid gap-2 p-3 sm:grid-cols-[auto_2fr_1.3fr_7rem_auto] sm:items-start ${row.include ? '' : 'opacity-50'}`}>
                  <input
                    type="checkbox"
                    className="mt-3.5 size-5 accent-[var(--color-brand)]"
                    checked={row.include}
                    onChange={(e) => update(row.key, { include: e.target.checked })}
                    aria-label={`تضمين ${row.name}`}
                  />
                  <div className="space-y-1.5">
                    <input className="field" value={row.name} onChange={(e) => update(row.key, { name: e.target.value })} aria-label="الاسم" />
                    <div className="flex gap-1.5">
                      <input
                        className="field text-sm"
                        value={row.description}
                        onChange={(e) => update(row.key, { description: e.target.value })}
                        placeholder="الوصف (اختياري)"
                        aria-label="الوصف"
                      />
                      {aiUsable(status) && (
                        <Button type="button" variant="plain" className="shrink-0 px-3 text-sm" busy={busy === row.key} onClick={() => describe(row)}>
                          اكتب وصفاً
                        </Button>
                      )}
                    </div>
                  </div>
                  <input
                    className="field"
                    list="import-categories"
                    value={row.category}
                    onChange={(e) => update(row.key, { category: e.target.value })}
                    aria-label="القسم"
                  />
                  <input
                    className={`field price ${bad ? "ring-2 ring-danger/50" : ""}`}
                    inputMode="numeric"
                    value={row.price}
                    placeholder="السعر"
                    onChange={(e) => update(row.key, { price: e.target.value.replace(/\D/g, '') })}
                    aria-label={`السعر (${data!.store.currency})`}
                  />
                  <button
                    type="button"
                    onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))}
                    className="grid size-12 place-items-center rounded-xl text-muted hover:bg-danger/5 hover:text-danger"
                    aria-label="حذف السطر"
                  >
                    <TrashIcon width={18} height={18} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={save} busy={busy === 'save'} disabled={!chosen.length || missingPrice.length > 0}>
              أضف {chosen.length} منتجات للمتجر
            </Button>
            <span className="text-xs text-muted">تُضاف متاحة للطلب وبدون صور. الأسماء الموجودة مسبقاً لا تتكرر.</span>
          </div>
        </section>
      )}

      <p className="text-xs text-muted">
        بعد الإضافة: <Link to="/admin/products" className="font-semibold text-brand">المنتجات</Link> لإضافة الصور.
      </p>
    </div>
  );
}
