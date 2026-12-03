import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import type { DailySleep, DailySteps } from '../types/nutrition';

const clampSteps = (n: number) => Math.min(150000, Math.max(0, Math.round(n)));

/** Fija los pasos del día (una fila por fecha). */
export const setSteps = (date: string, steps: number, source: DailySteps['source'] = 'manual') =>
  db.transaction('rw', db.dailySteps, async () => {
    const cur = await db.dailySteps.where('date').equals(date).first();
    const row = { date, steps: clampSteps(steps), source, updatedAt: Date.now() };
    if (cur?.id != null) await db.dailySteps.update(cur.id, row);
    else await db.dailySteps.add(row);
  });

/** Suma pasos al día en una transacción (dos toques seguidos no se pisan). */
export const addSteps = (date: string, delta: number) =>
  db.transaction('rw', db.dailySteps, async () => {
    const cur = await db.dailySteps.where('date').equals(date).first();
    if (cur?.id != null) await db.dailySteps.update(cur.id, { steps: clampSteps(cur.steps + delta), source: 'manual', updatedAt: Date.now() });
    else await db.dailySteps.add({ date, steps: clampSteps(delta), source: 'manual', updatedAt: Date.now() });
  });

/** Fija las horas dormidas la noche que termina en `date`. */
export const setSleep = (date: string, hours: number, source: DailySleep['source'] = 'manual') =>
  db.transaction('rw', db.dailySleep, async () => {
    if (!(hours >= 0 && hours <= 20)) throw new Error('Horas de sueño inválidas.');
    const cur = await db.dailySleep.where('date').equals(date).first();
    const row = { date, hours: Math.round(hours * 100) / 100, source, updatedAt: Date.now() };
    if (cur?.id != null) await db.dailySleep.update(cur.id, row);
    else await db.dailySleep.add(row);
  });

/** Pasos y sueño de un día (undefined = cargando, null = sin registro). */
export function useDayActivity(date: string) {
  return useLiveQuery(async () => {
    const [steps, sleep] = await Promise.all([db.dailySteps.where('date').equals(date).first(), db.dailySleep.where('date').equals(date).first()]);
    return { steps: steps ?? null, sleep: sleep ?? null };
  }, [date]);
}
