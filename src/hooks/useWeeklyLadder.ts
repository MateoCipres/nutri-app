import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { cyclingExtra, sumMacros, type GoalResult } from '../services/nutritionMath';
import type { DayFlag, UserProfile } from '../types/nutrition';
import { shiftDateKey, toDateKey } from '../utils/helpers';
import { weekStart, weeklyLadder, type LadderResult } from '../utils/weeklyBalanceLadder';

/** Marca o desmarca un flag de un día (pausa de la Escalera, fuera de casa) sin pisar los otros. */
export const setDayFlag = (date: string, patch: Partial<Omit<DayFlag, 'id' | 'date'>>) =>
  db.transaction('rw', db.dayFlags, async () => {
    const cur = await db.dayFlags.where('date').equals(date).first();
    if (cur?.id != null) await db.dayFlags.update(cur.id, patch);
    else await db.dayFlags.add({ date, ...patch });
  });

export function useDayFlag(date: string): DayFlag | null | undefined {
  return useLiveQuery(async () => (await db.dayFlags.where('date').equals(date).first()) ?? null, [date]);
}

/** Sistema Escalera de la semana en curso (lunes a domingo), con el ciclado de cada día con entreno. */
export function useWeeklyLadder(profile: UserProfile | undefined, goals: GoalResult | null): LadderResult | null {
  const today = toDateKey();
  const monday = weekStart(today);
  const sunday = shiftDateKey(monday, 6);
  const data = useLiveQuery(async () => {
    const [entries, workouts, flags] = await Promise.all([
      db.entries.where('date').between(monday, today, true, false).toArray(),
      db.workoutLogs.where('date').between(monday, today, true, false).toArray(),
      db.dayFlags.where('date').between(monday, sunday, true, true).toArray(),
    ]);
    return { entries, workouts, flags };
  }, [monday, sunday, today]);

  return useMemo(() => {
    if (!data || !profile || !goals || profile.appMode === 'recetada') return null;
    const grouped = new Map<string, typeof data.entries>();
    for (const e of data.entries) grouped.set(e.date, [...(grouped.get(e.date) ?? []), e]);
    const intakeByDate = new Map([...grouped].map(([date, list]) => {
      const m = sumMacros(list);
      return [date, { calories: m.calories, protein: m.protein }];
    }));
    const extra = cyclingExtra(goals.targetCalories, profile.calorieCycling);
    const extraTargetByDate = new Map(extra ? [...new Set(data.workouts.map((w) => w.date))].map((d) => [d, extra] as [string, number]) : []);
    return weeklyLadder({
      today,
      goalType: profile.goalType,
      targetCalories: goals.targetCalories,
      targetProtein: goals.targetProtein,
      tmb: goals.tmb,
      intakeByDate,
      extraTargetByDate,
      pausedDates: new Set(data.flags.filter((f) => f.ladderPaused).map((f) => f.date)),
      goalStartDate: profile.goalStartDate,
    });
  }, [data, profile, goals, today]);
}
