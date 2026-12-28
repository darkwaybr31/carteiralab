import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import type { Goal, GoalPayload, Goals, HoldingPosition } from '../types';
import { parseAmount } from '../utils/fixedIncome';
import { formatBRL, formatDateBR } from '../utils/format';
import { Dialog } from './Dialog';
import { GOAL_STATUS, GoalRing } from './GoalProgress';
import { TickerLink } from './TickerLink';
import { RowMenu } from './Ui';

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

  if (!data) return <p className="py-12 text-body text-muted">{failed ? 'Não foi possível carregar as metas.' : 'Carregando...'}</p>;
  const goals = data.goals;
  const saved = goals.reduce((sum, g) => sum + g.saved_brl, 0);
  const target = goals.reduce((sum, g) => sum + g.target_brl, 0);
  const open = goals.filter((g) => g.status !== 'alcancada');

  return (
    <>
      <section aria-label="Suas metas" className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 rounded-block bg-hero p-5 lg:p-6">
        {goals.length === 0 ? (
          <div className="max-w-prose">
            <p className="text-lead font-semibold text-ink">Para que serve o seu dinheiro?</p>
            <p className="mt-1 text-body text-ink">Diga um valor, um prazo e quais ativos são dessa meta. O app mostra quanto falta por mês e se você está no ritmo.</p>
          </div>
        ) : (
          <>
            <div>
              <p className="text-body text-muted">{open.length > 0 ? 'Para chegar no prazo em todas' : 'Todas alcançadas'}</p>
              <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">
                {formatBRL(data.monthly_needed_brl)} <span className="text-lead font-normal text-muted">por mês</span>
              </p>
            </div>
            <p className="text-body text-ink tabular-nums">
              Você já tem <strong className="font-semibold">{formatBRL(saved)}</strong>
              <span className="block text-note text-muted">de {formatBRL(target)} somando as metas</span>
            </p>
          </>
        )}
        <button type="button" onClick={() => setEditing('new')} className="btn btn-primary">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Nova meta
        </button>
      </section>

      {goals.length > 0 && (
        <ul className="grid gap-x-10 gap-y-(--gap) lg:grid-cols-2">
          {goals.map((goal) => (
            <li key={goal.id} className="border-t border-line-strong pt-4">
              <div className="flex items-start gap-4">
                <GoalRing goal={goal} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-lead font-semibold text-ink">{goal.name}</h2>
                  <p className="text-body text-ink tabular-nums">
                    <strong className="font-semibold">{formatBRL(goal.saved_brl)}</strong> de {formatBRL(goal.target_brl)}
                  </p>
                  <p className={`text-note ${goal.status === 'abaixo' || goal.status === 'vencida' ? 'text-warn' : 'text-muted'}`}>
                    {GOAL_STATUS[goal.status].label}, até {formatDateBR(goal.target_date)}
                    {goal.months_left > 0 && ` (${goal.months_left} ${goal.months_left === 1 ? 'mês' : 'meses'})`}
                  </p>
                </div>
                <RowMenu
                  label={`Mais ações para a meta ${goal.name}`}
                  actions={[
                    { label: 'Editar meta', run: () => setEditing(goal) },
                    { label: 'Excluir meta', run: () => void remove(goal), danger: true },
                  ]}
                />
              </div>
              {goal.status !== 'alcancada' && <Pace goal={goal} />}
              <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-note text-muted">
                {goal.assets.length === 0 && goal.outside_brl === 0 && 'Nenhum ativo vinculado: edite a meta para escolher.'}
                {goal.assets.map((a) => (
                  <span key={a.asset_id} className="tabular-nums">
                    <TickerLink ticker={a.ticker} className="font-medium text-ink" /> {formatBRL(a.value_brl)}
                  </span>
                ))}
                {goal.outside_brl > 0 && <span className="tabular-nums">Fora do app: {formatBRL(goal.outside_brl)}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}

      {goals.length > 0 && (
        <p className="max-w-prose text-note text-muted">
          Tudo em dinheiro de hoje: corrija o aporte mensal pela inflação. O ritmo é o dinheiro novo aplicado nos ativos da meta, já descontados vendas e
          proventos. O rendimento é uma suposição sua, não uma garantia, e o valor dos títulos é bruto de imposto.
        </p>
      )}

      {editing && (
        <GoalForm
          goal={editing === 'new' ? null : editing}
          goals={goals}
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

/** What it takes each month against what the user has been putting in. */
function Pace({ goal }: { goal: Goal }) {
  const max = Math.max(1, goal.monthly_needed_brl, goal.monthly_pace_brl);
  const width = (v: number) => `${(Math.max(0, v) / max) * 100}%`;
  return (
    <dl className="mt-4 space-y-2 text-body">
      {(
        [
          [goal.months_left > 0 ? 'Precisa por mês' : 'Falta juntar', goal.monthly_needed_brl, 'bg-line-strong'],
          ['Seu ritmo', goal.monthly_pace_brl, 'bg-accent'],
        ] as const
      ).map(([label, value, look]) => (
        <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)_7rem] items-center gap-3">
          <dt className="text-muted">{label}</dt>
          <dd aria-hidden="true" className="h-2.5 bg-line">
            <span className={`grow block h-full ${look}`} style={{ width: width(value) }} />
          </dd>
          <dd className="text-right font-medium text-ink tabular-nums">{formatBRL(value)}</dd>
        </div>
      ))}
      <div className="text-note text-muted">
        <dt className="inline">Nesse ritmo: </dt>
        <dd className="inline">{goal.expected_on ? `chega em ${monthYear(goal.expected_on)}` : 'não chega'}</dd>
      </div>
    </dl>
  );
}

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

  const field = (label: string, value: string, set: (v: string) => void, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="field-label">{label}</span>
      <input type="text" value={value} onChange={(e) => set(e.target.value)} className="field" {...extra} />
    </label>
  );

  return (
    <Dialog
      title={goal ? 'Editar meta' : 'Nova meta'}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Salvando...' : 'Salvar meta'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-body text-loss">
            {error}
          </p>
        )}
        {field('Nome', name, setName, { required: true, maxLength: 80, placeholder: 'Reserva de emergência' })}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field('Valor, em dinheiro de hoje (R$)', target, setTarget, { required: true, inputMode: 'decimal', placeholder: '50.000' })}
          {field('Prazo', targetDate, setTargetDate, { required: true, type: 'date' })}
          {field('Rendimento acima da inflação (% ao ano)', rate, setRate, { inputMode: 'decimal' })}
          {field('Já guardado fora do app (R$)', outside, setOutside, { inputMode: 'decimal' })}
        </div>
        <fieldset>
          <legend className="field-label">Ativos desta meta</legend>
          <p className="text-note text-muted">Cada ativo entra em uma meta só, para o mesmo dinheiro não contar duas vezes.</p>
          <ul className="mt-2 grid max-h-56 grid-cols-1 gap-x-4 overflow-y-auto rounded-box border border-line p-3 sm:grid-cols-2">
            {choices.length === 0 && <li className="text-body text-muted">Nenhum ativo na carteira.</li>}
            {choices.map((h) => {
              const owner = ownerOf(h.asset_id);
              return (
                <li key={h.asset_id}>
                  <label className={`flex items-center gap-2 py-1 text-body ${owner ? 'text-muted' : 'cursor-pointer text-ink'}`}>
                    <input type="checkbox" checked={assets.has(h.asset_id)} disabled={!!owner} onChange={() => toggle(h.asset_id)} />
                    <span className="font-medium">{h.ticker}</span>
                    <span className="text-note text-muted">{owner ? `em ${owner.name}` : formatBRL(h.current_value_brl)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      </div>
    </Dialog>
  );
}
