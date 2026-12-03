import type { FoodItem } from '../types/nutrition';

type Ref = 'ARGENFOODS / SARA' | 'USDA / SARA' | 'USDA / ARGENFOODS' | 'IPCVA / ARGENFOODS' | 'SARA' | 'ARGENFOODS';

export interface OfficialFood {
  name: string;
  ref: Ref;
  unitType: 'g' | 'ml';
  baseAmount: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  portions: [string, number][];
}

/**
 * Comidas caseras argentinas y frescos, listos para comer (cocidos), con porciones caseras.
 * Referencias: ARGENFOODS (UNLu), SARA (Ministerio de Salud de la Nación) y USDA FoodData Central.
 */
export const OFFICIAL_AR_FOODS: OfficialFood[] = [
  // Carnes y pollo
  { name: 'Milanesa de carne (al horno)', ref: 'ARGENFOODS / SARA', unitType: 'g', baseAmount: 100, calories: 215, protein: 19.5, carbs: 14.2, fat: 8.6, portions: [['1 milanesa mediana', 150], ['1 milanesa grande', 200], ['1 milanesa chica', 110]] },
  { name: 'Milanesa de carne (frita)', ref: 'ARGENFOODS / SARA', unitType: 'g', baseAmount: 100, calories: 285, protein: 18.2, carbs: 15.5, fat: 16.5, portions: [['1 milanesa mediana', 150], ['1 milanesa grande', 200]] },
  { name: 'Milanesa de pollo (al horno)', ref: 'ARGENFOODS / SARA', unitType: 'g', baseAmount: 100, calories: 198, protein: 21.0, carbs: 13.8, fat: 6.2, portions: [['1 suprema / milanesa mediana', 150], ['1 grande', 200]] },
  { name: 'Pata y muslo de pollo (cocido, sin piel)', ref: 'USDA / SARA', unitType: 'g', baseAmount: 100, calories: 174, protein: 24.8, carbs: 0, fat: 7.8, portions: [['1 cuarto trasero / pata muslo', 160], ['Solo muslo', 100], ['Solo pata', 65]] },
  { name: 'Pata y muslo de pollo (cocido, con piel)', ref: 'USDA / SARA', unitType: 'g', baseAmount: 100, calories: 229, protein: 22.4, carbs: 0, fat: 14.9, portions: [['1 cuarto trasero / pata muslo', 180]] },
  { name: 'Pechuga de pollo (cocida / a la plancha)', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 165, protein: 31.0, carbs: 0, fat: 3.6, portions: [['1/2 pechuga mediana', 150], ['1 pechuga entera', 250]] },
  { name: 'Carne vacuna magra (bife / nalga / cuadril cocido)', ref: 'IPCVA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 195, protein: 28.5, carbs: 0, fat: 8.2, portions: [['1 bife mediano', 180], ['1 bife grande', 250]] },
  // Comidas típicas
  { name: 'Empanada de carne (al horno)', ref: 'SARA', unitType: 'g', baseAmount: 100, calories: 245, protein: 10.5, carbs: 26.0, fat: 10.8, portions: [['1 empanada', 110], ['2 empanadas', 220], ['3 empanadas', 330]] },
  { name: 'Empanada de pollo (al horno)', ref: 'SARA', unitType: 'g', baseAmount: 100, calories: 225, protein: 11.8, carbs: 25.5, fat: 8.2, portions: [['1 empanada', 110], ['2 empanadas', 220]] },
  { name: 'Empanada de jamón y queso (al horno)', ref: 'SARA', unitType: 'g', baseAmount: 100, calories: 268, protein: 12.2, carbs: 25.0, fat: 13.0, portions: [['1 empanada', 110]] },
  // Guarniciones, pastas y cereales (cocidos)
  { name: 'Arroz blanco (cocido)', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 130, protein: 2.7, carbs: 28.2, fat: 0.3, portions: [['1 plato playo / guarnición', 180], ['1/2 plato / taza', 100], ['1 cucharada colmada', 35]] },
  { name: 'Fideos / pasta (cocidos)', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 158, protein: 5.8, carbs: 30.9, fat: 0.9, portions: [['1 plato abundante', 220], ['1 plato chico / guarnición', 150]] },
  { name: 'Papa hervida / al horno', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 87, protein: 1.9, carbs: 20.1, fat: 0.1, portions: [['1 papa mediana', 150], ['1 porción de puré', 200]] },
  { name: 'Pan francés / mignón', ref: 'ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 265, protein: 8.8, carbs: 54.0, fat: 1.2, portions: [['1 mignón / pancito', 50], ['2 rebanadas', 60]] },
  // Verduras y ensaladas
  { name: 'Tomate redondo / perita', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 18, protein: 0.9, carbs: 3.9, fat: 0.2, portions: [['1 tomate mediano', 120], ['1/2 tomate', 60]] },
  { name: 'Lechuga', ref: 'USDA / ARGENFOODS', unitType: 'g', baseAmount: 100, calories: 15, protein: 1.4, carbs: 2.9, fat: 0.2, portions: [['1 plato de ensalada', 80], ['1 taza picada', 50]] },
  { name: 'Ensalada mixta (lechuga y tomate)', ref: 'ARGENFOODS', unitType: 'g', baseAmount: 150, calories: 25, protein: 1.7, carbs: 5.1, fat: 0.3, portions: [['1 plato guarnición', 150]] },
  { name: 'Aceite de oliva / girasol (para condimentar)', ref: 'ARGENFOODS', unitType: 'ml', baseAmount: 10, calories: 88, protein: 0, carbs: 0, fat: 10.0, portions: [['1 cucharada sopera', 10], ['1 cucharadita', 5]] },
];

/**
 * Ampliación v2 (desayunos y meriendas cotidianos que faltaban para la Carga Express offline).
 * Valores típicos por 100 g / 100 ml; kcal coherentes con 4-4-9.
 * Café con leche = mitad café de filtro + mitad leche parcialmente descremada (1,5 %), sin azúcar.
 */
export const OFFICIAL_AR_FOODS_V2: OfficialFood[] = [
  { name: 'Pan lactal blanco', ref: 'ARGENFOODS / SARA', unitType: 'g', baseAmount: 100, calories: 258, protein: 8.5, carbs: 48.0, fat: 3.5, portions: [['1 rodaja', 25], ['2 rodajas', 50], ['1 sándwich (2 rodajas)', 50]] },
  { name: 'Pan lactal integral', ref: 'ARGENFOODS / SARA', unitType: 'g', baseAmount: 100, calories: 248, protein: 11.0, carbs: 43.0, fat: 3.6, portions: [['1 rodaja', 25], ['2 rodajas', 50]] },
  { name: 'Café con leche (taza mediana)', ref: 'ARGENFOODS / SARA', unitType: 'ml', baseAmount: 100, calories: 23, protein: 1.6, carbs: 2.4, fat: 0.8, portions: [['1 taza mediana', 200], ['1 taza grande / jarrito', 300]] },
];

/** Nombre comparable: minúsculas, sin acentos ni espacios repetidos. */
export const normalizeFoodName = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Devuelve sólo los alimentos del catálogo cuyo nombre todavía no existe en la base del usuario. */
export function missingOfficialFoods(existing: Pick<FoodItem, 'name'>[], catalog: OfficialFood[] = OFFICIAL_AR_FOODS): OfficialFood[] {
  const have = new Set(existing.map((f) => normalizeFoodName(f.name)));
  const out: OfficialFood[] = [];
  for (const f of catalog) {
    const key = normalizeFoodName(f.name);
    if (have.has(key)) continue;
    have.add(key);
    out.push(f);
  }
  return out;
}
