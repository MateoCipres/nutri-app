import { describe, expect, it } from 'vitest';
import {
  analyzeWorkout,
  carbFoodSuggestions,
  extraWaterMl,
  fromMinutes,
  mergeWorkoutBurn,
  metCalories,
  planDaySchedule,
  postWorkoutTargets,
  preWorkoutGuide,
  proteinFoodSuggestions,
  recipeAndSupplementSuggestions,
  recommendRest,
  sessionLoad,
  tanakaHrMax,
  toMinutes,
  zoneFromHrPct,
  zoneFromRpe,
} from './workoutMath';
import { averageRealDelta, buildGoalDots, computeGoalJourney, generateYesterdayFeedback, isDayOnTarget, type DayTotals } from './goalProgressMath';
import type { FoodItem, SavedRecipe, Supplement } from '../types/nutrition';
import { SWEETENER_MAX_G } from './workoutMath';
import { DEFAULT_STAGE_TIMES, defaultTimeForStage } from '../utils/helpers';

const food = (id: number, name: string, calories: number, protein: number, carbs: number, fat: number): FoodItem => ({
  id,
  name,
  unitType: 'g',
  baseAmount: 100,
  calories,
  protein,
  carbs,
  fat,
  portions: [],
  source: 'manual',
  createdAt: 0,
});

describe('Frecuencia cardíaca (Tanaka / ACSM)', () => {
  it('FCmáx = 208 − 0,7 × edad', () => {
    expect(tanakaHrMax(25)).toBe(191); // 208 − 17,5 = 190,5
    expect(tanakaHrMax(40)).toBe(180);
  });
  it('zonas ACSM por %FCmáx', () => {
    expect([50, 57, 63, 64, 76, 77, 95, 96].map(zoneFromHrPct)).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
  });
  it('zona por esfuerzo percibido cuando no hay FC', () => {
    expect([1, 3, 5, 7, 9].map(zoneFromRpe)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('Gasto y carga', () => {
  it('kcal por MET = MET × kg × horas', () => {
    expect(metCalories(6, 80, 60)).toBe(480);
    expect(metCalories(3.5, 70, 90)).toBe(368); // 367,5
  });
  it('carga de Foster = esfuerzo × minutos', () => {
    expect(sessionLoad(7, 60)).toBe(420);
  });
  it('agua extra ≈ 1,2 ml por kcal, redondeada a 50 ml', () => {
    expect(extraWaterMl(500)).toBe(600);
    expect(extraWaterMl(333)).toBe(400); // 399,6
    expect(extraWaterMl(-10)).toBe(0);
  });
});

describe('Descanso recomendado', () => {
  it('cardio liviano y corto: 12–24 h', () => {
    expect(recommendRest({ zone: 1, load: 90, kind: 'cardio', rpe: 3 }).label).toBe('12–24 h');
  });
  it('zona moderada: 24–36 h', () => {
    expect(recommendRest({ zone: 2, load: 200, kind: 'cardio', rpe: 5 }).label).toBe('24–36 h');
  });
  it('la carga alta sube la ventana aunque la zona sea moderada', () => {
    expect(recommendRest({ zone: 2, load: 500, kind: 'cardio', rpe: 5 }).label).toBe('48 h');
    expect(recommendRest({ zone: 2, load: 750, kind: 'cardio', rpe: 5 }).label).toBe('48–72 h');
  });
  it('fuerza: mínimo 48 h (ACSM), 48–72 h si fue al límite', () => {
    expect(recommendRest({ zone: 1, load: 180, kind: 'fuerza', rpe: 6 }).label).toBe('48 h');
    expect(recommendRest({ zone: 3, load: 540, kind: 'fuerza', rpe: 9 }).label).toBe('48–72 h');
  });
  it('analyzeWorkout usa la FC promedio para la zona', () => {
    const a = analyzeWorkout({ activity: 'correr', durationMin: 45, caloriesBurned: 520, avgHr: 160, maxHr: 182, rpe: 7 }, { age: 30, weightKg: 75 });
    expect(a.hrMax).toBe(187);
    expect(a.avgPct).toBe(86);
    expect(a.zone).toBe(3);
    expect(a.zoneSource).toBe('fc');
    expect(a.rest.label).toBe('48 h');
    expect(a.waterMl).toBe(600); // 624 → 600
    expect(a.post.protein).toEqual({ min: 23, max: 30 });
  });
});

describe('Nutrición post y pre entreno', () => {
  it('proteína 0,3–0,4 g/kg y carbohidratos 0,5–1,2 g/kg', () => {
    const t = postWorkoutTargets(80, 3);
    expect(t.protein).toEqual({ min: 24, max: 32 });
    expect(t.carbs).toEqual({ min: 40, max: 96 });
    expect(t.suggestedCarbs).toBe(80);
    expect(postWorkoutTargets(80, 1).suggestedCarbs).toBe(40);
    expect(postWorkoutTargets(80, 4).suggestedCarbs).toBe(96);
  });
  it('guía pre según tiempo disponible', () => {
    expect(preWorkoutGuide(80, 'largo').carbs).toEqual({ min: 80, max: 160 });
    expect(preWorkoutGuide(80, 'corto').carbs).toEqual({ min: 24, max: 40 });
    expect(preWorkoutGuide(80, 'corto').protein).toBeNull();
  });
  it('sugiere alimentos reales de la base con la cantidad justa', () => {
    const foods = [
      food(1, 'Pechuga de pollo', 165, 31, 0, 3.6),
      food(2, 'Arroz blanco cocido', 130, 2.7, 28, 0.3),
      food(3, 'Maní', 567, 26, 16, 49),
      food(4, 'Banana', 89, 1.1, 23, 0.3),
    ];
    const prot = proteinFoodSuggestions(foods, 31);
    expect(prot.map((p) => p.name)).toEqual(['Pechuga de pollo']);
    expect(prot[0].amountLabel).toBe('100 g');
    const carbs = carbFoodSuggestions(foods, 56);
    expect(carbs.map((c) => c.name)).toEqual(['Arroz blanco cocido', 'Banana']);
    expect(carbs[0].amountLabel).toBe('200 g');
    expect(carbs[0].carbs).toBe(56);
  });
  it('incluye proteína en polvo activa y recetas cercanas a la meta', () => {
    const whey = { id: 1, name: 'Whey', defaultAmount: 30, unit: 'g', active: true, createdAt: 0, macrosPerServing: { calories: 120, protein: 24, carbs: 3, fat: 1 } } as Supplement;
    const recipe = { id: 2, name: 'Bowl de pollo', ingredients: [], totalCalories: 600, totalProtein: 40, totalCarbs: 70, totalFat: 12, totalGramsOrMl: 450, createdAt: 0 } as SavedRecipe;
    const list = recipeAndSupplementSuggestions([recipe], [whey], 28, 60);
    expect(list.map((x) => x.kind)).toEqual(['suplemento', 'receta']);
  });
});

describe('Planificador de horarios', () => {
  it('convierte horas', () => {
    expect(toMinutes('18:30')).toBe(1110);
    expect(fromMinutes(1110)).toBe('18:30');
  });
  it('respeta 3–4 h entre comidas, 2 h tras comida pesada y post dentro de 2 h', () => {
    const s = planDaySchedule({ breakfast: '08:00', gymStart: '18:00', gymDurationMin: 90 });
    expect(s.feasible).toBe(true);
    const meals = s.items.filter((i) => i.kind === 'meal');
    for (let i = 1; i < meals.length; i++) {
      const gap = meals[i].start - meals[i - 1].start;
      expect(gap).toBeGreaterThanOrEqual(180);
      expect(gap).toBeLessThanOrEqual(240);
    }
    const gym = s.items.find((i) => i.kind === 'gym')!;
    for (const m of meals) {
      if (m.start < gym.start) expect(gym.start - m.start).toBeGreaterThanOrEqual(m.heavy ? 120 : 30);
      else expect(m.start).toBeGreaterThanOrEqual(gym.end!);
    }
    const post = meals.find((m) => m.tag === 'post');
    expect(post).toBeDefined();
    expect(post!.start - gym.end!).toBeLessThanOrEqual(120);
    expect(s.checks.every((c) => c.ok)).toBe(true);
  });
  it('gimnasio al mediodía: el almuerzo queda después o 2 h antes', () => {
    const s = planDaySchedule({ breakfast: '07:00', gymStart: '12:00', gymDurationMin: 60 });
    const almuerzo = s.items.find((i) => i.id === 'almuerzo')!;
    expect(almuerzo.start >= toMinutes('13:00') || almuerzo.start <= toMinutes('10:00')).toBe(true);
  });
  it('entreno antes del desayuno: avisa que es en ayunas', () => {
    const s = planDaySchedule({ breakfast: '09:00', gymStart: '06:30', gymDurationMin: 60 });
    expect(s.items[0].kind).toBe('gym');
    expect(s.tips.some((t) => t.includes('ayunas'))).toBe(true);
  });
});

describe('Integración con el balance (aislamiento)', () => {
  it('un entreno sin comidas ese día no crea un día registrado', () => {
    const byDate = new Map<string, DayTotals>([['2026-12-01', { calories: 2500, protein: 140, burned: 0 }]]);
    const merged = mergeWorkoutBurn(byDate, [
      { date: '2026-12-01', caloriesBurned: 300 },
      { date: '2026-12-01', caloriesBurned: 100 },
      { date: '2026-11-30', caloriesBurned: 500 },
    ]);
    expect(merged.get('2026-12-01')!.burned).toBe(400);
    expect(merged.has('2026-11-30')).toBe(false);
    expect(byDate.get('2026-12-01')!.burned).toBe(0); // no muta el original
  });
  it('días sin entreno no cambian: mismo resultado que antes', () => {
    const t: DayTotals = { calories: 3000, protein: 130, burned: 0 };
    expect(isDayOnTarget(t, 3000, 130)).toBe(true);
    expect(isDayOnTarget({ ...t, calories: 3200 }, 3000, 130)).toBe(false);
    expect(isDayOnTarget({ ...t, calories: 2800 }, 3000, 130)).toBe(false);
  });
  it('con entreno se puede comer lo quemado, pero no es obligatorio', () => {
    expect(isDayOnTarget({ calories: 3000, protein: 130, burned: 500 }, 3000, 130)).toBe(true);
    expect(isDayOnTarget({ calories: 3500, protein: 130, burned: 500 }, 3000, 130)).toBe(true);
    expect(isDayOnTarget({ calories: 3700, protein: 130, burned: 500 }, 3000, 130)).toBe(false);
  });
  it('lo quemado entra al balance real de la cuenta regresiva', () => {
    const days: DayTotals[] = [
      { calories: 2500, protein: 0, burned: 0 },
      { calories: 2500, protein: 0, burned: 600 },
      { calories: 2500, protein: 0, burned: 0 },
    ];
    expect(averageRealDelta(days, 2500)).toEqual({ avgDelta: -200, days: 3 });
    const j = computeGoalJourney({ goalStartDate: '2026-12-01', goalStartWeightKg: 80, targetWeightKg: 78, currentWeightKg: 80, dailyCaloricDelta: -200, today: '2026-12-02' });
    expect(j.daysRemaining).toBe(77); // 2 kg × 7700 / 200
    const { dots } = buildGoalDots({ journey: j, goalStartDate: '2026-12-01', today: '2026-12-02', totalsByDate: new Map(), targetCalories: 2100, targetProtein: 150 });
    expect(dots[0].status).toBe('missed'); // sin comidas = sin registro, haya o no entreno
  });
  it('el resumen de ayer muestra el entreno y amplía el límite en déficit', () => {
    const f = generateYesterdayFeedback({
      yesterday: { hasEntries: true, calories: 2400, protein: 160, waterMl: 3000, burned: 450 },
      hasHistoryBefore: true,
      goalType: 'deficit',
      targetCalories: 2100,
      targetProtein: 150,
      waterGoalMl: 2500,
      daysRemaining: 60,
      targetWeightKg: 75,
    });
    expect(f.scenario).toBe('A');
    expect(f.pills).toContain('Entreno: −450 kcal');
    expect(f.pills.at(-1)).toBe('+1 día ganado');
  });
});

describe('Endulzantes en sugerencias de carbohidratos', () => {
  const foods = [
    food(1, 'Miel pura', 305, 0.5, 82.5, 0),
    food(2, 'Avena arrollada', 380, 13, 67.5, 7),
    food(3, 'Banana', 89, 1.1, 23, 0.3),
    food(4, 'Azúcar', 387, 0, 100, 0),
  ];
  it('la miel nunca pasa de 1 porción (20 g) y va como complemento, al final', () => {
    const list = carbFoodSuggestions(foods, 74);
    const miel = list.find((f) => /miel|azúcar/i.test(f.name))!;
    expect(miel.amountLabel).toBe(`${SWEETENER_MAX_G} g (complemento)`);
    expect(list.at(-1)).toBe(miel);
    expect(list.filter((f) => /miel|azúcar/i.test(f.name))).toHaveLength(1);
    expect(list[0].name).toBe('Avena arrollada');
  });
  it('si sólo hay endulzantes, igual respeta el tope', () => {
    const list = carbFoodSuggestions([foods[0]], 90);
    expect(list).toHaveLength(1);
    expect(list[0].carbs).toBeLessThanOrEqual(17);
  });
  it('prioriza un licuado o receta guardada que cubra los carbohidratos', () => {
    const batido = { id: 9, name: 'Batido Energético Base', ingredients: [], totalCalories: 300, totalProtein: 12, totalCarbs: 45, totalFat: 9, totalGramsOrMl: 385, createdAt: 0 } as SavedRecipe;
    expect(carbFoodSuggestions(foods, 60, 3, [batido])[0].name).toBe('Batido Energético Base');
  });
});

describe('Hora por defecto según la etapa', () => {
  const late = new Date(2026, 11, 2, 23, 40);
  it('desayuno 08:00, almuerzo 12:00, merienda 17:00, cena 21:00 aunque se cargue a las 23:40', () => {
    expect(['desayuno', 'almuerzo', 'merienda', 'cena'].map((s) => defaultTimeForStage(s as 'cena', late))).toEqual(['08:00', '12:00', '17:00', '21:00']);
    expect(DEFAULT_STAGE_TIMES.merienda).toBe('17:00');
  });
  it('snack usa la hora actual', () => {
    expect(defaultTimeForStage('snack', late)).toBe('23:40');
  });
  it('si el usuario configuró horarios propios, se usan', () => {
    expect(defaultTimeForStage('almuerzo', late, { almuerzo: '13:30' })).toBe('13:30');
    expect(defaultTimeForStage('cena', late, { cena: 'mal' })).toBe('21:00');
  });
});
