import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { DarfMonth, DarfStatus, LateCharges, TaxReportResponse, WithheldMonth } from '../types';
import { formatBRL, formatDateBR, formatDecimal, signedBRL } from '../utils/format';
import { taxMonths, type MonthState, type TaxMonth } from '../utils/taxYear';
import { Section } from './Ui';

interface TaxPayProps {
  data: TaxReportResponse;
  onChanged: () => void;
  onNotify: (msg: string) => void;
}

const DARF_LABEL: Record<DarfStatus, string> = {
  em_apuracao: 'mês em andamento',
  a_pagar: 'a pagar',
  vencido: 'vencido',
  pago: 'pago',
  pago_a_maior: 'pago a mais',
  acumulado: 'abaixo de R$ 10',
  compensado: 'coberto pelo IR retido',
};

const MONTH_LABEL: Record<MonthState, string> = {
  ...DARF_LABEL,
  em_apuracao: 'em andamento',
  acumulado: 'até R$ 10',
  compensado: 'compensado',
  futuro: '',
  sem_vendas: 'sem vendas',
  isento: 'isento',
  sem_imposto: 'sem imposto',
};

/** The words say the same as the colour. */
const MONTH_LOOK: Record<MonthState, string> = {
  vencido: 'bg-[color-mix(in_oklab,var(--map-down)_70%,var(--ground))] text-ink',
  a_pagar: 'bg-[color-mix(in_oklab,var(--chart-4)_45%,var(--ground))] text-ink',
  pago_a_maior: 'bg-[color-mix(in_oklab,var(--chart-4)_45%,var(--ground))] text-ink',
  em_apuracao: 'bg-accent-soft text-ink',
  pago: 'bg-[color-mix(in_oklab,var(--map-up)_55%,var(--ground))] text-ink',
  compensado: 'bg-[color-mix(in_oklab,var(--map-up)_55%,var(--ground))] text-ink',
  acumulado: 'bg-ground text-ink',
  isento: 'bg-ground text-ink',
  sem_imposto: 'bg-ground text-ink',
  sem_vendas: 'bg-ground text-muted',
  futuro: 'border-dashed bg-transparent text-muted',
};

const SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (ym: string) => `${ym.slice(5)}/${ym.slice(0, 4)}`;
const shortMonth = (ym: string) => SHORT[Number(ym.slice(5)) - 1];

const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const isDue = (d: DarfMonth) => d.open_brl > 0 && d.status !== 'em_apuracao';

export function TaxPay({ data, onChanged, onNotify }: TaxPayProps) {
  const [month, setMonth] = useState<string | null>(null);
  const [paying, setPaying] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      onNotify(done);
      setPaying(null);
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível salvar.');
    }
  };

  const months = taxMonths(data);
  const picked = months.find((m) => m.month === month) ?? null;
  const darfs = data.darf_schedule.filter((d) => !picked || d.month === picked.month);
  const due = darfs.filter(isDue);
  const rest = darfs.filter((d) => !isDue(d));
  const dueInYear = data.darf_schedule.filter(isDue).reduce((sum, d) => sum + d.open_brl, 0);
  const fromBefore = data.darf_open_brl - dueInYear;
  const next = data.darf_schedule.find((d) => d.status === 'a_pagar' && d.open_brl > 0);
  const current = data.current_month.startsWith(String(data.reference_year));

  return (
    <>
      <section aria-label="Situação do ano" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:p-6">
        <div>
          <p className="text-body text-muted">Falta pagar</p>
          <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{formatBRL(data.darf_open_brl)}</p>
          {data.darf_open_brl <= 0 && <p className="mt-1 text-body font-medium text-gain">Você está em dia.</p>}
          {data.darf_overdue_count > 0 && (
            <p className="mt-1 text-body font-medium text-loss tabular-nums">
              {data.darf_overdue_count === 1 ? '1 DARF vencido' : `${data.darf_overdue_count} DARFs vencidos`}: {formatBRL(data.darf_overdue_brl)}, mais multa e juros
            </p>
          )}
          {next && (
            <p className="mt-1 text-body text-ink tabular-nums">
              Próximo vencimento: {formatDateBR(next.due_date)}, {formatBRL(next.open_brl)}
            </p>
          )}
          {fromBefore > 0.01 && <p className="mt-1 text-note text-muted tabular-nums">Inclui {formatBRL(fromBefore)} de anos anteriores. Troque o ano para ver.</p>}
          <p className="mt-3 text-note text-muted tabular-nums">Pago em {data.reference_year}: {formatBRL(data.darf_paid_year_brl)}</p>
        </div>
        <div className="min-w-0">
          <ul aria-label={`Meses de ${data.reference_year}`} className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 xl:grid-cols-6">
            {months.map((m) => (
              <li key={m.month}>
                <MonthCell cell={m} picked={m.month === month} onPick={() => setMonth(m.month === month ? null : m.month)} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Section
          title={picked ? `DARFs de ${monthLabel(picked.month)}` : `DARFs de ${data.reference_year}`}
          action={
            picked && (
              <button type="button" onClick={() => setMonth(null)} className="link cursor-pointer text-body">
                Ver o ano todo
              </button>
            )
          }
        >
          {picked && picked.sales_brl > 0 && (
            <p className="mb-3 text-body text-muted tabular-nums">
              Vendas de {formatBRL(picked.sales_brl)}, com resultado de {signedBRL(picked.result_brl)}.
            </p>
          )}
          {darfs.length === 0 && (
            <p className="rounded-block bg-panel p-5 text-body text-muted">
              {picked ? 'Nenhum DARF neste mês.' : `Nenhum imposto mensal em ${data.reference_year}.`}
            </p>
          )}
          {due.length > 0 && (
            <ul className="mb-4 space-y-3">
              {due.map((d) => {
                const key = `${d.month}-${d.darf_code}`;
                return (
                  <li key={key} className="rounded-block bg-warn-soft p-4 text-body">
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                      <div>
                        <p className={`font-semibold ${d.status === 'vencido' ? 'text-loss' : 'text-warn'}`}>
                          {d.status === 'vencido' ? `Vencido em ${formatDateBR(d.due_date)}` : `Vence em ${formatDateBR(d.due_date)}`}
                        </p>
                        <p className="mt-1 text-head font-semibold text-ink tabular-nums">{formatBRL(d.late_charges?.total_brl ?? d.open_brl)}</p>
                        <p className="text-ink tabular-nums">
                          Mês {monthLabel(d.month)}, código {d.darf_code}
                        </p>
                      </div>
                      {paying !== key && (
                        <button type="button" onClick={() => setPaying(key)} className="btn btn-primary" aria-label={`Registrar pagamento de ${monthLabel(d.month)}, código ${d.darf_code}`}>
                          Registrar pagamento
                        </button>
                      )}
                    </div>
                    <DarfMath darf={d} />
                    <Payments darf={d} onDelete={(id) => run(() => api.deleteTaxPayment(id), 'Pagamento excluído.')} />
                    {paying === key && (
                      <PaymentForm darf={d} onCancel={() => setPaying(null)} onSave={(payload) => run(() => api.createTaxPayment(payload), 'Pagamento registrado.')} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {rest.length > 0 && (
            <ul>
              {rest.map((d) => (
                <li key={`${d.month}-${d.darf_code}`} className="border-t border-line py-(--row) text-body">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="font-medium text-ink tabular-nums">
                      {monthLabel(d.month)} <span className="font-normal text-muted">código {d.darf_code}, {DARF_LABEL[d.status]}</span>
                    </p>
                    <p className="font-medium text-ink tabular-nums">{formatBRL(d.payable_brl || d.tax_brl + d.carried_in_brl - d.withheld_used_brl)}</p>
                  </div>
                  <DarfMath darf={d} />
                  <Payments darf={d} onDelete={(id) => run(() => api.deleteTaxPayment(id), 'Pagamento excluído.')} />
                </li>
              ))}
            </ul>
          )}
          {darfs.length > 0 && (
            <p className="mt-3 max-w-prose text-note text-muted">
              Multa e juros são estimativas: 0,33% ao dia até 20%, mais Selic e 1% no mês do pagamento. Emita o DARF no Sicalc, da Receita Federal, que calcula o valor oficial.
            </p>
          )}
        </Section>

        <div className="space-y-(--gap)">
          {current && (
            <Section title="Vender sem imposto" panel note="Quanto ainda cabe na isenção deste mês.">
              <div className="space-y-4">
                <Room label="Ações" sold={data.acoes_month_sales_brl} limit={data.acoes_exemption_limit_brl} left={data.acoes_remaining_exempt_brl} />
                {data.crypto_custody === 'nacional' && (
                  <Room label="Cripto" sold={data.cripto_month_sales_brl} limit={data.cripto_exemption_limit_brl} left={data.cripto_remaining_exempt_brl} />
                )}
              </div>
              <p className="mt-3 text-note text-muted">FIIs, ETFs, BDRs e day trade não têm essa isenção.</p>
            </Section>
          )}
          <Withheld data={data} run={run} />
        </div>
      </div>
    </>
  );
}

function MonthCell({ cell, picked, onPick }: { cell: TaxMonth; picked: boolean; onPick: () => void }) {
  const text = MONTH_LABEL[cell.state];
  const box = `flex h-full flex-col items-start min-h-16 w-full rounded-box border px-2.5 py-1.5 text-left text-note ${MONTH_LOOK[cell.state]}`;
  if (cell.state === 'futuro' || cell.state === 'sem_vendas')
    return (
      <div className={`${box} border-line`}>
        <span className="block font-semibold">{shortMonth(cell.month)}</span>
        {text}
      </div>
    );
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onPick}
      className={`${box} cursor-pointer transition-[border-color,transform] hover:-translate-y-0.5 hover:border-ink ${picked ? 'border-ink ring-1 ring-ink' : 'border-line-strong'}`}
    >
      <span className="block font-semibold">{shortMonth(cell.month)}</span>
      {cell.amount_brl > 0 && <span className="block max-w-full truncate font-medium tabular-nums">{formatBRL(cell.amount_brl)}</span>}
      <span className="block">{text}</span>
    </button>
  );
}

function DarfMath({ darf: d }: { darf: DarfMonth }) {
  const parts = [
    d.withheld_used_brl > 0 && `menos ${formatBRL(d.withheld_used_brl)} de IR retido`,
    d.carried_in_brl > 0 && `mais ${formatBRL(d.carried_in_brl)} de meses anteriores`,
    d.late_charges && `mais ${formatBRL(d.late_charges.fine_brl)} de multa e ${formatBRL(d.late_charges.interest_brl)} de juros, pagando hoje`,
  ].filter(Boolean);
  return (
    <>
      {parts.length > 0 && (
        <p className="mt-1 text-note text-muted tabular-nums">
          Imposto de {formatBRL(d.late_charges && d.paid_brl > 0 ? d.open_brl : d.tax_brl)}, {parts.join(', ')}.
        </p>
      )}
      {d.status === 'acumulado' && <p className="mt-1 text-note text-muted">Menos de R$ 10 não se paga: soma no próximo mês com imposto.</p>}
      {d.status === 'pago_a_maior' && (
        <p className="mt-1 text-note text-warn tabular-nums">Você pagou {formatBRL(d.paid_brl)}, mais do que o imposto apurado. Confira se algum lançamento mudou.</p>
      )}
      {d.paid_brl > 0 && d.open_brl > 0 && <p className="mt-1 text-note text-warn tabular-nums">Já pago: {formatBRL(d.paid_brl)}. Do imposto, faltam {formatBRL(d.open_brl)}.</p>}
    </>
  );
}

function Payments({ darf, onDelete }: { darf: DarfMonth; onDelete: (id: number) => void }) {
  return darf.payments.map((p) => (
    <div key={p.id} className="flex items-center gap-2 text-note text-muted tabular-nums">
      <span>
        Pago em {formatDateBR(p.paid_on)}: {formatBRL(p.principal_brl)}
        {p.fine_brl + p.interest_brl > 0 && `, mais ${formatBRL(p.fine_brl + p.interest_brl)} de multa e juros`}
      </span>
      <button
        type="button"
        aria-label={`Excluir pagamento de ${formatDateBR(p.paid_on)}`}
        onClick={() => window.confirm('Excluir este pagamento?') && onDelete(p.id)}
        className="btn btn-quiet text-muted"
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  ));
}

/** Room left in the monthly exemption. */
function Room({ label, sold, limit, left }: { label: string; sold: number; limit: number; left: number }) {
  const used = limit > 0 ? Math.min(100, (sold / limit) * 100) : 0;
  return (
    <div className="text-body">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-ink">{label}</span>
        <strong className={`text-lead font-semibold tabular-nums ${left > 0 ? 'text-ink' : 'text-loss'}`}>{left > 0 ? formatBRL(left) : 'limite passado'}</strong>
      </p>
      <div aria-hidden="true" className="my-1.5 h-2 bg-line">
        <div className={`grow h-full ${used >= 85 ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${used}%` }} />
      </div>
      <p className="text-note text-muted tabular-nums">
        Vendido: {formatBRL(sold)} de {formatBRL(limit)} ({formatDecimal(limit > 0 ? (sold / limit) * 100 : 0, 0)}%)
      </p>
    </div>
  );
}

function PaymentForm({
  darf,
  onSave,
  onCancel,
}: {
  darf: DarfMonth;
  onSave: (payload: Parameters<typeof api.createTaxPayment>[0]) => Promise<void>;
  onCancel: () => void;
}) {
  const [paidOn, setPaidOn] = useState(localToday());
  const [principal, setPrincipal] = useState(darf.open_brl.toFixed(2));
  const [fine, setFine] = useState('0');
  const [interest, setInterest] = useState('0');
  const [saving, setSaving] = useState(false);

  // Suggest the charges for the chosen date; the user can overwrite them with the values of the receipt
  useEffect(() => {
    const amount = Number(principal);
    if (!paidOn || !(amount > 0)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .getLateCharges(darf.month, paidOn, amount)
        .then((res: LateCharges) => {
          if (cancelled) return;
          setFine(res.fine_brl.toFixed(2));
          setInterest(res.interest_brl.toFixed(2));
        })
        .catch(() => undefined); // only a suggestion: the fields stay editable
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [darf.month, paidOn, principal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave({
      month: darf.month,
      darf_code: darf.darf_code,
      paid_on: paidOn,
      principal_brl: Number(principal),
      fine_brl: Number(fine) || 0,
      interest_brl: Number(interest) || 0,
    });
    setSaving(false);
  };

  return (
    <form onSubmit={handleSubmit} className="mt-3 border-t border-line-strong pt-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label>
          <span className="field-label">Data</span>
          <input autoFocus type="date" required max={localToday()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className="field" />
        </label>
        {(
          [
            ['Imposto (R$)', principal, setPrincipal, 0.01],
            ['Multa (R$)', fine, setFine, 0],
            ['Juros (R$)', interest, setInterest, 0],
          ] as const
        ).map(([label, value, setter, min]) => (
          <label key={label}>
            <span className="field-label">{label}</span>
            <input type="number" required step="0.01" min={min} value={value} onChange={(e) => setter(e.target.value)} className="field tabular-nums" />
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn">
          Cancelar
        </button>
        <button type="submit" disabled={saving} className="btn btn-primary">
          {saving ? 'Salvando...' : 'Salvar pagamento'}
        </button>
      </div>
    </form>
  );
}

function Withheld({ data, run }: { data: TaxReportResponse; run: (action: () => Promise<unknown>, done: string) => Promise<void> }) {
  const estimated = (m: WithheldMonth) => m.estimated_common_brl + m.estimated_day_trade_brl;
  const main = data.withheld_months.filter((m) => m.informed || estimated(m) > 0);
  const others = data.withheld_months.filter((m) => !main.includes(m));
  const row = (m: WithheldMonth) => (
    <WithheldRow
      key={`${m.month}-${m.common_brl}-${m.day_trade_brl}-${m.informed}`}
      month={m}
      onSave={(common, dayTrade) => run(() => api.saveTaxWithholding(m.month, common, dayTrade), 'IR retido salvo.')}
      onClear={() => run(() => api.deleteTaxWithholding(m.month), 'IR retido removido.')}
    />
  );
  return (
    <Section title="IR retido pela corretora" panel note="Está na nota de corretagem e abate o DARF. Só vale depois de salvo.">
      {data.withheld_months.length === 0 && <p className="text-body text-muted">Nenhuma venda na B3 em {data.reference_year}.</p>}
      <div className="space-y-4">{main.map(row)}</div>
      {others.length > 0 && (
        <details className={main.length > 0 ? 'mt-4' : ''}>
          <summary className="link cursor-pointer text-body">
            {others.length} {others.length === 1 ? 'mês' : 'meses'} sem retenção esperada
          </summary>
          <p className="my-2 text-note text-muted">A estimativa deu até R$ 1,00 no mês, valor que normalmente não é retido.</p>
          <div className="space-y-4">{others.map(row)}</div>
        </details>
      )}
      {data.withheld_left_year_brl > 0 && (
        <p className="mt-3 text-note text-muted tabular-nums">
          Sobram {formatBRL(data.withheld_left_year_brl)}: abatem o imposto dos próximos meses do ano e, no fim, vão para a declaração.
        </p>
      )}
    </Section>
  );
}

function WithheldRow({
  month,
  onSave,
  onClear,
}: {
  month: WithheldMonth;
  onSave: (common: number, dayTrade: number) => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const [common, setCommon] = useState(month.informed ? month.common_brl.toFixed(2) : '');
  const [dayTrade, setDayTrade] = useState(month.informed ? month.day_trade_brl.toFixed(2) : '');
  const estimate = month.estimated_common_brl + month.estimated_day_trade_brl;
  return (
    <form
      aria-label={`IR retido em ${monthLabel(month.month)}`}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(Number(common) || 0, Number(dayTrade) || 0);
      }}
      className="border-t border-line pt-2"
    >
      <p className="mb-1 flex items-baseline justify-between gap-2 text-body">
        <strong className="font-semibold text-ink tabular-nums">{monthLabel(month.month)}</strong>
        <span className="text-note text-muted tabular-nums">
          {month.informed ? `usado ${formatBRL(month.used_brl)}, saldo ${formatBRL(month.balance_brl)}` : estimate > 0 ? `estimativa: ${formatBRL(estimate)}` : ''}
        </span>
      </p>
      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        {(
          [
            ['Comum (R$)', common, setCommon, month.estimated_common_brl],
            ['Day trade (R$)', dayTrade, setDayTrade, month.estimated_day_trade_brl],
          ] as const
        ).map(([label, value, setter, hint]) => (
          <label key={label}>
            <span className="field-label">{label}</span>
            <input type="number" step="0.01" min={0} value={value} placeholder={hint.toFixed(2)} onChange={(e) => setter(e.target.value)} className="field tabular-nums" />
          </label>
        ))}
        <button type="submit" className="btn">
          Salvar
        </button>
      </div>
      {month.informed ? (
        <button type="button" onClick={() => void onClear()} className="link mt-1 cursor-pointer text-note">
          Remover
        </button>
      ) : (
        estimate > 0 && (
          <button
            type="button"
            onClick={() => {
              setCommon(month.estimated_common_brl.toFixed(2));
              setDayTrade(month.estimated_day_trade_brl.toFixed(2));
            }}
            className="link mt-1 cursor-pointer text-note"
          >
            Usar a estimativa
          </button>
        )
      )}
    </form>
  );
}
