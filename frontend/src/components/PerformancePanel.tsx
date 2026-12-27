import { useEffect, useState } from 'react';
import { Activity, Award, Flame, Info, TrendingDown, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import type { PerformancePeriod, PerformanceResponse } from '../types';
import { formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';

interface PerformancePanelProps {
  portfolioVersion: number;
  onRefreshQuotes: () => Promise<void>;
}

const PERIODS: Array<{ value: PerformancePeriod; label: string }> = [
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '1y', label: '1A' },
  { value: 'ytd', label: 'No Ano (YTD)' },
  { value: 'all', label: 'Tudo' },
];

const BENCHMARKS = [
  { key: 'cdi_pct', label: 'CDI', color: '#10b981' },
  { key: 'ibov_pct', label: 'IBOV', color: '#f59e0b' },
  { key: 'ipca_pct', label: 'IPCA', color: '#ef4444' },
  { key: 'sp500_brl_pct', label: 'S&P 500 (BRL)', color: '#8b5cf6' },
] as const;

type BenchKey = (typeof BENCHMARKS)[number]['key'];

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const idx = Number(m) - 1;
  return `${names[idx] ?? m}/${y?.slice(2) ?? ''}`;
}

export function PerformancePanel({ portfolioVersion, onRefreshQuotes }: PerformancePanelProps) {
  const [period, setPeriod] = useState<PerformancePeriod>('all');
  const [visibleBenchmarks, setVisibleBenchmarks] = useState<Record<BenchKey, boolean>>({
    cdi_pct: true,
    ibov_pct: true,
    ipca_pct: true,
    sp500_brl_pct: false,
  });
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getPerformance(period)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao carregar performance.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, portfolioVersion]);

  const toggleBench = (key: BenchKey) => {
    setVisibleBenchmarks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (loading && !data) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Calculando curva histórica (TWR) e benchmarks...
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

  if (!data || data.series.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        Registre pelo menos uma compra para visualizar a evolução histórica da carteira.
      </div>
    );
  }

  const m = data.metrics;
  const isPortPos = m.portfolio_return_pct >= 0;
  const isAlphaPos = m.alpha_vs_ibov_pct >= 0;
  const isRealPos = m.real_return_pct >= 0;

  return (
    <div className="space-y-5">
      {/* Header controls + data source notice */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Performance vs. Benchmarks (Sistema de Cotas / TWR)
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                m.data_mode === 'live'
                  ? 'bg-emerald-50 text-emerald-700'
                  : m.data_mode === 'mixed'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              {m.data_mode === 'live'
                ? 'Série Histórica Real (Yahoo + BCB)'
                : m.data_mode === 'mixed'
                  ? 'Histórico Parcial + Estimado'
                  : 'Curva Estimada (Offline)'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Isola o efeito de novos aportes para medir o retorno real dos investimentos com proventos incluídos
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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

      {m.data_mode !== 'live' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-800">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-blue-600" />
            <span>
              Os pontos intermediários estão estimados a partir dos preços das suas operações. Clique em{' '}
              <strong>Atualizar Cotações</strong> para sincronizar o histórico diário real do Yahoo Finance e do Banco Central.
            </span>
          </div>
          <button
            onClick={onRefreshQuotes}
            className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            Sincronizar Agora
          </button>
        </div>
      )}

      {/* Performance KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Retorno da Carteira (TWR)
            </span>
            <Activity className="h-4 w-4 text-blue-600" />
          </div>
          <div
            className={`mt-2.5 text-2xl font-bold tabular-nums ${
              isPortPos ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {formatPct(m.portfolio_return_pct, true)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {m.start_date && m.end_date
              ? `${formatDateBR(m.start_date)} até ${formatDateBR(m.end_date)}`
              : 'Período selecionado'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Desempenho vs. CDI
            </span>
            <Award className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 tabular-nums">
            {m.pct_of_cdi !== null ? `${formatDecimal(m.pct_of_cdi, 0)}% do CDI` : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            CDI no período: <strong className="text-slate-700">{formatPct(m.cdi_return_pct, true)}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Retorno Real (acima IPCA)
            </span>
            <Flame className="h-4 w-4 text-amber-500" />
          </div>
          <div
            className={`mt-2.5 text-2xl font-bold tabular-nums ${
              isRealPos ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {formatPct(m.real_return_pct, true)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            IPCA acumulado: <strong className="text-slate-700">{formatPct(m.ipca_return_pct, true)}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Spread vs. IBOV
            </span>
            {isAlphaPos ? (
              <TrendingUp className="h-4 w-4 text-emerald-600" />
            ) : (
              <TrendingDown className="h-4 w-4 text-rose-600" />
            )}
          </div>
          <div
            className={`mt-2.5 text-2xl font-bold tabular-nums ${
              isAlphaPos ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {m.alpha_vs_ibov_pct > 0 ? '+' : ''}
            {formatDecimal(m.alpha_vs_ibov_pct, 2)} p.p.
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            IBOV: <strong className="text-slate-700">{formatPct(m.ibov_return_pct, true)}</strong> · S&amp;P (BRL):{' '}
            <strong className="text-slate-700">{formatPct(m.sp500_brl_return_pct, true)}</strong>
          </div>
        </div>
      </div>

      {/* XIRR (MWR) vs. Annualized TWR & Behavior Gap */}
      {(m.xirr_annual_pct != null || m.twr_annual_pct != null) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              XIRR Anualizado (Retorno no Bolso / MWR)
            </div>
            <div
              className={`mt-1.5 text-xl font-bold tabular-nums ${
                (m.xirr_annual_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'
              }`}
            >
              {m.xirr_annual_pct != null ? `${formatPct(m.xirr_annual_pct, true)} a.a.` : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Pondera exatamente as datas e tamanhos dos seus aportes e resgates.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              TWR Anualizado (Qualidade da Carteira)
            </div>
            <div
              className={`mt-1.5 text-xl font-bold tabular-nums ${
                (m.twr_annual_pct ?? 0) >= 0 ? 'text-blue-600' : 'text-rose-600'
              }`}
            >
              {m.twr_annual_pct != null ? `${formatPct(m.twr_annual_pct, true)} a.a.` : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Isola o timing de aportes para medir apenas a seleção de ativos.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Behavior Gap (XIRR − TWR)
            </div>
            <div
              className={`mt-1.5 text-xl font-bold tabular-nums ${
                (m.behavior_gap_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-amber-600'
              }`}
            >
              {m.behavior_gap_pct != null
                ? `${m.behavior_gap_pct > 0 ? '+' : ''}${formatDecimal(m.behavior_gap_pct, 2)} p.p.`
                : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {m.behavior_gap_pct == null
                ? 'Não foi possível calcular o XIRR neste período.'
                : m.behavior_gap_pct >= 0
                ? 'Timing de aportes positivo: você reforçou em bons momentos.'
                : 'Aportes concentrados após altas; manter disciplina mensal reduz o gap.'}
            </p>
          </div>
        </div>
      )}

      {/* Main Cumulative Return Line Chart */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Rentabilidade Acumulada (%) — Carteira vs. Benchmarks
            </h3>
            <p className="text-xs text-slate-500">
              Ative ou desative benchmarks para comparar a consistência da carteira
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {BENCHMARKS.map((b) => {
              const active = visibleBenchmarks[b.key];
              return (
                <button
                  key={b.key}
                  onClick={() => toggleBench(b.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'border-slate-300 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: b.color }}
                  />
                  {b.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.series} margin={{ top: 10, right: 16, left: -8, bottom: 0 }}>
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
                formatter={(value) => [`${formatDecimal(Number(value), 2)}%`]}
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Line
                type="monotone"
                dataKey="portfolio_pct"
                name="Carteira"
                stroke="#2563eb"
                strokeWidth={2.5}
                dot={false}
              />
              {BENCHMARKS.map(
                (b) =>
                  visibleBenchmarks[b.key] && (
                    <Line
                      key={b.key}
                      type="monotone"
                      dataKey={b.key}
                      name={b.label}
                      stroke={b.color}
                      strokeWidth={1.8}
                      strokeDasharray={b.key === 'ipca_pct' ? '4 4' : undefined}
                      dot={false}
                    />
                  )
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Patrimônio vs Valor Aplicado ("Boca de Jacaré") */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Evolução Patrimonial vs. Valor Aplicado (BRL)
          </h3>
          <p className="text-xs text-slate-500">
            A diferença entre a linha azul e a cinza representa o ganho acumulado pelos seus investimentos
          </p>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.series} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="patrimonioGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#2563eb" stopOpacity={0.01} />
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
                tickFormatter={(v) => `R$ ${formatDecimal(Number(v) / 1000, 0)}k`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                labelFormatter={(label) => formatDateBR(String(label))}
                formatter={(value) => formatBRL(Number(value))}
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="monotone"
                dataKey="portfolio_value_brl"
                name="Patrimônio Total"
                stroke="#2563eb"
                strokeWidth={2}
                fill="url(#patrimonioGrad)"
              />
              <Area
                type="monotone"
                dataKey="invested_brl"
                name="Valor Aplicado"
                stroke="#64748b"
                strokeWidth={1.8}
                strokeDasharray="4 4"
                fill="none"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Performance Attribution & FX Effect (USD/BRL) */}
      {data.attribution && data.attribution.by_class.length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Atribuição de Resultado &amp; Efeito Câmbio (USD/BRL)
              </h3>
              <p className="text-xs text-slate-500">
                Valorização e câmbio do que você ainda tem, mais proventos e o lucro das vendas já feitas
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs tabular-nums">
              <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-blue-700">
                Valorização: <strong>{formatBRL(data.attribution.total_price_return_brl)}</strong>
              </span>
              <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700">
                Proventos: <strong>{formatBRL(data.attribution.total_dividends_brl)}</strong>
              </span>
              <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-violet-700">
                Efeito Câmbio: <strong>{formatBRL(data.attribution.total_fx_effect_brl)}</strong>
              </span>
              <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-amber-700">
                Vendas realizadas: <strong>{formatBRL(data.attribution.total_realized_brl)}</strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="h-64 min-w-0 lg:col-span-7">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.attribution.by_class}
                  margin={{ top: 8, right: 12, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    width={64}
                    tickFormatter={(v) => `R$ ${formatDecimal(Number(v) / 1000, 1)}k`}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine y={0} stroke="#cbd5e1" />
                  <Tooltip
                    formatter={(value: number | string) => formatBRL(Number(value))}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="price_return_brl" name="Valorização Local" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="dividends_brl" name="Proventos" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="fx_effect_brl" name="Efeito Câmbio (USD/BRL)" fill="#8b5cf6" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="realized_brl" name="Vendas realizadas" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-3 lg:col-span-5">
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                  Maiores Contribuidores
                </div>
                <div className="space-y-1.5">
                  {data.attribution.top_contributors.map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs tabular-nums"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">{row.key}</span>
                        {Math.abs(row.fx_effect_brl) >= 1 && (
                          <span className="ml-1.5 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                            FX {formatBRL(row.fx_effect_brl)}
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="font-bold text-emerald-600">{formatBRL(row.total_pnl_brl)}</span>
                        <span className="ml-1.5 text-[10px] text-slate-400">
                          (+{formatDecimal(row.contribution_pct, 1)} p.p.)
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {data.attribution.top_detractors.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-rose-700">
                    Detratores no Período
                  </div>
                  <div className="space-y-1.5">
                    {data.attribution.top_detractors.map((row) => (
                      <div
                        key={row.key}
                        className="flex items-center justify-between rounded-xl bg-rose-50/50 px-3 py-2 text-xs tabular-nums"
                      >
                        <span className="font-bold text-slate-900">{row.key}</span>
                        <div className="text-right">
                          <span className="font-bold text-rose-600">{formatBRL(row.total_pnl_brl)}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            ({formatDecimal(row.contribution_pct, 1)} p.p.)
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Monthly Returns Grid */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Rentabilidade Mensal</h3>
            <p className="text-xs text-slate-500">
              Retorno mês a mês da carteira comparado ao CDI e IBOV
            </p>
          </div>
          {m.best_month && m.worst_month && (
            <div className="flex flex-wrap gap-3 text-xs tabular-nums">
              <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700">
                Melhor mês: <strong>{formatMonthLabel(m.best_month.month)}</strong> (
                {formatPct(m.best_month.return_pct, true)})
              </span>
              <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700">
                Pior mês: <strong>{formatMonthLabel(m.worst_month.month)}</strong> (
                {formatPct(m.worst_month.return_pct, true)})
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {data.monthly_returns.map((item) => {
            const pos = item.return_pct >= 0;
            const beatCdi = item.return_pct >= item.cdi_pct;
            return (
              <div
                key={item.month}
                className={`rounded-xl border p-3 ${
                  pos
                    ? 'border-emerald-200/80 bg-emerald-50/40'
                    : 'border-rose-200/80 bg-rose-50/40'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>{formatMonthLabel(item.month)}</span>
                  {beatCdi && (
                    <span className="rounded bg-emerald-100 px-1 text-[9px] font-bold text-emerald-800">
                      &gt;CDI
                    </span>
                  )}
                </div>
                <div
                  className={`mt-1 text-base font-bold tabular-nums ${
                    pos ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatPct(item.return_pct, true)}
                </div>
                <div className="mt-1 text-[10px] text-slate-500 tabular-nums">
                  CDI {formatPct(item.cdi_pct)} · IBOV {formatPct(item.ibov_pct, true)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
