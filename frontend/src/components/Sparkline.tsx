/** Shape of the last months. The number that goes with it is always written beside. */
export function Sparkline({ values, width = 84, height = 26 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const range = high - low || 1;
  const points = values.map((v, i) => [(i / (values.length - 1)) * (width - 6) + 2, height - 3 - ((v - low) / range) * (height - 6)] as const);
  const [endX, endY] = points[points.length - 1];
  return (
    <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="inline-block overflow-visible">
      <polyline points={points.map((p) => p.map((n) => n.toFixed(1)).join()).join(' ')} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={endX} cy={endY} r="2.5" fill="var(--accent)" />
    </svg>
  );
}
