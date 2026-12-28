export type SortKey = 'ticker' | 'price' | 'change_pct' | 'liquidity' | 'pe_ratio' | 'pb_ratio' | 'dividend_yield_pct' | 'roe_pct';

/** Numbers stay as text while they are typed. */
export interface ExploreFilters {
  market: 'b3' | 'us';
  q: string;
  kind: '' | 'acao' | 'fii' | 'etf' | 'bdr' | 'fundo';
  relation: '' | 'held' | 'followed' | 'outside';
  minLiquidity: string;
  maxPe: string;
  maxPb: string;
  minDy: string;
  minRoe: string;
  sort: SortKey;
  descending: boolean;
  page: number;
}

export const DEFAULT_FILTERS: ExploreFilters = {
  market: 'b3',
  q: '',
  kind: '',
  relation: '',
  minLiquidity: '',
  maxPe: '',
  maxPb: '',
  minDy: '',
  minRoe: '',
  sort: 'liquidity',
  descending: true,
  page: 1,
};

export const PRESETS: Array<{ label: string; hint: string; filters: Partial<ExploreFilters> }> = [
  { label: 'Limpar', hint: 'Volta à lista completa', filters: {} },
  {
    label: 'Lucro barato',
    hint: 'P/L até 10, P/VP até 1,5 e ROE de 10% ou mais',
    filters: { kind: 'acao', maxPe: '10', maxPb: '1.5', minRoe: '10', minLiquidity: '1000000', sort: 'pe_ratio', descending: false },
  },
  {
    label: 'Dividendos',
    hint: 'Yield de 6% ou mais, em ações com lucro',
    filters: { kind: 'acao', maxPe: '20', minDy: '6', minLiquidity: '1000000', sort: 'dividend_yield_pct' },
  },
  {
    label: 'FIIs com desconto',
    hint: 'P/VP até 1 e yield de 8% ou mais',
    filters: { kind: 'fii', maxPb: '1', minDy: '8', minLiquidity: '1000000', sort: 'pb_ratio', descending: false },
  },
];

const NAMES = {
  minLiquidity: 'min_liquidity',
  maxPe: 'max_pe',
  maxPb: 'max_pb',
  minDy: 'min_dividend_yield',
  minRoe: 'min_roe',
} as const;

export function filtersToQuery(filters: ExploreFilters): string {
  const query = new URLSearchParams({ market: filters.market, sort: filters.sort, descending: String(filters.descending), page: String(filters.page) });
  if (filters.q.trim()) query.set('q', filters.q.trim());
  if (filters.kind) query.set('kind', filters.kind);
  if (filters.relation) query.set('relation', filters.relation);
  for (const [key, name] of Object.entries(NAMES)) {
    const text = filters[key as keyof typeof NAMES].trim();
    if (text && Number.isFinite(Number(text))) query.set(name, text);
  }
  return query.toString();
}

const KEY = 'carteiralab_explore';

/** Kept until the browser is closed, so that opening an asset and coming back does not lose the search. */
export function readFilters(): ExploreFilters {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<ExploreFilters> | null;
    return { ...DEFAULT_FILTERS, ...saved };
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function saveFilters(filters: ExploreFilters): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(filters));
  } catch {
    // blocked storage: the filters last while the page is open
  }
}
