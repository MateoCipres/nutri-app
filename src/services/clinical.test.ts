import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  FOOD_OPTIONS,
  classifyGroup,
  generateDay,
  ideasFor,
  isGenericLabel,
  isProhibited,
  parseProhibited,
  planFromAi,
  swapDish,
} from './planGenerator';
import {
  buildClinicalSummary,
  daySchedule,
  dietCompliance,
  dueMedicationAlerts,
  medicationCompliance,
  normalizeTimes,
  saveMedication,
  setMedicationStatus,
  toMin,
} from './medications';
import type { Medication, NutritionistPlan, PlanDish } from '../types/nutrition';
import { shiftDateKey } from '../utils/helpers';

// v11.1: el generador sólo usa alimentos de la indicación; la rotación sale de esta lista de permitidos.
const ALLOWED = [
  'Pechuga de pollo', 'Merluza', 'Lomo de cerdo', 'Carne vacuna magra', 'Pescado blanco', 'Pavo', 'Abadejo',
  'Zapallo', 'Zanahoria', 'Brócoli', 'Chauchas', 'Manzana', 'Pera', 'Naranja', 'Durazno',
];
const plan = (prohibited: string[], extra: Partial<NutritionistPlan> = {}): NutritionistPlan => ({
  name: 'Plan renal',
  noAddedSalt: true,
  maxLiquidsMl: 1500,
  prohibited,
  allowed: ALLOWED,
  meals: [
    { id: 'd', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Leche', ml: 200 }, { group: 'pan', label: 'Pan', grams: 40 }] },
    { id: 'c1', label: 'Colación', time: '10:30', components: [{ group: 'fruta', label: 'Fruta', grams: 150 }] },
    {
      id: 'a',
      label: 'Almuerzo',
      time: '13:00',
      components: [
        { group: 'proteina', label: 'Carne magra', grams: 120 },
        { group: 'cereal', label: 'Fideos o arroz cocidos', grams: 150 },
        { group: 'verdura', label: 'Verduras cocidas', grams: 200 },
        { group: 'aceite', label: 'Aceite', grams: 10 },
      ],
    },
    {
      id: 'c',
      label: 'Cena',
      time: '21:00',
      components: [
        { group: 'proteina', label: 'Pollo o pescado', grams: 120, options: ['Pollo', 'Merluza', 'Carne vacuna'] },
        { group: 'verdura', label: 'Verduras', grams: 250 },
      ],
    },
  ],
  active: true,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

const PROHIBITED = ['Carnes rojas', 'Harinas', 'Cítricos', 'Lácteos enteros', 'Fritos', 'Sal'];

describe('Prohibiciones', () => {
  const p = parseProhibited(PROHIBITED);
  it('reconoce plurales, tildes y etiquetas', () => {
    expect(isProhibited('Carne vacuna magra', ['vacuna', 'carne roja'], p)).toBe(true);
    expect(isProhibited('Fideos secos', ['fideo', 'harina'], p)).toBe(true);
    expect(isProhibited('Naranja', ['naranja', 'citrico'], p)).toBe(true);
    expect(isProhibited('Pechuga de pollo', ['pollo', 'carne blanca'], p)).toBe(false);
    expect(isProhibited('Leche descremada', ['leche', 'lacteo', 'descremado'], p)).toBe(false);
    expect(isProhibited('Salmón', ['pescado'], p)).toBe(false); // "sal" no es "salmón"
    expect(isProhibited('Tostadas de arroz', ['arroz', 'sin gluten'], parseProhibited(['gluten']))).toBe(false);
    expect(isProhibited('Pan francés', ['pan', 'gluten'], parseProhibited(['panes']))).toBe(true);
  });
  it('clasifica componentes escritos a mano', () => {
    expect(classifyGroup('Carne magra 120 g')).toBe('proteina');
    expect(classifyGroup('Fideos cocidos')).toBe('cereal');
    expect(classifyGroup('Aceite de oliva')).toBe('aceite');
    expect(classifyGroup('Yogur')).toBe('lacteo');
  });
});

describe('Generador del menú diario', () => {
  const allNames = (dishes: PlanDish[]) => dishes.flatMap((d) => d.items.map((i) => i.food));
  const forbiddenNames = new Set(
    Object.values(FOOD_OPTIONS)
      .flat()
      .filter((f) => isProhibited(f.name, f.tags, parseProhibited(PROHIBITED)))
      .map((f) => f.name),
  );

  it('60 días seguidos: 0 alimentos prohibidos y gramos exactos del plan', () => {
    const p = plan(PROHIBITED);
    const history: PlanDish[][] = [];
    for (let i = 0; i < 60; i++) {
      const day = generateDay(p, shiftDateKey('2026-12-01', i), history);
      for (const name of allNames(day)) expect(forbiddenNames.has(name), name).toBe(false);
      expect(allNames(day)).not.toContain('Carne vacuna'); // opción explícita del profesional, pero prohibida
      expect(day.every((d) => !/frit/i.test(d.name))).toBe(true);
      const almuerzo = day.find((d) => d.mealId === 'a')!;
      expect(almuerzo.items.map((x) => x.grams)).toEqual([120, 150, 200, 10]);
      expect(day.find((d) => d.mealId === 'd')!.items[0].ml).toBe(200);
      expect(day).toHaveLength(4);
      history.push(day);
    }
  });

  it('rota respecto de los últimos 3 días', () => {
    const p = plan([]);
    const history: PlanDish[][] = [];
    for (let i = 0; i < 20; i++) {
      const day = generateDay(p, shiftDateKey('2026-12-01', i), history);
      const prot = day.find((d) => d.mealId === 'a')!.items[0].food;
      const last3 = history.slice(-3).flatMap((d) => d.flatMap((x) => x.items.map((y) => y.food)));
      // Hay 7 proteínas permitidas: siempre existe una que no se usó en los últimos 3 días.
      expect(last3).not.toContain(prot);
      history.push(day);
    }
  });

  it('el mismo día genera el mismo menú (no cambia al recargar)', () => {
    const p = plan(PROHIBITED);
    expect(generateDay(p, '2026-12-03', [])).toEqual(generateDay(p, '2026-12-03', []));
  });

  it('"Cambiar plato" da otro plato, también sin prohibidos', () => {
    const p = plan(PROHIBITED);
    const day = generateDay(p, '2026-12-03', []);
    const cur = day.find((d) => d.mealId === 'a')!;
    const next = swapDish(p, p.meals[2], cur, day, []);
    expect(next.items[0].food).not.toBe(cur.items[0].food);
    expect(next.items.map((x) => x.grams)).toEqual([120, 150, 200, 10]);
    for (const name of allNames([next])) expect(forbiddenNames.has(name)).toBe(false);
  });

  it('respeta el alimento puntual que indicó el profesional y rota sólo lo genérico', () => {
    const p = plan([]);
    p.meals[0].components = [{ group: 'lacteo', label: 'Leche descremada', ml: 200 }, { group: 'pan', label: 'Pan sin sal', grams: 40 }];
    for (let i = 0; i < 10; i++) {
      const des = generateDay(p, shiftDateKey('2026-12-01', i), []).find((d) => d.mealId === 'd')!;
      expect(des.items.map((x) => x.food)).toEqual(['Leche descremada', 'Pan sin sal']);
    }
    expect(isGenericLabel('Verduras cocidas')).toBe(true);
    expect(isGenericLabel('Carne magra')).toBe(true);
    expect(isGenericLabel('Leche descremada')).toBe(false);
    const cereals = new Set<string>();
    for (let i = 0; i < 12; i++) cereals.add(generateDay(p, shiftDateKey('2026-12-01', i), []).find((d) => d.mealId === 'a')!.items[1].food);
    expect([...cereals].sort()).toEqual(['Arroz cocidos', 'Fideos']); // "Fideos o arroz cocidos": sólo esas dos
  });

  it('si todo un grupo está prohibido, se omite (no inventa reemplazos)', () => {
    const p = plan(['fruta', 'manzana', 'pera', 'banana', 'cítricos', 'durazno', 'frutillas', 'kiwi']);
    const col = generateDay(p, '2026-12-03', []).find((d) => d.mealId === 'c1')!;
    expect(col.items).toHaveLength(0);
  });

  it('sin sal agregada: el consejo lo recuerda; ideas distintas entre sí', () => {
    const p = plan([]);
    const day = generateDay(p, '2026-12-03', []);
    expect(day.find((d) => d.mealId === 'a')!.tip).toMatch(/Sin sal agregada/);
    const ideas = ideasFor(p, p.meals[2], 3, 1);
    expect(new Set(ideas.map((i) => i.name)).size).toBe(3);
  });
});

describe('Lectura de la indicación (JSON de Gemini)', () => {
  it('normaliza el JSON a un plan editable', () => {
    const p = planFromAi({
      nombrePlan: 'Dieta hiposódica',
      diagnostico: 'Hipertensión',
      limites: { sodioMg: '1500', sinSalAgregada: true, liquidosMaxMl: 1500 },
      alimentosProhibidos: ['Embutidos', ' ', 'Fiambres'],
      comidas: [
        { nombre: 'Almuerzo', hora: '13:00', componentes: [{ grupo: 'xx', descripcion: 'Carne magra', gramos: 120, opciones: ['pollo', 'pescado'] }, { descripcion: '' }] },
        { nombre: 'Vacía', componentes: [] },
      ],
    });
    expect(p.name).toBe('Dieta hiposódica');
    expect(p.sodiumMg).toBe(1500);
    expect(p.noAddedSalt).toBe(true);
    expect(p.prohibited).toEqual(['Embutidos', 'Fiambres']);
    expect(p.meals).toHaveLength(1);
    expect(p.meals[0].components[0]).toEqual({ group: 'proteina', label: 'Carne magra', grams: 120, options: ['pollo', 'pescado'] });
    expect(planFromAi(null).meals).toEqual([]);
  });
});

const med = (over: Partial<Medication> = {}): Medication => ({
  id: 1,
  name: 'Enalapril',
  dose: '1 comprimido 10 mg',
  times: ['20:00', '08:00', '08:00', '25:00'],
  notify: true,
  active: true,
  createdAt: new Date(2026, 11, 1, 7).getTime(),
  ...over,
});

describe('Agenda de medicación', () => {
  it('normaliza horarios y ordena la agenda', () => {
    expect(normalizeTimes(['20:00', '08:00', '08:00', '25:00', ' 7:00'])).toEqual(['08:00', '20:00']);
    const items = daySchedule([med(), med({ id: 2, name: 'Aspirina', times: ['13:00'] })], [], '2026-12-03', toMin('14:00'), '2026-12-03');
    expect(items.map((i) => `${i.time} ${i.medication.name} ${i.status} ${i.late}`)).toEqual([
      '08:00 Enalapril pendiente true',
      '13:00 Aspirina pendiente true',
      '20:00 Enalapril pendiente false',
    ]);
  });

  it('avisa sólo dentro de las 2 h posteriores y con aviso activo', () => {
    const items = daySchedule([med(), med({ id: 3, name: 'Sin aviso', times: ['08:00'], notify: false })], [], '2026-12-03', toMin('09:30'), '2026-12-03');
    expect(dueMedicationAlerts(items, toMin('09:30')).map((i) => i.medication.name)).toEqual(['Enalapril']);
    expect(dueMedicationAlerts(items, toMin('10:01'))).toHaveLength(0);
    expect(dueMedicationAlerts(items, toMin('07:59'))).toHaveLength(0);
  });

  it('cumplimiento: tomadas sobre programadas (hoy sólo las que ya pasaron)', () => {
    const logs = [
      { medicationId: 1, date: '2026-12-02', time: '08:00', status: 'tomado' as const, updatedAt: 0 },
      { medicationId: 1, date: '2026-12-02', time: '20:00', status: 'omitido' as const, updatedAt: 0 },
      { medicationId: 1, date: '2026-12-03', time: '08:00', status: 'tomado' as const, updatedAt: 0 },
    ];
    const c = medicationCompliance([med()], logs, '2026-12-02', '2026-12-03', '2026-12-03', toMin('12:00'));
    expect(c).toEqual({ scheduled: 3, taken: 2, skipped: 1, pct: 67 });
  });

  it('resumen para el médico', () => {
    const p = plan([]);
    const day = generateDay(p, '2026-12-03', []);
    day[0].eatenAt = '08:10';
    day[2].eatenAt = '13:15';
    expect(dietCompliance([{ date: '2026-12-03', planId: 1, dishes: day }], '2026-11-27', '2026-12-03').pct).toBe(50);
    const text = buildClinicalSummary({
      days: 7,
      today: '2026-12-03',
      nowMin: toMin('22:00'),
      plan: p,
      planDays: [{ date: '2026-12-03', planId: 1, dishes: day }],
      meds: [med()],
      medLogs: [{ medicationId: 1, date: '2026-12-03', time: '20:00', status: 'omitido', updatedAt: 0 }],
      weights: [
        { date: '2026-11-28', weightKg: 80.4 },
        { date: '2026-12-03', weightKg: 79.6 },
      ],
      wellbeing: [{ date: '2026-12-02', feeling: 'molestia', note: 'Acidez a la noche', createdAt: 1 }],
    });
    expect(text).toContain('Cumplimiento de la dieta: 50% (2 de 4 comidas)');
    expect(text).toContain('omitida: 03/12 20:00');
    expect(text).toContain('80,4 kg (28/11) → 79,6 kg (03/12), -0,8 kg');
    expect(text).toContain('Molestia digestiva): Acidez a la noche');
    expect(text).toContain('no reemplaza la consulta médica');
  });
});

describe('Registro y marcado de medicación (Dexie real, sin condiciones de carrera)', () => {
  beforeEach(async () => {
    await db.medications.clear();
    await db.medicationLogs.clear();
  });

  it('guarda el medicamento con horarios limpios y valida', async () => {
    const id = await saveMedication({ name: ' Levotiroxina ', dose: '75 mcg', times: ['07:00', '07:00'], notify: true, active: true });
    const m = await db.medications.get(id);
    expect(m?.name).toBe('Levotiroxina');
    expect(m?.times).toEqual(['07:00']);
    await expect(saveMedication({ name: 'X', dose: '', times: [], notify: false, active: true })).rejects.toThrow(/horario/);
  });

  it('10 toques simultáneos sobre la misma toma dejan un único registro', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => setMedicationStatus(1, '2026-12-03', '08:00', i % 2 ? 'omitido' : 'tomado', '08:05')));
    expect(await db.medicationLogs.count()).toBe(1);
  });

  it('Tomado → Omitido → Pendiente actualiza el mismo registro y lo borra', async () => {
    await setMedicationStatus(1, '2026-12-03', '08:00', 'tomado', '08:07');
    const first = await db.medicationLogs.toArray();
    expect(first).toHaveLength(1);
    expect(first[0].takenAt).toBe('08:07');
    await setMedicationStatus(1, '2026-12-03', '08:00', 'omitido');
    const second = await db.medicationLogs.toArray();
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(first[0].id);
    expect(second[0].status).toBe('omitido');
    expect(second[0].takenAt).toBeUndefined();
    await setMedicationStatus(1, '2026-12-03', '20:00', 'tomado', '20:01'); // otra toma del mismo día: registro aparte
    expect(await db.medicationLogs.count()).toBe(2);
    await setMedicationStatus(1, '2026-12-03', '08:00', null);
    expect((await db.medicationLogs.toArray()).map((l) => l.time)).toEqual(['20:00']);
  });
});
