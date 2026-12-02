import { describe, expect, it } from 'vitest';
import {
  buildPortionLabel,
  calculateGoalsFromProfile,
  calculateMacrosForGrams,
  calculatePortionMacros,
  evaluateDailyBalance,
  generateSmartSuggestions,
  parseLocaleNumber,
  calculateWeightRanges,
  dailyDeltaForWeeklyRate,
  devineIdealWeight,
  projectGoalArrival,
  recommendedWeeklyRate,
} from './nutritionMath';
import { parseNutritionText } from './ocrService';
import type { FoodItem } from '../types/nutrition';

const pastaDeMani: FoodItem = {
  id: 1,
  name: 'Pasta de maní',
  unitType: 'g',
  baseAmount: 15,
  calories: 89,
  protein: 4.1,
  carbs: 2.1,
  fat: 7.5,
  portions: [{ id: 'c', label: '1 cucharada', gramsOrMl: 15 }],
  source: 'manual',
  createdAt: 0,
};

describe('Chequeo 2: conversión de porciones (nutrition-engine-qa)', () => {
  it('1 cucharada (15g) de pasta de maní = 89 kcal y 4.1g prot', () => {
    const m = calculatePortionMacros(pastaDeMani, pastaDeMani.portions[0], 1);
    expect(m.calories).toBe(89);
    expect(m.protein).toBe(4.1);
  });

  it('2 cucharadas (30g) de pasta de maní = 178 kcal y 8.2g prot', () => {
    const m = calculatePortionMacros(pastaDeMani, pastaDeMani.portions[0], 2);
    expect(m.calories).toBe(178);
    expect(m.protein).toBe(8.2);
    expect(calculateMacrosForGrams(pastaDeMani, 30)).toEqual({ calories: 178, protein: 8.2, carbs: 4.2, fat: 15 });
  });

  it('cantidad exacta libre (45g) y cantidades inválidas', () => {
    expect(calculateMacrosForGrams(pastaDeMani, 45)).toEqual({ calories: 267, protein: 12.3, carbs: 6.3, fat: 22.5 });
    expect(calculateMacrosForGrams(pastaDeMani, 0).calories).toBe(0);
    expect(calculateMacrosForGrams({ ...pastaDeMani, baseAmount: 0 }, 30).calories).toBe(0);
  });

  it('etiquetas de porción en plural', () => {
    expect(buildPortionLabel('1 cucharada', 2)).toBe('2 cucharadas');
    expect(buildPortionLabel('1 banana mediana', 2)).toBe('2 bananas medianas');
    expect(buildPortionLabel('1 scoop', 1)).toBe('1 scoop');
  });
});

describe('Mifflin-St Jeor y metas', () => {
  it('perfil por defecto (75kg, 175cm, 25 años, M, 1.55, mantenimiento)', () => {
    const g = calculateGoalsFromProfile({ weightKg: 75, heightCm: 175, age: 25, sex: 'M', activityLevel: 1.55, goalType: 'mantenimiento' });
    // TMB = 750 + 1093.75 - 125 + 5 = 1723.75 → TDEE = round(2671.81) = 2672
    expect(g.tdee).toBe(2672);
    expect(g.targetCalories).toBe(2672);
    expect(g.targetProtein).toBe(120);
    expect(g.targetFat).toBe(68);
    expect(g.targetCarbs).toBe(Math.round((2672 - 480 - 612) / 4));
  });

  it('déficit y superávit', () => {
    const base = { weightKg: 60, heightCm: 165, age: 30, sex: 'F' as const, activityLevel: 1.2 as const };
    const tdee = Math.round((600 + 1031.25 - 150 - 161) * 1.2);
    expect(calculateGoalsFromProfile({ ...base, goalType: 'deficit' }).targetCalories).toBe(tdee - 400);
    expect(calculateGoalsFromProfile({ ...base, goalType: 'deficit' }).targetProtein).toBe(120);
    expect(calculateGoalsFromProfile({ ...base, goalType: 'superavit' }).targetCalories).toBe(tdee + 350);
  });
});

describe('Diagnóstico diario', () => {
  it('estados según diferencia con mantenimiento', () => {
    expect(evaluateDailyBalance(0, 2500).status).toBe('sin_datos');
    expect(evaluateDailyBalance(2000, 2500).status).toBe('deficit');
    expect(evaluateDailyBalance(2000, 2500).title).toContain('500 kcal debajo');
    expect(evaluateDailyBalance(2400, 2500).status).toBe('mantenimiento');
    expect(evaluateDailyBalance(2600, 2500).status).toBe('mantenimiento');
    expect(evaluateDailyBalance(2700, 2500).status).toBe('superavit');
    expect(evaluateDailyBalance(2700, 2500).title).toContain('+200 kcal');
  });
});

describe('Sugerencias inteligentes', () => {
  const whey: FoodItem = { ...pastaDeMani, id: 2, name: 'Proteína Whey', baseAmount: 30, calories: 120, protein: 24, carbs: 3, fat: 1.5, portions: [{ id: 's', label: '1 scoop', gramsOrMl: 30 }] };
  const banana: FoodItem = { ...pastaDeMani, id: 3, name: 'Banana', baseAmount: 100, calories: 89, protein: 1.1, carbs: 22.8, fat: 0.3, portions: [{ id: 'b', label: '1 banana mediana', gramsOrMl: 120 }] };

  it('meta cumplida si faltan 80 kcal o menos', () => {
    expect(generateSmartSuggestions({ targetCalories: 2000, targetProtein: 100 }, { calories: 1950, protein: 100 }, [whey]).kind).toBe('done');
  });

  it('propone combinaciones que no se pasan por más de 150 kcal', () => {
    const r = generateSmartSuggestions({ targetCalories: 2000, targetProtein: 120 }, { calories: 1680, protein: 94 }, [whey, banana, pastaDeMani]);
    expect(r.kind).toBe('suggestions');
    expect(r.headline).toBe('Te faltan 26g de proteína y 320 kcal');
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.suggestions.length).toBeLessThanOrEqual(3);
    r.suggestions.forEach((s) => expect(s.calories).toBeLessThanOrEqual(320 + 150));
    expect(r.suggestions.some((s) => s.text.includes('1 scoop de Proteína Whey'))).toBe(true);
  });
});

describe('Normalización de etiquetas en español', () => {
  it('coma decimal → punto', () => {
    expect(parseLocaleNumber('4,1 g')).toBe(4.1);
    expect(parseLocaleNumber('2,1')).toBe(2.1);
    expect(parseLocaleNumber('1.234,5')).toBe(1234.5);
    expect(parseLocaleNumber('7.5')).toBe(7.5);
  });

  it('extrae kcal (no kJ) y macros de un texto OCR', () => {
    const text = `INFORMACION NUTRICIONAL
Porción 15 g (1 cucharada)
Cantidad por porción
Valor energético 372 kJ / 89 kcal
Carbohidratos 2,1 g
Proteínas 4,1 g
Grasas totales 7,5 g
Grasas saturadas 1,4 g`;
    const r = parseNutritionText(text);
    expect(r).toMatchObject({ baseAmount: 15, unitType: 'g', calories: 89, protein: 4.1, carbs: 2.1, fat: 7.5 });
  });

  it('kcal antes que kJ y porción en ml', () => {
    const r = parseNutritionText('Porción 200 ml (1 vaso)\nValor energético 92 kcal = 386 kJ\nProteínas 6,8 g\nCarbohidratos 14 g\nGrasas totales 0,8 g');
    expect(r).toMatchObject({ baseAmount: 200, unitType: 'ml', calories: 92, protein: 6.8, carbs: 14, fat: 0.8 });
  });
});

describe('Peso objetivo y contextura', () => {
  it('Devine', () => {
    expect(devineIdealWeight(175, 'M')).toBe(70.5);
    expect(devineIdealWeight(165, 'F')).toBe(56.9);
  });

  it('rangos Normal / Tonificado / Musculoso para 175 cm hombre', () => {
    const r = calculateWeightRanges(175, 'M');
    expect(r.healthyBmi).toEqual({ min: 56.7, max: 76.3 });
    const [normal, tono, musc] = r.ranges;
    expect([normal.min, normal.max]).toEqual([65.8, 68.9]);
    expect([tono.min, tono.max]).toEqual([69.6, 75.7]);
    expect([musc.min, musc.max]).toEqual([77.4, 86.7]);
    expect(normal.suggested).toBe(67.5);
    expect(tono.max).toBeLessThan(musc.min);
  });

  it('rangos para mujer 165 cm', () => {
    const [normal, tono, musc] = calculateWeightRanges(165, 'F').ranges;
    expect([normal.min, normal.max]).toEqual([58.5, 61.3]);
    expect(musc.min).toBeGreaterThan(tono.min);
  });
});

describe('Tiempo estimado (7.700 kcal/kg)', () => {
  it('75 → 80 kg con +350 kcal/día', () => {
    const p = projectGoalArrival({ currentWeightKg: 75, targetWeightKg: 80, dailyDelta: 350, today: '2026-12-02' });
    expect(p.status).toBe('on_track');
    expect(p.days).toBe(110); // 5 × 7700 / 350
    expect(p.weeks).toBe(15.7);
    expect(p.months).toBe(3.6);
    expect(p.kgPerWeek).toBe(0.32);
    expect(p.arrivalDate).toBe('2027-03-22');
  });

  it('déficit para bajar', () => {
    const p = projectGoalArrival({ currentWeightKg: 82, targetWeightKg: 78, dailyDelta: -400, today: '2026-12-02' });
    expect(p.days).toBe(77);
    expect(p.kgPerWeek).toBe(-0.36);
  });

  it('sentido opuesto, mantenimiento y meta alcanzada', () => {
    expect(projectGoalArrival({ currentWeightKg: 75, targetWeightKg: 80, dailyDelta: -400, today: '2026-12-02' }).status).toBe('wrong_direction');
    expect(projectGoalArrival({ currentWeightKg: 75, targetWeightKg: 80, dailyDelta: 20, today: '2026-12-02' }).status).toBe('no_delta');
    expect(projectGoalArrival({ currentWeightKg: 80, targetWeightKg: 80, dailyDelta: 350, today: '2026-12-02' }).status).toBe('reached');
  });

  it('ritmo recomendado ISSN y balance necesario', () => {
    expect(recommendedWeeklyRate(80, 'gain')).toEqual({ minPct: 0.25, maxPct: 0.5, minKg: 0.2, maxKg: 0.4 });
    expect(dailyDeltaForWeeklyRate(0.32)).toBe(352);
  });
});
