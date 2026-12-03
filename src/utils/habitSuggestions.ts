import type { MealEntry, MealStage } from '../types/nutrition';
import { normalizeText } from './foodSearch';
import { shiftDateKey } from './helpers';

export interface HabitualMeal {
  stage: MealStage;
  /** Cuántos días de los últimos 14 comiste exactamente esta combinación. */
  timesSeen: number;
  /** Registros del día más reciente con esa combinación (se copian tal cual, con sus cantidades). */
  entries: MealEntry[];
  names: string[];
  calories: number;
}

export const HABIT_WINDOW_DAYS = 14;

/**
 * Combinación de alimentos más repetida en esa etapa en los últimos 14 días (sin contar el día que se mira).
 * Necesita repetirse al menos 2 veces. Empates: gana la más reciente.
 */
export function findHabitualMeal(entries: MealEntry[], stage: MealStage, today: string): HabitualMeal | null {
  const from = shiftDateKey(today, -HABIT_WINDOW_DAYS);
  const byDay = new Map<string, MealEntry[]>();
  for (const e of entries) {
    if (e.stage !== stage || e.supplementLogId || e.date < from || e.date >= today) continue;
    const list = byDay.get(e.date) ?? [];
    list.push(e);
    byDay.set(e.date, list);
  }
  const groups = new Map<string, { count: number; latestDate: string; latest: MealEntry[] }>();
  for (const [date, list] of byDay) {
    const key = [...new Set(list.map((e) => normalizeText(e.foodName)))].sort().join('|');
    const g = groups.get(key) ?? { count: 0, latestDate: '', latest: [] };
    g.count++;
    if (date > g.latestDate) {
      g.latestDate = date;
      g.latest = list;
    }
    groups.set(key, g);
  }
  let best: { count: number; latestDate: string; latest: MealEntry[] } | null = null;
  for (const g of groups.values()) {
    if (g.count < 2) continue;
    if (!best || g.count > best.count || (g.count === best.count && g.latestDate > best.latestDate)) best = g;
  }
  if (!best) return null;
  const sorted = [...best.latest].sort((a, b) => a.time.localeCompare(b.time));
  return {
    stage,
    timesSeen: best.count,
    entries: sorted,
    names: sorted.map((e) => e.foodName),
    calories: sorted.reduce((a, e) => a + e.calories, 0),
  };
}

/** Copia registros a otra fecha/etapa: sin id ni vínculo con suplementos. */
export function cloneEntries(list: MealEntry[], date: string, stage: MealStage | null, time?: string): MealEntry[] {
  return list
    .filter((e) => !e.supplementLogId)
    .map(({ id: _id, supplementLogId: _s, ...rest }) => ({ ...rest, date, stage: stage ?? rest.stage, time: time ?? rest.time }));
}
