import { useEffect, useMemo, useRef, useState } from 'react';
import type { HoldingPosition, Pulse } from '../types';
import { formatBRL, formatPct } from '../utils/format';
import { assetHref } from '../utils/navigation';
import { squarify } from '../utils/treemap';
import { Choice, Section } from './Ui';

type Measure = 'dia' | 'total';

/** Change at which the colour is at its strongest. */
const FULL: Record<Measure, number> = { dia: 2, total: 30 };

/** Neutral in the middle: red for a fall, green for a rise. The sign is always written as well. */
function tint(change: number | null, measure: Measure): string {
  if (change === null || change === 0) return 'var(--line)';
  const strength = Math.max(18, Math.min(100, (Math.abs(change) / FULL[measure]) * 100));
  return `color-mix(in oklab, var(${change > 0 ? '--map-up' : '--map-down'}) ${strength.toFixed(0)}%, var(--panel))`;
}

const arrow = (change: number) => (change > 0 ? '▲ ' : change < 0 ? '▼ ' : '');

/** The whole portfolio at a glance: the size is the weight and the colour is the change. */
export function PortfolioMap({ holdings, pulse }: { holdings: HoldingPosition[]; pulse: Pulse | null }) {
  const [measure, setMeasure] = useState<Measure>('dia');
  const [focused, setFocused] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const watch = new ResizeObserver(() => setSize({ w: box.clientWidth, h: box.clientHeight }));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  const byId = useMemo(() => new Map(holdings.map((h) => [h.asset_id, h])), [holdings]);
  const tiles = useMemo(() => squarify(holdings.map((h) => ({ id: h.asset_id, value: h.current_value_brl })), size.w, size.h), [holdings, size]);
  const day = new Map(pulse?.assets.map((a) => [a.asset_id, a]));
  const changeOf = (h: HoldingPosition) => (measure === 'total' ? h.pnl_pct : (day.get(h.asset_id)?.change_pct ?? null));
  const shown = focused !== null ? byId.get(focused) : undefined;
  if (holdings.length === 0) return null;

  return (
    <Section
      title="Mapa da carteira"
      action={
        <Choice
          label="Cor do mapa"
          value={measure}
          onChange={setMeasure}
          options={[
            ['dia', 'Último dia'],
            ['total', 'Desde a compra'],
          ]}
        />
      }
    >
      <div ref={boxRef} className="relative h-72 overflow-hidden rounded-block bg-panel" onMouseLeave={() => setFocused(null)}>
        {tiles.map((t) => {
          const h = byId.get(t.id) as HoldingPosition;
          const change = changeOf(h);
          const small = t.w < 66;
          const named = t.h > 22 && t.w > Math.min(h.ticker.length, 5) * 7.5 + (small ? 12 : 20);
          return (
            <a
              key={t.id}
              href={assetHref(h.ticker)}
              onMouseEnter={() => setFocused(t.id)}
              onFocus={() => setFocused(t.id)}
              onBlur={() => setFocused(null)}
              aria-label={`${h.ticker}, ${formatPct(h.current_weight_pct)} da carteira${change !== null ? `, ${formatPct(change, true)}` : ''}`}
              className={`arrive absolute overflow-hidden border-2 border-ground ${small ? 'p-1' : 'p-2'} text-ink outline-offset-[-3px] transition-[left,top,width,height,background-color] duration-300 hover:brightness-95 dark:hover:brightness-125`}
              style={{ left: t.x, top: t.y, width: t.w, height: t.h, backgroundColor: tint(change, measure) }}
            >
              {named && (
                <span className={`block truncate font-semibold ${t.w > 150 && t.h > 100 ? 'text-lead' : 'text-note'}`}>{h.ticker}</span>
              )}
              {named && t.w > 56 && t.h > (small ? 46 : 54) && change !== null && (
                <span className="block text-note whitespace-nowrap tabular-nums">
                  {t.w > 86 && arrow(change)}
                  {formatPct(change, true)}
                </span>
              )}
            </a>
          );
        })}
      </div>
      <p className="mt-2 flex min-h-5 flex-wrap justify-between gap-x-4 text-note text-muted tabular-nums">
        <span>
          {shown ? (
            <>
              <strong className="font-semibold text-ink">{shown.ticker}</strong> · {formatBRL(shown.current_value_brl)} · {formatPct(shown.current_weight_pct)} da carteira
              {day.has(shown.asset_id) && ` · ${formatPct(day.get(shown.asset_id)?.change_pct ?? 0, true)} no último dia`} · {formatPct(shown.pnl_pct, true)} desde a compra
            </>
          ) : (
            'O tamanho é o peso na carteira. Passe o mouse ou toque para ver os números.'
          )}
        </span>
        <span className="flex items-center gap-1.5">
          −{FULL[measure]}%
          <span
            aria-hidden="true"
            className="h-2 w-24"
            style={{ background: `linear-gradient(to right in oklab, ${tint(-FULL[measure], measure)}, var(--line), ${tint(FULL[measure], measure)})` }}
          />
          +{FULL[measure]}%{measure === 'dia' && ' no último fechamento'}
        </span>
      </p>
    </Section>
  );
}
