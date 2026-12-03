import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Camera, FileText, Loader2, PencilLine, Plus, Save, Trash2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { askGeminiMedia, compressImageToBase64 } from '../../services/ocrService';
import { ROUTINE_PROMPT, blankDay, blankExercise, blankRoutine, moveExercise, routineFromAi, saveRoutine, sortedExercises } from '../../services/routineService';
import type { RoutineDay, RoutineExercise, WorkoutRoutine } from '../../types/nutrition';

interface RoutineWizardProps {
  open: boolean;
  apiKey?: string;
  initial: WorkoutRoutine | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const MAX_PDF_BYTES = 15 * 1024 * 1024;
const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });

/** Cargar la rutina (PDF, fotos o a mano), revisar y editar antes de guardar. */
export function RoutineWizard({ open, apiKey, initial, onClose, onSaved }: RoutineWizardProps) {
  const [step, setStep] = useState<'source' | 'loading' | 'review'>('source');
  const [draft, setDraft] = useState<WorkoutRoutine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pdfRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (initial) {
      setDraft(structuredClone(initial));
      setStep('review');
    } else {
      setDraft(null);
      setStep('source');
    }
  }, [open, initial]);

  async function read(files: File[], kind: 'pdf' | 'fotos') {
    if (!files.length) return;
    if (!apiKey) return setError('Para leer la rutina hace falta la API Key de Gemini (Perfil → Escáner con IA). Mientras tanto, cargala a mano.');
    if (!navigator.onLine) return setError('Sin conexión no se puede leer la rutina. Probá más tarde o cargala a mano.');
    setError(null);
    setStep('loading');
    try {
      let urls: string[];
      if (kind === 'pdf') {
        const pdf = files[0];
        if (pdf.type !== 'application/pdf') throw new Error('El archivo no es un PDF.');
        if (pdf.size > MAX_PDF_BYTES) throw new Error('El PDF pesa más de 15 MB. Probá con capturas.');
        urls = [await readAsDataUrl(pdf)];
      } else {
        urls = await Promise.all(files.slice(0, 8).map((f) => compressImageToBase64(f, 'longest', 1280)));
      }
      const r = routineFromAi(await askGeminiMedia(ROUTINE_PROMPT, urls, apiKey), kind);
      if (!r.days.length) throw new Error('No se encontraron ejercicios. Revisá que se lea bien o cargala a mano.');
      setDraft(r);
      setStep('review');
    } catch (err) {
      setError(`No se pudo leer la rutina: ${(err as Error).message}`);
      setStep('source');
    }
  }

  async function confirm() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      await saveRoutine(draft);
      onSaved(initial ? 'Rutina actualizada' : 'Rutina guardada: elegí el día y cargá tus pesos');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const setDay = (di: number, fn: (d: RoutineDay) => RoutineDay) => setDraft((r) => (r ? { ...r, days: r.days.map((d, k) => (k === di ? fn(d) : d)) } : r));
  const setExercise = (di: number, id: string, patch: Partial<RoutineExercise>) =>
    setDay(di, (d) => ({ ...d, exercises: d.exercises.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));

  const footer =
    step === 'review' && draft ? (
      <button type="button" className="btn-primary w-full" disabled={saving} onClick={confirm}>
        <Save size={18} /> {saving ? 'Guardando…' : 'Guardar rutina'}
      </button>
    ) : undefined;

  return (
    <BottomSheet open={open} title={initial ? 'Editar rutina' : 'Cargar mi rutina'} onClose={onClose} footer={footer}>
      <div className="space-y-4">
        <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" aria-label="PDF de la rutina" onChange={(e) => read([...(e.target.files ?? [])], 'pdf')} />
        <input ref={photosRef} type="file" accept="image/*" multiple className="hidden" aria-label="Fotos de la rutina" onChange={(e) => read([...(e.target.files ?? [])], 'fotos')} />
        {error && (
          <p className="rounded-xl border border-amber-600/60 bg-charcoal p-3 text-sm text-cream" role="alert">
            {error}
          </p>
        )}

        {step === 'source' && (
          <>
            <p className="text-sm text-creamMuted">Subí la rutina de tu instructor. KCALA respeta el orden de la hoja y te deja revisar todo antes de guardar.</p>
            <button type="button" className="btn-primary min-h-[56px] w-full" onClick={() => pdfRef.current?.click()}>
              <FileText size={20} /> Subir PDF
            </button>
            <button type="button" className="btn-secondary min-h-[56px] w-full" onClick={() => photosRef.current?.click()}>
              <Camera size={20} /> Fotos o capturas (1 o varias)
            </button>
            <button
              type="button"
              className="btn-secondary min-h-[56px] w-full"
              onClick={() => {
                setDraft(blankRoutine());
                setStep('review');
              }}
            >
              <PencilLine size={20} /> Crear a mano
            </button>
          </>
        )}

        {step === 'loading' && (
          <p className="flex items-center justify-center gap-2 py-10 text-cream" role="status">
            <Loader2 size={20} className="animate-spin text-golden" /> Leyendo la rutina…
          </p>
        )}

        {step === 'review' && draft && (
          <>
            <label className="block">
              <span className="field-label">Nombre de la rutina</span>
              <input className="field w-full" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            {draft.days.map((d, di) => {
              const list = sortedExercises(d);
              return (
                <section key={d.id} className="space-y-2 rounded-2xl border border-line p-3" aria-label={d.dayName || `Día ${di + 1}`}>
                  <div className="flex items-end gap-2">
                    <label className="min-w-0 flex-1">
                      <span className="field-label">Día {di + 1}</span>
                      <input className="field w-full" value={d.dayName} onChange={(e) => setDay(di, (x) => ({ ...x, dayName: e.target.value }))} />
                    </label>
                    <button
                      type="button"
                      aria-label={`Quitar ${d.dayName || `día ${di + 1}`}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                      onClick={() => setDraft({ ...draft, days: draft.days.filter((_, k) => k !== di) })}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                  <ol className="space-y-2">
                    {list.map((e, ei) => (
                      <li key={e.id} className="space-y-2 rounded-xl bg-charcoal p-2">
                        <div className="flex items-center gap-1">
                          <span className="w-6 shrink-0 text-center text-xs font-bold text-golden tabular-nums">{ei + 1}</span>
                          <input
                            className="field min-w-0 flex-1"
                            placeholder="Ejercicio"
                            aria-label={`Ejercicio ${ei + 1}`}
                            value={e.name}
                            onChange={(ev) => setExercise(di, e.id, { name: ev.target.value })}
                          />
                        </div>
                        <div className="flex items-end gap-1.5">
                          <label className="w-14 shrink-0">
                            <span className="field-label">Series</span>
                            <input
                              className="field w-full px-2"
                              inputMode="numeric"
                              value={String(e.sets)}
                              onChange={(ev) => setExercise(di, e.id, { sets: parseInt(ev.target.value.replace(/\D/g, '') || '0', 10) })}
                            />
                          </label>
                          <label className="min-w-0 flex-1">
                            <span className="field-label">Reps</span>
                            <input className="field w-full px-2" value={e.reps} onChange={(ev) => setExercise(di, e.id, { reps: ev.target.value })} />
                          </label>
                          <label className="w-16 shrink-0">
                            <span className="field-label">Pausa s</span>
                            <input
                              className="field w-full px-2"
                              inputMode="numeric"
                              value={e.restSeconds != null ? String(e.restSeconds) : ''}
                              onChange={(ev) => {
                                const v = parseInt(ev.target.value.replace(/\D/g, ''), 10);
                                setExercise(di, e.id, { restSeconds: Number.isFinite(v) ? v : undefined });
                              }}
                            />
                          </label>
                        </div>
                        <input
                          className="field w-full text-sm"
                          placeholder="Notas (opcional)"
                          aria-label={`Notas del ejercicio ${ei + 1}`}
                          value={e.notes ?? ''}
                          onChange={(ev) => setExercise(di, e.id, { notes: ev.target.value || undefined })}
                        />
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" aria-label="Subir" disabled={ei === 0} className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-creamMuted disabled:opacity-30" onClick={() => setDay(di, (x) => moveExercise(x, ei, ei - 1))}>
                            <ArrowUp size={18} />
                          </button>
                          <button type="button" aria-label="Bajar" disabled={ei === list.length - 1} className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-creamMuted disabled:opacity-30" onClick={() => setDay(di, (x) => moveExercise(x, ei, ei + 1))}>
                            <ArrowDown size={18} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Quitar ${e.name || `ejercicio ${ei + 1}`}`}
                            className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-creamMuted"
                            onClick={() => setDay(di, (x) => ({ ...x, exercises: sortedExercises(x).filter((y) => y.id !== e.id).map((y, k) => ({ ...y, orderIndex: k })) }))}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                  <button type="button" className="btn-secondary w-full text-sm" onClick={() => setDay(di, (x) => ({ ...x, exercises: [...x.exercises, blankExercise(x.exercises.length)] }))}>
                    <Plus size={16} /> Agregar ejercicio
                  </button>
                </section>
              );
            })}
            <button type="button" className="btn-secondary w-full" onClick={() => setDraft({ ...draft, days: [...draft.days, blankDay(draft.days.length + 1)] })}>
              <Plus size={18} /> Agregar día
            </button>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
