import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Grabación corta del micrófono con MediaRecorder para mandarla a /api/parse-log (Gemini la escucha y la entiende).
 * - Formato según el navegador: Chrome / Android graba webm (opus); Safari / iPhone, mp4 (aac).
 * - 64 kbps mono (voz clara: menos errores fonéticos con marcas como "Ilolay" o "Nestum"), máximo 45 segundos
 *   (20 s ≈ 160 KB, 45 s ≈ 360 KB). A los 45 s se envía sola.
 * - El audio no se guarda en ningún lado: se manda una vez y se descarta.
 */

export const AUDIO_BITRATE = 64000;
export const MAX_RECORDING_MS = 45000;
const CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac', 'audio/ogg;codecs=opus'];

type MR = typeof MediaRecorder;
const getMR = (): MR | null => (typeof window !== 'undefined' && typeof window.MediaRecorder === 'function' ? window.MediaRecorder : null);

/** El primer formato que el navegador sabe grabar ('' = el que elija el navegador; null = no puede grabar). */
export function pickAudioMimeType(): string | null {
  const M = getMR();
  if (!M) return null;
  if (typeof M.isTypeSupported !== 'function') return '';
  return CANDIDATES.find((t) => M.isTypeSupported(t)) ?? '';
}

export const audioRecordingSupported = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickAudioMimeType() !== null;

export async function blobToBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

/**
 * Cuándo grabar en vez de dictar (igual en todas las entradas de voz, Estándar y Dieta Recetada): con internet y si el
 * navegador puede grabar. Si el servidor no pudo (sin clave, error de Gemini), 10 minutos con el dictado del celular
 * para no hacer grabar de nuevo en vano.
 */
let audioOffUntil = 0;
export const canRecordAudio = () => (typeof navigator === 'undefined' || navigator.onLine !== false) && Date.now() >= audioOffUntil && audioRecordingSupported();
export const pauseAudioRecording = (ms = 10 * 60 * 1000) => {
  audioOffUntil = Date.now() + ms;
};
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export type RecordedAudio = { audioBase64: string; audioMimeType: string; ms: number };

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Permití el micrófono en el navegador para hablar.',
  SecurityError: 'Permití el micrófono en el navegador para hablar.',
  NotFoundError: 'No encontré el micrófono.',
  NotReadableError: 'Otra app está usando el micrófono. Cerrala y probá de nuevo.',
};

/** onDone recibe el audio al tocar "enviar" (o al llegar a 45 s). cancel() lo descarta. */
export function useAudioRecorder(onDone: (audio: RecordedAudio) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const cancelled = useRef(false);
  const startedAt = useRef(0);
  const timers = useRef<number[]>([]);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const cleanup = useCallback(() => {
    timers.current.forEach((t) => clearInterval(t));
    timers.current = [];
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    rec.current = null;
    setRecording(false);
  }, []);

  useEffect(
    () => () => {
      cancelled.current = true;
      if (rec.current?.state === 'recording') rec.current.stop();
      cleanup();
    },
    [cleanup],
  );

  const stop = useCallback(() => {
    if (rec.current?.state === 'recording') rec.current.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelled.current = true;
    if (rec.current?.state === 'recording') rec.current.stop();
    else cleanup();
  }, [cleanup]);

  const start = useCallback(async () => {
    const M = getMR();
    const mime = pickAudioMimeType();
    if (!M || mime === null || !navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador no puede grabar audio.');
      return false;
    }
    setError(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setError(MIC_ERRORS[(err as DOMException)?.name] ?? 'No pude usar el micrófono.');
      return false;
    }
    let r: MediaRecorder;
    try {
      r = new M(stream.current, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: AUDIO_BITRATE });
    } catch {
      try {
        r = new M(stream.current);
      } catch {
        cleanup();
        setError('Este navegador no puede grabar audio.');
        return false;
      }
    }
    chunks.current = [];
    cancelled.current = false;
    r.ondataavailable = (e) => {
      if (e.data?.size) chunks.current.push(e.data);
    };
    r.onstop = async () => {
      const ms = Date.now() - startedAt.current;
      const type = r.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks.current, { type });
      chunks.current = [];
      const wasCancelled = cancelled.current;
      cleanup();
      if (wasCancelled) return;
      if (blob.size < 1000 || ms < 700) {
        setError('No llegué a escucharte. Mantené el micrófono un poco más y hablá cerca del celular.');
        return;
      }
      try {
        doneRef.current({ audioBase64: await blobToBase64(blob), audioMimeType: type, ms });
      } catch {
        setError('No pude preparar el audio. Probá de nuevo.');
      }
    };
    rec.current = r;
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      r.start();
    } catch {
      cleanup();
      setError('No pude empezar a grabar.');
      return false;
    }
    setRecording(true);
    timers.current.push(
      window.setInterval(() => {
        const ms = Date.now() - startedAt.current;
        setElapsed(Math.floor(ms / 1000));
        if (ms >= MAX_RECORDING_MS && rec.current?.state === 'recording') rec.current.stop();
      }, 250),
    );
    return true;
  }, [cleanup]);

  return { recording, elapsed, error, setError, start, stop, cancel };
}
