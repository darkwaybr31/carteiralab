import { useState } from 'react';
import type { AlertRuleEvaluated, AssetStudy, DecisionLog, StudyChecklistItem, StudyChecklistUpdatePayload } from '../types';
import { formatDateBR, formatDecimal, formatNative, toneOf } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { Section } from './Ui';

/** What the user is still writing: text, so that a price can be typed. */
export type ThesisDraft = Omit<StudyChecklistUpdatePayload, 'fair_price'> & { fair_price: string };

export const CRITERIA: Array<[key: 'moat_ok' | 'debt_ok' | 'valuation_ok' | 'governance_ok' | 'fit_ok', title: string, text: string]> = [
  ['moat_ok', 'Tem vantagem sobre os concorrentes', 'Marca, custo, contratos ou imóveis difíceis de copiar.'],
  ['debt_ok', 'A dívida é confortável', 'Paga os juros com folga; em FIIs, vacância sob controle.'],
  ['valuation_ok', 'O preço tem margem de segurança', 'Está bem abaixo do que você acha que vale.'],
  ['governance_ok', 'A gestão respeita o minoritário', 'Bom histórico com o dinheiro dos sócios.'],
  ['fit_ok', 'Tem um papel na sua carteira', 'Renda, crescimento, proteção em dólar ou diversificação.'],
];

export const ACTION_LABELS: Record<DecisionLog['action'], string> = { compra: 'Compra', venda: 'Venda', manter: 'Manter', revisao: 'Revisão' };

export const draftOf = (c: StudyChecklistItem): ThesisDraft => ({
  moat_ok: c.moat_ok,
  debt_ok: c.debt_ok,
  valuation_ok: c.valuation_ok,
  governance_ok: c.governance_ok,
  fit_ok: c.fit_ok,
  fair_price: c.fair_price === null ? '' : String(c.fair_price),
  thesis_notes: c.thesis_notes ?? '',
  risks_notes: c.risks_notes ?? '',
});

export const payloadOf = (d: ThesisDraft): StudyChecklistUpdatePayload => ({
  ...d,
  fair_price: Number(d.fair_price) > 0 ? Number(d.fair_price) : null,
  thesis_notes: d.thesis_notes?.trim() || null,
  risks_notes: d.risks_notes?.trim() || null,
});

interface AssetThesisProps {
  item: StudyChecklistItem;
  draft: ThesisDraft;
  study: AssetStudy | null;
  onDraft: (draft: ThesisDraft) => void;
  onSave: () => Promise<void>;
}

export function AssetThesis({ item, draft, study, onDraft, onSave }: AssetThesisProps) {
  const [saving, setSaving] = useState(false);
  const changed = JSON.stringify(payloadOf(draft)) !== JSON.stringify(payloadOf(draftOf(item)));
  const set = (part: Partial<ThesisDraft>) => onDraft({ ...draft, ...part });
  const price = item.current_price_native;
  const ceiling = Number(draft.fair_price);
  const margin = ceiling > 0 && price > 0 ? (ceiling / price - 1) * 100 : null;
  const score = CRITERIA.filter(([key]) => draft[key]).length;
  const { earnings_per_share: eps, book_per_share: book, dividends_per_share: dps } = study ?? {};
  // Same formulas as the tab of the fair price, with its starting premises
  const ideas = [
    ['Graham', eps && book && eps > 0 && book > 0 ? Math.sqrt(22.5 * eps * book) : null],
    ['Bazin', dps && dps > 0 ? dps / (item.asset_class === 'fiis' ? 0.08 : 0.06) : null],
  ] as const;

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave();
        setSaving(false);
      }}
      className="min-w-0 space-y-(--gap)"
    >
      <Section title="Por que ter este ativo">
        <div className="grid gap-4 md:grid-cols-2">
          <label>
            <span className="field-label">Sua tese</span>
            <textarea rows={7} value={draft.thesis_notes ?? ''} onChange={(e) => set({ thesis_notes: e.target.value })} placeholder="O que faz deste um bom negócio, e o que precisa continuar verdade?" className="field" />
          </label>
          <label>
            <span className="field-label">Riscos, e quando vender</span>
            <textarea rows={7} value={draft.risks_notes ?? ''} onChange={(e) => set({ risks_notes: e.target.value })} placeholder="O que faria você mudar de ideia?" className="field" />
          </label>
        </div>
      </Section>

      {item.asset_class !== 'renda_fixa' && (
      <Section title="Até quanto pagar">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-block bg-panel p-5">
          <label className="w-44">
            <span className="field-label">Preço-teto ({item.currency === 'BRL' ? 'R$' : item.currency})</span>
            <input type="number" min={0} step="any" value={draft.fair_price} onChange={(e) => set({ fair_price: e.target.value })} className="field tabular-nums" />
          </label>
          {margin !== null ? (
            <p className="text-body text-ink">
              <strong className={`block text-head font-semibold tabular-nums ${toneOf(margin)}`}>{formatDecimal(Math.abs(margin), 1)}%</strong>
              {margin >= 0 ? 'de margem' : 'acima do teto'}, com o preço em {formatNative(price, item.currency)}
            </p>
          ) : (
            <p className="text-body text-muted">Sem preço-teto. Hoje custa {formatNative(price, item.currency)}.</p>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {ideas.map(
              ([name, value]) =>
                value !== null && (
                  <button key={name} type="button" onClick={() => set({ fair_price: value.toFixed(2) })} className="btn">
                    {name}: {formatNative(value, item.currency)}
                  </button>
                )
            )}
          </div>
        </div>
      </Section>
      )}

      <Section title={`Sua avaliação: ${score} de 5`} note={item.reviewed ? undefined : 'Você ainda não avaliou este ativo. Marque só o que tiver conferido.'}>
        <ul className="grid gap-x-10 md:grid-cols-2">
          {CRITERIA.map(([key, title, text]) => (
            <li key={key} className="border-t border-line">
              <label className="flex cursor-pointer items-start gap-3 py-2.5 text-body">
                <input type="checkbox" checked={draft[key]} onChange={(e) => set({ [key]: e.target.checked })} className="mt-1 h-4 w-4" />
                <span>
                  <span className="font-medium text-ink">{title}</span>
                  <span className="block text-note text-muted">{text}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Section>

      <div className="sticky bottom-0 z-10 -mx-2 flex flex-wrap items-center justify-end gap-3 bg-ground px-2 py-3 max-lg:bottom-16">
        <p role="status" className="mr-auto text-body text-muted">{changed ? 'Alterações ainda não salvas.' : item.reviewed ? 'Tudo salvo.' : ''}</p>
        {changed && (
          <button type="button" onClick={() => onDraft(draftOf(item))} className="btn">
            Descartar
          </button>
        )}
        <button type="submit" disabled={saving || (!changed && item.reviewed)} className="btn btn-primary">
          {saving ? 'Salvando...' : 'Salvar tese'}
        </button>
      </div>
    </form>
  );
}

/** Alerts and past decisions of the asset; undefined while loading and null when it failed. */
export function AssetNotes({ ticker, alerts, journal }: { ticker: string; alerts?: AlertRuleEvaluated[] | null; journal?: DecisionLog[] | null }) {
  const waiting = (value: null | undefined) => <p className="text-body text-muted">{value === null ? 'Não foi possível carregar.' : 'Carregando...'}</p>;
  return (
    <>
      <Section title="Alertas" panel action={<a href={pageHref('alerts', ticker)} className="link text-body">Criar</a>}>
        {!alerts ? (
          waiting(alerts)
        ) : alerts.length === 0 ? (
          <p className="text-body text-muted">Nenhum. Um alerta avisa quando o preço chegar onde você quer.</p>
        ) : (
          <ul className="text-body">
            {alerts.map((a) => (
              <li key={a.id} className="border-t border-line py-2">
                <span className="font-medium text-ink">{a.label}</span>
                <span className={`block text-note ${a.is_active && a.triggered ? 'font-semibold text-warn' : 'text-muted'}`}>{!a.is_active ? 'pausado' : a.triggered ? 'disparado' : 'aguardando'}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Decisões" panel action={<a href={pageHref('journal', ticker)} className="link text-body">Registrar</a>}>
        {!journal ? (
          waiting(journal)
        ) : journal.length === 0 ? (
          <p className="text-body text-muted">Nenhuma. Anotar o motivo agora ajuda a julgar a decisão depois.</p>
        ) : (
          <ul className="text-body">
            {journal.slice(0, 4).map((j) => (
              <li key={j.id} className="border-t border-line py-2">
                <span className="font-medium text-ink">
                  {ACTION_LABELS[j.action]} em {formatDateBR(j.decision_date)}
                </span>
                {j.review_due && <span className="font-medium text-warn">, revisar</span>}
                <p className="line-clamp-2 text-note text-muted">{j.thesis_rationale}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
