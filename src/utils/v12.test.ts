import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { WORLD_CATALOG } from '../data/worldCatalog';
import { catalogFoods, searchCatalog } from './catalogFoods';
import { fuzzyMatchFood, resolveMealText } from './mealResolver';
import { parseFullDayConversationalLog, parseLiquidAmount } from './fullDayParser';
import { macrosFor } from './naturalLanguageParser';
import { saveDayLog, undoDayLog } from '../services/dayLogService';
import { answerLocally, assistantChips, clinicalBalance, detectIntent, type AssistantContext } from '../services/localAssistantEngine';
import { askAssistant, sanitizeContext } from '../services/assistantClient';
import type { FoodItem, NutritionistPlan, PlanDish, SavedRecipe } from '../types/nutrition';

const batido: SavedRecipe = {
  id: 7,
  name: 'Mi batido',
  createdAt: 1,
  totalCalories: 380,
  totalProtein: 33.3,
  totalCarbs: 42.4,
  totalFat: 10.2,
  totalGramsOrMl: 400,
  ingredients: [
    { foodId: 1, foodName: 'Leche entera', portionLabel: '1 vaso', totalGramsOrMl: 250, calories: 153, protein: 8, carbs: 12, fat: 8.3 },
    { foodId: 2, foodName: 'Banana', portionLabel: '1 banana mediana', totalGramsOrMl: 120, calories: 107, protein: 1.3, carbs: 27.4, fat: 0.4 },
    { foodId: 3, foodName: 'Proteína Whey', portionLabel: '1 scoop', totalGramsOrMl: 30, calories: 120, protein: 24, carbs: 3, fat: 1.5 },
  ],
};

const pool = { foods: [] as FoodItem[], recipes: [batido] };

describe('Catálogo mundial offline', () => {
  it('tiene más de 1.500 comidas con porciones naturales y macros coherentes', () => {
    expect(WORLD_CATALOG.length).toBeGreaterThanOrEqual(1500);
    const keys = new Set(WORLD_CATALOG.map((f) => f.key));
    expect(keys.size).toBe(WORLD_CATALOG.length);
    for (const f of WORLD_CATALOG) {
      expect(f.portions.length).toBeGreaterThan(0);
      expect(f.calories).toBeGreaterThanOrEqual(0);
      expect(f.protein + f.carbs + f.fat).toBeLessThanOrEqual(101);
    }
  });

  it('medialuna de manteca: 1 unidad ≈ 55 g', () => {
    const m = searchCatalog('medialuna de manteca')[0];
    expect(m.name).toMatch(/Medialuna de manteca/);
    expect(m.portions[0].gramsOrMl).toBeGreaterThanOrEqual(45);
    expect(m.portions[0].gramsOrMl).toBeLessThanOrEqual(60);
    const [it1] = resolveMealText('2 medialunas', pool);
    expect(it1.name).toMatch(/Medialuna de manteca/);
    expect(it1.grams).toBe(m.portions[0].gramsOrMl * 2);
  });

  it('facturas y bizcochos: por unidad y por 100 g', () => {
    const f = resolveMealText('facturas', pool)[0];
    expect(f.name).toMatch(/Factura/i);
    const b = searchCatalog('bizcochos de grasa')[0];
    expect(b.portions.some((p) => /unidad/i.test(p.label))).toBe(true);
    expect(b.portions.some((p) => p.gramsOrMl === 100)).toBe(true);
    const [five] = resolveMealText('5 bizcochos de grasa', pool);
    expect(five.grams).toBe(b.portions.find((p) => /unidad/i.test(p.label))!.gramsOrMl * 5);
  });

  it('desarma "hamburguesa doble con lechuga, tomate, huevo y mayonesa" en ingredientes editables', () => {
    const [h] = resolveMealText('hamburguesa doble con lechuga, tomate, huevo y mayonesa', pool);
    expect(h.source).toBe('plato');
    const names = h.ingredients!.map((i) => i.foodName.toLowerCase()).join(' | ');
    for (const w of ['pan', 'medall', 'lechuga', 'tomate', 'huevo', 'mayonesa']) expect(names).toContain(w);
    expect(h.calories).toBe(h.ingredients!.reduce((a, i) => a + i.calories, 0));
    expect(h.calories).toBeGreaterThan(600);
  });

  it('tolera errores de tipeo: "vanana" → Banana, "durazn" → Durazno', () => {
    const foods = catalogFoods();
    expect(fuzzyMatchFood('vanana', { foods: [], catalog: foods })!.food.name).toMatch(/^Banana/);
    expect(fuzzyMatchFood('durazn', { foods: [], catalog: foods })!.food.name).toMatch(/^Durazno/);
  });

  it('QA: pasta de maní 15 g = 89 kcal / 4,1 g P y 30 g = 178 / 8,2', () => {
    const pm = { name: 'Pasta de maní', baseAmount: 15, unitType: 'g', calories: 89, protein: 4.1, carbs: 3, fat: 7.5, portions: [], createdAt: 0 } as unknown as FoodItem;
    expect(macrosFor(pm, 15)).toMatchObject({ calories: 89, protein: 4.1 });
    expect(macrosFor(pm, 30)).toMatchObject({ calories: 178, protein: 8.2 });
  });
});

describe('Combos guardados con variantes', () => {
  it('"Hoy tomé mi batido con leche descremada y sin banana" reemplaza la leche y quita la banana', () => {
    const [b] = resolveMealText('Hoy tomé mi batido con leche descremada y sin banana', pool);
    expect(b.source).toBe('combo');
    const names = b.ingredients!.map((i) => i.foodName);
    expect(names.some((n) => /descremada/i.test(n))).toBe(true);
    expect(names.some((n) => /Banana/.test(n))).toBe(false);
    expect(names.some((n) => /Whey/.test(n))).toBe(true);
    expect(b.calories).toBeLessThan(batido.totalCalories);
    expect(b.calories).toBe(b.ingredients!.reduce((a, i) => a + i.calories, 0));
  });

  it('"doble scoop" duplica la proteína', () => {
    const [b] = resolveMealText('mi batido con doble scoop', pool);
    expect(b.ingredients!.find((i) => /Whey/.test(i.foodName))!.totalGramsOrMl).toBe(60);
    expect(b.calories).toBe(batido.totalCalories + 120);
  });
});

describe('Líquidos con envases', () => {
  it('dos botellas de agua de 500 ml = 1000 ml; un termo de mate de 800 ml = 800 ml', () => {
    expect(parseLiquidAmount('dos botellas de agua de 500 ml')!.ml).toBe(1000);
    expect(parseLiquidAmount('un termo de mate de 800 ml')!.ml).toBe(800);
  });
  it('vasos de 200 ml, medio litro y litro y medio', () => {
    const now = new Date(2026, 11, 5, 21);
    const ml = (t: string) => parseFullDayConversationalLog(t, { foods: [], recipes: [], now }).liquids.reduce((a, l) => a + l.ml, 0);
    expect(ml('tres vasos de agua')).toBe(600);
    expect(ml('medio litro de agua')).toBe(500);
    expect(ml('un litro y medio de agua')).toBe(1500);
  });
});

const DAY = 'Mirá, hoy dormí 7 horas y media, hice 8500 pasos, fui al gimnasio a hacer pecho y tríceps, me siento con mucha energía, me pesé 76,4 kg, al mediodía comí hamburguesa doble completa, a la tarde tomé mi batido con leche, dos botellas de agua de 500 ml y un termo de mate de 800 ml';

describe('Registro conversacional del día completo', () => {
  beforeEach(async () => {
    await Promise.all([db.entries.clear(), db.waterLogs.clear(), db.dailySleep.clear(), db.dailySteps.clear(), db.workoutLogs.clear(), db.weightLogs.clear(), db.wellbeingLogs.clear(), db.foods.clear()]);
  });

  it('extrae sueño, pasos, entreno, peso, ánimo, comidas por momento y líquidos', () => {
    const p = parseFullDayConversationalLog(DAY, { foods: [], recipes: [batido], now: new Date(2026, 11, 5, 21) });
    expect(p.sleepHours).toBe(7.5);
    expect(p.steps).toBe(8500);
    expect(p.weightKg).toBe(76.4);
    expect(p.workouts[0].label).toMatch(/Pecho/);
    expect(p.workouts[0].label).toMatch(/Tríceps/);
    expect(p.mood!.tags.join(' ')).toMatch(/energía/i);
    expect(p.meals.find((m) => m.stage === 'almuerzo')!.items[0].name).toMatch(/Hamburguesa doble/);
    expect(p.meals.find((m) => m.stage === 'merienda')!.items[0].name).toMatch(/batido/i);
    expect(p.liquids.map((l) => l.ml).sort((a, b) => a - b)).toEqual([800, 1000]);
  });

  it('guarda todo en Dexie y "Deshacer" lo revierte', async () => {
    const date = '2026-12-05';
    const p = parseFullDayConversationalLog(DAY, { foods: [], recipes: [batido], now: new Date(2026, 11, 5, 21) });
    const undo = await saveDayLog(p, { date, clinical: false, weightKg: 76 });
    const entries = await db.entries.where('date').equals(date).toArray();
    expect(entries.map((e) => e.stage).sort()).toEqual(['almuerzo', 'merienda']);
    expect(entries.every((e) => e.viaVoice)).toBe(true);
    expect((await db.waterLogs.where('date').equals(date).toArray()).reduce((a, w) => a + w.ml, 0)).toBe(1800);
    expect((await db.dailySleep.where('date').equals(date).first())!.hours).toBe(7.5);
    expect((await db.dailySteps.where('date').equals(date).first())!.steps).toBe(8500);
    expect(await db.workoutLogs.where('date').equals(date).count()).toBe(1);
    expect((await db.weightLogs.where('date').equals(date).first())!.weightKg).toBe(76.4);
    expect((await db.wellbeingLogs.where('date').equals(date).first())!.moods!.join(' ')).toMatch(/energía/i);

    await undoDayLog(undo);
    expect(await db.entries.where('date').equals(date).count()).toBe(0);
    expect(await db.waterLogs.where('date').equals(date).count()).toBe(0);
    expect(await db.workoutLogs.where('date').equals(date).count()).toBe(0);
    expect(await db.dailySleep.where('date').equals(date).count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Asistente
// ---------------------------------------------------------------------------

const renalPlan: NutritionistPlan = {
  id: 1,
  name: 'Plan renal',
  noAddedSalt: true,
  maxLiquidsMl: 1500,
  prohibited: ['Cítricos', 'Fiambres', 'Fritos'],
  meals: [
    { id: 'd', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Leche', ml: 200 }, { group: 'pan', label: 'Pan', grams: 40 }] },
    { id: 'c1', label: 'Colación', time: '10:30', components: [{ group: 'fruta', label: 'Fruta', grams: 150 }] },
    { id: 'a', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Carne magra', grams: 120 }, { group: 'cereal', label: 'Arroz cocido', grams: 150 }, { group: 'verdura', label: 'Verduras cocidas', grams: 200 }] },
    { id: 'c', label: 'Cena', time: '21:00', components: [{ group: 'proteina', label: 'Pollo o pescado', grams: 120, options: ['Pollo', 'Merluza'] }, { group: 'verdura', label: 'Verduras', grams: 250 }] },
  ],
  active: true,
  createdAt: 0,
  updatedAt: 0,
};

function ctxBase(extra: Partial<AssistantContext> = {}): AssistantContext {
  return {
    mode: 'prescribed',
    date: '2026-12-05',
    now: '19:30',
    meals: [],
    waterMl: 900,
    waterGoalMl: 2500,
    meds: [],
    goals: null,
    consumed: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    burnedKcal: 0,
    sleepHours: null,
    sleepGoalHours: 7.5,
    steps: null,
    stepsGoal: 8000,
    workouts: [],
    weightKg: null,
    mood: null,
    savedMeals: [],
    plan: renalPlan,
    planDishes: [],
    ...extra,
  };
}

const data = { foods: [] as FoodItem[], catalog: catalogFoods() };

describe('Asistente · Dieta Recetada (motor local)', () => {
  it('detecta intenciones', () => {
    expect(detectIntent('¿Me falta tomar algún remedio?')).toBe('meds');
    expect(detectIntent('¿Qué puedo cenar hoy?')).toBe('suggest');
    expect(detectIntent('¿Cómo vengo con el agua y los límites?')).toBe('status');
    expect(detectIntent('¿Puedo comer banana?')).toBe('can_eat');
  });

  it('la cena respeta la proteína ya comida en el día', () => {
    const almuerzo: PlanDish = { mealId: 'a', mealLabel: 'Almuerzo', name: 'Pollo con arroz', tip: '', seed: 1, eatenAt: '13:10', items: [{ group: 'proteina', label: 'Carne magra', food: 'Pollo', grams: 120 }] };
    const ctx = ctxBase({ planDishes: [almuerzo], meals: [{ stage: 'merienda', name: 'Pechuga de pollo', grams: 120, calories: 130, protein: 26 }] });
    const bal = clinicalBalance(ctx).find((b) => b.group === 'proteina')!;
    expect(bal).toMatchObject({ planned: 240, eaten: 240, remaining: 0 });
    const r = answerLocally('¿Qué puedo cenar hoy?', ctx, data);
    expect(r.intent).toBe('suggest');
    expect(r.suggestions!.length).toBeGreaterThan(0);
    for (const s of r.suggestions!) expect(s.detail).not.toMatch(/Pollo|Merluza/);
    expect(r.text).toMatch(/proteína/i);
    expect(r.suggestions![0].action).toBe('recipes');
  });

  it('informa la medicación pendiente', () => {
    const ctx = ctxBase({
      meds: [
        { name: 'Enalapril', dose: '10 mg', time: '08:00', status: 'tomado', late: false, takenAt: '08:05' },
        { name: 'Furosemida', dose: '40 mg', time: '20:00', status: 'pendiente', late: false },
      ],
    });
    const r = answerLocally('¿Me falta tomar algún remedio?', ctx, data);
    expect(r.text).toMatch(/Furosemida/);
    expect(r.text).toMatch(/20:00/);
    expect(r.text).toMatch(/Ya tomaste: Enalapril/);
  });

  it('semáforo con errores de tipeo: "vanana" verde, cítrico rojo', () => {
    const v = answerLocally('¿Puedo comer vanana?', ctxBase(), data);
    expect(v.light).toBe('verde');
    expect(v.text).toMatch(/Banana/);
    const d = answerLocally('¿puedo comer durazn?', ctxBase(), data);
    expect(d.light).toBe('verde');
    expect(d.text).toMatch(/Durazno/);
    expect(answerLocally('¿Puedo comer naranja?', ctxBase(), data).light).toBe('rojo');
    expect(answerLocally('¿Puedo comer salame?', ctxBase(), data).light).not.toBe('verde');
  });

  it('estado del día con tope de líquidos', () => {
    const r = answerLocally('¿Cómo vengo con el agua y los límites?', ctxBase(), data);
    expect(r.text).toMatch(/900 ml/);
    expect(r.text).toMatch(/1\.500 ml/);
    expect(r.text).toMatch(/sin sal/i);
  });

  it('chips de Dieta Recetada', () => {
    const c = assistantChips(ctxBase());
    expect(c).toHaveLength(4);
    expect(c[0]).toMatch(/cenar|merendar/);
    expect(c[2]).toMatch(/remedio/);
  });
});

describe('Asistente · Estándar / Gimnasio', () => {
  const std = (extra: Partial<AssistantContext> = {}) =>
    ctxBase({
      mode: 'standard',
      plan: null,
      goals: { calories: 2400, protein: 150, carbs: 280, fat: 70 },
      consumed: { calories: 1650, protein: 95, carbs: 190, fat: 50 },
      waterMl: 2000,
      sleepHours: 6.5,
      steps: 8500,
      workouts: [{ label: 'Pecho y Tríceps', durationMin: 60, caloriesBurned: 320 }],
      mood: { feeling: 'bien', tags: ['Con mucha energía'] },
      savedMeals: [batido],
      ...extra,
    });

  it('kcal y proteína restantes exactas + sugerencias que entran', () => {
    const r = answerLocally('¿Qué puedo cenar con los macros que me quedan?', std(), data);
    expect(r.text).toMatch(/750 kcal/);
    expect(r.text).toMatch(/55 g de proteína/);
    expect(r.suggestions!.length).toBeGreaterThanOrEqual(2);
    for (const s of r.suggestions!) {
      const kcal = Number(/· (\d+) kcal/.exec(s.detail)![1]);
      expect(kcal).toBeLessThanOrEqual(Math.round(750 * 1.05));
    }
  });

  it('resumen combinado de agua, sueño, pasos y entreno', () => {
    const r = answerLocally('¿Cómo vengo con el agua, sueño y entreno de hoy?', std(), data);
    expect(r.text).toMatch(/1\.650 de 2\.400 kcal/);
    expect(r.text).toMatch(/2\.000 ml/);
    expect(r.text).toMatch(/6,5 h/);
    expect(r.text).toMatch(/8\.500/);
    expect(r.text).toMatch(/Pecho y Tríceps/);
    expect(r.text).toMatch(/energía/);
  });

  it('calcula un combo guardado con variantes', () => {
    const r = answerLocally('Calculame mi batido con doble scoop', std(), data);
    expect(r.intent).toBe('calc');
    expect(r.text).toMatch(/500 kcal/);
  });

  it('chips de modo Estándar', () => {
    const c = assistantChips(std());
    expect(c[0]).toMatch(/macros que me quedan/);
    expect(c[1]).toMatch(/calorías y proteínas/);
    expect(c[2]).toMatch(/agua, sueño y entreno/);
    expect(c[3]).toMatch(/Calculame mi batido/);
  });

  it('el contexto que va al servidor no lleva peso ni fecha', () => {
    const s = JSON.stringify(sanitizeContext(std({ weightKg: 76.4 })));
    expect(s).not.toMatch(/76[.,]4/);
    expect(s).not.toMatch(/2026-12-05/);
    expect(s).toMatch(/restanteKcal/);
  });
});

describe('Asistente híbrido: fallback silencioso', () => {
  const ctx = ctxBase({ mode: 'standard', plan: null });

  it('no llama al servidor si el motor local entiende', async () => {
    const f = vi.fn();
    const r = await askAssistant('¿Cuántas calorías y proteínas me faltan hoy?', ctx, data, f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
    expect(r.origin).toBe('local');
  });

  it('{fallback:true} → respuesta local', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ fallback: true }), { status: 200 }));
    const r = await askAssistant('contame un chiste de nutrición', ctx, data, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledOnce();
    expect(r.origin).toBe('local');
    expect(r.text).toMatch(/Puedo ayudarte/);
  });

  it('error de red → respuesta local, sin error técnico', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const r = await askAssistant('contame un chiste de nutrición', ctx, data, f as unknown as typeof fetch);
    expect(r.origin).toBe('local');
    expect(r.text).not.toMatch(/fetch|error/i);
  });

  it('respuesta del servidor cuando hay clave', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ answer: 'Dale, probá con un yogur.' }), { status: 200 }));
    const r = await askAssistant('contame un chiste de nutrición', ctx, data, f as unknown as typeof fetch);
    expect(r.origin).toBe('servidor');
    expect(r.text).toBe('Dale, probá con un yogur.');
  });
});

describe('Asistente · consultas genéricas', () => {
  it('"¿Puedo comer fruta?" responde con el cupo de fruta, sin confundir con un budín', () => {
    const r = answerLocally('¿Puedo comer fruta?', ctxBase(), data);
    expect(r.light).toBe('verde');
    expect(r.text).not.toMatch(/Bud[ií]n/);
    expect(r.text).toMatch(/150 g/);
  });
});

describe('Asistente subordinado a la guía real del médico (auditoría v12.1)', async () => {
  const { GUIDE_RESPONSE } = await import('../services/__fixtures__/renalGuide');
  const { parsePrescription } = await import('../services/planGenerator');
  const { dayItems } = await import('../services/dayBalance');
  const { plan } = parsePrescription(GUIDE_RESPONSE as never);
  const guidePlan = { ...plan, id: 9, active: true, createdAt: 0, updatedAt: 0 } as NutritionistPlan;
  const ctxGuide = (extra: Partial<AssistantContext> = {}) =>
    ctxBase({ plan: guidePlan, clinical: { items: dayItems(guidePlan, [], []), fluidsMl: 600 }, ...extra });

  it('banana (no figura en la guía renal) no da 🟢 aunque se escriba "vanana"', () => {
    const r = answerLocally('¿Puedo comer vanana?', ctxGuide(), data);
    expect(r.light).not.toBe('verde');
    expect(r.text).toMatch(/No figura en la guía/);
  });

  it('entiende la tercera persona del familiar: "¿Puede comer dos duraznos?"', () => {
    expect(detectIntent('¿Puede comer dos duraznos?')).toBe('can_eat');
    expect(answerLocally('¿Puede comer dos duraznos?', ctxGuide(), data).intent).toBe('can_eat');
    expect(detectIntent('¿Qué puede cenar hoy?')).toBe('suggest');
    expect(detectIntent('¿Cómo viene hoy?')).toBe('status');
  });

  it('manzana (mejor elección) es 🟢 y fiambre es 🔴', () => {
    expect(answerLocally('¿Puedo comer manzana?', ctxGuide(), data).light).toBe('verde');
    expect(answerLocally('¿Puedo comer fiambre?', ctxGuide(), data).light).toBe('rojo');
  });

  it('el estado usa la meta de líquidos de la guía, no la meta genérica de 2.500 ml', () => {
    const r = answerLocally('¿Cómo vengo hoy?', ctxGuide(), data);
    expect(r.text).toMatch(/600 ml de 2\.000 ml/);
    expect(r.text).not.toMatch(/2\.500/);
  });

  it('el chip de fruta sale de la "Mejor elección" de la guía', () => {
    expect(assistantChips(ctxGuide())[3]).toMatch(/manzana|pera/);
  });
});

describe('Auditoría v12.1: catálogo y búsqueda', () => {
  it('las bebidas del catálogo van en ml (leche, yogur bebible, caldo, kéfir, batidos)', () => {
    for (const n of ['Leche entera', 'Leche descremada', 'Yogur bebible descremado', 'Caldo de pollo casero', 'Kéfir', 'Batido de proteína con agua']) {
      expect(WORLD_CATALOG.find((f) => f.name === n)?.unitType, n).toBe('ml');
    }
    expect(WORLD_CATALOG.find((f) => f.name === 'Yogur entero natural')!.unitType).toBe('g');
    expect(WORLD_CATALOG.find((f) => f.name === 'Leche entera')!.portions[0]).toMatchObject({ label: '1 vaso', gramsOrMl: 250 });
  });

  it('"medialunas" no trae primero un café con leche por "mediana"', async () => {
    const { scoreFoodMatch } = await import('./foodSearch');
    expect(scoreFoodMatch('Café con leche (taza mediana)', 'medialunas')).toBeLessThan(40);
    expect(scoreFoodMatch('Medialuna de manteca', 'medialunas')).toBeGreaterThanOrEqual(60);
  });
});

describe('Auditoría v12.1: "Contame tu día" no pierde partes de la frase', () => {
  const ctx = { foods: [], recipes: [], now: new Date(2026, 11, 5, 13) };
  it('con alimentos propios que sólo comparten una palabra ("Carne vacuna magra"), "empanadas de carne" sigue siendo la empanada al horno', () => {
    const mine = { id: 9, name: 'Carne vacuna magra (bife / nalga / cuadril cocido)', unitType: 'g' as const, baseAmount: 100, calories: 160, protein: 26, carbs: 0, fat: 6, portions: [], source: 'manual' as const, createdAt: 0 };
    const p = parseFullDayConversationalLog('almorcé 2 empanadas de carne', { ...ctx, foods: [mine] });
    expect(p.meals[0].items[0].name).toBe('Empanada de carne (al horno)');
  });
  it('"…y tomé 3 vasos de agua" se cuenta como agua aunque venga después de una comida', () => {
    const p = parseFullDayConversationalLog('almorcé 2 empanadas de carne y tomé 3 vasos de agua', ctx);
    expect(p.liquids.map((l) => [l.label, l.ml])).toEqual([['Agua', 600]]);
    expect(p.meals[0].items[0].name).toBe('Empanada de carne (al horno)');
  });
  it('plurales y platos típicos: "pollo con puré", "café con leche"', () => {
    const p = parseFullDayConversationalLog('desayuné café con leche y comí 2 medialunas, a la noche cené pollo con puré', ctx);
    const names = p.meals.flatMap((m) => m.items.map((i) => i.name));
    expect(names).toContain('Café con leche con leche entera');
    expect(names).toContain('Medialuna de manteca');
    expect(names).toContain('Pollo al horno con puré');
  });
});

describe('Auditoría v12.1: entradas extremas en "Contame tu día"', () => {
  const ctx = { foods: [], recipes: [], now: new Date(2026, 11, 5, 13) };
  it('un peso imposible no se registra ni se convierte en comida ("Ganador de peso")', () => {
    for (const t of ['me pesé -5 kg', 'me pesé 0 kg', 'peso 1000 kilos']) {
      const p = parseFullDayConversationalLog(t, ctx);
      expect(p.weightKg, t).toBeNull();
      expect(p.meals, t).toEqual([]);
      expect(p.unknown.join(' '), t).toMatch(/fuera de rango/);
    }
    expect(parseFullDayConversationalLog('me pesé 76,4 kg', ctx).weightKg).toBe(76.4);
    expect(parseFullDayConversationalLog('me pesé 76.4 kg', ctx).weightKg).toBe(76.4);
  });
  it('cantidad 0 no suma nada', () => {
    const p = parseFullDayConversationalLog('tomé 0 vasos de agua y comí 0 empanadas', ctx);
    expect(p.meals).toEqual([]);
    expect(p.liquids).toEqual([]);
  });
  it('1000 caracteres sin espacios no rompe ni inventa comidas', () => {
    const p = parseFullDayConversationalLog('a'.repeat(1000), ctx);
    expect(p.meals).toEqual([]);
    expect(p.weightKg).toBeNull();
  });
});
