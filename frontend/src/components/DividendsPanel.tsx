import { useEffect, useState } from 'react';
import { Calendar, Coins, Percent, PlusCircle, Sparkles, Target, Trophy } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import type { DividendsSummaryResponse } from '../types';
import { formatAxisBRL, CLASS_META, formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { TickerLink } from './TickerLink';

interface DividendsPanelProps {
  portfolioVersion: number;
  onAddDividend: (assetId?: number) => void;
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return `${names[Number(m) - 1] ?? m}/${y?.slice(2) ?? ''}`;
}

export function DividendsPanel({ portfolioVersion, onAddDividend }: DividendsPanelProps) {
  const [data, setData] = useState<DividendsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [monthlyGoal, setMonthlyGoal] = useState<number>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('carteiralab-div-goal') : null;
    const parsed = saved ? Number(saved) : 1000;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
  });

  useEffect(() => {
    localStorage.setItem('carteiralab-div-goal', String(monthlyGoal));
  }, [monthlyGoal]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getDividends()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao carregar proventos.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  if (loading && !data) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Carregando análise de proventos...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-700">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const chartData = data.by_month.map((m) => ({
    ...m,
    label: formatMonthShort(m.month),
  }));

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Total em Proventos
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Coins className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">
            {formatBRL(data.total_received_brl)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Últimos 12m: <strong className="text-slate-700">{formatBRL(data.last_12m_brl)}</strong> (
            {data.payment_count} pagamentos)
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Média Mensal (12m)
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Calendar className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">
            {formatBRL(data.monthly_avg_12m_brl)}
          </div>
          <div className="mt-1 text-xs text-slate-500">renda passiva média por mês</div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Yield on Cost (12m)
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Percent className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-emerald-600 tabular-nums">
            {formatPct(data.portfolio_yoc_pct)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            DY atual sobre patrimônio:{' '}
            <strong className="text-slate-700">{formatPct(data.portfolio_dy_pct)}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Maior Pagador
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
              <Trophy className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-bold text-slate-900">
            {data.top_payer_ticker ?? '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {data.top_payer_ticker ? `${formatBRL(data.top_payer_brl)} acumulados` : 'Sem pagamentos'}
          </div>
        </div>
      </div>

      {/* Monthly Stacked Bar Chart */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Evolução Mensal de Proventos (BRL)
            </h2>
            <p className="text-xs text-slate-500">
              Dividendos, JCP e rendimentos agrupados por mês e classe de ativo
            </p>
          </div>
          <button
            onClick={() => onAddDividend()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 cursor-pointer"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            Lançar Provento
          </button>
        </div>

        {chartData.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            Nenhum provento registrado ainda. Lance dividendos ou rendimentos de FIIs para acompanhar sua renda passiva.
          </div>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -6, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatAxisBRL(Number(v))}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(value) => formatBRL(Number(value))}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="acoes_br" stackId="a" name="Ações BR" fill="#2563eb" radius={[0, 0, 0, 0]} maxBarSize={36} />
                <Bar dataKey="fiis" stackId="a" name="FIIs" fill="#0891b2" radius={[0, 0, 0, 0]} maxBarSize={36} />
                <Bar dataKey="internacional" stackId="a" name="Internacional" fill="#8b5cf6" radius={[6, 6, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Snowball 12m Projection + Passive Income Goal Tracker + Upcoming Data-Com */}
      {data.projected_by_month && data.projected_by_month.length > 0 && (() => {
        const projAvg = data.projected_monthly_avg_brl ?? 0;
        const projTotal = data.projected_12m_brl ?? 0;
        const currentCovPct = monthlyGoal > 0 ? Math.min(100, (data.monthly_avg_12m_brl / monthlyGoal) * 100) : 0;
        const projCovPct = monthlyGoal > 0 ? Math.min(100, (projAvg / monthlyGoal) * 100) : 0;
        const snowballChart = data.projected_by_month.map((m) => ({
          ...m,
          label: formatMonthShort(m.month),
        }));
        return (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Projected 12m Snowball Chart + Goal */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-amber-500" />
                    <h3 className="text-sm font-semibold text-slate-900">
                      Bola de Neve — Projeção de Proventos (Próximos 12 Meses)
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Estimativa mensal com base na sua posição atual e histórico/catálogo de pagamentos
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-[11px] text-slate-500">Projetado 12m</div>
                  <div className="text-lg font-bold text-emerald-600">{formatBRL(projTotal)}</div>
                  <div className="text-[10px] text-slate-500">~{formatBRL(projAvg)}/mês</div>
                </div>
              </div>

              {/* Interactive Monthly Passive Income Goal */}
              <div className="mb-4 rounded-xl bg-slate-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                    <Target className="h-3.5 w-3.5 text-blue-600" />
                    Meta de Renda Passiva Mensal:
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500">R$</span>
                    <input aria-label="Meta mensal de renda passiva (R$)"
                      type="number"
                      min={50}
                      step={50}
                      value={monthlyGoal}
                      onChange={(e) => setMonthlyGoal(Math.max(50, Number(e.target.value) || 50))}
                      className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </div>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all"
                    style={{ width: `${projCovPct}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>Realizado (12m): <strong>{formatDecimal(currentCovPct, 1)}%</strong> da meta</span>
                  <span className="font-semibold text-emerald-700">
                    Projetado (Próx. 12m): {formatDecimal(projCovPct, 1)}% da meta
                  </span>
                </div>
              </div>

              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={snowballChart} margin={{ top: 6, right: 10, left: -4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={(v) => formatAxisBRL(Number(v))} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(value) => formatBRL(Number(value))}
                      contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="acoes_br" stackId="p" name="Ações BR" fill="#2563eb" maxBarSize={26} />
                    <Bar dataKey="fiis" stackId="p" name="FIIs" fill="#0891b2" maxBarSize={26} />
                    <Bar dataKey="internacional" stackId="p" name="Internacional" fill="#8b5cf6" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Upcoming Estimated Data-Com & Payment Calendar */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Agenda Estimada de Proventos
                  </h3>
                  <p className="text-xs text-slate-500">
                    Próximas Datas-Com e pagamentos esperados da sua carteira
                  </p>
                </div>
                <Calendar className="h-4 w-4 text-blue-600" />
              </div>

              {data.upcoming_events && data.upcoming_events.length > 0 ? (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {data.upcoming_events.map((ev, idx) => (
                    <div
                      key={`${ev.ticker}-${ev.estimated_pay_date}-${idx}`}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 text-xs tabular-nums"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <TickerLink ticker={ev.ticker} />
                          <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-600">
                            {ev.basis === 'historico' ? 'Histórico' : 'Catálogo'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Data-Com est.: <strong>{formatDateBR(ev.estimated_ex_date)}</strong> · Pgto:{' '}
                          {formatDateBR(ev.estimated_pay_date)}
                        </div>
                      </div>
                      <div className="ml-2 text-right font-bold text-emerald-700">
                        {formatBRL(ev.estimated_amount_brl)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-slate-400">
                  Adicione ativos pagadores de proventos para visualizar a agenda estimada.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Ranking by Asset */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div className="border-b border-slate-100 p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Proventos por Ativo &amp; Yield on Cost
          </h3>
          <p className="text-xs text-slate-500">
            Yield on Cost mede quanto o ativo pagou nos últimos 12 meses em relação ao seu custo de aquisição
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-3 pr-3 pl-5">Ativo</th>
                <th className="px-3 py-3 text-right">Pagamentos</th>
                <th className="px-3 py-3 text-right">Último Pgto</th>
                <th className="px-3 py-3 text-right">Últimos 12m</th>
                <th className="px-3 py-3 text-right">Total Acumulado</th>
                <th className="px-3 py-3 text-right">Yield on Cost</th>
                <th className="px-3 py-3 text-right">DY Atual</th>
                <th className="py-3 pr-5 pl-3 text-right">Participação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.by_asset.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                    Nenhum provento registrado.
                  </td>
                </tr>
              ) : (
                data.by_asset.map((item) => {
                  const meta = CLASS_META[item.asset_class];
                  return (
                    <tr key={item.asset_id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 pr-3 pl-5">
                        <div className="flex items-center gap-2">
                          <TickerLink ticker={item.ticker} />
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}
                          >
                            {meta.label.replace(' (B3)', '')}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{item.name}</div>
                      </td>
                      <td className="px-3 py-3.5 text-right tabular-nums text-slate-600">
                        {item.payment_count}
                      </td>
                      <td className="px-3 py-3.5 text-right tabular-nums text-slate-500">
                        {item.last_payment_date ? formatDateBR(item.last_payment_date) : '—'}
                      </td>
                      <td className="px-3 py-3.5 text-right font-medium text-slate-800 tabular-nums">
                        {formatBRL(item.last_12m_brl)}
                      </td>
                      <td className="px-3 py-3.5 text-right font-bold text-slate-900 tabular-nums">
                        {formatBRL(item.total_brl)}
                      </td>
                      <td className="px-3 py-3.5 text-right tabular-nums">
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                          {formatPct(item.yield_on_cost_pct)}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 text-right font-medium text-slate-600 tabular-nums">
                        {formatPct(item.current_yield_pct)}
                      </td>
                      <td className="py-3.5 pr-5 pl-3 text-right tabular-nums">
                        <div className="flex items-center justify-end gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-amber-500"
                              style={{ width: `${Math.min(100, item.share_of_total_pct)}%` }}
                            />
                          </div>
                          <span className="w-11 font-medium text-slate-700">
                            {formatPct(item.share_of_total_pct)}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
