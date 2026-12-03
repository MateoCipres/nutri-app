import { describe, expect, it } from 'vitest';
import { missingOfficialFoods, normalizeFoodName, OFFICIAL_AR_FOODS } from '../db/officialFoods';
import { offPriority, translateQueryForUsda } from './foodApiService';
import { calculateMacrosForGrams } from './nutritionMath';

describe('Catálogo de comidas argentinas', () => {
  it('trae las 18 comidas y frescos pedidos, con referencia y porciones', () => {
    expect(OFFICIAL_AR_FOODS).toHaveLength(18);
    for (const f of OFFICIAL_AR_FOODS) {
      expect(f.ref).toMatch(/ARGENFOODS|SARA|USDA|IPCVA/);
      expect(f.portions.length).toBeGreaterThan(0);
      for (const [, g] of f.portions) expect(g).toBeGreaterThan(0);
    }
  });

  // USDA usa factores específicos por alimento (carnes: 4,27 proteína / 9,02 grasa), por eso hasta 7% de diferencia con 4-4-9.
  it('las kcal coinciden con las macros (Atwater 4-4-9, tolerancia 7% o 5 kcal)', () => {
    for (const f of OFFICIAL_AR_FOODS) {
      const atwater = f.protein * 4 + f.carbs * 4 + f.fat * 9;
      expect(Math.abs(atwater - f.calories), f.name).toBeLessThanOrEqual(Math.max(5, f.calories * 0.07));
    }
  });

  it('porciones caseras: 1 milanesa mediana al horno (150 g) = 323 kcal', () => {
    const mila = OFFICIAL_AR_FOODS.find((f) => f.name === 'Milanesa de carne (al horno)')!;
    const m = calculateMacrosForGrams(mila, 150);
    expect(m.calories).toBe(323); // 322,5 redondeado
    expect(m.protein).toBeCloseTo(29.3, 1);
  });

  it('no duplica: compara por nombre normalizado (minúsculas, sin acentos ni espacios extra)', () => {
    expect(normalizeFoodName('  Pan  Francés / Mignón ')).toBe('pan frances / mignon');
    const existing = [{ name: 'LECHUGA' }, { name: 'arroz blanco  (cocido)' }, { name: 'Milanesa de carne (al horno)' }];
    const missing = missingOfficialFoods(existing);
    expect(missing).toHaveLength(15);
    expect(missing.map((f) => f.name)).not.toContain('Lechuga');
    expect(missingOfficialFoods([...existing, ...OFFICIAL_AR_FOODS])).toHaveLength(0);
  });
});

describe('Buscador online', () => {
  it('traduce al inglés para USDA', () => {
    expect(translateQueryForUsda('Pollo')).toBe('chicken');
    expect(translateQueryForUsda('arroz')).toBe('rice cooked');
    expect(translateQueryForUsda('fideos')).toBe('pasta cooked');
    expect(translateQueryForUsda('Pechuga de pollo a la plancha')).toBe('chicken breast grilled');
    expect(translateQueryForUsda('atún')).toBe('tuna');
    expect(translateQueryForUsda('arroz cocido')).toBe('rice cooked');
    expect(translateQueryForUsda('quinoa')).toBe('quinoa');
  });

  it('prioriza Open Food Facts de Argentina y en español', () => {
    expect(offPriority({ countries_tags: ['en:argentina'], lang: 'es' })).toBe(2);
    expect(offPriority({ countries_tags: ['en:spain'], lang: 'es' })).toBe(1);
    expect(offPriority({ countries_tags: ['en:france'], lang: 'fr' })).toBe(0);
  });
});
