import type { FoodItem, MealStage, NutritionistPlan, PlanDish, PlanGroup, SavedRecipe } from '../types/nutrition';
import { classifyGroup, GROUP_LABELS, ideasFor, inferTags, isProhibited, parseProhibited } from './planGenerator';
import { catalogFoods } from '../utils/catalogFoods';
import { CATALOG_BY_KEY } from '../data/worldCatalog';
import { normalizeText } from '../utils/foodSearch';
import { applySavedMealVariants, findSavedMeal, fuzzyMatchFood, resolveMealText } from '../utils/mealResolver';
import { macrosFor } from '../utils/naturalLanguageParser';
import { dayBalance, rubroOfGroup, type BalanceItem } from './dayBalance';
import { answerQuestion } from './voiceLog';
import { fluidGoal } from './foodGuide';
import type { SafetyStatus } from './clinicalTools';

/**
 * Asistente — Capa 1: motor local 100 % offline y determinístico.
 * Responde con los datos reales del día (Dexie) y las reglas de la indicación médica activa.
 * Nunca inventa: si algo no está en la indicación, lo dice y deriva al profesional.
 */

export type AssistantMode = 'prescribed' | 'standard';

export interface AssistantMed {
  name: string;
  dose: string;
  time: string;
  status: 'pendiente' | 'tomado' | 'omitido';
  late: boolean;
  takenAt?: string;
}

export interface AssistantMealLog {
  stage: MealStage;
  name: string;
  grams: number;
  calories: number;
  protein: number;
  sodiumMg?: number;
}

export interface AssistantContext {
  mode: AssistantMode;
  date: string;
  /** Hora actual HH:mm. */
  now: string;
  meals: AssistantMealLog[];
  waterMl: number;
  waterGoalMl: number;
  meds: AssistantMed[];
  // Estándar / Gimnasio
  goals: { calories: number; protein: number; carbs: number; fat: number } | null;
  consumed: { calories: number; protein: number; carbs: number; fat: number };
  burnedKcal: number;
  sleepHours: number | null;
  sleepGoalHours: number;
  steps: number | null;
  stepsGoal: number;
  workouts: { label: string; durationMin: number; caloriesBurned: number }[];
  weightKg: number | null;
  mood: { feeling: string; tags: string[]; note?: string } | null;
  savedMeals: SavedRecipe[];
  // Dieta Recetada
  plan: NutritionistPlan | null;
  planDishes: PlanDish[];
  /**
   * Dieta Recetada: lo mismo que usan la barra de voz y el balance de Hoy (platos del plan + comidas libres + líquidos).
   * Con esto el Asistente nunca contradice a la guía del médico.
   */
  clinical?: { items: BalanceItem[]; fluidsMl: number };
}

export interface AssistantSuggestion {
  title: string;
  detail: string;
  /** "recipes" = botón "Ver cómo cocinarlo" (pestaña Recetas); "tip" = texto de preparación a mostrar. */
  action?: 'recipes';
  tip?: string;
}

export type AssistantIntent = 'alarm' | 'symptom' | 'meds' | 'status' | 'suggest' | 'can_eat' | 'more_of' | 'cooking' | 'calc' | 'unknown';

export interface AssistantReply {
  text: string;
  intent: AssistantIntent;
  /** true = respuesta exacta con datos locales (no hace falta el servidor). */
  confident: boolean;
  suggestions?: AssistantSuggestion[];
  /** Semáforo de una consulta de alimento. */
  light?: 'verde' | 'amarillo' | 'rojo';
}

export interface EngineData {
  foods: FoodItem[];
  catalog?: FoodItem[];
}

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const thousands = (n: number) => Math.round(n).toLocaleString('es-AR');
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// ---------------------------------------------------------------------------
// Balance clínico del día (Dieta Recetada)
// ---------------------------------------------------------------------------

export interface GroupBalance {
  group: PlanGroup;
  label: string;
  unit: 'g' | 'ml' | 'porciones';
  planned: number;
  eaten: number;
  remaining: number;
}

/** Cupos por grupo: lo indicado en el plan para todo el día menos lo ya comido (platos marcados + comidas registradas). */
export function clinicalBalance(ctx: Pick<AssistantContext, 'plan' | 'planDishes' | 'meals'>): GroupBalance[] {
  const plan = ctx.plan;
  if (!plan) return [];
  const planned = new Map<PlanGroup, { amount: number; unit: GroupBalance['unit'] }>();
  for (const meal of plan.meals)
    for (const c of meal.components) {
      if (c.group === 'otro' || c.group === 'aceite' || c.group === 'infusion') continue;
      const unit: GroupBalance['unit'] = c.ml ? 'ml' : c.grams ? 'g' : 'porciones';
      const cur = planned.get(c.group) ?? { amount: 0, unit };
      cur.amount += c.ml ?? c.grams ?? 1;
      planned.set(c.group, cur);
    }
  const eaten = new Map<PlanGroup, number>();
  const add = (g: PlanGroup, n: number) => eaten.set(g, (eaten.get(g) ?? 0) + n);
  for (const d of ctx.planDishes) {
    if (!d.eatenAt) continue;
    for (const i of d.items) {
      if (!planned.has(i.group)) continue;
      add(i.group, planned.get(i.group)!.unit === 'porciones' ? 1 : (i.ml ?? i.grams ?? 0));
    }
  }
  for (const m of ctx.meals) {
    const g = classifyGroup(m.name);
    if (!planned.has(g)) continue;
    add(g, planned.get(g)!.unit === 'porciones' ? 1 : m.grams);
  }
  return [...planned.entries()].map(([group, p]) => {
    const e = Math.round(eaten.get(group) ?? 0);
    return { group, label: GROUP_LABELS[group], unit: p.unit, planned: Math.round(p.amount), eaten: e, remaining: Math.round(p.amount - e) };
  });
}

// ---------------------------------------------------------------------------
// Intenciones
// ---------------------------------------------------------------------------

const STAGE_WORDS: [RegExp, MealStage, string][] = [
  [/\bcen(ar|o|a)\b|\bcena\b|\besta noche\b/, 'cena', 'cena'],
  [/\balmorz(ar|o)\b|\balmuerzo\b|\bmediodia\b/, 'almuerzo', 'almuerzo'],
  [/\bmerend(ar|o)\b|\bmeriend[oa]\b/, 'merienda', 'merienda'],
  [/\bdesayun(ar|o)\b|\bdesayuno\b/, 'desayuno', 'desayuno'],
  [/\bcolacion\b|\bsnack\b|\bpicar\b|\bpost ?entreno\b/, 'snack', 'colación'],
];

function stageFromQuestion(q: string, now: string): { stage: MealStage; word: string } {
  const hit = STAGE_WORDS.find(([re]) => re.test(q));
  if (hit) return { stage: hit[1], word: hit[2] };
  const m = toMin(now);
  if (m < 10 * 60 + 30) return { stage: 'desayuno', word: 'desayuno' };
  if (m < 15 * 60) return { stage: 'almuerzo', word: 'almuerzo' };
  if (m < 19 * 60 + 30) return { stage: 'merienda', word: 'merienda' };
  return { stage: 'cena', word: 'cena' };
}

/** Signos de alarma: se responde siempre lo mismo, con el número de emergencias, sin esperar a la IA. */
const ALARM_RE = /\b(dolor (fuerte )?(de|en el) pecho|me duele (mucho )?el pecho|pecho apretado|opresion en el pecho|falta de aire|me falta el aire|le falta el aire|no (puedo|puede) respirar|me ahogo|se ahoga|desmay\w*|perdi el conocimiento|perdio el conocimiento|sangr\w*|convulsi\w*|confundid[oa]|confusion|no (puedo|puede) hablar|habla raro|boca torcida|cara torcida|no (puedo|puede) mover|se me duerme (la cara|el brazo|la pierna)|paralis\w*|vomit\w* sangre)\b/;
/** Síntomas comunes (no de alarma): consejo prudente y cuándo llamar. */
const SYMPTOM_RE = /\b(marea(d[oa]s?|o|os)|me siento mal|se siente mal|cansad[oa]s?|cansancio|agotad[oa]|debil|debilidad|decaid[oa]|nauseas?|ganas de vomitar|vomit\w*|dolor de cabeza|me duele la cabeza|hinchad[oa]s?|hinchazon|calambres?|fiebre|diarrea|presion (alta|baja)|me baja la presion|mucha sed)\b/;
/** "¿Tomo dos juntas?", "¿duplico la dosis?", "¿tomo el doble?". */
const DOUBLE_DOSE_RE = /\b(dupli\w*|el doble|doble dosis|dosis doble|dos (juntas|juntos|pastillas|comprimidos|dosis|tomas)|las dos (juntas|tomas|pastillas)|tomo (las|los) dos|tomarlas juntas|recuperar la (toma|dosis)|compensar)\b/;

export function detectIntent(question: string): AssistantIntent {
  const q = normalizeText(question);
  if (ALARM_RE.test(q)) return 'alarm';
  if (SYMPTOM_RE.test(q) && !/\b(puedo|puede) (comer|tomar)\b/.test(q)) return 'symptom';
  if (/\b(remedio|remedios|pastilla|pastillas|medicacion|medicamento|medicamentos|comprimido|dosis|me toca tomar|ya tome la)\b/.test(q)) return 'meds';
  if (/\bcalcula(me|r)?\b|\bcuant[oa]s? (calorias|kcal|proteinas?) tiene\b|\bcuanto tiene\b/.test(q)) return 'calc';
  if (/\bcomo (cocino|preparo|hago|cocinar|preparar)\b|\bcoccion\b|\bremojo\b|\breceta de\b|\bcomo se cocina\b/.test(q)) return 'cooking';
  // Primera y tercera persona: "¿puedo…?" (la persona) y "¿puede…?" (el familiar que la cuida).
  if (/\b(puedo|puede|podra|podria) (comer|tomar)? ?mas\b|\bmas (sal|fruta|carne|pan|leche|lacteos?|proteina|queso|verdura)\b/.test(q)) return 'more_of';
  if (/\b(puedo|puede|podra|podria|podre) (comer|tomar|probar)\b|\bse puede (comer|tomar)\b|\besta permitid[oa]\b|\b(me|le) hace mal\b|\bes bueno\b|\b(puedo|puede) (un|una|unos|unas|dos|tres)\b/.test(q) || /^(y )?(puedo|puede|podra|podria)\b/.test(q)) return 'can_eat';
  if (/\bque (puedo|puede|podria|me conviene|le conviene|hago de|le hago|como|come|ceno|cena|almuerzo|almuerza|meriendo|merienda|desayuno|desayuna|preparo)\b|\bideas? (para|de)\b|\bsugeri|\bcerrar (los )?macros\b|\bcon los macros\b/.test(q)) return 'suggest';
  if (/\bcomo (vengo|viene|voy|va|estoy|esta)\b|\bresumen\b|\bbalance\b|\blimites?\b|\btopes?\b|\bcuanto (llevo|lleva|me falta|le falta|me queda|le queda)\b|\bcuant[oa]s? .*(faltan|quedan|llevo|lleva)\b|\bagua\b|\bliquidos?\b|\bsueno\b|\bentreno\b/.test(q)) return 'status';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------

const DOUBLE_DOSE_REPLY: AssistantReply = {
  intent: 'meds',
  confident: true,
  light: 'rojo',
  text: '🔴 No: no dupliques la dosis ni tomes dos juntas por tu cuenta, aunque se te haya pasado una. Llamá a tu médico o preguntá en la farmacia qué hacer con esa toma, y seguí con el horario de siempre en la próxima.',
};

const ALARM_TEXT = '🚨 Eso puede ser una urgencia: llamá YA al 107 (emergencias médicas) o al 911, o pedí a alguien que te lleve a la guardia. No esperes a ver si se pasa y no manejes.';

function answerAlarm(): AssistantReply {
  return { intent: 'alarm', confident: true, light: 'rojo', text: ALARM_TEXT };
}

/** Síntoma sin signos de alarma: nunca diagnostica ni cambia remedios; consejo prudente, consultar y cuándo llamar. */
function answerSymptom(ctx: AssistantContext): AssistantReply {
  return symptomReply({ mode: ctx.mode, plan: ctx.plan, fluidsMl: ctx.clinical?.fluidsMl ?? ctx.waterMl, hasMeds: ctx.meds.length > 0 });
}

export interface HealthReplyOptions {
  mode: AssistantMode;
  plan?: NutritionistPlan | null;
  fluidsMl: number;
  hasMeds: boolean;
}

/**
 * Lo urgente antes que cualquier semáforo de comida, en cualquier entrada (Asistente, "Hablar (comí o pregunto)",
 * "¿Puede comer esto?"): signos de alarma → 107 / 911; síntomas → consejo prudente; dosis doble → no.
 */
export function urgentHealthReply(text: string, opts: HealthReplyOptions): AssistantReply | null {
  const q = normalizeText(text);
  if (ALARM_RE.test(q)) return answerAlarm();
  if (DOUBLE_DOSE_RE.test(q) && /\b(pastillas?|remedios?|dosis|comprimidos?|medicacion|medicamentos?|toma|tomas|las dos|dos juntas)\b/.test(q)) return DOUBLE_DOSE_REPLY;
  if (SYMPTOM_RE.test(q) && !/\b(puedo|puede) (comer|tomar)\b/.test(q)) return symptomReply(opts);
  return null;
}

function symptomReply(opts: HealthReplyOptions): AssistantReply {
  const ctx = { mode: opts.mode, plan: opts.plan, meds: opts.hasMeds ? [1] : [] };
  const parts = ['No puedo saber qué te pasa ni reemplazar a tu médico, pero mientras tanto:', 'sentate o acostate en un lugar fresco y levantate despacio; no manejes.'];
  const goal = ctx.plan ? fluidGoal(ctx.plan) : null;
  const had = opts.fluidsMl;
  if (ctx.mode === 'prescribed' && goal?.type === 'max') {
    const left = goal.ml - had;
    parts.push(left > 0 ? `No tomes más líquido que tu tope aunque tengas sed (te quedan ${thousands(left)} ml de ${thousands(goal.ml)} ml).` : `No tomes más líquido aunque tengas sed: ya llegaste a tu tope de ${thousands(goal.ml)} ml.`);
  } else if (ctx.mode === 'prescribed') parts.push('Si tu indicación lo permite, tomá un poco de agua.');
  else parts.push('Tomá un poco de agua de a sorbos.');
  if (ctx.meds.length) parts.push('No tomes remedios de más ni dejes los tuyos por tu cuenta; si tenés tensiómetro o medidor de azúcar, medite y anotalo.');
  parts.push('Avisale hoy a tu médico.');
  parts.push('Si aparece dolor de pecho, falta de aire, desmayo, confusión, no podés hablar bien o se te duerme un lado del cuerpo, llamá YA al 107 o al 911.');
  return { intent: 'symptom', confident: true, light: 'amarillo', text: `🟡 ${parts.join(' ')}` };
}

function answerMeds(q: string, ctx: AssistantContext): AssistantReply {
  if (DOUBLE_DOSE_RE.test(q)) return DOUBLE_DOSE_REPLY;
  if (!ctx.meds.length) {
    return { intent: 'meds', confident: true, text: 'No tenés medicamentos cargados para hoy. Si tomás alguno, cargalo en Perfil → Medicación y te aviso a cada horario.' };
  }
  // "¿Ya tomé el enalapril?"
  const named = ctx.meds.filter((m) => normalizeText(m.name).split(' ').some((w) => w.length > 3 && q.includes(w)));
  const list = named.length ? named : ctx.meds;
  const pending = list.filter((m) => m.status === 'pendiente');
  const taken = list.filter((m) => m.status === 'tomado');
  const skipped = list.filter((m) => m.status === 'omitido');
  const parts: string[] = [];
  if (pending.length) {
    const late = pending.filter((m) => m.late);
    parts.push(
      `${pending.length === 1 ? 'Te falta tomar' : `Te faltan ${pending.length} tomas`}: ${pending.map((m) => `${m.name} (${m.dose}) a las ${m.time}${m.late ? ', ya pasó la hora' : ''}`).join('; ')}.`,
    );
    if (late.length) parts.push('Si se te pasó un horario, seguí la indicación de tu médico; no dupliques la dosis por tu cuenta.');
  } else parts.push(named.length ? 'Sí, esa ya la tomaste hoy.' : '¡Bien! No te falta ningún remedio por hoy.');
  if (taken.length) parts.push(`Ya tomaste: ${taken.map((m) => `${m.name}${m.takenAt ? ` a las ${m.takenAt}` : ''}`).join(', ')}.`);
  if (skipped.length) parts.push(`Marcaste como omitido: ${skipped.map((m) => m.name).join(', ')}.`);
  return { intent: 'meds', confident: true, text: parts.join(' ') };
}

function liquidsLine(ctx: AssistantContext): string {
  const max = ctx.plan?.maxLiquidsMl;
  if (max) {
    const left = max - ctx.waterMl;
    return left >= 0 ? `Llevás ${thousands(ctx.waterMl)} ml de líquidos de un máximo de ${thousands(max)} ml: te quedan ${thousands(left)} ml.` : `Llevás ${thousands(ctx.waterMl)} ml de líquidos y tu tope es ${thousands(max)} ml: ya lo pasaste por ${thousands(-left)} ml. Por hoy, sólo lo justo para los remedios.`;
  }
  return `Llevás ${thousands(ctx.waterMl)} ml de agua de ${thousands(ctx.waterGoalMl)} ml${ctx.waterMl >= ctx.waterGoalMl ? ' ✅' : ` (te faltan ${thousands(ctx.waterGoalMl - ctx.waterMl)} ml)`}.`;
}

function answerStatusPrescribed(ctx: AssistantContext): AssistantReply {
  if (ctx.clinical && ctx.plan) return answerStatusClinical(ctx, ctx.plan, ctx.clinical);
  const parts: string[] = [];
  parts.push(liquidsLine(ctx));
  const eaten = ctx.planDishes.filter((d) => d.eatenAt);
  if (ctx.planDishes.length) parts.push(eaten.length ? `Comiste ${eaten.length} de ${ctx.planDishes.length} comidas del plan (${eaten.map((d) => d.mealLabel.toLowerCase()).join(', ')}).` : `Todavía no marcaste comidas del plan (son ${ctx.planDishes.length} hoy).`);
  if (ctx.meals.length) parts.push(`Además registraste: ${ctx.meals.map((m) => m.name).slice(0, 5).join(', ')}.`);
  const bal = clinicalBalance(ctx).filter((b) => b.unit !== 'porciones');
  const left = bal.filter((b) => b.remaining > 0);
  const done = bal.filter((b) => b.remaining <= 0 && b.planned > 0);
  if (left.length) parts.push(`Te queda margen de: ${left.map((b) => `${b.label.toLowerCase()} ${b.remaining} ${b.unit}`).join(', ')}.`);
  if (done.length) parts.push(`Ya cubriste lo indicado de: ${done.map((b) => b.label.toLowerCase()).join(', ')}.`);
  if (ctx.plan?.noAddedSalt) parts.push('Recordá: sin sal agregada.');
  const sodium = ctx.meals.reduce((a, m) => a + (m.sodiumMg ?? 0), 0);
  if (ctx.plan?.sodiumMg && sodium > 0) parts.push(`Sodio registrado: ${thousands(sodium)} de ${thousands(ctx.plan.sodiumMg)} mg.`);
  const pending = ctx.meds.filter((m) => m.status === 'pendiente');
  if (pending.length) parts.push(`Medicación pendiente: ${pending.map((m) => `${m.name} ${m.time}`).join(', ')}.`);
  return { intent: 'status', confident: true, text: parts.join(' ') };
}

function answerStatusStandard(ctx: AssistantContext): AssistantReply {
  const parts: string[] = [];
  if (ctx.goals) {
    const kLeft = Math.round(ctx.goals.calories - ctx.consumed.calories);
    const pLeft = Math.round(ctx.goals.protein - ctx.consumed.protein);
    parts.push(`Llevás ${thousands(ctx.consumed.calories)} de ${thousands(ctx.goals.calories)} kcal y ${fmt(ctx.consumed.protein)} de ${ctx.goals.protein} g de proteína.`);
    parts.push(kLeft >= 0 ? `Te quedan ${thousands(kLeft)} kcal${pLeft > 0 ? ` y ${pLeft} g de proteína` : ' y ya cumpliste la proteína 💪'}.` : `Te pasaste ${thousands(-kLeft)} kcal${pLeft > 0 ? `; igual te faltan ${pLeft} g de proteína` : ''}.`);
  }
  parts.push(liquidsLine(ctx));
  if (ctx.sleepHours != null) parts.push(`Dormiste ${fmt(ctx.sleepHours)} h${ctx.sleepHours < ctx.sleepGoalHours ? ` (tu meta es ${fmt(ctx.sleepGoalHours)} h: priorizá acostarte temprano)` : ' ✅'}.`);
  if (ctx.steps != null) parts.push(`Pasos: ${thousands(ctx.steps)} de ${thousands(ctx.stepsGoal)}.`);
  if (ctx.workouts.length) parts.push(`Entreno: ${ctx.workouts.map((w) => `${w.label} (${w.durationMin} min, ~${w.caloriesBurned} kcal)`).join(', ')}.`);
  else parts.push('Hoy no registraste entreno.');
  if (ctx.mood) parts.push(`Te sentís: ${ctx.mood.tags.length ? ctx.mood.tags.join(', ').toLowerCase() : ctx.mood.feeling}.`);
  return { intent: 'status', confident: true, text: parts.join(' ') };
}

/** Comida del plan para un momento ("cena" → la comida del plan cuyo nombre la menciona). */
function planMealFor(plan: NutritionistPlan, stage: MealStage, ctx: Pick<AssistantContext, 'now' | 'planDishes'>) {
  const words: Record<MealStage, RegExp> = { desayuno: /desayuno/, almuerzo: /almuerzo/, merienda: /merienda/, cena: /cena/, snack: /colacion|snack|media/ };
  const byLabel = plan.meals.find((m) => words[stage].test(normalizeText(m.label)));
  if (byLabel) return byLabel;
  // Si no, la próxima comida del plan que todavía no se comió.
  const nowMin = toMin(ctx.now);
  const pending = plan.meals.filter((m) => !ctx.planDishes.find((d) => d.mealId === m.id)?.eatenAt);
  return pending.find((m) => !m.time || toMin(m.time) >= nowMin - 60) ?? pending[0] ?? plan.meals[0];
}

/** Estado del día con el mismo balance que muestra Hoy (topes de la guía, líquidos mín./máx., sal, fuera de guía). */
function answerStatusClinical(ctx: AssistantContext, plan: NutritionistPlan, c: NonNullable<AssistantContext['clinical']>): AssistantReply {
  const b = dayBalance(plan, c.items, { scope: 'comido', fluidsMl: c.fluidsMl });
  const parts: string[] = [];
  const liq = b.rubros.find((r) => r.id === 'liquidos');
  parts.push(liq ? `Líquidos: ${liq.message}` : `Llevás ${thousands(c.fluidsMl)} ml de líquidos.`);
  const eaten = ctx.planDishes.filter((d) => d.eatenAt);
  if (ctx.planDishes.length) parts.push(eaten.length ? `Comiste ${eaten.length} de ${ctx.planDishes.length} comidas del plan.` : `Todavía no marcaste comidas del plan (son ${ctx.planDishes.length} hoy).`);
  parts.push(b.title);
  for (const r of b.rubros) if (r.id !== 'liquidos' && (r.level !== 'ok' || r.limit != null) && r.count > 0) parts.push(`${r.label}: ${r.message}`);
  if (plan.noAddedSalt) parts.push('Recordá: sin sal agregada.');
  const pending = ctx.meds.filter((m) => m.status === 'pendiente');
  if (pending.length) parts.push(`Medicación pendiente: ${pending.map((m) => `${m.name} ${m.time}`).join(', ')}.`);
  const level = b.status === 'exceso' ? 'rojo' : b.status === 'dentro' ? 'verde' : 'amarillo';
  return { intent: 'status', confident: true, light: level, text: parts.join(' ') };
}

const LIGHT_OF: Record<SafetyStatus, AssistantReply['light']> = { permitido: 'verde', procesamiento: 'verde', moderacion: 'amarillo', 'no-figura': 'amarillo', prohibido: 'rojo' };
const LIGHT_RANK = { verde: 0, amarillo: 1, rojo: 2 } as const;
const VERDICT_EMOJI = { verde: '🟢', amarillo: '🟡', rojo: '🔴' } as const;

/** "¿Puedo / puede comer…?" con el semáforo de la guía del médico cruzado con lo ya registrado hoy (igual que la barra de voz). */
function answerFromGuide(question: string, plan: NutritionistPlan, c: NonNullable<AssistantContext['clinical']>): AssistantReply | null {
  const r = answerQuestion(question, plan, c.items, { fluidsMl: c.fluidsMl });
  if (!r || !r.answers.length) return null;
  const light = r.answers.map((a) => LIGHT_OF[a.status] ?? 'amarillo').reduce((w, l) => (LIGHT_RANK[l!] > LIGHT_RANK[w!] ? l : w), 'verde' as AssistantReply['light'])!;
  const extra = light === 'verde' && plan.noAddedSalt ? ' Preparalo sin sal agregada.' : '';
  return { intent: 'can_eat', confident: true, light, text: `${VERDICT_EMOJI[light]} ${r.speech}${extra}` };
}

const dishDetail = (d: PlanDish) => d.items.map((i) => `${i.food}${i.ml ? ` ${i.ml} ml` : i.grams ? ` ${i.grams} g` : ''}`).join(' · ');

function answerSuggestPrescribed(q: string, ctx: AssistantContext): AssistantReply {
  const plan = ctx.plan!;
  const { stage } = stageFromQuestion(q, ctx.now);
  const meal = planMealFor(plan, stage, ctx);
  // Si el plan no tiene esa comida, se nombra la que sí se propone.
  const word = meal ? meal.label.toLowerCase() : 'comida';
  if (!meal) return { intent: 'suggest', confident: true, text: 'Tu plan no tiene comidas cargadas todavía. Cargalo desde Recetas para que te proponga platos con tus gramos.' };
  const bal = clinicalBalance(ctx);
  const full = new Set(bal.filter((b) => b.remaining <= 0 && b.planned > 0).map((b) => b.group));
  if (ctx.clinical) {
    // Topes de la guía: si un rubro ya está cubierto (o pasado), no se propone más de ese grupo.
    const done = new Set(dayBalance(plan, ctx.clinical.items, { scope: 'comido' }).rubros.filter((r) => r.level === 'full' || r.level === 'over').map((r) => r.id));
    for (const g of ['proteina', 'cereal', 'verdura', 'fruta', 'lacteo', 'pan', 'huevo', 'legumbre'] as PlanGroup[]) {
      const rid = rubroOfGroup(g);
      if (rid && done.has(rid)) full.add(g);
    }
  }
  const today = ctx.planDishes.find((d) => d.mealId === meal.id);
  const salt = [...ctx.date].reduce((a, c) => a + c.charCodeAt(0), 0) % 7;
  const ideas = [...(today && !today.eatenAt ? [today] : []), ...ideasFor(plan, meal, 4, salt)]
    .filter((d, i, arr) => arr.findIndex((x) => x.name === d.name) === i)
    .map((d) => ({ ...d, items: d.items.filter((i) => !full.has(i.group)) }))
    .filter((d) => d.items.length > 0)
    .slice(0, 3);
  const removed = [...full].map((g) => GROUP_LABELS[g].toLowerCase());
  const text: string[] = [];
  if (today?.eatenAt) text.push(`Tu ${meal.label.toLowerCase()} ya la marcaste como comida a las ${today.eatenAt}.`);
  text.push(ideas.length ? `Para tu ${word} te propongo, con los gramos de tu plan:` : `No encuentro opciones para tu ${word} que respeten tu plan y lo que ya comiste: consultalo con tu profesional.`);
  if (removed.length) text.push(`Como hoy ya cubriste ${removed.join(' y ')}, lo saqué de estas ideas.`);
  if (plan.noAddedSalt) text.push('Todo sin sal agregada.');
  return {
    intent: 'suggest',
    confident: true,
    text: text.join(' '),
    suggestions: ideas.map((d, i) => ({ title: `${i === 0 && today && !today.eatenAt && d.name === today.name ? '⭐ Tu menú de hoy: ' : ''}${d.name}`, detail: dishDetail(d), action: 'recipes', tip: d.tip })),
  };
}

/** Comidas candidatas para cerrar macros (catálogo curado + combos guardados). */
const SUGGEST_CATEGORIES: Record<MealStage, string[]> = {
  desayuno: ['lacteos', 'panaderia', 'fitness', 'huevos', 'frutas', 'cereales'],
  merienda: ['lacteos', 'panaderia', 'fitness', 'frutas', 'cereales'],
  snack: ['fitness', 'lacteos', 'frutas', 'frutos_secos', 'huevos'],
  almuerzo: ['carnes', 'casera', 'fitness', 'pastas', 'internacional', 'huevos'],
  cena: ['carnes', 'casera', 'fitness', 'pastas', 'internacional', 'huevos'],
};

interface Candidate {
  name: string;
  portion: string;
  calories: number;
  protein: number;
  fromSaved: boolean;
}

export function macroCandidates(stage: MealStage, kcalLeft: number, proteinLeft: number, saved: SavedRecipe[], catalog: FoodItem[] = catalogFoods()): Candidate[] {
  const cats = new Set(SUGGEST_CATEGORIES[stage]);
  // Apuntar a ~70 % de lo que queda (deja margen para una fruta o el agua con algo), con tope por comida.
  const target = Math.max(150, Math.min(kcalLeft * 0.7, stage === 'cena' || stage === 'almuerzo' ? 700 : 400));
  const lightMeal = stage === 'desayuno' || stage === 'merienda' || stage === 'snack';
  const pool: Candidate[] = [];
  for (const r of saved) {
    const s = r.servings && r.servings > 0 ? r.servings : 1;
    pool.push({ name: r.name, portion: '1 porción (tu combo)', calories: Math.round(r.totalCalories / s), protein: Math.round((r.totalProtein / s) * 10) / 10, fromSaved: true });
  }
  for (const f of catalog) {
    const cat = f.catalogKey ? CATALOG_BY_KEY.get(f.catalogKey)?.category : undefined;
    if (!f.portions[0]) continue;
    if (cat && !cats.has(cat)) continue;
    if (!cat && !/^(Pechuga|Merluza|Tupper|Omelette|Yogur|Huevo|Ensalada|Wok|Pollo)/.test(f.name)) continue;
    if (/frit|rebozad|Sal fina|Aceite|asado|grasa|panceta|chorizo|morcilla/i.test(f.name)) continue;
    if (lightMeal && /tupper|arroz|fideo|pur[eé]|milanesa|wok|guiso|bife|asado|pechuga|merluza|carne/i.test(`${f.name} ${f.portions[0].label}`)) continue;
    const p = f.portions[0];
    const m = macrosFor(f, p.gramsOrMl);
    pool.push({ name: f.name, portion: `${p.label} (${p.gramsOrMl} ${f.unitType})`, calories: m.calories, protein: m.protein, fromSaved: false });
  }
  const scored = pool
    .filter((c) => c.calories > 40 && c.calories <= Math.max(kcalLeft * 0.95, 120))
    .map((c) => {
      const kcalFit = Math.abs(c.calories - target) / target;
      const protNeed = proteinLeft > 0 ? Math.max(0, Math.min(proteinLeft, 45) - c.protein) / Math.max(1, Math.min(proteinLeft, 45)) : 0;
      const density = c.protein / Math.max(c.calories, 1); // g de proteína por kcal
      return { c, score: kcalFit + protNeed * 1.6 - Math.min(density, 0.12) * 4 - (c.fromSaved ? 0.15 : 0) };
    })
    .sort((a, b) => a.score - b.score);
  const out: Candidate[] = [];
  const seenWord = new Set<string>();
  for (const { c } of scored) {
    const w = normalizeText(c.name).split(' ')[0];
    if (seenWord.has(w)) continue;
    seenWord.add(w);
    out.push(c);
    if (out.length === 3) break;
  }
  return out;
}

function answerSuggestStandard(q: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const { stage, word } = stageFromQuestion(q, ctx.now);
  if (!ctx.goals) return { intent: 'suggest', confident: true, text: 'Configurá tus metas en Perfil para que pueda calcular lo que te queda.' };
  const kLeft = Math.round(ctx.goals.calories - ctx.consumed.calories);
  const pLeft = Math.round(ctx.goals.protein - ctx.consumed.protein);
  if (kLeft < 120) {
    return {
      intent: 'suggest',
      confident: true,
      text: kLeft < 0 ? `Ya pasaste tu meta por ${thousands(-kLeft)} kcal. Si tenés hambre, algo liviano y proteico: yogur descremado, claras o verduras.` : `Te quedan sólo ${kLeft} kcal. Si tenés hambre: verduras, caldo casero o un yogur descremado.`,
    };
  }
  const cands = macroCandidates(stage, kLeft, pLeft, ctx.savedMeals, data.catalog ?? catalogFoods());
  return {
    intent: 'suggest',
    confident: true,
    text: `Te quedan ${thousands(kLeft)} kcal${pLeft > 0 ? ` y ${pLeft} g de proteína` : ''}. Para tu ${word} encajan:`,
    suggestions: cands.map((c) => ({ title: `${c.fromSaved ? '⭐ ' : ''}${c.name}`, detail: `${c.portion} · ${c.calories} kcal · ${fmt(c.protein)} g prot · te quedarían ${thousands(kLeft - c.calories)} kcal` })),
  };
}

/** Texto del alimento en "¿Puedo comer banana?" → "banana". */
export function foodFromQuestion(question: string): string {
  return normalizeText(question)
    .replace(/^(che |hola |y )?/, '')
    .replace(/\b(puedo|podria|se puede|esta permitid[oa]|me hace mal|hoy|comer|tomar|probar|un poco de|algo de|mas|un|una|unos|unas|el|la|los|las|de|del|por favor|si|no)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SALTY_RE = /fiambre|salame|jamon crudo|mortadela|salchicha|chorizo|morcilla|panceta|aceituna|queso (rallado|reggianito|sardo|parmesano|azul|roquefort)|caldo|snack|papas fritas de paquete|papitas|chizitos|palitos salados|mani salado|salsa de soja|pickles|enlatad|conserva|sal fina|embutido/;

const GENERIC_GROUP_WORD = /^(la |el |las |los )?(frutas?|verduras?|carnes?|pescados?|lacteos?|cereales?|legumbres?|huevos?|pan)$/;

function answerCanEatPrescribed(question: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const plan = ctx.plan!;
  if (ctx.clinical) {
    const guided = answerFromGuide(question, plan, ctx.clinical);
    if (guided) return guided;
  }
  const text = foodFromQuestion(question);
  if (!text) return { intent: 'can_eat', confident: true, text: 'Decime qué alimento querés consultar, por ejemplo: "¿Puedo comer banana?".' };
  // Una palabra genérica ("fruta", "verdura") se responde con el cupo del grupo, sin buscar un alimento puntual.
  const generic = GENERIC_GROUP_WORD.test(text);
  const hit = generic ? null : fuzzyMatchFood(text, { foods: data.foods, catalog: data.catalog });
  const name = hit?.food.name ?? text;
  const prohibited = parseProhibited(plan.prohibited);
  const tags = [...inferTags(text), ...inferTags(name)];
  const asked = hit ? hit.food.name : text.charAt(0).toUpperCase() + text.slice(1);
  if (isProhibited(`${text} ${name}`, tags, prohibited)) {
    const which = plan.prohibited.find((p) => isProhibited(`${text} ${name}`, tags, parseProhibited([p])));
    return { intent: 'can_eat', confident: true, light: 'rojo', text: `🔴 No. ${asked} está dentro de lo que tu indicación pide evitar${which ? ` ("${which}")` : ''}. Si tenés dudas, consultalo con tu médico.` };
  }
  const per100Na = hit?.food.sodiumMg != null ? (hit.food.sodiumMg / hit.food.baseAmount) * 100 : null;
  const salty = SALTY_RE.test(normalizeText(`${text} ${name}`)) || (per100Na != null && per100Na >= 600);
  if (salty && (plan.noAddedSalt || plan.sodiumMg)) {
    return { intent: 'can_eat', confident: true, light: 'amarillo', text: `🟡 Mejor no: ${asked} tiene mucha sal${per100Na != null ? ` (≈ ${thousands(per100Na)} mg de sodio cada 100 g)` : ''} y tu plan es ${plan.noAddedSalt ? 'sin sal agregada' : `con sodio máximo de ${thousands(plan.sodiumMg!)} mg`}. Consultá con tu médico si querés incluirlo.` };
  }
  const group = classifyGroup(`${text} ${name}`);
  const bal = clinicalBalance(ctx).find((b) => b.group === group);
  if (!bal) {
    return { intent: 'can_eat', confident: true, light: 'amarillo', text: `🟡 ${asked} no figura en tu indicación${group !== 'otro' ? ` (no tenés ${GROUP_LABELS[group].toLowerCase()} en el plan)` : ''}. Antes de sumarlo, preguntale a tu médico o nutricionista.` };
  }
  const portion = plan.meals.flatMap((m) => m.components).find((c) => c.group === group);
  const portionText = portion?.grams ? `${portion.grams} g` : portion?.ml ? `${portion.ml} ml` : '1 porción';
  if (bal.remaining <= 0) {
    return { intent: 'can_eat', confident: true, light: 'amarillo', text: `🟡 ${asked} está permitido en tu plan, pero hoy ya comiste lo indicado de ${bal.label.toLowerCase()} (${bal.eaten} de ${bal.planned} ${bal.unit}). Dejalo para mañana.` };
  }
  return {
    intent: 'can_eat',
    confident: true,
    light: 'verde',
    text: `🟢 Sí, ${asked} entra en tu plan como ${bal.label.toLowerCase()}. La porción indicada es ${portionText}${bal.unit !== 'porciones' ? ` y hoy te quedan ${bal.remaining} ${bal.unit}` : ''}.${plan.noAddedSalt ? ' Preparalo sin sal agregada.' : ''}`,
  };
}

function answerCanEatStandard(question: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const text = foodFromQuestion(question);
  const items = text ? resolveMealText(text, { foods: data.foods, recipes: ctx.savedMeals, catalog: data.catalog }).filter((i) => i.source !== 'sin-coincidencia') : [];
  if (!items.length) return { intent: 'can_eat', confident: true, text: text ? `No encontré "${text}" en tu base ni en el catálogo. Probá con otro nombre o buscalo en la base mundial 🌐.` : 'Decime qué querés comer, por ejemplo: "¿Puedo comer 2 empanadas?".' };
  const kcal = items.reduce((a, i) => a + i.calories, 0);
  const prot = items.reduce((a, i) => a + i.protein, 0);
  const what = items.map((i) => `${i.name} (${i.portionLabel})`).join(' + ');
  if (!ctx.goals) return { intent: 'can_eat', confident: true, text: `${what}: ${kcal} kcal y ${fmt(prot)} g de proteína.` };
  const left = Math.round(ctx.goals.calories - ctx.consumed.calories) - kcal;
  return {
    intent: 'can_eat',
    confident: true,
    light: left >= 0 ? 'verde' : 'amarillo',
    text: left >= 0 ? `🟢 Sí: ${what} son ${kcal} kcal y ${fmt(prot)} g de proteína. Te quedarían ${thousands(left)} kcal.` : `🟡 ${what} son ${kcal} kcal: te pasarías ${thousands(-left)} kcal de tu meta. Si lo comés, compensá con algo liviano.`,
  };
}

const MORE_OF: [RegExp, PlanGroup | 'sal', string][] = [
  [/\bsal\b/, 'sal', 'sal'],
  [/\bfruta/, 'fruta', 'fruta'],
  [/\bcarne|\bproteina|\bpollo|\bpescado/, 'proteina', 'carne'],
  [/\bleche|\blacteo|\bqueso|\byogur/, 'lacteo', 'lácteos'],
  [/\bpan\b|\bgalletit/, 'pan', 'pan'],
  [/\bverdura/, 'verdura', 'verdura'],
  [/\barroz|\bfideo|\bpapa|\bguarnicion/, 'cereal', 'guarnición'],
];

function answerMoreOf(question: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const q = normalizeText(question);
  const hit = MORE_OF.find(([re]) => re.test(q));
  if (!hit) return ctx.mode === 'prescribed' ? answerCanEatPrescribed(question, ctx, data) : answerCanEatStandard(question, ctx, data);
  const [, group, word] = hit;
  if (ctx.mode === 'standard') return answerStatusStandard(ctx);
  const plan = ctx.plan!;
  if (group === 'sal') {
    if (plan.noAddedSalt) return { intent: 'more_of', confident: true, light: 'rojo', text: '🔴 No: tu indicación es sin sal agregada. Para dar sabor usá orégano, ajo, perejil, limón o pimentón.' };
    if (plan.sodiumMg) return { intent: 'more_of', confident: true, light: 'amarillo', text: `🟡 Tu tope de sodio es ${thousands(plan.sodiumMg)} mg por día. Usá la sal medida y evitá fiambres, caldos en cubo y snacks.` };
    return { intent: 'more_of', confident: true, text: 'Tu indicación no dice nada sobre la sal. Usala con moderación y consultá a tu médico si tenés dudas.' };
  }
  if (ctx.clinical) {
    const guided = answerFromGuide(question, plan, ctx.clinical);
    if (guided) return { ...guided, intent: 'more_of' };
  }
  const bal = clinicalBalance(ctx).find((b) => b.group === group);
  if (!bal) return { intent: 'more_of', confident: true, light: 'amarillo', text: `🟡 Tu plan no incluye ${word}. Consultá con tu profesional antes de sumarlo.` };
  if (bal.remaining > 0) return { intent: 'more_of', confident: true, light: 'verde', text: `🟢 Sí: de ${bal.label.toLowerCase()} te quedan ${bal.remaining} ${bal.unit} hoy (comiste ${bal.eaten} de ${bal.planned}).` };
  return { intent: 'more_of', confident: true, light: 'amarillo', text: `🟡 Hoy ya comiste todo lo indicado de ${bal.label.toLowerCase()} (${bal.eaten} de ${bal.planned} ${bal.unit}). Mejor no sumar más.` };
}

function answerCooking(question: string, ctx: AssistantContext): AssistantReply {
  const q = normalizeText(question);
  const tips: string[] = [];
  const planText = normalizeText(`${ctx.plan?.diagnosis ?? ''} ${ctx.plan?.notes ?? ''} ${ctx.plan?.prohibited.join(' ') ?? ''}`);
  const lowPotassium = /potasio|renal|rinon|dialisis/.test(planText);
  if (/lenteja|garbanzo|poroto|legumbre/.test(q)) tips.push('Legumbres: dejalas en remojo 12 horas, tirá esa agua y cocinalas en agua nueva hasta que estén tiernas.');
  if (/papa|batata|verdura|zapallo|acelga|espinaca/.test(q) && lowPotassium) tips.push('Por el potasio: pelá y cortá en trozos chicos, dejá en remojo unas horas y hacé doble cocción, tirando el agua del primer hervor.');
  if (/carne|pollo|pescado|merluza|cerdo/.test(q)) tips.push('Carnes: a la plancha, al horno o al vapor, sin rebozar ni freír. Sacales la grasa visible y la piel al pollo.');
  if (/arroz|fideo|polenta|pasta/.test(q)) tips.push('Guarniciones: hervidas en agua sin sal; el aceite indicado va en crudo al servir.');
  if (!tips.length) tips.push('En general: al horno, a la plancha, al vapor o hervido; nada frito.');
  if (ctx.plan?.noAddedSalt) tips.push('Sin sal agregada: condimentá con orégano, ajo, perejil, limón o pimentón.');
  if (ctx.mode === 'prescribed') tips.push('Pesá las porciones como indica tu plan. En la pestaña Recetas tenés platos armados con tus gramos.');
  return { intent: 'cooking', confident: true, text: tips.join(' '), ...(ctx.mode === 'prescribed' ? { suggestions: [{ title: 'Ver recetas de mi plan', detail: 'Platos con tus gramos y sin prohibidos', action: 'recipes' as const }] } : {}) };
}

function answerCalc(question: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const text = normalizeText(question)
    .replace(/\b(calcula(me|r)?|cuant[oa]s? (calorias|kcal|proteinas?) tiene|cuanto tiene|por favor|una comida rapida|comida rapida|o)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const pool = { foods: data.foods, recipes: ctx.savedMeals, catalog: data.catalog };
  const combo = findSavedMeal(text, ctx.savedMeals);
  const items = combo ? [applySavedMealVariants(combo.recipe, combo.rest, pool, text)] : text ? resolveMealText(text, pool).filter((i) => i.source !== 'sin-coincidencia') : [];
  if (!items.length) {
    return { intent: 'calc', confident: true, text: 'Decime qué querés calcular, por ejemplo: "calculame mi batido con doble scoop" o "calculame 2 empanadas de carne y una gaseosa".' };
  }
  const tot = items.reduce((a, i) => ({ k: a.k + i.calories, p: a.p + i.protein, c: a.c + i.carbs, f: a.f + i.fat }), { k: 0, p: 0, c: 0, f: 0 });
  const detail = items.map((i) => `${i.name}${i.note ? ` (${i.note})` : ''}: ${i.calories} kcal`).join(' · ');
  const left = ctx.goals ? Math.round(ctx.goals.calories - ctx.consumed.calories - tot.k) : null;
  return {
    intent: 'calc',
    confident: true,
    text: `Total: ${thousands(tot.k)} kcal · P ${fmt(tot.p)} g · C ${fmt(tot.c)} g · G ${fmt(tot.f)} g. ${detail}.${left != null ? ` Si lo comés, te quedarían ${thousands(left)} kcal hoy.` : ''}`,
  };
}

const HELP_PRESCRIBED = 'Puedo ayudarte con: qué comer según tu plan, cómo venís con los líquidos y los límites, qué remedio te falta y si un alimento está permitido. Probá con una de las preguntas de abajo.';
const HELP_STANDARD = 'Puedo ayudarte con: qué comer con los macros que te quedan, cuántas calorías y proteínas te faltan, cómo venís con agua, sueño y entreno, y calcular un plato. Probá con una de las preguntas de abajo.';

/** Responde sólo con datos locales. `confident: false` = no entendí la pregunta (se puede probar con el servidor). */
export function answerLocally(question: string, ctx: AssistantContext, data: EngineData): AssistantReply {
  const intent = detectIntent(question);
  const q = normalizeText(question);
  const prescribed = ctx.mode === 'prescribed';
  if (prescribed && !ctx.plan && intent !== 'meds' && intent !== 'unknown' && intent !== 'alarm' && intent !== 'symptom') {
    return { intent, confident: true, text: 'Todavía no cargaste la indicación de tu médico. Cargala desde Hoy → "Cargar mi plan" y te respondo con tus gramos y tus alimentos permitidos.' };
  }
  switch (intent) {
    case 'alarm':
      return answerAlarm();
    case 'symptom':
      return answerSymptom(ctx);
    case 'meds':
      return answerMeds(q, ctx);
    case 'status':
      return prescribed ? answerStatusPrescribed(ctx) : answerStatusStandard(ctx);
    case 'suggest':
      return prescribed ? answerSuggestPrescribed(q, ctx) : answerSuggestStandard(q, ctx, data);
    case 'can_eat':
      return prescribed ? answerCanEatPrescribed(question, ctx, data) : answerCanEatStandard(question, ctx, data);
    case 'more_of':
      return answerMoreOf(question, ctx, data);
    case 'cooking':
      return answerCooking(question, ctx);
    case 'calc':
      return answerCalc(question, ctx, data);
    default:
      return { intent: 'unknown', confident: false, text: prescribed ? HELP_PRESCRIBED : HELP_STANDARD };
  }
}

/** Las 4 preguntas rápidas según el modo y el momento del día. */
export function assistantChips(ctx: Pick<AssistantContext, 'mode' | 'now' | 'plan' | 'savedMeals'>): string[] {
  const { word } = stageFromQuestion('', ctx.now);
  const verb: Record<string, string> = { desayuno: 'desayunar', almuerzo: 'almorzar', merienda: 'merendar', cena: 'cenar', colación: 'comer' };
  if (ctx.mode === 'prescribed') {
    const meal = ctx.plan ? planMealFor(ctx.plan, stageFromQuestion('', ctx.now).stage, { now: ctx.now, planDishes: [] }) : null;
    const planVerb = meal ? (Object.entries({ desayuno: 'desayunar', almuerzo: 'almorzar', merienda: 'merendar', cena: 'cenar' }).find(([k]) => normalizeText(meal.label).includes(k))?.[1] ?? `comer en la ${meal.label.toLowerCase()}`) : null;
    const fruit = ctx.plan ? (ideasFor(ctx.plan, ctx.plan.meals.find((m) => m.components.some((c) => c.group === 'fruta')) ?? ctx.plan.meals[0], 1, 0)[0]?.items.find((i) => i.group === 'fruta')?.food ?? 'banana') : 'banana';
    // La fruta del chip sale de la guía del médico ("Mejor elección"), así nunca se sugiere una fruta que no figura.
    const guideFruit = ctx.plan?.foodGuide?.find((g) => /fruta/i.test(g.group))?.allowed[0];
    const fruitName = guideFruit ?? (/^frutas?$/i.test(fruit.trim()) ? 'manzana' : fruit);
    return [`¿Qué puedo ${planVerb ?? verb[word] ?? 'comer'} hoy?`, '¿Cómo vengo con el agua y los límites de hoy?', '¿Me falta tomar algún remedio?', `¿Puedo comer ${fruitName.toLowerCase()}?`];
  }
  const batido = ctx.savedMeals.find((r) => /batido|shake|licuado/i.test(r.name));
  return [
    `¿Qué puedo ${verb[word] ?? 'comer'} con los macros que me quedan?`,
    '¿Cuántas calorías y proteínas me faltan hoy?',
    '¿Cómo vengo con el agua, sueño y entreno de hoy?',
    batido ? `Calculame ${/^mi /i.test(batido.name) ? batido.name.toLowerCase() : `mi ${batido.name.toLowerCase()}`}` : 'Calculame una hamburguesa con papas fritas',
  ];
}
