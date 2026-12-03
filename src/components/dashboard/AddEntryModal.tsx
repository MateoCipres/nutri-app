import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { buildPortionLabel, calculateMacrosForGrams, parseLocaleNumber } from '../../services/nutritionMath';
import { recipePerServing, recipeServings, serveRecipe } from '../../services/progressMath';
import { MEAL_STAGES, type FoodItem, type Macros, type MealEntry, type MealStage, type SavedRecipe } from '../../types/nutrition';
import { defaultTimeForStage, fmt } from '../../utils/helpers';
import { searchFoods } from '../../utils/foodSearch';
import { ExpressAddPanel } from './ExpressAddPanel';
import { VisualPortionsPanel } from './VisualPortionsPanel';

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
  }, [open, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const food = kind === 'food' ? (foods.find((f) => f.id === foodId) ?? null) : null;
  const recipe = kind === 'recipe' ? (recipes.find((r) => r.id === recipeId) ?? null) : null;

  useEffect(() => {
    if (!food) return;
    const first = food.portions[0];
    setMode(first ? 'porcion' : 'exacta');
    setPortionId(first?.id ?? null);
    setMultiplierText('1');
    setExactText(String(food.baseAmount));
  }, [food?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!recipe) return;
    setMultiplierText('1');
    setMode('porcion');
    setExactText(recipe.cookedWeightG ? String(Math.round(recipe.cookedWeightG / recipeServings(recipe))) : '');
  }, [recipe?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredFoods = useMemo(() => searchFoods(foods, query), [foods, query]);
  const filteredRecipes = useMemo(() => searchFoods(recipes, query), [recipes, query]);

  const multiplier = parseLocaleNumber(multiplierText);
  const exact = parseLocaleNumber(exactText);
  const portion = food?.portions.find((p) => p.id === portionId) ?? null;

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
  const valid = selected && totalGramsOrMl > 0 && /^\d{2}:\d{2}$/.test(time);

  async function handleConfirm() {
    if (!valid || !macros) return;
    let entry: MealEntry;
    if (food && food.id != null) {
      entry = {
        date,
        stage: stageSel,
        time,
        foodId: food.id,
        foodName: food.name,
        portionLabel: mode === 'porcion' && portion ? buildPortionLabel(portion.label, multiplier) : `${fmt(totalGramsOrMl)} ${food.unitType}`,
        quantityMultiplier: mode === 'porcion' ? multiplier : 1,
        totalGramsOrMl: Number(totalGramsOrMl.toFixed(1)),
        ...macros,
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
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  const stageLabel = MEAL_STAGES.find((s) => s.id === stageSel)?.label ?? '';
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
          <button type="button" className="btn-primary w-full" disabled={!valid || saving} onClick={handleConfirm}>
            <Plus size={20} strokeWidth={3} />
            {saving ? 'Guardando…' : `Agregar ${macros?.calories ?? 0} kcal a ${stageLabel}`}
          </button>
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
                className={`min-h-[44px] rounded-lg px-0.5 text-[12.5px] font-bold leading-tight ${kind === k ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {kind === 'express' && (
            <ExpressAddPanel foods={foods} date={date} stage={stageSel} stageLabel={stageLabel} time={time} apiKey={apiKey} onDone={onClose} initialText={shared?.text} initialPhoto={shared?.photo ?? null} />
          )}
          {kind === 'ojo' && <VisualPortionsPanel date={date} stage={stageSel} stageLabel={stageLabel} time={time} onDone={onClose} />}
          {(kind === 'food' || kind === 'recipe') && (
          <label className="relative block">
            <span className="sr-only">Buscar</span>
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" />
            <input
              className="field pl-10"
              placeholder={kind === 'food' ? 'Buscar en mis alimentos…' : 'Buscar comidas combinadas…'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          )}

          {kind === 'express' || kind === 'ojo' ? null : kind === 'food' ? (
            <>
              <ul className="space-y-2">
                {filteredFoods.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => setFoodId(f.id ?? null)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border border-line bg-surfaceHover px-3 py-2 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-cream">{f.name}</span>
                        <span className="block text-xs text-creamMuted tabular-nums">
                          {f.calories} kcal · {fmt(f.baseAmount)} {f.unitType}
                          {f.brand ? ` · ${f.brand}` : ''}
                        </span>
                      </span>
                      <Plus size={18} className="shrink-0 text-golden" />
                    </button>
                  </li>
                ))}
              </ul>
              {filteredFoods.length === 0 && <p className="text-sm text-creamMuted">No hay alimentos que coincidan.</p>}
              <button type="button" className="btn-secondary w-full" onClick={onCreateFood}>
                <Plus size={18} /> Crear alimento nuevo
              </button>
            </>
          ) : (
            <>
              <ul className="space-y-2">
                {filteredRecipes.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setRecipeId(r.id ?? null)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border border-line bg-surfaceHover px-3 py-2 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-cream">{r.name}</span>
                        <span className="block truncate text-xs text-creamMuted tabular-nums">
                          {recipeServings(r) > 1 ? `${recipePerServing(r).calories} kcal/porción · rinde ${recipeServings(r)}` : `${r.totalCalories} kcal`} ·{' '}
                          {r.ingredients.map((i) => i.foodName).join(' + ')}
                        </span>
                      </span>
                      <Plus size={18} className="shrink-0 text-golden" />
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
                    disabled={m === 'porcion' && food.portions.length === 0}
                    onClick={() => setMode(m)}
                    className={`min-h-[44px] rounded-lg text-sm font-bold transition disabled:opacity-40 ${mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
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
                      {food.portions.map((p) => (
                        <button key={p.id} type="button" onClick={() => setPortionId(p.id)} className={`chip ${p.id === portionId ? 'chip-on' : 'chip-off'}`}>
                          {p.label} ({fmt(p.gramsOrMl)}
                          {food.unitType})
                        </button>
                      ))}
                    </div>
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
                  className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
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
              <select className="field" value={stageSel} onChange={(e) => {
                  const next = e.target.value as MealStage;
                  setStageSel(next);
                  if (!timeTouched) setTime(defaultTimeForStage(next));
                }}>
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
                    <span className="truncate">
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
