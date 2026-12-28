import { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { api } from '../api/client';
import type { MissingCorporateEvent } from '../types';
import { formatDateBR } from '../utils/format';
import { TickerLink } from './TickerLink';
import { maskAmount } from '../utils/privacy';

interface CorporateEventsNoticeProps {
  portfolioVersion: number;
  /** Only the events of this asset. */
  ticker?: string;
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

export function CorporateEventsNotice({ portfolioVersion, ticker, onRegister, onNotify }: CorporateEventsNoticeProps) {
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

  return (
    <section
      aria-label="Eventos societários não lançados"
      className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
    >
      <div className="flex items-center gap-2 font-semibold">
        <GitBranch className="h-4 w-4 shrink-0" />
        Eventos societários não lançados
      </div>
      <p className="mt-1">
        As cotações já consideram estes eventos. Sem o lançamento, a carteira mostra uma perda que não existe.
      </p>
      <ul className="mt-3 space-y-2">
        {events.map((event) => (
          <li key={`${event.id}-${event.asset_id}`} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <TickerLink ticker={event.ticker} className="font-bold" /> em {formatDateBR(event.event_date)} — {describe(event)}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                onClick={() => onRegister(event)}
                className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Lançar
              </button>
              <button
                type="button"
                onClick={() => handleDismiss(event)}
                className="rounded-lg border border-amber-200 px-3 py-1.5 font-semibold cursor-pointer"
              >
                Ignorar
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
