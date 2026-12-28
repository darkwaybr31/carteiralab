import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { MissingCorporateEvent } from '../types';
import { formatDateBR } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { TickerLink } from './TickerLink';
import { maskAmount } from '../utils/privacy';

interface CorporateEventsNoticeProps {
  portfolioVersion: number;
  /** Only the events of this asset. */
  ticker?: string;
  /** One line, with the way to the full list: the pending items live on the home page. */
  brief?: boolean;
  onRegister: (event: MissingCorporateEvent) => void;
  onNotify: (msg: string) => void;
}

const formatNumber = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 6 });
const shares = (value: number) => maskAmount(formatNumber(value));

function describe(event: MissingCorporateEvent): string {
  if (event.suggested_type === 'bonus') {
    return `bonificação de ${formatNumber((event.factor - 1) * 100)}%: ${shares(event.suggested_quantity)} novas ações sobre ${shares(event.quantity_before)}`;
  }
  const after = shares(event.quantity_before * event.factor);
  const label = event.factor > 1 ? 'desdobramento' : 'grupamento';
  return `${label}: ${shares(event.quantity_before)} → ${after} ações`;
}

export function CorporateEventsNotice({ portfolioVersion, ticker, brief = false, onRegister, onNotify }: CorporateEventsNoticeProps) {
  const [allEvents, setEvents] = useState<MissingCorporateEvent[]>([]);

  useEffect(() => {
    let cancelled = false;
    api
      .getMissingCorporateEvents()
      .then((res) => {
        if (!cancelled) setEvents(res);
      })
      .catch(() => {
        if (!cancelled) setEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const handleDismiss = async (event: MissingCorporateEvent) => {
    try {
      await api.dismissCorporateEvent(event.id);
      setEvents((cur) => cur.filter((e) => e.id !== event.id));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao ignorar o evento.');
    }
  };

  const events = ticker ? allEvents.filter((e) => e.ticker.toUpperCase() === ticker) : allEvents;
  if (events.length === 0) return null;

  if (brief) {
    const tickers = [...new Set(events.map((e) => e.ticker))].join(', ');
    return (
      <p className="border-l-2 border-warn pl-3 text-body text-ink">
        <span className="font-medium text-warn">
          {events.length === 1 ? 'Um evento não lançado' : `${events.length} eventos não lançados`}
        </span>{' '}
        em {tickers}. Até lá, o resultado {events.length === 1 ? 'desse ativo' : 'desses ativos'} sai errado.{' '}
        <a href={pageHref('home')} className="link">
          Resolver no Início
        </a>
      </p>
    );
  }

  return (
    <section aria-label="Eventos societários não lançados" className="border-l-2 border-warn pl-4 text-body text-ink">
      <h2 className="font-semibold text-warn">Eventos não lançados</h2>
      <p className="text-muted">As cotações já consideram estes eventos. Sem o lançamento, a carteira mostra uma perda que não existe.</p>
      <ul className="mt-2">
        {events.map((event) => (
          <li key={`${event.id}-${event.asset_id}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>
              <TickerLink ticker={event.ticker} className="font-semibold text-ink" /> em {formatDateBR(event.event_date)}, {describe(event)}
            </span>
            <span className="flex gap-2">
              <button type="button" onClick={() => onRegister(event)} className="btn btn-primary">
                Lançar
              </button>
              <button type="button" onClick={() => handleDismiss(event)} className="btn">
                Ignorar
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
