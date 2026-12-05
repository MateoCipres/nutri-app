import type { ParseMode, SemanticParse } from '../../api/parse-log';
import { parseFullDayConversationalLog, type DayLogContext, type DayLogParse } from '../utils/fullDayParser';
import { groundSemanticParse } from '../utils/llmGrounding';

/**
 * Registro por voz/texto en 2 niveles:
 *  1) Nivel 1 (semántico): /api/parse-log entiende la frase con Gemini (clave sólo en el servidor) y el cliente la
 *     "aterriza" contra la base local y las reglas médicas. Lo que entendió la IA es la verdad: el motor local NUNCA
 *     lo pisa ni lo completa.
 *  2) Nivel 2 (offline): SÓLO si no hay conexión (navigator.onLine === false), si el pedido falla (red, timeout, HTTP
 *     no 2xx, respuesta ilegible) o si el servidor responde { fallback: true } (sin clave, límite de pedidos).
 */

type Fetch = typeof fetch;

export type FallbackReason = 'offline' | 'network' | 'http' | 'fallback' | 'invalid';
/** detail: el motivo exacto que dio el servidor ("missing_key", "gemini_http_429", "timeout", "schema_error"…) o "http_502". */
export type SemanticResult = { ok: true; parse: SemanticParse } | { ok: false; reason: FallbackReason; detail?: string };

const isSemantic = (p: unknown): p is SemanticParse => {
  const o = p as SemanticParse | null;
  return !!o && (o.engine === 'gemini' || o.engine === 'groq') && Array.isArray(o.meals) && Array.isArray(o.liquids) && Array.isArray(o.medications) && Array.isArray(o.activities);
};

export interface SemanticRequest {
  text: string;
  mode: ParseMode;
  savedMeals: string[];
  medications: string[];
  /** "HH:mm" del celular; por defecto, la hora actual. */
  localTime?: string;
}

const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Pide la comprensión semántica. Nunca tira error: dice por qué hay que usar el motor offline. */
export async function requestSemanticParse(body: SemanticRequest, f: Fetch = fetch, timeoutMs = 15000): Promise<SemanticResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const res = await f('/api/parse-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, localTime: body.localTime ?? hhmm() }),
      signal: c.signal,
    });
    if (!res.ok) return { ok: false, reason: 'http', detail: `http_${res.status}` };
    let j: unknown;
    try {
      j = await res.json();
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    const fb = j as { fallback?: boolean; fallbackReason?: unknown } | null;
    if (fb?.fallback) return { ok: false, reason: 'fallback', detail: typeof fb.fallbackReason === 'string' ? fb.fallbackReason.slice(0, 40) : undefined };
    return isSemantic(j) ? { ok: true, parse: j } : { ok: false, reason: 'invalid', detail: 'schema_error' };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(t);
  }
}

/** Entiende la frase: semántica (Gemini) aterrizada en la base; el motor offline sólo si la IA no está disponible. */
export async function understandDayLog(text: string, ctx: DayLogContext, mode: ParseMode, f: Fetch = fetch): Promise<DayLogParse> {
  const r = await requestSemanticParse(
    {
      text,
      mode,
      savedMeals: ctx.recipes.map((x) => x.name).slice(0, 50),
      medications: (ctx.medications ?? []).filter((m) => m.active !== false).map((m) => m.name).slice(0, 30),
      ...(ctx.now ? { localTime: hhmm(ctx.now) } : {}),
    },
    f,
  );
  if (!r.ok) return { ...parseFullDayConversationalLog(text, ctx), engine: 'local', fallbackReason: r.detail ?? r.reason };
  return groundSemanticParse(r.parse, ctx, text);
}
