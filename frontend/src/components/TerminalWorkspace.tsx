import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Briefcase,
  CheckCircle2,
  Code2,
  Columns2,
  Eye,
  EyeOff,
  ExternalLink,
  GitCompare,
  Globe,
  Moon,
  PlusCircle,
  RefreshCw,
  Sun,
  Target,
  Terminal as TerminalIcon,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useOpenBB } from '../hooks/useOpenBB';
import type {
  AssetCreatePayload,
  OpenBBProvider,
  PortfolioSummary,
  TerminalWatchlistItem,
} from '../types';
import { parseHash, terminalHref } from '../utils/navigation';
import { readTerminalPreferences, saveTerminalPreferences } from '../utils/terminalPreferences';
import { formatBRL, formatNative, formatPct, formatQty, safeExternalHref } from '../utils/format';
import {
  inferClassFromSymbol,
  parseTerminalCommand,
  TERMINAL_FUNCTIONS,
  type BloombergFn,
  resolveTerminalSymbol,
  shortSymbol,
  unavailableReason,
} from '../utils/terminalCommands';
import {
  TerminalChart,
  type ChartOverlaysConfig,
  type ChartStyleType,
  type SubPaneType,
} from './TerminalChart';
import { TerminalCommandBar } from './TerminalCommandBar';
import { TerminalOfficialDocuments, TerminalUnavailable } from './TerminalOfficialViews';
import {
  TerminalDesView,
  TerminalErnView,
  TerminalFaView,
  TerminalMostView,
  TerminalOmonView,
  TerminalOwnView,
  TerminalPortView,
  TerminalRvView,
  TerminalYcrvView,
} from './TerminalModules';
import type { TransactionPrefill } from './TransactionModal';

const isTerminalFn = (fn: string | null): fn is BloombergFn => TERMINAL_FUNCTIONS.some((item) => item.fn === fn);

const SPLIT_FNS = ['FA', 'RV', 'DES', 'ERN', 'OWN', 'OMON'] as const;
type SplitFn = (typeof SPLIT_FNS)[number];

const BENCHMARKS = [
  { sym: '^BVSP', label: 'IBOV' },
  { sym: '^GSPC', label: 'S&P 500' },
  { sym: 'USDBRL=X', label: 'USD/BRL' },
  { sym: 'BTC-USD', label: 'BTC' },
];

/** Where the prices on screen came from. */
function priceSource(provider: string): string {
  if (provider.includes('yahoo')) return 'YAHOO';
  return provider.replace(/\s*\(.*\)/, '').toUpperCase();
}

interface TerminalWorkspaceProps {
  summary: PortfolioSummary;
  portfolioVersion: number;
  /** Address of the page: asset, function, period, comparison and second panel. */
  address: string;
  onLocationChange: (address: string) => void;
  onExit: () => void;
  onOpenTransaction: (prefill: TransactionPrefill) => void;
  onQuickAddAsset: (payload: AssetCreatePayload) => Promise<void>;
  onPortfolioUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const TIMEFRAMES = [
  { label: '1M', days: 30, interval: '1d' as const },
  { label: '3M', days: 90, interval: '1d' as const },
  { label: '6M', days: 180, interval: '1d' as const },
  { label: '1A', days: 365, interval: '1d' as const },
  { label: '2A', days: 730, interval: '1wk' as const },
  { label: '5A', days: 1825, interval: '1wk' as const },
];

const MARKET_MONITOR_LIST: Array<{
  symbol: string;
  label: string;
  desc: string;
  group: 'B3' | 'FIIs' | 'EUA' | 'MACRO';
}> = [
  { symbol: '^BVSP', label: 'IBOV', desc: 'Ibovespa Brasil', group: 'MACRO' },
  { symbol: '^GSPC', label: 'S&P 500', desc: 'Índice EUA', group: 'MACRO' },
  { symbol: 'USDBRL=X', label: 'USD/BRL', desc: 'Câmbio Dólar', group: 'MACRO' },
  { symbol: 'BTC-USD', label: 'BTC', desc: 'Bitcoin USD', group: 'MACRO' },
  { symbol: 'ETH-USD', label: 'ETH', desc: 'Ethereum USD', group: 'MACRO' },
  { symbol: 'SOL-USD', label: 'SOL', desc: 'Solana USD', group: 'MACRO' },
  { symbol: 'ITUB4.SA', label: 'ITUB4', desc: 'Itaú Unibanco', group: 'B3' },
  { symbol: 'BBDC4.SA', label: 'BBDC4', desc: 'Bradesco PN', group: 'B3' },
  { symbol: 'BBAS3.SA', label: 'BBAS3', desc: 'Banco do Brasil', group: 'B3' },
  { symbol: 'BPAC11.SA', label: 'BPAC11', desc: 'BTG Pactual', group: 'B3' },
  { symbol: 'WEGE3.SA', label: 'WEGE3', desc: 'WEG Elétricos', group: 'B3' },
  { symbol: 'EMBJ3.SA', label: 'EMBJ3', desc: 'Embraer Aviação', group: 'B3' },
  { symbol: 'PETR4.SA', label: 'PETR4', desc: 'Petrobras E&P', group: 'B3' },
  { symbol: 'PRIO3.SA', label: 'PRIO3', desc: 'PRIO Petróleo', group: 'B3' },
  { symbol: 'VALE3.SA', label: 'VALE3', desc: 'Vale Mineração', group: 'B3' },
  { symbol: 'AXIA3.SA', label: 'AXIA3', desc: 'Axia (ex-ELET3)', group: 'B3' },
  { symbol: 'ISAE4.SA', label: 'ISAE4', desc: 'ISA (ex-TRPL4)', group: 'B3' },
  { symbol: 'TAEE11.SA', label: 'TAEE11', desc: 'Taesa Transm.', group: 'B3' },
  { symbol: 'HGLG11.SA', label: 'HGLG11', desc: 'Logística', group: 'FIIs' },
  { symbol: 'XPLG11.SA', label: 'XPLG11', desc: 'Logística', group: 'FIIs' },
  { symbol: 'BTLG11.SA', label: 'BTLG11', desc: 'Logística', group: 'FIIs' },
  { symbol: 'KNCR11.SA', label: 'KNCR11', desc: 'Papel CDI', group: 'FIIs' },
  { symbol: 'MXRF11.SA', label: 'MXRF11', desc: 'Papel Híbrido', group: 'FIIs' },
  { symbol: 'XPML11.SA', label: 'XPML11', desc: 'Shoppings', group: 'FIIs' },
  { symbol: 'VISC11.SA', label: 'VISC11', desc: 'Shoppings', group: 'FIIs' },
  { symbol: 'AAPL', label: 'AAPL', desc: 'Apple Inc.', group: 'EUA' },
  { symbol: 'MSFT', label: 'MSFT', desc: 'Microsoft', group: 'EUA' },
  { symbol: 'NVDA', label: 'NVDA', desc: 'NVIDIA Corp.', group: 'EUA' },
  { symbol: 'GOOGL', label: 'GOOGL', desc: 'Alphabet', group: 'EUA' },
  { symbol: 'AMZN', label: 'AMZN', desc: 'Amazon', group: 'EUA' },
  { symbol: 'VOO', label: 'VOO', desc: 'S&P 500 ETF', group: 'EUA' },
  { symbol: 'QQQM', label: 'QQQM', desc: 'Nasdaq 100 ETF', group: 'EUA' },
];

const SIGNAL_BADGE: Record<string, { label: string; style: string }> = {
  compra_forte: { label: 'COMPRA FORTE', style: 'bg-emerald-500/20 text-emerald-500 border-emerald-500/40' },
  compra: { label: 'COMPRA', style: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
  neutro: { label: 'NEUTRO', style: 'bg-slate-500/20 text-slate-400 border-slate-500/40' },
  venda: { label: 'VENDA', style: 'bg-rose-500/15 text-rose-500 border-rose-500/30' },
  venda_forte: { label: 'VENDA FORTE', style: 'bg-rose-500/25 text-rose-500 border-rose-500/40' },
};

const DEFAULT_TIMEFRAME = TIMEFRAMES.findIndex((tf) => tf.label === '1A');

/** An address without an asset ("#/terminal") asks for nothing: null. */
function readAddress(address: string) {
  const route = parseHash(address);
  if (route?.kind !== 'terminal' || !route.symbol) return null;
  const period = TIMEFRAMES.findIndex((tf) => tf.label === route.period);
  return {
    symbol: resolveTerminalSymbol(route.symbol),
    fn: isTerminalFn(route.fn) ? route.fn : ('GP' as BloombergFn),
    tfIndex: period >= 0 ? period : DEFAULT_TIMEFRAME,
    compare: route.compare.map((sym) => resolveTerminalSymbol(sym)),
    split: SPLIT_FNS.find((f) => f === route.split) ?? null,
  };
}

export function TerminalWorkspace({
  summary,
  portfolioVersion,
  address,
  onLocationChange,
  onExit,
  onOpenTransaction,
  onQuickAddAsset,
  onPortfolioUpdated,
  onNotify,
}: TerminalWorkspaceProps) {
  const [initial] = useState(() => readAddress(address));
  const [preferences] = useState(readTerminalPreferences);
  const [activeFn, setActiveFn] = useState<BloombergFn>(initial?.fn ?? 'GP');
  // Start on an unbiased market blue-chip instead of coupling startup to user portfolio
  const [activeSymbol, setActiveSymbol] = useState<string>(initial?.symbol ?? 'ITUB4.SA');
  const [portfolioOverlayEnabled, setPortfolioOverlayEnabled] = useState<boolean>(false);
  const [sidebarTab, setSidebarTab] = useState<'market' | 'watchlist' | 'portfolio'>('market');
  const [customWatchlist, setCustomWatchlist] = useState<TerminalWatchlistItem[]>([]);
  const [splitMode, setSplitMode] = useState<boolean>(!!initial?.split);
  const [splitSecondaryFn, setSplitSecondaryFn] = useState<SplitFn>(initial?.split ?? 'FA');
  const [marketGroup, setMarketGroup] = useState<'B3' | 'FIIs' | 'EUA' | 'MACRO'>('B3');
  const [tfIndex, setTfIndex] = useState<number>(initial?.tfIndex ?? DEFAULT_TIMEFRAME);
  const [provider, setProvider] = useState<OpenBBProvider>(preferences.provider);
  const [apiUrl, setApiUrl] = useState<string>('http://127.0.0.1:6900');
  const [chartStyle, setChartStyle] = useState<ChartStyleType>(preferences.chartStyle);
  const [subPane, setSubPane] = useState<SubPaneType>(preferences.subPane);
  const [overlays, setOverlays] = useState<ChartOverlaysConfig>(preferences.overlays);
  const [refreshCount, setRefreshCount] = useState(0);

  const [compareSymbols, setCompareSymbols] = useState<string[]>(initial?.compare ?? []);
  const [terminalDark, setTerminalDark] = useState<boolean>(true);
  const [showInspector, setShowInspector] = useState<boolean>(false);
  const [editingFairPrice, setEditingFairPrice] = useState<boolean>(false);
  const [fairPriceDraft, setFairPriceDraft] = useState<string>('');
  const [addingAsset, setAddingAsset] = useState<boolean>(false);

  // Address -> screen (Back button, search) and screen -> address (F5, bookmarks)
  const writtenAddress = useRef('');
  useEffect(() => {
    const asked = address === writtenAddress.current ? null : readAddress(address);
    if (!asked) return;
    setActiveSymbol(asked.symbol);
    setActiveFn(asked.fn);
    setTfIndex(asked.tfIndex);
    setCompareSymbols(asked.compare);
    setSplitMode(!!asked.split);
    if (asked.split) setSplitSecondaryFn(asked.split);
  }, [address]);
  useEffect(() => {
    writtenAddress.current = terminalHref(activeSymbol, activeFn, {
      period: tfIndex === DEFAULT_TIMEFRAME ? null : TIMEFRAMES[tfIndex].label,
      compare: compareSymbols,
      split: splitMode ? splitSecondaryFn : null,
    });
    onLocationChange(writtenAddress.current);
  }, [activeSymbol, activeFn, tfIndex, compareSymbols, splitMode, splitSecondaryFn, onLocationChange]);
  useEffect(() => {
    saveTerminalPreferences({ chartStyle, subPane, overlays, provider });
  }, [chartStyle, subPane, overlays, provider]);

  const cmdInputRef = useRef<HTMLInputElement | null>(null);

  const {
    status,
    terminal: lastTerminal,
    terminalStale,
    compare,
    macroTape,
    financials,
    description,
    peers,
    yieldCurve,
    movers,
    earnings,
    ownership,
    options: optionsData,
    loading,
    error,
    moduleErrors,
    lastLatencyMs,
    fetchTerminal,
    fetchCompare,
    fetchMacroTape,
    fetchFinancials,
    fetchDescription,
    fetchPeers,
    fetchYieldCurve,
    fetchMovers,
    fetchEarnings,
    fetchOwnership,
    fetchOptions,
  } = useOpenBB({ defaultProvider: provider, apiUrl, autoCheckStatus: false });
  // While another asset loads, only the chart of the previous one stays on screen, faded
  const terminal = terminalStale ? null : lastTerminal;
  const terminalFailure = moduleErrors.terminal ?? null;

  useEffect(() => {
    api.getTerminalWatchlist().then(setCustomWatchlist).catch(() => {});
  }, []);

  const handleSaveToWatchlist = async () => {
    try {
      const saved = await api.addTerminalWatchlist({
        symbol: activeSymbol,
        label: terminal?.quote?.name || activeSymbol.replace('.SA', ''),
        group_name: 'Principal',
      });
      setCustomWatchlist((prev) => {
        const filtered = prev.filter((i) => i.id !== saved.id);
        return [...filtered, saved].sort((a, b) => a.symbol.localeCompare(b.symbol));
      });
      onNotify(`${activeSymbol} salvo na Watchlist persistida.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar na Watchlist.');
    }
  };

  const handleRemoveWatchlist = async (itemId: number) => {
    await api.deleteTerminalWatchlist(itemId);
    setCustomWatchlist((prev) => prev.filter((i) => i.id !== itemId));
  };

  const currentTf = TIMEFRAMES[tfIndex];
  const isMarketWideFn = activeFn === 'YCRV' || activeFn === 'MOST' || activeFn === 'PORT';
  const isSplit = splitMode && !isMarketWideFn;

  // Macro tape on mount
  useEffect(() => {
    fetchMacroTape(apiUrl);
  }, [fetchMacroTape, apiUrl, refreshCount]);

  // Core snapshot — strictly passes include_portfolio=portfolioOverlayEnabled to keep Impartial Mode 100% decoupled
  useEffect(() => {
    fetchTerminal(
      activeSymbol,
      currentTf.days,
      currentTf.interval,
      provider,
      apiUrl,
      portfolioOverlayEnabled,
      portfolioVersion
    );
  }, [
    activeSymbol,
    currentTf.days,
    currentTf.interval,
    provider,
    apiUrl,
    portfolioOverlayEnabled,
    portfolioVersion,
    refreshCount,
    fetchTerminal,
  ]);

  // Lazy-load Bloomberg function modules when selected (or paired in Split View)
  useEffect(() => {
    const loadModule = (fn: BloombergFn) => {
      if (unavailableReason(fn, activeSymbol)) return;
      if (fn === 'FA') fetchFinancials(activeSymbol, provider, apiUrl);
      else if (fn === 'DES') fetchDescription(activeSymbol, provider, apiUrl);
      else if (fn === 'RV') fetchPeers(activeSymbol, provider, apiUrl);
      else if (fn === 'YCRV') fetchYieldCurve(apiUrl);
      else if (fn === 'MOST') fetchMovers(provider, apiUrl);
      else if (fn === 'ERN') fetchEarnings(activeSymbol, provider, apiUrl);
      else if (fn === 'OWN') fetchOwnership(activeSymbol, provider, apiUrl);
      else if (fn === 'OMON') fetchOptions(activeSymbol, undefined, apiUrl);
    };
    loadModule(activeFn);
    if (isSplit && splitSecondaryFn !== activeFn) {
      loadModule(splitSecondaryFn);
    }
  }, [
    activeFn,
    isSplit,
    splitSecondaryFn,
    activeSymbol,
    provider,
    apiUrl,
    refreshCount,
    fetchFinancials,
    fetchDescription,
    fetchPeers,
    fetchYieldCurve,
    fetchMovers,
    fetchEarnings,
    fetchOwnership,
    fetchOptions,
  ]);

  // Compare series
  useEffect(() => {
    if (compareSymbols.length > 0) {
      fetchCompare([activeSymbol, ...compareSymbols], currentTf.days, provider, apiUrl);
    } else {
      fetchCompare([], currentTf.days, provider, apiUrl);
    }
  }, [activeSymbol, compareSymbols, currentTf.days, provider, apiUrl, refreshCount, fetchCompare]);

  // Keyboard shortcuts: '/' focuses Command Bar, '1'-'8' switch Bloomberg functions
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') {
        e.preventDefault();
        cmdInputRef.current?.focus();
      } else if (e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (TERMINAL_FUNCTIONS[idx]) {
          setActiveFn(TERMINAL_FUNCTIONS[idx].fn);
        }
      } else if (e.key === '0') {
        setActiveFn('OWN');
      } else if (e.key === 'o' || e.key === 'O') {
        setActiveFn('OMON');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const portfolioWatchlist = useMemo(
    () =>
      summary.holdings
        .filter((h) => h.asset_class !== 'renda_fixa')
        .map((h) => ({
          ...h,
          yahooSym:
            h.asset_class === 'acoes_br' || h.asset_class === 'fiis'
              ? `${h.ticker}.SA`
              : h.asset_class === 'cripto'
                ? `${h.ticker}-USD`
                : h.ticker,
        })),
    [summary.holdings]
  );

  const suggestedAssets = useMemo(() => {
    const known = new Set(MARKET_MONITOR_LIST.map((m) => m.symbol));
    const own = customWatchlist.map((w) => ({ symbol: w.symbol, label: w.label ?? w.symbol, desc: 'Sua lista' }));
    // The portfolio only takes part in the Terminal when the user turns it on
    const held = portfolioOverlayEnabled
      ? portfolioWatchlist.map((h) => ({ symbol: h.yahooSym, label: h.ticker, desc: h.name }))
      : [];
    return [...MARKET_MONITOR_LIST, ...[...own, ...held].filter((a) => !known.has(a.symbol))];
  }, [customWatchlist, portfolioOverlayEnabled, portfolioWatchlist]);

  const executeCommand = (raw: string) => {
    const parsed = parseTerminalCommand(
      raw,
      activeFn,
      portfolioOverlayEnabled ? portfolioWatchlist : undefined
    );
    if (!parsed) return;
    if (parsed.compareSymbols !== undefined) setCompareSymbols(parsed.compareSymbols);
    if (parsed.symbol !== undefined) setActiveSymbol(parsed.symbol);
    if (parsed.fn !== undefined) setActiveFn(parsed.fn);
    cmdInputRef.current?.blur(); // the number keys change the function again
  };

  const handleToggleCompare = (benchSym: string) => {
    setCompareSymbols((prev) =>
      prev.includes(benchSym) ? prev.filter((x) => x !== benchSym) : [...prev.slice(0, 2), benchSym]
    );
  };

  const handleSaveFairPrice = async () => {
    const ov = terminal?.portfolio_overlay;
    if (!ov?.in_portfolio || !ov.asset_id) return;
    const rawTrim = fairPriceDraft.trim();
    const val = rawTrim ? Number(rawTrim) : null;
    if (val !== null && (!Number.isFinite(val) || val <= 0)) {
      onNotify('Informe um preço-teto positivo válido.');
      return;
    }
    try {
      const existing = await api.getChecklists();
      const cur = existing.find((c) => c.asset_id === ov.asset_id);
      await api.updateChecklist(ov.asset_id, {
        moat_ok: cur?.moat_ok ?? true,
        debt_ok: cur?.debt_ok ?? true,
        valuation_ok: cur?.valuation_ok ?? true,
        governance_ok: cur?.governance_ok ?? true,
        fit_ok: cur?.fit_ok ?? true,
        fair_price: val,
        thesis_notes: cur?.thesis_notes ?? ov.thesis_notes,
        risks_notes: cur?.risks_notes ?? null,
      });
      setEditingFairPrice(false);
      await onPortfolioUpdated();
      onNotify(`Preço-teto de ${ov.ticker} atualizado no gráfico e na carteira!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar preço-teto.');
    }
  };

  const handleAddActiveToPortfolio = async () => {
    if (!terminal || terminal.found === false) return;
    setAddingAsset(true);
    try {
      const sym = terminal.symbol;
      const ticker = sym.replace('.SA', '').replace('-USD', '');
      const assetClass = inferClassFromSymbol(sym, terminal.asset_class);
      const currency =
        !sym.endsWith('.SA') && (terminal.quote.currency === 'USD' || assetClass === 'internacional' || assetClass === 'cripto')
          ? 'USD'
          : 'BRL'; // a BDR is a foreign company quoted in reais
      await onQuickAddAsset({
        ticker,
        yahoo_symbol: sym,
        name: terminal.quote.name || ticker,
        asset_class: assetClass,
        currency,
        sector: 'Terminal Watchlist',
        target_score: 5,
        thesis_notes: 'Adicionado via CarteiraLab Terminal (OpenBB).',
        last_price: terminal.data_origin === 'live' ? terminal.quote.price : null,
      });
      onNotify(`${ticker} adicionado à carteira!`);
    } finally {
      setAddingAsset(false);
    }
  };

  const overlay = terminal?.portfolio_overlay;
  const quote = terminal?.quote;
  const fundamentals = terminal?.fundamentals;
  const techSum = terminal?.technical_summary;
  const currency = quote?.currency || 'BRL';
  const blocked = unavailableReason(activeFn, activeSymbol);
  const splitBlocked = unavailableReason(splitSecondaryFn, activeSymbol);

  const shellBg = terminalDark
    ? 'terminal-dark bg-[#06090f] text-slate-100'
    : 'terminal-light bg-slate-100 text-slate-900';
  const panelBg = terminalDark ? 'border-[#1a2335] bg-[#0b101b]' : 'border-slate-200 bg-white';
  const subtleBg = terminalDark ? 'bg-[#101726]' : 'bg-slate-50';
  const idleBtn = terminalDark
    ? 'bg-[#121a2b] text-slate-400 hover:text-white'
    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900';

  return (
    <div className={`flex min-h-screen flex-col ${shellBg}`}>
      {/* HEADER: COMMAND BAR + FUNCTION KEYS + TICKER TAPE */}
      <header
        className={`sticky top-0 z-30 border-b ${
          terminalDark ? 'border-[#1a2335] bg-[#080d17]/95' : 'border-slate-200 bg-white/95'
        } backdrop-blur-md`}
      >
        {/* Row 1: Brand + Command Bar + Global Controls */}
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex items-center gap-3">
            <button
              onClick={onExit}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                terminalDark
                  ? 'border-[#253147] bg-[#101726] text-slate-200 hover:border-amber-500/60 hover:text-amber-400'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              CarteiraLab
            </button>

            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-slate-950">
                <TerminalIcon className="h-4 w-4" />
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider">
                  <span className="text-amber-500">CARTEIRALAB // TERMINAL</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                      status?.connected
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {status?.connected ? (
                      <CheckCircle2 className="h-2.5 w-2.5" />
                    ) : (
                      <WifiOff className="h-2.5 w-2.5" />
                    )}
                    {status?.mode === 'sdk'
                      ? `OPENBB ${(status.api_version ?? 'v5').toUpperCase()} SDK`
                      : status?.mode === 'rest_api'
                        ? `OPENBB ${(status.api_version ?? 'v5').toUpperCase()} API`
                        : 'OPENBB V5 BRIDGE'}
                  </span>
                  {!!status?.paused_providers?.length && (
                    <span
                      title="Falharam várias vezes seguidas. O Terminal usa as outras fontes e tenta de novo em 5 minutos."
                      className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400"
                    >
                      EM PAUSA: {status.paused_providers.join(', ').toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[10px] text-slate-500">
                  GP · DES · FA · RV · YCRV/ECO · MOST · PORT · CN · ERN · OWN · OMON
                </div>
              </div>
            </div>
          </div>

          <TerminalCommandBar
            inputRef={cmdInputRef}
            activeSymbol={activeSymbol}
            assets={suggestedAssets}
            dark={terminalDark}
            onExecute={executeCommand}
          />

          <div className="flex items-center gap-2">
            {/* Split View Toggle (GP + Secondary Module) */}
            <button
              onClick={() => {
                const next = !splitMode;
                setSplitMode(next);
                if (next && isMarketWideFn) setActiveFn('GP');
              }}
              title="Modo Split: Gráfico GP à esquerda + módulo analítico (FA, RV, DES, ERN, OWN, OMON) à direita"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-bold transition cursor-pointer ${
                splitMode
                  ? 'border-amber-500/60 bg-amber-500/20 text-amber-400'
                  : terminalDark
                    ? 'border-[#253147] bg-[#101726] text-slate-400 hover:text-amber-300'
                    : 'border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              SPLIT
            </button>
            {/* Impartial Mode vs Portfolio Overlay Toggle */}
            <button
              onClick={() => {
                const next = !portfolioOverlayEnabled;
                setPortfolioOverlayEnabled(next);
                setOverlays((prev) => ({
                  ...prev,
                  portfolioLines: next,
                  tradeMarkers: next,
                }));
              }}
              title="Ligue para cruzar o gráfico com seu PM, Preço-Teto e operações da carteira; desligue para análise 100% imparcial de mercado"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-bold transition cursor-pointer ${
                portfolioOverlayEnabled
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                  : terminalDark
                    ? 'border-[#253147] bg-[#101726] text-slate-400 hover:border-amber-500/40 hover:text-amber-300'
                    : 'border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {portfolioOverlayEnabled ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
              {portfolioOverlayEnabled ? 'CARTEIRA: ON' : 'MODO IMPARCIAL'}
            </button>

            <select
              aria-label="Provedor de dados"
              value={provider}
              onChange={(e) => setProvider(e.target.value as OpenBBProvider)}
              className={`rounded-lg border px-2 py-1.5 font-mono text-xs font-semibold ${
                terminalDark
                  ? 'border-[#253147] bg-[#101726] text-slate-200'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              <option value="auto">PRV: automático</option>
              <option value="nasdaq">PRV: nasdaq (v5)</option>
              <option value="cboe">PRV: cboe (v5)</option>
              <option value="sec">PRV: sec (EDGAR)</option>
              <option value="tmx">PRV: tmx (TSX)</option>
            </select>

            <button
              onClick={() => setRefreshCount((n) => n + 1)}
              title="Recarregar dados"
              aria-label="Recarregar dados do Terminal"
              className={`rounded-lg border p-1.5 transition cursor-pointer ${
                terminalDark
                  ? 'border-[#253147] bg-[#101726] text-slate-300 hover:text-amber-400'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-amber-500' : ''}`} />
            </button>

            <button
              onClick={() => setTerminalDark((v) => !v)}
              title="Alternar tema do Terminal"
              aria-label={terminalDark ? 'Alternar Terminal para modo claro' : 'Alternar Terminal para modo escuro'}
              className={`rounded-lg border p-1.5 transition cursor-pointer ${
                terminalDark
                  ? 'border-[#253147] bg-[#101726] text-amber-400 hover:bg-[#1a2335]'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {terminalDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Row 2: Bloomberg Function Keys Strip (F1 - F8) */}
        <div
          className={`border-t ${
            terminalDark ? 'border-[#141d2e] bg-[#0b101b]' : 'border-slate-200 bg-slate-100'
          }`}
        >
          <div className="mx-auto flex max-w-[1680px] items-center justify-center gap-1.5 overflow-x-auto px-4 py-1.5 font-mono text-[11px]">
            {TERMINAL_FUNCTIONS.map((item) => {
              const active = activeFn === item.fn;
              const reason = unavailableReason(item.fn, activeSymbol);
              return (
                <button
                  key={item.fn}
                  onClick={() => setActiveFn(item.fn)}
                  title={reason ? `Não se aplica a ${activeSymbol}: ${reason}` : item.desc}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1 font-bold transition cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                      : terminalDark
                        ? 'bg-[#121a2b] text-slate-300 hover:bg-[#1b2740] hover:text-amber-400'
                        : 'bg-white text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span
                    className={`rounded px-1 text-[9px] ${
                      active ? 'bg-slate-950/20 text-slate-950' : 'bg-amber-500/15 text-amber-500'
                    }`}
                  >
                    {item.fkey}
                  </span>
                  <span className={reason ? 'line-through' : ''}>{item.label}</span>
                  {reason && <span className="sr-only"> (não se aplica a este ativo)</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 3: Ticker Tape */}
        <div
          className={`border-t ${
            terminalDark ? 'border-[#141d2e] bg-[#05080e]' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="mx-auto flex max-w-[1680px] items-center gap-5 overflow-x-auto px-4 py-1 font-mono text-[11px] tabular-nums">
            <span className="shrink-0 font-bold text-amber-500">TAPE</span>
            {macroTape?.items.map((item) => (
              <button
                key={item.symbol}
                onClick={() => {
                  if (item.category !== 'rate') {
                    setCompareSymbols([]);
                    setActiveSymbol(item.symbol);
                    setActiveFn('GP');
                  } else {
                    setActiveFn('YCRV');
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1.5 hover:text-amber-400 cursor-pointer"
              >
                <span className="font-bold text-slate-400">{item.label}</span>
                <span className={terminalDark ? 'text-white' : 'text-slate-900'}>
                  {item.unit === 'R$' || item.unit === 'US$' ? `${item.unit} ` : ''}
                  {item.price?.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) ?? '—'}
                  {item.unit === '%' ? '%' : ''}
                </span>
                {item.change_pct !== null && (
                  <span className={item.change_pct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {item.change_pct >= 0 ? '+' : ''}
                    {item.change_pct.toFixed(2)}%
                  </span>
                )}
              </button>
            ))}
            {portfolioOverlayEnabled && (
              <>
                <span className="text-slate-600">|</span>
                <button
                  onClick={() => setActiveFn('PORT')}
                  className="shrink-0 text-slate-400 hover:text-amber-400 cursor-pointer"
                >
                  PORT:{' '}
                  <strong className="text-emerald-500">{formatBRL(summary.total_value_brl)}</strong>
                </button>
              </>
            )}
            {lastLatencyMs !== null && (
              <span className="ml-auto shrink-0 text-[10px] text-slate-500">
                {lastLatencyMs}ms
              </span>
            )}
          </div>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="mx-auto w-full max-w-[1680px] flex-1 p-3 sm:p-4">
        {(error || terminalFailure) && (
          <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 font-mono text-xs text-rose-400">
            ERR: {error ?? terminalFailure}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
          {/* MAIN STAGE (8 cols on security screens, 12 cols on PORT/YCRV/MOST) */}
          <div
            className={
              isSplit
                ? 'grid items-start gap-3.5 xl:col-span-12 xl:grid-cols-2'
                : `space-y-3.5 ${isMarketWideFn ? 'xl:col-span-12' : 'xl:col-span-8'}`
            }
          >
            <div className="min-w-0 space-y-3.5">
            {/* Active Security Header Bar (shown on security-level functions GP, DES, FA, RV, CN) */}
            {!isMarketWideFn && (
              <div className={`rounded-xl border p-4 ${panelBg}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xl font-black tracking-tight text-amber-500">
                        {terminal?.symbol ?? activeSymbol}
                      </span>
                      <span className="text-sm font-semibold">{quote?.name ?? (terminalFailure ? '' : 'Carregando...')}</span>
                      {portfolioOverlayEnabled && overlay?.in_portfolio && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-400">
                          <Briefcase className="h-3 w-3" />
                          CARTEIRA ({formatPct(overlay.weight_pct)})
                        </span>
                      )}
                      {terminal?.data_origin && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                            terminal.data_origin === 'live'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                              : terminal.data_origin === 'unavailable'
                                ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
                                : 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                          }`}
                        >
                          {terminal.data_origin === 'live'
                            ? `LIVE · ${priceSource(terminal.history.points.length ? terminal.history.provider : terminal.quote.provider)}`
                            : terminal.data_origin === 'unavailable'
                              ? 'NÃO ENCONTRADO'
                              : terminal.data_origin === 'synthetic'
                                ? 'SÉRIE SIMULADA'
                                : 'REFERÊNCIA'}
                        </span>
                      )}
                      {techSum && SIGNAL_BADGE[techSum.signal] && (
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${
                            SIGNAL_BADGE[techSum.signal].style
                          }`}
                        >
                          TÉCNICO: {SIGNAL_BADGE[techSum.signal].label}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-baseline gap-3 font-mono tabular-nums">
                      <span className="text-3xl font-black">
                        {quote?.price != null ? formatNative(quote.price, currency) : '—'}
                      </span>
                      {quote?.change_pct != null && (
                        <span
                          className={`rounded px-2 py-0.5 text-sm font-bold ${
                            quote.change_pct >= 0
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-rose-500/15 text-rose-400'
                          }`}
                        >
                          {formatPct(quote.change_pct, true)}
                        </span>
                      )}
                      {techSum?.pivot != null && (
                        <span className="text-[11px] text-slate-400">
                          S1 <strong className="text-emerald-400">{techSum.support1}</strong> · PIVOT{' '}
                          <strong className="text-amber-400">{techSum.pivot}</strong> · R1{' '}
                          <strong className="text-rose-400">{techSum.resistance1}</strong>
                        </span>
                      )}
                      {techSum?.atr_pct != null && (
                        <span className="text-[11px] text-slate-500">
                          ATR(14): {techSum.atr_pct}%
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Direct 2-way Portfolio Actions — strictly gated by portfolioOverlayEnabled to keep Impartial Mode unbiased */}
                  {portfolioOverlayEnabled && (
                    <div className="flex flex-wrap items-center gap-2">
                      {overlay?.in_portfolio && overlay.asset_id ? (
                        <>
                          <button
                            onClick={() =>
                              onOpenTransaction({
                                asset_id: overlay.asset_id!,
                                tx_type: 'buy',
                                quantity: overlay.asset_class === 'cripto' ? 0.001 : 10,
                                unit_price: quote?.price ?? overlay.avg_price_native ?? 1,
                                notes: `Ordem via Terminal (${terminal?.symbol})`,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-mono text-xs font-bold text-slate-950 transition hover:bg-emerald-400 cursor-pointer"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            OPERAR (C/V)
                          </button>

                          {!editingFairPrice ? (
                            <button
                              onClick={() => {
                                setFairPriceDraft(overlay.fair_price ? String(overlay.fair_price) : '');
                                setEditingFairPrice(true);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition cursor-pointer ${
                                terminalDark
                                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                                  : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              }`}
                            >
                              <Target className="h-3.5 w-3.5" />
                              {overlay.fair_price
                                ? `TETO: ${formatNative(overlay.fair_price, currency)}`
                                : 'DEFINIR TETO'}
                            </button>
                          ) : (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min={0.01}
                                value={fairPriceDraft}
                                onChange={(e) => setFairPriceDraft(e.target.value)}
                                placeholder="Preço-teto"
                                className={`w-24 rounded-lg border px-2 py-1 font-mono text-xs ${
                                  terminalDark
                                    ? 'border-amber-500 bg-[#06090f] text-white'
                                    : 'border-amber-400 bg-white text-slate-900'
                                }`}
                              />
                              <button
                                onClick={handleSaveFairPrice}
                                className="rounded-lg bg-amber-500 px-2.5 py-1 font-mono text-xs font-bold text-slate-950 cursor-pointer"
                              >
                                OK
                              </button>
                              <button
                                onClick={() => setEditingFairPrice(false)}
                                aria-label="Cancelar edição de preço-teto"
                                className="rounded-lg p-1 text-slate-400 hover:text-amber-500 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <button
                          onClick={handleAddActiveToPortfolio}
                          disabled={addingAsset || !terminal || terminal.found === false}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 font-mono text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                        >
                          <PlusCircle className="h-3.5 w-3.5" />
                          {addingAsset ? 'ADICIONANDO...' : '+ ADICIONAR À CARTEIRA'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* F1: GP — GRAPH PRICE & TECHNICAL STUDIO */}
            {activeFn === 'GP' && (
              <>
                <div className={`rounded-xl border p-3 ${panelBg}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <div className="flex flex-wrap items-center gap-1">
                      {TIMEFRAMES.map((tf, idx) => (
                        <button
                          key={tf.label}
                          onClick={() => setTfIndex(idx)}
                          className={`rounded px-2 py-1 font-bold transition cursor-pointer ${
                            tfIndex === idx
                              ? 'bg-amber-500 text-slate-950'
                              : terminalDark
                                ? 'bg-[#121a2b] text-slate-400 hover:text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {tf.label}
                        </button>
                      ))}
                      <span className="mx-1 text-slate-600">|</span>
                      {(
                        [
                          { key: 'candles', label: 'CANDLES' },
                          { key: 'area', label: 'ÁREA' },
                          { key: 'line', label: 'LINHA' },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.key}
                          onClick={() => {
                            setCompareSymbols([]);
                            setChartStyle(st.key);
                          }}
                          className={`rounded px-2 py-1 font-bold transition cursor-pointer ${
                            compareSymbols.length === 0 && chartStyle === st.key
                              ? 'bg-sky-500 text-slate-950'
                              : terminalDark
                                ? 'bg-[#121a2b] text-slate-400 hover:text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { key: 'volume', label: 'VOL', portfolioOnly: false },
                          { key: 'sma20', label: 'SMA20', portfolioOnly: false },
                          { key: 'sma50', label: 'SMA50', portfolioOnly: false },
                          { key: 'ema200', label: 'EMA200', portfolioOnly: false },
                          { key: 'vwap', label: 'VWAP', portfolioOnly: false },
                          { key: 'bollinger', label: 'BB', portfolioOnly: false },
                          { key: 'grahamLine', label: 'GRAHAM', portfolioOnly: false },
                          { key: 'portfolioLines', label: 'PM/TETO', portfolioOnly: true },
                          { key: 'tradeMarkers', label: 'TRADES', portfolioOnly: true },
                        ] as const
                      ).map((ov) => (
                        <button
                          key={ov.key}
                          onClick={() => {
                            const nextVal = !overlays[ov.key];
                            setOverlays((prev) => ({ ...prev, [ov.key]: nextVal }));
                            if (ov.portfolioOnly && nextVal && !portfolioOverlayEnabled) {
                              setPortfolioOverlayEnabled(true);
                            }
                          }}
                          className={`rounded px-2 py-1 font-bold transition cursor-pointer ${
                            overlays[ov.key]
                              ? 'bg-emerald-500/20 text-emerald-500 ring-1 ring-emerald-500/40'
                              : idleBtn
                          }`}
                        >
                          {ov.label}
                        </button>
                      ))}

                      <span className="mx-1 text-slate-600">|</span>

                      {(['none', 'rsi', 'macd'] as const).map((sp) => (
                        <button
                          key={sp}
                          onClick={() => setSubPane(sp)}
                          className={`rounded px-2 py-1 font-bold uppercase transition cursor-pointer ${
                            subPane === sp
                              ? 'bg-violet-500/25 text-violet-300 ring-1 ring-violet-500/40'
                              : terminalDark
                                ? 'bg-[#121a2b] text-slate-500 hover:text-slate-300'
                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                        >
                          {sp === 'none' ? 'OFF' : sp}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* COMP Bar */}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="inline-flex items-center gap-1 font-bold text-amber-500">
                      <GitCompare className="h-3 w-3" />
                      COMP:
                    </span>
                    {[
                      ...BENCHMARKS,
                      ...compareSymbols
                        .filter((sym) => !BENCHMARKS.some((b) => b.sym === sym))
                        .map((sym) => ({ sym, label: shortSymbol(sym) })),
                    ].map((b) => {
                      const active = compareSymbols.includes(b.sym);
                      return (
                        <button
                          key={b.sym}
                          onClick={() => handleToggleCompare(b.sym)}
                          className={`rounded px-2 py-0.5 font-bold transition cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950'
                              : terminalDark
                                ? 'bg-[#121a2b] text-slate-400 hover:text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}
                          {b.label}
                        </button>
                      );
                    })}
                    {compareSymbols.length > 0 && (
                      <button
                        onClick={() => setCompareSymbols([])}
                        className="rounded bg-rose-500/20 px-2 py-0.5 font-bold text-rose-400 cursor-pointer"
                      >
                        LIMPAR
                      </button>
                    )}
                  </div>
                </div>

                <div className={`relative overflow-hidden rounded-xl border ${panelBg}`} aria-busy={terminalStale}>
                  {terminalStale && (
                    <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/70 font-mono text-xs font-bold text-amber-300">
                      {terminalFailure ? `SEM RESPOSTA PARA ${activeSymbol}` : `CARREGANDO ${activeSymbol}...`}
                    </div>
                  )}
                  {lastTerminal ? (
                    lastTerminal.found === false && compareSymbols.length === 0 ? (
                      <div className="flex h-[340px] flex-col items-center justify-center gap-2 p-6 text-center font-mono">
                        <div className="text-sm font-bold text-rose-500">
                          SÍMBOLO NÃO ENCONTRADO // {lastTerminal.symbol}
                        </div>
                        <p className="max-w-md text-xs text-slate-500">
                          Sem cotação ou histórico disponível para {lastTerminal.symbol} no modo atual.
                          Verifique o ticker (ex.: ITUB4.SA, EMBJ3.SA, WEGE3.SA, AAPL, BTC-USD) ou conecte o OpenBB.
                        </p>
                      </div>
                    ) : (
                      <TerminalChart
                        symbol={lastTerminal.symbol}
                        currency={lastTerminal.quote.currency || 'BRL'}
                        history={lastTerminal.history.points}
                        technicals={lastTerminal.technicals}
                        portfolioOverlay={lastTerminal.portfolio_overlay}
                        grahamFairPrice={overlays.grahamLine ? lastTerminal.graham_fair_price : null} // arrives after the chart
                        chartStyle={chartStyle}
                        subPane={subPane}
                        overlays={overlays}
                        compareData={compareSymbols.length > 0 ? compare : null}
                        terminalDark={terminalDark}
                      />
                    )
                  ) : (
                    <div className="flex h-[420px] items-center justify-center font-mono text-xs text-slate-500">
                      {terminalFailure ? `SEM RESPOSTA PARA ${activeSymbol}` : 'CARREGANDO SÉRIE HISTÓRICA...'}
                    </div>
                  )}
                </div>

                {/* Quick Technical & Valuation Summary Strip */}
                {lastTerminal && (
                  <div className={`grid grid-cols-2 gap-2 rounded-xl border p-3.5 font-mono text-xs sm:grid-cols-6 ${panelBg}`}>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">TENDÊNCIA</div>
                      <div className="mt-0.5 font-bold text-amber-400">{techSum?.trend ?? '—'}</div>
                    </div>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">DIST. SMA50</div>
                      <div className="mt-0.5 font-bold">
                        {techSum?.distance_sma50_pct != null ? formatPct(techSum.distance_sma50_pct, true) : '—'}
                      </div>
                    </div>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">P/L · P/VP</div>
                      <div className="mt-0.5 font-bold">
                        {fundamentals?.pe_ratio?.toFixed(1) ?? '—'}x ·{' '}
                        {fundamentals?.pb_ratio?.toFixed(2) ?? '—'}x
                      </div>
                    </div>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">ROE · DY</div>
                      <div className="mt-0.5 font-bold text-emerald-400">
                        {fundamentals?.roe_pct != null ? formatPct(fundamentals.roe_pct) : '—'} ·{' '}
                        {fundamentals?.dividend_yield_pct != null
                          ? formatPct(fundamentals.dividend_yield_pct)
                          : '—'}
                      </div>
                    </div>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">GRAHAM</div>
                      <div className="mt-0.5 font-bold text-sky-400">
                        {terminal?.graham_fair_price != null
                          ? formatNative(terminal.graham_fair_price, currency)
                          : '—'}
                      </div>
                    </div>
                    <div className={`rounded-lg p-2 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">BAZIN</div>
                      <div className="mt-0.5 font-bold text-emerald-400">
                        {terminal?.bazin_fair_price != null
                          ? formatNative(terminal.bazin_fair_price, currency)
                          : '—'}
                      </div>
                    </div>
                    <div className="col-span-full min-h-4 text-[10px] text-slate-500">
                      {moduleErrors.details
                        ? `Indicadores: ${moduleErrors.details}`
                        : !fundamentals
                          ? !terminalFailure && 'Carregando indicadores...'
                          : (fundamentals.pe_ratio != null || fundamentals.pb_ratio != null) &&
                            `Indicadores: ${fundamentals.provider}, ao preço de ${quote?.price != null ? formatNative(quote.price, currency) : '—'}`}
                    </div>
                  </div>
                )}
              </>
            )}

            {blocked && <TerminalUnavailable fn={activeFn} symbol={activeSymbol} reason={blocked} dark={terminalDark} />}

            {/* F2: DES // Security Description + ANR + DVD */}
            {activeFn === 'DES' && (
              <TerminalDesView
                data={description}
                currentPrice={quote?.price ?? null}
                dark={terminalDark}
                error={moduleErrors.description}
                onRetry={() => fetchDescription(activeSymbol, provider, apiUrl)}
              />
            )}

            {/* F3: FA // Financial Statements */}
            {activeFn === 'FA' && !blocked && (
              <TerminalFaView
                data={financials}
                dark={terminalDark}
                error={moduleErrors.financials}
                onRetry={() => fetchFinancials(activeSymbol, provider, apiUrl)}
              />
            )}

            {/* F4: RV // Relative Valuation Peers */}
            {activeFn === 'RV' && !blocked && (
              <TerminalRvView
                data={peers}
                dark={terminalDark}
                error={moduleErrors.peers}
                onRetry={() => fetchPeers(activeSymbol, provider, apiUrl)}
                onSelectSymbol={(sym) => {
                  setCompareSymbols([]);
                  setActiveSymbol(sym);
                  setActiveFn('GP');
                }}
                onComparePeers={(peerSyms) => {
                  const [base, ...rest] = peerSyms;
                  if (base) {
                    setActiveSymbol(base);
                    setCompareSymbols(rest.slice(0, 3));
                    setActiveFn('GP');
                  }
                }}
              />
            )}

            {/* F5: YCRV // Sovereign Yield Curves + Macro */}
            {activeFn === 'YCRV' && (
              <TerminalYcrvView
                data={yieldCurve}
                dark={terminalDark}
                error={moduleErrors.yieldCurve}
                onRetry={() => fetchYieldCurve(apiUrl)}
              />
            )}

            {/* F6: MOST // Market Movers & Sector Heatmap */}
            {activeFn === 'MOST' && (
              <TerminalMostView
                data={movers}
                dark={terminalDark}
                error={moduleErrors.movers}
                onRetry={() => fetchMovers(provider, apiUrl)}
                onSelectSymbol={(sym) => {
                  setCompareSymbols([]);
                  setActiveSymbol(sym);
                  setActiveFn('GP');
                }}
              />
            )}

            {/* F7: PORT // Integrated Portfolio Monitor */}
            {activeFn === 'PORT' && (
              <TerminalPortView
                summary={summary}
                dark={terminalDark}
                onOpenChart={(sym) => {
                  setCompareSymbols([]);
                  setActiveSymbol(sym);
                  setActiveFn('GP');
                }}
                onOpenTransaction={onOpenTransaction}
              />
            )}

            {/* F8: CN // Company News & Thesis */}
            {activeFn === 'CN' && (
              <div className={`rounded-xl border p-4 ${panelBg}`}>
                <div className="mb-3 border-b border-inherit pb-2 font-mono text-xs font-bold tracking-wider text-amber-500">
                  CN // NOTÍCIAS DA EMPRESA &amp; TESE — {terminal?.symbol ?? activeSymbol}
                </div>
                {portfolioOverlayEnabled && overlay?.thesis_notes && (
                  <div
                    className={`mb-4 rounded-lg border p-3 text-xs ${
                      terminalDark
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : 'border-amber-200 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <span className="font-mono text-[10px] font-bold uppercase text-amber-500">
                      Sua Tese na Carteira:{' '}
                    </span>
                    {overlay.thesis_notes}
                  </div>
                )}
                {activeSymbol.endsWith('.SA') && <TerminalOfficialDocuments symbol={activeSymbol} dark={terminalDark} />}
                {activeSymbol.endsWith('.SA') && (
                  <h3 className="mb-2 font-mono text-[11px] font-bold text-slate-400">NOTÍCIAS (YAHOO)</h3>
                )}
                {terminal?.news && terminal.news.items.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {terminal.news.items.map((item, idx) => {
                      const safeUrl = safeExternalHref(item.url);
                      return (
                        <a
                          key={idx}
                          href={safeUrl ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`block rounded-lg p-3.5 transition ${subtleBg} hover:ring-1 hover:ring-amber-500/50`}
                        >
                          <div className="flex items-start justify-between gap-2 text-xs font-semibold">
                            <span>{item.title}</span>
                            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                          </div>
                          <div className="mt-1.5 font-mono text-[10px] text-slate-500">
                            {item.source}
                          </div>
                        </a>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-12 text-center font-mono text-xs text-slate-500">
                    {terminal?.news
                      ? `Nenhuma notícia encontrada para ${activeSymbol} no modo atual.`
                      : (moduleErrors.details ?? terminalFailure ?? 'Carregando notícias...')}
                  </div>
                )}
              </div>
            )}

            {/* F9: ERN // Earnings Surprises & Revisions */}
            {activeFn === 'ERN' && !blocked && (
              <TerminalErnView
                data={earnings}
                dark={terminalDark}
                error={moduleErrors.earnings}
                onRetry={() => fetchEarnings(activeSymbol, provider, apiUrl)}
              />
            )}

            {/* F10: OWN // Institutional 13F, Insiders, Short Interest & Segments */}
            {activeFn === 'OWN' && !blocked && (
              <TerminalOwnView
                data={ownership}
                dark={terminalDark}
                error={moduleErrors.ownership}
                onRetry={() => fetchOwnership(activeSymbol, provider, apiUrl)}
              />
            )}

            {/* F11: OMON // Options Monitor, IV30/HV30 & Volatility Smile */}
            {activeFn === 'OMON' && !blocked && (
              <TerminalOmonView
                data={optionsData}
                dark={terminalDark}
                error={moduleErrors.options}
                onRetry={() => fetchOptions(activeSymbol, undefined, apiUrl)}
                onSelectExpiration={(exp) => fetchOptions(activeSymbol, exp, apiUrl)}
              />
            )}

            </div>

            {/* Split View Secondary Analytical Panel */}
            {isSplit && (
              <div className={`min-w-0 rounded-xl border p-3 ${panelBg}`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-inherit pb-2">
                  <span className="font-mono text-[11px] font-bold text-amber-500">
                    SPLIT // PAINEL ANALÍTICO PARALELO ({activeSymbol})
                  </span>
                  <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                    {SPLIT_FNS.map((m) => (
                      <button
                        key={m}
                        onClick={() => setSplitSecondaryFn(m)}
                        className={`rounded px-2 py-0.5 font-bold cursor-pointer ${
                          splitSecondaryFn === m ? 'bg-amber-500 text-slate-950' : idleBtn
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                {splitBlocked && (
                  <TerminalUnavailable fn={splitSecondaryFn} symbol={activeSymbol} reason={splitBlocked} dark={terminalDark} />
                )}
                {splitSecondaryFn === 'FA' && !splitBlocked && (
                  <TerminalFaView data={financials} dark={terminalDark} error={moduleErrors.financials} onRetry={() => fetchFinancials(activeSymbol, provider, apiUrl)} />
                )}
                {splitSecondaryFn === 'RV' && !splitBlocked && (
                  <TerminalRvView
                    data={peers}
                    dark={terminalDark}
                    error={moduleErrors.peers}
                    onRetry={() => fetchPeers(activeSymbol, provider, apiUrl)}
                    onSelectSymbol={(sym) => {
                      setCompareSymbols([]);
                      setActiveSymbol(sym);
                    }}
                    onComparePeers={(syms) => {
                      setActiveSymbol(syms[0]);
                      setCompareSymbols(syms.slice(1, 4));
                      setActiveFn('GP');
                    }}
                  />
                )}
                {splitSecondaryFn === 'DES' && (
                  <TerminalDesView
                    data={description}
                    currentPrice={quote?.price ?? null}
                    dark={terminalDark}
                    error={moduleErrors.description}
                    onRetry={() => fetchDescription(activeSymbol, provider, apiUrl)}
                  />
                )}
                {splitSecondaryFn === 'ERN' && !splitBlocked && (
                  <TerminalErnView data={earnings} dark={terminalDark} error={moduleErrors.earnings} onRetry={() => fetchEarnings(activeSymbol, provider, apiUrl)} />
                )}
                {splitSecondaryFn === 'OWN' && !splitBlocked && (
                  <TerminalOwnView data={ownership} dark={terminalDark} error={moduleErrors.ownership} onRetry={() => fetchOwnership(activeSymbol, provider, apiUrl)} />
                )}
                {splitSecondaryFn === 'OMON' && !splitBlocked && (
                  <TerminalOmonView
                    data={optionsData}
                    dark={terminalDark}
                    error={moduleErrors.options}
                    onRetry={() => fetchOptions(activeSymbol, undefined, apiUrl)}
                    onSelectExpiration={(exp) => fetchOptions(activeSymbol, exp, apiUrl)}
                  />
                )}
              </div>
            )}
          </div>

          {/* RIGHT SIDEBAR (4 cols on security-focused screens) */}
          {!isMarketWideFn && (
            <div className={isSplit ? 'grid gap-3.5 md:grid-cols-2 xl:col-span-12' : 'space-y-3.5 xl:col-span-4'}>
              {/* Active Portfolio Position Card — only visible when Portfolio Overlay is explicitly ON */}
              {portfolioOverlayEnabled && overlay?.in_portfolio && (
                <div className={`rounded-xl border p-4 ${panelBg}`}>
                  <div className="mb-3 flex items-center justify-between border-b border-inherit pb-2">
                    <span className="font-mono text-xs font-bold tracking-wider text-emerald-400">
                      POS // SUA POSIÇÃO EM {overlay.ticker}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      META {formatPct(overlay.target_weight_pct)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                    <div className={`rounded-lg p-2.5 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">VALOR (BRL)</div>
                      <div className="mt-0.5 text-sm font-bold">{formatBRL(overlay.current_value_brl)}</div>
                    </div>
                    <div className={`rounded-lg p-2.5 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">RESULTADO</div>
                      <div
                        className={`mt-0.5 text-sm font-bold ${
                          overlay.pnl_brl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatPct(overlay.pnl_pct, true)}
                      </div>
                    </div>
                    <div className={`rounded-lg p-2.5 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">PREÇO MÉDIO</div>
                      <div className="mt-0.5 font-bold">
                        {overlay.avg_price_native != null
                          ? formatNative(overlay.avg_price_native, currency)
                          : '—'}
                      </div>
                    </div>
                    <div className={`rounded-lg p-2.5 ${subtleBg}`}>
                      <div className="text-[10px] text-slate-500">QTD</div>
                      <div className="mt-0.5 font-bold">
                        {overlay.asset_class ? formatQty(overlay.quantity, overlay.asset_class) : overlay.quantity}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Independent Market Monitor vs. Portfolio Component Switcher */}
              <div className={`rounded-xl border p-4 ${panelBg}`}>
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-inherit pb-2">
                  <div className="flex flex-wrap gap-1 font-mono text-[11px]">
                    <button
                      onClick={() => setSidebarTab('market')}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold transition cursor-pointer ${
                        sidebarTab === 'market' ? 'bg-amber-500 text-slate-950' : idleBtn
                      }`}
                    >
                      <Globe className="h-3 w-3" />
                      MERCADO
                    </button>
                    <button
                      onClick={() => setSidebarTab('watchlist')}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold transition cursor-pointer ${
                        sidebarTab === 'watchlist' ? 'bg-sky-500 text-slate-950' : idleBtn
                      }`}
                    >
                      <Bookmark className="h-3 w-3" />
                      LISTA ({customWatchlist.length})
                    </button>
                    <button
                      onClick={() => setSidebarTab('portfolio')}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold transition cursor-pointer ${
                        sidebarTab === 'portfolio' ? 'bg-emerald-500 text-slate-950' : idleBtn
                      }`}
                    >
                      <Briefcase className="h-3 w-3" />
                      CARTEIRA ({portfolioWatchlist.length})
                    </button>
                  </div>
                  {sidebarTab === 'portfolio' && (
                    <button
                      onClick={() => setActiveFn('PORT')}
                      className="font-mono text-[10px] font-bold text-emerald-400 hover:underline cursor-pointer"
                    >
                      ABRIR PORT →
                    </button>
                  )}
                  {sidebarTab === 'watchlist' && (
                    <button
                      onClick={handleSaveToWatchlist}
                      className="font-mono text-[10px] font-bold text-sky-400 hover:underline cursor-pointer"
                    >
                      + SALVAR {activeSymbol.replace('.SA', '')}
                    </button>
                  )}
                </div>

                {sidebarTab === 'watchlist' ? (
                  <div className="space-y-2">
                    <button
                      onClick={handleSaveToWatchlist}
                      className="w-full rounded-lg border border-sky-500/40 bg-sky-500/10 py-1.5 font-mono text-[11px] font-bold text-sky-400 hover:bg-sky-500/20 cursor-pointer"
                    >
                      + ADICIONAR {activeSymbol} À MINHA WATCHLIST
                    </button>
                    {customWatchlist.length === 0 ? (
                      <div className="py-6 text-center font-mono text-[11px] text-slate-500">
                        Sua watchlist persistida está vazia. Salve qualquer ativo analisado no Terminal.
                      </div>
                    ) : (
                      <div className="space-y-1 font-mono text-[11px]">
                        {customWatchlist.map((w) => {
                          const isCurrent = activeSymbol.toUpperCase() === w.symbol.toUpperCase();
                          return (
                            <div
                              key={w.id}
                              className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 ${
                                isCurrent ? 'bg-amber-500 text-slate-950 font-bold' : subtleBg
                              }`}
                            >
                              <button
                                onClick={() => {
                                  setCompareSymbols([]);
                                  setActiveSymbol(w.symbol);
                                }}
                                className="flex-1 text-left cursor-pointer"
                              >
                                <div className="font-bold">{w.symbol}</div>
                                <div className={`truncate text-[10px] ${isCurrent ? 'text-slate-800' : 'text-slate-500'}`}>
                                  {w.label}
                                </div>
                              </button>
                              <button
                                onClick={() => handleRemoveWatchlist(w.id)}
                                title="Remover da watchlist"
                                className={`rounded p-1 cursor-pointer ${
                                  isCurrent ? 'text-slate-900 hover:bg-amber-400' : 'text-slate-500 hover:text-rose-400'
                                }`}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : sidebarTab === 'market' ? (
                  <>
                    <div className="mb-2.5 flex gap-1 font-mono text-[10px]">
                      {(['B3', 'FIIs', 'EUA', 'MACRO'] as const).map((grp) => (
                        <button
                          key={grp}
                          onClick={() => setMarketGroup(grp)}
                          className={`rounded px-2 py-0.5 font-bold transition cursor-pointer ${
                            marketGroup === grp ? 'bg-sky-500 text-slate-950' : idleBtn
                          }`}
                        >
                          {grp}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                      {MARKET_MONITOR_LIST.filter((m) => m.group === marketGroup).map((item) => {
                        const active = activeSymbol.toUpperCase() === item.symbol.toUpperCase();
                        return (
                          <button
                            key={item.symbol}
                            onClick={() => {
                              setCompareSymbols([]);
                              setActiveSymbol(item.symbol);
                            }}
                            className={`rounded-lg p-2 text-left transition cursor-pointer ${
                              active
                                ? 'bg-amber-500 font-bold text-slate-950'
                                : `${subtleBg} hover:ring-1 hover:ring-amber-500/40`
                            }`}
                          >
                            <div className="font-bold">{item.label}</div>
                            <div className={`truncate text-[10px] ${active ? 'text-slate-800' : 'text-slate-500'}`}>
                              {item.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="text-[10px] text-slate-500">
                          <th className="pb-1.5 text-left">TICKER</th>
                          <th className="pb-1.5 text-right">PREÇO</th>
                          <th className="pb-1.5 text-right">PESO</th>
                          <th className="pb-1.5 text-right">LUCRO %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/40">
                        {portfolioWatchlist.map((h) => {
                          const isCurrent =
                            activeSymbol.toUpperCase() === h.yahooSym.toUpperCase() ||
                            activeSymbol.toUpperCase() === h.ticker.toUpperCase();
                          return (
                            <tr
                              key={h.asset_id}
                              onClick={() => {
                                setCompareSymbols([]);
                                setActiveSymbol(h.yahooSym);
                              }}
                              className={`transition cursor-pointer ${
                                isCurrent
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : terminalDark
                                    ? 'hover:bg-[#131c2e]'
                                    : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2 font-bold">
                                <span className={isCurrent ? 'text-amber-400' : ''}>{h.ticker}</span>
                              </td>
                              <td className="py-2 text-right">
                                {formatNative(h.current_price_native, h.currency)}
                              </td>
                              <td className="py-2 text-right text-slate-400">
                                {formatPct(h.current_weight_pct)}
                              </td>
                              <td
                                className={`py-2 text-right font-bold ${
                                  h.pnl_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {formatPct(h.pnl_pct, true)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* OpenBB Connection & JSON Inspector */}
              <div className={`rounded-xl border p-3.5 ${panelBg}`}>
                <button
                  onClick={() => setShowInspector((v) => !v)}
                  className="flex w-full items-center justify-between font-mono text-[11px] font-bold text-slate-400 hover:text-amber-400 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Code2 className="h-3.5 w-3.5 text-amber-500" />
                    CONFIG OPENBB &amp; JSON
                  </span>
                  <span>{showInspector ? '▲' : '▼'}</span>
                </button>
                {showInspector && (
                  <div className="mt-3 space-y-2 font-mono text-[11px]">
                    <input
                      type="text"
                      value={apiUrl}
                      onChange={(e) => setApiUrl(e.target.value)}
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${
                        terminalDark
                          ? 'border-[#253147] bg-[#06090f] text-amber-300'
                          : 'border-slate-300 bg-white text-slate-900'
                      }`}
                    />
                    <p className="text-[10px] text-slate-400">{status?.message}</p>
                    <pre className="max-h-40 overflow-auto rounded-lg bg-black/80 p-2 text-[10px] text-emerald-400">
                      {JSON.stringify(
                        {
                          fn: activeFn,
                          openbb_version: status?.api_version ?? 'v5',
                          mode: status?.mode,
                          providers_detected: status?.available_providers?.length ?? 0,
                          symbol: terminal?.symbol,
                          price_source: terminal?.history.provider,
                          signal: techSum?.signal,
                          candles: terminal?.history.points.length ?? 0,
                        },
                        null,
                        2
                      )}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* BLOOMBERG STATUS BAR FOOTER */}
      <footer
        className={`border-t px-4 py-1.5 font-mono text-[10px] ${
          terminalDark
            ? 'border-[#1a2335] bg-[#05080e] text-slate-500'
            : 'border-slate-200 bg-white text-slate-500'
        }`}
      >
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-amber-500">CARTEIRALAB TERMINAL</strong> · OPENBB{' '}
            <strong>{(status?.api_version ?? 'v5').toUpperCase()}</strong> MODE:{' '}
            <strong>{status?.mode?.toUpperCase() ?? '...'}</strong> · PROVIDER:{' '}
            <strong>{provider === 'auto' ? 'AUTOMÁTICO' : provider.toUpperCase()}</strong>
          </span>
          <span>ATALHOS: [ / ] COMANDO · [ 1–9, 0 ] FUNÇÕES (GP · DES · FA · RV · YCRV · MOST · PORT · CN · ERN · OWN)</span>
        </div>
      </footer>
    </div>
  );
}
