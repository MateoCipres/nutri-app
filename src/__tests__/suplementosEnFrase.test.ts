import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SemanticParse } from '../../api/parse-log';
import { db } from '../db/database';
import { saveDayLog, undoDayLog } from '../services/dayLogService';
import { supplementsContext } from '../services/parseLogClient';
import { matchSupplementFood, supplementFoods } from '../services/supplementFoods';
import { parseFullDayConversationalLog } from '../utils/fullDayParser';
import { groundSemanticParse } from '../utils/llmGrounding';
import type { Supplement } from '../types/nutrition';
import { BATIDO, FOODS, FRASE2 } from './comboFixture';

/**
 * "Un scoop de proteína (la que cargué en suplementos)" es ESA proteína, no un genérico del catálogo, aunque se llame
 * "Vegetal Protein Isolate Gold Nutrition"; y al guardar la comida se marca la toma del día (sin sumar dos veces).
 */

const PROTE: Supplement = { id: 1, name: 'Vegetal Protein Isolate Gold Nutrition', defaultAmount: 35, unit: 'g', active: true, createdAt: 1, addMacrosToDiary: true, macrosPerServing: { calories: 130, protein: 27, carbs: 2, fat: 1.5 } };
const CREA: Supplement = { id: 2, name: 'Creatina + Magnesio', defaultAmount: 7.5, unit: 'g', active: true, createdAt: 2 };
const SUPPS = [PROTE, CREA];
const now = new Date(2026, 11, 7, 19, 14);
const ctx = { foods: [], recipes: [], now, supplements: SUPPS };

const FRASE =
  'Bien, estoy merendando un batido con una banana, un scoop y medio de avena, un scoop y medio de Nestum, una cucharada de pasta de maní, una cucharada de miel, un scoop de proteína la que acabo de cargar recién que la tengo en suplementos y un scoop de una medida digamos de creatina que la cargué también en el suplemento. Aproximadamente 250 ml de leche y 400 ml de agua.';

const allItems = (p: ReturnType<typeof parseFullDayConversationalLog>) => p.meals.flatMap((m) => m.items.flatMap((it) => (it.parts ? it.parts.map((x) => ({ name: x.food.name, grams: x.grams })) : [{ name: it.food?.name ?? `⚠️ ${it.name}`, grams: it.grams }])));

describe('suplementos propios en "Contame tu día"', () => {
  it('"proteína" y "creatina" son los suplementos cargados (por tipo, aunque el nombre sea otro)', () => {
    const foods = supplementFoods(SUPPS);
    expect(matchSupplementFood('proteína', foods)?.supplementId).toBe(1);
    expect(matchSupplementFood('proteína en polvo', foods)?.supplementId).toBe(1);
    expect(matchSupplementFood('whey', foods)?.supplementId).toBe(1);
    expect(matchSupplementFood('la proteína que acabo de cargar', foods)?.supplementId).toBe(1);
    expect(matchSupplementFood('creatina', foods)?.supplementId).toBe(2);
    expect(matchSupplementFood('la Vegetal Protein Gold', foods)?.supplementId).toBe(1);
  });

  it('no confunde: yogur con proteína, una frase entera o un alimento cualquiera siguen siendo otra cosa', () => {
    const foods = supplementFoods(SUPPS);
    for (const q of ['yogur con proteína', 'barrita de proteína', 'batido con banana avena nestum miel y proteína', 'banana', 'vegetales', 'magnesio y potasio de la banana'])
      expect(matchSupplementFood(q, foods), q).toBeNull();
    expect(matchSupplementFood('proteína', [])).toBeNull();
  });

  it('la frase del batido (offline): merienda con banana, avena, Nestum, maní, miel, leche, SU proteína (35 g) y SU creatina (7,5 g)', () => {
    const p = parseFullDayConversationalLog(FRASE, ctx);
    expect(p.meals.map((m) => m.stage)).toEqual(['merienda']);
    const its = allItems(p);
    expect(its.find((x) => x.name === PROTE.name)?.grams).toBe(35);
    expect(its.find((x) => x.name === CREA.name)?.grams).toBe(7.5);
    for (const n of ['Banana', 'Avena', 'Nestum', 'maní', 'Miel', 'Leche']) expect(its.some((x) => x.name.includes(n)), n).toBe(true);
    expect(its.filter((x) => x.name.startsWith('⚠️'))).toEqual([]);
    expect(p.liquids.map((l) => l.ml)).toEqual([400]);
  });

  it('con IA: el componente "proteína en polvo" es SU proteína y la creatina usa SU medida aunque la IA estime 30 g', () => {
    const none = { liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null } };
    const sp: SemanticParse = {
      ...none,
      engine: 'gemini',
      meals: [
        {
          slot: 'merienda',
          displayName: 'Batido',
          baseFoodQuery: 'banana',
          baseCategory: 'frutas',
          quantity: 1,
          unit: 'unidad',
          explicitGrams: null,
          components: [
            { query: 'avena', grams: 45, category: 'cereales' },
            { query: 'proteína en polvo', grams: 35, category: null },
            { query: 'creatina', grams: 30, category: null },
          ],
        },
        { slot: 'merienda', displayName: 'Creatina', baseFoodQuery: 'creatina', baseCategory: null, quantity: 1, unit: 'scoop', explicitGrams: 30, components: [] },
      ],
    } as SemanticParse;
    const p = groundSemanticParse(sp, ctx);
    const its = allItems(p);
    expect(its.filter((x) => x.name === PROTE.name).map((x) => x.grams)).toEqual([35]);
    expect(its.filter((x) => x.name === CREA.name).map((x) => x.grams)).toEqual([7.5, 7.5]);
  });

  it('a la IA se le mandan los suplementos con su toma y macros', () => {
    const c = supplementsContext(SUPPS);
    expect(c[0]).toMatchObject({ name: PROTE.name, kcal: 130, protein: 27, serving: '1 scoop 35 g', origin: 'propio' });
    expect(c[1]).toMatchObject({ name: CREA.name, kcal: 0, serving: '1 scoop 7.5 g' });
  });

  describe('al guardar', () => {
    const DATE = '2026-12-07';
    beforeEach(async () => {
      await Promise.all([db.entries.clear(), db.supplements.clear(), db.supplementLogs.clear(), db.foods.clear(), db.waterLogs.clear()]);
      await db.supplements.bulkAdd([{ ...PROTE, stockServings: 20 }, CREA]);
    });

    it('marca la proteína y la creatina como tomadas hoy, sin sumar la proteína dos veces ni copiarla a Alimentos; Deshacer lo revierte', async () => {
      const p = parseFullDayConversationalLog(FRASE, ctx);
      const kcalComida = p.meals.flatMap((m) => m.items).reduce((a, it) => a + it.calories, 0);
      const undo = await saveDayLog(p, { date: DATE, clinical: false, weightKg: 70 });
      const logs = await db.supplementLogs.where('date').equals(DATE).toArray();
      expect(logs.map((l) => [l.supplementId, l.amountTaken, l.viaMeal]).sort()).toEqual([
        [1, 35, true],
        [2, 7.5, true],
      ]);
      const entries = await db.entries.where('date').equals(DATE).toArray();
      expect(entries.reduce((a, e) => a + e.calories, 0)).toBe(kcalComida);
      expect(entries.some((e) => e.supplementLogId != null)).toBe(false);
      expect((await db.foods.toArray()).some((f) => f.name === PROTE.name || f.name === CREA.name)).toBe(false);
      expect((await db.supplements.get(1))?.stockServings).toBe(19);

      await undoDayLog(undo);
      expect(await db.supplementLogs.where('date').equals(DATE).count()).toBe(0);
      expect((await db.supplements.get(1))?.stockServings).toBe(20);
    });

    it('si ya estaba marcado a mano hoy, no lo marca otra vez', async () => {
      await db.supplementLogs.add({ date: DATE, supplementId: 2, time: '09:00', amountTaken: 7.5 });
      await saveDayLog(parseFullDayConversationalLog(FRASE, ctx), { date: DATE, clinical: false, weightKg: 70 });
      expect((await db.supplementLogs.where('date').equals(DATE).toArray()).filter((l) => l.supplementId === 2)).toHaveLength(1);
    });
  });
});

describe('combinada guardada ("Batido") + lo que se dijo de ella', () => {
  const ctx2 = { foods: FOODS, recipes: [BATIDO], supplements: SUPPS, now: new Date(2026, 11, 7, 19, 26) };
  const ingsOf = (p: ReturnType<typeof parseFullDayConversationalLog>) => p.meals.flatMap((m) => m.items).find((i) => i.name === 'Batido')?.ingredients ?? [];
  const expectOneBatido = (p: ReturnType<typeof parseFullDayConversationalLog>) => {
    const items = p.meals.flatMap((m) => m.items);
    expect(items.map((i) => i.name)).toEqual(['Batido']);
    const names = ingsOf(p).map((x) => x.foodName);
    expect(names.filter((n) => /leche/i.test(n))).toEqual(['Leche entera']);
    expect(names.filter((n) => /prote/i.test(n))).toEqual([SUPPS[0].name]);
    expect(names).toContain(SUPPS[1].name);
    const g = (re: RegExp) => ingsOf(p).find((x) => re.test(x.foodName))?.totalGramsOrMl;
    expect(g(/Leche/)).toBe(250);
    expect(g(/Vegetal/)).toBe(35);
    expect(g(/Creatina/)).toBe(7.5);
    expect(p.liquids.map((l) => l.ml)).toEqual([400]);
  };

  it('offline: una sola leche (la entera), SU proteína en lugar de "Proteína Whey", la creatina adentro y las cantidades dichas', () => {
    const p = parseFullDayConversationalLog(FRASE2, ctx2);
    expectOneBatido(p);
    const g = (re: RegExp) => ingsOf(p).find((x) => re.test(x.foodName))?.totalGramsOrMl;
    expect(g(/Avena/)).toBe(45);
    expect(g(/NESTUM/)).toBe(38); // un scoop y un cuarto
  });

  it('con IA: la leche entera que llega como bebida reemplaza a la descremada del batido y los componentes traen sus gramos', () => {
    const sp = {
      engine: 'gemini',
      medications: [],
      moodAndSymptoms: null,
      activities: [],
      vitals: { weightKg: null, sleepHours: null, steps: null },
      meals: [
        {
          slot: 'merienda',
          displayName: 'Batido',
          baseFoodQuery: 'batido',
          baseCategory: null,
          quantity: 1,
          unit: 'unidad',
          explicitGrams: null,
          components: [
            { query: 'banana', grams: 120, category: 'frutas' },
            { query: 'avena instantánea', grams: 45, category: 'cereales' },
            { query: 'nestum', grams: 37, category: 'cereales' },
            { query: 'pasta de maní', grams: 15, category: null },
            { query: 'miel', grams: 20, category: null },
            { query: 'proteína del suplemento', grams: 30, category: null },
            { query: 'creatina del suplemento', grams: 30, category: null },
          ],
        },
      ],
      liquids: [
        { name: 'leche entera', ml: 250, slot: 'merienda' },
        { name: 'agua', ml: 400, slot: 'merienda' },
      ],
    } as unknown as SemanticParse;
    const p = groundSemanticParse(sp, ctx2);
    expectOneBatido(p);
    expect(ingsOf(p).find((x) => /NESTUM/.test(x.foodName))?.totalGramsOrMl).toBe(37);
  });

  it('lo suelto que no es del batido queda aparte (el café con leche no reemplaza la leche del batido)', () => {
    const p = parseFullDayConversationalLog('merendé un batido y un café con leche', ctx2);
    const items = p.meals.flatMap((m) => m.items);
    expect(items.length).toBe(2);
    expect(ingsOf(p).some((x) => x.foodName === 'Leche descremada')).toBe(true);
  });

  it('al guardar el batido con la proteína adentro, se marcan las dos tomas', async () => {
    await Promise.all([db.entries.clear(), db.supplements.clear(), db.supplementLogs.clear(), db.recipes.clear()]);
    await db.supplements.bulkAdd(SUPPS);
    await saveDayLog(parseFullDayConversationalLog(FRASE2, ctx2), { date: '2026-12-08', clinical: false, weightKg: 70 });
    expect((await db.supplementLogs.where('date').equals('2026-12-08').toArray()).map((l) => [l.supplementId, l.amountTaken]).sort()).toEqual([
      [1, 35],
      [2, 7.5],
    ]);
  });
});

describe('respuesta REAL de Gemini a la frase del batido (07/12, capturada de producción)', () => {
  it('un solo Batido: leche entera (no dos leches), SU proteína 35 g, SU creatina 7,5 g, Nestum 47 g y el agua aparte', async () => {
    const real = (await import('./__fixtures__/gemini-batido-real.json')).default as unknown as SemanticParse;
    const p = groundSemanticParse(real, { foods: FOODS, recipes: [BATIDO], supplements: SUPPS, now: new Date(2026, 11, 7, 20, 27) }, FRASE2);
    const items = p.meals.flatMap((m) => m.items);
    expect(items.map((i) => i.name)).toEqual(['Batido']);
    const ings = items[0].ingredients ?? [];
    const g = (re: RegExp) => ings.filter((x) => re.test(x.foodName)).map((x) => x.totalGramsOrMl);
    expect(ings.filter((x) => /leche/i.test(x.foodName)).map((x) => x.foodName)).toEqual(['Leche entera']);
    expect(g(/Vegetal/)).toEqual([35]);
    expect(g(/Creatina/)).toEqual([7.5]);
    expect(g(/NESTUM/)).toEqual([47]);
    expect(ings.some((x) => x.foodName === 'Proteína Whey')).toBe(false);
    expect(p.liquids.map((l) => l.ml)).toEqual([400]);
  });
});
