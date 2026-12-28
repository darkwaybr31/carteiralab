import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { PerformancePeriod, PerformancePoint, PortfolioSummary, Pulse } from '../types';
import { formatBRL, formatDateBR, formatDecimal, formatPct, signedBRL, toneOf } from '../utils/format';
import { Choice } from './Ui';

const EvolutionChart = lazy(() => import('./EvolutionChart'));


/** The answer to "how am I doing?": the value, the day, and the way until here. */
export function HomeHero({ summary, pulse }: { summary: PortfolioSummary; pulse: Pulse | null }) {
  const [period, setPeriod] = useState<PerformancePeriod>('1y');
  const [series, setSeries] = useState<PerformancePoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const parts: Array<[label: string, value: number]> = [
    ['Do que você tem', summary.total_pnl_brl],
    ['Das vendas já feitas', summary.total_realized_brl],
    ['Proventos', summary.total_dividends_brl],
  ];
  const reference = (key: string) => (summary.indicators.sources[key] === 'fallback' ? ' (referência)' : '');

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getPerformance(period).then(
      (res) => !cancelled && setSeries(res.series),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [period, summary]);

  return (
    <section aria-label="Patrimônio" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:p-6">
      <div className="flex flex-col">
        <p className="text-body text-muted">Patrimônio</p>
        <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{formatBRL(summary.total_value_brl)}</p>
        {pulse?.effect_brl != null && pulse.effect_pct != null && pulse.day && (
          <p className="mt-1 text-lead font-medium tabular-nums" title={`Dados até ${formatDateBR(pulse.day)}, sem renda fixa`}>
            <span className={toneOf(pulse.effect_brl)}>
              {pulse.effect_brl > 0 ? '▲' : pulse.effect_brl < 0 ? '▼' : ''} {formatBRL(Math.abs(pulse.effect_brl))} ({formatPct(pulse.effect_pct, true)})
            </span>{' '}
            <span className="block text-note font-normal text-muted">no último fechamento de cada ativo</span>
          </p>
        )}
        <dl className="mt-4 space-y-1 text-body tabular-nums">
          {parts.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted">{label}</dt>
              <dd className={`font-medium ${toneOf(value)}`}>{signedBRL(value)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-line-strong pt-1 font-semibold">
            <dt className="text-ink">Resultado</dt>
            <dd className={`text-right ${toneOf(summary.total_result_brl)}`}>
              {signedBRL(summary.total_result_brl)}
              <span className="block text-note font-normal">{formatPct(summary.total_result_pct, true)} do que foi investido</span>
            </dd>
          </div>
        </dl>
        <p className="mt-auto pt-4 text-note text-muted tabular-nums">
          Dólar {formatDecimal(summary.indicators.usd_brl)}
          {reference('USD_BRL')} · CDI {formatDecimal(summary.indicators.cdi_annual)}%{reference('CDI_ANNUAL')} · IPCA{' '}
          {formatDecimal(summary.indicators.ipca_annual)}%{reference('IPCA_ANNUAL')}
        </p>
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="flex gap-4 text-note text-muted">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-0.5 w-4 bg-accent" /> patrimônio
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" /> dinheiro aplicado, menos o que saiu
            </span>
          </p>
          <Choice
            label="Período"
            value={period}
            onChange={setPeriod}
            options={[
              ['3m', '3 meses'],
              ['6m', '6 meses'],
              ['1y', '1 ano'],
              ['all', 'Tudo'],
            ]}
          />
        </div>
        <div className="h-52">
          {series && series.length > 1 ? (
            <Suspense fallback={null}>
              <EvolutionChart series={series} />
            </Suspense>
          ) : (
            <p className="flex h-full items-center justify-center text-body text-muted">
              {failed ? 'Não foi possível carregar a evolução.' : series ? 'A evolução aparece depois do segundo dia de carteira.' : 'Carregando...'}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
