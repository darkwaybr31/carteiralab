import { useEffect, useState } from 'react';
import { Activity, Flame, Layers, Sparkles } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { api } from '../api/client';
import type { QuantLabResponse } from '../types';
import { formatBRL, formatDecimal, formatPct } from '../utils/format';

interface QuantLabSectionProps {
  portfolioVersion: number;
}

const STRATEGY_COLORS: Record<string, string> = {
  current: '#2563eb',
  min_variance: '#10b981',
  max_sharpe: '#f59e0b',
  risk_parity: '#8b5cf6',
};

export function QuantLabSection({ portfolioVersion }: QuantLabSectionProps) {
  const [data, setData] = useState<QuantLabResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'stress' | 'frontier' | 'factors'>('stress');
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('gfc_2008');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getQuantLab()
      .then((res) => {
        if (!cancelled) {
          setData(res);
          if (res.stress_tests.length > 0) {
            setSelectedScenarioId(res.stress_tests[0].scenario_id);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-center text-xs text-slate-500">
        Calculando Stress Testing, Fronteira Eficiente de Markowitz e Fatores Fama-French...
      </div>
    );
  }
  if (!data) return null;

  const activeScenario =
    data.stress_tests.find((s) => s.scenario_id === selectedScenarioId) ?? data.stress_tests[0];

  const keyFrontierPoints = data.frontier_strategies.map((s) => ({
    vol_pct: s.volatility_pct,
    return_pct: s.expected_return_pct,
    sharpe: s.sharpe_ratio,
    label: s.label,
    key: s.key,
  }));

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-900">
              Quant Lab Institucional — Stress Test · Markowitz · Fama-French
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Testes de estresse de crises históricas, otimização de fronteira eficiente (Risk Parity &amp; Max Sharpe) e exposição multifatorial
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'stress', label: 'Stress Testing (Crises)', icon: Flame },
              { key: 'frontier', label: 'Fronteira Eficiente & Risk Parity', icon: Activity },
              { key: 'factors', label: 'Fatores Fama-French', icon: Layers },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                onClick={() => setActiveTab(t.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  activeTab === t.key
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: STRESS TESTING */}
      {activeTab === 'stress' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {data.stress_tests.map((sc) => {
              const selected = activeScenario?.scenario_id === sc.scenario_id;
              const neg = sc.portfolio_impact_pct < 0;
              return (
                <button
                  key={sc.scenario_id}
                  type="button"
                  onClick={() => setSelectedScenarioId(sc.scenario_id)}
                  className={`rounded-xl border p-4 text-left transition cursor-pointer ${
                    selected
                      ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900/15'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                      {sc.category === 'crise_historica' ? 'Crise Histórica' : 'Choque Macro'}
                    </span>
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        neg ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {formatPct(sc.portfolio_impact_pct, true)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-slate-900">{sc.name}</div>
                  <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    Impacto: <strong className={neg ? 'text-rose-600' : 'text-emerald-600'}>{formatBRL(sc.portfolio_impact_brl)}</strong> · Pós-choque: <strong>{formatBRL(sc.post_shock_value_brl)}</strong>
                  </div>
                </button>
              );
            })}
          </div>

          {activeScenario && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-slate-900">{activeScenario.name}</div>
                  <p className="text-xs text-slate-600">{activeScenario.description}</p>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-[11px] text-slate-500">Patrimônio Pós-Choque</div>
                  <div className="text-lg font-bold text-slate-900">
                    {formatBRL(activeScenario.post_shock_value_brl)}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {activeScenario.by_class.map((c) => (
                  <div key={c.asset_class} className="rounded-lg border border-slate-200 bg-white p-3 text-xs tabular-nums">
                    <div className="truncate font-semibold text-slate-700">{c.label}</div>
                    <div
                      className={`mt-1 text-sm font-bold ${
                        c.impact_brl < 0 ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {formatPct(c.impact_pct, true)}
                    </div>
                    <div className="text-[11px] text-slate-500">{formatBRL(c.impact_brl)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MARKOWITZ EFFICIENT FRONTIER & RISK PARITY */}
      {activeTab === 'frontier' && (
        <div className="space-y-4">
          {data.frontier_strategies.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Cadastre ao menos 2 ativos com saldo positivo para calcular a Fronteira Eficiente.
            </div>
          ) : (
            <>
              <div className="h-72 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 12, right: 20, left: 0, bottom: 12 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      type="number"
                      dataKey="vol_pct"
                      name="Volatilidade"
                      unit="%"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      label={{ value: 'Volatilidade Anualizada (%)', position: 'insideBottom', offset: -6, fontSize: 11, fill: '#64748b' }}
                    />
                    <YAxis
                      type="number"
                      dataKey="return_pct"
                      name="Retorno Esperado"
                      unit="%"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <ZAxis range={[28, 120]} />
                    <Tooltip
                      cursor={{ strokeDasharray: '3 3' }}
                      formatter={(val, name) => [
                        `${formatDecimal(Number(val), 2)}${String(name).includes('Sharpe') ? '' : '%'}`,
                        String(name),
                      ]}
                    />
                    <Scatter
                      name="Portfólios Aleatórios"
                      data={data.frontier_cloud}
                      fill="#94a3b8"
                      fillOpacity={0.38}
                    />
                    <Scatter name="Estratégias Ótimas" data={keyFrontierPoints} fill="#2563eb">
                      {keyFrontierPoints.map((pt) => (
                        <Cell key={pt.key} fill={STRATEGY_COLORS[pt.key] ?? '#2563eb'} />
                      ))}
                    </Scatter>
                  </ScatterChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                {data.frontier_strategies.map((st) => (
                  <div key={st.key} className="rounded-xl border border-slate-200 p-4 text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: STRATEGY_COLORS[st.key] }}
                      />
                      <span className="font-bold text-slate-900">{st.label}</span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2 text-center tabular-nums">
                      <div>
                        <div className="text-[10px] text-slate-500">Retorno</div>
                        <div className="font-bold text-emerald-700">{formatPct(st.expected_return_pct)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Vol. a.a.</div>
                        <div className="font-bold text-slate-800">{formatPct(st.volatility_pct)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Sharpe</div>
                        <div className="font-bold text-indigo-700">{formatDecimal(st.sharpe_ratio, 2)}</div>
                      </div>
                    </div>
                    <div className="mt-2.5 space-y-1">
                      {Object.entries(st.weights)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 5)
                        .map(([tk, wt]) => (
                          <div key={tk} className="flex justify-between text-[11px] tabular-nums">
                            <span className="font-medium text-slate-600">{tk}</span>
                            <span className="font-semibold text-slate-900">{formatDecimal(wt, 1)}%</span>
                          </div>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: FAMA-FRENCH FACTOR ATTRIBUTION */}
      {activeTab === 'factors' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-[11px] uppercase text-slate-500">Alpha Anualizado (α)</div>
              <div
                className={`mt-1 text-2xl font-bold tabular-nums ${
                  (data.fama_french.alpha_annualized_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'
                }`}
              >
                {data.fama_french.alpha_annualized_pct !== null
                  ? formatPct(data.fama_french.alpha_annualized_pct, true)
                  : 'Indisponível'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">Retorno não explicado pelos fatores</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-[11px] uppercase text-slate-500">Poder Explicativo (R²)</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {data.fama_french.r_squared !== null
                  ? `${formatDecimal(data.fama_french.r_squared * 100, 1)}%`
                  : 'Indisponível'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {data.fama_french.observations} observações mensais
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-[11px] uppercase text-slate-500">Origem dos Fatores</div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {data.fama_french.data_origin === 'live'
                  ? 'OpenBB v5 Fama-French (LIVE)'
                  : 'Proxy Estrutural (Offline)'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">{data.fama_french.provider}</div>
            </div>
          </div>

          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.fama_french.factors} margin={{ top: 10, right: 16, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="factor" tick={{ fontSize: 11, fill: '#475569', fontWeight: 700 }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <ReferenceLine y={0} stroke="#94a3b8" />
                <Tooltip formatter={(v) => [`β = ${formatDecimal(Number(v), 2)}`, 'Exposição']} />
                <Bar dataKey="beta" name="Beta Fatorial" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {data.fama_french.factors.map((f) => (
                    <Cell key={f.factor} fill={f.beta >= 0 ? '#2563eb' : '#f59e0b'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {data.fama_french.factors.map((f) => (
              <div key={f.factor} className="rounded-xl border border-slate-200 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">
                    {f.factor} — {f.label}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-800 tabular-nums">
                    β {f.beta >= 0 ? '+' : ''}
                    {formatDecimal(f.beta, 2)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">{f.interpretation}</p>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            {data.fama_french.note}
          </div>
        </div>
      )}
    </div>
  );
}
