import { useEffect, useState } from 'react';
import { ChefHat, ChevronDown } from 'lucide-react';
import { cookingRestrictions, dishCookingSteps } from '../../services/planGenerator';
import { processingAlert } from '../../services/processing';
import type { NutritionistPlan, PlanDish } from '../../types/nutrition';
import { canSpeak, speak } from '../../utils/speech';

const amount = (i: { grams?: number; ml?: number; group?: string }, portion?: string) =>
  i.ml ? `${i.ml} ml` : i.grams ? `${i.grams} g` : portion && (i.group === 'proteina' || i.group === 'legumbre') ? portion : 'según tu plan';

/** Ingredientes con gramaje exacto (siempre primero, antes de la preparación). */
export function DishIngredients({ dish, plan }: { dish: PlanDish; plan?: Pick<NutritionistPlan, 'proteinPortion'> }) {
  if (!dish.items.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-creamMuted" aria-label={`Ingredientes de ${dish.mealLabel}`}>
      {dish.items.map((i, k) => (
        <li key={k} className="flex justify-between gap-2 tabular-nums">
          <span className="min-w-0 break-words">{i.food}</span>
          <span className="max-w-[50%] shrink-0 text-right font-semibold text-cream">{amount(i, plan?.proteinPortion)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Aviso fijo con las restricciones de cocción del profesional ("⚠️ Sin sal agregada • Solo hervido, plancha u horno"). */
export function CookingRestrictionsBanner({ plan }: { plan: NutritionistPlan }) {
  return (
    <p role="note" className="mt-3 rounded-xl border border-golden/50 bg-golden/10 px-3 py-2 text-sm font-semibold leading-snug text-cream break-words">
      ⚠️ {cookingRestrictions(plan).join(' • ')}
    </p>
  );
}

/** Etiqueta visible cuando algún alimento de la comida requiere el procesamiento que indicó el médico. */
export function ProcessingAlert({ plan, dish }: { plan: NutritionistPlan; dish: PlanDish }) {
  const alert = processingAlert(plan, dish.items);
  if (!alert) return null;
  return (
    <p role="alert" data-testid="processing-alert" className="mt-3 rounded-xl border-2 border-amber-400 bg-amber-400/15 px-3 py-2 text-sm font-bold leading-snug text-cream break-words">
      {alert.label}
      <span className="mt-0.5 block text-xs font-semibold text-creamMuted">Para: {alert.foods.join(', ')}. Seguí los pasos de abajo sin saltear ninguno.</span>
    </p>
  );
}

function loadChecks(key: string, n: number): boolean[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? '[]') as unknown;
    if (Array.isArray(raw)) return Array.from({ length: n }, (_, k) => raw[k] === true);
  } catch {
    /* sin almacenamiento: se empieza de cero */
  }
  return Array(n).fill(false);
}

/**
 * "Cómo cocinarlo paso a paso 👨‍🍳": aviso de restricciones (siempre visible) y la preparación numerada con casillas
 * para ir marcando cada paso. Los pasos sólo nombran los alimentos del plato (o son los que escribió el profesional).
 */
export function CookingGuide({ plan, dish, storageKey }: { plan: NutritionistPlan; dish: PlanDish; storageKey: string }) {
  const steps = dishCookingSteps(plan, dish);
  const [open, setOpen] = useState(false);
  const [checks, setChecks] = useState<boolean[]>(() => loadChecks(storageKey, steps.length));
  const stepsKey = steps.join('|');
  useEffect(() => setChecks(loadChecks(storageKey, steps.length)), [storageKey, stepsKey, steps.length]);
  const toggle = (k: number) =>
    setChecks((prev) => {
      const next = prev.map((v, i) => (i === k ? !v : v));
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* sin almacenamiento */
      }
      return next;
    });
  const done = checks.filter(Boolean).length;
  const id = `pasos-${storageKey.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  return (
    <div>
      <ProcessingAlert plan={plan} dish={dish} />
      <CookingRestrictionsBanner plan={plan} />
      <div className="mt-2 rounded-xl border border-line">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-[48px] w-full items-center gap-2 px-3 text-left text-sm font-bold text-cream"
        >
          <ChefHat size={18} className="shrink-0 text-golden" />
          <span className="min-w-0 flex-1">Cómo cocinarlo paso a paso 👨‍🍳</span>
          <span className="shrink-0 text-xs font-semibold text-creamMuted tabular-nums">
            {done}/{steps.length}
          </span>
          <ChevronDown size={18} className={`shrink-0 text-creamMuted transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <div id={id} className="border-t border-line px-2 pb-2 pt-1">
            <p className="px-1 pt-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Preparación paso a paso</p>
            {canSpeak() && (
              <button type="button" className="btn-secondary mx-1 mt-1 min-h-[52px] w-[calc(100%-0.5rem)]" onClick={() => speak(steps.map((st, k) => `Paso ${k + 1}. ${st}`).join(' '))}>
                🔊 Escuchar los pasos
              </button>
            )}
            <ol className="mt-1 space-y-1">
              {steps.map((st, k) => (
                <li key={k}>
                  <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-surfaceHover">
                    <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-[#F5B700]" checked={checks[k] ?? false} onChange={() => toggle(k)} />
                    <span className={`min-w-0 break-words text-sm leading-snug ${checks[k] ? 'text-creamMuted line-through decoration-1' : 'text-cream'}`}>
                      <span className="font-bold">Paso {k + 1}.</span> {st}
                    </span>
                  </label>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
