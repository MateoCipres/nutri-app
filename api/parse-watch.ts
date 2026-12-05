/**
 * KCALA · Lectura de la pantalla del reloj con Gemini Vision (Vercel Serverless Function).
 *
 * POST { imageBase64, mimeType } → { engine: "gemini", steps, sleepHours, weightKg, dateHint, confidence }
 * - La clave vive SÓLO en el servidor: process.env.GEMINI_API_KEY (nunca VITE_*: no llega al bundle).
 * - gemini-flash-latest primero (después los demás de GEMINI_MODELS) con JSON estricto (responseSchema), temperatura 0.1,
 *   "thinking" mínimo.
 * - Sin clave, imagen inválida, error del proveedor o demasiados pedidos: 200 { fallback: true } y la app ofrece la
 *   carga a mano. Nunca 500.
 * - El cliente achica la imagen (máx. 1024 px, JPEG 0,8) antes de mandarla: el cuerpo queda muy por debajo de 4,5 MB.
 * - Autocontenido: en ESM de Vercel no se resuelven imports relativos sin extensión.
 */

export type Confidence = 'high' | 'medium' | 'low';
export interface WatchParse {
  steps: number | null;
  sleepHours: number | null;
  weightKg: number | null;
  dateHint: string | null;
  confidence: Confidence;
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

export const TEMPERATURE = 0.1;
export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 60 * 60 * 1000;
/** ~3 MB de imagen en base64: con 1024 px y JPEG 0,8 una captura pesa 100–400 KB. */
export const MAX_BASE64_CHARS = 4_000_000;
export const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

export function clientIp(req: Req): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  const real = req.headers['x-real-ip'];
  return first || (Array.isArray(real) ? real[0] : real) || req.socket?.remoteAddress || 'desconocida';
}

const hits = new Map<string, number[]>();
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

/** Valida el cuerpo; acepta también un data URL ("data:image/jpeg;base64,…"). */
export function parseWatchBody(raw: unknown): { imageBase64: string; mimeType: string } | null {
  let o = raw;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (typeof r.imageBase64 !== 'string') return null;
  let data = r.imageBase64.trim();
  let mime = typeof r.mimeType === 'string' ? r.mimeType.trim().toLowerCase() : '';
  const m = data.match(/^data:([^;,]+);base64,(.*)$/s);
  if (m) {
    mime = mime || m[1].toLowerCase();
    data = m[2];
  }
  if (!(MIME_TYPES as readonly string[]).includes(mime)) return null;
  if (data.length < 100 || data.length > MAX_BASE64_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(data)) return null;
  return { imageBase64: data.replace(/\s/g, ''), mimeType: mime };
}

export const WATCH_PROMPT = `Mirá la captura o foto de la pantalla de un reloj inteligente, una balanza o la app del reloj (Samsung Health, Garmin, Huawei, Xiaomi / Mi Fitness, Apple Salud, Fitbit, Amazfit / Zepp, Google Fit).
Extraé SÓLO lo que se ve, del día que muestra la pantalla:
- steps: pasos del día, entero sin separadores ("8.450" o "8,450" → 8450). Si sólo hay un objetivo ("meta 10.000") y no los pasos hechos, null.
- sleepHours: horas dormidas en decimal ("6 h 45 min" → 6.75, "7:30" → 7.5). Usá el total dormido, no el tiempo en cama ni una fase (REM, profundo). null si no figura.
- weightKg: peso corporal en kg ("72,4 kg" → 72.4; si está en libras, convertí: lb × 0.4536). No confundas con IMC, % de grasa ni masa muscular. null si no figura.
- dateHint: la fecha o el día que muestra la pantalla tal como se ve ("Hoy", "Ayer", "mié 3 dic", "03/12"). null si no hay.
- confidence: "high" si los números se leen claros y es evidente qué es cada uno; "medium" si hay que interpretar algo; "low" si la imagen está borrosa, cortada o no es de un reloj / balanza / app de salud.
Nunca inventes números que no se vean. Si no es una pantalla de salud, todo null y confidence "low".`;

export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    steps: { type: 'INTEGER', nullable: true },
    sleepHours: { type: 'NUMBER', nullable: true },
    weightKg: { type: 'NUMBER', nullable: true },
    dateHint: { type: 'STRING', nullable: true },
    confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
  },
  required: ['steps', 'sleepHours', 'weightKg', 'dateHint', 'confidence'],
};

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Sanea la respuesta: rangos imposibles se descartan (mejor vacío que un número inventado). */
export function sanitizeWatch(raw: unknown): WatchParse | null {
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
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const steps = num(r.steps);
  const sleep = typeof r.sleepHours === 'number' ? r.sleepHours : null;
  const weight = typeof r.weightKg === 'number' ? r.weightKg : null;
  const dateHint = typeof r.dateHint === 'string' && r.dateHint.trim() ? r.dateHint.trim().slice(0, 40) : null;
  const confidence: Confidence = r.confidence === 'high' || r.confidence === 'medium' ? r.confidence : 'low';
  return {
    steps: steps != null && steps >= 0 && steps <= 150000 ? Math.round(steps) : null,
    sleepHours: sleep != null && sleep > 0 && sleep <= 20 ? Math.round(sleep * 100) / 100 : null,
    weightKg: weight != null && weight >= 25 && weight <= 350 ? Math.round(weight * 10) / 10 : null,
    dateHint,
    confidence,
  };
}

type Fetch = typeof fetch;

/**
 * Modelos de Gemini en orden (v1beta/models/<modelo>:generateContent). Los nombres fijos se retiran con el tiempo y
 * dan 404 (gemini-2.0-flash ya no existe y gemini-2.5-flash no está habilitado para claves nuevas): por eso siguen
 * los alias "-latest", que Google mantiene apuntando a un modelo vigente. GEMINI_MODEL (env) va primero si existe.
 */
export const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
/**
 * Menos "thinking" = menos espera. La familia 2.5 acepta thinkingBudget 0; los alias "-latest" (familia nueva) usan
 * thinkingLevel. Si un modelo rechaza el campo (400), se repite el MISMO modelo sin él.
 */
export const thinkingVariants = (model: string): (Record<string, unknown> | null)[] =>
  model.startsWith('gemini-2.5') ? [{ thinkingBudget: 0 }, null] : [{ thinkingLevel: 'low' }, null];
/** El motivo más útil: un error que no sea "modelo inexistente" (404) dice más que el 404 del último alias. */
const worse = (prev: string | null, next: string) => (prev && !prev.startsWith('gemini_http_404') && next.startsWith('gemini_http_404') ? prev : next);

/** "gemini_http_403_key_restricted": el código HTTP y, si Google lo dice, por qué (sin datos de la clave). */
export async function geminiHttpReason(res: Response): Promise<string> {
  const base = `gemini_http_${res.status}`;
  try {
    const j = (await res.json()) as { error?: { status?: string; message?: string; details?: { reason?: string }[] } };
    const why = `${(j.error?.details ?? []).map((d) => d.reason ?? '').join(' ')} ${j.error?.status ?? ''} ${j.error?.message ?? ''}`;
    if (/leak/i.test(why)) return `${base}_key_leaked`;
    if (/SERVICE_DISABLED|has not been used|is disabled/i.test(why)) return `${base}_api_off`;
    if (/API_KEY_SERVICE_BLOCKED|blocked/i.test(why) && !/REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP/i.test(why)) return `${base}_api_blocked`;
    if (/REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP/i.test(why)) return `${base}_key_restricted`;
    if (/API_KEY_INVALID|API key not valid/i.test(why)) return `${base}_key_invalid`;
    if (/location|region|country/i.test(why)) return `${base}_region`;
  } catch {
    /* cuerpo ilegible: alcanza con el código */
  }
  return base;
}

export type Ask = { text: string } | { error: string };

export async function askGeminiVision(img: { imageBase64: string; mimeType: string }, key: string, f: Fetch = fetch, perModelMs = 12000, budgetMs = 22000): Promise<Ask> {
  const models = [...new Set([process.env.GEMINI_MODEL, ...GEMINI_MODELS].filter(Boolean) as string[])];
  const start = Date.now();
  let last: string | null = null;
  for (const model of models) {
    for (const thinking of thinkingVariants(model)) {
      const left = budgetMs - (Date.now() - start);
      if (left < 1500) return { error: worse(last, 'timeout') };
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), Math.min(perModelMs, left));
      try {
        const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          signal: c.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: WATCH_PROMPT }, { inline_data: { mime_type: img.mimeType, data: img.imageBase64 } }] }],
            generationConfig: { temperature: TEMPERATURE, maxOutputTokens: 512, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, ...(thinking ? { thinkingConfig: thinking } : {}) },
          }),
        });
        if (!res.ok) {
          last = worse(last, await geminiHttpReason(res));
          if (res.status === 400 && thinking) continue;
          break;
        }
        const j = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] } | null;
        const text = j?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
        if (text) return { text };
        last = worse(last, 'gemini_empty');
        break;
      } catch (err) {
        last = worse(last, (err as Error)?.name === 'AbortError' ? 'timeout' : 'gemini_network');
        break;
      } finally {
        clearTimeout(t);
      }
    }
  }
  return { error: last ?? 'gemini_error' };
}

export async function handleParseWatch(raw: unknown, ip: string, env: Record<string, string | undefined> = process.env, f: Fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  const key = env.GEMINI_API_KEY?.trim();
  const fb = (fallbackReason: string) => ({ status: 200, body: { fallback: true, fallbackReason } });
  if (!key) return fb('missing_key');
  const img = parseWatchBody(raw);
  if (!img) return fb('invalid_image');
  if (!rateLimit(ip)) return fb('rate_limit');
  const r = await askGeminiVision(img, key, f).catch(() => ({ error: 'gemini_error' }) as Ask);
  if ('error' in r) return fb(r.error);
  const parsed = sanitizeWatch(r.text);
  if (!parsed) return fb('schema_error');
  return { status: 200, body: { engine: 'gemini', ...parsed } };
}

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(200).json({ fallback: true, fallbackReason: 'method' });
    return;
  }
  const out = await handleParseWatch(req.body, clientIp(req));
  res.status(out.status).json(out.body);
}
