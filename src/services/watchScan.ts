import type { WatchParse } from '../../api/parse-watch';
import { fallbackLabel } from '../components/layout/EnginePill';

/**
 * Pantalla del reloj → /api/parse-watch (Gemini Vision con la clave del servidor). En el celular no hay ninguna clave.
 * La foto se achica antes de mandarla (máx. 1024 px de ancho, JPEG 0,8): una foto de iPhone de 3–5 MB queda en
 * ~100–400 KB y nunca choca con el límite de 4,5 MB de Vercel. Sin conexión o si falla, la app ofrece la carga a mano.
 */

export const MAX_WIDTH = 1024;
export const JPEG_QUALITY = 0.8;

export type WatchScanResult = { ok: true; reading: WatchParse } | { ok: false; reason: 'offline' | 'network' | 'http' | 'fallback' | 'invalid' | 'image'; detail?: string };

/** Medidas finales: nunca más de 1024 px de ancho ni más de 2048 de alto (capturas muy largas), sin agrandar. */
export function fitSize(w: number, h: number, maxW = MAX_WIDTH, maxH = MAX_WIDTH * 2): { w: number; h: number } {
  const k = Math.min(1, maxW / w, maxH / h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

async function decode(file: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Respeta la orientación EXIF de las fotos del celular.
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch {
      /* formato que createImageBitmap no abre (p. ej. HEIC en algunos navegadores): se prueba con <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Achica la imagen en un <canvas> y la devuelve como JPEG en base64 (sin el prefijo "data:"). */
export async function resizeForUpload(file: Blob, maxW = MAX_WIDTH, quality = JPEG_QUALITY): Promise<{ imageBase64: string; mimeType: 'image/jpeg' }> {
  const { src, w, h, close } = await decode(file);
  try {
    const size = fitSize(w, h, maxW);
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.fillStyle = '#fff'; // las capturas PNG con transparencia no quedan negras en JPEG
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.drawImage(src, 0, 0, size.w, size.h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return { imageBase64: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType: 'image/jpeg' };
  } finally {
    close?.();
  }
}

const isReading = (j: unknown): j is WatchParse & { engine: 'gemini' } => {
  const o = j as Record<string, unknown> | null;
  return !!o && o.engine === 'gemini' && 'steps' in o && 'sleepHours' in o && 'weightKg' in o;
};

/** Lee la pantalla del reloj. Nunca tira error: dice por qué hay que cargar a mano. */
export async function scanWatchImage(file: Blob, f: typeof fetch = fetch, timeoutMs = 30000): Promise<WatchScanResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
  let body: { imageBase64: string; mimeType: string };
  try {
    body = await resizeForUpload(file);
  } catch {
    return { ok: false, reason: 'image' };
  }
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const res = await f('/api/parse-watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: c.signal });
    if (!res.ok) return { ok: false, reason: 'http', detail: `http_${res.status}` };
    const j = (await res.json().catch(() => null)) as unknown;
    const fb = j as { fallback?: boolean; fallbackReason?: unknown } | null;
    if (fb?.fallback) return { ok: false, reason: 'fallback', detail: typeof fb.fallbackReason === 'string' ? fb.fallbackReason.slice(0, 40) : undefined };
    return isReading(j) ? { ok: true, reading: j } : { ok: false, reason: 'invalid' };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(t);
  }
}

/** Mensaje en castellano para cuando no se pudo leer (siempre con la salida: cargar a mano). */
export function scanFailMessage(reason: Exclude<WatchScanResult, { ok: true }>['reason'], detail?: string): string {
  const why = fallbackLabel(detail);
  switch (reason) {
    case 'offline':
      return 'Sin conexión: cargá los datos a mano.';
    case 'image':
      return 'No se pudo abrir la imagen. Probá con otra captura o cargá los datos a mano.';
    default:
      return `No se pudo leer la pantalla ahora${why ? ` (${why})` : ''}. Cargá los datos a mano.`;
  }
}
