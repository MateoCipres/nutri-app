import { useState } from 'react';
import { Compass, Flame, Heart, Rocket, Trophy, X } from 'lucide-react';
import { generateYesterdayFeedback } from '../../services/goalProgressMath';
import type { GoalData } from '../../hooks/useGoalData';
import type { GoalResult } from '../../services/nutritionMath';
import { DEFAULT_WATER_GOAL_ML, type UserProfile } from '../../types/nutrition';
import { shiftDateKey } from '../../utils/helpers';

const ICONS = { trophy: Trophy, flame: Flame, compass: Compass, heart: Heart, rocket: Rocket };

const storageKey = (today: string) => `dismissedBriefing_${today}`;

function readDismissed(today: string): boolean {
  try {
    return localStorage.getItem(storageKey(today)) === '1';
  } catch {
    return false;
  }
}

/** Resumen motivacional del día anterior, arriba de la pestaña Hoy. Se puede cerrar hasta mañana. */
export function DailyCheckInBanner({ profile, goals, goalData }: { profile: UserProfile; goals: GoalResult; goalData: GoalData }) {
  const { today } = goalData;
  const [dismissed, setDismissed] = useState(() => readDismissed(today));
  if (dismissed || !goalData.loaded) return null;

  const y = goalData.totalsByDate.get(shiftDateKey(today, -1));
  const feedback = generateYesterdayFeedback({
    yesterday: { hasEntries: !!y, calories: y?.calories ?? 0, protein: y?.protein ?? 0, waterMl: goalData.yesterdayWaterMl, burned: y?.burned },
    hasHistoryBefore: goalData.hasHistoryBefore,
    goalType: profile.goalType,
    targetCalories: goals.targetCalories,
    targetProtein: goals.targetProtein,
    waterGoalMl: profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML,
    targetWeightKg: profile.targetWeightKg,
    daysRemaining: goalData.journey?.daysRemaining ?? null,
  });
  const Icon = ICONS[feedback.icon];
  const good = feedback.tone === 'good';

  const dismiss = () => {
    try {
      localStorage.setItem(storageKey(today), '1');
    } catch {
      /* almacenamiento no disponible: se oculta sólo en esta sesión */
    }
    setDismissed(true);
  };

  return (
    <section
      aria-label="Resumen de ayer"
      className={`relative rounded-2xl border border-line border-l-4 bg-surface p-4 pr-12 ${good ? 'border-l-golden' : 'border-l-[#D97706]'}`}
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Cerrar resumen hasta mañana"
        className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
      >
        <X size={18} />
      </button>
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <Icon size={20} className={`shrink-0 ${good ? 'text-golden' : 'text-[#D97706]'}`} />
        {feedback.title}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-cream">{feedback.message}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {feedback.pills.map((p, i) => {
          const isTrend = i === feedback.pills.length - 1;
          return (
            <span
              key={p}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
                isTrend ? (good ? 'bg-golden text-charcoal' : 'border border-[#D97706]/60 text-[#D97706]') : 'bg-surfaceHover text-creamMuted'
              }`}
            >
              {isTrend && feedback.scenario !== 'E' ? `Tendencia: ${p}` : p}
            </span>
          );
        })}
      </div>
    </section>
  );
}
