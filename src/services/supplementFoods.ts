import type { FoodItem, Supplement } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';

/**
 * Suplementos cargados como "alimentos" en memoria para "Contame tu día": "un scoop de la proteína que cargué" es ESA
 * proteína (con sus macros por toma) y "una medida de creatina" es ESA creatina, no un genérico del catálogo.
 * No se guardan en la base de alimentos: al guardar la comida se marca el suplemento como tomado en el día.
 */

const GRAMS_IN_LABEL = /(\d+(?:[.,]\d+)?)\s*(g|gr|gramos|ml)\b/i;

/** Gramos (o ml) de UNA toma del suplemento. */
export function supplementServingGrams(s: Supplement): number {
  const unit = normalizeText(s.unit);
  if (unit === 'g' || unit === 'ml') return s.defaultAmount > 0 ? s.defaultAmount : 1;
  if (unit === 'mg') return Math.max(0.001, s.defaultAmount / 1000);
  if (unit === 'mcg') return Math.max(0.000001, s.defaultAmount / 1_000_000);
  const inLabel = s.servingLabel?.match(GRAMS_IN_LABEL);
  if (inLabel) return Number(inLabel[1].replace(',', '.')) || 1;
  if (unit === 'scoop') return (s.category === 'creatina' ? 5 : 30) * (s.defaultAmount > 0 ? s.defaultAmount : 1);
  return s.defaultAmount > 0 ? s.defaultAmount : 1;
}

/** Cuánto se toma en la unidad del suplemento (lo que guarda la toma del día) para estos gramos. */
export function supplementAmountFor(s: Supplement, grams: number): number {
  const unit = normalizeText(s.unit);
  if (unit === 'g' || unit === 'ml') return Math.round(grams * 10) / 10;
  const serving = supplementServingGrams(s);
  const amount = serving > 0 ? (grams / serving) * (s.defaultAmount > 0 ? s.defaultAmount : 1) : s.defaultAmount;
  return Math.round(amount * 10) / 10 || s.defaultAmount;
}

/** Nombre de la toma ("1 scoop", "1 cápsula"): así "un scoop" o "una medida" agarra la medida de ESTE suplemento. */
function servingWord(s: Supplement): string {
  const unit = normalizeText(s.unit);
  if (unit === 'capsula') return '1 cápsula';
  if (unit === 'comprimido') return '1 comprimido';
  if (unit === 'gota' || unit === 'unidad') return '1 toma';
  // Polvos (g, ml, scoop): "un scoop" / "una medida" es SU dosis (35 g de esa proteína, 7,5 g de esa creatina).
  return '1 scoop';
}

const CATEGORY = new WeakMap<FoodItem, Supplement['category']>();

export function supplementAsFood(s: Supplement): FoodItem | null {
  if (s.id == null || !s.name.trim()) return null;
  const grams = supplementServingGrams(s);
  const m = s.macrosPerServing ?? { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const food: FoodItem = {
    name: s.name,
    brand: 'Mis suplementos',
    unitType: normalizeText(s.unit) === 'ml' ? 'ml' : 'g',
    baseAmount: grams,
    calories: m.calories,
    protein: m.protein,
    carbs: m.carbs,
    fat: m.fat,
    portions: [{ id: `sup-${s.id}`, label: servingWord(s), gramsOrMl: grams }],
    source: 'manual',
    supplementId: s.id,
    createdAt: s.createdAt ?? 0,
  };
  CATEGORY.set(food, s.category);
  return food;
}

export const supplementFoods = (list: Supplement[] = []): FoodItem[] =>
  list.filter((s) => s.active !== false).map(supplementAsFood).filter((f): f is FoodItem => !!f);

/** Palabras que nombran a cada tipo de suplemento (lo que se dice: "proteína", "whey", "creatina"). */
export const KIND_WORDS: Record<'proteina' | 'creatina', RegExp> = {
  proteina: /\b(proteinas?|prote|whey|protein|isolate|aislada|caseina)\b/,
  creatina: /\b(creatinas?|creatine|creapure|monohidrato)\b/,
};
/** Cosas que NO son el polvo aunque digan "proteína" (el yogur con proteína, la barrita). */
const NOT_THE_POWDER = /\b(yogur|yogurt|barrita|barra|alfajor|galletita|leche|helado|pan|budin|tostada|panqueque|bebible)\b/;
const STOP = new Set(['de', 'la', 'el', 'en', 'con', 'mi', 'polvo', 'sabor', 'suplemento', 'scoop', 'medida', 'que', 'cargue', 'nutrition', 'g', 'gr']);

export const kindOf = (f: Pick<FoodItem, 'name'>): 'proteina' | 'creatina' | null => {
  const c = CATEGORY.get(f as FoodItem);
  if (c === 'proteina' || c === 'creatina') return c;
  const n = normalizeText(f.name);
  return KIND_WORDS.creatina.test(n) ? 'creatina' : KIND_WORDS.proteina.test(n) ? 'proteina' : null;
};

/** Palabras que pueden acompañar al suplemento sin cambiar de qué se habla. */
const EXTRA_OK = new Set(['cargue', 'cargada', 'cargado', 'recien', 'acabo', 'tengo', 'suplementos', 'una', 'uno', 'medio', 'media', 'digamos', 'esa', 'ese', 'esta', 'este', 'polvo']);

const significant = (s: string) => normalizeText(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w));

/**
 * Suplemento cargado que nombra la frase ("proteína", "la whey que cargué", "creatina", "Star Nutrition").
 * null = no habla de un suplemento propio (sigue el catálogo como siempre).
 */
export function matchSupplementFood(query: string, foods: FoodItem[] | undefined): FoodItem | null {
  if (!foods?.length) return null;
  const q = normalizeText(query);
  if (!q || NOT_THE_POWDER.test(q)) return null;
  const words = significant(q);
  const hitsOf = (f: FoodItem) => significant(f.name).filter((w) => words.includes(w)).length;
  // Una frase entera ("batido con banana, avena y proteína") no es el suplemento: sólo lo que habla de él.
  const fewOthers = (f: FoodItem, max = 2) => {
    const own = new Set(significant(f.name));
    return words.filter((w) => !own.has(w) && !KIND_WORDS.proteina.test(w) && !KIND_WORDS.creatina.test(w) && !EXTRA_OK.has(w)).length <= max;
  };
  const kindQ = KIND_WORDS.creatina.test(q) ? 'creatina' : KIND_WORDS.proteina.test(q) ? 'proteina' : null;
  if (kindQ) {
    // "proteína" / "creatina": la de ese tipo que más palabras comparte con lo dicho; si empatan, la más nueva.
    const same = foods.filter((f) => kindOf(f) === kindQ).sort((a, b) => hitsOf(b) - hitsOf(a) || b.createdAt - a.createdAt);
    return same[0] && fewOthers(same[0]) ? same[0] : null;
  }
  // Sin decir el tipo, sólo por nombre propio claro ("la Star Platinum"): la mitad o más de sus palabras.
  let best: { f: FoodItem; hits: number } | null = null;
  for (const f of foods) {
    const own = significant(f.name);
    const hits = hitsOf(f);
    if (hits && hits * 2 >= own.length && (!best || hits > best.hits)) best = { f, hits };
  }
  return best && fewOthers(best.f, 1) ? best.f : null;
}

/**
 * Gramos de un suplemento propio en tomas de ESE suplemento (de media en media). Si lo estimado no tiene sentido para
 * esa toma (30 g de una creatina de 7,5 g), se usa 1 toma.
 */
export function supplementGrams(food: FoodItem, grams: number): { grams: number; label?: string } {
  const serving = food.supplementId != null ? food.portions[0] : null;
  if (!serving || !(serving.gramsOrMl > 0)) return { grams };
  const raw = grams / serving.gramsOrMl;
  const n = raw >= 0.4 && raw <= 3.5 ? Math.max(0.5, Math.round(raw * 2) / 2) : 1;
  const word = serving.label.replace(/^1 /, '');
  return { grams: Math.round(serving.gramsOrMl * n * 10) / 10, label: `${String(n).replace('.', ',')} ${n === 1 ? word : `${word}s`}` };
}
