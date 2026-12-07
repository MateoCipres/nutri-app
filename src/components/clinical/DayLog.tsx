import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pencil, Plus, X } from 'lucide-react';
import { FoodSwapPicker, type SwapOption } from '../layout/FoodSwapPicker';
import { clinicalSwapCandidates, foodNameOf, swapFoodText } from '../../utils/reviewSwap';
import { QuickFoodForm } from '../layout/QuickFoodForm';
import { clinicalQuickFood, keepScanMinerals, quickFoodItem, scanToInput, type QuickFoodInput } from '../../utils/quickFood';
import { ScanForUnknown } from '../foods/ScanForUnknown';
import { resolveGeminiApiKey } from '../../db/seedData';
import { ensureFoodId } from '../../services/catalogSearch';
import { db } from '../../db/database';
import { addClinicalExtra, removeClinicalExtra, saveDayBalance, setExtraEaten, useDayExtras } from '../../hooks/useClinical';
import { eatenDishLiquidsMl, planVocabulary, type PhraseResult, type SafetyStatus } from '../../services/clinicalTools';
import { balanceIssues, checkPhraseForDay, dayBalance, dayItems, type BalanceItem, type BalanceScope, type RubroLevel } from '../../services/dayBalance';
import { COMMON_FOODS } from '../../services/fuzzyFood';
import { setMedicationStatus } from '../../services/medications';
import { effectiveMeals } from '../../services/planGenerator';
import { answerQuestion, isQuestion, liquidCapVerdicts, nearestPendingMeal, parseDailyVoiceOrTextLog, questionFood, voiceLogFromSemantic, voiceMedFor, type VoiceLog } from '../../services/voiceLog';
import { moodSummary } from '../../utils/llmGrounding';
import { EnginePill, fallbackLabel } from '../layout/EnginePill';
import { urgentHealthReply } from '../../services/localAssistantEngine';
import { audioRecordingSupported, canRecordAudio, mmss, pauseAudioRecording, useAudioRecorder, type RecordedAudio } from '../../hooks/useAudioRecorder';
import type { ParsedMood } from '../../utils/fullDayParser';
import { requestSemanticParse } from '../../services/parseLogClient';
import type { ClinicalExtra, DayBalanceStatus, NutritionistPlan, PlanMeal, WellbeingLog } from '../../types/nutrition';
import { searchFoods } from '../../utils/foodSearch';
import { currentTimeHHmm } from '../../utils/helpers';
import { canListen, canSpeak, speak, useSpeechRecognition } from '../../utils/speech';
import { BottomSheet } from '../layout/MobileShell';
import { PhraseResultView, SAFETY_STYLE } from './ClinicalTools';
import { useUndo } from './Undo';
import { LIMITS } from '../../services/domainLimits';

/**
 * Carga del día en Dieta Recetada: balance acumulativo, alimentos fuera del plan (con su semáforo), y registro o
 * pregunta por voz o texto. Nada se bloquea: se avisa y la persona decide.
 */

export const EXTRA_MEAL = { id: 'extra', label: 'Extra' };

/** Todo lo de hoy (platos del plan + cargado a mano) y los líquidos anotados. */
export function useTodayItems(plan: NutritionistPlan, date: string) {
  const day = useLiveQuery(async () => (await db.planDays.where('date').equals(date).first()) ?? null, [date]);
  const extras = useDayExtras(date);
  const water = useLiveQuery(() => db.waterLogs.where('date').equals(date).toArray(), [date]);
  return useMemo(() => {
    const dishes = day && day.planId === plan.id ? day.dishes : [];
    const ex = extras ?? [];
    const fluidsMl = (water ?? []).reduce((a, w) => a + w.ml, 0) + eatenDishLiquidsMl(dishes);
    return { ready: day !== undefined && extras !== undefined, dishes, extras: ex, items: dayItems(plan, dishes, ex), fluidsMl };
  }, [day, extras, water, plan]);
}

const LEVEL_EMOJI: Record<RubroLevel, string> = { ok: '🟢', full: '🟠', over: '🔴', 'off-guide': '🟡' };
const DAY_STYLE: Record<DayBalanceStatus, { emoji: string; box: string }> = {
  dentro: { emoji: '🟢', box: 'border-safe-ink/25 bg-safe' },
  limite: { emoji: '🟠', box: 'border-warn-ink/25 bg-warn' },
  'fuera-guia': { emoji: '🟡', box: 'border-caution-ink/25 bg-caution' },
  exceso: { emoji: '🔴', box: 'border-avoid-ink/25 bg-avoid' },
};

// ---------------------------------------------------------------------------
// Balance clínico del día
// ---------------------------------------------------------------------------

/** Panel "Balance clínico del día": todo el día (simulación con lo planificado) o sólo lo ya comido. */
export function BalancePanel({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const { ready, items, fluidsMl } = useTodayItems(plan, date);
  const [scope, setScope] = useState<BalanceScope>('dia');
  const eatenBalance = useMemo(() => dayBalance(plan, items, { scope: 'comido', fluidsMl }), [plan, items, fluidsMl]);
  const shown = useMemo(() => (scope === 'comido' ? eatenBalance : dayBalance(plan, items, { scope: 'dia', fluidsMl })), [scope, eatenBalance, plan, items, fluidsMl]);
  const issuesKey = balanceIssues(eatenBalance).join('|');
  // Guarda el estado del día con lo comido (para el historial y el resumen para el médico).
  useEffect(() => {
    if (!ready || !items.some((i) => i.eaten)) return;
    void saveDayBalance(date, eatenBalance.status, issuesKey ? issuesKey.split('|') : []);
  }, [ready, date, eatenBalance.status, issuesKey, items]);
  if (!ready) return null;
  const st = DAY_STYLE[shown.status];
  return (
    <section className="card space-y-3 py-4" aria-label="Balance clínico del día" data-balance={shown.status}>
      <h2 className="text-base font-bold text-cream">Balance clínico del día ⚖️</h2>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="Qué sumar">
        {(
          [
            ['dia', 'Todo el día (plan)'],
            ['comido', 'Lo que ya comí'],
          ] as const
        ).map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={scope === v} className={`min-h-[52px] rounded-lg px-1 text-sm font-bold leading-tight ${scope === v ? 'bg-golden text-ink' : 'text-creamMuted'}`} onClick={() => setScope(v)}>
            {label}
          </button>
        ))}
      </div>
      <p role="status" className={`break-words rounded-2xl px-3 py-2 text-base font-bold leading-snug text-cream ${st.box}`}>
        {shown.status === 'exceso' ? '' : `${st.emoji} `}
        {shown.title}
      </p>
      {shown.rubros.length > 0 && (
        <ul className="space-y-2" aria-label="Por rubro">
          {shown.rubros.map((r) => (
            <li key={r.id} data-rubro={r.id} data-level={r.level} className="break-words rounded-lg bg-backdrop/5 px-3 py-2 text-sm text-cream">
              <span className="font-bold">
                {LEVEL_EMOJI[r.level]} {r.label}
              </span>{' '}
              {r.message}
              {r.causes.length > 0 && (r.level === 'over' || r.level === 'off-guide' || r.level === 'full') && <span className="mt-0.5 block text-creamMuted">{r.causes.join(' · ')}</span>}
              {r.basis && <span className="mt-0.5 block text-xs text-creamMuted">Según {r.basis}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-creamMuted">
        {scope === 'dia' ? 'Suma lo planificado de hoy y lo que agregaste, para ver antes si te pasás.' : 'Suma sólo lo marcado como comido.'} Los topes salen sólo de lo que escribió tu médico.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Agregar alimento / comida libre
// ---------------------------------------------------------------------------

const VERDICT_TEXT: Partial<Record<SafetyStatus, string>> = {
  'no-figura': '🟡 No figura en la hoja del médico. Se registrará en tu historial del día.',
  moderacion: '🟠 Con cuidado: leé el aviso antes de agregarlo.',
  prohibido: '🔴 Tu médico indicó evitarlo. Si igual lo comiste, registralo para que lo vea en el resumen.',
};

function mealOptions(plan: NutritionistPlan): Pick<PlanMeal, 'id' | 'label'>[] {
  return [...effectiveMeals(plan).map((m) => ({ id: m.id, label: m.label.replace(/\s*\(.*\)/, '') })), EXTRA_MEAL];
}

const understood = (r: PhraseResult | null) => r?.parts.map((p) => p.understood).filter(Boolean)[0];

/** Hoja "+ Agregar alimento / comida libre": base de alimentos o texto libre, con el semáforo y el balance que queda. */
export function ClinicalAddSheet({ plan, date, initialMealId, onClose }: { plan: NutritionistPlan; date: string; initialMealId?: string; onClose: () => void }) {
  const { items, dishes, fluidsMl } = useTodayItems(plan, date);
  const meals = mealOptions(plan);
  const offer = useUndo();
  const [text, setText] = useState('');
  const [mealId, setMealId] = useState(initialMealId ?? nearestPendingMeal({ meals: effectiveMeals(plan), now: currentTimeHHmm(), dishes }).mealId);
  const [eaten, setEaten] = useState(true);
  const [busy, setBusy] = useState(false);
  const foods = useLiveQuery(() => db.foods.toArray(), []);
  const suggestions = useMemo(() => {
    const q = text.trim();
    if (q.length < 2) return [];
    const base = searchFoods((foods ?? []).map((f) => ({ name: f.name, brand: f.brand })), q).map((f) => f.name);
    const common = searchFoods(COMMON_FOODS.map((name) => ({ name: name.charAt(0).toUpperCase() + name.slice(1) })), q).map((f) => f.name);
    return [...new Set([...common, ...base])].filter((s) => s.toLowerCase() !== q.toLowerCase()).slice(0, 6);
  }, [text, foods]);
  const result = useMemo(() => (text.trim() ? checkPhraseForDay(text, plan, items) : null), [text, plan, items]);
  const meal = meals.find((m) => m.id === mealId) ?? meals[0];
  const projected = useMemo(() => {
    if (!result) return null;
    const extra: ClinicalExtra = { date, mealId: meal.id, mealLabel: meal.label, text, status: result.status, createdAt: 0, ...(eaten ? {} : { planned: true }) };
    return dayBalance(plan, [...items, ...dayItems(plan, [], [extra])], { scope: 'dia', fluidsMl });
  }, [result, items, plan, date, meal, text, eaten, fluidsMl]);

  const add = async () => {
    if (!result || busy) return;
    setBusy(true);
    try {
      const id = await addClinicalExtra({ date, mealId: meal.id, mealLabel: meal.label, text: text.trim(), status: result.status, ...(eaten ? {} : { planned: true }) });
      offer(`Agregaste "${text.trim()}" a ${meal.label}.`, () => removeClinicalExtra(id));
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const st = result?.status;
  const label = st === 'prohibido' ? 'Sí, registrar igual' : st === 'no-figura' || st === 'moderacion' ? 'Agregar igual' : 'Agregar a mi día';
  return (
    <BottomSheet open title="Agregar alimento o comida libre" onClose={onClose}>
      <div className="space-y-3 p-4">
        <label className="block">
          <span className="field-label">¿Qué comiste o vas a comer?</span>
          <input className="field text-lg" type="search" enterKeyHint="done" autoFocus placeholder='Ej: "tutucas", "2 yogures", "ensure"' value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2" aria-label="Sugerencias de la base de alimentos">
            {suggestions.map((s) => (
              <button key={s} type="button" className="chip chip-off min-h-[48px] max-w-full whitespace-normal break-words text-left" onClick={() => setText(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div>
          <p className="field-label">¿En qué comida?</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Comida">
            {meals.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={m.id === meal.id} className={`chip min-h-[48px] ${m.id === meal.id ? 'chip-on' : 'chip-off'}`} onClick={() => setMealId(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="¿Ya lo comiste?">
          {(
            [
              [true, 'Ya lo comí'],
              [false, 'Lo planifico'],
            ] as const
          ).map(([v, l]) => (
            <button key={l} type="button" role="radio" aria-checked={eaten === v} className={`min-h-[52px] rounded-lg text-sm font-bold ${eaten === v ? 'bg-golden text-ink' : 'text-creamMuted'}`} onClick={() => setEaten(v)}>
              {l}
            </button>
          ))}
        </div>
        {result && (
          <>
            {understood(result) && <p className="text-sm font-semibold text-cream">{understood(result)}</p>}
            <PhraseResultView result={result} />
            {st && VERDICT_TEXT[st] && <p className="break-words text-base font-bold text-cream">{VERDICT_TEXT[st]}</p>}
            {projected && (
              <p data-testid="projected-balance" className={`break-words rounded-xl border px-3 py-2 text-sm text-cream ${DAY_STYLE[projected.status].box}`}>
                <span className="font-bold">Con esto, tu día queda: </span>
                {projected.status === 'exceso' ? '' : `${DAY_STYLE[projected.status].emoji} `}
                {projected.title}
              </p>
            )}
            <button type="button" disabled={busy} className={`min-h-[56px] w-full text-lg ${st === 'prohibido' ? 'btn-secondary border-avoid-ink/25' : 'btn-primary'}`} onClick={() => void add()}>
              <Plus size={20} /> {label}
            </button>
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** Lo agregado a mano en una comida: semáforo, "Ya lo comí" si estaba planificado y ✕ para sacarlo. */
export function ExtrasList({ extras }: { extras: ClinicalExtra[] }) {
  const offer = useUndo();
  if (!extras.length) return null;
  return (
    <ul className="mt-2 space-y-1" aria-label="Agregado por vos">
      {extras.map((e) => (
        <li key={e.id} data-extra-status={e.status} className="flex items-center gap-2 rounded-lg bg-backdrop/5 py-1 pl-2 text-sm text-cream">
          <span className="min-w-0 flex-1 break-words">
            {SAFETY_STYLE[e.status].emoji} {e.text}
            <span className="text-creamMuted"> · {e.planned ? 'planificado' : 'comido'}</span>
          </span>
          {e.planned && (
            <button
              type="button"
              className="min-h-[48px] shrink-0 px-2 text-sm font-bold text-accent"
              onClick={async () => {
                await setExtraEaten(e.id!, true);
                offer(`Marcaste "${e.text}" como comido.`, () => setExtraEaten(e.id!, false));
              }}
            >
              Ya lo comí
            </button>
          )}
          <button
            type="button"
            aria-label={`Quitar ${e.text}`}
            className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center text-creamMuted"
            onClick={async () => {
              const { id, ...rest } = e;
              await removeClinicalExtra(id!);
              offer(`Quitaste "${e.text}".`, () => db.clinicalExtras.add({ ...rest, id }));
            }}
          >
            <X size={20} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Barra fija: hablar o escribir (registro o pregunta)
// ---------------------------------------------------------------------------

/** Barra fija de Hoy, arriba de la navegación: "🎙️ Hablar" (70 %) y "⌨️ Escribir" (30 %). */
export function VoiceBar({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const [mode, setMode] = useState<'voz' | 'texto' | null>(null);
  // Con internet graba audio para Gemini; sin internet, el dictado del celular. Se muestra si hay cualquiera de los dos.
  const mic = canListen() || audioRecordingSupported();
  const bar = useRef<HTMLDivElement>(null);
  // El espacio libre al final de Hoy (y la altura del cartel "deshacer") sigue el alto real de la barra, que crece con
  // "Tamaño de letra".
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--voice-bar-h', `${el.offsetHeight}px`);
    apply();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.style.removeProperty('--voice-bar-h');
    };
  }, []);
  return (
    <>
      <div className="voice-bar-spacer" aria-hidden="true" />
      <div ref={bar} className="voice-bar" role="region" aria-label="Contar lo que comió o preguntar">
        <div className="mx-auto max-w-md px-4">
          <div className="voice-dock-pill flex items-center gap-1.5 p-1.5">
            <button
              type="button"
              aria-label={mic ? 'Escribir: contame qué comió o tomó' : undefined}
              className="press flex min-h-[52px] min-w-0 flex-1 items-center gap-2 rounded-full px-3 text-left text-base text-creamMuted"
              onClick={() => setMode('texto')}
            >
              <span aria-hidden>⌨️</span>
              <span className="truncate">{mic ? 'Contame qué comió o tomó…' : 'Escribir lo que comí o pregunto'}</span>
            </button>
            {mic && (
              <button
                type="button"
                aria-label="Hablar (comí o pregunto)"
                className="press flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-golden text-2xl text-ink"
                onClick={() => setMode('voz')}
              >
                <span aria-hidden>🎙️</span>
              </button>
            )}
          </div>
        </div>
      </div>
      {mode && <VoiceLogSheet plan={plan} date={date} voice={mode === 'voz'} onClose={() => setMode(null)} />}
    </>
  );
}

interface EditableLog {
  foods: (VoiceLog['foods'][number] & { key: number })[];
  liquids: (VoiceLog['liquids'][number] & { key: number })[];
  meds: (VoiceLog['meds'][number] & { key: number })[];
  notes: string[];
  mood: ParsedMood | null;
  unnamedMeds: string[];
  engine: 'ia' | 'local';
  fallbackReason?: string;
}

const toEditable = (log: VoiceLog): EditableLog => {
  let k = 0;
  return {
    foods: log.foods.map((f) => ({ ...f, key: k++ })),
    liquids: log.liquids.map((l) => ({ ...l, key: k++ })),
    meds: log.meds.map((m) => ({ ...m, key: k++ })),
    notes: log.notes,
    mood: log.mood ?? null,
    unnamedMeds: log.unnamedMeds ?? [],
    engine: log.engine ?? 'local',
    fallbackReason: log.fallbackReason,
  };
};

/** Hoja de voz/texto: escucha, entiende y muestra tarjetas para confirmar; si es una pregunta, responde sin guardar. */
export function VoiceLogSheet({ plan, date, voice, onClose }: { plan: NutritionistPlan; date: string; voice: boolean; onClose: () => void }) {
  const rec = useSpeechRecognition();
  const { items, dishes, fluidsMl } = useTodayItems(plan, date);
  const meds = useLiveQuery(() => db.medications.toArray(), []);
  const medLogs = useLiveQuery(() => db.medicationLogs.where('date').equals(date).toArray(), [date]);
  const offer = useUndo();
  const [log, setLog] = useState<EditableLog | null>(null);
  const [asLog, setAsLog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRed, setConfirmRed] = useState(false);
  const [confirmCrowded, setConfirmCrowded] = useState(false);
  // Cambiar una comida por otra sin borrarla (con el semáforo de la indicación en cada opción).
  const [swapKey, setSwapKey] = useState<number | null>(null);
  // "➕ Crear alimento rápido" con los valores de la etiqueta (en Dieta Recetada nunca se estima con IA).
  const [labelKey, setLabelKey] = useState<number | null>(null);
  // 📷 Foto de la etiqueta: lo leído sólo precarga el formulario (en Dieta Recetada nada se aprueba sin revisarlo).
  const [scanKey, setScanKey] = useState<number | null>(null);
  const [labelScan, setLabelScan] = useState<{ key: number; input: QuickFoodInput; notice?: string } | null>(null);
  const profile = useLiveQuery(() => db.profile.get(1), []);
  const myFoods = useLiveQuery(() => db.foods.toArray(), []);
  const vocabulary = useMemo(() => planVocabulary(plan), [plan]);
  const searchSwap = useMemo(
    () =>
      (q: string): SwapOption[] =>
        clinicalSwapCandidates(q, plan, myFoods ?? [], vocabulary).map((c) => ({
          key: c.name,
          label: c.name,
          emoji: SAFETY_STYLE[c.status].emoji,
          ...(c.status === 'prohibido' ? { warn: `🔴 Tu médico indicó evitarlo${c.why ? `: ${c.why.replace(/\.$/, '')}` : ''}.` } : {}),
        })),
    [plan, myFoods, vocabulary],
  );
  const meals = effectiveMeals(plan);
  const mealOpts = mealOptions(plan);
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // 🎙️ con internet: graba y Gemini escucha + entiende en un solo pedido (lo mismo que "Contame tu día").
  const [audioMode, setAudioMode] = useState(() => voice && canRecordAudio());
  const keepRef = useRef('');
  const vctxNow = () => ({ plan, meals, meds: meds ?? [], medLogs: medLogs ?? [], date, now: currentTimeHHmm(), dishes });

  const onAudio = async (a: RecordedAudio) => {
    const prev = keepRef.current.trim();
    setThinking(true);
    setNotice(null);
    const vctx = vctxNow();
    const r = await requestSemanticParse(
      { text: prev, mode: 'prescribed', savedMeals: [], medications: (meds ?? []).filter((m) => m.active).map((m) => m.name), localTime: vctx.now, ...a },
      fetch,
      25000,
    ).finally(() => setThinking(false));
    if (!r.ok) {
      if (r.reason !== 'offline' && r.reason !== 'network') pauseAudioRecording();
      setAudioMode(false);
      const why = fallbackLabel(r.detail ?? r.reason);
      setNotice(`No pude procesar el audio${why ? ` (${why})` : ''}. ${canListen() ? 'Tocá "🎙️ Seguir hablando" y dictalo de nuevo.' : 'Escribilo en la caja.'}`);
      return;
    }
    const full = [prev, (r.parse.transcript ?? '').trim()].filter(Boolean).join(' ');
    rec.setText(full);
    if (!full) {
      setNotice('No te escuché bien. Tocá "🎙️ Seguir hablando" y probá de nuevo.');
      return;
    }
    // Una pregunta se contesta con la indicación (sin guardar nada); lo demás va a las tarjetas para confirmar.
    if (!asLog && isQuestion(full)) {
      setLog(null);
      return;
    }
    setLog(toEditable(voiceLogFromSemantic(r.parse, vctx, full)));
    setConfirmRed(false);
  };
  const recorder = useAudioRecorder(onAudio);
  const listening = audioMode ? recorder.recording : rec.listening;

  const startVoice = (keep: boolean) => {
    setNotice(null);
    if (audioMode && canRecordAudio()) {
      keepRef.current = keep ? rec.text : '';
      if (!keep) rec.setText('');
      recorder.setError(null);
      void recorder.start();
    } else {
      setAudioMode(false);
      rec.start(keep);
    }
  };

  useEffect(() => {
    if (voice) startVoice(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const text = rec.text;
  // Lo urgente va antes que cualquier semáforo: "me duele el pecho" → 107; "¿tomo dos juntas?" → no; "estoy mareada" → consejo.
  const health = useMemo(
    () => (!listening && !thinking && text.trim() ? urgentHealthReply(text, { mode: 'prescribed', plan, fluidsMl, hasMeds: !!meds?.some((m) => m.active) }) : null),
    [listening, thinking, text, plan, fluidsMl, meds],
  );
  const question = !asLog && !health && !!text.trim() && isQuestion(text);
  const answer = useMemo(() => (question && !listening && !thinking ? answerQuestion(text, plan, items, { fluidsMl }) : null), [question, listening, thinking, text, plan, items, fluidsMl]);

  const understand = async (src = text, forceLog = false) => {
    if (!src.trim() || thinking) return;
    if (!forceLog && isQuestion(src)) {
      setLog(null);
      return;
    }
    // "Me duele el pecho" / "estoy mareada" sin nada para registrar: sólo el aviso.
    if (!forceLog && urgentHealthReply(src, { mode: 'prescribed', plan, fluidsMl, hasMeds: false })) {
      const local = parseDailyVoiceOrTextLog(src, vctxNow());
      if (!local.foods.length && !local.liquids.length && !local.meds.length) {
        setLog(null);
        return;
      }
    }
    const vctx = vctxNow();
    // Nivel 1: comprensión semántica (Gemini). Nivel 2 (offline) SÓLO sin conexión, con error de red/HTTP o si el
    // servidor responde { fallback: true }. Lo que entendió la IA nunca se reemplaza por el motor local.
    setThinking(true);
    const r = await requestSemanticParse({ text: src, mode: 'prescribed', savedMeals: [], medications: (meds ?? []).filter((m) => m.active).map((m) => m.name), localTime: vctx.now });
    setThinking(false);
    const parsed: VoiceLog = r.ok ? voiceLogFromSemantic(r.parse, vctx, src) : { ...parseDailyVoiceOrTextLog(src, vctx), engine: 'local', fallbackReason: r.detail ?? r.reason };
    setLog(toEditable(parsed));
    setConfirmRed(false);
  };

  // Al terminar de hablar, se entiende solo.
  useEffect(() => {
    if (voice && !rec.listening && rec.finalText.trim() && !log) understand(rec.finalText);
  }, [rec.listening]); // eslint-disable-line react-hooks/exhaustive-deps

  const foodVerdicts = useMemo(() => {
    const acc: BalanceItem[] = [...items];
    return (log?.foods ?? []).map((f) => {
      const r = checkPhraseForDay(f.text, plan, acc);
      if (r) acc.push(...dayItems(plan, [], [{ date, mealId: f.mealId, mealLabel: f.mealLabel, text: f.text, status: r.status, createdAt: 0 }]));
      return r;
    });
  }, [log, items, plan, date]);
  // Cada líquido contra el tope del día, sumando lo ya anotado (agua + líquidos de los platos) y los anteriores de la lista.
  const liquidVerdicts = useMemo(() => liquidCapVerdicts(log?.liquids ?? [], fluidsMl, plan), [log, fluidsMl, plan]);
  const hasRed = foodVerdicts.some((r) => r?.status === 'prohibido') || liquidVerdicts.some((v) => v.status === 'prohibido');
  // Comidas con más de 4 cosas (un plato real tiene 1 a 4): se confirma antes de guardar. Se recalcula al quitar ítems.
  const crowdedMeals = useMemo(() => {
    const byMeal = new Map<string, number>();
    for (const f of log?.foods ?? []) byMeal.set(f.mealLabel, (byMeal.get(f.mealLabel) ?? 0) + 1);
    return [...byMeal].filter(([, n]) => n > LIMITS.clinicalMealItemsConfirm).map(([m]) => m);
  }, [log]);
  const empty = !log || (!log.foods.length && !log.liquids.length && !log.meds.length && !log.mood && !log.unnamedMeds.length);

  const saveAll = async () => {
    if (!log || busy || empty) return;
    if (hasRed && !confirmRed) {
      setConfirmRed(true);
      return;
    }
    if (crowdedMeals.length && !confirmCrowded) {
      setConfirmCrowded(true);
      return;
    }
    setBusy(true);
    try {
      const extraIds: number[] = [];
      const waterIds: number[] = [];
      const medPrev: { id: number; time: string; status: 'tomado' | 'omitido' | null; takenAt?: string }[] = [];
      const time = currentTimeHHmm();
      for (const [k, f] of log.foods.entries()) extraIds.push(await addClinicalExtra({ date, mealId: f.mealId, mealLabel: f.mealLabel, text: f.text, status: foodVerdicts[k]?.status ?? 'no-figura' }));
      for (const l of log.liquids) waterIds.push(await db.waterLogs.add({ date, time, ml: l.ml, kind: l.kind }));
      for (const m of log.meds) {
        const prev = (medLogs ?? []).find((x) => x.medicationId === m.medicationId && x.time === m.time);
        medPrev.push({ id: m.medicationId, time: m.time, status: prev?.status ?? null, ...(prev?.takenAt ? { takenAt: prev.takenAt } : {}) });
        await setMedicationStatus(m.medicationId, date, m.time, 'tomado', time);
      }
      // Ánimo y síntomas: se suman al bienestar de hoy (sin borrar lo que había).
      let wellbeing: { id: number; prev: WellbeingLog | null } | null = null;
      // Un remedio que no se identificó no se inventa: queda "Medicación tomada" con la hora, en el bienestar de hoy.
      const medNote = log.unnamedMeds.length ? `💊 Medicación tomada (${currentTimeHHmm()}): «${log.unnamedMeds.join(' · ')}»` : null;
      if (log.mood || medNote) {
        const mood = log.mood;
        const cur = (await db.wellbeingLogs.where('date').equals(date).last()) ?? null;
        const note = [cur?.note, mood?.note, medNote].filter(Boolean).join(' · ');
        const row: WellbeingLog = { date, feeling: mood?.feeling ?? cur?.feeling ?? 'bien', ...(note ? { note } : {}), moods: [...new Set([...(cur?.moods ?? []), ...(mood?.tags ?? [])])], createdAt: cur?.createdAt ?? Date.now() };
        if (cur?.id != null) {
          await db.wellbeingLogs.put({ ...row, id: cur.id });
          wellbeing = { id: cur.id, prev: cur };
        } else wellbeing = { id: (await db.wellbeingLogs.add(row)) as number, prev: null };
      }
      const n = log.foods.length + log.liquids.length + log.meds.length + log.unnamedMeds.length + (log.mood ? 1 : 0);
      offer(`Guardaste ${n} ${n === 1 ? 'cosa' : 'cosas'} en tu día.`, async () => {
        await db.clinicalExtras.bulkDelete(extraIds);
        await db.waterLogs.bulkDelete(waterIds);
        for (const m of medPrev) await setMedicationStatus(m.id, date, m.time, m.status, m.takenAt);
        if (wellbeing) {
          if (wellbeing.prev) await db.wellbeingLogs.put(wellbeing.prev);
          else await db.wellbeingLogs.delete(wellbeing.id);
        }
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const registerQuestion = () => {
    const src = questionFood(text);
    setAsLog(true);
    rec.setText(src);
    understand(src, true);
  };

  return (
    <BottomSheet open title={voice ? 'Contame qué comiste o preguntá' : 'Escribí qué comiste o preguntá'} onClose={onClose}>
      <div className="space-y-3 p-4">
        {voice && (
          <div className="space-y-2">
            {recorder.recording ? (
              <div className="flex items-center gap-2" role="status" aria-live="polite">
                <p className="min-w-0 flex-1 text-lg font-bold text-avoid-ink tabular-nums">🔴 Grabando… {mmss(recorder.elapsed)} · hablá tranquila</p>
                <button type="button" onClick={recorder.cancel} aria-label="Cancelar grabación" className="flex h-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-full border border-line text-xl font-bold text-creamMuted">
                  ✕
                </button>
              </div>
            ) : thinking && audioMode ? (
              <p role="status" className="text-lg font-bold text-accent">
                ✨ Entendiendo lo que dijiste…
              </p>
            ) : rec.listening ? (
              <p role="status" className="text-lg font-bold text-avoid-ink">
                🔴 Escuchando... hablá tranquila
              </p>
            ) : (
              <p className="text-sm text-creamMuted">Podés decir: "Hoy desayunó té con galletitas, merendó una manzana y tomó el Losartán" o "¿Puede comer dos duraznos?".</p>
            )}
            {(rec.error || recorder.error || notice) && (
              <p role="alert" className="text-sm font-semibold text-caution-ink">
                {rec.error ?? recorder.error ?? notice}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={!listening} className="btn-primary min-h-[56px] px-2 text-base leading-tight" onClick={recorder.recording ? recorder.stop : rec.stop}>
                ⏹️ Listo, ya terminé
              </button>
              <button
                type="button"
                disabled={listening || thinking}
                className="btn-secondary min-h-[56px] px-2 text-base leading-tight"
                onClick={() => {
                  setLog(null);
                  startVoice(true);
                }}
              >
                🎙️ Seguir hablando
              </button>
            </div>
          </div>
        )}
        <label className="block">
          <span className="field-label">{voice ? 'Lo que entendí (lo podés corregir)' : 'Escribilo como lo dirías'}</span>
          <textarea
            className="field min-h-[96px] py-2 text-xl leading-snug"
            autoFocus={!voice}
            value={text}
            placeholder='Ej: "almorcé pollo con arroz y tomé 2 vasos de agua"'
            onChange={(e) => {
              rec.setText(e.target.value);
              setLog(null);
              setAsLog(false);
            }}
          />
        </label>
        {!listening && text.trim() && !question && !log && (
          <button type="button" className="btn-primary min-h-[56px] w-full text-lg" disabled={thinking} aria-busy={thinking} onClick={() => understand(text, asLog)}>
            {thinking ? 'Entendiendo…' : 'Entender lo que dije'}
          </button>
        )}

        {health && (
          <div role="alert" data-testid="health-reply" className={`space-y-2 rounded-2xl px-3 py-3 text-base font-semibold text-cream ${health.light === 'rojo' ? 'border-avoid-ink/25 bg-avoid' : 'border-caution-ink/25 bg-caution'}`}>
            <p className="break-words">{health.text}</p>
            {canSpeak() && (
              <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={() => speak(health.text.replace(/^[🚨🔴🟡]\s*/u, ''))}>
                🔊 Escuchar
              </button>
            )}
          </div>
        )}
        {answer && (
          <div className="space-y-2" data-testid="voice-answer">
            <PhraseResultView result={answer.result} />
            {answer.answers.map((a) => (
              <div key={a.label} className="rounded-xl bg-surface px-3 py-2 text-base text-cream">
                <p className="font-bold">
                  {SAFETY_STYLE[a.status].emoji} {a.label}
                </p>
                <p>
                  <span className="font-semibold">Cantidad que indica el médico: </span>
                  {a.portion}
                </p>
                {a.today && (
                  <p>
                    <span className="font-semibold">Hoy: </span>
                    {a.today}
                  </p>
                )}
              </div>
            ))}
            {canSpeak() && (
              <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={() => speak(answer.speech)}>
                🔊 Escuchar respuesta
              </button>
            )}
            <p className="text-sm text-creamMuted">Es una pregunta: no se guardó nada.</p>
            <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={registerQuestion}>
              Ya lo comió, registrarlo ahora
            </button>
          </div>
        )}

        {log && (
          <div className="space-y-3" data-testid="voice-cards">
            <div className="flex justify-end">
              <EnginePill engine={log.engine} reason={log.fallbackReason} />
            </div>
            {log.foods.length > 0 && (
              <section aria-label="Comidas" className="space-y-2">
                <h3 className="text-lg font-bold text-cream">🍽️ Comidas</h3>
                {log.foods.map((f, k) => {
                  const r = foodVerdicts[k];
                  const s = r?.status ?? 'no-figura';
                  const warn = r?.parts.flatMap((p) => p.extra.filter((x) => x.startsWith('⚠️'))) ?? [];
                  return (
                    <div key={f.key} data-food-status={s} className={`rounded-2xl px-3 py-2 ${SAFETY_STYLE[s].box}`}>
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          className="flex min-h-[48px] min-w-0 flex-1 items-start gap-1.5 break-words text-left text-base font-bold text-cream"
                          aria-label={`Cambiar ${f.text}`}
                          aria-expanded={swapKey === f.key}
                          onClick={() => setSwapKey(swapKey === f.key ? null : f.key)}
                        >
                          <span className="min-w-0 break-words">
                            {SAFETY_STYLE[s].emoji} {f.text.charAt(0).toUpperCase() + f.text.slice(1)}
                          </span>
                          <Pencil size={16} className="mt-1 shrink-0 text-creamMuted" aria-hidden />
                        </button>
                        <button type="button" aria-label={`Quitar ${f.text}`} className="flex min-h-[48px] min-w-[48px] items-center justify-center text-cream" onClick={() => setLog({ ...log, foods: log.foods.filter((x) => x.key !== f.key) })}>
                          <X size={22} />
                        </button>
                      </div>
                      {swapKey === f.key && (
                        <FoodSwapPicker
                          current={foodNameOf(f.text)}
                          search={searchSwap}
                          onClose={() => setSwapKey(null)}
                          onPick={(o) => {
                            setSwapKey(null);
                            setConfirmRed(false);
                            setLog({ ...log, foods: log.foods.map((x) => (x.key === f.key ? { ...x, text: swapFoodText(x.text, o.label), label: undefined } : x)) });
                          }}
                        />
                      )}
                      {understood(r) && <p className="text-sm text-cream">{understood(r)}</p>}
                      {warn.map((w) => (
                        <p key={w} className="break-words text-sm font-semibold text-cream">
                          {w}
                        </p>
                      ))}
                      {s === 'no-figura' && <p className="text-sm font-semibold text-cream">{VERDICT_TEXT['no-figura']}</p>}
                      {f.label && <p className="text-sm text-cream" data-testid="label-values">{f.label}</p>}
                      {s === 'no-figura' && labelKey !== f.key && (
                        <div className="mt-1 space-y-1.5" data-testid="unlisted-actions">
                          <p className="text-sm text-cream">En Dieta Recetada no se estima con IA: elegí lo más parecido de tu indicación o cargá los valores de la etiqueta.</p>
                          <div className="flex gap-2">
                            <button type="button" className="btn-secondary min-h-[48px] flex-1 text-base" onClick={() => setSwapKey(f.key)}>
                              ✏️ Elegir de la indicación
                            </button>
                            <button
                              type="button"
                              className="btn-secondary min-h-[48px] flex-1 text-base"
                              onClick={() => {
                                setLabelScan(null);
                                setLabelKey(f.key);
                              }}
                            >
                              ➕ Crear alimento rápido
                            </button>
                          </div>
                          <button type="button" className="btn-secondary min-h-[48px] w-full text-base" onClick={() => setScanKey(f.key)}>
                            📷 Sacar foto al plato / etiqueta
                          </button>
                        </div>
                      )}
                      {labelKey === f.key && labelScan?.key === f.key && (
                        <p className="text-sm font-semibold text-cream" data-testid="scan-review">
                          Revisá cada valor con la etiqueta antes de usarlo{labelScan.notice ? `. ${labelScan.notice}` : '.'}
                        </p>
                      )}
                      {labelKey === f.key && (
                        <QuickFoodForm
                          initial={
                            labelScan?.key === f.key
                              ? labelScan.input
                              : { name: (() => { const n = foodNameOf(f.text) || f.text; return n.charAt(0).toUpperCase() + n.slice(1); })(), amount: 100, unitType: 'g', kcal: NaN }
                          }
                          keepDefault={false}
                          badge={labelScan?.key === f.key ? '📋 Leído de la foto de la etiqueta' : '📋 Valores de la etiqueta'}
                          onCancel={() => {
                            setLabelKey(null);
                            setLabelScan(null);
                          }}
                          onSubmit={async (edited, keep) => {
                            const scan = labelScan?.key === f.key ? labelScan.input : null;
                            const input = keepScanMinerals(scan, edited);
                            if (keep) await ensureFoodId(quickFoodItem(input, scan ? 'foto' : 'manual'));
                            const q = clinicalQuickFood(input);
                            setLabelKey(null);
                            setLabelScan(null);
                            setConfirmRed(false);
                            setLog((cur) => (cur ? { ...cur, foods: cur.foods.map((x) => (x.key === f.key ? { ...x, text: q.text, label: q.label } : x)) } : cur));
                          }}
                        />
                      )}
                      <label className="mt-1 block">
                        <span className="sr-only">Comida de {f.text}</span>
                        <select
                          className="field min-h-[52px] text-base"
                          value={f.mealId}
                          onChange={(e) => {
                            const m = mealOpts.find((x) => x.id === e.target.value)!;
                            setLog({ ...log, foods: log.foods.map((x) => (x.key === f.key ? { ...x, mealId: m.id, mealLabel: m.label } : x)) });
                          }}
                        >
                          {mealOpts.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  );
                })}
              </section>
            )}
            {log.liquids.length > 0 && (
              <section aria-label="Líquidos" className="space-y-2">
                <h3 className="text-lg font-bold text-cream">💧 Líquidos</h3>
                {log.liquids.map((l, i) => {
                  const v = liquidVerdicts[i] ?? { status: l.status, warning: '' };
                  return (
                  <div key={l.key} data-liquid-status={v.status} className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${SAFETY_STYLE[v.status].box}`}>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-base font-bold text-cream">
                        {SAFETY_STYLE[v.status].emoji} {l.text} · {l.ml.toLocaleString('es-AR')} ml
                      </p>
                      {v.warning && <p className="mt-1 break-words text-base text-cream" data-testid="liquid-warning">{v.warning}</p>}
                    </div>
                    <button type="button" aria-label={`Quitar ${l.text}`} className="flex min-h-[48px] min-w-[48px] items-center justify-center text-cream" onClick={() => setLog({ ...log, liquids: log.liquids.filter((x) => x.key !== l.key) })}>
                      <X size={22} />
                    </button>
                  </div>
                  );
                })}
              </section>
            )}
            {log.meds.length > 0 && (
              <section aria-label="Medicamentos" className="space-y-2">
                <h3 className="text-lg font-bold text-cream">💊 Medicamentos</h3>
                {log.meds.map((m) => (
                  <div key={m.key} className="flex items-center gap-2 rounded-xl bg-safe px-3 py-2">
                    <p className="min-w-0 flex-1 break-words text-base font-bold text-cream">
                      ✅ {m.name} · toma de las {m.time}
                    </p>
                    <button type="button" aria-label={`Quitar ${m.name}`} className="flex min-h-[48px] min-w-[48px] items-center justify-center text-cream" onClick={() => setLog({ ...log, meds: log.meds.filter((x) => x.key !== m.key) })}>
                      <X size={22} />
                    </button>
                  </div>
                ))}
              </section>
            )}
            {log.unnamedMeds.length > 0 && (
              <section aria-label="¿Qué remedio tomó?" className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="flex-1 text-lg font-bold text-cream">💊 Medicación tomada</h3>
                  <button type="button" aria-label="Quitar medicación tomada" className="flex min-h-[48px] min-w-[48px] items-center justify-center text-cream" onClick={() => setLog({ ...log, unnamedMeds: [] })}>
                    <X size={22} />
                  </button>
                </div>
                <p className="text-sm text-cream">
                  Dijo: «{log.unnamedMeds.join(' · ')}».{' '}
                  {(meds ?? []).some((m) => m.active && m.id != null) ? '¿Cuál fue? Si no lo sabés, se guarda como "Medicación tomada".' : 'Se guarda como "Medicación tomada" con la hora.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(meds ?? [])
                    .filter((m) => m.active && m.id != null && !log.meds.some((x) => x.medicationId === m.id))
                    .map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="chip chip-off min-h-[52px] max-w-full whitespace-normal break-words text-left"
                        onClick={() => {
                          const vm = voiceMedFor(m, { plan, meals, meds: meds ?? [], medLogs: medLogs ?? [], date, now: currentTimeHHmm(), dishes }, log.unnamedMeds[0]);
                          setLog({ ...log, meds: [...log.meds, { ...vm, key: Date.now() }], unnamedMeds: log.unnamedMeds.slice(1) });
                        }}
                      >
                        {m.name}
                      </button>
                    ))}
                </div>
              </section>
            )}
            {log.mood && (
              <section aria-label="Estado de ánimo / Síntomas" className="space-y-2">
                <h3 className="text-lg font-bold text-cream">🧠 Estado de ánimo / Síntomas</h3>
                <div className="flex items-center gap-2 rounded-2xl bg-surface px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p data-testid="mood-summary" className="break-words text-base font-bold text-cream">{moodSummary(log.mood)}</p>
                    {log.mood.energy && <p className="text-sm text-cream">Energía: {log.mood.energy}</p>}
                    {log.mood.symptoms && <p className="text-sm text-cream">Síntomas: {log.mood.symptoms}</p>}
                  </div>
                  <button type="button" aria-label="Quitar estado de ánimo" className="flex min-h-[48px] min-w-[48px] items-center justify-center text-cream" onClick={() => setLog({ ...log, mood: null })}>
                    <X size={22} />
                  </button>
                </div>
              </section>
            )}
            {log.notes.map((n) => (
              <p key={n} className="text-sm font-semibold text-caution-ink">
                {n}
              </p>
            ))}
            {empty ? (
              <p className="text-base text-cream">No entendí ninguna comida, bebida ni remedio. Probá decirlo de otra forma, por ejemplo: "almorcé pollo con arroz".</p>
            ) : (
              <>
                {confirmRed && <p className="text-base font-bold text-avoid-ink">🔴 Hay algo que tu médico indicó evitar. ¿Lo registramos igual?</p>}
                {confirmCrowded && crowdedMeals.length > 0 && (
                  <p role="alert" className="text-base font-bold text-caution-ink">
                    ⚠️ {crowdedMeals.join(', ')} tiene{crowdedMeals.length > 1 ? 'n' : ''} más de 4 cosas. ¿Lo registramos igual?
                  </p>
                )}
                <button type="button" disabled={busy} className="btn-primary min-h-[56px] w-full text-lg" onClick={() => void saveAll()}>
                  {confirmRed || confirmCrowded ? 'Sí, registrar igual' : '✅ Guardar todo en mi día'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <ScanForUnknown
        open={scanKey !== null}
        apiKey={resolveGeminiApiKey(profile)}
        onClose={() => setScanKey(null)}
        onExtracted={(draft, notice) => {
          const key = scanKey;
          setScanKey(null);
          const f = log?.foods.find((x) => x.key === key);
          if (key === null || !f) return;
          const n = foodNameOf(f.text) || f.text;
          const { input } = scanToInput(draft, f.text, n.charAt(0).toUpperCase() + n.slice(1));
          setLabelScan({ key, input, notice });
          setLabelKey(key);
        }}
      />
    </BottomSheet>
  );
}
