import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createTapGuard } from '../../utils/tapGuard';
import { ArrowLeftRight, Check, ClipboardList, Droplet, Inbox, Plus, RefreshCw, Undo2, UtensilsCrossed } from 'lucide-react';
import { db } from '../../db/database';
import { addClinicalExtra, ensurePlanDay, setDayDish, setDishEaten, setDishSkipped, setPlanSnack, substituteDayItem } from '../../hooks/useClinical';
import { checkPhraseForDay, dayItems } from '../../services/dayBalance';
import { effectiveMeals, isSnackMeal, snackMeal } from '../../services/planGenerator';
import { DishChooserSheet, MealBuilderSheet } from './MealBuilder';
import { eatenDishLiquidsMl, fluidLevel, substitutesFor } from '../../services/clinicalTools';
import { fluidGoal } from '../../services/foodGuide';
import { SafetyCheckCard, SodiumBanner, ToleranceControl } from './ClinicalTools';
import { FEELING_LABELS } from '../../services/medications';
import { ClinicalDisclaimer } from './ClinicalDisclaimer';
import { MedicationTodayCard, medLock, useMarkWithUndo, useTodayMedication } from './Medication';
import { BalancePanel, ClinicalAddSheet, EXTRA_MEAL, ExtrasList, VoiceBar, useTodayItems } from './DayLog';
import { UndoProvider, useUndo } from './Undo';
import type { ClinicalExtra } from '../../types/nutrition';
import { toMin } from '../../services/medications';
import { CookingGuide, DishIngredients } from './CookingGuide';
import type { FluidKind, NutritionistPlan, PlanDish, WellbeingFeeling } from '../../types/nutrition';
import { currentTimeHHmm, shiftDateKey, toDateKey } from '../../utils/helpers';

interface ClinicalTodayProps {
  plan: NutritionistPlan | null;
  onLoadPlan: () => void;
  onManageMeds: () => void;
  /** Recibir un plan nuevo de un familiar (QR, código o archivo). */
  onReceivePlan?: () => void;
}

/** Hoy en modo Dieta Recetada: medicación, plan del día, topes y bienestar. */
export function ClinicalToday({ plan, onLoadPlan, onManageMeds, onReceivePlan }: ClinicalTodayProps) {
  const today = toDateKey();
  const raw = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  const longDate = raw.charAt(0).toUpperCase() + raw.slice(1);
  return (
    <UndoProvider>
      <h1 className="sr-only">Hoy, {longDate}</h1>
      <div className="clinical-today space-y-5">
        {plan ? (
          <>
            <LimitsCard plan={plan} date={today} />
            <NowCard plan={plan} date={today} />
            <TodaySafetyCheck plan={plan} date={today} />
            <SodiumBanner plan={plan} />
            <MedicationTodayCard onManage={onManageMeds} />
            <PlanTodayCard plan={plan} date={today} />
            <BalancePanel plan={plan} date={today} />
            {onReceivePlan && (
              <button type="button" className="btn-secondary min-h-[52px] w-full" onClick={onReceivePlan}>
                <Inbox size={18} /> ¿El médico cambió la dieta? Recibir plan nuevo
              </button>
            )}
          </>
        ) : (
          <>
          <NowCard plan={plan} date={today} />
          <MedicationTodayCard onManage={onManageMeds} />
          <section className="card space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-base font-bold text-cream">
              <ClipboardList size={20} className="text-accent" /> Tu plan del día
            </h2>
            <p className="text-sm text-creamMuted">Cargá la indicación de tu médico o nutricionista y KCALA arma cada día un menú con esos gramos exactos.</p>
            <button type="button" className="btn-primary w-full" onClick={onLoadPlan}>
              Cargar mi plan 📋
            </button>
            {onReceivePlan && (
              <button type="button" className="btn-secondary min-h-[56px] w-full" onClick={onReceivePlan}>
                <Inbox size={20} /> Recibir plan de un familiar
              </button>
            )}
          </section>
          </>
        )}
        <WellbeingCard date={today} />
        <ClinicalDisclaimer />
        {plan && <VoiceBar plan={plan} date={today} />}
      </div>
    </UndoProvider>
  );
}

/** El semáforo de Hoy cruza la pregunta con lo ya registrado hoy (cupo diario). */
function TodaySafetyCheck({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const { items, fluidsMl } = useTodayItems(plan, date);
  return <SafetyCheckCard plan={plan} today={items} fluidsMl={fluidsMl} />;
}

/** "Lo que toca ahora": el remedio atrasado o la próxima comida, con la acción en un toque. */
function NowCard({ plan, date }: { plan: NutritionistPlan | null; date: string }) {
  const med = useTodayMedication();
  const markUndo = useMarkWithUndo();
  const offer = useUndo();
  const day = useLiveQuery(async () => (await db.planDays.where('date').equals(date).first()) ?? null, [date]);
  const [busy, setBusy] = useState(false);
  if (!med || day === undefined) return null;
  const lateMed = med.items.find((i) => i.status === 'pendiente' && i.late && !medLock(i, med.items, med.nowMin));
  const dishes = plan && day && day.planId === plan.id ? day.dishes.filter((d) => !d.eatenAt && !d.skipped && d.items.length > 0) : [];
  const nowMin = med.nowMin;
  // La comida que toca: la más reciente sin comer cuya hora ya llegó (o falta menos de 1 h); si no, la próxima.
  const due = dishes.filter((d) => d.time && toMin(d.time) <= nowMin + 60);
  const dish = due[due.length - 1] ?? dishes[0];
  const nextMed = med.items.find((i) => i.status === 'pendiente' && !i.late);
  if (!lateMed && !dish && !nextMed && !med.items.length && !plan) return null;
  return (
    <section className="card card-action !bg-golden/15 p-4" aria-label="Lo que toca ahora">
      <h2 className="text-lg font-extrabold text-accent">Lo que toca ahora</h2>
      {lateMed ? (
        <>
          <p className="mt-1 break-words text-xl font-bold text-cream">
            💊 {lateMed.medication.name} · {lateMed.time}
          </p>
          <p className="text-sm text-creamMuted">{lateMed.medication.dose}</p>
          <button type="button" className="btn-primary mt-3 min-h-[56px] w-full text-lg" onClick={() => void markUndo(lateMed, 'tomado', med.today)}>
            ✅ Ya lo tomé
          </button>
        </>
      ) : dish ? (
        <>
          <p className="mt-1 break-words text-xl font-bold text-cream">
            🍽️ {dish.mealLabel.replace(/\s*\(.*\)/, '')}
            {dish.time ? ` · ${dish.time}` : ''}
          </p>
          <p className="break-words text-base text-cream">{dish.name}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              className="btn-primary col-span-2 min-h-[56px] text-lg"
              onClick={async () => {
                setBusy(true);
                try {
                  await setDishEaten(date, dish.mealId, currentTimeHHmm());
                  offer(`Marcaste ${dish.mealLabel.replace(/\s*\(.*\)/, '')} como comido.`, () => setDishEaten(date, dish.mealId, null));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Marcar como comido ✅
            </button>
            <button type="button" className="btn-secondary col-span-2 min-h-[52px]" onClick={() => document.querySelector(`[data-meal="${dish.mealId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              Ver el plato y cómo prepararlo
            </button>
          </div>
        </>
      ) : nextMed ? (
        <p className="mt-1 break-words text-lg font-bold text-cream">
          ✅ Todo al día. Próximo remedio: {nextMed.medication.name} a las {nextMed.time}.
        </p>
      ) : (
        <p className="mt-1 text-lg font-bold text-cream">✅ Todo al día por ahora.</p>
      )}
    </section>
  );
}

function PlanTodayCard({ plan, date }: { plan: NutritionistPlan; date: string }) {
  // null = no hay menú todavía (se genera); undefined = cargando.
  const day = useLiveQuery(async () => (await db.planDays.where('date').equals(date).first()) ?? null, [date]);
  const [busy, setBusy] = useState<string | null>(null);
  const [chooser, setChooser] = useState<string | null>(null);
  const [builder, setBuilder] = useState<{ mealId?: string } | null>(null);
  const [adding, setAdding] = useState<{ mealId?: string } | null>(null);
  const { extras, dishes: todayDishes } = useTodayItems(plan, date);
  const offer = useUndo();
  // "↻ Repetir ayer": lo que se comió ayer en cada comida (plato marcado como comido y lo agregado a mano).
  const yesterday = shiftDateKey(date, -1);
  const yDay = useLiveQuery(() => db.planDays.where('date').equals(yesterday).first(), [yesterday]);
  const yExtras = useLiveQuery(() => db.clinicalExtras.where('date').equals(yesterday).toArray(), [yesterday]);
  const meals = effectiveMeals(plan);
  const mealIds = meals.map((m) => m.id).join('|');
  useEffect(() => {
    if (day === undefined) return;
    // También suma la colación a un menú ya guardado (sin tocar lo que había).
    const ids = mealIds.split('|');
    const stale = !day || day.planId !== plan.id || ids.some((id) => !day.dishes.some((d) => d.mealId === id)) || day.dishes.some((d) => d.optional && !d.eatenAt && !ids.includes(d.mealId));
    if (stale) void ensurePlanDay(plan, date);
  }, [day, plan, date, mealIds]);
  if (!day || day.planId !== plan.id) return <section className="card h-40 animate-pulse p-4" aria-label="Plan del día" />;
  // La colación (opcional) cuenta sólo si se comió; salteada, no cuenta.
  const counted = day.dishes.filter((d) => !d.skipped && (!d.optional || d.eatenAt));
  const eaten = counted.filter((d) => d.eatenAt).length;
  const chooserMeal = chooser ? meals.find((m) => m.id === chooser) : undefined;
  const chooserDish = chooser ? day.dishes.find((d) => d.mealId === chooser) : undefined;
  const canAddSnack = plan.snack === false && plan.id != null && !plan.meals.some((m) => isSnackMeal(m)) && !!snackMeal(plan);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card py-4" aria-label="Plan del día">
      <div className="flex items-baseline gap-2">
        <h2 className="flex-1 text-base font-bold text-cream">Tu plan de hoy</h2>
        <span className="text-sm text-creamMuted tabular-nums">
          {eaten}/{counted.length} comidas
        </span>
      </div>
      <p className="truncate text-xs text-creamMuted">{plan.name}</p>
      <button type="button" className="btn-primary mt-3 min-h-[48px] w-full" onClick={() => setBuilder({ mealId: day.dishes.find((d) => !d.eatenAt && !d.skipped)?.mealId })}>
        <Plus size={18} /> Armar comida / Elegir alimentos
      </button>
      <button type="button" className="btn-secondary mt-2 min-h-[52px] w-full" onClick={() => setAdding({})}>
        <Plus size={18} /> Agregar alimento / comida libre
      </button>
      <ul className="kc-enter mt-2 divide-y divide-line">
        {day.dishes.map((d) => (
          <DishCard
            key={d.mealId}
            plan={plan}
            date={date}
            dish={d}
            busy={busy === d.mealId}
            extras={extras.filter((e) => e.mealId === d.mealId)}
            onAddFree={() => setAdding({ mealId: d.mealId })}
            onRepeat={(() => {
              // Sólo con la comida de hoy vacía y algo comido ayer en esa misma comida (del mismo plan).
              if (d.eatenAt || d.skipped || extras.some((e) => e.mealId === d.mealId)) return undefined;
              const yDish = yDay && yDay.planId === plan.id ? yDay.dishes.find((x) => x.mealId === d.mealId && x.eatenAt && !x.skipped) : undefined;
              const yEx = (yExtras ?? []).filter((e) => e.mealId === d.mealId && !e.planned);
              if (!yDish && !yEx.length) return undefined;
              const count = (yDish ? 1 : 0) + yEx.length;
              return {
                label: `↻ Repetir ayer (${count} ${count === 1 ? 'cosa' : 'cosas'})`,
                run: () =>
                  run(d.mealId, async () => {
                    const prevDish = d;
                    const now = currentTimeHHmm();
                    if (yDish) {
                      await setDayDish(date, d.mealId, yDish);
                      await setDishEaten(date, d.mealId, now);
                    }
                    // Cada alimento se vuelve a revisar con la guía de HOY: lo que hoy no está permitido no se copia.
                    const ids: number[] = [];
                    const blocked: string[] = [];
                    const added: ClinicalExtra[] = [];
                    for (const e of yEx) {
                      const r = checkPhraseForDay(e.text, plan, dayItems(plan, todayDishes, [...extras, ...added]));
                      const status = r?.status ?? 'no-figura';
                      if (status === 'prohibido') {
                        blocked.push(e.text);
                        continue;
                      }
                      const row = { date, mealId: d.mealId, mealLabel: d.mealLabel, text: e.text, status, ...(e.foodId != null ? { foodId: e.foodId } : {}) };
                      ids.push((await addClinicalExtra(row)) as number);
                      added.push({ ...row, createdAt: Date.now() });
                    }
                    const note = blocked.length ? ` No se copió ${blocked.join(', ')}: hoy figura como no permitido.` : '';
                    offer(`Copiado desde ayer.${note}`, async () => {
                      await db.clinicalExtras.bulkDelete(ids);
                      if (yDish) {
                        await setDishEaten(date, d.mealId, null);
                        await setDayDish(date, d.mealId, prevDish);
                      }
                    });
                  }),
              };
            })()}
            onEat={() =>
              run(d.mealId, async () => {
                const prev = d.eatenAt ?? null;
                await setDishEaten(date, d.mealId, prev ? null : currentTimeHHmm());
                if (!prev) offer(`Marcaste ${d.mealLabel.replace(/\s*\(.*\)/, '')} como comido.`, () => setDishEaten(date, d.mealId, null));
              })
            }
            onSwap={() => setChooser(d.mealId)}
            onBuild={() => setBuilder({ mealId: d.mealId })}
            onSkip={d.optional ? () => run(d.mealId, () => setDishSkipped(date, d.mealId, !d.skipped)) : undefined}
            onRemoveSnack={d.optional && d.mealId === 'colacion' && plan.id != null ? () => run(d.mealId, () => setPlanSnack(plan.id!, false)) : undefined}
          />
        ))}
        {extras.some((e) => e.mealId === EXTRA_MEAL.id) && (
          <li className="py-4" data-meal="extra">
            <p className="text-xs font-bold uppercase tracking-wide text-accent">Extra (fuera de las comidas)</p>
            <ExtrasList extras={extras.filter((e) => e.mealId === EXTRA_MEAL.id)} />
          </li>
        )}
      </ul>
      {canAddSnack && (
        <button type="button" className="mt-3 min-h-[44px] text-sm font-semibold text-accent underline decoration-dotted underline-offset-4" onClick={() => void setPlanSnack(plan.id!, true)}>
          + Sumar colación de media mañana
        </button>
      )}
      {plan.prohibited.length > 0 && (
        <p className="mt-3 text-xs text-creamMuted">
          <span className="font-semibold text-cream">Evitá:</span> {plan.prohibited.join(', ')}.
        </p>
      )}
      {chooserMeal && chooserDish && <DishChooserSheet plan={plan} date={date} meal={chooserMeal} current={chooserDish} onClose={() => setChooser(null)} />}
      {builder && <MealBuilderSheet plan={plan} date={date} initialMealId={builder.mealId} onClose={() => setBuilder(null)} />}
      {adding && <ClinicalAddSheet plan={plan} date={date} initialMealId={adding.mealId} onClose={() => setAdding(null)} />}
    </section>
  );
}

interface DishCardProps {
  plan: NutritionistPlan;
  date: string;
  dish: PlanDish;
  busy: boolean;
  onEat: () => void;
  onSwap: () => void;
  onBuild: () => void;
  /** Sólo la colación (opcional): "Hoy no hice colación". */
  onSkip?: () => void;
  onRemoveSnack?: () => void;
  /** Lo agregado a mano en esta comida y cómo sumar más. */
  extras?: ClinicalExtra[];
  onAddFree?: () => void;
  /** "↻ Repetir ayer": sólo con esta comida vacía y algo comido ayer en la misma comida. */
  onRepeat?: { label: string; run: () => void };
}

export function DishCard({ plan, date, dish, busy, onEat, onSwap, onBuild, onSkip, onRemoveSnack, extras = [], onAddFree, onRepeat }: DishCardProps) {
  const done = !!dish.eatenAt;
  const skipped = !!dish.skipped;
  const shortLabel = dish.mealLabel.replace(/\s*\(.*\)/, '');
  return (
    <li className={`py-4 transition-opacity duration-300 ease-soft ${done ? 'opacity-65' : ''}`} data-meal={dish.mealId}>
      <p className="text-xs font-bold uppercase tracking-wide text-accent">
        {dish.mealLabel}
        {dish.time && <span className="font-semibold text-creamMuted"> · {dish.time}</span>}
        {dish.optional && <span className="font-semibold normal-case text-creamMuted"> · opcional</span>}
      </p>
      {skipped ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="flex-1 text-sm text-creamMuted">Hoy no hiciste colación (no cuenta para tu cumplimiento).</p>
          <button type="button" disabled={busy} className="min-h-[44px] text-sm font-semibold text-accent" onClick={onSkip}>
            <Undo2 size={14} className="inline" /> deshacer
          </button>
        </div>
      ) : (
        <>
          <p className={`mt-0.5 font-bold ${done ? 'text-creamMuted line-through decoration-1' : 'text-cream'}`}>
            {dish.name}
            {dish.custom && <span className="ml-1 text-xs font-semibold text-accent">· armada por vos</span>}
          </p>
          {dish.items.length > 0 ? (
            <>
              {done ? <DishIngredients dish={dish} plan={plan} /> : <SubstitutableIngredients plan={plan} date={date} dish={dish} />}
              {!done && <CookingGuide plan={plan} dish={dish} storageKey={`kcala-pasos-${date}-${dish.mealId}-${dish.seed}-${dish.name.length}`} />}
            </>
          ) : (
            <p className="mt-1 text-sm text-creamMuted">Esta comida no tiene alimentos permitidos cargados (o todos están en tu lista de prohibidos): completala en Perfil → Ver / editar con lo que indica tu profesional.</p>
          )}
          {onRepeat && !done && (
            <button
              type="button"
              disabled={busy}
              onClick={onRepeat.run}
              className="mt-2 inline-flex min-h-[44px] items-center press rounded-xl bg-golden/15 px-3 text-sm font-bold text-accent disabled:opacity-50"
            >
              {onRepeat.label}
            </button>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {done ? (
              <button type="button" disabled={busy} className="col-span-2 inline-flex min-h-[48px] items-center gap-1.5 text-sm font-semibold text-accent" onClick={onEat}>
                <Check size={18} /> Comido a las {dish.eatenAt} · <Undo2 size={14} /> deshacer
              </button>
            ) : (
              <>
                <button type="button" disabled={busy} className="btn-primary col-span-2 min-h-[48px]" onClick={onEat}>
                  Marcar como comido ✅
                </button>
                <button type="button" disabled={busy} className="btn-secondary min-h-[48px] px-2" onClick={onSwap} aria-label={`Cambiar plato de ${shortLabel}`}>
                  <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> Cambiar plato 🔄
                </button>
                <button type="button" disabled={busy} className="btn-secondary min-h-[48px] px-2" onClick={onBuild} aria-label={`Armar comida de ${shortLabel}`}>
                  <UtensilsCrossed size={16} /> Armar con permitidos 🧑‍🍳
                </button>
                {onSkip && (
                  <button type="button" disabled={busy} className="btn-secondary col-span-2 min-h-[44px]" onClick={onSkip}>
                    Hoy no hice colación
                  </button>
                )}
              </>
            )}
          </div>
          <ExtrasList extras={extras} />
          {onAddFree && (
            <button type="button" className="btn-secondary mt-2 min-h-[52px] w-full" onClick={onAddFree} aria-label={`Agregar comida libre en ${shortLabel}`}>
              <Plus size={16} /> Agregar comida libre
            </button>
          )}
          {onRemoveSnack && !done && (
            <button type="button" disabled={busy} className="mt-1 min-h-[44px] text-xs font-semibold text-creamMuted underline decoration-dotted underline-offset-4" onClick={onRemoveSnack}>
              No uso colación: sacarla de mi plan
            </button>
          )}
          <ToleranceControl date={date} dish={dish} />
        </>
      )}
    </li>
  );
}

const amount = (i: { grams?: number; ml?: number; group?: string }, portion?: string) =>
  i.ml ? `${i.ml} ml` : i.grams ? `${i.grams} g` : portion && (i.group === 'proteina' || i.group === 'legumbre') ? portion : 'según tu plan';

/**
 * Ingredientes del plato de hoy. Si el profesional dejó un equivalente para un alimento, aparece "Cambiar por
 * equivalente del médico" con SÓLO esas opciones (nunca el buscador general de alimentos).
 */
function SubstitutableIngredients({ plan, date, dish }: { plan: NutritionistPlan; date: string; dish: PlanDish }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <ul className="mt-1 space-y-1 text-sm text-creamMuted" aria-label={`Ingredientes de ${dish.mealLabel}`}>
      {dish.items.map((i, k) => {
        const options = substitutesFor(i, plan);
        return (
          <li key={k}>
            <div className="flex justify-between gap-2 tabular-nums">
              <span className="min-w-0 break-words">
                {i.food}
                {i.substitutedFrom && <span className="text-xs text-accent"> (equivalente de {i.substitutedFrom.food})</span>}
              </span>
              <span className="max-w-[50%] shrink-0 text-right font-semibold text-cream">{amount(i, plan.proteinPortion)}</span>
            </div>
            {options.length > 0 && (
              <button
                type="button"
                aria-expanded={open === k}
                className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-accent"
                onClick={() => setOpen(open === k ? null : k)}
              >
                <ArrowLeftRight size={14} /> Cambiar por equivalente del médico
              </button>
            )}
            {open === k && (
              <div className="mb-1 flex flex-wrap gap-2" role="group" aria-label={`Equivalentes de ${i.food}`}>
                {options.map((o) => (
                  <button
                    key={`${o.subIndex}-${o.food}`}
                    type="button"
                    className="chip chip-off min-h-[44px] max-w-full whitespace-normal break-words text-left"
                    onClick={async () => {
                      await substituteDayItem(plan, date, dish.mealId, k, o);
                      setOpen(null);
                    }}
                  >
                    {o.subIndex < 0 ? '↩ Volver a ' : ''}
                    {o.food} · {amount(o)}
                  </button>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const FLUID_KINDS: { id: FluidKind; label: string }[] = [
  { id: 'agua', label: 'Agua' },
  { id: 'mate', label: 'Mate' },
  { id: 'te', label: 'Té' },
  { id: 'infusion', label: 'Infusión' },
  { id: 'caldo', label: 'Caldo' },
];

/** Botones rápidos de líquidos (un toque): vaso 200 ml, mate 100 ml, medio litro 500 ml. */
const QUICK_FLUIDS: { label: string; ml: number; kind: FluidKind; name: string }[] = [
  { label: '💧 +1 Vaso', ml: 200, kind: 'agua', name: 'un vaso de agua' },
  { label: '🧉 +1 Mate', ml: 100, kind: 'mate', name: 'un mate' },
  { label: '🫗 +½ Litro', ml: 500, kind: 'agua', name: 'medio litro de agua' },
];

/**
 * Líquidos del día con el tope del profesional (reemplaza la meta de hidratación estándar): suma agua, mate, té,
 * infusiones y caldos anotados acá más los líquidos (ml) de las comidas del plan ya marcadas como comidas.
 */
function LimitsCard({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const water = useLiveQuery(() => db.waterLogs.where('date').equals(date).toArray(), [date]);
  const day = useLiveQuery(() => db.planDays.where('date').equals(date).first(), [date]);
  const offer = useUndo();
  const [kind, setKind] = useState<FluidKind>('agua');
  const [other, setOther] = useState(false);
  const goal = fluidGoal(plan);
  const target = goal?.ml ?? 0;
  const isMin = goal?.type === 'min';
  const logs = water ?? [];
  const fromMeals = day && day.planId === plan.id ? eatenDishLiquidsMl(day.dishes) : 0;
  const ml = logs.reduce((a, w) => a + w.ml, 0) + fromMeals;
  const level = !goal || isMin ? 'ok' : fluidLevel(ml, target);
  const reached = isMin && ml >= target;
  const last = logs.reduce<(typeof logs)[number] | null>((a, w) => (!a || (w.id ?? 0) > (a.id ?? 0) ? w : a), null);
  const [tapOk] = useState(() => createTapGuard());
  const add = async (n: number, k: FluidKind, name: string) => {
    // Doble toque accidental en "+1 Vaso": cuenta una sola vez (el tope de líquidos no se infla).
    if (!tapOk(`${k}-${n}`)) return;
    const id = await db.waterLogs.add({ date, time: currentTimeHHmm(), ml: n, kind: k });
    offer(`Sumaste ${name} (${n} ml).`, () => db.waterLogs.delete(id));
  };
  const atCap = !!goal && !isMin && level === 'tope';
  const bar = reached ? 'bg-safe-ink' : atCap ? 'bg-limit' : 'bg-golden';
  const status = !goal ? 'Sin tope indicado' : isMin ? (reached ? 'Meta cumplida' : `Faltan ${target - ml} ml`) : ml > target ? `Te pasaste ${ml - target} ml` : `Restan ${target - ml} ml`;
  return (
    <section className="space-y-3 pt-1" aria-label="Líquidos del día" data-fluid-type={goal?.type ?? 'none'}>
      <h2 className="sr-only">Líquidos del día</h2>
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-creamMuted">
          <Droplet size={13} aria-hidden /> Líquidos diarios
        </span>
        <span className={`text-xs font-semibold tabular-nums ${atCap ? 'text-avoid-ink' : 'text-accent'}`}>{status}</span>
      </div>
      <p className="flex items-baseline gap-1.5 tabular-nums">
        <span className="text-[42px] font-bold leading-none tracking-tight text-cream">{ml}</span>
        <span className="text-sm text-creamMuted">{goal ? ` / ${target} ml ${isMin ? 'mínimo' : 'máx.'}` : ' ml hoy'}</span>
      </p>
      {goal && (
        <div className="h-1.5 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuenow={ml} aria-valuemin={0} aria-valuemax={target} aria-label={isMin ? 'Meta mínima de líquidos' : 'Tope de líquidos'}>
          <div className={`kc-bar h-full w-full rounded-full ${bar}`} style={{ transform: `scaleX(${Math.min(1, ml / target)})` }} />
        </div>
      )}
      <ClinicalStrip plan={plan} date={date} />
      {!goal ? (
        <p className="text-xs text-creamMuted">Tu plan no tiene un tope de líquidos escrito. Anotalos igual para que el médico los vea.</p>
      ) : isMin ? (
        reached ? (
          <p role="status" className="rounded-2xl bg-safe px-3 py-2 text-sm font-bold text-safe-ink">
            ✅ Llegaste a tu mínimo de líquidos del día ({target} ml), como indicó tu médico.
          </p>
        ) : (
          <p className="text-sm text-cream">
            <span className="font-bold">Meta mínima: {target} ml.</span> Te faltan {target - ml} ml. Cuenta agua, mate, té, infusiones y caldos{fromMeals ? ` (incluye ${fromMeals} ml de comidas del plan)` : ''}.
          </p>
        )
      ) : level === 'tope' ? (
        <p role="alert" className="rounded-2xl bg-avoid px-3 py-2 text-sm font-bold text-avoid-ink">
          🚫 Llegaste al tope de líquidos que indicó tu profesional{ml > target ? ` (te pasaste ${ml - target} ml)` : ''}. No tomes más hoy sin consultarlo.
        </p>
      ) : level === 'cerca' ? (
        <p role="alert" className="rounded-2xl bg-caution px-3 py-2 text-sm font-bold text-caution-ink">
          ⚠️ Estás cerca del tope: te quedan {target - ml} ml para todo el día.
        </p>
      ) : (
        <p className="text-xs text-creamMuted">Te quedan {target - ml} ml. Cuenta agua, mate, té, infusiones y caldos{fromMeals ? ` (incluye ${fromMeals} ml de comidas del plan)` : ''}.</p>
      )}
      <div className="flex gap-2" aria-label="Sumar líquido en un toque" role="group">
        {QUICK_FLUIDS.map((f) => (
          <button
            key={f.label}
            type="button"
            title={atCap ? 'Llegaste al tope: anotalo sólo si ya lo tomaste' : undefined}
            className={`press inline-flex min-h-[48px] min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-[15px] font-semibold tabular-nums transition-[opacity,background-color] duration-300 ease-soft ${atCap ? 'bg-surface/60 text-creamMuted opacity-70' : 'bg-surface text-cream'}`}
            aria-label={f.label}
            onClick={() => void add(f.ml, f.kind, f.name)}
          >
            <span aria-hidden>{atCap ? `🔒 ${f.label.replace(/^\S+\s/, '')}` : f.label}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4">
        {last?.id != null && (
          <button
            type="button"
            className="inline-flex min-h-[52px] items-center gap-1 text-base font-semibold text-cream"
            onClick={async () => {
              if (!tapOk('quitar-ultimo')) return;
              const { id, ...rest } = last;
              await db.waterLogs.delete(id!);
              offer(`Quitaste ${last.ml} ml.`, () => db.waterLogs.add({ ...rest, id }));
            }}
          >
            ↩️ Deshacer último ({last.ml} ml)
          </button>
        )}
        <button type="button" aria-expanded={other} className="min-h-[52px] text-base font-semibold text-accent underline decoration-dotted underline-offset-4" onClick={() => setOther((o) => !o)}>
          Otra bebida o cantidad
        </button>
      </div>
      {other && (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Qué tomaste">
            {FLUID_KINDS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={kind === f.id} className={`chip min-h-[48px] ${kind === f.id ? 'chip-on' : 'chip-off'}`} onClick={() => setKind(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[100, 200, 250].map((n) => (
              <button key={n} type="button" className="btn-secondary min-h-[52px] px-1 text-sm" onClick={() => void add(n, kind, FLUID_KINDS.find((f) => f.id === kind)!.label.toLowerCase())}>
                +{n} ml
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Una columna de la tira clínica: nombre, valor y una aclaración corta. */
function StripCol({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 px-3 first:pl-0 last:pr-0">
      <dt className="mb-0.5 text-xs text-creamMuted">{label}</dt>
      <dd className="truncate text-sm font-bold leading-snug text-cream tabular-nums">{value}</dd>
      {note && <dd className="text-[11px] leading-snug text-creamMuted">{note}</dd>}
    </div>
  );
}

/**
 * Tira de 3 columnas bajo los líquidos: sodio, potasio y medicación. KCALA no cuenta miligramos de sodio ni de
 * potasio: muestra lo ya comido hoy que el plan marca como salado o con potasio, y el tope del médico si está escrito.
 */
function ClinicalStrip({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const { ready, items } = useTodayItems(plan, date);
  const med = useTodayMedication();
  if (!ready) return null;
  const eaten = items.filter((i) => i.eaten);
  const salty = eaten.filter((i) => i.salty).length;
  const potassium = eaten.filter((i) => i.potassium).length;
  const sodiumNote = plan.sodiumMg ? `tope ${plan.sodiumMg.toLocaleString('es-AR')} mg` : plan.noAddedSalt ? 'sin sal agregada' : undefined;
  const meds = med?.items ?? [];
  const taken = meds.filter((i) => i.status === 'tomado').length;
  return (
    <dl className="grid grid-cols-3 divide-x divide-line border-y border-line py-3.5">
      <StripCol label="Sodio" value={salty ? `${salty} ${salty === 1 ? 'salado' : 'salados'}` : 'Ninguno'} note={sodiumNote ?? 'salados hoy'} />
      <StripCol label="Potasio" value={potassium ? `${potassium} ${potassium === 1 ? 'alimento' : 'alimentos'}` : 'Ninguno'} note={potassium ? 'con potasio hoy' : 'alto hoy'} />
      <StripCol label="Medicación" value={meds.length ? `${taken} / ${meds.length}` : 'Sin remedios'} note={meds.length ? 'tomas hoy' : undefined} />
    </dl>
  );
}

const FEELINGS: { id: WellbeingFeeling; emoji: string }[] = [
  { id: 'bien', emoji: '🙂' },
  { id: 'cansancio', emoji: '😮‍💨' },
  { id: 'molestia', emoji: '🤢' },
];

/** ¿Cómo te sentiste hoy? Un registro por día (se puede cambiar) con nota libre. */
function WellbeingCard({ date }: { date: string }) {
  const log = useLiveQuery(() => db.wellbeingLogs.where('date').equals(date).last(), [date]);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => setNote(log?.note ?? ''), [log?.id, log?.note]);

  const save = (feeling: WellbeingFeeling, nextNote = note) =>
    db.transaction('rw', db.wellbeingLogs, async () => {
      const cur = await db.wellbeingLogs.where('date').equals(date).last();
      const row = { date, feeling, note: nextNote.trim() || undefined, createdAt: cur?.createdAt ?? Date.now() };
      if (cur?.id != null) await db.wellbeingLogs.put({ ...row, id: cur.id });
      else await db.wellbeingLogs.add(row);
    });

  return (
    <section className="card space-y-3 py-4" aria-label="Bienestar de hoy">
      <h2 className="text-base font-bold text-cream">¿Cómo te sentiste hoy?</h2>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Bienestar">
        {FEELINGS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={log?.feeling === f.id}
            onClick={() => save(f.id)}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-xs font-bold leading-tight ${
              log?.feeling === f.id ? 'border-golden bg-golden text-ink' : 'border-line bg-surfaceHover text-cream'
            }`}
          >
            <span className="text-xl" aria-hidden>
              {f.emoji}
            </span>
            {FEELING_LABELS[f.id]}
          </button>
        ))}
      </div>
      {log && (
        <div className="flex gap-2">
          <input
            aria-label="Nota libre"
            className="field min-w-0 flex-1"
            placeholder="Nota libre (opcional)"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setSaved(false);
            }}
          />
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={note.trim() === (log.note ?? '')}
            onClick={async () => {
              await save(log.feeling, note);
              setSaved(true);
            }}
          >
            {saved ? <Check size={16} /> : 'Guardar'}
          </button>
        </div>
      )}
    </section>
  );
}
