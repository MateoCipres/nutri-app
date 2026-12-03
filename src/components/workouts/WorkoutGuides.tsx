import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Check, Dumbbell, Timer } from 'lucide-react';
import {
  carbFoodSuggestions,
  formatGap,
  fromMinutes,
  planDaySchedule,
  postWorkoutTargets,
  preWorkoutGuide,
  proteinFoodSuggestions,
  type PreWindow,
} from '../../services/workoutMath';
import type { FoodItem } from '../../types/nutrition';

/** Guía de qué comer antes y después según el tiempo disponible. */
export function PrePostGuideCard({ weightKg, foods }: { weightKg: number; foods: FoodItem[] }) {
  const [win, setWin] = useState<PreWindow>('largo');
  const pre = preWorkoutGuide(weightKg, win);
  const post = postWorkoutTargets(weightKg, 2);
  const carbTarget = Math.round((pre.carbs.min + pre.carbs.max) / 2);
  const preFoods = useMemo(() => carbFoodSuggestions(foods, carbTarget, 2), [foods, carbTarget]);
  const preProtein = useMemo(
    () => (pre.protein ? proteinFoodSuggestions(foods, Math.round((pre.protein.min + pre.protein.max) / 2), 1) : []),
    [foods, pre.protein],
  );

  return (
    <section className="card space-y-3 p-4" aria-label="Guía pre y post entreno">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <Timer size={20} className="text-golden" /> Guía pre / post entreno
      </h2>
      <div>
        <p className="mb-1.5 text-sm text-creamMuted">¿Cuánto falta para entrenar?</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tiempo hasta entrenar">
          {(
            [
              ['largo', '2–3 h'],
              ['corto', '30–60 min'],
            ] as [PreWindow, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={win === id} onClick={() => setWin(id)} className={`chip justify-center ${win === id ? 'chip-on' : 'chip-off'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl bg-charcoal p-3">
        <p className="text-sm font-semibold text-cream">{pre.title}</p>
        <p className="mt-1 text-sm text-golden tabular-nums">
          Carbohidratos {pre.carbs.min}–{pre.carbs.max} g{pre.protein && ` · Proteína ${pre.protein.min}–${pre.protein.max} g`}
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-creamMuted">
          {pre.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        {(preFoods.length > 0 || preProtein.length > 0) && (
          <p className="mt-2 text-sm text-cream">
            Con tu base:{' '}
            {[...preFoods, ...preProtein].map((f, i, arr) => (
              <span key={f.key}>
                {f.name} <span className="text-creamMuted">({f.amountLabel})</span>
                {i < arr.length - 1 ? ' + ' : ''}
              </span>
            ))}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-line p-3">
        <p className="text-sm font-semibold text-cream">Después (dentro de las 2 h)</p>
        <p className="mt-1 text-sm text-golden tabular-nums">
          Proteína {post.protein.min}–{post.protein.max} g · Carbohidratos {post.carbs.min}–{post.carbs.max} g
        </p>
        <p className="mt-1 text-sm text-creamMuted">Cuando registrás un entreno, la tarjeta de recuperación ajusta los carbohidratos a lo que hiciste.</p>
      </div>
    </section>
  );
}

const PLAN_KEY = 'workoutSchedulePlanner';

function readPlan(): { breakfast: string; gymStart: string; duration: string } {
  try {
    const raw = localStorage.getItem(PLAN_KEY);
    if (raw) return { breakfast: '08:00', gymStart: '18:00', duration: '90', ...JSON.parse(raw) };
  } catch {
    /* sin almacenamiento: valores por defecto */
  }
  return { breakfast: '08:00', gymStart: '18:00', duration: '90' };
}

/** Planificador del día: 4 comidas separadas 3–4 h con el gimnasio ubicado respetando la digestión. */
export function SchedulePlannerCard() {
  const [plan, setPlan] = useState(readPlan);
  useEffect(() => {
    try {
      localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    } catch {
      /* ignorar */
    }
  }, [plan]);

  const duration = Math.min(300, Math.max(15, Number(plan.duration) || 60));
  const schedule = useMemo(
    () => planDaySchedule({ breakfast: plan.breakfast || '08:00', gymStart: plan.gymStart || '18:00', gymDurationMin: duration }),
    [plan.breakfast, plan.gymStart, duration],
  );

  return (
    <section className="card space-y-3 p-4" aria-label="Planificador de horarios">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <CalendarClock size={20} className="text-golden" /> Planificador de horarios
      </h2>
      <div className="grid grid-cols-3 gap-2">
        <label className="min-w-0">
          <span className="field-label truncate">Desayuno</span>
          <input type="time" className="field px-2" value={plan.breakfast} onChange={(e) => setPlan((p) => ({ ...p, breakfast: e.target.value }))} />
        </label>
        <label className="min-w-0">
          <span className="field-label truncate">Gimnasio</span>
          <input type="time" className="field px-2" value={plan.gymStart} onChange={(e) => setPlan((p) => ({ ...p, gymStart: e.target.value }))} />
        </label>
        <label className="min-w-0">
          <span className="field-label truncate">Minutos</span>
          <input className="field px-2 tabular-nums" inputMode="numeric" value={plan.duration} onChange={(e) => setPlan((p) => ({ ...p, duration: e.target.value }))} />
        </label>
      </div>

      <ol className="relative space-y-1 border-l border-line pl-4">
        {schedule.items.map((it) => (
          <li key={it.id} className={`relative rounded-xl px-3 py-2 ${it.kind === 'gym' ? 'bg-golden text-charcoal' : 'bg-charcoal'}`}>
            <span className={`absolute -left-[21px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full ${it.kind === 'gym' ? 'bg-golden' : 'bg-creamMuted'}`} aria-hidden />
            <div className="flex items-center justify-between gap-2">
              <span className={`flex min-w-0 items-center gap-1.5 font-semibold ${it.kind === 'gym' ? '' : 'text-cream'}`}>
                {it.kind === 'gym' && <Dumbbell size={16} />}
                <span className="truncate">{it.label}</span>
                {it.tag && (
                  <span className="shrink-0 rounded-full border border-golden/50 px-1.5 text-[10px] font-semibold uppercase text-golden">{it.tag === 'pre' ? 'Pre' : 'Post'}</span>
                )}
              </span>
              <span className={`shrink-0 text-sm font-bold tabular-nums ${it.kind === 'gym' ? '' : 'text-golden'}`}>
                {fromMinutes(it.start)}
                {it.end != null && `–${fromMinutes(it.end)}`}
              </span>
            </div>
          </li>
        ))}
      </ol>

      <ul className="space-y-1.5">
        {schedule.checks.map((c) => (
          <li key={c.text} className="flex gap-2 text-sm">
            {c.ok ? <Check size={18} className="mt-0.5 shrink-0 text-golden" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#D97706]" />}
            <span className={c.ok ? 'text-cream' : 'text-[#D97706]'}>{c.text}</span>
          </li>
        ))}
      </ul>
      {schedule.tips.map((t) => (
        <p key={t} className="rounded-xl border border-line p-3 text-sm text-creamMuted">
          {t}
        </p>
      ))}
      <p className="text-[11px] leading-snug text-creamMuted">
        Reglas: 3–4 h entre comidas, comida pesada (almuerzo o cena) al menos 2–3 h antes de entrenar, liviana al menos 30 min antes. Duración del
        entreno: {formatGap(duration)}.
      </p>
    </section>
  );
}
