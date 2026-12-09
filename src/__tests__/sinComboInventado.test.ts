import { describe, expect, it } from 'vitest';
import type { SemanticParse } from '../../api/parse-log';
import { parseFullDayConversationalLog } from '../utils/fullDayParser';
import { comboNamed, groundSemanticParse } from '../utils/llmGrounding';
import { BATIDO, FOODS, SUPPS } from './comboFixture';

/** 09/12: "en una taza" con ingredientes del Batido, sin decir batido → no es el Batido. */
const TAZA = 'Medio scoop de nestum, medio de avena, un scoop de granola. 50ml de leche y un poco de miel';
const ctx = { foods: FOODS, recipes: [BATIDO], supplements: SUPPS, now: new Date(2026, 11, 9, 13, 30) };

/** Lo que devolvió Gemini (se tomó el combo por parecido). */
const gemini = (name: string): SemanticParse =>
  ({
    engine: 'gemini',
    meals: [
      {
        slot: 'almuerzo',
        displayName: name,
        baseFoodQuery: name,
        baseCategory: 'fitness',
        quantity: 1,
        unit: 'unidad',
        explicitGrams: null,
        components: [
          { query: 'leche', grams: 50, category: 'lacteos' },
          { query: 'Nestum', grams: 13, category: 'cereales' },
          { query: 'avena', grams: 20, category: 'cereales' },
          { query: 'miel', grams: 10, category: 'endulzantes' },
        ],
        saveAsComboName: null,
      },
    ],
    liquids: [],
    medications: [],
    moodAndSymptoms: null,
    activities: [],
    vitals: { weightKg: null, sleepHours: null, steps: null },
  }) as unknown as SemanticParse;

describe('combinada sólo si se nombra (09/12: "no me hice un batido, era en una taza")', () => {
  it('comboNamed: el título o una palabra propia; ingredientes parecidos no', () => {
    expect(comboNamed('Batido', 'me tomé el batido de siempre')).toBe(true);
    expect(comboNamed('Batido', 'dos batidos')).toBe(true);
    expect(comboNamed('Mi hamburguesa', 'comí la hamburguesa')).toBe(true);
    expect(comboNamed('Batido', TAZA)).toBe(false);
  });

  it('Gemini dice "Batido" pero no lo nombró: una comida suelta con lo que dijo, sin banana ni whey del combo', () => {
    const p = groundSemanticParse(gemini('Batido'), ctx, TAZA);
    const items = p.meals.flatMap((m) => m.items);
    expect(items.map((i) => i.name)).not.toContain('Batido');
    const ings = items.flatMap((i) => i.ingredients ?? (i.food ? [{ foodName: i.food.name, totalGramsOrMl: i.grams }] : []));
    const names = ings.map((x) => x.foodName).join(' | ');
    expect(names).not.toMatch(/Banana|Whey|pasta de Man/i);
    expect(names).toMatch(/NESTUM/);
    expect(names).toMatch(/Avena/i);
    expect(names).toMatch(/Miel/i);
    expect(ings.reduce((a, x) => a + x.totalGramsOrMl, 0)).toBe(93);
  });

  it('Gemini lo llama "Batido casero" con base avena: el nombre sale de lo que dijo, no de su combinada', () => {
    const sp = gemini('Batido casero');
    (sp.meals[0] as { baseFoodQuery: string }).baseFoodQuery = 'avena';
    const items = groundSemanticParse(sp, ctx, TAZA).meals.flatMap((m) => m.items);
    expect(items.map((i) => i.name)).toEqual(['Avena, leche, nestum y miel']);
  });

  it('si dice "batido", sí es su Batido', () => {
    const p = groundSemanticParse(gemini('Batido'), ctx, `me tomé el batido: ${TAZA}`);
    expect(p.meals.flatMap((m) => m.items).map((i) => i.name)).toEqual(['Batido']);
  });

  it('el lector offline tampoco lo arma como Batido', () => {
    const p = parseFullDayConversationalLog(TAZA, ctx);
    expect(p.meals.flatMap((m) => m.items).map((i) => i.name)).not.toContain('Batido');
  });
});
