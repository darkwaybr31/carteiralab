import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { Announcement, AnnouncementCategory, Announcements } from '../types';
import { formatDateBR, safeExternalHref } from '../utils/format';
import { TickerLink } from './TickerLink';

export const CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  fato_relevante: 'Fato relevante',
  comunicado: 'Comunicado',
  aviso: 'Aviso aos acionistas',
  proventos: 'Proventos',
  calendario: 'Calendário',
};

const PAGE_SIZE = 50;

/** Title of a document, linked to the file at CVM. */
export function AnnouncementLink({ item }: { item: Announcement }) {
  return (
    <a
      href={safeExternalHref(item.url)}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-slate-900 underline-offset-2 hover:underline"
    >
      {item.subject}
      <ExternalLink className="ml-1 inline h-3 w-3 align-baseline text-slate-500" aria-hidden="true" />
      <span className="sr-only"> (abre o documento na CVM)</span>
    </a>
  );
}

interface AnnouncementsPageProps {
  portfolioVersion: number;
  /** Asked for by the page of an asset. */
  ticker: string | null;
  onClearTicker: () => void;
  onNotify: (msg: string) => void;
}

export function AnnouncementsPage({ portfolioVersion, ticker, onClearTicker, onNotify }: AnnouncementsPageProps) {
  const [onlyPortfolio, setOnlyPortfolio] = useState(true);
  const [category, setCategory] = useState<'' | AnnouncementCategory>('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [data, setData] = useState<Announcements | null>(null);
  const [failed, setFailed] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => setLimit(PAGE_SIZE), [ticker, category, onlyPortfolio]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api
      .getAnnouncements({ ticker: ticker ?? undefined, category: category || undefined, only_portfolio: !ticker && onlyPortfolio, limit })
      .then(
        (res) => !cancelled && setData(res),
        () => !cancelled && setFailed(true)
      );
    return () => {
      cancelled = true;
    };
  }, [ticker, category, onlyPortfolio, limit, revision, portfolioVersion]);

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await api.syncAnnouncements();
      setRevision((v) => v + 1);
      onNotify(res.new === 0 ? 'Nenhum comunicado novo.' : `${res.new.toLocaleString('pt-BR')} comunicados novos.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível buscar os comunicados.');
    } finally {
      setSyncing(false);
    }
  }, [onNotify]);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Comunicados oficiais</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Documentos que as empresas entregam à CVM
            {data?.latest_on && `. O mais recente é de ${formatDateBR(data.latest_on)}`}
          </p>
        </div>
        <button
          type="button"
          onClick={sync}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Buscando...' : 'Buscar novos'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3 text-xs">
        {ticker ? (
          <span className="flex items-center gap-2 text-slate-700">
            Só <TickerLink ticker={ticker} />
            <button type="button" onClick={onClearTicker} className="font-semibold text-blue-700 underline-offset-2 hover:underline cursor-pointer">
              Ver todas as empresas
            </button>
          </span>
        ) : (
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={onlyPortfolio} onChange={(e) => setOnlyPortfolio(e.target.checked)} />
            Só empresas da minha carteira
          </label>
        )}
        <select
          aria-label="Tipo de comunicado"
          value={category}
          onChange={(e) => setCategory(e.target.value as '' | AnnouncementCategory)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="">Todos os tipos</option>
          {(Object.keys(CATEGORY_LABELS) as AnnouncementCategory[]).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>

      {!data ? (
        <p className="px-5 py-8 text-xs text-slate-500">{failed ? 'Não foi possível carregar.' : 'Carregando...'}</p>
      ) : data.items.length === 0 ? (
        <p className="px-5 py-8 text-xs text-slate-500">
          {data.latest_on === null
            ? 'Nenhum comunicado baixado ainda. Clique em "Buscar novos".'
            : 'Nenhum comunicado com este filtro. FIIs, ETFs e empresas estrangeiras não fazem parte deste arquivo da CVM.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {data.items.map((item) => (
            <li key={item.id} className="flex gap-4 px-5 py-3 text-xs">
              <time dateTime={item.delivered_on} className="w-20 shrink-0 text-slate-500 tabular-nums">
                {formatDateBR(item.delivered_on)}
              </time>
              <div className="min-w-0">
                <AnnouncementLink item={item} />
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                  {item.tickers.map((t) => (
                    <TickerLink key={t} ticker={t} className="font-semibold text-slate-700" />
                  ))}
                  <span className={item.category === 'fato_relevante' ? 'font-semibold text-amber-700' : ''}>{CATEGORY_LABELS[item.category]}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.items.length && (
        <div className="border-t border-slate-100 p-4 text-center">
          <button
            type="button"
            onClick={() => setLimit((v) => Math.min(300, v + PAGE_SIZE))}
            disabled={limit >= 300}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            Mostrar mais ({data.items.length} de {data.total.toLocaleString('pt-BR')})
          </button>
        </div>
      )}
    </section>
  );
}
