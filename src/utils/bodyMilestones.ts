import { KCAL_PER_KG } from '../services/nutritionMath';
import { WORKOUT_ACTIVITIES } from '../services/workoutMath';
import type { WorkoutActivityId } from '../types/nutrition';
import { shiftDateKey } from './helpers';

/**
 * Hitos fisiológicos dinámicos (4) hacia el peso objetivo.
 * - Umbrales personalizados por peso, IMC, edad y sexo (cuánto cambio hace falta para que se vea).
 * - Avanzan sólo con el balance energético real acumulado (comido − quemado − mantenimiento), nunca por días de calendario:
 *   un día sin registrar suma 0 y corre las fechas; compensar (Sistema Escalera, combos fuera de casa) las acerca.
 * - En superávit, el volumen de fuerza registrado en Entrenos condiciona los hitos musculares: con poco entrenamiento
 *   el superávit se va más a grasa, así que esos hitos avanzan más lento y se explica por qué.
 * Referencias de criterio: ACSM (2–3 sesiones de fuerza/semana por grupo) e ISSN (ganancia magra gradual, 1,6–2,2 g/kg de proteína).
 */

export const STRENGTH_MIN_PER_WEEK = 150;
const RATE_WINDOW_DAYS = 14;

export interface MilestoneInput {
  today: string;
  goalStartDate: string;
  startWeightKg: number;
  targetWeightKg: number;
  heightCm: number;
  age: number;
  sex: 'M' | 'F';
  tdee: number;
  /** Balance del plan (meta − mantenimiento), para proyectar mientras no hay registros. */
  plannedDelta: number;
  totalsByDate: Map<string, { calories: number; burned?: number }>;
  workouts: { date: string; durationMin: number; activity: WorkoutActivityId }[];
}

export interface Milestone {
  n: 1 | 2 | 3 | 4;
  /** Marca para el calendario: 1, 2, 3 o 🏁. */
  badge: string;
  title: string;
  /** Cambio de peso (kg) que representa el hito. */
  thresholdKg: number;
  pct: number;
  reached: boolean;
  reachedDate?: string;
  projectedDate: string | null;
  daysAway: number | null;
  expect: string;
  tip: string;
  /** Motivo si el hito avanza más lento por poco entrenamiento. */
  slowedReason?: string;
}

export interface MilestonesResult {
  direction: 'gain' | 'lose';
  milestones: Milestone[];
  /** kg equivalentes del balance acumulado en el sentido del objetivo. */
  accumulatedKg: number;
  /** Balance diario efectivo usado para proyectar (kcal/día, en el sentido del objetivo). */
  ratePerDay: number;
  rateSource: 'real' | 'plan';
  strengthMinPerWeek: number;
  /** 0,4–1: cuánto del superávit se considera útil para los hitos musculares. */
  trainingFactor: number;
}

const COPY = {
  lose: [
    {
      title: 'Primeros signos visibles',
      expect: 'Menos hinchazón: rostro y abdomen más desinflamados y la ropa ajusta un poco menos (sale agua y glucógeno).',
      tip: 'Tomá 2–3 L de agua por día y bajá el sodio de los ultraprocesados para notarlo antes.',
    },
    {
      title: 'Cambios en rostro, brazos y piernas',
      expect: 'Mandíbula y cuello más definidos; brazos y muslos más finos al tacto y en las fotos.',
      tip: 'Llegá a tu proteína todos los días y mantené la fuerza: así lo que baja es grasa y no músculo.',
    },
    {
      title: 'Cambio estructural evidente',
      expect: 'Bajás un talle: cambia la cintura y el contorno general, y los demás lo notan.',
      tip: 'Medí la cintura y sacate fotos con la misma luz cada 2 semanas: el espejo engaña, las medidas no.',
    },
    {
      title: 'Meta corporal objetivo',
      expect: 'Llegás al 100 % de tu peso objetivo.',
      tip: 'Al llegar, subí de a 100–150 kcal por semana hasta mantenimiento para sostener el resultado.',
    },
  ],
  gain: [
    {
      title: 'Primeros signos visibles',
      expect: 'Músculos más llenos y firmes por el glucógeno; más tono y mejor "pump" al entrenar.',
      tip: 'Entrená cada grupo muscular 2 veces por semana y llegá a tu proteína todos los días.',
    },
    {
      title: 'Cambios en rostro, brazos y piernas',
      expect: 'Brazos, hombros y piernas más marcados; el rostro puede verse un poco más lleno.',
      tip: 'Sobrecarga progresiva: sumá peso o repeticiones cada semana en los ejercicios básicos.',
    },
    {
      title: 'Cambio estructural evidente',
      expect: 'Remeras más justas en hombros y pecho, pantalones en los muslos: cambia el contorno general.',
      tip: 'Controlá la cintura: si sube más de 1 cm por cada kg ganado, bajá el superávit 100 kcal.',
    },
    {
      title: 'Meta corporal objetivo',
      expect: 'Llegás al 100 % de tu peso objetivo.',
      tip: 'Al llegar, pasá a mantenimiento unas semanas para consolidar lo ganado antes de otro ciclo.',
    },
  ],
} as const;

/** Cambio (kg) para cada uno de los 3 primeros hitos, según biología. El 4.º es el objetivo completo. */
export function milestoneThresholds(i: Pick<MilestoneInput, 'startWeightKg' | 'targetWeightKg' | 'heightCm' | 'age' | 'sex'>): number[] {
  const direction = i.targetWeightKg >= i.startWeightKg ? 'gain' : 'lose';
  const total = Math.abs(i.targetWeightKg - i.startWeightKg);
  const bmi = i.startWeightKg / (i.heightCm / 100) ** 2;
  let base: number[];
  let factor = 1;
  if (direction === 'lose') {
    // Con más grasa corporal hace falta bajar más para que se vea; en mujeres y después de los 40, algo más.
    base = [0.015, 0.04, 0.07].map((f) => f * i.startWeightKg);
    if (bmi >= 30) factor *= 1.25;
    else if (bmi >= 25) factor *= 1.1;
    if (i.sex === 'F') factor *= 1.1;
    if (i.age >= 40) factor *= 1.1;
  } else {
    // La ganancia magra es más lenta en mujeres y con la edad; en personas delgadas se nota antes.
    base = [0.01, 0.03, 0.055].map((f) => f * i.startWeightKg);
    if (i.sex === 'F') factor *= 1.2;
    if (i.age >= 35) factor *= 1.15;
    if (bmi < 20) factor *= 0.85;
  }
  const caps = [0.2, 0.45, 0.75];
  const out = base.map((b, k) => Math.round(Math.min(b * factor, total * caps[k]) * 10) / 10);
  return [...out, Math.round(total * 10) / 10];
}

const KIND = new Map(WORKOUT_ACTIVITIES.map((a) => [a.id, a.kind]));

/** Minutos de fuerza por semana en las últimas 4 semanas (deportes cuentan la mitad). */
export function strengthMinutesPerWeek(workouts: MilestoneInput['workouts'], today: string, goalStartDate: string): number {
  const from = [shiftDateKey(today, -27), goalStartDate].sort().at(-1)!;
  const days = Math.max(7, Math.min(28, Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000) + 1));
  const min = workouts
    .filter((w) => w.date >= from && w.date <= today)
    .reduce((a, w) => a + (KIND.get(w.activity) === 'fuerza' ? w.durationMin : KIND.get(w.activity) === 'deporte' ? w.durationMin / 2 : 0), 0);
  return Math.round((min / days) * 7);
}

export function computeMilestones(i: MilestoneInput): MilestonesResult | null {
  if (!i.goalStartDate || i.goalStartDate > i.today || Math.abs(i.targetWeightKg - i.startWeightKg) < 0.5) return null;
  const direction = i.targetWeightKg >= i.startWeightKg ? 'gain' : 'lose';
  const s = direction === 'gain' ? 1 : -1;
  const thresholds = milestoneThresholds(i);

  // Balance efectivo por día (en el sentido del objetivo). Sin comidas registradas = 0.
  const effective = (date: string) => {
    const t = i.totalsByDate.get(date);
    return t ? s * (t.calories - (t.burned ?? 0) - i.tdee) : 0;
  };

  const strengthMinPerWeek = strengthMinutesPerWeek(i.workouts, i.today, i.goalStartDate);
  const trainingFactor = direction === 'gain' ? Math.max(0.4, Math.min(1, strengthMinPerWeek / STRENGTH_MIN_PER_WEEK)) : 1;

  // Acumulado hasta ayer (hoy está en curso), guardando cuándo se cruza cada hito.
  let acc = 0;
  let accMuscle = 0;
  const reachedDates: (string | undefined)[] = [undefined, undefined, undefined, undefined];
  for (let d = i.goalStartDate; d < i.today; d = shiftDateKey(d, 1)) {
    const e = effective(d);
    acc += e;
    accMuscle += e > 0 ? e * trainingFactor : e;
    thresholds.forEach((kg, k) => {
      const value = k < 3 ? accMuscle : acc;
      if (!reachedDates[k] && value >= kg * KCAL_PER_KG) reachedDates[k] = d;
    });
  }

  // Ritmo: promedio de los últimos 14 días de calendario (los días sin registrar cuentan 0, así se corren las fechas).
  const windowStart = [shiftDateKey(i.today, -RATE_WINDOW_DAYS), i.goalStartDate].sort().at(-1)!;
  let n = 0;
  let sum = 0;
  let logged = 0;
  for (let d = windowStart; d < i.today; d = shiftDateKey(d, 1)) {
    n++;
    sum += effective(d);
    if (i.totalsByDate.has(d)) logged++;
  }
  const rateSource: 'real' | 'plan' = n >= 3 && logged > 0 ? 'real' : 'plan';
  const ratePerDay = Math.round(rateSource === 'real' ? sum / n : s * i.plannedDelta);

  const copy = COPY[direction];
  const lowTraining = direction === 'gain' && trainingFactor < 1;
  const milestones: Milestone[] = thresholds.map((kg, k) => {
    const muscle = k < 3;
    const value = muscle ? accMuscle : acc;
    const need = kg * KCAL_PER_KG;
    const reached = !!reachedDates[k];
    const pct = reached ? 100 : Math.max(0, Math.min(99, Math.round((value / need) * 100)));
    const rate = muscle && ratePerDay > 0 ? ratePerDay * trainingFactor : ratePerDay;
    const daysAway = reached ? 0 : rate > 0 ? Math.max(1, Math.ceil((need - Math.max(0, value)) / rate)) : null;
    return {
      n: (k + 1) as Milestone['n'],
      badge: k === 3 ? '🏁' : String(k + 1),
      title: copy[k].title,
      thresholdKg: kg,
      pct,
      reached,
      ...(reachedDates[k] ? { reachedDate: reachedDates[k] } : {}),
      projectedDate: reached ? (reachedDates[k] ?? i.today) : daysAway == null ? null : shiftDateKey(i.today, daysAway),
      daysAway,
      expect: copy[k].expect,
      tip: copy[k].tip,
      ...(lowTraining && muscle && !reached
        ? {
            slowedReason: `Registraste ${strengthMinPerWeek} min de fuerza por semana (se recomiendan ${STRENGTH_MIN_PER_WEEK}+). Con poco estímulo, parte del superávit se va a grasa: este hito avanza al ${Math.round(trainingFactor * 100)} %.`,
          }
        : {}),
    };
  });

  return {
    direction,
    milestones,
    accumulatedKg: Math.round((acc / KCAL_PER_KG) * 100) / 100,
    ratePerDay,
    rateSource,
    strengthMinPerWeek,
    trainingFactor: Math.round(trainingFactor * 100) / 100,
  };
}
