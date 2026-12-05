import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LlmParse } from '../../api/parse-log';
import { groundLlmParse } from '../utils/llmGrounding';
import { resetLlmAvailability, understandDayLog } from '../services/parseLogClient';
import { ctx, find, known, ml, noneOf, unknownItems } from './dictationHelpers';

const habits = { sleepHours: null, dailySteps: null, workoutNote: null, weightKg: null, moodLabel: null, moodNote: null };
const reported: LlmParse = {
  meals: [
    { moment: 'Snack', query: 'medialuna', quantity: 2, unit: 'unidad', estimatedGrams: 110, modifications: null },
    { moment: 'Snack', query: 'queso', quantity: 2, unit: 'feta', estimatedGrams: 40, modifications: null },
    { moment: 'Cena', query: 'hamburguesa doble con huevo, lechuga, tomate, paleta y queso', quantity: 1, unit: 'unidad', estimatedGrams: 420, modifications: null },
    // El modelo inventa calorías o nombres raros: no importa, se aterriza contra la base o queda "No reconocido".
    { moment: 'Cena', query: 'polvo mágico lunar', quantity: 1, unit: 'porcion', estimatedGrams: 50, modifications: null },
  ],
  liquids: [{ beverage: 'mate', totalMl: 800, containerType: 'termo' }],
  medications: ['pastilla de la presión'],
  habits: { ...habits, weightKg: 76.4, sleepHours: 7 },
};

describe('Aterrizaje del JSON del LLM contra la base local', () => {
  const p = groundLlmParse(reported, ctx);

  it('las kcal salen de la base, no del modelo', () => {
    const m = find(p, /^Medialuna/)!;
    expect(m.grams).toBe(110);
    expect(m.food!.calories).toBeGreaterThan(0);
    expect(m.calories).toBe(Math.round((m.food!.calories / m.food!.baseAmount) * 110));
  });

  it('platos armados con el constructor determinístico (≈ 850–950 kcal)', () => {
    const h = find(p, /^Hamburguesa doble/)!;
    expect(h.calories).toBeGreaterThanOrEqual(850);
    expect(h.calories).toBeLessThanOrEqual(950);
    expect(noneOf(p, /Milanesa/, /Lomito/, /Empanada/)).toEqual([]);
  });

  it('lo que no está en la base queda "No reconocido", sin calorías', () => {
    expect(unknownItems(p).map((i) => i.raw).join()).toMatch(/polvo/);
    expect(unknownItems(p)[0].calories).toBe(0);
  });

  it('líquidos, remedios y hábitos', () => {
    expect(ml(p, /Mate/)).toBe(800);
    expect(p.medications).toHaveLength(1);
    expect(p.weightKg).toBe(76.4);
    expect(p.sleepHours).toBe(7);
    expect(p.engine).toBe('ia');
  });

  it('bebida con calorías que vino como líquido va a comidas en ml', () => {
    const g = groundLlmParse({ meals: [], liquids: [{ beverage: 'leche', totalMl: 1000, containerType: 'ml' }], medications: [], habits }, ctx);
    expect(find(g, /^Leche/)!.grams).toBe(1000);
  });

  it('combo guardado con modificaciones (multiplicador)', () => {
    const recipe = { id: 3, name: 'Mi batido', servings: 1, ingredients: [{ foodId: 1, foodName: 'Banana', portionLabel: '1 unidad', totalGramsOrMl: 120, calories: 107, protein: 1.3, carbs: 27, fat: 0.4 }], totalCalories: 107, totalProtein: 1.3, totalCarbs: 27, totalFat: 0.4, createdAt: 0 };
    const g = groundLlmParse({ meals: [{ moment: 'Desayuno', query: 'Mi batido', quantity: 1, unit: 'unidad', estimatedGrams: null, modifications: { add: [], remove: [], multiplier: 2 } }], liquids: [], medications: [], habits }, { ...ctx, recipes: [recipe as never] });
    expect(known(g)[0].calories).toBe(214);
  });
});

describe('Cliente: Nivel 1 → Nivel 2 sin errores', () => {
  afterEach(() => resetLlmAvailability());

  it('servidor sin clave ({ available: false }): usa el parser offline', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ available: false }))) as unknown as typeof fetch;
    const p = await understandDayLog('tomé dos mates', ctx, 'standard', f);
    expect(p.engine).toBe('local');
    expect(ml(p, /Mate/)).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('POST responde { fallback: true }: parser offline', async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { fallback: true } : { available: true }))) as unknown as typeof fetch;
    const p = await understandDayLog('comí una banana', ctx, 'standard', f);
    expect(p.engine).toBe('local');
    expect(find(p, /Banana/)).toBeTruthy();
  });

  it('red caída: parser offline', async () => {
    const f = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const p = await understandDayLog('comí una banana', ctx, 'standard', f);
    expect(p.engine).toBe('local');
  });

  it('con IA: usa el JSON aterrizado', async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { parsed: reported } : { available: true }))) as unknown as typeof fetch;
    const p = await understandDayLog('frase', ctx, 'standard', f);
    expect(p.engine).toBe('ia');
    expect(ml(p, /Mate/)).toBe(800);
  });
});
