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

// ---------------------------------------------------------------------------------------------------------------
// Lo propio de la persona (alimentos escaneados y combinadas) y el batido dictado de verdad (Normal, sin conexión)
// ---------------------------------------------------------------------------------------------------------------
import { matchOwnByTokens, ownFoods } from '../utils/mealResolver';
import { fixDictationPhonetics } from '../utils/fullDayParser';
import { groundSemanticParse } from '../utils/llmGrounding';
import { parseBody, userPrompt, systemPrompt, type SemanticParse } from '../../api/parse-log';
import { userFoodsContext, savedCombosContext } from '../services/parseLogClient';
import type { FoodItem, SavedRecipe } from '../types/nutrition';

const YOGUR: FoodItem = {
  id: 501, name: 'Yogur de frutilla con proteína', brand: 'Ilolay', unitType: 'g', baseAmount: 100, calories: 70, protein: 8, carbs: 7.5, fat: 0.8,
  portions: [{ id: 'pote', label: '1 pote', gramsOrMl: 190 }], source: 'ocr', createdAt: 2,
};
const BATIDO: SavedRecipe = {
  id: 7, name: 'Mi batido de proteína', createdAt: 1, totalCalories: 320, totalProtein: 30, totalCarbs: 35, totalFat: 6, totalGramsOrMl: 400,
  ingredients: [{ foodId: 1, foodName: 'Leche descremada', portionLabel: '300 ml', totalGramsOrMl: 300, calories: 102, protein: 9.9, carbs: 14.4, fat: 0.3 }],
};
const whey = (name: string) => /whey|prote[ií]na en polvo|batido de prote/i.test(name);

describe('Alimentos propios escaneados: se reconocen enteros, sin partirlos', () => {
  it('"yogur de frutilla con proteína" es SU yogur: un solo ítem, sin "proteína" aparte', () => {
    const p = parse('De merienda comí un yogur de frutilla con proteína', { foods: [YOGUR] });
    const k = known(p);
    expect(k).toHaveLength(1);
    expect(k[0].name).toBe('Yogur de frutilla con proteína');
    expect(k[0].food?.id).toBe(501);
    expect(k.filter((i) => whey(i.name))).toEqual([]);
    expect(stageOf(p, /Yogur/)).toBe('Merienda');
  });
  it('por palabras, en otro orden y con "que guardé ayer": también es el suyo', () => {
    for (const t of ['comí el yogur frutilla proteína que guardé ayer', 'comí un yogur con proteína de frutilla', 'merendé el yogur de frutilla con proteína que escaneé']) {
      const k = known(parse(t, { foods: [YOGUR] }));
      expect(k.map((i) => i.name), t).toEqual(['Yogur de frutilla con proteína']);
    }
  });
  it('el parecido por palabras es SÓLO para lo propio: el catálogo genérico sigue estricto', () => {
    const copia: FoodItem = { ...YOGUR, id: 502, source: 'catalogo' };
    expect(ownFoods([copia])).toEqual([]);
    expect(matchOwnByTokens('yogur frutilla proteina', ownFoods([copia]))).toBeNull();
    // Una palabra suelta no alcanza para elegir un producto de varias ("yogur" no es "Yogur de frutilla con proteína").
    expect(matchOwnByTokens('yogur', [YOGUR])).toBeNull();
    // Una palabra que el producto no tiene lo descarta.
    expect(matchOwnByTokens('yogur de durazno con proteina', [YOGUR])).toBeNull();
  });
  it('Mis Combinadas por palabras: "el batido de proteína que guardé" es "Mi batido de proteína"', () => {
    const p = parse('de merienda me tomé el batido de proteína que guardé', { recipes: [BATIDO] });
    expect(known(p).map((i) => i.name)).toEqual(['Mi batido de proteína']);
  });
});

const BATIDO_REAL =
  'De merienda me hice un batido con 250 ml de Hilex más proteína. Eh a eso le sumé aproximadamente 300 ml de agua, un scoop de un cuarto de estum y dos scoop de avena, una cucharada de pasta de maní, también le agregué un scoop de avena en polvo, una cucharada de miel y me hice un huevo';

describe('Batido dictado de verdad (4 errores de voz corregidos)', () => {
  const p = parse(BATIDO_REAL);
  const k = known(p);
  it('1) "Hilex más proteína" = Leche Ilolay +Proteína, 250 ml, UNA sola vez (ni "Hilex" desconocido ni whey aparte)', () => {
    const leche = k.filter((i) => /Ilolay/.test(i.name));
    expect(leche).toHaveLength(1);
    expect(leche[0].grams).toBe(250);
    expect(unknownItems(p)).toEqual([]);
    expect(p.liquids.some((l) => /hilex|ilolay/i.test(l.label))).toBe(false);
    expect(k.filter((i) => whey(i.name))).toEqual([]);
  });
  it('2) "un scoop de un cuarto de estum" = Nestum común, 0,25 scoop (~7–8 g), sin sabor inventado', () => {
    const n = k.filter((i) => /Nestum/.test(i.name));
    expect(n).toHaveLength(1);
    expect(n[0].name).not.toMatch(/banana|miel|fruta/i);
    expect(n[0].grams).toBeGreaterThanOrEqual(7);
    expect(n[0].grams).toBeLessThanOrEqual(8);
    expect(n[0].portionLabel).toMatch(/0,25/);
  });
  it('3) "avena en polvo" es harina de avena, nunca leche en polvo', () => {
    expect(noneOf(p, /leche en polvo/i)).toEqual([]);
    expect(find(p, /Harina de avena/)!.grams).toBe(30);
    expect(find(p, /Avena arrollada/)!.grams).toBe(60); // "dos scoop de avena"
  });
  it('4) "y me hice un huevo" al final no se pierde: 1 huevo (~75–90 kcal) en Merienda', () => {
    const h = find(p, /^Huevo/)!;
    expect(h).toBeTruthy();
    expect(h.grams).toBe(55);
    expect(h.calories).toBeGreaterThanOrEqual(70);
    expect(h.calories).toBeLessThanOrEqual(90);
    expect(stageOf(p, /^Huevo/)).toBe('Merienda');
  });
  it('todo va a Merienda, el agua cuenta como líquido y nada se duplica', () => {
    expect(p.meals.map((m) => m.stageLabel)).toEqual(['Merienda']);
    expect(ml(p, /Agua/)).toBe(300);
    expect(find(p, /Pasta de man/)!.grams).toBe(15);
    expect(find(p, /Miel/)).toBeTruthy();
    const ns = k.map((i) => i.name);
    expect(new Set(ns).size).toBe(ns.length);
    expect(noneOf(p, /^Batido/i)).toEqual([]); // "un batido con…" sólo anuncia los ingredientes
  });
  it('el arreglo fonético no toca frases comunes', () => {
    expect(fixDictationPhonetics('250 ml de leche mas un scoop de proteina')).toBe('250 ml de leche mas un scoop de proteina');
    expect(fixDictationPhonetics('un cuarto de pollo')).toBe('un cuarto de pollo');
    expect(fixDictationPhonetics('medio scoop de whey')).toBe('0.5 scoop de whey');
    expect(fixDictationPhonetics('y lo lay mas proteina')).toBe('ilolay proteina');
    expect(fixDictationPhonetics('leche hilex mas proteina')).toBe('leche ilolay proteina');
  });
});

describe('IA (Gemini): recibe lo propio y lo prioriza', () => {
  it('el pedido lleva sus alimentos (escaneados primero, recientes de 14 días) y sus combinadas con macros', () => {
    const generico: FoodItem = { id: 9, name: 'Banana', unitType: 'g', baseAmount: 100, calories: 89, protein: 1.1, carbs: 23, fat: 0.3, portions: [], source: 'catalogo', createdAt: 9 };
    const viejo: FoodItem = { ...generico, id: 10, name: 'Mandarina' };
    const uf = userFoodsContext([generico, viejo, YOGUR], ['Banana']);
    expect(uf.map((f) => [f.name, f.origin])).toEqual([['Yogur de frutilla con proteína', 'escaneado'], ['Banana', 'reciente']]);
    expect(uf[0]).toMatchObject({ kcal: 70, protein: 8, per: '100 g', serving: '1 pote 190 g', brand: 'Ilolay' });
    expect(savedCombosContext([BATIDO])).toEqual([{ name: 'Mi batido de proteína', kcal: 320, protein: 30, carbs: 35, fat: 6, grams: 400 }]);
  });
  it('el servidor valida lo propio y el prompt le pide coincidir con eso primero, sin partir productos con proteína', () => {
    const b = parseBody({ text: 'comí el yogur frutilla proteína', mode: 'standard', savedMeals: [], medications: [], userFoods: [...userFoodsContext([YOGUR]), { name: 'x'.repeat(300), kcal: -5 }, 'basura'], savedCombos: savedCombosContext([BATIDO]) })!;
    expect(b.userFoods).toHaveLength(1);
    expect(b.savedMeals).toContain('Mi batido de proteína');
    const up = userPrompt(b);
    expect(up).toContain('Yogur de frutilla con proteína (Ilolay) · escaneado · 70 kcal');
    expect(up).toContain('Mi batido de proteína · 320 kcal');
    const sp = systemPrompt('standard');
    expect(sp).toMatch(/LO PROPIO DE LA PERSONA PRIMERO/);
    expect(sp).toMatch(/NUNCA lo partas/);
    expect(sp).toMatch(/Ilolay \+Proteína/);
    expect(sp).toMatch(/Nestum/);
    expect(sp).toMatch(/NUNCA es "leche en polvo"/);
    expect(sp).toMatch(/me hice un huevo/);
    expect(sp).toMatch(/0,25 scoop/);
  });
  it('lo que devuelve la IA con el nombre exacto se aterriza en SU alimento (un ítem), y la Ilolay en la leche con proteína', () => {
    const sp: SemanticParse = {
      engine: 'gemini',
      meals: [
        { slot: 'merienda', displayName: 'Yogur de frutilla con proteína', baseFoodQuery: 'Yogur de frutilla con proteína', baseCategory: 'lacteos', quantity: 1, unit: 'unidad', explicitGrams: 190, components: [] },
        { slot: 'merienda', displayName: 'Batido', baseFoodQuery: 'Leche Ilolay +Proteína', baseCategory: 'lacteos', quantity: 250, unit: 'ml', explicitGrams: 250, components: [{ query: 'Nestum', grams: 7.5, category: 'cereales' }, { query: 'Harina de avena', grams: 30, category: 'cereales' }] },
        { slot: 'merienda', displayName: 'Huevo', baseFoodQuery: 'huevo', baseCategory: 'huevos', quantity: 1, unit: 'unidad', explicitGrams: null, components: [] },
      ],
      liquids: [{ name: 'agua', ml: 300, slot: 'merienda' }],
      medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null },
    };
    const g = groundSemanticParse(sp, { foods: [YOGUR], recipes: [] });
    const its = g.meals.flatMap((m) => m.items);
    expect(its.map((i) => i.name)).toEqual(['Yogur de frutilla con proteína', 'Batido', 'Huevo duro']);
    expect(its[0].food?.id).toBe(501);
    expect(its[1].ingredients!.map((x) => x.foodName)).toEqual(['Leche con más proteína (tipo Ilolay +Proteína)', 'Cereal infantil Nestum (sin sabor)', 'Harina de avena']);
    expect(its.some((i) => i.source === 'sin-coincidencia')).toBe(false);
    expect(g.liquids).toEqual([expect.objectContaining({ label: 'Agua', ml: 300 })]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// "Revisá antes de guardar": cambiar un alimento sin borrar la comida, y el "1 g" de los alimentos escaneados
// ---------------------------------------------------------------------------------------------------------------
import { adaptGrams, reviewKcal, swapCandidates, swapInParse, swapItemFood } from '../utils/reviewSwap';

const PAN_CASERO: FoodItem = { id: 601, name: 'Pan casero', unitType: 'g', baseAmount: 100, calories: 290, protein: 9, carbs: 56, fat: 3, portions: [{ id: 'r', label: '1 rodaja', gramsOrMl: 40 }], source: 'manual', createdAt: 3 };
const TOSTADO: SemanticParse = {
  engine: 'gemini',
  meals: [
    { slot: 'merienda', displayName: 'Tostado de jamón y queso', baseFoodQuery: 'pan lactal', baseCategory: 'panaderia', quantity: 1, unit: 'g', explicitGrams: 50, components: [{ query: 'jamón cocido', grams: 40, category: 'carnes' }, { query: 'queso de máquina', grams: 40, category: 'lacteos' }] },
    { slot: 'merienda', displayName: 'Banana', baseFoodQuery: 'banana', baseCategory: 'frutas', quantity: 1, unit: 'unidad', explicitGrams: null, components: [] },
  ],
  liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null },
};

describe('Revisá antes de guardar: cambiar un alimento', () => {
  const before = groundSemanticParse({ ...TOSTADO, meals: [{ ...TOSTADO.meals[0], quantity: 50, explicitGrams: 50 }, TOSTADO.meals[1]] }, { foods: [PAN_CASERO], recipes: [] });
  const dish = before.meals[0].items[0];
  it('el tostado llega con su pan lactal de 50 g y sus ingredientes', () => {
    expect(dish.ingredients!.map((x) => [x.foodName, x.totalGramsOrMl])).toEqual([['Pan lactal blanco', 50], ['Jamón cocido', 40], ['Queso de máquina / tybo', 40]]);
  });
  it('Pan lactal → Pan casero dentro del plato: mismos 50 g, se recalculan el ingrediente, el plato y el total de comidas', () => {
    const after = swapInParse(before, 0, 0, 0, PAN_CASERO);
    const d = after.meals[0].items[0];
    expect(d.name).toBe('Tostado de jamón y queso');
    expect(d.ingredients![0]).toMatchObject({ foodName: 'Pan casero', totalGramsOrMl: 50, calories: 145, protein: 4.5, carbs: 28, fat: 1.5 });
    expect(d.parts![0].food.id).toBe(601);
    // Lo demás del plato no se toca.
    expect(d.ingredients!.slice(1)).toEqual(dish.ingredients!.slice(1));
    // Totales del plato = suma de sus ingredientes (peso, kcal y macros).
    const sum = (k: 'calories' | 'protein' | 'carbs' | 'fat' | 'totalGramsOrMl') => d.ingredients!.reduce((a, x) => a + x[k], 0);
    expect(d.grams).toBe(130);
    expect(d.calories).toBe(sum('calories'));
    expect(d.protein).toBeCloseTo(sum('protein'), 1);
    expect(d.carbs).toBeCloseTo(sum('carbs'), 1);
    expect(d.fat).toBeCloseTo(sum('fat'), 1);
    // Pan lactal blanco 50 g = 129 kcal → Pan casero 50 g = 145 kcal: el total de arriba sube 16.
    expect(reviewKcal(after) - reviewKcal(before)).toBe(145 - dish.ingredients![0].calories);
    expect(dish.ingredients![0].calories).toBe(129);
    // La revisión original no cambia (se puede cancelar).
    expect(before.meals[0].items[0].ingredients![0].foodName).toBe('Pan lactal blanco');
  });
  it('un alimento suelto conserva sus gramos (g ↔ ml, 1 a 1) y se recalculan sus kcal', () => {
    const banana = before.meals[0].items[1];
    const sw = swapItemFood({ ...banana, portionLabel: '120 g' }, YOGUR);
    expect(sw).toMatchObject({ name: 'Yogur de frutilla con proteína', grams: 120, calories: 84, protein: 9.6, source: 'base' });
    const leche = swapItemFood({ ...banana, grams: 250, portionLabel: '250 ml' }, { ...YOGUR, unitType: 'ml' });
    expect(leche.grams).toBe(250);
  });
  it('si la cantidad era por unidades, cuenta las mismas unidades del alimento nuevo', () => {
    expect(adaptGrams({ grams: 50, portionLabel: '2 rodajas' }, PAN_CASERO)).toEqual({ grams: 80, label: '2 rodajas' });
    expect(adaptGrams({ grams: 50, portionLabel: '50 g' }, PAN_CASERO)).toEqual({ grams: 50, label: '50 g' });
  });
  it('el buscador muestra lo propio primero y después el catálogo', () => {
    const c = swapCandidates('pan casero', [PAN_CASERO]);
    expect(c[0].name).toBe('Pan casero');
    expect(c.slice(1).some((f) => f.name === 'Pan de campo')).toBe(true);
    expect(swapCandidates('p', [PAN_CASERO])).toEqual([]);
  });
});

describe('Alimento escaneado en g dicho en ml: nunca 1 g', () => {
  const IL: FoodItem = { id: 77, name: 'Ilolay +Proteína', unitType: 'g', baseAmount: 100, calories: 50, protein: 5, carbs: 5, fat: 1, portions: [{ id: 'p', label: '1 porción', gramsOrMl: 200 }], source: 'ocr', createdAt: 1 };
  it('"250 ml del yogur que te cargué ayer del Ilolay más proteína" → su Ilolay, 250 g', () => {
    const k = known(parse('De merienda tomé 250 ml del yogur que te cargué ayer del Ilolay más proteína', { foods: [IL] }));
    expect(k.map((i) => [i.name, i.grams, i.calories])).toEqual([['Ilolay +Proteína', 250, 125]]);
  });
  it('lo mismo en cc, y sin porciones cargadas', () => {
    const k = known(parse('tomé 250 cc de ilolay más proteína', { foods: [{ ...IL, portions: [] }] }));
    expect(k.map((i) => [i.name, i.grams])).toEqual([['Ilolay +Proteína', 250]]);
  });
  const ia = (q: number, unit: string, explicitGrams: number | null, foods = [IL]) =>
    groundSemanticParse({ ...TOSTADO, meals: [{ slot: 'merienda', displayName: 'Ilolay +Proteína', baseFoodQuery: 'Ilolay +Proteína', baseCategory: 'lacteos', quantity: q, unit, explicitGrams, components: [] }] }, { foods, recipes: [] }).meals[0].items[0];
  it('IA: "1 ml" con explicitGrams 250 son 250 (no 1); 250 ml son 250; 1 unidad = 1 porción de 200', () => {
    expect(ia(1, 'ml', 250).grams).toBe(250);
    expect(ia(250, 'cc', null).grams).toBe(250);
    expect(ia(250, 'ml', null).grams).toBe(250);
    expect(ia(1, 'unidad', null).grams).toBe(200);
    expect(ia(1, 'unidad', 1).grams).toBe(200); // explicitGrams 1 con una porción conocida de 200: no colapsa
  });
});

// ---------------------------------------------------------------------------------------------------------------
// "⚠️ No reconocido" con salida: ➕ Crear alimento rápido y ✨ Estimar con IA (modo Normal)
// ---------------------------------------------------------------------------------------------------------------
import { quickFoodError, replaceItem, resolveUnknown, estimateToInput, quickFoodItem } from '../utils/quickFood';
import { aiEstimateAllowed, requestFoodEstimate } from '../services/parseLogClient';
import { handleParseLog, sanitizeEstimate, ESTIMATE_SYSTEM } from '../../api/parse-log';
import { vi } from 'vitest';
import { macrosFor } from '../utils/naturalLanguageParser';

const TORTA = 'De merienda comí una porción de torta bombón y un café con leche';
const unresolvedOf = (p: ReturnType<typeof parse>) => p.meals.reduce((a, m) => a + m.items.filter((i) => !i.food && !i.ingredients).length, 0);
const where = (p: ReturnType<typeof parse>) => {
  const mi = p.meals.findIndex((m) => m.items.some((i) => !i.food && !i.ingredients));
  return { mi, ii: p.meals[mi].items.findIndex((i) => !i.food && !i.ingredients) };
};

describe('➕ Crear alimento rápido resuelve el "⚠️ No reconocido"', () => {
  beforeEach(async () => {
    await Promise.all([db.entries.clear(), db.foods.clear()]);
  });
  const p = parse(TORTA);
  it('la torta bombón no está en ninguna base: queda ⚠️, y el café con leche sí se reconoce', () => {
    expect(unknownItems(p).map((i) => i.raw)).toEqual([expect.stringMatching(/torta bombon/i)]);
    expect(find(p, /Café con leche/)).toBeTruthy();
  });
  it('el formulario exige nombre, gramos > 0 y kcal; los macros son opcionales pero realistas', () => {
    const ok = { name: 'Torta bombón', amount: 120, unitType: 'g' as const, kcal: 460 };
    expect(quickFoodError(ok)).toBeNull();
    expect(quickFoodError({ ...ok, name: '  ' })).toMatch(/nombre/);
    expect(quickFoodError({ ...ok, amount: 0 })).toMatch(/más que 0/);
    expect(quickFoodError({ ...ok, kcal: NaN })).toMatch(/obligatorias/);
    expect(quickFoodError({ ...ok, kcal: 99999 })).toMatch(/calorías/i);
    expect(quickFoodError({ ...ok, protein: 6, carbs: 60, fat: 80 })).toMatch(/pesan más que la porción/);
    expect(quickFoodError({ ...ok, protein: 6, carbs: 52, fat: 25 })).toBeNull();
  });
  it('crearlo lo convierte en un ítem válido (120 g, 460 kcal) sin perder el resto, se guarda y queda en mis alimentos', async () => {
    const { mi, ii } = where(p);
    const it = resolveUnknown(p.meals[mi].items[ii].raw, { name: 'Torta bombón', amount: 120, unitType: 'g', kcal: 460, protein: 6, carbs: 52, fat: 25 }, 'manual', true);
    const fixed = replaceItem(p, mi, ii, it);
    expect(unresolvedOf(fixed)).toBe(0);
    expect(known(fixed).map((i) => i.name)).toEqual(expect.arrayContaining(['Torta bombón', expect.stringMatching(/Café con leche/)]));
    expect(it).toMatchObject({ grams: 120, calories: 460, protein: 6, carbs: 52, fat: 25, created: 'manual', keepInFoods: true });
    await saveDayLog(fixed, { date: DATE, clinical: false, weightKg: 70 });
    const entries = await db.entries.where('date').equals(DATE).toArray();
    expect(entries.map((e) => e.foodName)).toEqual(expect.arrayContaining(['Torta bombón', expect.stringMatching(/Café con leche/)]));
    expect(entries.find((e) => e.foodName === 'Torta bombón')).toMatchObject({ calories: 460, totalGramsOrMl: 120 });
    const torta = (await db.foods.toArray()).find((f) => f.name === 'Torta bombón')!;
    expect(torta).toMatchObject({ baseAmount: 120, calories: 460, source: 'manual' });
    // La próxima vez se reconoce sola, con su porción.
    const again = known(parse('ayer a la tarde comí torta bombón', { foods: await db.foods.toArray() }));
    expect(again.map((i) => [i.name, i.grams, i.calories])).toEqual([['Torta bombón', 120, 460]]);
  });
  it('con "Guardar en mis alimentos" destildado se anota en el día pero no se agrega a la base', async () => {
    const { mi, ii } = where(p);
    const fixed = replaceItem(p, mi, ii, resolveUnknown('torta bombon', { name: 'Torta bombón', amount: 120, unitType: 'g', kcal: 460 }, 'manual', false));
    await saveDayLog(fixed, { date: DATE, clinical: false, weightKg: 70 });
    expect((await db.entries.where('date').equals(DATE).toArray()).find((e) => e.foodName === 'Torta bombón')).toMatchObject({ calories: 460, foodId: 0 });
    expect((await db.foods.toArray()).some((f) => f.name === 'Torta bombón')).toBe(false);
  });
  it('cambiar los gramos de lo creado recalcula las kcal en proporción', () => {
    const food = quickFoodItem({ name: 'Torta bombón', amount: 120, unitType: 'g', kcal: 460 }, 'manual');
    expect(food.portions[0]).toMatchObject({ gramsOrMl: 120 });
    expect(macrosFor(food, 60).calories).toBe(230);
    expect(macrosFor(food, 240).calories).toBe(920);
  });
});

describe('✨ Estimar con IA (sólo modo Normal)', () => {
  const EST = { name: 'Torta bombón', grams: 120, unitType: 'g', portionLabel: '1 porción', kcal: 460, protein: 6, carbs: 52, fat: 25 };
  const gemini = (out: unknown) => vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }), { status: 200 })) as unknown as typeof fetch;
  it('el servidor estima con su propio prompt y esquema, y valida que los números cierren', async () => {
    const f = gemini(EST);
    const r = await handleParseLog({ estimate: 'una porción de torta bombón', mode: 'standard' }, '9.9.9.1', { GEMINI_API_KEY: 'k' }, f);
    expect(r.body).toEqual({ estimate: { ...EST }, engine: 'gemini' });
    const sent = JSON.parse((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body as string);
    expect(sent.systemInstruction.parts[0].text).toBe(ESTIMATE_SYSTEM);
    expect(sent.generationConfig.responseSchema.required).toContain('kcal');
    // Números que no cierran (kcal que no salen de los macros, macros más pesados que la porción): se rechazan.
    expect(sanitizeEstimate({ ...EST, kcal: 1500 })).toBeNull();
    expect(sanitizeEstimate({ ...EST, carbs: 500 })).toBeNull();
    expect(sanitizeEstimate({ ...EST, grams: 0 })).toBeNull();
    // …pero el servidor no se rinde: kcal que no cierran se recalculan con 4/4/9 desde los macros.
    const bad = await handleParseLog({ estimate: 'torta', mode: 'standard' }, '9.9.9.2', { GEMINI_API_KEY: 'k' }, gemini({ ...EST, kcal: 5000 }));
    expect(bad.body).toEqual({ estimate: { ...EST, kcal: 457 }, engine: 'gemini' });
  });
  it('el cliente lo trae y queda como ítem "Estimado IA" con gramos y macros editables, listo para guardar', async () => {
    expect(aiEstimateAllowed('standard', true)).toBe(true);
    expect(aiEstimateAllowed('standard', false)).toBe(false);
    const f = vi.fn(async () => new Response(JSON.stringify({ estimate: EST, engine: 'gemini' }), { status: 200 })) as unknown as typeof fetch;
    const r = await requestFoodEstimate('torta bombón', 'standard', f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const it = resolveUnknown('torta bombon', estimateToInput(r.estimate), 'ia', true);
    expect(it).toMatchObject({ name: 'Torta bombón', grams: 120, calories: 460, note: 'Estimado IA', created: 'ia', keepInFoods: true });
    expect(it.food?.brand).toBe('Estimado IA');
    const p = parse(TORTA);
    const { mi, ii } = where(p);
    expect(unresolvedOf(replaceItem(p, mi, ii, it))).toBe(0);
  });
  it('si la IA no responde, avisa (y la vista abre el formulario a mano)', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ fallback: true, fallbackReason: 'gemini_http_429' }), { status: 200 })) as unknown as typeof fetch;
    expect(await requestFoodEstimate('torta bombón', 'standard', f)).toEqual({ ok: false, reason: 'fallback', detail: 'gemini_http_429' });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// "⚠️ No reconocido" → 📷 Sacar foto al plato / etiqueta (el escáner de siempre) y resolución completa de los 3 caminos
// ---------------------------------------------------------------------------------------------------------------
import { keepScanMinerals, scanToInput } from '../utils/quickFood';
import type { FoodDraft } from '../types/nutrition';

/** Lo que devuelve el escáner al leer la etiqueta: valores cada 100 g y la porción que trae el envase. */
const TORTA_LABEL: FoodDraft = {
  name: 'Torta bombón',
  unitType: 'g',
  baseAmount: 100,
  calories: 383,
  protein: 5,
  carbs: 43.3,
  fat: 20.8,
  sodiumMg: 150,
  portions: [{ id: 'p1', label: '1 porción', gramsOrMl: 120 }],
  source: 'ocr',
};

describe('📷 Foto al plato / etiqueta resuelve el "⚠️ No reconocido" en el lugar', () => {
  beforeEach(async () => {
    await Promise.all([db.entries.clear(), db.foods.clear()]);
  });
  it('la foto (cada 100 g) se lleva a lo que se comió: "una porción" usa la porción de la etiqueta', () => {
    const p = parse(TORTA);
    const { mi, ii } = where(p);
    const r = scanToInput(TORTA_LABEL, p.meals[mi].items[ii].raw, 'Torta bombon');
    expect(r.read).toBe(true);
    expect(r.input).toMatchObject({ name: 'Torta bombón', amount: 120, unitType: 'g', kcal: 460, protein: 6, carbs: 52, fat: 25, sodiumMg: 180 });
  });
  it('si se dijeron los gramos, mandan esos; sin porción ni gramos, 100 g', () => {
    expect(scanToInput(TORTA_LABEL, '200 g de torta bombon', 'x').input).toMatchObject({ amount: 200, kcal: 766 });
    const sinPorcion = { ...TORTA_LABEL, portions: [] };
    expect(scanToInput(sinPorcion, 'torta bombon', 'x').input).toMatchObject({ amount: 100, kcal: 383 });
  });
  it('una foto sin valores (o "Cargar manualmente") no inventa nada: abre el formulario con el nombre', () => {
    const vacio: FoodDraft = { name: '', unitType: 'g', baseAmount: 100, calories: 0, protein: 0, carbs: 0, fat: 0, portions: [], source: 'ocr' };
    const r = scanToInput(vacio, 'una porción de torta bombon', 'Torta bombon');
    expect(r.read).toBe(false);
    expect(r.input.name).toBe('Torta bombon');
    expect(Number.isNaN(r.input.kcal)).toBe(true);
    expect(quickFoodError(r.input)).toMatch(/obligatorias/);
  });
  it('reemplaza al ⚠️ en la misma comida, se guarda y queda en mis alimentos como escaneado', async () => {
    const p = parse(TORTA);
    const { mi, ii } = where(p);
    const raw = p.meals[mi].items[ii].raw;
    const it = resolveUnknown(raw, scanToInput(TORTA_LABEL, raw, 'Torta bombon').input, 'foto', true);
    expect(it).toMatchObject({ name: 'Torta bombón', grams: 120, calories: 460, created: 'foto', keepInFoods: true, note: 'Leído de la foto' });
    const fixed = replaceItem(p, mi, ii, it);
    expect(unresolvedOf(fixed)).toBe(0);
    expect(fixed.meals[mi].stage).toBe(p.meals[mi].stage);
    expect(fixed.meals[mi].items[ii].name).toBe('Torta bombón');
    await saveDayLog(fixed, { date: DATE, clinical: false, weightKg: 70 });
    expect((await db.entries.where('date').equals(DATE).toArray()).find((e) => e.foodName === 'Torta bombón')).toMatchObject({ calories: 460, totalGramsOrMl: 120 });
    const torta = (await db.foods.toArray()).find((f) => f.name === 'Torta bombón')!;
    expect(torta).toMatchObject({ baseAmount: 120, calories: 460, source: 'ocr', sodiumMg: 180 });
    expect(torta.brand).toBeUndefined();
    const again = known(parse('ayer a la tarde comí torta bombón', { foods: await db.foods.toArray() }));
    expect(again.map((i) => [i.name, i.grams, i.calories])).toEqual([['Torta bombón', 120, 460]]);
  });
  it('editar la porción después de la foto recalcula el sodio en proporción', () => {
    const scan = scanToInput(TORTA_LABEL, 'una porción de torta bombon', 'x').input;
    expect(keepScanMinerals(scan, { ...scan, amount: 60, kcal: 230 })).toMatchObject({ amount: 60, sodiumMg: 90 });
    expect(keepScanMinerals(null, { ...scan, amount: 60 }).sodiumMg).toBe(180);
  });
  it('los tres caminos (foto, IA y a mano) dejan la revisión sin ⚠️ y en la misma comida', () => {
    const p = parse(TORTA);
    const { mi, ii } = where(p);
    const raw = p.meals[mi].items[ii].raw;
    const EST = { name: 'Torta bombón', grams: 120, unitType: 'g' as const, portionLabel: '1 porción', kcal: 460, protein: 6, carbs: 52, fat: 25 };
    for (const it of [
      resolveUnknown(raw, scanToInput(TORTA_LABEL, raw, 'x').input, 'foto', true),
      resolveUnknown(raw, estimateToInput(EST), 'ia', true),
      resolveUnknown(raw, { name: 'Torta bombón', amount: 120, unitType: 'g', kcal: 460 }, 'manual', false),
    ]) {
      const fixed = replaceItem(p, mi, ii, it);
      expect(unresolvedOf(fixed)).toBe(0);
      expect(fixed.meals.map((m) => m.stage)).toEqual(p.meals.map((m) => m.stage));
      expect(fixed.meals[mi].items[ii].calories).toBe(460);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Caso real: "Merendé una porcion de tarta bombon y cené 4 triples de verdura y una porcion de tarta de pollo"
// (triples de miga, ninguna cláusula perdida, sin plato + ⚠️ duplicados) y ✨ Estimar con IA que siempre responde
// ---------------------------------------------------------------------------------------------------------------
import { groundSemanticParse as groundSP } from '../utils/llmGrounding';
import { understandDayLog as understandDL, estimatePhrase } from '../services/parseLogClient';
import { localEstimate, repairEstimate } from '../../api/parse-log';
import { fuzzyMatchFood as fuzzy } from '../utils/mealResolver';
import fc from 'fast-check';

const TRIPLES = 'Merendé una porcion de tarta bombon y cené 4 triples de verdura y una porcion de tarta de pollo';
const SP_NONE = { meals: [], liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null }, engine: 'gemini' as const };
const torta = { slot: 'merienda' as const, displayName: 'Tarta bombón', baseFoodQuery: 'tarta bombón', baseCategory: 'dulces' as const, quantity: 1, unit: 'porcion', explicitGrams: null, components: [] };
const triplesComo = (components: SemanticParse['meals'][number]['components'], base = 'sánguche de miga triple') => ({ slot: 'cena' as const, displayName: 'Triples de verdura', baseFoodQuery: base, baseCategory: 'panaderia' as const, quantity: 4, unit: 'unidad', explicitGrams: null, components });
const tartaPollo = { slot: 'cena' as const, displayName: 'Tarta de pollo', baseFoodQuery: 'tarta de pollo', baseCategory: 'casera' as const, quantity: 1, unit: 'porcion', explicitGrams: null, components: [] };
const cena = (p: ReturnType<typeof parse>) => p.meals.find((m) => m.stage === 'cena')!.items;
const merienda = (p: ReturnType<typeof parse>) => p.meals.find((m) => m.stage === 'merienda')!.items;

describe('Triples de miga y comidas con "y": la frase real', () => {
  const pool = { foods: [], recipes: [] };
  it('offline: merienda con la torta (⚠️), y en la cena los 4 triples (~70 g y ~185 kcal c/u) Y la tarta de pollo', () => {
    const p = parse(TRIPLES);
    expect(merienda(p).map((i) => i.raw)).toEqual([expect.stringMatching(/tarta bombon/)]);
    expect(cena(p).map((i) => [i.name, i.grams])).toEqual([
      ['Sándwich de miga triple de verdura', 280],
      ['Tarta de pollo', 150],
    ]);
    const per = cena(p)[0].calories / 4;
    expect(per).toBeGreaterThanOrEqual(180);
    expect(per).toBeLessThanOrEqual(200);
    expect(noneOf(p, /papa/i)).toEqual([]);
  });
  it('los nombres argentinos del triple llegan al alimento correcto (nunca "Papa frita")', () => {
    const name = (q: string) => fuzzy(q, { foods: [] })?.food.name;
    for (const q of ['triple', 'triples', 'triple de miga', 'sánguche de miga triple', 'sanguches de miga triple', 'sánguche de miga jamón y queso', 'sandwich de miga jamon y queso']) expect(name(q), q).toBe('Sándwich de miga triple de jamón y queso');
    for (const q of ['triples de verdura', 'triple de verdura', 'sánguche de miga triple de verdura']) expect(name(q), q).toBe('Sándwich de miga triple de verdura');
    for (const q of ['verdura', 'verduras', 'verduras hervidas']) expect(name(q), q).toBe('Verduras mixtas hervidas');
  });
  it('IA que lo arma como plato ("sánguche de miga triple" + "verdura"): UN solo ítem, sin ⚠️ duplicado ni papas', () => {
    const sp: SemanticParse = { ...SP_NONE, meals: [torta, triplesComo([{ query: 'verdura', grams: 30, category: 'verduras' }]), tartaPollo] };
    const p = groundSP(sp, pool, TRIPLES);
    expect(cena(p).map((i) => [i.name, i.grams, !!i.ingredients])).toEqual([
      ['Sándwich de miga triple de verdura', 280, false],
      ['Tarta de pollo', 150, false],
    ]);
    expect(items(p).filter((i) => /\(de /.test(i.raw))).toEqual([]);
    expect(JSON.stringify(p)).not.toMatch(/Papa frita/);
  });
  it('IA que omite "una porción de tarta de pollo": se recupera en la misma comida (Cena), una sola vez', () => {
    const sp: SemanticParse = { ...SP_NONE, meals: [torta, triplesComo([], 'triple de verdura')] };
    const p = groundSP(sp, pool, TRIPLES);
    expect(cena(p).map((i) => i.name)).toEqual(['Sándwich de miga triple de verdura', 'Tarta de pollo']);
    expect(merienda(p)).toHaveLength(1);
  });
  it('plato cuya base no se reconoce: UN solo ⚠️ con la frase entera (nunca plato armado + ⚠️ del mismo plato)', () => {
    const sp: SemanticParse = { ...SP_NONE, meals: [triplesComo([{ query: 'jamón', grams: 20, category: 'carnes' }], 'bocadillo xqzv')] };
    const p = groundSP(sp, pool);
    expect(cena(p).map((i) => [i.raw, !!i.food, !!i.ingredients])).toEqual([['4 triples de verdura', false, false]]);
  });
  it('lo que la IA entendió bien no se duplica con el parser offline', async () => {
    const sp: SemanticParse = { ...SP_NONE, meals: [torta, triplesComo([], 'triple de verdura'), tartaPollo] };
    const f = vi.fn(async () => new Response(JSON.stringify(sp), { status: 200 })) as unknown as typeof fetch;
    const p = await understandDL(TRIPLES, { foods: [], recipes: [] }, 'standard', f);
    expect(p.engine).toBe('ia');
    expect(items(p).map((i) => i.name)).toEqual(['Tarta bombón', 'Sándwich de miga triple de verdura', 'Tarta de pollo']);
  });
});

describe('✨ Estimar con IA siempre responde en modo Normal', () => {
  it('la nota "(de Triples de verdura)" no viaja a la IA', async () => {
    expect(estimatePhrase('Sánguche de miga triple (de Triples de verdura)')).toBe('Sánguche de miga triple');
    const f = vi.fn(async () => new Response(JSON.stringify({ estimate: localEstimate('triple'), engine: 'gemini' }), { status: 200 })) as unknown as typeof fetch;
    await requestFoodEstimate('Sánguche de miga triple (de Triples de verdura)', 'standard', f);
    const body = JSON.parse((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body as string);
    expect(body).toEqual({ estimate: 'Sánguche de miga triple', mode: 'standard' });
  });
  it('el servidor también limpia la nota, y arregla números que no cierran en vez de rendirse', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ name: 'Triple de miga', grams: '70', unitType: 'g', portionLabel: '1 triple', kcal: 900, protein: 7, carbs: 20, fat: 9 }) }] } }] }), { status: 200 })) as unknown as typeof fetch;
    const r = await handleParseLog({ estimate: 'Sánguche de miga triple (de Triples de verdura)', mode: 'standard' }, '9.9.8.1', { GEMINI_API_KEY: 'k' }, f);
    expect(r.body).toEqual({ estimate: { name: 'Triple de miga', grams: 70, unitType: 'g', portionLabel: '1 triple', kcal: 189, protein: 7, carbs: 20, fat: 9 }, engine: 'gemini' });
    const sent = JSON.parse((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body as string);
    expect(JSON.stringify(sent.contents)).toContain('Sánguche de miga triple');
    expect(JSON.stringify(sent.contents)).not.toContain('(de ');
    expect(repairEstimate('no es json')).toBeNull();
  });
  it('si la IA no responde (cupo, red o sin claves), devuelve una porción típica válida y editable', async () => {
    const down = vi.fn(async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    const r = await handleParseLog({ estimate: 'Sánguche de miga triple', mode: 'standard' }, '9.9.8.2', { GEMINI_API_KEY: 'k' }, down);
    expect(r.body).toMatchObject({ engine: 'local', estimate: { grams: 70, kcal: 190 } });
    const sinClaves = await handleParseLog({ estimate: '4 triples de verdura', mode: 'standard' }, '9.9.8.3', {}, down);
    expect(sinClaves.body).toMatchObject({ engine: 'local', estimate: { name: 'Triples de verdura', grams: 280, kcal: 760 } });
    expect(localEstimate('una porción de tarta de pollo')).toMatchObject({ grams: 150, kcal: 330 });
    expect(localEstimate('una porción de torta bombón')).toMatchObject({ grams: 100, kcal: 380 });
    // El cliente lo marca distinto ("porción típica") y queda listo para guardar.
    const f = vi.fn(async () => new Response(JSON.stringify(sinClaves.body), { status: 200 })) as unknown as typeof fetch;
    const c = await requestFoodEstimate('4 triples de verdura', 'standard', f);
    expect(c).toMatchObject({ ok: true, engine: 'local' });
    if (!c.ok) return;
    const it = resolveUnknown('4 triples de verdura', estimateToInput(c.estimate), 'ia', true, 'Estimado (porción típica) · revisalo');
    expect(it).toMatchObject({ grams: 280, calories: 760, note: 'Estimado (porción típica) · revisalo' });
    expect(quickFoodError(estimateToInput(c.estimate))).toBeNull();
  });
  it('la porción típica siempre pasa la validación del servidor (cualquier texto)', () => {
    fc.assert(fc.property(fc.string({ minLength: 2, maxLength: 120 }), (s) => sanitizeEstimate(localEstimate(`${s} x`)) !== null), { numRuns: 300 });
  });
});
