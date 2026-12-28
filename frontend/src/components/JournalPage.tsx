import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import type { DecisionLog, HoldingPosition } from '../types';
import { formatDateBR, formatDecimal, formatNative, formatPct, toneOf } from '../utils/format';
import { ACTION_LABELS } from './AssetThesis';
import { Dialog } from './Dialog';
import { TickerLink } from './TickerLink';
import { Choice, RowMenu, Section } from './Ui';

interface JournalPageProps {
  /** Opens the form for this asset, when its page sent the user here. */
  ticker: string | null;
  portfolioVersion: number;
  holdings: HoldingPosition[];
  onCountChange: (toReview: number) => void;
  onNotify: (msg: string) => void;
}

type Outcome = DecisionLog['postmortem_outcome'];
const OUTCOME: Record<Outcome, string> = { em_andamento: 'em aberto', acerto: 'acerto', erro: 'erro' };

const localDay = (add = 0) => {
  const d = new Date();
  d.setMonth(d.getMonth() + add);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export function JournalPage({ ticker, portfolioVersion, holdings, onCountChange, onNotify }: JournalPageProps) {
  const [items, setItems] = useState<DecisionLog[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [writing, setWriting] = useState(!!ticker);

  useEffect(() => {
    if (ticker) setWriting(true);
  }, [ticker]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getJournal().then(
      (rows) => !cancelled && setItems(rows),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const due = items?.filter((j) => j.review_due) ?? [];
  const count = items ? due.length : null;
  useEffect(() => {
    if (count !== null) onCountChange(count);
  }, [count, onCountChange]);

  const judge = async (id: number, outcome: Outcome) => {
    try {
      const saved = await api.updateDecisionLog(id, { postmortem_outcome: outcome });
      setItems((cur) => cur && cur.map((j) => (j.id === id ? saved : j)));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível salvar.');
    }
  };
  const remove = async (item: DecisionLog) => {
    if (!window.confirm(`Excluir a decisão sobre ${item.ticker} de ${formatDateBR(item.decision_date)}?`)) return;
    try {
      await api.deleteDecisionLog(item.id);
      setItems((cur) => cur && cur.filter((j) => j.id !== item.id));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível excluir.');
    }
  };

  if (failed) return <p role="alert" className="text-body text-loss">Não foi possível carregar o diário.</p>;
  if (!items) return <p className="py-12 text-body text-muted">Carregando...</p>;

  const judged = items.filter((j) => j.postmortem_outcome !== 'em_andamento');
  const right = judged.filter((j) => j.postmortem_outcome === 'acerto').length;
  const rest = items.filter((j) => !j.review_due);

  return (
    <>
      <section aria-label="Diário" className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 rounded-block bg-hero p-5 lg:p-6">
        {judged.length > 0 ? (
          <div>
            <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">
              {right} de {judged.length}
            </p>
            <p className="text-body text-ink">decisões avaliadas foram acertos</p>
          </div>
        ) : (
          <div className="max-w-prose">
            <p className="text-lead font-semibold text-ink">Anote o motivo antes de saber o resultado</p>
            <p className="mt-1 text-body text-ink">Meses depois, você compara o que pensava com o que aconteceu, e separa acerto de sorte.</p>
          </div>
        )}
        <button type="button" onClick={() => setWriting(true)} className="btn btn-primary">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Registrar decisão
        </button>
      </section>

      {due.length > 0 && (
        <Section title={due.length === 1 ? '1 decisão para revisar' : `${due.length} decisões para revisar`} note="Chegou o dia que você marcou. A tese se confirmou?">
          <ul className="grid gap-3 md:grid-cols-2">
            {due.map((j) => (
              <li key={j.id} className="rounded-block bg-warn-soft p-4">
                <Entry item={j} onDelete={() => void remove(j)} />
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => void judge(j.id, 'acerto')} className="btn">
                    Foi acerto
                  </button>
                  <button type="button" onClick={() => void judge(j.id, 'erro')} className="btn">
                    Foi erro
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {rest.length > 0 && (
        <Section title="Suas decisões">
          <ol className="border-l-2 border-line">
            {rest.map((j) => (
              <li key={j.id} className="relative pb-7 pl-6 last:pb-0">
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 -left-[7px] h-3 w-3 rounded-[50%] ring-4 ring-ground ${j.postmortem_outcome === 'acerto' ? 'bg-gain' : j.postmortem_outcome === 'erro' ? 'bg-loss' : 'bg-line-strong'}`}
                />
                <Entry item={j} onDelete={() => void remove(j)} />
                <div className="mt-2">
                  <Choice
                    label={`Como terminou a decisão sobre ${j.ticker}`}
                    value={j.postmortem_outcome}
                    onChange={(o) => void judge(j.id, o)}
                    options={(Object.keys(OUTCOME) as Outcome[]).map((o) => [o, OUTCOME[o].replace(/^./, (c) => c.toUpperCase())] as const)}
                  />
                </div>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {writing && (
        <DecisionForm
          ticker={ticker}
          holdings={holdings}
          onClose={() => setWriting(false)}
          onSaved={(saved) => {
            setItems((cur) => [saved, ...(cur ?? [])]);
            setWriting(false);
            onNotify(`Decisão sobre ${saved.ticker} registrada.`);
          }}
        />
      )}
    </>
  );
}

function Entry({ item: j, onDelete }: { item: DecisionLog; onDelete: () => void }) {
  return (
    <div className="text-body text-ink">
      <div className="flex items-start justify-between gap-3">
        <p>
          <span className="font-semibold">{ACTION_LABELS[j.action]}</span> · <TickerLink ticker={j.ticker} className="font-semibold text-ink" />
          <span className="block text-note text-muted tabular-nums">
            {formatDateBR(j.decision_date)}, convicção {j.conviction} de 5
            {j.review_date && !j.review_due && `, revisar em ${formatDateBR(j.review_date)}`}
          </span>
        </p>
        <div className="flex items-start gap-2">
          {j.return_since_decision_pct !== null && (
            <p className="text-right tabular-nums">
              <span className={`font-semibold ${toneOf(j.return_since_decision_pct)}`}>{formatPct(j.return_since_decision_pct, true)}</span>
              <span className="block text-note text-muted">{j.action === 'venda' ? 'a favor da venda' : 'desde então'}</span>
            </p>
          )}
          <RowMenu label={`Mais ações para a decisão sobre ${j.ticker}`} actions={[{ label: 'Excluir', run: onDelete, danger: true }]} />
        </div>
      </div>
      <div className="mt-2 grid gap-x-8 gap-y-2 md:grid-cols-2">
        <p className="whitespace-pre-line">
          <span className="block text-note text-muted">Motivo</span>
          {j.thesis_rationale}
        </p>
        <p className="whitespace-pre-line">
          <span className="block text-note text-muted">O que provaria que errei</span>
          {j.premortem_risks}
        </p>
      </div>
      {j.expected_catalyst && (
        <p className="mt-2">
          <span className="text-note text-muted">O que faria o preço andar: </span>
          {j.expected_catalyst}
        </p>
      )}
    </div>
  );
}

function DecisionForm({ ticker, holdings, onClose, onSaved }: { ticker: string | null; holdings: HoldingPosition[]; onClose: () => void; onSaved: (saved: DecisionLog) => void }) {
  const [asset, setAsset] = useState(ticker ?? '');
  const [action, setAction] = useState<DecisionLog['action']>('compra');
  const [day, setDay] = useState(localDay());
  const [price, setPrice] = useState('');
  const [conviction, setConviction] = useState(3);
  const [why, setWhy] = useState('');
  const [wrong, setWrong] = useState('');
  const [catalyst, setCatalyst] = useState('');
  const [review, setReview] = useState(localDay(6));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const holding = holdings.find((h) => h.ticker === asset.trim().toUpperCase());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await api.createDecisionLog({
          ticker: asset.trim().toUpperCase(),
          action,
          decision_date: day,
          price_at_decision: Number(price) > 0 ? Number(price) : null,
          conviction,
          thesis_rationale: why.trim(),
          premortem_risks: wrong.trim(),
          expected_catalyst: catalyst.trim() || null,
          review_date: review || null,
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a decisão.');
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="Registrar decisão"
      onClose={onClose}
      onSubmit={submit}
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Salvando...' : 'Registrar'}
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
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <label>
            <span className="field-label">Ativo</span>
            <input required list="journal-assets" value={asset} onChange={(e) => setAsset(e.target.value.toUpperCase())} className="field font-semibold" />
            <datalist id="journal-assets">
              {holdings.map((h) => (
                <option key={h.asset_id} value={h.ticker}>
                  {h.name}
                </option>
              ))}
            </datalist>
          </label>
          <label>
            <span className="field-label">Decisão</span>
            <select value={action} onChange={(e) => setAction(e.target.value as DecisionLog['action'])} className="field">
              {(Object.keys(ACTION_LABELS) as Array<DecisionLog['action']>).map((a) => (
                <option key={a} value={a}>
                  {ACTION_LABELS[a]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">Data</span>
            <input type="date" required max={localDay()} value={day} onChange={(e) => setDay(e.target.value)} className="field" />
          </label>
          <label>
            <span className="field-label">Preço na data</span>
            <input type="number" step="any" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder={holding ? formatNative(holding.current_price_native, holding.currency) : 'opcional'} className="field tabular-nums" />
          </label>
        </div>
        <label className="block">
          <span className="field-label">Por que estou decidindo isso?</span>
          <textarea required rows={3} value={why} onChange={(e) => setWhy(e.target.value)} className="field" />
        </label>
        <label className="block">
          <span className="field-label">O que, daqui a um ano, provaria que eu errei?</span>
          <textarea required rows={3} value={wrong} onChange={(e) => setWrong(e.target.value)} className="field" />
        </label>
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <label>
            <span className="field-label">O que pode fazer o preço andar (opcional)</span>
            <input value={catalyst} onChange={(e) => setCatalyst(e.target.value)} className="field" />
          </label>
          <label>
            <span className="field-label">Revisar em</span>
            <input type="date" value={review} onChange={(e) => setReview(e.target.value)} className="field" />
          </label>
        </div>
        <label className="block">
          <span className="field-label">Convicção: {formatDecimal(conviction, 0)} de 5</span>
          <input type="range" min={1} max={5} step={1} value={conviction} onChange={(e) => setConviction(Number(e.target.value))} className="w-full accent-accent" />
        </label>
      </div>
    </Dialog>
  );
}
