import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AssetClass, DividendsSummaryResponse } from '../types';
import { CLASS_COLOR, CLASS_SHORT } from '../utils/classColor';
import { formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { MONTHS } from '../utils/months';
import type { IncomeMonth } from './IncomeChart';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

const IncomeChart = lazy(() => import('./IncomeChart'));

interface DividendsPageProps {
  portfolioVersion: number;
  onAddDividend: () => void;
}

const GOAL_KEY = 'carteiralab-div-goal';
const CLASSES: AssetClass[] = ['acoes_br', 'fiis', 'renda_fixa', 'internacional', 'cripto'];

/** Null when the user never chose one. */
function readGoal(): number | null {
  try {
    const saved = Number(localStorage.getItem(GOAL_KEY));
    return saved > 0 ? saved : null;
  } catch {
    return null;
  }
}

export function DividendsPage({ portfolioVersion, onAddDividend }: DividendsPageProps) {
  const [data, setData] = useState<DividendsSummaryResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [goal, setGoal] = useState(() => String(readGoal() ?? ''));

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getDividends().then(
      (res) => !cancelled && setData(res),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const target = Number(goal) > 0 ? Number(goal) : null;
  const changeGoal = (text: string) => {
    setGoal(text);
    try {
      if (Number(text) > 0) localStorage.setItem(GOAL_KEY, text);
      else localStorage.removeItem(GOAL_KEY);
    } catch {
      // blocked storage: it lasts while the page is open
    }
  };

  if (failed) return <p role="alert" className="text-body text-loss">Não foi possível carregar os proventos.</p>;
  if (!data) return <p className="py-12 text-body text-muted">Carregando...</p>;

  const months: IncomeMonth[] = [
    ...data.by_month.slice(-12).map((m) => ({ ...m, expected: false })),
    ...(data.projected_by_month ?? []).map((m) => ({ ...m, renda_fixa: 0, cripto: 0, expected: true })),
  ];
  const classes = CLASSES.filter((c) => months.some((m) => m[c] > 0));
  const ahead = data.projected_monthly_avg_brl ?? 0;
  const events = data.upcoming_events ?? [];
  const biggest = Math.max(1, ...data.by_asset.map((a) => a.last_12m_brl));

  return (
    <>
      <section aria-label="Renda da carteira" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:p-6">
        <div className="flex flex-col">
          <p className="text-body text-muted">Recebido em 12 meses</p>
          <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{formatBRL(data.last_12m_brl)}</p>
          <p className="text-body text-ink tabular-nums">{formatBRL(data.monthly_avg_12m_brl)} por mês, em média</p>
          <dl className="mt-4 space-y-1 text-body tabular-nums">
            {(
              [
                ['Sobre o que você pagou', formatPct(data.portfolio_yoc_pct)],
                ['Sobre o valor de hoje', formatPct(data.portfolio_dy_pct)],
                ['Desde o começo', formatBRL(data.total_received_brl)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" onClick={onAddDividend} className="btn mt-4 self-start">
            Lançar provento
          </button>
        </div>
        <div className="min-w-0">
          {months.length === 0 ? (
            <p className="py-16 text-center text-body text-muted">Nenhum provento ainda. Lance um, ou importe o extrato da B3 em Extrato.</p>
          ) : (
            <>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-note text-muted">
                {classes.map((c) => (
                  <li key={c} className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-2.5 w-2.5" style={{ backgroundColor: CLASS_COLOR[c] }} />
                    {CLASS_SHORT[c]}
                  </li>
                ))}
                <li>cor clara: previsto</li>
                {target !== null && (
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-ink" /> sua meta
                  </li>
                )}
              </ul>
              <div className="mt-2 h-64">
                <Suspense fallback={null}>
                  <IncomeChart months={months} classes={classes} goal={target} />
                </Suspense>
              </div>
            </>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Section title="Quem paga">
          {data.by_asset.length === 0 ? (
            <p className="text-body text-muted">Nenhum pagamento registrado.</p>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Ativo</th>
                  <th scope="col" className="max-md:hidden">Últimos 12 meses</th>
                  <th scope="col" className="num md:hidden">12 meses</th>
                  <th scope="col" className="num" title="O que pagou em 12 meses sobre o que você pagou por ele">Sobre o custo</th>
                  <th scope="col" className="num max-sm:hidden">Desde o começo</th>
                  <th scope="col" className="num max-lg:hidden">Último</th>
                </tr>
              </thead>
              <tbody>
                {data.by_asset.map((a) => (
                  <tr key={a.asset_id}>
                    <td>
                      <TickerLink ticker={a.ticker} className="font-medium text-ink" />
                      <p className="text-note text-muted">{a.name}</p>
                    </td>
                    <td className="w-1/3 max-md:hidden">
                      <div className="flex items-center gap-3">
                        <div aria-hidden="true" className="h-2.5 flex-1 bg-line">
                          <div className="grow h-full" style={{ width: `${(a.last_12m_brl / biggest) * 100}%`, backgroundColor: CLASS_COLOR[a.asset_class] }} />
                        </div>
                        <span className="w-24 text-right font-medium text-ink tabular-nums">{formatBRL(a.last_12m_brl)}</span>
                      </div>
                    </td>
                    <td className="num md:hidden">{formatBRL(a.last_12m_brl)}</td>
                    <td className="num">{formatPct(a.yield_on_cost_pct)}</td>
                    <td className="num max-sm:hidden">
                      {formatBRL(a.total_brl)}
                      <div className="text-note text-muted">{a.payment_count === 1 ? '1 pagamento' : `${a.payment_count} pagamentos`}</div>
                    </td>
                    <td className="num text-muted max-lg:hidden">{a.last_payment_date && formatDateBR(a.last_payment_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <div className="space-y-(--gap)">
          <Section title="Sua meta de renda" panel>
            <label>
              <span className="field-label">Por mês (R$)</span>
              <input type="number" min={0} step={50} value={goal} placeholder="1000" onChange={(e) => changeGoal(e.target.value)} className="field tabular-nums" />
            </label>
            {target !== null && (
              <div className="mt-4 space-y-3 text-body">
                {(
                  [
                    ['Média de 12 meses', data.monthly_avg_12m_brl],
                    ['Previsto para os próximos 12', ahead],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <p className="flex justify-between gap-3">
                      <span className="text-ink">{label}</span>
                      <strong className="font-semibold text-ink tabular-nums">{formatDecimal((value / target) * 100, 0)}%</strong>
                    </p>
                    <div aria-hidden="true" className="mt-1 h-2.5 bg-line">
                      <div className="grow h-full bg-accent" style={{ width: `${Math.min(100, (value / target) * 100)}%` }} />
                    </div>
                  </div>
                ))}
                {ahead < target && data.portfolio_dy_pct > 0 && (
                  <p className="text-note text-muted tabular-nums">
                    Com o retorno atual, de {formatPct(data.portfolio_dy_pct)} ao ano, a meta pede cerca de {formatBRL((target * 12) / (data.portfolio_dy_pct / 100))} investidos.
                  </p>
                )}
              </div>
            )}
          </Section>
          <Section title="Próximos pagamentos" panel note="Previsão pelo histórico, não por datas anunciadas.">
            {events.length === 0 ? (
              <p className="text-body text-muted">Nada previsto.</p>
            ) : (
              <ul className="text-body">
                {events.slice(0, 8).map((e, i) => (
                  <li key={`${e.ticker}-${e.estimated_pay_date}-${i}`} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-baseline gap-3 border-t border-line py-2">
                    <span className="text-note text-muted tabular-nums">
                      {e.estimated_pay_date.slice(8)} {MONTHS[Number(e.estimated_pay_date.slice(5, 7)) - 1]}
                    </span>
                    <span>
                      <TickerLink ticker={e.ticker} className="font-medium text-ink" />
                      <span className="block text-note text-muted">
                        ter até {formatDateBR(e.estimated_ex_date).slice(0, 5)}
                        {e.basis === 'catalogo' && ', pelo catálogo'}
                      </span>
                    </span>
                    <span className="text-ink tabular-nums">{formatBRL(e.estimated_amount_brl)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
