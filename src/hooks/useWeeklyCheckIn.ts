import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { CHECKIN_WINDOW_DAYS, weeklyCheckIn, type CheckInResult } from '../utils/adaptiveMetabolism';
import { resolveTargets, type GoalResult } from '../services/nutritionMath';
import { shiftDateKey, toDateKey } from '../utils/helpers';
import type { CheckInRecord } from '../types/nutrition';

/** Datos del check-in semanal (últimos 14 días de comidas, todos los pesajes y el último check-in). */
export function useWeeklyCheckIn(goals: GoalResult): { result: CheckInResult; last: CheckInRecord | null } | null {
  const today = toDateKey();
  const from = shiftDateKey(today, -(CHECKIN_WINDOW_DAYS - 1));
  const data = useLiveQuery(async () => {
    const [entries, weights, last] = await Promise.all([
      db.entries.where('date').between(from, today, true, true).toArray(),
      db.weightLogs.orderBy('date').toArray(),
      db.checkIns.orderBy('date').last(),
    ]);
    const byDay = new Map<string, number>();
    for (const e of entries) byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.calories);
    return { intakeByDay: [...byDay].map(([date, calories]) => ({ date, calories })), weights, last: last ?? null };
  }, [from, today]);
  if (!data) return null;
  return {
    last: data.last,
    result: weeklyCheckIn({
      today,
      intakeByDay: data.intakeByDay,
      weights: data.weights,
      currentTarget: goals.targetCalories,
      formulaTdee: goals.tdee,
      tmb: goals.tmb,
      lastCheckInDate: data.last?.date ?? null,
    }),
  };
}

/** Aplica (o no) el ajuste del check-in: guarda el historial y, si corresponde, fija la meta nueva a mano. */
export async function resolveCheckIn(result: Extract<CheckInResult, { available: true }>, apply: boolean): Promise<void> {
  const today = toDateKey();
  await db.transaction('rw', db.profile, db.checkIns, async () => {
    const profile = await db.profile.get(1);
    if (!profile) return;
    const t = resolveTargets(profile);
    if (apply && result.adjustment !== 0) {
      // El ajuste va a carbohidratos: proteínas y grasas se mantienen.
      await db.profile.update(1, {
        manualOverride: true,
        targetCalories: t.targetCalories + result.adjustment,
        targetProtein: t.targetProtein,
        targetFat: t.targetFat,
        targetCarbs: Math.max(50, t.targetCarbs + Math.round(result.adjustment / 4)),
      });
    }
    await db.checkIns.add({
      date: today,
      daysLogged: result.daysLogged,
      avgIntake: result.avgIntake,
      kgPerWeek: result.kgPerWeek,
      estimatedTdee: result.estimatedTdee,
      previousTarget: t.targetCalories,
      adjustment: apply ? result.adjustment : 0,
      decision: apply && result.adjustment !== 0 ? 'aplicado' : 'mantenido',
      createdAt: Date.now(),
    });
  });
}
