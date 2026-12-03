import { describe, expect, it } from 'vitest';
import { trendWeights, weeklyCheckIn, type CheckInInput } from './adaptiveMetabolism';
import { cloneEntries, findHabitualMeal } from './habitSuggestions';
import { decodeFoodShare, encodeFoodShare, foodShareUrl } from './foodShare';
import { applyCalorieCycling, calculateMacrosForGrams, cyclingExtra, fiberTargetFor, sumMacros } from '../services/nutritionMath';
import { parseNutritionText } from '../services/ocrService';
import { shiftDateKey } from './helpers';
import type { MealEntry } from '../types/nutrition';

describe('Peso de tendencia (EMA)', () => {
  it('arranca en el primer peso y suaviza los saltos de agua', () => {
    const t = trendWeights([
      { date: '2026-12-01', weightKg: 80 },
      { date: '2026-12-02', weightKg: 81.5 }, // pico de retención
      { date: '2026-12-03', weightKg: 80 },
    ]);
    expect(t[0].trendKg).toBe(80);
    expect(t[1].trendKg).toBe(80.15); // 80 + 0,1 × 1,5
    expect(t[2].trendKg).toBeCloseTo(80.14, 2);
  });
  it('con huecos de días el peso nuevo pesa más (1 − 0,9^N)', () => {
    const t = trendWeights([
      { date: '2026-12-01', weightKg: 80 },
      { date: '2026-12-08', weightKg: 79 },
    ]);
    expect(t[1].trendKg).toBeCloseTo(80 - (1 - 0.9 ** 7), 2);
  });
  it('ordena por fecha e ignora pesos inválidos', () => {
    expect(trendWeights([{ date: '2026-12-05', weightKg: 70 }, { date: '2026-12-01', weightKg: 0 }, { date: '2026-12-02', weightKg: 71 }]).map((p) => p.date)).toEqual(['2026-12-02', '2026-12-05']);
  });
});

describe('Check-in semanal adaptativo', () => {
  const today = '2026-12-14';
  const days = (n: number, kcal: number) => Array.from({ length: n }, (_, i) => ({ date: shiftDateKey(today, -i), calories: kcal }));
  const base: CheckInInput = {
    today,
    intakeByDay: days(12, 2100),
    weights: [],
    currentTarget: 2100,
    formulaTdee: 2500, // la meta planea −400 kcal/día
    tmb: 1700,
  };
  /** Peso diario que baja `kgPerWeek` desde 30 días atrás (así la tendencia ya está asentada). */
  const losing = (kgPerWeek: number) => Array.from({ length: 31 }, (_, i) => ({ date: shiftDateKey(today, i - 30), weightKg: 80 + (kgPerWeek / 7) * (i - 30) }));

  it('exige 7 días con comidas y 2 pesajes en las últimas 2 semanas', () => {
    expect(weeklyCheckIn({ ...base, intakeByDay: days(6, 2000), weights: losing(-0.4) })).toMatchObject({ available: false, reason: 'pocos-dias' });
    expect(weeklyCheckIn({ ...base, weights: [{ date: today, weightKg: 80 }] })).toMatchObject({ available: false, reason: 'pocos-pesajes' });
    expect(weeklyCheckIn({ ...base, weights: losing(-0.4), lastCheckInDate: shiftDateKey(today, -3) })).toMatchObject({ available: false, reason: 'ya-hecho' });
  });
  it('si el peso baja al ritmo planeado, mantiene la meta', () => {
    // −400 kcal/día ≈ −0,36 kg/semana
    const r = weeklyCheckIn({ ...base, weights: losing(-(400 * 7) / 7700) });
    expect(r).toMatchObject({ available: true, status: 'en-ritmo', adjustment: 0, suggestedTarget: 2100 });
    if (r.available) expect(Math.abs(r.estimatedTdee - 2500)).toBeLessThan(100);
  });
  it('si el peso no baja, el gasto real es menor: baja la meta como máximo 200 kcal', () => {
    const r = weeklyCheckIn({ ...base, weights: losing(0) });
    expect(r).toMatchObject({ available: true, status: 'ajustar', adjustment: -200, suggestedTarget: 1900 });
    if (r.available) expect(r.estimatedTdee).toBe(2100);
  });
  it('si baja demasiado rápido, sube la meta (también con tope)', () => {
    const r = weeklyCheckIn({ ...base, weights: losing(-1) });
    expect(r).toMatchObject({ available: true, status: 'ajustar', adjustment: 200, suggestedTarget: 2300 });
  });
  it('nunca propone menos que la tasa metabólica basal', () => {
    const r = weeklyCheckIn({ ...base, currentTarget: 1750, intakeByDay: days(12, 1750), formulaTdee: 2150, weights: losing(0) });
    expect(r).toMatchObject({ available: true, suggestedTarget: 1700, adjustment: -50, flooredAtTmb: true });
  });
});

describe('Comida habitual por etapa', () => {
  let id = 1;
  const e = (date: string, stage: MealEntry['stage'], foodName: string, calories: number, extra: Partial<MealEntry> = {}): MealEntry => ({
    id: id++,
    date,
    stage,
    time: '08:00',
    foodId: 1,
    foodName,
    portionLabel: '1 porción',
    quantityMultiplier: 1,
    totalGramsOrMl: 100,
    calories,
    protein: 1,
    carbs: 1,
    fat: 1,
    ...extra,
  });
  const today = '2026-12-14';
  const data = [
    e('2026-12-13', 'desayuno', 'Avena', 300),
    e('2026-12-13', 'desayuno', 'Banana', 90),
    e('2026-12-12', 'desayuno', 'banana', 100),
    e('2026-12-12', 'desayuno', 'Avena', 280),
    e('2026-12-11', 'desayuno', 'Tostadas', 200),
    e('2026-12-10', 'desayuno', 'Tostadas', 200),
    e('2026-12-09', 'desayuno', 'Tostadas', 200),
    e('2026-11-20', 'desayuno', 'Tostadas', 200), // fuera de los 14 días
    e('2026-12-13', 'almuerzo', 'Milanesa', 500),
    e('2026-12-12', 'desayuno', 'Creatina', 0, { supplementLogId: 9 }),
  ];
  it('elige la combinación más repetida (3 veces tostadas > 2 veces avena+banana)', () => {
    const h = findHabitualMeal(data, 'desayuno', today)!;
    expect(h).toMatchObject({ timesSeen: 3, names: ['Tostadas'], calories: 200 });
  });
  it('empate: gana la más reciente; ignora suplementos y mayúsculas', () => {
    const h = findHabitualMeal(data.filter((x) => x.foodName !== 'Tostadas' || x.date === '2026-12-11'), 'desayuno', today)!;
    expect(h.timesSeen).toBe(2);
    expect(h.entries.map((x) => x.date)).toEqual(['2026-12-13', '2026-12-13']);
    expect(h.calories).toBe(390);
  });
  it('sin repetición (o el mismo día que se mira) no sugiere nada', () => {
    expect(findHabitualMeal(data, 'almuerzo', today)).toBeNull();
    expect(findHabitualMeal(data, 'desayuno', '2026-12-10')).toBeNull();
  });
  it('copiar registros: sin id ni suplemento, con nueva fecha/etapa', () => {
    const [copy] = cloneEntries([data[0], data[9]], '2026-12-15', 'merienda', '17:00');
    expect(copy).toMatchObject({ date: '2026-12-15', stage: 'merienda', time: '17:00', foodName: 'Avena' });
    expect(copy.id).toBeUndefined();
    expect(cloneEntries([data[9]], today, null)).toEqual([]);
  });
});

describe('Producto compartible (importFood)', () => {
  const food = {
    name: 'Galletitas de agua "Criollitas" ñandú',
    brand: 'Bagley',
    unitType: 'g' as const,
    baseAmount: 30,
    calories: 128,
    protein: 2.8,
    carbs: 20.5,
    fat: 4,
    fiber: 0.9,
    portions: [{ id: 'x', label: '3 galletitas', gramsOrMl: 15 }],
  };
  it('ida y vuelta con tildes, ñ y comillas', () => {
    const code = encodeFoodShare(food);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeFoodShare(code)).toMatchObject({ ...food, portions: [{ label: '3 galletitas', gramsOrMl: 15 }], source: 'manual' });
  });
  it('acepta el enlace completo', () => {
    const url = foodShareUrl('https://kcala.example', encodeFoodShare(food));
    expect(decodeFoodShare(`Mirá: ${url}`).name).toBe(food.name);
  });
  it('rechaza códigos dañados o con valores imposibles', () => {
    expect(() => decodeFoodShare('%%%')).toThrow(/no es válido/);
    expect(() => decodeFoodShare(encodeFoodShare(food).slice(0, 20))).toThrow();
    const bad = btoa(JSON.stringify({ v: 1, n: 'X', u: 'g', a: 100, k: -5, p: 0, c: 0, f: 0 })).replace(/=+$/, '');
    expect(() => decodeFoodShare(bad)).toThrow(/valores nutricionales/);
    const notFood = btoa(JSON.stringify({ hola: 1 })).replace(/=+$/, '');
    expect(() => decodeFoodShare(notFood)).toThrow(/no corresponde/);
  });
  it('no comparte la referencia interna del catálogo como marca', () => {
    expect(decodeFoodShare(encodeFoodShare({ ...food, brand: 'Ref: SARA' })).brand).toBeUndefined();
  });
});

describe('Fibra y ciclado calórico', () => {
  it('meta de fibra: 14 g cada 1.000 kcal', () => {
    expect(fiberTargetFor(2000)).toBe(28);
    expect(fiberTargetFor(2672)).toBe(37);
  });
  it('la fibra se escala y se suma sólo si el alimento la informa', () => {
    const avena = { baseAmount: 100, calories: 389, protein: 16.9, carbs: 66.3, fat: 6.9, fiber: 10.6 };
    expect(calculateMacrosForGrams(avena, 40).fiber).toBe(4.2);
    expect(calculateMacrosForGrams({ ...avena, fiber: undefined }, 40)).not.toHaveProperty('fiber');
    expect(sumMacros([{ calories: 1, protein: 1, carbs: 1, fat: 1, fiber: 4.2 }, { calories: 1, protein: 1, carbs: 1, fat: 1 }]).fiber).toBe(4.2);
    expect(sumMacros([{ calories: 1, protein: 1, carbs: 1, fat: 1 }])).not.toHaveProperty('fiber');
  });
  it('lee la fibra de la etiqueta', () => {
    expect(parseNutritionText('Porción 30 g\nValor energético 120 kcal\nProteínas 3,1 g\nCarbohidratos 20 g\nGrasas totales 2 g\nFibra alimentaria 2,4 g').fiber).toBe(2.4);
    expect(parseNutritionText('Porción 30 g\n120 kcal\nProteínas 3 g')).not.toHaveProperty('fiber');
  });
  it('ciclado: +kcal o +% sólo si está activo; el extra va a carbohidratos', () => {
    expect(cyclingExtra(2000, { enabled: true, mode: 'kcal', value: 200 })).toBe(200);
    expect(cyclingExtra(2000, { enabled: true, mode: 'pct', value: 15 })).toBe(300);
    expect(cyclingExtra(2000, { enabled: false, mode: 'kcal', value: 200 })).toBe(0);
    expect(applyCalorieCycling({ targetCalories: 2000, targetCarbs: 220 }, 200)).toEqual({ targetCalories: 2200, targetCarbs: 270 });
  });
});

import { buildAdherence } from '../components/progress/AdherenceChart';
describe('Adherencia calórica', () => {
  it('±10 % = cumplido, fuera = desvío, sin comidas = sin registro', () => {
    const d = buildAdherence(
      [
        { date: '2026-12-14', calories: 1000 },
        { date: '2026-12-14', calories: 1050 }, // 2050 vs 2000 → ok
        { date: '2026-12-13', calories: 2300 }, // +15 % → off
        { date: '2026-12-11', calories: 1800 }, // −10 % justo → ok
      ],
      '2026-12-14',
      7,
      2000,
    );
    expect(d.map((x) => x.status)).toEqual(['empty', 'empty', 'empty', 'ok', 'empty', 'off', 'ok']);
    expect(d.at(-1)).toMatchObject({ date: '2026-12-14', calories: 2050 });
  });
});
