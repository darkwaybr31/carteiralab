import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Pencil } from 'lucide-react';
import { api } from '../api/client';
import type { BrokerGroup, BrokerReport } from '../types';
import { formatBRL, formatPct, formatQty } from '../utils/format';
import { TickerLink } from './TickerLink';

interface BrokersPageProps {
  portfolioVersion: number;
  /** Something was saved: the rest of the app must reload the transactions. */
  onChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Não foi possível salvar.');

export function BrokersPage({ portfolioVersion, onChanged, onNotify }: BrokersPageProps) {
  const [report, setReport] = useState<BrokerReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getBrokers().then(
      (res) => !cancelled && setReport(res),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const run = useCallback(
    async (action: () => Promise<{ updated: number }>, done: (count: number) => string) => {
      try {
        const res = await action();
        await onChanged();
        onNotify(done(res.updated));
        return true;
      } catch (err) {
        onNotify(errorMessage(err));
        return false;
      }
    },
    [onChanged, onNotify]
  );

  if (!report) {
    return (
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-xs text-slate-500 shadow-xs">
        {failed ? 'Não foi possível carregar.' : 'Carregando...'}
      </section>
    );
  }

  return (
    <>
      <datalist id="broker-names">
        {report.names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      {report.missing.length > 0 && (
        <MissingBrokers
          report={report}
          onFill={(broker, ids) =>
            run(
              () => api.fillBrokers(broker, ids),
              (n) => `${n} ${n === 1 ? 'lançamento preenchido' : 'lançamentos preenchidos'} com ${broker}.`
            )
          }
        />
      )}

      {report.brokers.length === 0 && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-xs text-slate-500 shadow-xs">Nenhuma posição em aberto.</section>
      )}
      {report.brokers.map((group) => (
        <BrokerCard
          key={group.broker ?? ''}
          group={group}
          onRename={(next) =>
            run(
              () => api.renameBroker(group.broker ?? '', next),
              () => `${group.broker} agora é ${next}.`
            )
          }
        />
      ))}
      <p className="text-[11px] text-slate-500">
        A corretora não muda preço médio, imposto nem rentabilidade. Se você transferiu a custódia de um ativo, informe nos lançamentos a corretora onde
        ele está hoje.
      </p>
    </>
  );
}

function MissingBrokers({ report, onFill }: { report: BrokerReport; onFill: (broker: string, assetIds: number[]) => Promise<boolean> }) {
  const [broker, setBroker] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const all = report.missing.length > 0 && report.missing.every((m) => selected.has(m.asset_id));

  const toggle = (id: number) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    if (await onFill(broker.trim(), [...selected])) setSelected(new Set());
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <h2 className="text-base font-semibold text-slate-900">Preencher lançamentos sem corretora</h2>
      <p className="mt-0.5 text-xs text-slate-500">Marque os ativos que estão na mesma corretora e preencha todos de uma vez.</p>
      <label className="mt-4 flex w-fit items-center gap-2 text-xs font-semibold text-slate-700">
        <input
          type="checkbox"
          checked={all}
          onChange={() => setSelected(all ? new Set() : new Set(report.missing.map((m) => m.asset_id)))}
        />
        Marcar todos
      </label>
      <ul className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {report.missing.map((m) => (
          <li key={m.asset_id}>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={selected.has(m.asset_id)} onChange={() => toggle(m.asset_id)} />
              <span className="font-semibold text-slate-900">{m.ticker}</span>
              <span className="text-slate-500">
                {m.transactions} {m.transactions === 1 ? 'lançamento' : 'lançamentos'}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="broker-fill" className="block text-xs font-semibold text-slate-700">
            Corretora
          </label>
          <input
            id="broker-fill"
            type="text"
            list="broker-names"
            maxLength={60}
            value={broker}
            onChange={(e) => setBroker(e.target.value)}
            placeholder="Ex: XP, Inter, BTG"
            className="mt-1 w-60 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={saving || !broker.trim() || selected.size === 0}
          className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Salvando...' : `Preencher ${selected.size} ${selected.size === 1 ? 'ativo' : 'ativos'}`}
        </button>
      </div>
    </form>
  );
}

function BrokerCard({ group, onRename }: { group: BrokerGroup; onRename: (next: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const negative = group.positions.some((p) => p.quantity < 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = draft?.trim();
    if (!next) return;
    if (next === group.broker || (await onRename(next))) setDraft(null);
  };

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        {draft === null ? (
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            {group.broker ?? 'Corretora não informada'}
            {group.broker && (
              <button
                type="button"
                onClick={() => setDraft(group.broker)}
                aria-label={`Renomear ${group.broker}`}
                title="Renomear"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </h2>
        ) : (
          <form onSubmit={save} className="flex flex-wrap items-center gap-2 text-xs">
            <input
              aria-label="Novo nome da corretora"
              autoFocus
              list="broker-names"
              maxLength={60}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-60 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            />
            <button type="submit" disabled={!draft.trim()} className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white disabled:opacity-50 cursor-pointer">
              Salvar
            </button>
            <button type="button" onClick={() => setDraft(null)} className="rounded-lg px-2 py-1.5 font-semibold text-slate-600 cursor-pointer">
              Cancelar
            </button>
            <span className="text-slate-500">Com o nome de outra corretora, as duas são unidas.</span>
          </form>
        )}
        <p className="text-xs text-slate-500 tabular-nums">
          <strong className="text-sm text-slate-900">{formatBRL(group.value_brl)}</strong> · {formatPct(group.weight_pct)} da carteira
        </p>
      </div>
      {negative && (
        <p className="flex items-start gap-2 border-b border-slate-100 px-5 py-3 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Há mais vendas do que compras aqui. Confira a corretora desses lançamentos.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 pr-3 pl-5">Ativo</th>
              <th className="px-3 py-2.5 text-right">Quantidade</th>
              <th className="py-2.5 pr-5 pl-3 text-right">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {group.positions.map((p) => (
              <tr key={p.asset_id}>
                <td className="py-2.5 pr-3 pl-5">
                  <TickerLink ticker={p.ticker} />
                </td>
                <td className={`px-3 py-2.5 text-right tabular-nums ${p.quantity < 0 ? 'font-semibold text-amber-700' : 'text-slate-700'}`}>
                  {p.asset_class === 'renda_fixa' ? '—' : formatQty(p.quantity, p.asset_class)}
                </td>
                <td className="py-2.5 pr-5 pl-3 text-right text-slate-900 tabular-nums">{formatBRL(p.value_brl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
