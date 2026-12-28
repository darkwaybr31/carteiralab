import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { BrokerGroup, BrokerReport } from '../types';
import { formatBRL, formatPct, formatQty } from '../utils/format';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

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
      <p className="text-body text-muted">{failed ? 'Não foi possível carregar.' : 'Carregando...'}</p>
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

      {report.brokers.length === 0 ? (
        <p className="text-body text-muted">Nenhuma posição em aberto.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col">Ativo</th>
                <th scope="col" className="num">Quantidade</th>
                <th scope="col" className="num">Valor</th>
                <th scope="col" className="num max-sm:hidden">Peso na carteira</th>
              </tr>
            </thead>
            {report.brokers.map((group) => (
              <BrokerRows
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
          </table>
        </div>
      )}
      <p className="max-w-prose text-note text-muted">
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
    <Section title="Lançamentos sem corretora" note="Marque os ativos que estão na mesma corretora e preencha todos de uma vez." className="border-b border-line pb-6">
      <form onSubmit={submit} className="text-body text-ink">
        <label className="flex w-fit items-center gap-2 py-1">
          <input
            type="checkbox"
            checked={all}
            onChange={() => setSelected(all ? new Set() : new Set(report.missing.map((m) => m.asset_id)))}
          />
          Marcar todos
        </label>
        <ul className="grid grid-cols-1 gap-x-6 border-t border-line pt-1 sm:grid-cols-2 lg:grid-cols-3">
          {report.missing.map((m) => (
            <li key={m.asset_id}>
              <label className="flex items-center gap-2 py-1">
                <input type="checkbox" checked={selected.has(m.asset_id)} onChange={() => toggle(m.asset_id)} />
                <span className="font-medium">{m.ticker}</span>
                <span className="text-muted">
                  {m.transactions} {m.transactions === 1 ? 'lançamento' : 'lançamentos'}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="w-60">
            <label htmlFor="broker-fill" className="field-label">
              Corretora
            </label>
            <input
              id="broker-fill"
              type="text"
              list="broker-names"
              maxLength={60}
              value={broker}
              onChange={(e) => setBroker(e.target.value)}
              placeholder="XP, Inter, BTG"
              className="field"
            />
          </div>
          <button type="submit" disabled={saving || !broker.trim() || selected.size === 0} className="btn btn-primary">
            {saving ? 'Salvando...' : `Preencher ${selected.size} ${selected.size === 1 ? 'ativo' : 'ativos'}`}
          </button>
        </div>
      </form>
    </Section>
  );
}

function BrokerRows({ group, onRename }: { group: BrokerGroup; onRename: (next: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const negative = group.positions.some((p) => p.quantity < 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = draft?.trim();
    if (!next) return;
    if (next === group.broker || (await onRename(next))) setDraft(null);
  };

  return (
    <tbody>
      <tr className="group">
        <th scope="rowgroup" colSpan={2}>
          {draft === null ? (
            <>
              {group.broker ?? 'Corretora não informada'}
              {group.broker && (
                <button type="button" onClick={() => setDraft(group.broker)} aria-label={`Renomear ${group.broker}`} className="btn btn-quiet link -my-1.5 ml-1 font-normal">
                  Renomear
                </button>
              )}
            </>
          ) : (
            <form onSubmit={save} className="flex flex-wrap items-center gap-2 font-normal">
              <input
                aria-label="Novo nome da corretora"
                autoFocus
                list="broker-names"
                maxLength={60}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="field w-60!"
              />
              <button type="submit" disabled={!draft.trim()} className="btn btn-primary">
                Salvar
              </button>
              <button type="button" onClick={() => setDraft(null)} className="btn">
                Cancelar
              </button>
              <span className="text-note text-muted">Com o nome de outra corretora, as duas são unidas.</span>
            </form>
          )}
          {negative && <p className="font-normal text-warn">Há mais vendas do que compras aqui. Confira a corretora desses lançamentos.</p>}
        </th>
        <td className="num">{formatBRL(group.value_brl)}</td>
        <td className="num max-sm:hidden">{formatPct(group.weight_pct)}</td>
      </tr>
      {group.positions.map((p) => (
        <tr key={p.asset_id}>
          <td>
            <TickerLink ticker={p.ticker} className="font-semibold text-ink" />
          </td>
          <td className={`num ${p.quantity < 0 ? 'font-semibold text-warn' : ''}`}>
            {p.asset_class === 'renda_fixa' ? '' : formatQty(p.quantity, p.asset_class)}
          </td>
          <td className="num">{formatBRL(p.value_brl)}</td>
          <td className="max-sm:hidden" />
        </tr>
      ))}
    </tbody>
  );
}
