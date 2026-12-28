import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { api } from '../api/client';
import { useUsQuotes } from '../hooks/useUsQuotes';
import type { MarketPageResult, MarketRow } from '../types';
import { formatCompact, formatDecimal, formatPct } from '../utils/format';
import { KIND_LABELS } from '../utils/listed';
import { DEFAULT_FILTERS, PRESETS, filtersToQuery, readFilters, saveFilters, type ExploreFilters, type SortKey } from '../utils/explore';
import { Change, FollowButton, RelationBadge, priceText } from './MarketBits';
import { CvmSyncButton } from './CvmSyncButton';
import { TickerLink } from './TickerLink';
import { Choice } from './Ui';

interface ExplorePageProps {
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

const PAUSE_MS = 200;

/** A multiple of a loss or of a negative equity says nothing about being cheap. */
const multiple = (v: number | null) => (v == null ? '–' : v <= 0 ? 'negativo' : formatDecimal(v, v < 100 ? 2 : 0));
const percent = (v: number | null) => (v == null ? '–' : formatPct(v));

const COLUMNS: Array<{ key: SortKey; label: string; hint?: string; b3Only?: boolean; cell: (r: MarketRow) => React.ReactNode }> = [
  { key: 'price', label: 'Preço', cell: priceText },
  { key: 'change_pct', label: 'No dia', hint: 'Variação do último pregão', cell: (r) => <Change row={r} /> },
  { key: 'liquidity', label: 'Liquidez', hint: 'Média negociada por dia, em reais', b3Only: true, cell: (r) => (r.liquidity ? formatCompact(r.liquidity) : '–') },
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
      <th key={key} scope="col" aria-sort={active ? (filters.descending ? 'descending' : 'ascending') : 'none'} className={left ? '' : 'num'}>
        <button type="button" title={hint} onClick={() => sortBy(key)} className={`-my-1 inline-flex min-h-6 min-w-6 cursor-pointer justify-end items-center gap-1 whitespace-nowrap hover:text-ink ${active ? 'font-semibold text-ink' : ''}`}>
          {label}
          {active && <Arrow className="h-3 w-3" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  const numberField = (key: 'minDy' | 'maxPe' | 'maxPb' | 'minRoe', label: string) => (
    <label>
      <span className="field-label">{label}</span>
      <input type="number" min={0} step="any" value={filters[key]} onChange={(e) => change({ [key]: e.target.value })} className="field tabular-nums" />
    </label>
  );

  return (
    <div className="space-y-(--gap)" ref={topRef}>
      <section aria-label="Filtros" className="space-y-4 rounded-block bg-hero p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            label="Mercado"
            value={isUs ? 'us' : 'b3'}
            onChange={(market) =>
              setFilters({ ...DEFAULT_FILTERS, market, q: filters.q, relation: filters.relation, sort: market === 'us' ? 'ticker' : 'liquidity', descending: market !== 'us' })
            }
            options={[
              ['b3', 'B3'],
              ['us', 'EUA'],
            ]}
          />
          <input type="search" aria-label="Filtrar por código ou nome" value={filters.q} onChange={(e) => change({ q: e.target.value })} placeholder="Código ou nome" className="field min-w-48 flex-1" />
          {!isUs &&
            PRESETS.map((preset) => (
              <button key={preset.label} type="button" title={preset.hint} onClick={() => setFilters({ ...DEFAULT_FILTERS, ...preset.filters })} className="btn">
                {preset.label}
              </button>
            ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <label>
            <span className="field-label">Tipo</span>
            <select value={filters.kind} onChange={(e) => change({ kind: e.target.value as ExploreFilters['kind'] })} className="field">
              <option value="">Todos</option>
              <option value="acao">Ações{isUs ? '' : ' e units'}</option>
              <option value="etf">ETFs</option>
              {!isUs && <option value="fii">FIIs e Fiagros</option>}
              {!isUs && <option value="bdr">BDRs</option>}
              {!isUs && <option value="fundo">Outros fundos</option>}
            </select>
          </label>
          <label>
            <span className="field-label">Relação comigo</span>
            <select value={filters.relation} onChange={(e) => change({ relation: e.target.value as ExploreFilters['relation'] })} className="field">
              <option value="">Qualquer</option>
              <option value="held">Na carteira</option>
              <option value="followed">Acompanhando</option>
              <option value="outside">Fora da carteira</option>
            </select>
          </label>
          {!isUs && (
            <>
              <label>
                <span className="field-label">Liquidez mínima</span>
                <select value={filters.minLiquidity} onChange={(e) => change({ minLiquidity: e.target.value })} className="field">
                  <option value="">Qualquer</option>
                  <option value="100000">R$ 100 mil/dia</option>
                  <option value="1000000">R$ 1 mi/dia</option>
                  <option value="10000000">R$ 10 mi/dia</option>
                </select>
              </label>
              {numberField('maxPe', 'P/L até')}
              {numberField('maxPb', 'P/VP até')}
              {numberField('minDy', 'Yield mínimo (%)')}
              {numberField('minRoe', 'ROE mínimo (%)')}
            </>
          )}
        </div>
      </section>

      {!isUs && data && data.total > 0 && data.with_indicators === 0 && filters.kind !== 'etf' && filters.kind !== 'bdr' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-block bg-warn-soft p-4 text-body text-ink">
          Os balanços ainda não foram baixados, então P/L, P/VP, yield e ROE estão vazios.
          <CvmSyncButton onDone={reload} onNotify={onNotify} />
        </div>
      )}

      <section aria-label="Ativos">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-body text-muted tabular-nums">
            {failed
              ? 'Não foi possível carregar os ativos.'
              : data
                ? `${data.total.toLocaleString('pt-BR')} ativos${isUs ? '' : `, ${data.with_indicators.toLocaleString('pt-BR')} com indicadores`}`
                : 'Carregando...'}
          </p>
          {!isUs && <CvmSyncButton onDone={reload} onNotify={onNotify} />}
        </div>
        <div className="overflow-x-auto" aria-busy={loading}>
          <table className={`tbl ${loading && data ? 'opacity-60' : ''}`}>
            <thead>
              <tr>
                {header('ticker', 'Ativo', undefined, true)}
                {columns.map((c) => header(c.key, c.label, c.hint))}
                <th scope="col" className="num">
                  Comigo
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((row) => (
                <tr key={row.symbol}>
                  <td className="max-w-64 min-w-36">
                    <TickerLink ticker={row.ticker} className="font-medium text-ink" />
                    <p className="truncate text-note text-muted">
                      {KIND_LABELS[row.kind]}
                      {isUs && ` · ${row.exchange}`} · {row.name}
                    </p>
                  </td>
                  {columns.map((c) => (
                    <td key={c.key} className="num">
                      {c.cell(row)}
                    </td>
                  ))}
                  <td>
                    <div className="-my-1.5 flex items-center justify-end gap-1">
                      <RelationBadge row={row} />
                      <FollowButton row={row} onNotify={onNotify} onChanged={(next) => setData((cur) => cur && { ...cur, rows: cur.rows.map((r) => (r.symbol === next.symbol ? next : r)) })} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.total === 0 && <p className="py-6 text-body text-muted">Nenhum ativo com esses filtros.</p>}
        </div>
        {data && data.total > data.size && (
          <nav aria-label="Páginas de resultados" className="mt-4 flex items-center justify-center gap-3 text-body text-muted">
            <button type="button" disabled={filters.page <= 1} onClick={() => goTo(filters.page - 1)} className="btn">
              Anterior
            </button>
            <span className="tabular-nums">
              {data.page} de {pages.toLocaleString('pt-BR')}
            </span>
            <button type="button" disabled={filters.page >= pages} onClick={() => goTo(filters.page + 1)} className="btn">
              Próxima
            </button>
          </nav>
        )}
      </section>
      <p className="max-w-prose text-note text-muted">
        {isUs
          ? 'Nos EUA, os preços são buscados só para os ativos que estão na tela. Balanços americanos ainda não fazem parte do catálogo.'
          : 'Preços do último pregão, pelo arquivo oficial da B3. Indicadores calculados com os balanços entregues à CVM; “negativo” indica prejuízo ou patrimônio negativo. São filtros de estudo, não recomendações.'}
      </p>
    </div>
  );
}
