import { useEffect, useState } from 'react';
import { HeartPulse, Watch } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { parseLocaleNumber } from '../../services/nutritionMath';
import { activityById, metCalories, RPE_LABELS, tanakaHrMax, WORKOUT_ACTIVITIES, ZONE_LABELS, zoneFromHrPct } from '../../services/workoutMath';
import type { UserProfile, WorkoutActivityId, WorkoutLog } from '../../types/nutrition';
import { currentTimeHHmm, toDateKey } from '../../utils/helpers';

interface WorkoutFormModalProps {
  open: boolean;
  initial: WorkoutLog | null;
  /** Entreno nuevo abierto desde "Mi rutina y cargas": actividad, duración estimada, notas y día de la rutina. */
  prefill?: Partial<Pick<WorkoutLog, 'activity' | 'durationMin' | 'notes' | 'routineDayId'>> | null;
  profile: UserProfile;
  weightKg: number;
  onClose: () => void;
  onSaved: (id: number) => void;
}

const str = (n?: number) => (n == null ? '' : String(n));

export function WorkoutFormModal({ open, initial, prefill, profile, weightKg, onClose, onSaved }: WorkoutFormModalProps) {
  const [date, setDate] = useState(toDateKey());
  const [startTime, setStartTime] = useState('');
  const [activity, setActivity] = useState<WorkoutActivityId>('pesas_moderado');
  const [hours, setHours] = useState('1');
  const [minutes, setMinutes] = useState('0');
  const [kcal, setKcal] = useState('');
  const [avgHr, setAvgHr] = useState('');
  const [maxHr, setMaxHr] = useState('');
  const [rpe, setRpe] = useState(6);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initial) {
      setDate(initial.date);
      setStartTime(initial.startTime ?? '');
      setActivity(initial.activity);
      setHours(String(Math.floor(initial.durationMin / 60)));
      setMinutes(String(initial.durationMin % 60));
      setKcal(initial.caloriesSource === 'reloj' ? String(initial.caloriesBurned) : '');
      setAvgHr(str(initial.avgHr));
      setMaxHr(str(initial.maxHr));
      setRpe(initial.rpe);
      setNotes(initial.notes ?? '');
    } else {
      setDate(toDateKey());
      setStartTime(currentTimeHHmm());
      setActivity(prefill?.activity ?? 'pesas_moderado');
      setHours(prefill?.durationMin ? String(Math.floor(prefill.durationMin / 60)) : '1');
      setMinutes(prefill?.durationMin ? String(prefill.durationMin % 60) : '0');
      setKcal('');
      setAvgHr('');
      setMaxHr('');
      setRpe(6);
      setNotes(prefill?.notes ?? '');
    }
  }, [open, initial, prefill]);

  const durationMin = Math.round((parseLocaleNumber(hours) || 0) * 60 + (parseLocaleNumber(minutes) || 0));
  const act = activityById(activity);
  const metKcal = metCalories(act.met, weightKg, durationMin);
  const hrMax = tanakaHrMax(profile.age);
  const avg = Math.round(parseLocaleNumber(avgHr));
  const avgPct = avg > 0 ? Math.round((avg / hrMax) * 100) : null;

  async function save() {
    const kcalNum = kcal.trim() === '' ? null : Math.round(parseLocaleNumber(kcal));
    const avgNum = avgHr.trim() === '' ? undefined : Math.round(parseLocaleNumber(avgHr));
    const maxNum = maxHr.trim() === '' ? undefined : Math.round(parseLocaleNumber(maxHr));
    if (!(durationMin >= 1 && durationMin <= 600)) return setError('La duración tiene que estar entre 1 minuto y 10 horas.');
    if (kcalNum != null && !(kcalNum >= 0 && kcalNum <= 5000)) return setError('Las calorías del reloj tienen que estar entre 0 y 5000 kcal.');
    if (avgNum != null && !(avgNum >= 40 && avgNum <= 230)) return setError('La FC promedio tiene que estar entre 40 y 230 bpm.');
    if (maxNum != null && !(maxNum >= 40 && maxNum <= 240)) return setError('La FC máxima tiene que estar entre 40 y 240 bpm.');
    if (avgNum != null && maxNum != null && maxNum < avgNum) return setError('La FC máxima no puede ser menor que la promedio.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Elegí la fecha del entreno.');

    const data: Omit<WorkoutLog, 'id' | 'createdAt' | 'waterLogId'> = {
      date,
      startTime: startTime || undefined,
      activity,
      durationMin,
      caloriesBurned: kcalNum ?? metKcal,
      caloriesSource: kcalNum != null ? 'reloj' : 'met',
      avgHr: avgNum,
      maxHr: maxNum,
      rpe,
      notes: notes.trim() || undefined,
      ...(initial?.routineDayId ?? prefill?.routineDayId ? { routineDayId: initial?.routineDayId ?? prefill?.routineDayId } : {}),
    };
    // Un solo entreno por día de rutina: si ese día ya tiene uno de la rutina, se actualiza en vez de sumar otro.
    const twin =
      initial?.id == null && data.routineDayId ? (await db.workoutLogs.where('date').equals(date).toArray()).find((w) => w.routineDayId === data.routineDayId) : undefined;
    const base = initial?.id != null ? initial : twin;
    let id: number;
    if (base?.id != null) {
      // Conserva waterLogId y createdAt del registro original.
      await db.workoutLogs.put({ ...base, ...data, id: base.id });
      id = base.id;
    } else {
      id = await db.workoutLogs.add({ ...data, createdAt: Date.now() });
    }
    onSaved(id);
  }

  return (
    <BottomSheet
      open={open}
      title={initial ? 'Editar entreno' : 'Registrar entreno'}
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary w-full" onClick={save}>
          Guardar entreno
        </button>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="field-label">Fecha</span>
            <input type="date" className="field" value={date} max={toDateKey()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            <span className="field-label">Hora de inicio</span>
            <input type="time" className="field" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
        </div>

        <label className="block">
          <span className="field-label">Actividad</span>
          <select className="field" value={activity} onChange={(e) => setActivity(e.target.value as WorkoutActivityId)}>
            {WORKOUT_ACTIVITIES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {String(a.met).replace('.', ',')} MET
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="field-label">Tiempo entrenado</span>
          <div className="grid grid-cols-2 gap-2">
            <label className="relative block">
              <input className="field pr-10 tabular-nums" inputMode="numeric" aria-label="Horas" value={hours} onChange={(e) => setHours(e.target.value)} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">h</span>
            </label>
            <label className="relative block">
              <input className="field pr-12 tabular-nums" inputMode="numeric" aria-label="Minutos" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">min</span>
            </label>
          </div>
        </div>

        <label className="block">
          <span className="field-label flex items-center gap-1.5">
            <Watch size={14} /> Calorías quemadas (reloj)
          </span>
          <span className="relative block">
            <input className="field pr-12 tabular-nums" inputMode="numeric" placeholder={`Sin reloj: ~${metKcal}`} value={kcal} onChange={(e) => setKcal(e.target.value)} />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">kcal</span>
          </span>
          <span className="mt-1 block text-xs text-creamMuted">
            Usá las calorías activas del reloj. Si lo dejás vacío se estiman por MET: {String(act.met).replace('.', ',')} × {String(weightKg).replace('.', ',')} kg ×{' '}
            {String(Math.round((durationMin / 60) * 100) / 100).replace('.', ',')} h ≈ {metKcal} kcal.
          </span>
        </label>

        <div>
          <span className="field-label flex items-center gap-1.5">
            <HeartPulse size={14} /> Frecuencia cardíaca
          </span>
          <div className="grid grid-cols-2 gap-2">
            <label className="relative block">
              <input className="field pr-12 tabular-nums" inputMode="numeric" aria-label="FC promedio" placeholder="Promedio" value={avgHr} onChange={(e) => setAvgHr(e.target.value)} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">bpm</span>
            </label>
            <label className="relative block">
              <input className="field pr-12 tabular-nums" inputMode="numeric" aria-label="FC máxima o final" placeholder="Máx./final" value={maxHr} onChange={(e) => setMaxHr(e.target.value)} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">bpm</span>
            </label>
          </div>
          <p className="mt-1 text-xs text-creamMuted tabular-nums">
            Tu FC máxima estimada (Tanaka): 208 − 0,7 × {profile.age} = <span className="font-semibold text-cream">{hrMax} bpm</span>
            {avgPct != null && (
              <>
                {' '}
                · Promedio al {avgPct}%: zona <span className="font-semibold text-accent">{ZONE_LABELS[zoneFromHrPct(avgPct)].toLowerCase()}</span>
              </>
            )}
          </p>
        </div>

        <div>
          <span className="field-label">Esfuerzo percibido (1–10)</span>
          <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Esfuerzo percibido">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rpe === n}
                aria-label={`${n}: ${RPE_LABELS[n]}`}
                onClick={() => setRpe(n)}
                className={`chip justify-center tabular-nums ${rpe === n ? 'chip-on' : 'chip-off'}`}
              >
                {n}
              </button>
            ))}
          </div>
          <p className="mt-1 text-sm text-cream">
            {rpe} · {RPE_LABELS[rpe]}
          </p>
        </div>

        <label className="block">
          <span className="field-label">Notas (opcional)</span>
          <input className="field" placeholder="Ej. Piernas, sentadilla 5×5" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>

        {error && (
          <p className="text-sm text-caution-ink" role="alert">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
