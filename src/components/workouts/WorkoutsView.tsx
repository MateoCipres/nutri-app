import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, Dumbbell, Plus } from 'lucide-react';
import { db } from '../../db/database';
import { activityById, formatDuration, sessionLoad } from '../../services/workoutMath';
import type { FoodItem, SavedRecipe, Supplement, UserProfile, WorkoutLog } from '../../types/nutrition';
import { relativeDayLabel, shiftDateKey, toDateKey } from '../../utils/helpers';
import { RecoveryCard } from './RecoveryCard';
import { PrePostGuideCard, SchedulePlannerCard } from './WorkoutGuides';
import { WorkoutFormModal } from './WorkoutFormModal';
import { RoutineSection } from './RoutineSection';
import { mergeDuplicateRoutineSessions } from '../../services/routineService';
import { ActivitySleepCard } from '../activity/ActivitySleepCard';

const SOURCES = [
  { label: 'Tanaka H, Monahan KD, Seals DR (2001). Age-predicted maximal heart rate revisited. J Am Coll Cardiol 37:153–156 — FCmáx = 208 − 0,7 × edad.', url: 'https://doi.org/10.1016/S0735-1097(00)01054-8' },
  { label: 'ACSM — Guidelines for Exercise Testing and Prescription: zonas por %FCmáx y 48 h entre sesiones de fuerza del mismo grupo muscular.', url: 'https://www.acsm.org/education-resources/books/guidelines-exercise-testing-prescription' },
  { label: 'Ainsworth BE et al. (2011). Compendium of Physical Activities. Med Sci Sports Exerc 43:1575–1581 — valores MET.', url: 'https://pacompendium.com/' },
  { label: 'Foster C et al. (2001). A new approach to monitoring exercise training. J Strength Cond Res 15:109–115 — carga = esfuerzo × minutos.', url: 'https://pubmed.ncbi.nlm.nih.gov/11708692/' },
  { label: 'ISSN — Postura oficial: momento de los nutrientes (Kerksick et al., 2017). Proteína 0,25–0,4 g/kg y carbohidratos post-entreno.', url: 'https://doi.org/10.1186/s12970-017-0189-4' },
  { label: 'ACSM / Academy of Nutrition and Dietetics / Dietitians of Canada (2016). Nutrition and Athletic Performance — carbohidratos 1–4 g/kg 1–4 h antes.', url: 'https://doi.org/10.1249/MSS.0000000000000852' },
  { label: 'National Research Council (1989). Recommended Dietary Allowances, 10.ª ed. — agua 1–1,5 ml por kcal gastada.', url: 'https://doi.org/10.17226/1349' },
];

interface WorkoutsViewProps {
  profile: UserProfile;
  weightKg: number;
  foods: FoodItem[];
  recipes: SavedRecipe[];
  supplements: Supplement[];
  apiKey?: string;
  onToast: (message: string) => void;
}

/** Apartado Entrenos: registro, recuperación, guía pre/post y planificador. No toca el diario de comidas. */
export function WorkoutsView({ profile, weightKg, foods, recipes, supplements, apiKey, onToast }: WorkoutsViewProps) {
  const [form, setForm] = useState<{ initial: WorkoutLog | null; prefill?: Partial<WorkoutLog> } | null>(null);
  // Lo que antes quedaba guardado dos veces (sesión de la rutina + entreno del reloj) se une en uno solo.
  useEffect(() => {
    void mergeDuplicateRoutineSessions().then((n) => {
      if (n > 0) onToast(n === 1 ? 'Uní un entreno que estaba repetido (rutina + reloj)' : `Uní ${n} entrenos que estaban repetidos (rutina + reloj)`);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const since = shiftDateKey(toDateKey(), -60);
  const workouts = useLiveQuery(
    async () => (await db.workoutLogs.where('date').aboveOrEqual(since).toArray()).sort((a, b) => b.date.localeCompare(a.date) || (b.startTime ?? '').localeCompare(a.startTime ?? '') || b.createdAt - a.createdAt),
    [since],
  );
  const list = workouts ?? [];
  const selected = list.find((w) => w.id === selectedId) ?? list[0] ?? null;

  const weekStart = shiftDateKey(toDateKey(), -6);
  const week = list.filter((w) => w.date >= weekStart);
  const weekKcal = week.reduce((acc, w) => acc + w.caloriesBurned, 0);
  const weekMin = week.reduce((acc, w) => acc + w.durationMin, 0);

  async function remove(id: number) {
    await db.workoutLogs.delete(id);
    setConfirmDelete(null);
    if (selectedId === id) setSelectedId(null);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-extrabold text-cream">Entrenos</h1>
        <button type="button" className="btn-primary shrink-0" onClick={() => setForm({ initial: null })}>
          <Plus size={18} /> Registrar
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
        <div className="card p-2">
          <p className="text-xs text-creamMuted">Últimos 7 días</p>
          <p className="text-lg font-bold text-cream">{week.length}</p>
        </div>
        <div className="card p-2">
          <p className="text-xs text-creamMuted">Tiempo</p>
          <p className="text-lg font-bold text-cream">{formatDuration(weekMin)}</p>
        </div>
        <div className="card p-2">
          <p className="text-xs text-creamMuted">Quemadas</p>
          <p className="text-lg font-bold text-accent">{weekKcal.toLocaleString('es-AR')}</p>
        </div>
      </div>

      <RoutineSection
        apiKey={apiKey}
        onToast={onToast}
        onWorkout={(existing, prefill) => setForm(existing ? { initial: existing } : { initial: null, prefill })}
      />
      <ActivitySleepCard date={toDateKey()} profile={profile} weightKg={weightKg} onToast={onToast} />

      {selected ? (
        confirmDelete === selected.id ? (
          <section className="card space-y-3 p-4" role="alertdialog" aria-label="Confirmar borrado">
            <p className="text-cream">¿Borrar el entreno de {activityById(selected.activity).label.toLowerCase()} ({relativeDayLabel(selected.date).toLowerCase()})?</p>
            <p className="text-sm text-creamMuted">Si sumaste el agua extra, ese registro de agua se mantiene.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>
                Cancelar
              </button>
              <button type="button" className="btn-primary" onClick={() => remove(selected.id!)}>
                Borrar
              </button>
            </div>
          </section>
        ) : (
          <RecoveryCard
            workout={selected}
            profile={profile}
            weightKg={weightKg}
            foods={foods}
            recipes={recipes}
            supplements={supplements}
            onEdit={() => setForm({ initial: selected })}
            onDelete={() => setConfirmDelete(selected.id!)}
          />
        )
      ) : (
        workouts && (
          <section className="card flex flex-col items-center gap-3 p-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-golden/15 text-accent">
              <Dumbbell size={32} />
            </span>
            <p className="text-sm text-creamMuted">
              Registrá tu primer entreno con lo que marca tu reloj y te armo la recuperación: descanso, agua y qué comer. Los días sin entreno son descanso normal: no afectan tu
              historial ni tus puntitos.
            </p>
            <button type="button" className="btn-primary w-full" onClick={() => setForm({ initial: null })}>
              <Plus size={18} /> Registrar entreno
            </button>
          </section>
        )
      )}

      {list.length > 0 && (
        <section className="card p-4" aria-label="Historial de entrenos">
          <h2 className="text-base font-bold text-cream">Historial (60 días)</h2>
          <ul className="mt-2 divide-y divide-line">
            {list.map((w) => {
              const active = w.id === selected?.id;
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(w.id!);
                      setConfirmDelete(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    aria-current={active ? 'true' : undefined}
                    className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left"
                  >
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${active ? 'bg-golden' : 'bg-line'}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-cream">{activityById(w.activity).label}</span>
                      {/* v12.1: lo que dijo la persona ("Pecho y Tríceps") se ve en la lista, no sólo "Pesas / máquinas". */}
                      {w.notes && <span className="block break-words text-sm text-cream">{w.notes}</span>}
                      <span className="block text-xs capitalize text-creamMuted">
                        {relativeDayLabel(w.date)}
                        {w.startTime ? ` · ${w.startTime}` : ''} · {formatDuration(w.durationMin)} · carga {sessionLoad(w.rpe, w.durationMin)}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-bold text-accent tabular-nums">{w.caloriesBurned} kcal</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <PrePostGuideCard weightKg={weightKg} foods={foods} />
      <SchedulePlannerCard />

      <section className="card p-4">
        <button
          type="button"
          aria-expanded={sourcesOpen}
          onClick={() => setSourcesOpen((v) => !v)}
          className="flex min-h-[44px] w-full items-center justify-between text-sm font-semibold text-accent"
        >
          Fuentes y supuestos
          <ChevronDown size={18} className={`transition ${sourcesOpen ? 'rotate-180' : ''}`} />
        </button>
        {sourcesOpen && (
          <div className="space-y-2 text-xs leading-snug text-creamMuted">
            <ul className="space-y-1.5">
              {SOURCES.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:text-cream">
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
            <p>
              Supuestos de la app: la ventana de descanso parte de la zona ACSM y sube con la carga de la sesión (≥250 → 24–36 h, ≥450 → 48 h, ≥700 → 48–72 h). Es una guía
              práctica, no una regla clínica: si seguís con dolor muscular, descansá más.
            </p>
            <p>
              Las calorías quemadas se suman al balance real sólo en días con comidas cargadas. Si registrás todos tus entrenos, conviene elegir un nivel de actividad más bajo en
              Perfil para no contar el ejercicio dos veces.
            </p>
          </div>
        )}
      </section>

      <WorkoutFormModal
        open={form !== null}
        initial={form?.initial ?? null}
        prefill={form?.prefill ?? null}
        profile={profile}
        weightKg={weightKg}
        onClose={() => setForm(null)}
        onSaved={(id) => {
          setForm(null);
          setSelectedId(id);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}
