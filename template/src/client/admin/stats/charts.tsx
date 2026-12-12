import { useLayoutEffect, useRef, useState } from 'react';

// Plain SVG / CSS charts: no chart library, no CDN. Right-to-left: time runs from right (oldest) to left (newest),
// like the text around it.

export const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

export interface Bar {
  label: string;
  value: number;
  /** Tooltip text (title) for the bar. */
  title?: string;
  highlight?: boolean;
}

/** Width of an element in CSS pixels, so the SVG is drawn at real size (crisp, readable text on phones). */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Vertical bars (sales over time, weekdays, hours). */
export function BarChart({ data, height = 190, ariaLabel }: { data: Bar[]; height?: number; ariaLabel: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const n = Math.max(1, data.length);
  const max = Math.max(1, ...data.map((d) => d.value));
  const slot = width / n;
  const top = 20;
  const bottom = 22;
  const plot = height - top - bottom;
  const every = Math.max(1, Math.ceil(34 / Math.max(1, slot)));
  const gap = Math.min(6, slot * 0.25);
  // RTL: index 0 (oldest) on the right.
  const x = (i: number) => width - (i + 1) * slot;
  const peak = data.reduce((best, d, i) => (d.value > data[best].value ? i : best), 0);
  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="block">
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1={0} x2={width} y1={top + plot * (1 - f)} y2={top + plot * (1 - f)} className="stroke-line" strokeWidth={1} />
          ))}
          <line x1={0} x2={width} y1={top + plot} y2={top + plot} className="stroke-ink/20" strokeWidth={1} />
          {data.map((d, i) => {
            const h = d.value > 0 ? Math.max(2, (d.value / max) * plot) : 0;
            const isPeak = i === peak && d.value > 0;
            return (
              <g key={`${d.label}-${i}`}>
                <rect x={x(i) + gap / 2} y={top + plot - h} width={Math.max(1, slot - gap)} height={h} rx={Math.min(4, slot / 4)} className={d.highlight || isPeak ? 'fill-brand' : 'fill-brand/40'}>
                  <title>{d.title ?? `${d.label}: ${d.value}`}</title>
                </rect>
                {isPeak && (
                  <text x={Math.min(width - 18, Math.max(18, x(i) + slot / 2))} y={top + plot - h - 6} textAnchor="middle" className="fill-ink text-[11px] font-semibold">
                    {compact(d.value)}
                  </text>
                )}
                {(n - 1 - i) % every === 0 && (
                  <text x={x(i) + slot / 2} y={height - 6} textAnchor="middle" className="fill-muted text-[10.5px]">
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Horizontal bars as plain HTML (cities, products): reads well on phones and wraps long Arabic names. */
export function HBars({ rows, unit }: { rows: { key: string; label: string; value: number; note?: string }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">ما كاين والو فهاد الفترة.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{r.label}</span>
            <span className="price shrink-0 text-muted">
              {r.value.toLocaleString('en-US')}
              {unit ? ` ${unit}` : ''}
              {r.note ? <span className="ms-1 text-xs">· {r.note}</span> : null}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink/5">
            <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
