import { useCallback, useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { api } from '../api/client';
import type { NewsArticleItem, NewsCategory, NewsHubResponse } from '../types';
import { safeExternalHref } from '../utils/format';
import { TickerLink } from './TickerLink';
import { Choice } from './Ui';

const CATEGORY: Record<NewsCategory, string> = { macro: 'Economia', acoes_br: 'Ações', fiis: 'FIIs', internacional: 'Exterior', cripto: 'Cripto' };

function ago(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (Number.isNaN(minutes)) return '';
  if (minutes < 60) return minutes < 1 ? 'agora' : `há ${minutes} min`;
  if (minutes < 60 * 24) return `há ${Math.floor(minutes / 60)} h`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

export function NewsPage({ portfolioVersion, onNotify }: { portfolioVersion: number; onNotify: (message: string) => void }) {
  const [category, setCategory] = useState<'all' | NewsCategory>('all');
  const [mine, setMine] = useState(false);
  const [kept, setKept] = useState(false);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<NewsHubResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [fetching, setFetching] = useState(false);

  const load = useCallback(
    () =>
      api.getNews({ category, only_portfolio: mine, only_bookmarked: kept, search }).then(
        (res) => {
          setData(res);
          setFailed(false);
        },
        () => setFailed(true)
      ),
    [category, mine, kept, search]
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), search ? 200 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search, portfolioVersion]);

  const fetchNew = async () => {
    setFetching(true);
    try {
      const res = await api.refreshNews();
      await load();
      onNotify(res.sources_ok.length === 0 ? 'Nenhuma fonte respondeu. Confira a internet.' : res.new_articles === 0 ? 'Nenhuma notícia nova.' : `${res.new_articles} notícias novas.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível buscar as notícias.');
    } finally {
      setFetching(false);
    }
  };
  const keep = async (id: number) => {
    try {
      await api.toggleNewsBookmark(id);
      await load();
    } catch {
      onNotify('Não foi possível guardar a notícia.');
    }
  };

  const refresh = (
    <button type="button" onClick={() => void fetchNew()} disabled={fetching} className="btn">
      {fetching ? 'Buscando...' : 'Buscar novas'}
    </button>
  );

  if (!data) return <p className="py-12 text-body text-muted">{failed ? 'Não foi possível carregar as notícias.' : 'Carregando...'}</p>;
  if (data.total_count === 0)
    return (
      <div className="max-w-prose rounded-block bg-hero p-5 lg:p-6">
        <p className="text-lead font-semibold text-ink">Nenhuma notícia baixada</p>
        <p className="mt-1 mb-4 text-body text-ink">O app lê InfoMoney, Money Times, Google Notícias e Yahoo, e marca as que citam seus ativos.</p>
        {refresh}
      </div>
    );

  const [first, ...rest] = data.articles;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Choice label="Assunto" value={category} onChange={setCategory} options={[['all', 'Tudo'] as const, ...(Object.keys(CATEGORY) as NewsCategory[]).map((c) => [c, CATEGORY[c]] as const)]} />
        <input type="search" aria-label="Filtrar notícias" placeholder="Assunto ou fonte" value={search} onChange={(e) => setSearch(e.target.value)} className="field w-44!" />
        <label className="flex cursor-pointer items-center gap-2 px-1 text-body text-ink">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Dos meus ativos <span className="text-note text-muted tabular-nums">{data.portfolio_related_count}</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 px-1 text-body text-ink">
          <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
          Guardadas <span className="text-note text-muted tabular-nums">{data.bookmarked_count}</span>
        </label>
        <span className="ml-auto">{refresh}</span>
      </div>

      {!first ? (
        <p className="text-body text-muted">Nenhuma notícia com esses filtros.</p>
      ) : (
        <>
          <Article item={first} onKeep={keep} lead />
          <ul className="grid gap-x-10 md:grid-cols-2">
            {rest.map((item) => (
              <li key={item.id} className="border-t border-line py-4">
                <Article item={item} onKeep={keep} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Article({ item, onKeep, lead = false }: { item: NewsArticleItem; onKeep: (id: number) => Promise<void>; lead?: boolean }) {
  return (
    <article className={`flex items-start justify-between gap-4 ${lead ? 'rounded-block bg-hero p-5 lg:p-6' : ''}`}>
      <div className="min-w-0">
        <p className="text-note text-muted">
          {CATEGORY[item.category]}, {item.source}, {ago(item.published_at)}
        </p>
        <h2 className={`mt-0.5 font-semibold text-ink ${lead ? 'max-w-3xl text-head' : 'text-lead'}`}>
          <a href={safeExternalHref(item.url)} target="_blank" rel="noopener noreferrer" className="inline-block underline-offset-2 hover:underline">
            {item.title}
          </a>
        </h2>
        {item.summary && <p className={`mt-1 max-w-prose text-body text-muted ${lead ? 'line-clamp-3' : 'line-clamp-2'}`}>{item.summary}</p>}
        {item.related_tickers.length > 0 && (
          <p className="mt-2 flex flex-wrap gap-x-3 text-body">
            {item.related_tickers.map((t) => (
              <TickerLink key={t} ticker={t} className="link" />
            ))}
          </p>
        )}
      </div>
      <button type="button" onClick={() => void onKeep(item.id)} aria-pressed={item.is_bookmarked} aria-label={`Guardar: ${item.title}`} title={item.is_bookmarked ? 'Guardada' : 'Guardar'} className="btn btn-quiet text-muted">
        <Bookmark className={`h-4 w-4 ${item.is_bookmarked ? 'fill-accent text-accent' : ''}`} aria-hidden="true" />
      </button>
    </article>
  );
}
