import { KIND_WORDS, kindOf } from '../services/supplementFoods';
import type { FoodItem, RecipeIngredient } from '../types/nutrition';
import { normalizeText } from './foodSearch';
import { ingredientFrom, totalsOf, type ResolvedItem } from './mealResolver';

/**
 * "Un batido (mi combinada) con banana, leche entera 250 ml, un scoop y un cuarto de Nestum y un scoop de la proteína
 * del suplemento": lo dicho REEMPLAZA al ingrediente que la combinada ya tenía (la leche descremada pasa a ser la
 * entera, la "Proteína Whey" pasa a ser la del suplemento, el Nestum queda con los gramos dichos). Nunca quedan dos
 * leches ni dos proteínas: la combinada + lo mismo suelto aparte.
 */

/** Palabras que describen una variante pero no dicen QUÉ es ("leche ENTERA" y "leche DESCREMADA" son la misma leche). */
const GENERIC = new Set([
  'con', 'sin', 'del', 'las', 'los', 'entera', 'entero', 'descremada', 'descremado', 'parcialmente', 'instantanea', 'instantaneo',
  'tradicional', 'natural', 'polvo', 'sabor', 'light', 'comun', 'casera', 'casero', 'fresca', 'fresco', 'cruda', 'crudo', 'cocida',
  'cocido', 'arrollada', 'integral', 'organica', 'clasica', 'clasico', 'original', 'zero', 'grande', 'mediana', 'mediano', 'chica',
  'chico', 'unidad', 'scoop', 'gold', 'nutrition', 'star', 'isolate', 'vegetal',
]);
const sing = (w: string) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const sig = (s: string) => normalizeText(s).split(' ').map(sing).filter((w) => w.length > 2 && !GENERIC.has(w));

/** Ingrediente de la combinada que corresponde a este alimento (-1 si es algo nuevo). */
export function matchingIngredient(ings: RecipeIngredient[], food: Pick<FoodItem, 'name' | 'supplementId'>, used = new Set<number>(), loose = false): number {
  const free = (i: number) => i >= 0 && !used.has(i);
  const exact = ings.findIndex((x, i) => free(i) && normalizeText(x.foodName) === normalizeText(food.name));
  if (exact >= 0) return exact;
  // Suplemento: la proteína (o creatina) que la combinada ya tenía, se llame como se llame.
  const kind = food.supplementId != null ? kindOf(food) : null;
  if (kind) {
    const i = ings.findIndex((x, k) => free(k) && KIND_WORDS[kind].test(normalizeText(x.foodName)));
    if (i >= 0) return i;
  }
  const words = sig(food.name);
  if (!words.length) return -1;
  // loose (lo dicho DENTRO del batido): alguna palabra en común. Si no (algo suelto en la misma comida), lo que ES
  // (su primera palabra) tiene que estar en el ingrediente: el "café con leche" aparte no es la leche del batido.
  return ings.findIndex((x, i) => free(i) && (loose ? sig(x.foodName).some((w) => words.includes(w)) : sig(x.foodName).includes(words[0])));
}

const recalc = (combo: ResolvedItem, ings: RecipeIngredient[], notes: string[]): ResolvedItem => {
  const tot = totalsOf(ings);
  const note = [combo.note, ...notes].filter(Boolean).join(' · ');
  return { ...combo, ingredients: ings, grams: tot.grams, calories: tot.calories, protein: tot.protein, carbs: tot.carbs, fat: tot.fat, ...(note ? { note } : {}) };
};

/**
 * Mete en la combinada lo dicho: reemplaza el ingrediente que corresponde (con los gramos dichos) o, si es algo
 * nuevo y appendNew lo permite (o es un suplemento propio), lo agrega. Devuelve la combinada y lo que quedó aparte.
 */
export function foldIntoCombo(combo: ResolvedItem, items: ResolvedItem[], appendNew: boolean): { combo: ResolvedItem; rest: ResolvedItem[] } {
  if (!combo.ingredients) return { combo, rest: items };
  const ings = [...combo.ingredients];
  const used = new Set<number>();
  const notes: string[] = [];
  const rest: ResolvedItem[] = [];
  for (const it of items) {
    if (!it.food || it.ingredients || !(it.grams > 0)) {
      rest.push(it);
      continue;
    }
    const ing = { ...ingredientFrom(it.food, it.grams, it.portionLabel || `${it.grams} ${it.food.unitType}`), foodId: it.food.id ?? 0 };
    const i = matchingIngredient(ings, it.food, used, appendNew);
    if (i >= 0) {
      const before = ings[i];
      if (normalizeText(before.foodName) !== normalizeText(it.food.name)) notes.push(`con ${it.food.name.toLowerCase()}`);
      ings[i] = ing;
      used.add(i);
    } else if (appendNew || it.food.supplementId != null) {
      ings.push(ing);
      used.add(ings.length - 1);
      notes.push(`+ ${it.food.name.toLowerCase()}`);
    } else rest.push(it);
  }
  return { combo: rest.length === items.length ? combo : recalc(combo, ings, notes), rest };
}

/** En cada comida: lo suelto que ya está en una combinada de esa misma comida se mete en ella (no se duplica). */
export function foldMealsIntoCombos<T extends { items: ResolvedItem[] }>(meals: T[]): T[] {
  return meals.map((m) => {
    const ci = m.items.findIndex((x) => x.source === 'combo' && !!x.ingredients);
    if (ci < 0) return m;
    const others = m.items.filter((_, i) => i !== ci);
    const { combo, rest } = foldIntoCombo(m.items[ci], others, false);
    if (rest.length === others.length) return m;
    const items = [...rest];
    items.splice(Math.min(ci, items.length), 0, combo);
    return { ...m, items };
  });
}
