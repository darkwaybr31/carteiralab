import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { AssetClass, ClassBreakdownItem } from '../types';
import { formatBRL, formatPct } from '../utils/format';
import { Section } from './Ui';

/** The colour belongs to the class, whatever is hidden or how large it is. */
const CLASS_COLOR: Record<AssetClass, string> = {
  acoes_br: 'var(--chart-1)',
  fiis: 'var(--chart-2)',
  renda_fixa: 'var(--chart-3)',
  internacional: 'var(--chart-4)',
  cripto: 'var(--chart-5)',
};

const TOOLTIP = {
  backgroundColor: 'var(--ground)',
  border: '1px solid var(--line-strong)',
  borderRadius: 'var(--corner)',
  fontSize: 14,
  color: 'var(--ink)',
};

const shortLabel = (label: string) => label.replace(' (B3)', '');

export function AllocationDonut({ byClass }: { byClass: ClassBreakdownItem[] }) {
  const data = byClass.filter((c) => c.current_value_brl > 0);
  return (
    <Section title="Divisão por classe">
      {data.length === 0 ? (
        <p className="text-body text-muted">Nenhuma posição em aberto.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-line pt-4">
          <div className="h-44 w-44 shrink-0" role="img" aria-label="Rosca com a divisão por classe; os valores estão na lista ao lado">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="current_value_brl"
                  nameKey="label"
                  innerRadius="62%"
                  outerRadius="100%"
                  startAngle={90}
                  endAngle={-270}
                  stroke="var(--ground)"
                  strokeWidth={2}
                  isAnimationActive={false}
                >
                  {data.map((c) => (
                    <Cell key={c.asset_class} fill={CLASS_COLOR[c.asset_class]} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => formatBRL(Number(value))} contentStyle={TOOLTIP} itemStyle={{ color: 'var(--ink)' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="min-w-52 flex-1 text-body">
            {data.map((c) => (
              <li key={c.asset_class} className="flex items-baseline gap-2 border-b border-line py-1.5 last:border-0">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0" style={{ backgroundColor: CLASS_COLOR[c.asset_class] }} />
                <span className="mr-auto text-ink">{shortLabel(c.label)}</span>
                <span className="text-note text-muted tabular-nums">{formatBRL(c.current_value_brl)}</span>
                <span className="w-14 text-right font-medium text-ink tabular-nums">{formatPct(c.current_weight_pct)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

/** Lying down, with the name above each bar, so that it fits a narrow column as well as a wide one. */
export function AllocationBars({ byClass }: { byClass: ClassBreakdownItem[] }) {
  const max = Math.max(1, ...byClass.flatMap((c) => [c.current_weight_pct, c.target_pct]));
  const place = (v: number) => `${(v / max) * 100}%`;
  return (
    <Section
      title="Atual e meta"
      action={
        <p aria-hidden="true" className="flex gap-4 text-note text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-4 bg-accent" /> atual
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3.5 w-0.5 bg-ink" /> meta
          </span>
        </p>
      }
    >
      <ul className="space-y-3 border-t border-line pt-4">
        {byClass.map((c) => (
          <li key={c.asset_class}>
            <p className="flex items-baseline justify-between gap-3 text-body">
              <span className="text-ink">{shortLabel(c.label)}</span>
              <span className="text-note text-muted tabular-nums">
                <strong className="text-body font-semibold text-ink">{formatPct(c.current_weight_pct)}</strong> de {formatPct(c.target_pct)}
              </span>
            </p>
            <div aria-hidden="true" className="relative mt-1 h-3 bg-line">
              <div className="grow h-full rounded-r-xs bg-accent" style={{ width: place(c.current_weight_pct) }} />
              <div className="absolute -inset-y-1 w-0.5 bg-ink outline-1 outline-ground" style={{ left: `min(${place(c.target_pct)}, calc(100% - 2px))` }} />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
