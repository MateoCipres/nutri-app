import type { FoodDraft } from '../types/nutrition';
import { parseLocaleNumber, round1 } from './nutritionMath';

export interface OnlineFoodResult {
  key: string;
  sourceLabel: 'Open Food Facts' | 'USDA';
  draft: FoodDraft;
}

export interface OnlineSearchResponse {
  results: OnlineFoodResult[];
  errors: string[];
}

const TIMEOUT_MS = 9000;

async function fetchJson<T>(url: string, timeoutMs = TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('tardó demasiado en responder');
    if (err instanceof TypeError) throw new Error('sin conexión o bloqueado por la red');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const num = (v: unknown): number => {
  const n = parseLocaleNumber(v as string | number | null | undefined);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

// ---------------------------------------------------------------------------
// Open Food Facts
// ---------------------------------------------------------------------------

interface OffProduct {
  product_name?: string;
  product_name_es?: string;
  brands?: string;
  lang?: string;
  countries_tags?: string[];
  nutriments?: Record<string, unknown>;
}

/** 2 = vendido en Argentina, 1 = ficha en español, 0 = resto. */
export function offPriority(p: Pick<OffProduct, 'lang' | 'countries_tags' | 'product_name_es'>): number {
  if (p.countries_tags?.includes('en:argentina')) return 2;
  if (p.lang === 'es' || p.product_name_es) return 1;
  return 0;
}

async function searchOpenFoodFacts(query: string): Promise<OnlineFoodResult[]> {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&lc=es&page_size=24&fields=product_name,product_name_es,brands,lang,countries_tags,nutriments`;
  const data = await fetchJson<{ products?: OffProduct[] }>(url);
  return (data.products ?? [])
    .map((p) => ({ ...p, product_name: p.product_name_es?.trim() || p.product_name }))
    .filter((p) => p.product_name && p.nutriments)
    .map((p, i) => ({ p, i, prio: offPriority(p) }))
    .sort((a, b) => b.prio - a.prio || a.i - b.i)
    .slice(0, 12)
    .map(({ p }) => p)
    .map((p, i) => {
      const n = p.nutriments!;
      let kcal = num(n['energy-kcal_100g']);
      if (!kcal && n['energy_100g'] != null) kcal = num(n['energy_100g']) / 4.184; // kJ → kcal
      return {
        key: `off-${i}-${p.product_name}`,
        sourceLabel: 'Open Food Facts' as const,
        draft: {
          name: p.product_name!.trim(),
          brand: p.brands?.split(',')[0]?.trim() || undefined,
          unitType: 'g' as const,
          baseAmount: 100,
          calories: Math.round(kcal),
          protein: round1(num(n['proteins_100g'])),
          carbs: round1(num(n['carbohydrates_100g'])),
          fat: round1(num(n['fat_100g'])),
          ...(n['fiber_100g'] != null ? { fiber: round1(num(n['fiber_100g'])) } : {}),
          portions: [],
          source: 'openfoodfacts' as const,
        },
      };
    })
    .filter((r) => r.draft.calories > 0 || r.draft.protein > 0 || r.draft.carbs > 0 || r.draft.fat > 0);
}

// ---------------------------------------------------------------------------
// USDA FoodData Central
// ---------------------------------------------------------------------------

interface UsdaFood {
  fdcId: number;
  description: string;
  brandOwner?: string;
  foodNutrients?: { nutrientId: number; value: number; unitName?: string }[];
}

// Traducción rápida español → inglés para USDA (que sólo entiende inglés).
const ES_EN_PHRASES: [string, string][] = [
  ['pechuga de pollo', 'chicken breast'],
  ['muslo de pollo', 'chicken thigh'],
  ['carne picada', 'ground beef'],
  ['dulce de leche', 'dulce de leche'],
  ['a la plancha', 'grilled'],
  ['al horno', 'roasted'],
  ['clara de huevo', 'egg white'],
  ['yema de huevo', 'egg yolk'],
  ['batata', 'sweet potato'],
];

const ES_EN_WORDS: Record<string, string> = {
  pollo: 'chicken',
  arroz: 'rice cooked',
  fideos: 'pasta cooked',
  pasta: 'pasta cooked',
  carne: 'beef',
  vacuna: 'beef',
  cerdo: 'pork',
  papa: 'potato',
  papas: 'potato',
  lechuga: 'lettuce',
  tomate: 'tomato',
  atun: 'tuna',
  queso: 'cheese',
  pan: 'bread',
  huevo: 'egg',
  huevos: 'egg',
  leche: 'milk',
  yogur: 'yogurt',
  manteca: 'butter',
  aceite: 'oil',
  oliva: 'olive',
  avena: 'oats',
  lentejas: 'lentils cooked',
  garbanzos: 'chickpeas cooked',
  porotos: 'beans cooked',
  manzana: 'apple',
  naranja: 'orange',
  pera: 'pear',
  durazno: 'peach',
  frutilla: 'strawberry',
  frutillas: 'strawberry',
  uva: 'grapes',
  uvas: 'grapes',
  palta: 'avocado',
  zanahoria: 'carrot',
  cebolla: 'onion',
  zapallo: 'squash',
  zapallito: 'zucchini',
  brocoli: 'broccoli',
  espinaca: 'spinach',
  pepino: 'cucumber',
  morron: 'pepper',
  choclo: 'corn',
  mani: 'peanuts',
  nueces: 'walnuts',
  almendras: 'almonds',
  jamon: 'ham',
  salmon: 'salmon',
  pescado: 'fish',
  merluza: 'fish',
  cocido: 'cooked',
  cocida: 'cooked',
  cocidos: 'cooked',
  hervido: 'boiled',
  hervida: 'boiled',
  crudo: 'raw',
  cruda: 'raw',
  asado: 'roasted',
  frito: 'fried',
  frita: 'fried',
  integral: 'whole wheat',
  descremada: 'nonfat',
  descremado: 'nonfat',
  entero: 'whole',
  entera: 'whole',
};

const STOPWORDS = new Set(['de', 'del', 'con', 'sin', 'la', 'el', 'los', 'las', 'y', 'a', 'al', 'en']);

/** Traduce la búsqueda al inglés para USDA. Lo que no está en el diccionario se deja como está. */
export function translateQueryForUsda(query: string): string {
  let q = ` ${query
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
  for (const [es, en] of ES_EN_PHRASES) q = q.replace(` ${es} `, ` ${en} `);
  const words: string[] = [];
  for (const w of q.trim().split(' ')) {
    if (!w || STOPWORDS.has(w)) continue;
    for (const t of (ES_EN_WORDS[w] ?? w).split(' ')) if (!words.includes(t)) words.push(t);
  }
  return words.join(' ') || query.trim();
}

async function searchUsda(query: string): Promise<OnlineFoodResult[]> {
  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&query=${encodeURIComponent(translateQueryForUsda(query))}&pageSize=10&dataType=Foundation,SR%20Legacy`;
  const data = await fetchJson<{ foods?: UsdaFood[] }>(url);
  return (data.foods ?? []).map((f) => {
    const get = (...ids: number[]) => {
      for (const id of ids) {
        const found = f.foodNutrients?.find((n) => n.nutrientId === id);
        if (found) return num(found.value);
      }
      return 0;
    };
    // 1008 = Energy (kcal). Foundation a veces sólo trae Atwater (2047/2048).
    const kcal = get(1008, 2047, 2048);
    return {
      key: `usda-${f.fdcId}`,
      sourceLabel: 'USDA' as const,
      draft: {
        name: f.description,
        brand: f.brandOwner || undefined,
        unitType: 'g' as const,
        baseAmount: 100,
        calories: Math.round(kcal),
        protein: round1(get(1003)),
        carbs: round1(get(1005)),
        fat: round1(get(1004)),
        // 1079 = Fiber, total dietary
        ...(f.foodNutrients?.some((x) => x.nutrientId === 1079) ? { fiber: round1(get(1079)) } : {}),
        portions: [],
        source: 'usda' as const,
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Búsqueda combinada
// ---------------------------------------------------------------------------

export async function searchOnlineFoods(query: string): Promise<OnlineSearchResponse> {
  const q = query.trim();
  if (!q) return { results: [], errors: [] };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { results: [], errors: ['Estás sin señal. Buscá en "Mis alimentos" o usá "A ojo" en el diario; cuando vuelva la conexión, probá de nuevo.'] };
  }
  const [off, usda] = await Promise.allSettled([searchOpenFoodFacts(q), searchUsda(q)]);
  const results: OnlineFoodResult[] = [];
  const errors: string[] = [];
  if (off.status === 'fulfilled') results.push(...off.value);
  else errors.push(`Open Food Facts no respondió (${(off.reason as Error)?.message ?? 'error'}).`);
  if (usda.status === 'fulfilled') results.push(...usda.value);
  else errors.push(`USDA no respondió (${(usda.reason as Error)?.message ?? 'error'}).`);
  return { results, errors };
}

// ---------------------------------------------------------------------------
// Código de barras (Open Food Facts v2)
// ---------------------------------------------------------------------------

export async function lookupBarcode(rawBarcode: string): Promise<FoodDraft> {
  const barcode = rawBarcode.replace(/\D/g, '');
  if (barcode.length < 8) throw new Error('El código tiene que tener al menos 8 dígitos.');
  let data: { status?: number; product?: OffProduct };
  try {
    data = await fetchJson(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,brands,nutriments`);
  } catch (err) {
    if ((err as Error).message === 'HTTP 404') throw new Error(`El código ${barcode} no está en Open Food Facts. Cargalo manualmente.`);
    throw new Error(`Open Food Facts no respondió (${(err as Error).message}).`);
  }
  if (data.status !== 1 || !data.product) throw new Error(`El código ${barcode} no está en Open Food Facts. Cargalo manualmente.`);
  const n = data.product.nutriments ?? {};
  let kcal = num(n['energy-kcal_100g']);
  if (!kcal && n['energy_100g'] != null) kcal = num(n['energy_100g']) / 4.184;
  return {
    name: data.product.product_name?.trim() || `Producto ${barcode}`,
    brand: data.product.brands?.split(',')[0]?.trim() || undefined,
    unitType: 'g',
    baseAmount: 100,
    calories: Math.round(kcal),
    protein: round1(num(n['proteins_100g'])),
    carbs: round1(num(n['carbohydrates_100g'])),
    fat: round1(num(n['fat_100g'])),
    ...(n['fiber_100g'] != null ? { fiber: round1(num(n['fiber_100g'])) } : {}),
    portions: [],
    source: 'openfoodfacts',
  };
}
