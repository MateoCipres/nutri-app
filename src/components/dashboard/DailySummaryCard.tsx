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
  deficit: 'bg-safe border-safe-ink/25 text-safe-ink',
  mantenimiento: 'bg-golden/15 border-golden/40 text-accent',
  superavit: 'bg-caution border-caution-ink/25 text-caution-ink',
};

/** Barra fina de 6 px (relleno con scaleX: sólo transform). */
function ProgressBar({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-1.5 w-full overflow-hidden rounded-full bg-track"
    >
      <div className={`kc-bar h-full w-full rounded-full ${color}`} style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  );
}

const num = (n: number) => Math.round(n).toLocaleString('es-AR');

/** Una columna de la tira de macros: nombre arriba, consumido / meta abajo. */
function MacroCol({ label, value, goal, unit = 'g' }: { label: string; value: number; goal: number; unit?: string }) {
  return (
    <div className="min-w-0 px-3 first:pl-0 last:pr-0">
      <dt className="mb-0.5 text-xs text-creamMuted">{label}</dt>
      <dd className="truncate text-sm font-bold tabular-nums text-cream">
        {fmt(value)} <span className="font-normal text-creamMuted">/ {goal}{unit}</span>
      </dd>
    </div>
  );
}

/** Héroe de Hoy (modo Normal): balance calórico directo sobre la página, tira de macros y un renglón de detalle. */
export function DailySummaryCard({ consumed, goals, trainingExtra = 0 }: DailySummaryCardProps) {
  const fiberTarget = fiberTargetFor(goals.targetCalories - trainingExtra);
  const fiber = consumed.fiber ?? 0;
  const balance = evaluateDailyBalance(consumed.calories, goals.tdee);
  const remaining = goals.targetCalories - consumed.calories;

  return (
    <section className="pt-1" aria-label="Resumen del día">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-creamMuted">Balance calórico</span>
        <span className={`text-xs font-semibold tabular-nums ${remaining >= 0 ? 'text-accent' : 'text-caution-ink'}`}>
          {remaining >= 0 ? `Quedan ${num(remaining)} kcal` : `Te pasaste ${num(-remaining)} kcal`}
        </span>
      </div>
      <p className="mb-3 flex items-baseline gap-1.5 tabular-nums">
        <span className="text-[42px] font-bold leading-none tracking-tight text-cream">{num(consumed.calories)}</span>
        <span className="text-sm text-creamMuted">/ {num(goals.targetCalories)} kcal</span>
      </p>
      <ProgressBar value={consumed.calories} max={goals.targetCalories} color="bg-golden" label="Progreso de calorías" />
      {trainingExtra > 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-accent">
          <Dumbbell size={14} className="shrink-0" /> Día de entreno: +{trainingExtra} kcal (en carbohidratos)
        </p>
      )}

      <dl className="mt-5 grid grid-cols-3 divide-x divide-line border-y border-line py-3.5">
        <MacroCol label="Proteínas" value={consumed.protein} goal={goals.targetProtein} />
        <MacroCol label="Carbos" value={consumed.carbs} goal={goals.targetCarbs} />
        <MacroCol label="Grasas" value={consumed.fat} goal={goals.targetFat} />
      </dl>

      <p className="mt-2 text-xs leading-relaxed text-creamMuted tabular-nums" aria-live="polite">
        <span className={`font-semibold ${BALANCE_TEXT[balance.status]}`}>{balance.title}</span>
        {' · '}Fibra {fmt(fiber)} / {fiberTarget} g · Mantenimiento {num(goals.tdee)} kcal
      </p>
    </section>
  );
}

const BALANCE_TEXT: Record<BalanceStatus, string> = {
  sin_datos: 'text-creamMuted',
  deficit: 'text-safe-ink',
  mantenimiento: 'text-accent',
  superavit: 'text-caution-ink',
};
