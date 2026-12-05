import { useCallback, useEffect, useRef, useState } from 'react';
import { ChefHat, Loader2, Mic, MicOff, Send, Volume2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { askAssistant, askAssistantAudio, buildAssistantContext, type AssistantAnswer } from '../../services/assistantClient';
import { canRecordAudio, mmss, pauseAudioRecording, useAudioRecorder, type RecordedAudio } from '../../hooks/useAudioRecorder';
import { fallbackLabel } from '../layout/EnginePill';
import { assistantChips, type AssistantMode, type AssistantSuggestion } from '../../services/localAssistantEngine';
import { speak, stopSpeaking, useSpeechInput } from '../../hooks/useSpeech';
import type { FoodItem } from '../../types/nutrition';
import { toDateKey } from '../../utils/helpers';

interface Msg {
  id: number;
  from: 'yo' | 'asistente';
  text: string;
  suggestions?: AssistantSuggestion[];
  light?: 'verde' | 'amarillo' | 'rojo';
}

interface AssistantSheetProps {
  open: boolean;
  mode: AssistantMode;
  foods: FoodItem[];
  onClose: () => void;
  /** "Ver cómo cocinarlo" → pestaña Recetas (Dieta Recetada). */
  onOpenRecipes?: () => void;
}

const LIGHT: Record<NonNullable<Msg['light']>, string> = { verde: 'border-l-[#22C55E]', amarillo: 'border-l-[#F5B700]', rojo: 'border-l-[#EF4444]' };

/** Asistente conversacional accesible: letra de 18 px, botones de 52 px, dictado y lectura en voz alta. */
export function AssistantSheet({ open, mode, foods, onClose, onOpenRecipes }: AssistantSheetProps) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [chips, setChips] = useState<string[]>([]);
  const [openTip, setOpenTip] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);
  const onSpeech = useCallback((t: string) => setText(t), []);
  const speech = useSpeechInput(onSpeech, text);
  const [notice, setNotice] = useState<string | null>(null);

  const showReply = (reply: AssistantAnswer) => setMsgs((m) => [...m, { id: ++idRef.current, from: 'asistente', text: reply.text, suggestions: reply.suggestions, light: reply.light }]);

  // 🎙️ con internet: Gemini escucha la pregunta y contesta en un pedido; la burbuja muestra lo que dijiste.
  const onAudio = async (a: RecordedAudio) => {
    if (busy) return;
    setNotice(null);
    const pendingId = ++idRef.current;
    setMsgs((m) => [...m, { id: pendingId, from: 'yo', text: '🎙️ …' }]);
    setBusy(true);
    try {
      const ctx = await buildAssistantContext(mode, toDateKey());
      const r = await askAssistantAudio(a, ctx, { foods });
      if (!r.ok) {
        setMsgs((m) => m.filter((x) => x.id !== pendingId));
        if (r.reason !== 'offline' && r.reason !== 'network') pauseAudioRecording();
        const why = fallbackLabel(r.reason);
        setNotice(`No pude procesar el audio${why ? ` (${why})` : ''}. ${speech.supported ? 'Tocá 🎙️ Hablar de nuevo: ahora uso el dictado del celular.' : 'Escribí tu pregunta.'}`);
        return;
      }
      setMsgs((m) => m.map((x) => (x.id === pendingId ? { ...x, text: r.transcript || '🎙️ (audio)' } : x)));
      showReply(r.reply);
      setChips(assistantChips(ctx));
    } finally {
      setBusy(false);
    }
  };
  const recorder = useAudioRecorder(onAudio);

  const micTap = () => {
    if (recorder.recording) return recorder.stop();
    if (speech.listening) return speech.stop();
    if (busy) return;
    setNotice(null);
    recorder.setError(null);
    if (canRecordAudio()) void recorder.start();
    else speech.start();
  };

  useEffect(() => {
    if (!open) {
      stopSpeaking();
      return;
    }
    let alive = true;
    buildAssistantContext(mode, toDateKey()).then((ctx) => alive && setChips(assistantChips(ctx)));
    return () => {
      alive = false;
    };
  }, [open, mode]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    if (speech.listening) speech.stop();
    setNotice(null);
    setText('');
    setMsgs((m) => [...m, { id: ++idRef.current, from: 'yo', text: question }]);
    setBusy(true);
    try {
      const ctx = await buildAssistantContext(mode, toDateKey());
      const reply = await askAssistant(question, ctx, { foods });
      showReply(reply);
      setChips(assistantChips(ctx));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) recorder.cancel();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <BottomSheet open={open} title="💬 Asistente KCALA" onClose={onClose}>
      <div className="flex min-h-[60dvh] flex-col gap-3 text-[18px] leading-snug">
        <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto" aria-live="polite">
          {msgs.length === 0 && (
            <p className="rounded-2xl bg-surfaceHover p-3 text-cream">
              {mode === 'prescribed' ? '¡Hola! Preguntame qué podés comer, cómo venís con el agua o si te falta algún remedio. Respondo con tu plan del médico.' : '¡Hola! Preguntame qué comer con lo que te queda, cuántas calorías te faltan o cómo venís con agua, sueño y entreno.'}
            </p>
          )}
          {msgs.map((m) =>
            m.from === 'yo' ? (
              <p key={m.id} className="ml-8 rounded-2xl rounded-br-md bg-golden px-3 py-2 font-semibold text-charcoal">
                {m.text}
              </p>
            ) : (
              <div key={m.id} className={`mr-4 space-y-2 rounded-2xl rounded-bl-md border-l-4 bg-surfaceHover p-3 text-cream ${m.light ? LIGHT[m.light] : 'border-l-transparent'}`}>
                <p>{m.text}</p>
                {m.suggestions?.map((s, i) => (
                  <div key={i} className="rounded-xl border border-line bg-surface p-2.5">
                    <p className="font-bold text-cream">{s.title}</p>
                    <p className="text-base text-creamMuted">{s.detail}</p>
                    {s.action === 'recipes' && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {s.tip && (
                          <button type="button" className="btn-secondary min-h-[52px] text-base" onClick={() => setOpenTip(openTip === `${m.id}-${i}` ? null : `${m.id}-${i}`)}>
                            <ChefHat size={18} /> Ver cómo cocinarlo
                          </button>
                        )}
                        {!s.tip && onOpenRecipes && (
                          <button type="button" className="btn-secondary min-h-[52px] text-base" onClick={onOpenRecipes}>
                            <ChefHat size={18} /> Ver cómo cocinarlo
                          </button>
                        )}
                      </div>
                    )}
                    {s.tip && openTip === `${m.id}-${i}` && <p className="mt-2 text-base text-cream">👩‍🍳 {s.tip}</p>}
                  </div>
                ))}
                <button type="button" className="inline-flex min-h-[52px] items-center gap-2 rounded-xl px-2 text-base font-bold text-golden" onClick={() => speak(m.text)}>
                  <Volume2 size={20} /> Escuchar
                </button>
              </div>
            ),
          )}
          {busy && (
            <p className="flex items-center gap-2 text-creamMuted">
              <Loader2 size={18} className="animate-spin" /> Pensando…
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2" aria-label="Preguntas frecuentes">
          {chips.map((c) => (
            <button key={c} type="button" disabled={busy} onClick={() => ask(c)} className="min-h-[52px] rounded-2xl border border-golden/60 bg-surface px-3 py-2 text-left text-base font-semibold text-cream">
              {c}
            </button>
          ))}
        </div>

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
        >
          <label className="min-w-0 flex-1">
            <span className="sr-only">Escribí tu pregunta</span>
            <input className="field h-[52px] text-[18px]" placeholder="Escribí tu pregunta…" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <button
            type="button"
            onClick={micTap}
            disabled={busy && !recorder.recording}
            aria-label={recorder.recording ? 'Enviar audio' : speech.listening ? 'Dejar de escuchar' : 'Hablar'}
            aria-pressed={recorder.recording || speech.listening}
            className={`flex h-[52px] shrink-0 items-center gap-1 rounded-2xl border px-3 text-base font-bold ${recorder.recording || speech.listening ? 'animate-pulse border-golden bg-golden text-charcoal' : 'border-line bg-surfaceHover text-golden'}`}
          >
            {recorder.recording ? <Send size={20} /> : speech.listening ? <MicOff size={20} /> : <Mic size={20} />} {recorder.recording ? 'Enviar' : speech.listening ? 'Listo' : '🎙️ Hablar'}
          </button>
          <button type="submit" aria-label="Enviar pregunta" disabled={!text.trim() || busy} className="btn-primary h-[52px] w-[52px] shrink-0 p-0">
            <Send size={20} />
          </button>
        </form>
        {recorder.recording && (
          <div className="flex items-center gap-2" role="status" aria-live="polite">
            <p className="min-w-0 flex-1 text-base font-semibold text-golden tabular-nums">
              <span className="mr-1 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-[#DC2626] align-middle" aria-hidden /> Grabando… {mmss(recorder.elapsed)} · tocá para enviar
            </p>
            <button type="button" onClick={recorder.cancel} aria-label="Cancelar grabación" className="flex h-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-full border border-line text-xl font-bold text-creamMuted">
              ✕
            </button>
          </div>
        )}
        {(speech.error || recorder.error || notice) && <p className="text-base text-[#D97706]">{speech.error ?? recorder.error ?? notice}</p>}
      </div>
    </BottomSheet>
  );
}
