import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Info,
  Landmark,
  Scissors,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';
import type { MonthlyTaxRow, TaxReportResponse } from '../types';
import { formatBRL, formatDateBR, formatDecimal, formatQty } from '../utils/format';

interface TaxesPanelProps {
  portfolioVersion: number;
  onNotify?: (msg: string) => void;
}

const REGIME_LABELS: Record<MonthlyTaxRow['regime'], string> = {
  acoes_br: 'Ações BR (comum)',
  etf_bdr: 'ETF, BDR e opções',
  day_trade: 'Day trade',
  fiis: 'FIIs (B3)',
  cripto_br: 'Cripto (Exch. Nacional)',
};

export function TaxesPanel({ portfolioVersion, onNotify }: TaxesPanelProps) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(currentYear);
  const [cryptoCustody, setCryptoCustody] = useState<'nacional' | 'exterior'>('nacional');
  const [data, setData] = useState<TaxReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedTicker, setCopiedTicker] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getTaxes(year, cryptoCustody)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao apurar relatório fiscal.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [year, cryptoCustody, portfolioVersion]);

  const handleCopyText = async (ticker: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTicker(ticker);
      onNotify?.(`Discriminação IRPF de ${ticker} copiada!`);
      window.setTimeout(() => setCopiedTicker((cur) => (cur === ticker ? null : cur)), 2000);
    } catch {
      onNotify?.('Não foi possível copiar automaticamente.');
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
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
    const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `carteiralab_irpf_bens_direitos_${data.reference_year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('Relatório IRPF (Bens e Direitos) exportado em CSV!');
  };

  if (loading && !data) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Calculando apuração fiscal e relatório IRPF...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-700">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const isentometroDanger = data.acoes_exemption_used_pct >= 85;
  const yearsOptions = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const previousDate = `31/12/${data.reference_year - 1}`;
  const positionDate = formatDateBR(data.position_date);

  return (
    <div className="space-y-5">
      {/* Header & Regime Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Motor Tributário &amp; IRPF Brasil (B3 · FIIs · Lei 14.754 Exterior · Cripto)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Apuração segregada por regime legal (sem cruzamento indevido de prejuízos), Isentômetro R$ 20 mil e posição para Bens e Direitos
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Ano-calendário"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
          >
            {yearsOptions.map((y) => (
              <option key={y} value={y}>
                Ano-Calendário {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Custódia de cripto"
            value={cryptoCustody}
            onChange={(e) => setCryptoCustody(e.target.value as 'nacional' | 'exterior')}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
          >
            <option value="nacional">Cripto: Exchange Nacional (Isento ≤ R$ 35k/mês)</option>
            <option value="exterior">Cripto: Exchange Exterior (Lei 14.754 — 15% anual)</option>
          </select>

          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar IRPF CSV
          </button>
        </div>
      </div>

      {data.warnings.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Confira antes de declarar
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {data.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Isentômetro Ações R$ 20k + Loss Carryforward Pools */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Isentômetro */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Isentômetro Mensal — Ações BR ({data.current_month})
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Vendas no mercado à vista até <strong>R$ 20.000,00/mês</strong> são isentas de IR sobre ganho de capital
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                isentometroDanger
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {formatDecimal(data.acoes_exemption_used_pct, 1)}% usado
            </span>
          </div>

          <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all ${
                isentometroDanger ? 'bg-rose-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, data.acoes_exemption_used_pct)}%` }}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-slate-600">
              Vendido no mês: <strong className="text-slate-900">{formatBRL(data.acoes_month_sales_brl)}</strong>
            </span>
            <span className="font-semibold text-emerald-700">
              Margem isenta restante: {formatBRL(data.acoes_remaining_exempt_brl)}
            </span>
          </div>

          {cryptoCustody === 'nacional' && (
            <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-600 tabular-nums">
              <span>Isentômetro Cripto Nacional (R$ 35 mil/mês):</span>
              <span>
                Vendido <strong>{formatBRL(data.cripto_month_sales_brl)}</strong> · Restante{' '}
                <strong className="text-emerald-700">{formatBRL(data.cripto_remaining_exempt_brl)}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Segregated Loss Carryforwards + Year Tax Summary */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-6">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Prejuízo Operações Comuns</div>
            <div className="mt-1.5 text-xl font-bold text-blue-700 tabular-nums">
              {formatBRL(data.loss_carryforward_acoes_brl)}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              Ações, ETFs, BDRs e opções (15%)
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Prejuízo Day Trade</div>
            <div className="mt-1.5 text-xl font-bold text-amber-700 tabular-nums">
              {formatBRL(data.loss_carryforward_day_trade_brl)}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              Compensável só em day trade (20%)
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Prejuízo FIIs</div>
            <div className="mt-1.5 text-xl font-bold text-cyan-700 tabular-nums">
              {formatBRL(data.loss_carryforward_fiis_brl)}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              Compensável só em FIIs (20%)
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Prejuízo Exterior</div>
            <div className="mt-1.5 text-xl font-bold text-violet-700 tabular-nums">
              {formatBRL(data.loss_carryforward_exterior_brl)}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              Lei 14.754/2023 (15% DAA)
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:col-span-2">
            <div className="grid grid-cols-2 gap-3 text-xs tabular-nums sm:grid-cols-3">
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">Imposto BR ({data.reference_year})</div>
                <div className="mt-0.5 text-base font-bold text-slate-900">{formatBRL(data.total_darf_due_year_brl)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">IR Exterior 15%</div>
                <div className="mt-0.5 text-base font-bold text-violet-700">{formatBRL(data.exterior_tax_due_year_brl)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">Divid. Isentos (Ações)</div>
                <div className="mt-0.5 text-base font-bold text-emerald-700">{formatBRL(data.exempt_dividends_year_brl)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">Rend. Isentos (FIIs)</div>
                <div className="mt-0.5 text-base font-bold text-emerald-700">{formatBRL(data.exempt_fii_income_year_brl)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">JCP bruto</div>
                <div className="mt-0.5 text-base font-bold text-slate-900">{formatBRL(data.jcp_gross_year_brl)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-500">IR retido do JCP</div>
                <div className="mt-0.5 text-base font-bold text-slate-900">{formatBRL(data.jcp_withheld_year_brl)}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Monthly DARFs + Exterior Lei 14.754 Annual */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7">
          <h3 className="text-sm font-semibold text-slate-900">
            Apuração Mensal de DARFs — {data.reference_year}
          </h3>
          <p className="mb-3 text-xs text-slate-500">
            Vendas realizadas no Brasil com verificação automática de isenção e compensação segregada
          </p>

          {data.monthly_apurations.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50/70 p-4 text-xs text-emerald-800">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
              Nenhuma venda tributável registrada no Brasil em {data.reference_year}. Sem DARFs pendentes.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] font-bold uppercase text-slate-500">
                  <th className="py-2">Mês</th>
                  <th className="py-2">Regime / DARF</th>
                  <th className="py-2 text-right">Vendas</th>
                  <th className="py-2 text-right">Resultado</th>
                  <th className="py-2 text-right">Imposto</th>
                  <th className="py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.monthly_apurations.map((row, idx) => (
                  <tr key={idx} title={row.note} className="hover:bg-slate-50/70">
                    <td className="py-2.5 font-semibold text-slate-900">{row.month}</td>
                    <td className="py-2.5">
                      <div className="font-medium text-slate-800">{REGIME_LABELS[row.regime]}</div>
                      <div className="text-[10px] text-slate-500">DARF {row.darf_code} ({row.tax_rate_pct.toLocaleString('pt-BR')}%)</div>
                    </td>
                    <td className="py-2.5 text-right text-slate-700">{formatBRL(row.gross_sales_brl)}</td>
                    <td
                      className={`py-2.5 text-right font-semibold ${
                        row.realized_pnl_brl >= 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {formatBRL(row.realized_pnl_brl)}
                    </td>
                    <td className="py-2.5 text-right font-bold text-slate-900">{formatBRL(row.tax_due_brl)}</td>
                    <td className="py-2.5 text-center">
                      {row.exempt ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          ISENTO
                        </span>
                      ) : row.tax_due_brl > 0 ? (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          TRIBUTADO
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          SEM IR
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {data.darf_schedule.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <h4 className="mb-2 text-xs font-semibold text-slate-900">DARFs a pagar</h4>
              <ul className="space-y-1.5 text-xs tabular-nums">
                {data.darf_schedule.map((d) => (
                  <li key={`${d.month}-${d.darf_code}`} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <span className="text-slate-600">
                      {d.month} · código {d.darf_code}
                      {d.carried_in_brl > 0 && ` · inclui ${formatBRL(d.carried_in_brl)} de meses anteriores`}
                    </span>
                    {d.payable_brl > 0 ? (
                      <span className="font-semibold text-slate-900">
                        {formatBRL(d.payable_brl)} · vence {formatDateBR(d.due_date)}
                      </span>
                    ) : (
                      <span className="text-slate-600">
                        {formatBRL(d.tax_brl + d.carried_in_brl)} · abaixo de R$ 10, soma no próximo mês
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Exterior Lei 14.754/2023 + Tax-Loss Harvesting */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Exterior — Lei 14.754/2023 (Apuração Anual 15%)
            </h3>
            <p className="mb-3 text-xs text-slate-500">
              Ganhos realizados + dividendos internacionais apurados diretamente na DAA anual
            </p>
            <div className="space-y-2 text-xs tabular-nums">
              {data.exterior_annual.map((ext) => (
                <div key={ext.year} className="rounded-xl bg-slate-50 p-3">
                  <div className="flex items-center justify-between font-semibold text-slate-900">
                    <span>Ano {ext.year}</span>
                    <span className="text-violet-700">IR 15%: {formatBRL(ext.tax_due_brl)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-600">
                    <span>Ganho Cap.: {formatBRL(ext.realized_pnl_brl)}</span>
                    <span>Divid.: {formatBRL(ext.dividends_brl)}</span>
                    {ext.loss_offset_brl > 0 && (
                      <span className="text-emerald-700">Compensado: {formatBRL(ext.loss_offset_brl)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-2 flex items-center gap-2">
              <Scissors className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Assistente de Tax-Loss Harvesting
              </h3>
            </div>
            {data.harvest_opportunities.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma posição elegível com prejuízo não realizado relevante no momento (todas no lucro ou em Renda Fixa).
              </p>
            ) : (
              <div className="space-y-2">
                {data.harvest_opportunities.map((c) => (
                  <div key={c.asset_id} className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {c.ticker} <span className="font-normal text-slate-500">({c.regime_label})</span>
                      </span>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 tabular-nums">
                        Economia est.: {formatBRL(c.potential_tax_saving_brl)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Prejuízo latente de <strong>{formatBRL(c.unrealized_loss_brl)}</strong> · {c.note}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* IRPF Bens e Direitos Table */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-5">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-blue-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Relatório IRPF — Ficha "Bens e Direitos" em {positionDate}
              </h3>
              <p className="text-xs text-slate-500">
                Na Receita Federal, bens são declarados pelo custo histórico de aquisição em R$, não pelo valor de mercado
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase text-slate-500">
                <th className="py-3 pr-3 pl-5">Ativo</th>
                <th className="px-3 py-3">Grupo / Código RFB</th>
                <th className="px-3 py-3 text-right">Qtd</th>
                <th className="px-3 py-3 text-right">Custo Médio</th>
                <th className="px-3 py-3 text-right">Situação em {previousDate}</th>
                <th className="px-3 py-3 text-right">Situação em {positionDate}</th>
                <th className="py-3 pr-5 pl-3 text-right">Discriminação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.irpf_positions.map((p) => (
                <tr key={p.ticker} className="hover:bg-slate-50/60">
                  <td className="py-3 pr-3 pl-5">
                    <div className="font-bold text-slate-900">{p.ticker}</div>
                    <div className="text-[11px] text-slate-500">{p.name}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-medium text-slate-800">{p.rfb_group}</div>
                    <div className="text-[10px] text-slate-500">{p.rfb_code}</div>
                  </td>
                  <td className="px-3 py-3 text-right text-slate-700">{formatQty(p.quantity, p.asset_class)}</td>
                  <td className="px-3 py-3 text-right text-slate-600">{formatBRL(p.avg_cost_brl)}</td>
                  <td className="px-3 py-3 text-right text-slate-700">{formatBRL(p.previous_cost_brl)}</td>
                  <td className="px-3 py-3 text-right font-bold text-slate-900">{formatBRL(p.total_cost_brl)}</td>
                  <td className="py-3 pr-5 pl-3 text-right">
                    <button
                      onClick={() => handleCopyText(p.ticker, p.discrimination)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedTicker === p.ticker ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copiar Texto
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Disclaimer */}
      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600">
        {data.total_darf_due_year_brl > 0 ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        ) : (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        )}
        <span>{data.disclaimer}</span>
      </div>
    </div>
  );
}
