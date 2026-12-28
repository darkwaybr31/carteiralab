import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { IpsCheckItem, PolicyStatement, PolicyStatementUpdate } from '../types';
import { maskText } from '../utils/privacy';
import { Section } from './Ui';

const editable = ({ id: _id, updated_at: _at, adherence_score_pct: _score, checks: _checks, ...rest }: PolicyStatement): PolicyStatementUpdate => rest;

const STATUS: Record<IpsCheckItem['status'], { text: string; look: string; edge: string }> = {
  ok: { text: 'dentro', look: 'text-gain', edge: 'border-gain' },
  warning: { text: 'atenção', look: 'text-warn', edge: 'border-warn' },
  breach: { text: 'fora', look: 'text-loss', edge: 'border-loss' },
};

/** The rules the user made, and how the portfolio is doing against each one. */
export function PolicyPage({ portfolioVersion, onNotify }: { portfolioVersion: number; onNotify: (msg: string) => void }) {
  const [policy, setPolicy] = useState<PolicyStatement | null>(null);
  const [draft, setDraft] = useState<PolicyStatementUpdate | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getIps().then(
      (res) => {
        if (cancelled) return;
        setPolicy(res);
        setDraft((cur) => cur ?? editable(res));
      },
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  if (failed) return <p role="alert" className="text-body text-loss">Não foi possível carregar a política.</p>;
  if (!policy || !draft) return <p className="py-12 text-body text-muted">Carregando...</p>;

  const changed = JSON.stringify(draft) !== JSON.stringify(editable(policy));
  const inside = policy.checks.filter((c) => c.status === 'ok').length;
  const order = { breach: 0, warning: 1, ok: 2 };
  const set = (part: Partial<PolicyStatementUpdate>) => setDraft({ ...draft, ...part });
  const number = (key: 'horizon_years' | 'monthly_contribution_goal_brl' | 'emergency_fund_months' | 'max_single_asset_pct' | 'max_sector_pct' | 'min_usd_exposure_pct' | 'min_quality_score' | 'rebalance_band_pp', label: string, min: number, max: number, step: number, width = 'w-20!') => (
    <input
      type="number"
      required
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={Number.isNaN(draft[key]) ? '' : draft[key]}
      onChange={(e) => set({ [key]: e.target.value === '' ? NaN : Number(e.target.value) })}
      className={`field mx-1 inline-block ${width} text-center leading-normal font-semibold tabular-nums`}
    />
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await api.updateIps(draft);
      setPolicy(saved);
      setDraft(editable(saved));
      onNotify('Política salva e conferida com a carteira.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível salvar a política.');
    } finally {
      setSaving(false);
    }
  };

  const sentence = (children: ReactNode) => <li className="border-t border-line py-2.5 text-body leading-9 text-ink">{children}</li>;

  return (
    <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-2">
      <section aria-label="Como está a carteira" className="rounded-block bg-hero p-5 lg:p-6">
        {policy.checks.length === 0 ? (
          <p className="text-body text-ink">Registre a primeira compra para comparar a carteira com as suas regras.</p>
        ) : (
          <>
            <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">
              {inside} de {policy.checks.length}
            </p>
            <p className="text-body text-ink">{inside === policy.checks.length ? 'A carteira segue todas as suas regras.' : 'regras respeitadas hoje'}</p>
            <ul className="mt-4 space-y-3">
              {[...policy.checks]
                .sort((a, b) => order[a.status] - order[b.status])
                .map((c) => (
                  <li key={c.rule_key} className={`border-l-2 pl-3 text-body ${STATUS[c.status].edge}`}>
                    <p className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-ink">{c.label}</span>
                      <span className={`font-medium ${STATUS[c.status].look}`}>{STATUS[c.status].text}</span>
                    </p>
                    <p className="text-note text-muted tabular-nums">
                      Hoje: {maskText(c.current_value)}. Regra: {maskText(c.limit_value)}.
                    </p>
                    {c.status !== 'ok' && <p className="text-note text-ink">{maskText(c.detail)}</p>}
                  </li>
                ))}
            </ul>
          </>
        )}
        <a href={api.getTearsheetUrl()} target="_blank" rel="noopener noreferrer" className="btn mt-5">
          Abrir relatório da carteira
        </a>
      </section>

      <form onSubmit={save} className="space-y-(--gap)">
        <Section title="Suas regras">
          <ul>
            {sentence(
              <>
                Sou um investidor
                <select aria-label="Perfil" value={draft.investor_profile} onChange={(e) => set({ investor_profile: e.target.value as PolicyStatementUpdate['investor_profile'] })} className="field mx-1 inline-block w-auto! font-semibold">
                  <option value="conservador">conservador</option>
                  <option value="moderado">moderado</option>
                  <option value="arrojado">arrojado</option>
                </select>
                e penso em {number('horizon_years', 'Horizonte em anos', 1, 60, 1)} anos.
              </>
            )}
            {sentence(<>Quero investir R$ {number('monthly_contribution_goal_brl', 'Aporte por mês em reais', 0, 1e9, 50, 'w-28!')} por mês.</>)}
            {sentence(<>Mantenho uma reserva de {number('emergency_fund_months', 'Meses de reserva', 0, 36, 1)} meses de gastos.</>)}
            {sentence(<>Nenhum ativo passa de {number('max_single_asset_pct', 'Máximo por ativo em %', 1, 100, 0.5)}% da carteira.</>)}
            {sentence(<>Nenhum setor passa de {number('max_sector_pct', 'Máximo por setor em %', 5, 100, 1)}%.</>)}
            {sentence(<>Pelo menos {number('min_usd_exposure_pct', 'Mínimo em dólar em %', 0, 100, 1)}% ficam em dólar.</>)}
            {sentence(<>Só mantenho ativos com nota {number('min_quality_score', 'Nota mínima', 0, 10, 0.5)} ou mais.</>)}
            {sentence(<>Rebalanceio quando uma classe se afasta {number('rebalance_band_pp', 'Tolerância em pontos', 1, 25, 0.5)} pontos da meta.</>)}
          </ul>
        </Section>
        <label className="block">
          <span className="field-label">Por que eu invisto</span>
          <textarea rows={3} required minLength={5} maxLength={2000} value={draft.mission_statement} onChange={(e) => set({ mission_statement: e.target.value })} className="field" />
        </label>
        <label className="block">
          <span className="field-label">Quando eu vendo</span>
          <textarea rows={3} required minLength={5} maxLength={2000} value={draft.sell_criteria} onChange={(e) => set({ sell_criteria: e.target.value })} className="field" />
        </label>
        <div className="flex items-center justify-end gap-2">
          {changed && <p className="mr-auto text-body text-muted">Alterações ainda não salvas.</p>}
          <button type="submit" disabled={saving || !changed} className="btn btn-primary">
            {saving ? 'Salvando...' : 'Salvar regras'}
          </button>
        </div>
      </form>
    </div>
  );
}
