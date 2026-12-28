import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { IrpfPositionRow, TaxReportResponse } from '../types';
import { formatBRL, formatDateBR, formatQty } from '../utils/format';
import { maskText } from '../utils/privacy';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

interface TaxReturnProps {
  data: TaxReportResponse;
  onNotify: (msg: string) => void;
}

function exportCsv(data: TaxReportResponse) {
  const headers = [
    'Ticker',
    'Ativo',
    'Grupo RFB',
    'Codigo RFB',
    'Quantidade',
    'Custo Medio (BRL)',
    `Situacao em 31/12/${data.reference_year - 1} (BRL)`,
    `Situacao em ${formatDateBR(data.position_date)} (BRL)`,
    'Valor de Mercado Atual (BRL)',
    'Discriminacao IRPF',
  ];
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const decimal = (v: string | number) => String(v).replace('.', ',');
  const rows = data.irpf_positions.map((p) =>
    [
      p.ticker,
      p.name,
      p.rfb_group,
      p.rfb_code,
      decimal(p.quantity),
      decimal(p.avg_cost_brl.toFixed(4)),
      decimal(p.previous_cost_brl.toFixed(2)),
      decimal(p.total_cost_brl.toFixed(2)),
      p.current_value_brl === null ? '' : decimal(p.current_value_brl.toFixed(2)),
      p.discrimination,
    ]
      .map(esc)
      .join(';')
  );
  const blob = new Blob(['\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `carteiralab_irpf_bens_direitos_${data.reference_year}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const total = (rows: IrpfPositionRow[], key: 'previous_cost_brl' | 'total_cost_brl') => rows.reduce((sum, r) => sum + r[key], 0);

export function TaxReturn({ data, onNotify }: TaxReturnProps) {
  const [copied, setCopied] = useState<string[]>([]);
  const year = data.reference_year;
  const before = `31/12/${year - 1}`;
  const now = formatDateBR(data.position_date);
  const groups = [...new Set(data.irpf_positions.map((p) => p.rfb_group))].map((name) => ({
    name,
    rows: data.irpf_positions.filter((p) => p.rfb_group === name),
  }));
  const income = [
    ['Dividendos de ações', 'Rendimentos isentos', data.exempt_dividends_year_brl],
    ['Rendimentos de FIIs', 'Rendimentos isentos', data.exempt_fii_income_year_brl],
    ['JCP, já sem o IR', 'Tributação exclusiva', data.jcp_gross_year_brl - data.jcp_withheld_year_brl],
    ['Dividendos do exterior', 'Aplicações no exterior', data.exterior_dividends_year_brl],
    ['Dividendos de BDRs', 'Tributáveis', data.bdr_dividends_year_brl],
  ] as const;

  const copy = async (p: IrpfPositionRow) => {
    try {
      await navigator.clipboard.writeText(p.discrimination);
      setCopied((c) => (c.includes(p.ticker) ? c : [...c, p.ticker]));
      onNotify(`Texto de ${p.ticker} copiado.`);
    } catch {
      onNotify('O navegador não deixou copiar.');
    }
  };

  return (
    <>
      {data.warnings.length > 0 && (
        <section aria-label="Pontos para conferir" className="rounded-block bg-warn-soft p-4 text-body">
          <h2 className="font-semibold text-warn">Confira antes de declarar</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-ink">
            {data.warnings.map((w) => (
              <li key={w}>{maskText(w)}</li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label={`Rendimentos de ${year}`} className="rounded-block bg-hero p-5 lg:p-6">
        <h2 className="text-lead font-semibold text-ink">Rendimentos de {year}</h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3 lg:grid-cols-5">
          {income.map(([label, where, value]) => (
            <div key={label}>
              <dt className="text-note text-muted">{label}</dt>
              <dd className={`text-lead font-semibold tabular-nums ${value > 0 ? 'text-ink' : 'text-muted'}`}>{formatBRL(value)}</dd>
              <dd className="text-note text-muted">{where}</dd>
            </div>
          ))}
        </dl>
        {data.jcp_gross_year_brl > 0 && (
          <p className="mt-3 text-note text-muted tabular-nums">
            JCP bruto: {formatBRL(data.jcp_gross_year_brl)}, com {formatBRL(data.jcp_withheld_year_brl)} de IR retido na fonte.
          </p>
        )}
      </section>

      <Section
        title="Bens e direitos"
        note="Na declaração, cada bem entra pelo que você pagou, e não pelo preço de hoje."
        action={
          <button
            type="button"
            className="btn"
            onClick={() => {
              exportCsv(data);
              onNotify('Planilha de bens e direitos exportada.');
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Exportar planilha
          </button>
        }
      >
        {data.irpf_positions.length === 0 ? (
          <p className="rounded-block bg-panel p-5 text-body text-muted">Nenhum bem em {now}.</p>
        ) : (
          <>
            <div className="mb-3 flex items-center gap-3 text-note text-muted">
              <div aria-hidden="true" className="h-1.5 w-40 bg-line">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${(copied.length / data.irpf_positions.length) * 100}%` }} />
              </div>
              <span role="status" className="tabular-nums">
                {copied.length} de {data.irpf_positions.length} textos copiados
              </span>
            </div>
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Bem</th>
                  <th scope="col" className="num max-lg:hidden">Quantidade</th>
                  <th scope="col" className="num max-lg:hidden">Custo médio</th>
                  <th scope="col" className="num max-md:hidden">Em {before}</th>
                  <th scope="col" className="num">Em {now}</th>
                  <th scope="col" className="num">Discriminação</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.name}>
                  <tr className="group">
                    <th scope="rowgroup" className="text-ink">Grupo {g.name}</th>
                    <td className="max-lg:hidden" />
                    <td className="max-lg:hidden" />
                    <td className="num max-md:hidden">{formatBRL(total(g.rows, 'previous_cost_brl'))}</td>
                    <td className="num">{formatBRL(total(g.rows, 'total_cost_brl'))}</td>
                    <td />
                  </tr>
                  {g.rows.map((p) => {
                    const done = copied.includes(p.ticker);
                    return (
                      <tr key={p.ticker}>
                        <td>
                          <TickerLink ticker={p.ticker} className="font-medium text-ink" />
                          <p className="text-note text-muted">{p.name}</p>
                          <p className="text-note text-muted">Código {p.rfb_code}</p>
                        </td>
                        <td className="num max-lg:hidden">{formatQty(p.quantity, p.asset_class)}</td>
                        <td className="num max-lg:hidden">{formatBRL(p.avg_cost_brl)}</td>
                        <td className="num max-md:hidden">{formatBRL(p.previous_cost_brl)}</td>
                        <td className="num font-medium text-ink">{formatBRL(p.total_cost_brl)}</td>
                        <td className="num">
                          <button type="button" onClick={() => void copy(p)} aria-label={`Copiar texto de ${p.ticker}${done ? ', já copiado' : ''}`} className="btn">
                            {done ? <Check className="h-4 w-4 text-gain" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                            <span className="max-sm:hidden">{done ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td className="max-lg:hidden" />
                  <td className="max-lg:hidden" />
                  <td className="num max-md:hidden">{formatBRL(total(data.irpf_positions, 'previous_cost_brl'))}</td>
                  <td className="num">{formatBRL(total(data.irpf_positions, 'total_cost_brl'))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </>
        )}
      </Section>
    </>
  );
}
