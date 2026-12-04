import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { generateDay, swapDish, withCookingSteps } from '../services/planGenerator';
import { applySubstitution, type SubstituteOption } from '../services/clinicalTools';
import type { NutritionistPlan, PlanDay, ToleranceLog, UserProfile } from '../types/nutrition';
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
    if (existing && existing.planId === plan.id) return existing;
    const recent = await db.planDays.where('date').between(shiftDateKey(date, -3), date, true, false).sortBy('date');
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
    const meal = plan.meals.find((m) => m.id === mealId);
    const cur = day?.dishes.find((d) => d.mealId === mealId);
    if (!day || !meal || !cur) return;
    const recent = await db.planDays.where('date').between(shiftDateKey(date, -3), date, true, false).sortBy('date');
    const next = swapDish(plan, meal, cur, day.dishes, recent.map((d) => d.dishes));
    await db.planDays.update(day.id!, { dishes: day.dishes.map((d) => (d.mealId === mealId ? next : d)) });
  });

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
