import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { buildPortionLabel, calculateMacrosForGrams, parseLocaleNumber } from '../../services/nutritionMath';
import { MEAL_STAGES, type FoodItem, type MealStage } from '../../types/nutrition';
import { currentTimeHHmm, fmt } from '../../utils/helpers';

interface AddEntryModalProps {
  open: boolean;
  stage: MealStage;
  date: string;
  foods: FoodItem[];
  onClose: () => void;
  onCreateFood: () => void;
}

const MULTIPLIERS = [0.5, 1, 1.5, 2, 3];

export function AddEntryModal({ open, stage, date, foods, onClose, onCreateFood }: AddEntryModalProps) {
  const [query, setQuery] = useState('');
  const [foodId, setFoodId] = useState<number | null>(null);
  const [mode, setMode] = useState<'porcion' | 'exacta'>('porcion');
  const [portionId, setPortionId] = useState<string | null>(null);
  const [multiplierText, setMultiplierText] = useState('1');
  const [exactText, setExactText] = useState('');
  const [time, setTime] = useState(currentTimeHHmm());
  const [stageSel, setStageSel] = useState<MealStage>(stage);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setFoodId(null);
    setTime(currentTimeHHmm());
    setStageSel(stage);
    setError(null);
  }, [open, stage]);

  const food = foods.find((f) => f.id === foodId) ?? null;

  useEffect(() => {
    if (!food) return;
    const first = food.portions[0];
    setMode(first ? 'porcion' : 'exacta');
    setPortionId(first?.id ?? null);
    setMultiplierText('1');
    setExactText(String(food.baseAmount));
  }, [food?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? foods.filter((f) => `${f.name} ${f.brand ?? ''}`.toLowerCase().includes(q)) : foods;
  }, [foods, query]);

  const portion = food?.portions.find((p) => p.id === portionId) ?? null;
  const multiplier = parseLocaleNumber(multiplierText);
  const exact = parseLocaleNumber(exactText);
  const totalGramsOrMl =
    mode === 'porcion' ? (portion && multiplier > 0 ? portion.gramsOrMl * multiplier : 0) : exact > 0 ? exact : 0;
  const macros = food ? calculateMacrosForGrams(food, totalGramsOrMl) : null;
  const valid = !!food && totalGramsOrMl > 0 && /^\d{2}:\d{2}$/.test(time);

  async function handleConfirm() {
    if (!food || food.id == null || !macros || !valid) return;
    setSaving(true);
    setError(null);
    try {
      const portionLabel =
        mode === 'porcion' && portion ? buildPortionLabel(portion.label, multiplier) : `${fmt(totalGramsOrMl)} ${food.unitType}`;
      await db.entries.add({
        date,
        stage: stageSel,
        time,
        foodId: food.id,
        foodName: food.name,
        portionLabel,
        quantityMultiplier: mode === 'porcion' ? multiplier : 1,
        totalGramsOrMl: Number(totalGramsOrMl.toFixed(1)),
        ...macros,
      });
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  const stageLabel = MEAL_STAGES.find((s) => s.id === stageSel)?.label ?? '';

  return (
    <BottomSheet
      open={open}
      title={food ? food.name : `Agregar a ${stageLabel}`}
      onClose={onClose}
      footer={
        food ? (
          <button type="button" className="btn-primary w-full" disabled={!valid || saving} onClick={handleConfirm}>
            <Plus size={20} strokeWidth={3} />
            {saving ? 'Guardando…' : `Agregar ${macros?.calories ?? 0} kcal a ${stageLabel}`}
          </button>
        ) : undefined
      }
    >
      {!food ? (
        <div className="space-y-3">
          <label className="relative block">
            <span className="sr-only">Buscar alimento</span>
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" />
            <input
              className="field pl-10"
              placeholder="Buscar en mis alimentos…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </label>
          <ul className="space-y-2">
            {filtered.map((f) => (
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
          {filtered.length === 0 && <p className="text-sm text-creamMuted">No hay alimentos que coincidan.</p>}
          <button type="button" className="btn-secondary w-full" onClick={onCreateFood}>
            <Plus size={18} /> Crear alimento nuevo
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <button type="button" onClick={() => setFoodId(null)} className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-creamMuted">
            <ArrowLeft size={16} /> Cambiar alimento
          </button>

          <div className="grid grid-cols-2 gap-2 rounded-xl bg-charcoal p-1" role="tablist">
            {(['porcion', 'exacta'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                disabled={m === 'porcion' && food.portions.length === 0}
                onClick={() => setMode(m)}
                className={`min-h-[44px] rounded-lg text-sm font-bold transition disabled:opacity-40 ${
                  mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'
                }`}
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
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPortionId(p.id)}
                      className={`chip ${p.id === portionId ? 'chip-on' : 'chip-off'}`}
                    >
                      {p.label} ({fmt(p.gramsOrMl)}
                      {food.unitType})
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="field-label">Cantidad</legend>
                <div className="flex flex-wrap items-center gap-2">
                  {MULTIPLIERS.map((m) => (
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
            </>
          ) : (
            <label className="block">
              <span className="field-label">Cantidad en {food.unitType}</span>
              <input
                inputMode="decimal"
                className="field text-lg font-bold"
                value={exactText}
                onChange={(e) => setExactText(e.target.value)}
                placeholder="Ej. 45"
              />
            </label>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="field-label">Comida</span>
              <select className="field" value={stageSel} onChange={(e) => setStageSel(e.target.value as MealStage)}>
                {MEAL_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="field-label">Hora</span>
              <input type="time" className="field" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          </div>

          <div className="rounded-2xl border border-line bg-charcoal p-3" aria-live="polite">
            <p className="text-xs text-creamMuted tabular-nums">
              Total: {fmt(totalGramsOrMl)} {food.unitType}
            </p>
            <p className="text-[28px] font-extrabold leading-tight text-cream tabular-nums">
              {macros?.calories ?? 0} <span className="text-base font-semibold text-creamMuted">kcal</span>
            </p>
            <p className="text-sm text-creamMuted tabular-nums">
              P: {fmt(macros?.protein ?? 0)}g · C: {fmt(macros?.carbs ?? 0)}g · G: {fmt(macros?.fat ?? 0)}g
            </p>
          </div>
          {!valid && <p className="text-sm text-cream">Ingresá una cantidad mayor a 0 y una hora válida.</p>}
          {error && <p className="text-sm text-cream">{error}</p>}
        </div>
      )}
    </BottomSheet>
  );
}
