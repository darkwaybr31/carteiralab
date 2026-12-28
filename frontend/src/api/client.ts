import type {
  AlertRuleCreate,
  AlertRuleEvaluated,
  AllocationTargetItem,
  AssetClass,
  AssetCreatePayload,
  AssetUpdatePayload,
  B3ImportCommitResponse,
  BackupInfo,
  BackupRestoreResponse,
  B3ImportPreviewResponse,
  B3Reconciliation,
  B3ImportRow,
  CatalogStatus,
  CompareResponse,
  CvmSyncResponse,
  CvmSyncStatus,
  DecisionLog,
  DecisionLogCreate,
  DividendsSummaryResponse,
  Announcements,
  BrokerReport,
  GoalPayload,
  Goals,
  QuarterResult,
  FixedIncomeComparison,
  FixedIncomeOffer,
  FixedIncomeReport,
  HomeData,
  EarningsAnalysis,
  FinancialStatements,
  ListedAsset,
  MacroTapeResponse,
  MarketMovers,
  MarketOverview,
  MarketPageResult,
  MarketRow,
  NewsHubResponse,
  NewsRefreshResponse,
  OpenBBFundamentals,
  OpenBBHistory,
  OpenBBNews,
  OpenBBQuote,
  OpenBBStatus,
  OptionsMonitor,
  OwnershipAnalysis,
  PeerComparison,
  PerformancePeriod,
  PerformanceResponse,
  PolicyStatement,
  PolicyStatementUpdate,
  PortfolioSummary,
  Pulse,
  QuantLabResponse,
  RebalanceRequest,
  RebalanceResponse,
  RiskAnalysisResponse,
  RiskPeriod,
  ScreenerItem,
  SecurityDescription,
  SimulationRequest,
  SimulationResponse,
  AssetStudy,
  StudyChecklistItem,
  StudyChecklistUpdatePayload,
  LateCharges,
  TaxPayment,
  TaxPaymentPayload,
  TaxReportResponse,
  TerminalDetails,
  TerminalSnapshot,
  TerminalWatchlistItem,
  TickerLookupResponse,
  MissingCorporateEvent,
  TransactionCreatePayload,
  TransactionUpdatePayload,
  TransactionItem,
  ValuationRequest,
  ValuationResponse,
  YieldCurveMacro,
} from '../types';

const API_BASE = '/api';
const DEFAULT_TIMEOUT_MS = 18_000;

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

/** FastAPI sends a string, or a list with one item per invalid field. */
function errorText(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.every((d) => typeof d?.msg === 'string')) {
    return detail
      .map((d) => {
        const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
        return d.msg.startsWith('Value error, ') ? d.msg.slice(13) : `Campo inválido (${field}): ${d.msg}`;
      })
      .join(' ');
  }
  return JSON.stringify(detail);
}

async function request<T>(path: string, options?: RequestOptions): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, headers, ...rest } = options ?? {};
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(new DOMException('Timeout da requisição', 'TimeoutError')), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(headers ?? {}),
      },
      signal: controller.signal,
      ...rest,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error('Tempo limite excedido ao consultar a API.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!res.ok) {
    let message = `Erro ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = errorText(data.detail);
      }
    } catch {
      // ignore non-json body
    }
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const api = {
  getSummary: () => request<PortfolioSummary>('/portfolio/summary'),

  getTargets: () => request<AllocationTargetItem[]>('/portfolio/targets'),

  updateTargets: (targets: AllocationTargetItem[]) =>
    request<AllocationTargetItem[]>('/portfolio/targets', {
      method: 'PUT',
      body: JSON.stringify({ targets }),
    }),

  simulateRebalance: (payload: RebalanceRequest) =>
    request<RebalanceResponse>('/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPerformance: (period: PerformancePeriod) =>
    request<PerformanceResponse>(`/portfolio/performance?period=${period}`),

  getPulse: () => request<Pulse>('/portfolio/pulse'),

  getHome: () => request<HomeData>('/portfolio/home'),

  getAnnouncements: (params: { ticker?: string; category?: string; only_portfolio?: boolean; limit?: number }) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined) qs.set(key, String(value));
    return request<Announcements>(`/cvm/announcements?${qs.toString()}`);
  },

  searchMarket: (q: string, limit = 8, signal?: AbortSignal) =>
    request<ListedAsset[]>(`/market/search?${new URLSearchParams({ q, limit: String(limit) })}`, { signal }),

  exploreMarket: (query: string, signal?: AbortSignal) => request<MarketPageResult>(`/market/explore?${query}`, { signal }),

  getMarketOverview: () => request<MarketOverview>('/market/overview'),

  getMarketRow: (ticker: string) => request<MarketRow>(`/market/rows/${encodeURIComponent(ticker)}`),

  refreshMarketQuotes: (symbols: string[]) =>
    request<{ updated: number }>('/market/quotes', { method: 'POST', body: JSON.stringify(symbols) }),

  followAsset: (ticker: string) => request<MarketRow>(`/market/follow/${encodeURIComponent(ticker)}`, { method: 'PUT' }),

  unfollowAsset: (symbol: string) => request<void>(`/market/follow/${encodeURIComponent(symbol)}`, { method: 'DELETE' }),

  getCatalogStatus: () => request<CatalogStatus>('/market/status'),

  syncCatalog: () => request<CatalogStatus>('/market/sync', { method: 'POST' }),

  syncAnnouncements: () => request<{ new: number }>('/cvm/announcements/sync', { method: 'POST' }),

  getQuarter: (ticker: string) => request<QuarterResult | null>(`/cvm/quarter/${encodeURIComponent(ticker)}`),

  getGoals: () => request<Goals>('/goals'),

  createGoal: (payload: GoalPayload) => request<Goals>('/goals', { method: 'POST', body: JSON.stringify(payload) }),

  updateGoal: (goalId: number, payload: GoalPayload) =>
    request<Goals>(`/goals/${goalId}`, { method: 'PUT', body: JSON.stringify(payload) }),

  deleteGoal: (goalId: number) => request<void>(`/goals/${goalId}`, { method: 'DELETE' }),

  getBrokers: () => request<BrokerReport>('/brokers'),

  fillBrokers: (broker: string, assetIds: number[]) =>
    request<{ updated: number }>('/brokers/fill', { method: 'POST', body: JSON.stringify({ broker, asset_ids: assetIds }) }),

  renameBroker: (old: string, next: string) =>
    request<{ updated: number }>('/brokers/rename', { method: 'POST', body: JSON.stringify({ old, new: next }) }),

  getFixedIncome: () => request<FixedIncomeReport>('/fixed-income'),

  compareFixedIncome: (payload: { amount_brl: number; start_date: string; end_date: string; offers: FixedIncomeOffer[] }) =>
    request<FixedIncomeComparison>('/fixed-income/compare', { method: 'POST', body: JSON.stringify(payload) }),

  getDividends: () => request<DividendsSummaryResponse>('/portfolio/dividends'),

  getTaxes: (year?: number, cryptoCustody: 'nacional' | 'exterior' = 'nacional') => {
    const qs = new URLSearchParams({ crypto_custody: cryptoCustody });
    if (year) qs.set('year', String(year));
    return request<TaxReportResponse>(`/portfolio/taxes?${qs.toString()}`);
  },

  saveTaxWithholding: (month: string, commonBrl: number, dayTradeBrl: number) =>
    request<void>(`/taxes/withholding/${month}`, {
      method: 'PUT',
      body: JSON.stringify({ common_brl: commonBrl, day_trade_brl: dayTradeBrl }),
    }),

  deleteTaxWithholding: (month: string) => request<void>(`/taxes/withholding/${month}`, { method: 'DELETE' }),

  createTaxPayment: (payload: TaxPaymentPayload) =>
    request<TaxPayment>('/taxes/payments', { method: 'POST', body: JSON.stringify(payload) }),

  deleteTaxPayment: (paymentId: number) => request<void>(`/taxes/payments/${paymentId}`, { method: 'DELETE' }),

  getLateCharges: (month: string, paidOn: string, principal: number) =>
    request<LateCharges>(`/taxes/late-charges/${month}?paid_on=${paidOn}&principal=${principal}`),

  getRiskAnalysis: (period: RiskPeriod) =>
    request<RiskAnalysisResponse>(`/portfolio/risk?period=${period}`),

  getQuantLab: (apiUrl?: string) => {
    const qs = new URLSearchParams();
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    const q = qs.toString();
    return request<QuantLabResponse>(`/portfolio/quant-lab${q ? `?${q}` : ''}`);
  },

  simulateLongTerm: (payload: SimulationRequest) =>
    request<SimulationResponse>('/portfolio/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getScreener: () => request<ScreenerItem[]>('/study/screener'),

  calculateValuation: (payload: ValuationRequest) =>
    request<ValuationResponse>('/study/valuation', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  lookupTicker: (ticker: string, asset_class: AssetClass) =>
    request<TickerLookupResponse>('/study/lookup', {
      method: 'POST',
      body: JSON.stringify({ ticker, asset_class }),
    }),

  getAssetStudy: (ticker: string) => request<AssetStudy>(`/study/assets/${encodeURIComponent(ticker)}`),

  getChecklists: () => request<StudyChecklistItem[]>('/study/checklists'),

  updateChecklist: (assetId: number, payload: StudyChecklistUpdatePayload) =>
    request<StudyChecklistItem>(`/study/checklists/${assetId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getCvmStatus: () => request<CvmSyncStatus>('/study/cvm/status'),

  syncCvmData: (payload?: { tickers?: string[]; years?: number[]; include_dfp?: boolean; include_fiis?: boolean }) =>
    request<CvmSyncResponse>('/study/cvm/sync', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
      timeoutMs: 150_000, // every company of B3
    }),

  getNews: (params?: {
    category?: string;
    ticker?: string;
    only_portfolio?: boolean;
    only_bookmarked?: boolean;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.ticker) qs.set('ticker', params.ticker);
    if (params?.only_portfolio) qs.set('only_portfolio', 'true');
    if (params?.only_bookmarked) qs.set('only_bookmarked', 'true');
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    const query = qs.toString();
    return request<NewsHubResponse>(`/news${query ? `?${query}` : ''}`);
  },

  refreshNews: () =>
    request<NewsRefreshResponse>('/news/refresh', {
      method: 'POST',
    }),

  toggleNewsBookmark: (articleId: number) =>
    request<{ id: number; is_bookmarked: boolean }>(`/news/${articleId}/bookmark`, {
      method: 'PATCH',
    }),

  getOpenBBStatus: (apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    const q = qs.toString();
    return request<OpenBBStatus>(`/openbb/status${q ? `?${q}` : ''}`, { signal });
  },

  getOpenBBQuote: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ symbol, provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OpenBBQuote>(`/openbb/quote?${qs.toString()}`, { signal });
  },

  getOpenBBFundamentals: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ symbol, provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OpenBBFundamentals>(`/openbb/fundamentals?${qs.toString()}`, { signal });
  },

  getOpenBBHistory: (symbol: string, provider = 'nasdaq', days = 90, apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ symbol, provider, days: String(days) });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OpenBBHistory>(`/openbb/history?${qs.toString()}`, { signal });
  },

  getOpenBBNews: (symbol: string, provider = 'nasdaq', limit = 5, apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ symbol, provider, limit: String(limit) });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OpenBBNews>(`/openbb/news?${qs.toString()}`, { signal });
  },

  getTerminalSnapshot: (
    symbol: string,
    days = 365,
    interval: '1d' | '1wk' = '1d',
    provider = 'nasdaq',
    apiUrl?: string,
    includePortfolio = false,
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams({
      provider,
      days: String(days),
      interval,
      include_portfolio: String(includePortfolio),
      only_chart: 'true',
    });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<TerminalSnapshot>(
      `/openbb/terminal/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getTerminalDetails: (symbol: string, provider: string, apiUrl?: string, includePortfolio = false, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider, include_portfolio: String(includePortfolio) });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<TerminalDetails>(`/openbb/terminal/${encodeURIComponent(symbol)}/details?${qs.toString()}`, { signal });
  },

  getTerminalCompare: (
    symbols: string[],
    days = 365,
    provider = 'nasdaq',
    apiUrl?: string,
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams({
      symbols: symbols.join(','),
      provider,
      days: String(days),
    });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<CompareResponse>(`/openbb/compare?${qs.toString()}`, { signal });
  },

  getMacroTape: (apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    const q = qs.toString();
    return request<MacroTapeResponse>(`/openbb/macro${q ? `?${q}` : ''}`, { signal });
  },

  getOpenBBFinancials: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<FinancialStatements>(
      `/openbb/financials/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getOpenBBDescription: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<SecurityDescription>(
      `/openbb/description/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getOpenBBPeers: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<PeerComparison>(
      `/openbb/peers/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getOpenBBYieldCurve: (apiUrl?: string, signal?: AbortSignal, provider = 'federal_reserve') => {
    const qs = new URLSearchParams({ provider, wait: 'false' });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<YieldCurveMacro>(`/openbb/yield-curve?${qs.toString()}`, {
      signal,
    });
  },

  getOpenBBMovers: (provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<MarketMovers>(`/openbb/movers?${qs.toString()}`, { signal });
  },

  getOpenBBEarnings: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<EarningsAnalysis>(
      `/openbb/earnings/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getOpenBBOwnership: (symbol: string, provider = 'nasdaq', apiUrl?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ provider });
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OwnershipAnalysis>(
      `/openbb/ownership/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getOpenBBOptions: (
    symbol: string,
    expiration?: string,
    provider = 'cboe',
    apiUrl?: string,
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams({ provider });
    if (expiration?.trim()) qs.set('expiration', expiration.trim());
    if (apiUrl?.trim()) qs.set('api_url', apiUrl.trim());
    return request<OptionsMonitor>(
      `/openbb/options/${encodeURIComponent(symbol)}?${qs.toString()}`,
      { signal }
    );
  },

  getTerminalWatchlist: (groupName?: string) => {
    const qs = new URLSearchParams();
    if (groupName?.trim()) qs.set('group_name', groupName.trim());
    const q = qs.toString();
    return request<TerminalWatchlistItem[]>(`/openbb/watchlist${q ? `?${q}` : ''}`);
  },

  addTerminalWatchlist: (payload: { symbol: string; label?: string; group_name?: string; notes?: string }) =>
    request<TerminalWatchlistItem>('/openbb/watchlist', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteTerminalWatchlist: (itemId: number) =>
    request<void>(`/openbb/watchlist/${itemId}`, {
      method: 'DELETE',
    }),

  refreshQuotes: () =>
    request<{
      updated_assets: number;
      failed_assets: string[];
      failed_sources: string[];
      history_points_saved: number;
    }>(
      '/portfolio/refresh-quotes?include_history=true',
      {
        method: 'POST',
        timeoutMs: 180_000, // one download per asset, since the first transaction
      }
    ),

  resetSeed: () =>
    request<{ seeded: boolean; backup: string | null }>('/portfolio/seed?force=true', {
      method: 'POST',
      timeoutMs: 45_000,
    }),

  getBackups: () => request<BackupInfo[]>('/backup'),

  createBackup: () => request<BackupInfo>('/backup', { method: 'POST', timeoutMs: 45_000 }),

  getBackupDownloadUrl: () => `${API_BASE}/backup/download`,

  /** Restore an uploaded file or a copy already saved on this computer (by name). */
  restoreBackup: (source: File | string) =>
    request<BackupRestoreResponse>(
      typeof source === 'string' ? `/backup/restore/${encodeURIComponent(source)}` : '/backup/restore',
      {
        method: 'POST',
        timeoutMs: 120_000,
        ...(typeof source === 'string'
          ? {}
          : { body: source, headers: { 'Content-Type': 'application/octet-stream' } }),
      }
    ),

  createAsset: (payload: AssetCreatePayload) =>
    request('/assets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAsset: (assetId: number, payload: AssetUpdatePayload) =>
    request(`/assets/${assetId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAsset: (assetId: number) =>
    request<void>(`/assets/${assetId}`, {
      method: 'DELETE',
    }),

  getTransactions: () => request<TransactionItem[]>('/transactions'),

  createTransaction: (payload: TransactionCreatePayload) =>
    request<TransactionItem>('/transactions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTransaction: (txId: number, payload: TransactionUpdatePayload) =>
    request<TransactionItem>(`/transactions/${txId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getMissingCorporateEvents: () => request<MissingCorporateEvent[]>('/portfolio/corporate-events'),

  dismissCorporateEvent: (eventId: number) =>
    request<void>(`/portfolio/corporate-events/${eventId}/dismiss`, { method: 'POST' }),

  deleteTransaction: (txId: number) =>
    request<void>(`/transactions/${txId}`, {
      method: 'DELETE',
    }),

  reconcileB3: (payload: { filename: string; content_base64: string; reference_date: string | null }) =>
    request<B3Reconciliation>('/transactions/reconcile-b3', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 30_000,
    }),

  previewB3Import: (payload: { filename: string; content_base64?: string; content_text?: string }) =>
    request<B3ImportPreviewResponse>('/transactions/import-b3/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 30_000,
    }),

  commitB3Import: (payload: { rows: B3ImportRow[]; skip_duplicates?: boolean; create_missing_assets?: boolean }) =>
    request<B3ImportCommitResponse>('/transactions/import-b3/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 30_000,
    }),

  getIps: () => request<PolicyStatement>('/governance/ips'),

  updateIps: (payload: PolicyStatementUpdate) =>
    request<PolicyStatement>('/governance/ips', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getJournal: () => request<DecisionLog[]>('/governance/journal'),

  createDecisionLog: (payload: DecisionLogCreate) =>
    request<DecisionLog>('/governance/journal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDecisionLog: (
    logId: number,
    payload: {
      postmortem_outcome?: 'em_andamento' | 'acerto' | 'erro';
      postmortem_notes?: string | null;
      review_date?: string | null;
      conviction?: number;
    }
  ) =>
    request<DecisionLog>(`/governance/journal/${logId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteDecisionLog: (logId: number) =>
    request<void>(`/governance/journal/${logId}`, {
      method: 'DELETE',
    }),

  getAlerts: () => request<AlertRuleEvaluated[]>('/governance/alerts'),

  createAlert: (payload: AlertRuleCreate) =>
    request<AlertRuleEvaluated>('/governance/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleAlert: (ruleId: number) =>
    request<AlertRuleEvaluated>(`/governance/alerts/${ruleId}/toggle`, {
      method: 'PATCH',
    }),

  deleteAlert: (ruleId: number) =>
    request<void>(`/governance/alerts/${ruleId}`, {
      method: 'DELETE',
    }),

  getTearsheetUrl: () => `${API_BASE}/governance/tearsheet`,
};
