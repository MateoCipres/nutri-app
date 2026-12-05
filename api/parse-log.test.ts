import { describe, expect, it, vi } from 'vitest';
import { handleParseLog, parseBody, rateLimit, RATE_LIMIT, RESPONSE_SCHEMA, sanitizeSemanticParse, systemPrompt, TEMPERATURE } from './parse-log';

const body = { text: 'a la mañana tomé dos mates con tres galletitas de agua sin sal', mode: 'standard', savedMeals: ['Mi batido'], medications: [] };
const semantic = {
  meals: [{ slot: 'desayuno', displayName: 'Galletitas de agua sin sal', baseFoodQuery: 'galletita de agua sin sal', baseCategory: 'panaderia', quantity: 3, unit: 'unidad', explicitGrams: null, components: [] }],
  liquids: [{ name: 'mate', ml: 200, slot: 'desayuno' }],
  medications: [],
  moodAndSymptoms: null,
  activities: [{ type: 'caminata', durationMinutes: 15, notes: 'un ratito' }],
  vitals: { weightKg: null, sleepHours: null, steps: null },
};
const geminiOk = (out: unknown = semantic) =>
  vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }), { status: 200 })) as unknown as typeof fetch;
const sentBody = (f: typeof fetch, i = 0) => JSON.parse((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[i][1].body as string);

describe('/api/parse-log (comprensión semántica)', () => {
  it('sin claves: 200 { fallback: true } sin llamar a nadie', async () => {
    const f = vi.fn() as unknown as typeof fetch;
    expect(await handleParseLog(body, '1.1.1.1', {}, f)).toEqual({ status: 200, body: { fallback: true, fallbackReason: 'missing_key' } });
    expect(f).not.toHaveBeenCalled();
  });

  it('Gemini: gemini-flash-latest primero, temperatura 0.1, JSON estricto con esquema y engine "gemini"', async () => {
    const f = geminiOk();
    const r = await handleParseLog(body, '2.2.2.2', { GEMINI_API_KEY: 'test' }, f);
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('gemini');
    expect(r.body.meals).toMatchObject(semantic.meals);
    expect(r.body.liquids).toEqual(semantic.liquids);
    expect(r.body.activities).toEqual(semantic.activities);
    const url = (f as unknown as { mock: { calls: [string][] } }).mock.calls[0][0];
    expect(url).toContain('/models/gemini-flash-latest:generateContent');
    const sent = sentBody(f);
    expect(sent.generationConfig.temperature).toBe(TEMPERATURE);
    expect(TEMPERATURE).toBe(0.1);
    expect(sent.generationConfig.responseMimeType).toBe('application/json');
    expect(sent.generationConfig.responseSchema).toEqual(RESPONSE_SCHEMA);
  });

  it('la clave viaja en el header, nunca en la URL', async () => {
    const f = geminiOk();
    await handleParseLog(body, '2.2.2.3', { GEMINI_API_KEY: 'secreta' }, f);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).not.toContain('secreta');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('secreta');
  });

  it('modelo no disponible (404): prueba el siguiente', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(semantic) }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await handleParseLog(body, '3.3.3.3', { GEMINI_API_KEY: 'test' }, f);
    expect(r.body.engine).toBe('gemini');
    expect(calls).toHaveLength(2);
  });

  it('Groq sólo de respaldo: si Gemini falla, engine "groq"', async () => {
    const f = vi.fn(async (url: string) =>
      url.includes('groq') ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(semantic) } }] })) : new Response('caído', { status: 500 }),
    ) as unknown as typeof fetch;
    const r = await handleParseLog(body, '3.3.3.4', { GEMINI_API_KEY: 'a', GROQ_API_KEY: 'b' }, f);
    expect(r.body.engine).toBe('groq');
  });

  it('error del proveedor, JSON roto o red caída: { fallback: true }, nunca 500', async () => {
    const bad = vi.fn(async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.4', { GEMINI_API_KEY: 'x' }, bad)).body).toEqual({ fallback: true, fallbackReason: 'gemini_http_500' });
    const broken = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'no es json' }] } }] }))) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.5', { GEMINI_API_KEY: 'x' }, broken)).body).toEqual({ fallback: true, fallbackReason: 'schema_error' });
    const thrown = vi.fn(async () => {
      throw new Error('red');
    }) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.6', { GEMINI_API_KEY: 'x' }, thrown)).body).toEqual({ fallback: true, fallbackReason: 'gemini_network' });
  });

  it('cuerpo inválido: fallback', async () => {
    expect(parseBody({})).toBeNull();
    expect(parseBody('{roto')).toBeNull();
    expect((await handleParseLog({ text: '' }, '5.5.5.5', { GEMINI_API_KEY: 'x' }, geminiOk())).body).toEqual({ fallback: true, fallbackReason: 'invalid_body' });
  });

  it('rate limit: 60 por hora por IP', () => {
    const store = new Map<string, number[]>();
    for (let i = 0; i < RATE_LIMIT; i++) expect(rateLimit('9.9.9.9', 1000 + i, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 2000, store)).toBe(false);
    expect(rateLimit('8.8.8.8', 2000, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 1000 + 60 * 60 * 1000 + 100, store)).toBe(true);
  });

  it('sanitiza: slots, categorías y escalas desconocidas se limpian; cantidades imposibles se descartan', () => {
    const s = sanitizeSemanticParse({
      meals: [
        { slot: 'Cena', displayName: 'Milanesa', baseFoodQuery: 'milanesa de carne', baseCategory: 'carnes', quantity: 1, unit: 'unidad', explicitGrams: 150, components: [{ query: 'puré', grams: 200, category: 'inventada' }, { query: 'nada', grams: -3 }] },
        { slot: 'brunch', baseFoodQuery: 'tostada', quantity: 'dos', unit: 'rebanadas', explicitGrams: -5 },
        { slot: 'cena', baseFoodQuery: '' },
      ],
      liquids: [{ name: 'agua', ml: 0 }, { name: 'agua', ml: '500' }],
      medications: [{ spokenName: 'este medicamento', taken: true, timeContext: 'ahora' }, { spokenName: 3 }],
      moodAndSymptoms: { moodLevel: 'hermoso', energyLevel: 'baja', spokenPhrase: 'medio flojo', notes: null },
      vitals: { weightKg: 900, sleepHours: '7,5', steps: 8000 },
    })!;
    expect(s.meals).toHaveLength(2);
    expect(s.meals[0]).toMatchObject({ slot: 'cena', baseCategory: 'carnes', explicitGrams: 150 });
    expect(s.meals[0].components).toEqual([{ query: 'puré', grams: 200, category: null }]);
    expect(s.meals[1]).toMatchObject({ slot: 'snack', quantity: 1, explicitGrams: null, components: [] });
    expect(s.liquids).toEqual([{ name: 'agua', ml: 500, slot: null }]);
    expect(s.medications).toEqual([{ spokenName: 'este medicamento', taken: true, timeContext: 'ahora' }]);
    expect(s.moodAndSymptoms).toEqual({ moodLevel: null, energyLevel: 'baja', spokenPhrase: 'medio flojo', notes: null });
    expect(s.vitals.weightKg).toBeNull();
    expect(s.vitals.sleepHours).toBe(7.5);
  });

  it('el prompt enseña principios: 3ra persona, correcciones, "barra", platos compuestos, mate y escala de ánimo', () => {
    const p = systemPrompt('prescribed');
    expect(p).toMatch(/3ra/);
    expect(p).toMatch(/vale SÓLO la última versión/);
    expect(p).toMatch(/"barra" = "\/"/);
    expect(p).toMatch(/NO un alimento/);
    expect(p).toMatch(/1 mate cebado = 100 ml/);
    expect(p).toMatch(/800, no 1800/);
    expect(p).toMatch(/"más o menos".*→ regular/);
    expect(p).toMatch(/no recomiendes/);
    expect(p).toMatch(/Nunca inventes/);
  });
});

describe('despliegue', () => {
  it('la función no importa otros módulos locales (Vercel ESM no los resuelve sin extensión)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./parse-log.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from\s+['"]\.\.?\//);
  });
});
