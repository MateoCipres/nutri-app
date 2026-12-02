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
  food: Pick<FoodItem, 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat'>,
  totalGramsOrMl: number,
): Macros {
  if (!(food.baseAmount > 0) || !(totalGramsOrMl > 0)) return { ...ZERO };
  const factor = totalGramsOrMl / food.baseAmount;
  return {
    calories: Math.round(food.calories * factor),
    protein: Number((food.protein * factor).toFixed(1)),
    carbs: Number((food.carbs * factor).toFixed(1)),
    fat: Number((food.fat * factor).toFixed(1)),
  };
}

/** (valorBase / baseAmount) * (portion.gramsOrMl * N) */
export function calculatePortionMacros(
  food: Pick<FoodItem, 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat'>,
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
  return {
    calories: Math.round(total.calories),
    protein: round1(total.protein),
    carbs: round1(total.carbs),
    fat: round1(total.fat),
  };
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
