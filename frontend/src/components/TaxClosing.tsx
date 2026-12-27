import { useEffect, useState } from 'react';
import { CalendarCheck, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { DarfMonth, DarfStatus, LateCharges, TaxReportResponse, WithheldMonth } from '../types';
import { formatBRL, formatDateBR } from '../utils/format';

interface TaxClosingProps {
  data: TaxReportResponse;
  onChanged: () => void;
  onNotify?: (msg: string) => void;
}

const STATUS: Record<DarfStatus, { label: string; style: string }> = {
  em_apuracao: { label: 'Mês em andamento', style: 'bg-slate-100 text-slate-600' },
  a_pagar: { label: 'A pagar', style: 'bg-blue-50 text-blue-700' },
  vencido: { label: 'Vencido', style: 'bg-rose-50 text-rose-700' },
  pago: { label: 'Pago', style: 'bg-emerald-50 text-emerald-700' },
  pago_a_maior: { label: 'Pago a mais', style: 'bg-amber-50 text-amber-700' },
  acumulado: { label: 'Abaixo de R$ 10', style: 'bg-slate-100 text-slate-600' },
  compensado: { label: 'Coberto pelo IR retido', style: 'bg-emerald-50 text-emerald-700' },
};

const monthLabel = (ym: string) => `${ym.slice(5)}/${ym.slice(0, 4)}`;

const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export function TaxClosing({ data, onChanged, onNotify }: TaxClosingProps) {
  const [paying, setPaying] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      onNotify?.(done);
      setPaying(null);
      onChanged();
    } catch (err) {
      onNotify?.(errorMessage(err, 'Não foi possível salvar.'));
    }
  };

  return (
    <section
      aria-label="Fechamento mensal"
      className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <CalendarCheck className="mt-0.5 h-4 w-4 text-blue-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Fechamento mensal — {data.reference_year}</h3>
            <p className="text-xs text-slate-500">
              Informe o IR retido pela corretora, pague o DARF e registre o pagamento
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs tabular-nums">
          <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700">
            Pago no ano: <strong>{formatBRL(data.darf_paid_year_brl)}</strong>
          </span>
          <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-blue-700">
            Em aberto: <strong>{formatBRL(data.darf_open_brl)}</strong>
          </span>
          {data.darf_overdue_count > 0 && (
            <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700">
              Vencido ({data.darf_overdue_count}): <strong>{formatBRL(data.darf_overdue_brl)}</strong>
            </span>
          )}
        </div>
      </div>
      {data.darf_open_brl > data.darf_schedule.reduce((sum, d) => sum + (d.status === 'em_apuracao' ? 0 : d.open_brl), 0) + 0.01 && (
        <p className="mt-2 text-xs text-slate-500">O valor em aberto inclui DARFs de anos anteriores.</p>
      )}

      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <h4 className="mb-2 text-xs font-semibold text-slate-900">DARFs</h4>
          {data.darf_schedule.length === 0 && (
            <p className="text-xs text-slate-500">Nenhum imposto mensal em {data.reference_year}.</p>
          )}
          <ul className="space-y-2">
            {data.darf_schedule.map((darf) => {
              const key = `${darf.month}-${darf.darf_code}`;
              return (
                <li key={key} className="rounded-xl bg-slate-50 p-3 text-xs tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <strong className="text-slate-900">{monthLabel(darf.month)}</strong>
                      <span className="text-slate-500">código {darf.darf_code}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS[darf.status].style}`}>
                        {STATUS[darf.status].label}
                      </span>
                    </span>
                    <strong className="text-slate-900">
                      {formatBRL(darf.payable_brl || darf.tax_brl + darf.carried_in_brl - darf.withheld_used_brl)}
                    </strong>
                  </div>
                  <p className="mt-1 text-slate-500">
                    Imposto {formatBRL(darf.tax_brl)}
                    {darf.withheld_used_brl > 0 && ` − IR retido ${formatBRL(darf.withheld_used_brl)}`}
                    {darf.carried_in_brl > 0 && ` + meses anteriores ${formatBRL(darf.carried_in_brl)}`}
                    {darf.payable_brl > 0 && ` · vence em ${formatDateBR(darf.due_date)}`}
                    {darf.status === 'acumulado' && ' · soma no próximo mês com imposto'}
                  </p>
                  {darf.late_charges && (
                    <p className="mt-1 text-rose-700">
                      Pagando hoje: {formatBRL(darf.late_charges.total_brl)}, com multa de{' '}
                      {formatBRL(darf.late_charges.fine_brl)} e juros de {formatBRL(darf.late_charges.interest_brl)}{' '}
                      (estimativa)
                    </p>
                  )}
                  {darf.paid_brl > 0 && darf.open_brl > 0 && (
                    <p className="mt-1 text-amber-700">Falta pagar {formatBRL(darf.open_brl)}</p>
                  )}
                  {darf.status === 'pago_a_maior' && (
                    <p className="mt-1 text-amber-700">
                      Você pagou {formatBRL(darf.paid_brl)}, mais do que o imposto apurado. Confira se algum lançamento mudou.
                    </p>
                  )}
                  {darf.payments.map((p) => (
                    <div key={p.id} className="mt-1.5 flex items-center justify-between gap-2 text-slate-600">
                      <span>
                        Pago em {formatDateBR(p.paid_on)}: {formatBRL(p.principal_brl)}
                        {p.fine_brl + p.interest_brl > 0 && ` + ${formatBRL(p.fine_brl + p.interest_brl)} de multa e juros`}
                      </span>
                      <button
                        type="button"
                        aria-label={`Excluir pagamento de ${monthLabel(p.month)}`}
                        onClick={() => {
                          if (window.confirm('Excluir este pagamento?')) {
                            run(() => api.deleteTaxPayment(p.id), 'Pagamento excluído.');
                          }
                        }}
                        className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {darf.open_brl > 0 && darf.status !== 'em_apuracao' && paying !== key && (
                    <button
                      type="button"
                      onClick={() => setPaying(key)}
                      className="mt-2 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      Registrar pagamento
                    </button>
                  )}
                  {paying === key && (
                    <PaymentForm
                      darf={darf}
                      onCancel={() => setPaying(null)}
                      onSave={(payload) => run(() => api.createTaxPayment(payload), 'Pagamento registrado.')}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="lg:col-span-5">
          <h4 className="text-xs font-semibold text-slate-900">IR retido pela corretora</h4>
          <p className="mb-2 mt-0.5 text-[11px] text-slate-500">
            Está na nota de corretagem (0,005% das vendas; 1% do lucro em day trade). Só é descontado depois de salvo.
          </p>
          {data.withheld_months.length === 0 && (
            <p className="text-xs text-slate-500">Nenhuma venda na B3 em {data.reference_year}.</p>
          )}
          <div className="space-y-2">
            {data.withheld_months.map((m) => (
              <WithheldRow
                key={`${m.month}-${m.common_brl}-${m.day_trade_brl}-${m.informed}`}
                month={m}
                onSave={(common, dayTrade) =>
                  run(() => api.saveTaxWithholding(m.month, common, dayTrade), 'IR retido salvo.')
                }
                onClear={() => run(() => api.deleteTaxWithholding(m.month), 'IR retido removido.')}
              />
            ))}
          </div>
          {data.withheld_left_year_brl > 0 && (
            <p className="mt-2 text-xs text-slate-600">
              Sobra de {formatBRL(data.withheld_left_year_brl)} em {data.reference_year}: abate o imposto dos próximos meses
              do ano e, no fim, vai para a declaração anual.
            </p>
          )}
        </div>
      </div>

      <p className="mt-4 text-[11px] text-slate-500">
        Multa e juros são estimativas (0,33% ao dia até 20%, Selic e 1% no mês do pagamento). Emita o DARF no Sicalc, da
        Receita Federal, que calcula o valor oficial.
      </p>
    </section>
  );
}

const fieldClass = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs tabular-nums';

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

  const id = `darf-${darf.month}-${darf.darf_code}`;
  return (
    <form onSubmit={handleSubmit} className="mt-3 border-t border-slate-200 pt-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label htmlFor={`${id}-date`} className="text-slate-600">
          Data
          <input
            id={`${id}-date`}
            type="date"
            required
            max={localToday()}
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
            className={fieldClass}
          />
        </label>
        {(
          [
            ['Imposto (R$)', principal, setPrincipal, 0.01],
            ['Multa (R$)', fine, setFine, 0],
            ['Juros (R$)', interest, setInterest, 0],
          ] as const
        ).map(([label, value, setter, min]) => (
          <label key={label} htmlFor={`${id}-${label}`} className="text-slate-600">
            {label}
            <input
              id={`${id}-${label}`}
              type="number"
              required
              step="0.01"
              min={min}
              value={value}
              onChange={(e) => setter(e.target.value)}
              className={fieldClass}
            />
          </label>
        ))}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Salvando...' : 'Salvar pagamento'}
        </button>
      </div>
    </form>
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
  const id = `irrf-${month.month}`;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(Number(common) || 0, Number(dayTrade) || 0);
      }}
      className="rounded-xl bg-slate-50 p-3 text-xs"
    >
      <div className="flex flex-wrap items-end gap-2">
        <strong className="w-16 pb-2 text-slate-900 tabular-nums">{monthLabel(month.month)}</strong>
        <label htmlFor={`${id}-comum`} className="min-w-20 flex-1 text-slate-600">
          Comum (R$)
          <input
            id={`${id}-comum`}
            type="number"
            step="0.01"
            min={0}
            value={common}
            placeholder={month.estimated_common_brl.toFixed(2)}
            onChange={(e) => setCommon(e.target.value)}
            className={fieldClass}
          />
        </label>
        <label htmlFor={`${id}-dt`} className="min-w-20 flex-1 text-slate-600">
          Day trade (R$)
          <input
            id={`${id}-dt`}
            type="number"
            step="0.01"
            min={0}
            value={dayTrade}
            placeholder={month.estimated_day_trade_brl.toFixed(2)}
            onChange={(e) => setDayTrade(e.target.value)}
            className={fieldClass}
          />
        </label>
        <button
          type="submit"
          className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
        >
          Salvar
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
        {month.informed ? (
          <>
            <span>
              Usado neste mês: {formatBRL(month.used_brl)} · saldo: {formatBRL(month.balance_brl)}
            </span>
            <button type="button" onClick={onClear} className="font-semibold text-slate-600 underline cursor-pointer">
              Remover
            </button>
          </>
        ) : estimate > 0 ? (
          <>
            <span>Não informado. Estimativa: {formatBRL(estimate)}</span>
            <button
              type="button"
              onClick={() => {
                setCommon(month.estimated_common_brl.toFixed(2));
                setDayTrade(month.estimated_day_trade_brl.toFixed(2));
              }}
              className="font-semibold text-slate-600 underline cursor-pointer"
            >
              Usar estimativa
            </button>
          </>
        ) : (
          <span>Retenção estimada até R$ 1,00 no mês: normalmente dispensada.</span>
        )}
      </div>
    </form>
  );
}
