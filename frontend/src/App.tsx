import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Database, Eye, EyeOff, FileUp, Moon, Palette, Plus, RefreshCw, Search, Sun } from 'lucide-react';
import { api } from './api/client';
import { AreaTabs, BottomBar, Sidebar, type NavBadges } from './components/AppNavigation';
import { AssetModal } from './components/AssetModal';
import { BackupModal } from './components/BackupModal';
import { HomePage } from './components/HomePage';
import { PositionsPage } from './components/PositionsPage';
import { PageHead } from './components/Ui';
import { AppearancePage } from './components/AppearancePage';
import { B3ReconcileModal } from './components/B3ReconcileModal';
import { CorporateEventsNotice } from './components/CorporateEventsNotice';
import { SettingsPage } from './components/SettingsPage';
import { TransactionModal, type TransactionPrefill } from './components/TransactionModal';
import { TransactionsPage } from './components/TransactionsPage';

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
const DividendsPage = lazy(() =>
  import('./components/DividendsPage').then((m) => ({ default: m.DividendsPage }))
);
const FixedIncomePage = lazy(() =>
  import('./components/FixedIncomePage').then((m) => ({ default: m.FixedIncomePage }))
);
const GoalsPage = lazy(() =>
  import('./components/GoalsPage').then((m) => ({ default: m.GoalsPage }))
);
const PolicyPage = lazy(() =>
  import('./components/PolicyPage').then((m) => ({ default: m.PolicyPage }))
);
const AlertsPage = lazy(() =>
  import('./components/AlertsPage').then((m) => ({ default: m.AlertsPage }))
);
const JournalPage = lazy(() =>
  import('./components/JournalPage').then((m) => ({ default: m.JournalPage }))
);
const ExplorePage = lazy(() =>
  import('./components/ExplorePage').then((m) => ({ default: m.ExplorePage }))
);
const MarketPage = lazy(() =>
  import('./components/MarketPage').then((m) => ({ default: m.MarketPage }))
);
const NewsPage = lazy(() =>
  import('./components/NewsPage').then((m) => ({ default: m.NewsPage }))
);
const OpenBBPage = lazy(() =>
  import('./components/OpenBBPage').then((m) => ({ default: m.OpenBBPage }))
);
const PerformancePage = lazy(() =>
  import('./components/PerformancePage').then((m) => ({ default: m.PerformancePage }))
);
const RebalancePage = lazy(() =>
  import('./components/RebalancePage').then((m) => ({ default: m.RebalancePage }))
);
const RiskPage = lazy(() =>
  import('./components/RiskPage').then((m) => ({ default: m.RiskPage }))
);
const ThesesPage = lazy(() =>
  import('./components/ThesesPage').then((m) => ({ default: m.ThesesPage }))
);
const SimulatorPage = lazy(() =>
  import('./components/SimulatorPage').then((m) => ({ default: m.SimulatorPage }))
);
const TaxesPage = lazy(() =>
  import('./components/TaxesPage').then((m) => ({ default: m.TaxesPage }))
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
  Pulse,
  RebalanceSuggestion,
  TransactionCreatePayload,
  TransactionItem,
  TransactionUpdatePayload,
} from './types';

import { useRoute } from './hooks/useRoute';
import { pageHref, terminalHref } from './utils/navigation';
import { THEMES, applyAppearance, readAppearance, type Appearance } from './utils/theme';
import { setValuesHidden, valuesHidden } from './utils/privacy';

export default function App() {
  const [look, setLook] = useState<Appearance>(readAppearance);
  const [systemIsDark, setSystemIsDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const darkMode = look.mode === 'escuro' || (look.mode === 'auto' && systemIsDark);
  const { route, navigate } = useRoute();
  const activePage = route.kind === 'page' ? route.page.key : null;
  const pageTitle = route.kind === 'page' ? route.page.label : route.kind === 'asset' ? route.ticker : 'Terminal';
  const lastPageHref = useRef(pageHref('home')); // where "leave the Terminal" goes
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  useEffect(() => setCustomizing(false), [activePage]); // the editor belongs to one page
  const [home, setHome] = useState<HomeData | null>(null);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [homeFailed, setHomeFailed] = useState(false);
  const [hideValues, setHideValues] = useState(valuesHidden);
  const [governanceCounts, setGovernanceCounts] = useState({ alerts: 0, reviews: 0 });
  const setAlertCount = useCallback((alerts: number) => setGovernanceCounts((cur) => ({ ...cur, alerts })), []);
  const setReviewCount = useCallback((reviews: number) => setGovernanceCounts((cur) => ({ ...cur, reviews })), []);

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
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemIsDark(system.matches);
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => applyAppearance(look, systemIsDark), [look, systemIsDark]);

  const [summary, setSummary] = useState<PortfolioSummary | null>(null);

  const heldAsset = route.kind === 'asset' && summary?.holdings.some((h) => h.ticker.toUpperCase() === route.ticker);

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
    if (version > 0) api.getPulse().then(setPulse, () => setPulse(null)); // the screens work without it
  }, [version]);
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
            run: () => setLook({ ...look, mode: darkMode ? 'claro' : 'escuro' }),
          },
          ...THEMES.filter((t) => t.key !== look.theme).map((t) => ({
            label: `Tema ${t.label}`,
            keywords: 'cores aparência paleta',
            quiet: true,
            icon: <Palette className="h-4 w-4 shrink-0" />,
            run: () => setLook({ ...look, theme: t.key }),
          })),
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
    <div className="flex min-h-screen bg-ground text-ink">
      <a
        href="#conteudo"
        onClick={(e) => {
          e.preventDefault(); // the hash is the address of the page
          document.getElementById('conteudo')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-box focus:bg-action focus:px-3 focus:py-2 focus:text-body focus:text-on-action"
      >
        Pular para o conteúdo
      </a>
      <Sidebar activePage={activePage} badges={badges} pulse={pulse} />

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-line bg-ground">
          <div className="flex h-14 items-center gap-2 px-4 lg:px-8">
            <a href={pageHref('home')} className="mr-auto text-lead font-semibold tracking-tight text-ink lg:hidden">
              CarteiraLab
            </a>
            <button
              onClick={() => setPaletteOpen(true)}
              disabled={!summary}
              aria-label="Buscar ativo, tela ou ação"
              aria-keyshortcuts="Control+K"
              className="btn justify-start text-muted lg:mr-auto lg:w-80"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span className="hidden lg:inline">Buscar ativo, tela ou ação</span>
              <kbd className="ml-auto hidden font-sans text-note lg:inline">Ctrl K</kbd>
            </button>
            <button
              onClick={toggleValues}
              aria-label={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
              aria-pressed={hideValues}
              title={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
              className="btn"
            >
              {hideValues ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            </button>
            <button onClick={handleRefreshQuotes} disabled={refreshing} aria-label="Atualizar cotações" title="Atualizar cotações" className="btn">
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden md:inline">Atualizar</span>
            </button>
            <button onClick={openNewTransaction} className="btn btn-primary">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="max-sm:hidden">Nova transação</span>
              <span className="sm:hidden">Lançar</span>
            </button>
          </div>
        </header>
        {route.kind === 'page' && <AreaTabs area={route.area} activePage={route.page.key} />}

      {/* Toast notification */}
      {toast && (
        <div role="status" className="arrive fixed right-5 bottom-20 z-50 max-w-[calc(100vw-2.5rem)] rounded-box bg-action px-4 py-3 text-body font-medium text-on-action shadow-md lg:bottom-5">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main key={String(hideValues)} id="conteudo" tabIndex={-1} className="mx-auto max-w-7xl px-4 pt-6 pb-24 outline-none lg:px-8 lg:pb-12">
        {loading ? (
          <p className="py-12 text-body text-muted">Carregando a carteira...</p>
        ) : error ? (
          <div role="alert" className="rounded-block bg-warn-soft p-5 text-body text-ink">
            <p className="font-semibold">Não foi possível carregar a carteira</p>
            <p className="mt-1 mb-4">{error}</p>
            <button type="button" onClick={loadAll} className="btn btn-primary">
              Tentar de novo
            </button>
          </div>
        ) : summary ? (
          <Suspense
            fallback={
              <p className="py-12 text-body text-muted">Carregando...</p>
            }
          >
            {/* The tabs of taxes and risk share what was loaded, so they stay mounted */}
            <div key={activePage?.startsWith('tax') ? 'taxes' : activePage?.startsWith('risk') ? 'risk' : (activePage ?? (route.kind === 'asset' ? route.ticker : ''))} className="arrive space-y-(--gap)">
            {activePage && (
              <PageHead
                page={activePage}
                customizing={customizing}
                onCustomize={activePage === 'home' || activePage === 'overview' || activePage === 'performance' ? () => setCustomizing(!customizing) : undefined}
              />
            )}
            {(route.kind === 'asset' || activePage === 'overview' || activePage === 'transactions' || activePage === 'performance') && (
              <CorporateEventsNotice
                ticker={route.kind === 'asset' ? route.ticker : undefined}
                brief={route.kind !== 'asset'}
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
                tab={route.tab}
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
                onThesisSaved={loadAll}
                onNotify={showToast}
              />
            )}

            {activePage === 'market' && <MarketPage portfolioVersion={version} onNotify={showToast} />}

            {activePage === 'explore' && <ExplorePage portfolioVersion={version} onNotify={showToast} />}

            {activePage === 'home' && (
              <HomePage
                summary={summary}
                pulse={pulse}
                data={home}
                failed={homeFailed && !home}
                refreshing={refreshing}
                onRefreshQuotes={handleRefreshQuotes}
                onRetry={loadHome}
                customizing={customizing}
                onCustomized={() => setCustomizing(false)}
              />
            )}

            {activePage === 'overview' && (
              <PositionsPage
                summary={summary}
                pulse={pulse}
                onNewAsset={openNewAsset}
                onEditAsset={(h) => {
                  setEditingHolding(h);
                  setAssetModalOpen(true);
                }}
                onUpdateScore={handleUpdateScore}
                onDeleteAsset={handleDeleteAsset}
                onSaveTargets={handleSaveTargets}
                customizing={customizing}
                onCustomized={() => setCustomizing(false)}
              />
            )}

            {activePage === 'goals' && (
              <GoalsPage holdings={summary.holdings} portfolioVersion={version} onNotify={showToast} />
            )}

            {activePage === 'brokers' && <BrokersPage portfolioVersion={version} onChanged={loadAll} onNotify={showToast} />}

            {activePage === 'fixed_income' && <FixedIncomePage portfolioVersion={version} />}

            {activePage === 'rebalance' && (
              <RebalancePage
                portfolioVersion={version}
                onRegisterSuggestion={handleRegisterSuggestion}
              />
            )}

            {activePage === 'transactions' && (
              <TransactionsPage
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

            {(activePage === 'taxes' || activePage === 'tax_results' || activePage === 'tax_return') && (
              <TaxesPage tab={activePage} portfolioVersion={version} onNotify={showToast} />
            )}

            {activePage === 'ips' && <PolicyPage portfolioVersion={version} onNotify={showToast} />}

            {activePage === 'alerts' && (
              <AlertsPage
                ticker={route.kind === 'page' ? route.ticker : null}
                portfolioVersion={version}
                holdings={summary.holdings}
                onCountChange={setAlertCount}
                onNotify={showToast}
              />
            )}

            {activePage === 'journal' && (
              <JournalPage
                ticker={route.kind === 'page' ? route.ticker : null}
                portfolioVersion={version}
                holdings={summary.holdings}
                onCountChange={setReviewCount}
                onNotify={showToast}
              />
            )}

            {activePage === 'performance' && (
              <PerformancePage
                portfolioVersion={version}
                refreshing={refreshing}
                onRefreshQuotes={handleRefreshQuotes}
                customizing={customizing}
                onCustomized={() => setCustomizing(false)}
              />
            )}

            {(activePage === 'risk' || activePage === 'risk_crises' || activePage === 'risk_mix') && <RiskPage tab={activePage} portfolioVersion={version} />}

            {activePage === 'dividends' && (
              <DividendsPage
                portfolioVersion={version}
                onAddDividend={() => {
                  const target = summary.holdings.find((h) => h.quantity > 0) ?? summary.holdings[0];
                  setTxPrefill(
                    target
                      ? {
                          asset_id: target.asset_id,
                          tx_type: 'dividend',
                          quantity: target.quantity > 0 ? target.quantity : 1,
                          blank_price: true,
                        }
                      : null
                  );
                  setTxModalOpen(true);
                }}
              />
            )}

            {activePage === 'checklists' && <ThesesPage holdings={summary.holdings} portfolioVersion={version} />}

            {activePage === 'settings' && (
              <SettingsPage
                valuesHidden={hideValues}
                onToggleValues={toggleValues}
                onOpenBackup={() => setBackupModalOpen(true)}
                onResetSeed={handleResetSeed}
              />
            )}

            {activePage === 'appearance' && <AppearancePage value={look} onChange={setLook} />}

            {activePage === 'openbb' && <OpenBBPage />}

            {activePage === 'announcements' && (
              <AnnouncementsPage
                portfolioVersion={version}
                ticker={route.kind === 'page' ? route.ticker : null}
                onClearTicker={() => navigate(pageHref('announcements'))}
                onNotify={showToast}
              />
            )}

            {activePage === 'news' && (
              <NewsPage portfolioVersion={version} onNotify={showToast} />
            )}

            {activePage === 'simulator' && (
              <SimulatorPage summary={summary} portfolioVersion={version} />
            )}
            </div>
          </Suspense>
        ) : null}
      </main>
      </div>

      <BottomBar activeArea={route.kind === 'page' ? route.area.key : heldAsset ? 'carteira' : 'mercado'} badges={badges} />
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
