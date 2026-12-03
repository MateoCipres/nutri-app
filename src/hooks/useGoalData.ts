import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { averageRealDelta, computeGoalJourney, type DayTotals, type Journey } from '../services/goalProgressMath';
import { sumMacros, type GoalResult } from '../services/nutritionMath';
import type { UserProfile, WorkoutLog } from '../types/nutrition';
import { mergeWorkoutBurn } from '../services/workoutMath';
import { neatForDay } from '../utils/activitySleep';
import { shiftDateKey, toDateKey } from '../utils/helpers';

export interface GoalData {
  today: string;
  currentWeightKg: number;
  totalsByDate: Map<string, DayTotals>;
  /** Balance planificado: objetivo calórico − mantenimiento. */
  plannedDelta: number;
  /** Balance real de los últimos 7 días completos (null si hay menos de 3 días con comidas). */
  realDelta: { avgDelta: number; days: number } | null;
  /** El que se usa para la cuenta regresiva: el real si existe, si no el planificado. */
  journeyDelta: number;
  journeyDeltaSource: 'real' | 'plan';
  journey: Journey | null;
  hasHistoryBefore: boolean;
  yesterdayWaterMl: number;
  /** Entrenos desde el inicio del objetivo (para los hitos). */
  workouts: WorkoutLog[];
  loaded: boolean;
}

/** Peso actual, totales diarios y recorrido hacia el peso objetivo, compartidos por Perfil, Progreso y Hoy. */
export function useGoalData(profile: UserProfile, goals: GoalResult): GoalData {
  const today = toDateKey();
  const yesterday = shiftDateKey(today, -1);
  const weekAgo = shiftDateKey(today, -7);
  const from = profile.goalStartDate && profile.goalStartDate < weekAgo ? profile.goalStartDate : weekAgo;

  const lastWeight = useLiveQuery(() => db.weightLogs.orderBy('date').last(), []);
  const entries = useLiveQuery(() => db.entries.where('date').between(from, today, true, true).toArray(), [from, today]);
  const hasHistoryBefore = useLiveQuery(async () => (await db.entries.where('date').below(today).count()) > 0, [today]);
  const workouts = useLiveQuery(() => db.workoutLogs.where('date').between(from, today, true, true).toArray(), [from, today]);
  const dailySteps = useLiveQuery(() => db.dailySteps.where('date').between(from, today, true, true).toArray(), [from, today]);
  const yesterdayWater = useLiveQuery(() => db.waterLogs.where('date').equals(yesterday).toArray(), [yesterday]);

  return useMemo(() => {
    const mealTotals = new Map<string, DayTotals>();
    const grouped = new Map<string, typeof entries>();
    for (const e of entries ?? []) grouped.set(e.date, [...(grouped.get(e.date) ?? []), e]);
    for (const [date, list] of grouped) {
      const m = sumMacros(list ?? []);
      mealTotals.set(date, { calories: m.calories, protein: m.protein, burned: 0 });
    }
    // Lo quemado en entrenos se suma sólo a días con comidas: los días sin entreno quedan igual.
    const byDate = mergeWorkoutBurn(mealTotals, workouts ?? []);
    // v11: pasos por encima del nivel de actividad (sin los de entrenos ya cargados) suman al gasto real.
    const weightForNeat = lastWeight?.weightKg ?? profile.weightKg;
    for (const s of dailySteps ?? []) {
      const t = byDate.get(s.date);
      if (!t) continue;
      const extra = neatForDay(s.steps, weightForNeat, (workouts ?? []).filter((w) => w.date === s.date), profile.activityLevel).extraKcal;
      if (extra > 0) byDate.set(s.date, { ...t, burned: (t.burned ?? 0) + extra });
    }

    const lastSeven = Array.from({ length: 7 }, (_, i) => shiftDateKey(today, -(i + 1)))
      .map((d) => byDate.get(d))
      .filter((x): x is DayTotals => !!x);
    const realDelta = averageRealDelta(lastSeven, goals.tdee);
    const plannedDelta = goals.targetCalories - goals.tdee;
    const journeyDelta = realDelta?.avgDelta ?? plannedDelta;
    const currentWeightKg = lastWeight?.weightKg ?? profile.weightKg;

    const journey =
      profile.targetWeightKg != null && profile.goalStartDate
        ? computeGoalJourney({
            goalStartDate: profile.goalStartDate,
            goalStartWeightKg: profile.goalStartWeightKg ?? currentWeightKg,
            targetWeightKg: profile.targetWeightKg,
            currentWeightKg,
            dailyCaloricDelta: journeyDelta,
            today,
          })
        : null;

    return {
      today,
      currentWeightKg,
      totalsByDate: byDate,
      plannedDelta,
      realDelta,
      journeyDelta,
      journeyDeltaSource: realDelta ? 'real' : 'plan',
      journey,
      hasHistoryBefore: hasHistoryBefore ?? false,
      yesterdayWaterMl: (yesterdayWater ?? []).reduce((a, w) => a + w.ml, 0),
      workouts: workouts ?? [],
      loaded: entries !== undefined && workouts !== undefined && hasHistoryBefore !== undefined && lastWeight !== undefined,
    };
  }, [entries, workouts, dailySteps, hasHistoryBefore, yesterdayWater, lastWeight, profile, goals, today]);
}
