import type { FoodItem } from '../types/nutrition';
import type { NutritionistPlan } from '../types/nutrition';
import { canEat, type SafetyStatus } from '../services/clinicalTools';
import { catalogToFood, searchCatalog } from './catalogFoods';
import { normalizeText, searchFoods } from './foodSearch';
import { setPartFood } from './llmGrounding';
import { itemFor, ownFoods, type ResolvedItem } from './mealResolver';
import type { DayLogParse } from './fullDayParser';

/**
 * Cambiar un alimento en "Revisá antes de guardar" sin borrar la comida ni volver a grabar: el buscador (lo propio
 * primero, después el catálogo) y el reemplazo que conserva la cantidad y recalcula todo desde la base.
 */

/** Candidatos para reemplazar: tus alimentos propios/escaneados, después el resto de tu base y por último el catálogo. */
export function swapCandidates(query: string, foods: FoodItem[], limit = 8): FoodItem[] {
  const q = query.trim();
  if (normalizeText(q).length < 2) return [];
  const own = ownFoods(foods);
  const mine = searchFoods(own, q).slice(0, limit);
  const rest = searchFoods(foods.filter((f) => !own.includes(f)), q).slice(0, limit);
  const out: FoodItem[] = [];
  const seen = new Set<string>();
  const add = (f: FoodItem) => {
    const k = normalizeText(f.name);
    if (seen.has(k) || out.length >= limit) return;
    seen.add(k);
    out.push(f);
  };
  mine.forEach(add);
  rest.forEach(add);
  for (const c of searchCatalog(q, limit * 2)) add(catalogToFood(c));
  return out;
}

const COUNT_RE = /^(\d+(?:[.,]\d+)?)\s*(?:×\s*(?:1\s+)?)?(unidad|unidades|feta|fetas|rodaja|rodajas|rebanada|rebanadas|porcion|porciones|porción)\b/i;
const unitWord = (label: string) => normalizeText(label).replace(/^\d+\s+/, '').replace(/s$/, '');

/**
 * Gramos para el alimento nuevo: los mismos gramos (g ↔ ml, 1 a 1). Si la cantidad era por unidades ("2 unidades",
 * "1 × 1 feta") y el alimento nuevo tiene esa porción, se cuentan las mismas unidades del nuevo.
 */
export function adaptGrams(it: Pick<ResolvedItem, 'grams' | 'portionLabel'>, food: FoodItem): { grams: number; label: string } {
  const m = it.portionLabel?.match(COUNT_RE);
  if (m) {
    const count = Number(m[1].replace(',', '.'));
    const want = unitWord(m[2]).replace(/es$/, '').replace(/porcion$/, 'porcion');
    const p = food.portions?.find((x) => unitWord(x.label).startsWith(want.slice(0, 5)));
    if (p && count > 0) {
      const per = p.gramsOrMl / (Number(normalizeText(p.label).match(/^(\d+) /)?.[1] ?? 1) || 1);
      return { grams: Math.round(per * count), label: it.portionLabel };
    }
  }
  return { grams: Math.round(it.grams), label: `${Math.round(it.grams)} ${food.unitType}` };
}

const sourceOf = (f: FoodItem): ResolvedItem['source'] => (f.id != null ? 'base' : 'catalogo');

/** Reemplaza el alimento de un ítem suelto (o de un combo entero) conservando la cantidad. */
export function swapItemFood(it: ResolvedItem, food: FoodItem): ResolvedItem {
  const g = adaptGrams(it, food);
  const next = itemFor(it.raw, food, g.grams, g.label, sourceOf(food));
  return { ...next, ...(it.saveAsComboName ? { saveAsComboName: it.saveAsComboName, saveAsCombo: it.saveAsCombo } : {}) };
}

/** Reemplaza un ingrediente de un plato compuesto (Batido, Huevos revueltos…) conservando sus gramos. */
export const swapPartFoodInItem = (it: ResolvedItem, idx: number, food: FoodItem): ResolvedItem => setPartFood(it, idx, food);

/** Aplica el cambio a la revisión entera (meal mi, ítem ii, ingrediente gi o el ítem completo si gi es null). */
export function swapInParse(p: DayLogParse, mi: number, ii: number, gi: number | null, food: FoodItem): DayLogParse {
  return {
    ...p,
    meals: p.meals.map((m, k) => (k !== mi ? m : { ...m, items: m.items.map((x, j) => (j !== ii ? x : gi == null ? swapItemFood(x, food) : swapPartFoodInItem(x, gi, food))) })),
  };
}

/** kcal de todas las comidas de la revisión (el "🍽️ Comidas · X kcal" de arriba). */
export const reviewKcal = (p: DayLogParse) => p.meals.reduce((a, m) => a + m.items.reduce((b, i) => b + i.calories, 0), 0);

// ---------------------------------------------------------------------------------------------------------------
// Dieta Recetada: la comida es un texto ("200 g de pan lactal") que se controla con el semáforo de la indicación.
// ---------------------------------------------------------------------------------------------------------------

const QTY_PREFIX =
  /^((?:\d+(?:[.,]\d+)?|un|una|uno|dos|tres|cuatro|cinco|seis|medio|media)\s+(?:(?:g|gr|grs|gramos?|kg|ml|cc|litros?|unidad(?:es)?|porci[oó]n(?:es)?|platos?|vasos?|tazas?|cucharadas?|cucharaditas?|fetas?|rodajas?|rebanadas?|pocillos?|cuartos?)\s+)?(?:de\s+|del\s+)?)/i;

const UNIT_IN_PREFIX = /\s(?:g|gr|grs|gramos?|kg|ml|cc|litros?|unidad(?:es)?|porci[oó]n(?:es)?|platos?|vasos?|tazas?|cucharadas?|cucharaditas?|fetas?|rodajas?|rebanadas?|pocillos?|cuartos?)\s+$/i;

/** El alimento de un texto, sin la cantidad ("200 g de pan lactal" → "pan lactal"). */
export const foodNameOf = (text: string) => text.trim().replace(QTY_PREFIX, '').trim();

/** "200 g de pan lactal" + "Pan casero" → "200 g de pan casero" (la cantidad dicha se conserva). */
export function swapFoodText(text: string, newName: string): string {
  const name = newName.trim().toLowerCase();
  const m = text.trim().match(QTY_PREFIX);
  if (!m) return name;
  let pre = m[1];
  if (UNIT_IN_PREFIX.test(pre)) pre += 'de ';
  return `${pre}${name}`;
}

export interface ClinicalCandidate {
  name: string;
  status: SafetyStatus;
  /** Por qué (la primera línea del semáforo). */
  why: string;
}

/**
 * Candidatos en Dieta Recetada: primero lo que nombra la indicación, después tus alimentos y el catálogo; cada uno con su
 * semáforo. Los 🔴 se muestran (para que se vea por qué no), pero al final y piden confirmación.
 */
export function clinicalSwapCandidates(query: string, plan: NutritionistPlan, foods: FoodItem[], vocabulary: string[], limit = 8): ClinicalCandidate[] {
  const q = normalizeText(query);
  if (q.length < 2) return [];
  const names: string[] = [];
  const seen = new Set<string>();
  const push = (n: string) => {
    const k = normalizeText(n);
    if (!k || seen.has(k)) return;
    seen.add(k);
    names.push(n);
  };
  searchFoods(vocabulary.map((name) => ({ name })), query).forEach((x) => push(x.name));
  swapCandidates(query, foods, limit * 2).forEach((f) => push(f.name));
  const rank: Record<SafetyStatus, number> = { permitido: 0, moderacion: 1, procesamiento: 1, 'no-figura': 2, prohibido: 3 };
  return names
    .map((name, i) => {
      const r = canEat(name, plan);
      return { name, status: (r?.status ?? 'no-figura') as SafetyStatus, why: r?.details?.[0] ?? '', i };
    })
    .sort((a, b) => rank[a.status] - rank[b.status] || a.i - b.i)
    .slice(0, limit)
    .map(({ name, status, why }) => ({ name, status, why }));
}
