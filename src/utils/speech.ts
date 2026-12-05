import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voz del navegador (sin internet propio de KCALA ni claves): leer en voz alta (speechSynthesis) y dictado
 * (SpeechRecognition, es-AR). Si el navegador no lo trae, los botones no se muestran.
 */

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

/** Lee el texto en voz alta (corta lo que estuviera leyendo antes). */
export function speak(text: string): void {
  if (!canSpeak() || !text.trim()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[🟢🟠🟡🔴⚠️✅🚫💧🧉🫗💊🍽️👨‍🍳🔄🧑‍🍳]/gu, '').replace(/\s+/g, ' ').trim());
  u.lang = 'es-AR';
  u.rate = 0.9;
  const voice = synth.getVoices().find((v) => v.lang === 'es-AR') ?? synth.getVoices().find((v) => v.lang.startsWith('es'));
  if (voice) u.voice = voice;
  synth.speak(u);
}

export const stopSpeaking = () => canSpeak() && window.speechSynthesis.cancel();

interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canListen = () => !!recognitionCtor();

/**
 * Dictado en un toque: escucha en continuo y muestra lo que va entendiendo. "Listo" lo corta; "Seguir hablando" vuelve
 * a escuchar sumando a lo anterior.
 */
export function useSpeechRecognition() {
  const [listening, setListening] = useState(false);
  const [finalText, setFinalText] = useState('');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<RecognitionLike | null>(null);
  const base = useRef('');

  const stop = useCallback(() => {
    rec.current?.stop();
    setListening(false);
  }, []);

  const start = useCallback((keep = false) => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    rec.current?.abort();
    const r = new Ctor();
    r.lang = 'es-AR';
    r.continuous = true;
    r.interimResults = true;
    base.current = keep ? finalTextRef.current : '';
    if (!keep) setFinalText('');
    setInterim('');
    setError(null);
    r.onresult = (e) => {
      let fin = '';
      let tmp = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) fin += `${res[0].transcript} `;
        else tmp += res[0].transcript;
      }
      const joined = `${base.current} ${fin}`.replace(/\s+/g, ' ').trim();
      finalTextRef.current = joined;
      setFinalText(joined);
      setInterim(tmp);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError('El celular no dio permiso para usar el micrófono. Podés escribirlo.');
      else if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') setError('No se pudo escuchar. Probá de nuevo o escribilo.');
    };
    r.onend = () => {
      setListening(false);
      setInterim((t) => {
        if (t.trim()) {
          const joined = `${finalTextRef.current} ${t}`.replace(/\s+/g, ' ').trim();
          finalTextRef.current = joined;
          setFinalText(joined);
        }
        return '';
      });
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setError('No se pudo usar el micrófono. Podés escribirlo.');
    }
  }, []);
  const finalTextRef = useRef('');

  useEffect(() => () => rec.current?.abort(), []);

  const setText = useCallback((t: string) => {
    finalTextRef.current = t;
    setFinalText(t);
  }, []);

  return { listening, text: `${finalText}${interim ? ` ${interim}` : ''}`.trim(), finalText, interim, error, start, stop, setText };
}
