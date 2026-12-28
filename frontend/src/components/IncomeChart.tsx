import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AssetClass } from '../types';
import { CLASS_COLOR, CLASS_SHORT } from '../utils/classColor';
import { formatAxisBRL, formatBRL } from '../utils/format';
import { monthName } from '../utils/months';

export type IncomeMonth = { month: string; expected: boolean } & Record<AssetClass, number>;

const TICK = { fontSize: 12, fill: 'var(--muted)' };

/** Income of each month by class; what is still an estimate is paler. */
export default function IncomeChart({ months, classes, goal }: { months: IncomeMonth[]; classes: AssetClass[]; goal: number | null }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={months} margin={{ top: 12, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
        <XAxis dataKey="month" tickFormatter={(m) => monthName(String(m))} tick={TICK} axisLine={false} tickLine={false} minTickGap={16} />
        <YAxis width={64} tick={TICK} axisLine={false} tickLine={false} tickCount={4} tickFormatter={(v) => formatAxisBRL(Number(v))} />
        <Tooltip
          cursor={{ fill: 'var(--line)', opacity: 0.5 }}
          labelFormatter={(m, rows) => `${monthName(String(m))}${rows?.[0]?.payload?.expected ? ', previsto' : ''}`}
          formatter={(value, name) => [formatBRL(Number(value)), name]}
          contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
          itemStyle={{ color: 'var(--ink)' }}
        />
        {goal !== null && <ReferenceLine y={goal} ifOverflow="extendDomain" stroke="var(--ink)" strokeDasharray="5 4" />}
        {classes.map((c) => (
          <Bar key={c} dataKey={c} stackId="a" name={CLASS_SHORT[c]} stroke="var(--hero)" strokeWidth={1} animationDuration={400}>
            {months.map((m) => (
              <Cell key={m.month} fill={CLASS_COLOR[c]} fillOpacity={m.expected ? 0.4 : 1} />
            ))}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
