import { servingsFromPackage, STOCK_ALERT_SERVINGS } from '../../services/supplementStock';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, ImageUp, Loader2, PencilLine, Plus, Save, Trash2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { SupplementBenefits } from './SupplementBenefits';
import { db } from '../../db/database';
import { parseLocaleNumber, round1 } from '../../services/nutritionMath';
import { analyzeSupplementIngredients } from '../../services/supplementBenefitsData';
import { scanSupplementLabel, type SupplementDraft } from '../../services/supplementScanService';
import type { Supplement, SupplementCategory, SupplementIngredient } from '../../types/nutrition';

interface SupplementScannerModalProps {
  open: boolean;
  /** Suplemento a editar; null = nuevo. */
  initial: Supplement | null;
  /** Abrir directamente la cámara/galería (nuevo por foto) o el formulario (carga manual / edición). */
  startWithScan: boolean;
  apiKey?: string;
  sex: 'M' | 'F';
  onClose: () => void;
}

const CATEGORY_OPTIONS: { id: SupplementCategory; label: string }[] = [
  { id: 'creatina', label: 'Creatina' },
  { id: 'proteina', label: 'Proteína' },
  { id: 'vitaminas', label: 'Vitaminas' },
  { id: 'otro', label: 'Otro' },
];

const UNITS = ['g', 'mg', 'mcg', 'cápsula', 'comprimido', 'scoop', 'ml', 'gota', 'unidad'];

interface FormState {
  name: string;
  category: SupplementCategory;
  servingLabel: string;
  amount: string;
  unit: string;
  kcal: string;
  protein: string;
  carbs: string;
  fat: string;
  ingredients: SupplementIngredient[];
  addMacrosToDiary: boolean;
  /** Stock: contenido total del envase (en la unidad de la dosis) y tomas disponibles. */
  packageAmount: string;
  stock: string;
}

const blankForm: FormState = {
  name: '',
  category: 'vitaminas',
  servingLabel: '',
  amount: '1',
  unit: 'cápsula',
  kcal: '',
  protein: '',
  carbs: '',
  fat: '',
  ingredients: [],
  addMacrosToDiary: false,
  packageAmount: '',
  stock: '',
};

const str = (n?: number) => (n ? String(n).replace('.', ',') : '');

function formFrom(s: Supplement | SupplementDraft, addMacros?: boolean): FormState {
  const m = s.macrosPerServing;
  return {
    name: s.name,
    category: s.category ?? 'otro',
    servingLabel: s.servingLabel ?? '',
    amount: str(s.defaultAmount) || '1',
    unit: s.unit,
    kcal: str(m?.calories),
    protein: str(m?.protein),
    carbs: str(m?.carbs),
    fat: str(m?.fat),
    ingredients: (s.ingredients ?? []).map((i) => ({ name: i.name, amount: i.amount })),
    addMacrosToDiary: addMacros ?? ('addMacrosToDiary' in s ? !!s.addMacrosToDiary : !!m && s.category === 'proteina'),
    packageAmount: '',
    stock: 'stockServings' in s && s.stockServings != null ? String(s.stockServings) : '',
  };
}

export function SupplementScannerModal({ open, initial, startWithScan, apiKey, sex, onClose }: SupplementScannerModalProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'capture' | 'review'>('capture');
  const [form, setForm] = useState<FormState>(blankForm);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(initial ? formFrom(initial) : blankForm);
    setStep(initial || !startWithScan ? 'review' : 'capture');
    setNotice(null);
    setError(null);
    setBusy(false);
    setProgress('');
  }, [open, initial, startWithScan]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const result = await scanSupplementLabel(file, apiKey, setProgress);
      setForm(formFrom(result.draft));
      setNotice(result.notice ?? null);
      setStep('review');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setProgress('');
    }
  }

  const amount = parseLocaleNumber(form.amount);
  const macros = {
    calories: Math.round(parseLocaleNumber(form.kcal) || 0),
    protein: round1(parseLocaleNumber(form.protein) || 0),
    carbs: round1(parseLocaleNumber(form.carbs) || 0),
    fat: round1(parseLocaleNumber(form.fat) || 0),
  };
  const hasMacros = macros.calories > 0 || macros.protein > 0 || macros.carbs > 0 || macros.fat > 0;
  const canSave = form.name.trim().length > 0 && amount > 0;

  async function save() {
    if (!canSave) return;
    const ingredients = form.ingredients.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), amount: i.amount.trim() }));
    const analysis = analyzeSupplementIngredients(ingredients, sex);
    const data: Omit<Supplement, 'id' | 'createdAt' | 'active'> = {
      name: form.name.trim(),
      defaultAmount: round1(amount),
      unit: form.unit,
      category: form.category,
      servingLabel: form.servingLabel.trim() || `${round1(amount)} ${form.unit}`,
      ingredients: ingredients.map((i) => {
        const match = analysis.matches.find((m) => m.ingredientName === i.name);
        return match ? { ...i, benefitTag: match.nutrient.summaryTag, description: match.nutrient.benefits[0]?.text } : i;
      }),
      macrosPerServing: hasMacros ? macros : undefined,
      benefitsSummary: analysis.summary,
      addMacrosToDiary: hasMacros && form.addMacrosToDiary,
      // Vacío = no se lleva stock.
      stockServings: form.stock.trim() ? Math.max(0, Math.floor(parseLocaleNumber(form.stock) || 0)) : undefined,
    };
    if (initial?.id != null) await db.supplements.update(initial.id, data);
    else await db.supplements.add({ ...data, active: true, createdAt: Date.now() });
    onClose();
  }

  const updateIngredient = (idx: number, patch: Partial<SupplementIngredient>) =>
    set(
      'ingredients',
      form.ingredients.map((ing, i) => (i === idx ? { ...ing, ...patch } : ing)),
    );

  const title = initial ? 'Editar suplemento' : step === 'capture' ? 'Escanear suplemento' : 'Revisá el suplemento';

  return (
    <BottomSheet
      open={open}
      title={title}
      onClose={onClose}
      footer={
        step === 'review' ? (
          <button type="button" className="btn-primary w-full" disabled={!canSave} onClick={save}>
            <Save size={18} /> {initial ? 'Guardar cambios' : 'Guardar en mis suplementos'}
          </button>
        ) : undefined
      }
    >
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} />
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onFile} />

      {step === 'capture' && (
        <div className="space-y-3">
          <p className="text-sm text-creamMuted">
            Sacale una foto a la tabla de información nutricional del pote o frasco (creatina, proteína o vitaminas). Detectamos la porción, las macros y cada vitamina o
            mineral con su cantidad.
          </p>
          {busy ? (
            <div className="flex min-h-[120px] flex-col items-center justify-center gap-3 rounded-2xl border border-line text-golden" role="status">
              <Loader2 size={32} className="animate-spin" />
              <p className="text-sm text-cream">{progress || 'Procesando…'}</p>
            </div>
          ) : (
            <>
              <button type="button" className="btn-primary min-h-[56px] w-full text-base" onClick={() => cameraRef.current?.click()}>
                <Camera size={22} /> Sacar foto
              </button>
              <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={() => galleryRef.current?.click()}>
                <ImageUp size={20} /> Elegir de la galería
              </button>
              <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={() => setStep('review')}>
                <PencilLine size={20} /> Cargar a mano
              </button>
            </>
          )}
          {error && <p className="rounded-xl border border-[#D97706]/60 p-3 text-sm text-cream">{error}</p>}
          <p className="text-xs text-creamMuted">Lectura: {apiKey ? 'Gemini (IA) con respaldo offline' : 'lector offline (Tesseract)'}.</p>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          {notice && <p className="rounded-xl border border-[#D97706]/60 p-3 text-sm text-cream">{notice}</p>}

          <label className="block">
            <span className="field-label">Nombre</span>
            <input className="field" placeholder="Ej. Whey Protein, Creatina, Complejo B" value={form.name} onChange={(e) => set('name', e.target.value)} />
          </label>

          <div>
            <span className="field-label">Categoría</span>
            <div className="grid grid-cols-4 gap-1.5">
              {CATEGORY_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={form.category === c.id}
                  onClick={() => set('category', c.id)}
                  className={`chip min-h-[40px] justify-center px-1 text-xs ${form.category === c.id ? 'chip-on' : 'chip-off'}`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="field-label">Porción de la etiqueta</span>
            <input className="field" placeholder="Ej. 1 scoop (30g), 1 comprimido" value={form.servingLabel} onChange={(e) => set('servingLabel', e.target.value)} />
          </label>

          <div className="flex gap-2">
            <label className="w-24 shrink-0">
              <span className="field-label">Dosis</span>
              <input className="field" inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
            </label>
            <label className="min-w-0 flex-1">
              <span className="field-label">Unidad</span>
              <select className="field" value={form.unit} onChange={(e) => set('unit', e.target.value)}>
                {[...new Set([...UNITS, form.unit])].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="rounded-2xl border border-line p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Stock del envase (opcional)</legend>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0">
                <span className="field-label">Contenido total</span>
                <span className="relative block">
                  <input
                    className="field pr-16 tabular-nums"
                    inputMode="decimal"
                    placeholder="Ej. 300"
                    value={form.packageAmount}
                    onChange={(e) => {
                      const v = e.target.value;
                      set('packageAmount', v);
                      const n = servingsFromPackage(parseLocaleNumber(v), amount);
                      if (n > 0) set('stock', String(n));
                    }}
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 max-w-[56px] -translate-y-1/2 truncate text-xs text-creamMuted">{form.unit}</span>
                </span>
              </label>
              <label className="min-w-0">
                <span className="field-label">Tomas disponibles</span>
                <input className="field tabular-nums" inputMode="numeric" placeholder="Ej. 60" value={form.stock} onChange={(e) => set('stock', e.target.value.replace(/[^\d]/g, ''))} />
              </label>
            </div>
            <p className="mt-2 text-xs text-creamMuted">
              {form.stock.trim()
                ? `Cada toma marcada descuenta 1. Te avisamos cuando queden ${STOCK_ALERT_SERVINGS} o menos.`
                : 'Cargá el contenido del envase (se divide por la dosis) o directamente las tomas que te quedan.'}
            </p>
          </fieldset>

          <fieldset className="rounded-2xl border border-line p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Macros por dosis (opcional)</legend>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  ['kcal', 'Kcal'],
                  ['protein', 'Prot g'],
                  ['carbs', 'Carb g'],
                  ['fat', 'Grasa g'],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="min-w-0">
                  <span className="mb-1 block text-[11px] text-creamMuted">{label}</span>
                  <input className="field px-2 text-center" inputMode="decimal" value={form[k]} onChange={(e) => set(k, e.target.value)} />
                </label>
              ))}
            </div>
            <label className={`mt-3 flex min-h-[44px] items-center gap-3 text-sm ${hasMacros ? 'text-cream' : 'text-creamMuted'}`}>
              <input
                type="checkbox"
                className="h-6 w-6 shrink-0 accent-[#F5B700]"
                disabled={!hasMacros}
                checked={hasMacros && form.addMacrosToDiary}
                onChange={(e) => set('addMacrosToDiary', e.target.checked)}
              />
              Sumar estas macros al diario cuando lo marque como tomado
            </label>
          </fieldset>

          <fieldset className="space-y-2 rounded-2xl border border-line p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Vitaminas, minerales y activos</legend>
            {form.ingredients.length === 0 && <p className="text-sm text-creamMuted">Sin ingredientes cargados.</p>}
            {form.ingredients.map((ing, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  aria-label={`Ingrediente ${idx + 1}`}
                  className="field min-w-0 flex-1"
                  placeholder="Ej. Vitamina B12"
                  value={ing.name}
                  onChange={(e) => updateIngredient(idx, { name: e.target.value })}
                />
                <input
                  aria-label={`Cantidad del ingrediente ${idx + 1}`}
                  className="field w-24 shrink-0 px-2"
                  placeholder="2,4 mcg"
                  value={ing.amount}
                  onChange={(e) => updateIngredient(idx, { amount: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={`Quitar ${ing.name || 'ingrediente'}`}
                  onClick={() => set('ingredients', form.ingredients.filter((_, i) => i !== idx))}
                  className="flex h-12 w-10 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                >
                  <X size={18} />
                </button>
              </div>
            ))}
            <button type="button" className="btn-secondary w-full" onClick={() => set('ingredients', [...form.ingredients, { name: '', amount: '' }])}>
              <Plus size={18} /> Agregar ingrediente
            </button>
          </fieldset>

          <SupplementBenefits ingredients={form.ingredients.filter((i) => i.name.trim())} sex={sex} />

          {initial?.id != null && (
            <button
              type="button"
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-sm text-creamMuted hover:bg-surfaceHover"
              onClick={async () => {
                await db.supplements.update(initial.id!, { active: false });
                onClose();
              }}
            >
              <Trash2 size={16} /> Desactivar (se conserva el historial)
            </button>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
