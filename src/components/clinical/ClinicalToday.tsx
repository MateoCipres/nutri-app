import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ClipboardList, Droplet, RefreshCw, Undo2 } from 'lucide-react';
import { db } from '../../db/database';
import { ensurePlanDay, setDishEaten, swapDayDish } from '../../hooks/useClinical';
import { FEELING_LABELS } from '../../services/medications';
import { ClinicalDisclaimer } from './ClinicalDisclaimer';
import { MedicationPills, MedicationTodayCard } from './Medication';
import type { NutritionistPlan, PlanDish, WellbeingFeeling } from '../../types/nutrition';
import { currentTimeHHmm, toDateKey } from '../../utils/helpers';

interface ClinicalTodayProps {
  plan: NutritionistPlan | null;
  onLoadPlan: () => void;
  onManageMeds: () => void;
  /** v12: "Contame tu día" + Asistente, debajo del título. */
  topSlot?: ReactNode;
}

/** Hoy en modo Dieta Recetada: medicación, plan del día, topes y bienestar. */
export function ClinicalToday({ plan, onLoadPlan, onManageMeds, topSlot }: ClinicalTodayProps) {
  const today = toDateKey();
  const raw = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  const longDate = raw.charAt(0).toUpperCase() + raw.slice(1);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold text-cream">Hoy</h1>
        <p className="text-sm text-creamMuted">{longDate}</p>
      </div>
      {topSlot}
      <MedicationPills />
      <MedicationTodayCard onManage={onManageMeds} />
      {plan ? (
        <>
          <PlanTodayCard plan={plan} date={today} />
          <LimitsCard plan={plan} date={today} />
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
        </section>
      )}
      <WellbeingCard date={today} />
      <ClinicalDisclaimer />
    </div>
  );
}

const amount = (i: { grams?: number; ml?: number }) => (i.ml ? `${i.ml} ml` : i.grams ? `${i.grams} g` : '');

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

function DishCard({ dish, busy, onEat, onSwap }: { dish: PlanDish; busy: boolean; onEat: () => void; onSwap: () => void }) {
  const done = !!dish.eatenAt;
  return (
    <li className={`rounded-2xl border p-3 ${done ? 'border-golden/40 bg-golden/5' : 'border-line'}`}>
      <p className="text-xs font-bold uppercase tracking-wide text-golden">
        {dish.mealLabel}
        {dish.time && <span className="font-semibold text-creamMuted"> · {dish.time}</span>}
      </p>
      <p className={`mt-0.5 font-bold ${done ? 'text-creamMuted line-through decoration-1' : 'text-cream'}`}>{dish.name}</p>
      {dish.items.length > 0 ? (
        <ul className="mt-1 space-y-0.5 text-sm text-creamMuted">
          {dish.items.map((i, k) => (
            <li key={k} className="flex justify-between gap-2 tabular-nums">
              <span className="min-w-0 truncate">{i.food}</span>
              <span className="shrink-0 font-semibold text-cream">{amount(i)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-creamMuted">Todas las opciones de esta comida están en tu lista de prohibidos: consultá a tu profesional qué reemplazo usar.</p>
      )}
      {!done && dish.tip && <p className="mt-2 text-xs leading-snug text-creamMuted">💡 {dish.tip}</p>}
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
    </li>
  );
}

/** Topes del día: líquidos (con el registro de agua existente) y sal. */
function LimitsCard({ plan, date }: { plan: NutritionistPlan; date: string }) {
  const water = useLiveQuery(() => db.waterLogs.where('date').equals(date).toArray(), [date]);
  if (!plan.maxLiquidsMl && !plan.noAddedSalt && !plan.sodiumMg) return null;
  const ml = (water ?? []).reduce((a, w) => a + w.ml, 0);
  const max = plan.maxLiquidsMl;
  const over = !!max && ml > max;
  const add = (n: number) => db.waterLogs.add({ date, time: currentTimeHHmm(), ml: n });
  return (
    <section className="card space-y-3 p-4" aria-label="Topes del día">
      <h2 className="text-base font-bold text-cream">Topes del día</h2>
      {max ? (
        <div>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="flex items-center gap-1.5 font-semibold text-cream">
              <Droplet size={16} className="text-golden" /> Líquidos
            </span>
            <span className={`tabular-nums ${over ? 'font-bold text-amber-300' : 'text-creamMuted'}`}>
              {ml} / {max} ml máx.
            </span>
          </div>
          <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-surfaceHover" role="progressbar" aria-valuenow={ml} aria-valuemax={max} aria-label="Líquidos del día">
            <div className={`h-full rounded-full ${over ? 'bg-[#D97706]' : 'bg-golden'}`} style={{ width: `${Math.min(100, (ml / max) * 100)}%` }} />
          </div>
          {over ? (
            <p className="mt-1 text-xs font-semibold text-amber-300">Superaste el tope de líquidos que indicó tu profesional.</p>
          ) : (
            <p className="mt-1 text-xs text-creamMuted">Te quedan {max - ml} ml (incluye agua, infusiones, sopas y leche).</p>
          )}
          <div className="mt-2 grid grid-cols-3 gap-2">
            {[100, 200, 250].map((n) => (
              <button key={n} type="button" className="chip chip-off min-h-[44px] justify-center" onClick={() => add(n)}>
                +{n} ml
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {(plan.noAddedSalt || plan.sodiumMg) && (
        <p className="rounded-xl bg-surfaceHover px-3 py-2 text-sm text-cream">
          🧂 {plan.noAddedSalt ? 'Sin sal agregada' : 'Sal controlada'}
          {plan.sodiumMg ? ` · sodio máx. ${plan.sodiumMg} mg/día` : ''}. Evitá caldos en cubo, fiambres y snacks salados.
        </p>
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
