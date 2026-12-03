import { Dumbbell } from 'lucide-react';
import { evaluateDailyBalance, fiberTargetFor, type BalanceStatus, type GoalResult } from '../../services/nutritionMath';
import type { Macros } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';

interface DailySummaryCardProps {
  consumed: Macros;
  goals: GoalResult;
  /** kcal extra del ciclado calórico (día con entreno registrado); ya incluidas en goals. */
  trainingExtra?: number;
}

export const BADGE_STYLES: Record<BalanceStatus, string> = {
  sin_datos: 'bg-surfaceHover border-line text-creamMuted',
  deficit: 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300',
  mantenimiento: 'bg-[#F5B700]/15 border-[#F5B700]/40 text-[#F5B700]',
  superavit: 'bg-amber-950/60 border-amber-500/50 text-amber-300',
};

function ProgressBar({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-3 w-full overflow-hidden rounded-full bg-surfaceHover"
    >
      <div className={`h-full rounded-full transition-[width] duration-500 ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function DailySummaryCard({ consumed, goals, trainingExtra = 0 }: DailySummaryCardProps) {
  const fiberTarget = fiberTargetFor(goals.targetCalories - trainingExtra);
  const fiber = consumed.fiber ?? 0;
  const balance = evaluateDailyBalance(consumed.calories, goals.tdee);
  const remaining = goals.targetCalories - consumed.calories;

  return (
    <section className="card p-4" aria-label="Resumen del día">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">Calorías</p>
          <p className="mt-1 leading-none tabular-nums">
            <span className="text-[32px] font-extrabold text-cream">{consumed.calories}</span>
            <span className="ml-1 text-sm font-semibold text-creamMuted">/ {goals.targetCalories} kcal</span>
          </p>
        </div>
        <p className="shrink-0 text-right text-sm text-creamMuted">
          {remaining >= 0 ? (
            <>
              Te quedan
              <br />
              <span className="text-base font-bold text-golden tabular-nums">{remaining} kcal</span>
            </>
          ) : (
            <>
              Te pasaste
              <br />
              <span className="text-base font-bold text-amber-300 tabular-nums">{Math.abs(remaining)} kcal</span>
            </>
          )}
        </p>
      </div>

      <div className="mt-3">
        <ProgressBar value={consumed.calories} max={goals.targetCalories} color="bg-golden" label="Progreso de calorías" />
      </div>
      {trainingExtra > 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-golden">
          <Dumbbell size={14} className="shrink-0" /> Día de entreno: +{trainingExtra} kcal (en carbohidratos)
        </p>
      )}

      <div className="mt-4">
        <div className="mb-1 flex items-baseline justify-between text-sm">
          <span className="font-semibold text-cream">Proteínas</span>
          <span className="tabular-nums text-creamMuted">
            <span className="font-bold text-cream">{fmt(consumed.protein)}</span> / {goals.targetProtein} g
          </span>
        </div>
        <ProgressBar value={consumed.protein} max={goals.targetProtein} color="bg-cream" label="Progreso de proteínas" />
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-surfaceHover px-3 py-2">
          <dt className="text-xs text-creamMuted">Carbohidratos</dt>
          <dd className="tabular-nums">
            <span className="font-bold text-cream">{fmt(consumed.carbs)}</span>
            <span className="text-creamMuted"> / {goals.targetCarbs} g</span>
          </dd>
        </div>
        <div className="rounded-xl bg-surfaceHover px-3 py-2">
          <dt className="text-xs text-creamMuted">Grasas</dt>
          <dd className="tabular-nums">
            <span className="font-bold text-cream">{fmt(consumed.fat)}</span>
            <span className="text-creamMuted"> / {goals.targetFat} g</span>
          </dd>
        </div>
      </dl>

      <div className="mt-3">
        <div className="mb-1 flex items-baseline justify-between text-xs">
          <span className="font-semibold text-cream">Fibra</span>
          <span className="tabular-nums text-creamMuted">
            <span className="font-bold text-cream">{fmt(fiber)}</span> / {fiberTarget} g
          </span>
        </div>
        <ProgressBar value={fiber} max={fiberTarget} color="bg-creamMuted" label="Progreso de fibra" />
      </div>

      <div className={`mt-4 rounded-2xl border px-3 py-2 ${BADGE_STYLES[balance.status]}`} aria-live="polite">
        <p className="text-sm font-bold leading-snug">{balance.title}</p>
        <p className="text-xs opacity-90">
          {balance.subtitle} · Mantenimiento: {goals.tdee} kcal
        </p>
      </div>
    </section>
  );
}
