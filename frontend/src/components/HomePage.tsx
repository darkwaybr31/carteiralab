import { lazy, Suspense, useMemo } from 'react';
import type { HomeData, HomeEvent, HomeTask, PortfolioSummary, Pulse } from '../types';
import { formatBRL } from '../utils/format';
import { assetHref, pageHref } from '../utils/navigation';
import { maskText } from '../utils/privacy';
import { GOAL_STATUS, GoalRing } from './GoalProgress';
import { HOME_LAYOUT } from '../utils/layout';
import { HomeHero } from './HomeHero';
import { Layout } from './Layout';
import { MonthAgenda } from './MonthAgenda';
import { PortfolioMap } from './PortfolioMap';
import { Section } from './Ui';

// Hidden until the user asks for them
const AllocationDonut = lazy(() => import('./AllocationBlocks').then((m) => ({ default: m.AllocationDonut })));
const AllocationBars = lazy(() => import('./AllocationBlocks').then((m) => ({ default: m.AllocationBars })));

interface HomePageProps {
  summary: PortfolioSummary;
  /** Null while loading, or when there are no quotes. */
  pulse: Pulse | null;
  /** Null while loading. */
  data: HomeData | null;
  failed: boolean;
  refreshing: boolean;
  onRefreshQuotes: () => void;
  onRetry: () => void;
  customizing: boolean;
  onCustomized: () => void;
}

function taskLink(task: HomeTask): { href: string; label: string } {
  switch (task.kind) {
    case 'darf':
      return { href: pageHref('taxes'), label: 'Ver DARF' };
    case 'alerta':
      return { href: pageHref('alerts'), label: 'Ver alerta' };
    case 'revisao':
      return { href: pageHref('journal'), label: 'Revisar' };
    case 'evento':
      return { href: assetHref(task.ticker ?? ''), label: 'Lançar' };
    default:
      return { href: assetHref(task.ticker ?? ''), label: 'Abrir ativo' };
  }
}

function eventHref(event: HomeEvent): string {
  if (event.kind === 'darf') return pageHref('taxes');
  if (event.kind === 'revisao') return pageHref('journal');
  return assetHref(event.ticker ?? '');
}

export function HomePage({ summary, pulse, data, failed, refreshing, onRefreshQuotes, onRetry, customizing, onCustomized }: HomePageProps) {
  // The goals have a part of their own on this page
  const tasks = data?.tasks.filter((t) => t.kind !== 'meta') ?? [];
  const urgent = tasks.filter((t) => t.severity === 'urgente');
  const others = tasks.filter((t) => t.severity !== 'urgente');
  const open = useMemo(() => summary.holdings.filter((h) => !h.is_closed && h.current_value_brl > 0), [summary]);

  const waiting = failed ? (
    <p className="py-3 text-body text-muted">
      Não foi possível carregar.{' '}
      <button type="button" onClick={onRetry} className="link cursor-pointer">
        Tentar de novo
      </button>
    </p>
  ) : (
    <p className="py-3 text-body text-muted">Carregando...</p>
  );

  const blocks = {
    patrimonio: <HomeHero summary={summary} pulse={pulse} />,
    mapa: <PortfolioMap holdings={open} pulse={pulse} />,
    pendencias: (
      <Section title={tasks.length > 0 ? `${tasks.length} ${tasks.length === 1 ? 'pendência' : 'pendências'}` : 'Pendências'}>
        {!data ? (
          waiting
        ) : tasks.length === 0 ? (
          <p className="rounded-block bg-panel p-5 text-body text-muted">Nada pendente. Aproveite para ver o mercado ou revisar suas teses.</p>
        ) : (
          <>
            {urgent.length > 0 && (
              <ul className="mb-4 grid gap-3 sm:grid-cols-2">
                {urgent.map((task, i) => {
                  const link = taskLink(task);
                  return (
                    <li key={`${task.title}-${i}`} className="flex flex-col rounded-block bg-[color-mix(in_oklab,var(--warn)_12%,var(--ground))] p-4 text-body">
                      <p className="font-semibold text-warn">{maskText(task.title)}</p>
                      {task.amount_brl != null && <p className="mt-1 text-head font-semibold text-ink tabular-nums">{formatBRL(task.amount_brl)}</p>}
                      <p className="mt-1 mb-3 text-ink">{maskText(task.detail)}</p>
                      <a href={link.href} aria-label={`${link.label}: ${task.title}`} className="btn btn-primary mt-auto self-start">
                        {link.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
            <ul>
              {others.map((task, i) => {
                const link = taskLink(task);
                return (
                  <li key={`${task.kind}-${task.title}-${task.date}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-line py-(--row) text-body">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">
                        {maskText(task.title)}
                        {task.amount_brl != null && <span className="ml-2 tabular-nums">{formatBRL(task.amount_brl)}</span>}
                      </p>
                      <p className="text-muted">{maskText(task.detail)}</p>
                    </div>
                    {task.kind === 'cotacao' ? (
                      <button type="button" onClick={onRefreshQuotes} disabled={refreshing} className="btn">
                        {refreshing ? 'Atualizando...' : 'Atualizar'}
                      </button>
                    ) : (
                      <a href={link.href} aria-label={`${link.label}: ${task.title}`} className="btn">
                        {link.label}
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Section>
    ),
    agenda: (
      <Section title="Próximos 30 dias" panel>
        {!data ? waiting : <MonthAgenda events={data.events} days={data.calendar_days} hrefOf={eventHref} />}
      </Section>
    ),
    metas: data && data.goals.length > 0 ? (
      <Section
        title="Metas"
        panel
        action={
          <a href={pageHref('goals')} className="link text-body">
            Ver metas
          </a>
        }
      >
        <ul className="space-y-3 text-body">
          {data.goals.slice(0, 4).map((goal) => (
            <li key={goal.id} className="flex items-center gap-3">
              <GoalRing goal={goal} />
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{goal.name}</p>
                <p className="text-note text-muted tabular-nums">
                  {formatBRL(goal.saved_brl)} de {formatBRL(goal.target_brl)}
                </p>
                <p className="text-note text-muted">{GOAL_STATUS[goal.status].label.toLowerCase()}</p>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    ) : null,
    rosca: (
      <Suspense fallback={null}>
        <AllocationDonut byClass={summary.by_class} />
      </Suspense>
    ),
    barras: (
      <Suspense fallback={null}>
        <AllocationBars byClass={summary.by_class} />
      </Suspense>
    ),
  };

  return (
    <Layout page={HOME_LAYOUT} blocks={blocks} columns="lg:grid-cols-[minmax(0,1fr)_20rem]" editing={customizing} onClose={onCustomized} />
  );
}
