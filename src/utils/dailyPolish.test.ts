import { describe, expect, it } from 'vitest';
import { asSingleServing, buildRecipeIngredient, recipePerServing, recipeServings, serveRecipe, sumRecipeIngredients } from '../services/progressMath';
import { applyStockDelta, needsRestock, servingsFromPackage, STOCK_ALERT_SERVINGS } from '../services/supplementStock';
import { scaleEntryToAmount } from './entryEdit';
import { cleanSharedText } from '../services/sharedContent';
import type { FoodItem, MealEntry, SavedRecipe } from '../types/nutrition';

const food = (id: number, name: string, kcal: number, p: number, c: number, f: number): FoodItem => ({
  id,
  name,
  unitType: 'g',
  baseAmount: 100,
  calories: kcal,
  protein: p,
  carbs: c,
  fat: f,
  portions: [],
  source: 'manual',
  createdAt: 0,
});

// Guiso: 400 g de carne (250 kcal/100 g) + 600 g de papa (80 kcal/100 g) = 1480 kcal crudos.
const carne = food(1, 'Carne', 250, 26, 0, 16);
const papa = food(2, 'Papa', 80, 2, 18, 0.1);
const ingredients = [buildRecipeIngredient(carne, 400, '400 g'), buildRecipeIngredient(papa, 600, '600 g')];
const base: SavedRecipe = { name: 'Guiso', ingredients, ...sumRecipeIngredients(ingredients), createdAt: 0 };
const tanda: SavedRecipe = { ...base, servings: 4, cookedWeightG: 1200 };

describe('Batch cooking', () => {
  it('las recetas viejas (sin porciones) siguen siendo 1 porción, idénticas a antes', () => {
    expect(base.totalCalories).toBe(1480);
    expect(recipeServings(base)).toBe(1);
    const s = serveRecipe(base, { by: 'porcion', portions: 1 });
    expect(s.macros.calories).toBe(1480);
    expect(s.label).toBe('1 porción');
    expect(serveRecipe(base, { by: 'porcion', portions: 0.5 }).macros.calories).toBe(740);
    expect(asSingleServing(base)).toBe(base);
  });

  it('una tanda de 4 porciones: 1 porción = 1/4 y fracciones 0,5 / 1,5 / 2', () => {
    expect(recipePerServing(tanda).calories).toBe(370);
    expect(serveRecipe(tanda, { by: 'porcion', portions: 0.5 }).macros.calories).toBe(185);
    expect(serveRecipe(tanda, { by: 'porcion', portions: 1.5 }).macros.calories).toBe(555);
    const dos = serveRecipe(tanda, { by: 'porcion', portions: 2 });
    expect(dos.macros.calories).toBe(740);
    expect(dos.factor).toBe(0.5);
    // Con peso cocido, los gramos servidos son del plato terminado: 2 de 4 porciones = 600 g.
    expect(dos.totalGramsOrMl).toBe(600);
    expect(dos.label).toBe('2 porciones (tanda de 4)');
  });

  it('servir por gramos del peso cocido total (280 g de 1200 g)', () => {
    const s = serveRecipe(tanda, { by: 'gramos', grams: 280 });
    expect(s.factor).toBeCloseTo(280 / 1200, 6);
    expect(s.macros.calories).toBe(Math.round((1480 * 280) / 1200)); // 345
    expect(s.totalGramsOrMl).toBe(280);
    expect(s.ingredients[0].totalGramsOrMl).toBeCloseTo((400 * 280) / 1200, 0);
    expect(s.label).toBe('280 g (de 1200 g cocidos)');
  });

  it('gramos sin peso cocido o en 0 no suman nada', () => {
    expect(serveRecipe(base, { by: 'gramos', grams: 280 }).macros.calories).toBe(0);
    expect(serveRecipe(tanda, { by: 'gramos', grams: 0 }).totalGramsOrMl).toBe(0);
  });

  it('las sugerencias ven la tanda como 1 porción', () => {
    const one = asSingleServing(tanda);
    expect(one.totalCalories).toBe(370);
    expect(one.totalGramsOrMl).toBe(300);
    expect(one.servings).toBe(1);
  });
});

describe('Stock de suplementos', () => {
  it('calcula tomas desde el contenido del envase', () => {
    expect(servingsFromPackage(300, 5)).toBe(60); // creatina 300 g, 5 g por toma
    expect(servingsFromPackage(1000, 30)).toBe(33);
    expect(servingsFromPackage(0, 5)).toBe(0);
    expect(servingsFromPackage(300, 0)).toBe(0);
  });

  it('marcar descuenta 1, desmarcar lo devuelve y nunca baja de 0', () => {
    let stock: number | undefined = 8;
    stock = applyStockDelta(stock, -1); // marcar
    expect(stock).toBe(7);
    stock = applyStockDelta(stock, +1); // desmarcar por error
    expect(stock).toBe(8);
    expect(applyStockDelta(0, -1)).toBe(0);
    expect(applyStockDelta(undefined, -1)).toBeUndefined(); // sin stock cargado no se lleva la cuenta
  });

  it(`alerta con ${STOCK_ALERT_SERVINGS} tomas o menos`, () => {
    expect(needsRestock({ stockServings: 8 })).toBe(false);
    expect(needsRestock({ stockServings: 7 })).toBe(true);
    expect(needsRestock({ stockServings: 0 })).toBe(true);
    expect(needsRestock({})).toBe(false);
  });
});

describe('Editar gramos de un registro', () => {
  const e: MealEntry = {
    id: 5,
    date: '2026-12-03',
    stage: 'almuerzo',
    time: '13:00',
    foodId: 1,
    foodName: 'Arroz',
    portionLabel: '1 taza',
    quantityMultiplier: 1,
    totalGramsOrMl: 200,
    calories: 260,
    protein: 5.4,
    carbs: 56,
    fat: 0.6,
    fiber: 0.8,
  };
  it('escala macros en proporción y mantiene el id', () => {
    const r = scaleEntryToAmount(e, 150);
    expect(r.id).toBe(5);
    expect(r.calories).toBe(195);
    expect(r.carbs).toBe(42);
    expect(r.fiber).toBe(0.6);
    expect(r.portionLabel).toBe('150 g');
    expect(scaleEntryToAmount(e, 0)).toBe(e);
  });
});

describe('Compartir a KCALA', () => {
  it('limpia el texto compartido (título repetido, espacios)', () => {
    expect(cleanSharedText('  2 milanesas con puré \n\n2 milanesas con puré\nhttps://x.com ')).toBe('2 milanesas con puré\nhttps://x.com');
    expect(cleanSharedText('   ')).toBe('');
  });
});
