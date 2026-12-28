import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import type { Goal, GoalPayload, Goals, HoldingPosition } from '../types';
import { parseAmount } from '../utils/fixedIncome';
import { formatBRL, formatDateBR, formatDecimal } from '../utils/format';
import { GOAL_STATUS, GoalProgress } from './GoalProgress';
import { TickerLink } from './TickerLink';

interface GoalsPageProps {
  holdings: HoldingPosition[];
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

const monthYear = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function GoalsPage({ holdings, portfolioVersion, onNotify }: GoalsPageProps) {
  const [data, setData] = useState<Goals | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getGoals().then(
      (res) => !cancelled && setData(res),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const closeForm = useCallback(() => setEditing(null), []);

  const remove = async (goal: Goal) => {
    if (!window.confirm(`Excluir a meta ${goal.name}? Os ativos continuam na carteira.`)) return;
    try {
      await api.deleteGoal(goal.id);
      setData(await api.getGoals());
      onNotify(`Meta ${goal.name} excluída.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível excluir a meta.');
    }
  };

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Suas metas</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {data && data.goals.length > 0 ? (
              <>
                Para chegar no prazo em todas:{' '}
                <strong className="text-slate-900 tabular-nums">{formatBRL(data.monthly_needed_brl)}</strong> por mês
              </>
            ) : (
              'Defina um valor e um prazo, e vincule os ativos que são dessa meta.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing('new')}
          disabled={!data}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova meta
        </button>
      </section>

      {!data && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-xs text-slate-500 shadow-xs">
          {failed ? 'Não foi possível carregar.' : 'Carregando...'}
        </section>
      )}

      {data?.goals.map((goal) => (
        <section key={goal.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                {goal.name}
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${GOAL_STATUS[goal.status].style}`}>{GOAL_STATUS[goal.status].label}</span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Até {formatDateBR(goal.target_date)}
                {goal.months_left > 0 && ` · ${goal.months_left} ${goal.months_left === 1 ? 'mês' : 'meses'}`}
              </p>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setEditing(goal)}
                aria-label={`Editar a meta ${goal.name}`}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => remove(goal)}
                aria-label={`Excluir a meta ${goal.name}`}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="text-slate-500 tabular-nums">
              <strong className="text-lg text-slate-900">{formatBRL(goal.saved_brl)}</strong> de {formatBRL(goal.target_brl)}
            </span>
            <span className="font-semibold text-slate-900 tabular-nums">{formatDecimal(goal.progress_pct, 1)}%</span>
          </div>
          <div className="mt-2">
            <GoalProgress goal={goal} />
          </div>

          {goal.status !== 'alcancada' && (
            <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">{goal.months_left > 0 ? 'Aporte mensal necessário' : 'Falta juntar'}</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">{formatBRL(goal.monthly_needed_brl)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Seu ritmo (até 6 meses)</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">{formatBRL(goal.monthly_pace_brl)} por mês</dd>
              </div>
              <div>
                <dt className="text-slate-500">Nesse ritmo, chega em</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">{goal.expected_on ? monthYear(goal.expected_on) : 'Não chega'}</dd>
              </div>
            </dl>
          )}

          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
            {goal.assets.length === 0 && goal.outside_brl === 0 && 'Nenhum ativo vinculado: edite a meta para escolher.'}
            {goal.assets.map((a) => (
              <span key={a.asset_id}>
                <TickerLink ticker={a.ticker} className="font-semibold text-slate-700" /> {formatBRL(a.value_brl)}
              </span>
            ))}
            {goal.outside_brl > 0 && <span>Fora do app: {formatBRL(goal.outside_brl)}</span>}
          </p>
        </section>
      ))}

      {data && data.goals.length > 0 && (
        <p className="text-[11px] text-slate-500">
          Tudo em dinheiro de hoje: corrija o aporte mensal pela inflação. O ritmo é o dinheiro novo aplicado nos ativos da meta, já descontados vendas e
          proventos. O rendimento é uma suposição sua, não uma garantia, e o valor dos títulos é bruto de imposto.
        </p>
      )}

      {editing && data && (
        <GoalForm
          goal={editing === 'new' ? null : editing}
          goals={data.goals}
          holdings={holdings}
          onClose={closeForm}
          onSaved={(res, name) => {
            setData(res);
            setEditing(null);
            onNotify(`Meta ${name} salva.`);
          }}
        />
      )}
    </>
  );
}

const INPUT = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none';
const LABEL = 'block text-xs font-semibold text-slate-700';
const asText = (value: number) => String(value).replace('.', ',');

interface GoalFormProps {
  goal: Goal | null;
  goals: Goal[];
  holdings: HoldingPosition[];
  onClose: () => void;
  onSaved: (goals: Goals, name: string) => void;
}

function GoalForm({ goal, goals, holdings, onClose, onSaved }: GoalFormProps) {
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal ? asText(goal.target_brl) : '');
  const [targetDate, setTargetDate] = useState(goal?.target_date ?? '');
  const [rate, setRate] = useState(goal ? asText(goal.real_return_pct) : '4');
  const [outside, setOutside] = useState(goal ? asText(goal.outside_brl) : '0');
  const [assets, setAssets] = useState<Set<number>>(new Set(goal?.assets.map((a) => a.asset_id)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ownerOf = (id: number) => goals.find((g) => g.id !== goal?.id && g.assets.some((a) => a.asset_id === id));
  const choices = holdings.filter((h) => !h.is_closed || assets.has(h.asset_id));

  const toggle = (id: number) =>
    setAssets((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: GoalPayload = {
      name: name.trim(),
      target_brl: parseAmount(target),
      target_date: targetDate,
      real_return_pct: rate.trim() ? Number(rate.replace(',', '.')) : 0,
      outside_brl: outside.trim() ? parseAmount(outside) : 0,
      asset_ids: [...assets],
    };
    if (!(payload.target_brl > 0) || !(payload.outside_brl >= 0) || !(payload.real_return_pct >= 0)) {
      setError('Confira os valores: use números como 50.000 ou 50000,00.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onSaved(goal ? await api.updateGoal(goal.id, payload) : await api.createGoal(payload), payload.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a meta.');
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="goal-title" className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <form onSubmit={submit} className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 id="goal-title" className="text-base font-semibold text-slate-900">
            {goal ? 'Editar meta' : 'Nova meta'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto p-6">
          {error && (
            <div role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
          <div>
            <label htmlFor="goal-name" className={LABEL}>Nome</label>
            <input id="goal-name" type="text" required autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Reserva de emergência" className={INPUT} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="goal-target" className={LABEL}>Valor da meta, em dinheiro de hoje (R$)</label>
              <input id="goal-target" type="text" inputMode="decimal" required value={target} onChange={(e) => setTarget(e.target.value)} placeholder="50.000" className={INPUT} />
            </div>
            <div>
              <label htmlFor="goal-date" className={LABEL}>Prazo</label>
              <input id="goal-date" type="date" required value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label htmlFor="goal-rate" className={LABEL}>Rendimento acima da inflação (% ao ano)</label>
              <input id="goal-rate" type="text" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label htmlFor="goal-outside" className={LABEL}>Já guardado fora do app (R$)</label>
              <input id="goal-outside" type="text" inputMode="decimal" value={outside} onChange={(e) => setOutside(e.target.value)} className={INPUT} />
            </div>
          </div>
          <fieldset>
            <legend className={LABEL}>Ativos desta meta</legend>
            <p className="mt-0.5 text-[11px] text-slate-500">Cada ativo entra em uma meta só, para o mesmo dinheiro não contar duas vezes.</p>
            <ul className="mt-2 grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
              {choices.length === 0 && <li className="text-xs text-slate-500">Nenhum ativo na carteira.</li>}
              {choices.map((h) => {
                const owner = ownerOf(h.asset_id);
                return (
                  <li key={h.asset_id}>
                    <label className={`flex items-center gap-2 text-xs ${owner ? 'text-slate-500' : 'text-slate-700'}`}>
                      <input type="checkbox" checked={assets.has(h.asset_id)} disabled={!!owner} onChange={() => toggle(h.asset_id)} />
                      <span className="font-semibold">{h.ticker}</span>
                      <span className="text-slate-500">{owner ? `em ${owner.name}` : formatBRL(h.current_value_brl)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer">
            {saving ? 'Salvando...' : 'Salvar meta'}
          </button>
        </div>
      </form>
    </div>
  );
}
