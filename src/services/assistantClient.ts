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
    const p = ctx.plan;
    const fluidsMl = ctx.clinical?.fluidsMl ?? ctx.waterMl;
    const guide = p?.foodGuide ?? [];
    return {
      ...base,
      liquidosMl: fluidsMl,
      // Todas las tomas de hoy con su estado: el asistente recuerda lo pendiente pero nunca cambia horarios ni dosis.
      medicacionHoy: ctx.meds.slice(0, 20).map((m) => `${cut(m.name, 40)}${m.dose ? ` ${cut(String(m.dose), 20)}` : ''} ${m.time}: ${m.status}${m.late ? ' (atrasada)' : ''}`),
      comidoHoyConControl: (ctx.clinical?.items ?? []).filter((i) => i.eaten).slice(0, 20).map((i) => `${cut(i.text, 50)}: ${i.status}`),
      plan: p
        ? {
            liquidos: {
              tipo: (p.fluidTargetType ?? (p.minLiquidsMl ? 'min' : 'max')) === 'min' ? 'meta' : 'tope',
              topeMl: p.maxLiquidsMl ?? null,
              minimoMl: p.minLiquidsMl ?? null,
              tomadoHoyMl: fluidsMl,
              texto: p.personal?.liquidsText ? cut(p.personal.liquidsText, 60) : null,
            },
            topeLiquidosMl: p.maxLiquidsMl ?? null,
            sinSalAgregada: p.noAddedSalt,
            sodioMaxMg: p.sodiumMg ?? null,
            potasio: p.personal?.potassium ? cut(JSON.stringify(p.personal.potassium), 200) : null,
            fosforo: p.personal?.phosphorus ? cut(JSON.stringify(p.personal.phosphorus), 200) : null,
            permitidos: [...(p.allowed ?? []), ...guide.flatMap((g) => g.allowed)].slice(0, 40).map((x) => cut(x, 40)),
            conModeracion: guide.flatMap((g) => g.conditionalOrModeration).slice(0, 25).map((x) => `${cut(x.food, 40)} (${cut(x.condition, 60)})`),
            limitarOEvitar: guide.flatMap((g) => g.avoid).slice(0, 40).map((x) => `${cut(x.food, 40)}${x.reason ? ` (${cut(x.reason, 40)})` : ''}`),
            procesamiento: (p.processingRules ?? []).slice(0, 10).map((r) => cut(JSON.stringify(r), 120)),
            reglasGenerales: (p.generalRules ?? []).slice(0, 10).map((r) => cut(r, 120)),
            prohibidos: p.prohibited.slice(0, 30).map((x) => cut(x, 40)),
            comidas: p.meals.slice(0, 8).map((m) => ({ comida: cut(m.label, 30), componentes: m.components.map((c) => `${cut(c.label, 40)}${c.grams ? ` ${c.grams} g` : c.ml ? ` ${c.ml} ml` : ''}`) })),
            notas: p.notes ? cut(p.notes, 300) : null,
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

export type AssistantAudioResult = { ok: true; transcript: string; reply: AssistantAnswer } | { ok: false; reason: string };

/**
 * Pregunta hablada: Gemini la escucha y contesta en un pedido (3–6 s). Con la transcripción se usa la misma estrategia
 * que con texto: si el motor local la entiende con seguridad (semáforo de la indicación, remedios, agua), manda la
 * respuesta local; si no, la del servidor. Si el servidor no pudo, el celular pasa al dictado.
 */
export async function askAssistantAudio(
  audio: { audioBase64: string; audioMimeType: string },
  ctx: AssistantContext,
  data: EngineData,
  fetchImpl: typeof fetch = fetch,
): Promise<AssistantAudioResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetchImpl('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '', mode: ctx.mode, context: sanitizeContext(ctx), ...audio }),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, reason: `http_${res.status}` };
    const json = (await res.json()) as { fallback?: boolean; fallbackReason?: string; reply?: string; answer?: string; transcript?: string };
    const reply = (json.reply ?? json.answer ?? '').trim();
    if (json.fallback || !reply) return { ok: false, reason: (json.fallbackReason ?? 'fallback').slice(0, 60) };
    const transcript = (json.transcript ?? '').trim();
    const local = transcript ? answerLocally(transcript, ctx, data) : null;
    if (local?.confident) return { ok: true, transcript, reply: { ...local, origin: 'local' } };
    return { ok: true, transcript, reply: { text: reply, intent: 'unknown', confident: true, origin: 'servidor' } };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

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
