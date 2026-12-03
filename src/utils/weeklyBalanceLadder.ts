import type { GoalType } from '../types/nutrition';
import { shiftDateKey } from './helpers';

/**
 * Sistema Escalera: compensa de forma gradual, dentro de la semana en curso (lunes a domingo),
 * lo que quedó pendiente en días anteriores.
 * - Superávit: si comiste menos kcal o proteína que la meta, se reparte lo que falta entre los días que quedan.
 * - Déficit: si te pasaste, se recorta de a poco en los días que quedan (nunca por debajo de la TMB).
 * Topes fisiológicos para un volumen limpio, sin atracones ni recortes bruscos.
 * La fibra no se arrastra: compensarla de golpe sólo trae molestias digestivas.
 */

export const LADDER_MAX_SURPLUS_KCAL = 300;
export const LADDER_MAX_DEFICIT_KCAL = 200;
export const LADDER_MAX_PROTEIN_G = 30;
/** Por debajo de esto no vale la pena ajustar (es ruido de registro). */
export const LADDER_MIN_KCAL = 50;
export const LADDER_MIN_PROTEIN_G = 5;

export interface LadderDayIntake {
  calories: number;
  protein: number;
}

export interface LadderInput {
  today: string;
  goalType: GoalType;
  /** Meta base del día (sin Escalera). */
  targetCalories: number;
  targetProtein: number;
  tmb: number;
  /** Comidas por día (sólo días con registros: un día sin cargar no se compensa porque no se sabe qué comiste). */
  intakeByDate: Map<string, LadderDayIntake>;
  /** Extra de meta de días puntuales (ej. ciclado calórico por entreno). */
  extraTargetByDate?: Map<string, number>;
  /** Días con el ajuste pausado (no reciben compensación). */
  pausedDates?: ReadonlySet<string>;
  /** Fecha desde la que rige el objetivo (no se compensa nada anterior). */
  goalStartDate?: string;
}

export interface LadderDay {
  date: string;
  /** 0 = lunes … 6 = domingo. */
  index: number;
  phase: 'pasado' | 'hoy' | 'futuro';
  baseTarget: number;
  adjustedTarget: number;
  baseProtein: number;
  adjustedProtein: number;
  eaten?: LadderDayIntake;
  /** Diferencia del día pasado respecto de la meta (+ = comiste de más). */
  deltaKcal?: number;
  deltaProtein?: number;
  paused: boolean;
}

export interface LadderResult {
  mode: 'superavit' | 'deficit' | 'off';
  /** Ajuste de hoy (kcal y g de proteína; las kcal pueden ser negativas en déficit). */
  kcalToday: number;
  proteinToday: number;
  /** Pendiente neto de la semana antes de repartir. */
  pendingKcal: number;
  pendingProtein: number;
  /** Lo que no entra por los topes (no se fuerza). */
  uncoveredKcal: number;
  /** Días que todavía pueden recibir compensación (hoy incluido si no está pausado). */
  remainingDays: number;
  /** El día que más aportó al pendiente (para el mensaje). */
  mainSource: { date: string; deltaKcal: number } | null;
  pausedToday: boolean;
  days: LadderDay[];
}

/** Lunes de la semana de `date`. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay(); // 0 = domingo
  return shiftDateKey(date, -((dow + 6) % 7));
}

const round10 = (n: number) => Math.round(n / 10) * 10;

export function weeklyLadder(i: LadderInput): LadderResult {
  const monday = weekStart(i.today);
  const paused = i.pausedDates ?? new Set<string>();
  const mode: LadderResult['mode'] = i.goalType === 'superavit' ? 'superavit' : i.goalType === 'deficit' ? 'deficit' : 'off';
  const dates = Array.from({ length: 7 }, (_, k) => shiftDateKey(monday, k));
  const baseOf = (date: string) => i.targetCalories + (i.extraTargetByDate?.get(date) ?? 0);

  let netKcal = 0; // + = comiste de más en la semana
  let netProtein = 0;
  let mainSource: LadderResult['mainSource'] = null;
  const days: LadderDay[] = dates.map((date, index) => {
    const phase: LadderDay['phase'] = date < i.today ? 'pasado' : date === i.today ? 'hoy' : 'futuro';
    const eaten = i.intakeByDate.get(date);
    const day: LadderDay = {
      date,
      index,
      phase,
      baseTarget: baseOf(date),
      adjustedTarget: baseOf(date),
      baseProtein: i.targetProtein,
      adjustedProtein: i.targetProtein,
      paused: paused.has(date),
      ...(eaten ? { eaten } : {}),
    };
    const counts = phase === 'pasado' && eaten && (!i.goalStartDate || date >= i.goalStartDate);
    if (counts) {
      day.deltaKcal = Math.round(eaten.calories - day.baseTarget);
      day.deltaProtein = Math.round(eaten.protein - i.targetProtein);
      netKcal += day.deltaKcal;
      netProtein += day.deltaProtein;
      const contributes = mode === 'superavit' ? day.deltaKcal < 0 : day.deltaKcal > 0;
      if (contributes && (!mainSource || Math.abs(day.deltaKcal) >= Math.abs(mainSource.deltaKcal))) mainSource = { date, deltaKcal: day.deltaKcal };
    }
    return day;
  });

  const open = days.filter((d) => d.phase !== 'pasado' && !d.paused);
  const pausedToday = paused.has(i.today);
  const empty: LadderResult = {
    mode,
    kcalToday: 0,
    proteinToday: 0,
    pendingKcal: 0,
    pendingProtein: 0,
    uncoveredKcal: 0,
    remainingDays: open.length,
    mainSource: null,
    pausedToday,
    days,
  };
  if (mode === 'off' || !open.length) return empty;

  // Superávit: lo que faltó (kcal y proteína). Déficit: lo que sobró (sólo kcal; la proteína no se recorta).
  const pendingKcal = mode === 'superavit' ? Math.max(0, -netKcal) : Math.max(0, netKcal);
  const pendingProtein = mode === 'superavit' ? Math.max(0, -netProtein) : 0;
  if (pendingKcal < LADDER_MIN_KCAL && pendingProtein < LADDER_MIN_PROTEIN_G) return { ...empty, pendingKcal, pendingProtein };

  const capKcal = mode === 'superavit' ? LADDER_MAX_SURPLUS_KCAL : LADDER_MAX_DEFICIT_KCAL;
  let perDayKcal = pendingKcal >= LADDER_MIN_KCAL ? Math.min(capKcal, round10(pendingKcal / open.length)) : 0;
  const perDayProtein = pendingProtein >= LADDER_MIN_PROTEIN_G ? Math.min(LADDER_MAX_PROTEIN_G, Math.round(pendingProtein / open.length)) : 0;
  if (mode === 'deficit') {
    // Nunca por debajo de la tasa metabólica basal.
    perDayKcal = Math.min(perDayKcal, Math.max(0, i.targetCalories - i.tmb));
  }
  const sign = mode === 'superavit' ? 1 : -1;
  for (const d of open) {
    d.adjustedTarget = d.baseTarget + sign * perDayKcal;
    d.adjustedProtein = d.baseProtein + perDayProtein;
  }
  const today = days.find((d) => d.date === i.today)!;
  return {
    mode,
    kcalToday: today.adjustedTarget - today.baseTarget,
    proteinToday: today.adjustedProtein - today.baseProtein,
    pendingKcal,
    pendingProtein,
    uncoveredKcal: Math.max(0, pendingKcal - perDayKcal * open.length),
    remainingDays: open.length,
    mainSource,
    pausedToday,
    days,
  };
}

/** Aplica el ajuste de hoy a las metas: la proteína extra va a proteína y el resto de las kcal a carbohidratos. */
export function applyLadder<T extends { targetCalories: number; targetProtein: number; targetCarbs: number }>(goals: T, kcal: number, protein: number): T {
  if (!kcal && !protein) return goals;
  const carbs = Math.max(50, goals.targetCarbs + Math.round((kcal - protein * 4) / 4));
  return { ...goals, targetCalories: goals.targetCalories + kcal, targetProtein: goals.targetProtein + protein, targetCarbs: carbs };
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const weekdayName = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(y, m - 1, d).getDay()];
};

/** Texto de la píldora de Hoy. */
export function ladderMessage(r: LadderResult): string | null {
  if (r.mode === 'off' || r.pausedToday || (!r.kcalToday && !r.proteinToday)) return null;
  const parts: string[] = [];
  if (r.kcalToday) parts.push(`${r.kcalToday > 0 ? '+' : '−'}${Math.abs(r.kcalToday)} kcal`);
  if (r.proteinToday) parts.push(`+${r.proteinToday} g prot.`);
  const from = r.mainSource ? ` para compensar el ${weekdayName(r.mainSource.date)}` : '';
  const why = r.mode === 'superavit' ? ' y sostener tu superávit semanal' : ' y sostener tu déficit semanal';
  return `Sistema Escalera: ${parts.join(' y ')} hoy${from}${why}`;
}
