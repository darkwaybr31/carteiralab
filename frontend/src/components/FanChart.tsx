import { Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatAxisBRL, formatBRL } from '../utils/format';

export interface FanPoint {
  year: string;
  /** From the bad case to the good one. */
  range: [number, number];
  middle: number;
  invested: number;
}

const TICK = { fontSize: 12, fill: 'var(--muted)' };

/** Where the money may be in each year: 8 in 10 simulations end inside the band. */
export default function FanChart({ points, target }: { points: FanPoint[]; target: number | null }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={points} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
        <XAxis dataKey="year" tick={TICK} axisLine={false} tickLine={false} minTickGap={32} />
        <YAxis width={72} tick={TICK} axisLine={false} tickLine={false} tickCount={5} tickFormatter={(v) => formatAxisBRL(Number(v))} />
        <Tooltip
          cursor={{ stroke: 'var(--line-strong)' }}
          formatter={(value, name) => [Array.isArray(value) ? value.map((v) => formatBRL(Number(v))).join(' a ') : formatBRL(Number(value)), name]}
          contentStyle={{ backgroundColor: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 'var(--corner)', fontSize: 14, color: 'var(--ink)' }}
          itemStyle={{ color: 'var(--ink)' }}
        />
        <Area type="monotone" dataKey="range" name="8 em cada 10 casos" stroke="none" fill="var(--accent)" fillOpacity={0.18} activeDot={false} animationDuration={400} />
        <Line type="monotone" dataKey="middle" name="No meio" stroke="var(--accent)" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} animationDuration={400} />
        <Line type="monotone" dataKey="invested" name="O que você pôs" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} />
        {target !== null && <ReferenceLine y={target} stroke="var(--ink)" strokeDasharray="6 4" label={{ value: 'para viver de renda', position: 'insideTopLeft', fontSize: 12, fill: 'var(--ink)' }} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
