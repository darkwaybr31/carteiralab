import type { AssetClass } from '../types';

export type BloombergFn = 'GP' | 'DES' | 'FA' | 'RV' | 'YCRV' | 'MOST' | 'PORT' | 'CN' | 'ERN' | 'OWN' | 'OMON';

export const B3_NON_FII_11 = new Set([
  'TAEE11',
  'SANB11',
  'BPAC11',
  'ALUP11',
  'KLBN11',
  'ENGI11',
  'SAPR11',
  'IGTI11',
  'PARD11',
  'BOVA11',
  'IVVB11',
  'SMAL11',
  'DIVO11',
  'HASH11',
  'IMAB11',
  'B5P211',
  'FIXA11',
  'NASD11',
  'SPXI11',
]);

export const LEGACY_TICKER_ALIASES: Record<string, string> = {
  EMBR3: 'EMBJ3.SA',
  'EMBR3.SA': 'EMBJ3.SA',
  ERJ: 'EMBJ',
  ELET3: 'AXIA3.SA',
  'ELET3.SA': 'AXIA3.SA',
  ELET6: 'AXIA6.SA',
  'ELET6.SA': 'AXIA6.SA',
  TRPL4: 'ISAE4.SA',
  'TRPL4.SA': 'ISAE4.SA',
  TRPL3: 'ISAE3.SA',
  'TRPL3.SA': 'ISAE3.SA',
  RRRP3: 'BRAV3.SA',
  'RRRP3.SA': 'BRAV3.SA',
};

const STANDALONE_FNS: Record<string, BloombergFn> = {
  GP: 'GP',
  DES: 'DES',
  ANR: 'DES',
  DVD: 'DES',
  FA: 'FA',
  WACC: 'FA',
  RV: 'RV',
  YCRV: 'YCRV',
  ECST: 'YCRV',
  ECO: 'YCRV',
  MACRO: 'YCRV',
  FOCUS: 'YCRV',
  MOST: 'MOST',
  HEAT: 'MOST',
  PORT: 'PORT',
  CN: 'CN',
  ERN: 'ERN',
  EEO: 'ERN',
  EPS: 'ERN',
  OWN: 'OWN',
  HDS: 'OWN',
  '13F': 'OWN',
  INSIDERS: 'OWN',
  SHORT: 'OWN',
  OMON: 'OMON',
  OPT: 'OMON',
  OPTIONS: 'OMON',
  IV: 'OMON',
};

export function inferClassFromSymbol(sym: string, serverAssetClass?: AssetClass | null): AssetClass {
  if (serverAssetClass) return serverAssetClass;
  const up = sym.trim().toUpperCase();
  if (up.endsWith('-USD')) return 'cripto';
  if (up.endsWith('.SA')) {
    const clean = up.replace('.SA', '');
    if (clean.endsWith('11') && !B3_NON_FII_11.has(clean)) {
      return 'fiis';
    }
    return 'acoes_br';
  }
  return 'internacional';
}

export function resolveTerminalSymbol(
  raw: string,
  ownedLookup?: Array<{ ticker: string; yahooSym: string }>
): string {
  const s = raw.trim().toUpperCase();
  if (!s) return s;
  if (LEGACY_TICKER_ALIASES[s]) return LEGACY_TICKER_ALIASES[s];
  if (ownedLookup) {
    const owned = ownedLookup.find((p) => p.ticker.toUpperCase() === s || p.yahooSym.toUpperCase() === s);
    if (owned) return owned.yahooSym;
  }
  if (/^[A-Z][A-Z0-9]{3}\d{1,2}$/.test(s)) return `${s}.SA`; // B3SA3 has a digit among the letters
  if (/^[A-Z]+\.[AB]$/.test(s)) return s.replace('.', '-'); // BRK.B
  if (s === 'BTC' || s === 'ETH' || s === 'SOL' || s === 'LINK') return `${s}-USD`;
  if (s === 'IBOV') return '^BVSP';
  if (s === 'SP500' || s === 'SPX') return '^GSPC';
  if (s === 'USD' || s === 'DOLAR') return 'USDBRL=X';
  return s;
}

export interface ParsedTerminalCommand {
  fn?: BloombergFn;
  symbol?: string;
  compareSymbols?: string[];
}

export function parseTerminalCommand(
  raw: string,
  currentFn: BloombergFn,
  ownedLookup?: Array<{ ticker: string; yahooSym: string }>
): ParsedTerminalCommand | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  const parts = cleaned.split(/\s+/);
  const first = parts[0];

  if (parts.length === 1 && STANDALONE_FNS[first]) {
    return { fn: STANDALONE_FNS[first] };
  }

  if (parts.length >= 3 && parts[1] === 'COMP') {
    const comps = parts
      .slice(2)
      .flatMap((token) => token.split(','))
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => resolveTerminalSymbol(t, ownedLookup))
      .slice(0, 4);
    return {
      symbol: resolveTerminalSymbol(first, ownedLookup),
      compareSymbols: comps.length > 0 ? comps : ['^BVSP'],
      fn: 'GP',
    };
  }

  if (parts.length >= 2 && parts[1] === 'COMP') {
    return {
      symbol: resolveTerminalSymbol(first, ownedLookup),
      compareSymbols: ['^BVSP'],
      fn: 'GP',
    };
  }

  if (parts.length >= 2 && STANDALONE_FNS[parts[1]]) {
    return {
      symbol: resolveTerminalSymbol(first, ownedLookup),
      compareSymbols: [],
      fn: STANDALONE_FNS[parts[1]],
    };
  }

  const nextFn: BloombergFn =
    currentFn === 'YCRV' || currentFn === 'MOST' || currentFn === 'PORT' ? 'GP' : currentFn;
  return {
    symbol: resolveTerminalSymbol(first, ownedLookup),
    compareSymbols: [],
    fn: nextFn,
  };
}

export interface TerminalFunction {
  fn: BloombergFn;
  fkey: string;
  label: string;
  desc: string;
  /** About the whole market, and not about one asset. */
  marketWide?: boolean;
}

export const TERMINAL_FUNCTIONS: TerminalFunction[] = [
  { fn: 'GP', fkey: '1', label: 'GP Gráfico', desc: 'Candles, VWAP, RSI, MACD & COMP' },
  { fn: 'DES', fkey: '2', label: 'DES Perfil', desc: 'Perfil, Consenso ANR & Dividendos DVD' },
  { fn: 'FA', fkey: '3', label: 'FA Balanços', desc: 'DRE, Balanço, Fluxo, DuPont, WACC & Piotroski' },
  { fn: 'RV', fkey: '4', label: 'RV Pares', desc: 'Valuation Relativo & Múltiplos do Setor' },
  { fn: 'YCRV', fkey: '5', label: 'YCRV Macro', desc: 'Curva Tesouro BR/EUA, Boletim Focus & Calendário', marketWide: true },
  { fn: 'MOST', fkey: '6', label: 'MOST Movers', desc: 'Altas, Baixas & Mapa de Calor', marketWide: true },
  { fn: 'PORT', fkey: '7', label: 'PORT Carteira', desc: 'Monitor Completo da Carteira', marketWide: true },
  { fn: 'CN', fkey: '8', label: 'CN Notícias', desc: 'Comunicados da CVM, Notícias & Tese' },
  { fn: 'ERN', fkey: '9', label: 'ERN Resultados', desc: 'Resultados Trimestrais (CVM) ou Surpresas de LPA (EUA)' },
  { fn: 'OWN', fkey: '0', label: 'OWN Instituc.', desc: '13F, Insiders, Short Interest & Segmentos SEC (só EUA)' },
  { fn: 'OMON', fkey: 'O', label: 'OMON Opções', desc: 'Cadeia Cboe, IV30/HV30, Max Pain & Vol Smile (só EUA)' },
];

/** Why a function has nothing to show for an asset; null when it can be opened. */
export function unavailableReason(fn: BloombergFn, symbol: string): string | null {
  const sym = symbol.toUpperCase();
  const noCompany = sym.startsWith('^') ? 'Índices' : sym.endsWith('=X') ? 'Moedas' : sym.endsWith('-USD') ? 'Criptoativos' : null;
  if (noCompany && ['FA', 'ERN', 'OWN', 'OMON'].includes(fn)) {
    return `${noCompany} não têm balanço nem acionistas. Use GP para o gráfico e CN para as notícias.`;
  }
  const abroad = sym.includes('.');
  if (fn === 'OWN' && abroad) {
    return 'Posições de fundos, negócios de executivos e ações vendidas a descoberto vêm da SEC, da Nasdaq e da FINRA, que só cobrem os EUA. Para empresas da B3, veja os comunicados oficiais em CN.';
  }
  if (fn === 'OMON' && abroad) {
    return 'A fonte gratuita de opções, a Cboe, só cobre ações e ETFs listados nos EUA. O app não tem fonte de opções da B3.';
  }
  return null;
}

export interface TerminalSuggestion {
  command: string;
  label: string;
}

export const shortSymbol = (symbol: string) => symbol.replace(/\.SA$/, '');

const MAX_SUGGESTIONS = 8;

/** The part of the command line that names an asset being looked for; empty when it is a function. */
export function typedAsset(input: string): string {
  const text = input.toUpperCase().trimStart();
  if (!/\s/.test(text)) return text;
  return /^\S+\s+COMP\s+(\S*)$/.exec(text)?.[1].split(',').pop() ?? '';
}

/** What can be typed next, given what is already in the command line. */
export function terminalSuggestions(
  input: string,
  activeSymbol: string,
  /** ``found``: the search of the server has already chosen it. */
  assets: Array<{ symbol: string; label: string; desc: string; found?: boolean }>
): TerminalSuggestion[] {
  const text = input.toUpperCase().trimStart();
  const [first = '', second = '', third = ''] = text.split(/\s+/);
  const forAsset = (symbol: string, prefix = ''): TerminalSuggestion[] =>
    TERMINAL_FUNCTIONS.filter((f) => !f.marketWide && f.fn.startsWith(prefix) && !unavailableReason(f.fn, symbol)).map((f) => ({
      command: `${shortSymbol(symbol)} ${f.fn}`,
      label: f.desc,
    }));
  const marketWide = (prefix = ''): TerminalSuggestion[] =>
    TERMINAL_FUNCTIONS.filter((f) => f.marketWide && f.fn.startsWith(prefix)).map((f) => ({ command: f.fn, label: f.desc }));
  const matching = (typed: string) => {
    const found = assets.filter((a) => shortSymbol(a.symbol).startsWith(typed) || a.label.toUpperCase().startsWith(typed));
    const byName = assets.filter(
      (a) => !found.includes(a) && (a.found || (typed.length > 2 && a.desc.toUpperCase().includes(typed)))
    );
    return [...found, ...byName];
  };

  let out: TerminalSuggestion[];
  if (!first) {
    const wanted: BloombergFn[] = ['FA', 'ERN', 'RV', 'CN'];
    out = [
      ...forAsset(activeSymbol).filter((s) => wanted.some((fn) => s.command.endsWith(` ${fn}`))),
      { command: `${shortSymbol(activeSymbol)} COMP IBOV`, label: 'Comparar no gráfico' },
      ...marketWide(),
    ];
  } else if (!/\s/.test(text)) {
    out = [
      ...forAsset(activeSymbol, first),
      ...marketWide(first),
      ...matching(first).map((a) => ({ command: shortSymbol(a.symbol), label: a.desc })),
    ];
  } else if (second === 'COMP' && /\sCOMP\s/.test(text)) {
    out = matching(third.split(',').pop() ?? '').map((a) => ({
      command: `${first} COMP ${[...third.split(',').slice(0, -1), shortSymbol(a.symbol)].join(',')}`,
      label: a.desc,
    }));
  } else {
    out = forAsset(resolveTerminalSymbol(first), second);
    if ('COMP'.startsWith(second)) out.push({ command: `${first} COMP IBOV`, label: 'Comparar no gráfico' });
  }
  const seen = new Set<string>();
  return out.filter((s) => !seen.has(s.command) && seen.add(s.command)).slice(0, MAX_SUGGESTIONS);
}
