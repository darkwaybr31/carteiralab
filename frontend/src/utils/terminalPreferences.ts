import type { ChartOverlaysConfig, ChartStyleType, SubPaneType } from '../components/TerminalChart';
import type { OpenBBProvider } from '../types';

const KEY = 'carteiralab_terminal_view';

/** How the chart is drawn. Lines of the portfolio are left out: the Terminal always opens in the impartial mode. */
export interface TerminalPreferences {
  chartStyle: ChartStyleType;
  subPane: SubPaneType;
  overlays: ChartOverlaysConfig;
  provider: OpenBBProvider;
}

const DEFAULTS: TerminalPreferences = {
  chartStyle: 'candles',
  subPane: 'rsi',
  overlays: {
    volume: true,
    sma20: true,
    sma50: true,
    ema200: false,
    bollinger: false,
    vwap: false,
    grahamLine: false,
    portfolioLines: false,
    tradeMarkers: false,
  },
  provider: 'auto',
};

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

export function readTerminalPreferences(): TerminalPreferences {
  let saved: Partial<Record<keyof TerminalPreferences, unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // blocked or damaged storage: use the defaults
  }
  const lines = (saved.overlays ?? {}) as Record<string, unknown>;
  const overlays = { ...DEFAULTS.overlays };
  for (const name of Object.keys(overlays) as Array<keyof ChartOverlaysConfig>) {
    if (typeof lines[name] === 'boolean') overlays[name] = lines[name] as boolean;
  }
  return {
    chartStyle: oneOf(saved.chartStyle, ['candles', 'area', 'line'], DEFAULTS.chartStyle),
    subPane: oneOf(saved.subPane, ['none', 'rsi', 'macd'], DEFAULTS.subPane),
    overlays: { ...overlays, portfolioLines: false, tradeMarkers: false },
    provider: oneOf(saved.provider, ['auto', 'nasdaq', 'cboe', 'sec', 'tmx'], DEFAULTS.provider),
  };
}

export function saveTerminalPreferences(value: TerminalPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // private mode: the choice lasts until the page is closed
  }
}
