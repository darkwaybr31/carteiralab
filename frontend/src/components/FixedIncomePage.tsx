import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { FixedIncomeComparison, FixedIncomeOffer, FixedIncomeReport, RfIndexer, RfTax } from '../types';
import { TAX_LABELS, TAX_SHORT, parseAmount, rateLabel } from '../utils/fixedIncome';
import { formatBRL, formatDateBR, formatDecimal, formatPct } from '../utils/format';
import { TickerLink } from './TickerLink';

const INPUT = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none';
const LABEL = 'block text-xs font-semibold text-slate-700';

const isoDate = (day: Date) => new Date(day.getTime() - day.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const inYears = (years: number) => {
  const day = new Date();
  day.setFullYear(day.getFullYear() + years);
  return isoDate(day);
};

interface OfferForm {
  indexer: RfIndexer;
  rate: string;
  tax: RfTax;
}

/** Accepts both "6,5" and "6.5": a rate has no thousands. */
const toRate = (text: string) => Number(text.replace(',', '.'));

export function FixedIncomePage({ portfolioVersion }: { portfolioVersion: number }) {
  const [report, setReport] = useState<FixedIncomeReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getFixedIncome().then(
      (res) => !cancelled && setReport(res),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  return (
    <>
      <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div className="border-b border-slate-100 p-5">
          <h2 className="text-base font-semibold text-slate-900">Seus títulos, já sem imposto</h2>
          <p className="mt-0.5 text-xs text-slate-500">Quanto cairia na conta se você resgatasse hoje pelo valor na curva</p>
          {report && report.items.length > 0 && (
            <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              {(
                [
                  ['Valor bruto', report.gross_brl],
                  ['IR e IOF estimados', report.taxes_brl],
                  ['Valor líquido', report.net_brl],
                ] as const
              ).map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{formatBRL(amount)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {!report ? (
          <p className="px-5 py-6 text-xs text-slate-500">{failed ? 'Não foi possível carregar.' : 'Carregando...'}</p>
        ) : report.items.length === 0 ? (
          <p className="px-5 py-6 text-xs text-slate-500">Nenhum título de renda fixa em aberto.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 pr-3 pl-5">Título</th>
                  <th className="px-3 py-3 text-right">Aplicado</th>
                  <th className="px-3 py-3 text-right">Bruto hoje</th>
                  <th className="px-3 py-3 text-right">IR + IOF</th>
                  <th className="px-3 py-3 text-right">Líquido hoje</th>
                  <th className="px-3 py-3">Próxima alíquota</th>
                  <th className="py-3 pr-5 pl-3 text-right">Líquido no vencimento</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.items.map((item) => (
                  <tr key={item.asset_id} className="align-top">
                    <td className="py-3 pr-3 pl-5">
                      <TickerLink ticker={item.ticker} />
                      <div className="text-[11px] text-slate-500">{rateLabel(item.rf_indexer, item.rf_rate)}</div>
                      <div className="text-[11px] text-slate-500" title={TAX_LABELS[item.tax_kind]}>
                        {TAX_SHORT[item.tax_kind]}
                        {!item.tax_informed && ' (pelo nome: confira em Editar ativo)'}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{formatBRL(item.cost_brl)}</td>
                    <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{formatBRL(item.today.gross_brl)}</td>
                    <td className="px-3 py-3 text-right text-slate-700 tabular-nums">
                      {formatBRL(item.today.tax_brl + item.today.iof_brl)}
                      <div className="text-[11px] text-slate-500">
                        IR de {formatPct(item.tax_rate_pct)}
                        {item.today.iof_brl > 0 && ' e IOF'}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-900 tabular-nums">{formatBRL(item.today.net_brl)}</td>
                    <td className="px-3 py-3 text-slate-700">
                      {item.next_rate_on && item.next_rate_pct !== null
                        ? `${formatPct(item.next_rate_pct)} a partir de ${formatDateBR(item.next_rate_on)}`
                        : '—'}
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right text-slate-700 tabular-nums">
                      {item.at_maturity ? (
                        <>
                          {formatBRL(item.at_maturity.net_brl)}
                          <div className="text-[11px] text-slate-500">em {formatDateBR(item.at_maturity.date)}</div>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-[11px] text-slate-500">
          Estimativa pela data de cada compra.
          {report && ` O vencimento supõe CDI de ${formatDecimal(report.cdi_annual_pct)}% e IPCA de ${formatDecimal(report.ipca_annual_pct)}% ao ano até lá.`}{' '}
          Não inclui a taxa da B3 no Tesouro Direto nem o preço de mercado em vendas antecipadas. O imposto é retido na fonte, sem DARF.
        </p>
      </section>
      <OfferComparison />
    </>
  );
}

function OfferComparison() {
  const [amount, setAmount] = useState('10.000');
  const [start, setStart] = useState(() => inYears(0));
  const [end, setEnd] = useState(() => inYears(2));
  const [offers, setOffers] = useState<OfferForm[]>([
    { indexer: 'CDI', rate: '110', tax: 'regressivo' },
    { indexer: 'CDI', rate: '92', tax: 'letra' },
  ]);
  const [result, setResult] = useState<FixedIncomeComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  const change = (index: number, patch: Partial<OfferForm>) =>
    setOffers((cur) => cur.map((o, i) => (i === index ? { ...o, ...patch } : o)));

  // Recalculated shortly after the last keystroke
  useEffect(() => {
    const amountBrl = parseAmount(amount);
    const payload: FixedIncomeOffer[] = offers.map((o) => ({ rf_indexer: o.indexer, rf_rate: toRate(o.rate), tax_kind: o.tax }));
    if (!(amountBrl > 0) || !start || !end || offers.some((o) => !o.rate.trim()) || payload.some((o) => !(o.rf_rate >= 0))) {
      setResult(null);
      setError('Preencha o valor, as datas e as taxas.');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api.compareFixedIncome({ amount_brl: amountBrl, start_date: start, end_date: end, offers: payload }).then(
        (res) => {
          if (cancelled) return;
          setResult(res);
          setError(null);
        },
        (err) => {
          if (cancelled) return;
          setResult(null);
          setError(err instanceof Error ? err.message : 'Não foi possível comparar.');
        }
      );
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [amount, start, end, offers]);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <h2 className="text-base font-semibold text-slate-900">Comparar duas ofertas</h2>
      <p className="mt-0.5 text-xs text-slate-500">Mesmo valor e mesmo prazo, já descontando o imposto de cada uma</p>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="fi-amount" className={LABEL}>Valor (R$)</label>
          <input id="fi-amount" type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} />
        </div>
        <div>
          <label htmlFor="fi-start" className={LABEL}>Data da compra</label>
          <input id="fi-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} />
        </div>
        <div>
          <label htmlFor="fi-end" className={LABEL}>Vencimento</label>
          <input id="fi-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} className={INPUT} />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {offers.map((offer, i) => {
          const name = `Oferta ${i === 0 ? 'A' : 'B'}`;
          const out = result?.offers[i];
          const best = result?.best_index === i;
          return (
            <fieldset key={name} className={`min-w-0 rounded-xl border p-4 ${best ? 'border-emerald-300' : 'border-slate-200'}`}>
              <legend className="px-1 text-xs font-semibold text-slate-900">
                {name}
                {best && <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">Rende mais</span>}
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`fi-index-${i}`} className={LABEL}>Indexador</label>
                  <select id={`fi-index-${i}`} value={offer.indexer} onChange={(e) => change(i, { indexer: e.target.value as RfIndexer })} className={INPUT}>
                    <option value="CDI">% do CDI</option>
                    <option value="IPCA">IPCA + taxa</option>
                    <option value="PRE">Prefixado</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={`fi-rate-${i}`} className={LABEL}>{offer.indexer === 'CDI' ? '% do CDI' : 'Taxa (% a.a.)'}</label>
                  <input id={`fi-rate-${i}`} type="text" inputMode="decimal" value={offer.rate} onChange={(e) => change(i, { rate: e.target.value })} className={INPUT} />
                </div>
                <div className="col-span-2">
                  <label htmlFor={`fi-tax-${i}`} className={LABEL}>Imposto</label>
                  <select id={`fi-tax-${i}`} value={offer.tax} onChange={(e) => change(i, { tax: e.target.value as RfTax })} className={INPUT}>
                    {(Object.keys(TAX_LABELS) as RfTax[]).map((k) => (
                      <option key={k} value={k}>{TAX_LABELS[k]}</option>
                    ))}
                  </select>
                </div>
              </div>
              {out && (
                <dl className="mt-4 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Valor bruto</dt>
                    <dd className="text-slate-700 tabular-nums">{formatBRL(out.gross_brl)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">
                      IR de {formatPct(out.tax_rate_pct)}
                      {out.iof_brl > 0 && ' e IOF'}
                    </dt>
                    <dd className="text-slate-700 tabular-nums">{formatBRL(out.tax_brl + out.iof_brl)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="font-semibold text-slate-900">Valor líquido</dt>
                    <dd className="font-bold text-slate-900 tabular-nums">{formatBRL(out.net_brl)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Rendimento líquido</dt>
                    <dd className="text-slate-700 tabular-nums">{formatPct(out.net_annual_pct)} ao ano</dd>
                  </div>
                  {out.equivalent_cdb_pct !== null && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500">Equivale a um CDB de</dt>
                      <dd className="text-slate-700 tabular-nums">{formatDecimal(out.equivalent_cdb_pct, 1)}% do CDI</dd>
                    </div>
                  )}
                </dl>
              )}
            </fieldset>
          );
        })}
      </div>

      <div aria-live="polite" className="mt-3 text-xs">
        {error ? (
          <p className="text-rose-600">{error}</p>
        ) : (
          result && (
            <p className="text-slate-700">
              {result.best_index === null
                ? 'As duas rendem o mesmo.'
                : `A oferta ${result.best_index === 0 ? 'A' : 'B'} rende ${formatBRL(
                    Math.abs(result.offers[0].net_brl - result.offers[1].net_brl)
                  )} a mais em ${result.days.toLocaleString('pt-BR')} dias.`}
            </p>
          )
        )}
      </div>
      <p className="mt-3 text-[11px] text-slate-500">
        LCI, LCA, CRI, CRA e LIG emitidas até 31/12/2026 são isentas até o vencimento; as emitidas a partir de 2027 pagam 5% sobre o rendimento{' '}
        <a
          href="https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/lei/L15588.htm"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-blue-700 underline-offset-2 hover:underline"
        >
          (Lei 15.588/2026)
        </a>
        . O app usa a data da compra como data de emissão: para um título antigo comprado de outro investidor, escolha Isento. Prazo de resgate, risco
        do emissor e cobertura do FGC não entram na conta.
      </p>
    </section>
  );
}
