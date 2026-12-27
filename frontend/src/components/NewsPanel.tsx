import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Briefcase,
  ExternalLink,
  Newspaper,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { api } from '../api/client';
import type { NewsCategory, NewsHubResponse, NewsSentiment } from '../types';
import { safeExternalHref } from '../utils/format';

interface NewsPanelProps {
  portfolioVersion: number;
  onNotify: (message: string) => void;
}

const CATEGORY_TABS: Array<{ key: 'all' | NewsCategory; label: string }> = [
  { key: 'all', label: 'Todas' },
  { key: 'macro', label: 'Macro & Juros' },
  { key: 'acoes_br', label: 'Ações BR' },
  { key: 'fiis', label: 'FIIs' },
  { key: 'internacional', label: 'Global / EUA' },
  { key: 'cripto', label: 'Cripto' },
];

const CATEGORY_BADGE: Record<NewsCategory, { label: string; style: string }> = {
  macro: { label: 'Macro & Juros', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  acoes_br: { label: 'Ações BR', style: 'bg-blue-50 text-blue-700 border-blue-200' },
  fiis: { label: 'FIIs', style: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  internacional: { label: 'Global / EUA', style: 'bg-violet-50 text-violet-700 border-violet-200' },
  cripto: { label: 'Cripto', style: 'bg-amber-50 text-amber-700 border-amber-200' },
};

const SENTIMENT_BADGE: Record<NewsSentiment, { label: string; style: string }> = {
  positive: { label: 'Sinal Positivo', style: 'bg-emerald-50 text-emerald-700' },
  warning: { label: 'Ponto de Atenção', style: 'bg-rose-50 text-rose-700' },
  neutral: { label: 'Informativo', style: 'bg-slate-100 text-slate-600' },
};

function formatRelativeTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffMin = Math.floor((Date.now() - dt.getTime()) / 60000);
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `há ${diffH}h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD <= 7) return `há ${diffD}d`;
  return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function NewsPanel({ portfolioVersion, onNotify }: NewsPanelProps) {
  const [category, setCategory] = useState<'all' | NewsCategory>('all');
  const [selectedTicker, setSelectedTicker] = useState<string>('');
  const [onlyPortfolio, setOnlyPortfolio] = useState<boolean>(false);
  const [onlyBookmarked, setOnlyBookmarked] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');

  const [data, setData] = useState<NewsHubResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadNews = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getNews({
        category,
        ticker: selectedTicker || undefined,
        only_portfolio: onlyPortfolio,
        only_bookmarked: onlyBookmarked,
        search,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar notícias.');
    } finally {
      setLoading(false);
    }
  }, [category, selectedTicker, onlyPortfolio, onlyBookmarked, search]);

  useEffect(() => {
    loadNews();
  }, [loadNews, portfolioVersion]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.refreshNews();
      await loadNews();
      if (res.sources_ok.length > 0) {
        onNotify(
          `${res.new_articles} novas notícias carregadas de ${res.sources_ok.length} fontes (${res.fetched_count} analisadas).`
        );
      } else {
        onNotify('Sem conexão externa no momento — mantendo notícias de referência em cache.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar notícias.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleBookmark = async (articleId: number) => {
    try {
      await api.toggleNewsBookmark(articleId);
      await loadNews();
    } catch {
      onNotify('Não foi possível atualizar favorito.');
    }
  };

  const tickerEntries = data ? Object.entries(data.ticker_counts) : [];

  return (
    <div className="space-y-5">
      {/* Header & Refresh Bar */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Newspaper className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  Hub de Notícias do Mercado
                </h2>
                {data && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      data.live_count > 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {data.live_count > 0
                      ? `${data.live_count} notícias ao vivo`
                      : 'Modo Referência (clique em Buscar Ao Vivo)'}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Curadoria de RSS financeiros (InfoMoney, Money Times, Google News) + notícias cruzadas com os ativos da sua carteira
              </p>
            </div>
          </div>

          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Buscando Feeds...' : 'Buscar Notícias Ao Vivo'}
          </button>
        </div>

        {/* Pulse Metrics */}
        {data && (
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
              <span className="text-slate-500">Total no Radar</span>
              <span className="text-sm font-bold text-slate-900 tabular-nums">{data.total_count}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-blue-50/70 px-3.5 py-2.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-blue-800">
                <Briefcase className="h-3.5 w-3.5" />
                Citam sua Carteira
              </span>
              <span className="text-sm font-bold text-blue-700 tabular-nums">
                {data.portfolio_related_count}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-xl bg-amber-50/70 px-3.5 py-2.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-amber-900">
                <Bookmark className="h-3.5 w-3.5" />
                Salvas para Estudo
              </span>
              <span className="text-sm font-bold text-amber-800 tabular-nums">
                {data.bookmarked_count}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Filters & Portfolio Tickers Strip */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Category pills */}
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.key;
              const count =
                tab.key === 'all'
                  ? data?.total_count ?? 0
                  : data?.category_counts[tab.key] ?? 0;
              return (
                <button
                  key={tab.key}
                  onClick={() => setCategory(tab.key)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}{' '}
                  <span className={active ? 'text-slate-300' : 'text-slate-400'}>({count})</span>
                </button>
              );
            })}
          </div>

          {/* Search + Quick toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setOnlyPortfolio((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                onlyPortfolio
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Briefcase className="h-3.5 w-3.5" />
              Só Minha Carteira
            </button>

            <button
              onClick={() => setOnlyBookmarked((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                onlyBookmarked
                  ? 'border-amber-500 bg-amber-500 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              Salvas
            </button>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Buscar notícias"
              placeholder="Buscar assunto, fonte..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Matched Portfolio Ticker Chips */}
        {tickerEntries.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
            <span className="mr-1 text-[11px] font-semibold text-slate-500">
              Ativos da carteira nas notícias:
            </span>
            <button
              onClick={() => setSelectedTicker('')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                selectedTicker === ''
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Todos
            </button>
            {tickerEntries.map(([ticker, count]) => {
              const active = selectedTicker === ticker;
              return (
                <button
                  key={ticker}
                  onClick={() => setSelectedTicker(active ? '' : ticker)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                  }`}
                >
                  {ticker} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Error or Loading */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex h-48 items-center justify-center text-sm text-slate-500">
          Carregando notícias do mercado...
        </div>
      ) : data && data.articles.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-600">
            Nenhuma notícia encontrada para os filtros selecionados.
          </p>
          <button
            onClick={() => {
              setCategory('all');
              setSelectedTicker('');
              setOnlyPortfolio(false);
              setOnlyBookmarked(false);
              setSearch('');
            }}
            className="mt-3 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        /* News Cards Grid */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {data?.articles.map((article) => {
            const catMeta = CATEGORY_BADGE[article.category];
            const sentMeta = SENTIMENT_BADGE[article.sentiment];
            return (
              <article
                key={article.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs transition hover:border-slate-300 hover:shadow-sm"
              >
                <div>
                  {/* Top metadata row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${catMeta.style}`}
                      >
                        {catMeta.label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${sentMeta.style}`}
                      >
                        {article.sentiment === 'positive' && <TrendingUp className="h-3 w-3" />}
                        {article.sentiment === 'warning' && <AlertTriangle className="h-3 w-3" />}
                        {article.sentiment === 'neutral' && <Sparkles className="h-3 w-3" />}
                        {sentMeta.label}
                      </span>
                    </div>

                    <button
                      onClick={() => handleToggleBookmark(article.id)}
                      title={article.is_bookmarked ? 'Remover dos salvos' : 'Salvar para estudo'}
                      aria-label={article.is_bookmarked ? 'Remover dos salvos' : 'Salvar para estudo'}
                      className={`rounded-lg p-1.5 transition cursor-pointer ${
                        article.is_bookmarked
                          ? 'bg-amber-50 text-amber-600'
                          : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                      }`}
                    >
                      <Bookmark
                        className={`h-4 w-4 ${article.is_bookmarked ? 'fill-amber-500' : ''}`}
                      />
                    </button>
                  </div>

                  {/* Title */}
                  <a
                    href={safeExternalHref(article.url) ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2.5 block text-sm font-bold leading-snug text-slate-900 transition hover:text-blue-700"
                  >
                    {article.title}
                  </a>

                  {/* Summary */}
                  {article.summary && (
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-600">
                      {article.summary}
                    </p>
                  )}
                </div>

                {/* Footer: related portfolio tickers + source + link */}
                <div className="mt-4 border-t border-slate-100 pt-3">
                  {article.related_tickers.length > 0 && (
                    <div className="mb-2.5 flex flex-wrap gap-1.5">
                      {article.related_tickers.map((t) => (
                        <button
                          key={t}
                          onClick={() => setSelectedTicker(t)}
                          className="rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-100 cursor-pointer"
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate font-medium text-slate-500">
                      {article.source} · {formatRelativeTime(article.published_at)}
                    </span>
                    <a
                      href={safeExternalHref(article.url) ?? '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-semibold text-blue-600 hover:text-blue-800"
                    >
                      Ler matéria
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
