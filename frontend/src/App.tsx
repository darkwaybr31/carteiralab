import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Calculator,
  ClipboardCheck,
  Coins,
  Compass,
  Database,
  Filter,
  FlaskConical,
  Globe,
  Landmark,
  Moon,
  Newspaper,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  Sun,
  Terminal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api } from './api/client';
import { AllocationCharts } from './components/AllocationCharts';
import { AssetModal } from './components/AssetModal';
import { BackupModal } from './components/BackupModal';
import { HoldingsTable } from './components/HoldingsTable';
import { KpiCards } from './components/KpiCards';
import type { StudySubTab } from './components/ScreenerPanel';
import { B3ReconcileModal } from './components/B3ReconcileModal';
import { CorporateEventsNotice } from './components/CorporateEventsNotice';
import { TransactionModal, type TransactionPrefill } from './components/TransactionModal';
import { TransactionsPanel } from './components/TransactionsPanel';

const DividendsPanel = lazy(() =>
  import('./components/DividendsPanel').then((m) => ({ default: m.DividendsPanel }))
);
const GovernancePanel = lazy(() =>
  import('./components/GovernancePanel').then((m) => ({ default: m.GovernancePanel }))
);
const NewsPanel = lazy(() =>
  import('./components/NewsPanel').then((m) => ({ default: m.NewsPanel }))
);
const OpenBBTestPanel = lazy(() =>
  import('./components/OpenBBTestPanel').then((m) => ({ default: m.OpenBBTestPanel }))
);
const PerformancePanel = lazy(() =>
  import('./components/PerformancePanel').then((m) => ({ default: m.PerformancePanel }))
);
const RebalancerPanel = lazy(() =>
  import('./components/RebalancerPanel').then((m) => ({ default: m.RebalancerPanel }))
);
const RiskPanel = lazy(() =>
  import('./components/RiskPanel').then((m) => ({ default: m.RiskPanel }))
);
const ScreenerPanel = lazy(() =>
  import('./components/ScreenerPanel').then((m) => ({ default: m.ScreenerPanel }))
);
const SimulatorPanel = lazy(() =>
  import('./components/SimulatorPanel').then((m) => ({ default: m.SimulatorPanel }))
);
const TaxesPanel = lazy(() =>
  import('./components/TaxesPanel').then((m) => ({ default: m.TaxesPanel }))
);
const TerminalWorkspace = lazy(() =>
  import('./components/TerminalWorkspace').then((m) => ({ default: m.TerminalWorkspace }))
);
import type {
  AllocationTargetItem,
  AssetCreatePayload,
  AssetUpdatePayload,
  HoldingPosition,
  PortfolioSummary,
  RebalanceSuggestion,
  TransactionCreatePayload,
  TransactionItem,
  TransactionUpdatePayload,
} from './types';

type SectionKey = 'carteira' | 'analises' | 'estudos' | 'mercado';
type SubTabKey =
  | 'overview'
  | 'rebalance'
  | 'transactions'
  | 'taxes'
  | 'governance'
  | 'performance'
  | 'risk'
  | 'dividends'
  | 'screener'
  | 'valuation'
  | 'checklists'
  | 'openbb'
  | 'news'
  | 'simulator';

const NAV_SECTIONS: Array<{
  key: SectionKey;
  label: string;
  icon: typeof Wallet;
  defaultSubTab: SubTabKey;
  subTabs: Array<{ key: SubTabKey; label: string; icon: typeof Wallet }>;
}> = [
  {
    key: 'carteira',
    label: 'Carteira',
    icon: Wallet,
    defaultSubTab: 'overview',
    subTabs: [
      { key: 'overview', label: 'Visão Geral', icon: BarChart3 },
      { key: 'rebalance', label: 'Rebalanceamento', icon: Calculator },
      { key: 'transactions', label: 'Extrato', icon: ArrowLeftRight },
      { key: 'taxes', label: 'Impostos & IRPF', icon: Landmark },
      { key: 'governance', label: 'IPS & Diário', icon: ShieldCheck },
    ],
  },
  {
    key: 'analises',
    label: 'Análises',
    icon: Activity,
    defaultSubTab: 'performance',
    subTabs: [
      { key: 'performance', label: 'Performance', icon: Activity },
      { key: 'risk', label: 'Risco & Diversificação', icon: ShieldCheck },
      { key: 'dividends', label: 'Proventos', icon: Coins },
    ],
  },
  {
    key: 'estudos',
    label: 'Estudos',
    icon: BookOpen,
    defaultSubTab: 'screener',
    subTabs: [
      { key: 'screener', label: 'Screener & Raio-X', icon: Filter },
      { key: 'valuation', label: 'Valuation (Graham · Bazin · FCD)', icon: Scale },
      { key: 'checklists', label: 'Tese & Preço-Teto', icon: ClipboardCheck },
      { key: 'openbb', label: 'OpenBB Lab', icon: FlaskConical },
    ],
  },
  {
    key: 'mercado',
    label: 'Mercado & Futuro',
    icon: Globe,
    defaultSubTab: 'news',
    subTabs: [
      { key: 'news', label: 'Notícias do Mercado', icon: Newspaper },
      { key: 'simulator', label: 'Simulador FIRE', icon: Compass },
    ],
  },
];

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [terminalMode, setTerminalMode] = useState<boolean>(false);
  const [activeSection, setActiveSection] = useState<SectionKey>('carteira');
  const [activeSubTab, setActiveSubTab] = useState<SubTabKey>('overview');

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('carteiralab-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('carteiralab-theme', 'light');
    }
  }, [darkMode]);

  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [editingHolding, setEditingHolding] = useState<HoldingPosition | null>(null);
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);
  const [txPrefill, setTxPrefill] = useState<TransactionPrefill | null>(null);

  const currentSectionObj =
    NAV_SECTIONS.find((s) => s.key === activeSection) ?? NAV_SECTIONS[0];

  const handleSelectSection = (sectionKey: SectionKey) => {
    const target = NAV_SECTIONS.find((s) => s.key === sectionKey);
    if (!target) return;
    setActiveSection(sectionKey);
    if (!target.subTabs.some((t) => t.key === activeSubTab)) {
      setActiveSubTab(target.defaultSubTab);
    }
  };

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), msg.length > 80 ? 9000 : 4000);
  };

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [sumData, txData] = await Promise.all([api.getSummary(), api.getTransactions()]);
      setSummary(sumData);
      setTransactions(txData);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar à API. Verifique se o backend FastAPI está rodando.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Built-in value: no source has answered yet
  const isReference = (key: string) => summary?.indicators.sources[key] === 'fallback';

  const handleRefreshQuotes = async () => {
    setRefreshing(true);
    try {
      const res = await api.refreshQuotes();
      await loadAll();
      const stale = [...res.failed_sources, ...res.failed_assets];
      showToast(
        `Atualizados ${res.updated_assets} ativos (${res.history_points_saved} registros salvos).` +
          (stale.length > 0 ? ` Sem resposta para ${stale.join(', ')}: os valores anteriores foram mantidos.` : '')
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar cotações.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleResetSeed = async () => {
    if (!window.confirm('Restaurar a carteira de estudo padrão? Seus dados atuais serão substituídos. Uma cópia deles será salva em Backup.')) {
      return;
    }
    try {
      const res = await api.resetSeed();
      await loadAll();
      showToast(
        res.backup
          ? 'Carteira de estudo restaurada. A anterior está salva em Backup.'
          : 'Carteira de estudo restaurada com sucesso.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao restaurar a carteira de estudo.');
    }
  };

  const handleSaveTargets = async (targets: AllocationTargetItem[]) => {
    await api.updateTargets(targets);
    await loadAll();
    showToast('Metas estratégicas atualizadas.');
  };

  const handleCreateAsset = async (payload: AssetCreatePayload) => {
    await api.createAsset(payload);
    await loadAll();
    showToast(`Ativo ${payload.ticker} cadastrado.`);
  };

  const handleUpdateAsset = async (assetId: number, payload: AssetUpdatePayload) => {
    await api.updateAsset(assetId, payload);
    await loadAll();
    showToast('Ativo atualizado.');
  };

  const handleUpdateScore = async (assetId: number, score: number) => {
    await api.updateAsset(assetId, { target_score: score });
    await loadAll();
  };

  const handleDeleteAsset = async (assetId: number, ticker: string) => {
    if (!window.confirm(`Excluir o ativo ${ticker} e todas as suas transações?`)) return;
    try {
      await api.deleteAsset(assetId);
      await loadAll();
      showToast(`Ativo ${ticker} removido.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir o ativo.');
    }
  };

  const handleCreateTransaction = async (payload: TransactionCreatePayload) => {
    const saved = await api.createTransaction(payload);
    await loadAll();
    showToast(saved.price_warning ?? 'Transação registrada.');
  };

  const handleUpdateTransaction = async (txId: number, payload: TransactionUpdatePayload) => {
    const saved = await api.updateTransaction(txId, payload);
    await loadAll();
    showToast(saved.price_warning ?? 'Transação atualizada.');
  };

  const handleDeleteTransaction = async (txId: number) => {
    if (!window.confirm('Excluir esta transação?')) return;
    try {
      await api.deleteTransaction(txId);
      await loadAll();
      showToast('Transação excluída.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir a transação.');
    }
  };

  const handleRegisterSuggestion = (s: RebalanceSuggestion) => {
    const holding = summary?.holdings.find((h) => h.asset_id === s.asset_id);
    const isRf = s.asset_class === 'renda_fixa';
    setTxPrefill({
      asset_id: s.asset_id,
      tx_type: 'buy',
      quantity: isRf ? s.suggested_amount_brl : s.estimated_units,
      unit_price: isRf ? 1 : holding?.current_price_native ?? s.unit_price_brl,
      notes: 'Aporte de rebalanceamento mensal',
    });
    setTxModalOpen(true);
  };

  const isStudySubTab = (tab: SubTabKey): tab is StudySubTab =>
    tab === 'screener' || tab === 'valuation' || tab === 'checklists';

  // Dedicated Separate Bloomberg-style Terminal Mode (connected to live portfolio)
  if (terminalMode && summary) {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#06090f] font-mono text-xs text-amber-500">
              INICIALIZANDO CARTEIRALAB // TERMINAL...
            </div>
          }
        >
          <TerminalWorkspace
            summary={summary}
            portfolioVersion={version}
            onExit={() => setTerminalMode(false)}
            onOpenTransaction={(prefill) => {
              setTxPrefill(prefill);
              setTxModalOpen(true);
            }}
            onQuickAddAsset={handleCreateAsset}
            onPortfolioUpdated={loadAll}
            onNotify={showToast}
          />
        </Suspense>

        {toast && (
          <div className="fixed right-5 bottom-5 z-50 rounded-xl bg-amber-500 px-4 py-3 font-mono text-xs font-bold text-slate-950 shadow-lg">
            {toast}
          </div>
        )}

        {txModalOpen && (
          <TransactionModal
            holdings={summary.holdings}
            usdBrl={summary.indicators.usd_brl}
            prefill={txPrefill}
            onClose={() => {
              setTxModalOpen(false);
              setTxPrefill(null);
            }}
            onCreate={handleCreateTransaction}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Header & Centered Hierarchical Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        {/* Row 1: Brand, Macro Indicators, Global Actions */}
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900">CarteiraLab</h1>
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Estudo &amp; Gestão
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Laboratório Multiativo de Carteira
              </p>
            </div>
          </div>

          {/* Macro indicators */}
          {summary && (
            <div className="hidden items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 tabular-nums xl:flex">
              <span>
                USD/BRL:{' '}
                <strong className="text-slate-900">
                  R$ {summary.indicators.usd_brl.toFixed(2).replace('.', ',')}
                  {isReference('USD_BRL') && ' (ref.)'}
                </strong>
              </span>
              <span className="text-slate-300">|</span>
              <span>
                CDI:{' '}
                <strong className="text-slate-900">
                  {summary.indicators.cdi_annual.toFixed(2).replace('.', ',')}% a.a.
                  {isReference('CDI_ANNUAL') && ' (ref.)'}
                </strong>
              </span>
              <span className="text-slate-300">|</span>
              <span>
                IPCA 12m:{' '}
                <strong className="text-slate-900">
                  {summary.indicators.ipca_annual.toFixed(2).replace('.', ',')}%
                  {isReference('IPCA_ANNUAL') && ' (ref.)'}
                </strong>
              </span>
            </div>
          )}

          {/* Global Action buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setTerminalMode(true)}
              disabled={!summary}
              title="Abrir CarteiraLab Terminal (OpenBB + Gráficos estilo Bloomberg)"
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 font-mono text-xs font-extrabold text-slate-950 shadow-xs transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5" />
              Terminal
            </button>
            <button
              onClick={() => setDarkMode((prev) => !prev)}
              title={darkMode ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
              aria-label={darkMode ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              {darkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              onClick={() => setBackupModalOpen(true)}
              title="Backup e restauração dos dados"
              aria-label="Backup e restauração dos dados"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <Database className="h-4 w-4" />
            </button>
            <button
              onClick={handleResetSeed}
              title="Restaurar carteira fictícia de estudo"
              className="hidden items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 sm:inline-flex cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={handleRefreshQuotes}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
            <button
              onClick={() => {
                setEditingHolding(null);
                setAssetModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Ativo
            </button>
            <button
              onClick={() => {
                setTxPrefill(null);
                setTxModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Transação
            </button>
          </div>
        </div>

        {/* Row 2: Centered Primary Menu */}
        <div className="border-t border-slate-100 bg-white">
          <div className="mx-auto flex max-w-7xl justify-center px-4 py-2 sm:px-6">
            <nav
              aria-label="Menu principal"
              className="inline-flex flex-wrap items-center justify-center gap-1 rounded-2xl bg-slate-100/90 p-1"
            >
              {NAV_SECTIONS.map((section) => {
                const Icon = section.icon;
                const active = activeSection === section.key;
                return (
                  <button
                    key={section.key}
                    onClick={() => handleSelectSection(section.key)}
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {section.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Row 3: Centered Sub-tabs for Active Section */}
        <div className="border-t border-slate-100 bg-slate-50/70">
          <div className="mx-auto flex max-w-7xl justify-center px-4 sm:px-6">
            <nav
              aria-label="Sub-abas"
              className="-mb-px flex flex-wrap items-center justify-center gap-6"
            >
              {currentSectionObj.subTabs.map((sub) => {
                const Icon = sub.icon;
                const active = activeSubTab === sub.key;
                return (
                  <button
                    key={sub.key}
                    onClick={() => setActiveSubTab(sub.key)}
                    className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {sub.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      {/* Toast notification */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 rounded-xl bg-slate-900 px-4 py-3 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {loading ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">
            Carregando carteira...
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            <p className="font-semibold">Erro ao carregar dados</p>
            <p className="mt-1 text-xs">{error}</p>
            <button
              onClick={loadAll}
              className="mt-3 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        ) : summary ? (
          <Suspense
            fallback={
              <div className="flex h-48 items-center justify-center text-xs text-slate-500">
                Carregando módulo...
              </div>
            }
          >
            <div className="space-y-5">
            {(activeSubTab === 'overview' || activeSubTab === 'transactions' || activeSubTab === 'performance') && (
              <CorporateEventsNotice
                portfolioVersion={version}
                onNotify={showToast}
                onRegister={(event) => {
                  setTxPrefill({
                    asset_id: event.asset_id,
                    tx_type: event.suggested_type,
                    trade_date: event.event_date,
                    quantity: event.suggested_quantity,
                    unit_price: 0,
                    notes:
                      event.suggested_type === 'bonus'
                        ? 'Bonificação: confira o custo atribuído pela empresa'
                        : 'Desdobramento / grupamento',
                  });
                  setTxModalOpen(true);
                }}
              />
            )}

            {activeSubTab === 'overview' && (
              <>
                <KpiCards summary={summary} />
                <AllocationCharts
                  byClass={summary.by_class}
                  onSaveTargets={handleSaveTargets}
                />
                <HoldingsTable
                  holdings={summary.holdings}
                  onEditAsset={(h) => {
                    setEditingHolding(h);
                    setAssetModalOpen(true);
                  }}
                  onUpdateScore={handleUpdateScore}
                  onDeleteAsset={handleDeleteAsset}
                />
              </>
            )}

            {activeSubTab === 'rebalance' && (
              <RebalancerPanel
                portfolioVersion={version}
                onRegisterSuggestion={handleRegisterSuggestion}
              />
            )}

            {activeSubTab === 'transactions' && (
              <TransactionsPanel
                transactions={transactions}
                onOpenReconcile={() => setReconcileOpen(true)}
                onEditTransaction={(tx) => {
                  setEditingTx(tx);
                  setTxModalOpen(true);
                }}
                onDeleteTransaction={handleDeleteTransaction}
                onImportedB3={async (msg) => {
                  await loadAll();
                  showToast(msg);
                }}
              />
            )}

            {activeSubTab === 'taxes' && (
              <TaxesPanel portfolioVersion={version} onNotify={showToast} />
            )}

            {activeSubTab === 'governance' && (
              <GovernancePanel
                portfolioVersion={version}
                holdings={summary.holdings}
                onNotify={showToast}
              />
            )}

            {activeSubTab === 'performance' && (
              <PerformancePanel
                portfolioVersion={version}
                onRefreshQuotes={handleRefreshQuotes}
              />
            )}

            {activeSubTab === 'risk' && <RiskPanel portfolioVersion={version} />}

            {activeSubTab === 'dividends' && (
              <DividendsPanel
                portfolioVersion={version}
                onAddDividend={(assetId) => {
                  const target =
                    summary.holdings.find((h) => h.asset_id === assetId) ?? summary.holdings[0];
                  setTxPrefill(
                    target
                      ? {
                          asset_id: target.asset_id,
                          tx_type: 'dividend',
                          quantity: target.quantity > 0 ? target.quantity : 1,
                          unit_price: 0.5,
                          notes: 'Provento recebido',
                        }
                      : null
                  );
                  setTxModalOpen(true);
                }}
              />
            )}

            {isStudySubTab(activeSubTab) && (
              <ScreenerPanel
                activeSubTab={activeSubTab}
                onSubTabChange={(next) => {
                  setActiveSection('estudos');
                  setActiveSubTab(next);
                }}
                portfolioVersion={version}
                onQuickAddAsset={handleCreateAsset}
                onChecklistSaved={loadAll}
              />
            )}

            {activeSubTab === 'openbb' && <OpenBBTestPanel />}

            {activeSubTab === 'news' && (
              <NewsPanel portfolioVersion={version} onNotify={showToast} />
            )}

            {activeSubTab === 'simulator' && (
              <SimulatorPanel summary={summary} portfolioVersion={version} />
            )}
            </div>
          </Suspense>
        ) : null}
      </main>

      {/* Modals */}
      {backupModalOpen && (
        <BackupModal
          onClose={() => setBackupModalOpen(false)}
          onRestored={async () => {
            await loadAll();
            setBackupModalOpen(false);
            showToast('Backup restaurado. Os dados anteriores foram salvos em Backup.');
          }}
        />
      )}

      {assetModalOpen && (
        <AssetModal
          editingHolding={editingHolding}
          onClose={() => {
            setAssetModalOpen(false);
            setEditingHolding(null);
          }}
          onCreate={handleCreateAsset}
          onUpdate={handleUpdateAsset}
        />
      )}

      {reconcileOpen && (
        <B3ReconcileModal
          portfolioVersion={version}
          onClose={() => setReconcileOpen(false)}
          onRegister={(row) => {
            if (row.asset_id === null || row.suggested_type === null) return;
            setTxPrefill({
              asset_id: row.asset_id,
              tx_type: row.suggested_type,
              // Empty on purpose: today's date would put the trade in the wrong tax month
              trade_date: row.suggested_date ?? '',
              quantity: row.suggested_quantity ?? undefined,
              // The statement has no trade price either: both come from the trade note
              unit_price: row.suggested_type === 'buy' || row.suggested_type === 'sell' ? undefined : 0,
              blank_price: true,
              notes: 'Ajuste após conferência com a B3',
            });
            setTxModalOpen(true);
          }}
        />
      )}

      {txModalOpen && summary && (
        <TransactionModal
          holdings={summary.holdings}
          usdBrl={summary.indicators.usd_brl}
          prefill={txPrefill}
          editing={editingTx}
          onUpdate={handleUpdateTransaction}
          onClose={() => {
            setTxModalOpen(false);
            setTxPrefill(null);
            setEditingTx(null);
          }}
          onCreate={handleCreateTransaction}
        />
      )}
    </div>
  );
}
