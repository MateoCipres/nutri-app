import { useEffect, useMemo, useState } from 'react';
import { rangeError } from '../../services/domainLimits';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarCheck, Check, ChevronDown, Dumbbell, PencilLine } from 'lucide-react';
import { db } from '../../db/database';
import { RoutineWizard } from './RoutineWizard';
import {
  exerciseKey,
  exerciseProgress,
  lastSessionLabel,
  registerRoutineSession,
  saveExerciseMark,
  sortedExercises,
  type ExerciseProgress,
} from '../../services/routineService';
import type { ExerciseLog, RoutineExercise } from '../../types/nutrition';
import { toDateKey } from '../../utils/helpers';
import { formatSleep } from '../../utils/activitySleep';
import { sleepImpact, type SleepImpact } from '../../utils/sleepRecoveryImpact';

interface RoutineSectionProps {
  apiKey?: string;
  weightKg: number;
  onToast: (message: string) => void;
}

const kgTxt = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
const shortDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
};

/** "Mi Rutina y Cargas 🏋️": la rutina del instructor en orden, con la marca de cada ejercicio y su progresión. */
export function RoutineSection({ apiKey, weightKg, onToast }: RoutineSectionProps) {
  const today = toDateKey();
  const routine = useLiveQuery(async () => (await db.workoutRoutines.orderBy('createdAt').last()) ?? null, []);
  const sleep = useLiveQuery(async () => (await db.dailySleep.where('date').equals(today).first()) ?? null, [today]);
  const [wizard, setWizard] = useState<'new' | 'edit' | null>(null);
  const [dayId, setDayId] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  const day = routine?.days.find((d) => d.id === dayId) ?? routine?.days[0] ?? null;
  const exercises = useMemo(() => (day ? sortedExercises(day) : []), [day]);
  const keys = useMemo(() => [...new Set(exercises.map((e) => exerciseKey(e.name)))], [exercises]);
  const logs = useLiveQuery(() => (keys.length ? db.exerciseLogs.where('exerciseKey').anyOf(keys).toArray() : Promise.resolve([] as ExerciseLog[])), [keys.join('|')]);
  const byKey = useMemo(() => {
    const m = new Map<string, ExerciseLog[]>();
    for (const l of logs ?? []) m.set(l.exerciseKey, [...(m.get(l.exerciseKey) ?? []), l]);
    return m;
  }, [logs]);
  const impact = sleep ? sleepImpact(sleep.hours) : null;
  const loggedToday = keys.filter((k) => byKey.get(k)?.some((l) => l.date === today)).length;

  useEffect(() => {
    if (routine && dayId && !routine.days.some((d) => d.id === dayId)) setDayId(null);
  }, [routine, dayId]);

  async function register() {
    if (!day) return;
    setRegistering(true);
    try {
      const r = await registerRoutineSession({ date: today, day, weightKg, loggedCount: loggedToday });
      onToast(r === 'nueva' ? `Sesión registrada en Entrenos: ${day.dayName}` : 'Sesión de hoy actualizada en Entrenos');
    } finally {
      setRegistering(false);
    }
  }

  if (routine === undefined) return null;

  return (
    <section className="card space-y-3 p-4" aria-label="Mi rutina y cargas">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-tight text-cream">Mi rutina y cargas 🏋️</h2>
          {routine && <p className="truncate text-xs text-creamMuted">{routine.name}</p>}
        </div>
        {routine && (
          <button type="button" aria-label="Editar rutina" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover" onClick={() => setWizard('edit')}>
            <PencilLine size={18} />
          </button>
        )}
      </div>

      {!routine ? (
        <div className="space-y-3 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-golden/15 text-accent">
            <Dumbbell size={28} />
          </span>
          <p className="text-sm text-creamMuted">Cargá la rutina de tu instructor (PDF, capturas o a mano) y anotá el peso de cada ejercicio para ver cómo progresás semana a semana.</p>
          <button type="button" className="btn-primary w-full" onClick={() => setWizard('new')}>
            Cargar mi rutina
          </button>
        </div>
      ) : (
        <>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Día de la rutina">
            {routine.days.map((d, k) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={day?.id === d.id}
                className={`chip shrink-0 ${day?.id === d.id ? 'chip-on' : 'chip-off'}`}
                onClick={() => setDayId(d.id)}
              >
                Día {k + 1}
              </button>
            ))}
          </div>
          {day && <p className="text-sm font-semibold text-cream">{day.dayName}</p>}

          {impact && <SleepBanner impact={impact} />}

          <ol className="space-y-2">
            {exercises.map((e, k) => (
              <ExerciseCard
                key={e.id}
                n={k + 1}
                exercise={e}
                progress={exerciseProgress(byKey.get(exerciseKey(e.name)) ?? [])}
                today={today}
                dayId={day!.id}
                impact={impact}
                onSaved={onToast}
              />
            ))}
          </ol>

          <button type="button" className="btn-primary w-full" disabled={registering} onClick={register}>
            <CalendarCheck size={18} /> Registrar sesión en Entrenos
          </button>
          <p className="-mt-1 text-center text-xs text-creamMuted tabular-nums">
            {loggedToday}/{keys.length} ejercicios con marca hoy · suma al calendario y a tus hitos
          </p>
        </>
      )}

      <RoutineWizard open={wizard != null} apiKey={apiKey} initial={wizard === 'edit' ? (routine ?? null) : null} onClose={() => setWizard(null)} onSaved={onToast} />
    </section>
  );
}

function SleepBanner({ impact }: { impact: SleepImpact }) {
  const border = impact.level === 'optima' ? 'border-line' : impact.level === 'parcial' ? 'border-golden/60' : 'border-caution-ink/25';
  return (
    <div className={`rounded-xl border ${border} bg-charcoal p-3`} role="status">
      <p className="text-sm font-semibold text-cream">
        {impact.emoji} {impact.label} · dormiste {formatSleep(impact.hours)}
      </p>
      <p className="mt-1 text-xs leading-snug text-creamMuted">{impact.training}</p>
    </div>
  );
}

const TREND = {
  progresion: { label: 'Progresión', className: 'bg-golden text-ink' },
  mantenido: { label: '= Mantenido', className: 'bg-surfaceHover text-cream' },
  descarga: { label: 'Descarga', className: 'bg-surfaceHover text-caution-ink' },
  nuevo: { label: 'Primera marca', className: 'bg-surfaceHover text-creamMuted' },
} as const;

function ExerciseCard({
  n,
  exercise,
  progress,
  today,
  dayId,
  impact,
  onSaved,
}: {
  n: number;
  exercise: RoutineExercise;
  progress: ExerciseProgress;
  today: string;
  dayId: string;
  impact: SleepImpact | null;
  onSaved: (m: string) => void;
}) {
  const { last } = progress;
  const firstReps = parseInt(exercise.reps, 10);
  const [kg, setKg] = useState(last ? kgTxt(last.weightKg) : '');
  const [reps, setReps] = useState(last ? String(last.reps) : Number.isFinite(firstReps) ? String(firstReps) : '');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const savedToday = last?.date === today;
  // La referencia es la última marca anterior a hoy (si hoy ya guardaste, la de la sesión previa).
  const reference = savedToday ? progress.previous : last;

  useEffect(() => {
    if (last) {
      setKg(kgTxt(last.weightKg));
      setReps(String(last.reps));
    }
  }, [last?.id, last?.weightKg, last?.reps]);

  const kgNum = parseFloat(kg.replace(',', '.'));
  const bump = (d: number) => setKg(kgTxt(Math.max(0, (Number.isFinite(kgNum) ? kgNum : 0) + d)));

  async function save() {
    const r = parseInt(reps, 10);
    if (!Number.isFinite(kgNum) || !Number.isFinite(r)) return onSaved('Cargá el peso y las repeticiones');
    const bad = rangeError(kgNum, 'liftKg') ?? rangeError(r, 'reps');
    if (bad) return onSaved(bad);
    setSaving(true);
    try {
      await saveExerciseMark({ date: today, name: exercise.name, weightKg: kgNum, reps: r, routineDayId: dayId });
      const diff = reference ? Math.round((kgNum - reference.weightKg) * 100) / 100 : 0;
      onSaved(`${exercise.name}: ${kgTxt(kgNum)} kg × ${r}${diff > 0 ? ` (+${kgTxt(diff)} kg) 💪` : ''}`);
    } catch (err) {
      onSaved((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const t = TREND[progress.trend];
  const recent = progress.history.slice(-8);
  return (
    <li className="space-y-2 rounded-2xl border border-line bg-charcoal p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-golden/15 text-xs font-bold text-accent tabular-nums">{n}</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-tight text-cream">
            {exercise.name} <span className="font-normal text-creamMuted">· {exercise.sets} × {exercise.reps}</span>
          </p>
          <p className="text-xs text-creamMuted">
            {lastSessionLabel(reference, today)}
            {exercise.restSeconds ? ` · pausa ${exercise.restSeconds} s${impact?.extraSetRestSec[0] ? ` (+${impact.extraSetRestSec[0]}–${impact.extraSetRestSec[1]} s hoy)` : ''}` : ''}
          </p>
          {exercise.notes && <p className="text-xs text-creamMuted">📝 {exercise.notes}</p>}
        </div>
        {savedToday && <Check size={18} className="mt-0.5 shrink-0 text-accent" aria-label="Marca de hoy guardada" />}
      </div>

      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="field-label">Peso (kg)</span>
          <input className="field w-full text-lg font-bold tabular-nums" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ''))} />
        </label>
        <label className="w-20 shrink-0">
          <span className="field-label">Reps</span>
          <input className="field w-full text-lg font-bold tabular-nums" inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className="btn-secondary min-h-[44px] px-1 text-sm tabular-nums" onClick={() => bump(-1)}>
          −1 kg
        </button>
        <button type="button" className="btn-secondary min-h-[44px] px-1 text-sm tabular-nums" onClick={() => bump(1)}>
          +1 kg
        </button>
        <button type="button" className="btn-secondary min-h-[44px] px-1 text-sm tabular-nums" onClick={() => bump(2.5)}>
          +2,5 kg
        </button>
      </div>
      {impact && !impact.allowProgression && reference && Number.isFinite(kgNum) && kgNum > reference.weightKg && (
        <p className="text-xs font-semibold text-caution-ink">Hoy dormiste poco: conviene mantener {kgTxt(reference.weightKg)} kg.</p>
      )}
      <button type="button" className="btn-primary w-full" disabled={saving || !kg || !reps} onClick={save}>
        {savedToday ? 'Actualizar marca ✅' : 'Guardar marca ✅'}
      </button>

      {progress.history.length > 0 && (
        <>
          <button type="button" aria-expanded={open} className="flex min-h-[44px] w-full items-center justify-between text-sm font-semibold text-creamMuted" onClick={() => setOpen((o) => !o)}>
            Ver progreso 📈
            <ChevronDown size={18} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold tabular-nums">
                <span className={`rounded-full px-2.5 py-1 ${t.className}`}>
                  {progress.trend === 'progresion' && progress.deltaPrevKg > 0 ? `+${kgTxt(progress.deltaPrevKg)} kg · ` : ''}
                  {t.label}
                </span>
                {progress.history.length > 1 && (
                  <span className="text-creamMuted">
                    Desde el inicio: {progress.deltaStartKg >= 0 ? '+' : '−'}
                    {kgTxt(Math.abs(progress.deltaStartKg))} kg ({progress.pctStart >= 0 ? '+' : '−'}
                    {String(Math.abs(progress.pctStart)).replace('.', ',')} %)
                  </span>
                )}
              </div>
              <div className="flex h-20 items-end gap-1 border-b border-line" role="img" aria-label={`Evolución de ${exercise.name}: ${recent.map((h) => `${kgTxt(h.weightKg)} kg`).join(', ')}`}>
                {recent.map((h) => (
                  <div key={h.id ?? h.date} className="flex h-full w-6 flex-col justify-end">
                    <div
                      className={`rounded-t ${h === progress.last ? 'bg-golden' : 'bg-golden/40'}`}
                      style={{ height: `${Math.max(6, (h.weightKg / (progress.maxKg || 1)) * 100)}%` }}
                    />
                  </div>
                ))}
              </div>
              <ol className="divide-y divide-line text-sm tabular-nums">
                {[...progress.history].reverse().slice(0, 10).map((h) => (
                  <li key={h.id ?? h.date} className="flex justify-between gap-2 py-1.5">
                    <span className="text-creamMuted">{shortDate(h.date)}</span>
                    <span className="text-cream">
                      {kgTxt(h.weightKg)} kg × {h.reps}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}
    </li>
  );
}
