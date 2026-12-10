import { db } from '../db/database';
import type { MealEntry, MealStage } from '../types/nutrition';
import { ensureFoodId } from './catalogSearch';
import { normalizeText } from '../utils/foodSearch';
import { matchConfidence, type FoodPool, type ResolvedItem } from '../utils/mealResolver';
import { parseFullDayConversationalLog, type DayLogParse } from '../utils/fullDayParser';

/**
 * Bloque 1 — comandos de edición sin internet sobre lo ya anotado hoy:
 *  · "sacá la banana de la merienda" → borra ese registro.
 *  · "cambiá el arroz por 150 g" → le cambia los gramos (macros proporcionales).
 *  · "cambiá el arroz por fideos" → cambia el alimento (mismos gramos si no se dicen otros).
 *  · "agregá una manzana a la cena" → arma la revisión con la manzana ya en la cena.
 * Todo con "Deshacer". Si no se encuentra qué cambiar, se avisa y no se toca nada.
 */

export type EditCommand =
  | { kind: 'remove'; what: string; stage?: MealStage }
  | { kind: 'regram'; what: string; grams: number; stage?: MealStage }
  | { kind: 'replace'; what: string; by: string; stage?: MealStage }
  | { kind: 'add'; what: string; stage: MealStage };

const STAGES: [RegExp, MealStage][] = [
  [/^desayuno$/, 'desayuno'],
  [/^(?:almuerzo|mediodia)$/, 'almuerzo'],
  [/^merienda$/, 'merienda'],
  [/^cena$/, 'cena'],
  [/^(?:snacks?|colacion|picoteo)$/, 'snack'],
];
const STAGE_RE = String.raw`(desayuno|almuerzo|mediodia|merienda|cena|snacks?|colacion|picoteo)`;
const stageOf = (w?: string): MealStage | undefined => (w ? STAGES.find(([re]) => re.test(w))?.[1] : undefined);
const ART = String.raw`(?:(?:el|la|los|las|lo|un|una|unos|unas|mi|mis)\s+)?`;
const FROM = String.raw`(?:\s+(?:de|del|en|en el|en la|a la|al)\s+(?:la\s+|el\s+)?${STAGE_RE})?`;

const clean = (s: string) =>
  normalizeText(s.replace(/(\d),(\d)/g, '$1.$2'))
    .replace(/(\d) (\d)/g, '$1.$2')
    .replace(/[.!?]+$/g, '')
    .trim();

export function parseEditCommand(text: string): EditCommand | null {
  // normalizeText saca la puntuación: "1,5" se conserva aparte.
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[¡!¿?.,;]+(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return null;
  let m = t.match(new RegExp(String.raw`^(?:saca(?:le)?|saque|borra(?:le)?|borre|quita(?:le)?|quite|elimina|elimine)\s+${ART}(.+?)${FROM}$`));
  if (m) return { kind: 'remove', what: m[1].trim(), stage: stageOf(m[2]) };
  m = t.match(new RegExp(String.raw`^(?:cambia(?:le)?|cambie|corregi|corrija|pone(?:le)?|pon(?:e|i)?)\s+${ART}(.+?)${FROM}\s+(?:por|a|en)\s+(\d+(?:\.\d+)?)\s*(?:g|gr|grs|gramos|ml|cc)?$`));
  if (m) return { kind: 'regram', what: m[1].trim(), grams: Number(m[3]), stage: stageOf(m[2]) };
  m = t.match(new RegExp(String.raw`^(?:cambia(?:le)?|cambie|reemplaza|reemplace)\s+${ART}(.+?)${FROM}\s+por\s+(.+)$`));
  if (m && !/^\d/.test(m[3])) return { kind: 'replace', what: m[1].trim(), by: m[3].trim(), stage: stageOf(m[2]) };
  m = t.match(new RegExp(String.raw`^(?:agrega(?:le)?|agregue|suma(?:le)?|sume|anota|anote)\s+(.+?)\s+(?:a|al|en|en el|en la|para|para el|para la|a la)\s+(?:la\s+|el\s+)?${STAGE_RE}$`));
  if (m) {
    const stage = stageOf(m[2]);
    if (stage) return { kind: 'add', what: m[1].trim(), stage };
  }
  return null;
}

/** El registro de hoy que mejor coincide con lo nombrado ("la banana" → "Banana"); el más reciente si hay varios. */
export function findEntry(entries: MealEntry[], what: string, stage?: MealStage): MealEntry | null {
  const q = clean(what);
  const pool = stage ? entries.filter((e) => e.stage === stage) : entries;
  let best: { e: MealEntry; score: number } | null = null;
  for (const e of pool) {
    const name = normalizeText(e.foodName);
    const conf = Math.max(matchConfidence(e.foodName, what), name.split(' ').some((w) => w.replace(/s$/, '') === q.replace(/s$/, '')) ? 0.9 : 0, name.startsWith(q) ? 0.95 : 0);
    if (conf < 0.82) continue;
    if (!best || conf > best.score || (conf === best.score && (e.id ?? 0) > (best.e.id ?? 0))) best = { e, score: conf };
  }
  return best?.e ?? null;
}

const STAGE_NAME: Record<MealStage, string> = { desayuno: 'el desayuno', almuerzo: 'el almuerzo', merienda: 'la merienda', cena: 'la cena', snack: 'los snacks' };

export type EditResult =
  | { ok: true; message: string; undo: () => Promise<void> }
  | { ok: true; message: string; preview: DayLogParse }
  | { ok: false; message: string };

const scale = (e: MealEntry, grams: number): MealEntry => {
  const k = e.totalGramsOrMl > 0 ? grams / e.totalGramsOrMl : 0;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    ...e,
    totalGramsOrMl: grams,
    calories: Math.round(e.calories * k),
    protein: r1(e.protein * k),
    carbs: r1(e.carbs * k),
    fat: r1(e.fat * k),
    ...(e.fiber != null ? { fiber: r1(e.fiber * k) } : {}),
    ...(e.sodiumMg != null ? { sodiumMg: Math.round(e.sodiumMg * k) } : {}),
    ...(e.potassiumMg != null ? { potassiumMg: Math.round(e.potassiumMg * k) } : {}),
    ...(e.ingredients ? { ingredients: e.ingredients.map((i) => ({ ...i, totalGramsOrMl: Math.round(i.totalGramsOrMl * k), calories: Math.round(i.calories * k), protein: r1(i.protein * k), carbs: r1(i.carbs * k), fat: r1(i.fat * k) })) } : {}),
    portionLabel: `${grams} ${/\bml\b/.test(e.portionLabel) ? 'ml' : 'g'}`,
  };
};

/** Aplica el comando sobre los registros del día. `pool`: alimentos para "cambiá X por Y" y "agregá …". */
export async function applyEditCommand(cmd: EditCommand, date: string, pool: FoodPool & { now?: Date }): Promise<EditResult> {
  if (cmd.kind === 'add') {
    const p = parseFullDayConversationalLog(cmd.what, { foods: pool.foods, recipes: pool.recipes, now: pool.now });
    if (!p.meals.length) return { ok: false, message: `No reconocí "${cmd.what}". Probá con otras palabras.` };
    const label = STAGE_NAME[cmd.stage].replace(/^(el|la|los) /, '');
    const items = p.meals.flatMap((m) => m.items);
    p.meals = [{ stage: cmd.stage, stageLabel: label.charAt(0).toUpperCase() + label.slice(1), items, timeTouched: false }];
    return { ok: true, message: `Revisá y guardá: va a ${STAGE_NAME[cmd.stage]}.`, preview: p };
  }
  const entries = await db.entries.where('date').equals(date).toArray();
  const e = findEntry(entries, cmd.what, cmd.stage);
  const where = cmd.stage ? ` en ${STAGE_NAME[cmd.stage]}` : ' hoy';
  if (!e || e.id == null) return { ok: false, message: `No encontré "${cmd.what}"${where}. No cambié nada.` };
  const prev = { ...e };
  const restore = async () => {
    await db.entries.put(prev);
  };
  if (cmd.kind === 'remove') {
    await db.entries.delete(e.id);
    return { ok: true, message: `🗑️ Saqué ${e.foodName} de ${STAGE_NAME[e.stage]}`, undo: restore };
  }
  if (cmd.kind === 'regram') {
    if (!(cmd.grams > 0 && cmd.grams <= 5000)) return { ok: false, message: 'Esa cantidad no parece real. No cambié nada.' };
    await db.entries.put(scale(e, cmd.grams));
    return { ok: true, message: `✏️ ${e.foodName}: ahora ${cmd.grams} ${/\bml\b/.test(e.portionLabel) ? 'ml' : 'g'}`, undo: restore };
  }
  // replace: el alimento nuevo con sus gramos si se dicen ("por 100 g de fideos"), si no los mismos gramos.
  const hasQty = /^(?:\d|un |una |dos |tres |medio |media )/.test(clean(cmd.by));
  const p = parseFullDayConversationalLog(hasQty ? cmd.by : `${e.totalGramsOrMl} g de ${cmd.by}`, { foods: pool.foods, recipes: pool.recipes, now: pool.now });
  const it: ResolvedItem | undefined = p.meals.flatMap((m) => m.items).find((i) => i.food && !i.ingredients);
  if (!it?.food) return { ok: false, message: `No reconocí "${cmd.by}". No cambié nada.` };
  const next: MealEntry = {
    ...e,
    foodId: await ensureFoodId(it.food),
    foodName: it.food.name,
    portionLabel: `${it.grams} ${it.food.unitType}`,
    totalGramsOrMl: it.grams,
    calories: it.calories,
    protein: it.protein,
    carbs: it.carbs,
    fat: it.fat,
  };
  delete next.ingredients;
  delete next.recipeId;
  delete next.supplementId;
  delete next.fiber;
  delete next.sodiumMg;
  delete next.potassiumMg;
  if (it.fiber != null) next.fiber = it.fiber;
  if (it.sodiumMg != null) next.sodiumMg = it.sodiumMg;
  if (it.potassiumMg != null) next.potassiumMg = it.potassiumMg;
  await db.entries.put(next);
  return { ok: true, message: `✏️ Cambié ${e.foodName} por ${it.food.name} (${it.grams} ${it.food.unitType})`, undo: restore };
}
