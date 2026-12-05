import { useMemo, useState } from 'react';
import { Check, Star, Trash2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { addPlanFavorite, removePlanFavorite, setDayDish, usePlanFavorites } from '../../hooks/useClinical';
import { DISH_FILTERS, dishCookingSteps, dishTags, effectiveMeals, mealCatalog, type DishFilter } from '../../services/planGenerator';
import { builderAlerts, builderFoods, buildCustomDish, findBuilderFood, type BuilderFood } from '../../services/mealBuilder';
import type { BuilderPick, NutritionistPlan, PlanDish, PlanMeal } from '../../types/nutrition';

const ingredientsLine = (d: PlanDish) =>
  d.items.map((i) => `${i.food}${i.grams ? ` ${i.grams} g` : i.ml ? ` ${i.ml} ml` : ''}`).join(' · ') + (d.seasonings?.length ? ` · ${d.seasonings.join(', ')}` : '');

/** "Cambiar plato 🔄": todas las opciones del recetario de esa comida, con filtros por proteína y guarnición. */
export function DishChooserSheet({ plan, date, meal, current, onClose }: { plan: NutritionistPlan; date: string; meal: PlanMeal; current: PlanDish; onClose: () => void }) {
  const all = useMemo(() => mealCatalog(plan, meal), [plan, meal]);
  const filters = DISH_FILTERS.filter((f) => all.some((d) => dishTags(d).includes(f.id)));
  const [filter, setFilter] = useState<DishFilter | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = filter ? all.filter((d) => dishTags(d).includes(filter)) : all;
  const pick = async (d: PlanDish) => {
    setBusy(true);
    try {
      await setDayDish(date, meal.id, d);
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet open title={`Cambiar plato · ${meal.label}`} onClose={onClose}>
      <div className="space-y-3 p-4">
        <p className="text-sm text-creamMuted">
          {all.length} {all.length === 1 ? 'opción' : 'opciones'} armadas sólo con lo que permite tu guía. Tocá una y se actualizan los ingredientes y los pasos.
        </p>
        {filters.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar platos">
            <FilterChip active={!filter} onClick={() => setFilter(null)} label="Todos" />
            {filters.map((f) => (
              <FilterChip key={f.id} active={filter === f.id} onClick={() => setFilter(f.id)} label={f.label} />
            ))}
          </div>
        )}
        <ul className="space-y-2" aria-label="Opciones de plato">
          {shown.map((d) => {
            const isCurrent = d.name === current.name;
            return (
              <li key={d.name}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick(d)}
                  aria-current={isCurrent ? 'true' : undefined}
                  className={`w-full min-h-[56px] rounded-2xl border px-3 py-2 text-left ${isCurrent ? 'border-golden bg-golden/10' : 'border-line bg-white/5'}`}
                >
                  <span className="block font-bold text-cream break-words">
                    {isCurrent && <Check size={16} className="mr-1 inline text-golden" />}
                    {d.name}
                  </span>
                  <span className="mt-0.5 block text-xs text-creamMuted break-words">{ingredientsLine(d)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!all.length && <p className="text-sm text-creamMuted">Tu guía no tiene alimentos para armar otras opciones de esta comida.</p>}
      </div>
    </BottomSheet>
  );
}

function FilterChip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-[44px] rounded-full border px-3 text-sm font-semibold ${active ? 'border-golden bg-golden text-charcoal' : 'border-white/15 bg-white/5 text-cream'}`}>
      {label}
    </button>
  );
}

/**
 * "+ Armar comida / Elegir alimentos": la persona elige ingredientes SÓLO de su plan (🟢, y 🟠 si lo activó; 🔴 se ve
 * pero no se puede tocar), ajusta los gramos y lo guarda como la comida de ahora o como favorito. Sin internet.
 */
export function MealBuilderSheet({ plan, date, initialMealId, onClose }: { plan: NutritionistPlan; date: string; initialMealId?: string; onClose: () => void }) {
  const meals = useMemo(() => effectiveMeals(plan), [plan]);
  const sections = useMemo(() => builderFoods(plan), [plan]);
  const favorites = usePlanFavorites(plan.id);
  const [mealId, setMealId] = useState(initialMealId ?? meals[0]?.id);
  const [picks, setPicks] = useState<BuilderPick[]>([]);
  const [favName, setFavName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const meal = meals.find((m) => m.id === mealId) ?? meals[0];

  const preview = useMemo(() => {
    if (!meal || !picks.length) return null;
    try {
      return buildCustomDish(plan, meal, picks);
    } catch {
      return null;
    }
  }, [plan, meal, picks]);
  const selected = (f: BuilderFood) => picks.some((p) => p.food === f.food);
  const toggle = (f: BuilderFood) => {
    setMsg(null);
    setPicks((xs) => (xs.some((p) => p.food === f.food) ? xs.filter((p) => p.food !== f.food) : [...xs, { food: f.food, ...(f.grams ? { grams: f.grams } : {}) }]));
  };
  const setGrams = (food: string, grams: number | undefined) => setPicks((xs) => xs.map((p) => (p.food === food ? { food, ...(grams ? { grams } : {}) } : p)));
  const loadFavorite = (fav: { picks: BuilderPick[] }) => {
    const valid = fav.picks.filter((p) => findBuilderFood(plan, p.food, sections));
    setPicks(valid);
    setMsg(valid.length < fav.picks.length ? 'Se sacaron alimentos que ya no están autorizados en tu plan actual.' : null);
  };
  const run = async (fn: () => Promise<unknown>, ok: string, close = false) => {
    setBusy(true);
    try {
      await fn();
      setMsg(ok);
      if (close) onClose();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <div className="grid grid-cols-1 gap-2">
      <button type="button" className="btn-primary min-h-[48px]" disabled={!preview || busy || !meal} onClick={() => void run(() => setDayDish(date, meal!.id, buildCustomDish(plan, meal!, picks)), 'Guardado.', true)}>
        Guardar como {meal ? meal.label.replace(/\s*\(.*\)/, '') : 'comida'} de hoy
      </button>
    </div>
  );

  return (
    <BottomSheet open title="Armar comida" onClose={onClose} footer={footer}>
      <div className="space-y-4 p-4">
        <p className="text-sm text-creamMuted">Sólo alimentos de tu plan. 🟢 Mejor elección{plan.includeModeration ? ' · 🟠 Con moderación (con su condición)' : ''} · 🔴 no se pueden elegir.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Comida">
          {meals.map((m) => (
            <FilterChip key={m.id} active={m.id === meal?.id} onClick={() => setMealId(m.id)} label={m.label.replace(/\s*\(.*\)/, '')} />
          ))}
        </div>

        {!!favorites?.length && (
          <section aria-label="Mis combinaciones favoritas del plan" className="space-y-2">
            <h3 className="text-sm font-bold text-cream">⭐ Mis combinaciones favoritas del plan</h3>
            <ul className="space-y-2">
              {favorites.map((f) => (
                <li key={f.id} className="flex items-center gap-2">
                  <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-golden/50 bg-golden/10 px-3 text-left text-sm font-semibold text-cream break-words" onClick={() => loadFavorite(f)}>
                    {f.name}
                  </button>
                  <button type="button" className="grid h-11 w-11 place-items-center rounded-xl border border-line text-creamMuted" aria-label={`Borrar favorito ${f.name}`} onClick={() => void removePlanFavorite(f.id!)}>
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {sections.map((s) => (
          <section key={s.title} aria-label={s.title} className="space-y-2">
            <h3 className="text-sm font-bold text-golden">{s.title}</h3>
            <div className="flex flex-wrap gap-2">
              {s.foods.map((f) => (
                <button
                  key={f.food}
                  type="button"
                  aria-pressed={selected(f)}
                  data-level={f.level}
                  onClick={() => toggle(f)}
                  className={`min-h-[44px] max-w-full rounded-xl border px-3 py-1 text-left text-sm font-semibold break-words ${selected(f) ? 'border-golden bg-golden text-charcoal' : f.level === 'moderation' ? 'border-orange-400/70 bg-orange-500/10 text-cream' : 'border-white/15 bg-white/5 text-cream'}`}
                >
                  {f.level === 'moderation' ? '🟠' : '🟢'} {f.food}
                  {f.condition && <span className={`block text-xs font-normal ${selected(f) ? 'text-charcoal' : 'text-orange-200'}`}>Con moderación: {f.condition}</span>}
                </button>
              ))}
            </div>
            {s.avoid.length > 0 && <p className="text-xs text-creamMuted break-words">🔴 No se pueden elegir: {s.avoid.join(', ')}.</p>}
          </section>
        ))}

        {picks.length > 0 && (
          <section aria-label="Lo que elegiste" className="space-y-2 rounded-2xl border border-line p-3">
            <h3 className="text-sm font-bold text-cream">Lo que elegiste</h3>
            <ul className="space-y-2">
              {picks.map((p) => {
                const f = findBuilderFood(plan, p.food, sections);
                if (!f) return null;
                return (
                  <li key={p.food} className="text-sm text-cream">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 font-semibold break-words">{f.food}</span>
                      {!f.seasoning && (
                        <label className="flex items-center gap-1 text-xs text-creamMuted">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            className="field h-11 w-20 px-2 text-right"
                            aria-label={`Gramos de ${f.food}`}
                            value={p.grams ?? ''}
                            placeholder="g"
                            onChange={(e) => setGrams(p.food, Number(e.target.value) || undefined)}
                          />
                          g
                        </label>
                      )}
                    </div>
                    <p className="text-xs text-creamMuted">Porción de tu plan: {f.portion}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {preview && (
          <section aria-label="Cómo cocinarlo paso a paso" className="space-y-2">
            <p className="font-bold text-cream break-words">{preview.name}</p>
            {builderAlerts(plan, preview).length > 0 && (
              <ul className="space-y-1 rounded-xl border border-orange-400/60 bg-orange-500/10 px-3 py-2 text-sm text-cream" aria-label="Avisos de tu médico">
                {builderAlerts(plan, preview).map((a) => (
                  <li key={a} className="break-words">⚠️ {a}</li>
                ))}
              </ul>
            )}
            <h3 className="text-sm font-bold text-cream">Cómo cocinarlo paso a paso 👨‍🍳</h3>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-cream">
              {dishCookingSteps(plan, preview).map((st) => (
                <li key={st} className="break-words">{st}</li>
              ))}
            </ol>
            <div className="flex gap-2">
              <input className="field min-h-[44px] flex-1" placeholder="Nombre (opcional)" aria-label="Nombre del favorito" value={favName} onChange={(e) => setFavName(e.target.value)} />
              <button type="button" className="btn-secondary min-h-[44px] px-3" disabled={busy || plan.id == null} onClick={() => void run(() => addPlanFavorite(plan.id!, favName || preview.name, picks), '⭐ Guardada en tus favoritas.')}>
                <Star size={16} /> Favorito
              </button>
            </div>
          </section>
        )}
        {msg && (
          <p role="status" className="text-sm font-semibold text-golden">
            {msg}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
