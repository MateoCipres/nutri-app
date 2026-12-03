import { db } from '../db/database';
import type { MealEntry, MealStage } from '../types/nutrition';

/**
 * Modo "Fuera de casa / Domingos y eventos": combos de volumen limpio que se consiguen en Argentina
 * sin cocinar ni batidos (kiosco, panadería, estación de servicio, rotisería, asado familiar, cafetería).
 * Valores por porción tomados de tablas (ARGENFOODS / USDA FoodData Central); los totales se suman de los ítems.
 */

export type OnTheGoPlace = 'kiosco' | 'panaderia' | 'estacion' | 'rotiseria' | 'asado' | 'cafeteria';

export const PLACE_LABELS: Record<OnTheGoPlace, string> = {
  kiosco: 'Kiosco',
  panaderia: 'Panadería',
  estacion: 'Estación de servicio',
  rotiseria: 'Rotisería',
  asado: 'Asado / reunión',
  cafeteria: 'Cafetería',
};

export interface OnTheGoItem {
  name: string;
  /** Porción legible ("1 mediana", "2 unidades"). */
  portion: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

export interface OnTheGoCombo {
  id: string;
  name: string;
  places: OnTheGoPlace[];
  items: OnTheGoItem[];
  tip: string;
}

const i = (name: string, portion: string, grams: number, calories: number, protein: number, carbs: number, fat: number, fiber: number): OnTheGoItem => ({
  name,
  portion,
  grams,
  calories,
  protein,
  carbs,
  fat,
  fiber,
});

export const ITEMS = {
  mani50: i('Maní tostado sin sal', '1 paquete chico (50 g)', 50, 293, 12.2, 10.7, 24.9, 4.2),
  mani30: i('Maní tostado sin sal', '1 puñado (30 g)', 30, 176, 7.3, 6.4, 14.9, 2.5),
  banana: i('Banana', '1 mediana', 120, 107, 1.3, 27.4, 0.4, 3.1),
  yogurEntero: i('Yogur entero natural', '1 pote (190 g)', 190, 116, 6.7, 8.9, 6.3, 0),
  yogurProteico: i('Yogur alto en proteínas', '1 pote (160 g)', 160, 130, 16, 11, 2.5, 0),
  empanadaCarne: i('Empanada de carne al horno', '1 unidad', 90, 260, 10, 26, 13, 1.5),
  empanadaPollo: i('Empanada de pollo al horno', '1 unidad', 90, 230, 11, 25, 9.5, 1.2),
  panArabe: i('Pan árabe', '1 unidad (60 g)', 60, 165, 5.5, 33.4, 0.7, 1.3),
  pollo: i('Pechuga de pollo cocida', '100 g', 100, 165, 31, 0, 3.6, 0),
  peceto: i('Peceto cocido', '100 g', 100, 166, 29, 0, 5.2, 0),
  palta: i('Palta', '1/4 mediana (50 g)', 50, 80, 1, 4.3, 7.3, 3.4),
  huevoDuro: i('Huevo duro', '1 unidad', 50, 78, 6.3, 0.6, 5.3, 0),
  colita: i('Colita de cuadril (asado, sin grasa visible)', '200 g cocido', 200, 380, 54, 0, 17, 0),
  batata: i('Batata asada', '200 g', 200, 180, 4, 41.4, 0.3, 6.6),
  papa: i('Papa al horno', '200 g', 200, 186, 5, 42, 0.2, 4.4),
  ensalada: i('Ensalada mixta con 1 cda. de aceite', '1 plato (200 g)', 210, 128, 1.8, 8, 10.3, 3),
  revueltos: i('Huevos revueltos', '2 huevos', 100, 180, 12.5, 1.5, 13.5, 0),
  tostadas: i('Tostadas de pan francés', '2 rodajas (50 g)', 50, 135, 4.5, 28, 0.6, 1.2),
  tostado: i('Tostado de jamón y queso', '1 unidad', 130, 370, 19, 36, 16, 1.5),
  cafeConLeche: i('Café con leche (leche entera)', '1 taza (250 ml)', 250, 125, 6.5, 9.5, 6.8, 0),
  polloSpiedo: i('Pollo al spiedo sin piel', '1/4 trasero (200 g)', 200, 410, 54, 0, 19.4, 0),
  barraProteica: i('Barra proteica', '1 unidad (45 g)', 45, 170, 15, 17, 5, 3),
} satisfies Record<string, OnTheGoItem>;

export const ON_THE_GO_COMBOS: OnTheGoCombo[] = [
  {
    id: 'mani-banana-yogur',
    name: 'Maní + banana + yogur entero',
    places: ['kiosco', 'estacion'],
    items: [ITEMS.mani50, ITEMS.banana, ITEMS.yogurEntero],
    tip: 'El combo más denso en kcal sin cocinar: ideal para reemplazar el batido de volumen.',
  },
  {
    id: 'yogur-proteico-banana-mani',
    name: 'Yogur proteico + banana + puñado de maní',
    places: ['kiosco', 'estacion'],
    items: [ITEMS.yogurProteico, ITEMS.banana, ITEMS.mani30],
    tip: 'Más proteína por kcal: buena opción si te falta proteína más que calorías.',
  },
  {
    id: 'sandwich-pollo-palta-huevo',
    name: 'Sándwich de pollo en pan árabe con palta y huevo duro',
    places: ['panaderia', 'rotiseria'],
    items: [ITEMS.panArabe, ITEMS.pollo, ITEMS.palta, ITEMS.huevoDuro],
    tip: 'Pedilo sin mayonesa; la palta ya aporta la grasa buena.',
  },
  {
    id: 'sandwich-peceto-palta',
    name: 'Sándwich de peceto en pan árabe con palta',
    places: ['panaderia', 'rotiseria'],
    items: [ITEMS.panArabe, ITEMS.peceto, ITEMS.palta],
    tip: 'Peceto o lomo: los cortes más magros de la fiambrería.',
  },
  {
    id: 'empanadas-mix',
    name: '3 empanadas al horno (2 de carne + 1 de pollo)',
    places: ['rotiseria', 'asado'],
    items: [ITEMS.empanadaCarne, ITEMS.empanadaCarne, ITEMS.empanadaPollo],
    tip: 'Siempre al horno, nunca fritas: la fritura suma ~80 kcal de grasa por unidad.',
  },
  {
    id: 'empanadas-pollo',
    name: '2 empanadas de pollo al horno',
    places: ['rotiseria', 'asado'],
    items: [ITEMS.empanadaPollo, ITEMS.empanadaPollo],
    tip: 'Para completar una comida chica sin pasarte.',
  },
  {
    id: 'asado-magro',
    name: 'Asado magro + batata + ensalada',
    places: ['asado'],
    items: [ITEMS.colita, ITEMS.batata, ITEMS.ensalada],
    tip: 'Colita, peceto o bife angosto sin la grasa visible; los achuras y chorizos suman mucha grasa.',
  },
  {
    id: 'spiedo-papas',
    name: 'Pollo al spiedo sin piel + papas al horno',
    places: ['rotiseria'],
    items: [ITEMS.polloSpiedo, ITEMS.papa],
    tip: 'Sacale la piel: ahorrás ~100 kcal de grasa por porción.',
  },
  {
    id: 'revueltos-tostadas',
    name: 'Huevos revueltos con tostadas + café con leche',
    places: ['cafeteria'],
    items: [ITEMS.revueltos, ITEMS.tostadas, ITEMS.cafeConLeche],
    tip: 'Desayuno o merienda de cafetería con buena proteína.',
  },
  {
    id: 'tostado-cafe',
    name: 'Tostado de jamón y queso + café con leche',
    places: ['cafeteria', 'panaderia'],
    items: [ITEMS.tostado, ITEMS.cafeConLeche],
    tip: 'Pedí el tostado "natural" (sin manteca en el pan).',
  },
  {
    id: 'barra-banana',
    name: 'Barra proteica + banana',
    places: ['kiosco', 'estacion'],
    items: [ITEMS.barraProteica, ITEMS.banana],
    tip: 'Para salir del paso entre comidas.',
  },
];

export interface ComboTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function comboTotals(c: Pick<OnTheGoCombo, 'items'>): ComboTotals {
  const t = c.items.reduce((a, x) => ({ calories: a.calories + x.calories, protein: a.protein + x.protein, carbs: a.carbs + x.carbs, fat: a.fat + x.fat, fiber: a.fiber + x.fiber }), {
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    fiber: 0,
  });
  return { calories: Math.round(t.calories), protein: r1(t.protein), carbs: r1(t.carbs), fat: r1(t.fat), fiber: r1(t.fiber) };
}

export interface ComboSuggestion {
  combo: OnTheGoCombo;
  totals: ComboTotals;
  /** Lo que quedaría por cubrir después del combo (puede ser negativo si se pasa). */
  leftKcal: number;
  leftProtein: number;
}

/**
 * Combos que mejor cubren lo que falta del día: penaliza pasarse de kcal más que quedarse corto,
 * y premia cubrir la proteína pendiente.
 */
export function suggestCombos(remaining: { calories: number; protein: number }, limit = 3, place?: OnTheGoPlace): ComboSuggestion[] {
  if (remaining.calories < 150) return [];
  const list = ON_THE_GO_COMBOS.filter((c) => !place || c.places.includes(place)).map((combo) => {
    const totals = comboTotals(combo);
    const leftKcal = Math.round(remaining.calories - totals.calories);
    const leftProtein = Math.round(remaining.protein - totals.protein);
    const over = Math.max(0, -leftKcal) / remaining.calories;
    const under = Math.max(0, leftKcal) / remaining.calories;
    const protGap = remaining.protein > 0 ? Math.max(0, leftProtein) / remaining.protein : 0;
    return { combo, totals, leftKcal, leftProtein, score: over * 3 + under + protGap * 0.8 };
  });
  return list
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ score: _s, ...rest }) => rest);
}

/** Registros de comida del combo (uno por ítem, editables y deslizables como cualquier otro). */
export function comboEntries(combo: OnTheGoCombo, date: string, stage: MealStage, time: string): MealEntry[] {
  return combo.items.map((x) => ({
    date,
    stage,
    time,
    foodId: 0,
    foodName: x.name,
    portionLabel: x.portion,
    quantityMultiplier: 1,
    totalGramsOrMl: x.grams,
    calories: x.calories,
    protein: x.protein,
    carbs: x.carbs,
    fat: x.fat,
    ...(x.fiber ? { fiber: x.fiber } : {}),
  }));
}

/** Agrega el combo al diario en una transacción (todo o nada). */
export async function addComboToDiary(combo: OnTheGoCombo, date: string, stage: MealStage, time: string): Promise<number> {
  const rows = comboEntries(combo, date, stage, time);
  await db.transaction('rw', db.entries, () => db.entries.bulkAdd(rows));
  return rows.length;
}

/** ¿Hoy es un día fuera de casa? (habitual por día de la semana o marcado puntualmente). */
export function isOutOfHome(date: string, habitualDays: number[] | undefined, flaggedToday: boolean): boolean {
  if (flaggedToday) return true;
  const [y, m, d] = date.split('-').map(Number);
  return (habitualDays ?? []).includes(new Date(y, m - 1, d).getDay());
}
