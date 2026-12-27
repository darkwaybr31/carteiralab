import { useState } from 'react';
import { SlidersHorizontal, Check, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AllocationTargetItem, ClassBreakdownItem } from '../types';
import { formatBRL, formatDecimal, formatPct } from '../utils/format';

interface AllocationChartsProps {
  byClass: ClassBreakdownItem[];
  onSaveTargets: (targets: AllocationTargetItem[]) => Promise<void>;
}

export function AllocationCharts({ byClass, onSaveTargets }: AllocationChartsProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<AllocationTargetItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEdit = () => {
    setDraft(
      byClass.map((c) => ({
        asset_class: c.asset_class,
        label: c.label,
        target_pct: c.target_pct,
        color: c.color,
      }))
    );
    setError(null);
    setEditing(true);
  };

  const draftSum = Number(draft.reduce((acc, item) => acc + (Number(item.target_pct) || 0), 0).toFixed(2));
  const isSumValid = Math.abs(draftSum - 100) <= 0.05;

  const handleSave = async () => {
    if (!isSumValid) {
      setError(`A soma deve ser 100% (atual: ${draftSum}%).`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveTargets(draft);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar metas.');
    } finally {
      setSaving(false);
    }
  };

  const pieData = byClass.filter((c) => c.current_value_brl > 0);
  const barData = byClass.map((c) => ({
    name: c.label.replace(' (B3)', ''),
    Atual: c.current_weight_pct,
    Meta: c.target_pct,
    color: c.color,
  }));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Donut chart + class summary */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Alocação por Classe</h2>
            <p className="text-xs text-slate-500">Distribuição atual em reais (BRL)</p>
          </div>
        </div>

        <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="current_value_brl"
                  nameKey="label"
                  innerRadius={54}
                  outerRadius={82}
                  paddingAngle={3}
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.asset_class} fill={entry.color} stroke="none" />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => formatBRL(Number(value))}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2.5">
            {byClass.map((item) => (
              <div key={item.asset_class} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate font-medium text-slate-700">{item.label}</span>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-slate-900">{formatPct(item.current_weight_pct)}</div>
                  <div className="text-[11px] text-slate-400">{formatBRL(item.current_value_brl)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Atual vs Meta + Inline target editor */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Atual vs. Meta Estratégica</h2>
            <p className="text-xs text-slate-500">
              Compare o peso atual de cada classe com sua alocação alvo
            </p>
          </div>

          {!editing ? (
            <button
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Editar Metas
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                  isSumValid ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                }`}
              >
                Soma: {formatDecimal(draftSum, 1)}%
              </span>
              <button
                onClick={handleSave}
                disabled={!isSumValid || saving}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Salvar
              </button>
              <button
                onClick={() => setEditing(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {editing ? (
          <div className="space-y-3 pt-2">
            {error && (
              <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {draft.map((item, idx) => (
                <div
                  key={item.asset_class}
                  className="flex items-center justify-between rounded-xl border border-slate-200 p-3"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-sm font-medium text-slate-800">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={item.target_pct}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraft((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, target_pct: val } : row))
                        );
                      }}
                      className="w-20 rounded-lg border border-slate-300 px-2.5 py-1 text-right text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                    <span className="text-xs font-medium text-slate-500">%</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Dica: dentro de cada classe, o peso alvo de cada ativo é calculado automaticamente pela
              sua <strong>Nota (0 a 10)</strong> na tabela de posições.
            </p>
          </div>
        ) : (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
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
                <Bar dataKey="Atual" fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={32} />
                <Bar dataKey="Meta" fill="#94a3b8" radius={[6, 6, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
