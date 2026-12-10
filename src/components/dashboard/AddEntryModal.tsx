import { useEffect, useMemo, useState } from 'react';
import { rangeError } from '../../services/domainLimits';
import { ArrowLeft, Barcode, Globe, Loader2, Plus, Search, Sparkles } from 'lucide-react';
import { catalogToFood, ensureFoodId, saveDraftAsFood, searchCachedOnline, searchCatalog, searchWorld } from '../../services/catalogSearch';
import type { OnlineFoodResult } from '../../services/foodApiService';
import { BarcodeQuickScan } from '../foods/BarcodeQuickScan';
import { normalizeText } from '../../utils/foodSearch';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { buildPortionLabel, calculateMacrosForGrams, parseLocaleNumber } from '../../services/nutritionMath';
import { recipePerServing, recipeServings, serveRecipe } from '../../services/progressMath';
import { MEAL_STAGES, type FoodItem, type Macros, type MealEntry, type MealStage, type SavedRecipe } from '../../types/nutrition';
import { defaultTimeForStage, fmt } from '../../utils/helpers';
import { scoreFoodMatch, searchFoods } from '../../utils/foodSearch';
import { ExpressAddPanel } from './ExpressAddPanel';
import { VisualPortionsPanel } from './VisualPortionsPanel';
import { useSupplementFoods } from '../../hooks/useSupplementFoods';
import { markSupplementsFromEntries, searchSupplementFoods } from '../../services/supplementIntake';
import { isEstimatedPortion, withHouseholdPortions } from '../../utils/householdPortions';

interface AddEntryModalProps {
  open: boolean;
  stage: MealStage;
  date: string;
  foods: FoodItem[];
  recipes: SavedRecipe[];
  onClose: () => void;
  onCreateFood: () => void;
  onCreateRecipe: () => void;
  /** API Key de Gemini para la Carga Express (opcional). */
  apiKey?: string;
  /** Contenido compartido desde otra app: abre directo en Carga Express. */
  shared?: { text?: string; photo?: File | null } | null;
}

type Kind = 'food' | 'recipe' | 'express' | 'ojo';

const FOOD_MULTIPLIERS = [0.5, 1, 1.5, 2, 3];
const RECIPE_MULTIPLIERS = [0.5, 1, 1.5, 2];

export function AddEntryModal({ open, stage, date, foods, recipes, onClose, onCreateFood, onCreateRecipe, apiKey, shared }: AddEntryModalProps) {
  const [kind, setKind] = useState<Kind>('food');
  const [query, setQuery] = useState('');
  const [foodId, setFoodId] = useState<number | null>(null);
  const [recipeId, setRecipeId] = useState<number | null>(null);
  const [mode, setMode] = useState<'porcion' | 'exacta'>('porcion');
  const [portionId, setPortionId] = useState<string | null>(null);
  const [multiplierText, setMultiplierText] = useState('1');
  const [exactText, setExactText] = useState('');
  const [time, setTime] = useState(() => defaultTimeForStage(stage));
  // Si el usuario escribió la hora a mano, no se la pisa al cambiar de etapa.
  const [timeTouched, setTimeTouched] = useState(false);
  const [stageSel, setStageSel] = useState<MealStage>(stage);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // v12: alimento recién copiado del catálogo / base mundial (todavía no llegó por useLiveQuery).
  const [pendingFood, setPendingFood] = useState<FoodItem | null>(null);
  const [world, setWorld] = useState<{ results: OnlineFoodResult[]; errors: string[]; fromCache: boolean } | null>(null);
  const [worldBusy, setWorldBusy] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [expressText, setExpressText] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setKind(shared ? 'express' : 'food');
    setQuery('');
    setFoodId(null);
    setRecipeId(null);
    setTime(defaultTimeForStage(stage));
    setTimeTouched(false);
    setStageSel(stage);
    setError(null);
    setPendingFood(null);
    setWorld(null);
    setExpressText(undefined);
  }, [open, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const food = kind === 'food' ? (foods.find((f) => f.id === foodId) ?? (pendingFood && pendingFood.id === foodId ? pendingFood : null)) : null;
  const recipe = kind === 'recipe' ? (recipes.find((r) => r.id === recipeId) ?? null) : null;

  // Porciones del alimento + medidas caseras estimadas ("1 plato", "Medio plato", "1 vaso") que le falten.
  const portions = useMemo(() => (food ? withHouseholdPortions(food) : []), [food]);

  useEffect(() => {
    if (!food) return;
    const first = portions[0];
    setMode(first ? 'porcion' : 'exacta');
    setPortionId(first?.id ?? null);
    setMultiplierText('1');
    setExactText(String(food.baseAmount));
  }, [food?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si la porción elegida ya no está (el alimento se recargó con otros ids), se vuelve a la primera.
  useEffect(() => {
    if (food && mode === 'porcion' && !portions.some((p) => p.id === portionId)) setPortionId(portions[0]?.id ?? null);
  }, [portions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!recipe) return;
    setMultiplierText('1');
    setMode('porcion');
    setExactText(recipe.cookedWeightG ? String(Math.round(recipe.cookedWeightG / recipeServings(recipe))) : '');
  }, [recipe?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const allMine = useMemo(() => searchFoods(foods, query), [foods, query]);
  // Tus suplementos (la proteína en polvo, la creatina): se eligen como un alimento y al guardar se tilda la toma del día.
  const supFoods = useSupplementFoods();
  const supResults = useMemo(() => (kind === 'food' ? searchSupplementFoods(supFoods, query).slice(0, 4) : []), [kind, supFoods, query]);
  // Catálogo mundial offline (1.500+ comidas con porciones naturales), sin repetir lo que ya está en tu base.
  const catalogResults = useMemo(() => {
    if (kind !== 'food' || normalizeText(query).length < 2) return [];
    const mine = new Set(foods.map((f) => normalizeText(f.name)));
    return searchCatalog(query, 30).filter((c) => !mine.has(normalizeText(c.name)) && !foods.some((f) => f.catalogKey === c.key)).slice(0, 20);
  }, [kind, query, foods]);
  // Si el catálogo encontró lo que se buscó ("medialunas"), no se muestran arriba coincidencias propias que son sólo
  // un error de tipeo ("mediana" en "Café con leche (taza mediana)").
  const filteredFoods = useMemo(() => {
    const strongCatalog = catalogResults.some((c) => scoreFoodMatch(c.name, query) >= 60);
    return strongCatalog ? allMine.filter((f) => scoreFoodMatch(f.name, query) >= 40) : allMine;
  }, [allMine, catalogResults, query]);
  const [cached, setCached] = useState<OnlineFoodResult[]>([]);
  useEffect(() => {
    setWorld(null);
    if (kind !== 'food' || normalizeText(query).length < 3) return setCached([]);
    let alive = true;
    searchCachedOnline(query, 8).then((rows) => alive && setCached(rows.map((r) => ({ key: r.key, sourceLabel: r.sourceLabel, draft: { ...r.draft } }))));
    return () => {
      alive = false;
    };
  }, [kind, query]);
  const selectNewFood = async (f: FoodItem | null, draft?: OnlineFoodResult['draft']) => {
    try {
      const id = f ? await ensureFoodId(f) : await saveDraftAsFood(draft!);
      // Se usa lo guardado: al guardarse, las porciones reciben ids nuevos (con los del catálogo no quedaría ninguna elegida).
      const base = (await db.foods.get(id)) ?? f ?? ({ ...draft!, createdAt: Date.now() } as FoodItem);
      setPendingFood({ ...base, id, portions: base.portions ?? [] });
      setFoodId(id);
    } catch (err) {
      setError(`No se pudo agregar: ${(err as Error).message}`);
    }
  };
  const runWorld = async () => {
    setWorldBusy(true);
    try {
      setWorld(await searchWorld(query));
    } finally {
      setWorldBusy(false);
    }
  };
  const filteredRecipes = useMemo(() => searchFoods(recipes, query), [recipes, query]);

  const multiplier = parseLocaleNumber(multiplierText);
  const exact = parseLocaleNumber(exactText);
  const portion = portions.find((p) => p.id === portionId) ?? null;

  let macros: Macros | null = null;
  let totalGramsOrMl = 0;
  let scaled: ReturnType<typeof serveRecipe> | null = null;
  if (food) {
    totalGramsOrMl = mode === 'porcion' ? (portion && multiplier > 0 ? portion.gramsOrMl * multiplier : 0) : exact > 0 ? exact : 0;
    macros = calculateMacrosForGrams(food, totalGramsOrMl);
  } else if (recipe) {
    // Por porción de la tanda, o "Servir por gramos" si la receta tiene peso cocido total.
    scaled = serveRecipe(recipe, mode === 'exacta' && recipe.cookedWeightG ? { by: 'gramos', grams: exact } : { by: 'porcion', portions: multiplier });
    macros = scaled.macros;
    totalGramsOrMl = scaled.totalGramsOrMl;
  }
  const selected = !!food || !!recipe;
  // Topes de cordura: una porción de más de 5 kg o más de 10.000 kcal es casi seguro un error de tipeo.
  const amountError = selected && totalGramsOrMl > 0 ? rangeError(totalGramsOrMl, 'entryGrams') ?? (macros ? rangeError(macros.calories, 'entryKcal') : null) : null;
  const valid = selected && totalGramsOrMl > 0 && !amountError && /^\d{2}:\d{2}$/.test(time);

  async function handleConfirm() {
    if (!valid || !macros) return;
    let entry: MealEntry;
    if (food && food.id != null) {
      entry = {
        date,
        stage: stageSel,
        time,
        foodId: food.supplementId != null ? 0 : food.id,
        ...(food.supplementId != null ? { supplementId: food.supplementId } : {}),
        foodName: food.name,
        portionLabel: mode === 'porcion' && portion ? buildPortionLabel(portion.label, multiplier) : `${fmt(totalGramsOrMl)} ${food.unitType}`,
        quantityMultiplier: mode === 'porcion' ? multiplier : 1,
        totalGramsOrMl: Number(totalGramsOrMl.toFixed(1)),
        ...macros,
        ...(food.sodiumMg != null ? { sodiumMg: Math.round((food.sodiumMg * totalGramsOrMl) / food.baseAmount) } : {}),
        ...(food.potassiumMg != null ? { potassiumMg: Math.round((food.potassiumMg * totalGramsOrMl) / food.baseAmount) } : {}),
      };
    } else if (recipe && recipe.id != null && scaled) {
      entry = {
        date,
        stage: stageSel,
        time,
        foodId: 0,
        recipeId: recipe.id,
        foodName: recipe.name,
        portionLabel: scaled.label,
        quantityMultiplier: Number(scaled.factor.toFixed(3)),
        totalGramsOrMl,
        ingredients: scaled.ingredients,
        ...macros,
      };
    } else return;
    setSaving(true);
    setError(null);
    try {
      await db.entries.add(entry);
      // La proteína (o la creatina) que usaste, sola o en la combinada: queda tildada en tus suplementos de hoy.
      await markSupplementsFromEntries([entry], date, time);
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  const stageLabel = MEAL_STAGES.find((s) => s.id === stageSel)?.label ?? '';
  const pickStage = (next: MealStage) => {
    setStageSel(next);
    if (!timeTouched) setTime(defaultTimeForStage(next));
  };
  const multipliers = recipe ? RECIPE_MULTIPLIERS : FOOD_MULTIPLIERS;

  const multiplierPicker = (
    <fieldset>
      <legend className="field-label">{recipe ? 'Porciones' : 'Cantidad'}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {multipliers.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMultiplierText(String(m))}
            className={`chip min-w-[48px] justify-center ${multiplier === m ? 'chip-on' : 'chip-off'}`}
          >
            ×{m}
          </button>
        ))}
        <input
          aria-label="Multiplicador personalizado"
          inputMode="decimal"
          className="field w-20 text-center"
          value={multiplierText}
          onChange={(e) => setMultiplierText(e.target.value)}
        />
      </div>
    </fieldset>
  );

  return (
    <BottomSheet
      open={open}
      title={food ? food.name : recipe ? recipe.name : `Agregar a ${stageLabel}`}
      onClose={onClose}
      footer={
        selected ? (
          <>
          {amountError && (
            <p role="alert" className="text-sm font-semibold text-caution-ink">
              {amountError} Revisá la cantidad.
            </p>
          )}
          <button type="button" className="btn-primary w-full" disabled={!valid || saving} onClick={handleConfirm}>
            <Plus size={20} strokeWidth={3} />
            {saving ? 'Guardando…' : `Agregar ${macros?.calories ?? 0} kcal a ${stageLabel}`}
          </button>
          </>
        ) : undefined
      }
    >
      {!selected ? (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-charcoal p-1" role="tablist">
            {(
              [
                ['food', 'Alimento'],
                ['recipe', 'Combinada'],
                ['express', 'Express ✨'],
                ['ojo', 'A ojo 🍽️'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={`min-h-[44px] rounded-lg px-0.5 text-[12.5px] font-bold leading-tight ${kind === k ? 'bg-golden text-ink' : 'text-creamMuted'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {(kind === 'express' || kind === 'ojo') && (
            <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label="¿A qué comida va?">
              {MEAL_STAGES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={stageSel === s.id}
                  onClick={() => pickStage(s.id)}
                  className={`min-h-[48px] rounded-lg border px-0.5 text-[12px] font-bold leading-tight ${stageSel === s.id ? 'border-golden bg-golden/20 text-cream' : 'border-line text-creamMuted'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {kind === 'express' && (
            <ExpressAddPanel onStageChange={pickStage} key={expressText ?? 'express'} foods={foods} recipes={recipes} date={date} stage={stageSel} stageLabel={stageLabel} time={time} apiKey={apiKey} onDone={onClose} initialText={expressText ?? shared?.text} autoAnalyze={expressText != null} initialPhoto={shared?.photo ?? null} />
          )}
          {kind === 'ojo' && <VisualPortionsPanel date={date} stage={stageSel} stageLabel={stageLabel} time={time} onDone={onClose} />}
          {(kind === 'food' || kind === 'recipe') && (
          <label className="relative block">
            <span className="sr-only">Buscar</span>
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" />
            <input
              className="field pl-10"
              placeholder={kind === 'food' ? 'Buscar: medialunas, milanesa, whey…' : 'Buscar comidas combinadas…'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          )}

          {kind === 'express' || kind === 'ojo' ? null : kind === 'food' ? (
            <>
              {supResults.length > 0 && (
                <>
                  <p className="text-xs font-bold uppercase tracking-wide text-accent">💪 Mis suplementos</p>
                  <ul className="space-y-2" data-testid="supplement-results">
                    {supResults.map((f) => (
                      <li key={`sup-${f.supplementId}`}>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingFood(f);
                            setFoodId(f.id ?? null);
                          }}
                          className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-surfaceHover px-3 py-2 text-left"
                        >
                          <span className="min-w-0">
                            <span className="block break-words font-semibold leading-snug text-cream">{f.name}</span>
                            <span className="block text-xs text-creamMuted tabular-nums">
                              {f.portions[0]?.label ?? 'toma'} = {fmt(f.baseAmount)} {f.unitType}
                              {f.calories ? ` · ${f.calories} kcal` : ''} · se tilda en tus suplementos
                            </span>
                          </span>
                          <Plus size={18} className="shrink-0 text-accent" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <ul className="space-y-2">
                {filteredFoods.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => setFoodId(f.id ?? null)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-surfaceHover px-3 py-2 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-semibold leading-snug text-cream">{f.name}</span>
                        <span className="block text-xs text-creamMuted tabular-nums">
                          {f.calories} kcal · {fmt(f.baseAmount)} {f.unitType}
                          {f.brand ? ` · ${f.brand}` : ''}
                        </span>
                      </span>
                      <Plus size={18} className="shrink-0 text-accent" />
                    </button>
                  </li>
                ))}
              </ul>
              {catalogResults.length > 0 && (
                <>
                  <p className="pt-1 text-xs font-bold uppercase tracking-wide text-accent">Catálogo KCALA · offline</p>
                  <ul className="space-y-2">
                    {catalogResults.map((c) => (
                      <li key={c.key}>
                        <button
                          type="button"
                          onClick={() => void selectNewFood(catalogToFood(c))}
                          className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-surfaceHover px-3 py-2 text-left"
                        >
                          <span className="min-w-0">
                            <span className="block font-semibold leading-tight text-cream">{c.name}</span>
                            <span className="block text-xs text-creamMuted tabular-nums">
                              {Math.round((c.calories * c.portions[0].gramsOrMl) / 100)} kcal · {c.portions[0].label} ({c.portions[0].gramsOrMl} {c.unitType})
                            </span>
                          </span>
                          <Plus size={18} className="shrink-0 text-accent" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {[...cached, ...(world?.results ?? []).filter((r) => !cached.some((c) => c.key === r.key))].length > 0 && (
                <>
                  <p className="pt-1 text-xs font-bold uppercase tracking-wide text-accent">Base mundial 🌐{world?.fromCache || (!world && cached.length) ? ' · guardado offline' : ''}</p>
                  <ul className="space-y-2">
                    {[...cached, ...(world?.results ?? []).filter((r) => !cached.some((c) => c.key === r.key))].slice(0, 20).map((r) => (
                      <li key={r.key}>
                        <button
                          type="button"
                          onClick={() => void selectNewFood(null, r.draft)}
                          className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-surfaceHover px-3 py-2 text-left"
                        >
                          <span className="min-w-0">
                            <span className="block break-words font-semibold leading-snug text-cream">{r.draft.name}</span>
                            <span className="block text-xs text-creamMuted tabular-nums">
                              {r.draft.calories} kcal / 100 {r.draft.unitType} · {r.sourceLabel}
                              {r.draft.brand ? ` · ${r.draft.brand}` : ''}
                            </span>
                          </span>
                          <Plus size={18} className="shrink-0 text-accent" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {filteredFoods.length === 0 && catalogResults.length === 0 && !world && <p className="text-sm text-creamMuted">No hay coincidencias en tu base ni en el catálogo.</p>}
              {world?.errors.length ? <p className="text-sm text-cream">{world.errors.join(' ')}</p> : null}
              {world && !world.results.length && !world.errors.length && <p className="text-sm text-creamMuted">La base mundial no encontró "{query}".</p>}
              {normalizeText(query).length >= 2 && (
                <button type="button" className="btn-secondary w-full" onClick={runWorld} disabled={worldBusy}>
                  {worldBusy ? <Loader2 size={18} className="animate-spin" /> : <Globe size={18} />} Buscar más en base mundial 🌐
                </button>
              )}
              <button type="button" className="btn-secondary w-full" onClick={() => setScanOpen(true)}>
                <Barcode size={18} /> 📷 Escanear código de barras
              </button>
              {normalizeText(query).length >= 3 && (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  onClick={() => {
                    setExpressText(query);
                    setKind('express');
                  }}
                >
                  <Sparkles size={18} /> {apiKey ? '✨ Estimar con IA (texto o foto del plato)' : 'Desarmar el plato en ingredientes'}
                </button>
              )}
              <button type="button" className="min-h-[44px] w-full text-sm font-semibold text-creamMuted underline-offset-2 hover:underline" onClick={onCreateFood}>
                <Plus size={14} className="inline" /> Crear alimento personalizado
              </button>
              <BarcodeQuickScan
                open={scanOpen}
                onClose={() => setScanOpen(false)}
                onFound={async (id) => {
                  setScanOpen(false);
                  const f = await db.foods.get(id);
                  if (f) setPendingFood(f);
                  setFoodId(id);
                }}
              />
            </>
          ) : (
            <>
              <ul className="space-y-2">
                {filteredRecipes.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setRecipeId(r.id ?? null)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-surfaceHover px-3 py-2 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-semibold leading-snug text-cream">{r.name}</span>
                        <span className="block text-xs text-creamMuted tabular-nums">
                          {recipeServings(r) > 1 ? `${recipePerServing(r).calories} kcal/porción · rinde ${recipeServings(r)}` : `${r.totalCalories} kcal`} ·{' '}
                          {r.ingredients.map((i) => i.foodName).join(' + ')}
                        </span>
                      </span>
                      <Plus size={18} className="shrink-0 text-accent" />
                    </button>
                  </li>
                ))}
              </ul>
              {filteredRecipes.length === 0 && <p className="text-sm text-creamMuted">Todavía no tenés comidas combinadas.</p>}
              <button type="button" className="btn-secondary w-full" onClick={onCreateRecipe}>
                <Plus size={18} /> Crear comida combinada
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => {
              setFoodId(null);
              setRecipeId(null);
            }}
            className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-creamMuted"
          >
            <ArrowLeft size={16} /> Cambiar {recipe ? 'comida' : 'alimento'}
          </button>

          {food && (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-charcoal p-1" role="tablist">
                {(['porcion', 'exacta'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    disabled={m === 'porcion' && portions.length === 0}
                    onClick={() => setMode(m)}
                    className={`min-h-[44px] rounded-lg text-sm font-bold transition disabled:opacity-40 ${mode === m ? 'bg-golden text-ink' : 'text-creamMuted'}`}
                  >
                    {m === 'porcion' ? 'Porción' : `Cantidad exacta (${food.unitType})`}
                  </button>
                ))}
              </div>
              {mode === 'porcion' ? (
                <>
                  <fieldset>
                    <legend className="field-label">Porción</legend>
                    <div className="flex flex-wrap gap-2">
                      {portions.map((p) => (
                        <button key={p.id} type="button" onClick={() => setPortionId(p.id)} className={`chip ${p.id === portionId ? 'chip-on' : 'chip-off'}`}>
                          {p.label} ({isEstimatedPortion(p) ? '≈' : ''}{fmt(p.gramsOrMl)}
                          {food.unitType})
                        </button>
                      ))}
                    </div>
                    {portions.some(isEstimatedPortion) && (
                      <p className="mt-1.5 text-xs text-creamMuted" data-testid="estimated-portion-note">
                        ≈ Medida casera estimada{portion && isEstimatedPortion(portion) ? `: ${portion.label.toLowerCase()} son unos ${fmt(portion.gramsOrMl)} ${food.unitType}` : ''}. Si lo pesaste, usá «Cantidad exacta».
                      </p>
                    )}
                  </fieldset>
                  {multiplierPicker}
                </>
              ) : (
                <label className="block">
                  <span className="field-label">Cantidad en {food.unitType}</span>
                  <input inputMode="decimal" className="field text-lg font-bold" value={exactText} onChange={(e) => setExactText(e.target.value)} placeholder="Ej. 45" />
                </label>
              )}
            </>
          )}

          {recipe && recipe.cookedWeightG ? (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-charcoal p-1" role="tablist">
              {(['porcion', 'exacta'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => setMode(m)}
                  className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === m ? 'bg-golden text-ink' : 'text-creamMuted'}`}
                >
                  {m === 'porcion' ? 'Por porción' : 'Servir por gramos'}
                </button>
              ))}
            </div>
          ) : null}
          {recipe && (mode === 'porcion' || !recipe.cookedWeightG) && multiplierPicker}
          {recipe && recipe.cookedWeightG && mode === 'exacta' ? (
            <label className="block">
              <span className="field-label">Gramos servidos (la tanda pesa {fmt(recipe.cookedWeightG)} g)</span>
              <input inputMode="decimal" className="field text-lg font-bold" value={exactText} onChange={(e) => setExactText(e.target.value)} placeholder="Ej. 280" />
            </label>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="field-label">Comida</span>
              <select className="field" value={stageSel} onChange={(e) => pickStage(e.target.value as MealStage)}>
                {MEAL_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="field-label">Hora</span>
              <input type="time" className="field" value={time} onChange={(e) => {
                  setTime(e.target.value);
                  setTimeTouched(true);
                }} />
            </label>
          </div>

          <div className="rounded-2xl border border-line bg-charcoal p-3" aria-live="polite">
            <p className="text-xs text-creamMuted tabular-nums">
              {recipe && scaled ? scaled.label : `Total: ${fmt(totalGramsOrMl)} ${food?.unitType ?? ''}`}
            </p>
            <p className="text-[28px] font-extrabold leading-tight text-cream tabular-nums">
              {macros?.calories ?? 0} <span className="text-base font-semibold text-creamMuted">kcal</span>
            </p>
            <p className="text-sm text-creamMuted tabular-nums">
              P: {fmt(macros?.protein ?? 0)}g · C: {fmt(macros?.carbs ?? 0)}g · G: {fmt(macros?.fat ?? 0)}g
            </p>
            {scaled && scaled.ingredients.length > 0 && (
              <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs text-creamMuted">
                {scaled.ingredients.map((i, idx) => (
                  <li key={idx} className="flex justify-between gap-2 tabular-nums">
                    <span className="min-w-0 break-words">
                      {i.foodName} · {fmt(i.totalGramsOrMl)}
                      {foods.find((f) => f.id === i.foodId)?.unitType ?? 'g'}
                    </span>
                    <span className="shrink-0">{i.calories} kcal</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!valid && <p className="text-sm text-cream">Ingresá una cantidad mayor a 0 y una hora válida.</p>}
          {error && <p className="text-sm text-cream">{error}</p>}
        </div>
      )}
    </BottomSheet>
  );
}
