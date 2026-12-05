import type { LlmParse, ParseMode } from '../../api/parse-log';
import { isEmptyParse, parseFullDayConversationalLog, type DayLogContext, type DayLogParse } from '../utils/fullDayParser';
import { groundLlmParse } from '../utils/llmGrounding';

/**
 * Registro por voz/texto en 2 niveles:
 *  1) Con internet y una clave configurada en Vercel (GROQ_API_KEY / GEMINI_API_KEY), /api/parse-log estructura la frase
 *     con un LLM y el cliente la "aterriza" contra la base local (las kcal nunca salen del modelo).
 *  2) Sin internet, sin clave o ante cualquier error: parser offline generalizado, sin mostrar errores.
 */

type Fetch = typeof fetch;
let available: Promise<boolean> | null = null;

/** ¿El servidor tiene IA para entender frases? Se pregunta una vez por sesión (GET, sin exponer la clave). */
export function llmParseAvailable(f: Fetch = fetch): Promise<boolean> {
  if (!available) {
    available = (async () => {
      try {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 2500);
        const res = await f('/api/parse-log', { method: 'GET', signal: c.signal });
        clearTimeout(t);
        if (!res.ok) return false;
        const j = (await res.json()) as { available?: boolean };
        return j.available === true;
      } catch {
        return false;
      }
    })();
  }
  return available;
}

/** Sólo para tests: olvida la detección. */
export const resetLlmAvailability = () => {
  available = null;
};

const looksLikeParse = (p: unknown): p is LlmParse => {
  const o = p as LlmParse | null;
  return !!o && Array.isArray(o.meals) && Array.isArray(o.liquids) && Array.isArray(o.medications) && !!o.habits && typeof o.habits === 'object';
};

export async function requestLlmParse(
  body: { text: string; mode: ParseMode; savedMeals: string[]; medications: string[] },
  f: Fetch = fetch,
  timeoutMs = 9000,
): Promise<LlmParse | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (!(await llmParseAvailable(f))) return null;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), timeoutMs);
    const res = await f('/api/parse-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: c.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const j = (await res.json()) as { fallback?: boolean; parsed?: unknown };
    if (j.fallback || !looksLikeParse(j.parsed)) return null;
    return j.parsed;
  } catch {
    return null;
  }
}

/** Entiende la frase con el mejor nivel disponible. Nunca tira error: en el peor caso, el parser offline. */
export async function understandDayLog(text: string, ctx: DayLogContext, mode: ParseMode, f: Fetch = fetch): Promise<DayLogParse> {
  const local = () => parseFullDayConversationalLog(text, ctx);
  try {
    const llm = await requestLlmParse({ text, mode, savedMeals: ctx.recipes.map((r) => r.name).slice(0, 50), medications: (ctx.medications ?? []).filter((m) => m.active !== false).map((m) => m.name).slice(0, 30) }, f);
    if (!llm) return local();
    const grounded = groundLlmParse(llm, ctx);
    return isEmptyParse(grounded) ? local() : grounded;
  } catch {
    return local();
  }
}
