import type { CustomPortion, FoodItem, GoalType, Macros, UserProfile } from '../types/nutrition';
import { fmt } from '../utils/helpers';

// ---------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------

export const round1 = (value: number): number => Number(value.toFixed(1));

/**
 * Convierte texto numérico en formato español/latam ("4,1", "1.234,5") a número.
 * Siempre reemplaza la coma decimal por punto antes de parseFloat.
 */
export function parseLocaleNumber(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (raw == null) return NaN;
  let s = String(raw).trim().replace(/\s+/g, '');
  if (!s) return NaN;
  // "1.234,5" → separador de miles con punto + coma decimal
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  const match = s.match(/-?\d+(\.\d+)?/);
  return match ? parseFloat(match[0]) : NaN;
}

const ZERO: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0 };

// ---------------------------------------------------------------------------
// 1. Conversión proporcional de porciones
// ---------------------------------------------------------------------------

export function calculateMacrosForGrams(
  food: Pick<FoodItem, 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber'>,
  totalGramsOrMl: number,
): Macros {
  if (!(food.baseAmount > 0) || !(totalGramsOrMl > 0)) return { ...ZERO };
  const factor = totalGramsOrMl / food.baseAmount;
  return {
    calories: Math.round(food.calories * factor),
    protein: Number((food.protein * factor).toFixed(1)),
    carbs: Number((food.carbs * factor).toFixed(1)),
    fat: Number((food.fat * factor).toFixed(1)),
    // La fibra sólo aparece si el alimento la informa (los viejos no la tienen).
    ...(food.fiber != null ? { fiber: Number((food.fiber * factor).toFixed(1)) } : {}),
  };
}

/** (valorBase / baseAmount) * (portion.gramsOrMl * N) */
export function calculatePortionMacros(
  food: Pick<FoodItem, 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber'>,
  portion: Pick<CustomPortion, 'gramsOrMl'>,
  quantity: number,
): Macros {
  return calculateMacrosForGrams(food, portion.gramsOrMl * quantity);
}

export function sumMacros(items: Macros[]): Macros {
  const total = items.reduce(
    (acc, m) => ({
      calories: acc.calories + m.calories,
      protein: acc.protein + m.protein,
      carbs: acc.carbs + m.carbs,
      fat: acc.fat + m.fat,
    }),
    { ...ZERO },
  );
  const withFiber = items.filter((m) => m.fiber != null);
  return {
    calories: Math.round(total.calories),
    protein: round1(total.protein),
    carbs: round1(total.carbs),
    fat: round1(total.fat),
    ...(withFiber.length ? { fiber: round1(withFiber.reduce((a, m) => a + (m.fiber ?? 0), 0)) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Fibra y ciclado calórico
// ---------------------------------------------------------------------------

/** IOM / OMS: 14 g de fibra por cada 1.000 kcal de la meta. */
export const fiberTargetFor = (targetCalories: number): number => Math.round((14 * targetCalories) / 1000);

/** Extra del día con entreno: kcal fijas o % de la meta; todo el extra va a carbohidratos. */
export function cyclingExtra(targetCalories: number, c: { enabled: boolean; mode: 'kcal' | 'pct'; value: number } | undefined): number {
  if (!c?.enabled || !(c.value > 0)) return 0;
  const raw = c.mode === 'pct' ? (targetCalories * Math.min(c.value, 30)) / 100 : Math.min(c.value, 800);
  return Math.round(raw / 10) * 10;
}

export function applyCalorieCycling<T extends { targetCalories: number; targetCarbs: number }>(goals: T, extra: number): T {
  if (!(extra > 0)) return goals;
  return { ...goals, targetCalories: goals.targetCalories + extra, targetCarbs: goals.targetCarbs + Math.round(extra / 4) };
}

/** "1 cucharada" × 2 → "2 cucharadas"; "1 banana mediana" × 2 → "2 bananas medianas". */
export function buildPortionLabel(label: string, multiplier: number): string {
  if (multiplier === 1) return label;
  const m = label.match(/^1\s+(.+)$/);
  if (!m) return `${fmt(multiplier, 2)} × ${label}`;
  if (multiplier < 1) return `${fmt(multiplier, 2)} ${m[1]}`;
  const words = m[1].split(/\s+/);
  const connectors = new Set(['y', 'de', 'del', '/', 'con', '(']);
  let stop = false;
  const plural = words.map((w) => {
    if (stop || connectors.has(w.toLowerCase()) || w.startsWith('(')) {
      stop = true;
      return w;
    }
    if (/[aeiouáéó]$/i.test(w)) return `${w}s`;
    if (/[nlrd]$/i.test(w)) return `${w}es`;
    return w;
  });
  return `${fmt(multiplier, 2)} ${plural.join(' ')}`;
}

// ---------------------------------------------------------------------------
// 2. Mifflin-St Jeor y metas
// ---------------------------------------------------------------------------

export type BodyData = Pick<UserProfile, 'weightKg' | 'heightCm' | 'age' | 'sex' | 'activityLevel' | 'goalType'>;

export interface GoalResult {
  tmb: number;
  tdee: number;
  targetCalories: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
}

export function calculateTMB({ weightKg, heightCm, age, sex }: Pick<BodyData, 'weightKg' | 'heightCm' | 'age' | 'sex'>): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return sex === 'M' ? base + 5 : base - 161;
}

export function calculateTDEE(body: Pick<BodyData, 'weightKg' | 'heightCm' | 'age' | 'sex' | 'activityLevel'>): number {
  return Math.round(calculateTMB(body) * body.activityLevel);
}

const GOAL_RULES: Record<GoalType, { kcalDelta: number; proteinPerKg: number }> = {
  deficit: { kcalDelta: -400, proteinPerKg: 2.0 },
  mantenimiento: { kcalDelta: 0, proteinPerKg: 1.6 },
  superavit: { kcalDelta: 350, proteinPerKg: 1.8 },
};

export function calculateGoalsFromProfile(body: BodyData): GoalResult {
  const tmb = calculateTMB(body);
  const tdee = Math.round(tmb * body.activityLevel);
  const rule = GOAL_RULES[body.goalType];
  const targetCalories = tdee + rule.kcalDelta;
  const targetProtein = Math.round(body.weightKg * rule.proteinPerKg);
  const targetFat = Math.round(body.weightKg * 0.9);
  const targetCarbs = Math.max(50, Math.round((targetCalories - targetProtein * 4 - targetFat * 9) / 4));
  return { tmb: Math.round(tmb), tdee, targetCalories, targetProtein, targetCarbs, targetFat };
}

/** Metas efectivas: las guardadas si el usuario las fijó a mano, si no las calculadas. */
export function resolveTargets(profile: UserProfile): GoalResult {
  const calc = calculateGoalsFromProfile(profile);
  if (!profile.manualOverride) return calc;
  return {
    ...calc,
    targetCalories: profile.targetCalories,
    targetProtein: profile.targetProtein,
    targetCarbs: profile.targetCarbs,
    targetFat: profile.targetFat,
  };
}

// ---------------------------------------------------------------------------
// 3. Diagnóstico diario
// ---------------------------------------------------------------------------

export type BalanceStatus = 'sin_datos' | 'deficit' | 'mantenimiento' | 'superavit';

export interface DailyBalance {
  status: BalanceStatus;
  title: string;
  subtitle: string;
  diffFromMaintenance: number;
}

export function evaluateDailyBalance(consumedCalories: number, tdee: number): DailyBalance {
  const diffFromMaintenance = Math.round(consumedCalories - tdee);
  if (consumedCalories === 0) {
    return { status: 'sin_datos', title: 'Aún no cargaste comidas hoy', subtitle: 'Agregá tu primera comida para ver tu balance', diffFromMaintenance };
  }
  if (diffFromMaintenance < -100) {
    return {
      status: 'deficit',
      title: `En Déficit Calórico (${Math.abs(diffFromMaintenance)} kcal debajo de tu mantenimiento)`,
      subtitle: 'Tendencia a bajar de peso',
      diffFromMaintenance,
    };
  }
  if (diffFromMaintenance <= 100) {
    return { status: 'mantenimiento', title: 'En Mantenimiento (balance neutro)', subtitle: 'Peso corporal estable', diffFromMaintenance };
  }
  return {
    status: 'superavit',
    title: `En Superávit Calórico (+${diffFromMaintenance} kcal sobre tu mantenimiento)`,
    subtitle: 'Tendencia a subir de peso',
    diffFromMaintenance,
  };
}

// ---------------------------------------------------------------------------
// 4. Sugerencias inteligentes
// ---------------------------------------------------------------------------

export interface SmartSuggestion {
  id: string;
  text: string;
  calories: number;
  protein: number;
}

export interface SmartSuggestionResult {
  kind: 'done' | 'suggestions' | 'no_foods' | 'no_match';
  headline: string;
  suggestions: SmartSuggestion[];
}

interface Candidate {
  foodIds: number[];
  parts: string[];
  calories: number;
  protein: number;
}

function portionPhrase(food: FoodItem, portion: CustomPortion): string {
  const firstWord = food.name.split(/\s+/)[0].toLowerCase();
  return portion.label.toLowerCase().includes(firstWord) ? portion.label : `${portion.label} de ${food.name}`;
}

export function generateSmartSuggestions(
  targets: Pick<GoalResult, 'targetCalories' | 'targetProtein'>,
  consumed: Pick<Macros, 'calories' | 'protein'>,
  foods: FoodItem[],
): SmartSuggestionResult {
  const remainingKcal = Math.round(targets.targetCalories - consumed.calories);
  const remainingProtein = round1(targets.targetProtein - consumed.protein);

  if (remainingKcal <= 80) {
    const extra = remainingProtein > 5 ? ` Solo te faltan ${Math.round(remainingProtein)}g de proteína.` : '';
    return { kind: 'done', headline: `¡Meta calórica del día cumplida!${extra}`, suggestions: [] };
  }

  const headline =
    remainingProtein > 0
      ? `Te faltan ${Math.round(remainingProtein)}g de proteína y ${remainingKcal} kcal`
      : `Proteína cubierta. Te faltan ${remainingKcal} kcal`;

  const singles: Candidate[] = [];
  for (const food of foods) {
    if (food.id == null) continue;
    for (const portion of food.portions) {
      if (!(portion.gramsOrMl > 0)) continue;
      const m = calculatePortionMacros(food, portion, 1);
      if (m.calories <= 0) continue;
      singles.push({ foodIds: [food.id], parts: [portionPhrase(food, portion)], calories: m.calories, protein: m.protein });
    }
  }
  if (singles.length === 0) {
    return { kind: 'no_foods', headline, suggestions: [] };
  }

  const pool = singles.slice(0, 60);
  const combos: Candidate[] = [...pool];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      if (pool[i].foodIds[0] === pool[j].foodIds[0]) continue;
      combos.push({
        foodIds: [pool[i].foodIds[0], pool[j].foodIds[0]],
        parts: [...pool[i].parts, ...pool[j].parts],
        calories: pool[i].calories + pool[j].calories,
        protein: round1(pool[i].protein + pool[j].protein),
      });
    }
  }

  const score = (c: Candidate): number => {
    const kcalFit = Math.min(c.calories, remainingKcal) / remainingKcal;
    const protFit = remainingProtein > 0 ? Math.min(c.protein, remainingProtein) / remainingProtein : 0;
    let s = remainingProtein > 0 ? protFit * 0.6 + kcalFit * 0.4 : kcalFit;
    if (c.calories > remainingKcal) s -= ((c.calories - remainingKcal) / remainingKcal) * 0.5;
    return s;
  };

  const ranked = combos
    .filter((c) => c.calories <= remainingKcal + 150)
    .map((c) => ({ c, s: score(c) }))
    .sort((a, b) => b.s - a.s);

  const picked: SmartSuggestion[] = [];
  const usedKeys = new Set<string>();
  const foodUse = new Map<number, number>();
  for (const { c } of ranked) {
    const key = [...c.foodIds].sort((a, b) => a - b).join('-');
    if (usedKeys.has(key)) continue;
    // Variedad: que un mismo alimento no aparezca en todas las sugerencias.
    if (c.foodIds.some((id) => (foodUse.get(id) ?? 0) >= 2)) continue;
    usedKeys.add(key);
    c.foodIds.forEach((id) => foodUse.set(id, (foodUse.get(id) ?? 0) + 1));
    picked.push({ id: key, text: `Sumá ${c.parts.join(' + ')}`, calories: c.calories, protein: c.protein });
    if (picked.length === 3) break;
  }

  if (picked.length === 0) return { kind: 'no_match', headline, suggestions: [] };
  return { kind: 'suggestions', headline, suggestions: picked };
}

// ---------------------------------------------------------------------------
// 5. Peso objetivo, contextura y tiempo estimado
// ---------------------------------------------------------------------------

/** Modelo energético usado por el NIH (Hall): ~7.700 kcal por kg de cambio de peso corporal. */
export const KCAL_PER_KG = 7700;

/** Fórmula de Devine (1974): peso ideal según altura y sexo. */
export function devineIdealWeight(heightCm: number, sex: 'M' | 'F'): number {
  const inchesOver5ft = heightCm / 2.54 - 60;
  return round1((sex === 'M' ? 50 : 45.5) + 2.3 * inchesOver5ft);
}

/** Peso para un IMC dado (kg = IMC × m²). */
export const weightForBmi = (heightCm: number, bmi: number): number => round1(bmi * (heightCm / 100) ** 2);

/** Peso total para un FFMI (masa libre de grasa / m²) y un % de grasa corporal. */
export const weightForFfmi = (heightCm: number, ffmi: number, bodyFatPct: number): number =>
  round1((ffmi * (heightCm / 100) ** 2) / (1 - bodyFatPct / 100));

export type BodyTypeId = 'normal' | 'tonificado' | 'musculoso';

export interface BodyTypeRange {
  id: BodyTypeId;
  label: string;
  min: number;
  max: number;
  /** Peso sugerido al elegir este objetivo (punto medio, redondeado a 0,5 kg). */
  suggested: number;
  description: string;
  basis: string;
}

export interface WeightRanges {
  devine: number;
  healthyBmi: { min: number; max: number };
  ranges: BodyTypeRange[];
}

// FFMI según Kouri et al. (1995). Los % de grasa de cada perfil son supuestos de referencia de la app.
const FFMI_PROFILES = {
  M: { tonificado: { ffmi: [20, 21], fat: [12, 15] }, musculoso: { ffmi: [22, 23.5], fat: [13, 17] } },
  F: { tonificado: { ffmi: [17, 18], fat: [20, 24] }, musculoso: { ffmi: [18.5, 20], fat: [21, 25] } },
} as const;

const toHalfKg = (n: number) => Math.round(n * 2) / 2;

export function calculateWeightRanges(heightCm: number, sex: 'M' | 'F'): WeightRanges {
  const p = FFMI_PROFILES[sex];
  const make = (id: BodyTypeId, label: string, min: number, max: number, description: string, basis: string): BodyTypeRange => ({
    id,
    label,
    min,
    max,
    suggested: toHalfKg((min + max) / 2),
    description,
    basis,
  });
  return {
    devine: devineIdealWeight(heightCm, sex),
    healthyBmi: { min: weightForBmi(heightCm, 18.5), max: weightForBmi(heightCm, 24.9) },
    ranges: [
      make('normal', 'Normal / Saludable', weightForBmi(heightCm, 21.5), weightForBmi(heightCm, 22.5), 'Peso equilibrado y liviano, en el centro del rango saludable de la OMS.', 'IMC 21,5–22,5'),
      make(
        'tonificado',
        'Tonificado / Atlético',
        weightForFfmi(heightCm, p.tonificado.ffmi[0], p.tonificado.fat[0]),
        weightForFfmi(heightCm, p.tonificado.ffmi[1], p.tonificado.fat[1]),
        'Buena definición muscular con poca grasa corporal.',
        `FFMI ${p.tonificado.ffmi[0]}–${p.tonificado.ffmi[1]} · ${p.tonificado.fat[0]}–${p.tonificado.fat[1]}% grasa`,
      ),
      make(
        'musculoso',
        'Musculoso / Hipertrofia',
        weightForFfmi(heightCm, p.musculoso.ffmi[0], p.musculoso.fat[0]),
        weightForFfmi(heightCm, p.musculoso.ffmi[1], p.musculoso.fat[1]),
        'Desarrollo muscular notable; requiere años de entrenamiento de fuerza.',
        `FFMI ${p.musculoso.ffmi[0]}–${p.musculoso.ffmi[1]} · ${p.musculoso.fat[0]}–${p.musculoso.fat[1]}% grasa`,
      ),
    ],
  };
}

export interface ArrivalProjection {
  status: 'reached' | 'on_track' | 'wrong_direction' | 'no_delta';
  weightDiffKg: number;
  dailyDelta: number;
  /** kg por semana (positivo = sube). */
  kgPerWeek: number;
  days?: number;
  weeks?: number;
  months?: number;
  arrivalDate?: string;
}

/** Tiempo estimado hasta el peso objetivo con el balance diario dado (1 kg ≈ 7.700 kcal). */
export function projectGoalArrival(params: { currentWeightKg: number; targetWeightKg: number; dailyDelta: number; today: string }): ArrivalProjection {
  const { currentWeightKg, targetWeightKg, dailyDelta, today } = params;
  const weightDiffKg = round1(targetWeightKg - currentWeightKg);
  const kgPerWeek = Number(((dailyDelta * 7) / KCAL_PER_KG).toFixed(2));
  const base = { weightDiffKg, dailyDelta: Math.round(dailyDelta), kgPerWeek };
  if (Math.abs(weightDiffKg) < 0.1) return { ...base, status: 'reached' };
  if (Math.abs(dailyDelta) < 50) return { ...base, status: 'no_delta' };
  if (Math.sign(dailyDelta) !== Math.sign(weightDiffKg)) return { ...base, status: 'wrong_direction' };
  const totalKcalNeeded = Math.abs(weightDiffKg) * KCAL_PER_KG;
  const days = Math.ceil(totalKcalNeeded / Math.abs(dailyDelta));
  const [y, m, d] = today.split('-').map(Number);
  const arrival = new Date(y, m - 1, d + days);
  const arrivalDate = `${arrival.getFullYear()}-${String(arrival.getMonth() + 1).padStart(2, '0')}-${String(arrival.getDate()).padStart(2, '0')}`;
  return { ...base, status: 'on_track', days, weeks: round1(days / 7), months: round1(days / 30.44), arrivalDate };
}

/**
 * Ritmo recomendado por semana. Volumen: 0,25–0,5% del peso corporal (ISSN, para minimizar grasa).
 * Definición: 0,5–1% del peso corporal por semana (rango habitual para conservar masa muscular).
 */
export function recommendedWeeklyRate(currentWeightKg: number, direction: 'gain' | 'lose'): { minKg: number; maxKg: number; minPct: number; maxPct: number } {
  const [minPct, maxPct] = direction === 'gain' ? [0.25, 0.5] : [0.5, 1];
  return { minPct, maxPct, minKg: Number(((currentWeightKg * minPct) / 100).toFixed(2)), maxKg: Number(((currentWeightKg * maxPct) / 100).toFixed(2)) };
}

/** Balance diario necesario para un ritmo semanal (kg/sem → kcal/día). */
export const dailyDeltaForWeeklyRate = (kgPerWeek: number): number => Math.round((kgPerWeek * KCAL_PER_KG) / 7);
