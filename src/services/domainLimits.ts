/**
 * Topes realistas del dominio, en un solo lugar. Los usan los formularios (para avisar antes de guardar), la base
 * (ganchos de Dexie: nada absurdo llega a los gráficos, promedios ni respaldos, venga de un formulario, de la voz, de
 * la IA o de un respaldo) y la validación de respaldos.
 *
 * Son límites de cordura, no metas: frenan errores de tipeo ("500" en vez de "50"), números negativos, NaN y
 * cantidades imposibles para una persona en un día.
 */

export const LIMITS = {
  /** Gramos o ml de una porción cargada (una olla entera de guiso ronda 3 kg). */
  entryGrams: { min: 0, max: 5000 },
  /** kcal de una sola carga (un día entero de atracón ronda 8.000-10.000 kcal). */
  entryKcal: { min: 0, max: 10000 },
  /** Gramos de un macro en una sola carga. */
  macroG: { min: 0, max: 1500 },
  /** Una toma de líquido: un vaso son 200-250 ml; "2 litros de una" es lo más que se registra de una vez. */
  fluidMl: { min: 1, max: 5000 },
  /** Total de líquidos de un día (más de 10 L es peligroso: intoxicación por agua). */
  dayFluidMl: { min: 0, max: 10000 },
  weightKg: { min: 20, max: 350 },
  heightCm: { min: 90, max: 250 },
  age: { min: 10, max: 120 },
  steps: { min: 0, max: 100000 },
  sleepHours: { min: 0, max: 20 },
  workoutMin: { min: 1, max: 720 },
  workoutKcal: { min: 0, max: 6000 },
  heartRate: { min: 30, max: 230 },
  rpe: { min: 1, max: 10 },
  /** Peso de un ejercicio de gimnasio (récord mundial de peso muerto ≈ 500 kg). */
  liftKg: { min: 0, max: 600 },
  reps: { min: 1, max: 300 },
  supplementAmount: { min: 0, max: 1000 },
  /** Ítems de una sola comida en Dieta Recetada antes de pedir confirmación (un plato real: 1 a 4 cosas). */
  clinicalMealItemsConfirm: 4,
  /** Ítems de una sola comida en modo Normal antes de pedir confirmación. */
  normalMealItemsConfirm: 12,
  /** Tope duro de ítems en una sola comida (nadie come 50 cosas en un almuerzo). */
  mealItemsMax: 25,
} as const;

export type LimitKey = { [K in keyof typeof LIMITS]: (typeof LIMITS)[K] extends { min: number; max: number } ? K : never }[keyof typeof LIMITS];

const fmt = (n: number) => n.toLocaleString('es-AR');

/** ¿Es un número finito dentro del rango? */
export function inRange(v: unknown, key: LimitKey): v is number {
  const { min, max } = LIMITS[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

const NAMES: Record<LimitKey, [string, string]> = {
  entryGrams: ['La cantidad', 'g'],
  entryKcal: ['Las calorías', 'kcal'],
  macroG: ['Cada macro', 'g'],
  fluidMl: ['Cada toma de líquido', 'ml'],
  dayFluidMl: ['El total de líquidos del día', 'ml'],
  weightKg: ['El peso', 'kg'],
  heightCm: ['La altura', 'cm'],
  age: ['La edad', 'años'],
  steps: ['Los pasos', 'pasos'],
  sleepHours: ['Las horas de sueño', 'h'],
  workoutMin: ['La duración', 'min'],
  workoutKcal: ['Las calorías del entreno', 'kcal'],
  heartRate: ['El pulso', 'lpm'],
  rpe: ['El esfuerzo', ''],
  liftKg: ['El peso del ejercicio', 'kg'],
  reps: ['Las repeticiones', 'reps'],
  supplementAmount: ['La dosis', ''],
};

/** Mensaje claro en castellano para un valor fuera de rango (null si está bien). */
export function rangeError(v: unknown, key: LimitKey): string | null {
  if (inRange(v, key)) return null;
  const { min, max } = LIMITS[key];
  const [what, unit] = NAMES[key];
  const u = unit ? ` ${unit}` : '';
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${what} tiene que ser un número.`;
  return `${what} tiene que estar entre ${fmt(min)} y ${fmt(max)}${u}.`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isDateKey = (v: unknown): v is string => typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00`));
export const isTimeHHmm = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);

type Row = Record<string, unknown>;
const opt = (r: Row, k: string, key: LimitKey) => (r[k] == null ? null : rangeError(r[k], key));

/**
 * Invariantes por tabla. Devuelve el primer problema (en castellano) o null. Sólo mira campos numéricos y fechas:
 * los textos libres se aceptan tal cual (se recortan en la interfaz).
 */
export const ROW_INVARIANTS: Record<string, (r: Row) => string | null> = {
  entries: (r) =>
    (!isDateKey(r.date) && 'La fecha de la comida es inválida.') ||
    rangeError(r.calories, 'entryKcal') ||
    opt(r, 'totalGramsOrMl', 'entryGrams') ||
    opt(r, 'protein', 'macroG') ||
    opt(r, 'carbs', 'macroG') ||
    opt(r, 'fat', 'macroG') ||
    null,
  waterLogs: (r) => (!isDateKey(r.date) && 'La fecha del líquido es inválida.') || rangeError(r.ml, 'fluidMl'),
  weightLogs: (r) => (!isDateKey(r.date) && 'La fecha del peso es inválida.') || rangeError(r.weightKg, 'weightKg'),
  dailySteps: (r) => (!isDateKey(r.date) && 'La fecha de los pasos es inválida.') || rangeError(r.steps, 'steps'),
  dailySleep: (r) => (!isDateKey(r.date) && 'La fecha del sueño es inválida.') || rangeError(r.hours, 'sleepHours'),
  workoutLogs: (r) =>
    (!isDateKey(r.date) && 'La fecha del entreno es inválida.') ||
    rangeError(r.durationMin, 'workoutMin') ||
    rangeError(r.caloriesBurned, 'workoutKcal') ||
    opt(r, 'avgHr', 'heartRate') ||
    opt(r, 'maxHr', 'heartRate') ||
    opt(r, 'rpe', 'rpe') ||
    null,
  exerciseLogs: (r) => (!isDateKey(r.date) && 'La fecha del ejercicio es inválida.') || rangeError(r.weightKg, 'liftKg') || rangeError(r.reps, 'reps'),
  supplementLogs: (r) => (!isDateKey(r.date) && 'La fecha de la toma es inválida.') || opt(r, 'amountTaken', 'supplementAmount'),
  medicationLogs: (r) => (!isDateKey(r.date) && 'La fecha de la toma es inválida.') || (!isTimeHHmm(r.time) && 'El horario de la toma es inválido.') || null,
  profile: (r) => opt(r, 'weightKg', 'weightKg') || opt(r, 'heightCm', 'heightCm') || opt(r, 'age', 'age') || null,
};

/** Error de dominio: el valor no es realista. El mensaje está pensado para mostrarse tal cual. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

/** Lanza DomainError si la fila de esa tabla rompe un invariante. */
export function assertRow(table: string, row: Row): void {
  const check = ROW_INVARIANTS[table];
  const problem = check?.(row);
  if (problem) throw new DomainError(problem);
}

/** Recorta y limpia un texto libre (sin caracteres de control, espacios repetidos ni más de `max` letras). */
export function cleanText(s: string, max = 200): string {
  return s
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
