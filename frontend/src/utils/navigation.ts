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
  | 'risk_crises'
  | 'risk_mix'
  | 'taxes'
  | 'tax_results'
  | 'tax_return'
  | 'market'
  | 'explore'
  | 'checklists'
  | 'announcements'
  | 'news'
  | 'goals'
  | 'ips'
  | 'journal'
  | 'alerts'
  | 'simulator'
  | 'settings'
  | 'appearance'
  | 'openbb';

export type AreaKey = 'carteira' | 'resultados' | 'impostos' | 'mercado' | 'planejamento' | 'configuracoes';

export interface NavPage {
  key: PageKey;
  path: string;
  label: string;
  /** Other words people may type in the search. */
  keywords: string;
  /** Pages about the same subject share one item of the menu, and are tabs inside it. */
  item?: string;
  /** Name of the tab, when it differs from the label. */
  tab?: string;
}

export interface NavArea {
  key: AreaKey;
  label: string;
  /** Fits the bottom bar of a phone. */
  shortLabel: string;
  pages: NavPage[];
}

export const NAV_AREAS: NavArea[] = [
  {
    key: 'carteira',
    label: 'Carteira',
    shortLabel: 'Carteira',
    pages: [
      { key: 'home', path: '/inicio', label: 'Início', keywords: 'pendências calendário agenda resumo tarefas patrimônio' },
      {
        key: 'overview',
        path: '/carteira',
        label: 'Posições',
        item: 'Posições',
        tab: 'Todas',
        keywords: 'visão geral ativos alocação metas classe nota peso',
      },
      {
        key: 'fixed_income',
        path: '/carteira/renda-fixa',
        label: 'Renda fixa',
        item: 'Posições',
        keywords: 'cdb lci lca cri cra tesouro líquido ir iof comparar isento',
      },
      {
        key: 'brokers',
        path: '/carteira/corretoras',
        label: 'Corretoras',
        item: 'Posições',
        tab: 'Por corretora',
        keywords: 'instituição banco custódia onde está',
      },
      { key: 'transactions', path: '/carteira/extrato', label: 'Extrato', keywords: 'transações compras vendas importar b3 conferir conciliação' },
      { key: 'rebalance', path: '/carteira/aporte', label: 'Aporte', keywords: 'rebalanceamento comprar sugestão' },
    ],
  },
  {
    key: 'resultados',
    label: 'Resultados',
    shortLabel: 'Resultados',
    pages: [
      { key: 'performance', path: '/resultados/performance', label: 'Rentabilidade', keywords: 'performance retorno cdi ibovespa xirr twr' },
      { key: 'dividends', path: '/resultados/proventos', label: 'Proventos', keywords: 'dividendos jcp rendimentos renda agenda' },
      { key: 'risk', path: '/resultados/risco', label: 'Risco', item: 'Risco', tab: 'Visão geral', keywords: 'volatilidade drawdown queda beta sharpe var setor' },
      { key: 'risk_crises', path: '/resultados/risco/crises', label: 'Crises simuladas', item: 'Risco', tab: 'Crises', keywords: 'stress teste 2008 covid juros dólar choque cenário' },
      { key: 'risk_mix', path: '/resultados/risco/combinacoes', label: 'Combinações de ativos', item: 'Risco', tab: 'Combinações', keywords: 'correlação diversificação markowitz fronteira eficiente quant lab fatores fama french' },
    ],
  },
  {
    key: 'impostos',
    label: 'Impostos',
    shortLabel: 'Impostos',
    pages: [
      { key: 'taxes', path: '/impostos', label: 'Pagar impostos', item: 'Impostos', tab: 'Pagar', keywords: 'darf imposto fechamento mensal vencido isenção 20 mil ir retido' },
      { key: 'tax_results', path: '/impostos/apuracao', label: 'Apuração de impostos', item: 'Impostos', tab: 'Apuração', keywords: 'lucro prejuízo vendas day trade exterior compensar mês' },
      { key: 'tax_return', path: '/impostos/declaracao', label: 'Declaração do IRPF', item: 'Impostos', tab: 'Declaração', keywords: 'irpf imposto de renda bens e direitos rendimentos isentos jcp' },
    ],
  },
  {
    key: 'planejamento',
    label: 'Planejamento',
    shortLabel: 'Planejar',
    pages: [
      { key: 'goals', path: '/planejamento/metas', label: 'Metas', item: 'Metas', keywords: 'objetivo reserva de emergência prazo aporte mensal casa' },
      { key: 'simulator', path: '/planejamento/simulador', label: 'Simulador', item: 'Metas', keywords: 'fire independência monte carlo futuro aposentadoria' },
      { key: 'checklists', path: '/planejamento/teses', label: 'Teses e preço-teto', item: 'Teses e decisões', tab: 'Teses', keywords: 'checklist estudo margem' },
      { key: 'journal', path: '/planejamento/diario', label: 'Diário de decisões', item: 'Teses e decisões', keywords: 'governança pre-mortem revisão' },
      { key: 'ips', path: '/planejamento/politica', label: 'Política de investimento', item: 'Regras e alertas', keywords: 'ips governança regras aderência constituição tear-sheet' },
      { key: 'alerts', path: '/planejamento/alertas', label: 'Alertas', item: 'Regras e alertas', keywords: 'governança aviso preço' },
    ],
  },
  {
    key: 'mercado',
    label: 'Mercado',
    shortLabel: 'Mercado',
    pages: [
      { key: 'market', path: '/mercado', label: 'Visão do mercado', keywords: 'altas baixas pregão bolsa hoje acompanhando lista estrela' },
      {
        key: 'explore',
        path: '/mercado/explorar',
        label: 'Explorar ativos',
        item: 'Explorar',
        keywords: 'screener raio-x valuation filtro b3 eua ações fiis etfs bdrs p/l dividend yield indicadores todos',
      },
      { key: 'announcements', path: '/mercado/comunicados', label: 'Comunicados', item: 'Notícias e comunicados', keywords: 'cvm fatos relevantes avisos acionistas documentos oficiais' },
      { key: 'news', path: '/mercado/noticias', label: 'Notícias', item: 'Notícias e comunicados', keywords: 'manchetes' },
    ],
  },
  {
    key: 'configuracoes',
    label: 'Configurações',
    shortLabel: 'Mais',
    pages: [
      { key: 'settings', path: '/configuracoes', label: 'Configurações', item: 'Configurações', tab: 'Geral', keywords: 'backup restaurar carteira de exemplo dados' },
      { key: 'appearance', path: '/configuracoes/aparencia', label: 'Aparência', item: 'Configurações', keywords: 'tema cores paleta modo escuro claro cantos espaçamento menu' },
      { key: 'openbb', path: '/configuracoes/openbb', label: 'OpenBB Lab', item: 'Configurações', keywords: 'teste api conexão' },
    ],
  },
];

export interface NavItem {
  label: string;
  pages: NavPage[];
}

/** Items of the menu: one for each subject. */
export function navItems(area: NavArea): NavItem[] {
  const items: NavItem[] = [];
  for (const page of area.pages) {
    const label = page.item ?? page.label;
    const last = items[items.length - 1];
    if (last?.label === label) last.pages.push(page);
    else items.push({ label, pages: [page] });
  }
  return items;
}

export function itemOf(key: PageKey): NavItem {
  return NAV_AREAS.flatMap(navItems).find((item) => item.pages.some((p) => p.key === key)) as NavItem;
}

/** Parts of the page of an asset. */
export const ASSET_TABS = [
  { key: 'resumo', label: 'Resumo' },
  { key: 'indicadores', label: 'Indicadores' },
  { key: 'preco', label: 'Preço justo' },
  { key: 'tese', label: 'Tese' },
  { key: 'extrato', label: 'Extrato' },
  { key: 'noticias', label: 'Notícias' },
] as const;

export type AssetTab = (typeof ASSET_TABS)[number]['key'];

/** What else is on the screen of the Terminal. An empty value means the default of the screen. */
export interface TerminalView {
  period: string | null;
  compare: string[];
  /** Function of the second panel. */
  split: string | null;
}

export type Route =
  | { kind: 'page'; area: NavArea; page: NavPage; ticker: string | null }
  | { kind: 'asset'; ticker: string; tab: AssetTab }
  | ({ kind: 'terminal'; symbol: string | null; fn: string | null } & TerminalView);

/** Addresses that changed: bookmarks keep working. */
const MOVED: Record<string, string> = {
  '/pesquisa/screener': '/mercado/explorar',
  '/pesquisa/valuation': '/mercado/explorar',
  '/mercado/raio-x': '/mercado/explorar',
  '/mercado/valuation': '/mercado/explorar',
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
    const tab = new URLSearchParams(query).get('aba');
    return ticker ? { kind: 'asset', ticker, tab: ASSET_TABS.find((t) => t.key === tab)?.key ?? 'resumo' } : null;
  }
  for (const area of NAV_AREAS) {
    const page = area.pages.find((p) => p.path === path);
    const ticker = new URLSearchParams(query).get('ativo')?.toUpperCase();
    if (page?.key === 'checklists' && ticker) return { kind: 'asset', ticker, tab: 'tese' }; // each thesis lives with its asset
    if (page) return { kind: 'page', area, page, ticker: ticker || null };
  }
  return null;
}

export function pageHref(key: PageKey, ticker?: string): string {
  const page = NAV_AREAS.flatMap((a) => a.pages).find((p) => p.key === key) ?? NAV_AREAS[0].pages[0];
  return `#${page.path}${ticker ? `?ativo=${encodeURIComponent(ticker)}` : ''}`;
}

export function assetHref(ticker: string, tab: AssetTab = 'resumo'): string {
  return `#/ativo/${encodeURIComponent(ticker)}${tab === 'resumo' ? '' : `?aba=${tab}`}`;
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
