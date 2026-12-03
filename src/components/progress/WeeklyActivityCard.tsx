import { useLiveQuery } from 'dexie-react-hooks';
import { Footprints, Moon } from 'lucide-react';
import { db } from '../../db/database';
import { formatThousands } from '../../services/progressMath';
import type { UserProfile } from '../../types/nutrition';
import { DEFAULT_SLEEP_GOAL_H, DEFAULT_STEPS_GOAL, formatSleep, weeklyAverages } from '../../utils/activitySleep';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

/** Promedios de los últimos 7 días: pasos y sueño (sólo días registrados). */
export function WeeklyActivityCard({ profile }: { profile: UserProfile }) {
  const today = toDateKey();
  const from = shiftDateKey(today, -6);
  const data = useLiveQuery(async () => {
    const [steps, sleep] = await Promise.all([db.dailySteps.where('date').between(from, today, true, true).toArray(), db.dailySleep.where('date').between(from, today, true, true).toArray()]);
    return weeklyAverages(steps, sleep);
  }, [from, today]);
  if (!data || (!data.stepsDays && !data.sleepDays)) return null;
  const stepsGoal = profile.stepsGoal ?? DEFAULT_STEPS_GOAL;
  const sleepGoal = profile.sleepGoalHours ?? DEFAULT_SLEEP_GOAL_H;
  return (
    <section className="card p-4" aria-label="Actividad y sueño de la semana">
      <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Actividad y sueño · 7 días</h2>
      <div className="mt-3 grid grid-cols-2 gap-2 tabular-nums">
        <div className="rounded-xl bg-charcoal p-3">
          <p className="flex items-center gap-1.5 text-xs text-creamMuted">
            <Footprints size={14} className="text-golden" /> Pasos / día
          </p>
          <p className={`text-xl font-extrabold ${data.stepsAvg != null && data.stepsAvg >= stepsGoal ? 'text-golden' : 'text-cream'}`}>
            {data.stepsAvg != null ? formatThousands(data.stepsAvg) : '—'}
          </p>
          <p className="text-[11px] text-creamMuted">
            meta {formatThousands(stepsGoal)} · {data.stepsDays} {data.stepsDays === 1 ? 'día' : 'días'}
          </p>
        </div>
        <div className="rounded-xl bg-charcoal p-3">
          <p className="flex items-center gap-1.5 text-xs text-creamMuted">
            <Moon size={14} className="text-golden" /> Sueño / noche
          </p>
          <p className={`text-xl font-extrabold ${data.sleepAvg != null && data.sleepAvg >= sleepGoal ? 'text-golden' : 'text-cream'}`}>
            {data.sleepAvg != null ? formatSleep(data.sleepAvg) : '—'}
          </p>
          <p className="text-[11px] text-creamMuted">
            meta {String(sleepGoal).replace('.', ',')} h · {data.sleepDays} {data.sleepDays === 1 ? 'noche' : 'noches'}
          </p>
        </div>
      </div>
    </section>
  );
}
