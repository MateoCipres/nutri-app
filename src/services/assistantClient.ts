import { db } from '../db/database';
import { daySchedule, toMin } from './medications';
import { resolveTargets, sumMacros } from './nutritionMath';
import { answerLocally, type AssistantContext, type AssistantMode, type AssistantReply, type EngineData } from './localAssistantEngine';
import { currentTimeHHmm } from '../utils/helpers';
import { DEFAULT_WATER_GOAL_ML } from '../types/nutrition';
import { dayItems } from './dayBalance';
import { eatenDishLiquidsMl } from './clinicalTools';

/**
 * Asistente — arma el contexto desde Dexie, responde local y, sólo si el motor local no entendió la pregunta,
 * prueba la función serverless /api/chat. Si el servidor no tiene clave, no hay red o falla, vuelve
 * en silencio a la respuesta local (nunca se muestra un error técnico).
 */

export async function buildAssistantContext(mode: AssistantMode, date: string, now = currentTimeHHmm()): Promise<AssistantContext> {
  const [profile, entries, water, meds, medLogs, sleep, steps, workouts, weight, wellbeing, recipes, plans, planDay] = await Promise.all([
    db.profile.get(1),
    db.entries.where('date').equals(date).toArray(),
    db.waterLogs.where('date').equals(date).toArray(),
    db.medications.toArray(),
    db.medicationLogs.where('date').equals(date).toArray(),
    db.dailySleep.where('date').equals(date).first(),
    db.dailySteps.where('date').equals(date).first(),
    db.workoutLogs.where('date').equals(date).toArray(),
    db.weightLogs.orderBy('date').last(),
    db.wellbeingLogs.where('date').equals(date).last(),
    db.recipes.toArray(),
    db.nutritionistPlans.orderBy('createdAt').reverse().filter((p) => p.active).first(),
    db.planDays.where('date').equals(date).first(),
  ]);
  const extras = mode === 'prescribed' ? await db.clinicalExtras.where('date').equals(date).toArray() : [];
  const goals = profile ? resolveTargets(profile) : null;
  const consumed = sumMacros(entries);
  const schedule = daySchedule(meds, medLogs, date, toMin(now), date);
  return {
    mode,
    date,
    now,
    meals: entries
      .filter((e) => !e.supplementLogId)
      .map((e) => ({ stage: e.stage, name: e.foodName, grams: e.totalGramsOrMl, calories: e.calories, protein: e.protein, ...(e.sodiumMg != null ? { sodiumMg: e.sodiumMg } : {}) })),
    waterMl: water.reduce((a, w) => a + w.ml, 0),
    waterGoalMl: profile?.waterGoalMl ?? DEFAULT_WATER_GOAL_ML,
    meds: schedule.map((s) => ({ name: s.medication.name, dose: s.medication.dose, time: s.time, status: s.status, late: s.late, ...(s.takenAt ? { takenAt: s.takenAt } : {}) })),
    goals: goals ? { calories: goals.targetCalories, protein: goals.targetProtein, carbs: goals.targetCarbs, fat: goals.targetFat } : null,
    consumed: { calories: Math.round(consumed.calories), protein: consumed.protein, carbs: consumed.carbs, fat: consumed.fat },
    burnedKcal: workouts.reduce((a, w) => a + w.caloriesBurned, 0),
    sleepHours: sleep?.hours ?? null,
    sleepGoalHours: profile?.sleepGoalHours ?? 7.5,
    steps: steps?.steps ?? null,
    stepsGoal: profile?.stepsGoal ?? 8000,
    workouts: workouts.map((w) => ({ label: w.notes?.split(' (')[0] || w.activity, durationMin: w.durationMin, caloriesBurned: w.caloriesBurned })),
    weightKg: weight?.weightKg ?? profile?.weightKg ?? null,
    mood: wellbeing ? { feeling: wellbeing.feeling, tags: wellbeing.moods ?? [], ...(wellbeing.note ? { note: wellbeing.note } : {}) } : null,
    savedMeals: recipes,
    plan: plans ?? null,
    planDishes: planDay && plans && planDay.planId === plans.id ? planDay.dishes : [],
    // Dieta Recetada: el mismo balance que la barra de voz y la tarjeta de Hoy.
    ...(mode === 'prescribed' && plans
      ? (() => {
          const dishes = planDay && planDay.planId === plans.id ? planDay.dishes : [];
          return { clinical: { items: dayItems(plans, dishes, extras), fluidsMl: water.reduce((a, w) => a + w.ml, 0) + eatenDishLiquidsMl(dishes) } };
        })()
      : {}),
  };
}

/**
 * Resumen sin datos identificatorios para el servidor: ni nombre, ni peso, ni edad, ni fechas exactas.
 * Sólo lo necesario para responder (reglas del plan, lo comido hoy, líquidos, macros y medicación pendiente).
 */
export function sanitizeContext(ctx: AssistantContext) {
  const cut = (s: string, n = 80) => s.replace(/\s+/g, ' ').trim().slice(0, n);
  const base = {
    hora: ctx.now,
    comidasHoy: ctx.meals.slice(0, 20).map((m) => `${cut(m.name, 60)} (${m.calories} kcal)`),
    liquidosMl: ctx.waterMl,
    medicacionPendiente: ctx.meds.filter((m) => m.status === 'pendiente').map((m) => `${cut(m.name, 40)} ${m.time}`),
  };
  if (ctx.mode === 'prescribed') {
    return {
      ...base,
      plan: ctx.plan
        ? {
            topeLiquidosMl: ctx.plan.maxLiquidsMl ?? null,
            sinSalAgregada: ctx.plan.noAddedSalt,
            sodioMaxMg: ctx.plan.sodiumMg ?? null,
            prohibidos: ctx.plan.prohibited.slice(0, 30).map((p) => cut(p, 40)),
            comidas: ctx.plan.meals.slice(0, 8).map((m) => ({ comida: cut(m.label, 30), componentes: m.components.map((c) => `${cut(c.label, 40)}${c.grams ? ` ${c.grams} g` : c.ml ? ` ${c.ml} ml` : ''}`) })),
            notas: ctx.plan.notes ? cut(ctx.plan.notes, 300) : null,
          }
        : null,
      platosComidosHoy: ctx.planDishes.filter((d) => d.eatenAt).map((d) => cut(d.name, 60)),
    };
  }
  return {
    ...base,
    metaKcal: ctx.goals?.calories ?? null,
    metaProteinaG: ctx.goals?.protein ?? null,
    consumidoKcal: ctx.consumed.calories,
    consumidoProteinaG: Math.round(ctx.consumed.protein),
    restanteKcal: ctx.goals ? ctx.goals.calories - ctx.consumed.calories : null,
    restanteProteinaG: ctx.goals ? Math.round(ctx.goals.protein - ctx.consumed.protein) : null,
    metaAguaMl: ctx.waterGoalMl,
    suenoHoras: ctx.sleepHours,
    pasos: ctx.steps,
    entrenos: ctx.workouts.map((w) => `${cut(w.label, 40)} ${w.durationMin} min`),
    energia: ctx.mood ? ctx.mood.tags.join(', ') || ctx.mood.feeling : null,
    combosGuardados: ctx.savedMeals.slice(0, 10).map((r) => `${cut(r.name, 40)} (${Math.round(r.totalCalories / (r.servings || 1))} kcal)`),
  };
}

export type AssistantAnswer = AssistantReply & { origin: 'local' | 'servidor' };

const CHAT_TIMEOUT_MS = 12000;

/** Pregunta al asistente con la estrategia híbrida. `fetchImpl` se puede reemplazar en tests. */
export async function askAssistant(question: string, ctx: AssistantContext, data: EngineData, fetchImpl: typeof fetch = fetch): Promise<AssistantAnswer> {
  const local = answerLocally(question, ctx, data);
  if (local.confident) return { ...local, origin: 'local' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...local, origin: 'local' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  try {
    const res = await fetchImpl('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: question.slice(0, 500), mode: ctx.mode, context: sanitizeContext(ctx) }),
      signal: controller.signal,
    });
    if (!res.ok) return { ...local, origin: 'local' };
    const json = (await res.json()) as { fallback?: boolean; answer?: string };
    if (json.fallback || typeof json.answer !== 'string' || !json.answer.trim()) return { ...local, origin: 'local' };
    return { text: json.answer.trim(), intent: 'unknown', confident: true, origin: 'servidor' };
  } catch {
    return { ...local, origin: 'local' };
  } finally {
    clearTimeout(timer);
  }
}
