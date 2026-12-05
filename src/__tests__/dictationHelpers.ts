import { parseFullDayConversationalLog, type DayLogParse } from '../utils/fullDayParser';
import type { ResolvedItem } from '../utils/mealResolver';

/** Contexto fijo (13 h, sin base propia: sólo el catálogo offline). */
export const ctx = { foods: [], recipes: [], now: new Date(2026, 11, 5, 13, 0) };
export const parse = (t: string, extra: Partial<Parameters<typeof parseFullDayConversationalLog>[1]> = {}) => parseFullDayConversationalLog(t, { ...ctx, ...extra });

export const items = (p: DayLogParse): ResolvedItem[] => p.meals.flatMap((m) => m.items);
export const known = (p: DayLogParse) => items(p).filter((i) => i.food || i.ingredients);
export const unknownItems = (p: DayLogParse) => items(p).filter((i) => !i.food && !i.ingredients);
export const names = (p: DayLogParse) => known(p).map((i) => i.name);
export const find = (p: DayLogParse, re: RegExp) => known(p).find((i) => re.test(i.name));
export const kcal = (p: DayLogParse) => known(p).reduce((a, i) => a + i.calories, 0);
export const ml = (p: DayLogParse, re?: RegExp) => p.liquids.filter((l) => !re || re.test(l.label)).reduce((a, l) => a + l.ml, 0);
export const stageOf = (p: DayLogParse, re: RegExp) => p.meals.find((m) => m.items.some((i) => re.test(i.name)))?.stageLabel;
/** Ningún ítem reconocido coincide con alguno de estos nombres "inventados". */
export const noneOf = (p: DayLogParse, ...bad: RegExp[]) => known(p).filter((i) => bad.some((re) => re.test(i.name))).map((i) => i.name);
