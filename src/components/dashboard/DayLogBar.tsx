import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, Loader2, Mic, MicOff, Pencil, Send, X } from 'lucide-react';
import { FoodSwapPicker, type SwapOption } from '../layout/FoodSwapPicker';
import { foodNameOf, swapCandidates, swapInParse } from '../../utils/reviewSwap';
import { QuickFoodForm } from '../layout/QuickFoodForm';
import { estimateToInput, itemToInput, keepScanMinerals, replaceItem, resolveUnknown, scanToInput, type QuickFoodInput } from '../../utils/quickFood';
import { ScanForUnknown } from '../foods/ScanForUnknown';
import { aiEstimateAllowed, estimatePhrase, requestFoodEstimate } from '../../services/parseLogClient';
import { useOnline } from '../../hooks/useOnline';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { defaultTimeForStage, shiftDateKey } from '../../utils/helpers';
import { urgentHealthReply } from '../../services/localAssistantEngine';
import { saveDayLog, undoDayLog, type DayLogUndo } from '../../services/dayLogService';
import { applyEditCommand, parseEditCommand } from '../../services/dayLogEdit';
import { isEmptyParse, type DayLogParse } from '../../utils/fullDayParser';
import { understandDayLog, understandDayLogAudio } from '../../services/parseLogClient';
import { searchFoods } from '../../utils/foodSearch';
import { catalogToFood, searchCatalog } from '../../utils/catalogFoods';
import { unknownCandidates } from '../../utils/unknownCandidates';
import { itemFor } from '../../utils/mealResolver';
import { ENERGY_LABEL, moodSummary, setPartGrams } from '../../utils/llmGrounding';
import { EnginePill } from '../layout/EnginePill';
import { parseChunk, resolveGrams } from '../../utils/naturalLanguageParser';
import { macrosFor } from '../../utils/naturalLanguageParser';
import { useSpeechInput } from '../../hooks/useSpeech';
import { canRecordAudio, mmss, pauseAudioRecording, useAudioRecorder, type RecordedAudio } from '../../hooks/useAudioRecorder';
import { fallbackLabel } from '../layout/EnginePill';
import { MEAL_STAGES, type FoodDraft, type FoodItem, type MealStage, type SavedRecipe } from '../../types/nutrition';
import type { ResolvedItem } from '../../utils/mealResolver';

interface DayLogBarProps {
  date: string;
  clinical: boolean;
  foods: FoodItem[];
  recipes: SavedRecipe[];
  weightKg: number;
  /** API Key de Gemini del Perfil (para leer la foto de la etiqueta desde "⚠️ No reconocido"). */
  apiKey?: string;
  /** Modo Estándar: lo que queda del día (lo muestra el héroe de Hoy; se conserva por compatibilidad). */
  remaining?: { calories: number; protein: number } | null;
  onToast: (m: string) => void;
  /** El Asistente se abre desde la cabecera; se conserva por compatibilidad. */
  onOpenAssistant?: () => void;
  /** Modo Normal: 📷 foto del plato (la IA reconoce cada alimento). */
  onPlatePhoto?: (file: File) => void;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => String(r1(n)).replace('.', ',');

/**
 * Barra de "Contame tu día" en Hoy (ambos modos): texto o 🎙️ en un solo mensaje → tarjeta de confirmación
 * por secciones → "✅ Guardar todo en mi día" con "↩️ Deshacer" durante 8 segundos.
 */
/** Un pedazo no reconocido se muestra corto (alguien pegó 1000 letras sin espacios). */
const shortUnknown = (u: string) => (u.length > 40 ? `${u.slice(0, 40)}…` : u);


export function DayLogBar({ date, clinical, foods, recipes, weightKg, apiKey, onToast, onPlatePhoto }: DayLogBarProps) {
  const plateInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<DayLogParse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<DayLogUndo | null>(null);
  // "sacá la banana de la merienda" / "cambiá el arroz por 150 g": cambio ya hecho, con su deshacer.
  const [editUndo, setEditUndo] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  // Signos de alarma ("me duele el pecho", "me falta el aire"): el aviso del 107 / 911 aparece apenas se escriben o dicen.
  const alarm = useMemo(() => {
    const r = text.trim() ? urgentHealthReply(text, { mode: clinical ? 'prescribed' : 'standard', fluidsMl: 0, hasMeds: false }) : null;
    return r?.intent === 'alarm' ? r.text : null;
  }, [text, clinical]);
  const onSpeech = useCallback((t: string) => setText(t), []);
  const speech = useSpeechInput(onSpeech, text);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);
  useEffect(() => {
    if (!editUndo) return;
    const t = setTimeout(() => setEditUndo(null), 8000);
    return () => clearTimeout(t);
  }, [editUndo]);

  const meds = useLiveQuery(() => db.medications.toArray(), []);
  // Suplementos cargados: "un scoop de la proteína que cargué" es ESA proteína, y al guardar se marca la toma del día.
  const supplements = useLiveQuery(() => db.supplements.toArray(), []);
  // Lo registrado en los últimos 14 días: se le manda a la IA para que reconozca lo que la persona come de verdad.
  const recentFoodNames = useLiveQuery(
    async () => [...new Set((await db.entries.where('date').between(shiftDateKey(date, -13), date, true, true).toArray()).map((e) => e.foodName))].slice(0, 120),
    [date],
  );
  const [busy, setBusy] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);

  const onAudio = async (a: RecordedAudio) => {
    setAudioBusy(true);
    setNotice(null);
    const r = await understandDayLogAudio(a, text, { foods, recipes, medications: meds ?? [], recentFoodNames: recentFoodNames ?? [], supplements: supplements ?? [] }, clinical ? 'prescribed' : 'standard').finally(() => setAudioBusy(false));
    if (r.ok) {
      setText(r.transcript);
      if (isEmptyParse(r.parse)) {
        setNotice(r.transcript ? 'No encontré comidas, líquidos ni actividad en lo que dijiste. Revisá el texto y tocá enviar.' : 'No te entendí. Tocá 🎙️ y probá de nuevo.');
        return;
      }
      setPreview(r.parse);
      return;
    }
    // Sin IA: el próximo toque usa el dictado del celular (el texto después sigue por el motor offline).
    if (r.reason !== 'offline' && r.reason !== 'network') pauseAudioRecording();
    const why = fallbackLabel(r.detail ?? r.reason);
    setNotice(
      `No pude procesar el audio${why ? ` (${why})` : ''}. ${speech.supported ? 'Tocá 🎙️ de nuevo y dictalo: ahora uso el dictado del celular.' : 'Escribilo en la caja y tocá enviar.'}`,
    );
  };
  const recorder = useAudioRecorder(onAudio);

  const micTap = () => {
    if (recorder.recording) return recorder.stop();
    if (speech.listening) return speech.stop();
    if (audioBusy || busy) return;
    setNotice(null);
    recorder.setError(null);
    if (canRecordAudio()) void recorder.start();
    else speech.start();
  };

  const analyze = async () => {
    if (recorder.recording) return recorder.stop();
    if (speech.listening) speech.stop();
    const t = text.trim();
    if (!t || busy) return;
    // Comandos sobre lo ya anotado hoy (sin internet): sacar, cambiar gramos o alimento, agregar a una comida.
    const cmd = parseEditCommand(t);
    if (cmd) {
      setBusy(true);
      const r = await applyEditCommand(cmd, date, { foods, recipes }).finally(() => setBusy(false));
      if (!r.ok) {
        setNotice(r.message);
        return;
      }
      if ('preview' in r) {
        setNotice(null);
        setPreview(r.preview);
        return;
      }
      setNotice(null);
      setText('');
      setUndo(null);
      setEditUndo({ label: r.message, run: r.undo });
      onToast(r.message);
      return;
    }
    setBusy(true);
    // Nivel 1 (IA del servidor, si hay clave e internet) → Nivel 2 (parser offline) sin mostrar errores.
    const p = await understandDayLog(t, { foods, recipes, medications: meds ?? [], recentFoodNames: recentFoodNames ?? [], supplements: supplements ?? [] }, clinical ? 'prescribed' : 'standard').finally(() => setBusy(false));
    if (isEmptyParse(p)) {
      setNotice(p.unknown.length ? `No reconocí: ${p.unknown.map(shortUnknown).join(', ')}. Probá con otras palabras o cargalo desde la comida.` : 'No encontré comidas, líquidos ni actividad en el texto.');
      return;
    }
    setNotice(null);
    setPreview(p);
  };

  return (
    <>
    <div className="voice-dock-spacer" aria-hidden="true" />
    <section className="voice-dock" aria-label="Contame tu día">
      <div className="mx-auto max-w-md space-y-2 px-4">
      {recorder.recording && (
        <div className="voice-dock-note flex items-center gap-2" role="status" aria-live="polite">
          <p className="min-w-0 flex-1 text-sm font-semibold text-accent tabular-nums">
            <span className="mr-1 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-avoid-ink align-middle" aria-hidden /> Grabando… {mmss(recorder.elapsed)} · tocá para enviar
          </p>
          <button type="button" onClick={recorder.cancel} aria-label="Cancelar grabación" className="press flex h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-charcoal text-lg font-bold text-creamMuted">
            ✕
          </button>
        </div>
      )}
      {audioBusy && (
        <p className="voice-dock-note text-sm font-semibold text-accent" role="status">
          ✨ Entendiendo lo que dijiste…
        </p>
      )}
      {busy && (
        <p className="voice-dock-note text-sm font-semibold text-accent" role="status" data-testid="ai-thinking">
          ✨ La IA está leyendo lo que escribiste… puede tardar unos segundos.
        </p>
      )}
      {speech.listening && <p className="voice-dock-note text-sm font-semibold text-accent" role="status">🎙️ Te escucho… contame todo de corrido.</p>}
      {alarm && (
        <p role="alert" data-testid="alarm-reply" className="max-h-[40vh] overflow-y-auto rounded-2xl bg-avoid px-3 py-2 text-base font-bold text-cream shadow-[0_8px_24px_rgb(var(--c-backdrop)/0.12)]">
          {alarm}
        </p>
      )}
      {(speech.error || recorder.error || notice) && <p className="voice-dock-note text-sm text-caution-ink">{speech.error ?? recorder.error ?? notice}</p>}
      <div className="voice-dock-pill flex items-end gap-1.5 p-1.5 pl-4">
        <label className="min-w-0 flex-1 self-center">
          <span className="sr-only">Contá lo que comiste, tomaste, dormiste o entrenaste</span>
          <textarea
            className="voice-dock-input block max-h-[7.5rem] min-h-[44px] w-full resize-none bg-transparent py-2.5 text-base leading-snug text-cream outline-none placeholder:text-creamMuted"
            rows={1}
            placeholder={clinical ? 'Contame qué comió o tomó…' : 'Contame tu día…'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={analyze}
          disabled={(!text.trim() && !recorder.recording) || busy || audioBusy}
          aria-label="Analizar"
          aria-busy={busy || audioBusy}
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-charcoal text-accent disabled:opacity-40"
        >
          {busy || audioBusy ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
        </button>
        {onPlatePhoto && !clinical && (
          <>
            <button
              type="button"
              onClick={() => plateInput.current?.click()}
              aria-label="Foto del plato"
              data-testid="dock-plate-photo"
              className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-charcoal text-accent"
            >
              <Camera size={20} />
            </button>
            {/* Sin "capture": el celular ofrece sacar la foto o elegirla de la galería. */}
            <input
              ref={plateInput}
              type="file"
              accept="image/*"
              className="hidden"
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onPlatePhoto(f);
              }}
            />
          </>
        )}
        <button
          type="button"
          onClick={micTap}
          disabled={audioBusy}
          aria-label={recorder.recording ? 'Enviar audio' : speech.listening ? 'Dejar de escuchar' : 'Hablar'}
          aria-pressed={recorder.recording || speech.listening}
          className={`press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-golden text-ink ${recorder.recording || speech.listening ? 'animate-pulse' : ''}`}
        >
          {recorder.recording ? <Send size={20} /> : speech.listening ? <MicOff size={20} /> : <Mic size={20} />}
        </button>
      </div>
      </div>
    </section>
      <DayLogPreviewSheet
        parse={preview}
        foods={foods}
        allowAiEstimate={aiEstimateAllowed(clinical ? 'prescribed' : 'standard')}
        apiKey={apiKey}
        medications={meds ?? []}
        onClose={() => setPreview(null)}
        onSave={async (p) => {
          const u = await saveDayLog(p, { date, clinical, weightKg });
          setPreview(null);
          setText('');
          setUndo(u);
          onToast(u.recipeIds?.length ? '✅ Guardado en tu día y en Mis Combinadas' : '✅ Guardado en tu día');
        }}
      />
      {editUndo && !undo && (
        <div className="fixed inset-x-0 bottom-[calc(9.5rem+env(safe-area-inset-bottom))] z-[45] flex justify-center px-4" role="status" aria-live="polite">
          <div className="flex max-w-full items-center gap-3 rounded-full bg-surface py-1.5 pl-4 pr-1.5 text-sm text-cream shadow-lg shadow-backdrop/15">
            <span className="min-w-0 truncate">{editUndo.label}</span>
            <button
              type="button"
              className="min-h-[44px] shrink-0 rounded-full bg-golden px-4 text-sm font-bold text-ink"
              onClick={async () => {
                const u = editUndo;
                setEditUndo(null);
                await u.run();
                onToast('↩️ Listo, lo deshice');
              }}
            >
              ↩️ Deshacer
            </button>
          </div>
        </div>
      )}
      {undo && (
        <div className="fixed inset-x-0 bottom-[calc(9.5rem+env(safe-area-inset-bottom))] z-[45] flex justify-center px-4" role="status" aria-live="polite">
          <div className="flex items-center gap-3 rounded-full bg-surface py-1.5 pl-4 pr-1.5 text-sm text-cream shadow-lg shadow-backdrop/15">
            <span>Guardado en tu día</span>
            <button
              type="button"
              className="min-h-[44px] rounded-full bg-golden px-4 text-sm font-bold text-ink"
              onClick={async () => {
                const u = undo;
                setUndo(null);
                await undoDayLog(u);
                onToast('↩️ Listo, lo deshice');
              }}
            >
              ↩️ Deshacer
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tarjeta de confirmación
// ---------------------------------------------------------------------------

/** Recalcula un ítem al cambiar sus gramos (alimento simple o combo/plato escalado). */
function regram(it: ResolvedItem, grams: number): ResolvedItem {
  const g = Math.max(0, Math.round(grams));
  if (it.food) {
    const k = g / it.food.baseAmount;
    return {
      ...it,
      grams: g,
      ...macrosFor(it.food, g),
      ...(it.food.sodiumMg != null ? { sodiumMg: Math.round(it.food.sodiumMg * k) } : {}),
      ...(it.food.potassiumMg != null ? { potassiumMg: Math.round(it.food.potassiumMg * k) } : {}),
      portionLabel: `${g} ${it.food.unitType}`,
    };
  }
  if (it.parts) return setPartGrams(it, null, g);
  if (it.ingredients && it.grams > 0) {
    const f = g / it.grams;
    const ings = it.ingredients.map((x) => ({ ...x, totalGramsOrMl: Math.round(x.totalGramsOrMl * f), calories: Math.round(x.calories * f), protein: r1(x.protein * f), carbs: r1(x.carbs * f), fat: r1(x.fat * f) }));
    return { ...it, grams: g, ingredients: ings, calories: Math.round(it.calories * f), protein: r1(it.protein * f), carbs: r1(it.carbs * f), fat: r1(it.fat * f) };
  }
  return it;
}

function NumField({ value, onChange, unit, label, step = 1 }: { value: number; onChange: (n: number) => void; unit: string; label: string; step?: number }) {
  const [txt, setTxt] = useState(String(value).replace('.', ','));
  useEffect(() => setTxt(String(value).replace('.', ',')), [value]);
  return (
    <label className="relative w-[96px] shrink-0">
      <input
        className="field h-11 min-h-0 pr-9 text-right text-base tabular-nums"
        inputMode="decimal"
        aria-label={label}
        value={txt}
        step={step}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => {
          const n = Number(txt.replace(',', '.'));
          if (Number.isFinite(n) && n >= 0) onChange(n);
          else setTxt(String(value).replace('.', ','));
        }}
      />
      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-creamMuted">{unit}</span>
    </label>
  );
}

function RemoveBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`Quitar ${label}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-creamMuted hover:bg-surfaceHover">
      <X size={20} />
    </button>
  );
}

/** "⚠️ No reconocido" + buscador en 1 toque: elegir el alimento no contamina las calorías hasta que se confirma. */
function UnknownRow({
  raw,
  open,
  foods,
  canEstimate,
  apiKey,
  onOpen,
  onPick,
  onResolve,
  onRemove,
}: {
  raw: string;
  open: boolean;
  foods: FoodItem[];
  /** ✨ Estimar con IA: sólo modo Normal y con conexión. */
  canEstimate: boolean;
  apiKey?: string;
  onOpen: () => void;
  onPick: (f: FoodItem) => void;
  onResolve: (it: ResolvedItem) => void;
  onRemove: () => void;
}) {
  const [q, setQ] = useState(() => parseChunk(estimatePhrase(raw)).foodText);
  const [creating, setCreating] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [estError, setEstError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // Lo que dio la foto cuando no alcanzó para resolverlo solo (sin valores): se completa en el formulario.
  const [fromScan, setFromScan] = useState<{ input: QuickFoodInput; notice?: string } | null>(null);
  const name = (() => {
    const clean = estimatePhrase(raw);
    const n = foodNameOf(clean) || clean;
    return n.charAt(0).toUpperCase() + n.slice(1);
  })();
  const scanned = (draft: FoodDraft, notice?: string) => {
    setScanning(false);
    const r = scanToInput(draft, raw, name);
    // Con valores leídos reemplaza al ⚠️ en el lugar (con "Editar valores" y "Guardar en mis alimentos"); si no, a mano.
    if (r.read) onResolve(resolveUnknown(raw, r.input, 'foto', true));
    else {
      setFromScan({ input: r.input, notice });
      setCreating(true);
    }
  };
  const estimate = async () => {
    setEstimating(true);
    setEstError(null);
    const r = await requestFoodEstimate(raw, 'standard').finally(() => setEstimating(false));
    if (r.ok) onResolve(resolveUnknown(raw, estimateToInput(r.estimate), 'ia', true, r.engine === 'local' ? 'Estimado (porción típica) · revisalo' : undefined));
    else {
      setEstError('No pude estimarlo con IA. Cargá los valores a mano (están en la etiqueta o en la web del local).');
      setCreating(true);
    }
  };
  // Nunca se inventa: hasta 3 parecidos para elegir de un toque.
  const candidates = useMemo(() => unknownCandidates(raw, foods), [raw, foods]);
  const results = useMemo(() => {
    if (!open || q.trim().length < 2) return [] as FoodItem[];
    const mine = searchFoods(foods, q).slice(0, 5);
    const cat = searchCatalog(q, 10)
      .filter((c) => !mine.some((f) => f.name === c.name))
      .map(catalogToFood);
    return [...mine, ...cat].slice(0, 8);
  }, [open, q, foods]);
  return (
    <div className="space-y-2 rounded-xl border border-caution-ink/25 bg-surfaceHover px-3 py-2">
      <div className="flex min-h-[44px] items-center gap-2">
        <p className="min-w-0 flex-1 break-words font-semibold text-cream">
          ⚠️ No reconocido: “{raw.length > 60 ? `${raw.slice(0, 60)}…` : raw}”
        </p>
        <RemoveBtn label={raw} onClick={onRemove} />
      </div>
      {candidates.length > 0 && (
        <div className="space-y-1.5" data-testid="unknown-candidates">
          <p className="text-sm text-cream">¿Quisiste decir…?</p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((f) => (
              <button key={f.name} type="button" className="min-h-[48px] max-w-full rounded-full border border-cream/20 bg-surface px-4 text-left text-sm font-semibold text-cream" onClick={() => onPick(f)}>
                {f.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <button type="button" className="btn-secondary min-h-[48px] w-full text-base" onClick={onOpen} aria-expanded={open}>
        🔎 Buscar / elegir alimento
      </button>
      <div className="flex gap-2">
        {canEstimate && (
          <button type="button" className="btn-secondary min-h-[48px] flex-1 text-base" onClick={estimate} disabled={estimating} aria-busy={estimating}>
            {estimating ? <Loader2 size={18} className="animate-spin" /> : '✨'} Estimar con IA
          </button>
        )}
        <button type="button" className="btn-secondary min-h-[48px] flex-1 text-base" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
          ➕ Crear alimento rápido
        </button>
      </div>
      <button type="button" className="btn-secondary min-h-[48px] w-full text-base" onClick={() => setScanning(true)}>
        📷 Sacar foto al plato / etiqueta
      </button>
      {estError && <p className="text-sm text-caution-ink">{estError}</p>}
      {fromScan?.notice && creating && <p className="text-sm text-caution-ink">{fromScan.notice}</p>}
      {creating && (
        <QuickFoodForm
          key={fromScan ? 'foto' : 'manual'}
          initial={fromScan?.input ?? { name, amount: 100, unitType: 'g', kcal: NaN }}
          keepDefault
          badge={fromScan ? '📷 De la foto · completá lo que falta' : undefined}
          onCancel={() => {
            setCreating(false);
            setFromScan(null);
          }}
          onSubmit={(input, keep) => onResolve(resolveUnknown(raw, keepScanMinerals(fromScan?.input ?? null, input), fromScan ? 'foto' : 'manual', keep))}
        />
      )}
      <ScanForUnknown open={scanning} apiKey={apiKey} name={name} plates={canEstimate} onClose={() => setScanning(false)} onExtracted={scanned} />
      {open && (
        <div className="space-y-1.5">
          <input className="field" aria-label={`Buscar alimento para ${raw}`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul className="space-y-1" aria-label="Resultados">
            {results.map((f) => (
              <li key={`${f.id ?? 'c'}-${f.name}`}>
                <button type="button" className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl bg-surface px-3 text-left" onClick={() => onPick(f)}>
                  <span className="min-w-0 break-words font-semibold text-cream">{f.name}</span>
                  <span className="shrink-0 text-xs text-creamMuted tabular-nums">{f.calories} kcal/{f.baseAmount} {f.unitType}</span>
                </button>
              </li>
            ))}
            {q.trim().length >= 2 && !results.length && <li className="text-sm text-creamMuted">Sin resultados: probá con otra palabra.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-bold uppercase tracking-wide text-accent">{title}</h3>
      {children}
    </section>
  );
}

const Row = ({ children, below }: { children: ReactNode; below?: ReactNode }) =>
  below ? (
    <div className="rounded-xl bg-surfaceHover px-3 py-1.5">
      <div className="flex min-h-[52px] items-center gap-2">{children}</div>
      {below}
    </div>
  ) : (
    <div className="flex min-h-[52px] items-center gap-2 rounded-xl bg-surfaceHover px-3 py-1.5">{children}</div>
  );

export function DayLogPreviewSheet({
  parse,
  foods = [],
  medications = [],
  allowAiEstimate = false,
  apiKey,
  onClose,
  onSave,
}: {
  parse: DayLogParse | null;
  foods?: FoodItem[];
  /** "✨ Estimar con IA" para lo no reconocido (sólo modo Normal: en Dieta Recetada nunca). */
  allowAiEstimate?: boolean;
  apiKey?: string;
  medications?: { id?: number; name: string; active?: boolean }[];
  onClose: () => void;
  onSave: (p: DayLogParse) => Promise<void>;
}) {
  const [p, setP] = useState<DayLogParse | null>(parse);
  const [picking, setPicking] = useState<string | null>(null);
  // Cambiar un alimento (o un ingrediente de un plato) sin borrar la comida: "mi-ii" o "mi-ii-gi".
  const [swapping, setSwapping] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const online = useOnline();
  const searchSwap = useCallback(
    (q: string): SwapOption[] =>
      swapCandidates(q, foods).map((f) => ({
        key: `${f.id ?? 'c'}-${f.name}`,
        label: f.name,
        sub: `${f.source !== 'catalogo' && f.id != null ? 'Tuyo · ' : ''}${Math.round(f.calories)} kcal/${f.baseAmount} ${f.unitType}`,
        payload: f,
      })),
    [foods],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setP(parse);
    setError(null);
    setSwapping(null);
    setEditing(null);
  }, [parse]);
  if (!p) return null;
  // Suplementos propios que aparecen en las comidas (el batido con la proteína y la creatina que cargó).
  const suppNames = [
    ...new Set(
      p.meals
        .flatMap((m) => m.items.flatMap((it) => [it.food, ...(it.parts ?? []).map((x) => x.food), ...(it.parts ? [] : (it.ingredients ?? []).map((x) => ({ name: x.foodName, supplementId: x.supplementId })))]))
        .filter((f) => f?.supplementId != null)
        .map((f) => f!.name),
    ),
  ];

  const update = (fn: (d: DayLogParse) => DayLogParse) => setP((cur) => (cur ? fn(cur) : cur));
  // Al quitar algo, cambian las posiciones: el buscador abierto se cierra.
  const removeAnd = (fn: (d: DayLogParse) => DayLogParse) => {
    setSwapping(null);
    update(fn);
  };
  const totalKcal = p.meals.reduce((a, m) => a + m.items.reduce((b, i) => b + i.calories, 0), 0);
  const empty = isEmptyParse(p);
  const unresolved = p.meals.reduce((a, m) => a + m.items.filter((i) => !i.food && !i.ingredients).length, 0);

  return (
    <BottomSheet
      open={!!parse}
      title="Revisá antes de guardar"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="btn-primary min-h-[56px] w-full text-base"
          disabled={empty || saving}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              await onSave(p);
            } catch (err) {
              setError(`No se pudo guardar: ${(err as Error).message}`);
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? <Loader2 className="animate-spin" size={20} /> : null} ✅ Guardar todo en mi día
        </button>
      }
    >
      <div className="space-y-5 text-base">
        <div className="flex justify-end">
          <EnginePill engine={p.engine ?? 'local'} reason={p.fallbackReason} />
        </div>
        {p.meals.length > 0 && (
          <Section title={`🍽️ Comidas · ${totalKcal.toLocaleString('es-AR')} kcal`}>
            {p.meals.map((m, mi) => (
              <div key={`meal-${mi}`} className="space-y-1.5">
                {/* A qué comida va y a qué hora: se elige acá (no sólo por la hora en que se escribe). */}
                <div className="grid grid-cols-[1fr_auto] gap-2" data-testid="meal-when">
                  <label className="block min-w-0">
                    <span className="sr-only">Comida</span>
                    <select
                      className="field min-h-[48px] py-1.5 text-base font-semibold"
                      aria-label={`Comida (${m.stageLabel})`}
                      value={m.stage}
                      onChange={(e) => {
                        const next = e.target.value as MealStage;
                        const label = MEAL_STAGES.find((x) => x.id === next)?.label ?? next;
                        setP((cur) => (cur ? { ...cur, meals: cur.meals.map((x, xi) => (xi === mi ? { ...x, stage: next, stageLabel: label, time: x.timeTouched ? x.time : undefined } : x)) } : cur));
                      }}
                    >
                      {MEAL_STAGES.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="sr-only">Hora</span>
                    <input
                      type="time"
                      className="field min-h-[48px] w-[7.5rem] py-1.5 text-base"
                      aria-label={`Hora (${m.stageLabel})`}
                      value={m.time ?? defaultTimeForStage(m.stage)}
                      onChange={(e) => {
                        const v = e.target.value;
                        setP((cur) => (cur ? { ...cur, meals: cur.meals.map((x, xi) => (xi === mi ? { ...x, time: v || undefined, timeTouched: !!v } : x)) } : cur));
                      }}
                    />
                  </label>
                </div>
                {m.items.map((it, ii) =>
                  !it.food && !it.ingredients ? (
                    <UnknownRow
                      key={`${ii}-${it.raw}`}
                      raw={it.raw}
                      open={picking === `${mi}-${ii}`}
                      foods={foods}
                      canEstimate={allowAiEstimate && online}
                      apiKey={apiKey}
                      onOpen={() => setPicking(picking === `${mi}-${ii}` ? null : `${mi}-${ii}`)}
                      onResolve={(next) => {
                        setPicking(null);
                        update((d) => replaceItem(d, mi, ii, next));
                      }}
                      onPick={(food) => {
                        setPicking(null);
                        const g = resolveGrams(parseChunk(it.raw), food);
                        update((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.map((x, j) => (j === ii ? itemFor(it.raw, food, g.grams, g.label, food.id != null ? 'base' : 'catalogo') : x)) })) }));
                      }}
                      onRemove={() => removeAnd((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.filter((_, j) => j !== ii) })).filter((mm) => mm.items.length) }))}
                    />
                  ) : (
                  <Row
                    key={`${ii}-${it.raw}`}
                    below={
                      (it.parts && it.ingredients) || it.saveAsComboName || swapping === `${mi}-${ii}` || it.created ? (
                        <>
                          {it.created && (
                            <div className="mt-1 space-y-1 border-t border-line pt-1.5" data-testid="created-food">
                              <label className="flex min-h-[44px] items-center gap-3 text-sm text-cream">
                                <input
                                  type="checkbox"
                                  className="h-6 w-6 shrink-0 accent-golden"
                                  checked={it.keepInFoods !== false}
                                  onChange={(e) => update((d) => replaceItem(d, mi, ii, { ...it, keepInFoods: e.target.checked }))}
                                />
                                <span>Guardar en mis alimentos{it.created === 'ia' ? ' (✨ Estimado IA)' : it.created === 'foto' ? ' (📷 de la foto)' : ''}</span>
                              </label>
                              {editing === `${mi}-${ii}` ? (
                                <QuickFoodForm
                                  initial={itemToInput(it)}
                                  keepDefault={it.keepInFoods !== false}
                                  badge={it.created === 'ia' ? '✨ Estimado IA · revisá los valores' : it.created === 'foto' ? '📷 De la foto · revisá porción y valores' : undefined}
                                  submitLabel="Actualizar"
                                  onCancel={() => setEditing(null)}
                                  onSubmit={(input, keep) => {
                                    setEditing(null);
                                    update((d) => replaceItem(d, mi, ii, resolveUnknown(it.raw, keepScanMinerals(itemToInput(it), input), it.created!, keep)));
                                  }}
                                />
                              ) : (
                                <button type="button" className="min-h-[44px] text-sm font-semibold text-accent underline" onClick={() => setEditing(`${mi}-${ii}`)}>
                                  ✏️ Editar valores (kcal y macros)
                                </button>
                              )}
                            </div>
                          )}
                          {swapping === `${mi}-${ii}` && (
                            <FoodSwapPicker
                              current={it.food?.name ?? it.name}
                              search={searchSwap}
                              onClose={() => setSwapping(null)}
                              onPick={(o) => {
                                setSwapping(null);
                                update((d) => swapInParse(d, mi, ii, null, o.payload as FoodItem));
                              }}
                            />
                          )}
                          {it.parts && it.ingredients && (
                        <ul className="mt-1 space-y-1 border-t border-line pt-1.5" aria-label={`Ingredientes de ${it.name}`} data-testid="ingredient-breakdown">
                          {it.ingredients.map((ing, gi) => (
                            <li key={`${gi}-${ing.foodName}`} className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 break-words text-left text-sm text-cream"
                                aria-label={`Cambiar ${ing.foodName}`}
                                aria-expanded={swapping === `${mi}-${ii}-${gi}`}
                                onClick={() => setSwapping(swapping === `${mi}-${ii}-${gi}` ? null : `${mi}-${ii}-${gi}`)}
                              >
                                <span className="min-w-0 break-words">
                                  {ing.foodName} <span className="text-xs text-creamMuted tabular-nums">· {ing.calories} kcal</span>
                                </span>
                                <Pencil size={14} className="shrink-0 text-creamMuted" aria-hidden />
                              </button>
                              <NumField
                                value={ing.totalGramsOrMl}
                                unit={it.parts![gi]?.food.unitType ?? 'g'}
                                label={`Gramos de ${ing.foodName}`}
                                onChange={(n) => update((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.map((x, j) => (j === ii ? setPartGrams(x, gi, n) : x)) })) }))}
                              />
                              {swapping === `${mi}-${ii}-${gi}` && (
                                <div className="w-full">
                                  <FoodSwapPicker
                                    current={ing.foodName}
                                    search={searchSwap}
                                    onClose={() => setSwapping(null)}
                                    onPick={(o) => {
                                      setSwapping(null);
                                      update((d) => swapInParse(d, mi, ii, gi, o.payload as FoodItem));
                                    }}
                                  />
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                          )}
                          {it.saveAsComboName && (
                            <label className="mt-1.5 flex min-h-[48px] items-center gap-3 border-t border-line pt-1.5 text-sm text-cream">
                              <input
                                type="checkbox"
                                className="h-6 w-6 shrink-0 accent-golden"
                                checked={it.saveAsCombo !== false}
                                onChange={(e) => update((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.map((x, j) => (j === ii ? { ...x, saveAsCombo: e.target.checked } : x)) })) }))}
                              />
                              <span className="min-w-0 break-words">💾 Guardar también en Mis Combinadas como «{it.saveAsComboName}»</span>
                            </label>
                          )}
                        </>
                      ) : undefined
                    }
                  >
                    <div className="min-w-0 flex-1">
                      {it.parts ? (
                        <p className="font-semibold leading-tight text-cream">{it.name}</p>
                      ) : (
                        <button
                          type="button"
                          className="flex min-h-[32px] max-w-full items-center gap-1.5 text-left font-semibold leading-tight text-cream"
                          aria-label={`Cambiar ${it.name}`}
                          aria-expanded={swapping === `${mi}-${ii}`}
                          onClick={() => setSwapping(swapping === `${mi}-${ii}` ? null : `${mi}-${ii}`)}
                        >
                          <span className="min-w-0 break-words">{it.name}</span>
                          <Pencil size={14} className="shrink-0 text-creamMuted" aria-hidden />
                        </button>
                      )}
                      <p className="text-xs text-creamMuted tabular-nums">
                        {it.calories} kcal · P {fmt(it.protein)} · C {fmt(it.carbs)} · G {fmt(it.fat)}
                        {it.note ? ` · ${it.note}` : ''}
                      </p>
                      {it.ingredients && it.ingredients.length > 1 && !it.parts && <p className="text-xs text-creamMuted">{it.ingredients.map((x) => x.foodName).join(' + ')}</p>}
                    </div>
                    <NumField
                      value={it.grams}
                      unit={it.food?.unitType ?? 'g'}
                      label={`Cantidad de ${it.name}`}
                      onChange={(n) => update((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.map((x, j) => (j === ii ? regram(x, n) : x)) })) }))}
                    />
                    <RemoveBtn
                      label={it.name}
                      onClick={() => removeAnd((d) => ({ ...d, meals: d.meals.map((mm, k) => (k !== mi ? mm : { ...mm, items: mm.items.filter((_, j) => j !== ii) })).filter((mm) => mm.items.length) }))}
                    />
                  </Row>
                  ),
                )}
              </div>
            ))}
          </Section>
        )}
        {suppNames.length > 0 && (
          <Section title="💪 Suplementos">
            <ul className="space-y-1" data-testid="supplements-marked">
              {suppNames.map((n) => (
                <li key={n} className="text-sm text-cream">
                  <span className="font-semibold">{n}</span>
                  <span className="block text-xs text-creamMuted">Se marca como tomado hoy (sus calorías ya van en la comida)</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {(p.medications ?? []).length > 0 && (
          <Section title="💊 Medicación">
            {p.medications.map((m, i) => {
              const active = medications.filter((x) => x.active !== false && x.id != null);
              return (
                <Row key={`${i}-${m.raw}`}>
                  <label className="flex min-h-[48px] min-w-[48px] items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-6 w-6 accent-golden"
                      checked={m.confirmed !== false}
                      aria-label={`Confirmar ${m.name}`}
                      onChange={(e) => update((d) => ({ ...d, medications: d.medications.map((x, k) => (k === i ? { ...x, confirmed: e.target.checked } : x)) }))}
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold text-cream">{m.medicationId != null ? (active.find((x) => x.id === m.medicationId)?.name ?? m.name) : m.name}</p>
                    {m.generic && active.length > 0 && (
                      <select
                        className="field mt-1 min-h-[48px] w-full text-base"
                        aria-label="¿Qué remedio fue?"
                        value={m.medicationId ?? ''}
                        onChange={(e) => {
                          const id = e.target.value ? Number(e.target.value) : undefined;
                          update((d) => ({ ...d, medications: d.medications.map((x, k) => (k !== i ? x : { ...x, medicationId: id })) }));
                        }}
                      >
                        <option value="">¿Qué remedio fue?</option>
                        {active.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <p className="text-xs text-creamMuted">
                      {m.medicationId != null ? 'Se marca como tomado en tu medicación de hoy' : m.generic ? 'Si no elegís cuál, queda anotado "Medicación tomada" con la hora' : 'No está cargado en Medicación: queda anotado sólo en esta revisión'}
                    </p>
                  </div>
                  <RemoveBtn label={m.name} onClick={() => update((d) => ({ ...d, medications: d.medications.filter((_, k) => k !== i) }))} />
                </Row>
              );
            })}
          </Section>
        )}
        {p.repeatYesterday.length > 0 && (
          <Section title="🔁 Lo mismo de ayer">
            {p.repeatYesterday.map((s) => (
              <Row key={s}>
                <p className="flex-1 font-semibold text-cream">{MEAL_STAGES.find((x) => x.id === s)?.label} de ayer</p>
                <RemoveBtn label={`${s} de ayer`} onClick={() => update((d) => ({ ...d, repeatYesterday: d.repeatYesterday.filter((x) => x !== s) }))} />
              </Row>
            ))}
          </Section>
        )}
        {p.liquids.length > 0 && (
          <Section title={`💧 Líquidos · ${p.liquids.reduce((a, l) => a + l.ml, 0).toLocaleString('es-AR')} ml`}>
            {p.liquids.map((l, i) => (
              <Row key={`${i}-${l.raw}`}>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-cream">{l.label}</p>
                  <p className="text-xs text-creamMuted">{l.detail}</p>
                </div>
                <NumField value={l.ml} unit="ml" label={`Mililitros de ${l.label}`} onChange={(n) => update((d) => ({ ...d, liquids: d.liquids.map((x, k) => (k === i ? { ...x, ml: Math.round(n) } : x)) }))} />
                <RemoveBtn label={l.label} onClick={() => update((d) => ({ ...d, liquids: d.liquids.filter((_, k) => k !== i) }))} />
              </Row>
            ))}
          </Section>
        )}
        {p.sleepHours != null && (
          <Section title="😴 Sueño">
            <Row>
              <p className="flex-1 font-semibold text-cream">Dormiste</p>
              <NumField value={p.sleepHours} unit="h" label="Horas de sueño" step={0.25} onChange={(n) => update((d) => ({ ...d, sleepHours: Math.min(20, n) }))} />
              <RemoveBtn label="sueño" onClick={() => update((d) => ({ ...d, sleepHours: null }))} />
            </Row>
          </Section>
        )}
        {p.steps != null && (
          <Section title="👟 Pasos">
            <Row>
              <p className="flex-1 font-semibold text-cream">Pasos de hoy</p>
              <NumField value={p.steps} unit="" label="Pasos" onChange={(n) => update((d) => ({ ...d, steps: Math.round(n) }))} />
              <RemoveBtn label="pasos" onClick={() => update((d) => ({ ...d, steps: null }))} />
            </Row>
          </Section>
        )}
        {p.workouts.length > 0 && (
          <Section title="🏃 Actividad">
            {p.workouts.map((w, i) => (
              <Row key={`${i}-${w.raw}`}>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-tight text-cream">{w.label}</p>
                  <p className="text-xs text-creamMuted">{w.durationAssumed ? 'Duración estimada: corregila si hace falta' : 'Entrenamiento completado'}</p>
                </div>
                <NumField value={w.durationMin} unit="min" label={`Minutos de ${w.label}`} onChange={(n) => update((d) => ({ ...d, workouts: d.workouts.map((x, k) => (k === i ? { ...x, durationMin: Math.round(n), durationAssumed: false } : x)) }))} />
                <RemoveBtn label={w.label} onClick={() => update((d) => ({ ...d, workouts: d.workouts.filter((_, k) => k !== i) }))} />
              </Row>
            ))}
          </Section>
        )}
        {p.weightKg != null && (
          <Section title="⚖️ Peso">
            <Row>
              <p className="flex-1 font-semibold text-cream">Peso de hoy</p>
              <NumField value={p.weightKg} unit="kg" label="Peso en kg" step={0.1} onChange={(n) => update((d) => ({ ...d, weightKg: r1(n) }))} />
              <RemoveBtn label="peso" onClick={() => update((d) => ({ ...d, weightKg: null }))} />
            </Row>
          </Section>
        )}
        {p.mood && (
          <Section title="🧠 Estado de ánimo / Síntomas">
            <Row>
              <div className="min-w-0 flex-1">
                <p data-testid="mood-summary" className="break-words font-semibold text-cream">{moodSummary(p.mood)}</p>
                {p.mood.energy && <p className="text-xs text-creamMuted">Energía: {ENERGY_LABEL[p.mood.energy]}</p>}
                {p.mood.symptoms && <p className="text-xs text-creamMuted">Síntomas: {p.mood.symptoms}</p>}
                {!p.mood.level && p.mood.note && <p className="text-xs text-creamMuted">“{p.mood.note}”</p>}
              </div>
              <RemoveBtn label="cómo me siento" onClick={() => update((d) => ({ ...d, mood: null }))} />
            </Row>
          </Section>
        )}
        {p.unknown.length > 0 && <p className="text-sm text-caution-ink">No reconocí: {p.unknown.map(shortUnknown).join(', ')}. Si era una comida, cargala desde su momento del día.</p>}
        {unresolved > 0 && <p className="text-sm text-creamMuted">Lo marcado con ⚠️ no se guarda hasta que elijas el alimento.</p>}
        {p.engine === 'ia' && <p className="text-xs text-creamMuted">Calorías, macros y minerales salen de tu base de alimentos.</p>}
        {empty && <p className="text-sm text-creamMuted">No queda nada para guardar.</p>}
        {error && <p className="text-sm text-cream">{error}</p>}
      </div>
    </BottomSheet>
  );
}
