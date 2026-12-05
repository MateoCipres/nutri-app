import { describe, expect, it, vi } from 'vitest';
import { handleChat, MAX_TOKENS, parseBody, RATE_LIMIT, rateLimit, systemPrompt, TEMPERATURE } from './chat';

const body = { question: '¿Qué ceno?', mode: 'standard', context: { restanteKcal: 700 } };

describe('api/chat', () => {
  it('sin clave en el servidor devuelve 200 { fallback: true } sin llamar a nadie', async () => {
    const f = vi.fn();
    const out = await handleChat(body, '1.1.1.1', {}, f as unknown as typeof fetch);
    expect(out).toEqual({ status: 200, body: { fallback: true } });
    expect(f).not.toHaveBeenCalled();
  });

  it('con GROQ_API_KEY usa max_tokens 350 y temperature 0.2', async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const sent = JSON.parse(String(init.body));
      expect(sent.max_tokens).toBe(MAX_TOKENS);
      expect(sent.temperature).toBe(TEMPERATURE);
      expect(MAX_TOKENS).toBe(350);
      expect(TEMPERATURE).toBe(0.2);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Una omelette de 3 huevos.' } }] }), { status: 200 });
    });
    const out = await handleChat(body, '2.2.2.2', { GROQ_API_KEY: 'k' }, f as unknown as typeof fetch);
    expect(out.body).toEqual({ answer: 'Una omelette de 3 huevos.' });
  });

  it('si el proveedor falla, fallback silencioso', async () => {
    const f = vi.fn(async () => new Response('x', { status: 500 }));
    const out = await handleChat(body, '3.3.3.3', { GEMINI_API_KEY: 'k' }, f as unknown as typeof fetch);
    expect(out.body.fallback).toBe(true);
  });

  it('rate limit: 30 mensajes por hora por IP', () => {
    const store = new Map<string, number[]>();
    for (let i = 0; i < RATE_LIMIT; i++) expect(rateLimit('9.9.9.9', 1000 + i, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 2000, store)).toBe(false);
    expect(rateLimit('8.8.8.8', 2000, store)).toBe(true);
    expect(rateLimit('9.9.9.9', 1000 + 60 * 60 * 1000 + 1, store)).toBe(true);
  });

  it('valida el cuerpo y el modo', () => {
    expect(parseBody({})).toBeNull();
    expect(parseBody('no json')).toBeNull();
    expect(parseBody({ question: 'hola', mode: 'prescribed' })!.mode).toBe('prescribed');
    expect(parseBody({ question: 'hola', mode: 'otro' })!.mode).toBe('standard');
  });

  it('el modo Dieta Recetada queda subordinado a la indicación médica', () => {
    const p = systemPrompt('prescribed');
    expect(p).toMatch(/SUBORDINADO/);
    expect(p).toMatch(/prohibidos/);
    expect(p).toMatch(/No des diagnósticos/);
    expect(systemPrompt('standard')).toMatch(/nutrición deportiva/);
  });
});
