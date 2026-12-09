import { db } from '../db/database';
import { activityById, metCalories } from './workoutMath';
import { ensureFoodId } from './catalogSearch';
import { markSupplementTaken, unmarkSupplementTaken } from './supplementStock';
import { supplementAmountFor } from './supplementFoods';
import type { DailySleep, DailySteps, MealEntry, MedicationLog, WeightLog, WellbeingLog } from '../types/nutrition';
import { daySchedule, setMedicationStatus, toMin } from './medications';
import type { DayLogParse } from '../utils/fullDayParser';
import { ingredientFrom, totalsOf, type ResolvedItem } from '../utils/mealResolver';
import { catalogFoods } from '../utils/catalogFoods';
import { normalizeText } from '../utils/foodSearch';
import type { FoodItem, RecipeIngredient, SavedRecipe } from '../types/nutrition';
import { currentTimeHHmm, defaultTimeForStage, shiftDateKey } from '../utils/helpers';

/**
 * Guarda el registro conversacional en una sola pasada y devuelve lo necesario para "↩️ Deshacer".
 * Nunca borra datos previos: lo que se reemplaza (peso, sueño, pasos, ánimo del día) se guarda para reponerlo.
 */

export interface DayLogUndo {
  date: string;
  entryIds: number[];
  waterIds: number[];
  workoutIds: number[];
  weight?: { id: number; prev: WeightLog | null };
  sleep?: { prev: DailySleep | null };
  steps?: { prev: DailySteps | null };
  wellbeing?: { id: number; prev: WellbeingLog | null };
  /** Tomas de medicación marcadas como "tomado" (con su estado anterior para deshacer). */
  meds?: { medicationId: number; time: string; prev: MedicationLog | null }[];
  /** Combinadas nuevas creadas con "💾 Guardar también en Mis Combinadas". */
  recipeIds?: number[];
  /** Suplementos marcados como tomados por una comida ("el batido con la proteína y la creatina"). */
  supplementLogIds?: number[];
}

/** Suplementos propios que hay en lo que se va a guardar, con los gramos de cada uno (sumados si se repite). */
export function supplementsInLog(p: DayLogParse): Map<number, number> {
  const out = new Map<number, number>();
  const add = (food: { supplementId?: number } | null | undefined, grams: number) => {
    if (food?.supplementId == null || !(grams > 0)) return;
    out.set(food.supplementId, (out.get(food.supplementId) ?? 0) + grams);
  };
  for (const meal of p.meals)
    for (const it of meal.items) {
      if (it.parts) for (const x of it.parts) add(x.food, x.grams);
      else if (it.ingredients) for (const x of it.ingredients) add(x, x.totalGramsOrMl);
      else add(it.food, it.grams);
    }
  return out;
}

/** El suplemento vive en Suplementos, no en la base de alimentos: en la comida queda sin id de alimento. */
const foodIdFor = (food: FoodItem) => (food.supplementId != null ? Promise.resolve(0) : ensureFoodId(food));

export interface SaveDayLogOptions {
  date: string;
  /** En Dieta Recetada, las bebidas con calorías (leche, jugo) también suman al tope de líquidos. */
  clinical: boolean;
  /** Peso para estimar las calorías del entreno por MET. */
  weightKg: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export async function saveDayLog(p: DayLogParse, opt: SaveDayLogOptions): Promise<DayLogUndo> {
  const { date } = opt;
  const undo: DayLogUndo = { date, entryIds: [], waterIds: [], workoutIds: [] };
  const now = currentTimeHHmm();

  // Los alimentos del catálogo se copian a la base antes de la transacción (ensureFoodId abre la suya).
  const foodIds = new Map<object, number>();
  // Un alimento creado en la revisión con "Guardar en mis alimentos" destildado sólo queda en el día (foodId 0).
  for (const meal of p.meals) for (const it of meal.items) if (it.food && !it.ingredients && it.keepInFoods !== false) foodIds.set(it, await foodIdFor(it.food));

  await db.transaction('rw', [db.entries, db.waterLogs, db.workoutLogs, db.weightLogs, db.dailySleep, db.dailySteps, db.wellbeingLogs], async () => {
    // Comidas
    const entries: MealEntry[] = [];
    const clinicalLiquids: { label: string; ml: number }[] = [];
    for (const meal of p.meals) {
      const time = meal.time && /^\d{2}:\d{2}$/.test(meal.time) ? meal.time : defaultTimeForStage(meal.stage);
      for (const it of meal.items) {
        if (it.grams <= 0 && !it.ingredients) continue;
        const base = {
          date,
          stage: meal.stage,
          time,
          calories: it.calories,
          protein: it.protein,
          carbs: it.carbs,
          fat: it.fat,
          ...(it.fiber != null ? { fiber: it.fiber } : {}),
          ...(it.sodiumMg != null ? { sodiumMg: it.sodiumMg } : {}),
          ...(it.potassiumMg != null ? { potassiumMg: it.potassiumMg } : {}),
          viaVoice: true,
        };
        if (it.ingredients) {
          entries.push({
            ...base,
            foodId: 0,
            ...(it.recipeId != null ? { recipeId: it.recipeId } : {}),
            foodName: it.note ? `${it.name} (${it.note})` : it.name,
            portionLabel: it.portionLabel,
            quantityMultiplier: 1,
            totalGramsOrMl: it.grams,
            ingredients: it.ingredients,
          });
        } else if (it.food) {
          entries.push({
            ...base,
            foodId: foodIds.get(it) ?? 0,
            foodName: it.food.name,
            portionLabel: it.portionLabel.includes(` ${it.food.unitType}`) ? it.portionLabel : `${it.portionLabel} (${it.grams} ${it.food.unitType})`,
            quantityMultiplier: 1,
            totalGramsOrMl: it.grams,
          });
          if (opt.clinical && it.food.unitType === 'ml') clinicalLiquids.push({ label: it.food.name, ml: it.grams });
        }
      }
    }
    // "Lo mismo de ayer"
    if (p.repeatYesterday.length) {
      const y = await db.entries.where('date').equals(shiftDateKey(date, -1)).toArray();
      for (const e of y) {
        if (!p.repeatYesterday.includes(e.stage) || e.supplementLogId) continue;
        const { id: _id, ...rest } = e;
        void _id;
        entries.push({ ...rest, date });
      }
    }
    if (entries.length) undo.entryIds = (await db.entries.bulkAdd(entries, { allKeys: true })) as number[];

    // Líquidos
    const water = [...p.liquids.map((l) => ({ label: l.label, ml: l.ml })), ...clinicalLiquids]
      .filter((l) => l.ml > 0)
      .map((l) => ({ date, time: now, ml: Math.round(l.ml), label: l.label }));
    if (water.length) undo.waterIds = (await db.waterLogs.bulkAdd(water, { allKeys: true })) as number[];

    // Sueño y pasos (una fila por día: se reemplaza y se guarda la anterior)
    if (p.sleepHours != null && p.sleepHours > 0 && p.sleepHours <= 20) {
      const cur = (await db.dailySleep.where('date').equals(date).first()) ?? null;
      undo.sleep = { prev: cur };
      const row = { date, hours: Math.round(p.sleepHours * 100) / 100, source: 'manual' as const, updatedAt: Date.now() };
      if (cur?.id != null) await db.dailySleep.update(cur.id, row);
      else await db.dailySleep.add(row);
    }
    if (p.steps != null && p.steps > 0) {
      const cur = (await db.dailySteps.where('date').equals(date).first()) ?? null;
      undo.steps = { prev: cur };
      const row = { date, steps: Math.min(150000, Math.round(p.steps)), source: 'manual' as const, updatedAt: Date.now() };
      if (cur?.id != null) await db.dailySteps.update(cur.id, row);
      else await db.dailySteps.add(row);
    }

    // Entrenos (estimación por MET; el usuario puede corregir en Entrenos)
    for (const w of p.workouts) {
      if (!(w.durationMin > 0)) continue;
      const id = (await db.workoutLogs.add({
        date,
        startTime: now,
        activity: w.activity,
        durationMin: Math.round(w.durationMin),
        caloriesBurned: metCalories(activityById(w.activity).met, opt.weightKg, w.durationMin),
        caloriesSource: 'met',
        rpe: 6,
        notes: w.label + (w.durationAssumed ? ' (duración estimada)' : ''),
        createdAt: Date.now(),
      })) as number;
      undo.workoutIds.push(id);
    }

    // Peso del día
    if (p.weightKg != null && p.weightKg >= 25 && p.weightKg <= 350) {
      const cur = (await db.weightLogs.where('date').equals(date).first()) ?? null;
      if (cur?.id != null) {
        await db.weightLogs.update(cur.id, { weightKg: r1(p.weightKg) });
        undo.weight = { id: cur.id, prev: cur };
      } else {
        const id = (await db.weightLogs.add({ date, weightKg: r1(p.weightKg) })) as number;
        undo.weight = { id, prev: null };
      }
    }

    // Cómo me siento (etiquetas + nota literal). Un remedio confirmado sin identificar ("tomó este medicamento") no
    // inventa cuál fue: queda anotado acá, con la hora, para que lo vea quien lo cuida.
    const genericMeds = (p.medications ?? []).filter((m) => m.confirmed !== false && m.medicationId == null && m.generic);
    const medNote = genericMeds.length ? `💊 Medicación tomada (${now}${genericMeds[0].timeContext ? `, ${genericMeds[0].timeContext}` : ''})` : null;
    if (p.mood || medNote) {
      const cur = (await db.wellbeingLogs.where('date').equals(date).last()) ?? null;
      const note = [cur?.note, p.mood?.note, medNote].filter(Boolean).join(' · ');
      const feeling = p.mood?.feeling ?? cur?.feeling ?? 'bien';
      const tags = p.mood?.tags ?? [];
      const moods = [...new Set([...(cur?.moods ?? []), ...tags])];
      const row = { date, feeling, note: note || undefined, moods, createdAt: cur?.createdAt ?? Date.now() };
      if (cur?.id != null) {
        await db.wellbeingLogs.put({ ...row, id: cur.id });
        undo.wellbeing = { id: cur.id, prev: cur };
      } else {
        const id = (await db.wellbeingLogs.add(row)) as number;
        undo.wellbeing = { id, prev: null };
      }
    }
  });

  // "💾 Guardar también en Mis Combinadas": la comida tal como quedó en la revisión, como combinada reutilizable.
  const combos = p.meals.flatMap((m) => m.items).filter((it) => it.saveAsComboName && it.saveAsCombo !== false && (it.food || it.ingredients));
  if (combos.length) {
    const taken = new Set((await db.recipes.toArray()).map((r) => normalizeText(r.name)));
    for (const it of combos) {
      const ingredients = await comboIngredients(it, foodIds);
      if (!ingredients.length) continue;
      let name = it.saveAsComboName!.trim();
      for (let k = 2; taken.has(normalizeText(name)); k++) name = `${it.saveAsComboName!.trim()} (${k})`;
      taken.add(normalizeText(name));
      const t = totalsOf(ingredients);
      const recipe: SavedRecipe = { name, ingredients, totalCalories: t.calories, totalProtein: t.protein, totalCarbs: t.carbs, totalFat: t.fat, totalGramsOrMl: t.grams, servings: 1, createdAt: Date.now() };
      (undo.recipeIds ??= []).push((await db.recipes.add(recipe)) as number);
    }
  }

  // Remedios: "tomó la pastilla de la presión" marca la toma pendiente más vieja que ya tocaba (o la más cercana).
  for (const pm of p.medications ?? []) {
    if (pm.medicationId == null || pm.confirmed === false) continue;
    const med = await db.medications.get(pm.medicationId);
    if (!med?.active) continue;
    const logs = await db.medicationLogs.where('date').equals(date).toArray();
    const nowMin = toMin(now);
    const sched = daySchedule([med], logs, date, nowMin, date);
    const pending = sched.filter((x) => x.status === 'pendiente');
    const due = pending.filter((x) => toMin(x.time) <= nowMin + 60);
    const pick = due[0] ?? [...(pending.length ? pending : sched)].sort((a, b) => Math.abs(toMin(a.time) - nowMin) - Math.abs(toMin(b.time) - nowMin))[0];
    if (!pick || pick.status === 'tomado') continue;
    const prev = logs.find((l) => l.medicationId === med.id && l.time === pick.time) ?? null;
    await setMedicationStatus(med.id!, date, pick.time, 'tomado', now);
    (undo.meds ??= []).push({ medicationId: med.id!, time: pick.time, prev });
  }

  // Suplementos: "un scoop de la proteína que cargué" en el batido también marca la toma del día (una vez por día;
  // sus macros ya están en la comida, así que la toma no suma otra vez al diario).
  for (const [supplementId, grams] of supplementsInLog(p)) {
    const s = await db.supplements.get(supplementId);
    if (!s || s.active === false) continue;
    if ((await db.supplementLogs.where('date').equals(date).toArray()).some((l) => l.supplementId === supplementId)) continue;
    const log = await markSupplementTaken(s, date, now, supplementAmountFor(s, grams), true);
    if (log.id != null) (undo.supplementLogIds ??= []).push(log.id);
  }
  return undo;
}

/** Ingredientes con id real en la base (los del catálogo se copian a la base, como al guardar una comida). */
async function comboIngredients(it: ResolvedItem, foodIds: Map<object, number>): Promise<RecipeIngredient[]> {
  if (it.parts && it.ingredients && it.parts.length === it.ingredients.length) {
    const out: RecipeIngredient[] = [];
    for (let i = 0; i < it.parts.length; i++) out.push({ ...it.ingredients[i], foodId: await foodIdFor(it.parts[i].food) });
    return out;
  }
  if (it.ingredients) {
    const out: RecipeIngredient[] = [];
    for (const x of it.ingredients) {
      if (x.foodId) out.push(x);
      else {
        const food = catalogFoods().find((f) => f.name === x.foodName);
        out.push(food ? { ...x, foodId: await ensureFoodId(food) } : x);
      }
    }
    return out;
  }
  if (it.food && it.grams > 0) return [{ ...ingredientFrom(it.food, it.grams, it.portionLabel), foodId: foodIds.get(it) ?? (await foodIdFor(it.food)) }];
  return [];
}

/** Revierte exactamente lo que hizo saveDayLog. */
export async function undoDayLog(u: DayLogUndo): Promise<void> {
  for (const id of u.supplementLogIds ?? []) {
    const log = await db.supplementLogs.get(id);
    const s = log ? await db.supplements.get(log.supplementId) : undefined;
    if (log && s) await unmarkSupplementTaken(s, log, u.date);
  }
  for (const m of u.meds ?? []) await setMedicationStatus(m.medicationId, u.date, m.time, m.prev?.status ?? null, m.prev?.takenAt);
  if (u.recipeIds?.length) await db.recipes.bulkDelete(u.recipeIds);
  await db.transaction('rw', [db.entries, db.waterLogs, db.workoutLogs, db.weightLogs, db.dailySleep, db.dailySteps, db.wellbeingLogs], async () => {
    if (u.entryIds.length) await db.entries.bulkDelete(u.entryIds);
    if (u.waterIds.length) await db.waterLogs.bulkDelete(u.waterIds);
    if (u.workoutIds.length) await db.workoutLogs.bulkDelete(u.workoutIds);
    if (u.weight) {
      if (u.weight.prev) await db.weightLogs.put(u.weight.prev);
      else await db.weightLogs.delete(u.weight.id);
    }
    if (u.sleep) {
      const cur = await db.dailySleep.where('date').equals(u.date).first();
      if (u.sleep.prev) await db.dailySleep.put(u.sleep.prev);
      else if (cur?.id != null) await db.dailySleep.delete(cur.id);
    }
    if (u.steps) {
      const cur = await db.dailySteps.where('date').equals(u.date).first();
      if (u.steps.prev) await db.dailySteps.put(u.steps.prev);
      else if (cur?.id != null) await db.dailySteps.delete(cur.id);
    }
    if (u.wellbeing) {
      if (u.wellbeing.prev) await db.wellbeingLogs.put(u.wellbeing.prev);
      else await db.wellbeingLogs.delete(u.wellbeing.id);
    }
  });
}
