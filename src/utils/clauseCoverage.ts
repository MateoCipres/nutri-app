import { normalizeText } from './foodSearch';

/**
 * Red de seguridad para la IA: "cené 4 triples de verdura y una porción de tarta de pollo" tiene que dar las DOS cosas.
 * El parser offline separa bien las cláusulas por "y" / comas; si la IA se saltea alguna, se recupera de ahí.
 */

const NOISE = new Set([
  'de', 'del', 'con', 'y', 'e', 'la', 'el', 'los', 'las', 'al', 'a', 'en', 'sin', 'un', 'una', 'uno', 'unos', 'unas',
  'dos', 'tres', 'cuatro', 'cinco', 'seis', 'media', 'medio', 'porcion', 'porciones', 'plato', 'platos', 'unidad',
  'unidades', 'vaso', 'vasos', 'taza', 'tazas', 'poco', 'poquito', 'pedazo', 'pedazos', 'feta', 'fetas', 'come', 'comi',
  'cene', 'merende', 'almorce', 'desayune', 'tome', 'mas', 'otra', 'otro', 'rico', 'rica', 'grande', 'chico', 'chica',
]);

/** Palabras que nombran la comida (sin cantidades ni verbos), en singular. */
export function contentWords(s: string): string[] {
  return normalizeText(s.replace(/\([^)]*\)/g, ' '))
    .split(' ')
    .filter((w) => w.length > 2 && !/^\d/.test(w) && !NOISE.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w))
    .map((w) => SYNONYM[w] ?? w);
}

const SYNONYM: Record<string, string> = { sanguche: 'sandwich', sanguich: 'sandwich', sanwich: 'sandwich', sandwiche: 'sandwich', verdur: 'verdura' };

const has = (pool: string[], w: string) => pool.some((p) => p === w || (w.length >= 5 && p.length >= 5 && (p.startsWith(w) || w.startsWith(p))));

/**
 * ¿Algo de lo que entendió la IA nombra esta cláusula? Alcanza con que UNO de sus textos tenga 2/3 de las palabras de
 * la cláusula (o del alimento que encontró el parser offline). "tarta de pollo" no queda cubierta por "Tarta bombón".
 */
export function clauseCovered(clause: string, offlineName: string | null, understood: string[]): boolean {
  const pools = understood.map(contentWords);
  const ok = (words: string[]) => !words.length || pools.some((p) => words.filter((w) => has(p, w)).length / words.length >= 0.66);
  return ok(contentWords(clause)) || (offlineName != null && ok(contentWords(offlineName)));
}

import type { DayLogParse, ParsedMeal } from './fullDayParser';
import type { VoiceFood } from '../services/voiceLog';

/** Modo Normal: suma a lo de la IA las comidas que el parser offline encontró y la IA salteó (en su misma comida). */
export function recoverDroppedClauses(ai: DayLogParse, offline: DayLogParse): DayLogParse {
  const understood = [
    ...ai.meals.flatMap((m) => m.items.flatMap((i) => [i.raw, i.name, i.food?.name ?? '', ...(i.ingredients ?? []).map((g) => g.foodName)])),
    ...ai.liquids.flatMap((l) => [l.raw, l.label]),
    ...ai.unknown,
  ].filter(Boolean);
  // Si la IA no encontró ninguna comida, no se completa con palabras clave (puede ser una pregunta o nada para anotar).
  if (!ai.meals.length) return ai;
  const meals: ParsedMeal[] = ai.meals.map((m) => ({ ...m, items: [...m.items] }));
  let added = 0;
  for (const om of offline.meals)
    for (const it of om.items) {
      // Sólo lo que el parser reconoce con su nombre ("tarta de pollo" → Tarta de pollo); nada aproximado ni ⚠️.
      if (!(it.food || it.ingredients) || !namesClause(it.raw, it.name)) continue;
      if (clauseCovered(it.raw, it.name, understood)) continue;
      const meal = meals.find((m) => m.stage === om.stage && m.stageLabel === om.stageLabel) ?? meals[meals.push({ stage: om.stage, stageLabel: om.stageLabel, items: [] }) - 1];
      meal.items.push(it);
      understood.push(it.raw, it.name);
      added++;
    }
  return added ? { ...ai, meals } : ai;
}

/** ¿Todas las palabras de `a` están en `b`? */
export function wordsIn(a: string, b: string): boolean {
  const wa = contentWords(a);
  const wb = contentWords(b);
  return wa.length > 0 && wa.every((w) => has(wb, w));
}

/** ¿El alimento nombra todo lo dicho? ("4 triples de verdura" → Sándwich de miga triple de verdura: sí; "barra snack" → Barra de frutos secos: no). */
export function namesClause(clause: string, foodName: string): boolean {
  const said = contentWords(clause);
  const name = contentWords(foodName);
  // Una sola palabra ("barra") con un nombre más largo es una suposición: no alcanza.
  if (said.length === 1 && name.length > 1) return false;
  return said.length > 0 && said.every((w) => has(name, w));
}

/** Dieta Recetada: lo mismo con los textos que evalúa el semáforo. */
export function recoverDroppedFoods<T extends Pick<VoiceFood, 'text'>>(ai: T[], offline: T[], liquids: string[] = []): T[] {
  if (!ai.length) return ai;
  const understood = [...ai.map((f) => f.text), ...liquids];
  const out = [...ai];
  for (const f of offline) {
    if (clauseCovered(f.text, null, understood)) continue;
    out.push(f);
    understood.push(f.text);
  }
  return out;
}
