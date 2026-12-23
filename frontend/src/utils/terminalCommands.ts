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
  if (/^[A-Z]{4}\d{1,2}$/.test(s)) return `${s}.SA`;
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
