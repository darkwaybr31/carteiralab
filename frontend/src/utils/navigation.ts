/** Areas, pages and addresses of the app. The address lives in the hash, so it works on any static server. */

export type PageKey =
  | 'home'
  | 'overview'
  | 'transactions'
  | 'rebalance'
  | 'fixed_income'
  | 'brokers'
  | 'performance'
  | 'dividends'
  | 'risk'
  | 'taxes'
  | 'market'
  | 'explore'
  | 'screener'
  | 'valuation'
  | 'checklists'
  | 'announcements'
  | 'news'
  | 'goals'
  | 'ips'
  | 'journal'
  | 'alerts'
  | 'simulator'
  | 'settings'
  | 'openbb';

export type AreaKey = 'carteira' | 'resultados' | 'impostos' | 'mercado' | 'planejamento' | 'configuracoes';

export interface NavPage {
  key: PageKey;
  path: string;
  label: string;
  /** Other words people may type in the search. */
  keywords: string;
}

/** The two sides of the app: what the user owns and what is out there. */
export type NavContext = 'carteira' | 'mercado';

export interface NavArea {
  key: AreaKey;
  /** Null: shared by both sides. */
  context: NavContext | null;
  label: string;
  /** Fits the bottom bar of a phone. */
  shortLabel: string;
  pages: NavPage[];
}

export const NAV_AREAS: NavArea[] = [
  {
    key: 'carteira',
    context: 'carteira',
    label: 'Carteira',
    shortLabel: 'Carteira',
    pages: [
      { key: 'home', path: '/inicio', label: 'Início', keywords: 'pendências calendário agenda resumo tarefas' },
      { key: 'overview', path: '/carteira', label: 'Visão geral', keywords: 'posições patrimônio alocação metas' },
      { key: 'transactions', path: '/carteira/extrato', label: 'Extrato', keywords: 'transações compras vendas importar b3 conferir conciliação' },
      {
        key: 'fixed_income',
        path: '/carteira/renda-fixa',
        label: 'Renda fixa',
        keywords: 'cdb lci lca cri cra tesouro líquido ir iof comparar isento',
      },
      { key: 'brokers', path: '/carteira/corretoras', label: 'Corretoras', keywords: 'instituição banco custódia onde está' },
      { key: 'rebalance', path: '/carteira/aporte', label: 'Aporte', keywords: 'rebalanceamento comprar sugestão' },
    ],
  },
  {
    key: 'resultados',
    context: 'carteira',
    label: 'Resultados',
    shortLabel: 'Resultados',
    pages: [
      { key: 'performance', path: '/resultados/performance', label: 'Performance', keywords: 'rentabilidade retorno cdi ibovespa xirr twr' },
      { key: 'dividends', path: '/resultados/proventos', label: 'Proventos', keywords: 'dividendos jcp rendimentos renda agenda' },
      { key: 'risk', path: '/resultados/risco', label: 'Risco', keywords: 'diversificação volatilidade correlação quant lab stress markowitz sharpe' },
    ],
  },
  {
    key: 'impostos',
    context: 'carteira',
    label: 'Impostos',
    shortLabel: 'Impostos',
    pages: [
      { key: 'taxes', path: '/impostos', label: 'Impostos e IRPF', keywords: 'darf imposto de renda bens e direitos prejuízo fechamento mensal' },
    ],
  },
  {
    key: 'mercado',
    context: 'mercado',
    label: 'Mercado',
    shortLabel: 'Mercado',
    pages: [
      { key: 'market', path: '/mercado', label: 'Visão do mercado', keywords: 'altas baixas pregão bolsa hoje acompanhando lista estrela' },
      {
        key: 'explore',
        path: '/mercado/explorar',
        label: 'Explorar ativos',
        keywords: 'screener filtro b3 eua ações fiis etfs bdrs p/l dividend yield indicadores todos',
      },
      { key: 'screener', path: '/mercado/raio-x', label: 'Raio-x', keywords: 'screener fundamentos qualidade pilares cvm estudos' },
      { key: 'valuation', path: '/mercado/valuation', label: 'Valuation', keywords: 'graham bazin gordon fcd dcf preço justo' },
      { key: 'announcements', path: '/mercado/comunicados', label: 'Comunicados', keywords: 'cvm fatos relevantes avisos acionistas documentos oficiais' },
      { key: 'news', path: '/mercado/noticias', label: 'Notícias', keywords: 'manchetes' },
    ],
  },
  {
    key: 'planejamento',
    context: 'carteira',
    label: 'Planejamento',
    shortLabel: 'Planejar',
    pages: [
      { key: 'goals', path: '/planejamento/metas', label: 'Metas', keywords: 'objetivo reserva de emergência prazo aporte mensal casa' },
      { key: 'ips', path: '/planejamento/politica', label: 'Política (IPS)', keywords: 'governança regras aderência constituição tear-sheet' },
      { key: 'checklists', path: '/planejamento/teses', label: 'Teses e preço-teto', keywords: 'checklist estudo' },
      { key: 'journal', path: '/planejamento/diario', label: 'Diário de decisões', keywords: 'governança pre-mortem revisão' },
      { key: 'alerts', path: '/planejamento/alertas', label: 'Alertas', keywords: 'governança aviso preço' },
      { key: 'simulator', path: '/planejamento/simulador', label: 'Simulador', keywords: 'fire independência monte carlo futuro aposentadoria' },
    ],
  },
  {
    key: 'configuracoes',
    context: null,
    label: 'Configurações',
    shortLabel: 'Mais',
    pages: [
      { key: 'settings', path: '/configuracoes', label: 'Configurações', keywords: 'backup restaurar tema modo escuro carteira de exemplo dados' },
      { key: 'openbb', path: '/configuracoes/openbb', label: 'OpenBB Lab', keywords: 'teste api conexão' },
    ],
  },
];

/** What else is on the screen of the Terminal. An empty value means the default of the screen. */
export interface TerminalView {
  period: string | null;
  compare: string[];
  /** Function of the second panel. */
  split: string | null;
}

export type Route =
  | { kind: 'page'; area: NavArea; page: NavPage; ticker: string | null }
  | { kind: 'asset'; ticker: string }
  | ({ kind: 'terminal'; symbol: string | null; fn: string | null } & TerminalView);

/** Addresses that changed: bookmarks keep working. */
const MOVED: Record<string, string> = {
  '/pesquisa/screener': '/mercado/raio-x',
  '/pesquisa/valuation': '/mercado/valuation',
  '/pesquisa/teses': '/planejamento/teses',
  '/pesquisa/comunicados': '/mercado/comunicados',
  '/pesquisa/noticias': '/mercado/noticias',
};

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

/** Null when the address does not exist. */
export function parseHash(hash: string): Route | null {
  const [rawPath, query = ''] = hash.replace(/^#/, '').split('?');
  const typed = rawPath.replace(/\/+$/, '');
  const path = MOVED[typed] ?? typed;
  if (path === '/terminal' || path.startsWith('/terminal/')) {
    const [symbol = '', fn = ''] = path.split('/').slice(2).map(decode);
    const view = new URLSearchParams(query);
    return {
      kind: 'terminal',
      symbol: symbol.toUpperCase() || null,
      fn: fn.toUpperCase() || null,
      period: view.get('periodo')?.toUpperCase() || null,
      compare: (view.get('comparar') ?? '').toUpperCase().split(',').filter(Boolean).slice(0, 4),
      split: view.get('painel')?.toUpperCase() || null,
    };
  }
  if (path.startsWith('/ativo/')) {
    const ticker = decode(path.slice('/ativo/'.length)).trim().toUpperCase();
    return ticker ? { kind: 'asset', ticker } : null;
  }
  for (const area of NAV_AREAS) {
    const page = area.pages.find((p) => p.path === path);
    if (page) return { kind: 'page', area, page, ticker: new URLSearchParams(query).get('ativo')?.toUpperCase() || null };
  }
  return null;
}

export function pageHref(key: PageKey, ticker?: string): string {
  const page = NAV_AREAS.flatMap((a) => a.pages).find((p) => p.key === key) ?? NAV_AREAS[0].pages[0];
  return `#${page.path}${ticker ? `?ativo=${encodeURIComponent(ticker)}` : ''}`;
}

export function assetHref(ticker: string): string {
  return `#/ativo/${encodeURIComponent(ticker)}`;
}

/** Symbol used by the price sources. */
export function marketSymbol(asset: { ticker: string; asset_class: string; currency: string }): string {
  if (asset.asset_class === 'cripto') return asset.ticker.includes('-') ? asset.ticker : `${asset.ticker}-USD`;
  if (asset.currency === 'BRL') return asset.ticker.endsWith('.SA') ? asset.ticker : `${asset.ticker}.SA`;
  return asset.ticker.replace(/\.([AB])$/, '-$1'); // BRK.B
}

export function terminalHref(symbol?: string | null, fn?: string | null, view: Partial<TerminalView> = {}): string {
  const path = ['#/terminal', symbol, symbol ? fn : null]
    .filter((part): part is string => !!part)
    .map((part, i) => (i === 0 ? part : encodeURIComponent(part)))
    .join('/');
  const query = new URLSearchParams();
  if (symbol && view.period) query.set('periodo', view.period);
  if (symbol && view.compare?.length) query.set('comparar', view.compare.join(','));
  if (symbol && view.split) query.set('painel', view.split);
  return query.size > 0 ? `${path}?${query}` : path;
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** 0 hides the item. Every typed word must be found; the label counts more than the keywords. */
export function matchScore(label: string, search: string, keywords: string[] = []): number {
  const words = plain(search).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const name = plain(label);
  const all = `${name} ${plain(keywords.join(' '))}`;
  if (!words.every((w) => all.includes(w))) return 0;
  if (name.startsWith(words[0])) return 1;
  if (words.every((w) => name.includes(w))) return 0.7;
  return 0.4;
}
