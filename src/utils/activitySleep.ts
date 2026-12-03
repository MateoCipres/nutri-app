import type { ActivityLevel, WorkoutActivityId } from '../types/nutrition';

/**
 * Pasos (NEAT) y sueño: parseo de la pantalla del reloj y gasto por pasos.
 * NEAT ≈ 0,045 kcal por paso para 70 kg, proporcional al peso (ACSM / Compendium: caminar ~3,5 MET a ~100 pasos/min).
 */

export const DEFAULT_STEPS_GOAL = 8000;
export const DEFAULT_SLEEP_GOAL_H = 7.5;
export const KCAL_PER_STEP_70KG = 0.045;

/** Pasos que el reloj cuenta durante entrenos ya cargados (se descuentan para no sumar dos veces). */
const STEPS_PER_MIN: Partial<Record<WorkoutActivityId, number>> = {
  correr: 160,
  cinta_caminar: 110,
  hiit: 60,
  futbol: 90,
  basquet: 90,
  tenis: 70,
};

/** Pasos que ya están contemplados en el nivel de actividad del perfil (no se suman al gasto). */
export const BASELINE_STEPS: Record<ActivityLevel, number> = { 1.2: 3000, 1.375: 5000, 1.55: 7500, 1.725: 10000 };

export const neatKcal = (steps: number, weightKg: number): number => Math.round(Math.max(0, steps) * KCAL_PER_STEP_70KG * (weightKg / 70));

export interface NeatResult {
  /** kcal de todos los pasos que no vienen de entrenos cargados. */
  kcal: number;
  /** Pasos descontados por entrenos ya registrados. */
  workoutSteps: number;
  netSteps: number;
  /** kcal por encima de lo que ya cuenta tu nivel de actividad (lo único que se suma al balance). */
  extraKcal: number;
}

export function neatForDay(steps: number, weightKg: number, workouts: { activity: WorkoutActivityId; durationMin: number }[], level: ActivityLevel): NeatResult {
  const workoutSteps = Math.min(
    Math.max(0, steps),
    Math.round(workouts.reduce((a, w) => a + (STEPS_PER_MIN[w.activity] ?? 0) * w.durationMin, 0)),
  );
  const netSteps = Math.max(0, steps - workoutSteps);
  return {
    kcal: neatKcal(netSteps, weightKg),
    workoutSteps,
    netSteps,
    extraKcal: neatKcal(Math.max(0, netSteps - BASELINE_STEPS[level]), weightKg),
  };
}

/** "8.450", "8,450", "8450 pasos", 8450 → 8450. */
export function parseSteps(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v < 200000 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  const k = /^(\d+(?:[.,]\d+)?)\s*k\b/.exec(s);
  if (k) return Math.round(parseFloat(k[1].replace(',', '.')) * 1000);
  const digits = s.replace(/[.,\s](?=\d{3}\b)/g, '').match(/\d+/);
  if (!digits) return null;
  const n = parseInt(digits[0], 10);
  return n < 200000 ? n : null;
}

/** "6 h 45 m", "6h45", "6:45", "6.75", "6,75", 6.75 → 6.75 (horas, 2 decimales). */
export function parseSleepHours(v: unknown): number | null {
  const ok = (h: number) => (Number.isFinite(h) && h >= 0 && h <= 20 ? Math.round(h * 100) / 100 : null);
  if (typeof v === 'number') return ok(v);
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  const hm = /(\d{1,2})\s*(?:h|hs|hr|hrs|horas?|:)\s*(\d{1,2})?\s*(?:m|min|minutos?)?/.exec(s);
  if (hm && /[h:]/.test(s)) return ok(parseInt(hm[1], 10) + (hm[2] ? parseInt(hm[2], 10) / 60 : 0));
  const onlyMin = /^(\d{2,3})\s*(?:m|min|minutos?)$/.exec(s);
  if (onlyMin) return ok(parseInt(onlyMin[1], 10) / 60);
  const dec = /^(\d{1,2}(?:[.,]\d+)?)$/.exec(s);
  return dec ? ok(parseFloat(dec[1].replace(',', '.'))) : null;
}

/** 6.75 → "6 h 45 min". */
export function formatSleep(hours: number): string {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const WATCH_PROMPT = `Mirá la captura o foto de la pantalla de un reloj inteligente o de su app (Samsung Health, Garmin, Huawei, Xiaomi, Apple, Fitbit, Amazfit).
Devolvé SOLO un JSON: {"steps": number|null, "sleepHours": number|null, "kcalBurned": number|null}
- steps: pasos del día, entero sin separadores (8.450 → 8450). null si no figura.
- sleepHours: horas dormidas en decimal ("6 h 45 m" → 6.75, "7:30" → 7.5). null si no figura.
- kcalBurned: calorías activas o totales si figuran; null si no.
No inventes datos que no se vean.`;

export interface WatchReading {
  steps: number | null;
  sleepHours: number | null;
  kcalBurned: number | null;
}

/** Normaliza la respuesta del escáner del reloj (acepta números o textos tipo "6 h 45 m"). */
export function watchFromAi(raw: unknown): WatchReading {
  const r = (raw ?? {}) as Record<string, unknown>;
  const kcal = parseSteps(r.kcalBurned);
  return { steps: parseSteps(r.steps), sleepHours: parseSleepHours(r.sleepHours), kcalBurned: kcal != null && kcal < 10000 ? kcal : null };
}

export interface WeeklyActivityAverages {
  stepsAvg: number | null;
  stepsDays: number;
  sleepAvg: number | null;
  sleepDays: number;
}

/** Promedios de los días con registro (los días vacíos no bajan el promedio). */
export function weeklyAverages(steps: { steps: number }[], sleep: { hours: number }[]): WeeklyActivityAverages {
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const s = avg(steps.map((x) => x.steps));
  const h = avg(sleep.map((x) => x.hours));
  return { stepsAvg: s == null ? null : Math.round(s), stepsDays: steps.length, sleepAvg: h == null ? null : Math.round(h * 100) / 100, sleepDays: sleep.length };
}
