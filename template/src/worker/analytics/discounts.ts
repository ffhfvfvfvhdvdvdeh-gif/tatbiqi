// Pure (no imports) so `npm test` can run it directly.

export function summarizeDiscounts(rows: { promoName: string; promoDiscount: number; code: string; codeDiscount: number; total: number }[]) {
  const byCode = new Map<string, { code: string; uses: number; discount: number; revenue: number }>();
  const byPromo = new Map<string, { name: string; orders: number; discount: number; revenue: number }>();
  let promo = 0;
  let code = 0;
  for (const r of rows) {
    promo += r.promoDiscount;
    code += r.codeDiscount;
    if (r.codeDiscount > 0 && r.code) {
      const x = byCode.get(r.code) ?? { code: r.code, uses: 0, discount: 0, revenue: 0 };
      x.uses++;
      x.discount += r.codeDiscount;
      x.revenue += r.total;
      byCode.set(r.code, x);
    }
    if (r.promoDiscount > 0) {
      const name = r.promoName || 'تخفيض';
      const x = byPromo.get(name) ?? { name, orders: 0, discount: 0, revenue: 0 };
      x.orders++;
      x.discount += r.promoDiscount;
      x.revenue += r.total;
      byPromo.set(name, x);
    }
  }
  return {
    total: promo + code,
    promo,
    code,
    orders: rows.length,
    byCode: [...byCode.values()].sort((a, b) => b.uses - a.uses || b.discount - a.discount),
    byPromo: [...byPromo.values()].sort((a, b) => b.discount - a.discount),
  };
}
