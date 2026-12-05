import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { effectiveMeals, generateDay, mergeDay, swapDish, withCookingSteps } from '../services/planGenerator';
import { applySubstitution, type SubstituteOption } from '../services/clinicalTools';
import type { BuilderPick, ClinicalExtra, DayBalanceStatus, NutritionistPlan, PlanDay, PlanDish, PlanFavorite, ToleranceLog, UserProfile } from '../types/nutrition';
import { shiftDateKey, toDateKey } from '../utils/helpers';

export const isClinical = (p: Pick<UserProfile, 'appMode'> | null | undefined) => p?.appMode === 'recetada';

/** Plan activo (el último cargado). undefined = cargando, null = no hay. */
export function useActivePlan(): NutritionistPlan | null | undefined {
  return useLiveQuery(async () => (await db.nutritionistPlans.orderBy('createdAt').reverse().filter((p) => p.active).first()) ?? null, []);
}

/** Cambia el modo sin tocar ningún otro dato (lectura dentro de la transacción). */
export const setAppMode = (mode: 'estandar' | 'recetada') =>
  db.transaction('rw', db.profile, async () => {
    if (await db.profile.get(1)) await db.profile.update(1, { appMode: mode });
  });

/** Guarda el plan como activo y desactiva los anteriores (quedan en el historial). Devuelve el id. */
export async function savePlan(input: NutritionistPlan): Promise<number> {
  // Cada comida se guarda con su preparación paso a paso (la del profesional tal cual; la de KCALA, recalculada).
  // Reglas de procesamiento sin ningún alimento (quedaron a medio cargar) no se guardan.
  const rules = input.processingRules?.filter((r) => r.foods.some((f) => f.trim()));
  const { processingRules: _rules, ...rest } = input;
  void _rules;
  const plan = withCookingSteps(rules?.length ? { ...rest, processingRules: rules } : rest);
  return db.transaction('rw', db.nutritionistPlans, db.planDays, async () => {
    const now = Date.now();
    const others = await db.nutritionistPlans.toArray();
    for (const o of others) if (o.id !== plan.id && o.active) await db.nutritionistPlans.update(o.id!, { active: false });
    const id = (await db.nutritionistPlans.put({ ...plan, active: true, updatedAt: now, createdAt: plan.id ? plan.createdAt : now })) as number;
    // El menú de hoy se rearma con el plan nuevo (conservando lo ya marcado como comido); los días futuros se borran
    // para regenerarse y los pasados quedan como estaban (son el historial de cumplimiento).
    const today = toDateKey();
    const future = await db.planDays.where('date').above(today).toArray();
    if (future.length) await db.planDays.bulkDelete(future.map((d) => d.id!));
    const cur = await db.planDays.where('date').equals(today).first();
    if (cur?.id != null) {
      const recent = await db.planDays.where('date').between(shiftDateKey(today, -3), today, true, false).sortBy('date');
      const dishes = generateDay({ ...plan, id }, today, recent.map((d) => d.dishes)).map((d) => {
        const eaten = cur.dishes.find((x) => x.mealId === d.mealId)?.eatenAt;
        return eaten ? { ...d, eatenAt: eaten } : d;
      });
      await db.planDays.put({ id: cur.id, date: today, planId: id, dishes });
    }
    return id;
  });
}

/** Menú del día: si no existe se genera (rotando con los 3 días anteriores) y se guarda. */
export async function ensurePlanDay(plan: NutritionistPlan, date: string): Promise<PlanDay> {
  return db.transaction('rw', db.planDays, async () => {
    const existing = await db.planDays.where('date').equals(date).first();
    const recent = await db.planDays.where('date').between(shiftDateKey(date, -3), date, true, false).sortBy('date');
    if (existing && existing.planId === plan.id) {
      // Días pasados: historial, no se tocan. Hoy y adelante: se suma la colación (lo ya guardado queda igual).
      const merged = date >= toDateKey() ? mergeDay(plan, date, existing.dishes, recent.map((d) => d.dishes)) : null;
      if (!merged) return existing;
      await db.planDays.update(existing.id!, { dishes: merged });
      return { ...existing, dishes: merged };
    }
    const day: PlanDay = { date, planId: plan.id!, dishes: generateDay(plan, date, recent.map((d) => d.dishes)) };
    if (existing?.id != null) await db.planDays.put({ ...day, id: existing.id });
    else day.id = (await db.planDays.add(day)) as number;
    return day;
  });
}

/** Marca (o desmarca) una comida del plan como comida. */
export const setDishEaten = (date: string, mealId: string, eatenAt: string | null) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    if (!day) return;
    const dishes = day.dishes.map((d) => {
      if (d.mealId !== mealId) return d;
      const { eatenAt: _old, ...rest } = d;
      void _old;
      return eatenAt ? { ...rest, eatenAt } : rest;
    });
    await db.planDays.update(day.id!, { dishes });
  });

/** "Cambiar plato 🔄" para una comida del día. */
export const swapDayDish = (plan: NutritionistPlan, date: string, mealId: string) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    const meal = effectiveMeals(plan).find((m) => m.id === mealId);
    const cur = day?.dishes.find((d) => d.mealId === mealId);
    if (!day || !meal || !cur) return;
    const recent = await db.planDays.where('date').between(shiftDateKey(date, -3), date, true, false).sortBy('date');
    const next = swapDish(plan, meal, cur, day.dishes, recent.map((d) => d.dishes));
    await db.planDays.update(day.id!, { dishes: day.dishes.map((d) => (d.mealId === mealId ? next : d)) });
  });

/**
 * Pone un plato elegido (del recetario o del armador) en una comida del día. Conserva si ya estaba comido; el resto
 * del día queda igual.
 */
export const setDayDish = (date: string, mealId: string, dish: PlanDish) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    const cur = day?.dishes.find((d) => d.mealId === mealId);
    if (!day || !cur) return;
    const { eatenAt: _e, skipped: _s, ...rest } = dish;
    void _e;
    void _s;
    const next: PlanDish = { ...rest, mealId, mealLabel: cur.mealLabel, time: cur.time, ...(cur.optional ? { optional: true } : {}), ...(cur.eatenAt ? { eatenAt: cur.eatenAt } : {}) };
    await db.planDays.update(day.id!, { dishes: day.dishes.map((d) => (d.mealId === mealId ? next : d)) });
  });

/** "Hoy no hice colación": la comida opcional queda salteada (no cuenta para el cumplimiento). Se puede deshacer. */
export const setDishSkipped = (date: string, mealId: string, skipped: boolean) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    if (!day) return;
    const dishes = day.dishes.map((d) => {
      if (d.mealId !== mealId) return d;
      const { skipped: _s, eatenAt: _e, ...rest } = d;
      void _s;
      void _e;
      return skipped ? { ...rest, skipped: true } : rest;
    });
    await db.planDays.update(day.id!, { dishes });
  });

/** "Mis combinaciones favoritas del plan" (las más nuevas primero). */
export function usePlanFavorites(planId: number | undefined): PlanFavorite[] | undefined {
  return useLiveQuery(async () => (planId == null ? [] : (await db.planFavorites.where('planId').equals(planId).sortBy('createdAt')).reverse()), [planId]);
}

/** Guarda una combinación favorita del armador (tabla nueva: no toca ningún otro dato). */
export const addPlanFavorite = (planId: number, name: string, picks: BuilderPick[]) =>
  db.planFavorites.add({ planId, name: name.trim() || 'Mi combinación', picks: picks.map((p) => ({ food: p.food, ...(p.grams ? { grams: p.grams } : {}) })), createdAt: Date.now() });

/** Borra sólo esa combinación favorita (la persona la quitó). */
export const removePlanFavorite = (id: number) => db.planFavorites.delete(id);

/** Lo cargado a mano en el día (Dieta Recetada), en el orden en que se cargó. */
export function useDayExtras(date: string): ClinicalExtra[] | undefined {
  return useLiveQuery(() => db.clinicalExtras.where('date').equals(date).sortBy('createdAt'), [date]);
}

/** Registra un alimento o comida libre (tabla nueva: no toca ningún otro dato). */
export const addClinicalExtra = (extra: Omit<ClinicalExtra, 'id' | 'createdAt'>) => db.clinicalExtras.add({ ...extra, text: extra.text.trim(), createdAt: Date.now() });

/** Borra sólo ese registro (la persona lo quitó). */
export const removeClinicalExtra = (id: number) => db.clinicalExtras.delete(id);

/** "Ya lo comí": un alimento planificado pasa a registrado. */
export const setExtraEaten = (id: number, eaten: boolean) => db.clinicalExtras.update(id, { planned: !eaten });

/**
 * Guarda el balance del día (con lo comido) en ese día del plan, para el historial y el resumen para el médico.
 * Sólo escribe si cambió.
 */
export const saveDayBalance = (date: string, status: DayBalanceStatus, issues: string[]) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    if (!day?.id) return;
    if (day.balance && day.balance.status === status && day.balance.issues.join('|') === issues.join('|')) return;
    await db.planDays.update(day.id, { balance: { status, issues, updatedAt: Date.now() } });
  });

/** Suma o saca la colación de media mañana del plan (sólo cambia ese dato del plan). */
export const setPlanSnack = (planId: number, snack: boolean) => db.nutritionistPlans.update(planId, { snack });

// ---------------------------------------------------------------------------
// Herramientas del modo Dieta Recetada (v11.1)
// ---------------------------------------------------------------------------

/**
 * Menús de los próximos días (hoy incluido), en orden: se generan y se guardan igual que cuando se abre cada día,
 * así la lista de compras coincide exactamente con lo que se va a ver en Hoy.
 */
export async function ensureWeek(plan: NutritionistPlan, start = toDateKey(), days = 7): Promise<PlanDay[]> {
  const out: PlanDay[] = [];
  for (let i = 0; i < days; i++) out.push(await ensurePlanDay(plan, shiftDateKey(start, i)));
  return out;
}

/** Cambia un ingrediente del plato del día por un equivalente del médico (lo valida applySubstitution). */
export const substituteDayItem = (plan: NutritionistPlan, date: string, mealId: string, itemIndex: number, choice: SubstituteOption) =>
  db.transaction('rw', db.planDays, async () => {
    const day = await db.planDays.where('date').equals(date).first();
    const dish = day?.dishes.find((d) => d.mealId === mealId);
    if (!day || !dish) throw new Error('No se encontró el plato de hoy.');
    const next = applySubstitution(dish, itemIndex, choice, plan);
    await db.planDays.update(day.id!, { dishes: day.dishes.map((d) => (d.mealId === mealId ? next : d)) });
  });

/** "No cayó bien / Náuseas / Acidez" en una comida: uno por comida y día (se puede cambiar o quitar). */
export const saveTolerance = (log: Omit<ToleranceLog, 'id' | 'createdAt'>) =>
  db.transaction('rw', db.toleranceLogs, async () => {
    const cur = await db.toleranceLogs.where('date').equals(log.date).filter((x) => x.mealId === log.mealId).first();
    const row: ToleranceLog = { ...log, note: log.note?.trim() || undefined, createdAt: cur?.createdAt ?? Date.now() };
    if (cur?.id != null) await db.toleranceLogs.put({ ...row, id: cur.id });
    else await db.toleranceLogs.add(row);
  });

export const removeTolerance = (date: string, mealId: string) =>
  db.transaction('rw', db.toleranceLogs, async () => {
    const ids = (await db.toleranceLogs.where('date').equals(date).filter((x) => x.mealId === mealId).toArray()).map((x) => x.id!);
    await db.toleranceLogs.bulkDelete(ids);
  });

/** Tilda o destilda un producto de la lista de compras de la semana que empieza en `weekStart` (se guarda en el plan). */
export const toggleShoppingItem = (planId: number, weekStart: string, key: string) =>
  db.transaction('rw', db.nutritionistPlans, async () => {
    const plan = await db.nutritionistPlans.get(planId);
    if (!plan) return;
    const id = `${weekStart}|${key}`;
    // Sólo se conservan las marcas de esta semana: las viejas ya no sirven.
    const cur = (plan.shoppingChecked ?? []).filter((k) => k.startsWith(`${weekStart}|`));
    const next = cur.includes(id) ? cur.filter((k) => k !== id) : [...cur, id];
    await db.nutritionistPlans.update(planId, { shoppingChecked: next });
  });
