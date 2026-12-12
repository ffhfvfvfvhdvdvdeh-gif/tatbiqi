import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button, Notice, Spinner } from '../../components/ui';
import { QrCode } from '../../components/QrCode';
import { api } from '../../lib/api';
import { downloadExport } from '../../lib/download';
import { aiLine, useComboStatus, type AiState } from './useCombo';

type Tone = 'on' | 'wait' | 'off';

const toneOf = (state: AiState): Tone => (state === 'on' || state === 'mock' || state === 'error' ? 'on' : state === 'quota' ? 'wait' : 'off');

function Addon({ title, tone, line, children }: { title: string; tone: Tone; line: string; children: ReactNode }) {
  const chip = tone === 'on' ? 'bg-brand/10 text-brand' : tone === 'wait' ? 'bg-amber-100 text-amber-800' : 'bg-ink/5 text-muted';
  return (
    <section className="card space-y-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${chip}`}>{line}</span>
      </div>
      <div className="space-y-2 text-sm leading-7 text-ink/80">{children}</div>
    </section>
  );
}

/**
 * Built-in add-ons: all ON by default, nothing to set up and no key ever shown or asked for.
 * Each feature gets one plain Darija status line.
 */
export function AddonsPage() {
  const status = useComboStatus();
  const [result, setResult] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!status) return <Spinner />;
  const tvUrl = `${location.origin}${status.tv.path}`;
  const ai = status.ai.state;
  const aiTone = toneOf(ai);

  async function exportOrders(format: 'xlsx' | 'csv') {
    setBusy(format);
    setResult(null);
    try {
      await downloadExport('orders', format, 'all');
    } catch (e) {
      setResult({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function testSheet() {
    setBusy('sheet');
    setResult(null);
    try {
      await api('/admin/combo/test-sheet', { json: {} });
      setResult({ tone: 'success', text: 'تصيفط طلب تجريبي (رقم 0) للرابط. شوف الجدول ومسح السطر التجريبي.' });
    } catch (e) {
      setResult({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">الإضافات</h1>
        <p className="mt-1 text-sm leading-7 text-muted">كلشي مشعول وخدام بوحدو. ما خاصك تصايب حتى حساب ولا تلصق حتى مفتاح.</p>
      </div>

      <Addon title="الذكاء الاصطناعي: الأوصاف والمنيو" tone={aiTone} line={aiLine(ai)}>
        <p>كيكتب وصف قصير لأي منتج، وكيحوّل نص المنيو لمنتجات (السمية، الثمن، القسم) باش تراجعهم وتزيدهم.</p>
        <p className="text-xs text-muted">
          الحصة المجانية ديال كل نهار كافية لمئات الأوصاف. إلا سالات، كيخدم القارئ البسيط بلا ذكاء اصطناعي حتى لغدا.
        </p>
        <Link to="/admin/import" className="inline-block font-semibold text-brand">
          استيراد المنيو
        </Link>
      </Addon>

      <Addon title="المنيو من تصويرة" tone={aiTone} line={aiLine(ai)}>
        <p>صوّر المنيو بالتيليفون فلوحة التحكم، والذكاء الاصطناعي كيقرا الأسماء والأثمنة. ديما راجع الأثمنة قبل الحفظ.</p>
        <Link to="/admin/import" className="inline-block font-semibold text-brand">
          صوّر المنيو
        </Link>
      </Addon>

      <Addon
        title="الميساجات الصوتية → كتابة"
        tone={status.bot.enabled ? aiTone : 'off'}
        line={status.bot.enabled ? aiLine(ai) : 'كتخدم ملي يتربط البوت ديال تيليجرام'}
      >
        <p>ملي كليان كيصيفط ڤوكال للبوت، كيوصلك الڤوكال وتحتو الكلام مكتوب. الدارجة ماشي ديما مضبوطة: ملي تشك، سمع الڤوكال.</p>
      </Addon>

      <Addon title="الطلبات: لائحة وتحميل Excel" tone="on" line="خدامة">
        <p>كل الطلبات كتبقى هنا فلوحة التحكم. تقدر تحمّلهم بضغطة وحدة فملف Excel ولا CSV.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="plain" busy={busy === 'xlsx'} onClick={() => exportOrders('xlsx')}>
            تحميل Excel
          </Button>
          <Button type="button" variant="plain" busy={busy === 'csv'} onClick={() => exportOrders('csv')}>
            تحميل CSV
          </Button>
          <Link to="/admin/orders" className="inline-flex min-h-12 items-center px-3 font-semibold text-brand">
            الطلبات
          </Link>
        </div>
      </Addon>

      <Addon title="الإحصائيات" tone="on" line="خدامة">
        <p>المدخول، الكليان، المدن، أكثر السلع مبيعاً، و«شنو خاصك تجيب» للسيمانة الجاية.</p>
        <Link to="/admin/stats" className="inline-block font-semibold text-brand">
          شوف الإحصائيات
        </Link>
      </Addon>

      <Addon title="شاشة المحل (التلفزة)" tone="on" line="خدامة">
        <p>منيو كبير للتلفزة ديال المحل، كيتبدّل بوحدو بين الأقسام وكيتحدّث كل 5 دقايق. حل هاد الرابط فالمتصفح ديال التلفزة، ولا سكاني الكود بالتيليفون.</p>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <QrCode value={tvUrl} label="رمز QR لفتح شاشة المحل" />
          <div className="min-w-0 space-y-2">
            <code className="block break-all rounded-lg bg-ink/5 px-3 py-2 text-sm" dir="ltr">
              {tvUrl}
            </code>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="plain" onClick={() => navigator.clipboard?.writeText(tvUrl).then(() => setCopied(true), () => {})}>
                {copied ? 'تنسخ' : 'نسخ الرابط'}
              </Button>
              <a href={status.tv.path} target="_blank" rel="noreferrer" className="font-semibold text-brand">
                معاينة
              </a>
            </div>
            <p className="text-xs text-muted">اختياري: إلا عندك بزاف ديال الشاشات، تقدر تحطو فـ screenRIG (مجاني).</p>
          </div>
        </div>
      </Addon>

      {(status.overrides.caimex || status.overrides.cohere || status.overrides.webhook) && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-semibold">إعدادات متقدمة (دارها البائع، ماشي ضرورية)</summary>
          <ul className="mt-2 list-disc space-y-1 ps-5 leading-7 text-ink/80">
            {status.overrides.caimex && <li>النص: Caimex مشعول بلاصة Workers AI.</li>}
            {status.overrides.cohere && <li>الڤوكال: Cohere مشعول بلاصة Whisper.</li>}
            {status.overrides.webhook && (
              <li>
                الطلبات كتصيفط حتى لرابط خارجي (Google Sheet ولا غيرو).{' '}
                <Button type="button" variant="plain" busy={busy === 'sheet'} onClick={testSheet} className="mt-1">
                  صيفط طلب تجريبي
                </Button>
              </li>
            )}
          </ul>
        </details>
      )}

      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </div>
  );
}
