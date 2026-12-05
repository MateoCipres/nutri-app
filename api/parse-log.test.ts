import { describe, expect, it, vi } from 'vitest';
import { handleParseLog, parseBody, rateLimit, RATE_LIMIT, sanitizeLlmParse, systemPrompt } from './parse-log';

const body = { text: 'comí dos medialunas y tomé dos mates', mode: 'standard', savedMeals: ['Mi batido'], medications: [] };
const llmJson = {
  meals: [{ moment: 'Merienda', query: 'medialuna', quantity: 2, unit: 'unidad', estimatedGrams: 110, modifications: null }],
  liquids: [{ beverage: 'mate', totalMl: 200, containerType: 'mate' }],
  medications: [],
  habits: { sleepHours: null, dailySteps: null, workoutNote: null, weightKg: null, moodLabel: null, moodNote: null },
};
const groqOk = () =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(llmJson) } }] }), { status: 200 })) as unknown as typeof fetch;

describe('/api/parse-log', () => {
  it('sin claves: 200 { fallback: true } sin llamar a nadie', async () => {
    const f = vi.fn() as unknown as typeof fetch;
    const r = await handleParseLog(body, '1.1.1.1', {}, f);
    expect(r).toEqual({ status: 200, body: { fallback: true } });
    expect(f).not.toHaveBeenCalled();
  });

  it('con GROQ_API_KEY: llama-3.3-70b-versatile, JSON mode, temperature 0.1 y devuelve el JSON validado', async () => {
    const f = groqOk();
    const r = await handleParseLog(body, '2.2.2.2', { GROQ_API_KEY: 'test' }, f);
    expect(r.status).toBe(200);
    expect(r.body.parsed).toEqual(llmJson);
    const sent = JSON.parse((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body as string);
    expect(sent.model).toBe('llama-3.3-70b-versatile');
    expect(sent.temperature).toBe(0.1);
    expect(sent.response_format).toEqual({ type: 'json_object' });
  });

  it('con GEMINI_API_KEY: responseMimeType JSON y prueba otro modelo si da 404', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(url);
      expect(JSON.parse(init.body as string).generationConfig.responseMimeType).toBe('application/json');
      if (calls.length === 1) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(llmJson) }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await handleParseLog(body, '3.3.3.3', { GEMINI_API_KEY: 'test' }, f);
    expect(r.body.parsed).toEqual(llmJson);
    expect(calls[0]).toContain('gemini-2.5-flash');
    expect(calls).toHaveLength(2);
  });

  it('error del proveedor o JSON roto: fallback, nunca 500', async () => {
    const bad = vi.fn(async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.4', { GROQ_API_KEY: 'x' }, bad)).body).toEqual({ fallback: true });
    const broken = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'no es json' } }] }))) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.5', { GROQ_API_KEY: 'x' }, broken)).body).toEqual({ fallback: true });
    const thrown = vi.fn(async () => {
      throw new Error('red');
    }) as unknown as typeof fetch;
    expect((await handleParseLog(body, '4.4.4.6', { GROQ_API_KEY: 'x' }, thrown)).body).toEqual({ fallback: true });
  });

  it('cuerpo inválido: fallback', async () => {
    expect(parseBody({})).toBeNull();
    expect(parseBody('{roto')).toBeNull();
    expect((await handleParseLog({ text: '' }, '5.5.5.5', { GROQ_API_KEY: 'x' }, groqOk())).body).toEqual({ fallback: true });
  });

  it('rate limit: 60 por hora por IP', () => {
    const store = new Map<string, number[]>();
    for (let i = 0; i < RATE_LIMIT; i++) expect(rateLimit('9.9.9.9', 1000 + i, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 2000, store)).toBe(false);
    expect(rateLimit('8.8.8.8', 2000, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 1000 + 60 * 60 * 1000 + 100, store)).toBe(true);
  });

  it('sanitiza: descarta cantidades inválidas, momentos y unidades desconocidas, pesos imposibles', () => {
    const s = sanitizeLlmParse({
      meals: [
        { moment: 'cena', query: 'milanesa', quantity: 1, unit: 'unidad', estimatedGrams: 150 },
        { moment: 'Brunch', query: 'tostada', quantity: 'dos', unit: 'rebanadas', estimatedGrams: -5 },
        { moment: 'Cena', query: '', quantity: 1 },
      ],
      liquids: [{ beverage: 'agua', totalMl: 0 }, { beverage: 'agua', totalMl: '500' }],
      medications: ['losartán', 3],
      habits: { weightKg: 900, sleepHours: '7,5', dailySteps: 8000 },
    })!;
    expect(s.meals).toHaveLength(2);
    expect(s.meals[0].moment).toBe('Cena');
    expect(s.meals[1]).toMatchObject({ moment: 'Snack', unit: 'unidad', quantity: 1, estimatedGrams: null });
    expect(s.liquids).toEqual([{ beverage: 'agua', totalMl: 500, containerType: '' }]);
    expect(s.medications).toEqual(['losartán']);
    expect(s.habits.weightKg).toBeNull();
    expect(s.habits.sleepHours).toBe(7.5);
  });

  it('el prompt fija las reglas de envases y mate', () => {
    const p = systemPrompt('standard');
    expect(p).toMatch(/1 mate \(cebado\) = 100 ml/);
    expect(p).toMatch(/termo de mate de 800 ml/);
    expect(p).toMatch(/NUNCA sumes/);
  });
});

describe('despliegue', () => {
  it('la función no importa otros módulos locales (Vercel ESM no los resuelve sin extensión)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./parse-log.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from\s+['"]\.\.?\//);
  });
});
