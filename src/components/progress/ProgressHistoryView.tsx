import { WeeklyShareButton } from './WeeklyShareButton';
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronLeft, ChevronRight, Droplet, Pill, Scale, Trash2, Utensils } from 'lucide-react';
import { BADGE_STYLES } from '../dashboard/DailySummaryCard';
import { GoalDotsCalendar } from './GoalDotsCalendar';
import { useGoalData } from '../../hooks/useGoalData';
import { db } from '../../db/database';
import { evaluateDailyBalance, parseLocaleNumber, round1, sumMacros, type GoalResult } from '../../services/nutritionMath';
import {
  WEEKDAY_LETTERS,
  buildWeeklySummary,
  formatLiters,
  formatSupplementAmount,
  formatThousands,
  getWeekDays,
  macroDistribution,
  sumWaterMl,
  type DayStatus,
} from '../../services/progressMath';
import { MEAL_STAGES, type MealEntry, type Supplement, type SupplementLog, type UserProfile, type WaterLog, type WeightLog } from '../../types/nutrition';
import { fmt, relativeDayLabel, shiftDateKey, toDateKey } from '../../utils/helpers';

interface ProgressHistoryViewProps {
  profile: UserProfile;
  goals: GoalResult;
  supplements: Supplement[];
  onOpenProfile?: () => void;
}

const MACRO_COLORS = { protein: 'bg-golden', carbs: 'bg-cream', fat: 'bg-creamMuted' } as const;

const STATUS_DOT: Record<DayStatus, string> = {
  ok: 'bg-golden border-golden text-charcoal',
  off: 'bg-orange-600/20 border-orange-500 text-orange-200',
  empty: 'bg-surfaceHover border-line text-creamMuted',
};

const shortDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
};

export function ProgressHistoryView({ profile, goals, supplements, onOpenProfile }: ProgressHistoryViewProps) {
  const goalData = useGoalData(profile, goals);
  const today = toDateKey();
  const [mode, setMode] = useState<'dia' | 'semana'>('dia');
  const [date, setDate] = useState(today);
  const weekDays = useMemo(() => getWeekDays(date), [date]);
  const [from, to] = [weekDays[0], weekDays[6]];

  const entries = useLiveQuery(() => db.entries.where('date').between(from, to, true, true).toArray(), [from, to]) ?? [];
  const waterLogs = useLiveQuery(() => db.waterLogs.where('date').between(from, to, true, true).toArray(), [from, to]) ?? [];
  const supplementLogs = useLiveQuery(() => db.supplementLogs.where('date').between(from, to, true, true).toArray(), [from, to]) ?? [];
  const weightLogs = useLiveQuery(() => db.weightLogs.orderBy('date').toArray(), []) ?? [];

  const supplementById = useMemo(() => new Map(supplements.map((s) => [s.id!, s])), [supplements]);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold text-cream">Progreso</h1>

      <WeeklyShareButton />
      <GoalDotsCalendar profile={profile} goals={goals} goalData={goalData} onSetGoal={onOpenProfile} />

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface p-1" role="tablist">
        {(
          [
            ['dia', 'Resumen Diario'],
            ['semana', 'Progreso Semanal'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === 'dia' ? (
        <DayDetail
          date={date}
          setDate={setDate}
          goals={goals}
          entries={entries.filter((e) => e.date === date)}
          waterLogs={waterLogs.filter((w) => w.date === date)}
          supplementLogs={supplementLogs.filter((l) => l.date === date)}
          supplementById={supplementById}
        />
      ) : (
        <WeekView
          date={date}
          setDate={setDate}
          today={today}
          weekDays={weekDays}
          goals={goals}
          summary={buildWeeklySummary({
            weekDays,
            today,
            entries,
            waterLogs,
            supplements,
            supplementLogs,
            targetCalories: goals.targetCalories,
            tdee: goals.tdee,
          })}
          supplementLogs={supplementLogs}
          onOpenDay={(d) => {
            setDate(d);
            setMode('dia');
          }}
        />
      )}

      <WeightCard profile={profile} today={today} logs={weightLogs} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detalle del día
// ---------------------------------------------------------------------------

function DayNav({ label, onPrev, onNext, onLabel }: { label: string; onPrev: () => void; onNext: () => void; onLabel?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <button type="button" aria-label="Anterior" onClick={onPrev} className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-cream">
        <ChevronLeft size={22} />
      </button>
      <button type="button" onClick={onLabel} className="min-h-[44px] flex-1 text-center text-lg font-extrabold capitalize text-cream">
        {label}
      </button>
      <button type="button" aria-label="Siguiente" onClick={onNext} className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-cream">
        <ChevronRight size={22} />
      </button>
    </div>
  );
}

interface TimelineItem {
  time: string;
  kind: 'meal' | 'water' | 'supplement';
  text: string;
  detail?: string;
}

function DayDetail({
  date,
  setDate,
  goals,
  entries,
  waterLogs,
  supplementLogs,
  supplementById,
}: {
  date: string;
  setDate: (d: string) => void;
  goals: GoalResult;
  entries: MealEntry[];
  waterLogs: WaterLog[];
  supplementLogs: SupplementLog[];
  supplementById: Map<number, Supplement>;
}) {
  const consumed = sumMacros(entries);
  const balance = evaluateDailyBalance(consumed.calories, goals.tdee);
  const vsTarget = consumed.calories - goals.targetCalories;
  const distribution = macroDistribution(consumed);
  const waterMl = sumWaterMl(waterLogs);

  const timeline: TimelineItem[] = [
    ...entries.map((e) => ({
      time: e.time,
      kind: 'meal' as const,
      text: `${e.foodName} · ${e.calories} kcal`,
      detail: `${MEAL_STAGES.find((s) => s.id === e.stage)?.label ?? ''} · ${e.portionLabel} · P: ${fmt(e.protein)}g`,
    })),
    ...waterLogs.map((w) => ({ time: w.time, kind: 'water' as const, text: `Agua ${w.ml} ml` })),
    ...supplementLogs.map((l) => {
      const s = supplementById.get(l.supplementId);
      return {
        time: l.time,
        kind: 'supplement' as const,
        text: `${s?.name ?? 'Suplemento'} ${formatSupplementAmount(l.amountTaken, s?.unit ?? '')} ✓`,
      };
    }),
  ].sort((a, b) => a.time.localeCompare(b.time));

  const icon = { meal: Utensils, water: Droplet, supplement: Pill };

  return (
    <div className="space-y-3">
      <DayNav label={relativeDayLabel(date)} onPrev={() => setDate(shiftDateKey(date, -1))} onNext={() => setDate(shiftDateKey(date, 1))} onLabel={() => setDate(toDateKey())} />

      <section className="card space-y-3 p-4" aria-label="Balance calórico">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Balance calórico</h2>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {(
            [
              ['Consumido', consumed.calories],
              ['Objetivo', goals.targetCalories],
              ['Mantenimiento', goals.tdee],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-surfaceHover px-1 py-2">
              <dt className="text-[11px] text-creamMuted">{label}</dt>
              <dd className="text-lg font-extrabold text-cream tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-creamMuted tabular-nums">
          {consumed.calories === 0 ? 'Sin comidas cargadas.' : vsTarget >= 0 ? `${vsTarget} kcal por encima del objetivo.` : `${Math.abs(vsTarget)} kcal por debajo del objetivo.`}
        </p>
        <div className={`rounded-2xl border px-3 py-2 ${BADGE_STYLES[balance.status]}`}>
          <p className="text-sm font-bold leading-snug">{balance.title}</p>
          <p className="text-xs opacity-90">{balance.subtitle}</p>
        </div>
      </section>

      <section className="card space-y-3 p-4" aria-label="Distribución de macros">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Distribución de macros</h2>
        <div className="flex h-4 w-full overflow-hidden rounded-full bg-surfaceHover">
          {distribution.map((d) => (
            <div key={d.key} className={MACRO_COLORS[d.key]} style={{ width: `${d.percent}%` }} />
          ))}
        </div>
        <ul className="grid grid-cols-3 gap-2">
          {distribution.map((d) => (
            <li key={d.key} className="rounded-xl bg-surfaceHover px-2 py-2">
              <span className="flex items-center gap-1.5 text-[11px] text-creamMuted">
                <span className={`h-2.5 w-2.5 rounded-full ${MACRO_COLORS[d.key]}`} />
                {d.label}
              </span>
              <span className="block text-lg font-extrabold text-cream tabular-nums">{d.percent}%</span>
              <span className="block text-xs text-creamMuted tabular-nums">{fmt(d.grams)} g</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-creamMuted tabular-nums">
          Agua: <span className="font-bold text-cream">{formatLiters(waterMl)}</span>
        </p>
      </section>

      <section className="card p-4" aria-label="Cronología del día">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Cronología del día</h2>
        {timeline.length === 0 ? (
          <p className="mt-2 text-sm text-creamMuted">No hay registros en este día.</p>
        ) : (
          <ol className="mt-3 space-y-0">
            {timeline.map((item, i) => {
              const Icon = icon[item.kind];
              return (
                <li key={i} className="relative flex gap-3 pb-3 last:pb-0">
                  {i < timeline.length - 1 && <span className="absolute left-[17px] top-9 h-[calc(100%-28px)] w-px bg-line" aria-hidden />}
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                      item.kind === 'meal' ? 'bg-golden text-charcoal' : 'bg-surfaceHover text-golden'
                    }`}
                  >
                    <Icon size={16} />
                  </span>
                  <div className="min-w-0 pt-1">
                    <p className="text-sm text-cream">
                      <span className="font-bold tabular-nums">{item.time}</span> · {item.text}
                    </p>
                    {item.detail && <p className="text-xs text-creamMuted">{item.detail}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Semana
// ---------------------------------------------------------------------------

function WeekView({
  date,
  setDate,
  today,
  weekDays,
  goals,
  summary,
  supplementLogs,
  onOpenDay,
}: {
  date: string;
  setDate: (d: string) => void;
  today: string;
  weekDays: string[];
  goals: GoalResult;
  summary: ReturnType<typeof buildWeeklySummary>;
  supplementLogs: SupplementLog[];
  onOpenDay: (d: string) => void;
}) {
  const selected = summary.days.find((d) => d.date === date) ?? summary.days[0];
  const maxKcal = Math.max(goals.targetCalories * 1.25, ...summary.days.map((d) => d.macros.calories), 1);
  const chartH = 140;
  const barW = 26;
  const gap = (320 - 7 * barW) / 8;
  const goalY = chartH - (goals.targetCalories / maxKcal) * chartH;
  const balance = summary.accumulatedBalance;

  return (
    <div className="space-y-3">
      <DayNav
        label={`${shortDate(weekDays[0])} – ${shortDate(weekDays[6])}`}
        onPrev={() => setDate(shiftDateKey(date, -7))}
        onNext={() => setDate(shiftDateKey(date, 7))}
        onLabel={() => setDate(today)}
      />

      <section className="card p-3" aria-label="Días de la semana">
        <div className="grid grid-cols-7 gap-1">
          {summary.days.map((d, i) => {
            const isSel = d.date === selected.date;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setDate(d.date)}
                aria-pressed={isSel}
                aria-label={`${relativeDayLabel(d.date)}: ${d.hasEntries ? `${d.macros.calories} kcal` : 'sin registros'}`}
                className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl ${isSel ? 'bg-surfaceHover ring-1 ring-cream/60' : ''}`}
              >
                <span className={`text-xs font-bold ${d.date === today ? 'text-golden' : 'text-creamMuted'}`}>{WEEKDAY_LETTERS[i]}</span>
                <span className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold tabular-nums ${STATUS_DOT[d.status]}`}>
                  {Number(d.date.slice(8))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1 text-[11px] text-creamMuted">
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-golden" /> En rango (±150 kcal)
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full border border-orange-500 bg-orange-600/20" /> Fuera de rango
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-surfaceHover" /> Sin registros
          </span>
        </div>

        <div className="mt-3 rounded-xl bg-charcoal p-3">
          <p className="text-sm font-bold capitalize text-cream">{relativeDayLabel(selected.date)}</p>
          {selected.hasEntries || selected.waterMl > 0 ? (
            <p className="text-sm text-creamMuted tabular-nums">
              <span className="font-bold text-golden">{selected.macros.calories}</span> / {goals.targetCalories} kcal · P: {fmt(selected.macros.protein)}g · Agua{' '}
              {formatLiters(selected.waterMl)} · Supl. {new Set(supplementLogs.filter((l) => l.date === selected.date).map((l) => l.supplementId)).size}
            </p>
          ) : (
            <p className="text-sm text-creamMuted">Sin registros.</p>
          )}
          <button type="button" onClick={() => onOpenDay(selected.date)} className="mt-1 min-h-[40px] text-sm font-bold text-golden">
            Ver detalle del día →
          </button>
        </div>
      </section>

      <section className="card p-4" aria-label="Calorías de la semana">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Calorías por día</h2>
        <svg viewBox={`0 0 320 ${chartH + 22}`} className="mt-3 w-full" role="img" aria-label={`Calorías de la semana, meta ${goals.targetCalories} kcal`}>
          {summary.days.map((d, i) => {
            const h = (d.macros.calories / maxKcal) * chartH;
            const x = gap + i * (barW + gap);
            return (
              <g key={d.date}>
                <rect x={x} y={0} width={barW} height={chartH} rx={6} fill="#2F2F2F" />
                {h > 0 && <rect x={x} y={chartH - h} width={barW} height={h} rx={6} fill={d.status === 'ok' ? '#F5B700' : '#EA7A2B'} />}
                <text x={x + barW / 2} y={chartH + 16} textAnchor="middle" fontSize="11" fontWeight="700" fill={d.date === today ? '#F5B700' : '#D6CEB8'}>
                  {WEEKDAY_LETTERS[i]}
                </text>
              </g>
            );
          })}
          <line x1={4} x2={316} y1={goalY} y2={goalY} stroke="#FFF8E6" strokeWidth={1.5} strokeDasharray="5 4" />
          <text x={316} y={Math.max(10, goalY - 4)} textAnchor="end" fontSize="10" fill="#FFF8E6">
            Meta {goals.targetCalories}
          </text>
        </svg>
      </section>

      <section className="grid grid-cols-3 gap-2" aria-label="Promedios diarios">
        {(
          [
            ['Kcal/día', summary.avgCalories ? formatThousands(summary.avgCalories) : '—'],
            ['Proteína/día', summary.avgProtein ? `${fmt(summary.avgProtein)} g` : '—'],
            ['Agua/día', summary.avgWaterMl ? formatLiters(summary.avgWaterMl) : '—'],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="card px-2 py-3 text-center">
            <p className="text-[11px] text-creamMuted">{label}</p>
            <p className="text-lg font-extrabold text-cream tabular-nums">{value}</p>
          </div>
        ))}
      </section>
      <p className="-mt-1 text-center text-xs text-creamMuted">Promedios sobre {summary.daysWithRecords} {summary.daysWithRecords === 1 ? 'día' : 'días'} con comidas cargadas.</p>

      <section className="card p-4" aria-label="Balance semanal">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Balance calórico semanal</h2>
        <p className={`mt-1 text-2xl font-extrabold tabular-nums ${balance < 0 ? 'text-emerald-300' : balance > 0 ? 'text-amber-300' : 'text-cream'}`}>
          {balance > 0 ? '+' : ''}
          {formatThousands(balance)} kcal
        </p>
        <p className="text-sm text-creamMuted">
          {summary.daysWithRecords === 0
            ? 'Sin días con registros esta semana.'
            : `${balance < 0 ? 'Déficit' : balance > 0 ? 'Superávit' : 'Balance'} acumulado en la semana vs. tu mantenimiento (${goals.tdee} kcal/día).`}
        </p>
      </section>

      <section className="card p-4" aria-label="Adherencia a suplementos">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Adherencia a suplementos</h2>
        {summary.adherence.length === 0 ? (
          <p className="mt-2 text-sm text-creamMuted">No tenés suplementos activos.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {summary.adherence.map((a) => {
              const takenDays = new Set(supplementLogs.filter((l) => l.supplementId === a.supplementId).map((l) => l.date));
              return (
                <li key={a.supplementId}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-cream">{a.name}</span>
                    <span className="shrink-0 text-sm font-bold text-golden tabular-nums">
                      {a.daysTaken}/{a.daysCounted} días
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-7 gap-1">
                    {weekDays.map((d, i) => (
                      <span
                        key={d}
                        title={WEEKDAY_LETTERS[i]}
                        className={`flex h-6 items-center justify-center rounded-md text-[10px] font-bold ${
                          takenDays.has(d) ? 'bg-golden text-charcoal' : d <= today ? 'bg-surfaceHover text-creamMuted' : 'border border-dashed border-line text-creamMuted/50'
                        }`}
                      >
                        {takenDays.has(d) ? <Check size={12} strokeWidth={3.5} /> : WEEKDAY_LETTERS[i]}
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Peso corporal
// ---------------------------------------------------------------------------

function WeightCard({ profile, today, logs }: { profile: UserProfile; today: string; logs: WeightLog[] }) {
  const todayLog = logs.find((l) => l.date === today);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const recent = logs.slice(-30);
  const first = logs[0];
  const last = logs[logs.length - 1];
  const variation = first && last ? round1(last.weightKg - first.weightKg) : 0;

  async function save() {
    const kg = parseLocaleNumber(text || String(todayLog?.weightKg ?? profile.weightKg));
    if (!(kg > 20 && kg < 400)) return setMsg('Ingresá un peso válido en kg.');
    if (todayLog?.id != null) await db.weightLogs.update(todayLog.id, { weightKg: round1(kg) });
    else await db.weightLogs.add({ date: today, weightKg: round1(kg) });
    setText('');
    setMsg(`Peso de hoy guardado: ${fmt(kg)} kg.`);
  }

  const W = 320;
  const H = 120;
  const pad = 14;
  const values = recent.map((l) => l.weightKg);
  const min = Math.min(...values) - 0.5;
  const max = Math.max(...values) + 0.5;
  const points = recent.map((l, i) => ({
    x: recent.length === 1 ? W / 2 : pad + (i * (W - pad * 2)) / (recent.length - 1),
    y: pad + (1 - (l.weightKg - min) / (max - min || 1)) * (H - pad * 2),
    l,
  }));

  return (
    <section className="card space-y-3 p-4" aria-label="Peso corporal">
      <div className="flex items-center gap-2">
        <Scale size={20} className="text-golden" />
        <h2 className="flex-1 text-base font-bold text-cream">Peso corporal</h2>
        {last && (
          <span className="text-sm text-creamMuted tabular-nums">
            <span className="text-lg font-extrabold text-cream">{fmt(last.weightKg)}</span> kg
          </span>
        )}
      </div>

      <div className="flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Peso de hoy en kg</span>
          <input
            inputMode="decimal"
            className="field pr-10 tabular-nums"
            placeholder={String(todayLog?.weightKg ?? last?.weightKg ?? profile.weightKg)}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">kg</span>
        </label>
        <button type="button" className="btn-primary shrink-0" onClick={save}>
          {todayLog ? 'Actualizar hoy' : 'Registrar hoy'}
        </button>
      </div>
      {msg && <p className="text-sm text-cream">{msg}</p>}

      {recent.length >= 2 ? (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl bg-charcoal" role="img" aria-label="Evolución del peso">
            <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#F5B700" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
            {points.map((p) => (
              <circle key={p.l.date} cx={p.x} cy={p.y} r={3.5} fill="#F5B700" />
            ))}
            <text x={pad} y={H - 3} fontSize="10" fill="#D6CEB8">
              {shortDate(recent[0].date)}
            </text>
            <text x={W - pad} y={H - 3} fontSize="10" fill="#D6CEB8" textAnchor="end">
              {shortDate(recent[recent.length - 1].date)}
            </text>
          </svg>
          <p className="text-sm text-creamMuted tabular-nums">
            <span className={`font-bold ${variation < 0 ? 'text-emerald-300' : variation > 0 ? 'text-amber-300' : 'text-cream'}`}>
              {variation > 0 ? '+' : ''}
              {fmt(variation)} kg
            </span>{' '}
            desde el inicio ({fmt(first.weightKg)} kg el {shortDate(first.date)}).
          </p>
        </>
      ) : (
        <p className="text-sm text-creamMuted">Registrá tu peso en distintos días para ver la evolución.</p>
      )}

      {logs.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {[...logs]
            .reverse()
            .slice(0, 5)
            .map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-1">
                <span className="text-sm text-creamMuted">{shortDate(l.date)}</span>
                <span className="flex-1 text-right text-sm font-semibold text-cream tabular-nums">{fmt(l.weightKg)} kg</span>
                <button
                  type="button"
                  aria-label={`Borrar peso del ${shortDate(l.date)}`}
                  onClick={() => db.weightLogs.delete(l.id!)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
