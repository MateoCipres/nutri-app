import { useEffect, useMemo, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { buildPortionLabel, calculateMacrosForGrams, parseLocaleNumber, round1 } from '../../services/nutritionMath';
import { buildRecipeIngredient, sumRecipeIngredients } from '../../services/progressMath';
import type { FoodItem, RecipeIngredient, SavedRecipe } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';
import { normalizeText, searchFoods } from '../../utils/foodSearch';
import { catalogToFood, ensureFoodId, searchCatalog } from '../../services/catalogSearch';
import { useSupplementFoods } from '../../hooks/useSupplementFoods';
import { searchSupplementFoods } from '../../services/supplementIntake';

interface RecipeFormModalProps {
  open: boolean;
  initial: SavedRecipe | null;
  foods: FoodItem[];
  onClose: () => void;
}

const MULTIPLIERS = [0.5, 1, 1.5, 2];

export function RecipeFormModal({ open, initial, foods, onClose }: RecipeFormModalProps) {
  const [name, setName] = useState('');
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([]);
  const [pickFoodId, setPickFoodId] = useState<number | ''>('');
  const [pickPortion, setPickPortion] = useState<string>('exact');
  const [multText, setMultText] = useState('1');
  const [exactText, setExactText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [servingsText, setServingsText] = useState('1');
  const [cookedText, setCookedText] = useState('');
  // v12.1: el ingrediente se busca en tu base y en el catálogo KCALA (antes era una lista con sólo tu base).
  const [pickQuery, setPickQuery] = useState('');
  const [pendingFood, setPendingFood] = useState<FoodItem | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? '');
    setIngredients(initial?.ingredients ?? []);
    setServingsText(String(initial?.servings ?? 1));
    setCookedText(initial?.cookedWeightG ? String(initial.cookedWeightG) : '');
    setPickFoodId('');
    setPickQuery('');
    setPendingFood(null);
    setError(null);
    setConfirmDelete(false);
  }, [open, initial]);

  const food = foods.find((f) => f.id === pickFoodId) ?? (pendingFood && pendingFood.id === pickFoodId ? pendingFood : null);
  // Tus suplementos también son ingredientes (la proteína del batido): primero, con 💪.
  const supFoods = useSupplementFoods();
  const pickResults = useMemo(() => {
    const q = pickQuery.trim();
    const sups = searchSupplementFoods(supFoods, q)
      .slice(0, 4)
      .map((f) => ({ key: `s-${f.supplementId}`, name: `💪 ${f.name} (suplemento)`, food: f }));
    const mine = [...sups, ...(q ? searchFoods(foods, q) : foods).slice(0, 8).map((f) => ({ key: `m-${f.id}`, name: f.name, food: f }))];
    if (normalizeText(q).length < 2) return mine;
    const own = new Set(foods.map((f) => normalizeText(f.name)));
    const cat = searchCatalog(q, 12)
      .filter((c) => !own.has(normalizeText(c.name)) && !foods.some((f) => f.catalogKey === c.key))
      .slice(0, 8)
      .map((c) => ({ key: `c-${c.key}`, name: c.name, food: catalogToFood(c) }));
    return [...mine, ...cat].slice(0, 12);
  }, [pickQuery, foods, supFoods]);
  async function choose(f: FoodItem) {
    if (f.supplementId != null) {
      setPendingFood(f);
      setPickFoodId(f.id!);
      setPickQuery('');
      return;
    }
    try {
      const id = f.id ?? (await ensureFoodId(f));
      if (f.id == null) setPendingFood({ ...f, id });
      setPickFoodId(id);
      setPickQuery('');
    } catch (err) {
      setError(`No se pudo agregar: ${(err as Error).message}`);
    }
  }

  useEffect(() => {
    if (!food) return;
    setPickPortion(food.portions[0]?.id ?? 'exact');
    setMultText('1');
    setExactText(String(food.baseAmount));
  }, [food?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const portion = food?.portions.find((p) => p.id === pickPortion) ?? null;
  const mult = parseLocaleNumber(multText);
  const exact = parseLocaleNumber(exactText);
  const pickGrams = portion ? (mult > 0 ? portion.gramsOrMl * mult : 0) : exact > 0 ? exact : 0;
  const pickPreview = food ? calculateMacrosForGrams(food, pickGrams) : null;
  const totals = useMemo(() => sumRecipeIngredients(ingredients), [ingredients]);
  const servings = parseLocaleNumber(servingsText || '1');
  const cooked = cookedText.trim() ? parseLocaleNumber(cookedText) : 0;
  const perServing = servings > 0 ? Math.round(totals.totalCalories / servings) : 0;

  function addIngredient() {
    if (!food || !(pickGrams > 0)) return;
    const label = portion ? buildPortionLabel(portion.label, mult) : `${fmt(pickGrams)} ${food.unitType}`;
    const ing = buildRecipeIngredient(food, pickGrams, label);
    // Un suplemento no está en la base de alimentos: se guarda cuál es, para tildar su toma al comer la combinada.
    setIngredients((list) => [...list, food.supplementId != null ? { ...ing, foodId: 0, supplementId: food.supplementId } : ing]);
    setPickFoodId('');
  }

  async function handleSave() {
    if (!name.trim()) return setError('Poné un nombre a la comida combinada.');
    if (ingredients.length === 0) return setError('Agregá al menos un ingrediente.');
    if (!(servings >= 0.5 && servings <= 50)) return setError('Las porciones de la tanda tienen que estar entre 0,5 y 50.');
    if (cookedText.trim() && !(cooked > 0 && cooked <= 50000)) return setError('Revisá el peso total terminado (en gramos).');
    setSaving(true);
    try {
      const recipe: SavedRecipe = {
        name: name.trim(),
        ingredients,
        ...totals,
        createdAt: initial?.createdAt ?? Date.now(),
        servings: round1(servings),
        ...(cooked > 0 ? { cookedWeightG: Math.round(cooked) } : {}),
      };
      if (initial?.id != null) await db.recipes.put({ ...recipe, id: initial.id });
      else await db.recipes.add(recipe);
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (initial?.id == null) return;
    if (!confirmDelete) return setConfirmDelete(true);
    await db.recipes.delete(initial.id);
    onClose();
  }

  return (
    <BottomSheet
      open={open}
      title={initial?.id != null ? 'Editar comida combinada' : 'Nueva comida combinada'}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          {initial?.id != null && (
            <button type="button" className="btn-secondary shrink-0" onClick={handleDelete} aria-label="Eliminar comida combinada">
              <Trash2 size={18} />
              {confirmDelete ? 'Confirmar' : ''}
            </button>
          )}
          <button type="button" className="btn-primary flex-1" onClick={handleSave} disabled={saving}>
            <Save size={18} /> {saving ? 'Guardando…' : `Guardar · ${totals.totalCalories} kcal`}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="field-label">Nombre</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Batido post-entreno" />
        </label>

        <div className="rounded-2xl border border-line bg-charcoal p-3" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">Total de la comida</p>
          <p className="text-[28px] font-extrabold leading-tight text-cream tabular-nums">
            {totals.totalCalories} <span className="text-base font-semibold text-creamMuted">kcal</span>
          </p>
          <p className="text-sm text-creamMuted tabular-nums">
            P: {fmt(totals.totalProtein)}g · C: {fmt(totals.totalCarbs)}g · G: {fmt(totals.totalFat)}g
          </p>
          {servings > 1 && (
            <p className="mt-1 text-sm font-semibold text-accent tabular-nums">
              1 porción: {perServing} kcal{cooked > 0 ? ` · ${Math.round(cooked / servings)} g` : ''}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className="field-label">Rinde (porciones)</span>
            <input inputMode="decimal" className="field tabular-nums" value={servingsText} onChange={(e) => setServingsText(e.target.value)} placeholder="1" />
          </label>
          <label className="relative block min-w-0">
            <span className="field-label">Peso terminado (opc.)</span>
            <input inputMode="numeric" className="field pr-8 tabular-nums" value={cookedText} onChange={(e) => setCookedText(e.target.value)} placeholder="Ej. 1200" />
            <span className="pointer-events-none absolute bottom-3 right-3 text-sm text-creamMuted">g</span>
          </label>
        </div>
        <p className="-mt-2 text-xs text-creamMuted">Para tandas (guiso, pastel de papa): pesá todo lo cocinado en el tupper y vas a poder servir por gramos.</p>

        <div>
          <span className="field-label">Ingredientes ({ingredients.length})</span>
          {ingredients.length === 0 ? (
            <p className="text-sm text-creamMuted">Todavía no agregaste ingredientes.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl bg-surface">
              {ingredients.map((ing, i) => (
                <li key={`${ing.foodId}-${i}`} className="flex items-center gap-2 py-2 pl-3 pr-1">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="break-words font-semibold leading-snug text-cream">{ing.foodName}</p>
                      <p className="shrink-0 font-bold text-accent tabular-nums">{ing.calories} kcal</p>
                    </div>
                    <p className="text-xs text-creamMuted tabular-nums">
                      {ing.portionLabel} · P: {fmt(ing.protein)}g · C: {fmt(ing.carbs)}g · G: {fmt(ing.fat)}g
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Quitar ${ing.foodName}`}
                    onClick={() => setIngredients((list) => list.filter((_, j) => j !== i))}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                  >
                    <X size={18} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <fieldset className="space-y-3 rounded-2xl bg-surface p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Agregar ingrediente</legend>
          {food ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-golden/60 bg-surfaceHover px-3 py-2">
              <span className="min-w-0 break-words font-semibold text-cream">{food.name}</span>
              <button type="button" className="min-h-[44px] shrink-0 px-2 text-sm font-semibold text-accent" onClick={() => setPickFoodId('')}>
                Cambiar
              </button>
            </div>
          ) : (
            <>
              <input
                aria-label="Buscar alimento"
                className="field"
                placeholder="Buscar: leche entera, banana, whey…"
                value={pickQuery}
                onChange={(e) => setPickQuery(e.target.value)}
              />
              <ul className="max-h-56 space-y-1.5 overflow-y-auto" aria-label="Resultados">
                {pickResults.map((r) => (
                  <li key={r.key}>
                    <button type="button" className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl bg-surfaceHover px-3 py-1.5 text-left text-sm text-cream" onClick={() => void choose(r.food)}>
                      <span className="min-w-0 break-words">{r.name}</span>
                      <Plus size={16} className="shrink-0 text-accent" />
                    </button>
                  </li>
                ))}
                {!pickResults.length && <li className="text-sm text-creamMuted">Sin resultados en tu base ni en el catálogo.</li>}
              </ul>
            </>
          )}

          {food && (
            <>
              <div className="flex flex-wrap gap-2">
                {food.portions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPickPortion(p.id)}
                    className={`chip ${pickPortion === p.id ? 'chip-on' : 'chip-off'}`}
                  >
                    {p.label} ({fmt(p.gramsOrMl)}
                    {food.unitType})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPickPortion('exact')}
                  className={`chip ${pickPortion === 'exact' ? 'chip-on' : 'chip-off'}`}
                >
                  Cantidad exacta
                </button>
              </div>

              {portion ? (
                <div className="flex flex-wrap items-center gap-2">
                  {MULTIPLIERS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMultText(String(m))}
                      className={`chip min-w-[48px] justify-center ${mult === m ? 'chip-on' : 'chip-off'}`}
                    >
                      ×{m}
                    </button>
                  ))}
                  <input
                    aria-label="Multiplicador del ingrediente"
                    inputMode="decimal"
                    className="field w-20 text-center"
                    value={multText}
                    onChange={(e) => setMultText(e.target.value)}
                  />
                </div>
              ) : (
                <label className="relative block">
                  <span className="sr-only">Cantidad en {food.unitType}</span>
                  <input
                    inputMode="decimal"
                    className="field pr-12 tabular-nums"
                    value={exactText}
                    onChange={(e) => setExactText(e.target.value)}
                    placeholder="Ej. 250"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">{food.unitType}</span>
                </label>
              )}

              <button type="button" className="btn-primary w-full" disabled={!(pickGrams > 0)} onClick={addIngredient}>
                <Plus size={18} strokeWidth={3} /> Agregar {fmt(pickGrams)} {food.unitType} · {pickPreview?.calories ?? 0} kcal
              </button>
            </>
          )}
        </fieldset>

        {error && (
          <p role="alert" className="rounded-xl bg-surfaceHover px-3 py-2 text-sm text-cream">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
