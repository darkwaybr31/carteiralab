import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AssetStudy, ValuationResponse } from '../types';
import { formatDecimal, formatNative, formatPct, toneOf } from '../utils/format';
import { tint } from '../utils/tint';
import { Section } from './Ui';

interface AssetValueProps {
  study: AssetStudy;
  /** Ceiling written in the thesis; undefined when the asset is not in the portfolio. */
  ceiling: number | null | undefined;
  onUseAsCeiling: (price: number) => Promise<void>;
}

/** Same limits as the API. */
const FIELDS = {
  price: { label: 'Preço', min: 0.01, max: 1e9, step: 0.01 },
  lpa: { label: 'Lucro por ação, 12 meses', min: -1e6, max: 1e6, step: 0.01 },
  vpa: { label: 'Patrimônio por ação', min: -1e6, max: 1e6, step: 0.01 },
  dpa: { label: 'Dividendos por ação, 12 meses', min: 0, max: 1e6, step: 0.01 },
  rate: { label: 'Retorno que você exige (% ao ano)', min: 4, max: 30, step: 0.5 },
  growth: { label: 'Crescimento do lucro (% ao ano)', min: -10, max: 30, step: 0.5 },
  years: { label: 'Por quantos anos', min: 3, max: 10, step: 1 },
  forever: { label: 'Crescimento depois disso (% ao ano)', min: 0, max: 10, step: 0.25 },
  yield: { label: 'Yield mínimo, para Bazin (%)', min: 2, max: 18, step: 0.5 },
  graham: { label: 'Constante de Graham', min: 5, max: 35, step: 0.5 },
} as const;
type Field = keyof typeof FIELDS;
type Draft = Record<Field, string>;

const DATA: Field[] = ['price', 'lpa', 'vpa', 'dpa'];
const PREMISES: Field[] = ['rate', 'growth', 'years', 'forever', 'yield', 'graham'];

const startOf = (study: AssetStudy): Draft => ({
  price: study.price === null ? '' : String(study.price),
  lpa: study.earnings_per_share === null ? '' : study.earnings_per_share.toFixed(2),
  vpa: study.book_per_share === null ? '' : study.book_per_share.toFixed(2),
  dpa: study.dividends_per_share === null ? '' : study.dividends_per_share.toFixed(2),
  rate: '12.5',
  growth: String(Math.min(8, study.growth_hint_pct ?? 8)), // a fast past is not a promise
  years: '5',
  forever: '4.5',
  yield: study.asset_class === 'fiis' ? '8' : '6',
  graham: '22.5',
});

function read(draft: Draft): { values: Record<Field, number>; wrong: Field[] } {
  const values = {} as Record<Field, number>;
  const wrong: Field[] = [];
  for (const key of Object.keys(FIELDS) as Field[]) {
    const { min, max } = FIELDS[key];
    // Figures of the report may be missing: the method that needs them is left out
    const value = draft[key].trim() === '' && ['lpa', 'vpa', 'dpa'].includes(key) ? 0 : Number(draft[key]);
    values[key] = value;
    if (draft[key].trim() === '' ? !['lpa', 'vpa', 'dpa'].includes(key) : !(value >= min && value <= max)) wrong.push(key);
  }
  if (!Number.isInteger(values.years) && !wrong.includes('years')) wrong.push('years');
  return { values, wrong };
}

export function AssetValue({ study, ceiling, onUseAsCeiling }: AssetValueProps) {
  const [draft, setDraft] = useState<Draft>(() => startOf(study));
  const [result, setResult] = useState<ValuationResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const { values, wrong } = read(draft);
  const key = wrong.length === 0 ? JSON.stringify(values) : null;

  useEffect(() => {
    if (key === null) return;
    const v = JSON.parse(key) as Record<Field, number>;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .calculateValuation({
          ticker: study.ticker,
          current_price: v.price,
          lpa: v.lpa,
          vpa: v.vpa,
          dpa: v.dpa,
          graham_multiplier: v.graham,
          bazin_target_yield_pct: v.yield,
          discount_rate_pct: v.rate,
          growth_5y_pct: v.growth,
          terminal_growth_pct: v.forever,
          projection_years: v.years,
        })
        .then(
          (res) => {
            if (cancelled) return;
            setResult(res);
            setFailed(false);
          },
          () => !cancelled && setFailed(true)
        );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, study.ticker]);

  const money = (v: number) => formatNative(v, study.currency);
  const field = (name: Field) => {
    const { label, min, max, step } = FIELDS[name];
    const bad = wrong.includes(name);
    return (
      <label key={name} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2 text-body text-ink">
        <span>
          {label}
          {bad && draft[name].trim() !== '' && name !== 'price' && (
            <span className="block text-note text-loss">
              de {formatDecimal(min, 0)} a {formatDecimal(max, 0)}
              {name === 'years' && ', sem quebrar'}
            </span>
          )}
        </span>
        <input
          type="number"
          step={step}
          value={draft[name]}
          aria-invalid={bad}
          onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
          className={`field text-right tabular-nums ${bad ? 'border-loss!' : ''}`}
        />
      </label>
    );
  };

  const fair = result?.consensus_fair_price ?? null;
  return (
    <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-(--gap)">
        <section aria-label="Preço estimado" className="rounded-block bg-hero p-5 lg:p-6">
          <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
            <div>
              <p className="text-body text-muted">Preço estimado, no meio dos métodos</p>
              <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{fair !== null ? money(fair) : '–'}</p>
              {result && result.consensus_mos_pct !== null && (
                <p className="text-body text-ink">
                  <strong className={`font-semibold tabular-nums ${toneOf(result.consensus_mos_pct)}`}>{formatDecimal(Math.abs(result.consensus_mos_pct), 1)}%</strong>{' '}
                  {result.consensus_mos_pct >= 0 ? 'acima' : 'abaixo'} do preço de {money(result.current_price)}
                </p>
              )}
            </div>
            {fair !== null && ceiling !== undefined && (
              <button
                type="button"
                disabled={saving || ceiling === fair}
                onClick={async () => {
                  setSaving(true);
                  await onUseAsCeiling(fair);
                  setSaving(false);
                }}
                className="btn btn-primary"
              >
                {ceiling === fair ? 'É o seu preço-teto' : 'Usar como meu preço-teto'}
              </button>
            )}
          </div>
          {failed && (
            <p role="alert" className="mt-3 text-body text-loss">
              Não foi possível calcular. Confira a conexão com o app.
            </p>
          )}
          {result && <Methods result={result} values={values} ceiling={ceiling ?? null} money={money} />}
        </section>

        {result?.reverse_dcf?.implied_growth_5y_pct != null && (
          <Section title="O que o preço de hoje já espera">
            <p className="max-w-prose text-body text-ink">
              Com o retorno que você exige, {money(result.current_price)} supõe que o lucro{' '}
              {result.reverse_dcf.implied_growth_5y_pct < 0 ? 'caia' : 'cresça'}{' '}
              <strong className="font-semibold tabular-nums">{formatDecimal(Math.abs(result.reverse_dcf.implied_growth_5y_pct), 1)}% ao ano</strong> por {values.years || 5} anos.
              {study.growth_hint_pct !== null && ` Nos 5 anos até janeiro de 2025, o crescimento foi de cerca de ${formatDecimal(study.growth_hint_pct, 1)}% ao ano.`}
            </p>
          </Section>
        )}
        {!!result?.sensitivity_matrix?.length && <Sensitivity result={result} money={money} />}
      </div>

      <div className="space-y-(--gap)">
        <Section
          title="Premissas"
          panel
          action={
            <button type="button" onClick={() => setDraft(startOf(study))} className="link cursor-pointer text-body">
              Voltar ao início
            </button>
          }
        >
          <div className="space-y-2.5">{PREMISES.map(field)}</div>
        </Section>
        <Section title="Dados do ativo" panel note={study.source ? `Fonte: ${study.source}.` : 'Sem balanço no app: preencha com os números da empresa.'}>
          <div className="space-y-2.5">{DATA.map(field)}</div>
        </Section>
      </div>
    </div>
  );
}

/** From today's price to the price of each method, all on one scale. */
function Methods({ result, values, ceiling, money }: { result: ValuationResponse; values: Record<Field, number>; ceiling: number | null; money: (v: number) => string }) {
  const how: Record<string, [name: string, text: string]> = {
    graham: ['Graham', `Raiz de ${formatDecimal(values.graham, 1)} × lucro × patrimônio por ação`],
    bazin: ['Bazin', `Dividendos do ano ÷ yield de ${formatDecimal(values.yield, 1)}%`],
    gordon: ['Dividendos crescentes', `Dividendos para sempre, crescendo ${formatDecimal(values.forever, 1)}% ao ano`],
    dcf: ['Lucros futuros', `Lucro crescendo ${formatDecimal(values.growth, 1)}% por ${values.years} anos, em valor de hoje`],
  };
  const rows = [
    ...result.models.map((m) => ({ key: m.model, name: how[m.model]?.[0] ?? m.label, text: how[m.model]?.[1] ?? '', value: m.fair_price })),
    ...(ceiling !== null && ceiling > 0 ? [{ key: 'teto', name: 'Seu preço-teto', text: 'Da sua tese', value: ceiling }] : []),
  ];
  const max = Math.max(result.current_price, ...rows.map((r) => r.value ?? 0)) * 1.04;
  const place = (v: number) => (v / max) * 100;
  const now = place(result.current_price);
  return (
    <ul className="mt-5 text-body">
      {rows.map((r) => {
        const change = r.value !== null ? (r.value / result.current_price - 1) * 100 : 0;
        const at = r.value !== null ? place(r.value) : 0;
        return (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 border-t border-line-strong/50 py-2 sm:grid-cols-[13rem_minmax(0,1fr)_6.5rem]">
            <div>
              <p className="font-medium text-ink">{r.name}</p>
              <p className="text-note text-muted">{r.text}</p>
            </div>
            {r.value !== null ? (
              <div aria-hidden="true" className="relative h-6 max-sm:order-last max-sm:col-span-2">
                <span className="absolute inset-x-0 top-1/2 border-t border-line-strong" />
                <span
                  className="grow absolute top-1/2 h-2 -translate-y-1/2"
                  style={{ left: `${Math.min(now, at)}%`, width: `${Math.abs(at - now)}%`, backgroundColor: change < 0 ? 'var(--map-down)' : 'var(--map-up)' }}
                />
                <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${now}%` }} />
                <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-[50%] bg-accent ring-2 ring-hero" style={{ left: `${at}%` }} />
              </div>
            ) : (
              <p className="text-note text-muted">Faltam {r.key === 'bazin' || r.key === 'gordon' ? 'dividendos' : 'lucro e patrimônio positivos'}.</p>
            )}
            <p className="text-right tabular-nums">
              <span className="block font-semibold text-ink">{r.value !== null ? money(r.value) : '–'}</span>
              {r.value !== null && <span className={`block text-note ${toneOf(change)}`}>{formatPct(change, true)}</span>}
            </p>
          </li>
        );
      })}
      <li className="flex items-center gap-1.5 pt-1 text-note text-muted">
        <span aria-hidden="true" className="h-3.5 w-0.5 bg-ink" /> preço de hoje
      </li>
    </ul>
  );
}

function Sensitivity({ result, money }: { result: ValuationResponse; money: (v: number) => string }) {
  const cells = result.sensitivity_matrix ?? [];
  const rates = [...new Set(cells.map((c) => c.discount_rate_pct))];
  const growths = [...new Set(cells.map((c) => c.terminal_growth_pct))];
  return (
    <Section title="Se as premissas mudarem" note="Preço pelo método de lucros futuros. Verde é acima do preço de hoje, e vermelho, abaixo.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-lg border-separate border-spacing-1 text-center text-body tabular-nums">
          <thead>
            <tr className="text-note text-muted">
              <th scope="col" className="text-left font-medium">Retorno exigido</th>
              {growths.map((g) => (
                <th key={g} scope="col" className="font-medium">
                  cresce {formatDecimal(g, 1)}%
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rates.map((rate) => (
              <tr key={rate}>
                <th scope="row" className="text-left font-medium text-ink">{formatDecimal(rate, 1)}%</th>
                {growths.map((g) => {
                  const cell = cells.find((c) => c.discount_rate_pct === rate && c.terminal_growth_pct === g);
                  return (
                    <td key={g} className="rounded-box px-2 py-1.5 text-ink" style={{ backgroundColor: tint(cell?.upside_pct ?? null, 50) }}>
                      {cell?.fair_price != null ? (
                        <>
                          {money(cell.fair_price)}
                          <span className="block text-note">{cell.upside_pct !== null && formatPct(cell.upside_pct, true)}</span>
                        </>
                      ) : (
                        '–'
                      )}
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
