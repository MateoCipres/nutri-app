import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { generateDay, swapDish, withCookingSteps } from '../services/planGenerator';
import type { NutritionistPlan, PlanDay, UserProfile } from '../types/nutrition';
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
  const plan = withCookingSteps(input);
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
