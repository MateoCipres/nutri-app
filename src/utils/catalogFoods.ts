import { WORLD_CATALOG, type CatalogFood } from '../data/worldCatalog';
import type { FoodItem } from '../types/nutrition';
import { normalizeText, scoreFoodMatch } from './foodSearch';

/** Funciones puras sobre el catálogo mundial (sin Dexie): búsqueda y conversión a FoodItem. */

/** Relevancia de un ítem del catálogo (nombre o alias). */
export function catalogScore(item: Pick<CatalogFood, 'name' | 'aliases'>, query: string): number {
  let best = scoreFoodMatch(item.name, query);
  if (best < 60 && item.aliases) {
    for (const a of item.aliases) best = Math.max(best, Math.min(59, scoreFoodMatch(a, query)));
  }
  return best;
}

/** Busca en el catálogo mundial (sin red). Empates: nombre más corto primero (lo más "genérico"). */
export function searchCatalog(query: string, limit = 40): CatalogFood[] {
  if (!normalizeText(query)) return [];
  return WORLD_CATALOG.map((item) => ({ item, score: catalogScore(item, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name, 'es'))
    .slice(0, limit)
    .map((x) => x.item);
}

/** Ítem del catálogo con forma de FoodItem (sin id todavía), para calcular macros y porciones. */
export function catalogToFood(item: CatalogFood): FoodItem {
  return {
    name: item.name,
    brand: item.ref === 'Estimado' ? 'Catálogo KCALA (estimado)' : 'Catálogo KCALA',
    unitType: item.unitType,
    baseAmount: 100,
    calories: item.calories,
    protein: item.protein,
    carbs: item.carbs,
    fat: item.fat,
    sodiumMg: item.sodiumMg,
    potassiumMg: item.potassiumMg,
    portions: item.portions.map((p, i) => ({ id: `${item.key}-${i}`, label: p.label, gramsOrMl: p.gramsOrMl })),
    source: 'catalogo',
    catalogKey: item.key,
    createdAt: 0,
  };
}

/** Catálogo completo como FoodItem (se arma una sola vez). */
let catalogFoodsCache: FoodItem[] | null = null;
export function catalogFoods(): FoodItem[] {
  if (!catalogFoodsCache) catalogFoodsCache = WORLD_CATALOG.map(catalogToFood);
  return catalogFoodsCache;
}

