/** Neutral in the middle: red for a fall, green for a rise. The sign must always be written as well. */
export function tint(change: number | null, full: number): string {
  if (change === null || change === 0) return 'var(--line)';
  const strength = Math.max(18, Math.min(100, (Math.abs(change) / full) * 100));
  return `color-mix(in oklab, var(${change > 0 ? '--map-up' : '--map-down'}) ${strength.toFixed(0)}%, var(--panel))`;
}
