import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Pencil, Search, Trash2 } from 'lucide-react';
import type { AssetClass, HoldingPosition } from '../types';
import type { Route } from '../utils/navigation';
import { CLASS_META, formatBRL, formatNative, formatPct, formatQty } from '../utils/format';

interface HoldingsTableProps {
  holdings: HoldingPosition[];
  /** The address may ask for one asset; a new object means it was asked again. */
  route: Route;
  onEditAsset: (holding: HoldingPosition) => void;
  onUpdateScore: (assetId: number, score: number) => Promise<void>;
  onDeleteAsset: (assetId: number, ticker: string) => Promise<void>;
}

const CLASS_FILTERS: Array<{ value: 'all' | AssetClass; label: string }> = [
  { value: 'all', label: 'Todas' },
  { value: 'acoes_br', label: 'Ações BR' },
  { value: 'fiis', label: 'FIIs' },
  { value: 'renda_fixa', label: 'Renda Fixa' },
  { value: 'internacional', label: 'Internacional' },
  { value: 'cripto', label: 'Cripto' },
];

export function HoldingsTable({
  holdings,
  route,
  onEditAsset,
  onUpdateScore,
  onDeleteAsset,
}: HoldingsTableProps) {
  const [selectedClass, setSelectedClass] = useState<'all' | AssetClass>('all');
  const [query, setQuery] = useState('');
  const [expandedThesisId, setExpandedThesisId] = useState<number | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const tableRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (route.kind !== 'page' || !route.ticker) return;
    setQuery(route.ticker);
    setSelectedClass('all');
    tableRef.current?.scrollIntoView({ block: 'start' });
  }, [route]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return holdings.filter((h) => {
      if (selectedClass !== 'all' && h.asset_class !== selectedClass) return false;
      if (!q) return true;
      return (
        h.ticker.toLowerCase().includes(q) ||
        h.name.toLowerCase().includes(q) ||
        h.sector.toLowerCase().includes(q)
      );
    });
  }, [holdings, selectedClass, query]);

  const handleScoreChange = async (assetId: number, score: number) => {
    const clamped = Math.max(0, Math.min(10, score));
    setUpdatingId(assetId);
    try {
      await onUpdateScore(assetId, clamped);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div ref={tableRef} className="scroll-mt-18 rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Posições &amp; Notas da Carteira</h2>
          <p className="text-xs text-slate-500">
            Ajuste a nota (0–10) para recalcular o peso ideal de cada ativo dentro da sua classe (0 = pausar aportes)
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Buscar ativo"
            placeholder="Buscar ticker, nome ou setor..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-5 py-3">
        {CLASS_FILTERS.map((f) => {
          const active = selectedClass === f.value;
          return (
            <button
              key={f.value}
              onClick={() => setSelectedClass(f.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <th className="py-3 pr-3 pl-5">Ativo</th>
              <th className="px-3 py-3 text-right">Qtd</th>
              <th className="px-3 py-3 text-right">PM / Atual</th>
              <th className="px-3 py-3 text-right">Valor (BRL)</th>
              <th className="px-3 py-3 text-right">Resultado</th>
              <th className="px-3 py-3 text-right">Atual vs. Meta</th>
              <th className="px-3 py-3 text-center">Nota (0–10)</th>
              <th className="py-3 pr-5 pl-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                  Nenhum ativo encontrado para este filtro.
                </td>
              </tr>
            ) : (
              filtered.map((h) => {
                const meta = CLASS_META[h.asset_class];
                const isGain = h.pnl_brl >= 0;
                const isUnderweight = h.weight_diff_pct < -0.5;
                const isOverweight = h.weight_diff_pct > 0.5;
                const showThesis = expandedThesisId === h.asset_id;

                return (
                  <tr key={h.asset_id} className="group transition hover:bg-slate-50/70">
                    <td className="py-3.5 pr-3 pl-5 align-top">
                      <div className="flex items-start gap-2.5">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900">{h.ticker}</span>
                            <span
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}
                            >
                              {meta.label.replace(' (B3)', '')}
                            </span>
                            {h.is_closed && (
                              <span
                                title="Totalmente vendido: não entra na meta nem recebe sugestão de aporte. Uma nova compra o reativa."
                                className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
                              >
                                Encerrado
                              </span>
                            )}
                            {h.rf_indexer && h.rf_rate !== null && (
                              <span className="rounded-md bg-emerald-100/70 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {h.rf_indexer === 'CDI'
                                  ? `${h.rf_rate}% CDI`
                                  : h.rf_indexer === 'IPCA'
                                    ? `IPCA + ${h.rf_rate}%`
                                    : `${h.rf_rate}% a.a.`}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {h.name} · <span className="text-slate-400">{h.sector}</span>
                          </div>
                          {showThesis && h.thesis_notes && (
                            <div className="mt-2 max-w-md rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                              <span className="font-semibold text-slate-900">Tese de estudo: </span>
                              {h.thesis_notes}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3.5 text-right font-medium text-slate-700 tabular-nums align-top">
                      {formatQty(h.quantity, h.asset_class)}
                    </td>

                    <td className="px-3 py-3.5 text-right tabular-nums align-top">
                      <div className="font-semibold text-slate-900">
                        {formatNative(h.current_price_native, h.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        PM: {formatNative(h.avg_price_native, h.currency)}
                      </div>
                    </td>

                    <td className="px-3 py-3.5 text-right tabular-nums align-top">
                      <div className="font-semibold text-slate-900">
                        {formatBRL(h.current_value_brl)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Custo: {formatBRL(h.cost_basis_brl)}
                      </div>
                    </td>

                    <td className="px-3 py-3.5 text-right tabular-nums align-top">
                      <div
                        className={`font-semibold ${isGain ? 'text-emerald-600' : 'text-rose-600'}`}
                      >
                        {isGain ? '+' : ''}
                        {formatBRL(h.pnl_brl)}
                      </div>
                      <div
                        className={`text-[11px] font-medium ${
                          isGain ? 'text-emerald-600/80' : 'text-rose-600/80'
                        }`}
                      >
                        {formatPct(h.pnl_pct, true)}
                      </div>
                    </td>

                    <td className="px-3 py-3.5 text-right tabular-nums align-top">
                      <div className="font-semibold text-slate-900">
                        {formatPct(h.current_weight_pct)}{' '}
                        <span className="font-normal text-slate-400">
                          / {formatPct(h.target_weight_pct)}
                        </span>
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          isUnderweight
                            ? 'text-blue-600'
                            : isOverweight
                              ? 'text-amber-600'
                              : 'text-emerald-600'
                        }`}
                      >
                        {formatPct(h.weight_diff_pct, true)}
                        {h.is_closed ? '' : isUnderweight ? ' (aportar)' : isOverweight ? ' (acima)' : ' (ok)'}
                      </div>
                    </td>

                    <td className="px-3 py-3.5 text-center align-top">
                      <select
                        aria-label={`Nota de ${h.ticker}`}
                        value={Math.round(h.target_score)}
                        disabled={updatingId === h.asset_id}
                        onChange={(e) => handleScoreChange(h.asset_id, Number(e.target.value))}
                        className={`rounded-lg border px-2 py-1 text-xs font-bold tabular-nums focus:outline-none cursor-pointer ${
                          h.target_score === 0
                            ? 'border-slate-200 bg-slate-100 text-slate-400'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-slate-400'
                        }`}
                      >
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                          <option key={n} value={n}>
                            {n === 0 ? '0 (Pausa)' : n}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-3.5 pr-5 pl-3 text-right align-top">
                      <div className="flex items-center justify-end gap-1">
                        {h.thesis_notes && (
                          <button
                            onClick={() =>
                              setExpandedThesisId(showThesis ? null : h.asset_id)
                            }
                            title="Ver tese de estudo"
                            className={`rounded-lg p-1.5 transition cursor-pointer ${
                              showThesis
                                ? 'bg-blue-50 text-blue-600'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                            }`}
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => onEditAsset(h)}
                          title="Editar ativo e tese"
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteAsset(h.asset_id, h.ticker)}
                          title="Excluir ativo"
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
  );
}
