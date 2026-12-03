import { KCAL_PER_KG } from '../services/nutritionMath';
import { daysBetween } from '../services/goalProgressMath';
import { shiftDateKey } from './helpers';

/** Suavizado diario recomendado: 0,1 filtra agua/glucógeno sin atrasarse demasiado. */
export const TREND_ALPHA = 0.1;

export interface TrendPoint {
  date: string;
  weightKg: number;
  trendKg: number;
}

/**
 * Peso de tendencia (media móvil exponencial). Tolera días sin pesaje:
 * con un hueco de N días el peso nuevo pesa 1 − (1 − α)^N, como si se hubiera repetido el suavizado cada día.
 */
export function trendWeights(logs: { date: string; weightKg: number }[], alpha = TREND_ALPHA): TrendPoint[] {
  const sorted = [...logs].filter((l) => l.weightKg > 0).sort((a, b) => a.date.localeCompare(b.date));
  const out: TrendPoint[] = [];
  for (const l of sorted) {
    const prev = out.at(-1);
    if (!prev) {
      out.push({ date: l.date, weightKg: l.weightKg, trendKg: l.weightKg });
      continue;
    }
    const gap = Math.max(1, daysBetween(prev.date, l.date));
    const a = 1 - (1 - alpha) ** gap;
    out.push({ date: l.date, weightKg: l.weightKg, trendKg: Math.round((prev.trendKg + a * (l.weightKg - prev.trendKg)) * 100) / 100 });
  }
  return out;
}

export interface CheckInInput {
  today: string;
  /** Calorías por día (sólo días con comidas cargadas). */
  intakeByDay: { date: string; calories: number }[];
  weights: { date: string; weightKg: number }[];
  currentTarget: number;
  /** Mantenimiento por fórmula (Mifflin × actividad). */
  formulaTdee: number;
  /** Tasa metabólica basal: la meta nunca baja de acá. */
  tmb: number;
  lastCheckInDate?: string | null;
}

export type CheckInResult =
  | { available: false; reason: 'pocos-dias' | 'pocos-pesajes' | 'ya-hecho'; daysLogged: number; weighIns: number }
  | {
      available: true;
      daysLogged: number;
      weighIns: number;
      avgIntake: number;
      trendStartKg: number;
      trendEndKg: number;
      kgPerWeek: number;
      /** Gasto real estimado: ingesta promedio − cambio de tendencia × 7.700 kcal/kg. */
      estimatedTdee: number;
      /** Déficit/superávit que planea la meta actual respecto del mantenimiento por fórmula. */
      plannedDelta: number;
      status: 'en-ritmo' | 'ajustar';
      adjustment: number;
      suggestedTarget: number;
      flooredAtTmb: boolean;
    };

export const CHECKIN_WINDOW_DAYS = 14;
export const CHECKIN_MIN_DAYS = 7;
export const CHECKIN_MIN_WEIGH_INS = 2;
/** Desvío mínimo (kcal/día) para proponer un cambio, y tope de cada ajuste semanal. */
export const CHECKIN_MIN_ADJ = 100;
export const CHECKIN_MAX_ADJ = 200;

/**
 * Check-in semanal adaptativo (estilo MacroFactor): compara lo que comiste con lo que se movió tu peso de tendencia
 * en las últimas 2 semanas para estimar tu gasto real y, si hace falta, corrige la meta de a poco.
 */
export function weeklyCheckIn(i: CheckInInput): CheckInResult {
  const from = shiftDateKey(i.today, -(CHECKIN_WINDOW_DAYS - 1));
  const inWindow = (d: string) => d >= from && d <= i.today;
  const days = i.intakeByDay.filter((d) => inWindow(d.date) && d.calories > 0);
  const trend = trendWeights(i.weights);
  const windowTrend = trend.filter((t) => inWindow(t.date));
  const base = { daysLogged: days.length, weighIns: windowTrend.length };
  if (i.lastCheckInDate && daysBetween(i.lastCheckInDate, i.today) < 7) return { available: false, reason: 'ya-hecho', ...base };
  if (days.length < CHECKIN_MIN_DAYS) return { available: false, reason: 'pocos-dias', ...base };
  if (windowTrend.length < CHECKIN_MIN_WEIGH_INS) return { available: false, reason: 'pocos-pesajes', ...base };

  const first = windowTrend[0];
  const last = windowTrend.at(-1)!;
  const span = Math.max(1, daysBetween(first.date, last.date));
  const kgPerDay = (last.trendKg - first.trendKg) / span;
  const avgIntake = Math.round(days.reduce((a, d) => a + d.calories, 0) / days.length);
  const estimatedTdee = Math.round(avgIntake - kgPerDay * KCAL_PER_KG);
  const plannedDelta = i.currentTarget - i.formulaTdee;
  const ideal = estimatedTdee + plannedDelta;
  const diff = ideal - i.currentTarget;

  let adjustment = 0;
  if (Math.abs(diff) >= CHECKIN_MIN_ADJ) adjustment = Math.sign(diff) * Math.min(CHECKIN_MAX_ADJ, Math.round(Math.abs(diff) / 10) * 10);
  let suggestedTarget = i.currentTarget + adjustment;
  let flooredAtTmb = false;
  const floor = Math.round(i.tmb);
  if (suggestedTarget < floor) {
    suggestedTarget = Math.max(floor, Math.min(i.currentTarget, floor));
    adjustment = suggestedTarget - i.currentTarget;
    flooredAtTmb = true;
  }
  return {
    available: true,
    ...base,
    avgIntake,
    trendStartKg: first.trendKg,
    trendEndKg: last.trendKg,
    kgPerWeek: Math.round(kgPerDay * 7 * 100) / 100,
    estimatedTdee,
    plannedDelta,
    status: adjustment === 0 ? 'en-ritmo' : 'ajustar',
    adjustment,
    suggestedTarget,
    flooredAtTmb,
  };
}
