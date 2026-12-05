import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parse, items } from './dictationHelpers';
import { effectiveMeals, parsePrescription } from '../services/planGenerator';
import { parseDailyVoiceOrTextLog, type VoiceContext } from '../services/voiceLog';
import { GUIDE_RESPONSE } from '../services/__fixtures__/renalGuide';
import { parseBackup } from '../services/backupService';
import { canEatPhrase } from '../services/clinicalTools';
import { inRange, LIMITS, rangeError, ROW_INVARIANTS, cleanText } from '../services/domainLimits';
import type { Medication } from '../types/nutrition';

/**
 * Invariantes con entradas al azar y hostiles (fast-check): nada se cuelga, nada devuelve NaN, cantidades negativas
 * ni imposibles, venga lo que venga escrito o dictado.
 */
const RUNS = { numRuns: 300 };

const FOODS = ['arroz', 'milanesa', 'manzana', 'pollo', 'papa', 'banana', 'huevo', 'pan', 'queso', 'fideos', 'mate', 'agua', 'café', 'yogur', 'zarzaparrilla', '🍕', 'medialunas'];
const UNITS = ['', ' g', ' gramos', ' kg', ' ml', ' litros', ' vasos de', ' porciones de', ' unidades de', ' platos de', ' cucharadas de'];
const MEALS = ['', 'de desayuno ', 'al almuerzo ', 'en la merienda ', 'de cena ', 'de snack '];
const numberish = fc.oneof(
  fc.integer({ min: -5, max: 20 }).map(String),
  fc.constantFrom('0', '999999', '1e9', '-3', '1,5', '½', 'dos', 'veinte', 'quinientos', 'un millón', 'NaN', 'Infinity', '00000', '3.5.6'),
);
/** Frase "de comida" armada con piezas reales y números raros. */
const foodPhrase = fc
  .array(fc.tuple(fc.constantFrom(...MEALS), numberish, fc.constantFrom(...UNITS), fc.constantFrom(...FOODS)), { minLength: 1, maxLength: 40 })
  .map((parts) => 'comí ' + parts.map(([m, n, u, f]) => `${m}${n}${u} ${f}`).join(', '));
const hostile = fc.oneof(
  fc.string({ maxLength: 400 }),
  fc.string({ unit: 'grapheme', maxLength: 200 }),
  foodPhrase,
  fc.constantFrom('', '   ', '\n\n\t', '🍕🍕🍕🍕🍕', 'a'.repeat(5000), 'comí '.repeat(300), 'tomé 99999 litros de agua', 'dormí 300 horas', 'caminé -500 pasos', 'peso 9000 kg', 'comí 500 empanadas'),
);

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe('Parser offline del modo Normal (Contame tu día)', () => {
  it('nunca se cuelga ni devuelve NaN, negativos o cantidades imposibles', () => {
    fc.assert(
      fc.property(hostile, (t) => {
        const p = parse(t);
        for (const i of items(p)) {
          expect(finiteNonNeg(i.grams), `${t} → ${i.name} ${i.grams}g`).toBe(true);
          expect(i.grams).toBeLessThanOrEqual(LIMITS.entryGrams.max);
          expect(finiteNonNeg(i.calories)).toBe(true);
          expect(i.calories).toBeLessThanOrEqual(LIMITS.entryKcal.max);
        }
        for (const m of p.meals) expect(m.items.length).toBeLessThanOrEqual(LIMITS.mealItemsMax);
        for (const l of p.liquids) expect(inRange(l.ml, 'fluidMl'), `${t} → ${l.label} ${l.ml} ml`).toBe(true);
        if (p.sleepHours != null) expect(inRange(p.sleepHours, 'sleepHours'), `${t} → sueño ${p.sleepHours}`).toBe(true);
        if (p.steps != null) expect(inRange(p.steps, 'steps'), `${t} → pasos ${p.steps}`).toBe(true);
        if (p.weightKg != null) expect(inRange(p.weightKg, 'weightKg'), `${t} → peso ${p.weightKg}`).toBe(true);
      }),
      RUNS,
    );
  });
});

const { plan: parsed } = parsePrescription({
  ...GUIDE_RESPONSE,
  limites: { sodioMg: 2000, sinSalAgregada: true, liquidosMaxMl: 1500, liquidosMinMl: null },
});
const plan = { ...parsed, id: 1 };
const meds: Medication[] = [{ id: 1, name: 'Losartán 50 mg', dose: '1 comprimido', times: ['08:00', '20:00'], notify: false, active: true, createdAt: 1 }];
const vctx: VoiceContext = { plan, meals: effectiveMeals(plan), meds, medLogs: [], date: '2026-12-05', now: '13:00', dishes: [] };

describe('Dieta Recetada: dictado y "¿Puede comer esto?"', () => {
  it('el dictado nunca se cuelga y los líquidos quedan en un rango realista', () => {
    fc.assert(
      fc.property(hostile, (t) => {
        const v = parseDailyVoiceOrTextLog(t, vctx);
        for (const l of v.liquids) expect(inRange(l.ml, 'fluidMl'), `${t} → ${l.text} ${l.ml} ml`).toBe(true);
        for (const f of v.foods) expect(f.text.length).toBeLessThanOrEqual(300);
      }),
      RUNS,
    );
  });
  it('el semáforo siempre responde algo para cualquier texto (o nada si está vacío), sin colgarse', () => {
    fc.assert(
      fc.property(hostile, (t) => {
        const r = canEatPhrase(t, plan);
        if (r) expect(typeof r).toBe('object');
      }),
      RUNS,
    );
  });
});

describe('Respaldos dañados o maliciosos', () => {
  it('cualquier JSON roto termina en un Error con mensaje claro, nunca en un TypeError', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.jsonValue().map((v) => JSON.stringify({ app: 'KCALA', data: v })), fc.jsonValue().map((v) => JSON.stringify({ app: 'KCALA', data: { profile: [{ id: 1, weightKg: 70, heightCm: 165 }], entries: v } }))), (raw) => {
        try {
          parseBackup(raw);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
          expect((e as Error).constructor.name).toBe('Error');
          expect((e as Error).message.length).toBeGreaterThan(5);
        }
      }),
      RUNS,
    );
  });
  it('un respaldo con valores imposibles se rechaza antes de tocar la base', () => {
    const base = { app: 'KCALA', schemaVersion: 15, exportedAt: '2026-12-05T10:00:00Z', data: { profile: [{ id: 1, weightKg: 70, heightCm: 165 }], foods: [], entries: [] as unknown[] } };
    for (const bad of [
      { date: '2026-12-05', stage: 'cena', foodName: 'X', calories: 999999 },
      { date: '2026-12-05', stage: 'cena', foodName: 'X', calories: -10 },
      { date: '2026-13-45', stage: 'cena', foodName: 'X', calories: 100 },
      { date: '2026-12-05', stage: 'cena', foodName: 'X', calories: 100, totalGramsOrMl: 900000 },
    ]) {
      expect(() => parseBackup(JSON.stringify({ ...base, data: { ...base.data, entries: [bad] } }))).toThrow(/imposible/);
    }
    expect(() => parseBackup(JSON.stringify({ ...base, data: { ...base.data, weightLogs: [{ date: '2026-12-05', weightKg: 9000 }] } }))).toThrow(/peso/);
  });
});

describe('Topes del dominio', () => {
  it('rangeError y inRange dicen lo mismo para cualquier número', () => {
    const keys = Object.keys(ROW_INVARIANTS);
    expect(keys.length).toBeGreaterThan(5);
    fc.assert(
      fc.property(fc.constantFrom('entryGrams', 'entryKcal', 'fluidMl', 'weightKg', 'steps', 'sleepHours', 'reps', 'liftKg') as fc.Arbitrary<'entryGrams'>, fc.oneof(fc.double(), fc.integer()), (k, v) => {
        expect(rangeError(v, k) === null).toBe(inRange(v, k));
      }),
      RUNS,
    );
  });
  it('cleanText nunca deja controles ni pasa del largo pedido', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 1000 }), fc.integer({ min: 1, max: 300 }), (s, max) => {
        const c = cleanText(s, max);
        expect(c.length).toBeLessThanOrEqual(max);
        expect(/[\u0000-\u0008\u000B-\u001F\u007F]/.test(c)).toBe(false);
      }),
      RUNS,
    );
  });
});
