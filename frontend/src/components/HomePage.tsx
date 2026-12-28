import {
  Bell,
  BookMarked,
  CalendarClock,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  GitBranch,
  Landmark,
  Receipt,
  RefreshCw,
  Target,
} from 'lucide-react';
import type { HomeData, HomeEvent, HomeTask, PortfolioSummary } from '../types';
import { formatBRL, formatDateBR, formatPct } from '../utils/format';
import { assetHref, pageHref } from '../utils/navigation';
import { maskText } from '../utils/privacy';
import { GOAL_STATUS, GoalProgress } from './GoalProgress';

interface HomePageProps {
  summary: PortfolioSummary;
  /** Null while loading. */
  data: HomeData | null;
  failed: boolean;
  refreshing: boolean;
  valuesHidden: boolean;
  onToggleValues: () => void;
  onRefreshQuotes: () => void;
  onRetry: () => void;
}

const TASK_ICONS: Record<HomeTask['kind'], typeof Bell> = {
  darf: Landmark,
  evento: GitBranch,
  alerta: Bell,
  revisao: BookMarked,
  vencimento: CalendarClock,
  cotacao: RefreshCw,
  custo: Receipt,
  meta: Target,
};
const EVENT_ICONS: Record<HomeEvent['kind'], typeof Bell> = {
  darf: Landmark,
  provento: Coins,
  vencimento: CalendarClock,
  revisao: BookMarked,
};
const SEVERITY: Record<HomeTask['severity'], { label: string; style: string }> = {
  urgente: { label: 'Urgente', style: 'bg-rose-50 text-rose-700' },
  atencao: { label: 'Atenção', style: 'bg-amber-50 text-amber-700' },
  info: { label: 'Aviso', style: 'bg-slate-100 text-slate-600' },
};
const ACTION =
  'shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer';

function taskLink(task: HomeTask): { href: string; label: string } {
  switch (task.kind) {
    case 'darf':
      return { href: pageHref('taxes'), label: 'Ver DARF' };
    case 'alerta':
      return { href: pageHref('alerts'), label: 'Ver alerta' };
    case 'revisao':
      return { href: pageHref('journal'), label: 'Revisar' };
    case 'meta':
      return { href: pageHref('goals'), label: 'Ver meta' };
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

/** 'qua, dez' */
const weekdayAndMonth = (iso: string) => {
  const day = new Date(`${iso}T12:00:00`);
  const part = (options: Intl.DateTimeFormatOptions) => day.toLocaleDateString('pt-BR', options).replace('.', '');
  return `${part({ weekday: 'short' })}, ${part({ month: 'short' })}`;
};

export function HomePage({
  summary,
  data,
  failed,
  refreshing,
  valuesHidden,
  onToggleValues,
  onRefreshQuotes,
  onRetry,
}: HomePageProps) {
  const total = summary.total_pnl_brl + summary.total_dividends_brl;
  const days = data ? [...new Set(data.events.map((e) => e.date))] : [];
  const pending = failed ? (
    <div className="flex items-center justify-between gap-3 px-5 py-6 text-xs text-slate-500">
      Não foi possível carregar.
      <button type="button" onClick={onRetry} className={ACTION}>
        Tentar de novo
      </button>
    </div>
  ) : (
    <p className="px-5 py-6 text-xs text-slate-500">Carregando...</p>
  );

  return (
    <>
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold text-slate-500">Patrimônio total</h2>
            <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{formatBRL(summary.total_value_brl)}</p>
          </div>
          <button type="button" onClick={onToggleValues} aria-pressed={valuesHidden} className={`${ACTION} inline-flex items-center gap-1.5`}>
            {valuesHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {valuesHidden ? 'Mostrar valores' : 'Ocultar valores'}
          </button>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-slate-500">Valorização</dt>
            <dd className={`mt-0.5 font-semibold tabular-nums ${summary.total_pnl_brl >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
              {formatBRL(summary.total_pnl_brl)} ({formatPct(summary.total_pnl_pct, true)})
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Proventos recebidos</dt>
            <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">{formatBRL(summary.total_dividends_brl)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Valorização + proventos</dt>
            <dd className={`mt-0.5 font-semibold tabular-nums ${total >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatBRL(total)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Carteira</dt>
            <dd className="mt-0.5 font-semibold text-slate-900">
              <a href={pageHref('overview')} className="text-blue-700 underline-offset-2 hover:underline">
                Ver {summary.asset_count} ativos
              </a>
            </dd>
          </div>
        </dl>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white shadow-xs lg:col-span-2">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">
            Pendências{data && data.tasks.length > 0 && ` (${data.tasks.length})`}
          </h2>
          {!data ? (
            pending
          ) : data.tasks.length === 0 ? (
            <p className="flex items-center gap-2 px-5 py-6 text-xs text-slate-600">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Nada pendente. Tudo em dia por aqui.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.tasks.map((task, i) => {
                const Icon = TASK_ICONS[task.kind];
                const link = taskLink(task);
                return (
                  <li key={`${task.kind}-${task.title}-${task.date}-${i}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:flex-nowrap">
                    <Icon className="h-4 w-4 shrink-0 text-slate-500" />
                    <div className="min-w-0 flex-1 basis-60 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{maskText(task.title)}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${SEVERITY[task.severity].style}`}>
                          {SEVERITY[task.severity].label}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-500">{maskText(task.detail)}</p>
                    </div>
                    {task.amount_brl != null && (
                      <span className="text-xs font-semibold text-slate-900 tabular-nums">{formatBRL(task.amount_brl)}</span>
                    )}
                    {task.kind === 'cotacao' ? (
                      <button type="button" onClick={onRefreshQuotes} disabled={refreshing} className={ACTION}>
                        {refreshing ? 'Atualizando...' : 'Atualizar'}
                      </button>
                    ) : (
                      <a href={link.href} aria-label={`${link.label}: ${task.title}`} className={ACTION}>
                        {link.label}
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-5">
        {data && data.goals.length > 0 && (
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
            <h2 className="flex items-center justify-between border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">
              Metas
              <a href={pageHref('goals')} className="text-xs font-semibold text-blue-700 underline-offset-2 hover:underline">
                Ver todas
              </a>
            </h2>
            <ul className="space-y-4 px-5 py-4 text-xs">
              {data.goals.slice(0, 4).map((goal) => (
                <li key={goal.id}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-semibold text-slate-900">{goal.name}</span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${GOAL_STATUS[goal.status].style}`}>
                      {GOAL_STATUS[goal.status].label}
                    </span>
                  </div>
                  <GoalProgress goal={goal} />
                  <div className="mt-1 text-slate-500 tabular-nums">
                    {formatBRL(goal.saved_brl)} de {formatBRL(goal.target_brl)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Próximos 30 dias</h2>
          {!data ? (
            pending
          ) : days.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-500">Nenhum vencimento, provento ou revisão previstos.</p>
          ) : (
            <ol className="divide-y divide-slate-100">
              {days.map((day) => (
                <li key={day} className="flex gap-4 px-5 py-3 text-xs">
                  <div className="w-12 shrink-0 text-center">
                    <div className="text-base font-bold text-slate-900 tabular-nums">{day.slice(8)}</div>
                    <div className="text-[10px] text-slate-500">
                      <span className="sr-only">{formatDateBR(day)}, </span>
                      {weekdayAndMonth(day)}
                    </div>
                  </div>
                  <ul className="min-w-0 flex-1 space-y-2">
                    {data.events
                      .filter((e) => e.date === day)
                      .map((e, i) => {
                        const Icon = EVENT_ICONS[e.kind];
                        return (
                          <li key={i} className="flex items-start gap-2">
                            <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <div className="min-w-0">
                              <a href={eventHref(e)} className="font-semibold text-slate-900 underline-offset-2 hover:underline">
                                {e.title}
                              </a>
                              {e.amount_brl != null && (
                                <div className="text-slate-500 tabular-nums">
                                  {formatBRL(e.amount_brl)}
                                  {e.estimated && ' (estimado)'}
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </section>
        </div>
      </div>
    </>
  );
}
