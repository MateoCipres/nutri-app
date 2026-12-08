import { describe, expect, it } from 'vitest';
import { itemsFromAi, plateToDraft } from '../utils/naturalLanguageParser';
import { draftIsEmpty } from '../services/ocrService';

const PLATE = {
  items: [
    { nombre: 'Milanesa de pollo', cantidad: 1, unidad: 'unidad', gramosEstimados: 150, kcal: 330, proteinas: 32, carbohidratos: 15, grasas: 15, fibra: 1 },
    { nombre: 'Puré de papas', cantidad: 1, unidad: 'porción', gramosEstimados: 200, kcal: 210, proteinas: 4, carbohidratos: 32, grasas: 8, fibra: 3 },
    { nombre: 'Tomate', cantidad: 1, unidad: 'porción', gramosEstimados: 120, kcal: 22, proteinas: 1, carbohidratos: 5, grasas: 0, fibra: 1.4 },
    { nombre: 'Palta', cantidad: 0.5, unidad: 'unidad', gramosEstimados: 60, kcal: 96, proteinas: 1.2, carbohidratos: 5, grasas: 8.8, fibra: 4 },
  ],
};

describe('foto de un plato (08/12: "saco una foto del plato y no lo reconoce")', () => {
  it('una "etiqueta" sin ningún valor se reconoce como vacía (así se analiza como plato)', () => {
    expect(draftIsEmpty({ calories: 0, protein: 0, carbs: 0, fat: 0 })).toBe(true);
    expect(draftIsEmpty({ calories: NaN, protein: NaN, carbs: NaN, fat: NaN })).toBe(true);
    expect(draftIsEmpty({ calories: 383, protein: 5, carbs: 43, fat: 20 })).toBe(false);
    expect(draftIsEmpty({ calories: 0, protein: 0, carbs: 0, fat: 1 })).toBe(false);
  });

  it('en "⚠️ No reconocido", el plato se suma en un solo alimento con los gramos del plato', () => {
    const d = plateToDraft(itemsFromAi(PLATE, []), 'Cena')!;
    expect(d.name).toBe('Milanesa de pollo, Puré de papas, Tomate, Palta');
    expect(d.baseAmount).toBe(530);
    expect(d.calories).toBe(658);
    expect(d.protein).toBeCloseTo(38.2);
    expect(d.carbs).toBe(57);
    expect(d.fat).toBeCloseTo(31.8);
    expect(d.fiber).toBeCloseTo(9.4);
    expect(draftIsEmpty(d)).toBe(false);
  });

  it('sin comida en la foto no inventa nada', () => {
    expect(plateToDraft(itemsFromAi({ items: [] }, []), 'Cena')).toBeNull();
  });
});
