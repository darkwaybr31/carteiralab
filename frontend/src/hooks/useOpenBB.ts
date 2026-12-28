import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { cacheKey, readCache, writeCache } from '../utils/terminalCache';
import type {
  CompareResponse,
  EarningsAnalysis,
  FinancialStatements,
  MacroTapeResponse,
  MarketMovers,
  OpenBBFundamentals,
  OpenBBHistory,
  OpenBBNews,
  OpenBBProvider,
  OpenBBQuote,
  OpenBBStatus,
  OptionsMonitor,
  OwnershipAnalysis,
  PeerComparison,
  SecurityDescription,
  TerminalDetails,
  TerminalSnapshot,
  YieldCurveMacro,
} from '../types';

export interface UseOpenBBOptions {
  defaultProvider?: OpenBBProvider;
  apiUrl?: string;
  autoCheckStatus?: boolean;
}

export interface OpenBBScanResult {
  quote: OpenBBQuote;
  fundamentals: OpenBBFundamentals;
  history: OpenBBHistory;
  news: OpenBBNews;
}

type ModuleKey =
  | 'status'
  | 'quote'
  | 'fundamentals'
  | 'history'
  | 'news'
  | 'scan'
  | 'terminal'
  | 'details'
  | 'compare'
  | 'macroTape'
  | 'financials'
  | 'description'
  | 'peers'
  | 'yieldCurve'
  | 'movers'
  | 'earnings'
  | 'ownership'
  | 'options';

// The site of the Tesouro can take up to a minute to answer
const CURVE_RETRY_MS = 1500;
const CURVE_ATTEMPTS = 45;

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * Custom React hook to query OpenBB v5 market data through the FastAPI OpenBB v5 bridge.
 * Uses per-resource AbortControllers to eliminate stale race conditions across fast ticker switches.
 */
export function useOpenBB(options: UseOpenBBOptions = {}) {
  const { defaultProvider = 'nasdaq', apiUrl, autoCheckStatus = true } = options;

  const [status, setStatus] = useState<OpenBBStatus | null>(null);
  const [quote, setQuote] = useState<OpenBBQuote | null>(null);
  const [fundamentals, setFundamentals] = useState<OpenBBFundamentals | null>(null);
  const [history, setHistory] = useState<OpenBBHistory | null>(null);
  const [news, setNews] = useState<OpenBBNews | null>(null);
  const [chart, setChart] = useState<{ requested: string; data: TerminalSnapshot } | null>(null);
  const [details, setDetails] = useState<{ requested: string; data: TerminalDetails } | null>(null);
  const [requestedSymbol, setRequestedSymbol] = useState('');
  const curveRunRef = useRef(0);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [macroTape, setMacroTape] = useState<MacroTapeResponse | null>(null);
  const [financials, setFinancials] = useState<FinancialStatements | null>(null);
  const [description, setDescription] = useState<SecurityDescription | null>(null);
  const [peers, setPeers] = useState<PeerComparison | null>(null);
  const [yieldCurve, setYieldCurve] = useState<YieldCurveMacro | null>(null);
  const [movers, setMovers] = useState<MarketMovers | null>(null);
  const [earnings, setEarnings] = useState<EarningsAnalysis | null>(null);
  const [ownership, setOwnership] = useState<OwnershipAnalysis | null>(null);
  const [optionsData, setOptionsData] = useState<OptionsMonitor | null>(null);
  // One entry per request in flight: the first to finish must not hide that the others are still running
  const [pending, setPending] = useState<ReadonlySet<ModuleKey>>(new Set());
  const loading = pending.size > 0;
  const [error, setError] = useState<string | null>(null);
  const [moduleErrors, setModuleErrors] = useState<Partial<Record<ModuleKey, string | null>>>({});
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const controllersRef = useRef<Partial<Record<ModuleKey, AbortController>>>({});

  const startController = useCallback((key: ModuleKey): AbortController => {
    controllersRef.current[key]?.abort();
    const ctrl = new AbortController();
    controllersRef.current[key] = ctrl;
    return ctrl;
  }, []);

  const setBusy = useCallback((key: ModuleKey, busy: boolean) => {
    setPending((prev) => {
      if (prev.has(key) === busy) return prev;
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const clearModuleError = useCallback((key: ModuleKey) => {
    setModuleErrors((prev) => (prev[key] ? { ...prev, [key]: null } : prev));
  }, []);

  const setModuleError = useCallback((key: ModuleKey, msg: string) => {
    setModuleErrors((prev) => ({ ...prev, [key]: msg }));
  }, []);

  // Abort all in-flight requests on unmount
  useEffect(() => {
    const map = controllersRef.current;
    return () => {
      Object.values(map).forEach((c) => c?.abort());
    };
  }, []);

  const checkStatus = useCallback(
    async (overrideUrl?: string) => {
      const ctrl = startController('status');
      try {
        const res = await api.getOpenBBStatus(overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setStatus(res);
          clearModuleError('status');
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        const msg = err instanceof Error ? err.message : 'Erro ao verificar status do OpenBB.';
        setError(msg);
        setModuleError('status', msg);
        return null;
      }
    },
    [apiUrl, startController, clearModuleError, setModuleError]
  );

  useEffect(() => {
    if (autoCheckStatus) {
      checkStatus();
    }
  }, [autoCheckStatus, checkStatus]);

  const fetchQuote = useCallback(
    async (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const ctrl = startController('quote');
      const t0 = performance.now();
      setBusy('quote', true);
      setError(null);
      try {
        const res = await api.getOpenBBQuote(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setQuote(res);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setError(err instanceof Error ? err.message : 'Erro ao buscar cotação no OpenBB.');
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('quote', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy]
  );

  const fetchFundamentals = useCallback(
    async (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const ctrl = startController('fundamentals');
      const t0 = performance.now();
      setBusy('fundamentals', true);
      setError(null);
      try {
        const res = await api.getOpenBBFundamentals(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setFundamentals(res);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setError(err instanceof Error ? err.message : 'Erro ao buscar fundamentos no OpenBB.');
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('fundamentals', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy]
  );

  const fetchHistory = useCallback(
    async (
      symbol: string,
      days = 90,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ) => {
      const ctrl = startController('history');
      const t0 = performance.now();
      setBusy('history', true);
      setError(null);
      try {
        const res = await api.getOpenBBHistory(symbol, provider, days, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setHistory(res);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setError(err instanceof Error ? err.message : 'Erro ao buscar histórico no OpenBB.');
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('history', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy]
  );

  const fetchNews = useCallback(
    async (
      symbol: string,
      limit = 5,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ) => {
      const ctrl = startController('news');
      const t0 = performance.now();
      setBusy('news', true);
      setError(null);
      try {
        const res = await api.getOpenBBNews(symbol, provider, limit, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setNews(res);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setError(err instanceof Error ? err.message : 'Erro ao buscar notícias no OpenBB.');
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('news', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy]
  );

  const runFullScan = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      days = 90,
      overrideUrl?: string
    ): Promise<OpenBBScanResult | null> => {
      const clean = symbol.trim().toUpperCase();
      if (!clean) return null;

      const ctrl = startController('scan');
      const t0 = performance.now();
      setBusy('scan', true);
      setError(null);
      try {
        const url = overrideUrl ?? apiUrl;
        const [st, q, f, h, n] = await Promise.all([
          api.getOpenBBStatus(url, ctrl.signal),
          api.getOpenBBQuote(clean, provider, url, ctrl.signal),
          api.getOpenBBFundamentals(clean, provider, url, ctrl.signal),
          api.getOpenBBHistory(clean, provider, days, url, ctrl.signal),
          api.getOpenBBNews(clean, provider, 5, url, ctrl.signal),
        ]);
        if (!ctrl.signal.aborted) {
          setStatus(st);
          setQuote(q);
          setFundamentals(f);
          setHistory(h);
          setNews(n);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return { quote: q, fundamentals: f, history: h, news: n };
      } catch (err) {
        if (isAbortError(err)) return null;
        setError(err instanceof Error ? err.message : 'Erro ao executar consulta OpenBB.');
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('scan', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy]
  );

  /** Shows the last answer at once, asks again, and replaces it. Without an answer for ``id`` the screen says it is loading. */
  const load = useCallback(
    async <T extends object>(
      key: ModuleKey,
      id: string,
      request: (signal: AbortSignal) => Promise<T>,
      show: (value: T | null) => void,
      failure: string,
      keepOnScreen = false
    ): Promise<T | null> => {
      const ctrl = startController(key);
      const known = readCache<T>(id);
      clearModuleError(key);
      if (known || !keepOnScreen) show(known);
      setBusy(key, true);
      try {
        const res = await request(ctrl.signal);
        if (ctrl.signal.aborted) return null;
        const kept = writeCache(id, res);
        show(kept);
        return kept;
      } catch (err) {
        if (isAbortError(err) || ctrl.signal.aborted) return null;
        const msg = err instanceof Error ? err.message : failure;
        if (known) setError(`${msg} A tela mostra a última leitura.`);
        else setModuleError(key, msg);
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy(key, false);
      }
    },
    [startController, clearModuleError, setBusy, setModuleError]
  );

  /** The chart arrives first; indicators and news, asked for at the same time, come when they are ready. */
  const fetchTerminal = useCallback(
    async (
      symbol: string,
      days = 365,
      interval: '1d' | '1wk' = '1d',
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string,
      includePortfolio = false,
      portfolioVersion = 0
    ): Promise<void> => {
      const clean = symbol.trim().toUpperCase();
      if (!clean) return;
      const url = overrideUrl ?? apiUrl;
      const t0 = performance.now();
      setError(null);
      setRequestedSymbol(clean);
      const owner = includePortfolio ? portfolioVersion : null; // an edited portfolio makes the old answer wrong
      const [chartAnswer] = await Promise.all([
        load(
          'terminal',
          cacheKey('chart', clean, days, interval, provider, url, owner),
          (signal) => api.getTerminalSnapshot(clean, days, interval, provider, url, includePortfolio, signal),
          (value) => {
            if (!value) return;
            setChart({ requested: clean, data: value });
            setStatus(value.status);
          },
          'Erro ao carregar dados no Terminal.',
          true
        ),
        load(
          'details',
          cacheKey('details', clean, provider, url, includePortfolio),
          (signal) => api.getTerminalDetails(clean, provider, url, includePortfolio, signal),
          (value) => setDetails(value && { requested: clean, data: value }),
          'Erro ao carregar indicadores e notícias.'
        ),
      ]);
      if (chartAnswer) setLastLatencyMs(Math.round(performance.now() - t0));
    },
    [defaultProvider, apiUrl, load]
  );

  const terminal = useMemo<TerminalSnapshot | null>(() => {
    if (!chart) return null;
    if (details?.requested !== chart.requested) return chart.data;
    const { symbol: _symbol, ...rest } = details.data;
    return { ...chart.data, ...rest };
  }, [chart, details]);
  /** The snapshot on screen belongs to the previous asset. */
  const terminalStale = !!chart && !!requestedSymbol && chart.requested !== requestedSymbol;

  const fetchCompare = useCallback(
    async (symbols: string[], days = 365, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      if (symbols.length === 0) {
        startController('compare');
        setBusy('compare', false);
        clearModuleError('compare');
        setCompare(null);
        return null;
      }
      const url = overrideUrl ?? apiUrl;
      return load(
        'compare',
        cacheKey('compare', symbols, days, provider, url),
        (signal) => api.getTerminalCompare(symbols, days, provider, url, signal),
        setCompare,
        'Erro ao comparar ativos.',
        true
      );
    },
    [defaultProvider, apiUrl, load, startController, setBusy, clearModuleError]
  );

  const fetchMacroTape = useCallback(
    async (overrideUrl?: string): Promise<MacroTapeResponse | null> => {
      const url = overrideUrl ?? apiUrl;
      const ctrl = startController('macroTape');
      const id = cacheKey('macroTape', url);
      const known = readCache<MacroTapeResponse>(id);
      if (known) setMacroTape(known);
      try {
        const res = await api.getMacroTape(url, ctrl.signal);
        if (!ctrl.signal.aborted) setMacroTape(writeCache(id, res));
        return res;
      } catch {
        return null; // the tape is only a complement
      }
    },
    [apiUrl, startController]
  );

  const fetchFinancials = useCallback(
    (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<FinancialStatements>(
        'financials',
        cacheKey('financials', symbol, provider, url),
        (signal) => api.getOpenBBFinancials(symbol, provider, url, signal),
        setFinancials,
        'Erro ao carregar balanços (FA).'
      );
    },
    [defaultProvider, apiUrl, load]
  );

  const fetchDescription = useCallback(
    (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<SecurityDescription>(
        'description',
        cacheKey('description', symbol, provider, url),
        (signal) => api.getOpenBBDescription(symbol, provider, url, signal),
        setDescription,
        'Erro ao carregar perfil (DES).'
      );
    },
    [defaultProvider, apiUrl, load]
  );

  const fetchPeers = useCallback(
    (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<PeerComparison>(
        'peers',
        cacheKey('peers', symbol, provider, url),
        (signal) => api.getOpenBBPeers(symbol, provider, url, signal),
        setPeers,
        'Erro ao carregar pares setoriais (RV).'
      );
    },
    [defaultProvider, apiUrl, load]
  );

  const fetchEarnings = useCallback(
    (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<EarningsAnalysis>(
        'earnings',
        cacheKey('earnings', symbol, provider, url),
        (signal) => api.getOpenBBEarnings(symbol, provider, url, signal),
        setEarnings,
        'Erro ao carregar resultados (ERN).'
      );
    },
    [defaultProvider, apiUrl, load]
  );

  const fetchOwnership = useCallback(
    (symbol: string, provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<OwnershipAnalysis>(
        'ownership',
        cacheKey('ownership', symbol, provider, url),
        (signal) => api.getOpenBBOwnership(symbol, provider, url, signal),
        setOwnership,
        'Erro ao carregar institucionais/insiders (OWN).'
      );
    },
    [defaultProvider, apiUrl, load]
  );

  /** The server answers with what it has; asks again while a slow source is still being read. */
  const fetchYieldCurve = useCallback(
    async (overrideUrl?: string): Promise<void> => {
      const url = overrideUrl ?? apiUrl;
      const run = ++curveRunRef.current;
      for (let attempt = 0; attempt < CURVE_ATTEMPTS && run === curveRunRef.current; attempt++) {
        const res = await load(
          'yieldCurve',
          cacheKey('yieldCurve', url),
          (signal) => api.getOpenBBYieldCurve(url, signal),
          setYieldCurve,
          'Erro ao carregar curva de juros (YCRV).',
          true
        );
        if (!res || res.pending.length === 0) return;
        await new Promise((resolve) => window.setTimeout(resolve, CURVE_RETRY_MS));
      }
    },
    [apiUrl, load]
  );
  useEffect(
    () => () => {
      curveRunRef.current += 1;
    },
    []
  );

  const fetchMovers = useCallback(
    (provider: OpenBBProvider = defaultProvider, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<MarketMovers>(
        'movers',
        cacheKey('movers', provider, url),
        (signal) => api.getOpenBBMovers(provider, url, signal),
        setMovers,
        'Erro ao carregar movers/heatmap (MOST).',
        true
      );
    },
    [defaultProvider, apiUrl, load]
  );

  const fetchOptions = useCallback(
    (symbol: string, expiration?: string, overrideUrl?: string) => {
      const url = overrideUrl ?? apiUrl;
      return load<OptionsMonitor>(
        'options',
        cacheKey('options', symbol, expiration, url),
        (signal) => api.getOpenBBOptions(symbol, expiration, 'cboe', url, signal),
        setOptionsData,
        'Erro ao carregar cadeia de opções (OMON).',
        !!expiration // another expiration of the same asset
      );
    },
    [apiUrl, load]
  );

  const reset = useCallback(() => {
    Object.values(controllersRef.current).forEach((c) => c?.abort());
    setQuote(null);
    setFundamentals(null);
    setHistory(null);
    setNews(null);
    setChart(null);
    setDetails(null);
    setCompare(null);
    setFinancials(null);
    setDescription(null);
    setPeers(null);
    setEarnings(null);
    setOwnership(null);
    setOptionsData(null);
    setError(null);
    setModuleErrors({});
    setLastLatencyMs(null);
  }, []);

  return {
    status,
    quote,
    fundamentals,
    history,
    news,
    terminal,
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
    pending,
    error,
    moduleErrors,
    lastLatencyMs,
    checkStatus,
    fetchQuote,
    fetchFundamentals,
    fetchHistory,
    fetchNews,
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
    runFullScan,
    reset,
  };
}
