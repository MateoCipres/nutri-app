import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  PLACEHOLDER_LABEL,
  blankPlan,
  buildCookingSteps,
  cookingRestrictions,
  dishCookingSteps,
  generateDay,
  ideasFor,
  isAuthorizedFood,
  isProhibited,
  parsePrescription,
  parseProhibited,
  swapDish,
  withCookingSteps,
} from './planGenerator';
import { buildClinicalShare, decodeClinicalShare, encodeClinicalShare, importClinicalShare, parseClinicalShare } from './clinicalShare';
import { savePlan } from '../hooks/useClinical';
import { normalizeText } from '../utils/foodSearch';
import type { NutritionistPlan, PlanDish } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';

/**
 * Receta médica estricta (v11.1): cero invención. Ningún plato, idea, cambio de plato ni paso de cocina puede nombrar un
 * alimento que no esté en la indicación, ni uno prohibido.
 */

// Ingredientes y condimentos que un paso de cocina NO puede nombrar si no son parte del plato.
const INGREDIENT_WORDS = [
  'pollo', 'vacuna', 'carne', 'merluza', 'cerdo', 'pavo', 'abadejo', 'atun', 'pescado', 'arroz', 'fideo', 'polenta', 'papa', 'batata',
  'quinoa', 'zapallo', 'zanahoria', 'zapallito', 'chaucha', 'brocoli', 'espinaca', 'calabaza', 'berenjena', 'lechuga', 'tomate',
  'remolacha', 'manzana', 'pera', 'banana', 'naranja', 'durazno', 'mandarina', 'frutilla', 'kiwi', 'leche', 'yogur', 'queso', 'pan',
  'galletita', 'tostada', 'huevo', 'aceite', 'lenteja', 'garbanzo', 'poroto', 'te', 'mate', 'cafe', 'sal', 'manteca', 'margarina', 'ajo',
  'oregano', 'perejil', 'limon', 'pimenton', 'pimienta', 'caldo', 'azucar', 'edulcorante', 'miel', 'crema', 'cebolla', 'vinagre',
  'mayonesa', 'mostaza', 'ketchup', 'salsa', 'harina', 'rallado', 'condimento',
];
const stem = (w: string) => w.replace(/es$/, '').replace(/s$/, '').replace(/a$/, 'o');
const words = (t: string) => normalizeText(t).split(' ').filter(Boolean).map(stem);
const KEYS = new Set(INGREDIENT_WORDS.map(stem));

/** Ingredientes que nombra un paso y que NO son del plato (las negaciones "sin sal" / "ningún otro condimento" no cuentan). */
function foreignIngredients(step: string, dish: PlanDish): string[] {
  const clean = normalizeText(step)
    .replace(/sin agregar sal ni ningun otro condimento/g, '')
    .replace(/sin agregar nada que no este en tu plan/g, '')
    .replace(/sin (sal|grasa)/g, '');
  const own = new Set(dish.items.flatMap((i) => words(i.food)));
  return words(clean).filter((w) => KEYS.has(w) && !own.has(w));
}

const RENAL: NutritionistPlan = {
  name: 'Dieta renal hiposódica',
  noAddedSalt: true,
  prohibited: ['embutidos', 'fiambres', 'banana', 'naranja', 'carnes rojas', 'frituras', 'manteca'],
  allowed: ['Pechuga de pollo', 'Merluza', 'Pavo', 'Lomo de cerdo', 'Arroz blanco', 'Fideos', 'Zapallo', 'Zanahoria', 'Chauchas', 'Manzana', 'Pera', 'Banana', 'Leche descremada', 'Pan sin sal'],
  cookingMethods: ['hervido', 'al horno'],
  meals: [
    { id: 'm1', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Lácteo', ml: 200 }, { group: 'pan', label: 'Pan sin sal', grams: 40 }] },
    { id: 'm2', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Carne magra', grams: 120 }, { group: 'cereal', label: 'Guarnición', grams: 100 }, { group: 'verdura', label: 'Verduras', grams: 200 }] },
    { id: 'm3', label: 'Merienda', time: '17:00', components: [{ group: 'fruta', label: 'Fruta', grams: 150 }] },
    { id: 'm4', label: 'Cena', time: '21:00', components: [{ group: 'proteina', label: 'Pollo o pescado', grams: 120 }, { group: 'verdura', label: 'Verduras', grams: 200 }] },
  ],
  active: true,
  createdAt: 0,
  updatedAt: 0,
};

describe('Lista blanca + lista negra: cero invención', () => {
  const terms = parseProhibited(RENAL.prohibited);

  function checkDish(d: PlanDish) {
    for (const i of d.items) {
      expect(isAuthorizedFood(i.food, RENAL), `${i.food} no figura en la indicación`).toBe(true);
      expect(isProhibited(i.food, [], terms), `${i.food} está prohibido`).toBe(false);
      expect(/vacun|cerdo|banana|naranja/i.test(i.food), `${i.food} viola un prohibido`).toBe(false);
    }
    const steps = dishCookingSteps(RENAL, d);
    expect(steps.length).toBeGreaterThan(1);
    for (const st of steps) {
      expect(foreignIngredients(st, d), `paso con ingrediente ajeno: "${st}"`).toEqual([]);
      expect(st).not.toMatch(/plancha|vapor|frit/i); // sólo hervido u horno
    }
  }

  it('60 días de menús, cambios de plato e ideas: sólo alimentos permitidos y ninguno prohibido, también en los pasos', () => {
    const history: PlanDish[][] = [];
    for (let k = 0; k < 60; k++) {
      const date = shiftDateKey('2026-12-01', k);
      const day = generateDay({ ...RENAL, id: 1 }, date, history);
      day.forEach(checkDish);
      checkDish(swapDish(RENAL, RENAL.meals[1], day.find((x) => x.mealId === RENAL.meals[1].id)!, day, history));
      history.push(day);
    }
    for (const meal of RENAL.meals) ideasFor(RENAL, meal, 3, 2).forEach(checkDish);
    // Las proteínas genéricas ("Carne magra") rotan sólo entre las permitidas no prohibidas.
    const prots = new Set(history.map((d) => d.find((x) => x.mealId === RENAL.meals[1].id)!.items[0].food));
    expect([...prots].sort()).toEqual(['Merluza', 'Pavo', 'Pechuga de pollo']);
  });

  it('una comida genérica sin permitidos de su grupo queda como la escribió el profesional (no se elige nada del catálogo)', () => {
    const plan: NutritionistPlan = { ...RENAL, allowed: [], meals: [{ id: 'a', label: 'Almuerzo', components: [{ group: 'proteina', label: 'Carne magra', grams: 120 }, { group: 'fruta', label: 'Fruta', grams: 150 }] }] };
    for (let k = 0; k < 10; k++) {
      const [d] = generateDay({ ...plan, id: 1 }, shiftDateKey('2026-12-01', k), []);
      expect(d.items.map((i) => i.food)).toEqual(['Carne magra', 'Fruta']);
    }
  });

  it('si Gemini inventa ingredientes en una plantilla, se descartan (sólo queda lo permitido)', () => {
    const r = parsePrescription({
      alimentosPermitidos: ['pollo', 'arroz', 'zapallo', 'manzana'],
      alimentosProhibidos: ['fiambres'],
      plantillaArmada: true,
      comidas: [
        { nombre: 'Almuerzo', componentes: [
          { grupo: 'proteina', descripcion: 'Pollo', gramos: 120 },
          { grupo: 'otro', descripcion: 'Manteca', gramos: 10 },
          { grupo: 'verdura', descripcion: 'Ajo y perejil' },
          { grupo: 'cereal', descripcion: 'Guarnición', opciones: ['arroz', 'fideos', 'papa'] },
          { grupo: 'otro', descripcion: 'Fiambre de pavo' },
        ] },
        { nombre: 'Cena', componentes: [{ grupo: 'lacteo', descripcion: 'Queso crema' }] },
      ],
    });
    const labels = r.plan.meals.flatMap((m) => m.components.map((c) => [c.label, ...(c.options ?? [])].join('|')));
    expect(labels).toEqual(['Pollo', 'Arroz']);
    expect(r.plan.meals.map((m) => m.label)).toEqual(['Almuerzo']);
  });

  it('plantilla desde sólo permitidos: combina únicamente esos alimentos, con los gramos de la indicación (sin inventar)', () => {
    const r = parsePrescription({ alimentosPermitidos: ['pollo', 'arroz', 'zapallo', 'manzana', 'leche descremada'], alimentosProhibidos: ['manzana'] });
    const all = r.plan.meals.flatMap((m) => m.components.flatMap((c) => [c.label, ...(c.options ?? [])]));
    expect(all.sort()).toEqual(['Arroz', 'Arroz', 'Leche descremada', 'Leche descremada', 'Pollo', 'Pollo', 'Zapallo', 'Zapallo']);
    for (const d of generateDay({ ...r.plan, id: 1 }, '2026-12-04', [])) {
      for (const i of d.items) expect(isAuthorizedFood(i.food, r.plan)).toBe(true);
      for (const st of dishCookingSteps(r.plan, d)) expect(foreignIngredients(st, d)).toEqual([]);
    }
  });

  it('cargar a mano arranca sin ningún alimento sugerido', () => {
    expect(blankPlan().meals.flatMap((m) => m.components.map((c) => c.label))).toEqual(['', '', '', '']);
  });
});

describe('Cómo cocinarlo paso a paso 👨‍🍳', () => {
  it('pasos claros con gramos exactos, sin sal y con el método permitido', () => {
    const steps = buildCookingSteps(
      [
        { group: 'proteina', food: 'Pechuga de pollo sin piel', grams: 120 },
        { group: 'cereal', food: 'Arroz blanco', grams: 100 },
      ],
      'a la plancha', // no permitido en este plan: se usa uno permitido
      { noAddedSalt: true, prohibited: [], cookingMethods: ['hervido'] },
    );
    expect(steps[0]).toMatch(/120 g de pechuga de pollo sin piel; 100 g de arroz blanco/);
    expect(steps.some((s) => /Retirá la piel y toda la grasa visible/.test(s))).toBe(true);
    expect(steps.some((s) => /^Herví pechuga de pollo sin piel solo en agua.*sin agregar sal/.test(s))).toBe(true);
    expect(steps.some((s) => /^Herví arroz blanco solo en agua/.test(s))).toBe(true);
    expect(steps.join(' ')).not.toMatch(/plancha|aceite|ajo|oregano|limón/i);
  });

  it('aviso fijo con las restricciones críticas de cocción', () => {
    expect(cookingRestrictions(RENAL)).toEqual(['Sin sal agregada', 'Solo hervido u horno', 'Sin frituras', 'Solo los ingredientes de tu plan']);
    expect(cookingRestrictions({ ...RENAL, cookingMethods: ['hervido', 'a la plancha', 'al horno'], prohibited: [] })[1]).toBe('Solo hervido, plancha u horno');
  });

  it('cada comida del plan queda con su preparación; la del profesional se respeta tal cual', () => {
    const withPro: NutritionistPlan = {
      ...RENAL,
      meals: RENAL.meals.map((m) => (m.id === 'm4' ? { ...m, cookingSteps: ['Hervir el pollo 20 minutos.', 'Servir con las verduras hervidas.'], cookingStepsSource: 'profesional' as const } : m)),
    };
    const full = withCookingSteps(withPro);
    for (const m of full.meals) {
      expect(m.cookingSteps?.length, m.label).toBeGreaterThan(1);
      expect(m.cookingSteps!.every((s) => s.trim().length > 10)).toBe(true);
    }
    expect(full.meals[3].cookingSteps).toEqual(['Hervir el pollo 20 minutos.', 'Servir con las verduras hervidas.']);
    expect(full.meals[1].cookingStepsSource).toBe('kcala');
    const day = generateDay({ ...full, id: 1 }, '2026-12-04', []);
    expect(dishCookingSteps(full, day.find((d) => d.mealId === 'm4')!)).toEqual(['Hervir el pollo 20 minutos.', 'Servir con las verduras hervidas.']);
  });

  it('la lectura de la indicación trae pasos para cada comida (y copia los del profesional)', () => {
    const r = parsePrescription({
      alimentosPermitidos: ['pollo', 'arroz'],
      comidas: [{ nombre: 'Almuerzo', componentes: [{ descripcion: 'Pollo', gramos: 120 }], preparacion: ['1. Hervir el pollo sin sal', '2) Desmenuzar'] }, { nombre: 'Cena', componentes: [{ descripcion: 'Arroz', gramos: 100 }] }],
    });
    expect(r.plan.meals[0]).toMatchObject({ cookingSteps: ['Hervir el pollo sin sal', 'Desmenuzar'], cookingStepsSource: 'profesional' });
    expect(r.plan.meals[1].cookingSteps?.some((s) => /Herví arroz solo en agua/.test(s))).toBe(true);
  });
});

describe('Los pasos viajan con el plan al familiar', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.profile.put({ id: 1, appMode: 'estandar' } as never);
  });

  it('enlace y archivo conservan cookingSteps (incluidos los del profesional) y la cocción permitida', async () => {
    const plan = withCookingSteps({ ...RENAL, meals: RENAL.meals.map((m) => (m.id === 'm1' ? { ...m, cookingSteps: ['Calentar la leche.'], cookingStepsSource: 'profesional' as const } : m)) });
    const pkg = buildClinicalShare(plan, []);
    expect(pkg.plan.cookingMethods).toEqual(['hervido', 'al horno']);
    for (const m of pkg.plan.meals) expect(m.cookingSteps?.length).toBeGreaterThan(0);
    const back = await decodeClinicalShare(await encodeClinicalShare(pkg));
    expect(back.plan.meals.map((m) => m.cookingSteps)).toEqual(plan.meals.map((m) => m.cookingSteps));
    expect(parseClinicalShare(JSON.parse(JSON.stringify(pkg))).plan.meals[0]).toMatchObject({ cookingSteps: ['Calentar la leche.'], cookingStepsSource: 'profesional' });

    await importClinicalShare(back);
    const saved = (await db.nutritionistPlans.toArray()).find((p) => p.active)!;
    expect(saved.meals[0].cookingSteps).toEqual(['Calentar la leche.']);
    expect(saved.meals.every((m) => (m.cookingSteps?.length ?? 0) > 0)).toBe(true);
  });

  it('un plan viejo sin pasos los recibe al compartirlo y al guardarlo', async () => {
    const pkg = buildClinicalShare(RENAL, []);
    expect(pkg.plan.meals.every((m) => m.cookingStepsSource === 'kcala' && (m.cookingSteps?.length ?? 0) > 1)).toBe(true);
    const id = await savePlan(RENAL);
    const saved = await db.nutritionistPlans.get(id);
    expect(saved?.meals.every((m) => (m.cookingSteps?.length ?? 0) > 1)).toBe(true);
  });

  it('una comida "a completar" no genera pasos con alimentos inventados', () => {
    const plan: NutritionistPlan = { ...RENAL, allowed: [], meals: [{ id: 'x', label: 'Cena', components: [{ group: 'otro', label: PLACEHOLDER_LABEL }] }] };
    const [d] = generateDay({ ...plan, id: 1 }, '2026-12-04', []);
    expect(d.items).toEqual([]);
    expect(dishCookingSteps(plan, d)).toEqual(['Completá esta comida con lo que indica tu profesional (Perfil → Ver / editar).']);
  });
});
