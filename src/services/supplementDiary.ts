import { db } from '../db/database';
import type { Macros, MealEntry, Supplement, SupplementLog } from '../types/nutrition';
import { round1 } from './nutritionMath';
import { formatSupplementAmount } from './progressMath';

/** Macros de la dosis tomada, proporcionales a la porción de la etiqueta (ej. 45 g de un scoop de 30 g = ×1,5). */
export function supplementMacrosForAmount(s: Supplement, amountTaken: number): Macros | null {
  const m = s.macrosPerServing;
  if (!m || !(s.defaultAmount > 0)) return null;
  const f = amountTaken / s.defaultAmount;
  return { calories: Math.round(m.calories * f), protein: round1(m.protein * f), carbs: round1(m.carbs * f), fat: round1(m.fat * f) };
}

/**
 * Mantiene sincronizado el registro de comida que suma las macros de un suplemento:
 * lo crea al marcarlo, lo actualiza si cambia la dosis y lo borra si se desmarca (log = null).
 */
export async function syncSupplementDiaryEntry(s: Supplement, log: SupplementLog | null, date: string, logId?: number): Promise<void> {
  const id = log?.id ?? logId;
  if (id == null) return;
  const existing = (await db.entries.where('date').equals(date).toArray()).filter((e) => e.supplementLogId === id);
  const macros = log && s.addMacrosToDiary && !log.viaMeal ? supplementMacrosForAmount(s, log.amountTaken) : null;
  if (!macros) {
    if (existing.length) await db.entries.bulkDelete(existing.map((e) => e.id!));
    return;
  }
  const entry: Omit<MealEntry, 'id'> = {
    date,
    stage: 'snack',
    time: log!.time,
    foodId: 0,
    foodName: s.name,
    portionLabel: formatSupplementAmount(log!.amountTaken, s.unit),
    quantityMultiplier: round1(log!.amountTaken / s.defaultAmount),
    totalGramsOrMl: s.unit === 'g' || s.unit === 'ml' ? log!.amountTaken : 0,
    ...macros,
    supplementLogId: id,
  };
  if (existing[0]?.id != null) await db.entries.update(existing[0].id, entry);
  else await db.entries.add(entry);
}
