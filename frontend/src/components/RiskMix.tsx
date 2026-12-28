import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { CorrelationMatrix, FamaFrenchReport, FrontierPortfolio, QuantLabResponse } from '../types';
import { formatDecimal, formatPct, toneOf } from '../utils/format';
import { tint } from '../utils/tint';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

const FrontierChart = lazy(() => import('./FrontierChart'));

const STRATEGY: Record<FrontierPortfolio['key'], [name: string, text: string]> = {
  current: ['A sua hoje', 'Como a carteira está'],
  min_variance: ['Menor oscilação', 'A que menos balançou'],
  max_sharpe: ['Melhor retorno pelo risco', 'A que mais rendeu para cada ponto de oscilação'],
  risk_parity: ['Risco igual', 'Cada ativo pesa o mesmo no risco'],
};

/** How the assets move together, and other ways of splitting them. */
export function RiskMix({ correlation, portfolioVersion }: { correlation: CorrelationMatrix; portfolioVersion: number }) {
  const [quant, setQuant] = useState<QuantLabResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getQuantLab().then(
      (res) => !cancelled && setQuant(res),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  return (
    <>
      {correlation.tickers.length > 1 ? <Together data={correlation} /> : <p className="text-body text-muted">É preciso ter pelo menos dois ativos para comparar.</p>}
      {failed ? (
        <p role="alert" className="text-body text-loss">Não foi possível calcular as outras divisões.</p>
      ) : !quant ? (
        <p className="text-body text-muted">Calculando outras divisões...</p>
      ) : (
        <>
          {quant.frontier_strategies.length > 0 && <Strategies data={quant} />}
          {quant.fama_french.factors.length > 0 && <Factors data={quant.fama_french} />}
        </>
      )}
    </>
  );
}

function Together({ data }: { data: CorrelationMatrix }) {
  const { highest_pair: high, lowest_pair: low, tickers } = data;
  return (
    <Section title="Quem anda junto" note="1 é subir e cair igual, 0 é não ter relação e negativo é ir para lados opostos. Quanto mais vermelho, menos um ativo protege o outro.">
      <div className="mb-4 flex flex-wrap gap-x-10 gap-y-3 text-body">
        {high && (
          <p>
            <span className="block text-note text-muted">Mais parecidos</span>
            <strong className="font-semibold text-ink">
              {high.ticker_a} e {high.ticker_b}
            </strong>{' '}
            <span className="tabular-nums">{formatDecimal(high.correlation)}</span>
          </p>
        )}
        {low && (
          <p>
            <span className="block text-note text-muted">Mais diferentes</span>
            <strong className="font-semibold text-ink">
              {low.ticker_a} e {low.ticker_b}
            </strong>{' '}
            <span className="tabular-nums">{formatDecimal(low.correlation)}</span>
          </p>
        )}
        <p>
          <span className="block text-note text-muted">Média da carteira</span>
          <strong className="font-semibold text-ink tabular-nums">{formatDecimal(data.average_correlation)}</strong>
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5 text-center text-note tabular-nums">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Ativo</span>
              </th>
              {tickers.map((t) => (
                <th key={t} scope="col" title={t} className="max-w-16 min-w-14 truncate px-1 pb-1 font-medium text-muted">
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tickers.map((row, i) => (
              <tr key={row}>
                <th scope="row" className="pr-3 text-left font-medium whitespace-nowrap text-ink">{row}</th>
                {data.matrix[i].map((value, j) => (
                  <td key={tickers[j]} title={`${row} e ${tickers[j]}`} className="rounded-xs px-1 py-1.5 text-ink" style={{ backgroundColor: i === j ? 'transparent' : tint(-value, 0.9) }}>
                    {i === j ? '' : formatDecimal(value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Strategies({ data }: { data: QuantLabResponse }) {
  const list = data.frontier_strategies;
  const tickers = [...new Set(list.flatMap((s) => Object.keys(s.weights)))].sort((a, b) => (list[0].weights[b] ?? 0) - (list[0].weights[a] ?? 0));
  return (
    <Section title="Outras formas de dividir os mesmos ativos" note="Calculado com o passado e com estimativas de retorno. Serve para comparar, não para copiar: pesos extremos são comuns nessas contas.">
      <div className="h-80 max-w-4xl">
        <Suspense fallback={null}>
          <FrontierChart cloud={data.frontier_cloud} marks={list.map((s) => ({ key: s.key, label: STRATEGY[s.key][0], vol_pct: s.volatility_pct, return_pct: s.expected_return_pct }))} />
        </Suspense>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="tbl min-w-2xl">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Medida ou ativo</span>
              </th>
              {list.map((s) => (
                <th key={s.key} scope="col" className="num whitespace-normal!">
                  <span className="text-body font-semibold text-ink">{STRATEGY[s.key][0]}</span>
                  <span className="block font-normal">{STRATEGY[s.key][1]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['Retorno esperado ao ano', (s: FrontierPortfolio) => formatPct(s.expected_return_pct)],
                ['Oscilação ao ano', (s: FrontierPortfolio) => formatPct(s.volatility_pct)],
                ['Retorno pelo risco (Sharpe)', (s: FrontierPortfolio) => formatDecimal(s.sharpe_ratio)],
              ] as const
            ).map(([label, read]) => (
              <tr key={label}>
                <th scope="row" className="font-medium text-ink">{label}</th>
                {list.map((s) => (
                  <td key={s.key} className="num font-medium">{read(s)}</td>
                ))}
              </tr>
            ))}
          </tbody>
          <tbody>
            <tr className="group">
              <th scope="rowgroup" colSpan={list.length + 1}>
                Peso de cada ativo
              </th>
            </tr>
            {tickers.map((t) => (
              <tr key={t}>
                <td>
                  <TickerLink ticker={t} className="font-medium text-ink" />
                </td>
                {list.map((s) => {
                  const weight = s.weights[t] ?? 0;
                  return (
                    <td key={s.key} className="num" style={{ backgroundColor: weight >= 0.05 ? `color-mix(in oklab, var(--accent) ${Math.min(30, weight * 0.6).toFixed(0)}%, var(--ground))` : undefined }}>
                      {weight >= 0.05 ? `${formatDecimal(weight, 1)}%` : <span className="text-muted">–</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Factors({ data }: { data: FamaFrenchReport }) {
  const live = data.data_origin === 'live';
  const max = Math.max(0.5, ...data.factors.map((f) => Math.abs(f.beta)));
  return (
    <Section title="Que tipo de ação ela lembra" note={live ? `Fatores de Fama e French, com ${data.observations} meses.` : 'Estimativa pela composição da carteira. Com o OpenBB conectado e 8 meses de histórico, o app calcula de verdade.'}>
      {live && (
        <p className="mb-3 text-body text-ink tabular-nums">
          Retorno que os fatores não explicam: {data.alpha_annualized_pct !== null ? formatPct(data.alpha_annualized_pct, true) : 'não calculado'} ao ano. Eles explicam{' '}
          {data.r_squared !== null ? `${formatDecimal(data.r_squared * 100, 0)}%` : 'uma parte não calculada'} do que aconteceu.
        </p>
      )}
      <ul className="max-w-4xl">
        {data.factors.map((f) => (
          <li key={f.factor} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 border-t border-line py-2.5 text-body sm:grid-cols-[minmax(0,1fr)_12rem_4rem]">
            <div>
              <p className="font-medium text-ink">{f.label}</p>
              <p className="text-note text-muted">{f.interpretation}</p>
            </div>
            <div aria-hidden="true" className="relative h-2.5 bg-line max-sm:hidden">
              <span className="absolute inset-y-0" style={{ left: `${f.beta < 0 ? 50 - (Math.abs(f.beta) / max) * 50 : 50}%`, width: `${(Math.abs(f.beta) / max) * 50}%`, backgroundColor: f.beta < 0 ? 'var(--map-down)' : 'var(--map-up)' }} />
              <span className="absolute -inset-y-0.5 left-1/2 w-0.5 -translate-x-1/2 bg-ink" />
            </div>
            <span className={`text-right font-medium tabular-nums ${toneOf(f.beta)}`}>
              {f.beta > 0 && '+'}
              {formatDecimal(f.beta)}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
