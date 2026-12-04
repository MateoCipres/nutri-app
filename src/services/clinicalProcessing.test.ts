import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { dishCookingSteps, generateDay, ideasFor, parsePrescription, swapDish } from './planGenerator';
import { buildClinicalShare, decodeClinicalShare, encodeClinicalShare, importClinicalShare, parseClinicalShare } from './clinicalShare';
import { canEat } from './clinicalTools';
import { processingAlert, processingFor, processingRulesFromText } from './processing';
import type { NutritionistPlan, PlanDish } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';

/**
 * Dieta renal / baja en potasio: procesamiento obligatorio indicado por el médico (pelar, semillas, cortes chicos, remojo,
 * hervir en abundante agua tirando el agua, segundo hervor). Siempre de la receta: nunca inventado.
 */

// Respuesta de Gemini (temperatura 0) para una indicación renal.
const GEMINI_RENAL = {
  nombrePlan: 'Dieta renal baja en potasio',
  diagnostico: 'Enfermedad renal crónica',
  limites: { sodioMg: null, sinSalAgregada: true, liquidosMaxMl: 1000 },
  alimentosProhibidos: ['banana', 'embutidos', 'caldos'],
  alimentosPermitidos: ['papa', 'batata', 'tomate', 'pechuga de pollo', 'merluza', 'manzana', 'arroz blanco'],
  metodosCoccion: [],
  procesamiento: [
    {
      alimentos: ['papa', 'batata'],
      pelar: true,
      quitarSemillas: false,
      cortesChicos: true,
      remojo: true,
      horasRemojo: 8,
      hervirDescartarAgua: true,
      dobleHervor: true,
      evitarCoccion: ['al vapor', 'al horno', 'microondas'],
      texto: 'Papa y batata: pelar, cortar en cubos chicos, remojo 8 h, hervir en abundante agua, descartar el agua y volver a hervir en agua limpia',
    },
    { alimentos: ['tomate'], pelar: true, quitarSemillas: true, texto: 'Tomate pelado y sin semillas' },
  ],
  comidas: [
    { nombre: 'Almuerzo', hora: '13:00', componentes: [{ grupo: 'proteina', descripcion: 'Pechuga de pollo', gramos: 120 }, { grupo: 'cereal', descripcion: 'Papa o batata', gramos: 150, opciones: ['papa', 'batata'] }, { grupo: 'verdura', descripcion: 'Tomate', gramos: 80 }] },
    { nombre: 'Cena', hora: '21:00', componentes: [{ grupo: 'proteina', descripcion: 'Merluza', gramos: 120 }, { grupo: 'cereal', descripcion: 'Arroz blanco', gramos: 100 }] },
    { nombre: 'Merienda', hora: '17:00', componentes: [{ grupo: 'fruta', descripcion: 'Manzana', gramos: 150 }] },
  ],
  plantillaArmada: false,
};

const { plan: RENAL } = parsePrescription(GEMINI_RENAL);

/** Cada mención de caldos/sopas/salsas/vapor/horno tiene que ser una prohibición, nunca una sugerencia. */
function expectNoBadSuggestion(steps: string[], where: string) {
  for (const st of steps) {
    if (/vapor|al horno|microondas/i.test(st)) expect(st, `${where}: sugiere una cocción prohibida`).toMatch(/^No cocines/);
    if (/caldo|sopa|salsa/i.test(st)) expect(st, `${where}: reutiliza el agua`).toMatch(/^Tirá TODA el agua de cocción: no la reutilices/);
  }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Lectura de la receta renal', () => {
  it('las reglas de Gemini se guardan tal cual en processingRules', () => {
    expect(RENAL.processingRules).toEqual([
      {
        foods: ['papa', 'batata'],
        peel: true,
        smallCuts: true,
        soak: true,
        soakHours: 8,
        boilDiscard: true,
        doubleBoil: true,
        avoidMethods: ['al vapor', 'al horno'],
        avoidMicrowave: true,
        text: 'Papa y batata: pelar, cortar en cubos chicos, remojo 8 h, hervir en abundante agua, descartar el agua y volver a hervir en agua limpia',
      },
      { foods: ['tomate'], peel: true, removeSeeds: true, text: 'Tomate pelado y sin semillas' },
    ]);
    // La regla de la papa no limita la cocción de TODO el plan (el pollo puede ir a la plancha o al horno).
    expect(RENAL.cookingMethods).toBeUndefined();
  });

  it('sin la lista estructurada, las reglas se leen del texto de la indicación', () => {
    const { plan } = parsePrescription({
      nombrePlan: 'Renal',
      alimentosPermitidos: ['papa', 'tomate', 'acelga'],
      notas:
        'Papas: pelar, cortar en cubos chicos, dejar en remojo 12 horas; hervir en abundante agua y descartar el agua de cocción; volver a hervir en agua limpia. Tomate pelado y sin semillas. No cocinar la acelga al vapor.',
    });
    const rules = plan.processingRules!;
    expect(rules[0]).toMatchObject({ foods: ['papas'], peel: true, smallCuts: true, soak: true, soakHours: 12, boilDiscard: true, doubleBoil: true });
    expect(rules[1]).toMatchObject({ foods: ['tomate'], peel: true, removeSeeds: true });
    expect(rules[2]).toMatchObject({ foods: ['acelga'], avoidMethods: ['al vapor'] });
    // Las oraciones de procesamiento no se toman como límite general de cocción.
    expect(plan.cookingMethods).toBeUndefined();
  });

  it('nunca inventa una regla: sin técnica o sin alimento nombrado no hay procesamiento', () => {
    expect(processingRulesFromText('Dieta hiposódica. Comer verduras cocidas. Hervir el pollo.')).toEqual([]);
    expect(processingRulesFromText('Descartar el agua de cocción.')).toEqual([]);
    expect(parsePrescription({ nombrePlan: 'X', alimentosPermitidos: ['papa'] }).plan.processingRules).toBeUndefined();
  });
});

describe('Paso a paso obligatorio en Hoy y Recetas', () => {
  const plan = { ...RENAL, id: 1 };
  const days: PlanDish[][] = [];
  for (let k = 0; k < 20; k++) days.push(generateDay(plan, shiftDateKey('2026-12-04', k), days));
  const lunch = plan.meals.find((m) => m.label === 'Almuerzo')!;
  const dishes = [...days.flat(), ...ideasFor(plan, lunch, 3, 1), swapDish(plan, lunch, days[0][0], days[0], days)];

  it('papa / batata: pelar, cubos chicos, remojo, hervir en abundante agua sin sal, tirar el agua y segundo hervor, en ese orden', () => {
    const withTuber = dishes.filter((d) => d.items.some((i) => /papa|batata/i.test(i.food)));
    expect(withTuber.length).toBeGreaterThan(0);
    for (const d of withTuber) {
      const steps = dishCookingSteps(plan, d);
      const tuber = d.items.find((i) => /papa|batata/i.test(i.food))!.food.toLowerCase();
      const idx = (re: RegExp) => steps.findIndex((s) => re.test(s));
      const peel = idx(new RegExp(`^Pelá completamente ${tuber} y cortá en cubos chicos`));
      const soak = idx(new RegExp(`^Dejá ${tuber} en remojo en abundante agua durante 8 horas`));
      const boil = idx(new RegExp(`^Herví ${tuber} en abundante agua sin sal hasta ablandar\\.$`));
      const discard = idx(/^Tirá TODA el agua de cocción: no la reutilices \(no sirve para sopas, salsas, purés ni caldos\)\.$/);
      const second = idx(new RegExp(`^Volvé a hervir ${tuber} en agua limpia sin sal y tirá también esa agua\\.$`));
      expect([peel, soak, boil, discard, second].every((x) => x >= 0), `${d.name}: falta un paso del protocolo\n${steps.join('\n')}`).toBe(true);
      expect(peel < soak && soak < boil && boil < discard && discard < second).toBe(true);
      expect(steps.some((s) => /^No cocines .* al vapor, al horno ni en microondas/.test(s))).toBe(true);
      expectNoBadSuggestion(steps, d.name);
      // El plato nunca se nombra con una cocción que el médico prohíbe para la papa.
      expect(d.name).not.toMatch(/vapor|horno/);
      expect(d.method).not.toMatch(/vapor|horno/);
    }
  });

  it('tomate: pelado por completo y sin semillas, nunca "crudo con piel"', () => {
    const withTomato = dishes.filter((d) => d.items.some((i) => /tomate/i.test(i.food)));
    expect(withTomato.length).toBeGreaterThan(0);
    for (const d of withTomato) {
      const steps = dishCookingSteps(plan, d);
      expect(steps).toContain('Pelá completamente tomate y quitá todas las semillas (indicación de tu médico).');
      expect(steps.join(' ')).not.toMatch(/servilo crudo/);
      expectNoBadSuggestion(steps, d.name);
    }
  });

  it('sin regla para el alimento, los pasos son los de siempre (no se agrega procesamiento por cuenta de KCALA)', () => {
    const dinner = dishes.find((d) => d.mealLabel === 'Cena')!;
    const steps = dishCookingSteps(plan, dinner).join(' ');
    expect(steps).not.toMatch(/remojo|Tirá TODA el agua|semillas/);
    expect(processingAlert(plan, dinner.items)).toBeNull();
  });

  it('etiqueta visible en la comida que lo requiere', () => {
    const d = dishes.find((x) => x.mealLabel === 'Almuerzo')!;
    const alert = processingAlert(plan, d.items)!;
    expect(alert.label).toBe('⚠️ Requiere procesamiento especial (descartar agua de cocción / doble hervor / pelar y quitar semillas / cortar chico / remojo previo)');
    expect(alert.foods).toHaveLength(2);
    const onlyTomato = processingAlert(plan, [{ food: 'Tomate', group: 'verdura' }])!;
    expect(onlyTomato.label).toBe('⚠️ Requiere procesamiento especial (pelar y quitar semillas)');
  });

  it('las comidas guardadas (para compartir) también llevan el protocolo', () => {
    const steps = RENAL.meals.find((m) => m.label === 'Almuerzo')!.cookingSteps!;
    expect(steps.join('\n')).toMatch(/Pelá completamente papa o batata y cortá en cubos chicos/);
    expect(steps.join('\n')).toMatch(/Tirá TODA el agua de cocción/);
    expect(steps.join('\n')).toMatch(/quitá todas las semillas/);
    expectNoBadSuggestion(steps, 'Almuerzo guardado');
  });

  it('si los pasos del profesional no mencionan el protocolo, se antepone; si ya lo dicen, no se repite', () => {
    const d = dishes.find((x) => x.mealLabel === 'Almuerzo' && x.items.some((i) => /papa/i.test(i.food)))!;
    const withProf = (cookingSteps: string[]): NutritionistPlan => ({ ...plan, meals: plan.meals.map((m) => (m.id === d.mealId ? { ...m, cookingSteps, cookingStepsSource: 'profesional' as const } : m)) });
    const missing = dishCookingSteps(withProf(['Hacer puré con la papa.']), d);
    expect(missing[0]).toMatch(/^Pelá completamente papa/);
    expect(missing).toContain('Tirá TODA el agua de cocción: no la reutilices (no sirve para sopas, salsas, purés ni caldos).');
    expect(missing[missing.length - 1]).toBe('Hacer puré con la papa.');
    const full = [
      'Pelar la papa y cortarla en cubos chicos; remojo 8 h.',
      'Hervir en abundante agua y tirar el agua de cocción. Volver a hervir en agua limpia.',
      'Pelar el tomate y quitarle las semillas.',
    ];
    expect(dishCookingSteps(withProf(full), d)).toEqual(full);
  });
});

describe('¿Puede comer esto? — 🟠 Permitido SOLO con procesamiento especial', () => {
  it('muestra exactamente qué hacerle antes de servirlo', () => {
    const papa = canEat('papa', RENAL)!;
    expect(papa.status).toBe('procesamiento');
    expect(papa.title).toBe('Permitido SOLO con procesamiento especial');
    expect(papa.details[0]).toBe(
      'Permitido únicamente pelado, cortado chico, con remojo previo de 8 horas (tirando esa agua), hervido en abundante agua y descartando el agua de cocción, con un segundo hervor en agua limpia (también descartada).',
    );
    expect(papa.details).toContain('Nunca al vapor, al horno ni en microondas.');
    expect(papa.details).toContain('No reutilices el agua de cocción para sopas, salsas, purés ni caldos.');
    expect(papa.details.join(' ')).toContain('Almuerzo: 150 g');
    expect(canEat('tomate', RENAL)!.details[0]).toBe('Permitido únicamente pelado, sin semillas.');
  });

  it('el ejemplo de la indicación: pelado, cortado chico, hervido y descartando el agua', () => {
    const plan: NutritionistPlan = { ...RENAL, processingRules: [{ foods: ['zanahoria'], peel: true, smallCuts: true, boilDiscard: true }], allowed: ['zanahoria'] };
    expect(canEat('zanahorias', plan)!.details[0]).toBe('Permitido únicamente pelado, cortado chico, hervido en abundante agua y descartando el agua de cocción.');
  });

  it('los otros estados no cambian: prohibido sigue en rojo, sin regla es verde y lo que no figura, amarillo', () => {
    expect(canEat('banana', RENAL)!.status).toBe('prohibido');
    expect(canEat('caldo de verdura', RENAL)!.status).toBe('prohibido');
    expect(canEat('pechuga de pollo', RENAL)!.status).toBe('permitido');
    expect(canEat('palta', RENAL)!.status).toBe('no-figura');
    // Una regla por grupo ("verduras") no autoriza por sí sola una verdura que no está en la receta.
    const grupo: NutritionistPlan = { ...RENAL, processingRules: [{ foods: ['verduras'], boilDiscard: true }] };
    expect(canEat('espinaca', grupo)!.status).toBe('no-figura');
    expect(canEat('tomate', grupo)!.status).toBe('procesamiento');
    expect(processingFor(grupo, 'Papa', 'cereal')).toMatchObject({ boilDiscard: true });
    expect(processingFor(grupo, 'Manzana', 'fruta')).toBeNull();
  });
});

describe('Compartir con un familiar', () => {
  it('processingRules y los pasos con el protocolo viajan en el link y el .json, sin API Key', async () => {
    const pkg = buildClinicalShare({ ...RENAL, id: 3, geminiApiKey: 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00' } as NutritionistPlan, []);
    const json = JSON.stringify(pkg);
    expect(json).not.toMatch(/AIza|apiKey/i);
    for (const back of [await decodeClinicalShare(await encodeClinicalShare(pkg)), parseClinicalShare(JSON.parse(json))]) {
      expect(back.plan.processingRules).toEqual(RENAL.processingRules);
      expect(back.plan.meals.find((m) => m.label === 'Almuerzo')!.cookingSteps!.join(' ')).toMatch(/Tirá TODA el agua de cocción/);
      expect(processingAlert(back.plan, [{ food: 'papa', group: 'cereal' }])!.label).toMatch(/descartar agua de cocción/);
      expect(canEat('papa', { ...back.plan, active: true, createdAt: 0, updatedAt: 0 })!.status).toBe('procesamiento');
    }
    const res = await importClinicalShare(pkg);
    const saved = (await db.nutritionistPlans.get(res.planId))!;
    expect(saved.processingRules).toEqual(RENAL.processingRules);
    expect(JSON.stringify(saved)).not.toMatch(/AIza/);
  });

  it('descarta reglas mal formadas (sin alimentos o sin ninguna técnica) y cocciones desconocidas', () => {
    const pkg = buildClinicalShare(RENAL, []);
    const raw = JSON.parse(JSON.stringify(pkg));
    raw.plan.processingRules = [{ foods: [], peel: true }, { foods: ['papa'] }, { foods: ['papa'], boilDiscard: true, avoidMethods: ['frito', 'al vapor'], peel: 'sí' }];
    expect(parseClinicalShare(raw).plan.processingRules).toEqual([{ foods: ['papa'], boilDiscard: true, avoidMethods: ['al vapor'] }]);
  });
});
