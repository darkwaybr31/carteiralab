import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PerformancePoint } from '../types';
import { formatAxisBRL, formatBRL, formatDateBR } from '../utils/format';

const TICK = { fontSize: 12, fill: 'var(--muted)' };

/** Value of the portfolio over time, with the money put into it, less what came out, as a dashed line: the distance is the result. */
export default function EvolutionChart({ series }: { series: PerformancePoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={series} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <XAxis
          dataKey="date"
          tick={TICK}
          axisLine={false}
          tickLine={false}
          minTickGap={56}
          tickFormatter={(d) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace(' de ', '/')}
        />
        <YAxis width={70} tick={TICK} axisLine={false} tickLine={false} tickCount={4} tickFormatter={(v) => formatAxisBRL(Number(v))} />
        <Tooltip
          cursor={{ stroke: 'var(--line-strong)' }}
          labelFormatter={(d) => formatDateBR(String(d))}
          formatter={(value, name) => [formatBRL(Number(value)), name]}
          contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
          itemStyle={{ color: 'var(--ink)' }}
        />
        <Area type="monotone" dataKey="portfolio_value_brl" name="Patrimônio" stroke="var(--accent)" strokeWidth={2} fill="var(--accent)" fillOpacity={0.14} dot={false} activeDot={{ r: 4 }} animationDuration={500} />
        <Line type="stepAfter" dataKey="invested_brl" name="Aplicado, menos o que saiu" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
