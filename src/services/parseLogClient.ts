import type { FoodEstimate, ParseMode, SavedComboCtx, SemanticParse, UserFoodCtx } from '../../api/parse-log';
import type { FoodItem, SavedRecipe } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { parseFullDayConversationalLog, type DayLogContext, type DayLogParse } from '../utils/fullDayParser';
import { groundSemanticParse } from '../utils/llmGrounding';
import { supplementFoods } from './supplementFoods';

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
  /** Grabación del micrófono (base64 sin "data:") y su tipo ("audio/webm;codecs=opus", "audio/mp4"…). */
  audioBase64?: string;
  audioMimeType?: string;
  /** Alimentos propios / escaneados / recientes: la IA los busca primero. */
  userFoods?: UserFoodCtx[];
  /** Mis Combinadas con sus totales por porción. */
  savedCombos?: SavedComboCtx[];
}

const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * Cuánto se espera a la IA: MÁS que el tope del servidor (22 s de Gemini + margen, maxDuration 25 s en vercel.json), así
 * el celular nunca se rinde antes de que el servidor conteste (con una frase larga y lo propio cargado, Gemini tarda
 * 5–15 s y a veces más). Si se pasa igual, el motivo es "timeout" ("Gemini tardó demasiado"), no "sin red".
 */
export const SEMANTIC_TIMEOUT_MS = 28000;

/** Pide la comprensión semántica. Nunca tira error: dice por qué hay que usar el motor offline. */
export async function requestSemanticParse(body: SemanticRequest, f: Fetch = fetch, timeoutMs = SEMANTIC_TIMEOUT_MS): Promise<SemanticResult> {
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
    if (fb?.fallback) return { ok: false, reason: 'fallback', detail: typeof fb.fallbackReason === 'string' ? fb.fallbackReason.slice(0, 60) : undefined };
    return isSemantic(j) ? { ok: true, parse: j } : { ok: false, reason: 'invalid', detail: 'schema_error' };
  } catch (err) {
    // Se cortó por tiempo (la IA tardó), no por falta de red.
    if ((err as Error)?.name === 'AbortError') return { ok: false, reason: 'network', detail: 'timeout' };
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(t);
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Origen de un alimento de la base, para la IA: lo escaneado de una etiqueta pesa más que lo genérico. */
function originOf(f: FoodItem, recent: Set<string>): UserFoodCtx['origin'] | null {
  if (f.source === 'ocr' || f.source === 'openfoodfacts' || f.barcode) return 'escaneado';
  if (f.source === 'manual' || f.source === 'usda') return 'propio';
  return recent.has(normalizeText(f.name)) ? 'reciente' : null;
}

const ORIGIN_RANK: Record<UserFoodCtx['origin'], number> = { escaneado: 0, propio: 1, reciente: 2 };

/**
 * Alimentos de la persona que se le mandan a la IA: los escaneados y cargados a mano, y los genéricos que usó en los
 * últimos 14 días. Con nombre exacto y macros, para que "el yogur de frutilla con proteína que guardé ayer" sea ESE
 * yogur y no yogur + whey. Tope de 80 (lo más nuevo primero).
 */
export function userFoodsContext(foods: FoodItem[], recentFoodNames: string[] = []): UserFoodCtx[] {
  const recent = new Set(recentFoodNames.map(normalizeText));
  return foods
    .map((f) => ({ f, origin: originOf(f, recent) }))
    .filter((x): x is { f: FoodItem; origin: UserFoodCtx['origin'] } => !!x.origin && !!x.f.name.trim())
    .sort((a, b) => ORIGIN_RANK[a.origin] - ORIGIN_RANK[b.origin] || (b.f.createdAt ?? 0) - (a.f.createdAt ?? 0))
    .slice(0, 80)
    .map(({ f, origin }) => {
      const p = f.portions?.find((x) => x.gramsOrMl !== 100) ?? null;
      return {
        name: f.name,
        ...(f.brand ? { brand: f.brand } : {}),
        per: `${f.baseAmount} ${f.unitType}`,
        kcal: r1(f.calories),
        protein: r1(f.protein),
        carbs: r1(f.carbs),
        fat: r1(f.fat),
        ...(p ? { serving: `${p.label} ${p.gramsOrMl} ${f.unitType}` } : {}),
        origin,
      };
    });
}

/** Mis Combinadas con los totales de UNA porción (las tandas de batch cooking se dividen por sus porciones). */
export function savedCombosContext(recipes: SavedRecipe[]): SavedComboCtx[] {
  return recipes.slice(0, 40).map((r) => {
    const n = r.servings && r.servings > 1 ? r.servings : 1;
    return { name: r.name, kcal: Math.round(r.totalCalories / n), protein: r1(r.totalProtein / n), carbs: r1(r.totalCarbs / n), fat: r1(r.totalFat / n), grams: Math.round((r.cookedWeightG ?? r.totalGramsOrMl) / n) };
  });
}

/**
 * Suplementos cargados para la IA, con sus macros y su toma: "un scoop de la proteína que cargué" es ESA proteína.
 * Van primero (con el origen "propio", el mismo contrato que los alimentos de la persona).
 */
export function supplementsContext(supplements: DayLogContext['supplements']): UserFoodCtx[] {
  return supplementFoods(supplements).slice(0, 20).map((f) => ({
    name: f.name,
    brand: 'Mis suplementos',
    per: `${r1(f.baseAmount)} ${f.unitType}`,
    kcal: r1(f.calories),
    protein: r1(f.protein),
    carbs: r1(f.carbs),
    fat: r1(f.fat),
    serving: `${f.portions[0].label} ${r1(f.portions[0].gramsOrMl)} ${f.unitType}`,
    origin: 'propio' as const,
  }));
}

/** Contexto que la IA necesita (lo propio de la persona, combos guardados, remedios cargados y hora del celular). */
const semanticContext = (ctx: DayLogContext) => ({
  userFoods: [...supplementsContext(ctx.supplements), ...userFoodsContext(ctx.foods, ctx.recentFoodNames)].slice(0, 90),
  savedCombos: savedCombosContext(ctx.recipes),
  savedMeals: ctx.recipes.map((x) => x.name).slice(0, 50),
  medications: (ctx.medications ?? []).filter((m) => m.active !== false).map((m) => m.name).slice(0, 30),
  ...(ctx.now ? { localTime: hhmm(ctx.now) } : {}),
});

export type AudioDayLogResult = { ok: true; parse: DayLogParse; transcript: string } | { ok: false; reason: FallbackReason; detail?: string };

/**
 * Audio → Gemini en un solo pedido: escucha, transcribe y entiende (3–6 s). Sin motor offline acá: si falla, el
 * celular pasa al dictado del sistema (SpeechRecognition) y el texto sigue por understandDayLog.
 */
export async function understandDayLogAudio(
  audio: { audioBase64: string; audioMimeType: string },
  typedBefore: string,
  ctx: DayLogContext,
  mode: ParseMode,
  f: Fetch = fetch,
): Promise<AudioDayLogResult> {
  const r = await requestSemanticParse({ text: typedBefore.trim(), mode, ...semanticContext(ctx), ...audio }, f, SEMANTIC_TIMEOUT_MS);
  if (!r.ok) return r;
  const transcript = (r.parse.transcript ?? '').trim();
  const full = [typedBefore.trim(), transcript].filter(Boolean).join(' ');
  return { ok: true, parse: groundSemanticParse(r.parse, ctx, full), transcript: full };
}

/** Entiende la frase: semántica (Gemini) aterrizada en la base; el motor offline sólo si la IA no está disponible. */
export async function understandDayLog(text: string, ctx: DayLogContext, mode: ParseMode, f: Fetch = fetch): Promise<DayLogParse> {
  const r = await requestSemanticParse({ text, mode, ...semanticContext(ctx) }, f);
  if (!r.ok) return { ...parseFullDayConversationalLog(text, ctx), engine: 'local', fallbackReason: r.detail ?? r.reason };
  return groundSemanticParse(r.parse, ctx, text);
}

/**
 * ✨ Estimar con IA un alimento que no está en ninguna base ("Torta bombón"). SÓLO modo Normal y con conexión: en
 * Dieta Recetada nunca se aprueba a ciegas una estimación de panadería o restaurante (ni se pregunta al servidor).
 */
export const aiEstimateAllowed = (mode: ParseMode, online = typeof navigator === 'undefined' || navigator.onLine !== false) => mode === 'standard' && online;

export type EstimateResult = { ok: true; estimate: FoodEstimate; engine?: 'gemini' | 'groq' | 'local' } | { ok: false; reason: FallbackReason | 'prescribed_blocked'; detail?: string };

/** "Sánguche de miga triple (de Triples de verdura)" → "Sánguche de miga triple": las notas entre paréntesis no son el alimento. */
export const estimatePhrase = (phrase: string) =>
  phrase
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/[“”"«»⚠️]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

export async function requestFoodEstimate(phrase: string, mode: ParseMode, f: Fetch = fetch, timeoutMs = 18000): Promise<EstimateResult> {
  if (mode === 'prescribed') return { ok: false, reason: 'prescribed_blocked' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const res = await f('/api/parse-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ estimate: estimatePhrase(phrase), mode }), signal: c.signal });
    if (!res.ok) return { ok: false, reason: 'http', detail: `http_${res.status}` };
    const j = (await res.json().catch(() => null)) as { estimate?: FoodEstimate; engine?: string; fallback?: boolean; fallbackReason?: string } | null;
    if (j?.fallback) return { ok: false, reason: 'fallback', detail: j.fallbackReason?.slice(0, 60) };
    const e = j?.estimate;
    const okNum = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
    if (!e || typeof e.name !== 'string' || !okNum(e.grams, 2000) || e.grams < 5 || !okNum(e.kcal, 3000) || !okNum(e.protein, 2000) || !okNum(e.carbs, 2000) || !okNum(e.fat, 2000)) return { ok: false, reason: 'invalid' };
    const engine = j?.engine === 'local' || j?.engine === 'groq' ? j.engine : 'gemini';
    return { ok: true, estimate: { ...e, unitType: e.unitType === 'ml' ? 'ml' : 'g' }, engine };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(t);
  }
}
