import type { LlmParse } from '../../api/parse-log';
import type { MealStage } from '../types/nutrition';
import {
  defaultStage,
  extractMood,
  extractWorkouts,
  isBuiltDish,
  isPlainOnly,
  matchLoadedMed,
  normalizeDayText,
  plainLiquidLabel,
  type DayLogContext,
  type DayLogParse,
  type ParsedMeal,
} from './fullDayParser';
import { applySavedMealVariants, decomposeDish, findSavedMeal, fuzzyMatchFood, itemFor, unknownItem, type ResolvedItem } from './mealResolver';
import { parseChunk, resolveGrams } from './naturalLanguageParser';
import { normalizeText } from './foodSearch';

/**
 * Nivel 1 → datos verificados: el LLM sólo dice QUÉ, CUÁNTO y CUÁNDO. Cada ítem se resuelve acá contra la base local
 * (+1.500 alimentos, tu base y tus combos) con el mismo matching estricto del modo offline. Las kcal, macros, sodio y
 * potasio salen siempre de la base; lo que no alcanza confianza queda como "⚠️ No reconocido" para elegirlo.
 */

const MOMENT_STAGE: Record<string, { stage: MealStage; label: string }> = {
  Desayuno: { stage: 'desayuno', label: 'Desayuno' },
  Colación: { stage: 'snack', label: 'Colación' },
  Almuerzo: { stage: 'almuerzo', label: 'Almuerzo' },
  Merienda: { stage: 'merienda', label: 'Merienda' },
  Cena: { stage: 'cena', label: 'Cena' },
  Snack: { stage: 'snack', label: 'Snack' },
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => String(r1(n)).replace('.', ',');

function scaleItem(it: ResolvedItem, f: number): ResolvedItem {
  if (f === 1) return it;
  return {
    ...it,
    grams: Math.round(it.grams * f),
    calories: Math.round(it.calories * f),
    protein: r1(it.protein * f),
    carbs: r1(it.carbs * f),
    fat: r1(it.fat * f),
    ...(it.fiber != null ? { fiber: r1(it.fiber * f) } : {}),
    ...(it.sodiumMg != null ? { sodiumMg: Math.round(it.sodiumMg * f) } : {}),
    ...(it.potassiumMg != null ? { potassiumMg: Math.round(it.potassiumMg * f) } : {}),
    ...(it.ingredients ? { ingredients: it.ingredients.map((x) => ({ ...x, totalGramsOrMl: Math.round(x.totalGramsOrMl * f), calories: Math.round(x.calories * f), protein: r1(x.protein * f), carbs: r1(x.carbs * f), fat: r1(x.fat * f) })) } : {}),
    portionLabel: `${fmt(f)} × ${it.portionLabel}`,
  };
}

const UNIT_WORD: Record<string, string> = { unidad: '', pedacito: 'pedacitos', feta: 'fetas', porcion: 'porciones', plato: 'platos', g: 'g', ml: 'ml', cucharada: 'cucharadas', cucharadita: 'cucharaditas', vaso: 'vasos', taza: 'tazas' };

export function groundLlmParse(llm: LlmParse, ctx: DayLogContext): DayLogParse {
  const pool = { foods: ctx.foods, recipes: ctx.recipes, catalog: ctx.catalog };
  const out: DayLogParse = { meals: [], liquids: [], sleepHours: null, steps: null, workouts: [], weightKg: null, mood: null, repeatYesterday: [], unknown: [], medications: [], engine: 'ia' };
  const byStage = new Map<string, ParsedMeal>();
  const push = (moment: string, it: ResolvedItem) => {
    const s = MOMENT_STAGE[moment] ?? { stage: defaultStage(ctx.now ?? new Date()), label: 'Snack' };
    const key = `${s.stage}|${s.label}`;
    const meal = byStage.get(key) ?? { stage: s.stage, stageLabel: s.label, items: [] };
    meal.items.push(it);
    byStage.set(key, meal);
  };

  for (const m of llm.meals) {
    if (!(m.quantity > 0)) continue;
    const raw = `${m.quantity !== 1 ? `${fmt(m.quantity)} ` : ''}${UNIT_WORD[m.unit] ? `${UNIT_WORD[m.unit]} de ` : ''}${m.query}`.trim();
    // 1) Combo guardado con variantes
    const combo = findSavedMeal(m.query, ctx.recipes);
    if (combo) {
      const mods = m.modifications;
      const rest = [combo.rest, ...(mods?.add ?? []).map((a) => `con ${a}`), ...(mods?.remove ?? []).map((r) => `sin ${r}`)].filter(Boolean).join(' ');
      const it = applySavedMealVariants(combo.recipe, rest, pool, raw);
      push(m.moment, scaleItem(it, (mods?.multiplier ?? 1) * (m.unit === 'unidad' || m.unit === 'porcion' ? m.quantity : 1)));
      continue;
    }
    // 2) Plato armado (hamburguesa, lomito, sándwich): constructor determinístico
    if (isBuiltDish(normalizeText(m.query))) {
      const dish = decomposeDish(m.query, pool);
      if (dish) {
        push(m.moment, scaleItem(dish, m.unit === 'unidad' ? m.quantity : 1));
        continue;
      }
    }
    // 3) Alimento simple con matching estricto
    const hit = fuzzyMatchFood(m.query, pool);
    if (!hit) {
      push(m.moment, unknownItem(raw));
      continue;
    }
    let grams: number;
    let label: string;
    if (m.unit === 'g' || m.unit === 'ml') {
      grams = m.quantity;
      label = `${fmt(grams)} ${m.unit}`;
    } else if (m.estimatedGrams && m.estimatedGrams > 0) {
      grams = m.estimatedGrams;
      label = `${fmt(m.quantity)} ${m.unit === 'unidad' ? (m.quantity === 1 ? 'unidad' : 'unidades') : UNIT_WORD[m.unit] || m.unit} (${Math.round(grams)} ${hit.food.unitType})`;
    } else {
      const g = resolveGrams(parseChunk(raw), hit.food);
      grams = g.grams;
      label = g.label;
    }
    push(m.moment, itemFor(raw, hit.food, grams, label, hit.from));
  }

  for (const l of llm.liquids) {
    const bev = normalizeText(l.beverage);
    const plain = plainLiquidLabel(bev);
    if (plain && isPlainOnly(bev)) {
      out.liquids.push({ raw: l.beverage, label: plain, ml: l.totalMl, detail: l.containerType ? `${l.containerType} · ${l.totalMl} ml` : `${l.totalMl} ml` });
      continue;
    }
    // Bebida con calorías que vino como líquido: va a comidas en ml, resuelta contra la base.
    const hit = fuzzyMatchFood(bev, pool);
    if (hit) push('Snack', itemFor(l.beverage, hit.food, l.totalMl, `${l.totalMl} ml`, hit.from));
    else out.liquids.push({ raw: l.beverage, label: l.beverage.charAt(0).toUpperCase() + l.beverage.slice(1), ml: l.totalMl, detail: `${l.totalMl} ml` });
  }

  for (const name of llm.medications) {
    const med = matchLoadedMed(normalizeText(name), ctx.medications);
    const label = med?.name ?? name.charAt(0).toUpperCase() + name.slice(1);
    if (!out.medications.some((x) => x.name === label)) out.medications.push({ raw: name, name: label, ...(med?.id != null ? { medicationId: med.id } : {}) });
  }

  const h = llm.habits;
  out.sleepHours = h.sleepHours != null && h.sleepHours > 0 && h.sleepHours <= 20 ? Math.round(h.sleepHours * 100) / 100 : null;
  out.steps = h.dailySteps != null && h.dailySteps > 0 ? Math.min(150000, Math.round(h.dailySteps)) : null;
  out.weightKg = h.weightKg != null && h.weightKg >= 25 && h.weightKg <= 350 ? r1(h.weightKg) : null;
  if (h.workoutNote) {
    const note = normalizeDayText(h.workoutNote);
    const w = extractWorkouts(/\b(gimnasio|gym|entrene|corri|camine|bici|nade|futbol|yoga|pesas)\b/.test(note) ? note : `fui al gimnasio ${note}`).workouts;
    out.workouts = w.length ? w : [{ raw: h.workoutNote, label: h.workoutNote.charAt(0).toUpperCase() + h.workoutNote.slice(1), muscleGroups: [], activity: 'pesas_moderado', durationMin: 60, durationAssumed: true }];
  }
  if (h.moodLabel || h.moodNote) {
    const text = [h.moodLabel, h.moodNote].filter(Boolean).join(', ');
    const mood = extractMood(normalizeDayText(`me siento ${text}`), text)?.mood;
    out.mood = mood ?? { tags: [h.moodLabel ?? 'Ánimo'], feeling: 'bien', note: h.moodNote ?? '' };
  }
  out.meals = [...byStage.values()];
  return out;
}
