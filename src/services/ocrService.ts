import { withUpdateHold } from './swUpdate';
import type { FoodDraft } from '../types/nutrition';
import { parseLocaleNumber, round1 } from './nutritionMath';

export { parseLocaleNumber };

export interface ExtractedNutrition {
  name: string;
  unitType: 'g' | 'ml';
  baseAmount: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Fibra alimentaria (si la etiqueta la informa). */
  fiber?: number;
}

export interface ScanResult {
  draft: FoodDraft;
  engine: 'gemini' | 'tesseract';
  notice?: string;
  /** No se leyó ningún valor: probablemente no es una etiqueta (por ejemplo, la foto de un plato). */
  empty?: boolean;
}

/** Sin calorías ni macros leídos. */
export const draftIsEmpty = (d: { calories?: number; protein?: number; carbs?: number; fat?: number }): boolean =>
  ![d.calories, d.protein, d.carbs, d.fat].some((v) => Number.isFinite(v) && (v as number) > 0);

// ---------------------------------------------------------------------------
// Imagen
// ---------------------------------------------------------------------------

/**
 * Redimensiona y exporta JPEG calidad 0.8 como data URL.
 * Etiquetas: máx. 1024 px de ancho (conserva el alto para leer letra chica). Platos: máx. 1024 px por lado.
 */
export function compressImageToBase64(file: File, fit: 'width' | 'longest' = 'width', max = 1024, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, max / (fit === 'longest' ? Math.max(img.width, img.height) : img.width));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No se pudo procesar la imagen.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen. Probá con otra foto.'));
    };
    img.src = url;
  });
}

// ---------------------------------------------------------------------------
// Normalización
// ---------------------------------------------------------------------------

const safe = (v: unknown, fallback = 0): number => {
  const n = parseLocaleNumber(v as string | number | null | undefined);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function normalizeExtracted(raw: Partial<Record<keyof ExtractedNutrition, unknown>>): ExtractedNutrition {
  const unit = String(raw.unitType ?? 'g').toLowerCase().includes('ml') ? 'ml' : 'g';
  return {
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    unitType: unit,
    baseAmount: safe(raw.baseAmount, 100) || 100,
    calories: Math.round(safe(raw.calories)),
    protein: round1(safe(raw.protein)),
    carbs: round1(safe(raw.carbs)),
    fat: round1(safe(raw.fat)),
    ...(raw.fiber != null && raw.fiber !== '' && Number.isFinite(parseLocaleNumber(raw.fiber as string | number)) ? { fiber: round1(safe(raw.fiber)) } : {}),
  };
}

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;

/**
 * Extrae valores de una tabla nutricional en español (Argentina/Latam) a partir de texto OCR.
 * Coma decimal → punto; si hay "kJ / kcal" se toma siempre kcal.
 */
export function parseNutritionText(text: string): ExtractedNutrition {
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[|]/g, ' ')
    .replace(/[ \t]+/g, ' ');

  const first = (patterns: RegExp[]): number => {
    for (const re of patterns) {
      const m = t.match(re);
      if (m) {
        const n = parseLocaleNumber(m[1]);
        if (Number.isFinite(n)) return n;
      }
    }
    return NaN;
  };

  // Porción de referencia
  let baseAmount = 100;
  let unitType: 'g' | 'ml' = 'g';
  const portionMatch =
    t.match(new RegExp(String.raw`porcion[^\d\n]{0,40}?${NUM}\s*(g|ml|cc)\b`)) ??
    t.match(new RegExp(String.raw`\(\s*${NUM}\s*(g|ml|cc)\s*\)`)) ??
    t.match(new RegExp(String.raw`(?:por|cada)\s*${NUM}\s*(g|ml|cc)\b`));
  if (portionMatch) {
    const n = parseLocaleNumber(portionMatch[1]);
    if (n > 0) baseAmount = n;
    unitType = portionMatch[2] === 'g' ? 'g' : 'ml';
  } else if (/\b\d+\s*ml\b/.test(t)) {
    unitType = 'ml';
  }

  // Energía: siempre kcal; sólo si no hay kcal se convierte desde kJ.
  let calories = first([new RegExp(String.raw`${NUM}\s*k\s?cal`), new RegExp(String.raw`k\s?cal[^\d\n]{0,6}${NUM}`)]);
  if (!Number.isFinite(calories)) {
    const kj = first([new RegExp(String.raw`${NUM}\s*kj`)]);
    calories = Number.isFinite(kj) ? kj / 4.184 : 0;
  }

  const protein = first([new RegExp(String.raw`proteinas?[^\d\n]{0,25}${NUM}`)]);
  const carbs = first([
    new RegExp(String.raw`carbohidratos?[^\d\n]{0,25}${NUM}`),
    new RegExp(String.raw`hidratos de carbono[^\d\n]{0,25}${NUM}`),
  ]);
  const fat = first([
    new RegExp(String.raw`grasas? totales?[^\d\n]{0,25}${NUM}`),
    new RegExp(String.raw`grasas?(?! satur| trans)[^\d\n]{0,25}${NUM}`),
  ]);

  const fiber = first([new RegExp(String.raw`fibra(?: alimentaria| dietaria| dietetica)?[^\d\n]{0,25}${NUM}`)]);

  return normalizeExtracted({ name: '', unitType, baseAmount, calories, protein, carbs, fat, ...(Number.isFinite(fiber) ? { fiber } : {}) });
}

// ---------------------------------------------------------------------------
// Motores
// ---------------------------------------------------------------------------

const GEMINI_PROMPT = `Sos un extractor de tablas nutricionales. Leé la etiqueta de la imagen (puede estar en español con coma decimal) y devolvé SOLO un JSON con esta forma exacta:
{"name": string, "unitType": "g" | "ml", "baseAmount": number, "calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number | null}
Reglas: baseAmount es la porción de referencia de la tabla (ej. 30 o 100). Si hay kJ y kcal, usá kcal. "fat" son grasas totales. "fiber" es la fibra alimentaria; si la tabla no la informa, null. Usá punto decimal. Si no sabés el nombre del producto, dejá "".`;

/**
 * Modelos de visión en orden de preferencia. gemini-2.5-flash ya no está disponible para claves nuevas;
 * si uno está saturado (503), con límite (429) o retirado (404), se prueba el siguiente.
 */
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.5-flash-lite'] as const;

/**
 * "Servicio saturado" (503) suele durar unos segundos: si todos los modelos están saturados, se vuelve a probar la cadena
 * después de esperar. Con 429 (límite de la clave) no sirve esperar: no se reintenta.
 */
export const GEMINI_RETRY_DELAYS_MS = [2500, 6000] as const;

class GeminiHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type GeminiMedia = { mime: string; data: string };

/** Opciones de generación. temperature 0 = extracción fiel, sin creatividad (indicaciones médicas). */
export interface GeminiOptions {
  temperature?: number;
  /** Aviso mientras se espera para reintentar (Gemini saturado). */
  onRetry?: (attempt: number) => void;
}

/** Para los tests: la espera entre vueltas. */
export const geminiRetryDeps = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

async function callGeminiModel(model: string, prompt: string, media: GeminiMedia[], apiKey: string, opts: GeminiOptions = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          // Sin imagen (Carga Express): sólo el texto.
          contents: [{ parts: [{ text: prompt }, ...media.map((m) => ({ inline_data: { mime_type: m.mime, data: m.data } }))] }],
          generationConfig: { responseMimeType: 'application/json', ...(opts.temperature != null ? { temperature: opts.temperature, topP: 1, topK: 1 } : {}) },
        }),
      },
    );
    if (!res.ok) {
      const detail =
        res.status === 400 || res.status === 401 || res.status === 403
          ? 'API Key inválida o sin permisos'
          : res.status === 429
            ? 'límite gratuito alcanzado'
            : res.status === 503
              ? 'Gemini está saturado'
              : `HTTP ${res.status}`;
      throw new GeminiHttpError(res.status, detail);
    }
    const json = await res.json();
    const text: string | undefined = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('respuesta vacía');
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    return Array.isArray(parsed) ? parsed[0] : parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('Gemini tardó demasiado');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Llama a Gemini con un prompt + imagen y devuelve el JSON parseado, probando los modelos en orden. */
export async function askGeminiJson(prompt: string, dataUrl: string, apiKey: string, opts: GeminiOptions = {}): Promise<unknown> {
  return askGeminiMedia(prompt, dataUrl ? [dataUrl] : [], apiKey, opts);
}

/** Igual que askGeminiJson, con varios archivos (fotos o un PDF) como data URLs. */
export async function askGeminiMedia(prompt: string, dataUrls: string[], apiKey: string, opts: GeminiOptions = {}): Promise<unknown> {
  // Mientras se sube / lee un archivo, una actualización de la app no lo corta.
  return withUpdateHold('lectura con Gemini', () => askGeminiMediaNow(prompt, dataUrls, apiKey, opts));
}

async function askGeminiMediaNow(prompt: string, dataUrls: string[], apiKey: string, opts: GeminiOptions): Promise<unknown> {
  const media = dataUrls
    .map((u) => ({ mime: /^data:([^;,]+)/.exec(u)?.[1] ?? 'image/jpeg', data: u.split(',')[1] ?? '' }))
    .filter((m) => m.data);
  let lastError: Error = new Error('sin modelos disponibles');
  // Los modelos que no existen para esta clave (404) no se vuelven a probar.
  let models: string[] = [...GEMINI_MODELS];
  for (let round = 0; ; round++) {
    let overloaded = false;
    const next: string[] = [];
    for (const model of models) {
      try {
        return await callGeminiModel(model, prompt, media, apiKey, opts);
      } catch (err) {
        lastError = err as Error;
        const status = err instanceof GeminiHttpError ? err.status : 0;
        const retryable = [404, 429, 500, 503].includes(status);
        if (!retryable) throw err;
        if (status === 500 || status === 503) overloaded = true;
        if (status !== 404) next.push(model);
      }
    }
    if (!overloaded || round >= GEMINI_RETRY_DELAYS_MS.length || !next.length) break;
    opts.onRetry?.(round + 1);
    await geminiRetryDeps.sleep(GEMINI_RETRY_DELAYS_MS[round]);
    models = next;
  }
  throw lastError;
}

/** Consulta de sólo texto con la misma cadena de modelos y respaldos. */
export const askGeminiTextJson = (prompt: string, apiKey: string): Promise<unknown> => askGeminiJson(prompt, '', apiKey);

async function extractWithGemini(dataUrl: string, apiKey: string): Promise<ExtractedNutrition> {
  return normalizeExtracted((await askGeminiJson(GEMINI_PROMPT, dataUrl, apiKey)) as Partial<Record<keyof ExtractedNutrition, unknown>>);
}

/** Texto crudo de una imagen con Tesseract (español), cargado bajo demanda. */
export async function recognizeTextOffline(dataUrl: string, onProgress?: (msg: string) => void): Promise<string> {
  onProgress?.('Cargando lector de texto offline…');
  const { default: Tesseract } = await import('tesseract.js');
  const result = await Tesseract.recognize(dataUrl, 'spa', {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.(`Leyendo la etiqueta… ${Math.round(m.progress * 100)}%`);
      else if (m.status.includes('loading')) onProgress?.('Preparando el idioma español…');
    },
  });
  return result.data.text;
}

async function extractWithTesseract(dataUrl: string, onProgress?: (msg: string) => void): Promise<ExtractedNutrition> {
  onProgress?.('Cargando lector de texto offline…');
  const { default: Tesseract } = await import('tesseract.js');
  const result = await Tesseract.recognize(dataUrl, 'spa', {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.(`Leyendo la etiqueta… ${Math.round(m.progress * 100)}%`);
      else if (m.status.includes('loading')) onProgress?.('Preparando el idioma español…');
    },
  });
  return parseNutritionText(result.data.text);
}

function toDraft(x: ExtractedNutrition): FoodDraft {
  return {
    name: x.name,
    unitType: x.unitType,
    baseAmount: x.baseAmount,
    calories: x.calories,
    protein: x.protein,
    carbs: x.carbs,
    fat: x.fat,
    ...(x.fiber != null ? { fiber: x.fiber } : {}),
    portions: [],
    source: 'ocr',
  };
}

/** Gemini si hay API Key y conexión; si no (o si falla), Tesseract local. */
export async function scanNutritionLabel(file: File, apiKey?: string, onProgress?: (msg: string) => void): Promise<ScanResult> {
  onProgress?.('Optimizando la foto…');
  const dataUrl = await compressImageToBase64(file);
  const key = apiKey?.trim();
  let notice: string | undefined;

  if (key && navigator.onLine) {
    try {
      onProgress?.('Analizando con Gemini…');
      const data = await extractWithGemini(dataUrl, key);
      const draft = toDraft(data);
      return { draft, engine: 'gemini', ...(draftIsEmpty(draft) ? { empty: true } : {}) };
    } catch (err) {
      notice = `Gemini falló (${(err as Error).message}). Se usó el lector offline: revisá los valores.`;
    }
  } else if (!key) {
    notice = 'Sin API Key de Gemini: se usó el lector offline. Revisá los valores antes de guardar.';
  } else {
    notice = 'Sin conexión: se usó el lector offline. Revisá los valores antes de guardar.';
  }

  try {
    const data = await extractWithTesseract(dataUrl, onProgress);
    const empty = !data.calories && !data.protein && !data.carbs && !data.fat;
    if (empty) notice = 'No se pudieron leer valores en la foto. Completalos a mano o probá con una foto más nítida.';
    return { draft: toDraft(data), engine: 'tesseract', notice, ...(empty ? { empty: true } : {}) };
  } catch (err) {
    throw new Error(
      `No se pudo leer la etiqueta (${(err as Error).message}). La primera vez el lector offline necesita internet para descargar el idioma.`,
    );
  }
}
