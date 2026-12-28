import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DrawdownPoint } from '../types';
import { formatDateBR, formatDecimal, formatPct } from '../utils/format';

const TICK = { fontSize: 12, fill: 'var(--muted)' };

/** How far below its best moment the portfolio was, day by day. */
export default function DrawdownChart({ series }: { series: DrawdownPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={series} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <XAxis
          dataKey="date"
          orientation="top"
          tick={TICK}
          axisLine={{ stroke: 'var(--line-strong)' }}
          tickLine={false}
          minTickGap={56}
          tickFormatter={(d) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace(' de ', '/')}
        />
        <YAxis width={48} tick={TICK} axisLine={false} tickLine={false} tickCount={5} tickFormatter={(v) => `${formatDecimal(Number(v), 0)}%`} />
        <Tooltip
          cursor={{ stroke: 'var(--line-strong)' }}
          labelFormatter={(d) => formatDateBR(String(d))}
          formatter={(value, name) => [formatPct(Number(value)), name]}
          contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
          itemStyle={{ color: 'var(--ink)' }}
        />
        <Area type="monotone" dataKey="drawdown_pct" name="Carteira" stroke="var(--loss)" strokeWidth={2} fill="var(--map-down)" fillOpacity={0.45} activeDot={{ r: 4 }} animationDuration={500} />
        <Line type="monotone" dataKey="ibov_drawdown_pct" name="Ibovespa" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
