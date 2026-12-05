import { describe, expect, it } from 'vitest';
import { editDistance, normalizeText, scoreFoodMatch, searchFoods } from './foodSearch';
import { itemsFromAi, parseChunk, parseExpressText, splitPhrase } from './naturalLanguageParser';
import { stageForHour } from './helpers';
import { backupFileName, buildBackup, parseBackup, redactSecrets } from '../services/backupService';
import { creatinePending, dueReminders, type ReminderState } from '../services/reminders';
import { computeWeeklyShareStats } from '../services/weeklyShare';
import { scaleVisualPortion, VISUAL_PORTIONS } from '../data/visualPortions';
import { DEFAULT_REMINDERS, type FoodItem } from '../types/nutrition';

let nextId = 1;
const food = (name: string, calories: number, protein: number, carbs: number, fat: number, portions: [string, number][] = [], baseAmount = 100): FoodItem => ({
  id: nextId++,
  name,
  unitType: 'g',
  baseAmount,
  calories,
  protein,
  carbs,
  fat,
  portions: portions.map(([label, gramsOrMl], i) => ({ id: String(i), label, gramsOrMl })),
  source: 'manual',
  createdAt: 0,
});

const BASE = [
  food('Huevo entero', 78, 6.3, 0.6, 5.3, [['1 unidad mediana', 55]], 55),
  food('Pan francés / mignón', 265, 8.8, 54, 1.2, [['1 mignón / pancito', 50], ['2 rebanadas', 60]]),
  food('Carne vacuna magra (bife / nalga / cuadril cocido)', 195, 28.5, 0, 8.2, [['1 bife mediano', 180]]),
  food('Palta', 160, 2, 8.5, 14.7),
  food('Pechuga de pollo (cocida / a la plancha)', 165, 31, 0, 3.6, [['1/2 pechuga mediana', 150]]),
  food('Fideos / pasta (cocidos)', 158, 5.8, 30.9, 0.9),
  food('Yogur bebible descremado', 92, 6.8, 14, 0.8, [['1 vaso', 200]], 200),
  food('Proteína Whey', 120, 24, 3, 1.5, [['1 scoop', 30]], 30),
  food('Cerveza rubia', 43, 0.5, 3.6, 0, [], 100),
  food('Papa hervida / al horno', 87, 1.9, 20.1, 0.1, [['1 papa mediana', 150]]),
];
const names = (list: FoodItem[]) => list.map((f) => f.name);

describe('Buscador tolerante (sinónimos argentinos)', () => {
  it('normaliza tildes y mayúsculas', () => {
    expect(normalizeText('  PROTEÍNA   Whey ')).toBe('proteina whey');
  });
  it('ordena: exacta > empieza con > contiene > sinónimo > palabras', () => {
    expect(scoreFoodMatch('Palta', 'palta')).toBe(100);
    expect(scoreFoodMatch('Pan francés / mignón', 'pan')).toBe(80);
    expect(scoreFoodMatch('Pechuga de pollo (cocida / a la plancha)', 'pollo')).toBe(70);
    expect(scoreFoodMatch('Palta', 'aguacate')).toBe(60);
    expect(scoreFoodMatch('Fideos / pasta (cocidos)', 'pasta cocida')).toBe(60); // "pasta" es sinónimo de fideos
    expect(scoreFoodMatch('Pan francés / mignón', 'pan mignon')).toBe(40);
  });
  it('sinónimos: aguacate → palta, churrasco → carne vacuna, birra → cerveza, patata → papa, yogurt → yogur', () => {
    expect(names(searchFoods(BASE, 'aguacate'))[0]).toBe('Palta');
    expect(names(searchFoods(BASE, 'churrasco'))[0]).toMatch(/^Carne vacuna/);
    expect(names(searchFoods(BASE, 'birra'))[0]).toBe('Cerveza rubia');
    expect(names(searchFoods(BASE, 'patata'))[0]).toMatch(/^Papa/);
    expect(names(searchFoods(BASE, 'yogurt'))[0]).toMatch(/^Yogur/);
    expect(names(searchFoods(BASE, 'tallarines'))[0]).toMatch(/^Fideos/);
  });
  it('plurales y errores de tipeo', () => {
    expect(names(searchFoods(BASE, 'huevos'))[0]).toBe('Huevo entero');
    expect(names(searchFoods(BASE, 'proteina wey'))[0]).toBe('Proteína Whey');
    expect(names(searchFoods(BASE, 'pechga'))[0]).toMatch(/^Pechuga/);
    expect(editDistance('pechga', 'pechuga')).toBe(1);
  });
  it('sin coincidencias devuelve vacío y sin búsqueda devuelve todo', () => {
    expect(searchFoods(BASE, 'sushi')).toEqual([]);
    expect(searchFoods(BASE, '  ')).toHaveLength(BASE.length);
  });
});

describe('Carga Express offline', () => {
  it('divide por comas, "y" y "+", pero no "café con leche"', () => {
    expect(splitPhrase('2 huevos revueltos, 2 rodajas de pan lactal y un café con leche')).toEqual(['2 huevos revueltos', '2 rodajas de pan lactal', 'un café con leche']);
    expect(splitPhrase('pollo + 1 papa')).toEqual(['pollo', '1 papa']);
    expect(splitPhrase('2 huevos con 1 tostada')).toEqual(['2 huevos', '1 tostada']);
  });
  it('detecta cantidades en número y en palabras, y unidades', () => {
    expect(parseChunk('medio vaso de yogur')).toMatchObject({ quantity: 0.5, unit: 'vaso', foodText: 'yogur' });
    expect(parseChunk('un cuarto de pechuga')).toMatchObject({ quantity: 0.25, unit: null, foodText: 'pechuga' });
    expect(parseChunk('150g de pollo')).toMatchObject({ quantity: 150, unit: 'g', foodText: 'pollo' });
    expect(parseChunk('1,5 scoop de whey')).toMatchObject({ quantity: 1.5, unit: 'scoop', foodText: 'whey' });
    expect(parseChunk('tres fetas de queso')).toMatchObject({ quantity: 3, unit: 'feta', foodText: 'queso' });
  });
  it('arma los ítems con la base y porciones reales', () => {
    const items = parseExpressText('2 huevos revueltos, 2 rodajas de pan y un scoop de whey', BASE);
    expect(items.map((i) => i.food?.name)).toEqual(['Huevo entero', 'Pan francés / mignón', 'Proteína Whey']);
    expect(items.map((i) => i.grams)).toEqual([110, 60, 30]); // 2×55 g, 2 rebanadas = 60 g, 1 scoop = 30 g
    expect(items[0].calories).toBe(156);
    expect(items[2].protein).toBe(24);
  });
  it('lo que no está en la base queda marcado', () => {
    const [item] = parseExpressText('una porción de sushi', BASE);
    expect(item.source).toBe('sin-coincidencia');
    expect(item.calories).toBe(0);
  });
  it('respuesta de la IA: usa la base si coincide, si no los valores de la IA', () => {
    const items = itemsFromAi(
      {
        items: [
          { nombre: 'Huevo entero', cantidad: 2, unidad: 'unidad', gramosEstimados: 110, kcal: 150, proteinas: 13, carbohidratos: 1, grasas: 10 },
          { nombre: 'Café con leche', cantidad: 1, unidad: 'taza', gramosEstimados: 200, kcal: 80, proteinas: 4.5, carbohidratos: 7, grasas: 3.5 },
        ],
      },
      BASE,
    );
    expect(items[0]).toMatchObject({ source: 'base', calories: 156 });
    expect(items[1]).toMatchObject({ source: 'ia', calories: 80, grams: 200, food: null });
    expect(() => itemsFromAi({ nada: 1 }, BASE)).toThrow();
  });
});

describe('Respaldo .json', () => {
  const tables = {
    foods: [{ id: 1, name: 'Banana', calories: 89, baseAmount: 100 }],
    entries: [{ id: 1, date: '2026-12-01', stage: 'almuerzo', foodName: 'Banana', calories: 89 }],
    profile: [{ id: 1, weightKg: 75, heightCm: 175, geminiApiKey: 'AIzaSECRETO1234567890' }],
    workoutLogs: [{ id: 1, date: '2026-12-01', durationMin: 60, caloriesBurned: 400 }],
  };
  it('exporta con metadatos y SIN la API Key', () => {
    const b = buildBackup(tables, 60, new Date('2026-12-02T10:00:00Z'));
    expect(b).toMatchObject({ app: 'KCALA', schemaVersion: 60, exportedAt: '2026-12-02T10:00:00.000Z' });
    expect(JSON.stringify(b)).not.toContain('AIza');
    expect(backupFileName(new Date(2026, 11, 2))).toBe('kcala-respaldo-2026-12-02.json');
  });
  it('valida y resume antes de restaurar', () => {
    const { summary, backup } = parseBackup(JSON.stringify(buildBackup(tables, 60)));
    expect(summary.counts).toMatchObject({ comidas: 1, entrenos: 1, alimentos: 1 });
    expect(backup.data.profile![0].geminiApiKey).toBeUndefined();
  });
  it('acepta respaldos viejos de "nutri-app" (y les quita la clave)', () => {
    const legacy = { app: 'nutri-app', version: 2, exportedAt: '2026-11-01T00:00:00Z', ...tables };
    const { summary, backup } = parseBackup(JSON.stringify(legacy));
    expect(summary.legacy).toBe(true);
    expect(JSON.stringify(backup)).not.toContain('AIza');
  });
  it('rechaza archivos corruptos o ajenos con mensajes claros', () => {
    expect(() => parseBackup('{roto')).toThrow(/JSON válido/);
    expect(() => parseBackup(JSON.stringify({ app: 'otra' }))).toThrow(/no es un respaldo/);
    expect(() => parseBackup(JSON.stringify({ app: 'KCALA', data: { foods: [], entries: [] } }))).toThrow(/perfil/);
    const bad = buildBackup({ ...tables, entries: [{ date: 'ayer', calories: 'mucho' }] }, 60);
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/comidas.*fila 1/);
  });
  it('el reporte técnico oculta claves', () => {
    expect(redactSecrets('fetch https://x.com/v1?key=AIzaSyABCDEFGHIJKLMNOP falló')).not.toMatch(/AIzaSy|key=AIza/);
  });
});

describe('Recordatorios', () => {
  const base: ReminderState = {
    now: new Date(2026, 11, 2, 10, 0),
    settings: { creatine: { enabled: true, time: '09:00' }, water: { enabled: true, everyHours: 2, from: '09:00', to: '21:00' } },
    hasCreatine: true,
    creatineTakenToday: false,
    creatineNotifiedToday: false,
    waterTodayMl: 500,
    waterGoalMl: 2500,
    lastWaterTime: '07:30',
    lastWaterNotifiedMin: null,
  };
  it('creatina pendiente después de la hora, hasta marcarla', () => {
    expect(creatinePending(base)).toBe(true);
    expect(creatinePending({ ...base, now: new Date(2026, 11, 2, 8, 59) })).toBe(false);
    expect(creatinePending({ ...base, creatineTakenToday: true })).toBe(false);
  });
  it('avisa una vez por día de la creatina y cada N horas del agua', () => {
    expect(dueReminders(base).map((r) => r.id)).toEqual(['creatina', 'agua']);
    expect(dueReminders({ ...base, creatineNotifiedToday: true, lastWaterNotifiedMin: 9 * 60 }).map((r) => r.id)).toEqual([]);
    expect(dueReminders({ ...base, waterTodayMl: 2600, creatineNotifiedToday: true })).toEqual([]);
    expect(dueReminders({ ...base, now: new Date(2026, 11, 2, 22, 0), creatineNotifiedToday: true })).toEqual([]);
  });
  it('apagados por defecto', () => {
    expect(dueReminders({ ...base, settings: DEFAULT_REMINDERS })).toEqual([]);
  });
});

describe('Tarjeta semanal y porciones a ojo', () => {
  it('racha, promedios, entrenos y agua de los últimos 7 días', () => {
    const s = computeWeeklyShareStats({
      today: '2026-12-02',
      entries: [
        { date: '2026-12-02', calories: 2000, protein: 150 },
        { date: '2026-12-01', calories: 1500, protein: 100 },
        { date: '2026-12-01', calories: 700, protein: 40 },
        { date: '2026-11-30', calories: 2400, protein: 160 },
        { date: '2026-11-28', calories: 2600, protein: 120 },
        { date: '2026-11-20', calories: 9999, protein: 999 },
      ],
      workouts: [
        { date: '2026-12-01', durationMin: 60 },
        { date: '2026-11-29', durationMin: 45 },
        { date: '2026-11-25', durationMin: 30 },
      ],
      water: [
        { date: '2026-12-02', ml: 1500 },
        { date: '2026-11-27', ml: 2000 },
      ],
    });
    expect(s).toMatchObject({ streak: 3, daysLogged: 4, avgCalories: 2300, avgProtein: 143, workouts: 2, workoutMinutes: 105, waterLiters: 3.5 });
  });
  it('sin registro hoy, la racha cuenta desde ayer', () => {
    expect(computeWeeklyShareStats({ today: '2026-12-03', entries: [{ date: '2026-12-02', calories: 1, protein: 1 }], workouts: [], water: [] }).streak).toBe(1);
  });
  it('porciones a ojo: kcal coherentes con las macros y multiplicadores', () => {
    for (const p of VISUAL_PORTIONS) {
      const atwater = p.protein * 4 + p.carbs * 4 + p.fat * 9;
      expect(Math.abs(atwater - p.calories), p.label).toBeLessThanOrEqual(Math.max(6, p.calories * 0.1)); // USDA: factores específicos (maní/frutos secos)
    }
    const palma = VISUAL_PORTIONS.find((p) => p.id === 'palma-carne')!;
    expect(palma.grams).toBe(120);
    expect(scaleVisualPortion(palma, 1.5)).toMatchObject({ grams: 180, calories: 351 });
  });
});

describe('Accesos directos', () => {
  it('"Registrar comida" elige la etapa por la hora', () => {
    expect(stageForHour(new Date(2026, 0, 1, 8))).toBe('desayuno');
    expect(stageForHour(new Date(2026, 0, 1, 13))).toBe('almuerzo');
    expect(stageForHour(new Date(2026, 0, 1, 17, 30))).toBe('merienda');
    expect(stageForHour(new Date(2026, 0, 1, 22))).toBe('cena');
  });
});
