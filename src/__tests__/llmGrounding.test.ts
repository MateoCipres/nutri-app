import { describe, expect, it, vi } from 'vitest';
import type { SemanticParse } from '../../api/parse-log';
import { groundFood, groundSemanticParse, moodSummary, setPartGrams, SEMANTIC_MIN } from '../utils/llmGrounding';
import { requestSemanticParse, understandDayLog } from '../services/parseLogClient';
import { ctx, find, items, known, ml, noneOf, stageOf, unknownItems } from './dictationHelpers';

/**
 * v12.2 · Comprensión semántica (Gemini) + aterrizaje en la base local.
 * Las salidas de Gemini están simuladas tal como las devuelve con el prompt de producción: lo que se prueba es que la
 * app CONFÍA en esa comprensión (no la re-interpreta con palabras clave) y calcula kcal / Na / K desde su base.
 */

const vitals = { weightKg: null, sleepHours: null, steps: null };
const none = { meals: [], liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals };

// Escenario 1: "Comí unas medialunas de snacks dos precisamente con queso derretido adentro y de cena comí una
// hamburguesa con doble bife lechuga tomate Paleta y queso y tomé un termo de mate de 800 ml también en la merienda
// barra snack así que eso puedes agregarlo ahí"
const escenario1: SemanticParse = {
  ...none,
  engine: 'gemini',
  meals: [
    { slot: 'snack', displayName: 'Medialunas con queso derretido', baseFoodQuery: 'medialuna', baseCategory: 'panaderia', quantity: 2, unit: 'unidad', explicitGrams: null, components: [{ query: 'queso', grams: 40, category: 'lacteos' }] },
    {
      slot: 'cena',
      displayName: 'Hamburguesa doble con lechuga, tomate, paleta y queso',
      baseFoodQuery: 'medallón de carne de hamburguesa',
      baseCategory: 'carnes',
      quantity: 2,
      unit: 'unidad',
      explicitGrams: null,
      components: [
        { query: 'pan de hamburguesa', grams: 70, category: 'panaderia' },
        { query: 'lechuga', grams: 15, category: 'verduras' },
        { query: 'tomate', grams: 30, category: 'verduras' },
        { query: 'paleta', grams: 20, category: 'carnes' },
        { query: 'queso', grams: 20, category: 'lacteos' },
      ],
    },
  ],
  liquids: [{ name: 'mate', ml: 800, slot: 'merienda' }],
};

// Escenario 2: "Sí, porque José ahora tomó este medicamento y bueno, y ahora se siente más o menos"
const escenario2: SemanticParse = {
  ...none,
  engine: 'gemini',
  medications: [{ spokenName: 'este medicamento', taken: true, timeContext: 'ahora' }],
  moodAndSymptoms: { moodLevel: 'regular', energyLevel: null, spokenPhrase: 'se siente más o menos', notes: null },
};

// Escenario 3: "A la mañana tomé dos mates con tres galletitas de agua sin sal y caminé un ratito"
const escenario3: SemanticParse = {
  ...none,
  engine: 'gemini',
  meals: [{ slot: 'desayuno', displayName: 'Galletitas de agua sin sal', baseFoodQuery: 'galletita de agua sin sal', baseCategory: 'panaderia', quantity: 3, unit: 'unidad', explicitGrams: null, components: [] }],
  liquids: [{ name: 'mate', ml: 200, slot: 'desayuno' }],
  activities: [{ type: 'caminata', durationMinutes: 15, notes: 'un ratito' }],
};

describe('Escenario 1: medialunas con queso, hamburguesa completa y termo de 800 ml', () => {
  const p = groundSemanticParse(escenario1, ctx);

  it('2 medialunas con queso: UN solo ítem con sus componentes, en Snack', () => {
    const m = find(p, /^Medialunas con queso/)!;
    expect(m).toBeTruthy();
    expect(m.ingredients!.map((x) => x.foodName).join(' | ')).toMatch(/Medialuna/);
    expect(m.ingredients!.map((x) => x.foodName).join(' | ')).toMatch(/Queso/);
    expect(m.ingredients![0].totalGramsOrMl).toBeGreaterThanOrEqual(100); // 2 unidades
    expect(stageOf(p, /^Medialunas/)).toBe('Snack');
  });

  it('CERO barrita proteica ("merienda barra snack" es un artefacto del dictado)', () => {
    expect(noneOf(p, /barr/i, /prote/i)).toEqual([]);
    expect(unknownItems(p)).toEqual([]);
  });

  it('hamburguesa doble con los 5 componentes + 2 medallones, en Cena', () => {
    const h = find(p, /^Hamburguesa doble/)!;
    expect(h.ingredients).toHaveLength(6);
    const ings = h.ingredients!.map((x) => x.foodName).join(' | ');
    for (const re of [/hamburguesa/i, /Pan/, /Lechuga/, /Tomate/, /Paleta/, /Queso/]) expect(ings).toMatch(re);
    expect(h.ingredients![0].totalGramsOrMl).toBeGreaterThanOrEqual(200); // doble bife
    expect(h.calories).toBeGreaterThan(600);
    expect(stageOf(p, /^Hamburguesa/)).toBe('Cena');
    expect(noneOf(p, /Milanesa/, /Lomito/, /Empanada/)).toEqual([]);
  });

  it('termo de mate de 800 ml = 800 ml (una sola vez)', () => {
    expect(ml(p, /Mate/)).toBe(800);
    expect(p.liquids).toHaveLength(1);
  });

  it('kcal, sodio y potasio salen de la base (no del modelo)', () => {
    const h = find(p, /^Hamburguesa doble/)!;
    expect(h.calories).toBe(Math.round(h.ingredients!.reduce((a, x) => a + x.calories, 0)));
    expect(h.sodiumMg).toBeGreaterThan(0);
    expect(p.engine).toBe('ia');
  });

  it('cambiar los gramos de un componente recalcula todo', () => {
    const h = find(p, /^Hamburguesa doble/)!;
    const qi = h.ingredients!.findIndex((x) => /Queso/.test(x.foodName));
    const mas = setPartGrams(h, qi, 60);
    expect(mas.ingredients![qi].totalGramsOrMl).toBe(60);
    expect(mas.calories).toBeGreaterThan(h.calories);
    expect(mas.sodiumMg!).toBeGreaterThan(h.sodiumMg!);
    expect(setPartGrams(h, null, h.grams * 2).calories).toBeGreaterThan(h.calories * 1.9);
  });
});

describe('Escenario 2: 3ra persona, remedio sin nombre y ánimo coloquial', () => {
  it('sin remedios cargados: tarjeta genérica "Medicación tomada"', () => {
    const p = groundSemanticParse(escenario2, ctx);
    expect(p.medications).toHaveLength(1);
    expect(p.medications[0]).toMatchObject({ name: 'Medicación tomada', generic: true, timeContext: 'ahora' });
  });

  it('con un solo remedio activo: es ese', () => {
    const p = groundSemanticParse(escenario2, { ...ctx, medications: [{ id: 7, name: 'Losartán 50 mg', active: true }] });
    expect(p.medications[0]).toMatchObject({ name: 'Losartán 50 mg', medicationId: 7 });
  });

  it('«se siente más o menos» → Ánimo: Regular, con la frase original', () => {
    const p = groundSemanticParse(escenario2, ctx);
    expect(p.mood).toBeTruthy();
    expect(p.mood!.level).toBe('regular');
    expect(p.mood!.tags).toContain('Ánimo: Regular');
    expect(moodSummary(p.mood!)).toBe('Ánimo: Regular («se siente más o menos»)');
    expect(items(p)).toEqual([]);
  });
});

describe('Escenario 3: dos mates, tres galletitas sin sal y caminata', () => {
  const p = groundSemanticParse(escenario3, ctx);

  it('200 ml de mate', () => expect(ml(p, /Mate/)).toBe(200));

  it('3 galletitas de agua SIN SAL (la variante, no la común), en Desayuno', () => {
    const g = find(p, /Galletit/)!;
    expect(g).toBeTruthy();
    expect(g.name).toMatch(/sin sal/i);
    expect(g.grams).toBeGreaterThanOrEqual(15);
    expect(g.grams).toBeLessThanOrEqual(40);
    expect(stageOf(p, /Galletit/)).toBe('Desayuno');
  });

  it('caminata de ~15 minutos', () => {
    expect(p.workouts).toHaveLength(1);
    expect(p.workouts[0].label).toMatch(/[Cc]aminata/);
    expect(p.workouts[0].durationMin).toBe(15);
  });
});

describe('Aterrizaje semántico: nunca cruza categorías', () => {
  it('una carne nunca se aterriza en una panificación (ni al revés)', () => {
    const pool = { foods: [] };
    const carne = groundFood('medallón de carne de hamburguesa', 'carnes', pool);
    expect(carne).toBeTruthy();
    expect(carne!.food.name).not.toMatch(/Pan|Medialuna|Barrita/);
    expect(groundFood('polvo mágico lunar', 'snacks', pool)).toBeNull();
  });

  it('el umbral semántico es 0,75', () => expect(SEMANTIC_MIN).toBe(0.75));

  it('lo que no está en la base queda ⚠️ No reconocido, sin calorías, y no se pierde', () => {
    const p = groundSemanticParse({ ...none, engine: 'gemini', meals: [{ slot: 'cena', displayName: 'Polvo mágico lunar', baseFoodQuery: 'polvo mágico lunar', baseCategory: null, quantity: 1, unit: 'porcion', explicitGrams: null, components: [] }] }, ctx);
    expect(unknownItems(p)).toHaveLength(1);
    expect(unknownItems(p)[0].calories).toBe(0);
    expect(known(p)).toEqual([]);
  });

  it('bebida con calorías que vino como líquido va a comidas en ml', () => {
    const g = groundSemanticParse({ ...none, engine: 'gemini', liquids: [{ name: 'leche', ml: 250, slot: 'desayuno' }] }, ctx);
    expect(find(g, /^Leche/)!.grams).toBe(250);
    expect(g.liquids).toEqual([]);
  });
});

describe('Cliente: el motor offline SÓLO sin IA disponible', () => {
  const ok = (sp: SemanticParse) => vi.fn(async () => new Response(JSON.stringify(sp))) as unknown as typeof fetch;

  it('Gemini respondió: se usa SU comprensión, aunque el parser local entendería otra cosa', async () => {
    const frase = 'Comí unas medialunas de snacks dos precisamente con queso derretido adentro y de cena comí una hamburguesa con doble bife lechuga tomate Paleta y queso y tomé un termo de mate de 800 ml también en la merienda barra snack así que eso puedes agregarlo ahí';
    const p = await understandDayLog(frase, ctx, 'standard', ok(escenario1));
    expect(p.engine).toBe('ia');
    expect(noneOf(p, /barr/i)).toEqual([]);
    expect(find(p, /^Hamburguesa doble/)!.ingredients).toHaveLength(6);
  });

  it('Gemini respondió vacío: NO se completa con palabras clave', async () => {
    const p = await understandDayLog('comí una banana', ctx, 'standard', ok({ ...none, engine: 'gemini' }));
    expect(p.engine).toBe('ia');
    expect(items(p)).toEqual([]);
  });

  it('{ fallback: true }: motor offline', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ fallback: true }))) as unknown as typeof fetch;
    const p = await understandDayLog('comí una banana', ctx, 'standard', f);
    expect(p.engine).toBe('local');
    expect(find(p, /Banana/)).toBeTruthy();
  });

  it('HTTP 500, red caída o respuesta ilegible: motor offline', async () => {
    expect(await requestSemanticParse({ text: 'x', mode: 'standard', savedMeals: [], medications: [] }, vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch)).toEqual({ ok: false, reason: 'http', detail: 'http_500' });
    const thrown = vi.fn(async () => {
      throw new Error('red');
    }) as unknown as typeof fetch;
    expect(await requestSemanticParse({ text: 'x', mode: 'standard', savedMeals: [], medications: [] }, thrown)).toEqual({ ok: false, reason: 'network' });
    expect(await requestSemanticParse({ text: 'x', mode: 'standard', savedMeals: [], medications: [] }, vi.fn(async () => new Response('<html>')) as unknown as typeof fetch)).toEqual({ ok: false, reason: 'invalid' });
    const p = await understandDayLog('tomé dos mates', ctx, 'standard', thrown);
    expect(p.engine).toBe('local');
    expect(ml(p, /Mate/)).toBe(200);
  });

  it('sin conexión (navigator.onLine === false): ni siquiera llama al servidor', async () => {
    const f = vi.fn() as unknown as typeof fetch;
    vi.stubGlobal('navigator', { onLine: false });
    try {
      expect(await requestSemanticParse({ text: 'x', mode: 'standard', savedMeals: [], medications: [] }, f)).toEqual({ ok: false, reason: 'offline' });
      expect(f).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('la IA tarda: el celular espera más que el servidor y, si igual se corta, dice "tardó" (no "sin red")', () => {
  it('espera hasta 28 s (más que los 22 s del servidor) y el corte por tiempo se informa como timeout', async () => {
    const { SEMANTIC_TIMEOUT_MS } = await import('../services/parseLogClient');
    expect(SEMANTIC_TIMEOUT_MS).toBeGreaterThan(25000);
    const slow = ((_u: string, init: { signal: AbortSignal }) =>
      new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch;
    const r = await requestSemanticParse({ text: 'comí una banana', mode: 'standard', savedMeals: [], medications: [] }, slow, 20);
    expect(r).toEqual({ ok: false, reason: 'network', detail: 'timeout' });
    const { fallbackLabel } = await import('../components/layout/EnginePill');
    expect(fallbackLabel('timeout')).toBe('Gemini tardó demasiado');
  });
});
