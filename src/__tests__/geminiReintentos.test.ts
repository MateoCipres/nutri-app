import { afterEach, describe, expect, it, vi } from 'vitest';
import { askGeminiJson, GEMINI_MODELS, geminiRetryDeps } from '../services/ocrService';

const ok = (obj: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
const status = (n: number) => new Response('{}', { status: n });

afterEach(() => vi.restoreAllMocks());

function setup(answers: ((model: string, call: number) => Response)) {
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const model = /models\/([^:]+):/.exec(String(url))![1];
    calls.push(model);
    return answers(model, calls.length);
  });
  const waits: number[] = [];
  vi.spyOn(geminiRetryDeps, 'sleep').mockImplementation(async (ms) => void waits.push(ms));
  return { calls, waits };
}

describe('Gemini "servicio saturado" (08/12): reintenta solo antes de rendirse', () => {
  it('todos saturados en la primera vuelta y bien en la segunda: responde, tras avisar y esperar', async () => {
    const { calls, waits } = setup((_m, n) => (n <= GEMINI_MODELS.length ? status(503) : ok({ items: [] })));
    const onRetry = vi.fn();
    await expect(askGeminiJson('p', '', 'k', { onRetry })).resolves.toEqual({ items: [] });
    expect(calls.length).toBe(GEMINI_MODELS.length + 1);
    expect(waits).toEqual([2500]);
    expect(onRetry).toHaveBeenCalledWith(1);
  });

  it('saturado siempre: 3 vueltas y el error dice "saturado"; los modelos inexistentes (404) no se repiten', async () => {
    const { calls, waits } = setup((m) => (m === 'gemini-2.5-flash-lite' ? status(404) : status(503)));
    await expect(askGeminiJson('p', '', 'k')).rejects.toThrow(/saturado/);
    expect(waits).toEqual([2500, 6000]);
    expect(calls.filter((m) => m === 'gemini-2.5-flash-lite')).toHaveLength(1);
    expect(calls.filter((m) => m === GEMINI_MODELS[0])).toHaveLength(3);
  });

  it('límite de la clave (429) en todos: no espera ni reintenta', async () => {
    const { calls, waits } = setup(() => status(429));
    await expect(askGeminiJson('p', '', 'k')).rejects.toThrow(/límite/);
    expect(waits).toEqual([]);
    expect(calls).toHaveLength(GEMINI_MODELS.length);
  });

  it('clave inválida: corta enseguida', async () => {
    const { calls } = setup(() => status(403));
    await expect(askGeminiJson('p', '', 'k')).rejects.toThrow(/API Key/);
    expect(calls).toHaveLength(1);
  });
});
