import { lazy, Suspense, useMemo, useState } from 'react';
import type { AllocationTargetItem, AssetClass, ClassBreakdownItem, HoldingPosition, PortfolioSummary, Pulse } from '../types';
import { formatBRL, formatDecimal, formatNative, formatPct, formatQty, signedBRL, toneOf } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { TickerLink } from './TickerLink';
import { POSITIONS_LAYOUT } from '../utils/layout';
import { Layout } from './Layout';
import { PortfolioMap } from './PortfolioMap';
import { Sparkline } from './Sparkline';
import { Figures, RowMenu, WeightBar } from './Ui';

// Hidden until the user asks for them
const AllocationDonut = lazy(() => import('./AllocationBlocks').then((m) => ({ default: m.AllocationDonut })));
const AllocationBars = lazy(() => import('./AllocationBlocks').then((m) => ({ default: m.AllocationBars })));

interface PositionsPageProps {
  summary: PortfolioSummary;
  pulse: Pulse | null;
  onNewAsset: () => void;
  onEditAsset: (holding: HoldingPosition) => void;
  onUpdateScore: (assetId: number, score: number) => Promise<void>;
  onDeleteAsset: (assetId: number, ticker: string) => Promise<void>;
  onSaveTargets: (targets: AllocationTargetItem[]) => Promise<void>;
  customizing: boolean;
  onCustomized: () => void;
}

/** Closer than this to the target counts as on it. */
const TOLERANCE_PCT = 0.5;

const className = (label: string) => label.replace(' (B3)', '');

function rate(h: HoldingPosition): string | null {
  if (!h.rf_indexer || h.rf_rate === null) return null;
  const value = h.rf_rate.toLocaleString('pt-BR');
  return h.rf_indexer === 'CDI' ? `${value}% do CDI` : h.rf_indexer === 'IPCA' ? `IPCA + ${value}%` : `${value}% ao ano`;
}

/** The name says nothing when it only repeats the code. */
const describe = (h: HoldingPosition) =>
  [h.name.toUpperCase() !== h.ticker.toUpperCase() && h.name, h.sector !== 'Geral' && h.sector, rate(h)].filter(Boolean).join(' · ');

function offTarget(diff: number): string {
  if (Math.abs(diff) <= TOLERANCE_PCT) return 'na meta';
  return `${formatDecimal(Math.abs(diff), 1)} ${diff > 0 ? 'acima' : 'abaixo'}`;
}

/** Every position, grouped by class like a statement: the subtotal of each group already shows the allocation. */
export function PositionsPage({
  summary,
  pulse,
  onNewAsset,
  onEditAsset,
  onUpdateScore,
  onDeleteAsset,
  onSaveTargets,
  customizing,
  onCustomized,
}: PositionsPageProps) {
  const [query, setQuery] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Partial<Record<AssetClass, string>> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const text = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const matches = (h: HoldingPosition, c: ClassBreakdownItem) =>
      [h.ticker, h.name, h.sector, c.label].some((field) => field.toLowerCase().includes(text));
    return summary.by_class.map((c) => ({
      info: c,
      rows: summary.holdings
        .filter((h) => h.asset_class === c.asset_class && !h.is_closed && matches(h, c))
        .sort((a, b) => b.current_value_brl - a.current_value_brl),
    }));
  }, [summary, text]);
  const open = useMemo(() => summary.holdings.filter((h) => !h.is_closed && h.current_value_brl > 0), [summary]);
  const lines = useMemo(() => new Map(pulse?.assets.map((a) => [a.asset_id, a])), [pulse]);
  const closed = summary.holdings.filter((h) => h.is_closed && [h.ticker, h.name].some((f) => f.toLowerCase().includes(text)));
  // While the targets are edited, a class without assets must be there too
  const shown = groups.filter((g) => g.rows.length > 0 || draft || (!text && g.info.target_pct > 0));
  const scale = Math.max(...summary.by_class.flatMap((c) => [c.current_weight_pct, c.target_pct]), 1);
  const cost = summary.total_value_brl - summary.total_pnl_brl;
  const inDollars = summary.holdings.filter((h) => h.currency === 'USD').reduce((sum, h) => sum + h.current_weight_pct, 0);

  const draftSum = draft ? Object.values(draft).reduce((sum, v) => sum + (Number(v) || 0), 0) : 0;
  const sumIsRight = Math.abs(draftSum - 100) <= 0.05;

  const saveTargets = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      await onSaveTargets(
        summary.by_class.map((c) => ({ asset_class: c.asset_class, label: c.label, color: c.color, target_pct: Number(draft[c.asset_class]) || 0 }))
      );
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar as metas.');
    } finally {
      setSaving(false);
    }
  };

  const changeScore = async (assetId: number, score: number) => {
    setUpdatingId(assetId);
    try {
      await onUpdateScore(assetId, score);
    } finally {
      setUpdatingId(null);
    }
  };

  const targetField = (info: ClassBreakdownItem) =>
    draft && (
      <label className="inline-flex items-center gap-1.5 font-normal">
        <span className="text-note text-muted">meta</span>
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          aria-label={`Meta de ${className(info.label)}, em %`}
          value={draft[info.asset_class] ?? ''}
          onChange={(e) => setDraft({ ...draft, [info.asset_class]: e.target.value })}
          className="field w-18! text-right"
        />
        %
      </label>
    );

  const row = (h: HoldingPosition) => (
    <tr key={h.asset_id}>
      <td>
        <TickerLink ticker={h.ticker} className="font-semibold text-ink" />
        <div className="max-w-40 truncate text-note text-muted sm:max-w-48 2xl:max-w-72" title={describe(h)}>
          {describe(h)}
        </div>
      </td>
      <td className="max-xl:hidden">
        {!h.is_closed && lines.has(h.asset_id) && (
          <span className="flex items-center gap-2">
            <Sparkline values={lines.get(h.asset_id)?.line ?? []} width={64} />
            <span className="text-note text-muted tabular-nums">{formatPct(lines.get(h.asset_id)?.line_change_pct ?? 0, true)}</span>
          </span>
        )}
      </td>
      <td className="num max-lg:hidden">
        {h.asset_class !== 'renda_fixa' && !h.is_closed && (
          <>
            {formatNative(h.current_price_native, h.currency)}
            <div className="text-note text-muted">
              {formatQty(h.quantity, h.asset_class)} a {formatNative(h.avg_price_native, h.currency)}
            </div>
          </>
        )}
      </td>
      <td className="num">
        {formatBRL(h.current_value_brl)}
        <div className={`text-note sm:hidden ${toneOf(h.result_brl)}`}>{signedBRL(h.result_brl)}</div>
      </td>
      <td className={`num max-sm:hidden ${toneOf(h.result_brl)}`}>
        {signedBRL(h.result_brl)}
        <div className="text-note">{formatPct(h.result_pct, true)}</div>
        {h.realized_brl !== 0 && !h.is_closed && <div className="text-note text-muted">vendas: {signedBRL(h.realized_brl)}</div>}
      </td>
      <td className="num max-md:hidden">
        {!h.is_closed && (
          <>
            {formatPct(h.current_weight_pct)}
            <div className="text-note text-muted">
              meta {formatPct(h.target_weight_pct)}, {offTarget(h.weight_diff_pct)}
            </div>
          </>
        )}
      </td>
      <td className="num max-md:hidden">
        {!h.is_closed && (
          <select
            aria-label={`Nota de ${h.ticker}`}
            value={Math.round(h.target_score)}
            disabled={updatingId === h.asset_id}
            onChange={(e) => void changeScore(h.asset_id, Number(e.target.value))}
            className="-my-1 w-16 cursor-pointer rounded border border-line bg-ground px-1.5 py-1 text-body text-ink tabular-nums"
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="num">
        <RowMenu
          label={`Mais ações para ${h.ticker}`}
          actions={[
            { label: 'Editar ativo', run: () => onEditAsset(h) },
            { label: 'Tese e preço-teto', run: () => window.location.assign(pageHref('checklists', h.ticker)) },
            { label: 'Excluir ativo', run: () => void onDeleteAsset(h.asset_id, h.ticker), danger: true },
          ]}
        />
      </td>
    </tr>
  );

  const biggest = open.reduce<HoldingPosition | null>((a, h) => (!a || h.current_weight_pct > a.current_weight_pct ? h : a), null);
  const farthest = open.reduce<HoldingPosition | null>((a, h) => (!a || Math.abs(h.weight_diff_pct) > Math.abs(a.weight_diff_pct) ? h : a), null);

  const blocks = {
    resumo: (
      <div className="rounded-block bg-hero px-5 py-4">
      <Figures
        items={[
          { label: 'Valor atual', value: formatBRL(summary.total_value_brl), note: `custo de ${formatBRL(cost)}` },
          {
            label: 'Resultado',
            value: <span className={toneOf(summary.total_result_brl)}>{signedBRL(summary.total_result_brl)}</span>,
            note: `${formatPct(summary.total_result_pct, true)} do que foi investido`,
          },
          ...(pulse && pulse.effect_brl !== null
            ? [
                {
                  label: 'Último fechamento',
                  value: <span className={toneOf(pulse.effect_brl)}>{signedBRL(pulse.effect_brl)}</span>,
                  note: pulse.effect_pct !== null ? formatPct(pulse.effect_pct, true) : undefined,
                },
              ]
            : []),
          ...(biggest ? [{ label: 'Maior posição', value: biggest.ticker, note: `${formatPct(biggest.current_weight_pct)} da carteira` }] : []),
          ...(farthest && Math.abs(farthest.weight_diff_pct) >= 1
            ? [{ label: 'Mais longe da meta', value: farthest.ticker, note: offTarget(farthest.weight_diff_pct) }]
            : []),
          { label: 'Em dólar', value: formatPct(inDollars), note: `cotação de ${formatNative(summary.indicators.usd_brl, 'BRL')}` },
        ]}
      />
      </div>
    ),
    mapa: <PortfolioMap holdings={open} pulse={pulse} />,
    tabela: (
      <div className="space-y-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Buscar ativo"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por código, nome, setor ou classe"
              className="field max-w-xs"
            />
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {draft ? (
                <>
                  <span role="status" className={`text-body tabular-nums ${sumIsRight ? 'text-muted' : 'text-warn'}`}>
                    Soma das metas: {formatDecimal(draftSum, 1)}%{!sumIsRight && ', precisa dar 100%'}
                  </span>
                  <button type="button" className="btn" onClick={() => setDraft(null)}>
                    Cancelar
                  </button>
                  <button type="button" className="btn btn-primary" disabled={!sumIsRight || saving} onClick={saveTargets}>
                    {saving ? 'Salvando...' : 'Salvar metas'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setError(null);
                      setDraft(Object.fromEntries(summary.by_class.map((c) => [c.asset_class, String(c.target_pct)])));
                    }}
                  >
                    Editar metas
                  </button>
                  <button type="button" className="btn" onClick={onNewAsset}>
                    Novo ativo
                  </button>
                </>
              )}
            </div>
          </div>
          {error && <p className="mt-2 text-body text-loss">{error}</p>}

          <div className="mt-3 overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Ativo</th>
                  <th scope="col" className="max-xl:hidden">90 dias</th>
                  <th scope="col" className="num max-lg:hidden" title="Embaixo, a quantidade e o preço médio de compra">Preço</th>
                  <th scope="col" className="num">Valor</th>
                  <th scope="col" className="num max-sm:hidden">Resultado</th>
                  <th scope="col" className="num max-md:hidden">Peso</th>
                  <th scope="col" className="num max-md:hidden">Nota</th>
                  <th scope="col">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              {shown.map(({ info, rows }) => (
                <tbody key={info.asset_class}>
                  <tr className="group">
                    <th scope="rowgroup">{className(info.label)}</th>
                    <td className="max-xl:hidden" />
                    <td className="max-lg:hidden" />
                    <td className="num">
                      {formatBRL(info.current_value_brl)}
                      <div className="text-note font-normal text-muted md:hidden">
                        {draft ? targetField(info) : `${formatPct(info.current_weight_pct)} de ${formatDecimal(info.target_pct, 0)}%`}
                      </div>
                    </td>
                    <td className={`num max-sm:hidden ${toneOf(info.result_brl)}`}>{signedBRL(info.result_brl)}</td>
                    <td className="num max-md:hidden">
                      {draft ? (
                        targetField(info)
                      ) : (
                        <div className="ml-auto w-36">
                          {formatPct(info.current_weight_pct)} <span className="font-normal text-muted">de {formatDecimal(info.target_pct, 0)}%</span>
                          <div className="mt-1.5">
                            <WeightBar value={info.current_weight_pct} target={info.target_pct} max={scale} />
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="max-md:hidden" />
                    <td />
                  </tr>
                  {rows.map(row)}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="text-muted">
                        Nenhum ativo nesta classe.
                      </td>
                    </tr>
                  )}
                </tbody>
              ))}
              {showClosed && closed.length > 0 && (
                <tbody>
                  <tr className="group">
                    <th scope="rowgroup" colSpan={8}>
                      Encerrados
                    </th>
                  </tr>
                  {closed.map(row)}
                </tbody>
              )}
              {!text && (
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td className="max-xl:hidden" />
                    <td className="max-lg:hidden" />
                    <td className="num">{formatBRL(summary.total_value_brl)}</td>
                    <td className={`num max-sm:hidden ${toneOf(summary.total_result_brl)}`}>{signedBRL(summary.total_result_brl)}</td>
                    <td className="num max-md:hidden">100%</td>
                    <td className="max-md:hidden" />
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {shown.length === 0 && closed.length === 0 && (
            <p className="py-6 text-body text-muted">{text ? `Nada encontrado para “${query}”.` : 'Sua carteira está vazia. Comece por Novo ativo ou importe o extrato da B3 em Extrato.'}</p>
          )}
          {closed.length > 0 && (
            <button type="button" className="btn btn-quiet link mt-3 -ml-2" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
              {showClosed ? 'Ocultar encerrados' : `Mostrar ${closed.length} ${closed.length === 1 ? 'ativo encerrado' : 'ativos encerrados'}`}
            </button>
          )}
        </div>
        <p className="max-w-prose text-note text-muted">
          O resultado soma a valorização do que você tem, as vendas já feitas e os proventos. Os totais incluem os ativos encerrados. A nota, de 0 a 10, define quanto cada ativo deve pesar dentro da sua classe. Nota 0 pausa os aportes. Na barra de cada classe, o traço
          vertical é a meta.
        </p>
      </div>
    ),
    rosca: (
      <Suspense fallback={null}>
        <AllocationDonut byClass={summary.by_class} />
      </Suspense>
    ),
    barras: (
      <Suspense fallback={null}>
        <AllocationBars byClass={summary.by_class} />
      </Suspense>
    ),
  };

  return <Layout page={POSITIONS_LAYOUT} blocks={blocks} columns="lg:grid-cols-2" editing={customizing} onClose={onCustomized} />;
}
