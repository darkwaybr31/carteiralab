import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { StressScenario } from '../types';
import { formatBRL, formatPct, signedBRL, toneOf } from '../utils/format';
import { Section } from './Ui';

/** Short names; the description comes with the numbers. */
const NAMES: Record<string, string> = {
  gfc_2008: 'Crise de 2008',
  covid_2020: 'Pandemia de 2020',
  joesley_2017: 'Joesley Day, 2017',
  rates_up_300bps: 'Juros sobem 3 pontos',
  usd_surge_25: 'Dólar sobe 25%',
  risk_on_usd_down: 'Bolsa sobe, dólar cai 20%',
};

/** What the portfolio of today would lose, or gain, in each scenario. */
export function RiskCrises({ portfolioVersion }: { portfolioVersion: number }) {
  const [scenarios, setScenarios] = useState<StressScenario[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getQuantLab().then(
      (res) => !cancelled && setScenarios([...res.stress_tests].sort((a, b) => a.portfolio_impact_pct - b.portfolio_impact_pct)),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  if (failed) return <p role="alert" className="text-body text-loss">Não foi possível simular as crises.</p>;
  if (!scenarios) return <p className="py-12 text-body text-muted">Simulando...</p>;
  if (scenarios.length === 0) return <p className="text-body text-muted">Registre uma compra para simular as crises.</p>;

  const current = scenarios.find((s) => s.scenario_id === picked) ?? scenarios[0];
  const impacts = scenarios.map((s) => s.portfolio_impact_pct);
  const [low, high] = [Math.min(0, ...impacts), Math.max(0, ...impacts)];
  const span = high - low || 1;
  const zero = (-low / span) * 100;
  const classes = [...current.by_class].sort((a, b) => a.impact_brl - b.impact_brl);
  const biggest = Math.max(1, ...classes.map((c) => Math.abs(c.impact_brl)));

  return (
    <>
      <section aria-label="Crises" className="grid gap-x-10 gap-y-6 rounded-block bg-hero p-5 lg:grid-cols-2 lg:p-6">
        <div>
          <h2 className="text-lead font-semibold text-ink">E se acontecesse hoje?</h2>
          <ul className="mt-2">
            {scenarios.map((s) => {
              const size = (Math.abs(s.portfolio_impact_pct) / span) * 100;
              const on = s.scenario_id === current.scenario_id;
              return (
                <li key={s.scenario_id} className="border-t border-line-strong/50">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(s.scenario_id)}
                    className={`grid w-full cursor-pointer grid-cols-[11rem_minmax(0,1fr)_4.5rem] items-center gap-3 px-2 py-2.5 text-left text-body transition-colors ${on ? 'bg-ground font-semibold' : 'hover:bg-ground/60'}`}
                  >
                    <span className="text-ink">{NAMES[s.scenario_id] ?? s.name}</span>
                    <span aria-hidden="true" className="relative h-4">
                      <span className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${zero}%` }} />
                      <span
                        className="grow absolute inset-y-0 min-w-0.5 rounded-xs"
                        style={{ left: `${s.portfolio_impact_pct < 0 ? zero - size : zero}%`, width: `${size}%`, backgroundColor: s.portfolio_impact_pct < 0 ? 'var(--map-down)' : 'var(--map-up)' }}
                      />
                    </span>
                    <span className={`text-right tabular-nums ${toneOf(s.portfolio_impact_pct)}`}>{formatPct(s.portfolio_impact_pct, true)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div key={current.scenario_id} className="arrive" aria-live="polite">
          <p className="text-body text-muted">{NAMES[current.scenario_id] ?? current.name}</p>
          <p className={`text-figure font-semibold tracking-tight tabular-nums ${toneOf(current.portfolio_impact_brl)}`}>{signedBRL(current.portfolio_impact_brl)}</p>
          <p className="text-body text-ink tabular-nums">A carteira passaria a valer {formatBRL(current.post_shock_value_brl)}.</p>
          <p className="mt-2 max-w-prose text-body text-muted">{current.description}</p>
          <ul className="mt-4">
            {classes.map((c) => (
              <li key={c.asset_class} className="grid grid-cols-[8rem_minmax(0,1fr)_8.5rem] items-center gap-3 border-t border-line-strong/50 py-2 text-body">
                <span className="text-ink">{c.label.replace(' (B3)', '')}</span>
                <span aria-hidden="true" className="h-2.5 bg-line">
                  <span className="grow block h-full" style={{ width: `${(Math.abs(c.impact_brl) / biggest) * 100}%`, backgroundColor: c.impact_brl < 0 ? 'var(--map-down)' : 'var(--map-up)' }} />
                </span>
                <span className="text-right tabular-nums">
                  <span className={toneOf(c.impact_brl)}>{signedBRL(c.impact_brl)}</span>
                  <span className="block text-note text-muted">{formatPct(c.impact_pct, true)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <Section title="Como ler">
        <p className="max-w-prose text-body text-muted">
          Cada classe leva o mesmo tombo, ou a mesma alta, que teve naquele momento. É uma conta simples sobre a carteira de hoje: não prevê a próxima crise nem conta a recuperação depois dela.
        </p>
      </Section>
    </>
  );
}
