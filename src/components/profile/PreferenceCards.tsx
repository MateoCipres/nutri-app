import { useEffect, useState } from 'react';
import { Backpack, Dumbbell, Footprints, Type } from 'lucide-react';
import { db } from '../../db/database';
import { cyclingExtra, parseLocaleNumber } from '../../services/nutritionMath';
import { DEFAULT_CALORIE_CYCLING, type CalorieCycling, type UserProfile } from '../../types/nutrition';

/** Actualiza un campo del perfil leyendo el valor actual dentro de la transacción (cambios rápidos no se pisan). */
function patchProfile(fields: (current: UserProfile) => Partial<UserProfile>) {
  return db.transaction('rw', db.profile, async () => {
    const cur = await db.profile.get(1);
    if (cur) await db.profile.update(1, fields(cur));
  });
}

/** Ciclado calórico: más calorías (en carbohidratos) los días en que registrás un entreno. */
export function CalorieCyclingCard({ profile, targetCalories }: { profile: UserProfile; targetCalories: number }) {
  const c = profile.calorieCycling ?? DEFAULT_CALORIE_CYCLING;
  const [text, setText] = useState(String(c.value));
  useEffect(() => setText(String(c.value)), [c.value, c.mode]);

  const save = (next: Partial<CalorieCycling>) =>
    patchProfile((cur) => ({ calorieCycling: { ...DEFAULT_CALORIE_CYCLING, ...cur.calorieCycling, ...next } }));

  const commitValue = () => {
    const v = parseLocaleNumber(text);
    const max = c.mode === 'pct' ? 30 : 800;
    if (Number.isFinite(v) && v > 0) void save({ value: Math.min(max, Math.round(v)) });
    else setText(String(c.value));
  };

  const extra = cyclingExtra(targetCalories, { ...c, enabled: true });

  return (
    <section className="card space-y-3 p-4" aria-label="Ciclado calórico">
      <div className="flex items-center gap-3">
        <Dumbbell size={20} className="shrink-0 text-golden" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-cream">Ciclado calorías: días de entreno vs. descanso</h2>
          <p className="text-xs text-creamMuted">Se activa solo en Hoy cuando registrás un entreno ese día.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={c.enabled}
          aria-label="Ciclado calórico"
          onClick={() => save({ enabled: !c.enabled })}
          className={`relative h-8 w-14 shrink-0 rounded-full border transition ${c.enabled ? 'border-golden bg-golden' : 'border-line bg-surfaceHover'}`}
        >
          <span className={`absolute top-1 h-6 w-6 rounded-full transition-all ${c.enabled ? 'left-7 bg-charcoal' : 'left-1 bg-creamMuted'}`} />
        </button>
      </div>
      {c.enabled && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="Tipo de extra">
              {(
                [
                  ['kcal', '+ kcal'],
                  ['pct', '+ %'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={c.mode === m}
                  onClick={() => save({ mode: m, value: m === 'pct' ? 15 : 200 })}
                  className={`min-h-[40px] rounded-lg px-3 text-sm font-bold ${c.mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Extra en días de entreno</span>
              <input
                className="field pr-12 tabular-nums"
                inputMode="numeric"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={commitValue}
                onKeyDown={(e) => e.key === 'Enter' && commitValue()}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">{c.mode === 'pct' ? '%' : 'kcal'}</span>
            </label>
          </div>
          <p className="text-xs text-creamMuted tabular-nums">
            Días con entreno: {targetCalories + extra} kcal (+{extra} kcal, +{Math.round(extra / 4)} g de carbohidratos). Días de descanso: {targetCalories} kcal.
          </p>
        </div>
      )}
    </section>
  );
}

/** Tamaño de letra: Normal (16 px), Grande (18 px) o Extra Grande (20 px), pensado para adultos mayores. */
export function ReadingSizeCard({ profile }: { profile: UserProfile }) {
  const size = profile.textSize ?? 'normal';
  return (
    <section className="card space-y-3 p-4" aria-label="Apariencia y accesibilidad">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <Type size={20} className="text-golden" /> Apariencia y accesibilidad
      </h2>
      <div>
        <p className="field-label">Tamaño de letra</p>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="Tamaño de letra">
          {(
            [
              ['normal', 'Normal'],
              ['grande', 'Grande'],
              ['extra', 'Extra Grande'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={size === v}
              onClick={() => patchProfile(() => ({ textSize: v }))}
              className={`min-h-[52px] rounded-lg px-1 font-bold leading-tight ${v === 'extra' ? 'text-lg' : v === 'grande' ? 'text-base' : 'text-sm'} ${size === v ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const WEEK = [
  { d: 1, short: 'Lu', long: 'lunes', plural: 'lunes' },
  { d: 2, short: 'Ma', long: 'martes', plural: 'martes' },
  { d: 3, short: 'Mi', long: 'miércoles', plural: 'miércoles' },
  { d: 4, short: 'Ju', long: 'jueves', plural: 'jueves' },
  { d: 5, short: 'Vi', long: 'viernes', plural: 'viernes' },
  { d: 6, short: 'Sá', long: 'sábado', plural: 'sábados' },
  { d: 0, short: 'Do', long: 'domingo', plural: 'domingos' },
];

/** Días habituales fuera de casa (ej. domingos): Hoy muestra combos sin cocinar ni batidos. */
export function OutOfHomeDaysCard({ profile }: { profile: UserProfile }) {
  const days = profile.outOfHomeDays ?? [];
  const toggle = (d: number) =>
    patchProfile((cur) => {
      const list = cur.outOfHomeDays ?? [];
      return { outOfHomeDays: list.includes(d) ? list.filter((x) => x !== d) : [...list, d].sort() };
    });
  return (
    <section className="card space-y-3 p-4" aria-label="Días fuera de casa">
      <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-creamMuted">
        <Backpack size={16} className="text-golden" /> Días fuera de casa
      </h2>
      <p className="text-sm text-creamMuted">Esos días, Hoy te sugiere combos de kiosco, panadería, rotisería o asado para cubrir lo que falta sin cocinar.</p>
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="Días habituales fuera de casa">
        {WEEK.map((w) => (
          <button
            key={w.d}
            type="button"
            aria-pressed={days.includes(w.d)}
            aria-label={w.long}
            onClick={() => toggle(w.d)}
            className={`min-h-[44px] rounded-xl text-sm font-bold ${days.includes(w.d) ? 'bg-golden text-charcoal' : 'bg-surfaceHover text-creamMuted'}`}
          >
            {w.short}
          </button>
        ))}
      </div>
      {days.length > 0 && (
        <p className="text-xs text-creamMuted">
          Fuera de casa los {WEEK.filter((w) => days.includes(w.d)).map((w) => w.plural).join(', ')}.
        </p>
      )}
    </section>
  );
}

/** Metas de pasos y sueño (Actividad y sueño ⌚). Se guardan al salir del campo. */
export function ActivityGoalsCard({ profile }: { profile: UserProfile }) {
  const [steps, setSteps] = useState(String(profile.stepsGoal ?? 8000));
  const [sleep, setSleep] = useState(String(profile.sleepGoalHours ?? 7.5).replace('.', ','));
  useEffect(() => setSteps(String(profile.stepsGoal ?? 8000)), [profile.stepsGoal]);
  useEffect(() => setSleep(String(profile.sleepGoalHours ?? 7.5).replace('.', ',')), [profile.sleepGoalHours]);
  const saveSteps = () => {
    const n = parseInt(steps.replace(/\D/g, ''), 10);
    if (n >= 1000 && n <= 40000) patchProfile(() => ({ stepsGoal: n }));
    else setSteps(String(profile.stepsGoal ?? 8000));
  };
  const saveSleep = () => {
    const h = parseLocaleNumber(sleep);
    if (h != null && h >= 5 && h <= 10) patchProfile(() => ({ sleepGoalHours: Math.round(h * 4) / 4 }));
    else setSleep(String(profile.sleepGoalHours ?? 7.5).replace('.', ','));
  };
  return (
    <section className="card space-y-3 p-4" aria-label="Metas de pasos y sueño">
      <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-creamMuted">
        <Footprints size={16} className="text-golden" /> Pasos y sueño
      </h2>
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="field-label">Pasos por día</span>
          <input className="field w-full" inputMode="numeric" value={steps} onChange={(e) => setSteps(e.target.value)} onBlur={saveSteps} />
        </label>
        <label>
          <span className="field-label">Horas de sueño</span>
          <input className="field w-full" inputMode="decimal" value={sleep} onChange={(e) => setSleep(e.target.value)} onBlur={saveSleep} />
        </label>
      </div>
      <p className="text-xs text-creamMuted">Recomendado: 7.000–10.000 pasos y 7,5–8 h de sueño para recuperar bien entre entrenos.</p>
    </section>
  );
}
