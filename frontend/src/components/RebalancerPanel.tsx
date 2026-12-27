import { useEffect, useState } from 'react';
import { ArrowRight, Calculator, CheckCircle2, PlusCircle, Sparkles } from 'lucide-react';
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
import type { RebalanceResponse, RebalanceSuggestion } from '../types';
import { CLASS_META, formatBRL, formatDecimal, formatPct, formatQty } from '../utils/format';
import { TickerLink } from './TickerLink';

interface RebalancerPanelProps {
  portfolioVersion: number;
  onRegisterSuggestion: (suggestion: RebalanceSuggestion) => void;
}

const PRESETS = [1000, 2500, 5000, 10000];

export function RebalancerPanel({
  portfolioVersion,
  onRegisterSuggestion,
}: RebalancerPanelProps) {
  const [contribution, setContribution] = useState<number>(2500);
  const [maxAssets, setMaxAssets] = useState<string>('3');
  const [minOrder, setMinOrder] = useState<number>(100);
  const [onlyUnderweight, setOnlyUnderweight] = useState<boolean>(true);
  const [result, setResult] = useState<RebalanceResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runSimulation = async () => {
    if (!contribution || contribution <= 0) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.simulateRebalance({
        contribution_brl: contribution,
        max_assets: maxAssets === 'all' ? null : Number(maxAssets),
        min_order_brl: minOrder,
        only_underweight: onlyUnderweight,
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao calcular rebalanceamento.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSimulation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contribution, maxAssets, minOrder, onlyUnderweight, portfolioVersion]);

  const chartData =
    result?.class_projections.map((c) => ({
      name: c.label.replace(' (B3)', ''),
      Atual: c.current_weight_pct,
      'Pós-Aporte': c.post_weight_pct,
      Meta: c.target_pct,
    })) ?? [];

  return (
    <div className="space-y-5">
      {/* Controls Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Calculadora de Aporte Mensal
              </h2>
              <p className="text-xs text-slate-500">
                Reequilibre sua carteira sem precisar vender ativos — priorizando o que está mais distante da meta
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Contribution input */}
          <div className="md:col-span-5">
            <label htmlFor="rebalancer-panel-1" className="block text-xs font-semibold text-slate-700">
              Quanto você vai aportar agora? (BRL)
            </label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-semibold text-slate-400">
                R$
              </span>
              <input id="rebalancer-panel-1"
                type="number"
                min={10}
                step={100}
                value={contribution}
                onChange={(e) => setContribution(Math.max(0, Number(e.target.value)))}
                className="w-full rounded-xl border border-slate-300 py-2.5 pr-3 pl-10 text-base font-bold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map((val) => (
                <button
                  key={val}
                  onClick={() => setContribution(val)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    contribution === val
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {formatBRL(val)}
                </button>
              ))}
            </div>
          </div>

          {/* Max assets */}
          <div className="md:col-span-3">
            <label htmlFor="rebalancer-panel-2" className="block text-xs font-semibold text-slate-700">
              Concentrar em quantos ativos?
            </label>
            <select id="rebalancer-panel-2"
              value={maxAssets}
              onChange={(e) => setMaxAssets(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
            >
              <option value="1">Apenas 1 ativo (mais atrasado)</option>
              <option value="2">Até 2 ativos</option>
              <option value="3">Até 3 ativos (recomendado)</option>
              <option value="5">Até 5 ativos</option>
              <option value="all">Distribuir em todos abaixo da meta</option>
            </select>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Evita pulverizar aportes pequenos em muitos ativos.
            </p>
          </div>

          {/* Min order */}
          <div className="md:col-span-2">
            <label htmlFor="rebalancer-panel-3" className="block text-xs font-semibold text-slate-700">
              Ticket mínimo (R$)
            </label>
            <input id="rebalancer-panel-3"
              type="number"
              min={0}
              step={50}
              value={minOrder}
              onChange={(e) => setMinOrder(Math.max(0, Number(e.target.value)))}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold text-slate-800 tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Only underweight toggle */}
          <div className="flex flex-col justify-between md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">Estratégia</label>
            <label className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyUnderweight}
                onChange={(e) => setOnlyUnderweight(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Só abaixo da meta
            </label>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          {error}
        </div>
      )}

      {result && (
        <>
          {/* Summary strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
              <div className="text-xs text-slate-500">Patrimônio Atual → Projetado</div>
              <div className="mt-1.5 flex items-center gap-2 text-sm font-bold text-slate-900 tabular-nums">
                <span>{formatBRL(result.current_total_brl)}</span>
                <ArrowRight className="h-4 w-4 text-blue-500" />
                <span className="text-blue-600">{formatBRL(result.projected_total_brl)}</span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
              <div className="text-xs text-slate-500">Total Alocado no Plano</div>
              <div className="mt-1.5 flex items-center gap-2 text-lg font-bold text-emerald-600 tabular-nums">
                <CheckCircle2 className="h-4 w-4" />
                <span>{formatBRL(result.allocated_brl)}</span>
              </div>
              {result.unallocated_brl >= 0.01 && (
                <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  Sobra {formatBRL(result.unallocated_brl)}: não compra mais uma unidade inteira
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
              <div className="text-xs text-slate-500">Ativos Selecionados</div>
              <div className="mt-1.5 flex items-center gap-2 text-lg font-bold text-slate-900 tabular-nums">
                <Sparkles className="h-4 w-4 text-amber-500" />
                <span>
                  {result.suggestions.length}{' '}
                  {result.suggestions.length === 1 ? 'ordem sugerida' : 'ordens sugeridas'}
                </span>
              </div>
            </div>
          </div>

          {/* Suggestions table */}
          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Plano de Aporte Sugerido
                </h3>
                <p className="text-xs text-slate-500">
                  Clique em &ldquo;Registrar&rdquo; para lançar a compra diretamente na carteira
                </p>
              </div>
              {loading && <span className="text-xs text-slate-400">Recalculando...</span>}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-3 pr-3 pl-5">Ativo</th>
                    <th className="px-3 py-3 text-right">Peso Atual → Pós</th>
                    <th className="px-3 py-3 text-right">Meta</th>
                    <th className="px-3 py-3 text-right">Déficit p/ Meta</th>
                    <th className="px-3 py-3 text-right">Aporte Sugerido</th>
                    <th className="px-3 py-3 text-right">Quantidade</th>
                    <th className="py-3 pr-5 pl-3 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.suggestions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-slate-400">
                        Nenhuma sugestão encontrada. Verifique se há ativos com nota maior que zero, ou aumente o aporte: o valor pode ser menor que o preço de uma ação.
                      </td>
                    </tr>
                  ) : (
                    result.suggestions.map((s) => {
                      const meta = CLASS_META[s.asset_class];
                      return (
                        <tr key={s.asset_id} className="hover:bg-slate-50/70">
                          <td className="py-3.5 pr-3 pl-5">
                            <div className="flex items-center gap-2">
                              <TickerLink ticker={s.ticker} />
                              <span
                                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}
                              >
                                {meta.label.replace(' (B3)', '')}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">{s.name}</div>
                          </td>
                          <td className="px-3 py-3.5 text-right tabular-nums">
                            <span className="text-slate-500">{formatPct(s.current_weight_pct)}</span>
                            <span className="mx-1 text-slate-300">→</span>
                            <span className="font-semibold text-blue-600">
                              {formatPct(s.post_weight_pct)}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-right font-medium text-slate-700 tabular-nums">
                            {formatPct(s.target_weight_pct)}
                          </td>
                          <td className="px-3 py-3.5 text-right text-slate-500 tabular-nums">
                            {formatBRL(s.deficit_brl)}
                          </td>
                          <td className="px-3 py-3.5 text-right tabular-nums">
                            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-sm font-bold text-emerald-700">
                              {formatBRL(s.suggested_amount_brl)}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-right font-medium text-slate-700 tabular-nums">
                            {Number.isInteger(s.estimated_units) ? '' : '~'}
                            {formatQty(s.estimated_units, s.asset_class)}
                          </td>
                          <td className="py-3.5 pr-5 pl-3 text-right">
                            <button
                              onClick={() => onRegisterSuggestion(s)}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 cursor-pointer"
                            >
                              <PlusCircle className="h-3.5 w-3.5" />
                              Registrar
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Before / After Class Projection Chart */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Impacto do Aporte por Classe de Ativo
            </h3>
            <p className="mb-4 text-xs text-slate-500">
              Veja como este aporte aproxima sua distribuição atual da meta estratégica
            </p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#475569' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) => `${v}%`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value) => `${formatDecimal(Number(value), 2)}%`}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="Atual" fill="#94a3b8" radius={[6, 6, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="Pós-Aporte" fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="Meta" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
