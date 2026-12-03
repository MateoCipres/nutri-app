import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  LADDER_MAX_DEFICIT_KCAL,
  LADDER_MAX_SURPLUS_KCAL,
  applyLadder,
  ladderMessage,
  weekStart,
  weeklyLadder,
  type LadderInput,
} from './weeklyBalanceLadder';
import { ITEMS, ON_THE_GO_COMBOS, addComboToDiary, comboTotals, isOutOfHome, suggestCombos } from '../data/onTheGoReplacements';
import { computeMilestones, milestoneThresholds, strengthMinutesPerWeek, type MilestoneInput } from './bodyMilestones';
import { shiftDateKey } from './helpers';

// 2026-12-03 es jueves: la semana arranca el lunes 30/11.
const THU = '2026-12-03';

const ladder = (over: Partial<LadderInput> = {}) =>
  weeklyLadder({
    today: THU,
    goalType: 'superavit',
    targetCalories: 3000,
    targetProtein: 150,
    tmb: 1800,
    intakeByDate: new Map(),
    ...over,
  });

describe('Sistema Escalera', () => {
  it('la semana va de lunes a domingo', () => {
    expect(weekStart(THU)).toBe('2026-11-30');
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // domingo
  });

  it('superávit: reparte lo que faltó el miércoles entre los días que quedan', () => {
    const r = ladder({
      intakeByDate: new Map([
        ['2026-11-30', { calories: 3000, protein: 150 }],
        ['2026-12-01', { calories: 3050, protein: 155 }],
        ['2026-12-02', { calories: 2300, protein: 105 }], // miércoles flojo: −700 kcal, −45 g
      ]),
    });
    // Neto: +50 −700 = −650 kcal y −40 g; quedan 4 días (jue a dom).
    expect(r.pendingKcal).toBe(650);
    expect(r.pendingProtein).toBe(40);
    expect(r.remainingDays).toBe(4);
    expect(r.kcalToday).toBe(160); // 650/4 ≈ 162,5 → redondeo a 10
    expect(r.proteinToday).toBe(10);
    expect(r.mainSource?.date).toBe('2026-12-02');
    expect(r.days.filter((d) => d.phase !== 'pasado').every((d) => d.adjustedTarget === 3160)).toBe(true);
    expect(ladderMessage(r)).toBe('Sistema Escalera: +160 kcal y +10 g prot. hoy para compensar el miércoles y sostener tu superávit semanal');
  });

  it('respeta el tope de +300 kcal/día y no fuerza lo que no entra', () => {
    const r = ladder({
      today: '2026-12-06', // domingo: queda 1 día
      intakeByDate: new Map([['2026-12-04', { calories: 1800, protein: 150 }]]),
    });
    expect(r.kcalToday).toBe(LADDER_MAX_SURPLUS_KCAL);
    expect(r.uncoveredKcal).toBe(1200 - 300);
  });

  it('los días sin registrar no se compensan; un exceso otro día descuenta (neto)', () => {
    expect(ladder().kcalToday).toBe(0);
    const r = ladder({
      intakeByDate: new Map([
        ['2026-12-01', { calories: 2600, protein: 150 }],
        ['2026-12-02', { calories: 3400, protein: 150 }],
      ]),
    });
    expect(r.pendingKcal).toBe(0);
    expect(r.kcalToday).toBe(0);
    expect(ladderMessage(r)).toBeNull();
  });

  it('déficit: recorta lo que sobró, máx. −200 kcal/día y nunca bajo la TMB; la proteína no se recorta', () => {
    const r = weeklyLadder({
      today: THU,
      goalType: 'deficit',
      targetCalories: 2000,
      targetProtein: 150,
      tmb: 1700,
      intakeByDate: new Map([['2026-12-02', { calories: 3600, protein: 100 }]]),
    });
    expect(r.kcalToday).toBe(-LADDER_MAX_DEFICIT_KCAL);
    expect(r.proteinToday).toBe(0);
    const floor = weeklyLadder({ today: THU, goalType: 'deficit', targetCalories: 1800, targetProtein: 120, tmb: 1720, intakeByDate: new Map([['2026-12-02', { calories: 3000, protein: 120 }]]) });
    expect(floor.kcalToday).toBe(-80);
    expect(ladderMessage(r)).toContain('−200 kcal');
  });

  it('pausar hoy deja el ajuste en 0 y reparte entre los días siguientes', () => {
    const r = ladder({ intakeByDate: new Map([['2026-12-02', { calories: 2400, protein: 150 }]]), pausedDates: new Set([THU]) });
    expect(r.kcalToday).toBe(0);
    expect(r.pausedToday).toBe(true);
    expect(r.remainingDays).toBe(3);
    expect(r.days.find((d) => d.date === '2026-12-04')!.adjustedTarget).toBe(3200);
  });

  it('mantenimiento no ajusta; tiene en cuenta el extra de meta de días con entreno', () => {
    expect(ladder({ goalType: 'mantenimiento', intakeByDate: new Map([['2026-12-02', { calories: 1000, protein: 50 }]]) }).kcalToday).toBe(0);
    const r = ladder({ intakeByDate: new Map([['2026-12-02', { calories: 3000, protein: 150 }]]), extraTargetByDate: new Map([['2026-12-02', 200]]) });
    expect(r.pendingKcal).toBe(200);
  });

  it('no compensa días anteriores al inicio del objetivo', () => {
    const r = ladder({ goalStartDate: '2026-12-02', intakeByDate: new Map([['2026-12-01', { calories: 1000, protein: 50 }]]) });
    expect(r.kcalToday).toBe(0);
  });

  it('aplica el ajuste: proteína a proteína, el resto a carbohidratos', () => {
    const g = applyLadder({ targetCalories: 3000, targetProtein: 150, targetCarbs: 400, targetFat: 80 }, 160, 10);
    expect(g).toEqual({ targetCalories: 3160, targetProtein: 160, targetCarbs: 430, targetFat: 80 });
  });
});

describe('Fuera de casa: combos', () => {
  it('cada ítem es coherente (Atwater: 4·P + 4·C + 9·G ≈ kcal, ±12 %)', () => {
    for (const x of Object.values(ITEMS)) {
      const atwater = 4 * x.protein + 4 * x.carbs + 9 * x.fat;
      expect(Math.abs(atwater - x.calories) / x.calories, x.name).toBeLessThan(0.12);
    }
  });

  it('los totales son la suma exacta de los ítems', () => {
    const c = ON_THE_GO_COMBOS.find((x) => x.id === 'mani-banana-yogur')!;
    expect(comboTotals(c)).toEqual({ calories: 516, protein: 20.2, carbs: 47, fat: 31.6, fiber: 7.3 });
    expect(new Set(ON_THE_GO_COMBOS.map((x) => x.id)).size).toBe(ON_THE_GO_COMBOS.length);
  });

  it('sugiere lo que mejor cubre lo que falta, sin pasarse de más', () => {
    const big = suggestCombos({ calories: 700, protein: 55 });
    expect(big).toHaveLength(3);
    expect(big[0].totals.calories).toBeLessThanOrEqual(700 * 1.1);
    expect(big[0].totals.protein).toBeGreaterThanOrEqual(35);
    const small = suggestCombos({ calories: 300, protein: 15 });
    expect(small[0].totals.calories).toBeLessThanOrEqual(330);
    expect(suggestCombos({ calories: 100, protein: 10 })).toEqual([]);
    expect(suggestCombos({ calories: 700, protein: 50 }, 3, 'asado').every((s) => s.combo.places.includes('asado'))).toBe(true);
  });

  it('domingos habituales o marcado puntual', () => {
    expect(isOutOfHome('2026-12-06', [0], false)).toBe(true); // domingo
    expect(isOutOfHome(THU, [0], false)).toBe(false);
    expect(isOutOfHome(THU, undefined, true)).toBe(true);
  });

  describe('agregar al diario (Dexie)', () => {
    beforeEach(() => db.entries.clear());
    it('suma un registro por ítem con los valores exactos', async () => {
      const c = ON_THE_GO_COMBOS.find((x) => x.id === 'asado-magro')!;
      expect(await addComboToDiary(c, THU, 'almuerzo', '13:30')).toBe(3);
      const rows = await db.entries.where('date').equals(THU).toArray();
      expect(rows.map((r) => r.foodName)).toEqual(c.items.map((x) => x.name));
      expect(rows.reduce((a, r) => a + r.calories, 0)).toBe(comboTotals(c).calories);
      expect(rows.every((r) => r.foodId === 0 && r.stage === 'almuerzo')).toBe(true);
    });
  });
});

const base: MilestoneInput = {
  today: '2026-12-31',
  goalStartDate: '2026-12-01',
  startWeightKg: 70,
  targetWeightKg: 76,
  heightCm: 178,
  age: 25,
  sex: 'M',
  tdee: 2700,
  plannedDelta: 300,
  totalsByDate: new Map(),
  workouts: [],
};
const days = (from: string, n: number, calories: number, skipEvery = 0) => {
  const m = new Map<string, { calories: number; burned: number }>();
  for (let k = 0; k < n; k++) if (!skipEvery || k % skipEvery !== 0) m.set(shiftDateKey(from, k), { calories, burned: 0 });
  return m;
};
const gym = (from: string, weeks: number, minPerSession: number, perWeek: number) =>
  Array.from({ length: weeks * perWeek }, (_, k) => ({
    date: shiftDateKey(from, Math.floor(k / perWeek) * 7 + (k % perWeek) * 2),
    durationMin: minPerSession,
    activity: 'pesas_vigoroso' as const,
  }));

describe('Hitos fisiológicos', () => {
  it('umbrales personalizados por sexo, edad e IMC', () => {
    const man = milestoneThresholds(base);
    const woman40 = milestoneThresholds({ ...base, sex: 'F', age: 40 });
    expect(man[3]).toBe(6);
    expect(woman40[1]).toBeGreaterThan(man[1]);
    const cutLean = milestoneThresholds({ startWeightKg: 80, targetWeightKg: 72, heightCm: 180, age: 30, sex: 'M' });
    const cutObese = milestoneThresholds({ startWeightKg: 110, targetWeightKg: 90, heightCm: 180, age: 30, sex: 'M' });
    expect(cutObese[1] / 110).toBeGreaterThan(cutLean[1] / 80); // con IMC ≥ 30 hace falta más para que se vea
    for (const t of [man, woman40, cutLean, cutObese]) expect([...t].sort((a, b) => a - b)).toEqual(t);
  });

  it('avanzan por balance real: días sin registrar corren las fechas; compensar las acerca', () => {
    const workouts = gym('2026-12-01', 5, 60, 3);
    const full = computeMilestones({ ...base, workouts, totalsByDate: days('2026-12-01', 30, 3000) })!;
    const gaps = computeMilestones({ ...base, workouts, totalsByDate: days('2026-12-01', 30, 3000, 2) })!; // la mitad sin registrar
    const comp = computeMilestones({ ...base, workouts, totalsByDate: days('2026-12-01', 30, 3150, 2) })!; // misma falta, compensada
    expect(full.rateSource).toBe('real');
    expect(full.ratePerDay).toBe(300);
    expect(gaps.milestones[3].projectedDate! > full.milestones[3].projectedDate!).toBe(true);
    expect(comp.milestones[3].projectedDate! < gaps.milestones[3].projectedDate!).toBe(true);
    expect(full.milestones[0].reached).toBe(true); // 30 días × 300 kcal ≈ 1,17 kg > hito 1 (0,7 kg)
    expect(full.milestones[0].reachedDate).toBeDefined();
    expect(full.milestones[3].pct).toBeGreaterThan(gaps.milestones[3].pct);
  });

  it('en superávit con poco entrenamiento los hitos musculares se ralentizan y explican el motivo', () => {
    const totals = days('2026-12-01', 30, 3000);
    const trained = computeMilestones({ ...base, totalsByDate: totals, workouts: gym('2026-12-01', 5, 60, 3) })!;
    const sedentary = computeMilestones({ ...base, totalsByDate: totals, workouts: [] })!;
    expect(trained.trainingFactor).toBe(1);
    expect(sedentary.trainingFactor).toBe(0.4);
    expect(sedentary.milestones[1].projectedDate! > trained.milestones[1].projectedDate!).toBe(true);
    expect(sedentary.milestones[1].slowedReason).toMatch(/0 min de fuerza/);
    // El 🏁 (peso) no depende del entrenamiento.
    expect(sedentary.milestones[3].projectedDate).toBe(trained.milestones[3].projectedDate);
    expect(sedentary.milestones[3].slowedReason).toBeUndefined();
  });

  it('en déficit, sin registros proyecta con el plan; balance en contra = sin fecha', () => {
    const cut = { ...base, startWeightKg: 90, targetWeightKg: 82, plannedDelta: -500, today: '2026-12-02' };
    const r = computeMilestones(cut)!;
    expect(r.direction).toBe('lose');
    expect(r.rateSource).toBe('plan');
    expect(r.milestones[3].daysAway).toBe(Math.ceil((8 * 7700) / 500));
    const wrong = computeMilestones({ ...cut, today: '2026-12-31', totalsByDate: days('2026-12-01', 30, 3000) })!;
    expect(wrong.milestones[3].projectedDate).toBeNull();
    expect(wrong.milestones[0].pct).toBe(0);
    expect(r.milestones.map((m) => m.badge)).toEqual(['1', '2', '3', '🏁']);
  });

  it('minutos de fuerza por semana (deportes a la mitad, cardio no cuenta)', () => {
    const w = [
      { date: '2026-12-28', durationMin: 60, activity: 'pesas_moderado' as const },
      { date: '2026-12-29', durationMin: 60, activity: 'futbol' as const },
      { date: '2026-12-30', durationMin: 60, activity: 'correr' as const },
    ];
    expect(strengthMinutesPerWeek(w, '2026-12-31', '2026-12-25')).toBe(90);
  });
});
