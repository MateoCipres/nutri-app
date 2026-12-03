import type { FoodDraft, FoodItem } from '../types/nutrition';

/**
 * Producto compartible: el alimento viaja dentro del enlace (/?importFood=…) en Base64 URL-safe de UTF-8.
 * No pasa por ningún servidor; el otro celular lo valida antes de guardarlo.
 */
interface Packed {
  v: 1;
  n: string;
  b?: string;
  u: 'g' | 'ml';
  a: number;
  k: number;
  p: number;
  c: number;
  f: number;
  fi?: number;
  po?: [string, number][];
}

const MAX_CODE_LENGTH = 4000;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
}

export function encodeFoodShare(food: Pick<FoodItem, 'name' | 'brand' | 'unitType' | 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'portions'>): string {
  const packed: Packed = {
    v: 1,
    n: food.name.trim(),
    ...(food.brand && !food.brand.startsWith('Ref:') ? { b: food.brand.trim() } : {}),
    u: food.unitType,
    a: food.baseAmount,
    k: food.calories,
    p: food.protein,
    c: food.carbs,
    f: food.fat,
    ...(food.fiber != null ? { fi: food.fiber } : {}),
    ...(food.portions.length ? { po: food.portions.slice(0, 12).map((p) => [p.label, p.gramsOrMl] as [string, number]) } : {}),
  };
  return toBase64Url(JSON.stringify(packed));
}

export const foodShareUrl = (origin: string, code: string) => `${origin}/?importFood=${code}`;

/** Acepta el código solo o el enlace completo. Lanza un Error en español si no es válido. */
export function decodeFoodShare(input: string): FoodDraft {
  let code = input.trim();
  const m = code.match(/[?&]importFood=([A-Za-z0-9_-]+)/);
  if (m) code = m[1];
  if (!code || code.length > MAX_CODE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(code)) throw new Error('El código del producto no es válido.');
  let p: Partial<Packed>;
  try {
    p = JSON.parse(fromBase64Url(code));
  } catch {
    throw new Error('El código del producto está incompleto o dañado.');
  }
  const num = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
  if (p.v !== 1 || typeof p.n !== 'string' || !p.n.trim() || p.n.length > 120) throw new Error('El código no corresponde a un producto de KCALA.');
  if (p.u !== 'g' && p.u !== 'ml') throw new Error('El producto tiene una unidad desconocida.');
  if (!num(p.a, 5000) || !(p.a! > 0) || !num(p.k, 10000) || !num(p.p, 1000) || !num(p.c, 1000) || !num(p.f, 1000) || (p.fi != null && !num(p.fi, 1000))) {
    throw new Error('Los valores nutricionales del producto no son válidos.');
  }
  const portions = Array.isArray(p.po) ? p.po.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && num(x[1], 5000) && x[1] > 0).slice(0, 12) : [];
  return {
    name: p.n.trim(),
    brand: typeof p.b === 'string' && p.b.trim() ? p.b.trim().slice(0, 80) : undefined,
    unitType: p.u,
    baseAmount: p.a!,
    calories: p.k!,
    protein: p.p!,
    carbs: p.c!,
    fat: p.f!,
    ...(p.fi != null ? { fiber: p.fi } : {}),
    portions: portions.map(([label, g], i) => ({ id: `imp-${i}`, label: label.slice(0, 60), gramsOrMl: g })),
    source: 'manual',
  };
}
