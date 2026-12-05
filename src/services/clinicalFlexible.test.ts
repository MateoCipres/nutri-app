import 'fake-indexeddb/auto';
import pkg from '../../package.json';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { PLACEHOLDER_LABEL, generateDay, isProhibited, parsePrescription, parseProhibited, rulesFromText } from './planGenerator';
import {
  CLINICAL_SHARE_PARAM,
  buildClinicalShare,
  clinicalShareUrl,
  decodeClinicalShare,
  encodeClinicalShare,
  friendlyImportError,
  importClinicalShare,
  parseClinicalShare,
} from './clinicalShare';
import { resolveGeminiApiKey } from '../db/seedData';
import { APP_VERSION_LABEL, shortVersion } from './appVersion';
import type { Medication, NutritionistPlan } from '../types/nutrition';

/** Un plan es "válido y editable" si tiene nombre y al menos una comida con al menos un componente con texto. */
function expectEditable(p: NutritionistPlan) {
  expect(p.name.trim()).not.toBe('');
  expect(p.meals.length).toBeGreaterThan(0);
  for (const m of p.meals) {
    expect(m.label.trim()).not.toBe('');
    expect(m.components.length).toBeGreaterThan(0);
    for (const c of m.components) expect(c.label.trim()).not.toBe('');
  }
  // Se puede generar el menú del día sin romperse.
  expect(() => generateDay({ ...p, id: 1 }, '2026-12-04', [])).not.toThrow();
}

describe('Parser clínico flexible: nunca rechaza una indicación real', () => {
  it('(a) sólo lista de permitidos y prohibidos, sin horarios ni comidas → plantilla de 4 comidas que los respeta', () => {
    const r = parsePrescription({
      nombrePlan: 'Indicaciones Dra. Pérez',
      diagnostico: null,
      limites: null,
      alimentosPermitidos: ['pollo sin piel', 'merluza', 'arroz', 'zapallo', 'manzana', 'pera', 'leche descremada'],
      alimentosProhibidos: ['embutidos', 'fiambres', 'quesos duros', 'carnes rojas', 'banana'],
      comidas: [],
    });
    expectEditable(r.plan);
    expect(r.usedTemplate).toBe(true);
    expect(r.notice).toMatch(/sólo con los alimentos permitidos/);
    expect(r.plan.meals.map((m) => m.label)).toEqual(['Desayuno', 'Almuerzo', 'Merienda', 'Cena']);
    expect(r.plan.allowed).toContain('merluza');
    // Las proteínas de la plantilla salen de los permitidos y nunca de un prohibido.
    const almuerzo = r.plan.meals[1];
    expect(almuerzo.components.find((c) => c.group === 'proteina')?.options).toEqual(['Pollo sin piel', 'Merluza']);
    // Sólo alimentos de la lista: nada de pan, aceite ni infusión que la indicación no nombró.
    const groups = new Set(r.plan.meals.flatMap((m) => m.components.map((c) => c.group)));
    expect([...groups].sort()).toEqual(['cereal', 'fruta', 'lacteo', 'proteina', 'verdura']);
    const terms = parseProhibited(r.plan.prohibited);
    for (const dish of generateDay({ ...r.plan, id: 1 }, '2026-12-04', [])) {
      for (const item of dish.items) expect(isProhibited(item.food, [], terms), item.food).toBe(false);
      expect(dish.items.some((i) => /banana|vacuna|cerdo/i.test(i.food))).toBe(false);
    }
    // Sin cantidades inventadas.
    expect(r.plan.meals.flatMap((m) => m.components).every((c) => c.grams == null && c.ml == null)).toBe(true);
  });

  it('(b) indicaciones generales hiposódicas / renales en un párrafo → reglas detectadas y plantilla editable', () => {
    const r = parsePrescription({
      nombrePlan: 'Dieta renal',
      indicacionesGenerales:
        'Dieta hiposódica estricta, cocinar sin sal. Restringir líquidos a 1,2 litros por día. Sodio hasta 2000 mg de sodio diarios. ' +
        'Evitar: embutidos, caldos en cubo, quesos duros y enlatados. Limitar frutas ricas en potasio.',
    });
    expectEditable(r.plan);
    expect(r.usedTemplate).toBe(true);
    expect(r.plan.noAddedSalt).toBe(true);
    expect(r.plan.maxLiquidsMl).toBe(1200);
    expect(r.plan.sodiumMg).toBe(2000);
    expect(r.plan.prohibited).toEqual(expect.arrayContaining(['embutidos', 'caldos en cubo', 'quesos duros', 'enlatados']));
    expect(r.plan.notes).toMatch(/Restringir líquidos/);
    // Sin alimentos permitidos no se inventa ninguno: las 4 comidas quedan "a completar".
    expect(r.plan.meals.flatMap((m) => m.components.map((c) => c.label))).toEqual(Array(4).fill(PLACEHOLDER_LABEL));
    expect(r.notice).toMatch(/A completar/);
    // El mismo párrafo como texto suelto (Gemini no devolvió JSON) tampoco se rechaza.
    const fromText = parsePrescription('Dieta hiposódica. Evitar fiambres y embutidos.');
    expectEditable(fromText.plan);
    expect(fromText.plan.noAddedSalt).toBe(true);
    expect(fromText.plan.prohibited).toEqual(expect.arrayContaining(['fiambres', 'embutidos']));
  });

  it('(c) respuesta parcial de Gemini (campos faltantes, tipos cambiados, comidas vacías) → plan válido sin error', () => {
    const r = parsePrescription(
      '```json\n' +
        JSON.stringify({
          comidas: [
            { nombre: 'Almuerzo', hora: '13:00', componentes: [{ descripcion: 'Pollo 120 g' }, 'Puré de zapallo 200 gr', { descripcion: '' }, null] },
            { nombre: 'Cena', componentes: [] },
            { nombre: 'Desayuno' },
          ],
          alimentosProhibidos: 'fiambres, embutidos; manteca',
          limites: { sinSalAgregada: 'true', liquidosMaxMl: 'x' },
        }) +
        '\n```',
    );
    expectEditable(r.plan);
    expect(r.plan.meals.map((m) => m.label)).toEqual(['Almuerzo', 'Cena', 'Desayuno']);
    expect(r.plan.meals[0].components).toEqual([
      { group: 'proteina', label: 'Pollo 120 g', grams: 120 },
      { group: 'verdura', label: 'Puré de zapallo 200 gr', grams: 200 },
    ]);
    // Las comidas que vinieron vacías no se rellenan con nada inventado (no hay lista de permitidos): quedan a completar.
    expect(r.plan.meals[1].components).toEqual([{ group: 'otro', label: PLACEHOLDER_LABEL }]);
    expect(r.plan.meals[2].components).toEqual([{ group: 'otro', label: PLACEHOLDER_LABEL }]);
    expect(r.plan.prohibited).toEqual(['fiambres', 'embutidos', 'manteca']);
    expect(r.plan.noAddedSalt).toBe(true);
    expect(r.plan.maxLiquidsMl).toBeUndefined();
    expect(r.usedTemplate).toBe(true);
  });

  it('una lectura vacía o rota también termina en la revisión editable (nunca en un error)', () => {
    for (const raw of [null, undefined, {}, '', 'no se lee nada', { comidas: 'x' }, [1, 2]]) {
      const r = parsePrescription(raw);
      expectEditable(r.plan);
      expect(r.notice).toBeTruthy();
    }
  });

  it('si la indicación ya trae las comidas, no se inventa nada', () => {
    const r = parsePrescription({
      comidas: [{ nombre: 'Almuerzo', componentes: [{ grupo: 'proteina', descripcion: 'Carne magra', gramos: 120 }] }],
    });
    expect(r.usedTemplate).toBe(false);
    expect(r.notice).toBeUndefined();
    expect(r.plan.meals).toHaveLength(1);
  });

  it('lee topes de un texto: litros, ml y sodio', () => {
    expect(rulesFromText('Tomar líquidos hasta 800 ml por día').maxLiquidsMl).toBe(800);
    expect(rulesFromText('Agua: 1.5 litros').maxLiquidsMl).toBe(1500);
    expect(rulesFromText('dieta normal').noAddedSalt).toBe(false);
  });
});

// ---------------------------------------------------------------------------

const PLAN: NutritionistPlan = {
  id: 7,
  name: 'Plan renal del abuelo',
  diagnosis: 'Insuficiencia renal',
  noAddedSalt: true,
  maxLiquidsMl: 1200,
  prohibited: ['embutidos', 'banana'],
  allowed: ['pollo'],
  meals: [
    { id: 'm1', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Leche descremada', ml: 200 }] },
    { id: 'm2', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Pollo o pescado', grams: 120 }] },
  ],
  notes: 'Pesar las porciones.',
  active: true,
  createdAt: 1,
  updatedAt: 1,
};
const MEDS: Medication[] = [
  { id: 1, name: 'Enalapril', dose: '10 mg', times: ['20:00', '08:00'], notify: true, active: true, createdAt: 1 },
  { id: 2, name: 'Viejo', dose: '1', times: ['09:00'], notify: true, active: false, createdAt: 1 },
];
const SECRET = 'AIzaSyD-FAKE-KEY-0123456789abcdefghijklm';

describe('Plan listo para un familiar (sin API Key)', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.profile.put({ id: 1, geminiApiKey: SECRET, appMode: 'estandar' } as never);
  });

  it('el paquete lleva sólo plan + medicamentos activos, nunca la API Key aunque venga pegada al objeto', async () => {
    const polluted = { ...PLAN, geminiApiKey: SECRET, apiKey: SECRET } as NutritionistPlan;
    const pkg = buildClinicalShare(polluted, MEDS);
    const json = JSON.stringify(pkg);
    expect(json).not.toContain(SECRET);
    expect(json).not.toMatch(/apiKey|geminiApiKey|AIza/i);
    expect(Object.keys(pkg).sort()).toEqual(['kind', 'medications', 'plan', 'tolerance', 'v']);
    expect(pkg.medications).toEqual([{ name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: true }]);
    expect(pkg.plan).not.toHaveProperty('id');
    const code = await encodeClinicalShare(pkg);
    const url = clinicalShareUrl('https://kcala.app', code);
    expect(url).toContain(`?${CLINICAL_SHARE_PARAM}=`);
    expect(url).not.toContain(SECRET);
    expect(url.length).toBeLessThan(4000);
  });

  it('ida y vuelta por enlace (código solo o URL completa)', async () => {
    const pkg = buildClinicalShare(PLAN, MEDS);
    const code = await encodeClinicalShare(pkg);
    expect(await decodeClinicalShare(code)).toEqual(pkg);
    expect(await decodeClinicalShare(clinicalShareUrl('https://x.app', code))).toEqual(pkg);
    await expect(decodeClinicalShare('zzzz')).rejects.toThrow(/enlace del plan/);
    await expect(decodeClinicalShare('')).rejects.toThrow(/enlace del plan/);
  });

  it('rechaza archivos que no son un plan, con un mensaje sin tecnicismos', () => {
    expect(() => parseClinicalShare({ foo: 1 })).toThrow(/no es un plan de KCALA/);
    expect(() => parseClinicalShare({ kind: 'kcala-plan-clinico', plan: { meals: [] } })).toThrow(/no tiene comidas/);
    expect(friendlyImportError(new DOMException('x', 'QuotaExceededError'))).toMatch(/No se pudo guardar el plan/);
  });

  it('importar activa Dieta Recetada, guarda plan + medicamentos y no toca la clave ni los datos previos', async () => {
    const oldPlanId = (await db.nutritionistPlans.add({ ...PLAN, id: undefined, name: 'Plan anterior', createdAt: 0 })) as number;
    await db.medications.add({ name: 'Enalapril', dose: '10 mg', times: ['07:00'], notify: false, active: true, createdAt: 0 });
    await db.medicationLogs.add({ medicationId: 1, date: '2026-12-01', time: '07:00', status: 'tomado', updatedAt: 0 });
    await db.entries.add({ date: '2026-12-01', stage: 'almuerzo', foodName: 'Histórico', calories: 300 } as never);

    const pkg = await decodeClinicalShare(await encodeClinicalShare(buildClinicalShare(PLAN, MEDS)));
    const res = await importClinicalShare(pkg, 1000);
    expect(res).toMatchObject({ medsAdded: 0, medsUpdated: 1 });

    const profile = await db.profile.get(1);
    expect(profile?.appMode).toBe('recetada');
    expect(profile?.geminiApiKey).toBe(SECRET); // la clave del celular que recibe (si tuviera) no se toca
    expect(resolveGeminiApiKey({})).toBeUndefined(); // y sin clave propia no hay ninguna "de fábrica"

    const plans = await db.nutritionistPlans.toArray();
    expect(plans).toHaveLength(2);
    expect(plans.find((p) => p.id === oldPlanId)?.active).toBe(false); // el anterior queda en el historial
    const active = plans.find((p) => p.active)!;
    expect(active.name).toBe('Plan renal del abuelo');
    expect(active.meals).toHaveLength(2);
    expect(active.allowed).toEqual(['pollo']);

    const meds = await db.medications.toArray();
    expect(meds).toHaveLength(1);
    expect(meds[0]).toMatchObject({ name: 'Enalapril', times: ['08:00', '20:00'], notify: true, active: true });
    expect(await db.medicationLogs.count()).toBe(1);
    expect(await db.entries.count()).toBe(1);
  });

  it('importar en un celular sin clave funciona igual', async () => {
    await db.profile.put({ id: 1, appMode: 'estandar' } as never);
    await importClinicalShare(buildClinicalShare(PLAN, MEDS));
    expect((await db.profile.get(1))?.appMode).toBe('recetada');
    expect(await db.medications.count()).toBe(1);
  });
});

describe('Versión visible', () => {
  it('muestra app y base de datos', () => {
    expect(shortVersion('11.1.0')).toBe('v11.1');
    expect(shortVersion('11.1.2')).toBe('v11.1.2');
    // La etiqueta sigue a package.json (subir la versión no rompe esta prueba).
    expect(APP_VERSION_LABEL).toBe(`KCALA • ${shortVersion(pkg.version)} • DB v15`);
  });
});
