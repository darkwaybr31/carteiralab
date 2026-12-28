import type { MonthlyTaxRow, TaxReportResponse } from '../types';
import { formatAxisBRL, formatBRL, formatDecimal, signedBRL, toneOf } from '../utils/format';
import { maskText } from '../utils/privacy';
import { taxMonths } from '../utils/taxYear';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

const REGIME: Record<MonthlyTaxRow['regime'], string> = {
  acoes_br: 'Ações',
  etf_bdr: 'ETFs, BDRs e opções',
  day_trade: 'Day trade',
  fiis: 'FIIs',
  cripto_br: 'Cripto, corretora do Brasil',
};

const SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (ym: string) => `${ym.slice(5)}/${ym.slice(0, 4)}`;

export function TaxResults({ data }: { data: TaxReportResponse }) {
  const result = data.monthly_apurations.reduce((sum, r) => sum + r.realized_pnl_brl, 0);
  const losses = [
    ['Ações, ETFs, BDRs e opções', data.loss_carryforward_acoes_brl],
    ['Day trade', data.loss_carryforward_day_trade_brl],
    ['FIIs', data.loss_carryforward_fiis_brl],
    ['Exterior', data.loss_carryforward_exterior_brl],
  ] as const;

  return (
    <>
      <section aria-label="Resultado das vendas" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:p-6">
        <div>
          <p className="text-body text-muted">Resultado das vendas no Brasil</p>
          <p className={`text-figure font-semibold tracking-tight tabular-nums ${toneOf(result)}`}>{signedBRL(result)}</p>
          <dl className="mt-3 space-y-1 text-body tabular-nums">
            {(
              [
                ['Imposto mensal', data.total_darf_due_year_brl],
                ['Imposto no exterior', data.exterior_tax_due_year_brl],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="font-medium text-ink">{formatBRL(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <ResultBars data={data} />
      </section>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Section title="Mês a mês">
          {data.monthly_apurations.length === 0 ? (
            <p className="rounded-block bg-panel p-5 text-body text-muted">Nenhuma venda no Brasil em {data.reference_year}.</p>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col">O que foi vendido</th>
                  <th scope="col" className="num max-md:hidden">Vendas</th>
                  <th scope="col" className="num max-sm:hidden">Resultado</th>
                  <th scope="col" className="num">Imposto</th>
                </tr>
              </thead>
              <tbody>
                {data.monthly_apurations.map((r) => (
                  <tr key={`${r.month}-${r.regime}`}>
                    <td className="font-medium whitespace-nowrap text-ink tabular-nums">{monthLabel(r.month)}</td>
                    <td>
                      {REGIME[r.regime]}
                      <p className="text-note text-muted">{maskText(r.note)}</p>
                      <p className={`text-note sm:hidden ${toneOf(r.realized_pnl_brl)}`}>Resultado: {signedBRL(r.realized_pnl_brl)}</p>
                    </td>
                    <td className="num max-md:hidden">{formatBRL(r.gross_sales_brl)}</td>
                    <td className={`num max-sm:hidden ${toneOf(r.realized_pnl_brl)}`}>
                      {signedBRL(r.realized_pnl_brl)}
                      {r.loss_offset_brl > 0 && <div className="text-note text-muted">{formatBRL(r.loss_offset_brl)} de prejuízo abatido</div>}
                    </td>
                    <td className="num">
                      <span className="font-medium text-ink">{r.tax_due_brl > 0 ? formatBRL(r.tax_due_brl) : r.exempt ? 'isento' : 'sem imposto'}</span>
                      {r.tax_due_brl > 0 && (
                        <div className="text-note text-muted">
                          {formatDecimal(r.tax_rate_pct, r.tax_rate_pct % 1 ? 1 : 0)}%, código {r.darf_code}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <div className="space-y-(--gap)">
          <Section title="Prejuízos para abater" panel note="Cada grupo só abate lucros do mesmo grupo.">
            <dl className="text-body tabular-nums">
              {losses.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3 border-t border-line py-2">
                  <dt className={value > 0 ? 'text-ink' : 'text-muted'}>{label}</dt>
                  <dd className={value > 0 ? 'font-semibold text-ink' : 'text-muted'}>{formatBRL(value)}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Exterior" panel note="Imposto de 15% uma vez por ano, na declaração (Lei 14.754).">
            {data.exterior_annual.length === 0 && <p className="text-body text-muted">Nada a apurar.</p>}
            {data.exterior_annual.map((e) => (
              <dl key={e.year} className="border-t border-line py-2 text-body tabular-nums">
                {(
                  [
                    [`Imposto de ${e.year}`, formatBRL(e.tax_due_brl), 'font-semibold text-ink'],
                    ['Lucro nas vendas', signedBRL(e.realized_pnl_brl), 'text-muted'],
                    ['Dividendos', formatBRL(e.dividends_brl), 'text-muted'],
                    ...(e.loss_offset_brl > 0 ? [['Prejuízo abatido', formatBRL(e.loss_offset_brl), 'text-muted'] as const] : []),
                  ] as const
                ).map(([label, text, look]) => (
                  <div key={label} className={`flex justify-between gap-3 ${look}`}>
                    <dt>{label}</dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            ))}
          </Section>
        </div>
      </div>

      {data.harvest_opportunities.length > 0 && (
        <Section title="Vendas que reduziriam o imposto" note="Ativos no prejuízo hoje. Vender só compensa se a tese mudou: a economia é uma estimativa e depende de você ter lucro no mesmo grupo.">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Ativo</th>
                <th scope="col" className="max-sm:hidden">Abate lucros de</th>
                <th scope="col" className="num">Prejuízo hoje</th>
                <th scope="col" className="num">Economia possível</th>
              </tr>
            </thead>
            <tbody>
              {data.harvest_opportunities.map((c) => (
                <tr key={c.asset_id}>
                  <td>
                    <TickerLink ticker={c.ticker} className="font-medium text-ink" />
                    <p className="text-note text-muted">{c.name}</p>
                  </td>
                  <td className="max-sm:hidden">
                    {c.regime_label}
                    <p className="text-note text-muted">{maskText(c.note)}</p>
                  </td>
                  <td className="num text-loss">{formatBRL(c.unrealized_loss_brl)}</td>
                  <td className="num font-medium">{formatBRL(c.potential_tax_saving_brl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </>
  );
}

/** Gains above the line and losses below it. The table has the same numbers. */
function ResultBars({ data }: { data: TaxReportResponse }) {
  const months = taxMonths(data);
  const high = Math.max(0, ...months.map((m) => m.result_brl));
  const low = Math.min(0, ...months.map((m) => m.result_brl));
  const span = high - low;
  // Room for the values above the highest bar and below the lowest one
  const PLOT = 128;
  const size = (v: number) => (span > 0 ? (Math.abs(v) / span) * PLOT : 0);
  const up = size(high);
  return (
    <div className="min-w-0 overflow-x-auto">
      <ul aria-label="Resultado de cada mês" className="grid min-w-md grid-cols-12">
        {months.map((m, i) => {
          const value = m.result_brl;
          const height = value === 0 ? 0 : Math.max(2, size(value));
          return (
            <li key={m.month} className="text-center text-note text-muted">
              <div className="relative" style={{ height: PLOT + 40 }}>
                <span className="absolute inset-x-0 border-t border-line-strong" style={{ top: up + 20 }} />
                {value !== 0 && (
                  <>
                    <span
                      className={`absolute inset-x-1 ${value > 0 ? 'rounded-t-xs' : 'rounded-b-xs'}`}
                      style={{ height, top: value > 0 ? up + 20 - height : up + 21, backgroundColor: value > 0 ? 'var(--map-up)' : 'var(--map-down)' }}
                    />
                    <span
                      className={`absolute inset-x-0 whitespace-nowrap tabular-nums ${toneOf(value)}`}
                      style={{ top: value > 0 ? up + 1 - height : up + 23 + height }}
                      title={signedBRL(value)}
                    >
                      {formatAxisBRL(value).replace('R$ ', '')}
                    </span>
                  </>
                )}
              </div>
              {SHORT[i]}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
