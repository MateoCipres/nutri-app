import { db } from '../db/database';
import type { ExerciseLog, RoutineDay, RoutineExercise, WorkoutLog, WorkoutRoutine } from '../types/nutrition';
import { uid } from '../utils/helpers';

/** Prompt para Gemini: extraer la rutina respetando el orden exacto de la hoja. */
export const ROUTINE_PROMPT = `Sos un asistente que transcribe rutinas de gimnasio (PDF o fotos, por ejemplo capturas de WhatsApp de un instructor).
Devolvé SOLO un JSON con esta forma exacta:
{"name": string, "days": [{"dayName": string, "exercises": [{"orderIndex": number, "name": string, "sets": number, "reps": string, "restSeconds": number|null, "notes": string|null}]}]}
Reglas:
- Respetá ESTRICTAMENTE el orden original de la hoja: orderIndex empieza en 0 dentro de cada día.
- dayName tal como figura (ej. "Día 1 - Lunes: Pecho y Tríceps"). Si no hay días, usá un único día "Día 1".
- "4x10" → sets 4, reps "10". "3x8-12" → sets 3, reps "8-12". Si dice "al fallo", reps "al fallo".
- restSeconds: "1'30''" → 90, "2 min" → 120; null si no figura.
- notes: técnica, tempo, peso sugerido o superserie, sólo si figuran; null si no.
- No inventes ejercicios. Corregí sólo errores evidentes de ortografía.
- name: nombre corto de la rutina (ej. "Rutina hipertrofia 4 días").`;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : parseInt(str(v), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** "4x10" escrito en el nombre o en sets/reps → { sets, reps }. */
function splitSetsReps(sets: unknown, reps: unknown): { sets: number; reps: string } {
  const m = /^(\d+)\s*[x×]\s*(.+)$/i.exec(str(reps) || str(sets));
  if (m) return { sets: int(m[1], 1, 20, 3), reps: m[2].trim() };
  return { sets: int(sets, 1, 20, 3), reps: str(reps) || '10' };
}

export const blankExercise = (orderIndex: number): RoutineExercise => ({ id: uid(), orderIndex, name: '', sets: 3, reps: '10' });
export const blankDay = (n: number): RoutineDay => ({ id: uid(), dayName: `Día ${n}`, exercises: [blankExercise(0)] });
export const blankRoutine = (): WorkoutRoutine => ({ name: 'Mi rutina', days: [blankDay(1)], source: 'manual', createdAt: Date.now(), updatedAt: Date.now() });

/** Normaliza la respuesta de Gemini: ordena por orderIndex (orden de la hoja) y descarta filas vacías. */
export function routineFromAi(raw: unknown, source: WorkoutRoutine['source']): WorkoutRoutine {
  const r = (raw ?? {}) as { name?: unknown; days?: unknown };
  const days = (Array.isArray(r.days) ? r.days : [])
    .map((d, di): RoutineDay => {
      const day = (d ?? {}) as { dayName?: unknown; exercises?: unknown };
      const exercises = (Array.isArray(day.exercises) ? day.exercises : [])
        .map((e, ei) => {
          const x = (e ?? {}) as Record<string, unknown>;
          const { sets, reps } = splitSetsReps(x.sets, x.reps);
          const rest = x.restSeconds == null ? undefined : int(x.restSeconds, 0, 600, 0) || undefined;
          const notes = str(x.notes);
          return {
            id: uid(),
            // Si falta orderIndex se respeta la posición en la que vino.
            orderIndex: typeof x.orderIndex === 'number' && Number.isFinite(x.orderIndex) ? x.orderIndex : ei,
            pos: ei,
            name: str(x.name),
            sets,
            reps,
            ...(rest ? { restSeconds: rest } : {}),
            ...(notes && notes.toLowerCase() !== 'null' ? { notes } : {}),
          };
        })
        .filter((e) => e.name)
        .sort((a, b) => a.orderIndex - b.orderIndex || a.pos - b.pos)
        .map(({ pos: _p, ...e }, k) => ({ ...e, orderIndex: k }));
      return { id: uid(), dayName: str(day.dayName) || `Día ${di + 1}`, exercises };
    })
    .filter((d) => d.exercises.length);
  return { name: str(r.name) || 'Mi rutina', days, source, createdAt: Date.now(), updatedAt: Date.now() };
}

/** Reordena un ejercicio dentro del día y renumera orderIndex. */
export function moveExercise(day: RoutineDay, from: number, to: number): RoutineDay {
  if (to < 0 || to >= day.exercises.length || from === to) return day;
  const list = [...day.exercises].sort((a, b) => a.orderIndex - b.orderIndex);
  const [x] = list.splice(from, 1);
  list.splice(to, 0, x);
  return { ...day, exercises: list.map((e, k) => ({ ...e, orderIndex: k })) };
}

export const sortedExercises = (day: RoutineDay) => [...day.exercises].sort((a, b) => a.orderIndex - b.orderIndex);

/** Clave estable del ejercicio (sin tildes, mayúsculas ni espacios de más): el historial sigue aunque se recargue la rutina. */
export const exerciseKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Limpia y guarda la rutina (sólo hay una activa: la más reciente). */
export async function saveRoutine(r: WorkoutRoutine): Promise<number> {
  const days = r.days
    .map((d, i) => ({
      ...d,
      dayName: d.dayName.trim() || `Día ${i + 1}`,
      exercises: sortedExercises(d)
        .filter((e) => e.name.trim())
        .map((e, k) => ({ ...e, name: e.name.trim(), reps: e.reps.trim() || '10', sets: Math.max(1, Math.round(e.sets) || 1), orderIndex: k })),
    }))
    .filter((d) => d.exercises.length);
  if (!days.length) throw new Error('La rutina necesita al menos un ejercicio.');
  const row = { ...r, name: r.name.trim() || 'Mi rutina', days, updatedAt: Date.now() };
  return db.transaction('rw', db.workoutRoutines, async () => {
    if (row.id != null) {
      await db.workoutRoutines.put(row);
      return row.id;
    }
    return db.workoutRoutines.add(row);
  });
}

/** Guarda la marca del día (una por ejercicio y fecha: si ya había, la actualiza). */
export async function saveExerciseMark(p: { date: string; name: string; weightKg: number; reps: number; routineDayId?: string; notes?: string }): Promise<ExerciseLog> {
  if (!(p.weightKg >= 0) || p.weightKg > 1000) throw new Error('Peso inválido.');
  if (!(p.reps >= 1) || p.reps > 200) throw new Error('Repeticiones inválidas.');
  const key = exerciseKey(p.name);
  return db.transaction('rw', db.exerciseLogs, async () => {
    const cur = await db.exerciseLogs.where('[exerciseKey+date]').equals([key, p.date]).first();
    const row: ExerciseLog = {
      ...(cur ?? {}),
      date: p.date,
      exerciseKey: key,
      exerciseName: p.name.trim(),
      weightKg: Math.round(p.weightKg * 100) / 100,
      reps: Math.round(p.reps),
      ...(p.routineDayId ? { routineDayId: p.routineDayId } : {}),
      createdAt: cur?.createdAt ?? Date.now(),
    };
    // La nota es opcional: vacía la borra; sin pasarla se conserva la que había.
    if (p.notes !== undefined) {
      const n = p.notes.trim().slice(0, 140);
      if (n) row.notes = n;
      else delete row.notes;
    }
    row.id = await db.exerciseLogs.put(row);
    return row;
  });
}

export type Trend = 'progresion' | 'mantenido' | 'descarga' | 'nuevo';

export interface ExerciseProgress {
  last: ExerciseLog | null;
  previous: ExerciseLog | null;
  first: ExerciseLog | null;
  /** kg respecto de la marca anterior. */
  deltaPrevKg: number;
  /** kg y % respecto de la primera marca. */
  deltaStartKg: number;
  pctStart: number;
  trend: Trend;
  /** Cronológico (más vieja primero). */
  history: ExerciseLog[];
  maxKg: number;
}

/** Tendencia por ejercicio: compara la última marca con la anterior (kg y, a igual peso, repeticiones) y con el inicio. */
export function exerciseProgress(logs: ExerciseLog[]): ExerciseProgress {
  const history = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  const last = history.at(-1) ?? null;
  const previous = history.length > 1 ? history[history.length - 2] : null;
  const first = history[0] ?? null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const deltaPrevKg = last && previous ? r2(last.weightKg - previous.weightKg) : 0;
  const deltaStartKg = last && first ? r2(last.weightKg - first.weightKg) : 0;
  const pctStart = last && first && first.weightKg > 0 ? Math.round((deltaStartKg / first.weightKg) * 1000) / 10 : 0;
  let trend: Trend = 'nuevo';
  if (last && previous) {
    if (deltaPrevKg > 0 || (deltaPrevKg === 0 && last.reps > previous.reps)) trend = 'progresion';
    else if (deltaPrevKg < 0 || last.reps < previous.reps) trend = 'descarga';
    else trend = 'mantenido';
  }
  return { last, previous, first, deltaPrevKg, deltaStartKg, pctStart, trend, history, maxKg: Math.max(0, ...history.map((h) => h.weightKg)) };
}

/** "Última vez: 10 kg × 10 (hace 7 días)". */
export function lastSessionLabel(log: ExerciseLog | null, today: string): string {
  if (!log) return 'Sin registro previo';
  const days = Math.round((Date.parse(today) - Date.parse(log.date)) / 86_400_000);
  const when = days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`;
  return `Última vez: ${String(log.weightKg).replace('.', ',')} kg × ${log.reps} (${when})`;
}

/** Duración estimada: por serie ~40 s de trabajo + descanso (90 s si no figura), más 10 min de entrada en calor. */
export function estimateSessionMinutes(exercises: Pick<RoutineExercise, 'sets' | 'restSeconds'>[]): number {
  const sec = exercises.reduce((a, e) => a + e.sets * (40 + (e.restSeconds ?? 90)), 0);
  return Math.max(20, Math.round(sec / 60 / 5) * 5 + 10);
}

/** Día de la rutina al que pertenece una marca (por su día o, si la rutina se recargó, por el ejercicio). */
export function dayOfLog(routine: Pick<WorkoutRoutine, 'days'>, log: Pick<ExerciseLog, 'routineDayId' | 'exerciseKey'>): RoutineDay | null {
  return routine.days.find((d) => d.id === log.routineDayId) ?? routine.days.find((d) => d.exercises.some((e) => exerciseKey(e.name) === log.exerciseKey)) ?? null;
}

/**
 * Qué día de la rutina toca: si hoy ya hay marcas, ese día; si no, el que sigue al último que hiciste (en ronda).
 * Si faltaste, no se saltea: sigue tocando el mismo hasta que lo hagas.
 */
export function nextRoutineDay(routine: Pick<WorkoutRoutine, 'days'>, logs: ExerciseLog[], today: string): RoutineDay | null {
  if (!routine.days.length) return null;
  const done = logs
    .filter((l) => l.date <= today)
    .map((l) => ({ l, day: dayOfLog(routine, l) }))
    .filter((x): x is { l: ExerciseLog; day: RoutineDay } => x.day != null)
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.l.createdAt - b.l.createdAt);
  const todays = done.filter((x) => x.l.date === today);
  if (todays.length) return todays[todays.length - 1].day;
  const last = done.at(-1);
  if (!last) return routine.days[0];
  const i = routine.days.findIndex((d) => d.id === last.day.id);
  return routine.days[(i + 1) % routine.days.length];
}

export interface LastSession {
  date: string;
  /** Días desde esa sesión. */
  daysAgo: number;
  /** Lo último que levantaste en cada ejercicio de este día (en el orden de la rutina). */
  marks: { exercise: RoutineExercise; log: ExerciseLog }[];
}

/** "La última vez que hiciste este día": la marca anterior a hoy de cada ejercicio. null si todavía no hay ninguna. */
export function lastSessionOfDay(day: RoutineDay, logs: ExerciseLog[], today: string): LastSession | null {
  const marks = sortedExercises(day)
    .map((exercise) => {
      const key = exerciseKey(exercise.name);
      const log = logs.filter((l) => l.exerciseKey === key && l.date < today).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
      return log ? { exercise, log } : null;
    })
    .filter((x): x is { exercise: RoutineExercise; log: ExerciseLog } => x != null);
  if (!marks.length) return null;
  const date = marks.map((m) => m.log.date).sort().at(-1)!;
  return { date, daysAgo: Math.max(0, Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000)), marks };
}

/** "Mantener los mismos pesos": guarda hoy, en cada ejercicio con marca previa, lo mismo que la última vez. */
export async function keepLastWeights(day: RoutineDay, logs: ExerciseLog[], today: string): Promise<number> {
  const last = lastSessionOfDay(day, logs, today);
  if (!last) return 0;
  for (const m of last.marks) await saveExerciseMark({ date: today, name: m.exercise.name, weightKg: m.log.weightKg, reps: m.log.reps, routineDayId: day.id });
  return last.marks.length;
}

export interface RoutineSession {
  date: string;
  dayName: string;
  marks: ExerciseLog[];
}

/** Historial de sesiones: las marcas agrupadas por fecha (más nueva primero), con el nombre del día de la rutina. */
export function routineSessions(routine: Pick<WorkoutRoutine, 'days'> | null, logs: ExerciseLog[]): RoutineSession[] {
  const byDate = new Map<string, ExerciseLog[]>();
  for (const l of logs) byDate.set(l.date, [...(byDate.get(l.date) ?? []), l]);
  return [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, marks]) => {
      const day = routine ? (marks.map((m) => dayOfLog(routine, m)).find(Boolean) ?? null) : null;
      const order = (l: ExerciseLog) => day?.exercises.find((e) => exerciseKey(e.name) === l.exerciseKey)?.orderIndex ?? 99;
      return { date, dayName: day?.dayName ?? 'Sesión', marks: [...marks].sort((a, b) => order(a) - order(b) || a.createdAt - b.createdAt) };
    });
}

/** El entreno de un día que corresponde a la rutina (para editarlo en vez de crear otro). */
export async function workoutForRoutineDate(date: string): Promise<WorkoutLog | null> {
  const list = await db.workoutLogs.where('date').equals(date).toArray();
  return list.find((w) => w.routineDayId) ?? list.find((w) => w.activity.startsWith('pesas')) ?? null;
}

/**
 * Arreglo de lo que ya quedó guardado dos veces: antes "Registrar sesión en Entrenos" creaba un entreno estimado y,
 * si después se cargaba el del reloj, el día contaba 2. El estimado de la rutina se une al otro entreno de ese día
 * (que se queda con el día de la rutina) y se borra. Si era el único entreno del día, queda como está.
 */
export async function mergeDuplicateRoutineSessions(): Promise<number> {
  return db.transaction('rw', db.workoutLogs, async () => {
    const auto = (await db.workoutLogs.toArray()).filter((w) => w.routineDayId && w.caloriesSource === 'met' && /ejercicios con marca$/.test(w.notes ?? ''));
    let merged = 0;
    for (const a of auto) {
      const others = (await db.workoutLogs.where('date').equals(a.date).toArray()).filter((w) => w.id !== a.id && !(w.routineDayId && w.caloriesSource === 'met' && /ejercicios con marca$/.test(w.notes ?? '')));
      const keep = others.find((w) => w.activity.startsWith('pesas')) ?? others[0];
      if (!keep?.id || a.id == null) continue;
      const dayName = (a.notes ?? '').replace(/ · \d+\/\d+ ejercicios con marca$/, '');
      await db.workoutLogs.update(keep.id, {
        ...(keep.routineDayId ? {} : { routineDayId: a.routineDayId }),
        ...(keep.notes?.trim() ? {} : dayName ? { notes: dayName } : {}),
        ...(keep.waterLogId == null && a.waterLogId != null ? { waterLogId: a.waterLogId } : {}),
      });
      await db.workoutLogs.delete(a.id);
      merged++;
    }
    return merged;
  });
}
