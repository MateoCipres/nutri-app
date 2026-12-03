import { db } from '../db/database';
import type { ExerciseLog, RoutineDay, RoutineExercise, WorkoutLog, WorkoutRoutine } from '../types/nutrition';
import { uid } from '../utils/helpers';
import { metCalories } from './workoutMath';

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
export async function saveExerciseMark(p: { date: string; name: string; weightKg: number; reps: number; routineDayId?: string }): Promise<ExerciseLog> {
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

/**
 * Registra (o actualiza) la sesión del día de rutina en Entrenos: suma al calendario de puntitos,
 * a los hitos y al gasto del día. Pesas moderado (MET 3,5, Compendium) si no hay datos del reloj.
 */
export async function registerRoutineSession(p: { date: string; day: RoutineDay; weightKg: number; loggedCount: number; rpe?: number }): Promise<'nueva' | 'actualizada'> {
  const done = sortedExercises(p.day);
  const durationMin = estimateSessionMinutes(done);
  const base: Omit<WorkoutLog, 'id' | 'createdAt'> = {
    date: p.date,
    activity: 'pesas_moderado',
    durationMin,
    caloriesBurned: metCalories(3.5, p.weightKg, durationMin),
    caloriesSource: 'met',
    rpe: p.rpe ?? 7,
    notes: `${p.day.dayName} · ${p.loggedCount}/${done.length} ejercicios con marca`,
    routineDayId: p.day.id,
  };
  return db.transaction('rw', db.workoutLogs, async () => {
    const existing = (await db.workoutLogs.where('date').equals(p.date).toArray()).find((w) => w.routineDayId === p.day.id);
    if (existing?.id != null) {
      // Se respetan los datos del reloj si el usuario los cargó a mano.
      await db.workoutLogs.update(existing.id, existing.caloriesSource === 'reloj' ? { notes: base.notes } : { ...base });
      return 'actualizada';
    }
    await db.workoutLogs.add({ ...base, createdAt: Date.now() });
    return 'nueva';
  });
}
