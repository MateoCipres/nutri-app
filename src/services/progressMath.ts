import type { FoodItem, Macros, MealEntry, RecipeIngredient, SavedRecipe, Supplement, SupplementLog, WaterLog } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';
import { calculateMacrosForGrams, round1, sumMacros } from './nutritionMath';

// ---------------------------------------------------------------------------
// Comidas combinadas
// ---------------------------------------------------------------------------

export function buildRecipeIngredient(food: FoodItem, totalGramsOrMl: number, portionLabel: string): RecipeIngredient {
  return {
    foodId: food.id ?? 0,
    foodName: food.name,
    portionLabel,
    totalGramsOrMl: round1(totalGramsOrMl),
    ...calculateMacrosForGrams(food, totalGramsOrMl),
  };
}

export type RecipeTotals = Pick<SavedRecipe, 'totalCalories' | 'totalProtein' | 'totalCarbs' | 'totalFat' | 'totalGramsOrMl'>;

export function sumRecipeIngredients(ingredients: RecipeIngredient[]): RecipeTotals {
  const m = sumMacros(ingredients);
  return {
    totalCalories: m.calories,
    totalProtein: m.protein,
    totalCarbs: m.carbs,
    totalFat: m.fat,
    totalGramsOrMl: round1(ingredients.reduce((acc, i) => acc + i.totalGramsOrMl, 0)),
  };
}

/** Escala una receta por un multiplicador de porción (0.5, 1, 1.5…), con el mismo redondeo que los alimentos. */
export function scaleRecipe(recipe: SavedRecipe, multiplier: number): { macros: Macros; totalGramsOrMl: number; ingredients: RecipeIngredient[] } {
  if (!(multiplier > 0)) return { macros: { calories: 0, protein: 0, carbs: 0, fat: 0 }, totalGramsOrMl: 0, ingredients: [] };
  const ingredients = recipe.ingredients.map((i) => ({
    ...i,
    totalGramsOrMl: round1(i.totalGramsOrMl * multiplier),
    calories: Math.round(i.calories * multiplier),
    protein: round1(i.protein * multiplier),
    carbs: round1(i.carbs * multiplier),
    fat: round1(i.fat * multiplier),
    ...(i.fiber != null ? { fiber: round1(i.fiber * multiplier) } : {}),
  }));
  const fiberParts = ingredients.filter((i) => i.fiber != null);
  return {
    macros: {
      calories: Math.round(recipe.totalCalories * multiplier),
      protein: round1(recipe.totalProtein * multiplier),
      carbs: round1(recipe.totalCarbs * multiplier),
      fat: round1(recipe.totalFat * multiplier),
      ...(fiberParts.length ? { fiber: round1(fiberParts.reduce((a, i) => a + (i.fiber ?? 0), 0)) } : {}),
    },
    totalGramsOrMl: round1(recipe.totalGramsOrMl * multiplier),
    ingredients,
  };
}

export function recipePortionLabel(multiplier: number): string {
  return multiplier === 1 ? '1 porción' : `${round1(multiplier)} porciones`;
}

// ---------------------------------------------------------------------------
// Batch cooking: porciones de una tanda y servir por gramos del peso cocido
// ---------------------------------------------------------------------------

export type RecipeServing = { by: 'porcion'; portions: number } | { by: 'gramos'; grams: number };

/** Porciones que rinde la tanda (recetas viejas = 1). */
export const recipeServings = (r: Pick<SavedRecipe, 'servings'>): number => (r.servings && r.servings > 0 ? r.servings : 1);

/** La receta vista como 1 porción de la tanda (para sugerencias que comparan contra una comida). */
export function asSingleServing(r: SavedRecipe): SavedRecipe {
  const n = recipeServings(r);
  if (n === 1) return r;
  return {
    ...r,
    totalCalories: Math.round(r.totalCalories / n),
    totalProtein: round1(r.totalProtein / n),
    totalCarbs: round1(r.totalCarbs / n),
    totalFat: round1(r.totalFat / n),
    totalGramsOrMl: round1((r.cookedWeightG ?? r.totalGramsOrMl) / n),
    ingredients: scaleRecipe(r, 1 / n).ingredients,
    servings: 1,
    cookedWeightG: undefined,
  };
}

/** Macros de 1 porción de la tanda. */
export const recipePerServing = (r: SavedRecipe): Macros => scaleRecipe(r, 1 / recipeServings(r)).macros;

const fmtN = (n: number) => String(round1(n)).replace('.', ',');

/**
 * Lo que se sirve de una receta: por porción (fracción de la tanda) o por gramos del peso cocido total.
 * Factor = porciones / rinde, o gramos / peso cocido.
 */
export function serveRecipe(recipe: SavedRecipe, sel: RecipeServing): ReturnType<typeof scaleRecipe> & { factor: number; label: string } {
  const servings = recipeServings(recipe);
  if (sel.by === 'gramos') {
    const cooked = recipe.cookedWeightG ?? 0;
    const factor = cooked > 0 && sel.grams > 0 ? sel.grams / cooked : 0;
    const s = scaleRecipe(recipe, factor);
    return { ...s, totalGramsOrMl: factor > 0 ? round1(sel.grams) : 0, factor, label: `${fmtN(sel.grams)} g (de ${fmtN(cooked)} g cocidos)` };
  }
  const factor = sel.portions > 0 ? sel.portions / servings : 0;
  const s = scaleRecipe(recipe, factor);
  const label =
    servings === 1 ? recipePortionLabel(sel.portions) : `${fmtN(sel.portions)} ${sel.portions === 1 ? 'porción' : 'porciones'} (tanda de ${fmtN(servings)})`;
  // Con peso cocido cargado, los gramos servidos son los del plato terminado.
  return { ...s, totalGramsOrMl: recipe.cookedWeightG && factor > 0 ? round1(recipe.cookedWeightG * factor) : s.totalGramsOrMl, factor, label };
}

// ---------------------------------------------------------------------------
// Agua
// ---------------------------------------------------------------------------

export const sumWaterMl = (logs: Pick<WaterLog, 'ml'>[]): number => logs.reduce((acc, l) => acc + l.ml, 0);

export const formatLiters = (ml: number): string => `${(ml / 1000).toFixed(2)} L`;

export interface WaterAdjustment {
  add?: number;
  updates: { id: number; ml: number }[];
  deletes: number[];
}

/**
 * Cómo llevar el total del día a `targetMl` sin perder el historial:
 * si falta, se agrega una toma con la diferencia; si sobra, se descuenta desde las tomas más recientes.
 */
export function planWaterAdjustment(logs: WaterLog[], targetMl: number): WaterAdjustment {
  const target = Math.max(0, Math.round(targetMl));
  const current = sumWaterMl(logs);
  if (target === current) return { updates: [], deletes: [] };
  if (target > current) return { add: target - current, updates: [], deletes: [] };
  let excess = current - target;
  const updates: { id: number; ml: number }[] = [];
  const deletes: number[] = [];
  const newestFirst = [...logs].sort((a, b) => b.time.localeCompare(a.time) || (b.id ?? 0) - (a.id ?? 0));
  for (const log of newestFirst) {
    if (excess <= 0 || log.id == null) break;
    if (log.ml <= excess) {
      deletes.push(log.id);
      excess -= log.ml;
    } else {
      updates.push({ id: log.id, ml: log.ml - excess });
      excess = 0;
    }
  }
  return { updates, deletes };
}

// ---------------------------------------------------------------------------
// Suplementos
// ---------------------------------------------------------------------------

/** Chips de cantidad rápida: gramos → mitad/dosis/doble; cápsulas/unidades → dosis/doble. */
export function supplementQuickAmounts(s: Pick<Supplement, 'defaultAmount' | 'unit'>): number[] {
  const d = s.defaultAmount;
  const list = /^(g|mg|mcg|ml)$/i.test(s.unit.trim()) ? [d / 2, d, d * 2] : [d, d * 2];
  return [...new Set(list.map((n) => round1(n)).filter((n) => n > 0))];
}

export function formatSupplementAmount(amount: number, unit: string): string {
  const u = unit.trim();
  if (/^c[aá]psula$/i.test(u) && amount !== 1) return `${round1(amount)} cápsulas`;
  if (/^(comprimido|unidad|gota|tableta)$/i.test(u) && amount !== 1) return `${round1(amount)} ${u}s`;
  return `${round1(amount)} ${u}`;
}

// ---------------------------------------------------------------------------
// Progreso
// ---------------------------------------------------------------------------

/** Lunes a domingo de la semana que contiene `dateKey`. */
export function getWeekDays(dateKey: string): string[] {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay(); // 0 = domingo
  const monday = shiftDateKey(dateKey, dow === 0 ? -6 : 1 - dow);
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(monday, i));
}

export const WEEKDAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export type DayStatus = 'ok' | 'off' | 'empty';

/** Dentro de ±150 kcal del objetivo = cumplido. */
export function dayStatus(consumedCalories: number, targetCalories: number, hasEntries: boolean): DayStatus {
  if (!hasEntries) return 'empty';
  return Math.abs(consumedCalories - targetCalories) <= 150 ? 'ok' : 'off';
}

export interface MacroShare {
  key: 'protein' | 'carbs' | 'fat';
  label: string;
  grams: number;
  kcal: number;
  percent: number;
}

/** Distribución de macros por energía (4/4/9 kcal por gramo). */
export function macroDistribution(m: Macros): MacroShare[] {
  const parts = [
    { key: 'protein' as const, label: 'Proteínas', grams: m.protein, kcal: m.protein * 4 },
    { key: 'carbs' as const, label: 'Carbohidratos', grams: m.carbs, kcal: m.carbs * 4 },
    { key: 'fat' as const, label: 'Grasas', grams: m.fat, kcal: m.fat * 9 },
  ];
  const total = parts.reduce((acc, p) => acc + p.kcal, 0);
  return parts.map((p) => ({ ...p, kcal: Math.round(p.kcal), percent: total > 0 ? Math.round((p.kcal / total) * 100) : 0 }));
}

export interface DaySummary {
  date: string;
  macros: Macros;
  waterMl: number;
  hasEntries: boolean;
  status: DayStatus;
}

export interface WeeklySummary {
  days: DaySummary[];
  daysWithRecords: number;
  avgCalories: number;
  avgProtein: number;
  avgWaterMl: number;
  /** Suma de (consumido − mantenimiento) en los días con registros. Negativo = déficit. */
  accumulatedBalance: number;
  adherence: { supplementId: number; name: string; daysTaken: number; daysCounted: number }[];
}

export function buildWeeklySummary(params: {
  weekDays: string[];
  today: string;
  entries: MealEntry[];
  waterLogs: WaterLog[];
  supplements: Supplement[];
  supplementLogs: SupplementLog[];
  targetCalories: number;
  tdee: number;
}): WeeklySummary {
  const { weekDays, today, entries, waterLogs, supplements, supplementLogs, targetCalories, tdee } = params;
  const days: DaySummary[] = weekDays.map((date) => {
    const dayEntries = entries.filter((e) => e.date === date);
    const macros = sumMacros(dayEntries);
    const hasEntries = dayEntries.length > 0;
    return {
      date,
      macros,
      waterMl: sumWaterMl(waterLogs.filter((w) => w.date === date)),
      hasEntries,
      status: dayStatus(macros.calories, targetCalories, hasEntries),
    };
  });
  const recorded = days.filter((d) => d.hasEntries);
  const n = recorded.length;
  const daysWithWater = days.filter((d) => d.waterMl > 0);
  // Para la semana actual sólo cuentan los días transcurridos.
  const daysCounted = Math.max(1, weekDays.filter((d) => d <= today).length);
  return {
    days,
    daysWithRecords: n,
    avgCalories: n ? Math.round(recorded.reduce((a, d) => a + d.macros.calories, 0) / n) : 0,
    avgProtein: n ? round1(recorded.reduce((a, d) => a + d.macros.protein, 0) / n) : 0,
    avgWaterMl: daysWithWater.length ? Math.round(daysWithWater.reduce((a, d) => a + d.waterMl, 0) / daysWithWater.length) : 0,
    accumulatedBalance: recorded.reduce((a, d) => a + (d.macros.calories - tdee), 0),
    adherence: supplements
      .filter((s) => s.active && s.id != null)
      .map((s) => ({
        supplementId: s.id!,
        name: s.name,
        daysTaken: new Set(supplementLogs.filter((l) => l.supplementId === s.id && weekDays.includes(l.date)).map((l) => l.date)).size,
        daysCounted,
      })),
  };
}

/** Separador de miles al estilo argentino: -1850 → "-1.850". */
export const formatThousands = (n: number): string => Math.round(n).toLocaleString('es-AR');
