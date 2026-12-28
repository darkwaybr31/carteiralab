import { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { api } from '../api/client';
import type { Announcement, AnnouncementCategory, Announcements } from '../types';
import { formatDateBR, safeExternalHref } from '../utils/format';
import { TickerLink } from './TickerLink';
import { Choice } from './Ui';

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
      className="inline-block font-medium text-ink underline-offset-2 hover:underline"
    >
      {item.subject}
      <ExternalLink className="ml-1 inline h-3 w-3 align-baseline text-muted" aria-hidden="true" />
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

  const days = [...new Set(data?.items.map((i) => i.delivered_on))].map((day) => [day, data?.items.filter((i) => i.delivered_on === day) ?? []] as const);

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {ticker ? (
          <p className="text-body text-ink">
            Só <TickerLink ticker={ticker} className="font-semibold text-ink" />.{' '}
            <button type="button" onClick={onClearTicker} className="link cursor-pointer">
              Ver todas as empresas
            </button>
          </p>
        ) : (
          <Choice
            label="Quais empresas"
            value={onlyPortfolio ? 'minhas' : 'todas'}
            onChange={(v) => setOnlyPortfolio(v === 'minhas')}
            options={[
              ['minhas', 'Da minha carteira'],
              ['todas', 'Todas'],
            ]}
          />
        )}
        <select aria-label="Tipo de comunicado" value={category} onChange={(e) => setCategory(e.target.value as '' | AnnouncementCategory)} className="field w-auto!">
          <option value="">Todos os tipos</option>
          {(Object.keys(CATEGORY_LABELS) as AnnouncementCategory[]).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
        <span className="ml-auto flex items-center gap-3">
          {data?.latest_on && <span className="text-note text-muted">o mais novo é de {formatDateBR(data.latest_on)}</span>}
          <button type="button" onClick={sync} disabled={syncing} className="btn">
            {syncing ? 'Buscando...' : 'Buscar novos'}
          </button>
        </span>
      </div>

      {!data ? (
        <p className="text-body text-muted">{failed ? 'Não foi possível carregar.' : 'Carregando...'}</p>
      ) : data.items.length === 0 ? (
        <p className="max-w-prose rounded-block bg-panel p-5 text-body text-ink">
          {data.latest_on === null
            ? 'Nenhum comunicado baixado ainda. São os documentos que as empresas entregam à CVM. Use Buscar novos.'
            : 'Nenhum comunicado com este filtro. FIIs, ETFs e empresas estrangeiras não fazem parte deste arquivo da CVM.'}
        </p>
      ) : (
        <div className="space-y-(--gap)">
          {days.map(([day, items]) => (
            <section key={day} aria-label={formatDateBR(day)} className="grid gap-x-8 md:grid-cols-[7rem_minmax(0,1fr)]">
              <h2 className="py-2.5 text-body font-semibold text-ink tabular-nums">{formatDateBR(day)}</h2>
              <ul>
                {items.map((item) => (
                  <li key={item.id} className={`border-t py-2.5 text-body ${item.category === 'fato_relevante' ? 'border-l-2 border-l-warn border-t-line pl-3' : 'border-line'}`}>
                    <AnnouncementLink item={item} />
                    <p className="flex flex-wrap items-center gap-x-2 text-note text-muted">
                      <span className={item.category === 'fato_relevante' ? 'font-semibold text-warn' : ''}>{CATEGORY_LABELS[item.category]}</span>
                      {item.tickers.map((t) => (
                        <TickerLink key={t} ticker={t} className="font-medium text-ink" />
                      ))}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {data && data.total > data.items.length && (
        <button type="button" onClick={() => setLimit((v) => Math.min(300, v + PAGE_SIZE))} disabled={limit >= 300} className="btn">
          Mostrar mais ({data.items.length} de {data.total.toLocaleString('pt-BR')})
        </button>
      )}
    </>
  );
}
