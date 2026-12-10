import type { FoodItem } from '../types/nutrition';
import { catalogToFood, searchCatalog } from './catalogFoods';
import { normalizeText, searchFoods } from './foodSearch';
import { parseChunk } from './naturalLanguageParser';
import { fuzzyMatchFood } from './mealResolver';

/**
 * Bloque 1 — "No reconocido" nunca inventa: ofrece hasta 3 candidatos para elegir de un toque (primero lo propio, después
 * el catálogo). Si lo dicho tiene varias palabras y nada coincide entero, prueba con cada palabra larga ("fideos con tuko" →
 * Fideos…).
 */
export function unknownCandidates(raw: string, foods: FoodItem[], max = 3): FoodItem[] {
  const text = parseChunk(raw).foodText;
  const q = normalizeText(text);
  if (q.length < 2) return [];
  const out: FoodItem[] = [];
  const push = (f: FoodItem) => {
    if (out.length < max && !out.some((x) => normalizeText(x.name) === normalizeText(f.name))) out.push(f);
  };
  const tryQuery = (s: string) => {
    for (const f of searchFoods(foods, s).slice(0, max)) push(f);
    for (const c of searchCatalog(s, max * 2)) push(catalogToFood(c));
  };
  // 1) Cada palabra larga que SÍ se reconoce con confianza ("fideos con tuko" → Fideos).
  for (const w of q.split(' ').filter((x) => x.length >= 4)) {
    const hit = fuzzyMatchFood(w, { foods });
    if (hit) push(hit.food);
  }
  // 2) Búsqueda amplia (propio y catálogo) con la frase y después con cada palabra.
  if (out.length < max) tryQuery(text);
  if (out.length < max) for (const w of q.split(' ').filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) tryQuery(w);
  return out;
}
