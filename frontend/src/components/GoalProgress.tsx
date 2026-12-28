import type { Goal } from '../types';

export const GOAL_STATUS: Record<Goal['status'], { label: string }> = {
  alcancada: { label: 'Alcançada' },
  no_ritmo: { label: 'No ritmo' },
  abaixo: { label: 'Abaixo do ritmo' },
  vencida: { label: 'Prazo passou' },
};

/** Progress as a ring, with the number inside. */
export function GoalRing({ goal }: { goal: Goal }) {
  const length = 2 * Math.PI * 20;
  return (
    <svg
      role="progressbar"
      aria-label={`Progresso da meta ${goal.name}`}
      aria-valuenow={goal.progress_pct}
      aria-valuemin={0}
      aria-valuemax={100}
      viewBox="0 0 48 48"
      className="h-14 w-14 shrink-0"
    >
      <circle cx="24" cy="24" r="20" fill="none" stroke="var(--line)" strokeWidth="5" />
      <circle
        cx="24"
        cy="24"
        r="20"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="5"
        strokeDasharray={`${(length * goal.progress_pct) / 100} ${length}`}
        transform="rotate(-90 24 24)"
      />
      <text x="24" y="28" textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--ink)">
        {Math.round(goal.progress_pct)}%
      </text>
    </svg>
  );
}
