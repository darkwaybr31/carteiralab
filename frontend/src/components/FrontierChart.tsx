import { CartesianGrid, Cell, LabelList, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { FrontierPoint } from '../types';
import { formatDecimal, formatPct } from '../utils/format';

const TICK = { fontSize: 12, fill: 'var(--muted)' };

export interface FrontierMark {
  key: string;
  label: string;
  vol_pct: number;
  return_pct: number;
}

/** Each pale dot is one way of splitting the same assets; the named ones are worth comparing. */
export default function FrontierChart({ cloud, marks }: { cloud: FrontierPoint[]; marks: FrontierMark[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ScatterChart margin={{ top: 16, right: 24, left: 0, bottom: 20 }}>
        <CartesianGrid stroke="var(--line)" />
        <XAxis
          type="number"
          dataKey="vol_pct"
          name="Oscilação"
          tick={TICK}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v) => `${formatDecimal(Number(v), 0)}%`}
          label={{ value: 'oscilação ao ano', position: 'insideBottom', offset: -12, fontSize: 12, fill: 'var(--muted)' }}
        />
        <YAxis type="number" dataKey="return_pct" name="Retorno" width={48} tick={TICK} axisLine={false} tickLine={false} tickFormatter={(v) => `${formatDecimal(Number(v), 0)}%`} />
        <Tooltip
          cursor={false}
          formatter={(value, name) => [formatPct(Number(value)), name]}
          contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
          itemStyle={{ color: 'var(--ink)' }}
        />
        <Scatter data={cloud} fill="var(--line-strong)" fillOpacity={0.55} isAnimationActive={false} shape={({ cx, cy }: { cx?: number; cy?: number }) => <circle cx={cx} cy={cy} r={3} fill="var(--line-strong)" fillOpacity={0.6} />} />
        <Scatter data={marks} isAnimationActive={false}>
          {marks.map((m) => (
            <Cell key={m.key} fill={m.key === 'current' ? 'var(--accent)' : 'var(--ink)'} stroke="var(--ground)" strokeWidth={2} />
          ))}
          <LabelList
            dataKey="label"
            content={({ x, y, width, height, value, index }) => {
              const mark = marks[Number(index)];
              const [cx, cy] = [Number(x) + Number(width) / 2, Number(y) + Number(height) / 2];
              // These two are usually side by side
              const beside = mark?.key === 'risk_parity';
              return (
                <text x={cx + (beside ? 10 : mark?.key === 'min_variance' ? -4 : 0)} y={beside ? cy + 4 : cy - 11} textAnchor={beside || mark?.key === 'min_variance' ? 'start' : 'middle'} fontSize={12} fontWeight={600} fill="var(--ink)">
                  {value}
                </text>
              );
            }}
          />
        </Scatter>
      </ScatterChart>
    </ResponsiveContainer>
  );
}
