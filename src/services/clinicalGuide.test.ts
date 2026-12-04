import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { classifyGroup, dishCookingSteps, generateDay, isProhibited, parsePrescription, parseProhibited } from './planGenerator';
import { buildClinicalShare, decodeClinicalShare, encodeClinicalShare, importClinicalShare, parseClinicalShare } from './clinicalShare';
import { canEat } from './clinicalTools';
import { fluidGoal, guideBest, guideLookup, splitFoods } from './foodGuide';
import { inList } from './foodMatch';
import type { NutritionistPlan, PlanDish } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';

/**
 * Guía clínica renal "matricial": tabla de 9 grupos (Mejor elección / Con moderación — Con cuidado / Limitar o evitar),
 * 4 reglas generales arriba y "Tus indicaciones personales" abajo, sin menú de comidas.
 * La respuesta de Gemini (temperatura 0) se arma con los ítems de la guía tal como figuran en el pedido; las reglas generales
 * se resumen. Gemini, además, puso los 2 litros en el campo de máximo: el texto "2 LITROS MINIMO" manda.
 */
const GUIDE_RESPONSE = {
  nombrePlan: 'Guía de alimentación — Enfermedad renal crónica',
  diagnostico: 'Enfermedad renal crónica',
  limites: { sodioMg: null, sinSalAgregada: true, liquidosMaxMl: 2000, liquidosMinMl: null },
  alimentosProhibidos: [],
  alimentosPermitidos: [],
  metodosCoccion: [],
  reemplazos: [],
  procesamiento: [],
  reglasGenerales: [
    'Cociná sin sal y usá los condimentos de "Mejor elección".',
    'Porción chica de carne: del tamaño de la palma de la mano.',
    'Evitá los productos envasados, enlatados y los fiambres.',
    'Seguí tus indicaciones personales de líquidos, potasio y fósforo.',
  ],
  porcionProteina: 'porción chica, tamaño de la palma de la mano',
  condimentosPermitidos: ['limón', 'vinagre', 'ajo', 'cebolla', 'perejil', 'orégano', 'pimentón', 'comino', 'laurel', 'ají molido'],
  guiaPorGrupos: [
    {
      grupo: 'Verduras y hortalizas',
      mejorEleccion: ['zapallito', 'zanahoria', 'cebolla'],
      conModeracion: [{ alimento: 'papa/batata', condicion: 'cortar en trozos chicos, remojar y hervir en abundante agua que se descarta si el potasio está alto' }],
      evitar: [],
    },
    { grupo: 'Frutas', mejorEleccion: ['manzana', 'pera'], conModeracion: [], evitar: [] },
    {
      grupo: 'Carnes, pescados y huevos',
      mejorEleccion: ['pollo sin piel', 'pescado', 'carne vacuna magra', 'cerdo magro', 'huevo'],
      conModeracion: [],
      evitar: [
        { alimento: 'fiambres', motivo: 'tienen sodio y fósforo' },
        { alimento: 'embutidos', motivo: 'tienen sodio y fósforo' },
      ],
    },
    {
      grupo: 'Lácteos',
      mejorEleccion: [],
      conModeracion: [{ alimento: 'Lácteos', condicion: 'hasta 1 porción por día' }],
      evitar: [{ alimento: 'quesos duros/fundidos', motivo: 'tienen fósforo y sodio' }],
    },
    {
      grupo: 'Legumbres, frutos secos y semillas',
      mejorEleccion: [],
      conModeracion: [{ alimento: 'Legumbres', condicion: 'remojalas y descartá el agua de cocción, cuentan como proteína del día' }],
      evitar: [],
    },
    { grupo: 'Cereales, pan y pastas', mejorEleccion: ['arroz blanco', 'fideos', 'polenta'], conModeracion: [], evitar: [] },
    { grupo: 'Grasas y aceites', mejorEleccion: ['aceite de oliva/girasol'], conModeracion: [], evitar: [{ alimento: 'frituras', motivo: null }] },
    { grupo: 'Bebidas', mejorEleccion: [], conModeracion: [], evitar: [{ alimento: 'gaseosas cola', motivo: 'tienen fósforo' }] },
    {
      grupo: 'Sal, condimentos y envasados',
      mejorEleccion: ['limón', 'vinagre', 'ajo', 'perejil', 'orégano', 'pimentón', 'comino', 'laurel', 'ají molido'],
      conModeracion: [],
      evitar: [
        { alimento: 'caldos en cubo', motivo: 'tienen sodio' },
        { alimento: 'sal light', motivo: 'tiene potasio' },
        { alimento: 'sustitutos de sal con potasio', motivo: 'tienen potasio' },
        { alimento: 'enlatados', motivo: 'tienen sodio' },
      ],
    },
  ],
  indicacionesPersonales: { liquidos: 'Líquidos por día: 2 LITROS MINIMO', potasio: 'sin restriccion', fosforo: 'sin restriccion', proximoControl: 'en 3 meses', otras: [] },
  comidas: [],
  plantillaArmada: false,
  notas: null,
};

const { plan: GUIDE } = parsePrescription(GUIDE_RESPONSE);
const BEST = guideBest(GUIDE);
/** Condimentos y agregados que NO están en la guía: nunca pueden aparecer en un paso. */
const FOREIGN_SEASONINGS = /pimienta|nuez moscada|soja|mostaza|ketchup|mayonesa|romero|albahaca|curry|provenzal|tomillo|jengibre|caldo en polvo|salsa/;

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Lectura de la guía por grupos', () => {
  it('"2 LITROS MINIMO" es una meta mínima, no un tope (aunque Gemini lo haya puesto en el máximo)', () => {
    expect(GUIDE.fluidTargetType).toBe('min');
    expect(GUIDE.minLiquidsMl).toBe(2000);
    expect(GUIDE.maxLiquidsMl).toBeUndefined();
    expect(fluidGoal(GUIDE)).toEqual({ type: 'min', ml: 2000 });
    // También desde el texto suelto de la receta, y "máximo" sigue siendo tope.
    expect(fluidGoal(parsePrescription({ nombrePlan: 'X', notas: 'Líquidos por día: 2 LITROS MINIMO.' }).plan)).toEqual({ type: 'min', ml: 2000 });
    expect(fluidGoal(parsePrescription({ nombrePlan: 'X', notas: 'Restringir líquidos: máximo 1 litro por día.' }).plan)).toEqual({ type: 'max', ml: 1000 });
    expect(fluidGoal(parsePrescription({ nombrePlan: 'X', limites: { liquidosMinMl: 1500 } }).plan)).toEqual({ type: 'min', ml: 1500 });
  });

  it('guarda la tabla, las reglas generales y las indicaciones personales tal cual', () => {
    expect(GUIDE.foodGuide).toHaveLength(9);
    expect(GUIDE.generalRules).toHaveLength(4);
    expect(GUIDE.personal).toEqual({ liquidsText: 'Líquidos por día: 2 LITROS MINIMO', potassium: 'sin-restriccion', phosphorus: 'sin-restriccion', nextControl: 'en 3 meses' });
    expect(GUIDE.proteinPortion).toBe('porción chica, tamaño de la palma de la mano');
  });

  it('sal light → evitar; legumbres → con moderación con descarte del agua; lácteos → hasta 1 porción', () => {
    expect(guideLookup(GUIDE, 'sal light')).toMatchObject({ level: 'avoid', group: 'Sal, condimentos y envasados', detail: 'tiene potasio' });
    expect(isProhibited('sal light', [], parseProhibited(GUIDE.prohibited))).toBe(true);
    const leg = guideLookup(GUIDE, 'lentejas', classifyGroup('lentejas'))!;
    expect(leg).toMatchObject({ level: 'moderation', group: 'Legumbres, frutos secos y semillas' });
    expect(leg.detail).toBe('remojalas y descartá el agua de cocción, cuentan como proteína del día');
    expect(GUIDE.processingRules).toEqual(
      expect.arrayContaining([expect.objectContaining({ foods: ['Legumbres'], soak: true, boilDiscard: true }), expect.objectContaining({ foods: ['papa', 'batata'], smallCuts: true, soak: true, boilDiscard: true })]),
    );
    expect(guideLookup(GUIDE, 'leche descremada', 'lacteo')).toMatchObject({ level: 'moderation', detail: 'hasta 1 porción por día' });
    // Lo "Con moderación" y lo "Limitar o evitar" no entran en la lista blanca.
    for (const f of GUIDE.allowed ?? []) expect(guideLookup(GUIDE, f, classifyGroup(f))?.level, f).toBe('allowed');
    expect(GUIDE.allowed).not.toContain('papa');
    expect(GUIDE.allowedSeasonings).toEqual(['limón', 'vinagre', 'ajo', 'cebolla', 'perejil', 'orégano', 'pimentón', 'comino', 'laurel', 'ají molido']);
  });

  it('separa ítems compuestos sin inventar palabras', () => {
    expect(splitFoods('quesos duros/fundidos')).toEqual(['quesos duros', 'quesos fundidos']);
    expect(splitFoods('papa/batata')).toEqual(['papa', 'batata']);
    expect(splitFoods('aceite de oliva/girasol')).toEqual(['aceite de oliva', 'aceite de girasol']);
  });
});

describe('Platos del día: 100 % "Mejor elección"', () => {
  const plan = { ...GUIDE, id: 1 };
  const days: PlanDish[][] = [];
  for (let k = 0; k < 21; k++) days.push(generateDay(plan, shiftDateKey('2026-12-04', k), days));

  it('sin menú en la receta arma Desayuno, Almuerzo, Merienda y Cena', () => {
    expect(GUIDE.meals.map((m) => m.label)).toEqual(['Desayuno', 'Almuerzo', 'Merienda', 'Cena']);
  });

  it('cada alimento de cada plato es de "Mejor elección": nada con moderación, nada a evitar, nada externo', () => {
    const terms = parseProhibited(GUIDE.prohibited);
    const seen = new Set<string>();
    for (const d of days.flat())
      for (const i of d.items) {
        seen.add(i.food.toLowerCase());
        expect(inList(i.food, BEST), `${i.food} no está en "Mejor elección"`).toBe(true);
        expect(guideLookup(GUIDE, i.food, i.group)?.level, i.food).toBe('allowed');
        expect(isProhibited(i.food, [], terms), `${i.food} está para evitar`).toBe(false);
        expect(i.food).not.toMatch(/papa|batata|lenteja|poroto|garbanzo|legumbre|leche|yogur|queso/i);
      }
    // Usa la variedad de la guía (proteínas, cereales, verduras, frutas y aceite).
    for (const f of ['pollo sin piel', 'arroz blanco', 'zapallito', 'manzana', 'aceite de oliva']) expect(seen.has(f), f).toBe(true);
    // Almuerzo y cena: proteína + cereal + verdura + aceite.
    const lunch = days[0].find((d) => d.mealLabel === 'Almuerzo')!;
    expect(lunch.items.map((i) => i.group)).toEqual(['proteina', 'cereal', 'verdura', 'aceite']);
  });

  it('los pasos usan SOLO los condimentos de "Mejor elección" (ajo, limón, orégano…) y la porción del tamaño de la palma', () => {
    for (const d of days.flat()) {
      const steps = dishCookingSteps(plan, d);
      const text = steps.join(' ');
      expect(text, d.name).not.toMatch(FOREIGN_SEASONINGS);
      if (d.items.some((i) => i.group === 'proteina')) {
        expect(text).toMatch(/condimentá solo con limón, vinagre, ajo, cebolla, perejil, orégano, pimentón, comino, laurel u ají molido \(lo que permite tu guía\)/);
        const prot = d.items.find((i) => i.group === 'proteina')!.food.toLowerCase();
        expect(steps).toContain(`Separá una porción de ${prot}: porción chica, tamaño de la palma de la mano.`);
        expect(text).toMatch(/sin sal; si querés/);
      }
    }
  });

  it('si Gemini repite en "permitidos" algo "Con moderación" o "a evitar", igual queda fuera de los platos', () => {
    const { plan: noisy } = parsePrescription({ ...GUIDE_RESPONSE, alimentosPermitidos: ['papa', 'lentejas', 'leche descremada', 'fiambres', 'pollo sin piel'] });
    expect(noisy.allowed).toContain('pollo sin piel');
    for (const f of ['papa', 'lentejas', 'leche descremada', 'fiambres']) expect(noisy.allowed, f).not.toContain(f);
    const ds: PlanDish[][] = [];
    for (let k = 0; k < 14; k++) ds.push(generateDay({ ...noisy, id: 1 }, shiftDateKey('2026-12-04', k), ds));
    for (const i of ds.flat().flatMap((d) => d.items)) expect(i.food).not.toMatch(/papa|lenteja|leche|fiambre/i);
  });

  it('lo "Con moderación" entra sólo si la persona lo activa, y con la condición exacta del médico', () => {
    const on = { ...plan, includeModeration: true };
    const more: PlanDish[][] = [];
    for (let k = 0; k < 30; k++) more.push(generateDay(on, shiftDateKey('2026-12-04', k), more));
    const withTuber = more.flat().filter((d) => d.items.some((i) => /papa|batata/i.test(i.food)));
    expect(withTuber.length).toBeGreaterThan(0);
    const steps = dishCookingSteps(on, withTuber[0]).join('\n');
    expect(steps).toMatch(/Condición de tu médico para (papa|batata): cortar en trozos chicos, remojar y hervir en abundante agua que se descarta si el potasio está alto\./);
    expect(steps).toMatch(/Tirá TODA el agua de cocción/);
  });
});

describe('¿Puede comer esto? — 4 niveles de la guía', () => {
  it('🟢 Mejor elección: muestra el grupo', () => {
    const r = canEat('pollo sin piel', GUIDE)!;
    expect(r.status).toBe('permitido');
    expect(r.title).toBe('Mejor elección (permitido)');
    expect(r.details).toContain('Grupo: Carnes, pescados y huevos.');
    expect(canEat('orégano', GUIDE)!.details).toContain('Condimento permitido por tu guía.');
  });

  it('🟠 Con moderación / Con cuidado: la condición exacta', () => {
    const lacteo = canEat('yogur', GUIDE)!;
    expect(lacteo.status).toBe('moderacion');
    expect(lacteo.title).toBe('Con moderación / Con cuidado');
    expect(lacteo.details[0]).toBe('Hasta 1 porción por día.');
    const leg = canEat('lentejas', GUIDE)!;
    expect(leg.details[0]).toBe('Remojalas y descartá el agua de cocción, cuentan como proteína del día.');
    expect(leg.details).toContain('Preparación: con remojo previo (tirando esa agua), hervido en abundante agua y descartando el agua de cocción.');
  });

  it('🔴 Limitar o evitar: el motivo clínico', () => {
    const sal = canEat('sal light', GUIDE)!;
    expect(sal.status).toBe('prohibido');
    expect(sal.title).toBe('Limitar o evitar');
    expect(sal.details[0]).toBe('Evitar: tiene potasio.');
    expect(canEat('fiambres', GUIDE)!.details[0]).toBe('Evitar: tienen sodio y fósforo.');
    expect(canEat('frituras', GUIDE)!.details[0]).toBe('Figura en "Limitar o evitar" de tu guía ("frituras").');
  });

  it('🟡 No figura en la guía', () => {
    const r = canEat('palta', GUIDE)!;
    expect(r.status).toBe('no-figura');
    expect(r.title).toBe('No figura en la guía');
    expect(r.details[0]).toMatch(/No lo agregues sin consultar al médico/);
  });
});

describe('Compartir con un familiar', () => {
  it('la guía, los líquidos mínimos y las indicaciones personales viajan intactos, sin API Key', async () => {
    const pkg = buildClinicalShare({ ...GUIDE, id: 2, includeModeration: true, geminiApiKey: 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00' } as NutritionistPlan, []);
    expect(JSON.stringify(pkg)).not.toMatch(/AIza|apiKey/i);
    for (const back of [await decodeClinicalShare(await encodeClinicalShare(pkg)), parseClinicalShare(JSON.parse(JSON.stringify(pkg)))]) {
      expect(back.plan.foodGuide).toEqual(GUIDE.foodGuide);
      expect(back.plan.generalRules).toEqual(GUIDE.generalRules);
      expect(back.plan.personal).toEqual(GUIDE.personal);
      expect(back.plan.allowedSeasonings).toEqual(GUIDE.allowedSeasonings);
      expect(back.plan.proteinPortion).toBe(GUIDE.proteinPortion);
      expect(back.plan.includeModeration).toBe(true);
      expect(fluidGoal(back.plan)).toEqual({ type: 'min', ml: 2000 });
    }
    const res = await importClinicalShare(pkg);
    const saved = (await db.nutritionistPlans.get(res.planId))!;
    expect(saved.foodGuide).toEqual(GUIDE.foodGuide);
    expect(fluidGoal(saved)).toEqual({ type: 'min', ml: 2000 });
    expect(JSON.stringify(saved)).not.toMatch(/AIza/);
  });
});
