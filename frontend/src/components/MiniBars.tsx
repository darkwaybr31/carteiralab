import { toneOf } from '../utils/format';

export interface MiniBar {
  label: string;
  value: number | null;
  /** Written beside the bar. */
  text: string;
  title?: string;
}

const TEXT = 20;

/** A few bars around zero, each with its number. Red and green tell the sign, which is written too; `plain` uses one colour. */
export function MiniBars({ label, items, height = 128, minWidth, plain = false }: { label: string; items: MiniBar[]; height?: number; minWidth?: string; plain?: boolean }) {
  const values = items.map((i) => i.value ?? 0);
  const [high, low] = [Math.max(0, ...values), Math.min(0, ...values)];
  const span = high - low || 1;
  const size = (v: number) => (Math.abs(v) / span) * height;
  const zero = size(high) + TEXT;
  return (
    <div className="min-w-0 overflow-x-auto">
      <ul aria-label={label} className="grid" style={{ minWidth, gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const value = item.value ?? 0;
          const bar = value === 0 ? 0 : Math.max(2, size(value));
          return (
            <li key={item.label} title={item.title} className="text-center text-note text-muted">
              <div className="relative" style={{ height: height + TEXT * (low < 0 ? 2 : 1) }}>
                <span className="absolute inset-x-0 border-t border-line-strong" style={{ top: zero }} />
                {value !== 0 && (
                  <>
                    <span
                      className={`absolute inset-x-1 ${value > 0 ? 'rounded-t-xs' : 'rounded-b-xs'}`}
                      style={{ height: bar, top: value > 0 ? zero - bar : zero + 1, backgroundColor: value < 0 ? 'var(--map-down)' : plain ? 'var(--accent)' : 'var(--map-up)' }}
                    />
                    <span
                      className={`absolute inset-x-0 whitespace-nowrap tabular-nums ${plain && value > 0 ? 'text-ink' : toneOf(value)}`}
                      style={{ top: value > 0 ? zero - bar - TEXT + 1 : zero + bar + 2 }}
                    >
                      {item.text}
                    </span>
                  </>
                )}
              </div>
              {item.label}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
