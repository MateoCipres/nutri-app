/**
 * KCALA · Comprensión de dictado con IA (Vercel Serverless Function) — Nivel 1 del registro por voz/texto.
 *
 * - El LLM SÓLO estructura la frase (qué, cuánto, cuándo). Las calorías y macros NO salen del modelo: el cliente
 *   "aterriza" cada ítem contra su base local de +1.500 alimentos, los combos guardados y las reglas médicas.
 * - Lee la clave SÓLO del servidor: process.env.GROQ_API_KEY (llama-3.3-70b-versatile, JSON mode) o
 *   process.env.GEMINI_API_KEY (gemini-2.5-flash, responseMimeType JSON). Nunca VITE_*: no llega al bundle.
 * - Sin clave, con error o con demasiados pedidos: 200 { fallback: true } y la app usa su parser offline.
 * - Rate limit en memoria: 60 pedidos por hora por IP. temperature 0.1.
 */


export type ParseMode = 'prescribed' | 'standard';

export interface ParseLogBody {
  text: string;
  mode: ParseMode;
  /** Nombres de los combos guardados ("Mi batido"). */
  savedMeals: string[];
  /** Nombres de la medicación cargada ("Losartán 50 mg"). */
  medications: string[];
}

export const MOMENTS = ['Desayuno', 'Colación', 'Almuerzo', 'Merienda', 'Cena', 'Snack'] as const;
export const UNITS = ['unidad', 'pedacito', 'feta', 'porcion', 'plato', 'g', 'ml', 'cucharada', 'cucharadita', 'vaso', 'taza'] as const;
export type Moment = (typeof MOMENTS)[number];

export interface LlmMealItem {
  moment: Moment;
  query: string;
  quantity: number;
  unit: (typeof UNITS)[number];
  estimatedGrams: number | null;
  modifications: { add: string[]; remove: string[]; multiplier: number | null } | null;
}
export interface LlmLiquid {
  beverage: string;
  totalMl: number;
  containerType: string;
}
export interface LlmHabits {
  sleepHours: number | null;
  dailySteps: number | null;
  workoutNote: string | null;
  weightKg: number | null;
  moodLabel: string | null;
  moodNote: string | null;
}
export interface LlmParse {
  meals: LlmMealItem[];
  liquids: LlmLiquid[];
  medications: string[];
  habits: LlmHabits;
}

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

/** IP del cliente (autocontenido: en ESM de Vercel no se resuelven imports relativos sin extensión). */
export function clientIp(req: Req): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  const real = req.headers['x-real-ip'];
  return first || (Array.isArray(real) ? real[0] : real) || req.socket?.remoteAddress || 'desconocida';
}

export const RATE_LIMIT = 60;
export const RATE_WINDOW_MS = 60 * 60 * 1000;
export const TEMPERATURE = 0.1;
export const MAX_TOKENS = 1200;

const hits = new Map<string, number[]>();

/** true = se permite el pedido (y se cuenta). */
export function rateLimit(ip: string, now = Date.now(), store = hits): boolean {
  const list = (store.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    store.set(ip, list);
    return false;
  }
  list.push(now);
  store.set(ip, list);
  if (store.size > 5000) for (const [k, v] of store) if (!v.some((t) => now - t < RATE_WINDOW_MS)) store.delete(k);
  return true;
}

const strList = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, max).map((x) => x.trim().slice(0, len)) : [];

/** Valida y recorta el cuerpo. null si no sirve. */
export function parseBody(raw: unknown): ParseLogBody | null {
  let body = raw;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 1500) : '';
  if (!text) return null;
  return { text, mode: b.mode === 'prescribed' ? 'prescribed' : 'standard', savedMeals: strList(b.savedMeals, 50, 60), medications: strList(b.medications, 30, 60) };
}

export function systemPrompt(mode: ParseMode): string {
  return `Sos el lector de registros de comida de KCALA, una app argentina de nutrición. Convertís lo que una persona dice o escribe (español rioplatense, a veces dictado por voz sin comas, en 1ra o 3ra persona: "comí", "comió") en un JSON ESTRICTO. No calculás calorías: sólo identificás qué, cuánto y cuándo.
${mode === 'prescribed' ? 'La persona sigue una dieta indicada por su médico; anotá exactamente lo que dice, sin juzgar.' : 'Modo deportivo/estándar.'}

Formato EXACTO (sin texto fuera del JSON):
{"meals":[{"moment":"Desayuno|Colación|Almuerzo|Merienda|Cena|Snack","query":"nombre limpio del alimento o del combo guardado","quantity":number,"unit":"unidad|pedacito|feta|porcion|plato|g|ml|cucharada|cucharadita|vaso|taza","estimatedGrams":number,"modifications":{"add":["..."],"remove":["..."],"multiplier":number|null}|null}],
 "liquids":[{"beverage":"agua|mate|té|café|soda|caldo|...","totalMl":number,"containerType":"mate|sorbo|vaso|taza|botella|termo|shaker|lata|ml"}],
 "medications":["nombre del remedio tomado"],
 "habits":{"sleepHours":number|null,"dailySteps":number|null,"workoutNote":string|null,"weightKg":number|null,"moodLabel":string|null,"moodNote":string|null}}

Reglas:
- Un ítem por alimento. "dos medialunas con queso adentro" = 2 unidades "medialuna" + 1 ítem "queso" (2 fetas). Nunca inventes alimentos que no se nombraron.
- Hamburguesas, lomitos y sándwiches: UN solo ítem con la descripción completa en "query" ("hamburguesa doble con huevo, lechuga, tomate, paleta y queso"); "doble bife" = doble.
- Si nombra un combo guardado (${'`'}savedMeals${'`'}), usá su nombre exacto en "query" y poné los cambios en modifications ("sin banana" → remove, "con leche" → add, "doble" → multiplier 2).
- Gramos realistas: 1 pedacito/cuadradito de chocolate = 10 g, 1 feta de queso o fiambre = 20 g, 1 medialuna = 55 g, 1 factura = 55 g, 1 galletita = 8 g, 1 barrita de proteína = 50 g, 1 empanada = 110 g, 1 milanesa = 150 g, 1 huevo = 55 g, 1 cucharada = 15 g, 1 cucharadita = 5 g, 1 puñado = 30 g.
- "liquids" es SÓLO para bebidas sin calorías relevantes (agua, soda, mate, té, café solo, infusiones, caldo). Leche, jugo, gaseosa, cerveza, vino, yogur bebible o batidos van en "meals" con unit "ml".
- Mililitros: 1 mate (cebado) = 100 ml; 1 sorbo = 30 ml; 1 vaso = 200 ml; 1 taza = 200 ml; botella = 500 ml; termo = 1000 ml; shaker = 600 ml. Si dice la capacidad ("un termo de mate de 800 ml", "dos botellas de 500 ml"), totalMl = cantidad × capacidad dicha (800; 1000). NUNCA sumes la capacidad por defecto y la dicha. "dos mates" = 200 ml.
- Momento: usá el que dice ("a la tarde como snack" → Snack; "a la tarde" → Merienda; "cené" → Cena). Si no dice, elegilo según el verbo o el orden del relato.
- "medications": sólo si dice que tomó un remedio/pastilla. Si coincide con la lista cargada, usá ese nombre.
- habits: horas de sueño, pasos, entreno ("pecho y tríceps"), peso en kg (25–350; "76,4" = 76.4), cómo se siente. null si no lo dice.
- Si una parte no se entiende, omitila. Cantidades siempre > 0.`;
}

export function userPrompt(b: ParseLogBody): string {
  return `Combos guardados: ${JSON.stringify(b.savedMeals)}\nMedicación cargada: ${JSON.stringify(b.medications)}\n\nTexto: """${b.text}"""`;
}

// ---------------------------------------------------------------------------
// Validación de la respuesta del modelo (nunca se confía a ciegas)
// ---------------------------------------------------------------------------

const num = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const str = (v: unknown, len: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, len) : null);
const MOMENT_ALIASES: Record<string, Moment> = { desayuno: 'Desayuno', colacion: 'Colación', 'colación': 'Colación', almuerzo: 'Almuerzo', merienda: 'Merienda', cena: 'Cena', snack: 'Snack' };

/** Coerciona el JSON del modelo al formato esperado y descarta lo inválido (cantidades ≤ 0, NaN, textos vacíos). */
export function sanitizeLlmParse(raw: unknown): LlmParse | null {
  let o = raw;
  if (typeof o === 'string') {
    const m = o.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      o = JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const meals: LlmMealItem[] = [];
  for (const it of Array.isArray(r.meals) ? r.meals.slice(0, 40) : []) {
    if (!it || typeof it !== 'object') continue;
    const x = it as Record<string, unknown>;
    const query = str(x.query, 120);
    const quantity = num(x.quantity, 0.01, 50) ?? 1;
    if (!query) continue;
    const moment = MOMENT_ALIASES[String(x.moment ?? '').toLowerCase()] ?? 'Snack';
    const unitRaw = String(x.unit ?? 'unidad').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const unit = (UNITS as readonly string[]).includes(unitRaw) ? (unitRaw as LlmMealItem['unit']) : 'unidad';
    const mods = x.modifications && typeof x.modifications === 'object' ? (x.modifications as Record<string, unknown>) : null;
    const modifications = mods ? { add: strList(mods.add, 10, 60), remove: strList(mods.remove, 10, 60), multiplier: num(mods.multiplier, 0.1, 10) } : null;
    meals.push({ moment, query, quantity, unit, estimatedGrams: num(x.estimatedGrams, 0.5, 3000), modifications: modifications && (modifications.add.length || modifications.remove.length || modifications.multiplier) ? modifications : null });
  }
  const liquids: LlmLiquid[] = [];
  for (const it of Array.isArray(r.liquids) ? r.liquids.slice(0, 20) : []) {
    if (!it || typeof it !== 'object') continue;
    const x = it as Record<string, unknown>;
    const beverage = str(x.beverage, 60);
    const totalMl = num(x.totalMl, 1, 6000);
    if (beverage && totalMl) liquids.push({ beverage, totalMl: Math.round(totalMl), containerType: str(x.containerType, 30) ?? '' });
  }
  const h = r.habits && typeof r.habits === 'object' ? (r.habits as Record<string, unknown>) : {};
  return {
    meals,
    liquids,
    medications: strList(r.medications, 10, 60),
    habits: {
      sleepHours: num(h.sleepHours, 0.25, 20),
      dailySteps: num(h.dailySteps, 1, 150000),
      workoutNote: str(h.workoutNote, 120),
      weightKg: num(h.weightKg, 25, 350),
      moodLabel: str(h.moodLabel, 60),
      moodNote: str(h.moodNote, 200),
    },
  };
}

// ---------------------------------------------------------------------------
// Proveedores
// ---------------------------------------------------------------------------

type Fetch = typeof fetch;

async function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await p(c.signal);
  } finally {
    clearTimeout(t);
  }
}

export async function askGroq(b: ParseLogBody, key: string, f: Fetch = fetch): Promise<string | null> {
  return withTimeout(async (signal) => {
    const res = await f('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        temperature: TEMPERATURE,
        max_tokens: MAX_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt(b.mode) },
          { role: 'user', content: userPrompt(b) },
        ],
      }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return j.choices?.[0]?.message?.content?.trim() || null;
  }, 8000);
}

export async function askGemini(b: ParseLogBody, key: string, f: Fetch = fetch): Promise<string | null> {
  const models = [process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'].filter(Boolean) as string[];
  for (const model of models) {
    const out = await withTimeout(async (signal) => {
      const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt(b.mode) }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt(b) }] }],
          generationConfig: { temperature: TEMPERATURE, maxOutputTokens: MAX_TOKENS, responseMimeType: 'application/json' },
        }),
      });
      if (res.status === 404) return undefined; // modelo no disponible para esta clave: probar el siguiente
      if (!res.ok) return null;
      const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim() || null;
    }, 9000).catch(() => null);
    if (out !== undefined) return out;
  }
  return null;
}

/** Lógica completa sin depender de Vercel (se testea con fetch simulado). */
export async function handleParseLog(raw: unknown, ip: string, env: Record<string, string | undefined> = process.env, f: Fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  const groq = env.GROQ_API_KEY?.trim();
  const gemini = env.GEMINI_API_KEY?.trim();
  if (!groq && !gemini) return { status: 200, body: { fallback: true } };
  const b = parseBody(raw);
  if (!b) return { status: 200, body: { fallback: true } };
  if (!rateLimit(ip)) return { status: 200, body: { fallback: true, reason: 'limite' } };
  try {
    const text = (groq ? await askGroq(b, groq, f).catch(() => null) : null) ?? (gemini ? await askGemini(b, gemini, f).catch(() => null) : null);
    const parsed = text ? sanitizeLlmParse(text) : null;
    if (!parsed) return { status: 200, body: { fallback: true } };
    return { status: 200, body: { parsed, engine: groq ? 'groq' : 'gemini' } };
  } catch {
    return { status: 200, body: { fallback: true } };
  }
}

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    res.status(200).json({ available: !!(process.env.GROQ_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim()) });
    return;
  }
  if (req.method !== 'POST') {
    res.status(200).json({ fallback: true });
    return;
  }
  const out = await handleParseLog(req.body, clientIp(req));
  res.status(out.status).json(out.body);
}
