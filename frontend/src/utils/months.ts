export const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** 2026-09 -> set/26 */
export const monthName = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym}/${ym.slice(2, 4)}`;

/** The last months up to the given day, oldest first: 2026-01, 2026-02... */
export function lastMonths(today: Date, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() - (count - 1 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

/** Money put in by purchases, less what came out by sales, in each month. */
export function netByMonth(items: Array<{ trade_date: string; tx_type: string; total_brl: number }>, months: string[]): number[] {
  const at = new Map(months.map((m, i) => [m, i]));
  const out = months.map(() => 0);
  for (const { trade_date, tx_type, total_brl } of items) {
    const i = at.get(trade_date.slice(0, 7));
    if (i === undefined) continue;
    if (tx_type === 'buy') out[i] += total_brl;
    else if (tx_type === 'sell') out[i] -= total_brl;
  }
  return out;
}
