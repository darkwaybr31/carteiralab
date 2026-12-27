import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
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
  const [terminal, setTerminal] = useState<TerminalSnapshot | null>(null);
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

  const fetchTerminal = useCallback(
    async (
      symbol: string,
      days = 365,
      interval: '1d' | '1wk' = '1d',
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string,
      includePortfolio = false
    ): Promise<TerminalSnapshot | null> => {
      const clean = symbol.trim().toUpperCase();
      if (!clean) return null;
      const ctrl = startController('terminal');
      const t0 = performance.now();
      setBusy('terminal', true);
      setError(null);
      clearModuleError('terminal');
      try {
        const res = await api.getTerminalSnapshot(
          clean,
          days,
          interval,
          provider,
          overrideUrl ?? apiUrl,
          includePortfolio,
          ctrl.signal
        );
        if (!ctrl.signal.aborted) {
          setTerminal(res);
          setStatus(res.status);
          setQuote(res.quote);
          setFundamentals(res.fundamentals);
          setHistory(res.history);
          setNews(res.news);
          setLastLatencyMs(Math.round(performance.now() - t0));
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        const msg = err instanceof Error ? err.message : 'Erro ao carregar dados no Terminal.';
        setError(msg);
        setModuleError('terminal', msg);
        return null;
      } finally {
        if (!ctrl.signal.aborted) setBusy('terminal', false);
      }
    },
    [defaultProvider, apiUrl, startController, setBusy, clearModuleError, setModuleError]
  );

  const fetchCompare = useCallback(
    async (
      symbols: string[],
      days = 365,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<CompareResponse | null> => {
      const ctrl = startController('compare');
      clearModuleError('compare');
      if (symbols.length === 0) {
        setCompare(null);
        return null;
      }
      try {
        const res = await api.getTerminalCompare(symbols, days, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setCompare(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        const msg = err instanceof Error ? err.message : 'Erro ao comparar ativos.';
        setError(msg);
        setModuleError('compare', msg);
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchMacroTape = useCallback(
    async (overrideUrl?: string): Promise<MacroTapeResponse | null> => {
      const ctrl = startController('macroTape');
      try {
        const res = await api.getMacroTape(overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setMacroTape(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        return null;
      }
    },
    [apiUrl, startController]
  );

  const fetchFinancials = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<FinancialStatements | null> => {
      const ctrl = startController('financials');
      clearModuleError('financials');
      setFinancials(null);
      try {
        const res = await api.getOpenBBFinancials(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setFinancials(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('financials', err instanceof Error ? err.message : 'Erro ao carregar balanços (FA).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchDescription = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<SecurityDescription | null> => {
      const ctrl = startController('description');
      clearModuleError('description');
      setDescription(null);
      try {
        const res = await api.getOpenBBDescription(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setDescription(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('description', err instanceof Error ? err.message : 'Erro ao carregar perfil (DES).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchPeers = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<PeerComparison | null> => {
      const ctrl = startController('peers');
      clearModuleError('peers');
      setPeers(null);
      try {
        const res = await api.getOpenBBPeers(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setPeers(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('peers', err instanceof Error ? err.message : 'Erro ao carregar pares setoriais (RV).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchYieldCurve = useCallback(
    async (overrideUrl?: string): Promise<YieldCurveMacro | null> => {
      const ctrl = startController('yieldCurve');
      clearModuleError('yieldCurve');
      try {
        const res = await api.getOpenBBYieldCurve(overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setYieldCurve(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('yieldCurve', err instanceof Error ? err.message : 'Erro ao carregar curva de juros (YCRV).');
        return null;
      }
    },
    [apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchMovers = useCallback(
    async (
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<MarketMovers | null> => {
      const ctrl = startController('movers');
      clearModuleError('movers');
      try {
        const res = await api.getOpenBBMovers(provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setMovers(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('movers', err instanceof Error ? err.message : 'Erro ao carregar movers/heatmap (MOST).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchEarnings = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<EarningsAnalysis | null> => {
      const ctrl = startController('earnings');
      clearModuleError('earnings');
      setEarnings(null);
      try {
        const res = await api.getOpenBBEarnings(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setEarnings(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('earnings', err instanceof Error ? err.message : 'Erro ao carregar resultados/LPA (ERN).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchOwnership = useCallback(
    async (
      symbol: string,
      provider: OpenBBProvider = defaultProvider,
      overrideUrl?: string
    ): Promise<OwnershipAnalysis | null> => {
      const ctrl = startController('ownership');
      clearModuleError('ownership');
      setOwnership(null);
      try {
        const res = await api.getOpenBBOwnership(symbol, provider, overrideUrl ?? apiUrl, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setOwnership(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('ownership', err instanceof Error ? err.message : 'Erro ao carregar institucionais/insiders (OWN).');
        return null;
      }
    },
    [defaultProvider, apiUrl, startController, clearModuleError, setModuleError]
  );

  const fetchOptions = useCallback(
    async (
      symbol: string,
      expiration?: string,
      overrideUrl?: string
    ): Promise<OptionsMonitor | null> => {
      const ctrl = startController('options');
      clearModuleError('options');
      setOptionsData(null);
      try {
        const res = await api.getOpenBBOptions(
          symbol,
          expiration,
          'cboe',
          overrideUrl ?? apiUrl,
          ctrl.signal
        );
        if (!ctrl.signal.aborted) {
          setOptionsData(res);
        }
        return res;
      } catch (err) {
        if (isAbortError(err)) return null;
        setModuleError('options', err instanceof Error ? err.message : 'Erro ao carregar cadeia de opções (OMON).');
        return null;
      }
    },
    [apiUrl, startController, clearModuleError, setModuleError]
  );

  const reset = useCallback(() => {
    Object.values(controllersRef.current).forEach((c) => c?.abort());
    setQuote(null);
    setFundamentals(null);
    setHistory(null);
    setNews(null);
    setTerminal(null);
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
