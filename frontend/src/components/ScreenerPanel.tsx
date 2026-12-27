import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Calculator,
  Check,
  CheckCircle2,
  Database,
  Microscope,
  PlusCircle,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AssetClass,
  AssetCreatePayload,
  CvmSyncStatus,
  ScreenerItem,
  StudyChecklistItem,
  TickerLookupResponse,
  ValuationResponse,
} from '../types';
import { CLASS_META, formatDecimal, formatNative, formatPct } from '../utils/format';

export type StudySubTab = 'screener' | 'valuation' | 'checklists';

interface ScreenerPanelProps {
  activeSubTab: StudySubTab;
  onSubTabChange: (tab: StudySubTab) => void;
  portfolioVersion: number;
  onQuickAddAsset: (payload: AssetCreatePayload) => Promise<void>;
  onChecklistSaved: () => void;
}

const VALUATION_STATUS_BADGE: Record<ScreenerItem['valuation_status'], { label: string; style: string }> = {
  atrativo: { label: 'Atrativo', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  justo: { label: 'Preço Justo', style: 'bg-blue-50 text-blue-700 border-blue-200' },
  esticado: { label: 'Esticado', style: 'bg-amber-50 text-amber-800 border-amber-200' },
  'n/a': { label: 'N/A', style: 'bg-slate-100 text-slate-500 border-slate-200' },
};

const VERDICT_META: Record<ValuationResponse['verdict'], { label: string; style: string }> = {
  subavaliado: { label: 'Subavaliado (Margem ≥ 15%)', style: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  preco_justo: { label: 'Próximo ao Preço Justo', style: 'bg-blue-50 text-blue-800 border-blue-200' },
  esticado: { label: 'Acima do Preço Justo', style: 'bg-rose-50 text-rose-800 border-rose-200' },
  insuficiente: { label: 'Dados Insuficientes', style: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export function ScreenerPanel({
  activeSubTab,
  onSubTabChange,
  portfolioVersion,
  onQuickAddAsset,
  onChecklistSaved,
}: ScreenerPanelProps) {
  const subTab = activeSubTab;
  const setSubTab = onSubTabChange;

  // Screener state
  const [items, setItems] = useState<ScreenerItem[]>([]);
  const [selectedXray, setSelectedXray] = useState<ScreenerItem | null>(null);
  const [classFilter, setClassFilter] = useState<'all' | AssetClass>('all');
  const [minDy, setMinDy] = useState<string>('');
  const [maxPe, setMaxPe] = useState<string>('');
  const [maxPb, setMaxPb] = useState<string>('');
  const [minRoe, setMinRoe] = useState<string>('');
  const [maxDebt, setMaxDebt] = useState<string>('');
  const [sortBy, setSortBy] = useState<
    'quality_score' | 'graham_upside_pct' | 'dividend_yield_pct' | 'pe_ratio' | 'roe_pct'
  >('quality_score');
  const [addingTicker, setAddingTicker] = useState<string | null>(null);

  // Live ticker lookup
  const [lookupTicker, setLookupTicker] = useState('');
  const [lookupClass, setLookupClass] = useState<AssetClass>('acoes_br');
  const [lookupResult, setLookupResult] = useState<TickerLookupResponse | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  // CVM Dados Abertos sync state
  const [cvmStatus, setCvmStatus] = useState<CvmSyncStatus | null>(null);
  const [cvmSyncing, setCvmSyncing] = useState(false);
  const [cvmBanner, setCvmBanner] = useState<string | null>(null);

  // Valuation Lab state
  const [valTicker, setValTicker] = useState<string>('ITUB4');
  const [valPrice, setValPrice] = useState<number>(36.9);
  const [valLpa, setValLpa] = useState<number>(4.24);
  const [valVpa, setValVpa] = useState<number>(19.95);
  const [valDpa, setValDpa] = useState<number>(2.73);
  const [valGrahamMult, setValGrahamMult] = useState<number>(22.5);
  const [valBazinYield, setValBazinYield] = useState<number>(6.0);
  const [valDiscountRate, setValDiscountRate] = useState<number>(12.5);
  const [valGrowth5y, setValGrowth5y] = useState<number>(10.0);
  const [valTermGrowth, setValTermGrowth] = useState<number>(4.5);
  const [valYears, setValYears] = useState<number>(5);
  const [valCurrency, setValCurrency] = useState<'BRL' | 'USD'>('BRL');
  const [valResult, setValResult] = useState<ValuationResponse | null>(null);
  const [valLoading, setValLoading] = useState<boolean>(false);

  // Checklists state
  const [checklists, setChecklists] = useState<StudyChecklistItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [savingCk, setSavingCk] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  // Checklist draft fields
  const [moatOk, setMoatOk] = useState(true);
  const [debtOk, setDebtOk] = useState(true);
  const [valuationOk, setValuationOk] = useState(false);
  const [governanceOk, setGovernanceOk] = useState(true);
  const [fitOk, setFitOk] = useState(true);
  const [fairPrice, setFairPrice] = useState('');
  const [thesisNotes, setThesisNotes] = useState('');
  const [risksNotes, setRisksNotes] = useState('');

  useEffect(() => {
    Promise.all([api.getScreener(), api.getChecklists(), api.getCvmStatus().catch(() => null)]).then(
      ([scr, cks, cvm]) => {
        setItems(scr);
        setChecklists(cks);
        if (cvm) setCvmStatus(cvm);
        setSelectedXray((prev) => {
          if (!prev) return scr.find((i) => i.ticker === 'ITUB4') ?? scr[0] ?? null;
          return scr.find((i) => i.ticker === prev.ticker) ?? prev;
        });
        if (cks.length > 0 && selectedId === null) {
          selectChecklist(cks[0]);
        } else if (selectedId !== null) {
          const refreshed = cks.find((c) => c.asset_id === selectedId);
          if (refreshed) selectChecklist(refreshed);
        }
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portfolioVersion]);

  const handleSyncCvm = async () => {
    setCvmSyncing(true);
    setCvmBanner(null);
    try {
      const res = await api.syncCvmData({ include_dfp: true, include_fiis: true });
      setCvmStatus(res.status);
      const scr = await api.getScreener();
      setItems(scr);
      if (res.dfp_rows_saved > 0 || res.fii_rows_saved > 0) {
        setCvmBanner(
          `CVM sincronizada: ${res.dfp_rows_saved} balanços DFP (${res.synced_tickers.length} empresas) e ${res.fii_rows_saved} informes mensais de FIIs.`
        );
      } else if (res.warnings.length > 0) {
        setCvmBanner(`CVM sem novos downloads: ${res.warnings[0]}`);
      } else {
        setCvmBanner('Cache CVM consultado (nenhum registro adicional encontrado).');
      }
    } catch (err) {
      setCvmBanner(err instanceof Error ? err.message : 'Falha ao consultar CVM Dados Abertos.');
    } finally {
      setCvmSyncing(false);
    }
  };

  useEffect(() => {
    if (!valPrice || valPrice <= 0) return;
    let cancelled = false;
    setValLoading(true);
    api
      .calculateValuation({
        ticker: valTicker || null,
        current_price: valPrice,
        lpa: valLpa,
        vpa: valVpa,
        dpa: valDpa,
        graham_multiplier: valGrahamMult,
        bazin_target_yield_pct: valBazinYield,
        discount_rate_pct: valDiscountRate,
        growth_5y_pct: valGrowth5y,
        terminal_growth_pct: valTermGrowth,
        projection_years: valYears,
      })
      .then((res) => {
        if (!cancelled) setValResult(res);
      })
      .finally(() => {
        if (!cancelled) setValLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    valTicker,
    valPrice,
    valLpa,
    valVpa,
    valDpa,
    valGrahamMult,
    valBazinYield,
    valDiscountRate,
    valGrowth5y,
    valTermGrowth,
    valYears,
  ]);

  const loadIntoValuation = (item: ScreenerItem) => {
    setValTicker(item.ticker);
    setValPrice(item.price);
    setValLpa(item.lpa ?? 0);
    setValVpa(item.vpa ?? 0);
    setValDpa(item.dpa_12m ?? 0);
    setValCurrency(item.currency);
    setValBazinYield(item.asset_class === 'fiis' ? 8.0 : 6.0);
    setValGrowth5y(
      item.earnings_cagr_5y_pct !== null
        ? Math.min(18, Math.max(3, Number(item.earnings_cagr_5y_pct.toFixed(1))))
        : 8.0
    );
    setSubTab('valuation');
  };

  const selectChecklist = (ck: StudyChecklistItem) => {
    setSelectedId(ck.asset_id);
    setMoatOk(ck.moat_ok);
    setDebtOk(ck.debt_ok);
    setValuationOk(ck.valuation_ok);
    setGovernanceOk(ck.governance_ok);
    setFitOk(ck.fit_ok);
    setFairPrice(ck.fair_price != null ? String(ck.fair_price) : '');
    setThesisNotes(ck.thesis_notes ?? '');
    setRisksNotes(ck.risks_notes ?? '');
    setSavedBanner(null);
  };

  const applyPreset = (preset: 'all' | 'graham' | 'bazin' | 'quality' | 'fiis') => {
    if (preset === 'all') {
      setClassFilter('all');
      setMinDy('');
      setMaxPe('');
      setMaxPb('');
      setMinRoe('');
      setMaxDebt('');
      setSortBy('quality_score');
    } else if (preset === 'graham') {
      setClassFilter('acoes_br');
      setMinDy('');
      setMaxPe('12');
      setMaxPb('2.0');
      setMinRoe('15');
      setMaxDebt('2.5');
      setSortBy('graham_upside_pct');
    } else if (preset === 'bazin') {
      setClassFilter('all');
      setMinDy('6');
      setMaxPe('15');
      setMaxPb('');
      setMinRoe('');
      setMaxDebt('3.0');
      setSortBy('dividend_yield_pct');
    } else if (preset === 'quality') {
      setClassFilter('all');
      setMinDy('');
      setMaxPe('');
      setMaxPb('');
      setMinRoe('20');
      setMaxDebt('2.0');
      setSortBy('roe_pct');
    } else if (preset === 'fiis') {
      setClassFilter('fiis');
      setMinDy('8.5');
      setMaxPe('');
      setMaxPb('1.02');
      setMinRoe('');
      setMaxDebt('');
      setSortBy('dividend_yield_pct');
    }
  };

  const filteredItems = useMemo(() => {
    const dyMin = minDy.trim() ? Number(minDy) : null;
    const peMax = maxPe.trim() ? Number(maxPe) : null;
    const pbMax = maxPb.trim() ? Number(maxPb) : null;
    const roeMin = minRoe.trim() ? Number(minRoe) : null;
    const debtMax = maxDebt.trim() ? Number(maxDebt) : null;

    const list = items.filter((item) => {
      if (classFilter !== 'all' && item.asset_class !== classFilter) return false;
      if (dyMin !== null && (item.dividend_yield_pct === null || item.dividend_yield_pct < dyMin)) return false;
      if (peMax !== null && (item.pe_ratio === null || item.pe_ratio > peMax)) return false;
      if (pbMax !== null && (item.pb_ratio === null || item.pb_ratio > pbMax)) return false;
      if (roeMin !== null && (item.roe_pct === null || item.roe_pct < roeMin)) return false;
      if (debtMax !== null && item.debt_ebitda !== null && item.debt_ebitda > debtMax) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'pe_ratio') {
        return (a.pe_ratio ?? 9999) - (b.pe_ratio ?? 9999);
      }
      return Number(b[sortBy] ?? -9999) - Number(a[sortBy] ?? -9999);
    });
  }, [items, classFilter, minDy, maxPe, maxPb, minRoe, maxDebt, sortBy]);

  const handleQuickAdd = async (item: ScreenerItem) => {
    setAddingTicker(item.ticker);
    try {
      await onQuickAddAsset({
        ticker: item.ticker,
        name: item.name,
        asset_class: item.asset_class,
        currency: item.currency,
        sector: item.sector,
        target_score: 6,
        thesis_notes: item.summary,
        // The catalog price is old: storing it would suggest it as today's purchase price
        last_price: item.asset_class === 'renda_fixa' ? 1 : item.price_from_catalog ? null : item.price,
        rf_indexer: item.asset_class === 'renda_fixa' ? (item.ticker.includes('IPCA') ? 'IPCA' : 'CDI') : null,
        rf_rate: item.asset_class === 'renda_fixa' ? (item.ticker.includes('IPCA') ? 6.35 : 100) : null,
      });
    } finally {
      setAddingTicker(null);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupTicker.trim()) return;
    setLookupLoading(true);
    try {
      const res = await api.lookupTicker(lookupTicker.trim().toUpperCase(), lookupClass);
      setLookupResult(res);
    } finally {
      setLookupLoading(false);
    }
  };

  const handleAddLookup = async () => {
    if (!lookupResult) return;
    setAddingTicker(lookupResult.ticker);
    try {
      await onQuickAddAsset({
        ticker: lookupResult.ticker,
        yahoo_symbol: lookupResult.yahoo_symbol,
        name: lookupResult.name,
        asset_class: lookupResult.asset_class,
        currency: lookupResult.currency,
        sector: 'Em Estudo',
        target_score: 5,
        thesis_notes: 'Adicionado via pesquisa fundamentalista.',
        last_price: lookupResult.price,
      });
      setLookupResult(null);
      setLookupTicker('');
    } finally {
      setAddingTicker(null);
    }
  };

  const handleSaveChecklist = async () => {
    if (selectedId === null) return;
    setSavingCk(true);
    setSavedBanner(null);
    try {
      const updated = await api.updateChecklist(selectedId, {
        moat_ok: moatOk,
        debt_ok: debtOk,
        valuation_ok: valuationOk,
        governance_ok: governanceOk,
        fit_ok: fitOk,
        fair_price: fairPrice.trim() ? Number(fairPrice) : null,
        thesis_notes: thesisNotes.trim() || null,
        risks_notes: risksNotes.trim() || null,
      });
      setChecklists((prev) => prev.map((c) => (c.asset_id === updated.asset_id ? updated : c)));
      setSavedBanner('Checklist fundamentalista e preço-teto salvos!');
      onChecklistSaved();
    } finally {
      setSavingCk(false);
    }
  };

  const handleApplyConsensusToChecklist = () => {
    if (!valResult?.consensus_fair_price) return;
    const match = checklists.find((c) => c.ticker.toUpperCase() === valTicker.toUpperCase());
    if (!match) return;
    selectChecklist(match);
    setFairPrice(String(valResult.consensus_fair_price));
    setSubTab('checklists');
  };

  const activeChecklist = checklists.find((c) => c.asset_id === selectedId) ?? null;
  const activeChecklistFund = activeChecklist
    ? items.find((i) => i.ticker === activeChecklist.ticker) ?? null
    : null;

  const draftScore = Number(moatOk) + Number(debtOk) + Number(valuationOk) + Number(governanceOk) + Number(fitOk);
  const draftMos =
    activeChecklist && fairPrice.trim() && Number(fairPrice) > 0 && activeChecklist.current_price_native > 0
      ? ((Number(fairPrice) / activeChecklist.current_price_native) - 1) * 100
      : null;

  const matchingChecklistForVal = checklists.find(
    (c) => c.ticker.toUpperCase() === valTicker.toUpperCase()
  );

  return (
    <div className="space-y-5">
      {/* SUB-TAB 1: SCREENER + RAIO-X FUNDAMENTALISTA */}
      {subTab === 'screener' && (
        <>
          {/* CVM Dados Abertos Official Sync Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/50 px-5 py-3.5 shadow-xs">
            <div className="flex items-start gap-2.5">
              <Database className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <div className="text-xs">
                <div className="font-semibold text-slate-900">
                  CVM Dados Abertos — Balanços DFP (Ações B3) &amp; Informe Mensal (FIIs)
                </div>
                <div className="text-slate-600">
                  {cvmStatus && (cvmStatus.dfp_companies_cached > 0 || cvmStatus.fii_funds_cached > 0) ? (
                    <>
                      Cache SQLite ativo: <strong>{cvmStatus.dfp_companies_cached}</strong> empresas B3 ({cvmStatus.dfp_rows_cached} anos DFP no Terminal <code className="font-mono">FA</code>) e{' '}
                      <strong>{cvmStatus.fii_funds_cached}</strong> FIIs com P/VP oficial CVM.
                    </>
                  ) : (
                    'Sincronize sob demanda para alimentar o Terminal FA (B3) e o P/VP de FIIs com dados oficiais gratuitos da CVM.'
                  )}
                </div>
                {cvmBanner && <div className="mt-1 font-medium text-emerald-800">{cvmBanner}</div>}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSyncCvm}
              disabled={cvmSyncing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${cvmSyncing ? 'animate-spin' : ''}`} />
              {cvmSyncing ? 'Sincronizando CVM...' : 'Sincronizar CVM'}
            </button>
          </div>

          {/* Live Ticker Lookup */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center gap-2">
              <Search className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Consultar Cotação de Qualquer Ticker (Yahoo Finance)
              </h3>
            </div>
            <form onSubmit={handleLookup} className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                aria-label="Ticker para pesquisar"
                  value={lookupTicker}
                onChange={(e) => setLookupTicker(e.target.value)}
                placeholder="Ex: VALE3, MXRF11, AAPL, QQQ, SOL..."
                className="w-full max-w-xs rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold uppercase focus:border-slate-900 focus:outline-none"
              />
              <select
                aria-label="Classe do ativo pesquisado"
                  value={lookupClass}
                onChange={(e) => setLookupClass(e.target.value as AssetClass)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
              >
                <option value="acoes_br">Ações BR (B3)</option>
                <option value="fiis">FIIs</option>
                <option value="internacional">Internacional (EUA)</option>
                <option value="cripto">Cripto</option>
              </select>
              <button
                type="submit"
                disabled={lookupLoading}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {lookupLoading ? 'Buscando...' : 'Pesquisar'}
              </button>
            </form>

            {lookupResult && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{lookupResult.ticker}</span>
                    <span className="text-slate-600">{lookupResult.name}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                      {lookupResult.source}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-600 tabular-nums">
                    {lookupResult.found && lookupResult.price !== null ? (
                      <>
                        Preço: <strong>{formatNative(lookupResult.price, lookupResult.currency)}</strong>
                        {lookupResult.fifty_two_week_low !== null && lookupResult.fifty_two_week_high !== null && (
                          <span className="ml-3 text-slate-500">
                            Faixa 52 sem: {formatNative(lookupResult.fifty_two_week_low, lookupResult.currency)} –{' '}
                            {formatNative(lookupResult.fifty_two_week_high, lookupResult.currency)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span>Ticker não encontrado online (ainda pode ser adicionado manualmente).</span>
                    )}
                  </div>
                </div>
                <button
                  onClick={handleAddLookup}
                  disabled={addingTicker === lookupResult.ticker}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  Adicionar à Carteira (Watchlist)
                </button>
              </div>
            )}
          </div>

          {/* Fundamental X-Ray Card for Selected Asset */}
          {selectedXray && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Microscope className="h-4 w-4 text-blue-600" />
                    <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                      Raio-X Fundamentalista
                    </span>
                    <span className="text-slate-300">·</span>
                    <h3 className="text-lg font-bold text-slate-900">
                      {selectedXray.ticker} — {selectedXray.name}
                    </h3>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                        VALUATION_STATUS_BADGE[selectedXray.valuation_status].style
                      }`}
                    >
                      Valuation: {VALUATION_STATUS_BADGE[selectedXray.valuation_status].label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {selectedXray.sector} · {selectedXray.summary}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(selectedXray.lpa || selectedXray.dpa_12m) && (
                    <button
                      onClick={() => loadIntoValuation(selectedXray)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      Simular Valuation
                    </button>
                  )}
                  {!selectedXray.in_portfolio && (
                    <button
                      onClick={() => handleQuickAdd(selectedXray)}
                      disabled={addingTicker === selectedXray.ticker}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <PlusCircle className="h-3.5 w-3.5" />
                      Adicionar à Carteira
                    </button>
                  )}
                  <button aria-label="Fechar"
                    onClick={() => setSelectedXray(null)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* 4 Pillars + Valuation Comparison */}
              <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* 4 Pillars Breakdown */}
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 lg:col-span-5">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Score Fundamentalista (4 Pilares)
                    </span>
                    <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white tabular-nums">
                      {selectedXray.quality_score} / 100
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {[
                      { label: 'Valuation (Preço vs. Valor)', value: selectedXray.pillars.valuation, color: 'bg-blue-600' },
                      { label: 'Rentabilidade (ROE / ROIC / Margens)', value: selectedXray.pillars.profitability, color: 'bg-emerald-600' },
                      { label: 'Solidez Financeira (Dívida / Vacância)', value: selectedXray.pillars.solvency, color: 'bg-violet-600' },
                      { label: 'Crescimento & Proventos', value: selectedXray.pillars.growth_income, color: 'bg-amber-500' },
                    ].map((p) => (
                      <div key={p.label}>
                        <div className="mb-1 flex justify-between text-[11px]">
                          <span className="font-medium text-slate-600">{p.label}</span>
                          <span className="font-bold text-slate-800 tabular-nums">{p.value}/25</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                          <div
                            className={`h-full rounded-full ${p.color}`}
                            style={{ width: `${(p.value / 25) * 100}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Valuation Models Summary */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-7">
                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <div className="text-[11px] text-slate-500">Preço Atual</div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                      {formatNative(selectedXray.price, selectedXray.currency)}
                      {selectedXray.asset_class === 'acoes_br' && (
                        <span className="ml-2 text-[10px] font-normal text-slate-500">
                          Indicadores: {selectedXray.fundamentals_source}
                        </span>
                      )}
                      {selectedXray.price_from_catalog && (
                        <span title="Preço de referência do catálogo. Adicione o ativo à carteira e atualize as cotações para usar o preço atual." className="ml-1 text-[10px] font-normal text-slate-500">
                          ref.
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[10px] text-slate-400">
                      {selectedXray.lpa ? `LPA ${formatNative(selectedXray.lpa, selectedXray.currency)}` : selectedXray.sector}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <div className="text-[11px] text-slate-500">Preço Justo Graham</div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                      {selectedXray.graham_fair_price !== null
                        ? formatNative(selectedXray.graham_fair_price, selectedXray.currency)
                        : '—'}
                    </div>
                    {selectedXray.graham_upside_pct !== null && (
                      <div
                        className={`mt-1 text-[11px] font-semibold tabular-nums ${
                          selectedXray.graham_upside_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {formatPct(selectedXray.graham_upside_pct, true)} margem
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <div className="text-[11px] text-slate-500">
                      Preço-Teto Bazin ({selectedXray.asset_class === 'fiis' ? '8%' : '6%'})
                    </div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                      {selectedXray.bazin_fair_price !== null
                        ? formatNative(selectedXray.bazin_fair_price, selectedXray.currency)
                        : '—'}
                    </div>
                    {selectedXray.bazin_upside_pct !== null && (
                      <div
                        className={`mt-1 text-[11px] font-semibold tabular-nums ${
                          selectedXray.bazin_upside_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {formatPct(selectedXray.bazin_upside_pct, true)} margem
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <div className="text-[11px] text-slate-500">Earnings Yield (1 ÷ P/L)</div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                      {selectedXray.earnings_yield_pct !== null
                        ? formatPct(selectedXray.earnings_yield_pct)
                        : '—'}
                    </div>
                    <div className="mt-1 text-[10px] text-slate-500">
                      {selectedXray.earnings_yield_pct !== null
                        ? selectedXray.earnings_yield_pct >= 6.35
                          ? 'Acima do IPCA+ (6,35%)'
                          : 'Abaixo do IPCA+ (exige cresc.)'
                        : 'Foco em renda/proteção'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Full Fundamentalist Metrics Grid */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
                {(selectedXray.asset_class === 'fiis'
                  ? [
                      { label: 'P/VP', val: selectedXray.pb_ratio ? `${formatDecimal(selectedXray.pb_ratio, 2)}x` : '—' },
                      { label: 'VPA', val: selectedXray.vpa ? formatNative(selectedXray.vpa, selectedXray.currency) : '—' },
                      { label: 'DY 12m', val: selectedXray.dividend_yield_pct ? formatPct(selectedXray.dividend_yield_pct) : '—' },
                      { label: 'Vacância', val: selectedXray.vacancy_pct !== null ? formatPct(selectedXray.vacancy_pct) : '—' },
                      { label: 'Taxa Adm.', val: selectedXray.admin_fee_pct !== null ? formatPct(selectedXray.admin_fee_pct) : '—' },
                      { label: 'Ativos / CRIs', val: selectedXray.properties_count !== null ? String(selectedXray.properties_count) : '—' },
                    ]
                  : [
                      { label: 'P/L', val: selectedXray.pe_ratio ? `${formatDecimal(selectedXray.pe_ratio, 1)}x` : '—' },
                      { label: 'P/VP', val: selectedXray.pb_ratio ? `${formatDecimal(selectedXray.pb_ratio, 2)}x` : '—' },
                      { label: 'EV/EBITDA', val: selectedXray.ev_ebitda ? `${formatDecimal(selectedXray.ev_ebitda, 1)}x` : '—' },
                      { label: 'ROE', val: selectedXray.roe_pct ? formatPct(selectedXray.roe_pct) : '—' },
                      { label: 'ROIC', val: selectedXray.roic_pct ? formatPct(selectedXray.roic_pct) : '—' },
                      { label: 'Margem Líq.', val: selectedXray.net_margin_pct ? formatPct(selectedXray.net_margin_pct) : '—' },
                      { label: 'Margem EBITDA', val: selectedXray.ebitda_margin_pct ? formatPct(selectedXray.ebitda_margin_pct) : '—' },
                      { label: 'Dív.Líq / EBITDA', val: selectedXray.debt_ebitda !== null ? `${formatDecimal(selectedXray.debt_ebitda, 1)}x` : '—' },
                      { label: 'Liq. Corrente', val: selectedXray.current_liquidity ? `${formatDecimal(selectedXray.current_liquidity, 2)}x` : '—' },
                      { label: 'Payout', val: selectedXray.payout_pct ? formatPct(selectedXray.payout_pct) : '—' },
                      { label: 'CAGR Rec. 5a', val: selectedXray.revenue_cagr_5y_pct ? formatPct(selectedXray.revenue_cagr_5y_pct) : '—' },
                      { label: 'CAGR Lucro 5a', val: selectedXray.earnings_cagr_5y_pct ? formatPct(selectedXray.earnings_cagr_5y_pct) : '—' },
                    ]
                ).map((cell) => (
                  <div key={cell.label} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <div className="text-[10px] font-medium text-slate-400">{cell.label}</div>
                    <div className="mt-0.5 font-bold text-slate-800 tabular-nums">{cell.val}</div>
                  </div>
                ))}
              </div>

              {/* Strengths & Fundamental Risks */}
              {(selectedXray.strengths.length > 0 || selectedXray.risks.length > 0) && (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      Vantagens Competitivas &amp; Pontos Fortes
                    </div>
                    <ul className="space-y-1 text-[11px] text-emerald-950/85">
                      {selectedXray.strengths.map((s) => (
                        <li key={s}>• {s}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-950">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                      Riscos Fundamentais a Monitorar
                    </div>
                    <ul className="space-y-1 text-[11px] text-amber-950/85">
                      {selectedXray.risks.map((r) => (
                        <li key={r}>• {r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Screener Filters & Table */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Screener Fundamentalista Multiativo
                </h2>
                <p className="text-xs text-slate-500">
                  Clique em qualquer ativo para abrir o Raio-X com os 4 pilares, Graham, Bazin e riscos
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'all', label: 'Todos' },
                    { key: 'graham', label: 'Filtro Graham (Valor)' },
                    { key: 'bazin', label: 'Filtro Bazin (DY ≥ 6%)' },
                    { key: 'quality', label: 'Quality (ROE ≥ 20%)' },
                    { key: 'fiis', label: 'FIIs Descontados' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.key}
                    onClick={() => applyPreset(preset.key)}
                    className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3 text-blue-500" />
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              <div>
                <label htmlFor="screener-panel-1" className="block text-[11px] font-semibold text-slate-600">Classe</label>
                <select id="screener-panel-1"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value as 'all' | AssetClass)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">Todas</option>
                  <option value="acoes_br">Ações BR</option>
                  <option value="fiis">FIIs</option>
                  <option value="internacional">Internacional</option>
                  <option value="renda_fixa">Renda Fixa</option>
                  <option value="cripto">Cripto</option>
                </select>
              </div>
              <div>
                <label htmlFor="screener-panel-2" className="block text-[11px] font-semibold text-slate-600">DY Mín. (%)</label>
                <input id="screener-panel-2"
                  type="number"
                  step="0.5"
                  value={minDy}
                  onChange={(e) => setMinDy(e.target.value)}
                  placeholder="Ex: 6"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-3" className="block text-[11px] font-semibold text-slate-600">P/L Máx.</label>
                <input id="screener-panel-3"
                  type="number"
                  step="1"
                  value={maxPe}
                  onChange={(e) => setMaxPe(e.target.value)}
                  placeholder="Ex: 15"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-4" className="block text-[11px] font-semibold text-slate-600">P/VP Máx.</label>
                <input id="screener-panel-4"
                  type="number"
                  step="0.1"
                  value={maxPb}
                  onChange={(e) => setMaxPb(e.target.value)}
                  placeholder="Ex: 1.5"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-5" className="block text-[11px] font-semibold text-slate-600">ROE Mín. (%)</label>
                <input id="screener-panel-5"
                  type="number"
                  step="1"
                  value={minRoe}
                  onChange={(e) => setMinRoe(e.target.value)}
                  placeholder="Ex: 15"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-6" className="block text-[11px] font-semibold text-slate-600">Dív/EBITDA Máx.</label>
                <input id="screener-panel-6"
                  type="number"
                  step="0.5"
                  value={maxDebt}
                  onChange={(e) => setMaxDebt(e.target.value)}
                  placeholder="Ex: 2.5"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-7" className="block text-[11px] font-semibold text-slate-600">Ordenar por</label>
                <select id="screener-panel-7"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="quality_score">Score 4 Pilares</option>
                  <option value="graham_upside_pct">Margem Graham</option>
                  <option value="dividend_yield_pct">Maior DY (%)</option>
                  <option value="pe_ratio">Menor P/L</option>
                  <option value="roe_pct">Maior ROE (%)</option>
                </select>
              </div>
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-3 pr-3 pl-3">Ativo</th>
                    <th className="px-2.5 py-3 text-right">Preço</th>
                    <th className="px-2.5 py-3 text-right">P/L · P/VP</th>
                    <th className="px-2.5 py-3 text-right">ROE / ROIC</th>
                    <th className="px-2.5 py-3 text-right">DY</th>
                    <th className="px-2.5 py-3 text-right">Graham</th>
                    <th className="px-2.5 py-3 text-right">Bazin</th>
                    <th className="px-2.5 py-3 text-center">Score</th>
                    <th className="py-3 pr-3 pl-2.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-sm text-slate-400">
                        Nenhum ativo atende a todos os filtros combinados.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => {
                      const meta = CLASS_META[item.asset_class];
                      const isSelected = selectedXray?.ticker === item.ticker;
                      return (
                        <tr
                          key={item.ticker}
                          onClick={() => setSelectedXray(item)}
                          className={`transition cursor-pointer ${
                            isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-3 pr-3 pl-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900">{item.ticker}</span>
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}>
                                {meta.label.replace(' (B3)', '')}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {item.name} · <span className="text-slate-400">{item.sector}</span>
                            </div>
                          </td>
                          <td className="px-2.5 py-3 text-right font-semibold text-slate-900 tabular-nums">
                            {formatNative(item.price, item.currency)}
                            {item.price_from_catalog && (
                              <span title="Preço de referência do catálogo. Adicione o ativo à carteira e atualize as cotações para usar o preço atual." className="ml-1 text-[10px] font-normal text-slate-500">
                                ref.
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-3 text-right tabular-nums text-slate-700">
                            <div>{item.pe_ratio !== null ? `${formatDecimal(item.pe_ratio, 1)}x` : '—'}</div>
                            <div className="text-[11px] text-slate-400">
                              {item.pb_ratio !== null ? `${formatDecimal(item.pb_ratio, 2)}x` : '—'}
                            </div>
                          </td>
                          <td className="px-2.5 py-3 text-right tabular-nums text-slate-700">
                            <div>{item.roe_pct !== null ? formatPct(item.roe_pct) : '—'}</div>
                            <div className="text-[11px] text-slate-400">
                              {item.roic_pct !== null ? `ROIC ${formatPct(item.roic_pct)}` : '—'}
                            </div>
                          </td>
                          <td className="px-2.5 py-3 text-right font-semibold text-emerald-700 tabular-nums">
                            {item.dividend_yield_pct !== null ? formatPct(item.dividend_yield_pct) : '—'}
                          </td>
                          <td className="px-2.5 py-3 text-right tabular-nums">
                            {item.graham_fair_price !== null ? (
                              <>
                                <div className="font-semibold text-slate-800">
                                  {formatNative(item.graham_fair_price, item.currency)}
                                </div>
                                <div
                                  className={`text-[10px] font-semibold ${
                                    (item.graham_upside_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'
                                  }`}
                                >
                                  {formatPct(item.graham_upside_pct ?? 0, true)}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-2.5 py-3 text-right tabular-nums">
                            {item.bazin_fair_price !== null ? (
                              <>
                                <div className="font-semibold text-slate-800">
                                  {formatNative(item.bazin_fair_price, item.currency)}
                                </div>
                                <div
                                  className={`text-[10px] font-semibold ${
                                    (item.bazin_upside_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'
                                  }`}
                                >
                                  {formatPct(item.bazin_upside_pct ?? 0, true)}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-2.5 py-3 text-center">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                                item.quality_score >= 85
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : item.quality_score >= 75
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {item.quality_score}
                            </span>
                          </td>
                          <td
                            className="py-3 pr-3 pl-2.5 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.in_portfolio ? (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                                <Check className="h-3 w-3" />
                                Carteira
                              </span>
                            ) : (
                              <button
                                onClick={() => handleQuickAdd(item)}
                                disabled={addingTicker === item.ticker}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                              >
                                <PlusCircle className="h-3 w-3" />
                                Estudar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SUB-TAB 2: LABORATÓRIO DE VALUATION (GRAHAM · BAZIN · GORDON · FCD) */}
      {subTab === 'valuation' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Calculadora Fundamentalista de Valuation
                </h2>
                <p className="text-xs text-slate-500">
                  Carregue os dados de um ativo ou insira números do último balanço para estimar o valor intrínseco em 4 métodos clássicos
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-500">Carregar ativo:</span>
                <select
                  aria-label="Carregar indicadores de um ativo"
                  value={valTicker}
                  onChange={(e) => {
                    const found = items.find((i) => i.ticker === e.target.value);
                    if (found) loadIntoValuation(found);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                >
                  {items
                    .filter((i) => i.lpa || i.dpa_12m)
                    .map((i) => (
                      <option key={i.ticker} value={i.ticker}>
                        {i.ticker} — {i.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              <div>
                <label htmlFor="screener-panel-8" className="block text-xs font-semibold text-slate-700">
                  Preço Atual ({valCurrency})
                </label>
                <input id="screener-panel-8"
                  type="number"
                  step="0.01"
                  min={0.01}
                  value={valPrice}
                  onChange={(e) => setValPrice(Math.max(0.01, Number(e.target.value)))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-9" className="block text-xs font-semibold text-slate-700">
                  LPA (Lucro/Ação 12m)
                </label>
                <input id="screener-panel-9"
                  type="number"
                  step="0.01"
                  value={valLpa}
                  onChange={(e) => setValLpa(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-10" className="block text-xs font-semibold text-slate-700">
                  VPA (Patrimônio/Ação)
                </label>
                <input id="screener-panel-10"
                  type="number"
                  step="0.01"
                  value={valVpa}
                  onChange={(e) => setValVpa(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-11" className="block text-xs font-semibold text-slate-700">
                  DPA (Dividendo/Ação 12m)
                </label>
                <input id="screener-panel-11"
                  type="number"
                  step="0.01"
                  min={0}
                  value={valDpa}
                  onChange={(e) => setValDpa(Math.max(0, Number(e.target.value)))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-12" className="block text-xs font-semibold text-slate-700">
                  Yield Alvo Bazin (%)
                </label>
                <input id="screener-panel-12"
                  type="number"
                  step="0.5"
                  min={2}
                  max={18}
                  value={valBazinYield}
                  onChange={(e) => setValBazinYield(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="screener-panel-13" className="block text-xs font-semibold text-slate-700">
                  Constante Graham
                </label>
                <input id="screener-panel-13"
                  type="number"
                  step="0.5"
                  min={10}
                  max={30}
                  value={valGrahamMult}
                  onChange={(e) => setValGrahamMult(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-14" className="block text-xs font-semibold text-slate-700">
                  Taxa Desconto / TMA (%)
                </label>
                <input id="screener-panel-14"
                  type="number"
                  step="0.5"
                  min={5}
                  max={25}
                  value={valDiscountRate}
                  onChange={(e) => setValDiscountRate(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-15" className="block text-xs font-semibold text-slate-700">
                  Crescimento LPA (% a.a.)
                </label>
                <input id="screener-panel-15"
                  type="number"
                  step="0.5"
                  min={-5}
                  max={25}
                  value={valGrowth5y}
                  onChange={(e) => setValGrowth5y(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-16" className="block text-xs font-semibold text-slate-700">
                  Cresc. Perpétuo g (%)
                </label>
                <input id="screener-panel-16"
                  type="number"
                  step="0.25"
                  min={0}
                  max={8}
                  value={valTermGrowth}
                  onChange={(e) => setValTermGrowth(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="screener-panel-17" className="block text-xs font-semibold text-slate-700">
                  Anos Projeção FCD
                </label>
                <input id="screener-panel-17"
                  type="number"
                  min={3}
                  max={10}
                  value={valYears}
                  onChange={(e) => setValYears(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
            </div>
          </div>

          {valResult && (
            <>
              {/* Consensus Verdict Banner */}
              <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <div className="text-xs font-medium text-slate-500">
                      Valor Intrínseco Consensual (Mediana)
                    </div>
                    <div className="mt-1 flex items-baseline gap-3">
                      <span className="text-3xl font-bold text-slate-900 tabular-nums">
                        {valResult.consensus_fair_price !== null
                          ? formatNative(valResult.consensus_fair_price, valCurrency)
                          : '—'}
                      </span>
                      {valResult.consensus_mos_pct !== null && (
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            valResult.consensus_mos_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {formatPct(valResult.consensus_mos_pct, true)} margem de segurança
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${
                      VERDICT_META[valResult.verdict].style
                    }`}
                  >
                    {VERDICT_META[valResult.verdict].label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <div className="text-[10px] text-slate-400">P/L Implícito</div>
                    <div className="font-bold text-slate-800">
                      {valResult.implied_pe !== null ? `${formatDecimal(valResult.implied_pe, 1)}x` : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <div className="text-[10px] text-slate-400">Earnings Yield</div>
                    <div className="font-bold text-slate-800">
                      {valResult.earnings_yield_pct !== null ? formatPct(valResult.earnings_yield_pct) : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <div className="text-[10px] text-slate-400">DY Implícito</div>
                    <div className="font-bold text-emerald-700">
                      {valResult.implied_dy_pct !== null ? formatPct(valResult.implied_dy_pct) : '—'}
                    </div>
                  </div>
                  {matchingChecklistForVal && valResult.consensus_fair_price && (
                    <button
                      onClick={handleApplyConsensusToChecklist}
                      className="rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      Aplicar como Preço-Teto ({valTicker})
                    </button>
                  )}
                </div>
              </div>

              {/* 4 Model Cards */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {valResult.models.map((mod) => {
                  const mosPos = (mod.margin_of_safety_pct ?? -1) >= 0;
                  return (
                    <div
                      key={mod.model}
                      className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">{mod.label}</h3>
                          <code className="mt-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                            {mod.formula}
                          </code>
                        </div>
                        {valLoading && <span className="text-[11px] text-slate-400">...</span>}
                      </div>

                      <div className="mt-4 flex items-baseline justify-between">
                        <span className="text-2xl font-bold text-slate-900 tabular-nums">
                          {mod.fair_price !== null ? formatNative(mod.fair_price, valCurrency) : '—'}
                        </span>
                        {mod.margin_of_safety_pct !== null && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                              mosPos
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {formatPct(mod.margin_of_safety_pct, true)} vs. atual
                          </span>
                        )}
                      </div>

                      <p className="mt-3 text-xs leading-relaxed text-slate-500">{mod.note}</p>
                    </div>
                  );
                })}
              </div>

              {/* Reverse DCF + 5x5 Sensitivity Matrix */}
              {(valResult.reverse_dcf || (valResult.sensitivity_matrix && valResult.sensitivity_matrix.length > 0)) && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  {valResult.reverse_dcf && (
                    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-5">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-blue-600">
                        DCF Reverso (Expectativa Implícita de Mercado)
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-bold text-slate-900 tabular-nums">
                          {valResult.reverse_dcf.implied_growth_5y_pct !== null
                            ? `${formatDecimal(valResult.reverse_dcf.implied_growth_5y_pct, 1)}% a.a.`
                            : 'N/D'}
                        </span>
                        <span className="text-xs text-slate-500">crescimento embutido (5a)</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        {valResult.reverse_dcf.verdict}
                      </p>
                      <div className="mt-3 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500 tabular-nums">
                        Premissas: TMA de <strong>{formatDecimal(valResult.reverse_dcf.discount_rate_pct, 1)}%</strong> e perpetuidade de{' '}
                        <strong>{formatDecimal(valResult.reverse_dcf.terminal_growth_pct, 1)}%</strong>. Compare com o CAGR histórico da empresa para avaliar se o mercado está otimista ou conservador.
                      </div>
                    </div>
                  )}

                  {valResult.sensitivity_matrix && valResult.sensitivity_matrix.length > 0 && (() => {
                    const keVals = Array.from(new Set(valResult.sensitivity_matrix.map((c) => c.discount_rate_pct)));
                    const gVals = Array.from(new Set(valResult.sensitivity_matrix.map((c) => c.terminal_growth_pct)));
                    return (
                      <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">
                              Matriz de Sensibilidade FCD (TMA × Perpetuidade g)
                            </h3>
                            <p className="text-[11px] text-slate-500">
                              Preço justo e potencial de valorização vs. preço atual ({formatNative(valResult.current_price, valCurrency)})
                            </p>
                          </div>
                        </div>
                        <table className="w-full border-collapse text-center text-xs tabular-nums">
                          <thead>
                            <tr className="text-[10px] font-bold uppercase text-slate-500">
                              <th className="p-1.5 text-left">TMA \ g</th>
                              {gVals.map((g) => (
                                <th key={g} className="p-1.5">g {formatDecimal(g, 1)}%</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {keVals.map((ke) => (
                              <tr key={ke} className="border-t border-slate-100">
                                <td className="p-1.5 text-left font-bold text-slate-700">{formatDecimal(ke, 1)}%</td>
                                {gVals.map((g) => {
                                  const cell = valResult.sensitivity_matrix?.find(
                                    (c) => c.discount_rate_pct === ke && c.terminal_growth_pct === g
                                  );
                                  const up = cell?.upside_pct;
                                  const cls =
                                    up == null
                                      ? 'bg-slate-50 text-slate-400'
                                      : up >= 15
                                        ? 'bg-emerald-50 text-emerald-800 font-bold'
                                        : up >= 0
                                          ? 'bg-emerald-50/40 text-emerald-700'
                                          : up >= -15
                                            ? 'bg-amber-50/70 text-amber-800'
                                            : 'bg-rose-50 text-rose-700';
                                  return (
                                    <td key={`${ke}-${g}`} className={`rounded p-1.5 ${cls}`}>
                                      {cell?.fair_price != null ? (
                                        <>
                                          <div>{formatNative(cell.fair_price, valCurrency)}</div>
                                          <div className="text-[10px] opacity-80">
                                            {up != null ? formatPct(up, true) : ''}
                                          </div>
                                        </>
                                      ) : (
                                        '—'
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 3: CADERNO DE TESE & PREÇO-TETO */}
      {subTab === 'checklists' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left asset list */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs lg:col-span-4">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BookOpenCheck className="h-4 w-4 text-blue-600" />
              Ativos da Carteira
            </h3>
            <div className="space-y-1.5">
              {checklists.map((ck) => {
                const selected = ck.asset_id === selectedId;
                return (
                  <button
                    key={ck.asset_id}
                    onClick={() => selectChecklist(ck)}
                    className={`flex w-full items-center justify-between rounded-xl border p-3 text-left transition cursor-pointer ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-100 bg-slate-50/70 text-slate-800 hover:border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold">{ck.ticker}</div>
                      <div className={`truncate text-[11px] ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                        {ck.name}
                      </div>
                    </div>
                    <div className="ml-2 text-right tabular-nums">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          selected
                            ? 'bg-white/15 text-white'
                            : ck.checklist_score >= 4
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {ck.checklist_score}/5
                      </span>
                      {ck.margin_of_safety_pct !== null && (
                        <div
                          className={`mt-0.5 text-[10px] font-semibold ${
                            selected
                              ? 'text-slate-200'
                              : ck.margin_of_safety_pct >= 0
                                ? 'text-emerald-600'
                                : 'text-rose-600'
                          }`}
                        >
                          MoS {formatPct(ck.margin_of_safety_pct, true)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right editor */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs lg:col-span-8">
            {activeChecklist ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-bold text-slate-900">{activeChecklist.ticker}</h3>
                      <span className="text-xs text-slate-500">{activeChecklist.name}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      Preço atual:{' '}
                      <strong className="text-slate-900">
                        {formatNative(activeChecklist.current_price_native, activeChecklist.currency)}
                      </strong>{' '}
                      · Nota na classe: <strong className="text-slate-900">{activeChecklist.target_score}/10</strong>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-500">Convicção Fundamentalista</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums">{draftScore} / 5</div>
                  </div>
                </div>

                {/* Fundamental reference strip if available in catalog */}
                {activeChecklistFund && (
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-blue-100 bg-blue-50/40 p-3 text-xs sm:grid-cols-5">
                    <div>
                      <span className="text-[10px] text-slate-500">Score 4 Pilares</span>
                      <div className="font-bold text-slate-900 tabular-nums">
                        {activeChecklistFund.quality_score}/100
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">P/L · P/VP</span>
                      <div className="font-bold text-slate-900 tabular-nums">
                        {activeChecklistFund.pe_ratio ? `${activeChecklistFund.pe_ratio}x` : '—'} ·{' '}
                        {activeChecklistFund.pb_ratio ? `${activeChecklistFund.pb_ratio}x` : '—'}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">ROE / DY</span>
                      <div className="font-bold text-slate-900 tabular-nums">
                        {activeChecklistFund.roe_pct ? formatPct(activeChecklistFund.roe_pct) : '—'} /{' '}
                        {activeChecklistFund.dividend_yield_pct ? formatPct(activeChecklistFund.dividend_yield_pct) : '—'}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">Ref. Graham</span>
                      <div className="font-bold text-blue-700 tabular-nums">
                        {activeChecklistFund.graham_fair_price
                          ? formatNative(activeChecklistFund.graham_fair_price, activeChecklistFund.currency)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">Ref. Bazin</span>
                      <div className="font-bold text-emerald-700 tabular-nums">
                        {activeChecklistFund.bazin_fair_price
                          ? formatNative(activeChecklistFund.bazin_fair_price, activeChecklistFund.currency)
                          : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {/* 5 Fundamentalist Checklist criteria */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    {
                      label: 'Vantagem competitiva (Moat / ROIC > WACC)',
                      sub: 'Posição dominante, poder de preço ou imóveis/contratos de primeira linha.',
                      checked: moatOk,
                      set: setMoatOk,
                    },
                    {
                      label: 'Saúde financeira (Dív.Líq/EBITDA < 2,5x)',
                      sub: 'Endividamento sustentável, boa liquidez ou vacância controlada.',
                      checked: debtOk,
                      set: setDebtOk,
                    },
                    {
                      label: 'Valuation & Margem de Segurança (≥ 15%)',
                      sub: 'Preço atual abaixo do valor intrínseco estimado (Graham/Bazin/FCD).',
                      checked: valuationOk,
                      set: setValuationOk,
                    },
                    {
                      label: 'Governança & Alinhamento (Novo Mercado / Gestão)',
                      sub: 'Histórico íntegro de alocação de capital e respeito aos minoritários.',
                      checked: governanceOk,
                      set: setGovernanceOk,
                    },
                    {
                      label: 'Papel claro na diversificação da carteira',
                      sub: 'Contribui para descorrelação, renda, proteção cambial ou crescimento.',
                      checked: fitOk,
                      set: setFitOk,
                    },
                  ].map((crit) => (
                    <label
                      key={crit.label}
                      className={`flex items-start gap-2.5 rounded-xl border p-3 transition cursor-pointer ${
                        crit.checked
                          ? 'border-emerald-200 bg-emerald-50/50 text-emerald-950'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={crit.checked}
                        onChange={(e) => crit.set(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      <div>
                        <div className="text-xs font-semibold">{crit.label}</div>
                        <div className="mt-0.5 text-[10px] opacity-75">{crit.sub}</div>
                      </div>
                    </label>
                  ))}
                </div>

                {/* Fair price + 1-click Graham/Bazin fill + Margin of Safety */}
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="screener-panel-18" className="block text-xs font-semibold text-slate-700">
                      Preço-Teto / Preço Justo ({activeChecklist.currency})
                    </label>
                    <input id="screener-panel-18"
                      type="number"
                      step="any"
                      min={0}
                      value={fairPrice}
                      onChange={(e) => setFairPrice(e.target.value)}
                      placeholder="Ex: 55.00"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                    {activeChecklistFund && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {activeChecklistFund.graham_fair_price && (
                          <button
                            type="button"
                            onClick={() => setFairPrice(String(activeChecklistFund.graham_fair_price))}
                            className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
                          >
                            Usar Graham ({formatNative(activeChecklistFund.graham_fair_price, activeChecklistFund.currency)})
                          </button>
                        )}
                        {activeChecklistFund.bazin_fair_price && (
                          <button
                            type="button"
                            onClick={() => setFairPrice(String(activeChecklistFund.bazin_fair_price))}
                            className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          >
                            Usar Bazin ({formatNative(activeChecklistFund.bazin_fair_price, activeChecklistFund.currency)})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col justify-center">
                    <span className="text-xs font-medium text-slate-500">
                      Margem de Segurança Calculada
                    </span>
                    {draftMos !== null ? (
                      <div
                        className={`mt-1 text-xl font-bold tabular-nums ${
                          draftMos >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {formatPct(draftMos, true)}{' '}
                        <span className="text-xs font-medium">
                          {draftMos >= 15
                            ? '(Margem sólida — abaixo do preço-teto)'
                            : draftMos >= 0
                              ? '(Próximo ao preço justo)'
                              : '(Acima do preço-teto)'}
                        </span>
                      </div>
                    ) : (
                      <span className="mt-1 text-xs text-slate-400">
                        Informe um preço-teto ou clique em Graham/Bazin para calcular o desconto.
                      </span>
                    )}
                  </div>
                </div>

                {/* Thesis & Risks */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="screener-panel-19" className="block text-xs font-semibold text-slate-700">
                      Tese de Investimento (Por que sou sócio?)
                    </label>
                    <textarea id="screener-panel-19"
                      rows={4}
                      value={thesisNotes}
                      onChange={(e) => setThesisNotes(e.target.value)}
                      placeholder="Vantagens competitivas, drivers de lucro, dividendos..."
                      className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="screener-panel-20" className="block text-xs font-semibold text-slate-700">
                      Riscos &amp; Gatilhos de Saída (Quando vender?)
                    </label>
                    <textarea id="screener-panel-20"
                      rows={4}
                      value={risksNotes}
                      onChange={(e) => setRisksNotes(e.target.value)}
                      placeholder="Perda de vantagem competitiva, aumento de alavancagem, quebra de governança..."
                      className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  {savedBanner ? (
                    <span className="text-xs font-semibold text-emerald-600">{savedBanner}</span>
                  ) : (
                    <span />
                  )}
                  <button
                    onClick={handleSaveChecklist}
                    disabled={savingCk}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingCk ? 'Salvando...' : 'Salvar Estudo'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-sm text-slate-400">
                Selecione um ativo à esquerda para editar sua tese e checklist.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
