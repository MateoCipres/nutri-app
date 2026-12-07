import type { CustomPortion, FoodItem } from '../types/nutrition';
import { normalizeText } from './foodSearch';

/**
 * Medidas caseras estimadas ("1 plato", "Medio plato", "1 vaso") para cargar sin saber los gramos.
 * Se suman sólo en la pantalla de carga (no se guardan en el alimento) y nunca pisan las porciones propias.
 */

/** Comidas que se sirven en plato, con los gramos de un plato típico. */
const PLATE_RULES: Array<[RegExp, number]> = [
  [/\b(sopa|caldo|crema de|consome)\b/, 300],
  [/\b(puchero)\b/, 450],
  [/\b(estofad\w*|guis\w*|locro|carbonada|cazuela|lentejas|garbanzos|porotos|mondongo|humita|chili|curry|paella|risotto|goulash)\b/, 350],
  [/\b(fideos|tallarines|spaghetti|espaguetis|pasta|pastas|ravioles|noquis|sorrentinos|canelones|lasana|lasagna|tirabuzones|mostachol\w*|penne|arroz|polenta|pure|salteado|wok|revuelto gramajo|cuscus)\b/, 300],
  [/\b(ensalada)\b/, 250],
  [/\b(con papas|con pure|con arroz|al horno con|plato)\b/, 350],
];

const NOT_A_PLATE = /\b(crud\w*|sec[oa]s?|sin cocinar|en polvo|harina|con leche|helado|budin|postre|galletit\w*|snack|barrita|sobre|instantane\w*)\b/;

const LIQUID_RULES: Array<[string, number]> = [
  ['1 vaso', 200],
  ['1 taza', 250],
];

export const ESTIMATED_PREFIX = 'est-';

/** Gramos de un plato típico de esta comida, o null si no es algo que se sirva en plato. */
export function plateGrams(food: Pick<FoodItem, 'name' | 'unitType'>): number | null {
  const name = normalizeText(food.name);
  // Crudo, seco o en polvo no se sirve en plato (300 g de fideos secos serían 1.000 kcal).
  if (NOT_A_PLATE.test(name)) return null;
  for (const [re, g] of PLATE_RULES) if (re.test(name)) return g;
  return null;
}

const hasLabel = (portions: CustomPortion[], re: RegExp) => portions.some((p) => re.test(normalizeText(p.label)));

/**
 * Porciones del alimento + medidas caseras estimadas que le falten.
 * - Platos (guisos, estofados, pastas, sopas…): "1 plato" y "Medio plato" (si ya tiene "1 plato", sólo el medio).
 * - Líquidos en ml sin porciones: "1 vaso" y "1 taza".
 */
export function withHouseholdPortions(food: Pick<FoodItem, 'name' | 'unitType' | 'portions'>): CustomPortion[] {
  const own = food.portions ?? [];
  const extra: CustomPortion[] = [];
  const plate = plateGrams(food);
  if (plate) {
    const existing = own.find((p) => /^1 plato\b/.test(normalizeText(p.label)));
    const full = existing?.gramsOrMl ?? plate;
    if (!existing) extra.push({ id: `${ESTIMATED_PREFIX}plato`, label: '1 plato', gramsOrMl: full });
    if (!hasLabel(own, /^(medio|1 2) plato/)) extra.push({ id: `${ESTIMATED_PREFIX}medio`, label: 'Medio plato', gramsOrMl: Math.round(full / 2) });
  } else if (food.unitType === 'ml' && own.length === 0) {
    for (const [label, ml] of LIQUID_RULES) extra.push({ id: `${ESTIMATED_PREFIX}${label}`, label, gramsOrMl: ml });
  }
  // Si el alimento sólo tenía "100 g", el plato estimado va primero: es lo que se busca al cargar un plato.
  // Si ya tenía porciones de verdad (taza, unidad…), se respetan como primera opción.
  const onlyHundred = own.every((p) => /^100 (g|ml)$/.test(normalizeText(p.label)));
  return onlyHundred ? [...extra, ...own] : [...own, ...extra];
}

export const isEstimatedPortion = (p: CustomPortion) => p.id.startsWith(ESTIMATED_PREFIX);
