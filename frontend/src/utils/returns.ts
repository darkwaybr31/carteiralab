import type { MonthlyReturnItem } from '../types';

export interface ReturnYear {
  year: number;
  /** January first; null where there is no data. */
  months: Array<MonthlyReturnItem | null>;
  /** Of the months above, one on top of the other. */
  total: { return_pct: number; cdi_pct: number; ibov_pct: number };
}

const compound = (values: number[]) => (values.reduce((acc, v) => acc * (1 + v / 100), 1) - 1) * 100;

/** Newest year first. */
export function yearsOf(items: MonthlyReturnItem[]): ReturnYear[] {
  const byYear = new Map<number, Array<MonthlyReturnItem | null>>();
  for (const item of items) {
    const [year, month] = item.month.split('-').map(Number);
    const months = byYear.get(year) ?? Array<MonthlyReturnItem | null>(12).fill(null);
    months[month - 1] = item;
    byYear.set(year, months);
  }
  return [...byYear]
    .sort(([a], [b]) => b - a)
    .map(([year, months]) => {
      const known = months.filter((m) => m !== null);
      return {
        year,
        months,
        total: {
          return_pct: compound(known.map((m) => m.return_pct)),
          cdi_pct: compound(known.map((m) => m.cdi_pct)),
          ibov_pct: compound(known.map((m) => m.ibov_pct)),
        },
      };
    });
}

export interface Step {
  label: string;
  value: number;
  /** Ends of the bar, in percent of the width. */
  from: number;
  to: number;
}

/** Each part starts where the one before it ended; the last one is the sum, from zero. */
export function cascade(parts: Array<{ label: string; value: number }>, totalLabel: string): { steps: Step[]; zero: number } {
  let at = 0;
  const raw = parts.map(({ label, value }) => {
    const start = at;
    at += value;
    return { label, value, start, end: at };
  });
  raw.push({ label: totalLabel, value: at, start: 0, end: at });
  const edges = [0, ...raw.flatMap((r) => [r.start, r.end])];
  const low = Math.min(...edges);
  const span = Math.max(...edges) - low || 1;
  const place = (v: number) => ((v - low) / span) * 100;
  return {
    steps: raw.map((r) => ({ label: r.label, value: r.value, from: place(Math.min(r.start, r.end)), to: place(Math.max(r.start, r.end)) })),
    zero: place(0),
  };
}

/** Round marks that cover the values, from the lowest to the highest. */
export function niceTicks(low: number, high: number, about = 5): number[] {
  const rough = (high - low || 1) / about;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((s) => s >= rough) as number;
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(6)));
}

/** Moves labels apart so that none covers another, keeping their order and staying inside the height. */
export function spread(wanted: number[], gap: number, height: number): number[] {
  const order = wanted.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  order.forEach((item, k) => {
    if (k > 0) item.y = Math.max(item.y, order[k - 1].y + gap);
  });
  for (let k = order.length - 1; k >= 0; k--) {
    order[k].y = Math.min(order[k].y, height - (order.length - 1 - k) * gap);
  }
  const result = [...wanted];
  for (const { y, i } of order) result[i] = y;
  return result;
}
