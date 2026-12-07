import type { FluidKind, Medication, MedicationLog, NutritionistPlan, PlanDish, PlanMeal } from '../types/nutrition';
import { recoverDroppedFoods } from '../utils/clauseCoverage';
import { cleanText, inRange, LIMITS } from './domainLimits';
import { normalizeText } from '../utils/foodSearch';
import { amountQty, canEatPhrase, splitPhrase, type PhraseResult, type SafetyStatus } from './clinicalTools';
import { checkPhraseForDay, dailyLimits, rubroOfGroup, type BalanceItem, type RubroId } from './dayBalance';
import { fluidGoal, guideLookup } from './foodGuide';
import { fuzzyMatchFood } from './fuzzyFood';
import { daySchedule, toMin } from './medications';
import { breakClauses, findLiquidMl } from '../utils/dictation';
import type { SemanticParse } from '../../api/parse-log';
import type { ParsedMood } from '../utils/fullDayParser';
import { moodFromSemantic } from '../utils/llmGrounding';
import { capitalize, classifyGroup, isGenericLabel, isPlaceholder } from './planGenerator';

/**
 * Registro y consultas por voz o texto (100 % sin internet): "Hoy desayunó té con galletitas sin sal, merendó una
 * manzana, tomó medio litro de agua, tres mates y tomó el Losartán" o "¿Puede comer dos duraznos?".
 */

/** Pasa a minúsculas sin tildes, pero conserva comas y puntos para separar cláusulas. */
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!"“”()]/g, ' ')
    .replace(/[;:.]/g, ',')
    .replace(/[^a-z0-9ñ, ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// ---------------------------------------------------------------------------
// ¿Pregunta o registro?
// ---------------------------------------------------------------------------

const QUESTION_START = /^(hoy |y |che |decime |a ver )?(puedo|puede|podra|podria|podre|se puede|cuanto|cuanta|cuantos|cuantas|que cantidad|es bueno|hace mal|le hace mal|me hace mal|esta permitido|esta bien|tiene que|debe)\b/;

/** Una pregunta ("¿Puedo comer…?", "¿Cuánto pollo…?") nunca se registra como comida. */
export function isQuestion(text: string): boolean {
  if (/[¿?]/.test(text)) return true;
  return QUESTION_START.test(plain(text));
}

/** Lo que se pregunta, sin la forma de la pregunta: "¿Cuánto pollo puede comer hoy?" → "pollo". */
export function questionFood(text: string): string {
  return plain(text)
    .replace(/,/g, ' ')
    .replace(/\b(che|decime|a ver|hoy|ahora|esta noche|manana|mi (mama|papa|abuela|abuelo)|la abuela|el abuelo|el paciente|la paciente)\b/g, ' ')
    .replace(/\b(se puede|puedo|puede|podra|podria|podre|esta permitido|esta bien|es bueno|hace mal|le hace mal|me hace mal|tiene que|debe|que cantidad de|que cantidad|cuanto|cuanta|cuantos|cuantas)\b/g, ' ')
    .replace(/\b(comer|tomar|merendar|desayunar|almorzar|cenar|le|me|yo|ella|el|la|lo|los|las|de|del|si|no|un poco mas de|un poco de|mas|otro|otra|otros|otras)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Respuesta con cantidad indicada y cupo del día
// ---------------------------------------------------------------------------

export interface QuestionAnswer {
  label: string;
  status: SafetyStatus;
  /** Lo que indica el médico ("Porción chica, tamaño de la palma de la mano · Hasta 1 por día"). */
  portion: string;
  /** Cupo de hoy cruzado con lo ya registrado. */
  today: string;
  warnings: string[];
}

const RUBRO_NAME: Partial<Record<RubroId, string>> = { proteina: 'proteínas', lacteo: 'lácteos', fruta: 'frutas', verdura: 'verduras', cereal: 'cereales y pan' };
const n = (x: number) => (Number.isInteger(x) ? String(x) : String(x).replace('.', ','));
const porc = (x: number) => `${n(x)} ${x === 1 ? 'porción' : 'porciones'}`;

/** Gramos que el plan le da a ese alimento en alguna comida (para "150 g por comida"). */
function planGrams(plan: NutritionistPlan, food: string): number | undefined {
  const t = normalizeText(food);
  for (const m of plan.meals)
    for (const c of m.components) {
      if (!c.grams) continue;
      const names = [c.label, ...(c.options ?? [])].filter((x) => !isPlaceholder(x) && !isGenericLabel(x)).map(normalizeText);
      if (names.some((x) => x.includes(t) || t.includes(x))) return c.grams;
    }
  return undefined;
}

/**
 * Responde una pregunta: semáforo de cada alimento + la cantidad que indica el médico + cuánto le queda hoy, cruzado
 * con lo ya registrado. No registra nada.
 */
/** "¿Cuánta agua me queda?", "¿Cuánto líquido puedo tomar todavía?", "¿Cuánto me falta tomar?". */
const FLUID_LEFT_RE = /\b(cuant[oa]s?|que cantidad)\b.*\b(agua|liquidos?|tomar|vasos?)\b.*\b(queda|quedan|resta|falta|faltan|todavia|mas|hoy|por dia|al dia)\b|\b(agua|liquidos?)\b.*\b(me|le) (queda|quedan|falta|faltan)\b/;

export function isFluidLeftQuestion(text: string): boolean {
  return FLUID_LEFT_RE.test(plain(text));
}

/** Cuánto líquido le queda hoy según la indicación (tope o mínimo) y lo que ya anotó. */
export function fluidLeftAnswer(plan: NutritionistPlan, fluidsMl: number): { result: PhraseResult; answers: QuestionAnswer[]; speech: string } {
  const goal = fluidGoal(plan);
  const had = Math.max(0, Math.round(fluidsMl));
  let status: SafetyStatus = 'permitido';
  let portion = 'Tu indicación no pone un número de líquidos por día: consultalo con tu médico.';
  let todayText = `Hoy llevás ${thousandsMl(had)} anotados.`;
  const warnings: string[] = [];
  if (goal?.type === 'max') {
    portion = `Tope de ${thousandsMl(goal.ml)} por día (cuenta agua, mate, té, infusiones, caldos y sopas)`;
    const left = goal.ml - had;
    if (left <= 0) {
      status = 'prohibido';
      todayText = left === 0 ? `Hoy llevás ${thousandsMl(had)}: ya llegaste a tu tope. No tomes más líquido hoy.` : `Hoy llevás ${thousandsMl(had)}: te pasaste ${thousandsMl(-left)} del tope. No tomes más líquido hoy.`;
      warnings.push('⚠️ Si tenés mucha sed, consultalo con tu médico.');
    } else {
      status = left <= goal.ml * 0.2 ? 'moderacion' : 'permitido';
      todayText = `Hoy llevás ${thousandsMl(had)}: te quedan ${thousandsMl(left)} para el resto del día.`;
      if (status === 'moderacion') warnings.push('⚠️ Estás cerca del tope: repartí lo que queda en tragos chicos.');
    }
  } else if (goal?.type === 'min') {
    portion = `Mínimo de ${thousandsMl(goal.ml)} por día`;
    const left = goal.ml - had;
    todayText = left > 0 ? `Hoy llevás ${thousandsMl(had)}: te faltan ${thousandsMl(left)} para llegar al mínimo.` : `Hoy llevás ${thousandsMl(had)}: ya cumpliste el mínimo.`;
  }
  const title = status === 'prohibido' ? 'Ya no te quedan líquidos por hoy' : status === 'moderacion' ? 'Te queda poco líquido por hoy' : 'Líquidos de hoy';
  const result: PhraseResult = { status, title, parts: [{ text: 'líquidos', label: 'Líquidos', status, indication: portion, extra: [], result: { status, title, details: [] }, qty: 1 }] };
  const answers: QuestionAnswer[] = [{ label: 'Líquidos', status, portion, today: todayText, warnings }];
  const speech = [portion + '.', todayText, ...warnings.map((w) => w.replace('⚠️ ', ''))].join(' ');
  return { result, answers, speech };
}

export function answerQuestion(text: string, plan: NutritionistPlan, today: BalanceItem[], opts: { fluidsMl?: number } = {}): { result: PhraseResult; answers: QuestionAnswer[]; speech: string } | null {
  if (isFluidLeftQuestion(text) && (fluidGoal(plan) || opts.fluidsMl != null)) return fluidLeftAnswer(plan, opts.fluidsMl ?? 0);
  const food = questionFood(text);
  const result = checkPhraseForDay(food, plan, today, { fluidsMl: opts.fluidsMl });
  if (!result) return null;
  const limits = dailyLimits(plan);
  const registered = today.filter((i) => i.eaten);
  const answers = result.parts.map((p): QuestionAnswer => {
    const group = classifyGroup(p.text);
    const rid = rubroOfGroup(group);
    const l = rid ? limits.get(rid) : undefined;
    const hit = plan.foodGuide?.length ? guideLookup(plan, p.text, group) : null;
    const bits: string[] = [];
    // El "no" dice el motivo real cuando es por el tope de líquidos o por la preparación, no sólo "evitarlo".
    if (p.status === 'prohibido') bits.push(/^(🚫|Así no)/.test(p.indication) ? p.indication.replace(/^🚫\s*/, '').replace(/\.$/, '') : 'No recomendado: tu guía indica evitarlo');
    else if (p.status === 'no-figura') bits.push('No figura en la guía: consultá al médico antes de sumarlo');
    else {
      if ((group === 'proteina' || group === 'legumbre') && plan.proteinPortion) bits.push(capitalize(plan.proteinPortion.replace(/\.$/, '')));
      const g = planGrams(plan, p.text);
      if (g) bits.push(`${g} g por comida`);
      if (hit?.level === 'moderation' && hit.detail) bits.push(capitalize(hit.detail.replace(/\.$/, '')));
      if (l?.perServing != null) bits.push(`${n(l.perServing)} por vez`);
      if (l?.perDay != null) bits.push(`Hasta ${porc(l.perDay)} por día`);
      if (!bits.length) bits.push('Sin límite escrito en la guía, consumir con moderación');
    }
    let todayText = '';
    if (rid && l?.perDay != null && p.status !== 'prohibido') {
      const name = RUBRO_NAME[rid] ?? rid;
      const before = registered.filter((i) => rubroOfGroup(i.group) === rid);
      const count = before.reduce((a, i) => a + i.qty, 0);
      const rest = l.perDay - count;
      const list = before.map((i) => `${i.mealLabel.toLowerCase()}: ${i.name.toLowerCase()}`).join(', ');
      todayText =
        count === 0
          ? `Hoy todavía no registraste ${name}: podés comer ${rest === 1 ? '1 porción' : `hasta ${porc(rest)}`}${(rid === 'proteina' && plan.proteinPortion) ? ` (${plan.proteinPortion.replace(/\.$/, '')})` : ''}.`
          : rest > 0
            ? `Ya registraste ${porc(count)} de ${name} hoy (${list}): te ${rest === 1 ? 'queda 1 porción' : `quedan ${porc(rest)}`}.`
            : `Ya registraste ${porc(count)} de ${name} hoy (${list}): ya cubriste tu porción diaria.`;
    } else if (p.status !== 'prohibido' && p.status !== 'no-figura') todayText = 'Tu guía no pone un tope diario con número para esto.';
    if (p.liquidMl != null && opts.fluidsMl != null) {
      const goal = fluidGoal(plan);
      if (goal?.type === 'max') todayText = goal.ml - opts.fluidsMl > 0 ? `Hoy llevás ${thousandsMl(opts.fluidsMl)} de líquidos: te quedan ${thousandsMl(goal.ml - opts.fluidsMl)}.` : `Hoy llevás ${thousandsMl(opts.fluidsMl)} de líquidos: ya llegaste a tu tope.`;
    }
    const warnings = p.extra.filter((x) => x.startsWith('⚠️'));
    return { label: p.label, status: p.status, portion: bits.join(' · '), today: todayText, warnings };
  });
  const VERDICT: Record<SafetyStatus, string> = { permitido: 'Sí, puede comerlo', procesamiento: 'Sí, con la preparación que indica la guía', moderacion: 'Con cuidado', prohibido: 'No es recomendable', 'no-figura': 'No figura en la guía' };
  const speech = answers
    .map((a) => [`${a.label}: ${VERDICT[a.status]}.`, a.portion ? `${a.portion}.` : '', a.today, ...a.warnings.map((w) => w.replace('⚠️ ', ''))].filter(Boolean).join(' '))
    .join(' ');
  return { result, answers, speech };
}

// ---------------------------------------------------------------------------
// Registro: "Hoy desayunó…, merendó…, tomó…"
// ---------------------------------------------------------------------------

export type MealKind = 'desayuno' | 'colacion' | 'almuerzo' | 'merienda' | 'cena';
export const MEAL_KIND_LABEL: Record<MealKind, string> = { desayuno: 'Desayuno', colacion: 'Colación', almuerzo: 'Almuerzo', merienda: 'Merienda', cena: 'Cena' };

/** Marcadores del momento del día en 1ra y 3ra persona (ya sin tildes). "media mañana" va antes que "mañana". */
const MEAL_MARKERS: [MealKind, RegExp][] = [
  ['colacion', /\b(colacion|media manana|antes del almuerzo)\b/],
  ['desayuno', /\b(desayune|desayuno|desayuna|desayunamos|desayunaron|a la manana|de manana|esta manana)\b/],
  ['almuerzo', /\b(almorce|almorzo|almuerzo|almuerza|almorzamos|almorzaron|al mediodia|al medio dia)\b/],
  ['merienda', /\b(merende|merendo|merienda|merienda|merendamos|merendaron|a la tarde|de tarde|esta tarde)\b/],
  ['cena', /\b(cene|ceno|cena|cenamos|cenaron|a la noche|de noche|esta noche)\b/],
];

export interface VoiceFood {
  mealId: string;
  mealLabel: string;
  text: string;
  /** Valores cargados a mano de la etiqueta ("📋 460 kcal · 120 g"): se muestran en la revisión. */
  label?: string;
}
export interface VoiceLiquid {
  text: string;
  ml: number;
  kind: FluidKind;
  status: SafetyStatus;
}
export interface VoiceMed {
  medicationId: number;
  name: string;
  /** Horario de la toma que se marca. */
  time: string;
}
export interface VoiceLog {
  foods: VoiceFood[];
  liquids: VoiceLiquid[];
  meds: VoiceMed[];
  /** Lo que no se pudo entender (se muestra para que lo corrijan). */
  notes: string[];
  /** v12.2 (IA): cómo dice que está ("se siente más o menos"), para el registro de bienestar. */
  mood?: ParsedMood | null;
  /** v12.2 (IA): dijo que tomó un remedio sin nombrarlo y hay varios cargados: se elige en la tarjeta. */
  unnamedMeds?: string[];
  engine?: 'ia' | 'local';
  fallbackReason?: string;
  /**
   * Comidas con más cosas de las que entran en un plato real (más de 4): la tarjeta pide confirmar antes de guardar.
   * Un paciente renal no come 25 cosas en un almuerzo; casi siempre es un dictado mal cortado o una lista pegada.
   */
  crowdedMeals?: string[];
}

/** Topes de cordura sobre lo dictado o entendido por la IA (Dieta Recetada). */
export function sanitizeVoiceLog(v: VoiceLog): VoiceLog {
  const notes = [...v.notes];
  const liquids = v.liquids.filter((l) => {
    if (inRange(l.ml, 'fluidMl')) return true;
    notes.push(`${cleanText(l.text, 40)}: ${Number.isFinite(l.ml) ? Math.round(l.ml).toLocaleString('es-AR') : '?'} ml de una vez no es posible. Revisá la cantidad.`);
    return false;
  });
  let foods = v.foods.map((f) => ({ ...f, text: cleanText(f.text, 120) })).filter((f) => f.text);
  if (foods.length > LIMITS.mealItemsMax) {
    notes.push(`Quedaron afuera ${foods.length - LIMITS.mealItemsMax} cosas: son demasiadas para un día. Cargalas de a una comida.`);
    foods = foods.slice(0, LIMITS.mealItemsMax);
  }
  const perMeal = new Map<string, number>();
  for (const f of foods) perMeal.set(f.mealLabel, (perMeal.get(f.mealLabel) ?? 0) + 1);
  const crowdedMeals = [...perMeal].filter(([, n]) => n > LIMITS.clinicalMealItemsConfirm).map(([label]) => label);
  return { ...v, foods, liquids, notes: notes.map((n) => cleanText(n, 200)), crowdedMeals };
}

export interface VoiceContext {
  plan: NutritionistPlan;
  /** Comidas del día (las del plan + la colación). */
  meals: PlanMeal[];
  meds: Medication[];
  medLogs?: MedicationLog[];
  /** Fecha de hoy y hora actual "HH:mm". */
  date: string;
  now: string;
  /** Platos de hoy (para elegir la comida pendiente más cercana). */
  dishes?: PlanDish[];
}

/** Comida del plan que corresponde a un momento del día (por nombre); si el plan no la tiene, igual se registra. */
export function mealFor(kind: MealKind, meals: PlanMeal[]): { mealId: string; mealLabel: string } {
  const m = meals.find((x) => (kind === 'colacion' ? x.id === 'colacion' || /colacion|media manana/.test(normalizeText(x.label)) : normalizeText(x.label).includes(kind)));
  return m ? { mealId: m.id, mealLabel: m.label } : { mealId: kind, mealLabel: MEAL_KIND_LABEL[kind] };
}

/** Sin momento dicho: la comida pendiente (sin marcar) más cercana a la hora actual. */
export function nearestPendingMeal(ctx: Pick<VoiceContext, 'meals' | 'now' | 'dishes'>): { mealId: string; mealLabel: string } {
  const now = toMin(ctx.now);
  const pending = ctx.meals.filter((m) => !ctx.dishes?.some((d) => d.mealId === m.id && (d.eatenAt || d.skipped)));
  const pool = pending.length ? pending : ctx.meals;
  const best = [...pool].filter((m) => m.time).sort((a, b) => Math.abs(toMin(a.time!) - now) - Math.abs(toMin(b.time!) - now))[0] ?? pool[0];
  return best ? { mealId: best.id, mealLabel: best.label } : { mealId: 'extra', mealLabel: 'Extra' };
}

const DRINKS: [RegExp, FluidKind][] = [
  [/\bmates?\b/, 'mate'],
  [/\b(te|tes)\b/, 'te'],
  [/\b(cafe|cafes|infusion|infusiones|cocido|tilo|manzanilla|boldo)\b/, 'infusion'],
  [/\b(caldo|caldos|sopa)\b/, 'caldo'],
  [/\b(agua|aguas|soda|jugo|jugos|gaseosa|gaseosas|coca|limonada)\b/, 'agua'],
];
const NUMS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const num = (w?: string) => (w == null ? 1 : /^\d+([.,]\d+)?$/.test(w) ? Number(w.replace(',', '.')) : (NUMS[w] ?? 1));
const NUMW = '(\\d+(?:[.,]\\d+)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)';

/** Mililitros dichos: "medio litro" 500, "1 litro" 1000, "1 vaso" 200, "1 taza" 250, "tres mates" 300, "200 ml". null si no hay cantidad. */
export function liquidMl(text: string): number | null {
  const t = plain(text);
  // v12.1: envase × capacidad explícita sin duplicar ("dos botellas de agua de 500 ml" = 1000, "un termo de mate" = 1000,
  // "un termo de mate de 800 ml" = 800, "dos mates" = 200, "un sorbo" = 30).
  const shared = findLiquidMl(t);
  if (shared != null) return shared;
  let m: RegExpMatchArray | null;
  if (/\bmedio litro\b/.test(t)) return 500;
  if (/\blitro y medio\b/.test(t)) return 1500;
  if ((m = t.match(new RegExp(`${NUMW} (?:litros?|l)\\b`)))) return Math.round(num(m[1]) * 1000);
  if (/\bun litro\b|\blitro\b/.test(t)) return 1000;
  if ((m = t.match(/(\d+) ?(?:ml|cc|mililitros?|centimetros cubicos)\b/))) return Number(m[1]);
  if ((m = t.match(new RegExp(`(?:${NUMW} )?(?:medio )?vasos?\\b`)))) return Math.round((/\bmedio vaso\b/.test(t) ? 0.5 : num(m[1])) * 200);
  if ((m = t.match(new RegExp(`(?:${NUMW} )?(?:media )?tazas?\\b`)))) return Math.round((/\bmedia taza\b/.test(t) ? 0.5 : num(m[1])) * 250);
  if ((m = t.match(new RegExp(`(?:${NUMW} )?mates?\\b`)))) return Math.round(num(m[1]) * 100);
  return null;
}

const MED_WORDS = /\b(pastilla|pastillas|remedio|remedios|medicacion|medicamento|medicamentos|pildora|comprimido|capsula|gotas)\b/;
const LEAD = /^((hoy|despues|luego|tambien|ademas|y|e|mas|recien|ya|se|me|le|el|la|lo|los|las|al|a|un poquito de)\s+|(comi|comio|comimos|comieron|come|tome|tomo|tomamos|tomaron|toma|bebi|bebio|ingerí|ingeri|ingirio|se comio|me comi|se tomo|me tome)\s+)+/;

/** Medicamento nombrado (con errores de tipeo): "losartan" → "Losartán 50 mg". */
function matchMedication(item: string, meds: Medication[]): Medication | null {
  const active = meds.filter((m) => m.active && m.id != null);
  const words = plain(item).replace(/,/g, ' ').split(' ').filter((w) => w.length >= 4);
  for (const m of active) {
    const names = normalizeText(m.name).split(/\s+/).filter((w) => w.length >= 4 && !/^\d/.test(w));
    if (words.some((w) => fuzzyMatchFood(w, names))) return m;
  }
  return null;
}

/** Toma que se marca: la pendiente más cercana a la hora actual (o la más cercana si ya estaban todas). */
/**
 * Hora que nombró al decir qué toma fue ("la de las 12", "a las 8 de la noche", "la del mediodía"), en minutos; si dijo
 * sólo la hora sin "de la mañana/tarde/noche" ("las 8"), vale tanto 8:00 como 20:00 y se elige la que exista.
 */
export function medHourHints(said: string): number[] {
  const t = plain(said);
  const PERIOD: [RegExp, number][] = [
    [/\b(mediodia|almuerzo)\b/, 12 * 60],
    [/\b(manana|desayuno|ayunas?|levantarme|levanto)\b/, 8 * 60],
    [/\b(tarde|merienda)\b/, 17 * 60],
    [/\b(noche|cena|acostarme|dormir)\b/, 21 * 60],
  ];
  const period = PERIOD.find(([re]) => re.test(t))?.[1] ?? null;
  const h = t.match(/\b(?:las?|a la|de la)\s+(\d{1,2})(?:(?:[:.]|\s?y\s?)(\d{1,2}|media|cuarto))?\b/) ?? t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)\b/);
  if (h) {
    const hour = Number(h[1]);
    if (hour > 24) return period != null ? [period] : [];
    const min = h[2] === 'media' ? 30 : h[2] === 'cuarto' ? 15 : h[2] ? Number(h[2]) : 0;
    const base = (hour % 24) * 60 + min;
    if (hour >= 13 || hour === 0) return [base];
    if (period != null) return [period >= 17 * 60 && hour < 12 ? base + 12 * 60 : period === 12 * 60 && hour < 6 ? base + 12 * 60 : base];
    return hour === 12 ? [base] : [base, base + 12 * 60];
  }
  return period != null ? [period] : [];
}

function medTime(m: Medication, ctx: VoiceContext, said?: string): string {
  const hints = said ? medHourHints(said) : [];
  if (hints.length && m.times.length) {
    const dist = (time: string) => Math.min(...hints.map((h) => Math.abs(toMin(time) - h)));
    const best = [...m.times].sort((a, b) => dist(a) - dist(b))[0];
    // Dijo una hora que no está en sus horarios: se toma la más cercana sólo si está a menos de 3 h.
    if (dist(best) <= 180) return best;
  }
  const now = toMin(ctx.now);
  const sched = daySchedule([m], ctx.medLogs ?? [], ctx.date, now, ctx.date);
  const pending = sched.filter((s) => s.status === 'pendiente');
  // La toma más vieja que ya tocaba y no se marcó (a las 18 h, "tomó el Losartán" es la de las 8 si sigue pendiente);
  // si ninguna tocaba todavía, la próxima.
  const due = pending.filter((s) => toMin(s.time) <= now + 60);
  if (due.length) return due[0].time;
  const pool = pending.length ? pending : sched;
  return [...pool].sort((a, b) => Math.abs(toMin(a.time) - now) - Math.abs(toMin(b.time) - now))[0]?.time ?? m.times[0] ?? ctx.now;
}

/**
 * Separa lo dicho en comidas (cada una en su comida del día), líquidos (en ml) y remedios tomados. Entiende 1ra y 3ra
 * persona ("desayuné" / "desayunó"), con o sin tildes, y varias comidas en una misma frase.
 */
/** Frases de estado o síntoma, que nunca son comida. */
const STATE_RE = /^(?:me |le |se |la |lo |nos )?(?:siento|siente|senti|sintio|sentia|duele|duelen|dolio|dolieron|estoy|esta|estuve|estuvo|ando|anda|tengo|tiene|tuve|tuvo|quede|quedo)\b|^(?:muy |re |medio |un poco )?(?:cansad[oa]s?|maread[oa]s?|agotad[oa]s?|decaid[oa]s?|debil|hinchad[oa]s?|con nauseas?|con fiebre|mal|bien|regular|mejor|peor)$/;

export function parseDailyVoiceOrTextLog(text: string, ctx: VoiceContext): VoiceLog {
  return sanitizeVoiceLog(parseDailyVoiceRaw(text, ctx));
}

function parseDailyVoiceRaw(text: string, ctx: VoiceContext): VoiceLog {
  // Dictado sin comas: "desayunó té con galletitas tomó la pastilla" → cláusulas separadas antes de cada verbo.
  const t = ` ${breakClauses(plain(text))} `;
  // Marcadores de comida en orden de aparición (sin pisarse: "media mañana" gana sobre "mañana").
  const marks: { at: number; end: number; kind: MealKind }[] = [];
  for (const [kind, re] of MEAL_MARKERS) {
    const g = new RegExp(re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(t))) if (!marks.some((x) => m!.index < x.end && m!.index + m![0].length > x.at)) marks.push({ at: m.index, end: m.index + m[0].length, kind });
  }
  marks.sort((a, b) => a.at - b.at);
  const segments: { kind: MealKind | null; text: string }[] = [];
  segments.push({ kind: null, text: t.slice(0, marks[0]?.at ?? t.length) });
  marks.forEach((m, k) => segments.push({ kind: m.kind, text: t.slice(m.end, marks[k + 1]?.at ?? t.length) }));

  const out: VoiceLog = { foods: [], liquids: [], meds: [], notes: [] };
  const fallback = nearestPendingMeal(ctx);
  for (const seg of segments) {
    const meal = seg.kind ? mealFor(seg.kind, ctx.meals) : fallback;
    const items = seg.text
      .split(/,|\s(?:y|e|mas|tambien|despues|luego|ademas)\s/)
      .map((x) => x.trim().replace(LEAD, '').replace(/^(de|del|el|la|un|una)\s+(?=\w)/, (w) => (/^(un|una)\s/.test(w) ? w : '')).trim())
      .filter((x) => x.length >= 2 && !/^(hoy|y|nada|algo)$/.test(x));
    for (const item of items) {
      // "me siento mareada", "me duele el pecho", "estoy cansada": cómo está, no una comida (el aviso lo da la hoja).
      if (STATE_RE.test(item)) continue;
      const med = matchMedication(item, ctx.meds);
      if (med || MED_WORDS.test(item)) {
        const pick = med ?? (ctx.meds.filter((m) => m.active && m.id != null).length === 1 ? ctx.meds.find((m) => m.active && m.id != null)! : null);
        if (pick) {
          if (!out.meds.some((x) => x.medicationId === pick.id)) out.meds.push({ medicationId: pick.id!, name: pick.name, time: medTime(pick, ctx, item) });
        } else out.notes.push(`No entendí qué remedio: "${item}". Marcalo en Medicación de hoy.`);
        continue;
      }
      const drink = DRINKS.find(([re]) => re.test(item));
      const ml = liquidMl(item);
      // Un líquido se suma a los líquidos si dijo cuánto ("medio litro de agua", "tres mates"); el té del desayuno sin
      // cantidad queda como parte de esa comida.
      if (drink && ml != null) {
        // Sólo se avisa si la guía lo pide evitar (gaseosa cola, caldo en cubo); el agua o el mate no son "fuera de guía".
        const bare = item.replace(new RegExp(`\\b(${NUMW.slice(1, -1)}|medio|media|litros?|vasos?|tazas?|ml|cc|de|del)\\b`, 'g'), ' ').replace(/\s+/g, ' ').trim();
        const status: SafetyStatus = canEatPhrase(bare || item, ctx.plan)?.status === 'prohibido' ? 'prohibido' : 'permitido';
        out.liquids.push({ text: capitalize(item), ml, kind: drink[1], status });
        continue;
      }
      if (!splitPhrase(item).length) continue;
      out.foods.push({ ...meal, text: item });
      // v12.1: "desayunó té con galletitas" → la taza de té también cuenta en los líquidos del día (la tarjeta dice
      // "Cuenta agua, mate, té, infusiones y caldos"). Se estima 1 taza de 200 ml y aparece para confirmar o quitar.
      const cup = item.match(/^(te|tecito|cafe|cafecito|cafe con leche|mate cocido|infusion|caldo)\b/);
      if (cup && drink) out.liquids.push({ text: `${capitalize(cup[1] === 'tecito' ? 'té' : cup[1].replace(/^te$/, 'té').replace(/^cafe/, 'café'))} (1 taza estimada)`, ml: 200, kind: drink[1], status: 'permitido' });
    }
  }
  return out;
}

/** Total de ml de los líquidos dichos. */
export const voiceLiquidsMl = (log: VoiceLog) => log.liquids.reduce((a, l) => a + l.ml, 0);

export interface LiquidVerdict {
  status: SafetyStatus;
  /** Aviso del tope o del mínimo de líquidos (vacío si no corresponde). */
  warning: string;
}

/**
 * Semáforo de cada líquido dicho contra el tope diario de la indicación, sumando en orden a lo que ya tomó hoy: el que
 * lo pasa queda en rojo y el que deja al 80 % o más, en amarillo. Con mínimo (o sin indicación) no se frena nada.
 */
export function liquidCapVerdicts(liquids: Pick<VoiceLiquid, 'ml' | 'status'>[], fluidsMl: number, plan: NutritionistPlan): LiquidVerdict[] {
  const goal = fluidGoal(plan);
  let acc = Math.max(0, fluidsMl);
  return liquids.map((l) => {
    acc += l.ml;
    if (l.status === 'prohibido') return { status: 'prohibido', warning: '' };
    if (!goal || goal.type !== 'max') return { status: l.status, warning: '' };
    const cap = goal.ml;
    if (acc > cap) {
      const before = acc - l.ml;
      const left = Math.max(0, cap - before);
      return { status: 'prohibido', warning: `🚫 Pasaría tu tope de líquidos: quedarías en ${thousandsMl(acc)} de ${thousandsMl(cap)} por día (${left ? `te quedaban ${thousandsMl(left)}` : 'ya habías llegado al tope'}).` };
    }
    if (acc >= cap * 0.8) return { status: 'moderacion', warning: `⚠️ Con esto quedás en ${thousandsMl(acc)} de ${thousandsMl(cap)}: te quedan ${thousandsMl(cap - acc)} para el resto del día.` };
    return { status: l.status, warning: '' };
  });
}

const thousandsMl = (ml: number) => `${Math.round(ml).toLocaleString('es-AR')} ml`;

export { amountQty };

// ---------------------------------------------------------------------------
// Nivel 1 (IA del servidor) → misma tarjeta clínica
// ---------------------------------------------------------------------------

const SLOT_KIND: Record<string, MealKind | null> = { desayuno: 'desayuno', almuerzo: 'almuerzo', merienda: 'merienda', cena: 'cena', snack: 'colacion' };

/**
 * Convierte lo que entendió la IA (/api/parse-log) en el mismo VoiceLog que arma el parser offline: la comprensión es
 * de la IA (no se re-interpreta), pero cada alimento y cada componente pasa por el semáforo de la guía del médico, el
 * balance del día y los topes de líquidos. Nada se recomienda ni se agrega.
 */
export function voiceLogFromSemantic(sp: SemanticParse, ctx: VoiceContext, text = ''): VoiceLog {
  const ai = voiceLogFromSemanticRaw(sp, ctx);
  if (!text.trim()) return sanitizeVoiceLog(ai);
  // Ninguna comida dicha se pierde: lo que la IA salteó se recupera del parser offline (y pasa por el semáforo igual).
  const offline = parseDailyVoiceOrTextLog(text, ctx);
  return sanitizeVoiceLog({ ...ai, foods: recoverDroppedFoods(ai.foods, offline.foods, ai.liquids.map((l) => l.text)) });
}

function voiceLogFromSemanticRaw(sp: SemanticParse, ctx: VoiceContext): VoiceLog {
  const out: VoiceLog = { foods: [], liquids: [], meds: [], notes: [], mood: null, unnamedMeds: [], engine: 'ia' };
  const fallback = nearestPendingMeal(ctx);
  const hasSnack = ctx.meals.some((m) => m.id === 'colacion' || /colaci/i.test(m.label));
  for (const m of sp.meals) {
    if (!(m.quantity > 0)) continue;
    const kind = SLOT_KIND[m.slot] ?? null;
    const meal = kind && (kind !== 'colacion' || hasSnack) ? mealFor(kind, ctx.meals) : fallback;
    const qty = m.quantity === 1 ? '' : `${String(m.quantity).replace('.', ',')} `;
    // Base + todos sus componentes con "con": el semáforo evalúa cada uno contra la guía.
    const comps = m.components.map((c) => c.query);
    const text = `${qty}${m.baseFoodQuery}${comps.length ? ` con ${comps.join(', ')}` : ''}`.trim();
    out.foods.push({ ...meal, text });
  }
  for (const l of sp.liquids) {
    const bev = plain(l.name);
    const drink = DRINKS.find(([re]) => re.test(bev));
    const status: SafetyStatus = canEatPhrase(bev, ctx.plan)?.status === 'prohibido' ? 'prohibido' : 'permitido';
    out.liquids.push({ text: capitalize(l.name), ml: l.ml, kind: drink?.[1] ?? 'agua', status });
  }
  const active = ctx.meds.filter((m) => m.active && m.id != null);
  for (const md of sp.medications) {
    if (!md.taken) continue;
    const pick = matchMedication(md.spokenName, ctx.meds) ?? (active.length === 1 ? active[0] : null);
    if (pick) {
      if (!out.meds.some((x) => x.medicationId === pick.id)) out.meds.push({ medicationId: pick.id!, name: pick.name, time: medTime(pick, ctx, `${md.spokenName} ${md.timeContext ?? ''}`) });
    } else out.unnamedMeds!.push(md.timeContext ? `${md.spokenName} (${md.timeContext})` : md.spokenName); // se elige en la tarjeta o queda "Medicación tomada"
  }
  out.mood = sp.moodAndSymptoms ? moodFromSemantic(sp.moodAndSymptoms) : null;
  return out;
}

/** Elige la toma que corresponde de un remedio (para el selector "¿Cuál tomó?"). */
export function voiceMedFor(m: Medication, ctx: VoiceContext, said?: string): VoiceMed {
  return { medicationId: m.id!, name: m.name, time: medTime(m, ctx, said) };
}
