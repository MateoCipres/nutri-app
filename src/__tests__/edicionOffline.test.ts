import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { applyEditCommand, parseEditCommand } from '../services/dayLogEdit';
import type { MealEntry } from '../types/nutrition';
import { unknownCandidates } from '../utils/unknownCandidates';

const DATE = '2026-12-10';
const entry = (foodName: string, stage: MealEntry['stage'], grams: number, kcal: number): MealEntry => ({
  date: DATE,
  stage,
  time: '13:00',
  foodId: 0,
  foodName,
  portionLabel: `${grams} g`,
  quantityMultiplier: 1,
  totalGramsOrMl: grams,
  calories: kcal,
  protein: 10,
  carbs: 20,
  fat: 5,
});

beforeEach(async () => {
  await db.entries.clear();
  await db.foods.clear();
});

describe('Bloque 1 — comandos de edición offline', () => {
  it('entiende sacar, cambiar gramos, cambiar alimento y agregar', () => {
    expect(parseEditCommand('sacá la banana de la merienda')).toEqual({ kind: 'remove', what: 'banana', stage: 'merienda' });
    expect(parseEditCommand('cambiá el arroz por 150 g')).toEqual({ kind: 'regram', what: 'arroz', grams: 150, stage: undefined });
    expect(parseEditCommand('Cambiá el arroz del almuerzo por 150 gramos.')).toEqual({ kind: 'regram', what: 'arroz', grams: 150, stage: 'almuerzo' });
    expect(parseEditCommand('cambiá el arroz por fideos')).toEqual({ kind: 'replace', what: 'arroz', by: 'fideos', stage: undefined });
    expect(parseEditCommand('agregá una manzana a la cena')).toEqual({ kind: 'add', what: 'una manzana', stage: 'cena' });
    expect(parseEditCommand('borra el alfajor')).toEqual({ kind: 'remove', what: 'alfajor', stage: undefined });
    // Frases de comida normales NO son comandos.
    expect(parseEditCommand('comí arroz con pollo')).toBeNull();
    expect(parseEditCommand('agregalo al almuerzo')).toBeNull();
    expect(parseEditCommand('dos tostadas con queso crema')).toBeNull();
  });

  it('"sacá la banana de la merienda" borra sólo esa y se puede deshacer', async () => {
    await db.entries.bulkAdd([entry('Banana', 'merienda', 120, 107), entry('Banana', 'desayuno', 120, 107), entry('Yogur entero natural', 'merienda', 190, 116)]);
    const r = await applyEditCommand(parseEditCommand('sacá la banana de la merienda')!, DATE, { foods: [], recipes: [] });
    expect(r.ok).toBe(true);
    const left = await db.entries.toArray();
    expect(left.map((e) => `${e.foodName}/${e.stage}`).sort()).toEqual(['Banana/desayuno', 'Yogur entero natural/merienda']);
    if (r.ok && 'undo' in r) await r.undo();
    expect(await db.entries.count()).toBe(3);
  });

  it('"cambiá el arroz por 150 g" ajusta gramos y macros en proporción', async () => {
    await db.entries.add(entry('Arroz blanco cocido', 'almuerzo', 180, 234));
    const r = await applyEditCommand(parseEditCommand('cambiá el arroz por 150 g')!, DATE, { foods: [], recipes: [] });
    expect(r.ok).toBe(true);
    const [e] = await db.entries.toArray();
    expect(e.totalGramsOrMl).toBe(150);
    expect(e.calories).toBe(195);
    if (r.ok && 'undo' in r) await r.undo();
    expect((await db.entries.toArray())[0].totalGramsOrMl).toBe(180);
  });

  it('"cambiá el arroz por fideos" cambia el alimento con los mismos gramos', async () => {
    await db.entries.add(entry('Arroz blanco cocido', 'almuerzo', 180, 234));
    const r = await applyEditCommand(parseEditCommand('cambiá el arroz por fideos')!, DATE, { foods: [], recipes: [] });
    expect(r.ok).toBe(true);
    const [e] = await db.entries.toArray();
    expect(e.foodName).toMatch(/^Fideos/);
    expect(e.totalGramsOrMl).toBe(180);
    expect(e.stage).toBe('almuerzo');
  });

  it('"agregá una manzana a la cena" arma la revisión con la manzana en la cena (no guarda solo)', async () => {
    const r = await applyEditCommand(parseEditCommand('agregá una manzana a la cena')!, DATE, { foods: [], recipes: [] });
    expect(r.ok && 'preview' in r).toBe(true);
    if (r.ok && 'preview' in r) {
      expect(r.preview.meals).toHaveLength(1);
      expect(r.preview.meals[0].stage).toBe('cena');
      expect(r.preview.meals[0].items[0].food?.name).toMatch(/^Manzana/);
    }
    expect(await db.entries.count()).toBe(0);
  });

  it('si no encuentra qué cambiar, avisa y no toca nada', async () => {
    await db.entries.add(entry('Arroz blanco cocido', 'almuerzo', 180, 234));
    const r = await applyEditCommand(parseEditCommand('sacá la banana de la merienda')!, DATE, { foods: [], recipes: [] });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/No encontré/);
    expect(await db.entries.count()).toBe(1);
  });
});

describe('Bloque 1 — candidatos para lo no reconocido', () => {
  it('ofrece hasta 3 parecidos, sin inventar', () => {
    const c = unknownCandidates('fideos con tuko', []);
    expect(c.length).toBeGreaterThan(0);
    expect(c.length).toBeLessThanOrEqual(3);
    expect(c[0].name).toMatch(/Fideos/);
    expect(unknownCandidates('zzzz qqqq', [])).toEqual([]);
  });
});
