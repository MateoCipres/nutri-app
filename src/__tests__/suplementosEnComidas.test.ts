import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { saveDayLog } from '../services/dayLogService';
import { supplementFoods } from '../services/supplementFoods';
import { markSupplementsFromEntries, searchSupplementFoods, supplementsInEntries } from '../services/supplementIntake';
import { parseFullDayConversationalLog } from '../utils/fullDayParser';
import type { MealEntry, SavedRecipe } from '../types/nutrition';
import { FOODS, SUPPS } from './comboFixture';

/** 10/12: "armé una comida combinada y no me aparece la proteína que cargué en los suplementos". */
const DATE = '2026-12-10';
const PROTE = SUPPS[0];

const LICUADO: SavedRecipe = {
  id: 9,
  name: 'Mi licuado',
  ingredients: [
    { foodId: 11, foodName: 'Leche descremada', portionLabel: '300 ml', totalGramsOrMl: 300, calories: 102, protein: 9.9, carbs: 14.4, fat: 0.3 },
    { foodId: 0, supplementId: 1, foodName: PROTE.name, portionLabel: '1 scoop', totalGramsOrMl: 35, calories: 130, protein: 27, carbs: 2, fat: 1.5 },
  ],
  totalCalories: 232,
  totalProtein: 36.9,
  totalCarbs: 16.4,
  totalFat: 1.8,
  totalGramsOrMl: 335,
  createdAt: 1,
};

beforeEach(async () => {
  await Promise.all([db.entries.clear(), db.supplements.clear(), db.supplementLogs.clear(), db.recipes.clear(), db.foods.clear()]);
  await db.supplements.bulkAdd(SUPPS.map((s) => ({ ...s, stockServings: 10 })));
});

describe('suplementos como opción en comidas y combinadas', () => {
  it('el buscador encuentra la proteína por "proteína" (aunque se llame Vegetal Protein Isolate) y sin buscar, todos', () => {
    const sups = supplementFoods(SUPPS);
    expect(searchSupplementFoods(sups, 'proteína').map((f) => f.name)).toEqual([PROTE.name]);
    expect(searchSupplementFoods(sups, 'creatina').map((f) => f.name)).toEqual(['Creatina + Magnesio']);
    expect(searchSupplementFoods(sups, '').map((f) => f.id)).toEqual([-1, -2]);
    expect(searchSupplementFoods(sups, 'banana')).toEqual([]);
  });

  it('suelto o dentro de una combinada: suma los gramos de cada suplemento', () => {
    const solo = { supplementId: 2, totalGramsOrMl: 7.5 } as MealEntry;
    const combo = { totalGramsOrMl: 335, ingredients: LICUADO.ingredients } as MealEntry;
    expect([...supplementsInEntries([solo, combo])]).toEqual([
      [2, 7.5],
      [1, 35],
    ]);
  });

  it('al guardar la combinada con la proteína, se tilda la toma del día (una vez, sin sumar macros dos veces) y baja el stock', async () => {
    const entry: MealEntry = { date: DATE, stage: 'merienda', time: '17:00', foodId: 0, recipeId: 9, foodName: 'Mi licuado', portionLabel: '1 porción', quantityMultiplier: 1, totalGramsOrMl: 335, ingredients: LICUADO.ingredients, calories: 232, protein: 36.9, carbs: 16.4, fat: 1.8 };
    await db.entries.add(entry);
    expect(await markSupplementsFromEntries([entry], DATE, '17:00')).toEqual([PROTE.name]);
    const logs = await db.supplementLogs.where('date').equals(DATE).toArray();
    expect(logs).toMatchObject([{ supplementId: 1, amountTaken: 35, viaMeal: true, time: '17:00' }]);
    expect((await db.supplements.get(1))?.stockServings).toBe(9);
    // Sus macros ya están en el licuado: no aparece otra entrada "Vegetal Protein" en el diario.
    expect((await db.entries.where('date').equals(DATE).toArray()).map((e) => e.foodName)).toEqual(['Mi licuado']);
    // Otra vez el mismo día: no se marca dos veces.
    expect(await markSupplementsFromEntries([entry], DATE, '20:00')).toEqual([]);
    expect(await db.supplementLogs.where('date').equals(DATE).count()).toBe(1);
  });

  it('"Contame tu día" con la combinada que tiene la proteína también la tilda', async () => {
    await db.recipes.add(LICUADO);
    const p = parseFullDayConversationalLog('de merienda me tomé mi licuado', { foods: FOODS, recipes: [LICUADO], supplements: SUPPS, now: new Date(2026, 11, 10, 17) });
    expect(p.meals.flatMap((m) => m.items).map((i) => i.name)).toEqual(['Mi licuado']);
    await saveDayLog(p, { date: DATE, clinical: false, weightKg: 70 });
    expect((await db.supplementLogs.where('date').equals(DATE).toArray()).map((l) => l.supplementId)).toEqual([1]);
  });
});
