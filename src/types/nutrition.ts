export type MealStage = 'desayuno' | 'almuerzo' | 'merienda' | 'cena' | 'snack';

export type GoalType = 'deficit' | 'mantenimiento' | 'superavit';

export type ActivityLevel = 1.2 | 1.375 | 1.55 | 1.725;

export interface CustomPortion {
  id: string;
  label: string;
  gramsOrMl: number;
}

export interface FoodItem {
  id?: number;
  name: string;
  brand?: string;
  unitType: 'g' | 'ml';
  baseAmount: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  portions: CustomPortion[];
  source: 'manual' | 'ocr' | 'openfoodfacts' | 'usda';
  createdAt: number;
}

export interface MealEntry {
  id?: number;
  date: string;
  stage: MealStage;
  time: string;
  foodId: number;
  foodName: string;
  portionLabel: string;
  quantityMultiplier: number;
  totalGramsOrMl: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface UserProfile {
  id: number;
  weightKg: number;
  heightCm: number;
  age: number;
  sex: 'M' | 'F';
  activityLevel: ActivityLevel;
  goalType: GoalType;
  targetCalories: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  manualOverride: boolean;
  geminiApiKey?: string;
}

/** Valores nutricionales calculados para una cantidad concreta. */
export interface Macros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** Alimento en edición (formulario, importación de API u OCR) antes de guardarse. */
export type FoodDraft = Omit<FoodItem, 'createdAt'> & { createdAt?: number };

export const MEAL_STAGES: { id: MealStage; label: string; defaultTime: string }[] = [
  { id: 'desayuno', label: 'Desayuno', defaultTime: '08:00' },
  { id: 'almuerzo', label: 'Almuerzo', defaultTime: '13:00' },
  { id: 'merienda', label: 'Merienda', defaultTime: '17:00' },
  { id: 'cena', label: 'Cena', defaultTime: '21:00' },
  { id: 'snack', label: 'Snacks', defaultTime: '11:00' },
];

export const ACTIVITY_LEVELS: { value: ActivityLevel; label: string; hint: string }[] = [
  { value: 1.2, label: 'Sedentario', hint: 'Poco o nada de ejercicio' },
  { value: 1.375, label: 'Ligero', hint: '1–3 días de ejercicio por semana' },
  { value: 1.55, label: 'Moderado', hint: '3–5 días de ejercicio por semana' },
  { value: 1.725, label: 'Intenso', hint: '6–7 días de ejercicio por semana' },
];
