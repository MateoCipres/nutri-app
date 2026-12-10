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
  /** v7: fibra dietética por baseAmount (opcional; alimentos viejos no la tienen). */
  fiber?: number;
  portions: CustomPortion[];
  source: 'manual' | 'ocr' | 'openfoodfacts' | 'usda' | 'catalogo';
  createdAt: number;
  /** v12: sodio y potasio en mg por baseAmount (opcionales; los alimentos viejos no los tienen). */
  sodiumMg?: number;
  potassiumMg?: number;
  /** v12: ítem del catálogo mundial del que se copió (evita duplicarlo). */
  catalogKey?: string;
  /** v12: código de barras (EAN/UPC) si vino de un escaneo. */
  barcode?: string;
  /** Suplemento cargado del que sale este alimento (sólo en memoria, para "Contame tu día"; no se guarda en la base). */
  supplementId?: number;
}

export interface MealEntry {
  id?: number;
  /** Suplemento cargado (la proteína en polvo elegida como alimento): al guardar se tilda su toma del día. */
  supplementId?: number;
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
  /** v7: fibra en gramos del registro (opcional). */
  fiber?: number;
  /** Sólo para comidas combinadas: receta de origen e ingredientes ya escalados. */
  recipeId?: number;
  ingredients?: RecipeIngredient[];
  /** Si el registro lo creó un suplemento con macros (ej. proteína en polvo), el log que lo originó. */
  supplementLogId?: number;
  /** v12: sodio y potasio del registro en mg (si el alimento los informa). */
  sodiumMg?: number;
  potassiumMg?: number;
  /** v12: creado desde el registro conversacional del día (texto o voz). */
  viaVoice?: boolean;
}

export interface RecipeIngredient {
  foodId: number;
  foodName: string;
  portionLabel: string;
  totalGramsOrMl: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  /** Suplemento cargado (la proteína del batido): al guardar se marca su toma del día. */
  supplementId?: number;
}

export interface SavedRecipe {
  id?: number;
  name: string;
  ingredients: RecipeIngredient[];
  totalCalories: number;
  totalProtein: number;
  totalCarbs: number;
  totalFat: number;
  totalGramsOrMl: number;
  createdAt: number;
  /** v8 (batch cooking): cuántas porciones rinde la tanda. Sin valor = 1 porción (recetas viejas). */
  servings?: number;
  /** v8: peso total terminado en gramos (después de cocinar), para servir por gramos. */
  cookedWeightG?: number;
}

/** Tipo de líquido registrado (v11.1, opcional: los registros viejos son agua). */
export type FluidKind = 'agua' | 'mate' | 'te' | 'infusion' | 'caldo';

export interface WaterLog {
  id?: number;
  date: string;
  time: string;
  ml: number;
  kind?: FluidKind;
  /** v12: qué se tomó ("Mate", "Agua", "Té"…), si se registró por texto o voz. */
  label?: string;
}

export type SupplementCategory = 'creatina' | 'proteina' | 'vitaminas' | 'otro';

export interface SupplementIngredient {
  name: string;
  amount: string;
  benefitTag?: string;
  description?: string;
}

export interface Supplement {
  id?: number;
  name: string;
  defaultAmount: number;
  unit: string;
  active: boolean;
  createdAt: number;
  // v4
  category?: SupplementCategory;
  servingLabel?: string;
  ingredients?: SupplementIngredient[];
  macrosPerServing?: Macros;
  benefitsSummary?: string[];
  /** Al marcarlo, sumar sus macros (por la dosis tomada) al diario. */
  addMacrosToDiary?: boolean;
  /** v8: tomas que quedan en el envase (sin valor = no se lleva stock). */
  stockServings?: number;
}

/** v8: lista de compras (reposición de suplementos u otros ítems). */
export interface ShoppingItem {
  id?: number;
  name: string;
  note?: string;
  supplementId?: number;
  createdAt: number;
}

/** Alias pedido en la especificación. */
export type SupplementItem = Supplement;

export interface SupplementLog {
  id?: number;
  date: string;
  supplementId: number;
  time: string;
  amountTaken: number;
  /** Marcado por una comida de "Contame tu día" (el batido con la proteína): sus macros ya están en esa comida. */
  viaMeal?: boolean;
}

export interface WeightLog {
  id?: number;
  date: string;
  weightKg: number;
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
  /** Meta diaria de agua en ml (por defecto 2500). */
  waterGoalMl?: number;
  // v4/v5: objetivo de peso
  targetWeightKg?: number;
  goalStartDate?: string;
  goalStartWeightKg?: number;
  /** Recordatorios locales (campo opcional: no cambia el esquema). */
  reminders?: ReminderSettings;
  /** v7: ciclado calórico (más calorías los días con entreno registrado). */
  calorieCycling?: CalorieCycling;
  /** v7: tamaño de lectura. */
  textSize?: 'normal' | 'grande' | 'extra';
  /** v9: modo de la app. Sin valor = estándar (entrenamiento). */
  appMode?: AppMode;
  /** v10: días habituales fuera de casa (0 = domingo … 6 = sábado). */
  outOfHomeDays?: number[];
  /** v11: meta diaria de pasos (por defecto 8.000). */
  stepsGoal?: number;
  /** v11: meta de sueño en horas (por defecto 7,5). */
  sleepGoalHours?: number;
}

export interface CalorieCycling {
  enabled: boolean;
  mode: 'kcal' | 'pct';
  /** kcal extra o porcentaje extra sobre la meta, según `mode`. */
  value: number;
}

export const DEFAULT_CALORIE_CYCLING: CalorieCycling = { enabled: false, mode: 'kcal', value: 200 };

/** v7: historial de check-ins semanales adaptativos. */
export interface CheckInRecord {
  id?: number;
  date: string;
  daysLogged: number;
  avgIntake: number;
  kgPerWeek: number;
  estimatedTdee: number;
  previousTarget: number;
  adjustment: number;
  decision: 'aplicado' | 'mantenido';
  createdAt: number;
}

export interface ReminderSettings {
  creatine: { enabled: boolean; time: string };
  water: { enabled: boolean; everyHours: 2 | 3; from: string; to: string };
  /** Opcional: perfiles anteriores no lo tienen (se completa con DEFAULT_MEAL_REMINDERS). */
  meals?: MealReminders;
}

export type MainMealStage = 'desayuno' | 'almuerzo' | 'merienda' | 'cena';
export type MealReminders = Record<MainMealStage, { enabled: boolean; time: string }>;

export const DEFAULT_MEAL_REMINDERS: MealReminders = {
  desayuno: { enabled: false, time: '08:00' },
  almuerzo: { enabled: false, time: '12:00' },
  merienda: { enabled: false, time: '17:00' },
  cena: { enabled: false, time: '21:00' },
};

export const DEFAULT_REMINDERS: ReminderSettings = {
  creatine: { enabled: false, time: '09:00' },
  water: { enabled: false, everyHours: 2, from: '09:00', to: '21:00' },
  meals: DEFAULT_MEAL_REMINDERS,
};

export const DEFAULT_WATER_GOAL_ML = 2500;

/** Valores nutricionales calculados para una cantidad concreta. */
export interface Macros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Fibra en gramos, sólo si el alimento la informa. */
  fiber?: number;
}

/** Alimento en edición (formulario, importación de API u OCR) antes de guardarse. */
export type FoodDraft = Omit<FoodItem, 'createdAt'> & { createdAt?: number };

export const MEAL_STAGES: { id: MealStage; label: string; defaultTime: string }[] = [
  { id: 'desayuno', label: 'Desayuno', defaultTime: '08:00' },
  { id: 'almuerzo', label: 'Almuerzo', defaultTime: '12:00' },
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

// ---------------------------------------------------------------------------
// v6: entrenamientos (tabla independiente; los días sin entreno no se registran)
// ---------------------------------------------------------------------------

export type WorkoutActivityId =
  | 'pesas_moderado'
  | 'pesas_vigoroso'
  | 'circuito'
  | 'hiit'
  | 'correr'
  | 'cinta_caminar'
  | 'bici_fija'
  | 'eliptico'
  | 'remo'
  | 'natacion'
  | 'futbol'
  | 'basquet'
  | 'tenis'
  | 'yoga'
  | 'estiramiento';

export interface WorkoutLog {
  id?: number;
  date: string;
  /** Hora de inicio HH:mm (opcional). */
  startTime?: string;
  activity: WorkoutActivityId;
  durationMin: number;
  /** Calorías del reloj; si no se cargaron, estimación por MET. */
  caloriesBurned: number;
  caloriesSource: 'reloj' | 'met';
  avgHr?: number;
  maxHr?: number;
  /** Esfuerzo percibido, escala de Borg CR-10 (1–10). */
  rpe: number;
  notes?: string;
  /** Registro de agua creado desde la tarjeta de recuperación (evita sumarla dos veces). */
  waterLogId?: number;
  /** Día de la rutina de este entreno (lo pone el formulario si se abrió desde "Mi rutina y cargas"). */
  routineDayId?: string;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// v9 · Modo Dieta Recetada / Estricta + medicación
// ---------------------------------------------------------------------------

export type AppMode = 'estandar' | 'recetada';

/** Grupo de alimento de una indicación (para rotar opciones permitidas). */
export type PlanGroup = 'proteina' | 'cereal' | 'verdura' | 'fruta' | 'lacteo' | 'pan' | 'huevo' | 'aceite' | 'legumbre' | 'infusion' | 'otro';

export interface PlanComponent {
  group: PlanGroup;
  /** Texto de la indicación (ej. "Carne magra", "Fideos cocidos"). */
  label: string;
  grams?: number;
  ml?: number;
  /** Opciones explícitas que dio el profesional (si las hay, se rota sólo entre ellas). */
  options?: string[];
}

/** Métodos de cocción que KCALA sabe explicar (el profesional puede limitarlos). */
export type CookingMethod = 'hervido' | 'a la plancha' | 'al horno' | 'al vapor';

export interface PlanMeal {
  id: string;
  /** Desayuno, Almuerzo, Colación, Merienda, Cena… */
  label: string;
  time?: string;
  components: PlanComponent[];
  /** Preparación paso a paso (v11.1). Sin números: la pantalla los numera. */
  cookingSteps?: string[];
  /** 'profesional' = escrita en la indicación (o corregida a mano): se muestra tal cual. 'kcala' = armada por la app. */
  cookingStepsSource?: 'profesional' | 'kcala';
}

export interface NutritionistPlan {
  id?: number;
  name: string;
  diagnosis?: string;
  /** Tope diario de sodio en mg (si lo indica). */
  sodiumMg?: number;
  noAddedSalt: boolean;
  /** Tope diario de líquidos en ml (si lo indica). */
  maxLiquidsMl?: number;
  /** Meta MÍNIMA diaria de líquidos en ml ("2 LITROS MÍNIMO"). */
  minLiquidsMl?: number;
  /** Cómo se lee la cifra de líquidos de la indicación: 'min' = meta a alcanzar, 'max' = tope (planes viejos: 'max'). */
  fluidTargetType?: 'min' | 'max';
  prohibited: string[];
  /** Alimentos que la indicación permite expresamente (v11.1; opcional, los planes viejos no lo tienen). */
  allowed?: string[];
  /** Métodos de cocción que permite la indicación (vacío o ausente = los 4 de siempre). */
  cookingMethods?: CookingMethod[];
  /** Reemplazos equivalentes que escribió el profesional ("120 g merluza ↔ 120 g pechuga sin piel"). Valen en los dos sentidos. */
  authorizedSubstitutions?: AuthorizedSubstitution[];
  /** Procesamiento obligatorio que indica el profesional (pelar, remojar, hervir y tirar el agua…), por alimento. */
  processingRules?: ProcessingRule[];
  /** Guía por grupos de alimentos (tabla "Mejor elección" / "Con moderación" / "Limitar o evitar"), tal cual la receta. */
  foodGuide?: FoodGuideGroup[];
  /** Condimentos que la receta permite expresamente (los únicos que pueden aparecer en los pasos de cocina). */
  allowedSeasonings?: string[];
  /** Porción de proteína indicada ("porción chica, tamaño de la palma de la mano"). */
  proteinPortion?: string;
  /** Reglas generales de la guía (las de arriba de la tabla), textuales. */
  generalRules?: string[];
  /** Bloque "Tus indicaciones personales". */
  personal?: PersonalIndications;
  /** La persona eligió sumar a los platos los alimentos "Con moderación / Con cuidado" (con su condición). Por defecto, no. */
  includeModeration?: boolean;
  /** Colación de media mañana (v11.5): se suma sola salvo que la persona la saque (false). */
  snack?: boolean;
  /** Lista de compras: productos ya comprados ("aaaa-mm-dd|clave", la fecha es el inicio de la semana). */
  shoppingChecked?: string[];
  meals: PlanMeal[];
  notes?: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PlanDishItem {
  group: PlanGroup;
  label: string;
  food: string;
  grams?: number;
  ml?: number;
  /** Si se cambió por un equivalente del médico: lo que había antes (para poder volver). */
  substitutedFrom?: { food: string; grams?: number; ml?: number };
}

/** Alimento "Con moderación / Con cuidado" de la guía, con la condición exacta ("hasta 1 porción por día"). */
export interface GuideModeration {
  food: string;
  condition: string;
}

/** Alimento "Limitar o evitar" de la guía, con el motivo si la receta lo da ("tiene potasio"). */
export interface GuideAvoid {
  food: string;
  reason?: string;
}

/** Una fila de la tabla de la guía clínica por grupos de alimentos. */
export interface FoodGuideGroup {
  /** Nombre del grupo tal cual la receta ("Verduras y hortalizas"). */
  group: string;
  /** "Mejor elección". */
  allowed: string[];
  /** "Con moderación / Con cuidado". */
  conditionalOrModeration: GuideModeration[];
  /** "Limitar o evitar". */
  avoid: GuideAvoid[];
  /** Nota de la profesional para ese grupo, si la hay. */
  note?: string;
}

export type NutrientRestriction = 'sin-restriccion' | 'restringido';

/** "Tus indicaciones personales" (campos impresos o completados a mano). */
export interface PersonalIndications {
  /** Texto de líquidos tal cual ("2 LITROS MINIMO"). */
  liquidsText?: string;
  potassium?: NutrientRestriction;
  phosphorus?: NutrientRestriction;
  nextControl?: string;
  other?: string[];
}

/**
 * Procesamiento obligatorio escrito por el profesional para ciertos alimentos (ej. dieta renal / baja en potasio):
 * "papa y batata peladas, en cubos chicos, hervidas en abundante agua; tirar el agua y volver a hervir".
 */
export interface ProcessingRule {
  /** Alimentos o grupos a los que se aplica, como los escribió el profesional ("papa", "tomate", "verduras", "carnes"). */
  foods: string[];
  /** Pelar por completo. */
  peel?: boolean;
  /** Quitar todas las semillas. */
  removeSeeds?: boolean;
  /** Cortar en trozos chicos (más superficie de contacto con el agua). */
  smallCuts?: boolean;
  /** Remojo previo en agua (que se tira). */
  soak?: boolean;
  soakHours?: number;
  /** Hervir en abundante agua y tirar TODA el agua de cocción (nunca para sopas, salsas ni purés). */
  boilDiscard?: boolean;
  /** Segundo hervor en agua limpia (también se tira). */
  doubleBoil?: boolean;
  /** Cocciones que el profesional no permite para estos alimentos. */
  avoidMethods?: CookingMethod[];
  /** Tampoco microondas directo. */
  avoidMicrowave?: boolean;
  /** Texto original de la indicación (se muestra tal cual). */
  text?: string;
}

/** Reemplazo equivalente autorizado por el profesional. */
export interface AuthorizedSubstitution {
  from: string;
  fromGrams?: number;
  fromMl?: number;
  to: string;
  toGrams?: number;
  toMl?: number;
}

export type ToleranceSymptom = 'no-cayo-bien' | 'nauseas' | 'acidez';

/** "No cayó bien / Náuseas / Acidez" marcado en una comida del plan (v11.1, tabla toleranceLogs). */
export interface ToleranceLog {
  id?: number;
  date: string;
  mealId: string;
  mealLabel: string;
  dishName: string;
  symptom: ToleranceSymptom;
  note?: string;
  createdAt: number;
}

export interface PlanDish {
  mealId: string;
  mealLabel: string;
  time?: string;
  name: string;
  items: PlanDishItem[];
  tip: string;
  seed: number;
  /** Método de cocción elegido para el plato (v11.1). */
  method?: CookingMethod;
  /** Hora (HH:mm) en que se marcó como comido. */
  eatenAt?: string;
  /** Condimentos elegidos de la guía para este plato (v11.5): los pasos usan sólo estos. */
  seasonings?: string[];
  /** Comida opcional (la colación): cuenta para el cumplimiento sólo si se comió (v11.5). */
  optional?: boolean;
  /** "Hoy no hice colación" (v11.5): no cuenta para el cumplimiento. */
  skipped?: boolean;
  /** Armado a mano con el armador (sólo alimentos autorizados) (v11.5). */
  custom?: boolean;
}

/** Un alimento elegido en el armador de comidas (sólo de la guía del plan activo). */
export interface BuilderPick {
  food: string;
  grams?: number;
}

/** "Mis combinaciones favoritas del plan" (v11.5, tabla planFavorites). */
export interface PlanFavorite {
  id?: number;
  planId: number;
  name: string;
  picks: BuilderPick[];
  createdAt: number;
}

/** Estado del día según la suma de lo comido contra los topes del médico (v11.6). */
export type DayBalanceStatus = 'dentro' | 'limite' | 'fuera-guia' | 'exceso';

/** Alimento o comida cargada a mano en Dieta Recetada (v11.6, tabla clinicalExtras): "Ensure", "2 tutucas". */
export interface ClinicalExtra {
  id?: number;
  date: string;
  /** Comida del día a la que se sumó (id del plan, "colacion") o "extra". */
  mealId: string;
  mealLabel: string;
  /** Tal como lo escribió o lo eligió del buscador. */
  text: string;
  /** Si salió de la base de alimentos. */
  foodId?: number;
  /** Semáforo de la guía al cargarlo (queda en el historial). */
  status: 'permitido' | 'moderacion' | 'procesamiento' | 'prohibido' | 'no-figura';
  /** Planificado para hoy, todavía sin comer (modo simulación). */
  planned?: boolean;
  createdAt: number;
}

/** Menú generado de un día (se guarda para que no cambie al recargar). */
export interface PlanDay {
  /** Último balance del día con lo comido (v11.6): para el historial y el resumen para el médico. */
  balance?: { status: DayBalanceStatus; issues: string[]; updatedAt: number };
  id?: number;
  date: string;
  planId: number;
  dishes: PlanDish[];
}

export interface Medication {
  id?: number;
  name: string;
  /** Dosis (ej. "1 comprimido de 50 mg"). */
  dose: string;
  instructions?: string;
  /** Horarios diarios HH:mm. */
  times: string[];
  notify: boolean;
  active: boolean;
  createdAt: number;
}

export type MedicationStatus = 'tomado' | 'omitido';

export interface MedicationLog {
  id?: number;
  medicationId: number;
  date: string;
  /** Horario programado (HH:mm) al que corresponde la toma. */
  time: string;
  status: MedicationStatus;
  /** Hora real (HH:mm) en que se marcó. */
  takenAt?: string;
  updatedAt: number;
}

export type WellbeingFeeling = 'bien' | 'cansancio' | 'molestia';

export interface WellbeingLog {
  id?: number;
  date: string;
  feeling: WellbeingFeeling;
  note?: string;
  createdAt: number;
  /** v12: etiquetas de ánimo/energía detectadas ("mucha energía", "estresado"…). */
  moods?: string[];
}

/** v12: caché offline de resultados de Open Food Facts / USDA (búsquedas y códigos de barras). */
export interface OnlineFoodCache {
  id?: number;
  /** "off-<código>" / "usda-<fdcId>". */
  key: string;
  query: string;
  barcode?: string;
  sourceLabel: 'Open Food Facts' | 'USDA';
  draft: Omit<FoodItem, 'createdAt' | 'id'>;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// v10 · Sistema Escalera y días fuera de casa
// ---------------------------------------------------------------------------

/** Marcas de un día puntual (una fila por fecha). */
export interface DayFlag {
  id?: number;
  date: string;
  /** El usuario pausó el ajuste del Sistema Escalera para este día. */
  ladderPaused?: boolean;
  /** "Hoy estoy fuera de casa 🎒" (además de los días habituales del perfil). */
  outOfHome?: boolean;
}

// ---------------------------------------------------------------------------
// v11 · Rutina de gimnasio, cargas, pasos y sueño
// ---------------------------------------------------------------------------

export interface RoutineExercise {
  id: string;
  /** Orden original de la hoja (0, 1, 2…). */
  orderIndex: number;
  name: string;
  sets: number;
  /** Repeticiones tal como figuran ("10", "8-12", "al fallo"). */
  reps: string;
  restSeconds?: number;
  notes?: string;
}

export interface RoutineDay {
  id: string;
  /** Ej. "Día 1 - Lunes: Pecho y Tríceps". */
  dayName: string;
  exercises: RoutineExercise[];
}

export interface WorkoutRoutine {
  id?: number;
  name: string;
  days: RoutineDay[];
  source: 'pdf' | 'fotos' | 'manual';
  createdAt: number;
  updatedAt: number;
}

/** Marca de un ejercicio en una fecha (una por ejercicio y día; se actualiza si se vuelve a guardar). */
export interface ExerciseLog {
  id?: number;
  date: string;
  /** Nombre normalizado: el historial sobrevive si se vuelve a cargar la rutina. */
  exerciseKey: string;
  exerciseName: string;
  weightKg: number;
  reps: number;
  routineDayId?: string;
  /** Nota opcional de esa marca ("la última serie costó", "con agarre cerrado"). Sin índice: no cambia el esquema. */
  notes?: string;
  createdAt: number;
}

export interface DailySteps {
  id?: number;
  date: string;
  steps: number;
  source: 'manual' | 'reloj';
  updatedAt: number;
}

/** Sueño de la noche que termina en `date` (el día en que te despertás). */
export interface DailySleep {
  id?: number;
  date: string;
  hours: number;
  source: 'manual' | 'reloj';
  updatedAt: number;
}
