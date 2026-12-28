import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { RebalanceResponse, RebalanceSuggestion } from '../types';
import { formatBRL, formatDecimal, formatPct, formatQty } from '../utils/format';
import { CLASS_COLOR, CLASS_SHORT } from '../utils/classColor';
import { TickerLink } from './TickerLink';
import { Section } from './Ui';

interface RebalancePageProps {
  portfolioVersion: number;
  onRegisterSuggestion: (suggestion: RebalanceSuggestion) => void;
}

const PRESETS = [500, 1000, 2500, 5000];

export function RebalancePage({ portfolioVersion, onRegisterSuggestion }: RebalancePageProps) {
  const [amount, setAmount] = useState('2500');
  const [maxAssets, setMaxAssets] = useState('3');
  const [minOrder, setMinOrder] = useState('100');
  const [onlyBelow, setOnlyBelow] = useState(true);
  const [result, setResult] = useState<RebalanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const contribution = Number(amount);

  useEffect(() => {
    if (!(contribution > 0)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .simulateRebalance({
          contribution_brl: contribution,
          max_assets: maxAssets === 'all' ? null : Number(maxAssets),
          min_order_brl: Math.max(0, Number(minOrder) || 0),
          only_underweight: onlyBelow,
        })
        .then(
          (res) => {
            if (cancelled) return;
            setResult(res);
            setError(null);
          },
          (err) => !cancelled && setError(err instanceof Error ? err.message : 'Não foi possível calcular o aporte.')
        );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [contribution, maxAssets, minOrder, onlyBelow, portfolioVersion]);

  const plan = result?.suggestions ?? [];
  const max = Math.max(1, ...plan.flatMap((s) => [s.post_weight_pct, s.target_weight_pct])) * 1.1;
  const classMax = Math.max(1, ...(result?.class_projections.flatMap((c) => [c.current_weight_pct, c.post_weight_pct, c.target_pct]) ?? [])) * 1.05;

  return (
    <>
      <section aria-label="Aporte" className="grid gap-x-10 gap-y-6 rounded-block bg-hero p-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:p-6">
        <div className="space-y-4">
          <div>
            <label htmlFor="aporte" className="text-body text-muted">
              Quanto você vai investir?
            </label>
            <div className="mt-1 flex items-center gap-2 border-b-2 border-ink">
              <span aria-hidden="true" className="text-head text-muted">R$</span>
              <input
                id="aporte"
                type="number"
                inputMode="decimal"
                min={1}
                step={100}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-transparent! py-1 text-figure font-semibold tracking-tight text-ink tabular-nums outline-none"
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map((value) => (
                <button key={value} type="button" aria-pressed={contribution === value} onClick={() => setAmount(String(value))} className="btn min-h-7! px-2! text-note! aria-pressed:border-ink">
                  {value.toLocaleString('pt-BR')}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="field-label">Dividir em</span>
            <select value={maxAssets} onChange={(e) => setMaxAssets(e.target.value)} className="field">
              <option value="1">um ativo, o mais longe da meta</option>
              <option value="2">até 2 ativos</option>
              <option value="3">até 3 ativos</option>
              <option value="5">até 5 ativos</option>
              <option value="all">quantos precisar</option>
            </select>
          </label>
          <label className="block">
            <span className="field-label">Compra mínima (R$)</span>
            <input type="number" min={0} step={50} value={minOrder} onChange={(e) => setMinOrder(e.target.value)} className="field tabular-nums" />
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-body text-ink">
            <input type="checkbox" checked={onlyBelow} onChange={(e) => setOnlyBelow(e.target.checked)} />
            Só ativos abaixo da meta
          </label>
        </div>

        <div className="min-w-0">
          {error ? (
            <p role="alert" className="text-body text-loss">{error}</p>
          ) : !(contribution > 0) ? (
            <p className="text-body text-muted">Digite um valor para ver o que comprar.</p>
          ) : !result ? (
            <p className="text-body text-muted">Calculando...</p>
          ) : plan.length === 0 ? (
            <p className="max-w-prose text-body text-ink">Nada a sugerir com esse valor. Ele pode ser menor que o preço de uma ação, ou todos os ativos já estão na meta ou com nota zero.</p>
          ) : (
            <>
              <h2 className="text-lead font-semibold text-ink">
                {plan.length === 1 ? 'Compre este ativo' : `Compre estes ${plan.length} ativos`}
              </h2>
              <ul className="mt-2">
                {plan.map((s) => (
                  <li key={s.asset_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-t border-line-strong/50 py-3 text-body md:grid-cols-[11rem_minmax(0,1fr)_10.5rem_auto]">
                    <div className="min-w-0">
                      <TickerLink ticker={s.ticker} className="text-lead font-semibold text-ink" />
                      <p className="truncate text-note text-muted">{s.name}</p>
                    </div>
                    <div className="max-md:order-last max-md:col-span-2">
                      <MoveBar from={s.current_weight_pct} to={s.post_weight_pct} target={s.target_weight_pct} max={max} />
                      <p className="mt-1.5 text-note text-muted tabular-nums">
                        peso de {formatPct(s.current_weight_pct)} para <strong className="font-semibold text-ink">{formatPct(s.post_weight_pct)}</strong>, meta {formatPct(s.target_weight_pct)}
                      </p>
                    </div>
                    <p className="text-right tabular-nums max-md:hidden">
                      <strong className="block text-lead font-semibold text-ink">{formatBRL(s.suggested_amount_brl)}</strong>
                      <span className="text-note text-muted">{units(s)}</span>
                    </p>
                    <button type="button" onClick={() => onRegisterSuggestion(s)} aria-label={`Lançar compra de ${s.ticker}`} className="btn btn-primary">
                      Lançar
                    </button>
                    <p className="-mt-2 text-body tabular-nums md:hidden">
                      <strong className="font-semibold text-ink">{formatBRL(s.suggested_amount_brl)}</strong> <span className="text-note text-muted">{units(s)}</span>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="border-t border-line-strong/50 pt-3 text-body text-ink tabular-nums">
                Total: <strong className="font-semibold">{formatBRL(result.allocated_brl)}</strong>
                {result.unallocated_brl >= 0.01 && `. Sobram ${formatBRL(result.unallocated_brl)}, que não compram mais uma unidade inteira.`}
              </p>
            </>
          )}
        </div>
      </section>

      {result && plan.length > 0 && (
        <Section title="Como fica cada classe" note={`O patrimônio vai de ${formatBRL(result.current_total_brl)} para ${formatBRL(result.projected_total_brl)}. O trecho colorido é o que o aporte muda, e o traço é a meta.`}>
          <ul className="grid gap-x-10 md:grid-cols-2">
            {result.class_projections.map((c) => (
              <li key={c.asset_class} className="border-t border-line py-3 text-body">
                <p className="mb-2 flex items-baseline justify-between gap-3">
                  <span className="text-ink">{CLASS_SHORT[c.asset_class]}</span>
                  <span className="text-note text-muted tabular-nums">
                    {formatPct(c.current_weight_pct)} para <strong className="text-body font-semibold text-ink">{formatPct(c.post_weight_pct)}</strong>, meta {formatDecimal(c.target_pct, 0)}%
                  </span>
                </p>
                <MoveBar from={c.current_weight_pct} to={c.post_weight_pct} target={c.target_pct} max={classMax} color={CLASS_COLOR[c.asset_class]} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

const units = (s: RebalanceSuggestion) => (s.asset_class === 'renda_fixa' ? '' : `${Number.isInteger(s.estimated_units) ? '' : 'cerca de '}${formatQty(s.estimated_units, s.asset_class)} a ${formatBRL(s.unit_price_brl)}`);

/** What there is, what changes and the target. */
function MoveBar({ from, to, target, max, color = 'var(--accent)' }: { from: number; to: number; target: number; max: number; color?: string }) {
  const place = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div aria-hidden="true" className="relative h-3 bg-line">
      <span className="absolute inset-y-0 left-0 bg-line-strong" style={{ width: place(Math.min(from, to)) }} />
      <span className="grow absolute inset-y-0 min-w-0.5" style={{ left: place(Math.min(from, to)), width: place(Math.abs(to - from)), backgroundColor: color, opacity: to < from ? 0.4 : 1 }} />
      <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `min(${place(target)}, calc(100% - 2px))` }} />
    </div>
  );
}
