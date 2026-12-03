import { useMemo, useState } from 'react';
import { CalendarDays, Target } from 'lucide-react';
import { buildGoalDots, type DayDot, type DayDotStatus } from '../../services/goalProgressMath';
import type { GoalData } from '../../hooks/useGoalData';
import type { GoalResult } from '../../services/nutritionMath';
import type { UserProfile } from '../../types/nutrition';
import { formatThousands } from '../../services/progressMath';
import { computeMilestones, type Milestone } from '../../utils/bodyMilestones';
import { daysBetween } from '../../services/goalProgressMath';

const DOT_CLASS: Record<DayDotStatus, string> = {
  completed: 'bg-golden',
  off_target: 'bg-[#D97706]/60',
  missed: 'bg-[#3F3F46]',
  today: 'bg-golden/30 ring-2 ring-golden ring-offset-1 ring-offset-surface animate-pulse',
  future: 'bg-surfaceHover border border-[#404040]',
};

const STATUS_LABEL: Record<DayDotStatus, string> = {
  completed: 'Cumplido',
  off_target: 'Fuera de rango',
  missed: 'Sin registro',
  today: 'Hoy',
  future: 'Por delante',
};

const fmtKg = (n: number) => `${String(Number(n.toFixed(1))).replace('.', ',')} kg`;

export function formatLongDate(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
}

const shortDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
};

function DotDetail({ dot, goals }: { dot: DayDot; goals: GoalResult }) {
  return (
    <div className="mt-3 rounded-xl border border-line bg-charcoal p-3 text-sm" role="status">
      <p className="font-semibold capitalize text-cream">
        Día {dot.dayNumber} · {shortDate(dot.date)}
      </p>
      <p className="text-xs text-creamMuted">{STATUS_LABEL[dot.status]}</p>
      {dot.totals ? (
        <p className="mt-1 text-cream tabular-nums">
          {formatThousands(Math.round(dot.totals.calories))} / {formatThousands(goals.targetCalories)} kcal · P {Math.round(dot.totals.protein)} / {goals.targetProtein} g
        </p>
      ) : (
        dot.status !== 'future' && <p className="mt-1 text-creamMuted">Sin comidas registradas.</p>
      )}
    </div>
  );
}

function MilestoneDetail({ m }: { m: Milestone }) {
  return (
    <div className="mt-3 space-y-1.5 rounded-xl border border-golden/50 bg-charcoal p-3 text-sm" role="status">
      <p className="font-bold text-cream">
        Hito {m.badge} · {m.title}
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-surfaceHover" role="progressbar" aria-valuenow={m.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Avance del hito ${m.n}`}>
        <div className="h-full rounded-full bg-golden" style={{ width: `${m.pct}%` }} />
      </div>
      <p className="text-cream tabular-nums">
        {m.pct} % completado ·{' '}
        {m.reached
          ? `logrado${m.reachedDate ? ` el ${formatLongDate(m.reachedDate)}` : ''}`
          : m.projectedDate
            ? `fecha estimada: ${formatLongDate(m.projectedDate)}`
            : 'con tu balance actual no avanza'}
      </p>
      <p className="text-xs text-creamMuted">Equivale a ~{fmtKg(m.thresholdKg)} de cambio desde el inicio.</p>
      <p className="text-creamMuted">
        <span className="font-semibold text-cream">Qué vas a notar:</span> {m.expect}
      </p>
      <p className="text-creamMuted">
        <span className="font-semibold text-cream">Consejo:</span> {m.tip}
      </p>
      {m.slowedReason && <p className="text-xs font-semibold text-amber-300">⚠ {m.slowedReason}</p>}
    </div>
  );
}

/** Calendario de puntitos: un punto por día desde que arrancó el objetivo hasta la fecha estimada. */
export function GoalDotsCalendar({ profile, goals, goalData, onSetGoal }: { profile: UserProfile; goals: GoalResult; goalData: GoalData; onSetGoal?: () => void }) {
  const [selected, setSelected] = useState<DayDot | null>(null);
  const [selectedMilestone, setSelectedMilestone] = useState<Milestone | null>(null);
  const { journey } = goalData;

  // Hitos fisiológicos: avanzan con el balance real acumulado y el volumen de fuerza registrado.
  const milestones = useMemo(
    () =>
      profile.targetWeightKg != null && profile.goalStartDate
        ? computeMilestones({
            today: goalData.today,
            goalStartDate: profile.goalStartDate,
            startWeightKg: profile.goalStartWeightKg ?? goalData.currentWeightKg,
            targetWeightKg: profile.targetWeightKg,
            heightCm: profile.heightCm,
            age: profile.age,
            sex: profile.sex,
            tdee: goals.tdee,
            plannedDelta: goals.targetCalories - goals.tdee,
            totalsByDate: goalData.totalsByDate,
            workouts: goalData.workouts,
          })
        : null,
    [profile, goals, goalData],
  );
  const markerByDate = useMemo(() => {
    const m = new Map<string, Milestone>();
    // Si dos hitos caen el mismo día, se marca el mayor (la lista de abajo muestra todos).
    for (const ms of milestones?.milestones ?? []) if (ms.projectedDate) m.set(ms.projectedDate, ms);
    return m;
  }, [milestones]);
  const farthest = Math.max(0, ...(milestones?.milestones ?? []).filter((m) => m.projectedDate && !m.reached).map((m) => daysBetween(goalData.today, m.projectedDate!)));

  const result = useMemo(
    () =>
      journey && profile.goalStartDate
        ? buildGoalDots({
            journey,
            goalStartDate: profile.goalStartDate,
            today: goalData.today,
            totalsByDate: goalData.totalsByDate,
            targetCalories: goals.targetCalories,
            targetProtein: goals.targetProtein,
            minFutureDays: farthest,
          })
        : null,
    [journey, profile.goalStartDate, goalData.today, goalData.totalsByDate, goals.targetCalories, goals.targetProtein, farthest],
  );

  if (!journey || !result || profile.targetWeightKg == null) {
    return (
      <section className="card p-4" aria-label="Cuenta regresiva">
        <h2 className="flex items-center gap-2 text-base font-bold text-cream">
          <CalendarDays size={20} className="text-golden" /> Cuenta regresiva
        </h2>
        <p className="mt-2 text-sm text-creamMuted">Elegí un peso objetivo en Perfil para ver un puntito por cada día que te falta.</p>
        {onSetGoal && (
          <button type="button" className="btn-secondary mt-3 w-full" onClick={onSetGoal}>
            <Target size={18} /> Elegir peso objetivo
          </button>
        )}
      </section>
    );
  }

  const completed = result.dots.filter((d) => d.status === 'completed').length;
  const headline = journey.reached
    ? '¡Llegaste a tu objetivo!'
    : journey.daysRemaining == null
      ? 'Con tu ritmo actual no te acercás'
      : `Faltan ${formatThousands(journey.daysRemaining)} días`;

  return (
    <section className="card p-4" aria-label="Cuenta regresiva">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">Cuenta regresiva</p>
          <h2 className="text-2xl font-extrabold leading-tight text-golden tabular-nums">{headline}</h2>
          {journey.estimatedDate && !journey.reached && (
            <p className="text-sm text-cream">
              Llegada estimada: <span className="font-semibold">{formatLongDate(journey.estimatedDate)}</span>
            </p>
          )}
          {journey.daysRemaining == null && !journey.reached && (
            <p className="text-sm text-creamMuted">Tu balance real va en sentido contrario al objetivo. Ajustá las calorías para volver a encaminarte.</p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xs text-creamMuted">Cumplidos</p>
          <p className="text-lg font-bold text-cream tabular-nums">
            {completed}/{journey.daysElapsed + 1}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-1 rounded-xl bg-charcoal px-3 py-2 text-center text-xs tabular-nums">
        <div className="min-w-0">
          <p className="text-creamMuted">Inicio</p>
          <p className="font-semibold text-cream">{fmtKg(profile.goalStartWeightKg ?? goalData.currentWeightKg)}</p>
        </div>
        <span className="text-creamMuted" aria-hidden>
          →
        </span>
        <div className="min-w-0">
          <p className="text-creamMuted">Actual</p>
          <p className="font-bold text-golden">{fmtKg(goalData.currentWeightKg)}</p>
        </div>
        <span className="text-creamMuted" aria-hidden>
          →
        </span>
        <div className="min-w-0">
          <p className="text-creamMuted">Objetivo</p>
          <p className="font-semibold text-cream">{fmtKg(profile.targetWeightKg)}</p>
        </div>
      </div>

      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surfaceHover" role="progressbar" aria-valuenow={journey.progressPct} aria-valuemin={0} aria-valuemax={100} aria-label="Avance hacia el peso objetivo">
        <div className="h-full rounded-full bg-golden" style={{ width: `${journey.progressPct}%` }} />
      </div>

      <div className="mt-4 grid grid-cols-[repeat(15,minmax(0,1fr))] justify-items-center gap-y-2" role="list" aria-label="Días del objetivo">
        {result.dots.map((dot) => {
          const ms = markerByDate.get(dot.date);
          return (
            <button
              key={dot.date}
              type="button"
              role="listitem"
              onClick={() => {
                if (ms) {
                  setSelectedMilestone((s) => (s?.n === ms.n ? null : ms));
                  setSelected(null);
                } else {
                  setSelected((s) => (s?.date === dot.date ? null : dot));
                  setSelectedMilestone(null);
                }
              }}
              aria-label={`Día ${dot.dayNumber}, ${shortDate(dot.date)}: ${STATUS_LABEL[dot.status]}${ms ? `. Hito ${ms.n}: ${ms.title}` : ''}`}
              className="flex h-5 w-full items-center justify-center"
            >
              {ms ? (
                <span
                  className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-golden text-[9px] font-black leading-none text-golden ${ms.reached ? 'bg-golden text-charcoal' : 'bg-charcoal'} ${selectedMilestone?.n === ms.n ? 'outline outline-2 outline-offset-1 outline-cream' : ''}`}
                >
                  {ms.badge}
                </span>
              ) : (
                <span className={`block h-3 w-3 rounded-full ${DOT_CLASS[dot.status]} ${selected?.date === dot.date ? 'outline outline-2 outline-offset-2 outline-cream' : ''}`} />
              )}
            </button>
          );
        })}
      </div>
      {result.hiddenFuture > 0 && <p className="mt-2 text-center text-xs text-creamMuted">+ {formatThousands(result.hiddenFuture)} días más por delante</p>}

      {selected && <DotDetail dot={selected} goals={goals} />}

      {milestones && (
        <div className="mt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-creamMuted">Hitos de tu cuerpo</p>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {milestones.milestones.map((m) => (
              <li key={m.n}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMilestone((s) => (s?.n === m.n ? null : m));
                    setSelected(null);
                  }}
                  aria-pressed={selectedMilestone?.n === m.n}
                  className={`flex min-h-[56px] w-full items-center gap-2 rounded-xl border p-2 text-left ${selectedMilestone?.n === m.n ? 'border-golden bg-golden/10' : 'border-line bg-charcoal'}`}
                >
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-golden text-xs font-black ${m.reached ? 'bg-golden text-charcoal' : 'text-golden'}`}>
                    {m.reached ? '✓' : m.badge}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold leading-tight text-cream">{m.reached ? 'Logrado' : m.projectedDate ? shortDate(m.projectedDate) : 'Sin fecha'}</span>
                    <span className="block text-[11px] text-creamMuted tabular-nums">{m.pct} %</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selectedMilestone && <MilestoneDetail m={selectedMilestone} />}
          <p className="mt-2 text-[11px] leading-snug text-creamMuted">
            Los hitos avanzan con tu balance real (
            {milestones.rateSource === 'plan'
              ? 'por ahora, el de tu plan'
              : `${formatThousands(Math.abs(milestones.ratePerDay))} kcal/día ${milestones.ratePerDay >= 0 ? 'a favor del' : 'en contra del'} objetivo en las últimas 2 semanas`}
            ): un día sin registrar
            corre las fechas y compensar con el Sistema Escalera las acerca.
            {milestones.direction === 'gain' && ` Fuerza registrada: ${milestones.strengthMinPerWeek} min/semana.`}
          </p>
        </div>
      )}

      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-creamMuted">
        {(['completed', 'off_target', 'missed', 'today', 'future'] as DayDotStatus[]).map((st) => (
          <li key={st} className="flex items-center gap-1.5">
            <span className={`block h-2.5 w-2.5 rounded-full ${st === 'today' ? 'bg-golden/30 ring-2 ring-golden' : DOT_CLASS[st]}`} />
            {STATUS_LABEL[st]}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-snug text-creamMuted">
        Cumplido = calorías a ±150 kcal del objetivo y al menos 90% de la proteína. Los días restantes se calculan con{' '}
        {goalData.journeyDeltaSource === 'real' ? `tu balance real de los últimos ${goalData.realDelta!.days} días` : 'el balance de tu plan'} (
        {goalData.journeyDelta > 0 ? '+' : ''}
        {goalData.journeyDelta} kcal/día) y 7.700 kcal por kg.
      </p>
    </section>
  );
}
