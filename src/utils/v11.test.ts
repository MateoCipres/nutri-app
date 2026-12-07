import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  estimateSessionMinutes,
  exerciseKey,
  exerciseProgress,
  lastSessionLabel,
  moveExercise,
  dayOfLog,
  keepLastWeights,
  lastSessionOfDay,
  mergeDuplicateRoutineSessions,
  nextRoutineDay,
  routineSessions,
  workoutForRoutineDate,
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

  it('la marca guarda una nota opcional; vacía la borra y sin pasarla se conserva', async () => {
    await saveExerciseMark({ date: '2026-12-03', name: 'Remo con barra', weightKg: 30, reps: 10, notes: '  agarre cerrado ' });
    expect((await db.exerciseLogs.toArray())[0].notes).toBe('agarre cerrado');
    await saveExerciseMark({ date: '2026-12-03', name: 'Remo con barra', weightKg: 32, reps: 10 });
    expect((await db.exerciseLogs.toArray())[0]).toMatchObject({ weightKg: 32, notes: 'agarre cerrado' });
    await saveExerciseMark({ date: '2026-12-03', name: 'Remo con barra', weightKg: 32, reps: 10, notes: '' });
    expect((await db.exerciseLogs.toArray())[0].notes).toBeUndefined();
  });
});

describe('Rutina: cargas con historial semana a semana, sin duplicar el entreno', () => {
  beforeEach(async () => {
    await Promise.all([db.exerciseLogs.clear(), db.workoutLogs.clear(), db.workoutRoutines.clear()]);
  });
  const routine = () => {
    const r = routineFromAi(
      {
        name: 'Rutina 3 días',
        days: [
          { dayName: 'Día 1 - Pecho', exercises: [{ name: 'Press de banca', sets: 4, reps: '10' }, { name: 'Aperturas', sets: 3, reps: '12' }] },
          { dayName: 'Día 2 - Espalda', exercises: [{ name: 'Remo con barra', sets: 4, reps: '10' }] },
          { dayName: 'Día 3 - Piernas', exercises: [{ name: 'Sentadilla', sets: 4, reps: '8' }] },
        ],
      },
      'manual',
    );
    return r;
  };
  const mark = (date: string, name: string, weightKg: number, routineDayId?: string) => saveExerciseMark({ date, name, weightKg, reps: 10, routineDayId });

  it('toca el día que sigue al último que hiciste; si faltaste, sigue tocando el mismo; hoy manda lo que ya marcaste', async () => {
    const r = routine();
    const [d1, d2, d3] = r.days;
    expect(nextRoutineDay(r, [], '2026-12-07')!.id).toBe(d1.id);
    await mark('2026-12-01', 'Press de banca', 40, d1.id);
    await mark('2026-12-03', 'Remo con barra', 30, d2.id);
    let logs = await db.exerciseLogs.toArray();
    expect(nextRoutineDay(r, logs, '2026-12-05')!.id).toBe(d3.id);
    // No fue el viernes ni el lunes: el martes le sigue tocando piernas.
    expect(nextRoutineDay(r, logs, '2026-12-09')!.id).toBe(d3.id);
    await mark('2026-12-09', 'Sentadilla', 60, d3.id);
    logs = await db.exerciseLogs.toArray();
    expect(nextRoutineDay(r, logs, '2026-12-09')!.id).toBe(d3.id);
    // Después del último día vuelve al primero.
    expect(nextRoutineDay(r, logs, '2026-12-11')!.id).toBe(d1.id);
  });

  it('si la rutina se vuelve a cargar (otros ids), el historial sigue por el nombre del ejercicio', async () => {
    await mark('2026-12-01', 'Press de banca', 40, 'id-viejo');
    const r = routine();
    const logs = await db.exerciseLogs.toArray();
    expect(dayOfLog(r, logs[0])!.dayName).toBe('Día 1 - Pecho');
    expect(nextRoutineDay(r, logs, '2026-12-03')!.dayName).toBe('Día 2 - Espalda');
  });

  it('"la semana pasada levantaste esto": se ve lo último de cada ejercicio y "Mantener los mismos" lo guarda hoy', async () => {
    const r = routine();
    const d1 = r.days[0];
    await mark('2026-11-24', 'Press de banca', 37.5, d1.id);
    await mark('2026-12-01', 'Press de banca', 40, d1.id);
    await mark('2026-12-01', 'Aperturas', 12, d1.id);
    const logs = await db.exerciseLogs.toArray();
    const last = lastSessionOfDay(d1, logs, '2026-12-08')!;
    expect(last).toMatchObject({ date: '2026-12-01', daysAgo: 7 });
    expect(last.marks.map((m) => [m.exercise.name, m.log.weightKg])).toEqual([
      ['Press de banca', 40],
      ['Aperturas', 12],
    ]);
    expect(await keepLastWeights(d1, logs, '2026-12-08')).toBe(2);
    const today = await db.exerciseLogs.where('date').equals('2026-12-08').toArray();
    expect(today.map((l) => [l.exerciseName, l.weightKg, l.routineDayId])).toEqual(
      expect.arrayContaining([
        ['Press de banca', 40, d1.id],
        ['Aperturas', 12, d1.id],
      ]),
    );
    // Guardar las cargas NO crea un entreno.
    expect(await db.workoutLogs.count()).toBe(0);
    expect(lastSessionOfDay(r.days[2], logs, '2026-12-08')).toBeNull();
  });

  it('historial de sesiones: agrupado por fecha (más nueva primero), con el día de la rutina y en su orden', async () => {
    const r = routine();
    await mark('2026-12-01', 'Aperturas', 12, r.days[0].id);
    await mark('2026-12-01', 'Press de banca', 40, r.days[0].id);
    await mark('2026-12-03', 'Remo con barra', 30, r.days[1].id);
    const s = routineSessions(r, await db.exerciseLogs.toArray());
    expect(s.map((x) => [x.date, x.dayName, x.marks.map((m) => m.exerciseName)])).toEqual([
      ['2026-12-03', 'Día 2 - Espalda', ['Remo con barra']],
      ['2026-12-01', 'Día 1 - Pecho', ['Press de banca', 'Aperturas']],
    ]);
  });

  it('lo que ya quedó repetido (sesión de la rutina + entreno del reloj) se une en uno, con los datos del reloj', async () => {
    const r = routine();
    await db.workoutLogs.bulkAdd([
      { date: '2026-12-07', activity: 'pesas_moderado', durationMin: 55, caloriesBurned: 270, caloriesSource: 'met', rpe: 7, notes: 'Día 1 - Pecho · 2/2 ejercicios con marca', routineDayId: r.days[0].id, createdAt: 1 },
      { date: '2026-12-07', activity: 'pesas_vigoroso', durationMin: 70, caloriesBurned: 420, caloriesSource: 'reloj', rpe: 8, createdAt: 2 },
      // Otro día, sólo la sesión de la rutina: era el único entreno, queda.
      { date: '2026-12-05', activity: 'pesas_moderado', durationMin: 45, caloriesBurned: 220, caloriesSource: 'met', rpe: 7, notes: 'Día 3 - Piernas · 1/1 ejercicios con marca', routineDayId: r.days[2].id, createdAt: 3 },
    ]);
    expect(await mergeDuplicateRoutineSessions()).toBe(1);
    const dec7 = await db.workoutLogs.where('date').equals('2026-12-07').toArray();
    expect(dec7).toHaveLength(1);
    expect(dec7[0]).toMatchObject({ caloriesSource: 'reloj', caloriesBurned: 420, durationMin: 70, notes: 'Día 1 - Pecho', routineDayId: r.days[0].id });
    expect(await db.workoutLogs.where('date').equals('2026-12-05').count()).toBe(1);
    expect(await mergeDuplicateRoutineSessions()).toBe(0);
    expect((await workoutForRoutineDate('2026-12-07'))!.caloriesSource).toBe('reloj');
    expect(await workoutForRoutineDate('2026-12-06')).toBeNull();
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
