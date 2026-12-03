import { describe, expect, it } from 'vitest';
import { searchFoods } from './foodSearch';
import { parseExpressText } from './naturalLanguageParser';
import { missingOfficialFoods, OFFICIAL_AR_FOODS, OFFICIAL_AR_FOODS_V2 } from '../db/officialFoods';
import { pendingMeals } from '../services/reminders';
import { DEFAULT_REMINDERS, type FoodItem } from '../types/nutrition';

const asFoods = (list: typeof OFFICIAL_AR_FOODS): FoodItem[] =>
  list.map((f, i) => ({
    id: i + 1,
    name: f.name,
    brand: `Ref: ${f.ref}`,
    unitType: f.unitType,
    baseAmount: f.baseAmount,
    calories: f.calories,
    protein: f.protein,
    carbs: f.carbs,
    fat: f.fat,
    portions: f.portions.map(([label, gramsOrMl], j) => ({ id: String(j), label, gramsOrMl })),
    source: 'manual',
    createdAt: 0,
  }));
const CATALOG = asFoods([...OFFICIAL_AR_FOODS, ...OFFICIAL_AR_FOODS_V2]);
const first = (q: string) => searchFoods(CATALOG, q)[0]?.name;

describe('Catálogo v2: pan lactal y café con leche', () => {
  it('kcal coherentes con 4-4-9', () => {
    for (const f of OFFICIAL_AR_FOODS_V2) {
      const atwater = f.protein * 4 + f.carbs * 4 + f.fat * 9;
      expect(Math.abs(atwater - f.calories) / f.calories, f.name).toBeLessThan(0.03);
    }
  });
  it('se agregan sólo si faltan (sin duplicar lo del usuario)', () => {
    const missing = missingOfficialFoods([{ name: 'PAN LACTAL BLANCO' }], OFFICIAL_AR_FOODS_V2);
    expect(missing.map((f) => f.name)).toEqual(['Pan lactal integral', 'Café con leche (taza mediana)']);
  });
  it('"pan lactal", "lactal", "pan de molde" y "cafe con leche" resuelven a los ítems nuevos, no al pan francés', () => {
    expect(first('pan lactal')).toBe('Pan lactal blanco');
    expect(first('lactal')).toBe('Pan lactal blanco');
    expect(first('pan de molde')).toMatch(/^Pan lactal/);
    expect(first('pan lactal integral')).toBe('Pan lactal integral');
    expect(first('cafe con leche')).toBe('Café con leche (taza mediana)');
    expect(first('café con leche')).toBe('Café con leche (taza mediana)');
  });
  it('Carga Express offline: rodajas de pan lactal y taza de café con leche', () => {
    const items = parseExpressText('2 huevos revueltos, 2 rodajas de pan lactal y un café con leche', CATALOG);
    const [, pan, cafe] = items;
    expect(pan.food?.name).toBe('Pan lactal blanco');
    expect(pan.grams).toBe(50); // 2 × 25 g
    expect(pan.calories).toBe(129); // 258 × 0,5
    expect(cafe.food?.name).toBe('Café con leche (taza mediana)');
    expect(cafe.grams).toBe(200); // 1 taza mediana = 200 ml
    expect(cafe.calories).toBe(46);
    expect([pan.source, cafe.source]).toEqual(['base', 'base']);
  });
});

describe('Recordatorios de comidas', () => {
  const settings = {
    ...DEFAULT_REMINDERS,
    meals: {
      desayuno: { enabled: true, time: '08:00' },
      almuerzo: { enabled: true, time: '12:00' },
      merienda: { enabled: false, time: '17:00' },
      cena: { enabled: true, time: '21:00' },
    },
  };
  it('pendiente si pasó la hora y la etapa sigue vacía', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    expect(pendingMeals({ now, settings, stagesWithFood: new Set() }).map((m) => m.stage)).toEqual(['desayuno', 'almuerzo']);
    expect(pendingMeals({ now, settings, stagesWithFood: new Set(['desayuno']) }).map((m) => m.stage)).toEqual(['almuerzo']);
  });
  it('apagados por defecto y compatibles con perfiles sin "meals"', () => {
    const now = new Date(2026, 11, 3, 23, 0);
    expect(pendingMeals({ now, settings: DEFAULT_REMINDERS, stagesWithFood: new Set() })).toEqual([]);
    const { meals: _omit, ...legacy } = DEFAULT_REMINDERS;
    expect(pendingMeals({ now, settings: legacy, stagesWithFood: new Set() })).toEqual([]);
  });
});
