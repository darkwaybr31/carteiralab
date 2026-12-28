import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Database, Eye, EyeOff, FileUp, Moon, Plus, RefreshCw, Search, Sun, TrendingUp } from 'lucide-react';
import { api } from './api/client';
import { AllocationCharts } from './components/AllocationCharts';
import { AreaTabs, BottomBar, Sidebar, type NavBadges } from './components/AppNavigation';
import { AssetModal } from './components/AssetModal';
import { BackupModal } from './components/BackupModal';
import { HomePage } from './components/HomePage';
import { HoldingsTable } from './components/HoldingsTable';
import { KpiCards } from './components/KpiCards';
import { B3ReconcileModal } from './components/B3ReconcileModal';
import { CorporateEventsNotice } from './components/CorporateEventsNotice';
import { SettingsPanel } from './components/SettingsPanel';
import { TransactionModal, type TransactionPrefill } from './components/TransactionModal';
import { TransactionsPanel } from './components/TransactionsPanel';

const AnnouncementsPage = lazy(() =>
  import('./components/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage }))
);
const AssetPage = lazy(() =>
  import('./components/AssetPage').then((m) => ({ default: m.AssetPage }))
);
const BrokersPage = lazy(() =>
  import('./components/BrokersPage').then((m) => ({ default: m.BrokersPage }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const DividendsPanel = lazy(() =>
  import('./components/DividendsPanel').then((m) => ({ default: m.DividendsPanel }))
);
const FixedIncomePage = lazy(() =>
  import('./components/FixedIncomePage').then((m) => ({ default: m.FixedIncomePage }))
);
const GoalsPage = lazy(() =>
  import('./components/GoalsPage').then((m) => ({ default: m.GoalsPage }))
);
const GovernancePanel = lazy(() =>
  import('./components/GovernancePanel').then((m) => ({ default: m.GovernancePanel }))
);
const ExplorePage = lazy(() =>
  import('./components/ExplorePage').then((m) => ({ default: m.ExplorePage }))
);
const MarketPage = lazy(() =>
  import('./components/MarketPage').then((m) => ({ default: m.MarketPage }))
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
  HomeData,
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

import { useRoute } from './hooks/useRoute';
import { pageHref, terminalHref, type NavContext } from './utils/navigation';
import { setValuesHidden, valuesHidden } from './utils/privacy';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const { route, navigate } = useRoute();
  const activePage = route.kind === 'page' ? route.page.key : null;
  const pageTitle = route.kind === 'page' ? route.page.label : route.kind === 'asset' ? route.ticker : 'Terminal';
  const lastPageHref = useRef(pageHref('home')); // where "leave the Terminal" goes
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [home, setHome] = useState<HomeData | null>(null);
  const [homeFailed, setHomeFailed] = useState(false);
  const [hideValues, setHideValues] = useState(valuesHidden);
  const [governanceCounts, setGovernanceCounts] = useState({ alerts: 0, reviews: 0 });

  useEffect(() => {
    document.title = `${pageTitle} · CarteiraLab`;
    if (route.kind !== 'terminal') {
      lastPageHref.current = window.location.hash;
      window.scrollTo(0, 0);
    }
  }, [route, pageTitle]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      // Never over an open form: leaving the page would lose what was typed
      if (!document.querySelector('[role="dialog"]')) setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  // Settings and assets outside the portfolio keep the side of the app where the user was
  const lastContext = useRef<NavContext>('carteira');
  const heldAsset = route.kind === 'asset' && summary?.holdings.some((h) => h.ticker.toUpperCase() === route.ticker);
  const context: NavContext =
    (route.kind === 'page' ? route.area.context : heldAsset ? 'carteira' : route.kind === 'asset' ? 'mercado' : null) ?? lastContext.current;
  useEffect(() => {
    lastContext.current = context;
  }, [context]);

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

  // The Terminal keeps its address up to date without filling the Back history
  const handleTerminalLocation = useCallback(
    (href: string) => navigate(href, true),
    [navigate]
  );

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

  // Refreshed when the portfolio changes and whenever the home screen is opened
  const onHome = activePage === 'home';
  const loadHome = useCallback(() => {
    setHomeFailed(false);
    api.getHome().then(
      (data) => {
        setHome(data);
        setGovernanceCounts({
          alerts: data.tasks.filter((t) => t.kind === 'alerta').length,
          reviews: data.tasks.filter((t) => t.kind === 'revisao').length,
        });
      },
      () => setHomeFailed(true)
    );
  }, []);
  useEffect(() => {
    if (version > 0) loadHome();
  }, [version, onHome, loadHome]);

  // Alerts and reviews have counters of their own
  const otherTasks = home?.tasks.filter((t) => t.severity !== 'info' && t.kind !== 'alerta' && t.kind !== 'revisao').length ?? 0;
  const badges: NavBadges = {
    home: { count: otherTasks, label: 'pendências' },
    alerts: { count: governanceCounts.alerts, label: 'alertas disparados' },
    journal: { count: governanceCounts.reviews, label: 'decisões para revisar' },
  };

  const toggleValues = () => {
    setValuesHidden(!hideValues);
    setHideValues(!hideValues);
  };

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

  const openNewAsset = () => {
    setEditingHolding(null);
    setAssetModalOpen(true);
  };

  const openNewTransaction = () => {
    setTxPrefill(null);
    setTxModalOpen(true);
  };

  const palette = paletteOpen && summary && (
    <Suspense fallback={null}>
      <CommandPalette
        holdings={summary.holdings}
        onNavigate={navigate}
        onClose={() => setPaletteOpen(false)}
        actions={[
          {
            label: 'Nova transação',
            keywords: 'comprar vender lançar provento adicionar',
            icon: <Plus className="h-4 w-4 shrink-0" />,
            run: openNewTransaction,
          },
          // These windows belong to the main screen, not to the Terminal
          {
            label: 'Novo ativo',
            keywords: 'cadastrar adicionar',
            icon: <Plus className="h-4 w-4 shrink-0" />,
            run: () => {
              if (route.kind === 'terminal') navigate(pageHref('overview'));
              openNewAsset();
            },
          },
          {
            label: 'Importar ou conferir com a B3',
            keywords: 'extrato negociação movimentação posição planilha',
            icon: <FileUp className="h-4 w-4 shrink-0" />,
            run: () => navigate(pageHref('transactions')),
          },
          {
            label: 'Atualizar cotações',
            keywords: 'preços dólar cdi',
            icon: <RefreshCw className="h-4 w-4 shrink-0" />,
            run: () => void handleRefreshQuotes(),
          },
          {
            label: 'Abrir Terminal',
            keywords: 'gráfico bloomberg openbb',
            icon: <Search className="h-4 w-4 shrink-0" />,
            run: () => navigate(terminalHref()),
          },
          {
            label: 'Fazer backup',
            keywords: 'baixar salvar restaurar dados',
            icon: <Database className="h-4 w-4 shrink-0" />,
            run: () => {
              if (route.kind === 'terminal') navigate(pageHref('settings'));
              setBackupModalOpen(true);
            },
          },
          {
            label: hideValues ? 'Mostrar valores' : 'Ocultar valores',
            keywords: 'privacidade esconder',
            icon: hideValues ? <Eye className="h-4 w-4 shrink-0" /> : <EyeOff className="h-4 w-4 shrink-0" />,
            run: toggleValues,
          },
          {
            label: darkMode ? 'Usar modo claro' : 'Usar modo escuro',
            keywords: 'tema aparência',
            icon: darkMode ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />,
            run: () => setDarkMode((prev) => !prev),
          },
        ]}
      />
    </Suspense>
  );

  // Dedicated Separate Bloomberg-style Terminal Mode (connected to live portfolio)
  if (route.kind === 'terminal' && summary) {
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
            key={String(hideValues)}
            summary={summary}
            portfolioVersion={version}
            address={terminalHref(route.symbol, route.fn, route)}
            onLocationChange={handleTerminalLocation}
            onExit={() => navigate(lastPageHref.current)}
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
            transactions={transactions}
            prefill={txPrefill}
            onClose={() => {
              setTxModalOpen(false);
              setTxPrefill(null);
            }}
            onCreate={handleCreateTransaction}
          />
        )}
        {palette}
      </>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#conteudo"
        onClick={(e) => {
          e.preventDefault(); // the hash is the address of the page
          document.getElementById('conteudo')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-xs focus:text-white"
      >
        Pular para o conteúdo
      </a>
      <Sidebar activePage={activePage} badges={badges} context={context} />

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
          <div className="flex h-14 items-center justify-between gap-2 px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <a
                href={pageHref('home')}
                aria-label="CarteiraLab, início"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white lg:hidden"
              >
                <TrendingUp className="h-4 w-4" />
              </a>
              <h1 className="hidden truncate text-base font-bold tracking-tight text-slate-900 sm:block">
                {pageTitle}
              </h1>
            </div>

            {summary && (
              <div className="hidden items-center gap-2 whitespace-nowrap text-xs text-slate-600 tabular-nums xl:flex">
                <span>
                  Dólar{' '}
                  <strong className="text-slate-900">
                    R$ {summary.indicators.usd_brl.toFixed(2).replace('.', ',')}
                    {isReference('USD_BRL') && ' (ref.)'}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  CDI{' '}
                  <strong className="text-slate-900">
                    {summary.indicators.cdi_annual.toFixed(2).replace('.', ',')}% a.a.
                    {isReference('CDI_ANNUAL') && ' (ref.)'}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  IPCA 12m{' '}
                  <strong className="text-slate-900">
                    {summary.indicators.ipca_annual.toFixed(2).replace('.', ',')}%
                    {isReference('IPCA_ANNUAL') && ' (ref.)'}
                  </strong>
                </span>
              </div>
            )}

            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={() => setPaletteOpen(true)}
                disabled={!summary}
                aria-label="Buscar ativo, tela ou ação"
                aria-keyshortcuts="Control+K"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-500 transition hover:text-slate-900 disabled:opacity-50 cursor-pointer"
              >
                <Search className="h-4 w-4" />
                <span className="hidden md:inline">Buscar</span>
                <kbd className="hidden rounded border border-slate-200 bg-white px-1.5 font-sans text-[10px] md:inline">Ctrl K</kbd>
              </button>
              <button
                onClick={toggleValues}
                aria-label={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
                aria-pressed={hideValues}
                title={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
                className="hidden rounded-xl border border-slate-200 bg-white p-2 text-slate-700 transition hover:bg-slate-50 sm:inline-flex cursor-pointer"
              >
                {hideValues ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button
                onClick={handleRefreshQuotes}
                disabled={refreshing}
                aria-label="Atualizar cotações"
                title="Atualizar cotações"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline">Atualizar</span>
              </button>
              <button
                onClick={openNewAsset}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Ativo
              </button>
              <button
                onClick={openNewTransaction}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Transação
              </button>
            </div>
          </div>
        </header>
        {route.kind === 'page' && <AreaTabs area={route.area} activePage={route.page.key} badges={badges} />}

      {/* Toast notification */}
      {toast && (
        <div className="fixed right-5 bottom-20 z-50 rounded-xl bg-slate-900 lg:bottom-5 px-4 py-3 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main key={String(hideValues)} id="conteudo" tabIndex={-1} className="mx-auto max-w-7xl px-4 pt-5 pb-24 outline-none lg:px-6 lg:pb-6">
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
            {(route.kind === 'asset' || activePage === 'overview' || activePage === 'transactions' || activePage === 'performance') && (
              <CorporateEventsNotice
                ticker={route.kind === 'asset' ? route.ticker : undefined}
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

            {route.kind === 'asset' && (
              <AssetPage
                ticker={route.ticker}
                holding={summary.holdings.find((h) => h.ticker.toUpperCase() === route.ticker) ?? null}
                transactions={transactions.filter((tx) => tx.ticker.toUpperCase() === route.ticker)}
                portfolioVersion={version}
                onNewTransaction={(assetId) => {
                  setTxPrefill({ asset_id: assetId });
                  setTxModalOpen(true);
                }}
                onEditAsset={(h) => {
                  setEditingHolding(h);
                  setAssetModalOpen(true);
                }}
                onEditTransaction={(tx) => {
                  setEditingTx(tx);
                  setTxModalOpen(true);
                }}
                onDeleteTransaction={handleDeleteTransaction}
                onAddToPortfolio={handleCreateAsset}
                onNotify={showToast}
              />
            )}

            {activePage === 'market' && <MarketPage portfolioVersion={version} onNotify={showToast} />}

            {activePage === 'explore' && <ExplorePage portfolioVersion={version} onNotify={showToast} />}

            {activePage === 'home' && (
              <HomePage
                summary={summary}
                data={home}
                failed={homeFailed && !home}
                refreshing={refreshing}
                valuesHidden={hideValues}
                onToggleValues={toggleValues}
                onRefreshQuotes={handleRefreshQuotes}
                onRetry={loadHome}
              />
            )}

            {activePage === 'overview' && (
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

            {activePage === 'goals' && (
              <GoalsPage holdings={summary.holdings} portfolioVersion={version} onNotify={showToast} />
            )}

            {activePage === 'brokers' && <BrokersPage portfolioVersion={version} onChanged={loadAll} onNotify={showToast} />}

            {activePage === 'fixed_income' && <FixedIncomePage portfolioVersion={version} />}

            {activePage === 'rebalance' && (
              <RebalancerPanel
                portfolioVersion={version}
                onRegisterSuggestion={handleRegisterSuggestion}
              />
            )}

            {activePage === 'transactions' && (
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

            {activePage === 'taxes' && (
              <TaxesPanel portfolioVersion={version} onNotify={showToast} />
            )}

            {(activePage === 'ips' || activePage === 'journal' || activePage === 'alerts') && (
              <GovernancePanel
                tab={activePage}
                ticker={route.kind === 'page' ? route.ticker : null}
                onCountsChange={setGovernanceCounts}
                portfolioVersion={version}
                holdings={summary.holdings}
                onNotify={showToast}
              />
            )}

            {activePage === 'performance' && (
              <PerformancePanel
                portfolioVersion={version}
                onRefreshQuotes={handleRefreshQuotes}
              />
            )}

            {activePage === 'risk' && <RiskPanel portfolioVersion={version} />}

            {activePage === 'dividends' && (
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

            {(activePage === 'screener' || activePage === 'valuation' || activePage === 'checklists') && (
              <ScreenerPanel
                activeSubTab={activePage}
                ticker={route.kind === 'page' ? route.ticker : null}
                onSubTabChange={(next) => navigate(pageHref(next))}
                portfolioVersion={version}
                onQuickAddAsset={handleCreateAsset}
                onChecklistSaved={loadAll}
              />
            )}

            {activePage === 'settings' && (
              <SettingsPanel
                darkMode={darkMode}
                onToggleDarkMode={() => setDarkMode((prev) => !prev)}
                valuesHidden={hideValues}
                onToggleValues={toggleValues}
                onOpenBackup={() => setBackupModalOpen(true)}
                onResetSeed={handleResetSeed}
              />
            )}

            {activePage === 'openbb' && <OpenBBTestPanel />}

            {activePage === 'announcements' && (
              <AnnouncementsPage
                portfolioVersion={version}
                ticker={route.kind === 'page' ? route.ticker : null}
                onClearTicker={() => navigate(pageHref('announcements'))}
                onNotify={showToast}
              />
            )}

            {activePage === 'news' && (
              <NewsPanel portfolioVersion={version} onNotify={showToast} />
            )}

            {activePage === 'simulator' && (
              <SimulatorPanel summary={summary} portfolioVersion={version} />
            )}
            </div>
          </Suspense>
        ) : null}
      </main>
      </div>

      <BottomBar activeArea={route.kind === 'page' ? route.area.key : context} badges={badges} />
      {palette}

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
              broker: row.institutions.length === 1 ? row.institutions[0] : undefined,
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
          transactions={transactions}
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
