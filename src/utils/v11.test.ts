import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  estimateSessionMinutes,
  exerciseKey,
  exerciseProgress,
  lastSessionLabel,
  moveExercise,
  registerRoutineSession,
  routineFromAi,
  saveExerciseMark,
  saveRoutine,
  sortedExercises,
} from '../services/routineService';
import { formatSleep, neatForDay, neatKcal, parseSleepHours, parseSteps, watchFromAi, weeklyAverages } from './activitySleep';
import { CAFFEINE_CUTOFF, adjustRestForSleep, shortNightTips, sleepImpact } from './sleepRecoveryImpact';
import { addSteps, setSleep, setSteps } from '../hooks/useActivitySleep';
import type { ExerciseLog } from '../types/nutrition';

const AI = {
  name: 'Hipertrofia 3 días',
  days: [
    {
      dayName: 'Día 1 - Lunes: Pecho y Tríceps',
      exercises: [
        { orderIndex: 2, name: 'Fondos en paralelas', sets: 3, reps: 'al fallo', restSeconds: null, notes: null },
        { orderIndex: 0, name: 'Press de banca plano', sets: 4, reps: '10', restSeconds: 90, notes: 'Bajar en 3 s' },
        { orderIndex: 1, name: 'Aperturas con mancuernas', sets: '3', reps: '3x12', restSeconds: '60' },
        { orderIndex: 3, name: '', sets: 3, reps: '10' },
      ],
    },
    { dayName: 'Día 2', exercises: [{ name: 'Sentadilla', reps: '4x8-10' }, { name: 'Prensa', sets: 3, reps: 12 }] },
    { dayName: 'Vacío', exercises: [] },
  ],
};

describe('Rutina: extracción y orden', () => {
  it('respeta el orden de la hoja (orderIndex), separa "4x10" y descarta filas vacías', () => {
    const r = routineFromAi(AI, 'fotos');
    expect(r.days).toHaveLength(2);
    const d1 = r.days[0];
    expect(d1.dayName).toBe('Día 1 - Lunes: Pecho y Tríceps');
    expect(d1.exercises.map((e) => e.name)).toEqual(['Press de banca plano', 'Aperturas con mancuernas', 'Fondos en paralelas']);
    expect(d1.exercises.map((e) => e.orderIndex)).toEqual([0, 1, 2]);
    expect(d1.exercises[0]).toMatchObject({ sets: 4, reps: '10', restSeconds: 90, notes: 'Bajar en 3 s' });
    expect(d1.exercises[1]).toMatchObject({ sets: 3, reps: '12', restSeconds: 60 });
    expect(d1.exercises[2].reps).toBe('al fallo');
    expect(d1.exercises[2].restSeconds).toBeUndefined();
    // Sin orderIndex: se respeta el orden en que vino.
    expect(r.days[1].exercises.map((e) => [e.name, e.sets, e.reps])).toEqual([
      ['Sentadilla', 4, '8-10'],
      ['Prensa', 3, '12'],
    ]);
  });

  it('reordenar renumera orderIndex', () => {
    const d = routineFromAi(AI, 'pdf').days[0];
    const moved = moveExercise(d, 2, 0);
    expect(sortedExercises(moved).map((e) => e.name)).toEqual(['Fondos en paralelas', 'Press de banca plano', 'Aperturas con mancuernas']);
    expect(moved.exercises.map((e) => e.orderIndex)).toEqual([0, 1, 2]);
    expect(moveExercise(d, 0, -1)).toBe(d);
  });

  it('la clave del ejercicio ignora tildes, mayúsculas y espacios', () => {
    expect(exerciseKey('  Press de Banca  PLANO ')).toBe(exerciseKey('press de banca plano'));
    expect(exerciseKey('Extensión de cuádriceps')).toBe('extension de cuadriceps');
  });

  it('estima la duración de la sesión', () => {
    expect(estimateSessionMinutes([{ sets: 4, restSeconds: 90 }, { sets: 3 }, { sets: 3, restSeconds: 60 }])).toBe(30);
    expect(estimateSessionMinutes([{ sets: 1 }])).toBe(20);
  });
});

const log = (date: string, weightKg: number, reps: number): ExerciseLog => ({ date, exerciseKey: 'press', exerciseName: 'Press', weightKg, reps, createdAt: 0 });

describe('Progresión de cargas', () => {
  it('progresión: +kg y % desde el inicio', () => {
    const p = exerciseProgress([log('2026-11-26', 42, 10), log('2026-11-12', 40, 10), log('2026-11-19', 40, 10)]);
    expect(p.trend).toBe('progresion');
    expect(p.deltaPrevKg).toBe(2);
    expect(p.deltaStartKg).toBe(2);
    expect(p.pctStart).toBe(5);
    expect(p.history.map((h) => h.date)).toEqual(['2026-11-12', '2026-11-19', '2026-11-26']);
    expect(p.maxKg).toBe(42);
  });
  it('a igual peso, más repeticiones también es progresión', () => {
    expect(exerciseProgress([log('2026-11-01', 10, 8), log('2026-11-08', 10, 10)]).trend).toBe('progresion');
  });
  it('mantenido, descarga y nuevo', () => {
    expect(exerciseProgress([log('2026-11-01', 10, 10), log('2026-11-08', 10, 10)]).trend).toBe('mantenido');
    const d = exerciseProgress([log('2026-11-01', 50, 8), log('2026-11-08', 45, 8)]);
    expect(d.trend).toBe('descarga');
    expect(d.deltaPrevKg).toBe(-5);
    expect(d.pctStart).toBe(-10);
    expect(exerciseProgress([log('2026-11-01', 10, 10)]).trend).toBe('nuevo');
    expect(exerciseProgress([]).last).toBeNull();
  });
  it('referencia de la última sesión', () => {
    expect(lastSessionLabel(log('2026-11-26', 10, 10), '2026-12-03')).toBe('Última vez: 10 kg × 10 (hace 7 días)');
    expect(lastSessionLabel(log('2026-12-02', 12.5, 8), '2026-12-03')).toBe('Última vez: 12,5 kg × 8 (ayer)');
    expect(lastSessionLabel(null, '2026-12-03')).toBe('Sin registro previo');
  });
});

describe('Rutina y marcas en Dexie', () => {
  beforeEach(async () => {
    await Promise.all([db.workoutRoutines.clear(), db.exerciseLogs.clear(), db.workoutLogs.clear(), db.dailySteps.clear(), db.dailySleep.clear()]);
  });

  it('guarda la rutina limpia y en orden', async () => {
    const r = routineFromAi(AI, 'manual');
    r.days[0].exercises.push({ id: 'x', orderIndex: 9, name: '   ', sets: 3, reps: '10' });
    const id = await saveRoutine(r);
    const saved = (await db.workoutRoutines.get(id))!;
    expect(saved.days[0].exercises.map((e) => e.orderIndex)).toEqual([0, 1, 2]);
    await expect(saveRoutine({ ...r, days: [] })).rejects.toThrow();
  });

  it('una marca por ejercicio y día: volver a guardar actualiza; el historial sigue con otro nombre equivalente', async () => {
    await saveExerciseMark({ date: '2026-11-26', name: 'Press de banca plano', weightKg: 10, reps: 10 });
    await saveExerciseMark({ date: '2026-12-03', name: 'Press de banca plano', weightKg: 10, reps: 10 });
    await saveExerciseMark({ date: '2026-12-03', name: 'PRESS DE BANCA PLANO', weightKg: 11, reps: 9 });
    const logs = await db.exerciseLogs.where('exerciseKey').equals(exerciseKey('Press de banca plano')).toArray();
    expect(logs).toHaveLength(2);
    const p = exerciseProgress(logs);
    expect(p.last).toMatchObject({ weightKg: 11, reps: 9 });
    expect(p.trend).toBe('progresion');
    await expect(saveExerciseMark({ date: '2026-12-03', name: 'X', weightKg: -1, reps: 10 })).rejects.toThrow();
    await expect(saveExerciseMark({ date: '2026-12-03', name: 'X', weightKg: 10, reps: 0 })).rejects.toThrow();
  });

  it('registrar la sesión en Entrenos no la duplica', async () => {
    const day = routineFromAi(AI, 'manual').days[0];
    expect(await registerRoutineSession({ date: '2026-12-03', day, weightKg: 80, loggedCount: 2 })).toBe('nueva');
    expect(await registerRoutineSession({ date: '2026-12-03', day, weightKg: 80, loggedCount: 3 })).toBe('actualizada');
    const w = await db.workoutLogs.where('date').equals('2026-12-03').toArray();
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ activity: 'pesas_moderado', caloriesSource: 'met', routineDayId: day.id });
    expect(w[0].notes).toContain('3/3');
    expect(w[0].caloriesBurned).toBe(Math.round(3.5 * 80 * (w[0].durationMin / 60)));
  });

  it('pasos: sumar en toques seguidos no se pisa; sueño único por fecha', async () => {
    await Promise.all([addSteps('2026-12-03', 1000), addSteps('2026-12-03', 2500)]);
    expect((await db.dailySteps.where('date').equals('2026-12-03').first())!.steps).toBe(3500);
    await setSteps('2026-12-03', 8450, 'reloj');
    expect(await db.dailySteps.count()).toBe(1);
    await setSleep('2026-12-03', 6.75, 'reloj');
    await setSleep('2026-12-03', 7.5);
    expect(await db.dailySleep.count()).toBe(1);
    expect((await db.dailySleep.toArray())[0].hours).toBe(7.5);
    await expect(setSleep('2026-12-03', 25)).rejects.toThrow();
  });
});

describe('Pantalla del reloj y NEAT', () => {
  it('parsea pasos', () => {
    expect(parseSteps('8.450')).toBe(8450);
    expect(parseSteps('8,450 pasos')).toBe(8450);
    expect(parseSteps(8450)).toBe(8450);
    expect(parseSteps('12.3k')).toBe(12300);
    expect(parseSteps(null)).toBeNull();
    expect(parseSteps('sin datos')).toBeNull();
  });
  it('parsea horas de sueño en formato Xh Ym y decimal', () => {
    expect(parseSleepHours('6 h 45 m')).toBe(6.75);
    expect(parseSleepHours('6h45')).toBe(6.75);
    expect(parseSleepHours('7:30')).toBe(7.5);
    expect(parseSleepHours('7 h')).toBe(7);
    expect(parseSleepHours('6.75')).toBe(6.75);
    expect(parseSleepHours('6,5')).toBe(6.5);
    expect(parseSleepHours(8)).toBe(8);
    expect(parseSleepHours('405 min')).toBe(6.75);
    expect(parseSleepHours(null)).toBeNull();
    expect(formatSleep(6.75)).toBe('6 h 45 min');
    expect(formatSleep(8)).toBe('8 h');
  });
  it('normaliza la respuesta de Gemini', () => {
    expect(watchFromAi({ steps: '8.450', sleepHours: '6 h 45 m', kcalBurned: 420 })).toEqual({ steps: 8450, sleepHours: 6.75, kcalBurned: 420 });
    expect(watchFromAi({ steps: null })).toEqual({ steps: null, sleepHours: null, kcalBurned: null });
  });
  it('NEAT por peso, sin duplicar entrenos y sólo lo que excede el nivel de actividad', () => {
    expect(neatKcal(10000, 70)).toBe(450);
    expect(neatKcal(10000, 84)).toBe(540);
    const r = neatForDay(12000, 70, [{ activity: 'correr', durationMin: 20 }, { activity: 'pesas_moderado', durationMin: 60 }], 1.375);
    expect(r.workoutSteps).toBe(3200);
    expect(r.netSteps).toBe(8800);
    expect(r.kcal).toBe(396);
    expect(r.extraKcal).toBe(neatKcal(3800, 70));
    expect(neatForDay(4000, 70, [], 1.55).extraKcal).toBe(0);
  });
  it('promedios semanales sólo con días registrados', () => {
    expect(weeklyAverages([{ steps: 8000 }, { steps: 10000 }], [{ hours: 7 }, { hours: 6 }, { hours: 8.5 }])).toEqual({ stepsAvg: 9000, stepsDays: 2, sleepAvg: 7.17, sleepDays: 3 });
    expect(weeklyAverages([], []).stepsAvg).toBeNull();
  });
});

describe('Impacto del sueño', () => {
  it('< 6 h: descanso insuficiente, +12 a +24 h de recuperación y sin subir cargas', () => {
    const s = sleepImpact(5.5);
    expect(s.level).toBe('insuficiente');
    expect(s.extraRestHours).toEqual([12, 24]);
    expect(s.allowProgression).toBe(false);
    expect(adjustRestForSleep({ minHours: 48, maxHours: 48 }, s)).toEqual({ minHours: 60, maxHours: 72, label: '60–72 h', extra: true });
  });
  it('6–7,4 h: parcial, +30–45 s entre series y mantener cargas', () => {
    for (const h of [6, 7, 7.4]) {
      const s = sleepImpact(h);
      expect(s.level).toBe('parcial');
      expect(s.extraSetRestSec).toEqual([30, 45]);
      expect(s.allowProgression).toBe(false);
      expect(adjustRestForSleep({ minHours: 48, maxHours: 72 }, s).extra).toBe(false);
    }
  });
  it('≥ 7,5 h: óptima, progresión habilitada', () => {
    const s = sleepImpact(7.5);
    expect(s.level).toBe('optima');
    expect(s.allowProgression).toBe(true);
    expect(adjustRestForSleep({ minHours: 24, maxHours: 36 }, s).label).toBe('24–36 h');
    expect(adjustRestForSleep({ minHours: 24, maxHours: 36 }, null).label).toBe('24–36 h');
  });
  it('noche corta (< 6,5 h): tarjeta de comidas, agua extra y cafeína', () => {
    expect(shortNightTips(6.5)).toBeNull();
    expect(shortNightTips(null)).toBeNull();
    expect(shortNightTips(6.2)!.extraWaterMl).toBe(250);
    const t = shortNightTips(5)!;
    expect(t.extraWaterMl).toBe(500);
    expect(t.caffeineCutoff).toBe(CAFFEINE_CUTOFF);
    expect(t.tips.join(' ')).toMatch(/proteína magra y fibra/);
  });
});
