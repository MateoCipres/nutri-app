import { checkPhraseForDay, type BalanceItem } from '../../services/dayBalance';
import { answerQuestion, isQuestion, questionFood } from '../../services/voiceLog';
import { urgentHealthReply } from '../../services/localAssistantEngine';
import { canListen, canSpeak, speak, useSpeechRecognition } from '../../utils/speech';
import { audioRecordingSupported, canRecordAudio, mmss, pauseAudioRecording, useAudioRecorder, type RecordedAudio } from '../../hooks/useAudioRecorder';
import { requestSemanticParse } from '../../services/parseLogClient';
import { fallbackLabel } from '../layout/EnginePill';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ClipboardCopy, FileText, Printer, Search, Send, ShoppingCart } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { ensureWeek, removeTolerance, saveTolerance, toggleShoppingItem } from '../../hooks/useClinical';
import { buildClinicalSummary } from '../../services/medications';
import { fluidGoal, guideSeasonings, restrictionLabel } from '../../services/foodGuide';
import {
  SHOPPING_CATEGORY_LABELS,
  SYMPTOM_LABELS,
  buildShoppingList,
  canEatPhrase,
  shoppingListText,
  shoppingQuantity,
  shoppingReminder,
  restrictionsBanner,
  type RestrictionsBanner,
  type ShoppingCategory,
  type ShoppingItem,
} from '../../services/clinicalTools';
import { OVER_PORTION_TITLE, type PhrasePart, type PhraseResult } from '../../services/clinicalTools';
import type { NutritionistPlan, PlanDish, ToleranceSymptom } from '../../types/nutrition';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Vista limpia para imprimir o guardar como PDF (sin la interfaz de la app). */
function printText(title: string, text: string) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc || !iframe.contentWindow) return iframe.remove();
  doc.open();
  doc.write(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:15px/1.55 system-ui,-apple-system,sans-serif;color:#111;margin:28px}h1{font-size:18px;margin:0 0 12px}pre{white-space:pre-wrap;font:inherit;margin:0}</style></head><body><h1>${esc(title)}</h1><pre>${esc(text)}</pre></body></html>`,
  );
  doc.close();
  iframe.contentWindow.focus();
  iframe.contentWindow.print();
  setTimeout(() => iframe.remove(), 1500);
}

// ---------------------------------------------------------------------------
// 1. Lista de compras (7 días)
// ---------------------------------------------------------------------------

export function ShoppingListButton({ plan }: { plan: NutritionistPlan }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-secondary w-full" onClick={() => setOpen(true)}>
        <ShoppingCart size={18} /> Lista de compras (7 días) 🛒
      </button>
      <ShoppingListSheet open={open} plan={plan} onClose={() => setOpen(false)} />
    </>
  );
}

function ShoppingListSheet({ open, plan, onClose }: { open: boolean; plan: NutritionistPlan; onClose: () => void }) {
  const start = toDateKey();
  const end = shiftDateKey(start, 6);
  const [days, setDays] = useState<PlanDish[][] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // Los menús de la semana (y sus cambios, como un reemplazo del médico) se leen en vivo.
  const stored = useLiveQuery(() => (open ? db.planDays.where('date').between(start, end, true, true).toArray() : []), [open, start, end]);
  useEffect(() => {
    if (!open || plan.id == null) return;
    setStatus(null);
    void ensureWeek(plan, start).then((week) => setDays(week.map((d) => d.dishes)));
  }, [open, plan, start]);
  const week = useMemo(() => {
    const fresh = (stored ?? []).filter((d) => d.planId === plan.id);
    return fresh.length >= 7 ? fresh.sort((a, b) => a.date.localeCompare(b.date)).map((d) => d.dishes) : days;
  }, [stored, days, plan.id]);
  const items = useMemo(() => (week ? buildShoppingList(week) : []), [week]);
  const saved = useMemo(() => new Set((plan.shoppingChecked ?? []).filter((k) => k.startsWith(`${start}|`)).map((k) => k.slice(start.length + 1))), [plan.shoppingChecked, start]);
  // Se tilda al instante; IndexedDB (plan.shoppingChecked) sigue siendo la fuente de verdad cuando cambia.
  const [checked, setChecked] = useState(saved);
  useEffect(() => setChecked(saved), [saved]);
  const toggle = (key: string) => {
    if (plan.id == null) return;
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    void toggleShoppingItem(plan.id, start, key);
  };
  const no = shoppingReminder(plan);
  const groups = (['proteinas', 'verduras-frutas', 'almacen'] as ShoppingCategory[]).map((c) => [c, items.filter((i) => i.category === c)] as const).filter(([, l]) => l.length);
  const fmt = (k: string) => k.split('-').reverse().slice(0, 2).join('/');

  const copy = async () => setStatus((await copyText(shoppingListText(plan, items, start, end, checked))) ? 'Lista copiada: pegala en WhatsApp.' : 'No se pudo copiar.');

  const footer = (
    <button type="button" className="btn-primary w-full" disabled={!items.length} onClick={copy}>
      <ClipboardCopy size={18} /> Copiar lista para WhatsApp 📲
    </button>
  );

  return (
    <BottomSheet open={open} title="Lista de compras (7 días)" onClose={onClose} footer={footer}>
      <div className="space-y-4">
        <p role="note" className="rounded-xl bg-avoid px-3 py-2 text-sm font-semibold leading-snug text-cream break-words">
          ⛔ Comprá sólo lo de esta lista: es lo que pide la receta.{no.length ? ` No comprar: ${no.join(', ')}.` : ''}
        </p>
        <p className="text-sm text-creamMuted">
          Menús del {fmt(start)} al {fmt(end)}. {checked.size} de {items.length} comprados.
        </p>
        {!week && <p className="text-sm text-creamMuted">Calculando…</p>}
        {week && !items.length && <p className="text-sm text-creamMuted">Tu plan todavía no tiene alimentos cargados para comprar.</p>}
        {groups.map(([cat, list]) => (
          <section key={cat} aria-label={SHOPPING_CATEGORY_LABELS[cat]}>
            <h3 className="text-xs font-bold uppercase tracking-wide text-accent">{SHOPPING_CATEGORY_LABELS[cat]}</h3>
            <ul className="mt-1 divide-y divide-line">
              {list.map((i: ShoppingItem) => (
                <li key={i.key}>
                  <label className="flex min-h-[48px] cursor-pointer items-center gap-3 py-1">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-golden" checked={checked.has(i.key)} onChange={() => toggle(i.key)} />
                    <span className={`min-w-0 flex-1 break-words text-sm ${checked.has(i.key) ? 'text-creamMuted line-through' : 'text-cream'}`}>{i.food}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-cream">{shoppingQuantity(i)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {status && (
          <p role="status" className="text-center text-sm text-cream">
            {status}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// 3. ¿Puede comer esto?
// ---------------------------------------------------------------------------

export const SAFETY_STYLE = {
  permitido: { emoji: '🟢', box: 'border-safe-ink/25 bg-safe', title: 'text-safe-ink' },
  procesamiento: { emoji: '🟠', box: 'border-warn-ink/25 bg-warn', title: 'text-warn-ink' },
  moderacion: { emoji: '🟠', box: 'border-warn-ink/25 bg-warn', title: 'text-warn-ink' },
  prohibido: { emoji: '🔴', box: 'border-avoid-ink/25 bg-avoid', title: 'text-avoid-ink' },
  'no-figura': { emoji: '🟡', box: 'border-caution-ink/25 bg-caution', title: 'text-caution-ink' },
  /** Permitido, pero la cantidad pasa la porción por comida. */
  excede: { emoji: '🟡', box: 'border-caution-ink/25 bg-caution', title: 'text-caution-ink' },
} as const;

/** Estilo de una parte: 🟡 si lo único que falla es la cantidad. */
const partStyle = (p: PhrasePart) => SAFETY_STYLE[p.overPortion && p.status === 'moderacion' ? 'excede' : p.status];

export const SAFETY_EXAMPLES = ['dos tomates a la mañana', 'arroz con pollo', 'fideos con queso rallado'];

export function SafetyCheckCard({ plan, today, fluidsMl }: { plan: NutritionistPlan; today?: BalanceItem[]; fluidsMl?: number }) {
  const [q, setQ] = useState('');
  const rec = useSpeechRecognition();
  // 🎙️ con internet: graba con el mismo grabador de toda la app y Gemini transcribe; sin internet, el dictado del celular.
  const [hearing, setHearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const onAudio = async (a: RecordedAudio) => {
    setHearing(true);
    const r = await requestSemanticParse({ text: '', mode: 'prescribed', savedMeals: [], medications: [], ...a }, fetch, 25000).finally(() => setHearing(false));
    const t = r.ok ? (r.parse.transcript ?? '').trim() : '';
    if (t) {
      rec.setText('');
      setQ(t);
      return;
    }
    if (!r.ok && r.reason !== 'offline' && r.reason !== 'network') pauseAudioRecording();
    const why = !r.ok ? fallbackLabel(r.detail ?? r.reason) : null;
    setNotice(r.ok ? 'No te escuché bien. Probá de nuevo.' : `No pude procesar el audio${why ? ` (${why})` : ''}. ${canListen() ? 'Tocá de nuevo para dictarlo con el celular.' : 'Escribilo arriba.'}`);
  };
  const recorder = useAudioRecorder(onAudio);
  const listening = recorder.recording || rec.listening;
  const query = rec.listening || rec.text ? rec.text : q;
  const result = useMemo(
    () => (today ? checkPhraseForDay(isQuestion(query) ? questionFood(query) || query : query, plan, today, { fluidsMl }) : canEatPhrase(query, plan, { fluidsMl })),
    [query, plan, today, fluidsMl],
  );
  const answer = useMemo(() => (today && query.trim() && !listening ? answerQuestion(query, plan, today, { fluidsMl }) : null), [query, plan, today, listening, fluidsMl]);
  const understoodLine = result?.parts.map((p) => p.understood).filter(Boolean)[0];
  // "Me duele el pecho", "¿tomo dos juntas?", "estoy mareada": primero lo urgente, no el semáforo de comida.
  const health = useMemo(() => (query.trim() && !listening ? urgentHealthReply(query, { mode: 'prescribed', plan, fluidsMl: fluidsMl ?? 0, hasMeds: true }) : null), [query, listening, plan, fluidsMl]);
  const setQuery = (v: string) => {
    rec.setText('');
    setQ(v);
  };
  const micTap = () => {
    if (recorder.recording) return recorder.stop();
    if (rec.listening) return rec.stop();
    if (hearing) return;
    setNotice(null);
    recorder.setError(null);
    setQuery('');
    if (canRecordAudio()) void recorder.start();
    else rec.start();
  };
  return (
    <section className="card space-y-3 py-4" aria-label="¿Puede comer esto?">
      <h2 className="text-base font-bold text-cream">¿Puede comer esto? 🚦</h2>
      <div className="flex items-center gap-2">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">Alimento, comida o frase</span>
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-creamMuted" />
          <input
            className="block min-h-[52px] w-full rounded-full border-0 bg-surface pl-11 pr-4 text-base text-cream outline-none transition placeholder:text-creamMuted focus:ring-2 focus:ring-golden/40"
            type="search"
            enterKeyHint="search"
            placeholder='Ej: "dos tomates a la mañana" o "arroz con pollo"'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {(canListen() || audioRecordingSupported()) && (
          <button
            type="button"
            disabled={hearing}
            aria-label={listening ? 'Listo, ya pregunté' : hearing ? 'Entendiendo lo que dijiste' : 'Preguntar hablando'}
            className={`press flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-xl ${listening ? 'bg-avoid text-avoid-ink' : 'bg-surface text-cream'}`}
            onClick={micTap}
          >
            <span aria-hidden>{listening ? '⏹️' : hearing ? '✨' : '🎙️'}</span>
          </button>
        )}
      </div>
      {recorder.recording && (
        <div className="flex items-center gap-2" role="status" aria-live="polite">
          <p className="min-w-0 flex-1 text-lg font-bold text-avoid-ink tabular-nums">🔴 Grabando… {mmss(recorder.elapsed)} · hablá tranquila</p>
          <button type="button" onClick={recorder.cancel} aria-label="Cancelar grabación" className="flex h-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-full border border-line text-xl font-bold text-creamMuted">
            ✕
          </button>
        </div>
      )}
      {rec.listening && (
        <p role="status" className="text-lg font-bold text-avoid-ink">
          🔴 Escuchando... hablá tranquila
        </p>
      )}
      {(recorder.error || rec.error || notice) && (
        <p role="alert" className="text-sm font-semibold text-caution-ink">
          {recorder.error ?? rec.error ?? notice}
        </p>
      )}
      {!query.trim() && (
        <div className="flex flex-wrap gap-2" aria-label="Ejemplos">
          {SAFETY_EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setQuery(ex)} className="min-h-[44px] rounded-full bg-surface px-3 text-sm font-semibold text-cream">
              {ex}
            </button>
          ))}
        </div>
      )}
      {health && (
        <div role="alert" data-testid="health-reply" className={`rounded-2xl px-3 py-3 text-base font-semibold text-cream ${health.light === 'rojo' ? 'border-avoid-ink/25 bg-avoid' : 'border-caution-ink/25 bg-caution'}`}>
          <p className="break-words">{health.text}</p>
        </div>
      )}
      {!health && understoodLine && <p className="text-sm font-semibold text-cream">{understoodLine}</p>}
      {health ? null : (answer?.result ?? result) ? <PhraseResultView result={(answer?.result ?? result)!} /> : <p className="text-xs text-creamMuted">Se compara con tu plan en este celular, sin internet. Ante cualquier duda, consultá al médico.</p>}
      {answer && !health && (
        <div className="space-y-2" data-testid="safety-answer">
          {answer.answers.map((a) => (
            <div key={a.label} className="rounded-xl bg-surface px-3 py-2 text-sm text-cream">
              <p>
                <span className="font-bold">Cantidad que indica el médico{answer.answers.length > 1 ? ` (${a.label})` : ''}: </span>
                {a.portion}
              </p>
              {a.today && (
                <p>
                  <span className="font-bold">Hoy: </span>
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
        </div>
      )}
    </section>
  );
}

/** Un alimento: el resultado de siempre. Varios: veredicto global (gana el peor) y una línea por ingrediente. */
export function PhraseResultView({ result }: { result: PhraseResult }) {
  if (result.parts.length === 1) {
    const p = result.parts[0];
    const st = partStyle(p);
    return (
      <div role="status" aria-live="polite" data-status={p.status} className={`rounded-2xl px-3 py-2 ${st.box}`}>
        <p className={`text-base font-extrabold ${st.title}`}>
          {st.emoji} {p.result.title}
        </p>
        <p className="mt-0.5 text-sm font-bold text-cream">
          {p.label}
          {p.amount ? ` (${p.amount})` : ''}
        </p>
        <ul className="mt-1 space-y-0.5 text-sm text-cream">
          {[...new Set([...p.result.details, ...p.extra])].map((d) => (
            <li key={d} className="break-words">
              {d}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const st = SAFETY_STYLE[result.status === 'moderacion' && result.title === OVER_PORTION_TITLE ? 'excede' : result.status];
  return (
    <div role="status" aria-live="polite" data-status={result.status} className={`rounded-2xl px-3 py-2 ${st.box}`}>
      <p className={`text-base font-extrabold leading-snug ${st.title}`}>
        {st.emoji} {result.title}
      </p>
      <ul className="mt-2 space-y-2 text-sm text-cream" aria-label="Ingrediente por ingrediente">
        {result.parts.map((p) => (
          <li key={p.text} data-part-status={p.status} className="break-words rounded-lg bg-backdrop/5 px-2 py-1.5">
            <span className="font-bold">
              {partStyle(p).emoji} {p.label}
              {p.amount ? ` (${p.amount})` : ''}
            </span>{' '}
            → {p.indication}
            {p.extra.map((x) => (
              <span key={x} className="mt-0.5 block text-creamMuted">
                {x}
              </span>
            ))}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-creamMuted">Se compara con tu plan en este celular, sin internet. Ante cualquier duda, consultá al médico.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. Sal / sodio (indicador fijo)
// ---------------------------------------------------------------------------

/** Cartel de restricciones de Hoy: colapsado a 2 líneas si es largo, con "Ver todas las reglas del médico (X)". */
export function SodiumBanner({ plan }: { plan: NutritionistPlan }) {
  const [expanded, setExpanded] = useState(false);
  const model = restrictionsBanner(plan);
  if (!model) return null;
  return <RestrictionsBannerView model={model} expanded={expanded} onToggle={() => setExpanded((x) => !x)} />;
}

export function RestrictionsBannerView({ model, expanded, onToggle }: { model: RestrictionsBanner; expanded: boolean; onToggle: () => void }) {
  const open = model.collapsible && expanded;
  return (
    <div role="note" aria-label="Restricción de sal" className="rounded-xl bg-golden/15 px-3 py-2 text-sm font-semibold leading-snug text-cream" data-expanded={open ? 'true' : 'false'}>
      {open ? (
        <ul id="restrictions-list" className="space-y-1 break-words">
          {model.rules.map((r, i) => (
            <li key={r}>{i === 0 ? `🧂 ${r}` : `• ${r}`}</li>
          ))}
        </ul>
      ) : (
        <p id="restrictions-list" className={`break-words ${model.collapsible ? 'line-clamp-2' : ''}`}>
          {model.text}
        </p>
      )}
      {model.collapsible && (
        <button type="button" aria-expanded={open} aria-controls="restrictions-list" onClick={onToggle} className="-mb-1 min-h-[44px] text-sm font-bold text-accent underline decoration-dotted underline-offset-4">
          {open ? 'Ver menos' : `Ver todas las reglas del médico (${model.rules.length})`}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. Tolerancia por comida y resumen para el médico
// ---------------------------------------------------------------------------

export function ToleranceControl({ date, dish }: { date: string; dish: PlanDish }) {
  const log = useLiveQuery(() => db.toleranceLogs.where('date').equals(date).filter((x) => x.mealId === dish.mealId).first(), [date, dish.mealId]);
  const [open, setOpen] = useState(false);
  const [symptom, setSymptom] = useState<ToleranceSymptom | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    setSymptom(log?.symptom ?? null);
    setNote(log?.note ?? '');
  }, [log?.id, log?.symptom, log?.note]);

  if (log && !open) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-avoid px-3 py-1 text-sm text-cream">
        <span className="min-w-0 flex-1 break-words">
          😣 {SYMPTOM_LABELS[log.symptom]}
          {log.note ? ` — ${log.note}` : ''}
        </span>
        <button type="button" className="min-h-[44px] px-2 text-sm font-semibold text-accent" onClick={() => setOpen(true)}>
          Cambiar
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" className="mt-1 min-h-[44px] text-sm font-semibold text-creamMuted underline decoration-dotted underline-offset-4" onClick={() => setOpen(true)}>
        ¿No cayó bien? Anotalo para el médico
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-surface p-2" aria-label={`Tolerancia de ${dish.mealLabel}`}>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Síntoma">
        {(Object.keys(SYMPTOM_LABELS) as ToleranceSymptom[]).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={symptom === s} className={`chip min-h-[44px] ${symptom === s ? 'chip-on' : 'chip-off'}`} onClick={() => setSymptom(s)}>
            {SYMPTOM_LABELS[s]}
          </button>
        ))}
      </div>
      <input aria-label="Nota breve" className="field text-sm" maxLength={200} placeholder="Nota breve (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="btn-primary min-h-[44px] text-sm"
          disabled={!symptom}
          onClick={async () => {
            if (!symptom) return;
            await saveTolerance({ date, mealId: dish.mealId, mealLabel: dish.mealLabel, dishName: dish.name, symptom, note });
            setOpen(false);
          }}
        >
          Guardar
        </button>
        <button
          type="button"
          className="btn-secondary min-h-[44px] text-sm"
          onClick={async () => {
            if (log) await removeTolerance(date, dish.mealId);
            setOpen(false);
          }}
        >
          {log ? 'Quitar' : 'Cancelar'}
        </button>
      </div>
    </div>
  );
}

const RANGES = [7, 14, 30] as const;

export function DoctorSummaryButton({ plan }: { plan: NutritionistPlan | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-primary w-full" onClick={() => setOpen(true)}>
        <FileText size={18} /> Resumen para el médico 📋
      </button>
      {open && <DoctorSummarySheet plan={plan} onClose={() => setOpen(false)} />}
    </>
  );
}

function DoctorSummarySheet({ plan, onClose }: { plan: NutritionistPlan | null; onClose: () => void }) {
  const today = toDateKey();
  const [range, setRange] = useState<(typeof RANGES)[number]>(7);
  const [status, setStatus] = useState<string | null>(null);
  const data = useLiveQuery(async () => {
    const from = shiftDateKey(today, -29);
    const [planDays, meds, medLogs, weights, wellbeing, tolerance, extras] = await Promise.all([
      db.planDays.where('date').between(from, today, true, true).toArray(),
      db.medications.toArray(),
      db.medicationLogs.where('date').between(from, today, true, true).toArray(),
      db.weightLogs.orderBy('date').toArray(),
      db.wellbeingLogs.where('date').between(from, today, true, true).toArray(),
      db.toleranceLogs.where('date').between(from, today, true, true).toArray(),
      db.clinicalExtras.where('date').between(from, today, true, true).toArray(),
    ]);
    return { planDays, meds, medLogs, weights, wellbeing, tolerance, extras };
  }, [today]);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const text = data ? buildClinicalSummary({ days: range, today, nowMin, plan, ...data }) : '';
  const title = `Resumen KCALA para el médico · últimos ${range} días`;

  const footer = (
    <div className="space-y-2">
      <a className={`btn-primary w-full ${text ? '' : 'pointer-events-none opacity-50'}`} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
        <Send size={18} /> Enviar por WhatsApp 📲
      </a>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-secondary text-sm" disabled={!text} onClick={async () => setStatus((await copyText(text)) ? 'Resumen copiado.' : 'No se pudo copiar.')}>
          <ClipboardCopy size={16} /> Copiar
        </button>
        <button type="button" className="btn-secondary text-sm" disabled={!text} onClick={() => printText(title, text)}>
          <Printer size={16} /> Imprimir / PDF
        </button>
      </div>
    </div>
  );

  return (
    <BottomSheet open title="Resumen para el médico" onClose={onClose} footer={footer}>
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-charcoal p-1" role="tablist" aria-label="Período del resumen">
          {RANGES.map((d) => (
            <button key={d} type="button" role="tab" aria-selected={range === d} onClick={() => setRange(d)} className={`min-h-[44px] rounded-lg text-sm font-bold ${range === d ? 'bg-golden text-ink' : 'text-creamMuted'}`}>
              {d} días
            </button>
          ))}
        </div>
        <pre data-testid="doctor-summary" className="whitespace-pre-wrap break-words rounded-xl bg-charcoal p-3 font-sans text-sm leading-relaxed text-ink">
          {text || 'Preparando…'}
        </pre>
        {status && (
          <p role="status" className="text-center text-sm text-cream">
            {status}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------------------
// Guía clínica por grupos (tabla de la receta) e indicaciones personales
// ---------------------------------------------------------------------------

export function GuideCard({ plan }: { plan: NutritionistPlan }) {
  const [open, setOpen] = useState(false);
  const guide = plan.foodGuide ?? [];
  const p = plan.personal;
  const seasonings = guideSeasonings(plan);
  const goal = fluidGoal(plan);
  if (!guide.length && !plan.generalRules?.length && !p && !plan.proteinPortion && !seasonings.length) return null;
  const personal = [
    goal ? `Líquidos: ${goal.ml} ml por día ${goal.type === 'min' ? 'como MÍNIMO (meta a alcanzar)' : 'como MÁXIMO (tope)'}${p?.liquidsText ? ` — “${p.liquidsText}”` : ''}` : p?.liquidsText ? `Líquidos: “${p.liquidsText}”` : '',
    restrictionLabel(p?.potassium) ? `Potasio: ${restrictionLabel(p?.potassium)}` : '',
    restrictionLabel(p?.phosphorus) ? `Fósforo: ${restrictionLabel(p?.phosphorus)}` : '',
    p?.nextControl ? `Próximo control: ${p.nextControl}` : '',
    ...(p?.other ?? []),
  ].filter(Boolean);
  return (
    <section className="card space-y-3 p-4" aria-label="Tu guía médica">
      <h2 className="text-base font-bold text-cream">Tu guía médica 📋</h2>
      {plan.generalRules?.length ? (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-cream">
          {plan.generalRules.map((r) => (
            <li key={r} className="break-words">
              {r}
            </li>
          ))}
        </ol>
      ) : null}
      {personal.length > 0 && (
        <div className="rounded-xl bg-golden/15 px-3 py-2">
          <p className="text-xs font-bold uppercase tracking-wide text-accent">Tus indicaciones personales</p>
          <ul className="mt-1 space-y-0.5 text-sm text-cream">
            {personal.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan.proteinPortion && <p className="break-words text-sm text-cream">🍗 Porción de proteína: {plan.proteinPortion}</p>}
      {seasonings.length > 0 && <p className="break-words text-sm text-cream">🌿 Condimentos permitidos: {seasonings.join(', ')}</p>}
      {guide.length > 0 && (
        <div className="rounded-xl bg-surface">
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-h-[48px] w-full items-center justify-between gap-2 px-3 text-left text-sm font-bold text-cream">
            Ver tabla por grupos ({guide.length})<span className="text-creamMuted">{open ? '▲' : '▼'}</span>
          </button>
          {open && (
            <div className="space-y-3 border-t border-line p-3">
              {guide.map((g) => (
                <div key={g.group} aria-label={`Grupo ${g.group}`} className="space-y-1 text-sm">
                  <p className="font-bold text-cream">{g.group}</p>
                  {g.allowed.length > 0 && <p className="break-words text-cream">🟢 Mejor elección: {g.allowed.join(', ')}</p>}
                  {g.conditionalOrModeration.map((m) => (
                    <p key={m.food} className="break-words text-cream">
                      🟠 {m.food}
                      {m.condition ? `: ${m.condition}` : ''}
                    </p>
                  ))}
                  {g.avoid.length > 0 && <p className="break-words text-cream">🔴 Limitar o evitar: {g.avoid.map((a) => (a.reason ? `${a.food} (${a.reason})` : a.food)).join(', ')}</p>}
                  {g.note && <p className="break-words text-xs text-creamMuted">{g.note}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
