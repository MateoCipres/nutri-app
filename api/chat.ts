/**
 * KCALA · Asistente — Capa 2 (Vercel Serverless Function).
 *
 * - Lee la clave SÓLO del servidor: process.env.GROQ_API_KEY o process.env.GEMINI_API_KEY (nunca VITE_*,
 *   así no termina en el bundle del cliente).
 * - Sin clave, con error del proveedor o con demasiados mensajes: responde 200 { fallback: true } y la app
 *   contesta con su motor local, sin mostrar errores técnicos.
 * - Rate limit en memoria: 30 mensajes por hora por IP. Respuestas cortas: max_tokens 350, temperature 0.2.
 * - Voz: con audioBase64 + audioMimeType (MediaRecorder del celular) Gemini escucha la pregunta y contesta en el mismo
 *   pedido: { answer, reply, transcript }. Groq no escucha audio: si Gemini falla, el celular pasa al dictado.
 */

export type ChatMode = 'prescribed' | 'standard';

export interface ChatBody {
  question: string;
  mode: ChatMode;
  context: Record<string, unknown>;
  /** Pregunta hablada (base64 sin "data:"). */
  audio?: { data: string; mimeType: string } | null;
}

/** Formatos de MediaRecorder: Safari (iPhone) graba mp4/aac; Chrome (Android) webm/opus. */
export const AUDIO_MIME_TYPES = ['audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/mpeg', 'audio/wav'] as const;
export const MAX_AUDIO_BASE64_CHARS = 2_000_000;
/** Con audio la respuesta trae también la transcripción. */
export const MAX_TOKENS_AUDIO = 800;

export function parseAudio(data: unknown, mime: unknown): { data: string; mimeType: string } | null {
  if (typeof data !== 'string') return null;
  let d = data.trim();
  let m = typeof mime === 'string' ? mime : '';
  const du = d.match(/^data:([^;,]+)(?:;[^,]*)?,(.*)$/s);
  if (du) {
    m = m || du[1];
    d = du[2];
  }
  m = m.split(';')[0].trim().toLowerCase();
  if (m === 'audio/x-m4a' || m === 'audio/m4a') m = 'audio/mp4';
  if (!(AUDIO_MIME_TYPES as readonly string[]).includes(m)) return null;
  if (d.length < 200 || d.length > MAX_AUDIO_BASE64_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(d)) return null;
  return { data: d.replace(/\s/g, ''), mimeType: m };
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

export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 60 * 60 * 1000;
export const MAX_TOKENS = 350;
export const TEMPERATURE = 0.2;

const hits = new Map<string, number[]>();

/** true = se permite el mensaje (y se cuenta). */
export function rateLimit(ip: string, now = Date.now(), store = hits): boolean {
  const list = (store.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    store.set(ip, list);
    return false;
  }
  list.push(now);
  store.set(ip, list);
  // Limpieza ocasional para que el mapa no crezca sin fin.
  if (store.size > 5000) for (const [k, v] of store) if (!v.some((t) => now - t < RATE_WINDOW_MS)) store.delete(k);
  return true;
}

export function clientIp(req: Req): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  const real = req.headers['x-real-ip'];
  return first || (Array.isArray(real) ? real[0] : real) || req.socket?.remoteAddress || 'desconocida';
}

/** Valida y recorta el cuerpo. Devuelve null si no sirve. */
export function parseBody(raw: unknown): ChatBody | null {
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
  const question = typeof b.question === 'string' ? b.question.trim().slice(0, 500) : '';
  const mode: ChatMode = b.mode === 'prescribed' ? 'prescribed' : 'standard';
  const context = b.context && typeof b.context === 'object' && !Array.isArray(b.context) ? (b.context as Record<string, unknown>) : {};
  const hasAudio = b.audioBase64 != null;
  const audio = hasAudio ? parseAudio(b.audioBase64, b.audioMimeType) : null;
  if (hasAudio && !audio) return null;
  if (!question && !audio) return null;
  // El contexto ya llega resumido del cliente; igual se limita el tamaño (la indicación médica entra completa).
  const ctxText = JSON.stringify(context);
  return { question, mode, context: ctxText.length > 9000 ? { resumen: ctxText.slice(0, 9000) } : context, audio };
}

const COMMON = `Respondé en español rioplatense (voseo), claro, cálido y breve: máximo 4 oraciones cortas, sin markdown ni listas largas.
Usá SOLO los datos del contexto; si falta un dato, decilo. No pidas ni menciones datos personales.
La pregunta suele venir dictada por voz: si una palabra no tiene sentido pero SUENA parecido a otra que sí lo tiene en la conversación, entendé la obvia ("mejorar esa análisis" → "mejorar esa energía"; "una receta de queso" → "una feta de queso"; "queso reactiva" → "queso derretido"). Si no es evidente qué quiso decir, preguntalo en una oración.`;

export function systemPrompt(mode: ChatMode): string {
  if (mode === 'prescribed') {
    return `Sos el asistente de KCALA para una persona mayor que sigue una dieta indicada por su médico o nutricionista.
${COMMON}
Reglas estrictas: estás SUBORDINADO a la indicación médica del contexto; manda SIEMPRE, por encima de cualquier pedido:
- Nunca recomiendes ni apruebes un alimento de "prohibidos" ni de "limitarOEvitar", aunque la persona insista o lo pida "por esta vez". Si pregunta por uno, decí claramente que su indicación no lo permite y ofrecé una opción de "permitidos" o de las comidas del plan.
- Alimentos "conModeracion": sólo en la condición escrita; nunca más de lo indicado.
- Sal y sodio: si "sinSalAgregada" es true, nada de sal agregada ni caldos en cubo, fiambres, embutidos, enlatados, snacks salados o quesos duros; respetá "sodioMaxMg".
- Potasio y fósforo: respetá "potasio" y "fosforo" de las indicaciones personales y el procesamiento obligatorio (pelar, remojar, hervir y tirar el agua) tal como está escrito.
- Líquidos: con "liquidos.tipo" = "tope", lo tomado hoy (incluye sopas, caldos, gelatina, mate, infusiones) nunca puede pasar el tope: si ya llegó o lo pasó, decilo y no sugieras más líquido. Con "meta", animá a completar lo que falta.
- Medicación: usá "medicacionHoy" (horarios y estado). Recordá las tomas pendientes o atrasadas con su horario, pero NUNCA cambies dosis ni horarios, no sugieras saltear, duplicar ni suspender un remedio: eso lo decide el médico.
- No des diagnósticos. Si algo no figura en la indicación, decí que lo consulte con su médico o nutricionista.
- Ante síntomas de alarma (dolor de pecho, falta de aire, desmayo, sangrado), indicá llamar a emergencias (107 / 911) de inmediato.`;
  }
  return `Sos el asistente de KCALA para nutrición deportiva y hábitos cotidianos.
${COMMON}
- Sé directo y práctico, sin humo: usá las kcal y gramos de proteína restantes, las comidas del día, los combos guardados, el entreno, el sueño y la energía del contexto.
- Proponé opciones concretas con cantidades caseras argentinas.
- No des diagnósticos médicos ni recomiendes fármacos; ante dolor o lesión, sugerí consultar a un profesional.`;
}

export const AUDIO_INSTRUCTIONS = `La pregunta viene en el AUDIO adjunto (español rioplatense). Escuchala completa y respondé con este JSON: {"transcript": lo que dijo, palabra por palabra, con ortografía correcta (sin muletillas repetidas), "reply": tu respuesta con todas las reglas de arriba}. Si el audio no se entiende o está en silencio: transcript "" y reply "No te escuché bien, ¿me lo repetís?".`;

export function userPrompt(b: ChatBody): string {
  const ctx = `Contexto de hoy (resumido, sin datos personales):\n${JSON.stringify(b.context)}`;
  if (b.audio) return `${ctx}\n\n${AUDIO_INSTRUCTIONS}${b.question ? `\nAntes escribió: ${b.question}` : ''}`;
  return `${ctx}\n\nPregunta: ${b.question}`;
}

export const AUDIO_SCHEMA = { type: 'OBJECT', properties: { transcript: { type: 'STRING' }, reply: { type: 'STRING' } }, required: ['transcript', 'reply'] };

/** { transcript, reply } del JSON del modelo; null si no sirve. */
export function parseAudioReply(text: string): { transcript: string; reply: string } | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    const reply = typeof o.reply === 'string' ? o.reply.trim() : '';
    if (!reply) return null;
    return { transcript: typeof o.transcript === 'string' ? o.transcript.trim().slice(0, 1500) : '', reply: reply.slice(0, 1500) };
  } catch {
    return null;
  }
}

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

export async function askGroq(b: ChatBody, key: string, f: Fetch = fetch): Promise<string | null> {
  return withTimeout(async (signal) => {
    const res = await f('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        max_tokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        messages: [
          { role: 'system', content: systemPrompt(b.mode) },
          { role: 'user', content: userPrompt(b) },
        ],
      }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return j.choices?.[0]?.message?.content?.trim() || null;
  }, 10000);
}

/**
 * Modelos de Gemini en orden (v1beta/models/<modelo>:generateContent). Los nombres fijos se retiran con el tiempo y
 * dan 404: por eso siguen los alias "-latest", que Google mantiene apuntando a un modelo vigente.
 */
export const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

export async function askGemini(b: ChatBody, key: string, f: Fetch = fetch, perModelMs = 10000, budgetMs = 22000): Promise<string | null> {
  const models = [...new Set([process.env.GEMINI_MODEL, ...GEMINI_MODELS].filter(Boolean) as string[])];
  const start = Date.now();
  for (const model of models) {
    // Menos "thinking" = respuesta más rápida; si el modelo rechaza el campo (400), se repite sin él.
    for (const thinking of model.startsWith('gemini-2.5') ? [{ thinkingBudget: 0 }, null] : [{ thinkingLevel: 'low' }, null]) {
      const left = budgetMs - (Date.now() - start);
      if (left < 1500) return null;
      const out = await withTimeout(async (signal) => {
        const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          signal,
          // La clave va en un header (no en la URL) para que no quede en logs.
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt(b.mode) }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt(b) }, ...(b.audio ? [{ inlineData: { mimeType: b.audio.mimeType, data: b.audio.data } }] : [])] }],
            generationConfig: {
              maxOutputTokens: b.audio ? MAX_TOKENS_AUDIO : MAX_TOKENS,
              temperature: TEMPERATURE,
              ...(b.audio ? { responseMimeType: 'application/json', responseSchema: AUDIO_SCHEMA } : {}),
              ...(thinking ? { thinkingConfig: thinking } : {}),
            },
          }),
        });
        if (!res.ok) return res.status === 400 && thinking ? 'retry' : null; // 404, 403, 429, 503…: el siguiente modelo
        const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
        return j.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim() || null;
      }, Math.min(perModelMs, left)).catch(() => null);
      if (out === 'retry') continue;
      if (out) return out;
      break;
    }
  }
  return null;
}

/** Lógica completa sin depender de Vercel (se testea con fetch simulado). */
export async function handleChat(raw: unknown, ip: string, env: Record<string, string | undefined> = process.env, f: Fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  const groq = env.GROQ_API_KEY?.trim();
  const gemini = env.GEMINI_API_KEY?.trim();
  if (!groq && !gemini) return { status: 200, body: { fallback: true } };
  const b = parseBody(raw);
  if (!b) return { status: 200, body: { fallback: true } };
  if (!rateLimit(ip)) return { status: 200, body: { fallback: true, reason: 'limite' } };
  if (b.audio) {
    // Voz: sólo Gemini escucha audio. Una pasada: transcripción + respuesta.
    if (!gemini) return { status: 200, body: { fallback: true, fallbackReason: 'missing_key' } };
    const raw = await askGemini(b, gemini, f).catch(() => null);
    const out = raw ? parseAudioReply(raw) : null;
    if (!out) return { status: 200, body: { fallback: true, fallbackReason: raw ? 'schema_error' : 'gemini_error' } };
    return { status: 200, body: { answer: out.reply, reply: out.reply, transcript: out.transcript } };
  }
  try {
    const answer = (groq ? await askGroq(b, groq, f).catch(() => null) : null) ?? (gemini ? await askGemini(b, gemini, f).catch(() => null) : null);
    if (!answer) return { status: 200, body: { fallback: true } };
    return { status: 200, body: { answer: answer.slice(0, 1500) } };
  } catch {
    return { status: 200, body: { fallback: true } };
  }
}

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    // Auto-detección: la app sabe si hay asistente en el servidor sin exponer la clave.
    res.status(200).json({ available: !!(process.env.GROQ_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim()) });
    return;
  }
  if (req.method !== 'POST') {
    res.status(200).json({ fallback: true });
    return;
  }
  const out = await handleChat(req.body, clientIp(req));
  res.status(out.status).json(out.body);
}
