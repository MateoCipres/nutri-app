import { describe, expect, it } from 'vitest';
import {
  averageRealDelta,
  buildGoalDots,
  computeGoalJourney,
  daysBetween,
  generateYesterdayFeedback,
  type DayTotals,
  type FeedbackInput,
} from './goalProgressMath';

describe('Recorrido del objetivo', () => {
  const base = { goalStartDate: '2026-11-25', goalStartWeightKg: 75, targetWeightKg: 80, today: '2026-12-02' };

  it('días transcurridos, restantes y fecha estimada', () => {
    expect(daysBetween('2026-11-25', '2026-12-02')).toBe(7);
    const j = computeGoalJourney({ ...base, currentWeightKg: 75.5, dailyCaloricDelta: 350 });
    expect(j.daysElapsed).toBe(7);
    expect(j.daysRemaining).toBe(99); // 4.5 × 7700 / 350
    expect(j.totalJourneyDays).toBe(106);
    expect(j.estimatedDate).toBe('2027-03-11');
    expect(j.progressPct).toBe(10);
  });

  it('si sube el peso actual, bajan los días restantes', () => {
    const a = computeGoalJourney({ ...base, currentWeightKg: 75.5, dailyCaloricDelta: 350 });
    const b = computeGoalJourney({ ...base, currentWeightKg: 76.2, dailyCaloricDelta: 350 });
    expect(b.daysRemaining!).toBeLessThan(a.daysRemaining!);
  });

  it('si cae el superávit real, la fecha se recalcula más lejos', () => {
    const plan = computeGoalJourney({ ...base, currentWeightKg: 75.5, dailyCaloricDelta: 350 });
    const real = computeGoalJourney({ ...base, currentWeightKg: 75.5, dailyCaloricDelta: 200 });
    expect(real.daysRemaining).toBe(174);
    expect(real.daysRemaining!).toBeGreaterThan(plan.daysRemaining!);
  });

  it('sentido opuesto o meta alcanzada', () => {
    expect(computeGoalJourney({ ...base, currentWeightKg: 75, dailyCaloricDelta: -300 }).daysRemaining).toBeNull();
    const done = computeGoalJourney({ ...base, currentWeightKg: 80.2, dailyCaloricDelta: 350 });
    expect(done.reached).toBe(true);
    expect(done.daysRemaining).toBe(0);
  });

  it('balance real promedio exige al menos 3 días', () => {
    expect(averageRealDelta([{ calories: 3000, protein: 0 }], 2700)).toBeNull();
    expect(averageRealDelta([{ calories: 3000, protein: 0 }, { calories: 2900, protein: 0 }, { calories: 3100, protein: 0, burned: 400 }], 2700)).toEqual({
      avgDelta: 167,
      days: 3,
    });
  });
});

describe('Puntitos', () => {
  it('completados, desviados, sin registro, hoy y futuros', () => {
    const journey = computeGoalJourney({ goalStartDate: '2026-11-28', goalStartWeightKg: 75, targetWeightKg: 76, currentWeightKg: 75, dailyCaloricDelta: 700, today: '2026-12-02' });
    expect(journey.daysRemaining).toBe(11);
    const totals = new Map<string, DayTotals>([
      ['2026-11-28', { calories: 3050, protein: 130 }], // ok
      ['2026-11-29', { calories: 2500, protein: 130 }], // corto de kcal
      ['2026-12-01', { calories: 3000, protein: 90 }], // poca proteína
    ]);
    const { dots, hiddenFuture } = buildGoalDots({ journey, goalStartDate: '2026-11-28', today: '2026-12-02', totalsByDate: totals, targetCalories: 3000, targetProtein: 130 });
    expect(dots.slice(0, 5).map((d) => d.status)).toEqual(['completed', 'off_target', 'missed', 'off_target', 'today']);
    expect(dots.filter((d) => d.status === 'future')).toHaveLength(11);
    expect(dots[4].dayNumber).toBe(5);
    expect(dots.at(-1)!.date).toBe('2026-12-13');
    expect(hiddenFuture).toBe(0);
  });

  it('las calorías quemadas amplían el objetivo del día', () => {
    const journey = computeGoalJourney({ goalStartDate: '2026-12-01', goalStartWeightKg: 75, targetWeightKg: 80, currentWeightKg: 75, dailyCaloricDelta: 350, today: '2026-12-02' });
    const totals = new Map<string, DayTotals>([['2026-12-01', { calories: 3400, protein: 130, burned: 400 }]]);
    const { dots } = buildGoalDots({ journey, goalStartDate: '2026-12-01', today: '2026-12-02', totalsByDate: totals, targetCalories: 3000, targetProtein: 130 });
    expect(dots[0].status).toBe('completed');
  });

  it('limita la cantidad de puntitos futuros', () => {
    const journey = computeGoalJourney({ goalStartDate: '2026-12-02', goalStartWeightKg: 60, targetWeightKg: 80, currentWeightKg: 60, dailyCaloricDelta: 200, today: '2026-12-02' });
    const { dots, hiddenFuture } = buildGoalDots({ journey, goalStartDate: '2026-12-02', today: '2026-12-02', totalsByDate: new Map(), targetCalories: 3000, targetProtein: 130, maxDots: 100 });
    expect(dots).toHaveLength(100);
    expect(hiddenFuture).toBe(journey.daysRemaining! - 99);
  });
});

describe('Mensaje diario (5 escenarios)', () => {
  const base: FeedbackInput = {
    yesterday: { hasEntries: true, calories: 3000, protein: 135, waterMl: 2500 },
    hasHistoryBefore: true,
    goalType: 'superavit',
    targetCalories: 3000,
    targetProtein: 130,
    waterGoalMl: 2500,
    targetWeightKg: 80,
    daysRemaining: 99,
  };

  it('A: cumplió calorías y proteína', () => {
    const f = generateYesterdayFeedback(base);
    expect(f.scenario).toBe('A');
    expect(f.message).toContain('Cumpliste tus 3000 kcal y metiste 135g de proteína');
    expect(f.message).toContain('estás a 99 días de tus 80 kg');
    expect(f.pills).toEqual(['Kcal: 3000 / 3000', 'Prot: 135g / 130g', '+1 día ganado']);
  });

  it('B: calorías bien pero faltó proteína o agua', () => {
    const p = generateYesterdayFeedback({ ...base, yesterday: { ...base.yesterday, protein: 90 } });
    expect(p.scenario).toBe('B');
    expect(p.message).toContain('90g de 130g');
    const w = generateYesterdayFeedback({ ...base, yesterday: { ...base.yesterday, waterMl: 1000 } });
    expect(w.scenario).toBe('B');
    expect(w.message).toContain('1,0 L de 2,5 L');
  });

  it('C: corto en superávit / pasado en déficit', () => {
    const s = generateYesterdayFeedback({ ...base, yesterday: { ...base.yesterday, calories: 2400 } });
    expect(s.scenario).toBe('C');
    expect(s.message).toContain('600 kcal por debajo de tu superávit');
    const d = generateYesterdayFeedback({ ...base, goalType: 'deficit', targetCalories: 2200, yesterday: { ...base.yesterday, calories: 2650 } });
    expect(d.scenario).toBe('C');
    expect(d.message).toContain('te pasaste por 450 kcal');
    expect(d.pills.at(-1)).toBe('Recalculado');
    // En déficit, comer por debajo no es un desvío
    expect(generateYesterdayFeedback({ ...base, goalType: 'deficit', targetCalories: 2200, yesterday: { ...base.yesterday, calories: 1900 } }).scenario).toBe('A');
  });

  it('D: ayer sin registros', () => {
    const f = generateYesterdayFeedback({ ...base, yesterday: { hasEntries: false, calories: 0, protein: 0, waterMl: 0 } });
    expect(f.scenario).toBe('D');
    expect(f.message).toContain('no cortar la cadena');
  });

  it('E: primer día de uso', () => {
    const f = generateYesterdayFeedback({ ...base, hasHistoryBefore: false, yesterday: { hasEntries: false, calories: 0, protein: 0, waterMl: 0 } });
    expect(f.scenario).toBe('E');
    expect(f.message).toContain('hacia los 80 kg');
    expect(f.message).toContain('99 puntitos');
  });
});
