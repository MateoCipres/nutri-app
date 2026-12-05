import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { BACKUP_TABLES } from './backupService';
import { generateDay, isAuthorizedFood, isProhibited, parsePrescription, parseProhibited, substitutionsFromText } from './planGenerator';
import { buildClinicalShare, decodeClinicalShare, encodeClinicalShare, importClinicalShare, parseClinicalShare } from './clinicalShare';
import { applySubstitution, buildShoppingList, canEat, eatenDishLiquidsMl, fluidLevel, shoppingListText, shoppingQuantity, sodiumBanner, substitutesFor } from './clinicalTools';
import { buildClinicalSummary, medicationComplianceByTime } from './medications';
import { ensureWeek, removeTolerance, saveTolerance, savePlan, substituteDayItem, toggleShoppingItem } from '../hooks/useClinical';
import type { Medication, NutritionistPlan, PlanDish, ToleranceLog } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';

const PLAN: NutritionistPlan = {
  name: 'Dieta renal hiposódica',
  diagnosis: 'Insuficiencia renal',
  noAddedSalt: true,
  sodiumMg: 1500,
  maxLiquidsMl: 1000,
  prohibited: ['embutidos', 'fiambres', 'banana', 'caldos en cubo', 'quesos duros'],
  allowed: ['Pechuga de pollo', 'Merluza', 'Arroz blanco', 'Zapallo', 'Zanahoria', 'Manzana', 'Leche descremada', 'Pan sin sal'],
  cookingMethods: ['hervido', 'al horno'],
  authorizedSubstitutions: [
    { from: 'Pechuga de pollo', fromGrams: 100, to: 'Merluza', toGrams: 120 },
    { from: 'Arroz blanco', fromGrams: 100, to: 'Fideos', toGrams: 80 },
    { from: 'Manzana', fromGrams: 150, to: 'Banana', toGrams: 100 }, // prohibida: nunca se ofrece
  ],
  meals: [
    { id: 'm1', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Leche descremada', ml: 200 }, { group: 'pan', label: 'Pan sin sal', grams: 40 }] },
    { id: 'm2', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Pechuga de pollo', grams: 120 }, { group: 'cereal', label: 'Arroz blanco', grams: 100 }, { group: 'verdura', label: 'Zapallo', grams: 150 }] },
    { id: 'm3', label: 'Merienda', components: [{ group: 'fruta', label: 'Manzana', grams: 150 }] },
    { id: 'm4', label: 'Cena', time: '21:00', components: [{ group: 'proteina', label: 'Merluza', grams: 130 }, { group: 'verdura', label: 'Zanahoria', grams: 100 }] },
  ],
  active: true,
  createdAt: 0,
  updatedAt: 0,
};

const MEDS: Medication[] = [{ id: 1, name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: true, active: true, createdAt: 1 }];

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('1. Lista de compras (7 días)', () => {
  it('suma exacta de gramos y ml de los 7 menús, agrupada, y sin ningún alimento ajeno a la indicación', () => {
    const plan = { ...PLAN, id: 1 };
    const days: PlanDish[][] = [];
    for (let k = 0; k < 7; k++) days.push(generateDay(plan, shiftDateKey('2026-12-04', k), days));
    const list = buildShoppingList(days);
    // Cada comida tiene un único alimento posible por componente: las cantidades son fijas y exactas.
    const by = Object.fromEntries(list.map((i) => [i.food, i]));
    expect(by['Leche descremada']).toMatchObject({ ml: 1400, grams: 0, category: 'almacen' });
    expect(by['Pan sin sal']).toMatchObject({ grams: 280, category: 'almacen' });
    expect(by['Pechuga de pollo']).toMatchObject({ grams: 840, category: 'proteinas' });
    expect(by['Merluza']).toMatchObject({ grams: 910, category: 'proteinas' });
    expect(by['Arroz blanco']).toMatchObject({ grams: 700, category: 'almacen' });
    expect(by['Zapallo']).toMatchObject({ grams: 1050, category: 'verduras-frutas' });
    expect(by['Zanahoria']).toMatchObject({ grams: 700, category: 'verduras-frutas' });
    expect(by['Manzana']).toMatchObject({ grams: 1050, category: 'verduras-frutas' });
    expect(list).toHaveLength(8);
    // Orden: proteínas, verduras/frutas, almacén.
    expect(list.map((i) => i.category)).toEqual(['proteinas', 'proteinas', 'verduras-frutas', 'verduras-frutas', 'verduras-frutas', 'almacen', 'almacen', 'almacen']);
    const terms = parseProhibited(PLAN.prohibited);
    for (const i of list) {
      expect(isAuthorizedFood(i.food, PLAN), `${i.food} no está en la indicación`).toBe(true);
      expect(isProhibited(i.food, [], terms)).toBe(false);
    }
    expect(shoppingQuantity(by['Zapallo'])).toBe('1,05 kg');
    expect(shoppingQuantity(by['Leche descremada'])).toBe('1,4 L');
  });

  it('un reemplazo del médico cambia la lista; el texto para WhatsApp recuerda los prohibidos y marca lo comprado', () => {
    const dish: PlanDish = { mealId: 'm2', mealLabel: 'Almuerzo', name: 'Pollo con arroz', tip: '', seed: 0, items: [{ group: 'proteina', label: 'Pechuga de pollo', food: 'Pechuga de pollo', grams: 100 }] } as PlanDish;
    const [opt] = substitutesFor(dish.items[0], PLAN);
    const swapped = applySubstitution(dish, 0, opt, PLAN);
    const list = buildShoppingList([[dish], [swapped]]);
    expect(list.map((i) => [i.food, i.grams])).toEqual([
      ['Merluza', 120],
      ['Pechuga de pollo', 100],
    ]);
    const text = shoppingListText(PLAN, list, '2026-12-04', '2026-12-10', new Set([list[0].key]));
    expect(text).toContain('✅ Merluza: 120 g');
    expect(text).toContain('▫️ Pechuga de pollo: 100 g');
    expect(text).toContain('⛔ No comprar (prohibido por el profesional): embutidos, fiambres, banana, caldos en cubo, quesos duros');
    expect(text).not.toMatch(/AIza/);
  });

  it('las marcas de comprado se guardan en IndexedDB por semana (y se descartan las de semanas viejas)', async () => {
    const id = await savePlan({ ...PLAN });
    const week = await ensureWeek((await db.nutritionistPlans.get(id))!, '2026-12-04');
    expect(week.map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, k) => shiftDateKey('2026-12-04', k)));
    await toggleShoppingItem(id, '2026-11-27', 'merluza');
    await toggleShoppingItem(id, '2026-12-04', 'merluza');
    await toggleShoppingItem(id, '2026-12-04', 'zapallo');
    expect((await db.nutritionistPlans.get(id))!.shoppingChecked).toEqual(['2026-12-04|merluza', '2026-12-04|zapallo']);
    await toggleShoppingItem(id, '2026-12-04', 'merluza');
    expect((await db.nutritionistPlans.get(id))!.shoppingChecked).toEqual(['2026-12-04|zapallo']);
  });
});

describe('2. Reemplazos autorizados por el médico', () => {
  const item = { group: 'proteina' as const, label: 'Pechuga de pollo', food: 'Pechuga de pollo', grams: 120 };
  const dish = { mealId: 'm2', mealLabel: 'Almuerzo', name: 'Pechuga de pollo al horno', tip: '', seed: 0, items: [item] } as unknown as PlanDish;

  it('sólo ofrece los reemplazos escritos (en los dos sentidos, con la proporción del profesional) y nunca uno prohibido', () => {
    expect(substitutesFor(item, PLAN)).toEqual([{ food: 'Merluza', grams: 144, subIndex: 0 }]);
    expect(substitutesFor({ ...item, food: 'Merluza', grams: 120 }, PLAN)).toEqual([{ food: 'Pechuga de pollo', grams: 100, subIndex: 0 }]);
    // Manzana ↔ Banana está escrito, pero la banana es prohibida.
    expect(substitutesFor({ group: 'fruta', label: 'Manzana', food: 'Manzana', grams: 150 }, PLAN)).toEqual([]);
    // Un alimento sin reemplazo cargado no tiene opciones (nada del buscador general).
    expect(substitutesFor({ group: 'verdura', label: 'Zapallo', food: 'Zapallo', grams: 150 }, PLAN)).toEqual([]);
  });

  it('bloquea cualquier reemplazo no autorizado (inventado, prohibido o con otro índice)', () => {
    expect(() => applySubstitution(dish, 0, { food: 'Carne vacuna', grams: 120, subIndex: 0 }, PLAN)).toThrow('no está autorizado');
    expect(() => applySubstitution(dish, 0, { food: 'Pizza', subIndex: 99 }, PLAN)).toThrow('no está autorizado');
    const fruta = { ...dish, items: [{ group: 'fruta' as const, label: 'Manzana', food: 'Manzana', grams: 150 }] } as PlanDish;
    expect(() => applySubstitution(fruta, 0, { food: 'Banana', grams: 100, subIndex: 2 }, PLAN)).toThrow('no está autorizado');
    expect(() => applySubstitution(dish, 0, { food: 'Merluza', grams: 144, subIndex: 0 }, { ...PLAN, authorizedSubstitutions: [] })).toThrow('no está autorizado');
  });

  it('cambia y se puede volver al original', () => {
    const swapped = applySubstitution(dish, 0, { food: 'Merluza', grams: 144, subIndex: 0 }, PLAN);
    expect(swapped.items[0]).toMatchObject({ food: 'Merluza', grams: 144, substitutedFrom: { food: 'Pechuga de pollo', grams: 120 } });
    const [back] = substitutesFor(swapped.items[0], PLAN);
    expect(back).toEqual({ food: 'Pechuga de pollo', grams: 120, subIndex: -1 });
    const restored = applySubstitution(swapped, 0, back, PLAN);
    expect(restored.items[0]).toEqual(item);
  });

  it('en el plato de hoy guardado en IndexedDB también rechaza lo no autorizado', async () => {
    const id = await savePlan({ ...PLAN });
    const plan = (await db.nutritionistPlans.get(id))!;
    const [day] = await ensureWeek(plan, '2026-12-04', 1);
    const idx = day.dishes.find((d) => d.mealId === 'm2')!.items.findIndex((i) => i.food === 'Pechuga de pollo');
    await expect(substituteDayItem(plan, '2026-12-04', 'm2', idx, { food: 'Salame', subIndex: 0 })).rejects.toThrow('no está autorizado');
    await substituteDayItem(plan, '2026-12-04', 'm2', idx, { food: 'Merluza', grams: 144, subIndex: 0 });
    const saved = await db.planDays.where('date').equals('2026-12-04').first();
    expect(saved!.dishes.find((d) => d.mealId === 'm2')!.items[idx]).toMatchObject({ food: 'Merluza', grams: 144 });
  });

  it('el lector de la receta toma los reemplazos escritos y descarta los de alimentos prohibidos', () => {
    const subs = substitutionsFromText('Reemplazos: 100 g de pollo = 120 g de merluza. El arroz puede reemplazarse por fideos.');
    expect(subs).toEqual(expect.arrayContaining([expect.objectContaining({ from: expect.stringMatching(/pollo/i), fromGrams: 100, to: expect.stringMatching(/merluza/i), toGrams: 120 })]));
    expect(subs.some((s) => /arroz/i.test(s.from) && /fideos/i.test(s.to))).toBe(true);
    // Respuesta de Gemini (temperatura 0): los reemplazos llegan tal cual los escribió el profesional.
    const { plan } = parsePrescription({
      nombrePlan: 'Hiposódica',
      alimentosProhibidos: ['embutidos'],
      alimentosPermitidos: ['pollo', 'merluza'],
      reemplazos: [
        { alimento: 'pollo', gramos: 100, reemplazo: 'merluza', gramosReemplazo: 120 },
        { alimento: 'pollo', gramos: 100, reemplazo: 'embutidos', gramosReemplazo: 100 },
      ],
    });
    expect(plan.authorizedSubstitutions?.[0]).toEqual({ from: 'pollo', fromGrams: 100, to: 'merluza', toGrams: 120 });
    // Aunque figure, un reemplazo hacia un prohibido nunca se ofrece.
    expect(substitutesFor({ group: 'proteina', label: 'pollo', food: 'pollo', grams: 100 }, plan).map((o) => o.food)).toEqual(['Merluza']);
    // Sin la lista estructurada, se leen del texto de la indicación.
    const fromNotes = parsePrescription({ nombrePlan: 'X', notas: '100 g de pollo = 120 g de merluza.' }).plan;
    expect(fromNotes.authorizedSubstitutions).toEqual([expect.objectContaining({ fromGrams: 100, toGrams: 120 })]);
  });
});

describe('3. ¿Puede comer esto? (semáforo offline)', () => {
  it('🟢 permitido: muestra gramos y la cocción autorizada', () => {
    const r = canEat('zapallo', PLAN)!;
    expect(r.status).toBe('permitido');
    expect(r.title).toBe('Permitido en la receta');
    expect(r.details.join(' ')).toContain('Almuerzo: 150 g');
    expect(r.details.join(' ')).toMatch(/Cocción permitida: .*herv.*horno/i);
    expect(r.details.join(' ')).toMatch(/sin sal agregada/i);
    expect(canEat('galletitas sin sal', { ...PLAN, allowed: [...PLAN.allowed!, 'Galletitas sin sal'] })!.status).toBe('permitido');
  });

  it('🔴 prohibido: explícito y alto en sodio con dieta hiposódica (con el motivo)', () => {
    const banana = canEat('banana', PLAN)!;
    expect(banana.status).toBe('prohibido');
    expect(banana.title).toBe('Prohibido por indicación médica');
    expect(banana.details[0]).toContain('"banana"');
    const cubo = canEat('caldo en cubos', PLAN)!;
    expect(cubo.status).toBe('prohibido');
    const queso = canEat('queso cremoso', PLAN)!;
    expect(queso.status).toBe('prohibido');
    expect(queso.details[0]).toMatch(/Alto en sodio.*hiposódica/);
  });

  it('🟡 no figura: aviso de no agregarlo sin consultar', () => {
    const r = canEat('palta', PLAN)!;
    expect(r.status).toBe('no-figura');
    expect(r.details[0]).toBe('Este alimento no está mencionado en la indicación del profesional. No lo agregues sin consultar al médico.');
    // Sin restricción de sal, el queso no se prohíbe por sodio: queda como "no figura" (la heurística sólo restringe).
    expect(canEat('queso cremoso', { ...PLAN, noAddedSalt: false, sodiumMg: undefined, prohibited: [] })!.status).toBe('no-figura');
    expect(canEat('galletitas sin sal', PLAN)!.status).toBe('no-figura');
    expect(canEat(' ', PLAN)).toBeNull();
  });
});

describe('4. Líquidos y sodio', () => {
  it('niveles del medidor y líquidos de comidas comidas', () => {
    expect(fluidLevel(500, 1000)).toBe('ok');
    expect(fluidLevel(800, 1000)).toBe('cerca');
    expect(fluidLevel(1000, 1000)).toBe('tope');
    expect(fluidLevel(1300, 1000)).toBe('tope');
    const dishes = [
      { eatenAt: '08:10', items: [{ ml: 200 }, { grams: 40 }] },
      { eatenAt: undefined, items: [{ ml: 250 }] },
    ] as unknown as PlanDish[];
    expect(eatenDishLiquidsMl(dishes)).toBe(200);
  });

  it('indicador fijo de sodio', () => {
    expect(sodiumBanner(PLAN)).toMatch(/^🧂 Sin sal agregada/);
    expect(sodiumBanner(PLAN)).toMatch(/1500 mg/);
    expect(sodiumBanner({ ...PLAN, noAddedSalt: false, sodiumMg: undefined })).toBeNull();
  });
});

describe('5. Tolerancia y resumen para el médico', () => {
  it('una marca por comida y día, editable y borrable', async () => {
    await saveTolerance({ date: '2026-12-03', mealId: 'm2', mealLabel: 'Almuerzo', dishName: 'Pollo con arroz', symptom: 'acidez', note: ' ardor ' });
    await saveTolerance({ date: '2026-12-03', mealId: 'm2', mealLabel: 'Almuerzo', dishName: 'Pollo con arroz', symptom: 'nauseas' });
    const rows = await db.toleranceLogs.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symptom: 'nauseas', note: undefined });
    await removeTolerance('2026-12-03', 'm2');
    expect(await db.toleranceLogs.count()).toBe(0);
  });

  it('resumen de 7/14/30 días con adherencia, medicación por horario y tolerancia', () => {
    const today = '2026-12-04';
    const planDays = [
      { planId: 1, date: '2026-12-03', dishes: [{ mealId: 'm1', eatenAt: '08:00' }, { mealId: 'm2' }] },
      { planId: 1, date: '2026-11-10', dishes: [{ mealId: 'm1', eatenAt: '08:00' }] },
    ] as never;
    const medLogs = [{ medicationId: 1, date: '2026-12-03', time: '08:00', status: 'tomado' as const, updatedAt: 0 }];
    const tolerance: ToleranceLog[] = [{ date: '2026-12-03', mealId: 'm2', mealLabel: 'Almuerzo', dishName: 'Pollo con arroz', symptom: 'acidez', note: 'ardor', createdAt: 1 }];
    const base = { today, nowMin: 23 * 60, plan: PLAN, planDays, meds: MEDS, medLogs, weights: [], wellbeing: [], tolerance };
    const s7 = buildClinicalSummary({ ...base, days: 7 });
    expect(s7).toContain('últimos 7 días');
    expect(s7).toContain('Cumplimiento de la dieta: 50% (1 de 2 comidas)');
    expect(s7).toContain('Medicación por horario:');
    expect(s7).toMatch(/Enalapril 08:00: 1 de \d+/);
    expect(s7).toMatch(/Tolerancia \(comidas que cayeron mal\): 1/);
    expect(s7).toMatch(/03\/12 Almuerzo — Pollo con arroz: Acidez \(ardor\)/i);
    expect(buildClinicalSummary({ ...base, days: 30 })).toContain('Cumplimiento de la dieta: 67% (2 de 3 comidas)');
    expect(buildClinicalSummary({ ...base, days: 14 })).toContain('últimos 14 días');
    const byTime = medicationComplianceByTime(MEDS, medLogs, '2026-12-03', '2026-12-03', today, 23 * 60);
    expect(byTime).toEqual([
      { name: 'Enalapril', time: '08:00', taken: 1, scheduled: 1, pct: 100 },
      { name: 'Enalapril', time: '20:00', taken: 0, scheduled: 1, pct: 0 },
    ]);
    expect(s7).not.toMatch(/AIza/);
  });
});

describe('Compartir con un familiar: viajan todos los campos nuevos, nunca la API Key', () => {
  const tolerance: ToleranceLog[] = [{ date: '2026-12-03', mealId: 'm2', mealLabel: 'Almuerzo', dishName: 'Pollo con arroz', symptom: 'acidez', note: 'ardor', createdAt: 5 }];
  const full = { ...PLAN, id: 9, shoppingChecked: ['2026-12-04|merluza'], geminiApiKey: 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00' } as NutritionistPlan;

  it('link (?importClinicalPlan=) y .json conservan reemplazos, tope de líquidos, sodio, lista de compras y tolerancia', async () => {
    const pkg = buildClinicalShare(full, MEDS, tolerance);
    const json = JSON.stringify(pkg);
    expect(json).not.toMatch(/AIza|apiKey|geminiApiKey/i);
    for (const back of [await decodeClinicalShare(await encodeClinicalShare(pkg)), parseClinicalShare(JSON.parse(json))]) {
      expect(back.plan.authorizedSubstitutions).toEqual(PLAN.authorizedSubstitutions);
      expect(back.plan.maxLiquidsMl).toBe(1000);
      expect(back.plan.noAddedSalt).toBe(true);
      expect(back.plan.sodiumMg).toBe(1500);
      expect(back.plan.shoppingChecked).toEqual(['2026-12-04|merluza']);
      expect(back.plan.allowed).toEqual(PLAN.allowed);
      expect(back.plan.cookingMethods).toEqual(PLAN.cookingMethods);
      expect(back.tolerance).toEqual([{ date: '2026-12-03', mealId: 'm2', mealLabel: 'Almuerzo', dishName: 'Pollo con arroz', symptom: 'acidez', note: 'ardor', createdAt: 5 }]);
      expect(JSON.stringify(back)).not.toMatch(/AIza/);
    }
  });

  it('al importar se guardan en IndexedDB sin borrar ni duplicar lo que ya había', async () => {
    await db.toleranceLogs.add({ ...tolerance[0] });
    await db.toleranceLogs.add({ date: '2026-12-01', mealId: 'm4', mealLabel: 'Cena', dishName: 'Merluza', symptom: 'nauseas', createdAt: 2 });
    await db.waterLogs.add({ date: '2026-12-01', time: '10:00', ml: 200, kind: 'mate' });
    const res = await importClinicalShare(buildClinicalShare(full, MEDS, tolerance));
    expect(res.toleranceAdded).toBe(0);
    expect(await db.toleranceLogs.count()).toBe(2);
    expect(await db.waterLogs.count()).toBe(1);
    const saved = (await db.nutritionistPlans.get(res.planId))!;
    expect(saved.authorizedSubstitutions).toEqual(PLAN.authorizedSubstitutions);
    expect(saved.shoppingChecked).toEqual(['2026-12-04|merluza']);
    expect(saved.maxLiquidsMl).toBe(1000);
    expect(JSON.stringify(saved)).not.toMatch(/AIza/);
  });
});

describe('IndexedDB v15', () => {
  it('suma sólo tablas nuevas (tolerancia v12, favoritos v13, carga libre v14, caché mundial v15): los datos de v11 quedan intactos', async () => {
    db.close();
    await Dexie.delete('nutri-app');
    // Base vieja con el esquema exacto hasta v11 (la misma clase sin la v12).
    const old = new Dexie('nutri-app');
    old.version(11).stores({ waterLogs: '++id, date, time, ml', weightLogs: '++id, date', nutritionistPlans: '++id, createdAt' });
    await old.open();
    await old.table('waterLogs').add({ date: '2026-12-01', time: '09:00', ml: 250 });
    await old.table('weightLogs').add({ date: '2026-12-01', weightKg: 80 });
    old.close();
    await db.open();
    expect(db.verno).toBe(15);
    expect(await db.waterLogs.toArray()).toEqual([{ id: 1, date: '2026-12-01', time: '09:00', ml: 250 }]);
    expect(await db.weightLogs.count()).toBe(1);
    expect(await db.toleranceLogs.count()).toBe(0);
    expect(await db.planFavorites.count()).toBe(0);
    expect(await db.clinicalExtras.count()).toBe(0);
    expect(await db.onlineFoodCache.count()).toBe(0);
    expect(BACKUP_TABLES).toContain('clinicalExtras');
    expect(BACKUP_TABLES).toContain('toleranceLogs');
    expect(BACKUP_TABLES).toContain('onlineFoodCache');
    expect(BACKUP_TABLES).toContain('planFavorites');
  });
});
