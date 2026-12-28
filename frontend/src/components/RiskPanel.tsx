import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Info,
  Layers,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import type { RiskAnalysisResponse, RiskPeriod } from '../types';
import { CLASS_META, formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { QuantLabSection } from './QuantLabSection';
import { TickerLink } from './TickerLink';
import { maskText } from '../utils/privacy';

interface RiskPanelProps {
  portfolioVersion: number;
}

const PERIODS: Array<{ value: RiskPeriod; label: string }> = [
  { value: '6m', label: '6M' },
  { value: '1y', label: '1A' },
  { value: 'all', label: 'Tudo' },
];

function correlationCellStyle(val: number, isDiagonal: boolean): string {
  if (isDiagonal) return 'bg-slate-900 text-white';
  if (val >= 0.7) return 'bg-rose-700 text-white';
  if (val >= 0.45) return 'bg-amber-200 text-amber-950';
  if (val >= 0.2) return 'bg-amber-50 text-amber-900';
  if (val <= -0.25) return 'bg-emerald-700 text-white';
  if (val <= -0.05) return 'bg-emerald-100 text-emerald-900';
  return 'bg-slate-100 text-slate-700';
}

function volatilityLabel(vol: number): { label: string; style: string } {
  if (vol < 8) return { label: 'Conservadora', style: 'bg-emerald-50 text-emerald-700' };
  if (vol < 16) return { label: 'Moderada', style: 'bg-blue-50 text-blue-700' };
  return { label: 'Arrojada', style: 'bg-amber-50 text-amber-700' };
}

export function RiskPanel({ portfolioVersion }: RiskPanelProps) {
  const [period, setPeriod] = useState<RiskPeriod>('all');
  const [data, setData] = useState<RiskAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getRiskAnalysis(period)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao calcular análise de risco.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, portfolioVersion]);

  if (loading && !data) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Calculando volatilidade, drawdown e matriz de correlação...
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

  const m = data.metrics;
  const volMeta = volatilityLabel(m.annualized_vol_pct);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Risco, Correlação &amp; Diversificação
            </h2>
            <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${volMeta.style}`}>
              Volatilidade {volMeta.label}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Entenda os motores de risco da carteira, quedas máximas históricas e o quanto seus ativos se movem juntos
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => setPeriod(p.value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                period === p.value
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Risk KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Volatilidade Anualizada
            </span>
            <Gauge className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 tabular-nums">
            {formatPct(m.annualized_vol_pct)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            Retorno anualizado: <strong className="text-slate-700">{formatPct(m.annualized_return_pct, true)}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Índice de Sharpe (vs. CDI)
            </span>
            <ShieldAlert className="h-4 w-4 text-emerald-600" />
          </div>
          <div
            className={`mt-2.5 text-2xl font-bold tabular-nums ${
              m.sharpe_ratio >= 0.5
                ? 'text-emerald-600'
                : m.sharpe_ratio >= 0
                  ? 'text-slate-900'
                  : 'text-rose-600'
            }`}
          >
            {formatDecimal(m.sharpe_ratio, 2)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            Sortino (só quedas): <strong className="text-slate-700">{formatDecimal(m.sortino_ratio, 2)}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Max Drawdown
            </span>
            <TrendingDown className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-rose-600 tabular-nums">
            {formatPct(m.max_drawdown_pct)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            VaR 95% diário: <strong className="text-slate-700">{formatPct(m.var_95_daily_pct)}</strong> ({formatBRL(m.var_95_daily_brl)})
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Beta (IBOV) &amp; Diversificação
            </span>
            <Layers className="h-4 w-4 text-violet-600" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {formatDecimal(m.beta_vs_ibov, 2)}
            </span>
            <span className="text-xs text-slate-500">beta</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            Ativos efetivos: <strong className="text-slate-700">{formatDecimal(m.effective_asset_count, 1)}</strong> · Top 3: <strong className="text-slate-700">{formatPct(m.top3_concentration_pct)}</strong>
          </div>
        </div>
      </div>

      {/* Educational Diagnosis Alerts */}
      {data.alerts.length > 0 && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.alerts.map((alert, idx) => {
            const style =
              alert.level === 'good'
                ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900'
                : alert.level === 'warning'
                  ? 'border-amber-200 bg-amber-50/60 text-amber-950'
                  : 'border-blue-200 bg-blue-50/50 text-blue-950';
            const Icon =
              alert.level === 'good'
                ? CheckCircle2
                : alert.level === 'warning'
                  ? AlertTriangle
                  : Info;
            const iconColor =
              alert.level === 'good'
                ? 'text-emerald-600'
                : alert.level === 'warning'
                  ? 'text-amber-600'
                  : 'text-blue-600';

            return (
              <div key={idx} className={`flex items-start gap-3 rounded-2xl border p-4 ${style}`}>
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
                <div>
                  <div className="text-xs font-semibold">{alert.title}</div>
                  <p className="mt-0.5 text-[11px] opacity-80">{maskText(alert.detail)}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Underwater Drawdown Chart */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Curva de Drawdown (Queda a partir do Topo Histórico)
            </h3>
            <p className="text-xs text-slate-500">
              Compare o quanto sua carteira caiu nos piores momentos versus o IBOV
            </p>
          </div>
          {m.max_drawdown_peak_date && m.max_drawdown_trough_date && (
            <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700">
              Pior queda: {formatDateBR(m.max_drawdown_peak_date)} → {formatDateBR(m.max_drawdown_trough_date)}
            </span>
          )}
        </div>

        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.drawdown_series} margin={{ top: 8, right: 16, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="ddGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#e11d48" stopOpacity={0.05} />
                  <stop offset="95%" stopColor="#e11d48" stopOpacity={0.28} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis
                dataKey="date"
                tickFormatter={(d) => formatDateBR(String(d)).slice(0, 5)}
                minTickGap={32}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => `${formatDecimal(Number(v), 0)}%`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                labelFormatter={(label) => formatDateBR(String(label))}
                formatter={(value) => `${formatDecimal(Number(value), 2)}%`}
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="monotone"
                dataKey="drawdown_pct"
                name="Drawdown Carteira"
                stroke="#e11d48"
                strokeWidth={2}
                fill="url(#ddGrad)"
              />
              <Area
                type="monotone"
                dataKey="ibov_drawdown_pct"
                name="Drawdown IBOV"
                stroke="#94a3b8"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                fill="none"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Exposure by Risk Factor & Sector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <h3 className="text-sm font-semibold text-slate-900">
            Exposição por Motor de Risco / Indexador
          </h3>
          <p className="mb-4 text-xs text-slate-500">
            Quais forças econômicas (Juros, Inflação, Bolsa BR, Dólar, Cripto) movem seu patrimônio
          </p>
          <div className="space-y-3">
            {data.by_risk_factor.map((item) => (
              <div key={item.name}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">
                    {item.name}{' '}
                    <span className="text-[11px] text-slate-400">({item.asset_count})</span>
                  </span>
                  <span className="tabular-nums text-slate-900">
                    <strong>{formatPct(item.weight_pct)}</strong>{' '}
                    <span className="text-slate-400">· {formatBRL(item.value_brl)}</span>
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${item.weight_pct}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <h3 className="text-sm font-semibold text-slate-900">Exposição por Setor / Segmento</h3>
          <p className="mb-4 text-xs text-slate-500">
            Identifique concentrações setoriais entre ações, FIIs, ETFs e renda fixa
          </p>
          <div className="space-y-3">
            {data.by_sector.slice(0, 8).map((item) => (
              <div key={item.name}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">{item.name}</span>
                  <span className="tabular-nums text-slate-900">
                    <strong>{formatPct(item.weight_pct)}</strong>{' '}
                    <span className="text-slate-400">· {formatBRL(item.value_brl)}</span>
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${item.weight_pct}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Correlation Heatmap */}
      {data.correlation.tickers.length > 1 && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Matriz de Correlação entre Ativos (Retornos em BRL)
              </h3>
              <p className="text-xs text-slate-500">
                Valores próximos de +1,00 indicam ativos que sobem e caem juntos; próximos de 0 ou negativos ampliam a diversificação
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] tabular-nums">
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-700">
                Média: <strong>{formatDecimal(data.correlation.average_correlation, 2)}</strong>
              </span>
              {data.correlation.lowest_pair && (
                <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700">
                  Mais descorrelacionado:{' '}
                  <strong>
                    {data.correlation.lowest_pair.ticker_a} × {data.correlation.lowest_pair.ticker_b}
                  </strong>{' '}
                  ({formatDecimal(data.correlation.lowest_pair.correlation, 2)})
                </span>
              )}
              {data.correlation.highest_pair && (
                <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700">
                  Maior sobreposição:{' '}
                  <strong>
                    {data.correlation.highest_pair.ticker_a} × {data.correlation.highest_pair.ticker_b}
                  </strong>{' '}
                  ({formatDecimal(data.correlation.highest_pair.correlation, 2)})
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1 text-[11px]">
              <thead>
                <tr>
                  <th className="p-1.5 text-left text-slate-400">Ativo</th>
                  {data.correlation.tickers.map((t) => (
                    <th key={t} className="min-w-[58px] p-1.5 text-center font-semibold text-slate-700">
                      {t.length > 9 ? `${t.slice(0, 8)}…` : t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.correlation.tickers.map((rowTicker, i) => (
                  <tr key={rowTicker}>
                    <td className="whitespace-nowrap pr-2 font-semibold text-slate-700">
                      {rowTicker}
                    </td>
                    {data.correlation.matrix[i].map((val, j) => (
                      <td
                        key={`${i}-${j}`}
                        title={`${rowTicker} × ${data.correlation.tickers[j]}: ${formatDecimal(val, 2)}`}
                        className={`rounded-md px-2 py-2 text-center font-semibold tabular-nums ${correlationCellStyle(
                          val,
                          i === j
                        )}`}
                      >
                        {formatDecimal(val, 2)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Individual Asset Risk Table */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div className="border-b border-slate-100 p-5">
          <h3 className="text-sm font-semibold text-slate-900">Risco Individual por Ativo</h3>
          <p className="text-xs text-slate-500">
            Volatilidade anualizada, maior queda no período e sensibilidade (Beta) ao IBOV
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-3 pr-3 pl-5">Ativo</th>
                <th className="px-3 py-3 text-right">Peso na Carteira</th>
                <th className="px-3 py-3 text-right">Volatilidade a.a.</th>
                <th className="px-3 py-3 text-right">Max Drawdown</th>
                <th className="py-3 pr-5 pl-3 text-right">Beta vs. IBOV</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.asset_risks.map((a) => {
                const meta = CLASS_META[a.asset_class];
                return (
                  <tr key={a.asset_id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-3 pl-5">
                      <div className="flex items-center gap-2">
                        <TickerLink ticker={a.ticker} />
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}>
                          {meta.label.replace(' (B3)', '')}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">{a.name}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-800 tabular-nums">
                      {formatPct(a.weight_pct)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          a.annualized_vol_pct > 25
                            ? 'bg-amber-50 text-amber-700'
                            : a.annualized_vol_pct < 5
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {formatPct(a.annualized_vol_pct)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-rose-600 tabular-nums">
                      {formatPct(a.max_drawdown_pct)}
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right font-medium text-slate-700 tabular-nums">
                      {formatDecimal(a.beta_vs_ibov, 2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quant Lab: Stress Testing, Efficient Frontier (Markowitz/Risk Parity) & Fama-French Factors */}
      <QuantLabSection portfolioVersion={portfolioVersion} />
    </div>
  );
}
