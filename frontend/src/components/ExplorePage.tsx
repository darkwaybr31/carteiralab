import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { api } from '../api/client';
import { useUsQuotes } from '../hooks/useUsQuotes';
import type { MarketPageResult, MarketRow } from '../types';
import { formatCompact, formatDecimal, formatPct } from '../utils/format';
import { KIND_LABELS } from '../utils/listed';
import { DEFAULT_FILTERS, PRESETS, filtersToQuery, readFilters, saveFilters, type ExploreFilters, type SortKey } from '../utils/explore';
import { Change, FollowButton, RelationBadge, priceText } from './MarketBits';
import { CvmSyncButton } from './CvmSyncButton';
import { TickerLink } from './TickerLink';

interface ExplorePageProps {
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

const PAUSE_MS = 200;
const FIELD = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none';

/** A multiple of a loss or of a negative equity says nothing about being cheap. */
const multiple = (v: number | null) => (v == null ? '—' : v <= 0 ? 'negativo' : formatDecimal(v, v < 100 ? 2 : 0));
const percent = (v: number | null) => (v == null ? '—' : formatPct(v));

const COLUMNS: Array<{ key: SortKey; label: string; hint?: string; b3Only?: boolean; cell: (r: MarketRow) => React.ReactNode }> = [
  { key: 'price', label: 'Preço', cell: priceText },
  { key: 'change_pct', label: 'No dia', hint: 'Variação do último pregão', cell: (r) => <Change row={r} /> },
  { key: 'liquidity', label: 'Liquidez', hint: 'Média negociada por dia, em reais', b3Only: true, cell: (r) => (r.liquidity ? formatCompact(r.liquidity) : '—') },
  { key: 'pe_ratio', label: 'P/L', b3Only: true, cell: (r) => multiple(r.pe_ratio) },
  { key: 'pb_ratio', label: 'P/VP', b3Only: true, cell: (r) => multiple(r.pb_ratio) },
  { key: 'dividend_yield_pct', label: 'Yield', hint: 'Dividendos dos últimos 12 meses sobre o preço', b3Only: true, cell: (r) => percent(r.dividend_yield_pct) },
  { key: 'roe_pct', label: 'ROE', b3Only: true, cell: (r) => percent(r.roe_pct) },
];

export function ExplorePage({ portfolioVersion, onNotify }: ExplorePageProps) {
  const [filters, setFilters] = useState<ExploreFilters>(readFilters);
  const [data, setData] = useState<MarketPageResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const topRef = useRef<HTMLDivElement>(null);
  const isUs = filters.market === 'us';

  // Every change of filter goes back to the first page
  const change = (next: Partial<ExploreFilters>) => setFilters((cur) => ({ ...cur, page: 1, ...next }));

  useEffect(() => {
    saveFilters(filters);
    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(() => {
      api.exploreMarket(filtersToQuery(filters), controller.signal).then(
        (res) => {
          setData(res);
          setFailed(false);
          setLoading(false);
        },
        () => {
          if (controller.signal.aborted) return;
          setFailed(true);
          setLoading(false);
        }
      );
    }, PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [filters, revision, portfolioVersion]);

  const reload = useCallback(() => setRevision((n) => n + 1), []);
  useUsQuotes(data?.rows ?? [], reload);

  const sortBy = (key: SortKey) => {
    const lowFirst = key === 'pe_ratio' || key === 'pb_ratio' || key === 'ticker';
    change({ sort: key, descending: filters.sort === key ? !filters.descending : !lowFirst });
  };
  const columns = COLUMNS.filter((c) => !isUs || !c.b3Only);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  const goTo = (page: number) => {
    setFilters((cur) => ({ ...cur, page }));
    topRef.current?.scrollIntoView({ block: 'nearest' });
  };

  const header = (key: SortKey, label: string, hint?: string, left = false) => {
    const active = filters.sort === key;
    const Arrow = filters.descending ? ArrowDown : ArrowUp;
    return (
      <th key={key} scope="col" aria-sort={active ? (filters.descending ? 'descending' : 'ascending') : 'none'} className={`px-3 py-2.5 ${left ? 'text-left' : 'text-right'}`}>
        <button
          type="button"
          title={hint}
          onClick={() => sortBy(key)}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer hover:text-slate-900 ${active ? 'text-slate-900' : 'text-slate-500'}`}
        >
          {label}
          {active && <Arrow className="h-3 w-3" />}
        </button>
      </th>
    );
  };

  const numberField = (key: 'minDy' | 'maxPe' | 'maxPb' | 'minRoe', label: string) => (
    <label className="text-[11px] font-semibold text-slate-600">
      {label}
      <input type="number" min={0} step="any" value={filters[key]} onChange={(e) => change({ [key]: e.target.value })} className={FIELD} />
    </label>
  );

  return (
    <div className="space-y-4" ref={topRef}>
      <section aria-label="Filtros" className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Mercado" className="flex rounded-xl bg-slate-100 p-1">
            {(
              [
                ['b3', 'B3'],
                ['us', 'EUA'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filters.market === key}
                onClick={() => setFilters({ ...DEFAULT_FILTERS, market: key, q: filters.q, relation: filters.relation, sort: key === 'us' ? 'ticker' : 'liquidity', descending: key !== 'us' })}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${filters.market === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              aria-label="Filtrar por código ou nome"
              value={filters.q}
              onChange={(e) => change({ q: e.target.value })}
              placeholder="Código ou nome"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
          {!isUs &&
            PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                title={preset.hint}
                onClick={() => setFilters({ ...DEFAULT_FILTERS, ...preset.filters })}
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <label className="text-[11px] font-semibold text-slate-600">
            Tipo
            <select value={filters.kind} onChange={(e) => change({ kind: e.target.value as ExploreFilters['kind'] })} className={FIELD}>
              <option value="">Todos</option>
              <option value="acao">Ações{isUs ? '' : ' e units'}</option>
              <option value="etf">ETFs</option>
              {!isUs && <option value="fii">FIIs e Fiagros</option>}
              {!isUs && <option value="bdr">BDRs</option>}
              {!isUs && <option value="fundo">Outros fundos</option>}
            </select>
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Relação comigo
            <select value={filters.relation} onChange={(e) => change({ relation: e.target.value as ExploreFilters['relation'] })} className={FIELD}>
              <option value="">Qualquer</option>
              <option value="held">Na carteira</option>
              <option value="followed">Acompanhando</option>
              <option value="outside">Fora da carteira</option>
            </select>
          </label>
          {!isUs && (
            <>
              <label className="text-[11px] font-semibold text-slate-600">
                Liquidez mínima
                <select value={filters.minLiquidity} onChange={(e) => change({ minLiquidity: e.target.value })} className={FIELD}>
                  <option value="">Qualquer</option>
                  <option value="100000">R$ 100 mil/dia</option>
                  <option value="1000000">R$ 1 mi/dia</option>
                  <option value="10000000">R$ 10 mi/dia</option>
                </select>
              </label>
              {numberField('maxPe', 'P/L até')}
              {numberField('maxPb', 'P/VP até')}
              {numberField('minDy', 'Yield mín. (%)')}
              {numberField('minRoe', 'ROE mín. (%)')}
            </>
          )}
        </div>
      </section>

      {!isUs && data && data.total > 0 && data.with_indicators === 0 && filters.kind !== 'etf' && filters.kind !== 'bdr' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-xs text-amber-900">
          Os balanços ainda não foram baixados, então P/L, P/VP, yield e ROE estão vazios.
          <CvmSyncButton onDone={reload} onNotify={onNotify} />
        </div>
      )}

      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 text-xs text-slate-600">
          <p role="status">
            {failed
              ? 'Não foi possível carregar os ativos.'
              : data
                ? `${data.total.toLocaleString('pt-BR')} ativos${isUs ? '' : `, ${data.with_indicators.toLocaleString('pt-BR')} com indicadores`}`
                : 'Carregando...'}
          </p>
          {!isUs && <CvmSyncButton onDone={reload} onNotify={onNotify} />}
        </div>
        <div className="overflow-x-auto" aria-busy={loading}>
          <table className={`w-full border-collapse text-xs ${loading && data ? 'opacity-60' : ''}`}>
            <thead>
              <tr className="border-b border-slate-100">
                {header('ticker', 'Ativo', undefined, true)}
                {columns.map((c) => header(c.key, c.label, c.hint))}
                <th scope="col" className="px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500">
                  Comigo
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.rows.map((row) => (
                <tr key={row.symbol} className="hover:bg-slate-50">
                  <td className="max-w-56 min-w-36 px-3 py-2">
                    <TickerLink ticker={row.ticker} />
                    <span className="ml-1.5 text-[10px] text-slate-500">
                      {KIND_LABELS[row.kind]}
                      {isUs && ` · ${row.exchange}`}
                    </span>
                    <div className="truncate text-[11px] text-slate-500">{row.name}</div>
                  </td>
                  {columns.map((c) => (
                    <td key={c.key} className="px-3 py-2 text-right whitespace-nowrap text-slate-700 tabular-nums">
                      {c.cell(row)}
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <RelationBadge row={row} />
                      <FollowButton
                        row={row}
                        onNotify={onNotify}
                        onChanged={(next) =>
                          setData((cur) => cur && { ...cur, rows: cur.rows.map((r) => (r.symbol === next.symbol ? next : r)) })
                        }
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.total === 0 && <p className="py-10 text-center text-xs text-slate-500">Nenhum ativo com esses filtros.</p>}
        </div>
        {data && data.total > data.size && (
          <nav aria-label="Páginas de resultados" className="flex items-center justify-center gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
            <button type="button" aria-label="Página anterior" disabled={filters.page <= 1} onClick={() => goTo(filters.page - 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40 cursor-pointer">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="tabular-nums">
              Página {data.page} de {pages.toLocaleString('pt-BR')}
            </span>
            <button type="button" aria-label="Próxima página" disabled={filters.page >= pages} onClick={() => goTo(filters.page + 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40 cursor-pointer">
              <ChevronRight className="h-4 w-4" />
            </button>
          </nav>
        )}
      </section>
      <p className="text-[11px] text-slate-500">
        {isUs
          ? 'Nos EUA, os preços são buscados só para os ativos que estão na tela. Balanços americanos ainda não fazem parte do catálogo.'
          : 'Preços do último pregão, pelo arquivo oficial da B3. Indicadores calculados com os balanços entregues à CVM; “negativo” indica prejuízo ou patrimônio negativo. São filtros de estudo, não recomendações.'}
      </p>
    </div>
  );
}
