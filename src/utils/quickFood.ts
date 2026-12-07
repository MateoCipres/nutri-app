import type { FoodItem } from '../types/nutrition';
import type { FoodEstimate } from '../../api/parse-log';
import { cleanText, LIMITS, rangeError } from '../services/domainLimits';
import { itemFor, type ResolvedItem } from './mealResolver';
import type { DayLogParse } from './fullDayParser';

/**
 * "⚠️ No reconocido" sin salida nunca más: un alimento rápido (nombre, gramos y kcal; macros opcionales) o la estimación
 * de la IA se convierten en un ítem válido de "Revisá antes de guardar", con la opción de guardarlo en tus alimentos.
 */

export interface QuickFoodInput {
  name: string;
  /** Gramos o ml de lo que se comió (y a los que corresponden las kcal y los macros). */
  amount: number;
  unitType: 'g' | 'ml';
  kcal: number;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  /** "1 porción", "1 unidad"… (si no, "100 g"). */
  portionLabel?: string;
}

/** Problema del formulario (en castellano) o null si se puede crear. */
export function quickFoodError(i: QuickFoodInput): string | null {
  if (!cleanText(i.name, 80)) return 'Escribí el nombre del alimento.';
  if (!(i.amount > 0)) return 'Los gramos tienen que ser más que 0.';
  const g = rangeError(i.amount, 'entryGrams');
  if (g) return g;
  if (i.kcal == null || !Number.isFinite(i.kcal)) return 'Las calorías son obligatorias.';
  const k = rangeError(i.kcal, 'entryKcal');
  if (k) return k;
  for (const [v, what] of [[i.protein, 'proteínas'], [i.carbs, 'carbohidratos'], [i.fat, 'grasas']] as const) {
    if (v == null) continue;
    if (!Number.isFinite(v) || v < 0 || v > LIMITS.macroG.max) return `Revisá las ${what}.`;
  }
  if ((i.protein ?? 0) + (i.carbs ?? 0) + (i.fat ?? 0) > i.amount * 1.02) return 'Los macros pesan más que la porción: revisá los gramos.';
  return null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** El alimento para la base: sus valores son los de la cantidad cargada (baseAmount = esa cantidad). */
export function quickFoodItem(i: QuickFoodInput, created: 'ia' | 'manual'): FoodItem {
  const amount = Math.round(i.amount);
  const label = cleanText(i.portionLabel ?? '', 40);
  return {
    name: cleanText(i.name, 80),
    ...(created === 'ia' ? { brand: 'Estimado IA' } : {}),
    unitType: i.unitType,
    baseAmount: amount,
    calories: Math.round(i.kcal),
    protein: r1(i.protein ?? 0),
    carbs: r1(i.carbs ?? 0),
    fat: r1(i.fat ?? 0),
    portions: [{ id: 'porcion', label: label && !/^\d+\s*(?:g|ml)$/.test(label) ? label : `${amount} ${i.unitType}`, gramsOrMl: amount }],
    source: 'manual',
    createdAt: Date.now(),
  };
}

/** Ítem listo para la revisión (reemplaza al "⚠️ No reconocido"). */
export function resolveUnknown(raw: string, i: QuickFoodInput, created: 'ia' | 'manual', keepInFoods: boolean): ResolvedItem {
  const food = quickFoodItem(i, created);
  const it = itemFor(raw, food, food.baseAmount, food.portions[0].label === `${food.baseAmount} ${food.unitType}` ? `${food.baseAmount} ${food.unitType}` : `${food.portions[0].label} (${food.baseAmount} ${food.unitType})`, 'base');
  return { ...it, created, keepInFoods, ...(created === 'ia' ? { note: 'Estimado IA' } : {}) };
}

/** Lo que estimó la IA, como datos del formulario (para revisarlos o guardarlos tal cual). */
export const estimateToInput = (e: FoodEstimate): QuickFoodInput => ({ name: e.name, amount: e.grams, unitType: e.unitType, kcal: e.kcal, protein: e.protein, carbs: e.carbs, fat: e.fat, portionLabel: e.portionLabel });

/** Datos de un ítem ya creado (para "Editar valores"). */
export const itemToInput = (it: ResolvedItem): QuickFoodInput => ({ name: it.food?.name ?? it.name, amount: it.grams, unitType: it.food?.unitType ?? 'g', kcal: it.calories, protein: it.protein, carbs: it.carbs, fat: it.fat, portionLabel: it.food?.portions?.[0]?.label });

/** Reemplaza el ítem ii de la comida mi de la revisión. */
export const replaceItem = (p: DayLogParse, mi: number, ii: number, it: ResolvedItem): DayLogParse => ({
  ...p,
  meals: p.meals.map((m, k) => (k !== mi ? m : { ...m, items: m.items.map((x, j) => (j === ii ? it : x)) })),
});

/**
 * Dieta Recetada: lo que no figura en la indicación se carga con los valores de la etiqueta (nunca estimado por IA).
 * Queda como texto con su cantidad, así el semáforo lo sigue controlando contra la indicación (no se aprueba solo).
 */
export function clinicalQuickFood(i: QuickFoodInput): { text: string; label: string } {
  const name = cleanText(i.name, 80).toLowerCase();
  const amount = Math.round(i.amount);
  const macros = [i.protein != null ? `P ${r1(i.protein)} g` : null, i.carbs != null ? `C ${r1(i.carbs)} g` : null, i.fat != null ? `G ${r1(i.fat)} g` : null].filter(Boolean).join(' · ');
  return { text: `${amount} ${i.unitType} de ${name}`, label: `📋 Etiqueta: ${Math.round(i.kcal)} kcal en ${amount} ${i.unitType}${macros ? ` · ${macros}` : ''}` };
}
