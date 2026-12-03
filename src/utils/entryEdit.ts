import type { MealEntry } from '../types/nutrition';

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Cambia la cantidad de un registro manteniendo la proporción de macros (y de ingredientes si es una receta). */
export function scaleEntryToAmount(entry: MealEntry, amount: number, unit: 'g' | 'ml' = 'g'): MealEntry {
  if (!(amount > 0) || !(entry.totalGramsOrMl > 0)) return entry;
  const f = amount / entry.totalGramsOrMl;
  return {
    ...entry,
    totalGramsOrMl: r1(amount),
    quantityMultiplier: Number((entry.quantityMultiplier * f).toFixed(3)),
    portionLabel: `${r1(amount)} ${unit}`,
    calories: Math.round(entry.calories * f),
    protein: r1(entry.protein * f),
    carbs: r1(entry.carbs * f),
    fat: r1(entry.fat * f),
    ...(entry.fiber != null ? { fiber: r1(entry.fiber * f) } : {}),
    ...(entry.ingredients
      ? {
          ingredients: entry.ingredients.map((i) => ({
            ...i,
            totalGramsOrMl: r1(i.totalGramsOrMl * f),
            calories: Math.round(i.calories * f),
            protein: r1(i.protein * f),
            carbs: r1(i.carbs * f),
            fat: r1(i.fat * f),
            ...(i.fiber != null ? { fiber: r1(i.fiber * f) } : {}),
          })),
        }
      : {}),
  };
}
