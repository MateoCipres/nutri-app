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
  brands?: string;
  nutriments?: Record<string, unknown>;
}

async function searchOpenFoodFacts(query: string): Promise<OnlineFoodResult[]> {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=12&fields=product_name,brands,nutriments`;
  const data = await fetchJson<{ products?: OffProduct[] }>(url);
  return (data.products ?? [])
    .filter((p) => p.product_name && p.nutriments)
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

async function searchUsda(query: string): Promise<OnlineFoodResult[]> {
  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&query=${encodeURIComponent(query)}&pageSize=10&dataType=Foundation,SR%20Legacy`;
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
    portions: [],
    source: 'openfoodfacts',
  };
}
