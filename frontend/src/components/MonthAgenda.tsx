import { useState } from 'react';
import type { HomeEvent } from '../types';
import { formatBRL } from '../utils/format';

const isoOf = (day: Date) => new Date(day.getTime() - day.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const longDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace(/\./g, '').replace(' de ', ' ');

/** The coming days as a calendar. Choosing a day leaves only its events in the list. */
export function MonthAgenda({ events, days, hrefOf }: { events: HomeEvent[]; days: number; hrefOf: (event: HomeEvent) => string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const last = new Date(today);
  last.setDate(today.getDate() + days);
  const cells: Date[] = [];
  for (const d = new Date(monday); d <= last || cells.length % 7 !== 0; d.setDate(d.getDate() + 1)) cells.push(new Date(d));

  const countOn = (iso: string) => events.filter((e) => e.date === iso).length;
  const shown = chosen ? events.filter((e) => e.date === chosen) : events;

  return (
    <>
      <div className="grid grid-cols-7 gap-1 text-center text-note tabular-nums">
        {['s', 't', 'q', 'q', 's', 's', 'd'].map((d, i) => (
          <span key={i} aria-hidden="true" className="text-muted">
            {d}
          </span>
        ))}
        {cells.map((d) => {
          const iso = isoOf(d);
          const count = countOn(iso);
          const outside = d < today || d > last;
          const isToday = iso === isoOf(today);
          const face = `flex h-8 items-center justify-center rounded-box ${isToday ? 'ring-1 ring-ink' : ''}`;
          return count > 0 ? (
            <button
              key={iso}
              type="button"
              aria-pressed={chosen === iso}
              aria-label={`${longDay(iso)}: ${count} ${count === 1 ? 'evento' : 'eventos'}`}
              onClick={() => setChosen(chosen === iso ? null : iso)}
              className={`${face} cursor-pointer font-semibold ${chosen === iso ? 'bg-action text-on-action' : 'bg-accent-soft text-accent hover:bg-line'}`}
            >
              {d.getDate()}
            </button>
          ) : (
            <span key={iso} className={`${face} ${outside && !isToday ? 'text-muted' : 'text-ink'}`} aria-hidden={outside && !isToday}>
              {d.getDate()}
            </span>
          );
        })}
      </div>
      <ol className="mt-3 text-body">
        {shown.map((e, i) => (
          <li key={`${e.date}-${i}`} className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2 border-t border-line py-2">
            <time dateTime={e.date} className="text-muted tabular-nums">
              {e.date === shown[i - 1]?.date ? '' : shortDay(e.date)}
            </time>
            <div className="min-w-0">
              <a href={hrefOf(e)} className="text-ink underline-offset-2 hover:underline">
                {e.title}
              </a>
              {e.amount_brl != null && (
                <div className="text-muted tabular-nums">
                  {e.estimated && 'cerca de '}
                  {formatBRL(e.amount_brl)}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {chosen && (
        <button type="button" onClick={() => setChosen(null)} className="link mt-1 cursor-pointer text-body">
          Ver todos os dias
        </button>
      )}
    </>
  );
}
