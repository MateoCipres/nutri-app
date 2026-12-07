import type { FoodDraft, FoodItem } from '../types/nutrition';
import { macrosFor, parseChunk, resolveGrams } from './naturalLanguageParser';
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
  /** De la etiqueta (foto), para la cantidad cargada: Dieta Recetada los muestra junto a las kcal. */
  sodiumMg?: number | null;
  potassiumMg?: number | null;
}

export type CreatedBy = 'ia' | 'manual' | 'foto';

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
export function quickFoodItem(i: QuickFoodInput, created: CreatedBy): FoodItem {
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
    ...(i.sodiumMg != null && i.sodiumMg >= 0 ? { sodiumMg: Math.round(i.sodiumMg) } : {}),
    ...(i.potassiumMg != null && i.potassiumMg >= 0 ? { potassiumMg: Math.round(i.potassiumMg) } : {}),
    portions: [{ id: 'porcion', label: label && !/^\d+\s*(?:g|ml)$/.test(label) ? label : `${amount} ${i.unitType}`, gramsOrMl: amount }],
    // Lo leído de una foto queda como "escaneado" (así lo prioriza la IA la próxima vez).
    source: created === 'foto' ? 'ocr' : 'manual',
    createdAt: Date.now(),
  };
}

/** Ítem listo para la revisión (reemplaza al "⚠️ No reconocido"). */
/** `note` cambia la etiqueta ("Estimado (porción típica)" cuando ninguna IA respondió y se usó la tabla del servidor). */
export function resolveUnknown(raw: string, i: QuickFoodInput, created: CreatedBy, keepInFoods: boolean, note?: string): ResolvedItem {
  const food = quickFoodItem(i, created);
  const it = itemFor(raw, food, food.baseAmount, food.portions[0].label === `${food.baseAmount} ${food.unitType}` ? `${food.baseAmount} ${food.unitType}` : `${food.portions[0].label} (${food.baseAmount} ${food.unitType})`, 'base');
  return { ...it, created, keepInFoods, ...(note ? { note } : created === 'ia' ? { note: 'Estimado IA' } : created === 'foto' ? { note: 'Leído de la foto' } : {}) };
}

/**
 * 📷 Foto del plato o la etiqueta: el escáner devuelve los valores cada `baseAmount` (en general 100 g). Se llevan a la
 * cantidad que se dijo ("una porción", "200 g", "2 alfajores"; si no se dijo, la porción de la etiqueta o 100 g).
 * `read` es false cuando la foto no dio ningún valor (o se eligió "Cargar manualmente"): entonces se completa a mano.
 */
export function scanToInput(draft: FoodDraft, raw: string, fallbackName: string): { input: QuickFoodInput; read: boolean } {
  const base = draft.baseAmount > 0 ? draft.baseAmount : 100;
  const food = { ...draft, baseAmount: base, portions: draft.portions ?? [] } as FoodItem;
  const chunk = parseChunk(raw);
  const g = resolveGrams(chunk, food);
  const amount = Math.min(LIMITS.entryGrams.max, Math.max(1, Math.round(g.grams > 0 ? g.grams : base)));
  const m = macrosFor(food, amount);
  const k = amount / base;
  const read = [draft.calories, draft.protein, draft.carbs, draft.fat].some((v) => Number.isFinite(v) && v > 0);
  const name = cleanText(draft.name ?? '', 80) || fallbackName;
  return {
    read,
    input: {
      name,
      amount,
      unitType: draft.unitType === 'ml' ? 'ml' : 'g',
      kcal: read ? m.calories : NaN,
      ...(read ? { protein: m.protein, carbs: m.carbs, fat: m.fat } : {}),
      ...(draft.sodiumMg != null ? { sodiumMg: Math.round(draft.sodiumMg * k) } : {}),
      ...(draft.potassiumMg != null ? { potassiumMg: Math.round(draft.potassiumMg * k) } : {}),
      ...(chunk.quantity === 1 && !/^\d+(?:[.,]\d+)?\s*(?:g|ml)$/.test(g.label) ? { portionLabel: g.label.replace(/^1 × /, '') } : {}),
    },
  };
}

/** Sodio y potasio de la foto, llevados a la cantidad que quedó en el formulario (si se cambiaron los gramos). */
export function keepScanMinerals(scan: QuickFoodInput | null, edited: QuickFoodInput): QuickFoodInput {
  if (!scan || !(scan.amount > 0)) return edited;
  const k = edited.amount / scan.amount;
  return {
    ...edited,
    ...(scan.sodiumMg != null ? { sodiumMg: Math.round(scan.sodiumMg * k) } : {}),
    ...(scan.potassiumMg != null ? { potassiumMg: Math.round(scan.potassiumMg * k) } : {}),
  };
}

/** Lo que estimó la IA, como datos del formulario (para revisarlos o guardarlos tal cual). */
export const estimateToInput = (e: FoodEstimate): QuickFoodInput => ({ name: e.name, amount: e.grams, unitType: e.unitType, kcal: e.kcal, protein: e.protein, carbs: e.carbs, fat: e.fat, portionLabel: e.portionLabel });

/** Datos de un ítem ya creado (para "Editar valores"). */
export const itemToInput = (it: ResolvedItem): QuickFoodInput => ({
  name: it.food?.name ?? it.name,
  amount: it.grams,
  unitType: it.food?.unitType ?? 'g',
  kcal: it.calories,
  protein: it.protein,
  carbs: it.carbs,
  fat: it.fat,
  portionLabel: it.food?.portions?.[0]?.label,
  ...(it.food?.sodiumMg != null ? { sodiumMg: Math.round((it.food.sodiumMg * it.grams) / it.food.baseAmount) } : {}),
  ...(it.food?.potassiumMg != null ? { potassiumMg: Math.round((it.food.potassiumMg * it.grams) / it.food.baseAmount) } : {}),
});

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
  const macros = [
    i.protein != null ? `P ${r1(i.protein)} g` : null,
    i.carbs != null ? `C ${r1(i.carbs)} g` : null,
    i.fat != null ? `G ${r1(i.fat)} g` : null,
    i.sodiumMg != null ? `Sodio ${Math.round(i.sodiumMg)} mg` : null,
    i.potassiumMg != null ? `Potasio ${Math.round(i.potassiumMg)} mg` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { text: `${amount} ${i.unitType} de ${name}`, label: `📋 Etiqueta: ${Math.round(i.kcal)} kcal en ${amount} ${i.unitType}${macros ? ` · ${macros}` : ''}` };
}
