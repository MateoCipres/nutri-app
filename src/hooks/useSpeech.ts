import { useCallback, useEffect, useRef, useState } from 'react';

/** Reconocimiento de voz del navegador (es-AR). Sin internet propio: usa el motor del sistema. */
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type Ctor = new () => SpeechRecognitionLike;

const getCtor = (): Ctor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const speechSupported = () => getCtor() !== null;

const ERRORS: Record<string, string> = {
  'not-allowed': 'Permití el micrófono en el navegador para dictar.',
  'service-not-allowed': 'Permití el micrófono en el navegador para dictar.',
  'no-speech': 'No te escuché. Tocá 🎙️ y hablá cerca del celular.',
  network: 'El dictado necesita conexión en este celular. Escribilo en la caja.',
  'audio-capture': 'No encontré el micrófono.',
};

/**
 * 1 toque para dictar: va completando el texto mientras hablás y se corta solo al terminar.
 * `onText` recibe el texto acumulado (lo previo + lo dictado).
 */
export function useSpeechInput(onText: (text: string) => void, base: string) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const baseRef = useRef(base);
  baseRef.current = base;

  useEffect(() => () => rec.current?.abort(), []);

  const stop = useCallback(() => rec.current?.stop(), []);

  const start = useCallback(() => {
    const C = getCtor();
    if (!C) {
      setError('Tu navegador no permite dictar acá. Usá el micrófono del teclado.');
      return;
    }
    setError(null);
    const r = new C();
    r.lang = 'es-AR';
    r.interimResults = true;
    r.continuous = true;
    r.maxAlternatives = 1;
    const prefix = baseRef.current.trim();
    let finalText = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += `${res[0].transcript} `;
        else interim += res[0].transcript;
      }
      onText(`${prefix ? `${prefix} ` : ''}${finalText}${interim}`.replace(/\s+/g, ' ').trimStart());
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERRORS[e.error] ?? 'No pude usar el micrófono. Escribilo en la caja.');
    };
    r.onend = () => setListening(false);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [onText]);

  return { listening, error, start, stop, supported: speechSupported() };
}

/** Lectura en voz alta (window.speechSynthesis) en español. */
export function speak(text: string): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[🟢🟡🔴⭐✅💪🙂]/gu, ''));
  u.lang = 'es-AR';
  const voices = synth.getVoices();
  const voice = voices.find((v) => v.lang === 'es-AR') ?? voices.find((v) => v.lang.startsWith('es'));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
  return true;
}

export const stopSpeaking = () => {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
};
