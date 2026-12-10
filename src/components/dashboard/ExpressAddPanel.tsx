import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Mic, Plus, Sparkles } from 'lucide-react';
import { db } from '../../db/database';
import { askGeminiJson, askGeminiTextJson, compressImageToBase64 } from '../../services/ocrService';
import { EXPRESS_PROMPT, itemsFromAi, macrosFor, PLATE_PROMPT, type ExpressItem } from '../../utils/naturalLanguageParser';
import { resolveMealText, type ResolvedItem } from '../../utils/mealResolver';
import { ensureFoodId } from '../../services/catalogSearch';
import { useSupplementFoods } from '../../hooks/useSupplementFoods';
import { matchSupplementFood, supplementGrams } from '../../services/supplementFoods';
import { markSupplementsFromEntries } from '../../services/supplementIntake';
import { MEAL_STAGES, type FoodItem, type MealEntry, type MealStage, type RecipeIngredient, type SavedRecipe } from '../../types/nutrition';
import { mealStageCommand } from '../../utils/mealStageCommand';

interface Row extends Omit<ExpressItem, 'source'> {
  source: ExpressItem['source'] | ResolvedItem['source'];
  /** Combos guardados y platos compuestos (v12): se guardan como comida combinada. */
  ingredients?: RecipeIngredient[];
  recipeId?: number;
  note?: string;
  key: string;
  checked: boolean;
  /** Macros por gramo para recalcular ítems de la IA al cambiar los gramos. */
  perGram: { calories: number; protein: number; carbs: number; fat: number; fiber?: number } | null;
}

interface ExpressAddPanelProps {
  foods: FoodItem[];
  /** v12: combos guardados ("mi batido con doble scoop"). */
  recipes?: SavedRecipe[];
  date: string;
  stage: MealStage;
  stageLabel: string;
  time: string;
  apiKey?: string;
  onDone: () => void;
  /** Texto compartido desde otra app (Web Share Target): se pega listo para analizar. */
  initialText?: string;
  /** v12.1: al venir desde el buscador ("Desarmar el plato"), analiza solo sin pedir otro toque. */
  autoAnalyze?: boolean;
  /** Foto compartida desde otra app: se analiza apenas se abre. */
  initialPhoto?: File | null;
  /** "agregalo al almuerzo": cambia la comida a la que va (sin buscarlo como alimento). */
  onStageChange?: (stage: MealStage) => void;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Cantidad de platos de la foto: la mitad, uno, uno y medio, repetí, tres. */
const PLATE_COUNTS: [number, string, string][] = [
  [0.5, '½', 'Medio plato'],
  [1, '1', '1 plato'],
  [1.5, '1½', '1 plato y medio'],
  [2, '2', '2 platos'],
  [3, '3', '3 platos'],
];

/** Ítems del resolvedor offline (tu base + catálogo mundial + combos + platos compuestos) → filas editables. */
function fromResolved(items: ResolvedItem[]): Row[] {
  return items.map((it, i) => ({
    raw: it.raw,
    foodText: it.name,
    quantity: 1,
    unit: null,
    food: it.food,
    grams: it.grams,
    portionLabel: it.note ? `${it.portionLabel} · ${it.note}` : it.portionLabel,
    calories: it.calories,
    protein: it.protein,
    carbs: it.carbs,
    fat: it.fat,
    ...(it.fiber != null ? { fiber: it.fiber } : {}),
    source: it.source,
    ...(it.ingredients ? { ingredients: it.ingredients } : {}),
    ...(it.recipeId != null ? { recipeId: it.recipeId } : {}),
    ...(it.note ? { note: it.note } : {}),
    key: `${i}-${it.raw}`,
    checked: it.source !== 'sin-coincidencia' && it.grams > 0,
    perGram: !it.food && it.grams > 0 ? { calories: it.calories / it.grams, protein: it.protein / it.grams, carbs: it.carbs / it.grams, fat: it.fat / it.grams } : null,
  }));
}

function toRows(items: ExpressItem[]): Row[] {
  return items.map((it, i) => ({
    ...it,
    key: `${i}-${it.raw}`,
    checked: it.source !== 'sin-coincidencia' && it.grams > 0,
    perGram:
      it.source === 'ia' && it.grams > 0
        ? { calories: it.calories / it.grams, protein: it.protein / it.grams, carbs: it.carbs / it.grams, fat: it.fat / it.grams, ...(it.fiber != null ? { fiber: it.fiber / it.grams } : {}) }
        : null,
  }));
}

/** Carga Express: una frase → varios alimentos. Con API Key usa Gemini; sin ella, el parser local con tu base. */
export function ExpressAddPanel({ foods, recipes = [], date, stage, stageLabel, time, apiKey, onDone, initialText, initialPhoto, autoAnalyze = false, onStageChange }: ExpressAddPanelProps) {
  const [text, setText] = useState(initialText ?? '');
  // "un scoop de proteína" es TU proteína cargada en suplementos (y al guardar se tilda su toma del día).
  const supFoods = useSupplementFoods();
  const withSupplements = (items: ExpressItem[]): ExpressItem[] =>
    items.map((it) => {
      const sup = it.food?.supplementId != null ? it.food : matchSupplementFood(it.foodText, supFoods);
      if (!sup) return it;
      const g = supplementGrams(sup, it.grams > 0 ? it.grams : sup.baseAmount);
      return { ...it, food: sup, grams: g.grams, portionLabel: g.label ?? `${g.grams} ${sup.unitType}`, ...macrosFor(sup, g.grams), source: 'base' as const };
    });
  const photoInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // La última foto que no se pudo analizar (Gemini saturado / sin red): se reintenta sin volver a sacarla.
  const [failedPhoto, setFailedPhoto] = useState<File | null>(null);
  // Foto de un plato: "¿Cuántos platos comiste?" multiplica todo (repetir el plato, o comer la mitad).
  const [plates, setPlates] = useState<number | null>(null);

  async function analyze() {
    let t = text.trim();
    if (!t) return;
    const cmd = onStageChange ? mealStageCommand(t) : null;
    if (cmd) {
      onStageChange?.(cmd.stage);
      const label = MEAL_STAGES.find((x) => x.id === cmd.stage)?.label ?? cmd.stage;
      if (!cmd.rest) {
        setText('');
        setNotice(rows?.length ? `Listo: va a ${label}.` : `Listo: va a ${label}. Ahora contá qué comiste o sacá la foto.`);
        return;
      }
      t = cmd.rest;
    }
    setBusy(true);
    setNotice(null);
    try {
      if (apiKey) {
        try {
          const items = withSupplements(itemsFromAi(await askGeminiTextJson(EXPRESS_PROMPT(t), apiKey), foods));
          if (items.length) {
            setRows(toRows(items));
            setPlates(null);
            return;
          }
        } catch (err) {
          setNotice(`Gemini no respondió (${(err as Error).message}). Usé el lector offline con tu base.`);
        }
      }
      const items = resolveMealText(t, { foods, recipes, supplements: supFoods });
      setRows(fromResolved(items));
      setPlates(null);
      if (!items.length) setNotice('No encontré alimentos en el texto.');
    } finally {
      setBusy(false);
    }
  }

  const autoRan = useRef(false);
  useEffect(() => {
    if (!autoAnalyze || autoRan.current || !text.trim()) return;
    autoRan.current = true;
    void analyze();
  }, [autoAnalyze]); // eslint-disable-line react-hooks/exhaustive-deps

  async function analyzePhoto(file: File) {
    setNotice(null);
    if (!apiKey) {
      setNotice('La foto al plato necesita una API Key de Gemini (Perfil). Sin clave, usá "A ojo 🍽️" o describí el plato con texto: se interpreta offline.');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setNotice('Estás sin conexión: usá "A ojo 🍽️" o describí el plato con texto (funciona offline).');
      return;
    }
    setBusy(true);
    setFailedPhoto(null);
    try {
      const dataUrl = await compressImageToBase64(file, 'longest');
      const json = await askGeminiJson(PLATE_PROMPT, dataUrl, apiKey, {
        onRetry: () => setNotice('Gemini está saturado en este momento: reintento solo en unos segundos…'),
      });
      const items = withSupplements(itemsFromAi(json, foods));
      setNotice(null);
      const photoRows = toRows(items);
      perPlate.current = new Map(photoRows.map((r) => [r.key, r.grams]));
      setRows(photoRows);
      setPlates(items.length ? 1 : null);
      if (!items.length) setNotice('No reconocí comida en la foto. Probá con otra toma, desde arriba y con buena luz.');
    } catch (err) {
      const msg = (err as Error).message;
      setFailedPhoto(file);
      setNotice(
        /saturado/.test(msg)
          ? 'Gemini sigue saturado (es de Google y suele pasar en pocos minutos). Tocá "Reintentar la foto": no hace falta sacarla de nuevo.'
          : `No se pudo analizar la foto (${msg}). Tocá "Reintentar la foto", probá "A ojo 🍽️" o describilo con texto.`,
      );
    } finally {
      setBusy(false);
    }
  }

  const sharedPhotoDone = useRef(false);
  useEffect(() => {
    if (initialPhoto && !sharedPhotoDone.current) {
      sharedPhotoDone.current = true;
      void analyzePhoto(initialPhoto);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPhoto]);

  // Gramos de cada alimento para UN plato: así ½ → 1 → 2 → 1 vuelve exacto (sin redondeos acumulados).
  const perPlate = useRef(new Map<string, number>());
  function setGrams(key: string, grams: number) {
    if (plates != null) perPlate.current.set(key, grams / plates);
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? withGrams(r, grams) : r)));
  }

  /** Cambia la cantidad de platos: cada alimento se multiplica (respeta los gramos que hayas corregido a mano). */
  function pickPlates(next: number) {
    const prev = plates ?? 1;
    if (next === prev) return;
    setPlates(next);
    setRows((rs) => (rs ?? []).map((r) => withGrams(r, (perPlate.current.get(r.key) ?? r.grams / prev) * next)));
  }

  function withGrams(r: Row, grams: number): Row {
        const g = Math.max(0, Math.round(grams));
        const pg = r.perGram;
        const m = r.food
          ? macrosFor(r.food, g)
          : pg
            ? { calories: Math.round(pg.calories * g), protein: r1(pg.protein * g), carbs: r1(pg.carbs * g), fat: r1(pg.fat * g), ...(pg.fiber != null ? { fiber: r1(pg.fiber * g) } : {}) }
            : null;
        // "1 unidad (150 g)" → "1 unidad (300 g)": la etiqueta que se guarda dice los gramos reales.
        return { ...r, grams: g, portionLabel: r.portionLabel.replace(/\(\d+(?:[.,]\d+)? ?(g|ml)\)/, `(${g} $1)`), ...(m ?? {}) };
  }

  const chosen = (rows ?? []).filter((r) => r.checked && r.grams > 0 && (r.food || r.source === 'ia' || r.ingredients));
  const total = chosen.reduce((a, r) => a + r.calories, 0);

  async function save() {
    if (!chosen.length) return;
    setSaving(true);
    // Los alimentos del catálogo mundial se copian a tu base la primera vez que los usás.
    const ids = new Map<string, number>();
    for (const r of chosen) if (r.food && r.food.id == null && r.food.supplementId == null && !r.ingredients) ids.set(r.key, await ensureFoodId(r.food));
    const entries: MealEntry[] = chosen.map((r) => {
      if (r.ingredients) {
        const k = r.grams && r.ingredients.reduce((a, x) => a + x.totalGramsOrMl, 0) ? r.grams / r.ingredients.reduce((a, x) => a + x.totalGramsOrMl, 0) : 1;
        return {
          date,
          stage,
          time,
          foodId: 0,
          ...(r.recipeId != null ? { recipeId: r.recipeId } : {}),
          foodName: r.note ? `${r.foodText} (${r.note})` : r.foodText,
          portionLabel: r.portionLabel,
          quantityMultiplier: 1,
          totalGramsOrMl: r.grams,
          ingredients: r.ingredients.map((x) => ({ ...x, totalGramsOrMl: Math.round(x.totalGramsOrMl * k), calories: Math.round(x.calories * k), protein: r1(x.protein * k), carbs: r1(x.carbs * k), fat: r1(x.fat * k) })),
          calories: r.calories,
          protein: r.protein,
          carbs: r.carbs,
          fat: r.fat,
        };
      }
      return {
      date,
      stage,
      time,
      foodId: r.food?.supplementId != null ? 0 : (r.food?.id ?? ids.get(r.key) ?? 0),
      ...(r.food?.supplementId != null ? { supplementId: r.food.supplementId } : {}),
      foodName: r.food?.name ?? r.foodText.charAt(0).toUpperCase() + r.foodText.slice(1),
      portionLabel: `${r.portionLabel}${r.portionLabel.includes(' g') ? '' : ` (${r.grams} ${r.food?.unitType ?? 'g'})`}`,
      quantityMultiplier: 1,
      totalGramsOrMl: r.grams,
      calories: r.calories,
      protein: r.protein,
      carbs: r.carbs,
      fat: r.fat,
      ...(r.fiber != null ? { fiber: r.fiber } : {}),
      };
    });
    try {
      await db.entries.bulkAdd(entries);
      await markSupplementsFromEntries(entries, date, time);
      onDone();
    } catch (err) {
      setNotice(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="sr-only">Describí lo que comiste</span>
        <textarea
          className="field min-h-[96px] py-2 leading-snug"
          rows={3}
          placeholder="Ej: 2 huevos revueltos, 2 rodajas de pan lactal y un café con leche (podés usar el micrófono del teclado)"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-primary" onClick={analyze} disabled={busy || !text.trim()}>
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
          {busy ? 'Analizando…' : 'Analizar'}
        </button>
        <button type="button" className="btn-secondary" onClick={() => photoInput.current?.click()} disabled={busy}>
          <Camera size={18} /> Foto al plato 📷
        </button>
      </div>
      {/* Sin "capture": el celular ofrece cámara o galería. */}
      <input
        ref={photoInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void analyzePhoto(f);
        }}
      />
      <p className="flex items-center gap-1.5 text-xs text-creamMuted">
        <Mic size={14} /> {apiKey ? 'Se interpreta con Gemini; si falla, offline con tu base y el catálogo.' : 'Se interpreta offline con tu base, tus combos y el catálogo KCALA.'}
      </p>
      {notice && <p className="text-sm text-caution-ink" role="status">{notice}</p>}
      {failedPhoto && !busy && (
        <button type="button" className="btn-secondary min-h-[48px] w-full" onClick={() => void analyzePhoto(failedPhoto)}>
          🔄 Reintentar la foto
        </button>
      )}

      {rows && rows.length > 0 && (
        <>
          {plates != null && (
            <div>
              <p className="field-label" id="plates-label">¿Cuántos platos comiste?</p>
              <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-labelledby="plates-label">
                {PLATE_COUNTS.map(([n, label, spoken]) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={plates === n}
                    aria-label={spoken}
                    onClick={() => pickPlates(n)}
                    className={`min-h-[48px] rounded-lg border text-base font-bold ${plates === n ? 'border-golden bg-golden/20 text-cream' : 'border-line text-creamMuted'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {plates !== 1 && <p className="mt-1 text-xs text-creamMuted">Gramos de cada alimento × {String(plates).replace('.', ',')}.</p>}
            </div>
          )}
          <ul className="space-y-2">
            {rows.map((r) => {
              const usable = !!r.food || r.source === 'ia' || !!r.ingredients;
              return (
                <li key={r.key} className={`rounded-xl border p-2.5 ${r.checked ? 'border-golden/60 bg-surfaceHover' : 'border-line'}`}>
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5 shrink-0 accent-golden"
                      checked={r.checked}
                      disabled={!usable}
                      aria-label={`Incluir ${r.food?.name ?? r.foodText}`}
                      onChange={(e) => setRows((rs) => (rs ?? []).map((x) => (x.key === r.key ? { ...x, checked: e.target.checked } : x)))}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold leading-snug text-cream">{r.food?.name ?? r.foodText}</p>
                      {r.ingredients && r.ingredients.length > 1 && <p className="text-xs text-creamMuted">{r.ingredients.map((x) => `${x.foodName} ${x.totalGramsOrMl} g`).join(' + ')}</p>}
                      <p className="text-xs text-creamMuted">
                        “{r.raw}” · {r.source === 'base' ? 'de tu base' : r.source === 'catalogo' ? 'catálogo KCALA' : r.source === 'combo' ? 'tu combo guardado' : r.source === 'plato' ? 'plato desarmado' : r.source === 'ia' ? 'estimado por IA' : 'no encontrado'}
                      </p>
                      {usable && (
                        <p className="text-xs text-creamMuted tabular-nums">
                          {r.calories} kcal · P {r.protein} · C {r.carbs} · G {r.fat}
                        </p>
                      )}
                    </div>
                    {usable && (
                      <label className="relative w-[84px] shrink-0">
                        <input
                          className="field h-10 min-h-0 pr-6 text-right tabular-nums"
                          inputMode="numeric"
                          aria-label={`Gramos de ${r.food?.name ?? r.foodText}`}
                          value={r.grams}
                          onChange={(e) => setGrams(r.key, Number(e.target.value.replace(/\D/g, '')) || 0)}
                        />
                        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-creamMuted">{r.food?.unitType ?? 'g'}</span>
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn-primary min-h-[52px] w-full text-base" onClick={save} disabled={!chosen.length || saving}>
            <Plus size={20} strokeWidth={3} /> {saving ? 'Guardando…' : `Agregar todo a ${stageLabel} (${total} kcal)`}
          </button>
        </>
      )}
    </div>
  );
}
