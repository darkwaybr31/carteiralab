import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AttributionRow, MonthlyReturnItem, PerformanceAttribution, PerformanceMetrics, PerformancePeriod, PerformanceResponse } from '../types';
import { formatDateBR, formatDecimal, formatPct, signedBRL, toneOf } from '../utils/format';
import { PERFORMANCE_LAYOUT } from '../utils/layout';
import { cascade, yearsOf } from '../utils/returns';
import { tint } from '../utils/tint';
import { Layout } from './Layout';
import type { ReturnLine } from './ReturnChart';
import { TickerLink } from './TickerLink';
import { Choice, Section } from './Ui';

const ReturnChart = lazy(() => import('./ReturnChart'));
const EvolutionChart = lazy(() => import('./EvolutionChart'));

interface PerformancePageProps {
  portfolioVersion: number;
  refreshing: boolean;
  onRefreshQuotes: () => void;
  customizing: boolean;
  onCustomized: () => void;
}

const PERIODS: ReadonlyArray<readonly [PerformancePeriod, string]> = [
  ['3m', '3 meses'],
  ['6m', '6 meses'],
  ['ytd', 'Este ano'],
  ['1y', '1 ano'],
  ['all', 'Tudo'],
];

const PORTFOLIO: ReturnLine = { key: 'portfolio_pct', label: 'Carteira', color: 'var(--accent)' };

/** Lines that cross can be told apart without the colour: by the name at the end and by the dashes. */
const REFERENCES: Array<ReturnLine & { total: keyof PerformanceMetrics }> = [
  { key: 'cdi_pct', label: 'CDI', color: 'var(--chart-3)', total: 'cdi_return_pct' },
  { key: 'ibov_pct', label: 'Ibovespa', color: 'var(--chart-2)', total: 'ibov_return_pct' },
  { key: 'ipca_pct', label: 'IPCA', color: 'var(--muted)', dash: '2 4', total: 'ipca_return_pct' },
  { key: 'sp500_brl_pct', label: 'S&P 500', color: 'var(--chart-5)', dash: '7 4', total: 'sp500_brl_return_pct' },
];

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]}/${ym.slice(2, 4)}`;
const signedPoints = (value: number) => `${value > 0 ? '+' : ''}${formatDecimal(value)}`;

export function PerformancePage({ portfolioVersion, refreshing, onRefreshQuotes, customizing, onCustomized }: PerformancePageProps) {
  const [period, setPeriod] = useState<PerformancePeriod>('all');
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api.getPerformance(period).then(
      (res) => !cancelled && setData(res),
      (err) => !cancelled && setError(err instanceof Error ? err.message : 'Não foi possível carregar a rentabilidade.')
    );
    return () => {
      cancelled = true;
    };
  }, [period, portfolioVersion, attempt]);

  if (error)
    return (
      <p role="alert" className="text-body text-loss">
        {error}{' '}
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="link cursor-pointer">
          Tentar de novo
        </button>
      </p>
    );
  if (!data) return <p className="py-12 text-body text-muted">Calculando a rentabilidade...</p>;
  if (data.series.length === 0) return <p className="text-body text-muted">Registre uma compra para ver a evolução da carteira.</p>;

  const { attribution } = data;
  const blocks = {
    comparacao: <Comparison data={data} period={period} onPeriod={setPeriod} refreshing={refreshing} onRefreshQuotes={onRefreshQuotes} />,
    meses: data.monthly_returns.length > 0 ? <Months items={data.monthly_returns} metrics={data.metrics} /> : null,
    origem: attribution && attribution.by_class.length > 0 ? <Origin result={attribution} /> : null,
    ativos:
      attribution && attribution.top_contributors.length + attribution.top_detractors.length > 0 ? (
        <Movers rows={[...attribution.top_contributors, ...[...attribution.top_detractors].reverse()]} />
      ) : null,
    classes: attribution && attribution.by_class.length > 0 ? <Classes rows={attribution.by_class} /> : null,
    aportes: data.metrics.xirr_annual_pct != null && data.metrics.twr_annual_pct != null ? <Timing metrics={data.metrics} /> : null,
    evolucao: (
      <Section
        title="Patrimônio e dinheiro aplicado"
        action={
          <p className="flex gap-4 text-note text-muted">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-0.5 w-4 bg-accent" /> patrimônio
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" /> dinheiro aplicado, menos o que saiu
            </span>
          </p>
        }
      >
        <div className="h-64">
          <Suspense fallback={null}>
            <EvolutionChart series={data.series} />
          </Suspense>
        </div>
      </Section>
    ),
  };

  return <Layout page={PERFORMANCE_LAYOUT} blocks={blocks} columns="lg:grid-cols-2" editing={customizing} onClose={onCustomized} />;
}

function Comparison({
  data,
  period,
  onPeriod,
  refreshing,
  onRefreshQuotes,
}: {
  data: PerformanceResponse;
  period: PerformancePeriod;
  onPeriod: (p: PerformancePeriod) => void;
  refreshing: boolean;
  onRefreshQuotes: () => void;
}) {
  const [hidden, setHidden] = useState<string[]>(['sp500_brl_pct']);
  const [focus, setFocus] = useState<string | null>(null);
  const m = data.metrics;
  const lines = [PORTFOLIO, ...REFERENCES.filter((r) => !hidden.includes(r.key))];

  return (
    <section aria-label="Retorno da carteira" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:p-6">
      <div>
        <p className="text-body text-muted">Retorno da carteira</p>
        <p className={`text-figure font-semibold tracking-tight tabular-nums ${toneOf(m.portfolio_return_pct)}`}>{formatPct(m.portfolio_return_pct, true)}</p>
        {m.start_date && m.end_date && (
          <p className="text-note text-muted tabular-nums">
            de {formatDateBR(m.start_date)} a {formatDateBR(m.end_date)}, com proventos
          </p>
        )}
        <table className="tbl mt-4">
          <thead>
            <tr>
              <th scope="col">Comparar com</th>
              <th scope="col" className="num">
                Rendeu
              </th>
              <th scope="col" className="num">
                Você, em pontos
              </th>
            </tr>
          </thead>
          <tbody>
            {REFERENCES.map((r) => {
              const on = !hidden.includes(r.key);
              const total = m[r.total] as number;
              const ahead = m.portfolio_return_pct - total;
              return (
                <tr key={r.key} onMouseEnter={() => on && setFocus(r.key)} onMouseLeave={() => setFocus(null)}>
                  <th scope="row" className="font-normal">
                    <label className="flex cursor-pointer items-center gap-2 text-ink">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          setFocus(null);
                          setHidden(on ? [...hidden, r.key] : hidden.filter((k) => k !== r.key));
                        }}
                        style={{ accentColor: r.color }}
                      />
                      {r.label}
                    </label>
                  </th>
                  <td className="num">{formatPct(total, true)}</td>
                  <td className={`num font-medium ${toneOf(ahead)}`}>{signedPoints(ahead)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {m.pct_of_cdi !== null && m.pct_of_cdi > 0 && (
          <p className="mt-3 text-note text-muted tabular-nums">
            {formatDecimal(m.pct_of_cdi, 0)}% do CDI. Acima da inflação: {formatPct(m.real_return_pct, true)}.
          </p>
        )}
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
          <Choice label="Período" value={period} onChange={onPeriod} options={PERIODS} />
        </div>
        {data.series.length > 1 ? (
          <Suspense fallback={<div style={{ height: 300 }} />}>
            <ReturnChart series={data.series} lines={lines} focus={focus} />
          </Suspense>
        ) : (
          <p className="py-24 text-center text-body text-muted">A curva aparece depois do segundo dia de carteira.</p>
        )}
        {m.data_mode !== 'live' && (
          <p className="mt-2 text-note text-warn">
            {m.data_mode === 'mixed' ? 'Parte da curva é estimada pelos preços dos seus lançamentos.' : 'A curva é estimada pelos preços dos seus lançamentos.'}{' '}
            <button type="button" onClick={onRefreshQuotes} disabled={refreshing} className="link cursor-pointer">
              {refreshing ? 'Baixando histórico...' : 'Baixar o histórico real'}
            </button>
          </p>
        )}
      </div>
    </section>
  );
}

type Measure = 'retorno' | 'cdi' | 'ibov';

/** A year in a line and a month in a square. */
function Months({ items, metrics }: { items: MonthlyReturnItem[]; metrics: PerformanceMetrics }) {
  const [measure, setMeasure] = useState<Measure>('retorno');
  const [shown, setShown] = useState<MonthlyReturnItem | null>(null);
  const valueOf = (m: { return_pct: number; cdi_pct: number; ibov_pct: number }) =>
    measure === 'retorno' ? m.return_pct : m.return_pct - (measure === 'cdi' ? m.cdi_pct : m.ibov_pct);
  const write = (value: number) => (measure === 'retorno' ? formatPct(value, true) : signedPoints(value));
  const above = items.filter((m) => m.return_pct > m.cdi_pct).length;

  return (
    <Section
      title="Mês a mês"
      note={`Acima do CDI em ${above} de ${items.length} ${items.length === 1 ? 'mês' : 'meses'}.${
        items.length > 1 && metrics.best_month && metrics.worst_month
          ? ` Melhor: ${monthName(metrics.best_month.month)}, ${formatPct(metrics.best_month.return_pct, true)}. Pior: ${monthName(metrics.worst_month.month)}, ${formatPct(metrics.worst_month.return_pct, true)}.`
          : ''
      }`}
      action={
        <Choice
          label="O que mostrar em cada mês"
          value={measure}
          onChange={setMeasure}
          options={[
            ['retorno', 'Retorno'],
            ['cdi', 'Contra o CDI'],
            ['ibov', 'Contra o Ibovespa'],
          ]}
        />
      }
    >
      <div className="space-y-4" onMouseLeave={() => setShown(null)}>
        {yearsOf(items).map((y) => (
          <div key={y.year} className="grid items-center gap-x-4 gap-y-1.5 lg:grid-cols-[6.5rem_minmax(0,1fr)]">
            <p className="flex items-baseline justify-between gap-2 text-body lg:block">
              <strong className="font-semibold text-ink">{y.year}</strong>
              <span className={`tabular-nums lg:block ${toneOf(valueOf(y.total))}`}>{write(valueOf(y.total))}</span>
            </p>
            <ul className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-12">
              {y.months.map((m, i) => (
                <li
                  key={MONTHS[i]}
                  onMouseEnter={() => setShown(m)}
                  className={`rounded-box px-1.5 py-2 text-center text-note ${m ? 'text-ink' : 'text-muted'}`}
                  style={{ backgroundColor: m ? tint(valueOf(m), 5) : 'var(--panel)' }}
                >
                  <span className="block">{MONTHS[i]}</span>
                  <span className="block font-medium whitespace-nowrap tabular-nums">{m ? write(valueOf(m)) : '–'}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-2 min-h-5 text-note text-muted tabular-nums">
        {shown ? (
          <>
            <strong className="font-semibold text-ink">{monthName(shown.month)}</strong> · carteira {formatPct(shown.return_pct, true)} · CDI {formatPct(shown.cdi_pct, true)} · Ibovespa{' '}
            {formatPct(shown.ibov_pct, true)}
          </>
        ) : measure === 'retorno' ? (
          'Verde é ganho e vermelho é perda; a cor mais forte começa em 5%.'
        ) : (
          'Diferença em pontos percentuais. Verde é acima da referência.'
        )}
      </p>
    </Section>
  );
}

const sum = (rows: AttributionRow[], key: 'price_return_brl' | 'dividends_brl' | 'fx_effect_brl' | 'realized_brl' | 'total_pnl_brl') =>
  rows.reduce((acc, r) => acc + r[key], 0);

/** How the parts add up to the result. */
function Origin({ result }: { result: PerformanceAttribution }) {
  const { steps, zero } = cascade(
    [
      { label: 'Do que você tem', value: result.total_price_return_brl },
      { label: 'Câmbio', value: result.total_fx_effect_brl },
      { label: 'Das vendas já feitas', value: result.total_realized_brl },
      { label: 'Proventos', value: result.total_dividends_brl },
    ],
    'Resultado'
  );
  return (
    <Section title="De onde veio o resultado" note="Desde a primeira compra, seja qual for o período do gráfico.">
      <ul className="border-t border-line pt-3">
        {steps.map((s, i) => {
          const total = i === steps.length - 1;
          return (
            <li key={s.label} className={`grid grid-cols-[9rem_minmax(0,1fr)_7rem] items-center gap-3 py-1.5 text-body ${total ? 'mt-1.5 border-t border-line-strong pt-3 font-semibold' : ''}`}>
              <span className="text-ink">{s.label}</span>
              <span aria-hidden="true" className="relative h-5">
                <span className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${zero}%` }} />
                <span
                  className="grow absolute inset-y-0.5 min-w-0.5 rounded-xs"
                  style={{ left: `${s.from}%`, width: `${s.to - s.from}%`, backgroundColor: total ? 'var(--accent)' : s.value < 0 ? 'var(--map-down)' : 'var(--map-up)' }}
                />
              </span>
              <span className={`text-right tabular-nums ${toneOf(s.value)}`}>{signedBRL(total ? result.total_pnl_brl : s.value)}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** Best at the top, worst at the bottom, on the two sides of zero. */
function Movers({ rows }: { rows: AttributionRow[] }) {
  const values = rows.map((r) => r.total_pnl_brl);
  const low = Math.min(0, ...values);
  const span = Math.max(0, ...values) - low || 1;
  const zero = (-low / span) * 100;
  return (
    <Section title="Quem mais pesou" note="Ativos que mais somaram e mais tiraram, com proventos e vendas.">
      <ul className="border-t border-line pt-3">
        {rows.map((r) => {
          const size = (Math.abs(r.total_pnl_brl) / span) * 100;
          return (
            <li key={r.key} className="grid grid-cols-[7.5rem_minmax(0,1fr)_7rem] items-center gap-3 py-1.5 text-body">
              <TickerLink ticker={r.key} className="truncate py-1 font-medium text-ink" />
              <span aria-hidden="true" className="relative h-5">
                <span className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${zero}%` }} />
                <span
                  className="absolute inset-y-0.5 min-w-0.5 rounded-xs"
                  style={{ left: `${r.total_pnl_brl < 0 ? zero - size : zero}%`, width: `${size}%`, backgroundColor: r.total_pnl_brl < 0 ? 'var(--map-down)' : 'var(--map-up)' }}
                />
              </span>
              <span className={`text-right tabular-nums ${toneOf(r.total_pnl_brl)}`}>{signedBRL(r.total_pnl_brl)}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Classes({ rows }: { rows: AttributionRow[] }) {
  const cell = (value: number) => (value === 0 ? <span className="text-muted">–</span> : <span className={toneOf(value)}>{signedBRL(value)}</span>);
  return (
    <Section title="Resultado por classe" note="Desde a primeira compra. Os pontos são sobre todo o dinheiro que já foi investido.">
      <table className="tbl">
        <thead>
          <tr>
            <th scope="col">Classe</th>
            <th scope="col" className="num max-md:hidden">Valorização</th>
            <th scope="col" className="num max-md:hidden">Câmbio</th>
            <th scope="col" className="num max-md:hidden">Vendas já feitas</th>
            <th scope="col" className="num max-md:hidden">Proventos</th>
            <th scope="col" className="num">Resultado</th>
            <th scope="col" className="num">Pontos</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="font-medium text-ink">{r.label}</th>
              <td className="num max-md:hidden">{cell(r.price_return_brl)}</td>
              <td className="num max-md:hidden">{cell(r.fx_effect_brl)}</td>
              <td className="num max-md:hidden">{cell(r.realized_brl)}</td>
              <td className="num max-md:hidden">{cell(r.dividends_brl)}</td>
              <td className="num font-medium">{cell(r.total_pnl_brl)}</td>
              <td className="num text-muted">{signedPoints(r.contribution_pct)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td className="num max-md:hidden">{signedBRL(sum(rows, 'price_return_brl'))}</td>
            <td className="num max-md:hidden">{signedBRL(sum(rows, 'fx_effect_brl'))}</td>
            <td className="num max-md:hidden">{signedBRL(sum(rows, 'realized_brl'))}</td>
            <td className="num max-md:hidden">{signedBRL(sum(rows, 'dividends_brl'))}</td>
            <td className="num">{signedBRL(sum(rows, 'total_pnl_brl'))}</td>
            <td className="num">{signedPoints(rows.reduce((acc, r) => acc + r.contribution_pct, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </Section>
  );
}

/** What the dates of the deposits did to the return. */
function Timing({ metrics: m }: { metrics: PerformanceMetrics }) {
  const gap = m.behavior_gap_pct ?? 0;
  return (
    <Section title="O efeito das datas dos aportes">
      <div className="rounded-block bg-panel p-5">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-3">
          {(
            [
              ['A carteira, por ano', formatPct(m.twr_annual_pct as number, true), 'Como se todo o dinheiro estivesse lá desde o começo.', m.twr_annual_pct as number],
              ['O seu dinheiro, por ano', formatPct(m.xirr_annual_pct as number, true), 'Conta quando e quanto você aplicou e retirou.', m.xirr_annual_pct as number],
              ['Diferença, em pontos', signedPoints(gap), gap >= 0 ? 'Você aplicou mais em momentos bons.' : 'Você aplicou mais antes de quedas. Aportes regulares reduzem isso.', gap],
            ] as const
          ).map(([label, text, note, value]) => (
            <div key={label}>
              <dt className="text-note text-muted">{label}</dt>
              <dd className={`text-head font-semibold tabular-nums ${toneOf(value)}`}>{text}</dd>
              <dd className="text-note text-muted">{note}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}

