import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeftRight, Check, ClipboardList, Droplet, Inbox, RefreshCw, Undo2 } from 'lucide-react';
import { db } from '../../db/database';
import { ensurePlanDay, setDishEaten, substituteDayItem, swapDayDish } from '../../hooks/useClinical';
import { eatenDishLiquidsMl, fluidLevel, substitutesFor } from '../../services/clinicalTools';
import { fluidGoal } from '../../services/foodGuide';
import { SafetyCheckCard, SodiumBanner, ToleranceControl } from './ClinicalTools';
import { FEELING_LABELS } from '../../services/medications';
import { ClinicalDisclaimer } from './ClinicalDisclaimer';
import { MedicationPills, MedicationTodayCard } from './Medication';
import { CookingGuide, DishIngredients } from './CookingGuide';
import type { FluidKind, NutritionistPlan, PlanDish, WellbeingFeeling } from '../../types/nutrition';
import { currentTimeHHmm, toDateKey } from '../../utils/helpers';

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
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold text-cream">Hoy</h1>
        <p className="text-sm text-creamMuted">{longDate}</p>
      </div>
      {plan && <SodiumBanner plan={plan} />}
      <MedicationPills />
      <MedicationTodayCard onManage={onManageMeds} />
      {plan ? (
        <>
          <PlanTodayCard plan={plan} date={today} />
          <LimitsCard plan={plan} date={today} />
          <SafetyCheckCard plan={plan} />
          {onReceivePlan && (
            <button type="button" className="btn-secondary min-h-[48px] w-full" onClick={onReceivePlan}>
              <Inbox size={18} /> ¿El médico cambió la dieta? Recibir plan nuevo
            </button>
          )}
        </>
      ) : (
        <section className="card space-y-3 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-cream">
            <ClipboardList size={20} className="text-golden" /> Tu plan del día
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
      )}
      <WellbeingCard date={today} />
      <ClinicalDisclaimer />
    </div>
  );
}


function PlanTodayCard({ plan, date }: { plan: NutritionistPlan; date: string }) {
  // null = no hay menú todavía (se genera); undefined = cargando.
  const day = useLiveQuery(async () => (await db.planDays.where('date').equals(date).first()) ?? null, [date]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (day === undefined) return;
    if (!day || day.planId !== plan.id) void ensurePlanDay(plan, date);
  }, [day, plan, date]);
  if (!day || day.planId !== plan.id) return <section className="card h-40 animate-pulse p-4" aria-label="Plan del día" />;
  const eaten = day.dishes.filter((d) => d.eatenAt).length;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card p-4" aria-label="Plan del día">
      <div className="flex items-baseline gap-2">
        <h2 className="flex-1 text-base font-bold text-cream">Tu plan de hoy</h2>
        <span className="text-sm text-creamMuted tabular-nums">
          {eaten}/{day.dishes.length} comidas
        </span>
      </div>
      <p className="truncate text-xs text-creamMuted">{plan.name}</p>
      <ul className="mt-3 space-y-3">
        {day.dishes.map((d) => (
          <DishCard
            key={d.mealId}
            plan={plan}
            date={date}
            dish={d}
            busy={busy === d.mealId}
            onEat={() => run(d.mealId, () => setDishEaten(date, d.mealId, d.eatenAt ? null : currentTimeHHmm()))}
            onSwap={() => run(d.mealId, () => swapDayDish(plan, date, d.mealId))}
          />
        ))}
      </ul>
      {plan.prohibited.length > 0 && (
        <p className="mt-3 text-xs text-creamMuted">
          <span className="font-semibold text-cream">Evitá:</span> {plan.prohibited.join(', ')}.
        </p>
      )}
    </section>
  );
}

function DishCard({ plan, date, dish, busy, onEat, onSwap }: { plan: NutritionistPlan; date: string; dish: PlanDish; busy: boolean; onEat: () => void; onSwap: () => void }) {
  const done = !!dish.eatenAt;
  return (
    <li className={`rounded-2xl border p-3 ${done ? 'border-golden/40 bg-golden/5' : 'border-line'}`}>
      <p className="text-xs font-bold uppercase tracking-wide text-golden">
        {dish.mealLabel}
        {dish.time && <span className="font-semibold text-creamMuted"> · {dish.time}</span>}
      </p>
      <p className={`mt-0.5 font-bold ${done ? 'text-creamMuted line-through decoration-1' : 'text-cream'}`}>{dish.name}</p>
      {dish.items.length > 0 ? (
        <>
          {done ? <DishIngredients dish={dish} plan={plan} /> : <SubstitutableIngredients plan={plan} date={date} dish={dish} />}
          {!done && <CookingGuide plan={plan} dish={dish} storageKey={`kcala-pasos-${date}-${dish.mealId}-${dish.seed}`} />}
        </>
      ) : (
        <p className="mt-1 text-sm text-creamMuted">Esta comida no tiene alimentos permitidos cargados (o todos están en tu lista de prohibidos): completala en Perfil → Ver / editar con lo que indica tu profesional.</p>
      )}
      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        {done ? (
          <button type="button" disabled={busy} className="inline-flex min-h-[48px] items-center gap-1.5 text-sm font-semibold text-golden" onClick={onEat}>
            <Check size={18} /> Comido a las {dish.eatenAt} · <Undo2 size={14} /> deshacer
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} className="btn-primary min-h-[48px]" onClick={onEat}>
              Marcar como comido ✅
            </button>
            <button type="button" disabled={busy} className="btn-secondary min-h-[48px] px-3" onClick={onSwap} aria-label={`Cambiar plato de ${dish.mealLabel}`}>
              <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> Cambiar
            </button>
          </>
        )}
      </div>
      <ToleranceControl date={date} dish={dish} />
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
                {i.substitutedFrom && <span className="text-xs text-golden"> (equivalente de {i.substitutedFrom.food})</span>}
              </span>
              <span className="max-w-[50%] shrink-0 text-right font-semibold text-cream">{amount(i, plan.proteinPortion)}</span>
            </div>
            {options.length > 0 && (
              <button
                type="button"
                aria-expanded={open === k}
                className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-golden"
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

/**
 * Líquidos del día con el tope del profesional (reemplaza la meta de hidratación estándar): suma agua, mate, té,
 * infusiones y caldos anotados acá más los líquidos (ml) de las comidas del plan ya marcadas como comidas.
 */
function LimitsCard({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const water = useLiveQuery(() => db.waterLogs.where('date').equals(date).toArray(), [date]);
  const day = useLiveQuery(() => db.planDays.where('date').equals(date).first(), [date]);
  const [kind, setKind] = useState<FluidKind>('agua');
  const goal = fluidGoal(plan);
  if (!goal) return null;
  const target = goal.ml;
  const isMin = goal.type === 'min';
  const logs = water ?? [];
  const fromMeals = day && day.planId === plan.id ? eatenDishLiquidsMl(day.dishes) : 0;
  const ml = logs.reduce((a, w) => a + w.ml, 0) + fromMeals;
  const level = isMin ? 'ok' : fluidLevel(ml, target);
  const reached = isMin && ml >= target;
  const last = logs.reduce<(typeof logs)[number] | null>((a, w) => (!a || (w.id ?? 0) > (a.id ?? 0) ? w : a), null);
  const add = (n: number) => db.waterLogs.add({ date, time: currentTimeHHmm(), ml: n, kind });
  const bar = reached ? 'bg-emerald-400' : level === 'tope' ? 'bg-red-500' : level === 'cerca' ? 'bg-[#D97706]' : 'bg-golden';
  return (
    <section className="card space-y-3 p-4" aria-label="Líquidos del día" data-fluid-type={goal.type}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h2 className="flex items-center gap-1.5 text-base font-bold text-cream">
          <Droplet size={18} className="text-golden" /> Líquidos del día
        </h2>
        <span className={`text-sm tabular-nums ${level === 'ok' ? 'text-creamMuted' : 'font-bold text-amber-300'}`}>
          {ml} / {target} ml {isMin ? 'mínimo' : 'máx.'}
        </span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-surfaceHover" role="progressbar" aria-valuenow={ml} aria-valuemin={0} aria-valuemax={target} aria-label={isMin ? 'Meta mínima de líquidos' : 'Tope de líquidos'}>
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.min(100, (ml / target) * 100)}%` }} />
      </div>
      {isMin ? (
        reached ? (
          <p role="status" className="rounded-xl border border-emerald-400 bg-emerald-500/15 px-3 py-2 text-sm font-bold text-cream">
            ✅ Llegaste a tu mínimo de líquidos del día ({target} ml), como indicó tu médico.
          </p>
        ) : (
          <p className="text-sm text-cream">
            <span className="font-bold">Meta mínima: {target} ml.</span> Te faltan {target - ml} ml. Cuenta agua, mate, té, infusiones y caldos{fromMeals ? ` (incluye ${fromMeals} ml de comidas del plan)` : ''}.
          </p>
        )
      ) : level === 'tope' ? (
        <p role="alert" className="rounded-xl border border-red-400 bg-red-500/15 px-3 py-2 text-sm font-bold text-cream">
          🚫 Llegaste al tope de líquidos que indicó tu profesional{ml > target ? ` (te pasaste ${ml - target} ml)` : ''}. No tomes más hoy sin consultarlo.
        </p>
      ) : level === 'cerca' ? (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-400/15 px-3 py-2 text-sm font-bold text-cream">
          ⚠️ Estás cerca del tope: te quedan {target - ml} ml para todo el día.
        </p>
      ) : (
        <p className="text-xs text-creamMuted">Te quedan {target - ml} ml. Cuenta agua, mate, té, infusiones y caldos{fromMeals ? ` (incluye ${fromMeals} ml de comidas del plan)` : ''}.</p>
      )}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Qué tomaste">
        {FLUID_KINDS.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={kind === f.id} className={`chip min-h-[44px] ${kind === f.id ? 'chip-on' : 'chip-off'}`} onClick={() => setKind(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[100, 200, 250].map((n) => (
          <button key={n} type="button" className="btn-secondary min-h-[48px] px-1 text-sm" onClick={() => add(n)}>
            +{n} ml
          </button>
        ))}
      </div>
      {last?.id != null && (
        <button type="button" className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-creamMuted" onClick={() => db.waterLogs.delete(last.id!)}>
          <Undo2 size={14} /> Quitar lo último ({last.ml} ml)
        </button>
      )}
    </section>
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
    <section className="card space-y-3 p-4" aria-label="Bienestar de hoy">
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
              log?.feeling === f.id ? 'border-golden bg-golden text-charcoal' : 'border-line bg-surfaceHover text-cream'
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
