import type { AssetStudy, OfficialQuarterRow } from '../types';
import { formatCompact, formatDateBR, formatNative, formatPct, formatPublicBRL } from '../utils/format';
import { IndicatorBar } from './IndicatorBar';
import { MiniBars } from './MiniBars';
import { Section } from './Ui';

const GROUPS: Array<[title: string, keys: string[]]> = [
  ['Preço', ['pe_ratio', 'pb_ratio', 'ev_ebitda', 'dividend_yield_pct']],
  ['Qualidade', ['roe_pct', 'net_margin_pct', 'ebitda_margin_pct', 'roic_pct', 'vacancy_pct', 'admin_fee_pct', 'properties_count']],
  ['Dívida, crescimento e distribuição', ['debt_ebitda', 'current_liquidity', 'payout_pct', 'revenue_cagr_5y_pct', 'earnings_cagr_5y_pct']],
];

export const peerGroup = (study: AssetStudy) => (study.asset_class === 'fiis' ? 'dos FIIs' : 'das ações');
const quarterName = (day: string) => `${Math.ceil(Number(day.slice(5, 7)) / 3)}T${day.slice(2, 4)}`;

/** The reports are in R$ billions. */
const BILLION = 1e9;

export function AssetIndicators({ study }: { study: AssetStudy }) {
  const count = Math.max(0, ...study.indicators.map((i) => i.peers?.count ?? 0));
  const last = study.quarters[study.quarters.length - 1];
  return (
    <>
      {study.quarters.length > 0 && last && <Quarters rows={study.quarters} last={last} />}
      {study.indicators.length > 0 ? (
        <Section
          title="Frente ao mercado"
          note={
            count > 0
              ? `Comparado a ${count} ${study.asset_class === 'fiis' ? 'FIIs' : 'ações'} da B3 com boa negociação. A faixa vai dos 10% menores aos 10% maiores, a parte escura reúne a metade do meio, e a marca é este ativo.`
              : 'Sem comparação: faltam balanços de outros ativos do mesmo tipo. Baixe-os em Explorar.'
          }
        >
          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-3">
            {GROUPS.map(([title, keys]) => {
              const items = study.indicators.filter((i) => keys.includes(i.key));
              return (
                items.length > 0 && (
                  <div key={title}>
                    <h3 className="mb-2 text-body font-semibold text-muted">{title}</h3>
                    <ul>
                      {items.map((i) => (
                        <IndicatorBar key={i.key} item={i} group={peerGroup(study)} />
                      ))}
                    </ul>
                  </div>
                )
              );
            })}
          </div>
          <p className="mt-3 max-w-prose text-note text-muted">
            Fonte: {study.source}. É uma comparação, não uma recomendação: barato pode ter motivo.
            {study.price_from_catalog && ' Sem cotação atual, os múltiplos usam o preço de janeiro de 2025.'}
          </p>
        </Section>
      ) : (
        <p className="rounded-block bg-panel p-5 text-body text-muted">Sem balanço nem indicadores para este ativo.</p>
      )}
      {study.fund_report && <FundReport study={study} />}
      {(study.strengths.length > 0 || study.risks.length > 0) && (
        <Section title="Pontos a favor e contra" note="Texto fixo do app, escrito em janeiro de 2025. Use como ponto de partida para a sua tese.">
          <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
            {(
              [
                ['A favor', study.strengths, 'border-gain'],
                ['Contra', study.risks, 'border-loss'],
              ] as const
            ).map(([title, points, edge]) => (
              <div key={title} className={`border-l-2 pl-4 ${edge}`}>
                <h3 className="text-body font-semibold text-ink">{title}</h3>
                <ul className="mt-1 space-y-1 text-body text-ink">
                  {points.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function Quarters({ rows, last }: { rows: OfficialQuarterRow[]; last: OfficialQuarterRow }) {
  const change = (v: number | null) => (v === null ? null : `${formatPct(v, true)} em um ano`);
  const sides = (
    [
      ['Receita', 'revenue', last.revenue, change(last.revenue_growth_pct)],
      ['Lucro líquido', 'net_income', last.net_income, change(last.net_income_growth_pct)],
    ] as const
  ).filter(([, key]) => rows.some((r) => r[key])); // banks may report no sales
  if (sides.length === 0) return null;
  return (
    <section aria-label="Resultados por trimestre" className="rounded-block bg-hero p-5 lg:p-6">
      <h2 className="text-lead font-semibold text-ink">Resultados por trimestre</h2>
      <div className="mt-3 grid gap-x-10 gap-y-6 md:grid-cols-2">
        {sides.map(([title, key, value, growth]) => (
          <div key={key} className="min-w-0">
            <p className="mb-1 flex flex-wrap items-baseline gap-x-2 text-body">
              <span className="text-muted">{title}</span>
              {value !== null && <strong className="text-lead font-semibold text-ink tabular-nums">{formatPublicBRL(value * BILLION)}</strong>}
              <span className="text-note text-muted">
                no {quarterName(last.reference_date)}
                {growth && `, ${growth}`}
              </span>
            </p>
            <MiniBars
              label={`${title} por trimestre`}
              height={96}
              plain
              items={rows.map((r) => ({
                label: quarterName(r.reference_date),
                value: r[key],
                text: r[key] === null ? '' : formatCompact((r[key] as number) * BILLION),
                title: r[key] === null ? undefined : `${formatPublicBRL((r[key] as number) * BILLION)}, trimestre encerrado em ${formatDateBR(r.reference_date)}`,
              }))}
            />
          </div>
        ))}
      </div>
      <p className="mt-3 text-note text-muted">Balanços trimestrais entregues à CVM.</p>
    </section>
  );
}

function FundReport({ study }: { study: AssetStudy }) {
  const f = study.fund_report;
  if (!f) return null;
  const facts = (
    [
      ['Patrimônio', f.patrimonio_liquido === null ? null : formatPublicBRL(f.patrimonio_liquido)],
      ['Patrimônio por cota', f.vpa === null ? null : formatNative(f.vpa, 'BRL')],
      ['Dívida sobre o patrimônio', f.alavancagem_pct === null ? null : formatPct(f.alavancagem_pct)],
      ['Em caixa', f.caixa_pct === null ? null : formatPct(f.caixa_pct)],
      ['Cotistas', f.cotistas === null ? null : f.cotistas.toLocaleString('pt-BR')],
      ['Área para alugar', f.abl_m2 ? `${formatCompact(f.abl_m2)} m²` : null],
    ] as Array<[string, string | null]>
  ).filter((row): row is [string, string] => row[1] !== null);
  return (
    <Section title="Informe do fundo" note={`${f.fund_name}. Informe mensal da CVM de ${f.reference_date.slice(5, 7)}/${f.reference_date.slice(0, 4)}.`}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-block bg-panel p-5 sm:grid-cols-3 lg:grid-cols-6">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-note text-muted">{label}</dt>
            <dd className="text-lead font-semibold text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
