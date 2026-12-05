import { db } from '../db/database';
import { CATALOG_BY_KEY } from '../data/worldCatalog';
export { catalogFoods, catalogScore, catalogToFood, searchCatalog } from '../utils/catalogFoods';
import { normalizeText, scoreFoodMatch } from '../utils/foodSearch';
import { lookupBarcode, searchOnlineFoods, type OnlineFoodResult } from './foodApiService';
import type { FoodDraft, FoodItem, OnlineFoodCache } from '../types/nutrition';
import { uid } from '../utils/helpers';

/**
 * Búsqueda híbrida (v12): tu base → catálogo mundial offline → caché de Open Food Facts / USDA → online.
 * Todo lo que viene de afuera se guarda en IndexedDB para que la próxima vez funcione sin señal.
 */

/**
 * Asegura que el alimento exista en la base del usuario y devuelve su id.
 * Un ítem del catálogo se copia una sola vez (se reconoce por catalogKey o por el mismo nombre).
 */
export async function ensureFoodId(food: FoodItem): Promise<number> {
  if (food.id != null) return food.id;
  return db.transaction('rw', db.foods, async () => {
    const key = normalizeText(food.name);
    const existing = (await db.foods.toArray()).find((f) => (food.catalogKey && f.catalogKey === food.catalogKey) || normalizeText(f.name) === key);
    if (existing?.id != null) return existing.id;
    const { id: _id, ...rest } = food;
    void _id;
    return (await db.foods.add({ ...rest, portions: rest.portions.map((p) => ({ ...p, id: uid() })), createdAt: Date.now() })) as number;
  });
}

// ---------------------------------------------------------------------------
// Caché de la búsqueda mundial
// ---------------------------------------------------------------------------

const toCacheRow = (r: OnlineFoodResult, query: string, barcode?: string): OnlineFoodCache => {
  const { createdAt: _c, id: _i, ...draft } = r.draft as FoodDraft & { id?: number };
  void _c;
  void _i;
  return { key: r.key, query: normalizeText(query), sourceLabel: r.sourceLabel, draft: { ...draft, ...(barcode ? { barcode } : {}) }, ...(barcode ? { barcode } : {}), createdAt: Date.now() };
};

/** Guarda resultados (sin duplicar por key). */
export async function cacheOnlineResults(query: string, results: OnlineFoodResult[]): Promise<void> {
  if (!results.length) return;
  await db.transaction('rw', db.onlineFoodCache, async () => {
    for (const r of results) {
      const row = toCacheRow(r, query);
      const cur = await db.onlineFoodCache.where('key').equals(row.key).first();
      if (cur?.id != null) await db.onlineFoodCache.update(cur.id, { query: row.query, draft: row.draft });
      else await db.onlineFoodCache.add(row);
    }
  });
}

/** Resultados ya cacheados que coinciden con la búsqueda (funciona offline). */
export async function searchCachedOnline(query: string, limit = 20): Promise<OnlineFoodCache[]> {
  if (!normalizeText(query)) return [];
  const rows = await db.onlineFoodCache.toArray();
  return rows
    .map((r) => ({ r, score: Math.max(scoreFoodMatch(r.draft.name, query), r.draft.brand ? Math.min(39, scoreFoodMatch(r.draft.brand, query)) : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.r);
}

/** "Buscar más en base mundial 🌐": Open Food Facts + USDA en paralelo, con caché. */
export async function searchWorld(query: string): Promise<{ results: OnlineFoodResult[]; errors: string[]; fromCache: boolean }> {
  const res = await searchOnlineFoods(query);
  if (res.results.length) {
    await cacheOnlineResults(query, res.results).catch(() => undefined);
    return { ...res, fromCache: false };
  }
  const cached = await searchCachedOnline(query);
  return {
    results: cached.map((c) => ({ key: c.key, sourceLabel: c.sourceLabel, draft: { ...c.draft } })),
    errors: res.errors,
    fromCache: cached.length > 0,
  };
}

/** Código de barras: primero la caché local (offline), después Open Food Facts. */
export async function lookupBarcodeCached(raw: string): Promise<FoodDraft> {
  const code = raw.replace(/\D/g, '');
  const cached = code ? await db.onlineFoodCache.where('barcode').equals(code).first() : undefined;
  if (cached) return { ...cached.draft };
  const draft = await lookupBarcode(code);
  const withCode = { ...draft, barcode: code };
  await db.onlineFoodCache
    .add({ key: `off-${code}`, query: normalizeText(draft.name), barcode: code, sourceLabel: 'Open Food Facts', draft: withCode, createdAt: Date.now() })
    .catch(() => undefined);
  return withCode;
}

/** Guarda un borrador (OFF/USDA/código) en la base del usuario, sin duplicar por código o nombre+marca. */
export async function saveDraftAsFood(draft: FoodDraft): Promise<number> {
  return db.transaction('rw', db.foods, async () => {
    const all = await db.foods.toArray();
    const existing = all.find((f) => (draft.barcode && f.barcode === draft.barcode) || (normalizeText(f.name) === normalizeText(draft.name) && (f.brand ?? '') === (draft.brand ?? '')));
    if (existing?.id != null) return existing.id;
    const { id: _id, ...rest } = draft as FoodDraft & { id?: number };
    void _id;
    return (await db.foods.add({ ...rest, portions: rest.portions ?? [], createdAt: Date.now() })) as number;
  });
}

export const catalogItem = (key: string) => CATALOG_BY_KEY.get(key) ?? null;
