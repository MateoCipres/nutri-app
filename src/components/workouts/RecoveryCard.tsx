import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BedDouble, Check, Droplet, Flame, HeartPulse, PencilLine, Trash2, Utensils } from 'lucide-react';
import { db } from '../../db/database';
import {
  analyzeWorkout,
  carbFoodSuggestions,
  formatDuration,
  proteinFoodSuggestions,
  recipeAndSupplementSuggestions,
  ZONE_LABELS,
  ZONE_RANGES,
  type FoodSuggestion,
} from '../../services/workoutMath';
import type { FoodItem, SavedRecipe, Supplement, UserProfile, WorkoutLog } from '../../types/nutrition';
import { currentTimeHHmm, relativeDayLabel, shiftDateKey } from '../../utils/helpers';
import { adjustRestForSleep, sleepImpact } from '../../utils/sleepRecoveryImpact';
import { formatSleep } from '../../utils/activitySleep';

interface RecoveryCardProps {
  workout: WorkoutLog;
  profile: UserProfile;
  weightKg: number;
  foods: FoodItem[];
  recipes: SavedRecipe[];
  supplements: Supplement[];
  onEdit: () => void;
  onDelete: () => void;
}

const num = (n: number) => String(n).replace('.', ',');

function hoursFrom(w: WorkoutLog, hours: number): string {
  const [h, m] = (w.startTime ?? '12:00').split(':').map(Number);
  const endMin = h * 60 + m + w.durationMin + hours * 60;
  const dayShift = Math.floor(endMin / 1440);
  const mins = endMin % 1440;
  const day = relativeDayLabel(shiftDateKey(w.date, dayShift));
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

function SuggestionList({ title, items }: { title: string; items: FoodSuggestion[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">{title}</p>
      <ul className="mt-1 divide-y divide-line">
        {items.map((s) => (
          <li key={s.key} className="flex items-baseline justify-between gap-2 py-1.5 text-sm">
            <span className="min-w-0 truncate text-cream">
              {s.name} <span className="text-creamMuted">· {s.amountLabel}</span>
            </span>
            <span className="shrink-0 text-xs text-creamMuted tabular-nums">
              P {s.protein} · C {s.carbs} · {s.calories} kcal
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Recuperación de un entreno: descanso, agua extra y comida post-entreno con alimentos de la base. */
export function RecoveryCard({ workout, profile, weightKg, foods, recipes, supplements, onEdit, onDelete }: RecoveryCardProps) {
  const a = useMemo(() => analyzeWorkout(workout, { age: profile.age, weightKg }), [workout, profile.age, weightKg]);
  const waterLog = useLiveQuery(async () => (workout.waterLogId != null ? (await db.waterLogs.get(workout.waterLogId)) ?? null : null), [workout.waterLogId]);
  const waterAdded = waterLog != null;
  // Sueño: la noche siguiente al entreno si ya está cargada; si no, la anterior.
  const sleep = useLiveQuery(
    async () => (await db.dailySleep.where('date').between(workout.date, shiftDateKey(workout.date, 1), true, true).toArray()).sort((x, y) => y.date.localeCompare(x.date))[0] ?? null,
    [workout.date],
  );
  const impact = sleep ? sleepImpact(sleep.hours) : null;
  const rest = adjustRestForSleep(a.rest, impact);

  const proteinFoods = useMemo(() => proteinFoodSuggestions(foods, a.post.suggestedProtein), [foods, a.post.suggestedProtein]);
  const combos = useMemo(
    () => recipeAndSupplementSuggestions(recipes, supplements, a.post.suggestedProtein, a.post.suggestedCarbs),
    [recipes, supplements, a.post.suggestedProtein, a.post.suggestedCarbs],
  );
  const carbFoods = useMemo(
    () =>
      carbFoodSuggestions(foods, a.post.suggestedCarbs, 3, recipes).filter(
        (c) => !proteinFoods.some((p) => p.key === c.key) && !combos.some((p) => p.key === c.key),
      ),
    [foods, recipes, a.post.suggestedCarbs, proteinFoods, combos],
  );

  async function addWater() {
    if (waterAdded || a.waterMl <= 0) return;
    await db.transaction('rw', db.waterLogs, db.workoutLogs, async () => {
      const id = await db.waterLogs.add({ date: workout.date, time: currentTimeHHmm(), ml: a.waterMl });
      await db.workoutLogs.update(workout.id!, { waterLogId: id });
    });
  }

  return (
    <section className="card space-y-4 p-4" aria-label="Recuperación del entreno">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">Recuperación · {relativeDayLabel(workout.date)}</p>
          <h2 className="text-lg font-bold leading-tight text-cream">{a.activity.label}</h2>
          {workout.notes && <p className="break-words text-base font-semibold text-cream">{workout.notes}</p>}
          <p className="text-sm text-creamMuted tabular-nums">
            {formatDuration(workout.durationMin)} · {workout.caloriesBurned} kcal {workout.caloriesSource === 'reloj' ? 'del reloj' : 'estimadas (MET)'} · esfuerzo {workout.rpe}/10
          </p>
        </div>
        <button type="button" onClick={onEdit} aria-label="Editar entreno" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover">
          <PencilLine size={18} />
        </button>
        <button type="button" onClick={onDelete} aria-label="Borrar entreno" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover">
          <Trash2 size={18} />
        </button>
      </div>

      <div className="rounded-xl bg-charcoal p-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-cream">
          <HeartPulse size={18} className="text-golden" /> Zona {ZONE_LABELS[a.zone].toLowerCase()}
          <span className="text-xs font-normal text-creamMuted">({ZONE_RANGES[a.zone]} FCmáx)</span>
        </p>
        <p className="mt-1 text-xs text-creamMuted tabular-nums">
          {a.zoneSource === 'fc'
            ? `Promedio ${workout.avgHr} bpm = ${a.avgPct}% de ${a.hrMax} bpm (Tanaka)${a.maxPct != null ? ` · Máx. ${workout.maxHr} bpm = ${a.maxPct}%` : ''}`
            : `Sin FC cargada: zona estimada por tu esfuerzo percibido (${workout.rpe}/10).`}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-line p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-creamMuted">
            <BedDouble size={14} /> Descanso
          </p>
          <p className="text-2xl font-extrabold text-golden tabular-nums">{rest.label}</p>
          <p className="text-xs text-creamMuted">Listo desde: {hoursFrom(workout, rest.minHours)}</p>
        </div>
        <div className="rounded-xl border border-line p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-creamMuted">
            <Droplet size={14} /> Agua extra
          </p>
          <p className="text-2xl font-extrabold text-golden tabular-nums">{a.waterMl} ml</p>
          <p className="text-xs text-creamMuted">≈ 1,2 ml por kcal quemada</p>
        </div>
      </div>
      <p className="-mt-2 text-xs leading-snug text-creamMuted">{a.rest.reason}</p>
      {impact && impact.level !== 'optima' && (
        <p className={`-mt-2 rounded-xl border bg-charcoal p-2 text-xs leading-snug text-cream ${impact.level === 'insuficiente' ? 'border-amber-600' : 'border-golden/60'}`}>
          {impact.emoji} {impact.label}: dormiste {formatSleep(impact.hours)}.{' '}
          {rest.extra ? `Sumamos ${impact.extraRestHours[0]}–${impact.extraRestHours[1]} h de recuperación a los músculos trabajados.` : impact.training}
        </p>
      )}

      <button type="button" className={`${waterAdded ? 'btn-secondary' : 'btn-primary'} w-full`} onClick={addWater} disabled={waterAdded || a.waterMl <= 0}>
        {waterAdded ? <Check size={18} /> : <Droplet size={18} />}
        {waterAdded ? `${a.waterMl} ml sumados al agua de ${relativeDayLabel(workout.date).toLowerCase()}` : `Sumar ${a.waterMl} ml al agua de ${relativeDayLabel(workout.date).toLowerCase()}`}
      </button>

      <div className="space-y-3 rounded-xl bg-charcoal p-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-cream">
          <Utensils size={18} className="text-golden" /> Comida post-entreno
        </p>
        <div className="grid grid-cols-2 gap-2 text-center tabular-nums">
          <div>
            <p className="text-xs text-creamMuted">Proteína</p>
            <p className="text-lg font-bold text-cream">
              {a.post.protein.min}–{a.post.protein.max} g
            </p>
            <p className="text-[11px] text-creamMuted">0,3–0,4 g/kg</p>
          </div>
          <div>
            <p className="text-xs text-creamMuted">Carbohidratos</p>
            <p className="text-lg font-bold text-cream">~{a.post.suggestedCarbs} g</p>
            <p className="text-[11px] text-creamMuted">
              {num(a.post.carbsPerKg)} g/kg (rango {a.post.carbs.min}–{a.post.carbs.max} g)
            </p>
          </div>
        </div>
        <SuggestionList title="Listo para comer" items={combos} />
        <SuggestionList title={`Proteína (~${a.post.suggestedProtein} g)`} items={proteinFoods} />
        <SuggestionList title={`Carbohidratos (~${a.post.suggestedCarbs} g)`} items={carbFoods} />
        {!combos.length && !proteinFoods.length && !carbFoods.length && (
          <p className="text-sm text-creamMuted">Cargá alimentos en la Base para ver sugerencias con lo que tenés.</p>
        )}
        <p className="text-[11px] leading-snug text-creamMuted">Ideal dentro de las 2 h. Más carbohidratos cuanto más largo e intenso fue el entreno.</p>
      </div>

      <p className="flex items-center gap-1.5 text-xs text-creamMuted">
        <Flame size={14} className="text-golden" /> Las {workout.caloriesBurned} kcal se suman a tu balance real de {relativeDayLabel(workout.date).toLowerCase()} si ese día tiene comidas cargadas.
      </p>
    </section>
  );
}
