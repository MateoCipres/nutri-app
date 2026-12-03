import type { DayTotals } from './goalProgressMath';
import type { FoodItem, SavedRecipe, Supplement, WorkoutActivityId, WorkoutLog } from '../types/nutrition';
import { asSingleServing } from './progressMath';

// ---------------------------------------------------------------------------
// Actividades con su MET (Compendium of Physical Activities, Ainsworth et al. 2011)
// ---------------------------------------------------------------------------

export type ActivityKind = 'fuerza' | 'cardio' | 'deporte' | 'movilidad';

export interface WorkoutActivity {
  id: WorkoutActivityId;
  label: string;
  met: number;
  kind: ActivityKind;
}

export const WORKOUT_ACTIVITIES: WorkoutActivity[] = [
  { id: 'pesas_moderado', label: 'Pesas / máquinas (moderado)', met: 3.5, kind: 'fuerza' },
  { id: 'pesas_vigoroso', label: 'Pesas pesadas / powerlifting', met: 6.0, kind: 'fuerza' },
  { id: 'circuito', label: 'Circuito / funcional', met: 8.0, kind: 'fuerza' },
  { id: 'hiit', label: 'HIIT / calistenia vigorosa', met: 8.0, kind: 'cardio' },
  { id: 'correr', label: 'Correr (8 km/h)', met: 8.3, kind: 'cardio' },
  { id: 'cinta_caminar', label: 'Caminar en cinta (5,6 km/h)', met: 4.3, kind: 'cardio' },
  { id: 'bici_fija', label: 'Bici fija (general)', met: 7.0, kind: 'cardio' },
  { id: 'eliptico', label: 'Elíptico (moderado)', met: 5.0, kind: 'cardio' },
  { id: 'remo', label: 'Remo estático (moderado)', met: 7.0, kind: 'cardio' },
  { id: 'natacion', label: 'Natación crol (moderado)', met: 5.8, kind: 'cardio' },
  { id: 'futbol', label: 'Fútbol (recreativo)', met: 7.0, kind: 'deporte' },
  { id: 'basquet', label: 'Básquet (general)', met: 6.5, kind: 'deporte' },
  { id: 'tenis', label: 'Tenis (general)', met: 7.3, kind: 'deporte' },
  { id: 'yoga', label: 'Yoga (hatha)', met: 2.5, kind: 'movilidad' },
  { id: 'estiramiento', label: 'Estiramiento / movilidad', met: 2.3, kind: 'movilidad' },
];

export const activityById = (id: WorkoutActivityId): WorkoutActivity => WORKOUT_ACTIVITIES.find((a) => a.id === id) ?? WORKOUT_ACTIVITIES[0];

/** Gasto estimado por MET: 1 MET ≈ 1 kcal por kg por hora. */
export const metCalories = (met: number, weightKg: number, durationMin: number): number => Math.round(met * weightKg * (durationMin / 60));

// ---------------------------------------------------------------------------
// Frecuencia cardíaca: Tanaka y zonas ACSM
// ---------------------------------------------------------------------------

/** FC máxima estimada (Tanaka, Monahan y Seals, 2001): 208 − 0,7 × edad. */
export const tanakaHrMax = (age: number): number => Math.round(208 - 0.7 * age);

export type ZoneLevel = 0 | 1 | 2 | 3 | 4;

export const ZONE_LABELS: Record<ZoneLevel, string> = {
  0: 'Muy liviana',
  1: 'Liviana',
  2: 'Moderada',
  3: 'Vigorosa',
  4: 'Casi máxima',
};

/** Rangos de %FCmáx de ACSM (Guidelines for Exercise Testing and Prescription): <57, 57–63, 64–76, 77–95, ≥96. */
export const ZONE_RANGES: Record<ZoneLevel, string> = { 0: '< 57%', 1: '57–63%', 2: '64–76%', 3: '77–95%', 4: '≥ 96%' };

export function zoneFromHrPct(pct: number): ZoneLevel {
  if (pct >= 96) return 4;
  if (pct >= 77) return 3;
  if (pct >= 64) return 2;
  if (pct >= 57) return 1;
  return 0;
}

/** Esfuerzo percibido (Borg CR-10): 4–6 moderado y 7–8 vigoroso, como en las guías ACSM/CDC. */
export function zoneFromRpe(rpe: number): ZoneLevel {
  if (rpe >= 9) return 4;
  if (rpe >= 7) return 3;
  if (rpe >= 4) return 2;
  if (rpe >= 2) return 1;
  return 0;
}

export const RPE_LABELS: Record<number, string> = {
  1: 'Muy fácil',
  2: 'Fácil',
  3: 'Liviano',
  4: 'Algo exigente',
  5: 'Exigente',
  6: 'Bastante exigente',
  7: 'Muy exigente',
  8: 'Durísimo',
  9: 'Casi al límite',
  10: 'Máximo',
};

// ---------------------------------------------------------------------------
// Recuperación
// ---------------------------------------------------------------------------

export interface RestWindow {
  level: ZoneLevel;
  minHours: number;
  maxHours: number;
  label: string;
  reason: string;
}

const REST_BY_LEVEL: Record<ZoneLevel, { min: number; max: number; label: string }> = {
  0: { min: 12, max: 24, label: '12–24 h' },
  1: { min: 12, max: 24, label: '12–24 h' },
  2: { min: 24, max: 36, label: '24–36 h' },
  3: { min: 48, max: 48, label: '48 h' },
  4: { min: 48, max: 72, label: '48–72 h' },
};

/** Carga de la sesión (Foster et al., 2001): esfuerzo percibido × minutos. */
export const sessionLoad = (rpe: number, durationMin: number): number => Math.round(rpe * durationMin);

/**
 * Descanso sugerido. Parte de la zona ACSM y la sube si la carga de la sesión es alta.
 * En fuerza, ACSM pide al menos 48 h antes de volver a entrenar el mismo grupo muscular.
 */
export function recommendRest(p: { zone: ZoneLevel; load: number; kind: ActivityKind; rpe: number }): RestWindow {
  let level: ZoneLevel = p.zone;
  const bump = (to: ZoneLevel) => {
    if (to > level) level = to;
  };
  if (p.load >= 700) bump(4);
  else if (p.load >= 450) bump(3);
  else if (p.load >= 250) bump(2);

  let reason = `Zona ${ZONE_LABELS[p.zone].toLowerCase()} y carga de ${p.load} (esfuerzo × minutos).`;
  if (p.kind === 'fuerza') {
    bump(3);
    if (p.rpe >= 9 || p.load >= 700) bump(4);
    reason = `Entreno de fuerza: ACSM recomienda al menos 48 h antes de volver a trabajar los mismos músculos. Carga de la sesión: ${p.load}.`;
  }
  const r = REST_BY_LEVEL[level];
  return { level, minHours: r.min, maxHours: r.max, label: r.label, reason };
}

/** Agua extra: ~1,2 ml por kcal quemada (dentro del rango de 1–1,5 ml/kcal), redondeada a 50 ml. */
export const extraWaterMl = (kcal: number): number => Math.round((Math.max(0, kcal) * 1.2) / 50) * 50;

export interface PostWorkoutTargets {
  protein: { min: number; max: number };
  carbs: { min: number; max: number };
  /** g/kg de carbohidratos sugeridos según la exigencia de la sesión. */
  carbsPerKg: number;
  suggestedCarbs: number;
  suggestedProtein: number;
}

/** Proteína 0,3–0,4 g/kg y carbohidratos 0,5–1,2 g/kg después de entrenar (ISSN). */
export function postWorkoutTargets(weightKg: number, level: ZoneLevel): PostWorkoutTargets {
  const carbsPerKg = level <= 1 ? 0.5 : level === 2 ? 0.8 : level === 3 ? 1.0 : 1.2;
  return {
    protein: { min: Math.round(weightKg * 0.3), max: Math.round(weightKg * 0.4) },
    carbs: { min: Math.round(weightKg * 0.5), max: Math.round(weightKg * 1.2) },
    carbsPerKg,
    suggestedCarbs: Math.round(weightKg * carbsPerKg),
    suggestedProtein: Math.round(weightKg * 0.35),
  };
}

export interface WorkoutAnalysis {
  activity: WorkoutActivity;
  hrMax: number;
  avgPct: number | null;
  maxPct: number | null;
  zone: ZoneLevel;
  zoneSource: 'fc' | 'esfuerzo';
  load: number;
  metKcal: number;
  rest: RestWindow;
  waterMl: number;
  post: PostWorkoutTargets;
}

export function analyzeWorkout(w: Pick<WorkoutLog, 'activity' | 'durationMin' | 'caloriesBurned' | 'avgHr' | 'maxHr' | 'rpe'>, profile: { age: number; weightKg: number }): WorkoutAnalysis {
  const activity = activityById(w.activity);
  const hrMax = tanakaHrMax(profile.age);
  const avgPct = w.avgHr ? Math.round((w.avgHr / hrMax) * 100) : null;
  const maxPct = w.maxHr ? Math.round((w.maxHr / hrMax) * 100) : null;
  const zone = avgPct != null ? zoneFromHrPct(avgPct) : zoneFromRpe(w.rpe);
  const load = sessionLoad(w.rpe, w.durationMin);
  const rest = recommendRest({ zone, load, kind: activity.kind, rpe: w.rpe });
  return {
    activity,
    hrMax,
    avgPct,
    maxPct,
    zone,
    zoneSource: avgPct != null ? 'fc' : 'esfuerzo',
    load,
    metKcal: metCalories(activity.met, profile.weightKg, w.durationMin),
    rest,
    waterMl: extraWaterMl(w.caloriesBurned),
    post: postWorkoutTargets(profile.weightKg, rest.level),
  };
}

// ---------------------------------------------------------------------------
// Integración con el balance diario
// ---------------------------------------------------------------------------

/**
 * Suma lo quemado a los días que YA tienen comidas cargadas. Un día con entreno pero sin comidas
 * no se crea: así el entreno nunca cambia qué días cuentan como registrados.
 */
export function mergeWorkoutBurn(byDate: Map<string, DayTotals>, workouts: Pick<WorkoutLog, 'date' | 'caloriesBurned'>[]): Map<string, DayTotals> {
  const burned = new Map<string, number>();
  for (const w of workouts) burned.set(w.date, (burned.get(w.date) ?? 0) + Math.max(0, w.caloriesBurned));
  const out = new Map<string, DayTotals>();
  for (const [date, t] of byDate) out.set(date, { ...t, burned: (t.burned ?? 0) + (burned.get(date) ?? 0) });
  return out;
}

// ---------------------------------------------------------------------------
// Sugerencias de comida con la base del usuario
// ---------------------------------------------------------------------------

export interface FoodSuggestion {
  key: string;
  name: string;
  amountLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  kind: 'proteina' | 'carbohidrato' | 'receta' | 'suplemento';
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

function sizedFood(f: FoodItem, grams: number, kind: FoodSuggestion['kind']): FoodSuggestion {
  const k = grams / f.baseAmount;
  return {
    key: `f${f.id ?? f.name}`,
    name: f.name,
    amountLabel: `${grams} ${f.unitType}`,
    calories: Math.round(f.calories * k),
    protein: Math.round(f.protein * k),
    carbs: Math.round(f.carbs * k),
    kind,
  };
}

/** Alimentos ricos en proteína (≥35% de sus kcal). Cantidad para cubrir `proteinG`. */
export function proteinFoodSuggestions(foods: FoodItem[], proteinG: number, limit = 3): FoodSuggestion[] {
  return foods
    .filter((f) => f.calories > 0 && f.protein > 0 && f.baseAmount > 0 && (f.protein * 4) / f.calories >= 0.35)
    .map((f) => ({ f, grams: roundTo((proteinG * f.baseAmount) / f.protein, 10), density: (f.protein * 4) / f.calories }))
    .filter((x) => x.grams >= 20 && x.grams <= 400)
    .sort((a, b) => b.density - a.density)
    .slice(0, limit)
    .map((x) => sizedFood(x.f, x.grams, 'proteina'));
}

/** Endulzantes y azúcares puros: sólo como complemento, nunca como fuente principal. */
export const SWEETENER_RE = /\b(miel|az[uú]car|mermelada|dulce de leche|jarabe|syrup|glucosa|dextrosa|maltodextrina|edulcorante)\b/i;
/** Tope de porción para endulzantes (1 cucharada colmada). */
export const SWEETENER_MAX_G = 20;

/**
 * Carbohidratos para cubrir `carbsG`, priorizando comida real:
 * 1) recetas guardadas que ya aportan buena parte (licuados, platos), 2) alimentos con carbohidratos
 * complejos o fruta en cantidades razonables y 3) como mucho un endulzante, tope 20 g, como complemento.
 */
export function carbFoodSuggestions(foods: FoodItem[], carbsG: number, limit = 3, allRecipes: SavedRecipe[] = []): FoodSuggestion[] {
  const recipes = allRecipes.map(asSingleServing);
  const fromRecipes: FoodSuggestion[] = recipes
    .filter((r) => r.totalCarbs >= carbsG * 0.4 && r.totalCarbs <= carbsG * 1.6)
    .sort((a, b) => Math.abs(a.totalCarbs - carbsG) - Math.abs(b.totalCarbs - carbsG))
    .slice(0, 1)
    .map((r) => ({
      key: `r${r.id ?? r.name}`,
      name: r.name,
      amountLabel: '1 porción',
      calories: Math.round(r.totalCalories),
      protein: Math.round(r.totalProtein),
      carbs: Math.round(r.totalCarbs),
      kind: 'receta' as const,
    }));

  const candidates = foods.filter(
    (f) => f.calories > 0 && f.carbs > 0 && f.baseAmount > 0 && (f.carbs * 4) / f.calories >= 0.55 && (f.fat * 9) / f.calories <= 0.3,
  );
  const real = candidates
    .filter((f) => !SWEETENER_RE.test(f.name))
    .map((f) => ({ f, grams: roundTo((carbsG * f.baseAmount) / f.carbs, 10) }))
    .filter((x) => x.grams >= 20 && x.grams <= 500)
    // Primero las cantidades que se comen de una vez (40–350 g), después el resto.
    .sort((a, b) => Number(b.grams >= 40 && b.grams <= 350) - Number(a.grams >= 40 && a.grams <= 350) || a.grams - b.grams)
    .map((x) => sizedFood(x.f, x.grams, 'carbohidrato'));

  const sweetener = candidates.find((f) => SWEETENER_RE.test(f.name));
  const extra: FoodSuggestion[] = [];
  if (sweetener) {
    const grams = Math.min(SWEETENER_MAX_G, roundTo((carbsG * sweetener.baseAmount) / sweetener.carbs, 5));
    if (grams >= 5) extra.push({ ...sizedFood(sweetener, grams, 'carbohidrato'), amountLabel: `${grams} ${sweetener.unitType} (complemento)` });
  }

  const main = [...fromRecipes, ...real].slice(0, Math.max(1, limit - (extra.length && limit > 1 ? 1 : 0)));
  return [...main, ...extra].slice(0, limit);
}

/** Recetas guardadas y suplementos con macros que se acercan a la meta post-entreno. */
export function recipeAndSupplementSuggestions(allRecipes: SavedRecipe[], supplements: Supplement[], proteinG: number, carbsG: number, limit = 3): FoodSuggestion[] {
  const recipes = allRecipes.map(asSingleServing);
  const fromRecipes = recipes
    .filter((r) => r.totalProtein >= proteinG * 0.6)
    .map((r) => ({
      r,
      score: Math.abs(r.totalProtein - proteinG) / proteinG + (carbsG > 0 ? Math.abs(r.totalCarbs - carbsG) / carbsG : 0),
    }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 2)
    .map(
      ({ r }): FoodSuggestion => ({
        key: `r${r.id ?? r.name}`,
        name: r.name,
        amountLabel: '1 porción',
        calories: Math.round(r.totalCalories),
        protein: Math.round(r.totalProtein),
        carbs: Math.round(r.totalCarbs),
        kind: 'receta',
      }),
    );
  const fromSupps = supplements
    .filter((s) => s.active && s.macrosPerServing && s.macrosPerServing.protein >= 15)
    .map(
      (s): FoodSuggestion => ({
        key: `s${s.id ?? s.name}`,
        name: s.name,
        amountLabel: s.servingLabel || `${s.defaultAmount} ${s.unit}`,
        calories: Math.round(s.macrosPerServing!.calories),
        protein: Math.round(s.macrosPerServing!.protein),
        carbs: Math.round(s.macrosPerServing!.carbs),
        kind: 'suplemento',
      }),
    );
  return [...fromSupps.slice(0, 1), ...fromRecipes].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Guía pre-entreno
// ---------------------------------------------------------------------------

export type PreWindow = 'corto' | 'largo';

export interface PreWorkoutGuide {
  title: string;
  carbs: { min: number; max: number };
  protein: { min: number; max: number } | null;
  tips: string[];
}

/** Pre-entreno según el tiempo disponible: 30–60 min (snack) o 2–3 h (comida completa). */
export function preWorkoutGuide(weightKg: number, window: PreWindow): PreWorkoutGuide {
  if (window === 'largo') {
    return {
      title: 'Comida completa (2–3 h antes)',
      carbs: { min: Math.round(weightKg * 1), max: Math.round(weightKg * 2) },
      protein: { min: Math.round(weightKg * 0.25), max: Math.round(weightKg * 0.4) },
      tips: [
        'Carbohidratos complejos (arroz, fideos, papa, avena) más una proteína magra.',
        'Grasa y fibra moderadas: se digieren lento.',
        'Tomá 400–600 ml de agua en las 2–3 h previas.',
      ],
    };
  }
  return {
    title: 'Snack rápido (30–60 min antes)',
    carbs: { min: Math.round(weightKg * 0.3), max: Math.round(weightKg * 0.5) },
    protein: null,
    tips: [
      'Carbohidratos simples y fáciles de digerir: banana, tostadas con miel, galletas de arroz.',
      'Evitá grasa, fibra y porciones grandes de proteína: pueden caer pesados.',
      'Unos sorbos de agua (150–250 ml).',
    ],
  };
}

// ---------------------------------------------------------------------------
// Planificador de horarios
// ---------------------------------------------------------------------------

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const fromMinutes = (min: number): string => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export type MealSlotId = 'desayuno' | 'almuerzo' | 'merienda' | 'cena';

const MEAL_SLOTS: { id: MealSlotId; label: string; heavy: boolean }[] = [
  { id: 'desayuno', label: 'Desayuno', heavy: false },
  { id: 'almuerzo', label: 'Almuerzo', heavy: true },
  { id: 'merienda', label: 'Merienda', heavy: false },
  { id: 'cena', label: 'Cena', heavy: true },
];

export interface ScheduleItem {
  kind: 'meal' | 'gym';
  id: MealSlotId | 'gym';
  label: string;
  start: number;
  end?: number;
  heavy?: boolean;
  tag?: 'pre' | 'post';
}

export interface ScheduleCheck {
  ok: boolean;
  text: string;
}

export interface DaySchedule {
  items: ScheduleItem[];
  checks: ScheduleCheck[];
  tips: string[];
  feasible: boolean;
}

const HEAVY_GAP = 120;
const LIGHT_GAP = 30;

function evaluate(times: number[], gymStart: number, gymEnd: number, breakfastWanted: number) {
  let penalty = (Math.abs(times[0] - breakfastWanted) / 30) * 1;
  for (let i = 1; i < times.length; i++) penalty += (Math.abs(times[i] - times[i - 1] - 210) / 30) * 0.5;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t >= gymEnd) continue;
    const minGap = MEAL_SLOTS[i].heavy ? HEAVY_GAP : LIGHT_GAP;
    if (t > gymStart - minGap) return null; // comida demasiado cerca del gimnasio o durante el entreno
  }
  const after = times.find((t) => t >= gymEnd);
  if (after == null) penalty += 3;
  else if (after - gymEnd > 120) penalty += ((after - gymEnd - 120) / 30) * 2;
  const before = [...times].reverse().find((t) => t < gymStart);
  if (before != null && gymStart - before > 270) penalty += 1;
  return penalty;
}

/**
 * Arma el día con 4 comidas separadas 3–4 h y el gimnasio en el medio:
 * comida pesada al menos 2 h antes de entrenar, liviana al menos 30 min antes, y comida post dentro de las 2 h.
 */
export function planDaySchedule(p: { breakfast: string; gymStart: string; gymDurationMin: number }): DaySchedule {
  const wanted = toMinutes(p.breakfast);
  const gymStart = toMinutes(p.gymStart);
  const gymEnd = gymStart + Math.max(15, p.gymDurationMin);
  const gaps = [180, 210, 240];

  let best: { times: number[]; penalty: number } | null = null;
  for (const shift of [-60, -30, 0, 30, 60]) {
    for (const g1 of gaps)
      for (const g2 of gaps)
        for (const g3 of gaps) {
          const b = wanted + shift;
          const times = [b, b + g1, b + g1 + g2, b + g1 + g2 + g3];
          if (times[3] > 23 * 60 + 30) continue;
          const penalty = evaluate(times, gymStart, gymEnd, wanted);
          if (penalty != null && (!best || penalty < best.penalty)) best = { times, penalty };
        }
  }

  const feasible = best != null;
  const times = best?.times ?? [wanted, wanted + 210, wanted + 420, wanted + 630];
  const items: ScheduleItem[] = MEAL_SLOTS.map((s, i) => ({ kind: 'meal', id: s.id, label: s.label, start: times[i], heavy: s.heavy }));
  const preIdx = times.map((t, i) => ({ t, i })).filter((x) => x.t < gymStart).pop()?.i;
  const postIdx = times.findIndex((t) => t >= gymEnd);
  if (preIdx != null) items[preIdx].tag = 'pre';
  if (postIdx >= 0) items[postIdx].tag = 'post';
  items.push({ kind: 'gym', id: 'gym', label: 'Gimnasio', start: gymStart, end: gymEnd });
  items.sort((a, b) => a.start - b.start || (a.kind === 'gym' ? 1 : -1));

  const gapList = times.slice(1).map((t, i) => t - times[i]);
  const checks: ScheduleCheck[] = [
    { ok: gapList.every((g) => g >= 180 && g <= 240), text: 'Entre comidas pasan 3–4 h' },
  ];
  const tips: string[] = [];
  if (preIdx != null) {
    const pre = items.find((x) => x.tag === 'pre')!;
    const gap = gymStart - pre.start;
    const need = pre.heavy ? HEAVY_GAP : LIGHT_GAP;
    checks.push({
      ok: gap >= need,
      text: pre.heavy
        ? `${pre.label} (comida pesada) ${formatGap(gap)} antes de entrenar: mínimo 2 h`
        : `${pre.label} (liviana) ${formatGap(gap)} antes de entrenar: mínimo 30 min`,
    });
    if (gap > 270) tips.push(`Entre ${pre.label.toLowerCase()} y el gimnasio pasan ${formatGap(gap)}: sumá un snack de carbohidratos 30–60 min antes.`);
  } else {
    tips.push('Entrenás antes del desayuno: si te cuesta rendir en ayunas, comé algo liviano 30–60 min antes.');
  }
  if (postIdx >= 0) {
    const post = items.find((x) => x.tag === 'post')!;
    const delay = post.start - gymEnd;
    checks.push({ ok: delay <= 120, text: `${post.label} ${delay === 0 ? 'apenas terminás' : `${formatGap(delay)} después`}: ideal dentro de las 2 h` });
  } else {
    checks.push({ ok: false, text: 'No queda una comida después de entrenar' });
    tips.push('Después del gimnasio sumá un snack con proteína y carbohidratos (por ejemplo, yogur con fruta o un batido).');
  }
  if (!feasible) tips.unshift('Con ese horario de gimnasio no entran 4 comidas separadas 3–4 h. Probá mover el desayuno o el entreno.');
  return { items, checks, tips, feasible };
}

export function formatGap(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatDuration(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = Math.round(totalMin % 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
