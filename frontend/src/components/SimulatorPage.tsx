import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { PortfolioSummary, SimulationResponse } from '../types';
import { formatBRL, formatDecimal, formatPct } from '../utils/format';
import { Choice, Section } from './Ui';

const FanChart = lazy(() => import('./FanChart'));

/** Same limits as the API. */
const FIELDS = {
  start: { label: 'Você tem hoje (R$)', min: 0, max: 1e12, step: 1000 },
  monthly: { label: 'Vai investir por mês (R$)', min: 0, max: 1e9, step: 100 },
  raise: { label: 'Aumento do aporte (% ao ano)', min: 0, max: 30, step: 0.5 },
  years: { label: 'Por quantos anos', min: 1, max: 45, step: 1 },
  income: { label: 'Renda que quer ter (R$ por mês, de hoje)', min: 0, max: 1e9, step: 500 },
  back: { label: 'Retorno esperado (% ao ano)', min: 0, max: 40, step: 0.5 },
  inflation: { label: 'Inflação (% ao ano)', min: 0, max: 20, step: 0.25 },
  swing: { label: 'Oscilação (% ao ano)', min: 0, max: 60, step: 0.5 },
  draw: { label: 'Retirada depois (% ao ano)', min: 1, max: 12, step: 0.25 },
} as const;
type Field = keyof typeof FIELDS;
type Draft = Record<Field, string>;

const PLAN: Field[] = ['start', 'monthly', 'raise', 'years', 'income'];
const MARKET: Field[] = ['back', 'inflation', 'swing', 'draw'];
const START: Draft = { start: '0', monthly: '1000', raise: '5', years: '15', income: '8000', back: '12.5', inflation: '4.5', swing: '11', draw: '4.5' };

export function SimulatorPage({ summary, portfolioVersion }: { summary: PortfolioSummary; portfolioVersion: number }) {
  const [draft, setDraft] = useState<Draft>(START);
  const [today, setToday] = useState(true);
  const [result, setResult] = useState<SimulationResponse | null>(null);
  const [failed, setFailed] = useState(false);

  // What the app already knows about the user
  const fill = async () => {
    const [policy, risk] = await Promise.allSettled([api.getIps(), api.getRiskAnalysis('all')]);
    setDraft((cur) => ({
      ...cur,
      start: String(Math.round(summary.total_value_brl)),
      inflation: summary.indicators.ipca_annual.toFixed(2),
      ...(policy.status === 'fulfilled' && policy.value.monthly_contribution_goal_brl > 0 ? { monthly: String(policy.value.monthly_contribution_goal_brl) } : {}),
      ...(risk.status === 'fulfilled' && risk.value.metrics.annualized_vol_pct > 0 ? { swing: Math.min(60, risk.value.metrics.annualized_vol_pct).toFixed(1) } : {}),
    }));
  };
  useEffect(() => {
    void fill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portfolioVersion]);

  const values = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)])) as Record<Field, number>;
  const wrong = (Object.keys(FIELDS) as Field[]).filter((k) => draft[k].trim() === '' || !(values[k] >= FIELDS[k].min && values[k] <= FIELDS[k].max) || (k === 'years' && !Number.isInteger(values.years)));
  const key = wrong.length === 0 ? JSON.stringify(values) : null;

  useEffect(() => {
    if (key === null) return;
    const v = JSON.parse(key) as Record<Field, number>;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .simulateLongTerm({
          initial_patrimony_brl: v.start,
          monthly_contribution_brl: v.monthly,
          annual_contribution_growth_pct: v.raise,
          years: v.years,
          expected_annual_return_pct: v.back,
          annual_inflation_pct: v.inflation,
          annual_volatility_pct: v.swing,
          target_monthly_income_brl: v.income,
          safe_withdrawal_rate_pct: v.draw,
          simulations: 500,
        })
        .then(
          (res) => {
            if (cancelled) return;
            setResult(res);
            setFailed(false);
          },
          () => !cancelled && setFailed(true)
        );
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key]);

  const field = (name: Field) => {
    const { label, min, max, step } = FIELDS[name];
    const bad = wrong.includes(name);
    return (
      <label key={name} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 text-body text-ink">
        <span>
          {label}
          {bad && max < 1000 && <span className="block text-note text-loss">de {min} a {max}</span>}
        </span>
        <input type="number" step={step} value={draft[name]} aria-invalid={bad} onChange={(e) => setDraft({ ...draft, [name]: e.target.value })} className={`field text-right tabular-nums ${bad ? 'border-loss!' : ''}`} />
      </label>
    );
  };

  const s = result?.summary;
  const years = result ? result.points[result.points.length - 1].year : values.years;
  const points =
    result?.points.map((p) => ({
      year: String(p.calendar_year),
      range: (today ? [p.p10_real_brl, p.p90_real_brl] : [p.p10_nominal_brl, p.p90_nominal_brl]) as [number, number],
      middle: today ? p.p50_real_brl : p.p50_nominal_brl,
      invested: today ? p.invested_real_brl : p.invested_nominal_brl,
    })) ?? [];

  return (
    <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-(--gap)">
        <section aria-label="Resultado" className="rounded-block bg-hero p-5 lg:p-6">
          {failed ? (
            <p role="alert" className="text-body text-loss">Não foi possível simular.</p>
          ) : !s ? (
            <p className="text-body text-muted">Simulando...</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
                <div>
                  <p className="text-body text-muted">Em {years} anos, no caso do meio</p>
                  <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{formatBRL(today ? s.final_p50_real_brl : s.final_p50_nominal_brl)}</p>
                  <p className="text-body text-ink tabular-nums">
                    Renda de {formatBRL(s.estimated_monthly_income_p50_real_brl)} por mês, em dinheiro de hoje.
                  </p>
                </div>
                <Choice
                  label="Valores"
                  value={today ? 'hoje' : 'futuro'}
                  onChange={(v) => setToday(v === 'hoje')}
                  options={[
                    ['hoje', 'Em dinheiro de hoje'],
                    ['futuro', 'Sem descontar a inflação'],
                  ]}
                />
              </div>
              <div className="mt-4 h-72">
                <Suspense fallback={null}>
                  <FanChart points={points} target={today && s.target_patrimony_real_brl > 0 ? s.target_patrimony_real_brl : null} />
                </Suspense>
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-note text-muted">
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-0.5 w-4 bg-accent" /> no meio
                </li>
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2.5 w-4 bg-accent/20" /> 8 em cada 10 casos
                </li>
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" /> o que você pôs
                </li>
              </ul>
            </>
          )}
        </section>

        {s && result && (
          <>
            {values.income > 0 && (
              <Section title={`Viver com ${formatBRL(values.income)} por mês`}>
                <p className="text-body text-ink">
                  Pede {formatBRL(s.target_patrimony_real_brl)}. Isso acontece em{' '}
                  <strong className="font-semibold tabular-nums">{formatDecimal(s.success_probability_pct, 0)}%</strong> das simulações até o ano {years}
                  {s.fire_reached_year_p50 !== null ? `, e no caso do meio chega no ano ${s.fire_reached_year_p50}.` : '; no caso do meio, ainda não chega.'}
                </p>
                <div aria-hidden="true" className="mt-3 h-3 max-w-xl bg-line">
                  <div className="grow h-full bg-accent" style={{ width: `${s.success_probability_pct}%` }} />
                </div>
              </Section>
            )}
            <Section title="Ano a ano" note={`Do total no caso do meio, ${formatBRL(s.compound_interest_real_brl)} são rendimento acima da inflação e ${formatBRL(s.final_invested_real_brl)} saíram do seu bolso.`}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Ano</th>
                    <th scope="col" className="num max-sm:hidden">Você pôs</th>
                    <th scope="col" className="num">Caso ruim</th>
                    <th scope="col" className="num">No meio</th>
                    <th scope="col" className="num max-sm:hidden">Caso bom</th>
                    <th scope="col" className="num max-md:hidden">Renda por mês</th>
                  </tr>
                </thead>
                <tbody>
                  {result.points
                    .filter((p) => p.year > 0 && (p.year % 5 === 0 || p.year === years || years <= 10))
                    .map((p) => {
                      const middle = today ? p.p50_real_brl : p.p50_nominal_brl;
                      return (
                        <tr key={p.year}>
                          <td className="whitespace-nowrap text-ink tabular-nums">
                            {p.calendar_year} <span className="text-note text-muted">ano {p.year}</span>
                          </td>
                          <td className="num text-muted max-sm:hidden">{formatBRL(today ? p.invested_real_brl : p.invested_nominal_brl)}</td>
                          <td className="num">{formatBRL(today ? p.p10_real_brl : p.p10_nominal_brl)}</td>
                          <td className="num font-semibold text-ink">{formatBRL(middle)}</td>
                          <td className="num max-sm:hidden">{formatBRL(today ? p.p90_real_brl : p.p90_nominal_brl)}</td>
                          <td className="num max-md:hidden">{formatBRL((middle * values.draw) / 1200)}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
              <p className="mt-3 max-w-prose text-note text-muted">
                São 500 simulações com o retorno e a oscilação que você informou. Em 1 a cada 10 o resultado é pior que o caso ruim. Não há garantia, nem desconto de imposto.
              </p>
            </Section>
          </>
        )}
      </div>

      <div className="space-y-(--gap)">
        <Section
          title="Seu plano"
          panel
          action={
            <button type="button" onClick={() => void fill()} className="link cursor-pointer text-body">
              Usar minha carteira
            </button>
          }
        >
          <div className="space-y-2.5">{PLAN.map(field)}</div>
        </Section>
        <Section title="Suposições" panel note={`Retorno acima da inflação: ${formatPct(((1 + values.back / 100) / (1 + values.inflation / 100) - 1) * 100)} ao ano.`}>
          <div className="space-y-2.5">{MARKET.map(field)}</div>
        </Section>
      </div>
    </div>
  );
}
