import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api/client';
import type { TransactionItem } from '../types';
import { formatDateBR, formatNative } from '../utils/format';

const PERIODS = [
  { days: 180, label: '6M' },
  { days: 365, label: '1A' },
  { days: 1095, label: '3A' },
];

interface ChartPoint {
  date: string;
  close: number;
  bought: boolean;
  sold: boolean;
}

interface AssetPriceChartProps {
  symbol: string;
  currency: string;
  transactions: TransactionItem[];
  avgPrice: number | null;
}

/** Up and filled for a purchase, down and hollow for a sale: the shape tells them apart, not the color. */
function TradeMark({ cx, cy, payload }: { cx?: number; cy?: number; payload?: ChartPoint }) {
  if (cx === undefined || cy === undefined || !payload) return null;
  return (
    <g className="stroke-blue-600 [stroke-linejoin:round]" strokeWidth={2}>
      {payload.bought && <path d={`M${cx - 5},${cy + 13} L${cx + 5},${cy + 13} L${cx},${cy + 5} Z`} className="fill-blue-600" />}
      {payload.sold && <path d={`M${cx - 5},${cy - 13} L${cx + 5},${cy - 13} L${cx},${cy - 5} Z`} className="fill-white dark:fill-slate-900" />}
    </g>
  );
}

export function AssetPriceChart({ symbol, currency, transactions, avgPrice }: AssetPriceChartProps) {
  const [days, setDays] = useState(365);
  const [closes, setCloses] = useState<Array<{ date: string; close: number }> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setCloses(null);
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10); // the source may send more
    api.getOpenBBHistory(symbol, 'nasdaq', days, undefined, controller.signal).then(
      // Offline the API simulates a curve for the Terminal; here only real prices are shown
      (res) => setCloses(/synthetic|unavailable/.test(res.provider) ? [] : res.points.filter((p) => p.date >= since)),
      () => {
        if (!controller.signal.aborted) setCloses([]);
      }
    );
    return () => controller.abort();
  }, [symbol, days]);

  const points = useMemo<ChartPoint[]>(() => {
    const out = (closes ?? []).map((p) => ({ date: p.date.slice(0, 10), close: p.close, bought: false, sold: false }));
    for (const tx of transactions) {
      if (tx.tx_type !== 'buy' && tx.tx_type !== 'sell') continue;
      if (out.length === 0 || tx.trade_date < out[0].date) continue;
      const point = out.find((p) => p.date >= tx.trade_date); // next session when the market was closed
      if (point) point[tx.tx_type === 'buy' ? 'bought' : 'sold'] = true;
    }
    return out;
  }, [closes, transactions]);

  const price = (v: number) => formatNative(v, currency);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Preço</h3>
          <p className="text-[11px] text-slate-500">Fechamentos já ajustados por desdobramentos e bonificações</p>
        </div>
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Período do gráfico">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              aria-pressed={days === p.days}
              onClick={() => setDays(p.days)}
              className={`rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer ${
                days === p.days ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 h-64">
        {points.length > 1 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 16, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#f1f5f9" />
              <XAxis
                dataKey="date"
                tickFormatter={(d) => `${String(d).slice(5, 7)}/${String(d).slice(2, 4)}`}
                minTickGap={48}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={['auto', 'auto']}
                width={76}
                tickFormatter={(v) => price(Number(v))}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                labelFormatter={(d) => formatDateBR(String(d))}
                formatter={(value, _name, item) => {
                  const p = item.payload as ChartPoint;
                  const trade = [p.bought && 'compra', p.sold && 'venda'].filter(Boolean).join(' e ');
                  return [price(Number(value)), trade ? `Fechamento (${trade})` : 'Fechamento'];
                }}
                contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
              />
              {avgPrice !== null && (
                <ReferenceLine y={avgPrice} ifOverflow="extendDomain" stroke="#64748b" strokeWidth={1.5} strokeDasharray="6 4" />
              )}
              <Line
                dataKey="close"
                type="linear"
                stroke="#2563eb"
                strokeWidth={2}
                isAnimationActive={false}
                dot={({ key, ...props }) => <TradeMark key={key} {...props} />}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            {closes === null ? 'Carregando preços...' : 'Sem histórico de preços agora. Verifique a conexão e tente de novo.'}
          </div>
        )}
      </div>

      {points.length > 1 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
          {points.some((p) => p.bought) && (
            <li className="flex items-center gap-1.5">
              <svg width="12" height="12" aria-hidden="true"><path d="M1,11 L11,11 L6,2 Z" className="fill-blue-600" /></svg>
              Compra
            </li>
          )}
          {points.some((p) => p.sold) && (
            <li className="flex items-center gap-1.5">
              <svg width="12" height="12" aria-hidden="true"><path d="M2,2 L10,2 L6,9 Z" className="fill-none stroke-blue-600" strokeWidth={2} /></svg>
              Venda
            </li>
          )}
          {avgPrice !== null && (
            <li className="flex items-center gap-1.5">
              <svg width="18" height="4" aria-hidden="true"><path d="M0,2 H18" stroke="#64748b" strokeWidth={1.5} strokeDasharray="6 4" /></svg>
              Seu preço médio: {price(avgPrice)}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
