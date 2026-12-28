import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ExposureSlice, RiskAnalysisResponse, RiskPeriod } from '../types';
import { formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { maskText } from '../utils/privacy';
import { RiskCrises } from './RiskCrises';
import { RiskMix } from './RiskMix';
import { TickerLink } from './TickerLink';
import { Choice, Section } from './Ui';

const DrawdownChart = lazy(() => import('./DrawdownChart'));

export type RiskTab = 'risk' | 'risk_crises' | 'risk_mix';

export function RiskPage({ tab, portfolioVersion }: { tab: RiskTab; portfolioVersion: number }) {
  const [period, setPeriod] = useState<RiskPeriod>('all');
  const [data, setData] = useState<RiskAnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (tab === 'risk_crises') return;
    let cancelled = false;
    setError(null);
    api.getRiskAnalysis(period).then(
      (res) => !cancelled && setData(res),
      (err) => !cancelled && setError(err instanceof Error ? err.message : 'Não foi possível calcular o risco.')
    );
    return () => {
      cancelled = true;
    };
  }, [tab, period, portfolioVersion]);

  if (tab === 'risk_crises') return <RiskCrises portfolioVersion={portfolioVersion} />;
  if (error) return <p role="alert" className="text-body text-loss">{error}</p>;
  if (!data) return <p className="py-12 text-body text-muted">Calculando o risco...</p>;
  if (tab === 'risk_mix') return <RiskMix correlation={data.correlation} portfolioVersion={portfolioVersion} />;
  return <Overview data={data} period={period} onPeriod={setPeriod} />;
}

function Overview({ data, period, onPeriod }: { data: RiskAnalysisResponse; period: RiskPeriod; onPeriod: (p: RiskPeriod) => void }) {
  const m = data.metrics;
  const level = m.annualized_vol_pct < 8 ? 'pouco' : m.annualized_vol_pct < 16 ? 'de forma moderada' : 'bastante';
  const warnings = data.alerts.filter((a) => a.level === 'warning');
  const others = data.alerts.filter((a) => a.level !== 'warning');
  const maxVol = Math.max(1, ...data.asset_risks.map((a) => a.annualized_vol_pct));

  return (
    <>
      <section aria-label="Quanto a carteira oscila" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:p-6">
        <div>
          <p className="text-body text-muted">Pior queda do período</p>
          <p className="text-figure font-semibold tracking-tight text-loss tabular-nums">{formatPct(m.max_drawdown_pct)}</p>
          {m.max_drawdown_peak_date && m.max_drawdown_trough_date && (
            <p className="text-note text-muted tabular-nums">
              de {formatDateBR(m.max_drawdown_peak_date)} a {formatDateBR(m.max_drawdown_trough_date)}
            </p>
          )}
          <p className="mt-3 text-body text-ink">
            A carteira oscila {level}: <strong className="font-semibold tabular-nums">{formatPct(m.annualized_vol_pct)}</strong> ao ano.
          </p>
          <dl className="mt-3 space-y-2 border-t border-line-strong pt-3 text-body tabular-nums">
            {(
              [
                ['Perda num dia ruim', formatBRL(Math.abs(m.var_95_daily_brl)), 'em 1 de cada 20 dias, foi igual ou pior'],
                ['Retorno pelo risco', formatDecimal(m.sharpe_ratio), m.sharpe_ratio < 0 ? 'Sharpe: rendeu menos que o CDI' : 'Sharpe: acima de 0,5 é bom'],
                ['Segue o Ibovespa', formatDecimal(m.beta_vs_ibov), 'beta: 1 é subir e cair junto'],
                ['Vale por', `${formatDecimal(m.effective_asset_count, 1)} ativos`, `os 3 maiores somam ${formatDecimal(m.top3_concentration_pct, 0)}%`],
              ] as const
            ).map(([label, value, note]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right font-medium text-ink">
                  {value}
                  <span className="block text-note font-normal text-muted">{note}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap gap-x-4 text-note text-muted">
              <span className="text-ink">Distância até o melhor momento</span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-0.5 w-4 bg-loss" /> carteira
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" /> Ibovespa
              </span>
            </p>
            <Choice
              label="Período"
              value={period}
              onChange={onPeriod}
              options={[
                ['6m', '6 meses'],
                ['1y', '1 ano'],
                ['all', 'Tudo'],
              ]}
            />
          </div>
          <div className="h-72">
            <Suspense fallback={null}>
              <DrawdownChart series={data.drawdown_series} />
            </Suspense>
          </div>
          {m.data_mode !== 'live' && <p className="mt-2 text-note text-warn">Parte da curva é estimada pelos preços dos seus lançamentos.</p>}
        </div>
      </section>

      {data.alerts.length > 0 && (
        <Section title="O que chama atenção">
          <ul className="grid gap-x-10 gap-y-4 md:grid-cols-2">
            {[...warnings, ...others].map((a) => (
              <li key={a.title} className={`border-l-2 pl-4 text-body ${a.level === 'warning' ? 'border-warn' : a.level === 'good' ? 'border-gain' : 'border-line-strong'}`}>
                <p className="font-medium text-ink">{maskText(a.title)}</p>
                <p className="text-muted">{maskText(a.detail)}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-x-10 gap-y-(--gap) lg:grid-cols-2">
        <Exposure title="Do que ela depende" note="As forças que mexem com o seu dinheiro." items={data.by_risk_factor} />
        <Exposure title="Em que setores está" items={data.by_sector.slice(0, 8)} />
      </div>

      <Section title="Risco de cada ativo">
        <table className="tbl">
          <thead>
            <tr>
              <th scope="col">Ativo</th>
              <th scope="col">Oscilação ao ano</th>
              <th scope="col" className="num">Pior queda</th>
              <th scope="col" className="num max-sm:hidden" title="Quanto acompanha o Ibovespa: 1 é igual">Segue o Ibovespa</th>
              <th scope="col" className="num max-sm:hidden">Peso</th>
            </tr>
          </thead>
          <tbody>
            {[...data.asset_risks]
              .sort((a, b) => b.annualized_vol_pct - a.annualized_vol_pct)
              .map((a) => (
                <tr key={a.asset_id}>
                  <td>
                    <TickerLink ticker={a.ticker} className="font-medium text-ink" />
                    <p className="text-note text-muted max-sm:hidden">{a.name}</p>
                  </td>
                  <td className="w-2/5">
                    <div className="flex items-center gap-3">
                      <div aria-hidden="true" className="h-2.5 flex-1 bg-line max-sm:hidden">
                        <div className="grow h-full bg-accent" style={{ width: `${(a.annualized_vol_pct / maxVol) * 100}%` }} />
                      </div>
                      <span className="w-16 text-right font-medium text-ink tabular-nums">{formatPct(a.annualized_vol_pct)}</span>
                    </div>
                  </td>
                  <td className="num text-loss">{formatPct(a.max_drawdown_pct)}</td>
                  <td className="num max-sm:hidden">{formatDecimal(a.beta_vs_ibov)}</td>
                  <td className="num max-sm:hidden">{formatPct(a.weight_pct)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Section>
    </>
  );
}

function Exposure({ title, note, items }: { title: string; note?: string; items: ExposureSlice[] }) {
  const max = Math.max(1, ...items.map((i) => i.weight_pct));
  return (
    <Section title={title} note={note}>
      <ul>
        {items.map((i) => (
          <li key={i.name} className="border-t border-line py-2 text-body">
            <p className="flex items-baseline justify-between gap-3">
              <span className="text-ink">{i.name}</span>
              <span className="text-note text-muted tabular-nums">
                {formatBRL(i.value_brl)} <strong className="ml-1 text-body font-semibold text-ink">{formatPct(i.weight_pct)}</strong>
              </span>
            </p>
            <div aria-hidden="true" className="mt-1.5 h-2 bg-line">
              <div className="grow h-full bg-accent" style={{ width: `${(i.weight_pct / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
