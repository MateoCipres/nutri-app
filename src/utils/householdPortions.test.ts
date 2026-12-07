import { describe, expect, it } from 'vitest';
import { isEstimatedPortion, plateGrams, withHouseholdPortions } from './householdPortions';
import { searchCatalog } from '../services/catalogSearch';
import { catalogToFood } from './catalogFoods';

const food = (name: string, portions: { id: string; label: string; gramsOrMl: number }[] = [], unitType: 'g' | 'ml' = 'g') => ({ name, unitType, portions });

describe('medidas caseras estimadas', () => {
  it('un guiso de la base mundial (sin porciones) se carga por plato: 1 plato ≈ 350 g primero, y medio plato', () => {
    const p = withHouseholdPortions(food('Estofado de papas casero'));
    expect(p.map((x) => [x.label, x.gramsOrMl])).toEqual([
      ['1 plato', 350],
      ['Medio plato', 175],
    ]);
    expect(p.every(isEstimatedPortion)).toBe(true);
  });

  it('pastas, arroz y puré: plato de 300 g; ensalada 250 g; sopa 300 ml', () => {
    expect(plateGrams(food('Fideos con tuco'))).toBe(300);
    expect(plateGrams(food('Ñoquis con salsa'))).toBe(300);
    expect(plateGrams(food('Puré de papas'))).toBe(300);
    expect(plateGrams(food('Ensalada mixta'))).toBe(250);
    expect(plateGrams(food('Sopa de verduras', [], 'ml'))).toBe(300);
  });

  it('crudo, seco o en polvo no se ofrece por plato (300 g de fideos secos serían un error)', () => {
    for (const n of ['Fideos secos', 'Arroz crudo', 'Puré instantáneo en polvo', 'Arroz con leche', 'Manzana', 'Whey protein'])
      expect(plateGrams(food(n)), n).toBeNull();
  });

  it('si ya tiene "1 plato" lo respeta (no lo duplica) y suma el medio plato con esos gramos', () => {
    const p = withHouseholdPortions(food('Puchero', [{ id: 'a', label: '1 plato', gramsOrMl: 450 }, { id: 'b', label: '100 g', gramsOrMl: 100 }]));
    expect(p.filter((x) => x.label === '1 plato')).toHaveLength(1);
    expect(p[0]).toMatchObject({ id: 'a', label: '1 plato', gramsOrMl: 450 });
    expect(p.find((x) => x.label === 'Medio plato')?.gramsOrMl).toBe(225);
  });

  it('las porciones propias de verdad siguen primero (la taza de arroz no se cambia por el plato)', () => {
    const p = withHouseholdPortions(food('Arroz blanco cocido', [{ id: 't', label: '1 taza', gramsOrMl: 160 }, { id: 'c', label: '100 g', gramsOrMl: 100 }]));
    expect(p[0].id).toBe('t');
    expect(p.some((x) => x.label === '1 plato' && isEstimatedPortion(x))).toBe(true);
  });

  it('líquidos sin porciones: vaso y taza; con porciones o sólidos comunes, no se inventa nada', () => {
    expect(withHouseholdPortions(food('Jugo de naranja', [], 'ml')).map((x) => x.label)).toEqual(['1 vaso', '1 taza']);
    expect(withHouseholdPortions(food('Manzana'))).toEqual([]);
    const u = [{ id: 'u', label: '1 unidad', gramsOrMl: 180 }];
    expect(withHouseholdPortions(food('Manzana', u))).toEqual(u);
  });

  it('el catálogo trae "Estofado de papas" con plato de 350 g', () => {
    const hit = searchCatalog('estofado de papas', 5)[0];
    expect(hit.name).toBe('Estofado de papas');
    const f = catalogToFood(hit);
    expect(withHouseholdPortions(f)[0]).toMatchObject({ label: '1 plato', gramsOrMl: 350 });
  });
});
