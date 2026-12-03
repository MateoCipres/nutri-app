import type { GoalType } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';
import { KCAL_PER_KG, round1 } from './nutritionMath';

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

/** Días de `from` a `to` (YYYY-MM-DD, fechas locales). Negativo si `to` es anterior. */
export function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Balance diario a usar en la proyección
// ---------------------------------------------------------------------------

export interface DayTotals {
  calories: number;
  protein: number;
  /** Calorías quemadas en entrenamientos (0 mientras no haya registro de entrenos). */
  burned?: number;
}

/**
 * Balance real promedio (consumido − quemado − mantenimiento) de los días completos con comidas cargadas.
 * Devuelve null con menos de `minDays` días, porque un solo día no alcanza para estimar un ritmo.
 */
export function averageRealDelta(days: DayTotals[], tdee: number, minDays = 3): { avgDelta: number; days: number } | null {
  if (days.length < minDays) return null;
  const sum = days.reduce((acc, d) => acc + (d.calories - (d.burned ?? 0) - tdee), 0);
  return { avgDelta: Math.round(sum / days.length), days: days.length };
}

// ---------------------------------------------------------------------------
// Recorrido del objetivo (cuenta regresiva)
// ---------------------------------------------------------------------------

export interface JourneyInput {
  goalStartDate: string;
  goalStartWeightKg: number;
  targetWeightKg: number;
  currentWeightKg: number;
  /** Balance diario esperado (kcal/día). Positivo = superávit. */
  dailyCaloricDelta: number;
  today: string;
}

export interface Journey {
  direction: 'gain' | 'lose';
  daysElapsed: number;
  /** null si con el balance actual no se llega (sentido opuesto o mantenimiento). */
  daysRemaining: number | null;
  totalJourneyDays: number;
  estimatedDate: string | null;
  reached: boolean;
  kgRemaining: number;
  /** 0–100: cuánto del cambio de peso ya se recorrió desde el inicio. */
  progressPct: number;
}

export function computeGoalJourney(i: JourneyInput): Journey {
  const direction: 'gain' | 'lose' = i.targetWeightKg >= i.goalStartWeightKg ? 'gain' : 'lose';
  const daysElapsed = Math.max(0, daysBetween(i.goalStartDate, i.today));
  const kgRemaining = round1(i.targetWeightKg - i.currentWeightKg);
  const reached = direction === 'gain' ? i.currentWeightKg >= i.targetWeightKg : i.currentWeightKg <= i.targetWeightKg;
  const totalChange = Math.abs(i.targetWeightKg - i.goalStartWeightKg);
  const done = direction === 'gain' ? i.currentWeightKg - i.goalStartWeightKg : i.goalStartWeightKg - i.currentWeightKg;
  const progressPct = totalChange > 0 ? Math.max(0, Math.min(100, Math.round((done / totalChange) * 100))) : 100;

  let daysRemaining: number | null;
  if (reached) daysRemaining = 0;
  else if (Math.abs(i.dailyCaloricDelta) >= 50 && Math.sign(i.dailyCaloricDelta) === Math.sign(kgRemaining)) {
    daysRemaining = Math.ceil((Math.abs(kgRemaining) * KCAL_PER_KG) / Math.abs(i.dailyCaloricDelta));
  } else daysRemaining = null;

  return {
    direction,
    daysElapsed,
    daysRemaining,
    totalJourneyDays: daysElapsed + (daysRemaining ?? 0),
    estimatedDate: daysRemaining == null ? null : shiftDateKey(i.today, daysRemaining),
    reached,
    kgRemaining,
    progressPct,
  };
}

// ---------------------------------------------------------------------------
// Puntitos por día
// ---------------------------------------------------------------------------

export type DayDotStatus = 'completed' | 'off_target' | 'missed' | 'today' | 'future';

export interface DayDot {
  date: string;
  /** Número de día del plan (1 = inicio). */
  dayNumber: number;
  status: DayDotStatus;
  totals?: DayTotals;
}

/**
 * Día cumplido: calorías dentro de ±150 kcal del objetivo y al menos 90% de la proteína.
 * Si hubo entreno, lo quemado amplía el margen hacia arriba (podés comerlo), pero nunca exige comerlo:
 * un día con entreno no puede fallar si el mismo día sin entreno habría estado bien.
 */
export function isDayOnTarget(t: DayTotals, targetCalories: number, targetProtein: number): boolean {
  const burned = Math.max(0, t.burned ?? 0);
  return t.calories >= targetCalories - 150 && t.calories <= targetCalories + burned + 150 && t.protein >= targetProtein * 0.9;
}

export function buildGoalDots(params: {
  journey: Journey;
  goalStartDate: string;
  today: string;
  totalsByDate: Map<string, DayTotals>;
  targetCalories: number;
  targetProtein: number;
  /** Máximo de puntitos a dibujar (los futuros que sobren se informan aparte). */
  maxDots?: number;
  /** Mostrar al menos estos días futuros (ej. hasta el hito más lejano). */
  minFutureDays?: number;
}): { dots: DayDot[]; hiddenFuture: number } {
  const { journey, goalStartDate, today, totalsByDate, targetCalories, targetProtein, maxDots = 450, minFutureDays = 0 } = params;
  const pastCount = journey.daysElapsed;
  const futureCount = Math.max(journey.daysRemaining ?? 0, minFutureDays);
  const dots: DayDot[] = [];
  for (let i = 0; i < pastCount; i++) {
    const date = shiftDateKey(goalStartDate, i);
    const totals = totalsByDate.get(date);
    dots.push({
      date,
      dayNumber: i + 1,
      status: !totals ? 'missed' : isDayOnTarget(totals, targetCalories, targetProtein) ? 'completed' : 'off_target',
      totals,
    });
  }
  dots.push({ date: today, dayNumber: pastCount + 1, status: 'today', totals: totalsByDate.get(today) });
  const room = Math.max(0, maxDots - dots.length);
  const shownFuture = Math.min(futureCount, room);
  for (let i = 1; i <= shownFuture; i++) {
    dots.push({ date: shiftDateKey(today, i), dayNumber: pastCount + 1 + i, status: 'future' });
  }
  return { dots, hiddenFuture: futureCount - shownFuture };
}

// ---------------------------------------------------------------------------
// Mensaje diario sobre el día anterior
// ---------------------------------------------------------------------------

export type FeedbackScenario = 'A' | 'B' | 'C' | 'D' | 'E';

export interface YesterdayFeedback {
  scenario: FeedbackScenario;
  tone: 'good' | 'adjust';
  icon: 'trophy' | 'flame' | 'compass' | 'heart' | 'rocket';
  title: string;
  message: string;
  pills: string[];
}

export interface FeedbackInput {
  yesterday: { hasEntries: boolean; calories: number; protein: number; waterMl: number; burned?: number };
  /** Si hay comidas cargadas en cualquier día anterior a hoy. */
  hasHistoryBefore: boolean;
  goalType: GoalType;
  targetCalories: number;
  targetProtein: number;
  waterGoalMl: number;
  targetWeightKg?: number;
  daysRemaining: number | null;
}

const fmtKg = (n: number) => String(Number(n.toFixed(1))).replace('.', ',');

export function generateYesterdayFeedback(i: FeedbackInput): YesterdayFeedback {
  const y = i.yesterday;
  const kcal = Math.round(y.calories);
  const prot = Math.round(y.protein);
  const goalLine =
    i.targetWeightKg != null && i.daysRemaining != null && i.daysRemaining > 0
      ? ` y estás a ${i.daysRemaining} días de tus ${fmtKg(i.targetWeightKg)} kg`
      : '';
  const basePills = [`Kcal: ${kcal} / ${i.targetCalories}`, `Prot: ${prot}g / ${i.targetProtein}g`];

  // E — primer día de uso
  if (!i.hasHistoryBefore && !y.hasEntries) {
    const target = i.targetWeightKg != null ? ` hacia los ${fmtKg(i.targetWeightKg)} kg` : '';
    const dots = i.daysRemaining != null && i.daysRemaining > 0 ? ` Tenés ${i.daysRemaining} puntitos por delante.` : '';
    return {
      scenario: 'E',
      tone: 'good',
      icon: 'rocket',
      title: '¡Arranca tu plan!',
      message: `¡Arranca tu plan${target}!${dots} Cada día cumplido te acerca más a tu objetivo.`,
      pills: [`Meta: ${i.targetCalories} kcal`, `Prot: ${i.targetProtein}g`, 'Día 1'],
    };
  }

  // D — ayer en blanco
  if (!y.hasEntries) {
    return {
      scenario: 'D',
      tone: 'adjust',
      icon: 'heart',
      title: 'Hoy retomamos',
      message:
        'Ayer no quedaron comidas anotadas, así que ese día no sumó avance hacia tu meta. Lo importante es no cortar la cadena: cargá tu primera comida de hoy y volvemos a encender los puntitos.',
      pills: [`Kcal: 0 / ${i.targetCalories}`, `Prot: 0g / ${i.targetProtein}g`, 'Recalculado'],
    };
  }

  const burned = Math.max(0, Math.round(y.burned ?? 0));
  const effectiveTarget = i.targetCalories + burned;
  const diff = kcal - effectiveTarget;
  const kcalOk =
    i.goalType === 'superavit'
      ? diff >= -150
      : i.goalType === 'deficit'
        ? diff <= 150
        : kcal >= i.targetCalories - 150 && diff <= 150;
  // Con entreno, la meta del día es objetivo + lo quemado: se muestra como pastilla aparte.
  const withBurn = (pills: string[]) => (burned > 0 ? [...pills.slice(0, -1), `Entreno: −${burned} kcal`, pills[pills.length - 1]] : pills);
  const burnNote = burned > 0 ? ` (tu meta ayer era ${effectiveTarget} kcal contando las ${burned} kcal del entreno)` : '';
  const proteinOk = y.protein >= i.targetProtein * 0.9;
  const waterOk = i.waterGoalMl <= 0 || y.waterMl >= i.waterGoalMl * 0.7;

  // C — no cumplió la meta calórica según el objetivo
  if (!kcalOk) {
    let message: string;
    if (i.goalType === 'superavit') {
      message = `Ayer cerraste en ${kcal} kcal, ${Math.abs(diff)} kcal por debajo de tu superávit${burnNote}. Si comés de menos, la balanza no va a subir; no pasa nada por un día, hoy recuperamos el ritmo arrancando fuerte con el desayuno.`;
    } else if (i.goalType === 'deficit') {
      message = `Ayer te pasaste por ${diff} kcal de tu límite${burnNote}. Un desliz no arruina todo el proceso, pero suma días al calendario; hoy volvé a tu plan normal sin intentar compensar pasando hambre.`;
    } else {
      message =
        diff > 0
          ? `Ayer cerraste en ${kcal} kcal, ${diff} por encima de tu mantenimiento${burnNote}. No pasa nada por un día: hoy volvé a tus ${i.targetCalories} kcal sin compensar de más.`
          : `Ayer cerraste en ${kcal} kcal, ${i.targetCalories - kcal} por debajo de tu mantenimiento. Hoy intentá llegar a tus ${i.targetCalories} kcal para sostener tu peso.`;
    }
    return { scenario: 'C', tone: 'adjust', icon: 'compass', title: 'Ajustemos el rumbo', message, pills: withBurn([...basePills, 'Recalculado']) };
  }

  // B — calorías bien, pero faltó proteína o agua
  if (!proteinOk) {
    return {
      scenario: 'B',
      tone: 'good',
      icon: 'flame',
      title: 'Buen cierre, falta proteína',
      message: `Buen cierre calórico ayer (${kcal} kcal), pero te quedaste corto con la proteína (${prot}g de ${i.targetProtein}g). Hoy ajustá un scoop o una porción extra para cuidar el músculo.`,
      pills: withBurn([...basePills, '+1 día ganado']),
    };
  }
  if (!waterOk) {
    return {
      scenario: 'B',
      tone: 'good',
      icon: 'flame',
      title: 'Buen día, falta agua',
      message: `Cumpliste calorías (${kcal} kcal) y proteína (${prot}g), pero tomaste ${(y.waterMl / 1000).toFixed(1).replace('.', ',')} L de ${(i.waterGoalMl / 1000).toFixed(1).replace('.', ',')} L. Hoy tené una botella a mano desde temprano.`,
      pills: withBurn([...basePills, '+1 día ganado']),
    };
  }

  // A — día excelente
  return {
    scenario: 'A',
    tone: 'good',
    icon: 'trophy',
    title: '¡Día excelente!',
    message: `¡Tremendo día ayer! Cumpliste tus ${kcal} kcal y metiste ${prot}g de proteína. Así se construye el resultado: ya tachaste un puntito más${goalLine}.`,
    pills: withBurn([...basePills, '+1 día ganado']),
  };
}
