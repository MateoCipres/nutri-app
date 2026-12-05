import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { find, items, known, ml, noneOf, parse, stageOf, unknownItems } from './dictationHelpers';
import { saveDayLog, undoDayLog } from '../services/dayLogService';
import { createBackup, db } from '../db/database';
import { autoRestoreIfEmpty, decodeSnapshot, encodeSnapshot, KEY_LATEST, storeSnapshot } from '../services/autoBackup';
import { buildWeeklySummary, weeklySummaryText } from '../services/weeklySummary';
import { toMin } from '../services/medications';

/**
 * Auditoría del modo Normal sin conexión (el parser local, que es el que queda cuando la IA no responde) y de la
 * persistencia: lo que se guarda, se deshace y se recupera de la copia automática.
 */
const DATE = '2026-12-05';
const SNACK = 'De snack comí dos medialunas con queso reactiva adentro y un termo de mate de 800 ml';
const BURGER = 'De cena comí una hamburguesa doble bife completa con tomate, lechuga, huevo, paleta y queso, guardala como comida combinada Hamburguesa Ceci';

const meat = (name: string) => /medall|carne|bife/i.test(name);

describe('Medialunas con queso y termo de mate (sin conexión)', () => {
  const p = parse(SNACK);
  it('todo va a Snack: medialunas y queso; el mate como 800 ml de líquido', () => {
    expect(stageOf(p, /Medialuna/)).toBe('Snack');
    expect(find(p, /Medialuna/)!.grams).toBeGreaterThanOrEqual(100); // dos unidades
    expect(find(p, /Queso/)).toBeTruthy();
    expect(ml(p, /Mate/)).toBe(800);
  });
  it('no inventa comidas: ni "de" suelto, ni "reactiva", ni ítems vacíos', () => {
    expect(unknownItems(p)).toEqual([]);
    expect(items(p).every((i) => i.grams > 0)).toBe(true);
    expect(noneOf(p, /reactiv/i, /^de$/i)).toEqual([]);
    expect(p.meals.map((m) => m.stageLabel)).toEqual(['Snack']);
  });
});

describe('Frases sin comidas (sin conexión)', () => {
  it('no ofrece como comida lo que es otra cosa', () => {
    const p = parse('hoy estuve muy ocupada con el trabajo y no pude hacer nada');
    expect(items(p)).toEqual([]);
  });
  it('sí sigue ofreciendo para elegir un alimento que no conoce', () => {
    expect(unknownItems(parse('comí una zarzaparrilla')).length).toBe(1);
  });
});

describe('Hamburguesa doble guardada como combinada "Hamburguesa Ceci"', () => {
  const p = parse(BURGER);
  const h = () => find(p, /^Hamburguesa doble/)!;
  it('un solo plato en Cena con los 5 agregados y el pan', () => {
    expect(known(p)).toHaveLength(1);
    expect(unknownItems(p)).toEqual([]);
    expect(stageOf(p, /^Hamburguesa/)).toBe('Cena');
    const parts = h().ingredients!.map((x) => x.foodName).join(' | ');
    for (const re of [/Pan/, /Tomate/, /Lechuga/, /Huevo/, /Paleta/, /Queso/]) expect(parts).toMatch(re);
  });
  it('"doble" multiplica sólo la carne; "triple" igual', () => {
    const single = find(parse('De cena comí una hamburguesa con tomate, lechuga, huevo, paleta y queso'), /^Hamburguesa/)!;
    const triple = find(parse('De cena comí una hamburguesa triple con tomate, lechuga, huevo, paleta y queso'), /^Hamburguesa/)!;
    const g = (it: typeof single, re: (n: string) => boolean) => it.ingredients!.filter((x) => re(x.foodName)).reduce((a, x) => a + x.totalGramsOrMl, 0);
    const other = (n: string) => !meat(n);
    expect(g(h(), meat)).toBe(2 * g(single, meat));
    expect(g(triple, meat)).toBe(3 * g(single, meat));
    expect(g(h(), other)).toBe(g(single, other));
    expect(g(triple, other)).toBe(g(single, other));
  });
  it('pide guardar la combinada con el nombre dicho', () => {
    expect(h().saveAsComboName).toBe('Hamburguesa Ceci');
  });

  beforeEach(async () => {
    await Promise.all([db.entries.clear(), db.recipes.clear(), db.waterLogs.clear()]);
  });
  it('al guardar: queda la comida en el día y la combinada en Mis Combinadas; Deshacer borra las dos', async () => {
    const undo = await saveDayLog(p, { date: DATE, clinical: false, weightKg: 70 });
    const entries = await db.entries.where('date').equals(DATE).toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0].stage).toBe('cena');
    const combo = (await db.recipes.toArray()).find((r) => r.name === 'Hamburguesa Ceci');
    expect(combo).toBeTruthy();
    expect(combo!.ingredients.length).toBeGreaterThanOrEqual(6);
    await undoDayLog(undo);
    expect(await db.entries.where('date').equals(DATE).count()).toBe(0);
    expect(await db.recipes.count()).toBe(0);
  });
  it('una segunda "Hamburguesa Ceci" no pisa la primera', async () => {
    await saveDayLog(parse(BURGER), { date: DATE, clinical: false, weightKg: 70 });
    await saveDayLog(parse(BURGER), { date: DATE, clinical: false, weightKg: 70 });
    expect((await db.recipes.toArray()).map((r) => r.name).sort()).toEqual(['Hamburguesa Ceci', 'Hamburguesa Ceci (2)']);
  });
  it('el termo de mate se guarda como líquido del día y se deshace', async () => {
    const undo = await saveDayLog(parse(SNACK), { date: DATE, clinical: false, weightKg: 70 });
    expect((await db.waterLogs.where('date').equals(DATE).toArray()).reduce((a, w) => a + w.ml, 0)).toBe(800);
    await undoDayLog(undo);
    expect(await db.waterLogs.count()).toBe(0);
  });
});

describe('Resumen semanal para WhatsApp', () => {
  it('arma un texto con la semana, sin datos vacíos inventados', () => {
    const s = buildWeeklySummary({
      today: DATE,
      nowMin: toMin('20:00'),
      clinical: false,
      entries: [{ date: DATE, time: '13:00', stage: 'almuerzo', foodName: 'Milanesa', grams: 150, calories: 400, protein: 30, carbs: 20, fat: 20 } as never],
      kcalGoal: 2000,
      plan: null,
      planDays: [],
      extras: [],
      water: [{ date: DATE, time: '10:00', ml: 500 } as never],
      meds: [],
      medLogs: [],
      wellbeing: [],
      steps: [],
      sleep: [],
      weights: [],
    });
    const text = weeklySummaryText(s);
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toMatch(/undefined|NaN|null/);
  });
});

describe('Copia automática (gzip en localStorage) y recuperación', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
  };
  it('gzip ida y vuelta conserva el texto exacto (con tildes y emojis)', async () => {
    const json = JSON.stringify({ a: 'Milanesa con puré · ñandú 🍔', n: [1, 2, 3] });
    const enc = await encodeSnapshot(json);
    expect(enc.startsWith('gz:') || enc.startsWith('json:')).toBe(true);
    expect(await decodeSnapshot(enc)).toBe(json);
  });
  it('con la base vacía restaura comidas, líquidos y combinadas; con datos no pisa nada', async () => {
    await Promise.all([db.entries.clear(), db.recipes.clear(), db.waterLogs.clear()]);
    await db.profile.put({ id: 1, appMode: 'estandar', weightKg: 70, heightCm: 165 } as never);
    await saveDayLog(parse(BURGER), { date: DATE, clinical: false, weightKg: 70 });
    await saveDayLog(parse(SNACK), { date: DATE, clinical: false, weightKg: 70 });
    const before = { entries: await db.entries.count(), water: await db.waterLogs.count(), recipes: await db.recipes.count() };
    const store = mem();
    expect(await storeSnapshot(await createBackup(), store)).toBe(true);
    expect(store.getItem(KEY_LATEST)).toBeTruthy();
    // Con datos cargados no se restaura.
    expect(await autoRestoreIfEmpty(store)).toBe(false);
    await Promise.all([db.entries.clear(), db.recipes.clear(), db.waterLogs.clear()]);
    expect(await autoRestoreIfEmpty(store)).toBe(true);
    expect({ entries: await db.entries.count(), water: await db.waterLogs.count(), recipes: await db.recipes.count() }).toEqual(before);
  });
});
