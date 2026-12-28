import type { StudyIndicator } from '../types';
import { formatDecimal } from '../utils/format';

/** What being better means, for each figure. */
const PHRASE: Record<string, string> = {
  pe_ratio: 'mais barato que',
  pb_ratio: 'mais barato que',
  ev_ebitda: 'mais barato que',
  dividend_yield_pct: 'paga mais que',
  roe_pct: 'rende mais que',
  net_margin_pct: 'lucra mais por venda que',
  debt_ebitda: 'deve menos que',
};

export const indicatorText = (i: StudyIndicator) => (i.unit === '%' ? `${formatDecimal(i.value)}%` : i.unit === 'x' ? formatDecimal(i.value) : formatDecimal(i.value, 0));

/**
 * The figure on the range of the market: the strip goes from the 10% lowest to the 10% highest, the darker part has half
 * of the assets, and the mark is this one.
 */
export function IndicatorBar({ item, group }: { item: StudyIndicator; group: string }) {
  const p = item.peers;
  const place = (v: number) => (p && p.high > p.low ? Math.min(98, Math.max(2, ((v - p.low) / (p.high - p.low)) * 100)) : 50);
  return (
    <li className="border-t border-line py-2.5 text-body">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-ink">{item.label}</span>
        <strong className="text-lead font-semibold text-ink tabular-nums">{indicatorText(item)}</strong>
      </p>
      {p && (
        <>
          <div aria-hidden="true" className="relative my-1.5 h-2.5 rounded-box bg-line">
            <span className="absolute inset-y-0 bg-line-strong" style={{ left: `${place(p.first_quarter)}%`, width: `${place(p.third_quarter) - place(p.first_quarter)}%` }} />
            <span className="absolute -inset-y-1 w-1.5 -translate-x-1/2 rounded-xs bg-accent ring-2 ring-ground" style={{ left: `${place(item.value)}%` }} />
          </div>
          <p className="flex justify-between gap-3 text-note text-muted tabular-nums">
            <span>
              {PHRASE[item.key] ?? 'melhor que'} <strong className="font-semibold text-ink">{p.better_than_pct}%</strong> {group}
            </span>
            <span className="whitespace-nowrap">no meio: {formatDecimal(p.median)}{item.unit === '%' && '%'}</span>
          </p>
        </>
      )}
      {!p && item.value <= 0 && ['pe_ratio', 'pb_ratio', 'ev_ebitda'].includes(item.key) && (
        <p className="text-note text-muted">Negativo, por prejuízo ou patrimônio negativo: não dá para comparar.</p>
      )}
      {item.from_catalog && <p className="text-note text-muted">Do catálogo do app, de janeiro de 2025.</p>}
    </li>
  );
}
