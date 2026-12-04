import { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, FileText, Inbox, Loader2, PencilLine, Plus, Save, Trash2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { ClinicalDisclaimer } from './ClinicalDisclaimer';
import { askGeminiMedia, compressImageToBase64 } from '../../services/ocrService';
import { COOKING_METHODS, GROUP_LABELS, PRESCRIPTION_GEMINI_OPTIONS, isPlaceholder, PRESCRIPTION_PROMPT, blankPlan, classifyGroup, parsePrescription } from '../../services/planGenerator';
import { friendlyImportError, importClinicalShare, readClinicalShareFile } from '../../services/clinicalShare';
import { ClinicalShareActions } from './ClinicalShare';
import { savePlan } from '../../hooks/useClinical';
import { fluidGoal, splitFoods } from '../../services/foodGuide';
import { parseLocaleNumber } from '../../services/nutritionMath';
import type { AuthorizedSubstitution, CookingMethod, FoodGuideGroup, NutritionistPlan, ProcessingRule, PlanComponent, PlanGroup, PlanMeal } from '../../types/nutrition';

interface PlanWizardProps {
  open: boolean;
  apiKey?: string;
  /** Plan a editar (null = cargar uno nuevo). */
  initial: NutritionistPlan | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const MAX_PDF_BYTES = 15 * 1024 * 1024;
/** Fotos de la indicación: 1600 px y JPEG 0,88 para que se lea la letra chica o manuscrita. */
const PRESCRIPTION_IMAGE_PX = 1600;
const PRESCRIPTION_IMAGE_QUALITY = 0.88;

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });

/** Asistente: subir la indicación (PDF o fotos) o cargarla a mano, revisar y confirmar. */
export function PlanWizard({ open, apiKey, initial, onClose, onSaved }: PlanWizardProps) {
  const [step, setStep] = useState<'source' | 'loading' | 'review' | 'done'>('source');
  const [draft, setDraft] = useState<NutritionistPlan | null>(null);
  const [saved, setSaved] = useState<NutritionistPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const pdfRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setSaved(null);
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
    if (!apiKey) return setError('Leer PDF o fotos necesita la IA (opcional). Podés importar el plan que te mandó un familiar o cargarlo a mano.');
    if (!navigator.onLine) return setError('Sin conexión no se puede leer la indicación. Probá más tarde o cargala a mano.');
    setError(null);
    setStep('loading');
    try {
      let urls: string[];
      if (kind === 'pdf') {
        const pdf = files[0];
        if (pdf.type !== 'application/pdf') throw new Error('El archivo no es un PDF.');
        if (pdf.size > MAX_PDF_BYTES) throw new Error('El PDF pesa más de 15 MB. Probá sacándole fotos a las hojas.');
        urls = [await readAsDataUrl(pdf)];
      } else {
        urls = await Promise.all(files.slice(0, 8).map((f) => compressImageToBase64(f, 'longest', PRESCRIPTION_IMAGE_PX, PRESCRIPTION_IMAGE_QUALITY)));
      }
      // Nunca se rechaza una lectura: si no vinieron las 4 comidas se arma la plantilla y se va a la revisión editable.
      const result = parsePrescription(await askGeminiMedia(PRESCRIPTION_PROMPT, urls, apiKey, PRESCRIPTION_GEMINI_OPTIONS));
      setDraft(result.plan);
      setNotice(result.notice ?? null);
      setStep('review');
    } catch (err) {
      setError(`No se pudo leer la indicación: ${(err as Error).message}`);
      setStep('source');
    }
  }

  async function confirm() {
    if (!draft) return;
    const meals = draft.meals
      .map((m) => ({ ...m, label: m.label.trim(), components: m.components.filter((c) => c.label.trim() && !isPlaceholder(c.label)) }))
      .filter((m) => m.label && m.components.length);
    if (!draft.name.trim()) return setError('Poné un nombre al plan.');
    if (!meals.length) return setError('Completá al menos una comida con los alimentos que indica tu profesional.');
    setSaving(true);
    try {
      const allowed = (draft.allowed ?? []).map((p) => p.trim()).filter(Boolean);
      const final: NutritionistPlan = { ...draft, name: draft.name.trim(), meals, prohibited: draft.prohibited.map((p) => p.trim()).filter(Boolean), allowed };
      const id = await savePlan(final);
      onSaved(initial ? 'Plan actualizado' : 'Plan cargado: ya tenés tu menú de hoy');
      // Al guardar se ofrece mandárselo listo a un familiar.
      setSaved({ ...final, id });
      setError(null);
      setNotice(null);
      setStep('done');
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function importFromFamily(file: File | undefined) {
    if (!file) return;
    setError(null);
    setStep('loading');
    try {
      const { medsAdded, medsUpdated } = await importClinicalShare(await readClinicalShareFile(file));
      const meds = medsAdded + medsUpdated;
      onSaved(`Plan recibido ✅${meds ? ` con ${meds} medicamento${meds === 1 ? '' : 's'}` : ''}. Ya tenés tu menú de hoy.`);
      onClose();
    } catch (err) {
      setError(friendlyImportError(err));
      setStep('source');
    }
  }

  const footer =
    step === 'done' ? (
      <button type="button" className="btn-secondary w-full" onClick={onClose}>
        Listo
      </button>
    ) : step === 'review' && draft ? (
      <button type="button" className="btn-primary w-full" disabled={saving} onClick={confirm}>
        <Save size={18} /> {saving ? 'Guardando…' : 'Confirmar plan'}
      </button>
    ) : undefined;

  return (
    <BottomSheet open={open} title={initial ? 'Editar mi plan' : 'Cargar plan de tu profesional'} onClose={onClose} footer={footer}>
      <div className="space-y-4">
        {step === 'source' && (
          <>
            <ClinicalDisclaimer />
            {apiKey ? (
              <>
                <p className="text-sm text-creamMuted">Subí la indicación de tu médico o nutricionista. KCALA la lee y te muestra todo para revisar antes de guardar.</p>
                <button type="button" className="btn-primary min-h-[56px] w-full" onClick={() => pdfRef.current?.click()}>
                  <FileText size={20} /> Subir PDF
                </button>
                <button type="button" className="btn-secondary min-h-[56px] w-full" onClick={() => photosRef.current?.click()}>
                  <Camera size={20} /> Fotos de la indicación (1 o varias)
                </button>
              </>
            ) : (
              <p className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">
                ¿Un familiar te mandó tu plan? Importalo acá: <span className="font-bold">no hace falta ninguna clave</span> ni internet. Si no, cargalo a mano.
              </p>
            )}
            <button type="button" className={`${apiKey ? 'btn-secondary' : 'btn-primary'} min-h-[56px] w-full`} onClick={() => importRef.current?.click()}>
              <Inbox size={20} /> Importar plan recibido de un familiar
            </button>
            <button
              type="button"
              className="btn-secondary min-h-[56px] w-full"
              onClick={() => {
                setDraft(blankPlan());
                setNotice(null);
                setStep('review');
              }}
            >
              <PencilLine size={20} /> Cargar a mano
            </button>
            <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void read(f, 'pdf'); }} />
            <input ref={photosRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void read(f, 'fotos'); }} />
            <input ref={importRef} type="file" accept="application/json,.json" className="hidden" aria-label="Archivo del plan recibido" data-testid="import-plan-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void importFromFamily(f); }} />
            <p className="text-xs text-creamMuted">
              {apiKey
                ? 'El PDF o las fotos se envían a Gemini (Google) con tu clave sólo para leerlos; no se guardan en KCALA.'
                : 'Si tu familiar te mandó un enlace por WhatsApp, tocalo: el plan se carga solo. Leer PDF o fotos con IA es opcional y se activa en Perfil.'}
            </p>
          </>
        )}

        {step === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-10 text-center" role="status">
            <Loader2 size={32} className="animate-spin text-golden" />
            <p className="text-sm text-cream">Leyendo el plan…</p>
            <p className="text-xs text-creamMuted">Puede tardar unos segundos.</p>
          </div>
        )}

        {step === 'review' && draft && (
          <>
            <p className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">Revisá y corregí todo antes de confirmar: es lo que vas a seguir cada día.</p>
            {notice && (
              <p role="status" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
                {notice}
              </p>
            )}
            <PlanEditor value={draft} onChange={setDraft} />
          </>
        )}

        {step === 'done' && saved && (
          <>
            <p className="flex items-start gap-2 rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-golden" /> Plan guardado. ¿Se lo querés mandar listo a un familiar?
            </p>
            <ClinicalShareActions plan={saved} />
          </>
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}

const GROUP_IDS = Object.keys(GROUP_LABELS) as PlanGroup[];
const numText = (n?: number) => (n ? String(n) : '');
const toNum = (t: string) => {
  const n = parseLocaleNumber(t);
  return n > 0 ? Math.round(n) : undefined;
};

/** Editor del plan: límites, prohibidos y comidas con gramos exactos. */
function PlanEditor({ value: p, onChange }: { value: NutritionistPlan; onChange: (p: NutritionistPlan) => void }) {
  const [newProhibited, setNewProhibited] = useState('');
  const set = (patch: Partial<NutritionistPlan>) => onChange({ ...p, ...patch });
  const setMeal = (i: number, patch: Partial<PlanMeal>) => set({ meals: p.meals.map((m, k) => (k === i ? { ...m, ...patch } : m)) });
  const setComp = (i: number, j: number, patch: Partial<PlanComponent>) =>
    setMeal(i, { components: p.meals[i].components.map((c, k) => (k === j ? { ...c, ...patch } : c)) });
  const addProhibited = () => {
    const t = newProhibited.trim();
    if (t && !p.prohibited.some((x) => x.toLowerCase() === t.toLowerCase())) set({ prohibited: [...p.prohibited, t] });
    setNewProhibited('');
  };

  const fluidType = fluidGoal(p)?.type ?? p.fluidTargetType ?? 'max';
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="field-label">Nombre del plan</span>
        <input className="field" value={p.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="block">
        <span className="field-label">Diagnóstico / motivo (opcional)</span>
        <input className="field" value={p.diagnosis ?? ''} onChange={(e) => set({ diagnosis: e.target.value || undefined })} placeholder="Ej. Hipertensión" />
      </label>

      <fieldset className="space-y-3 rounded-2xl border border-line p-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Topes diarios</legend>
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className="field-label">Sodio máx. (mg)</span>
            <input className="field tabular-nums" inputMode="numeric" value={numText(p.sodiumMg)} onChange={(e) => set({ sodiumMg: toNum(e.target.value) })} placeholder="—" />
          </label>
          <label className="block min-w-0">
            <span className="field-label">Líquidos (ml/día)</span>
            <input
              className="field tabular-nums"
              inputMode="numeric"
              value={numText(fluidGoal(p)?.ml)}
              onChange={(e) => {
                const n = toNum(e.target.value);
                set(fluidType === 'min' ? { minLiquidsMl: n, maxLiquidsMl: undefined, fluidTargetType: 'min' } : { maxLiquidsMl: n, minLiquidsMl: undefined, fluidTargetType: 'max' });
              }}
              placeholder="—"
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="La cifra de líquidos es">
          {(['min', 'max'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={fluidType === t}
              className={`min-h-[44px] rounded-lg px-1 text-sm font-bold ${fluidType === t ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
              onClick={() => {
                const ml = fluidGoal(p)?.ml;
                set(t === 'min' ? { minLiquidsMl: ml, maxLiquidsMl: undefined, fluidTargetType: 'min' } : { maxLiquidsMl: ml, minLiquidsMl: undefined, fluidTargetType: 'max' });
              }}
            >
              {t === 'min' ? 'Mínimo (meta)' : 'Máximo (tope)'}
            </button>
          ))}
        </div>
        {p.personal?.liquidsText && <p className="break-words text-xs text-creamMuted">La receta dice: “{p.personal.liquidsText}”.</p>}
        <label className="flex min-h-[44px] items-center justify-between gap-3">
          <span className="text-sm font-semibold text-cream">Sin sal agregada</span>
          <input type="checkbox" className="h-6 w-6 accent-[#F5B700]" checked={p.noAddedSalt} onChange={(e) => set({ noAddedSalt: e.target.checked })} />
        </label>
        <div>
          <span className="field-label">Cocción permitida (ninguna marcada = sin límite)</span>
          <div className="flex flex-wrap gap-2">
            {COOKING_METHODS.map((m) => {
              const on = p.cookingMethods?.includes(m) ?? false;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={on}
                  className={`chip min-h-[44px] ${on ? 'chip-on' : 'chip-off'}`}
                  onClick={() => {
                    const next = on ? (p.cookingMethods ?? []).filter((x) => x !== m) : [...(p.cookingMethods ?? []), m];
                    set({ cookingMethods: next.length ? next : undefined });
                  }}
                >
                  {m.charAt(0).toUpperCase() + m.slice(1)}
                </button>
              );
            })}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-2 rounded-2xl border border-line p-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Alimentos prohibidos ({p.prohibited.length})</legend>
        <div className="flex flex-wrap gap-2">
          {p.prohibited.map((t) => (
            <span key={t} className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 pl-3 pr-1 text-sm text-cream">
              {t}
              <button type="button" aria-label={`Quitar ${t}`} className="flex h-8 w-8 items-center justify-center rounded-full text-creamMuted" onClick={() => set({ prohibited: p.prohibited.filter((x) => x !== t) })}>
                <X size={14} />
              </button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            aria-label="Nuevo alimento prohibido"
            className="field min-w-0 flex-1"
            placeholder="Ej. embutidos"
            value={newProhibited}
            onChange={(e) => setNewProhibited(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addProhibited())}
          />
          <button type="button" className="btn-secondary shrink-0" onClick={addProhibited}>
            <Plus size={16} /> Sumar
          </button>
        </div>
      </fieldset>

      {p.foodGuide?.length ? <GuideReview plan={p} onChange={set} /> : null}

      <AllowedList value={p.allowed ?? []} onChange={(allowed) => set({ allowed })} />

      <AllowedList
        value={p.allowedSeasonings ?? []}
        onChange={(v) => set({ allowedSeasonings: v.length ? v : undefined })}
        legend="Condimentos permitidos"
        placeholder="Ej. limón"
        inputLabel="Nuevo condimento permitido"
      />

      <SubstitutionsEditor value={p.authorizedSubstitutions ?? []} onChange={(v) => set({ authorizedSubstitutions: v.length ? v : undefined })} />

      <ProcessingEditor value={p.processingRules ?? []} onChange={(v) => set({ processingRules: v.length ? v : undefined })} />

      {p.meals.map((m, i) => (
        <fieldset key={m.id} className="space-y-2 rounded-2xl border border-line p-3">
          <legend className="sr-only">{m.label}</legend>
          <div className="grid grid-cols-[1fr_96px_44px] gap-2">
            <input aria-label="Nombre de la comida" className="field min-w-0 font-bold" value={m.label} onChange={(e) => setMeal(i, { label: e.target.value })} />
            <input aria-label={`Hora de ${m.label}`} type="time" className="field px-2" value={m.time ?? ''} onChange={(e) => setMeal(i, { time: e.target.value || undefined })} />
            <button type="button" aria-label={`Quitar ${m.label}`} className="flex h-11 w-11 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover" onClick={() => set({ meals: p.meals.filter((_, k) => k !== i) })}>
              <Trash2 size={18} />
            </button>
          </div>
          <ul className="space-y-2">
            {m.components.map((c, j) => (
              <li key={j} className="space-y-1.5 rounded-xl bg-surfaceHover p-2">
                <div className="grid grid-cols-[1fr_64px_56px_36px] gap-1.5">
                  <select aria-label="Grupo" className="field min-w-0 px-2 text-sm" value={c.group} onChange={(e) => setComp(i, j, { group: e.target.value as PlanGroup })}>
                    {GROUP_IDS.map((g) => (
                      <option key={g} value={g}>
                        {GROUP_LABELS[g]}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={`Cantidad de ${c.label || 'componente'}`}
                    className="field px-2 text-center tabular-nums"
                    inputMode="numeric"
                    value={numText(c.ml ?? c.grams)}
                    onChange={(e) => (c.ml != null ? setComp(i, j, { ml: toNum(e.target.value) }) : setComp(i, j, { grams: toNum(e.target.value) }))}
                    placeholder="—"
                  />
                  <select
                    aria-label="Unidad"
                    className="field px-1 text-sm"
                    value={c.ml != null ? 'ml' : 'g'}
                    onChange={(e) => {
                      const amount = c.ml ?? c.grams;
                      setComp(i, j, e.target.value === 'ml' ? { ml: amount ?? 0, grams: undefined } : { grams: amount, ml: undefined });
                    }}
                  >
                    <option value="g">g</option>
                    <option value="ml">ml</option>
                  </select>
                  <button type="button" aria-label="Quitar componente" className="flex h-11 w-9 items-center justify-center rounded-xl text-creamMuted" onClick={() => setMeal(i, { components: m.components.filter((_, k) => k !== j) })}>
                    <X size={16} />
                  </button>
                </div>
                <input
                  aria-label="Descripción"
                  className="field text-sm"
                  value={isPlaceholder(c.label) ? '' : c.label}
                  placeholder={isPlaceholder(c.label) ? 'A completar según tu indicación' : 'Ej. Carne magra'}
                  onChange={(e) => setComp(i, j, { label: e.target.value, ...(c.group === 'otro' ? { group: classifyGroup(e.target.value) } : {}) })}
                />
                <input
                  aria-label="Opciones permitidas"
                  className="field text-sm"
                  value={(c.options ?? []).join(', ')}
                  placeholder="Opciones permitidas (opcional, con comas)"
                  onChange={(e) => {
                    const options = e.target.value.split(',').map((x) => x.trimStart());
                    setComp(i, j, { options: options.some((x) => x.trim()) ? options : undefined });
                  }}
                />
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary w-full text-sm" onClick={() => setMeal(i, { components: [...m.components, { group: 'otro', label: '', grams: undefined }] })}>
            <Plus size={16} /> Componente
          </button>
          <label className="block">
            <span className="field-label">Preparación del profesional (opcional, un paso por renglón)</span>
            <textarea
              className="field min-h-[72px] py-2 text-sm"
              value={m.cookingStepsSource === 'profesional' ? (m.cookingSteps ?? []).join('\n') : ''}
              placeholder="Vacío: KCALA arma los pasos sólo con los alimentos de esta comida."
              onChange={(e) => {
                const lines = e.target.value.split('\n');
                setMeal(i, lines.some((x) => x.trim()) ? { cookingSteps: lines, cookingStepsSource: 'profesional' } : { cookingSteps: undefined, cookingStepsSource: undefined });
              }}
            />
          </label>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn-secondary w-full"
        onClick={() => set({ meals: [...p.meals, { id: `m${Date.now()}`, label: 'Colación', components: [{ group: 'otro', label: '' }] }] })}
      >
        <Plus size={18} /> Agregar comida o colación
      </button>
      <label className="block">
        <span className="field-label">Notas del profesional (opcional)</span>
        <textarea className="field min-h-[80px]" value={p.notes ?? ''} onChange={(e) => set({ notes: e.target.value || undefined })} />
      </label>
    </div>
  );
}

/** Alimentos permitidos expresamente por la indicación (editable, como los prohibidos). */
function AllowedList({
  value,
  onChange,
  legend = 'Alimentos permitidos',
  placeholder = 'Ej. pollo sin piel',
  inputLabel = 'Nuevo alimento permitido',
}: {
  value: string[];
  onChange: (v: string[]) => void;
  legend?: string;
  placeholder?: string;
  inputLabel?: string;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (t && !value.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...value, t]);
    setText('');
  };
  return (
    <fieldset className="space-y-2 rounded-2xl border border-line p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">
        {legend} ({value.length})
      </legend>
      <div className="flex flex-wrap gap-2">
        {value.map((t) => (
          <span key={t} className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-golden/40 bg-golden/10 pl-3 pr-1 text-sm text-cream">
            {t}
            <button type="button" aria-label={`Quitar ${t}`} className="flex h-8 w-8 items-center justify-center rounded-full text-creamMuted" onClick={() => onChange(value.filter((x) => x !== t))}>
              <X size={14} />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          aria-label={inputLabel}
          className="field min-w-0 flex-1"
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
        />
        <button type="button" className="btn-secondary shrink-0" onClick={add}>
          <Plus size={16} /> Sumar
        </button>
      </div>
    </fieldset>
  );
}

/**
 * Reemplazos autorizados por el profesional ("100 g de pollo = 100 g de merluza"). Son las ÚNICAS opciones que
 * ofrece "Cambiar por equivalente del médico" en Hoy.
 */
function SubstitutionsEditor({ value, onChange }: { value: AuthorizedSubstitution[]; onChange: (v: AuthorizedSubstitution[]) => void }) {
  const empty = { from: '', fromG: '', to: '', toG: '' };
  const [d, setD] = useState(empty);
  const add = () => {
    const from = d.from.trim();
    const to = d.to.trim();
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) return;
    onChange([...value, { from, fromGrams: toNum(d.fromG), to, toGrams: toNum(d.toG) }]);
    setD(empty);
  };
  const g = (n?: number, ml?: number) => (ml ? ` ${ml} ml` : n ? ` ${n} g` : '');
  return (
    <fieldset className="space-y-2 rounded-2xl border border-line p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Reemplazos autorizados ({value.length})</legend>
      <p className="text-xs text-creamMuted">Sólo los que escribió tu profesional (ej. "100 g de pollo = 100 g de merluza").</p>
      {value.length > 0 && (
        <ul className="space-y-1">
          {value.map((s, k) => (
            <li key={k} className="flex items-center gap-2 rounded-xl bg-surfaceHover pl-3 text-sm text-cream">
              <span className="min-w-0 flex-1 break-words py-2">
                {s.from}
                {g(s.fromGrams, s.fromMl)} ⇄ {s.to}
                {g(s.toGrams, s.toMl)}
              </span>
              <button type="button" aria-label={`Quitar reemplazo ${s.from} por ${s.to}`} className="flex h-11 w-11 shrink-0 items-center justify-center text-creamMuted" onClick={() => onChange(value.filter((_, i) => i !== k))}>
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-[1fr_80px] gap-2">
        <input aria-label="Alimento original" className="field min-w-0" placeholder="Ej. pollo" value={d.from} onChange={(e) => setD({ ...d, from: e.target.value })} />
        <input aria-label="Gramos del original" className="field tabular-nums" inputMode="numeric" placeholder="g" value={d.fromG} onChange={(e) => setD({ ...d, fromG: e.target.value })} />
        <input aria-label="Equivalente autorizado" className="field min-w-0" placeholder="Ej. merluza" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} />
        <input aria-label="Gramos del equivalente" className="field tabular-nums" inputMode="numeric" placeholder="g" value={d.toG} onChange={(e) => setD({ ...d, toG: e.target.value })} />
      </div>
      <button type="button" className="btn-secondary w-full" disabled={!d.from.trim() || !d.to.trim()} onClick={add}>
        <Plus size={16} /> Sumar reemplazo
      </button>
    </fieldset>
  );
}

const PROCESSING_FLAGS: { key: 'peel' | 'removeSeeds' | 'smallCuts' | 'soak' | 'boilDiscard' | 'doubleBoil'; label: string }[] = [
  { key: 'peel', label: 'Pelar' },
  { key: 'removeSeeds', label: 'Quitar semillas' },
  { key: 'smallCuts', label: 'Cortar chico' },
  { key: 'soak', label: 'Remojo previo' },
  { key: 'boilDiscard', label: 'Hervir y tirar el agua' },
  { key: 'doubleBoil', label: 'Doble hervor' },
];
const AVOID: { m: CookingMethod; label: string }[] = [
  { m: 'al vapor', label: 'Vapor' },
  { m: 'al horno', label: 'Horno' },
  { m: 'a la plancha', label: 'Plancha' },
];

/**
 * Procesamiento obligatorio por alimento (dieta renal / baja en potasio): lo que leyó KCALA de la indicación, para revisar
 * y corregir antes de guardar. Sólo lo que dice el profesional.
 */
function ProcessingEditor({ value, onChange }: { value: ProcessingRule[]; onChange: (v: ProcessingRule[]) => void }) {
  const update = (k: number, patch: Partial<ProcessingRule>) => onChange(value.map((r, i) => (i === k ? { ...r, ...patch } : r)));
  return (
    <fieldset className="space-y-3 rounded-2xl border border-line p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Procesamiento especial ({value.length})</legend>
      <p className="text-xs text-creamMuted">Sólo si tu médico lo indica (ej. dieta renal: pelar, cortar chico, hervir y tirar el agua de cocción).</p>
      {value.map((r, k) => (
        <ProcessingRow key={`${k}-${r.foods.join('|')}`} rule={r} onChange={(patch) => update(k, patch)} onRemove={() => onChange(value.filter((_, i) => i !== k))} />
      ))}
      <button type="button" className="btn-secondary w-full" onClick={() => onChange([...value, { foods: [] }])}>
        <Plus size={16} /> Sumar regla de procesamiento
      </button>
    </fieldset>
  );
}

function ProcessingRow({ rule, onChange, onRemove }: { rule: ProcessingRule; onChange: (p: Partial<ProcessingRule>) => void; onRemove: () => void }) {
  const [foods, setFoods] = useState(rule.foods.join(', '));
  const commit = () => onChange({ foods: foods.split(/,|;/).map((f) => f.trim()).filter(Boolean) });
  return (
    <div className="space-y-2 rounded-xl bg-surfaceHover p-2" aria-label={`Procesamiento de ${rule.foods.join(', ') || 'alimentos'}`}>
      <div className="flex gap-2">
        <input aria-label="Alimentos a los que se aplica" className="field min-w-0 flex-1" placeholder="Ej. papa, batata, tomate" value={foods} onChange={(e) => setFoods(e.target.value)} onBlur={commit} />
        <button type="button" aria-label="Quitar regla" className="flex h-11 w-11 shrink-0 items-center justify-center text-creamMuted" onClick={onRemove}>
          <X size={16} />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {PROCESSING_FLAGS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={!!rule[key]} className={`chip min-h-[44px] ${rule[key] ? 'chip-on' : 'chip-off'}`} onClick={() => onChange({ [key]: !rule[key] || undefined, ...(key === 'doubleBoil' && !rule.doubleBoil ? { boilDiscard: true } : {}) })}>
            {label}
          </button>
        ))}
      </div>
      {rule.soak && (
        <label className="flex items-center gap-2 text-sm text-cream">
          Horas de remojo
          <input className="field w-20 tabular-nums" inputMode="numeric" placeholder="—" value={numText(rule.soakHours)} onChange={(e) => onChange({ soakHours: toNum(e.target.value) })} />
        </label>
      )}
      <div>
        <span className="field-label">No cocinar así</span>
        <div className="flex flex-wrap gap-2">
          {AVOID.map(({ m, label }) => {
            const on = rule.avoidMethods?.includes(m) ?? false;
            return (
              <button key={m} type="button" aria-pressed={on} className={`chip min-h-[44px] ${on ? 'chip-on' : 'chip-off'}`} onClick={() => { const next = on ? (rule.avoidMethods ?? []).filter((x) => x !== m) : [...(rule.avoidMethods ?? []), m]; onChange({ avoidMethods: next.length ? next : undefined }); }}>
                {label}
              </button>
            );
          })}
          <button type="button" aria-pressed={!!rule.avoidMicrowave} className={`chip min-h-[44px] ${rule.avoidMicrowave ? 'chip-on' : 'chip-off'}`} onClick={() => onChange({ avoidMicrowave: !rule.avoidMicrowave || undefined })}>
            Microondas
          </button>
        </div>
      </div>
      {rule.text && <p className="break-words text-xs text-creamMuted">Indicación: “{rule.text}”</p>}
    </div>
  );
}

/**
 * Tabla de la guía por grupos tal como se leyó: se revisa y se puede quitar lo que esté mal leído. Lo "Con moderación"
 * no entra en los platos salvo que la persona lo active acá.
 */
function GuideReview({ plan, onChange }: { plan: NutritionistPlan; onChange: (patch: Partial<NutritionistPlan>) => void }) {
  const guide = plan.foodGuide ?? [];
  // Quitar un ítem de la tabla también lo saca de la lista blanca o negra que salió de él.
  const setGroup = (k: number, g: FoodGuideGroup, extra: Partial<NutritionistPlan> = {}) => onChange({ foodGuide: guide.map((x, i) => (i === k ? g : x)), ...extra });
  const without = (list: string[], item: string) => {
    const drop = new Set(splitFoods(item).map((f) => f.toLowerCase()));
    return list.filter((x) => !drop.has(x.toLowerCase()));
  };
  const hasModeration = guide.some((g) => g.conditionalOrModeration.length);
  const chip = (label: string, onRemove: () => void, tone: string) => (
    <span key={label} className={`inline-flex min-h-[36px] max-w-full items-center gap-1 rounded-full border pl-3 pr-1 text-sm text-cream ${tone}`}>
      <span className="min-w-0 break-words">{label}</span>
      <button type="button" aria-label={`Quitar ${label}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-creamMuted" onClick={onRemove}>
        <X size={14} />
      </button>
    </span>
  );
  return (
    <fieldset className="space-y-3 rounded-2xl border border-line p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Guía por grupos ({guide.length})</legend>
      <p className="text-xs text-creamMuted">🟢 Mejor elección arma tus platos. 🟠 Con moderación y 🔴 Limitar o evitar quedan fuera.</p>
      {guide.map((g, k) => (
        <div key={g.group} className="space-y-1.5 rounded-xl bg-surfaceHover p-2" aria-label={`Grupo ${g.group}`}>
          <p className="text-sm font-bold text-cream">{g.group}</p>
          <div className="flex flex-wrap gap-1.5">
            {g.allowed.map((a) =>
              chip(`🟢 ${a}`, () => setGroup(k, { ...g, allowed: g.allowed.filter((x) => x !== a) }, { allowed: without(plan.allowed ?? [], a) }), 'border-emerald-400/50 bg-emerald-500/10'),
            )}
            {g.conditionalOrModeration.map((m) =>
              chip(`🟠 ${m.food}${m.condition ? `: ${m.condition}` : ''}`, () => setGroup(k, { ...g, conditionalOrModeration: g.conditionalOrModeration.filter((x) => x !== m) }), 'border-orange-400/50 bg-orange-500/10'),
            )}
            {g.avoid.map((a) =>
              chip(`🔴 ${a.food}${a.reason ? ` (${a.reason})` : ''}`, () => setGroup(k, { ...g, avoid: g.avoid.filter((x) => x !== a) }, { prohibited: without(plan.prohibited, a.food) }), 'border-red-500/40 bg-red-500/10'),
            )}
          </div>
        </div>
      ))}
      {hasModeration && (
        <label className="flex min-h-[44px] items-center justify-between gap-3">
          <span className="text-sm font-semibold text-cream">Sumar a los platos lo "Con moderación" (con su condición)</span>
          <input type="checkbox" className="h-6 w-6 shrink-0 accent-[#F5B700]" checked={!!plan.includeModeration} onChange={(e) => onChange({ includeModeration: e.target.checked || undefined })} />
        </label>
      )}
    </fieldset>
  );
}
