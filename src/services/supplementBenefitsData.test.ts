import { describe, expect, it } from 'vitest';
import { analyzeSupplementIngredients, findNutrient, parseAmount } from './supplementBenefitsData';

describe('Mapeo de ingredientes a beneficios oficiales', () => {
  it('complejo vitamínico: magnesio, B12, vitamina D y zinc', () => {
    const r = analyzeSupplementIngredients([
      { name: 'Magnesio (citrato)', amount: '200 mg' },
      { name: 'Vitamina B12', amount: '2,4 µg' },
      { name: 'Vitamina D3', amount: '1.000 UI' },
      { name: 'Zinc', amount: '11 mg' },
      { name: 'Celulosa microcristalina', amount: '' },
    ]);
    expect(r.matches.map((m) => m.nutrient.key)).toEqual(['magnesio', 'b12', 'vitd', 'zinc']);
    expect(r.unmatched.map((u) => u.name)).toEqual(['Celulosa microcristalina']);
    expect(r.matches.find((m) => m.nutrient.key === 'b12')!.nutrient.benefits.some((b) => b.text.includes('cansancio') && b.source === 'EFSA')).toBe(true);
    expect(r.matches.find((m) => m.nutrient.key === 'zinc')!.nutrient.benefits.some((b) => b.text.includes('testosterona'))).toBe(true);
    expect(r.matches.find((m) => m.nutrient.key === 'vitd')!.nutrient.category).toBe('Inmunidad y Huesos');
    // % de referencia (hombre): Mg 200/400, B12 2.4/2.4, D 25 mcg/15, Zn 11/11
    expect(r.matches.map((m) => m.percentOfReference)).toEqual([50, 100, 167, 100]);
    expect(r.summary).toContain('Defensas y síntesis proteica');
  });

  it('creatina', () => {
    const r = analyzeSupplementIngredients([{ name: 'Creatina Monohidratada', amount: '5 g' }]);
    expect(r.matches[0].nutrient.key).toBe('creatina');
    expect(r.summary).toEqual(['Más fuerza explosiva']);
    expect(r.matches[0].nutrient.benefits[0].source).toBe('EFSA');
    expect(r.matches[0].percentOfReference).toBeUndefined();
  });

  it('referencia según sexo', () => {
    const f = analyzeSupplementIngredients([{ name: 'Hierro', amount: '9 mg' }], 'F');
    expect(f.matches[0].percentOfReference).toBe(50);
  });

  it('no confunde B1 con B12 ni vitamina D con D-ribosa', () => {
    expect(findNutrient('Vitamina B1')!.key).toBe('b1');
    expect(findNutrient('Vitamina B12')!.key).toBe('b12');
    expect(findNutrient('Tiamina (B1)')!.key).toBe('b1');
    expect(findNutrient('D-ribosa')).toBeUndefined();
    expect(findNutrient('Proteína de suero aislada')!.key).toBe('proteina');
  });

  it('cantidades con coma, miles y UI', () => {
    expect(parseAmount('2,4 µg')).toEqual({ value: 2.4, unit: 'mcg' });
    expect(parseAmount('1.000 UI', 'vitd')).toEqual({ value: 25, unit: 'mcg' });
    expect(parseAmount('375mg')).toEqual({ value: 375, unit: 'mg' });
    expect(parseAmount('sin dato')).toBeNull();
  });
});

import { normalizeSupplementDraft, parseSupplementText } from './supplementScanService';

describe('Lectura de etiquetas de suplementos', () => {
  it('offline: complejo vitamínico', () => {
    const d = parseSupplementText(`MULTIVITAMINICO\nPorción: 1 comprimido\nVitamina C 80 mg\nVitamina D3 5 µg\nVitamina B12 2,5 µg\nMagnesio 56,3 mg\nZinc 10 mg\nCelulosa`);
    expect(d.category).toBe('vitaminas');
    expect(d.ingredients).toEqual([
      { name: 'Vitamina B12', amount: '2,5 mcg' },
      { name: 'Vitamina C', amount: '80 mg' },
      { name: 'Vitamina D', amount: '5 mcg' },
      { name: 'Magnesio', amount: '56,3 mg' },
      { name: 'Zinc', amount: '10 mg' },
    ]);
  });

  it('offline: creatina', () => {
    const d = parseSupplementText('CREATINA MONOHIDRATADA 100%\nPorción 5 g\nCreatina monohidratada 5 g');
    expect(d.category).toBe('creatina');
    expect(d.defaultAmount).toBe(5);
    expect(d.unit).toBe('g');
  });

  it('offline: proteína en polvo con macros por porción', () => {
    const d = parseSupplementText('WHEY PROTEIN\nPorción 30 g (1 scoop)\nValor energético 502 kJ / 120 kcal\nCarbohidratos 3 g\nProteínas 24 g\nGrasas totales 1,5 g');
    expect(d.category).toBe('proteina');
    expect(d.servingLabel).toBe('1 scoop (30g)');
    expect(d.macrosPerServing).toEqual({ calories: 120, protein: 24, carbs: 3, fat: 1.5 });
    expect(d.ingredients[0].name).toContain('whey');
  });

  it('normaliza la respuesta de Gemini', () => {
    const d = normalizeSupplementDraft({
      name: 'Whey Gold',
      category: 'proteina',
      servingLabel: '1 scoop (30g)',
      defaultAmount: '30',
      unit: 'g',
      macrosPerServing: { calories: '120', protein: '24,5', carbs: 3, fat: 1.5 },
      ingredients: [{ name: 'Proteína de suero aislada', amount: '24 g' }, { name: '', amount: '1' }],
    });
    expect(d.macrosPerServing).toEqual({ calories: 120, protein: 24.5, carbs: 3, fat: 1.5 });
    expect(d.ingredients).toHaveLength(1);
    expect(normalizeSupplementDraft({ category: 'raro' }).category).toBe('otro');
  });
});
