import { useEffect, useState } from 'react';
import { Compass, Flame, RotateCcw, Sparkles, Target, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import type { PortfolioSummary, SimulationResponse } from '../types';
import { formatBRL, formatDecimal, formatPct } from '../utils/format';

interface SimulatorPanelProps {
  summary: PortfolioSummary;
  portfolioVersion: number;
}

export function SimulatorPanel({ summary, portfolioVersion }: SimulatorPanelProps) {
  const [initialPatrimony, setInitialPatrimony] = useState<number>(Math.round(summary.total_value_brl));
  const [monthlyContrib, setMonthlyContrib] = useState<number>(2500);
  const [contribGrowth, setContribGrowth] = useState<number>(5);
  const [years, setYears] = useState<number>(15);
  const [expectedReturn, setExpectedReturn] = useState<number>(12.5);
  const [inflation, setInflation] = useState<number>(Number(summary.indicators.ipca_annual.toFixed(2)));
  const [volatility, setVolatility] = useState<number>(11);
  const [targetIncome, setTargetIncome] = useState<number>(8000);
  const [swr, setSwr] = useState<number>(4.5);
  const [realMode, setRealMode] = useState<boolean>(true);

  const [result, setResult] = useState<SimulationResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const syncFromPortfolio = async () => {
    setInitialPatrimony(Math.round(summary.total_value_brl));
    setInflation(Number(summary.indicators.ipca_annual.toFixed(2)));
    try {
      const risk = await api.getRiskAnalysis('all');
      if (risk.metrics.annualized_vol_pct > 0) {
        setVolatility(Number(risk.metrics.annualized_vol_pct.toFixed(1)));
      }
    } catch {
      // keep current volatility
    }
  };

  useEffect(() => {
    syncFromPortfolio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portfolioVersion]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .simulateLongTerm({
        initial_patrimony_brl: initialPatrimony,
        monthly_contribution_brl: monthlyContrib,
        annual_contribution_growth_pct: contribGrowth,
        years,
        expected_annual_return_pct: expectedReturn,
        annual_inflation_pct: inflation,
        annual_volatility_pct: volatility,
        target_monthly_income_brl: targetIncome,
        safe_withdrawal_rate_pct: swr,
        simulations: 500,
      })
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    initialPatrimony,
    monthlyContrib,
    contribGrowth,
    years,
    expectedReturn,
    inflation,
    volatility,
    targetIncome,
    swr,
  ]);

  const chartData =
    result?.points.map((pt) => ({
      label: `${pt.calendar_year}`,
      year: pt.year,
      Otimista: realMode ? pt.p90_real_brl : pt.p90_nominal_brl,
      Mediana: realMode ? pt.p50_real_brl : pt.p50_nominal_brl,
      Pessimista: realMode ? pt.p10_real_brl : pt.p10_nominal_brl,
      Investido: realMode ? pt.invested_real_brl : pt.invested_nominal_brl,
    })) ?? [];

  const s = result?.summary;

  return (
    <div className="space-y-5">
      {/* Parameter Controls */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-600 text-white">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Simulador de Longo Prazo &amp; Monte Carlo (500 cenários)
              </h2>
              <p className="text-xs text-slate-500">
                Projete juros compostos, inflação e independência financeira usando o risco/volatilidade da sua carteira
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={syncFromPortfolio}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Usar Dados da Minha Carteira
            </button>

            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                onClick={() => setRealMode(true)}
                className={`rounded-lg px-3 py-1 font-semibold transition cursor-pointer ${
                  realMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                Poder de Compra (Real)
              </button>
              <button
                onClick={() => setRealMode(false)}
                className={`rounded-lg px-3 py-1 font-semibold transition cursor-pointer ${
                  !realMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                Nominal
              </button>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="simulator-panel-1" className="block text-xs font-semibold text-slate-700">
              Patrimônio Inicial (R$)
            </label>
            <input id="simulator-panel-1"
              type="number"
              min={0}
              step={1000}
              value={initialPatrimony}
              onChange={(e) => setInitialPatrimony(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-2" className="block text-xs font-semibold text-slate-700">
              Aporte Mensal (R$)
            </label>
            <input id="simulator-panel-2"
              type="number"
              min={0}
              step={250}
              value={monthlyContrib}
              onChange={(e) => setMonthlyContrib(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-3" className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Horizonte</span>
              <span className="font-bold text-violet-700 tabular-nums">{years} anos</span>
            </label>
            <input id="simulator-panel-3"
              type="range"
              min={3}
              max={35}
              value={years}
              onChange={(e) => setYears(Number(e.target.value))}
              className="mt-3 w-full accent-violet-600"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-4" className="block text-xs font-semibold text-slate-700">
              Meta de Renda Passiva (R$/mês hoje)
            </label>
            <input id="simulator-panel-4"
              type="number"
              min={0}
              step={500}
              value={targetIncome}
              onChange={(e) => setTargetIncome(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-5" className="block text-xs font-semibold text-slate-700">
              Retorno Esperado (% a.a. nominal)
            </label>
            <input id="simulator-panel-5"
              type="number"
              min={0}
              max={35}
              step={0.5}
              value={expectedReturn}
              onChange={(e) => setExpectedReturn(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-6" className="block text-xs font-semibold text-slate-700">
              Inflação Esperada (% a.a.)
            </label>
            <input id="simulator-panel-6"
              type="number"
              min={0}
              max={15}
              step={0.25}
              value={inflation}
              onChange={(e) => setInflation(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="simulator-panel-7" className="block text-xs font-semibold text-slate-700">
              Volatilidade Anual (% — Monte Carlo)
            </label>
            <input id="simulator-panel-7"
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={volatility}
              onChange={(e) => setVolatility(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-violet-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="simulator-panel-8" className="block text-[11px] font-semibold text-slate-700">
                Reajuste Aporte %
              </label>
              <input id="simulator-panel-8"
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={contribGrowth}
                onChange={(e) => setContribGrowth(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-semibold tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="simulator-panel-9" className="block text-[11px] font-semibold text-slate-700">
                Retirada (SWR %)
              </label>
              <input id="simulator-panel-9"
                type="number"
                min={2}
                max={10}
                step={0.25}
                value={swr}
                onChange={(e) => setSwr(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-semibold tabular-nums"
              />
            </div>
          </div>
        </div>
      </div>

      {s && result && (
        <>
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Patrimônio Mediano (P50)
                </span>
                <TrendingUp className="h-4 w-4 text-violet-600" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatBRL(realMode ? s.final_p50_real_brl : s.final_p50_nominal_brl)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {realMode ? 'Em poder de compra de hoje' : 'Em reais nominais futuros'} · Juro real:{' '}
                <strong>{formatPct(s.expected_real_return_pct)}</strong> a.a.
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Efeito Juros Compostos (Real)
                </span>
                <Sparkles className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-emerald-600 tabular-nums">
                {formatBRL(s.compound_interest_real_brl)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Aportes reais acumulados: <strong>{formatBRL(s.final_invested_real_brl)}</strong>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Renda Passiva Estimada (P50)
                </span>
                <Flame className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-slate-900 tabular-nums">
                {formatBRL(s.estimated_monthly_income_p50_real_brl)}
                <span className="text-xs font-normal text-slate-500">/mês</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Cenário pessimista (P10):{' '}
                <strong>{formatBRL(s.estimated_monthly_income_p10_real_brl)}/mês</strong>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Probabilidade Meta FIRE
                </span>
                <Target className="h-4 w-4 text-blue-600" />
              </div>
              <div
                className={`mt-2.5 text-2xl font-bold tabular-nums ${
                  s.success_probability_pct >= 70
                    ? 'text-emerald-600'
                    : s.success_probability_pct >= 40
                      ? 'text-amber-600'
                      : 'text-rose-600'
                }`}
              >
                {formatDecimal(s.success_probability_pct, 1)}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Meta ({formatBRL(s.target_patrimony_real_brl)}):{' '}
                {s.fire_reached_year_p50 !== null
                  ? `atingida no ano ${s.fire_reached_year_p50} (P50)`
                  : `ainda não atingida em ${years} anos`}
              </div>
            </div>
          </div>

          {/* Monte Carlo Fan Chart */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Cone de Probabilidades — Monte Carlo ({realMode ? 'Valores Reais Hoje' : 'Valores Nominais'})
                </h3>
                <p className="text-xs text-slate-500">
                  Compare os percentis P10 (cenário adverso), P50 (mediana) e P90 (otimista) contra o total aportado
                </p>
              </div>
              {loading && <span className="text-xs text-slate-400">Simulando...</span>}
            </div>

            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="p90Grad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="p50Grad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) =>
                      v >= 1_000_000
                        ? `R$ ${formatDecimal(Number(v) / 1_000_000, 1)}M`
                        : `R$ ${formatDecimal(Number(v) / 1000, 0)}k`
                    }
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
                  {realMode && s.target_patrimony_real_brl > 0 && (
                    <ReferenceLine
                      y={s.target_patrimony_real_brl}
                      stroke="#10b981"
                      strokeDasharray="6 4"
                      label={{
                        value: 'Meta FIRE',
                        position: 'insideTopRight',
                        fill: '#059669',
                        fontSize: 11,
                      }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="Otimista"
                    name="P90 (Otimista)"
                    stroke="#8b5cf6"
                    strokeWidth={1.6}
                    fill="url(#p90Grad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="Mediana"
                    name="P50 (Mediana)"
                    stroke="#2563eb"
                    strokeWidth={2.5}
                    fill="url(#p50Grad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="Pessimista"
                    name="P10 (Pessimista)"
                    stroke="#f59e0b"
                    strokeWidth={1.8}
                    fill="none"
                  />
                  <Area
                    type="monotone"
                    dataKey="Investido"
                    name="Total Aportado"
                    stroke="#64748b"
                    strokeWidth={1.6}
                    strokeDasharray="4 4"
                    fill="none"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Milestones Table */}
          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
            <div className="border-b border-slate-100 p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Marcos de Evolução ({realMode ? 'Poder de Compra Atual' : 'Valores Nominais'})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-3 pr-3 pl-5">Ano</th>
                    <th className="px-3 py-3 text-right">Aportado</th>
                    <th className="px-3 py-3 text-right">P10 (Pessimista)</th>
                    <th className="px-3 py-3 text-right">P50 (Mediana)</th>
                    <th className="px-3 py-3 text-right">P90 (Otimista)</th>
                    <th className="py-3 pr-5 pl-3 text-right">Renda Mensal (P50)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.points
                    .filter((pt) => pt.year > 0 && (pt.year % 5 === 0 || pt.year === years || years <= 10))
                    .map((pt) => {
                      const p10 = realMode ? pt.p10_real_brl : pt.p10_nominal_brl;
                      const p50 = realMode ? pt.p50_real_brl : pt.p50_nominal_brl;
                      const p90 = realMode ? pt.p90_real_brl : pt.p90_nominal_brl;
                      const inv = realMode ? pt.invested_real_brl : pt.invested_nominal_brl;
                      const monthlyInc = (p50 * (swr / 100)) / 12;
                      return (
                        <tr key={pt.year} className="hover:bg-slate-50/70 tabular-nums">
                          <td className="py-3 pr-3 pl-5 font-semibold text-slate-900">
                            Ano {pt.year} <span className="font-normal text-slate-400">({pt.calendar_year})</span>
                          </td>
                          <td className="px-3 py-3 text-right text-slate-600">{formatBRL(inv)}</td>
                          <td className="px-3 py-3 text-right text-amber-700">{formatBRL(p10)}</td>
                          <td className="px-3 py-3 text-right font-bold text-blue-700">{formatBRL(p50)}</td>
                          <td className="px-3 py-3 text-right text-violet-700">{formatBRL(p90)}</td>
                          <td className="py-3 pr-5 pl-3 text-right font-semibold text-emerald-700">
                            {formatBRL(monthlyInc)}/mês
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
