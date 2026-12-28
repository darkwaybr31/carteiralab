import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PerformancePoint } from '../types';
import { formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { niceTicks, spread } from '../utils/returns';

export interface ReturnLine {
  key: 'portfolio_pct' | 'cdi_pct' | 'ibov_pct' | 'ipca_pct' | 'sp500_brl_pct';
  label: string;
  color: string;
  dash?: string;
}

const HEIGHT = 300;
const TOP = 10;
const AXIS = 26;
const TICK = { fontSize: 12, fill: 'var(--muted)' };

/** Accumulated return of each line, named at its end. The portfolio is the thick one. */
export default function ReturnChart({ series, lines, focus }: { series: PerformancePoint[]; lines: ReturnLine[]; focus: string | null }) {
  let [low, high] = [0, 0];
  for (const point of series)
    for (const { key } of lines) {
      low = Math.min(low, point[key]);
      high = Math.max(high, point[key]);
    }
  const ticks = niceTicks(low, high);
  const [bottom, top] = [ticks[0], ticks[ticks.length - 1]];
  const plot = HEIGHT - TOP - AXIS;
  const last = series[series.length - 1];
  const ends = spread(lines.map(({ key }) => ((top - last[key]) / (top - bottom)) * plot), 16, plot);

  return (
    <div className="flex" style={{ height: HEIGHT }}>
      <div className="min-w-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: TOP, right: 4, left: 0, bottom: 0 }}>
            <XAxis
              dataKey="date"
              height={AXIS}
              tick={TICK}
              axisLine={false}
              tickLine={false}
              minTickGap={56}
              tickFormatter={(d) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace(' de ', '/')}
            />
            <YAxis
              width={48}
              domain={[bottom, top]}
              ticks={ticks}
              interval={0}
              tick={TICK}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `${formatDecimal(Number(v), Math.abs(ticks[1] - ticks[0]) < 1 ? 1 : 0)}%`}
            />
            <ReferenceLine y={0} stroke="var(--line-strong)" />
            <Tooltip
              cursor={{ stroke: 'var(--line-strong)' }}
              labelFormatter={(d) => formatDateBR(String(d))}
              formatter={(value, name) => [formatPct(Number(value), true), name]}
              itemSorter={(item) => -Number(item.value)}
              contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
              itemStyle={{ color: 'var(--ink)' }}
            />
            {[...lines].reverse().map(({ key, label, color, dash }) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={label}
                stroke={color}
                strokeWidth={key === 'portfolio_pct' || focus === key ? 3 : 1.75}
                strokeDasharray={dash}
                strokeOpacity={focus && focus !== key ? 0.25 : 1}
                dot={false}
                activeDot={{ r: 4 }}
                animationDuration={500}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ul aria-hidden="true" className="relative w-20 shrink-0 text-note max-sm:hidden" style={{ marginTop: TOP }}>
        {lines.map(({ key, label, color }, i) => (
          <li
            key={key}
            className={`absolute flex items-center gap-1 whitespace-nowrap transition-opacity ${key === 'portfolio_pct' ? 'font-semibold text-ink' : 'text-muted'} ${focus && focus !== key ? 'opacity-40' : ''}`}
            style={{ top: ends[i], transform: 'translateY(-50%)' }}
          >
            <span className="h-2 w-2 rounded-box" style={{ backgroundColor: color }} />
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
