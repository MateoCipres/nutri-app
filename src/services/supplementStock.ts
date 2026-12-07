import { db } from '../db/database';
import type { Supplement, SupplementLog } from '../types/nutrition';
import { syncSupplementDiaryEntry } from './supplementDiary';

/** Alerta de reposición: 7 tomas o menos (≈ una semana de autonomía con 1 toma diaria). */
export const STOCK_ALERT_SERVINGS = 7;

/** Tomas que rinde un envase: contenido ÷ dosis por toma (redondeado hacia abajo). */
export function servingsFromPackage(packageAmount: number, dosePerServing: number): number {
  if (!(packageAmount > 0) || !(dosePerServing > 0)) return 0;
  return Math.floor(packageAmount / dosePerServing + 1e-9);
}

/** Aplica ±1 toma sin bajar de 0. Sin stock cargado, no hace nada. */
export function applyStockDelta(current: number | undefined, delta: number): number | undefined {
  if (current == null) return undefined;
  return Math.max(0, current + delta);
}

export const needsRestock = (s: Pick<Supplement, 'stockServings'>): boolean => s.stockServings != null && s.stockServings <= STOCK_ALERT_SERVINGS;

/** Marca la toma del día y descuenta 1 del stock, todo en una transacción (sin pisar cambios simultáneos). */
export async function markSupplementTaken(s: Supplement, date: string, time: string, amountTaken: number, viaMeal = false): Promise<SupplementLog> {
  const log = await db.transaction('rw', db.supplementLogs, db.supplements, async () => {
    const newLog: SupplementLog = { date, supplementId: s.id!, time, amountTaken, ...(viaMeal ? { viaMeal: true } : {}) };
    newLog.id = (await db.supplementLogs.add(newLog)) as number;
    const cur = await db.supplements.get(s.id!);
    const next = applyStockDelta(cur?.stockServings, -1);
    if (next !== undefined) await db.supplements.update(s.id!, { stockServings: next });
    return newLog;
  });
  await syncSupplementDiaryEntry(s, log, date);
  return log;
}

/** Desmarca (por error): borra el registro y devuelve la toma al stock. */
export async function unmarkSupplementTaken(s: Supplement, log: SupplementLog, date: string): Promise<void> {
  await db.transaction('rw', db.supplementLogs, db.supplements, async () => {
    await db.supplementLogs.delete(log.id!);
    const cur = await db.supplements.get(s.id!);
    const next = applyStockDelta(cur?.stockServings, +1);
    if (next !== undefined) await db.supplements.update(s.id!, { stockServings: next });
  });
  await syncSupplementDiaryEntry(s, null, date, log.id);
}

/** Agrega el suplemento a la lista de compras (una sola vez mientras esté pendiente). */
export async function addSupplementToShopping(s: Supplement): Promise<boolean> {
  return db.transaction('rw', db.shoppingItems, async () => {
    if ((await db.shoppingItems.where('supplementId').equals(s.id!).count()) > 0) return false;
    await db.shoppingItems.add({ name: s.name, supplementId: s.id, note: s.servingLabel, createdAt: Date.now() });
    return true;
  });
}
