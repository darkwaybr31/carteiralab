import type { Goal } from '../types';

export const GOAL_STATUS: Record<Goal['status'], { label: string; style: string }> = {
  alcancada: { label: 'Alcançada', style: 'bg-emerald-50 text-emerald-700' },
  no_ritmo: { label: 'No ritmo', style: 'bg-blue-50 text-blue-700' },
  abaixo: { label: 'Abaixo do ritmo', style: 'bg-amber-50 text-amber-700' },
  vencida: { label: 'Prazo passou', style: 'bg-rose-50 text-rose-700' },
};

export function GoalProgress({ goal }: { goal: Goal }) {
  return (
    <div
      role="progressbar"
      aria-label={`Progresso da meta ${goal.name}`}
      aria-valuenow={goal.progress_pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-2 overflow-hidden rounded-full bg-slate-200"
    >
      <div
        className={`h-full rounded-full ${goal.status === 'alcancada' ? 'bg-emerald-500' : 'bg-blue-600'}`}
        style={{ width: `${goal.progress_pct}%` }}
      />
    </div>
  );
}
