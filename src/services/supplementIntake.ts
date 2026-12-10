import { db } from '../db/database';
import type { FoodItem, MealEntry } from '../types/nutrition';
import { searchFoods } from '../utils/foodSearch';
import { matchSupplementFood, supplementAmountFor } from './supplementFoods';
import { markSupplementTaken } from './supplementStock';

/**
 * Tus suplementos como opción al cargar una comida o armar una combinada (10/12: "armé una comida combinada y no me
 * aparece la proteína que cargué"). En la pantalla tienen id negativo (-id del suplemento) para poder elegirlos;
 * nunca se guardan en la base de alimentos.
 */
export const pickableSupplement = (f: FoodItem): FoodItem => ({ ...f, id: -(f.supplementId ?? 0) });

/** Los suplementos que coinciden con lo buscado ("proteína" encuentra la Vegetal Protein; sin búsqueda, todos). */
export function searchSupplementFoods(sups: FoodItem[], query: string): FoodItem[] {
  const q = query.trim();
  if (!q) return sups.map(pickableSupplement);
  const byName = searchFoods(sups, q);
  const byKind = matchSupplementFood(q, sups);
  const out = byKind && !byName.includes(byKind) ? [byKind, ...byName] : byName;
  return out.map(pickableSupplement);
}

/** Gramos de cada suplemento en lo que se guarda (el alimento suelto o los ingredientes de una combinada). */
export function supplementsInEntries(entries: Pick<MealEntry, 'supplementId' | 'totalGramsOrMl' | 'ingredients'>[]): Map<number, number> {
  const out = new Map<number, number>();
  const add = (id: number | undefined, g: number) => {
    if (id == null || !(g > 0)) return;
    out.set(id, (out.get(id) ?? 0) + g);
  };
  for (const e of entries) {
    if (e.ingredients?.length) for (const x of e.ingredients) add(x.supplementId, x.totalGramsOrMl);
    else add(e.supplementId, e.totalGramsOrMl);
  }
  return out;
}

/**
 * Al guardar comidas con un suplemento tuyo, se tilda su toma del día (una vez por día; sus macros ya están en la
 * comida, así que la toma no suma otra vez al diario). Devuelve los nombres marcados.
 */
export async function markSupplementsFromEntries(entries: Pick<MealEntry, 'supplementId' | 'totalGramsOrMl' | 'ingredients'>[], date: string, time: string): Promise<string[]> {
  const marked: string[] = [];
  for (const [id, grams] of supplementsInEntries(entries)) {
    const s = await db.supplements.get(id);
    if (!s || s.active === false) continue;
    if ((await db.supplementLogs.where('date').equals(date).toArray()).some((l) => l.supplementId === id)) continue;
    await markSupplementTaken(s, date, time, supplementAmountFor(s, grams), true);
    marked.push(s.name);
  }
  return marked;
}
