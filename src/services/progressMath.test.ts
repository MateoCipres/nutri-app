import { describe, expect, it } from 'vitest';
import {
  buildRecipeIngredient,
  buildWeeklySummary,
  dayStatus,
  formatSupplementAmount,
  getWeekDays,
  macroDistribution,
  planWaterAdjustment,
  scaleRecipe,
  sumRecipeIngredients,
  supplementQuickAmounts,
} from './progressMath';
import type { FoodItem, MealEntry, SavedRecipe } from '../types/nutrition';

const food = (id: number, name: string, baseAmount: number, calories: number, protein: number, carbs: number, fat: number): FoodItem => ({
  id,
  name,
  unitType: 'g',
  baseAmount,
  calories,
  protein,
  carbs,
  fat,
  portions: [],
  source: 'manual',
  createdAt: 0,
});

const banana = food(2, 'Banana', 100, 89, 1.1, 22.8, 0.3);
const leche = { ...food(4, 'Leche descremada', 200, 68, 6.6, 9.6, 0.2), unitType: 'ml' as const };
const mani = food(1, 'Pasta de maní', 15, 89, 4.1, 2.1, 7.5);

describe('Comidas combinadas', () => {
  const ingredients = [
    buildRecipeIngredient(banana, 120, '1 banana mediana'),
    buildRecipeIngredient(leche, 250, '1 vaso'),
    buildRecipeIngredient(mani, 15, '1 cucharada'),
  ];

  it('cada ingrediente usa la fórmula proporcional', () => {
    expect(ingredients[0]).toMatchObject({ calories: 107, protein: 1.3, carbs: 27.4, fat: 0.4, totalGramsOrMl: 120 });
    expect(ingredients[1]).toMatchObject({ calories: 85, protein: 8.3, carbs: 12, fat: 0.3 });
    expect(ingredients[2]).toMatchObject({ calories: 89, protein: 4.1 });
  });

  it('Batido Energético Base suma los 3 ingredientes', () => {
    expect(sumRecipeIngredients(ingredients)).toEqual({
      totalCalories: 281,
      totalProtein: 13.7,
      totalCarbs: 41.5,
      totalFat: 8.2,
      totalGramsOrMl: 385,
    });
  });

  it('multiplicador de porción', () => {
    const recipe: SavedRecipe = { name: 'Batido', ingredients, ...sumRecipeIngredients(ingredients), createdAt: 0 };
    const half = scaleRecipe(recipe, 0.5);
    expect(half.macros).toEqual({ calories: 141, protein: 6.8, carbs: 20.8, fat: 4.1 });
    expect(half.ingredients[2].totalGramsOrMl).toBe(7.5);
    expect(scaleRecipe(recipe, 2).macros.calories).toBe(562);
    expect(scaleRecipe(recipe, 0).macros.calories).toBe(0);
  });
});

describe('Agua', () => {
  const logs = [
    { id: 1, date: 'd', time: '09:00', ml: 500 },
    { id: 2, date: 'd', time: '12:00', ml: 250 },
    { id: 3, date: 'd', time: '18:00', ml: 1000 },
  ];
  it('subir el total agrega la diferencia', () => {
    expect(planWaterAdjustment(logs, 2500)).toEqual({ add: 750, updates: [], deletes: [] });
  });
  it('bajar el total descuenta desde la toma más reciente', () => {
    expect(planWaterAdjustment(logs, 1000)).toEqual({ updates: [{ id: 3, ml: 250 }], deletes: [] });
    expect(planWaterAdjustment(logs, 500)).toEqual({ updates: [], deletes: [3, 2] });
    expect(planWaterAdjustment(logs, 400)).toEqual({ updates: [{ id: 1, ml: 400 }], deletes: [3, 2] });
    expect(planWaterAdjustment(logs, 0)).toEqual({ updates: [], deletes: [3, 2, 1] });
  });
  it('sin cambios', () => {
    expect(planWaterAdjustment(logs, 1750)).toEqual({ updates: [], deletes: [] });
  });
});

describe('Suplementos', () => {
  it('cantidades rápidas', () => {
    expect(supplementQuickAmounts({ defaultAmount: 5, unit: 'g' })).toEqual([2.5, 5, 10]);
    expect(supplementQuickAmounts({ defaultAmount: 1, unit: 'cápsula' })).toEqual([1, 2]);
  });
  it('formato', () => {
    expect(formatSupplementAmount(5, 'g')).toBe('5 g');
    expect(formatSupplementAmount(1, 'cápsula')).toBe('1 cápsula');
    expect(formatSupplementAmount(2, 'cápsula')).toBe('2 cápsulas');
  });
});

describe('Progreso', () => {
  it('semana de lunes a domingo', () => {
    // 2026-12-02 es miércoles
    expect(getWeekDays('2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    // domingo pertenece a la semana que empezó el lunes anterior
    expect(getWeekDays('2026-12-06')[0]).toBe('2026-11-30');
  });

  it('estado del día (±150 kcal)', () => {
    expect(dayStatus(2150, 2000, true)).toBe('ok');
    expect(dayStatus(1850, 2000, true)).toBe('ok');
    expect(dayStatus(2151, 2000, true)).toBe('off');
    expect(dayStatus(0, 2000, false)).toBe('empty');
  });

  it('distribución de macros por energía', () => {
    const d = macroDistribution({ calories: 0, protein: 100, carbs: 200, fat: 50 });
    expect(d.map((x) => x.percent)).toEqual([24, 48, 27]);
    expect(macroDistribution({ calories: 0, protein: 0, carbs: 0, fat: 0 }).every((x) => x.percent === 0)).toBe(true);
  });

  it('resumen semanal: promedios, balance acumulado y adherencia', () => {
    const week = getWeekDays('2026-12-02');
    const entry = (date: string, calories: number, protein: number): MealEntry => ({
      date,
      stage: 'almuerzo',
      time: '13:00',
      foodId: 1,
      foodName: 'x',
      portionLabel: '1',
      quantityMultiplier: 1,
      totalGramsOrMl: 100,
      calories,
      protein,
      carbs: 0,
      fat: 0,
    });
    const s = buildWeeklySummary({
      weekDays: week,
      today: '2026-12-02',
      entries: [entry('2026-11-30', 1800, 100), entry('2026-12-01', 2100, 120), entry('2026-12-02', 1500, 80)],
      waterLogs: [
        { date: '2026-11-30', time: '10:00', ml: 2000 },
        { date: '2026-12-01', time: '10:00', ml: 3000 },
      ],
      supplements: [{ id: 1, name: 'Creatina', defaultAmount: 5, unit: 'g', active: true, createdAt: 0 }],
      supplementLogs: [
        { date: '2026-11-30', supplementId: 1, time: '09:00', amountTaken: 5 },
        { date: '2026-12-01', supplementId: 1, time: '09:00', amountTaken: 5 },
      ],
      targetCalories: 2000,
      tdee: 2400,
    });
    expect(s.daysWithRecords).toBe(3);
    expect(s.avgCalories).toBe(1800);
    expect(s.avgProtein).toBe(100);
    expect(s.avgWaterMl).toBe(2500);
    expect(s.accumulatedBalance).toBe(-1800);
    expect(s.days.map((d) => d.status)).toEqual(['off', 'ok', 'off', 'empty', 'empty', 'empty', 'empty']);
    expect(s.adherence).toEqual([{ supplementId: 1, name: 'Creatina', daysTaken: 2, daysCounted: 3 }]);
  });
});
