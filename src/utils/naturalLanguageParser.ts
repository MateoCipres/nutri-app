import type { FoodDraft, FoodItem } from '../types/nutrition';
import { normalizeText, scoreFoodMatch, searchFoods } from './foodSearch';

/**
 * Carga Express sin internet: "2 huevos revueltos, 2 rodajas de pan lactal y un café con leche"
 * → ítems con cantidad, unidad, alimento de la base y gramos estimados.
 */

const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  medio: 0.5,
  media: 0.5,
  // "unos mates" / "unas aceitunas": cantidad vaga (una porción típica), pero corta la frase como cualquier cantidad.
  unos: 1,
  unas: 1,
};

/** Unidad canónica → sinónimos y gramos/ml por unidad cuando el alimento no trae esa porción. */
/** fixed: la medida casera manda aunque el alimento traiga otra porción con esa palabra (1 pedacito = 10 g). */
export const UNITS: Record<string, { words: string[]; grams?: number; fixed?: boolean }> = {
  g: { words: ['g', 'gr', 'grs', 'gramo', 'gramos'] },
  kg: { words: ['kg', 'kilo', 'kilos'] },
  ml: { words: ['ml', 'cc', 'mililitro', 'mililitros'] },
  l: { words: ['l', 'lt', 'litro', 'litros'] },
  taza: { words: ['taza', 'tazas', 'pocillo', 'pocillos'], grams: 200 },
  vaso: { words: ['vaso', 'vasos'], grams: 250 },
  cucharada: { words: ['cucharada', 'cucharadas', 'cda', 'cdas'], grams: 15 },
  cucharadita: { words: ['cucharadita', 'cucharaditas', 'cdita', 'cditas'], grams: 5 },
  scoop: { words: ['scoop', 'scoops', 'medida', 'medidas'], grams: 30 },
  rodaja: { words: ['rodaja', 'rodajas', 'rebanada', 'rebanadas'], grams: 20 },
  feta: { words: ['feta', 'fetas'], grams: 20 },
  pedacito: { words: ['pedacito', 'pedacitos', 'cuadradito', 'cuadraditos', 'trocito', 'trocitos'], grams: 10, fixed: true },
  punado: { words: ['punado', 'punados', 'punadito'], grams: 30, fixed: true },
  sorbo: { words: ['sorbo', 'sorbos', 'traguito', 'traguitos'], grams: 30, fixed: true },
  unidad: { words: ['unidad', 'unidades', 'u'] },
  porcion: { words: ['porcion', 'porciones', 'porcioncita', 'pedazo', 'pedazos', 'trozo', 'trozos'] },
  plato: { words: ['plato', 'platos'], grams: 250 },
  bocha: { words: ['bocha', 'bochas', 'bochita', 'bochitas'], grams: 80 },
  paquete: { words: ['paquete', 'paquetes', 'paquetito', 'bolsa', 'bolsita', 'bolsitas'] },
};

const UNIT_LOOKUP = new Map<string, string>(Object.entries(UNITS).flatMap(([k, v]) => v.words.map((w) => [w, k] as [string, string])));

/** Pesos típicos por unidad cuando el alimento no tiene porciones cargadas (promedios ARGENFOODS/USDA). */
export const PER_UNIT_GRAMS: [RegExp, number][] = [
  [/\bhuevo/, 55],
  [/\bbanana|\bmanzana|\bnaranja|\bpera\b/, 150],
  [/\bempanada/, 110],
  [/\bmedialuna|\bfactura/, 40],
  [/\bmilanesa/, 150],
  [/\btomate/, 120],
  [/\bpapa\b/, 150],
  [/\bpan\b|\bmignon|\bpancito/, 50],
  [/\bgalletita/, 8],
  [/\bcafe|\bmate\b|\bte\b/, 200],
];

export interface ParsedChunk {
  raw: string;
  quantity: number;
  unit: string | null;
  foodText: string;
  /** "unos" / "unas": sin número, se usa una porción típica del alimento. */
  vague?: boolean;
}

const QTY_RE = /^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*/;

function parseQuantity(text: string): { qty: number | null; rest: string; vague?: boolean } {
  let rest = text.trim();
  const m = rest.match(QTY_RE);
  if (m) {
    const v = m[1].includes('/') ? Number(m[1].split('/')[0]) / Number(m[1].split('/')[1]) : Number(m[1].replace(',', '.'));
    return { qty: Number.isFinite(v) && v > 0 ? v : null, rest: rest.slice(m[0].length) };
  }
  const words = rest.split(' ');
  if ((words[0] === 'un' || words[0] === 'una') && words[1] === 'cuarto') return { qty: 0.25, rest: words.slice(2).join(' ').replace(/^de /, '') };
  if ((words[0] === 'un' || words[0] === 'una') && words[1] === 'par') return { qty: 2, rest: words.slice(2).join(' ').replace(/^de /, '') };
  if (words[0] === 'unos' || words[0] === 'unas') return { qty: 1, rest: words.slice(1).join(' '), vague: true };
  if (words[0] in NUMBER_WORDS) {
    let qty = NUMBER_WORDS[words[0]];
    rest = words.slice(1).join(' ');
    // "un vaso y medio" se resuelve después; "una y media" acá.
    if (/^y medi[oa]\b/.test(rest)) {
      qty += 0.5;
      rest = rest.replace(/^y medi[oa]\s*/, '');
    }
    return { qty, rest };
  }
  return { qty: null, rest };
}

/** Como normalizeText, pero conserva decimales ("1,5" → "1.5") y fracciones ("1/2"). */
const normalizeQty = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*(g|gr|grs|ml|cc|kg)\b/g, '$1 $2')
    .replace(/\b(?:unos|unas)\s+(?=\d)/g, '')
    .replace(/[^a-z0-9./ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const startsWithQuantity = (s: string) => {
  const t = normalizeQty(s);
  return QTY_RE.test(t) || (t.split(' ')[0] ?? '') in NUMBER_WORDS;
};

/** Divide la frase en ítems. "y" / "con" sólo separan si lo que sigue empieza con una cantidad ("café con leche" queda junto). */
export function splitPhrase(text: string): string[] {
  const parts = text
    // La coma separa ítems salvo entre dígitos ("1,5 scoop").
    .split(/(?<!\d),|,(?!\d)|[;\n+]|\s+más\s+|\s+mas\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const pieces = part.split(/\s+(y|con|e)\s+/i);
    let current = pieces[0];
    for (let i = 1; i < pieces.length; i += 2) {
      const next = pieces[i + 1] ?? '';
      if (startsWithQuantity(next)) {
        out.push(current);
        current = next;
      } else current = `${current} ${pieces[i]} ${next}`;
    }
    out.push(current);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

export function parseChunk(raw: string): ParsedChunk {
  const text = normalizeQty(raw);
  const { qty, rest, vague } = parseQuantity(text);
  let quantity = qty ?? 1;
  let remaining = rest;
  let unit: string | null = null;
  const first = remaining.split(' ')[0] ?? '';
  if (UNIT_LOOKUP.has(first) && remaining.split(' ').length > 1) {
    unit = UNIT_LOOKUP.get(first)!;
    remaining = remaining.split(' ').slice(1).join(' ');
    if (/^y medi[oa]\b/.test(remaining)) {
      quantity += 0.5;
      remaining = remaining.replace(/^y medi[oa]\s*/, '');
    }
  }
  remaining = remaining.replace(/^de (la |los |las |el )?/, '').trim();
  return { raw: raw.trim(), quantity, unit, foodText: remaining || text, ...(vague && !unit ? { vague: true } : {}) };
}

export interface ExpressItem {
  raw: string;
  foodText: string;
  quantity: number;
  unit: string | null;
  food: FoodItem | null;
  grams: number;
  portionLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  source: 'base' | 'ia' | 'sin-coincidencia';
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function macrosFor(food: Pick<FoodItem, 'baseAmount' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber'>, grams: number) {
  const k = grams / food.baseAmount;
  return {
    calories: Math.round(food.calories * k),
    protein: r1(food.protein * k),
    carbs: r1(food.carbs * k),
    fat: r1(food.fat * k),
    ...(food.fiber != null ? { fiber: r1(food.fiber * k) } : {}),
  };
}

/** Cuántas unidades trae una porción: "2 rodajas" = 2, "1/2 taza" y "Media taza" = 0,5, "1 taza" = 1. */
function portionCount(label: string): number {
  const l = label.trim().toLowerCase();
  const frac = l.match(/^(\d+)\/(\d+)\s/);
  if (frac && Number(frac[2]) > 0) return Number(frac[1]) / Number(frac[2]) || 1;
  if (/^media?\s/.test(l) || /^medio\s/.test(l)) return 0.5;
  return Number(l.match(/^(\d+) /)?.[1] ?? 1) || 1;
}

/** Gramos para la cantidad: unidad de peso/volumen, porción del alimento que coincide, porción por defecto o peso típico. */
export function resolveGrams(chunk: ParsedChunk, food: FoodItem | null): { grams: number; label: string } {
  const { quantity: q, unit } = chunk;
  const plural = (n: number, s: string) => `${String(n > 0 && n < 1 ? Math.round(n * 100) / 100 : r1(n)).replace('.', ',')} ${s}`;
  if (unit === 'g' || unit === 'ml') return { grams: q, label: `${r1(q)} ${unit}` };
  if (unit === 'kg' || unit === 'l') return { grams: q * 1000, label: `${r1(q)} ${unit}` };
  const portions = food?.portions ?? [];
  if (unit && UNITS[unit]?.fixed) return { grams: UNITS[unit].grams! * q, label: plural(q, unit + (q > 1 ? 's' : '')) };
  if (unit) {
    const words = UNITS[unit]?.words ?? [unit];
    const match = portions.find((p) => words.some((w) => normalizeText(p.label).split(' ').includes(w)));
    if (match) {
      // "2 rebanadas" = 60 g → 30 g por rebanada.
      const count = portionCount(match.label);
      return { grams: (match.gramsOrMl / count) * q, label: plural(q, unit + (q > 1 ? 's' : '')) };
    }
    const g = UNITS[unit]?.grams;
    if (g) return { grams: g * q, label: plural(q, unit + (q > 1 ? 's' : '')) };
  }
  if (chunk.vague) {
    // "unas aceitunas" / "unas galletitas": la porción de varias unidades si existe ("10 unidades"), si no la primera.
    const several = portions.find((p) => Number(normalizeText(p.label).match(/^(\d+) /)?.[1] ?? 0) >= 3);
    if (several) return { grams: several.gramsOrMl, label: several.label };
  }
  if (portions[0]) return { grams: portions[0].gramsOrMl * q, label: plural(q, `× ${portions[0].label}`) };
  const name = normalizeText(`${chunk.foodText} ${food?.name ?? ''}`);
  const typical = PER_UNIT_GRAMS.find(([re]) => re.test(name));
  if (typical) return { grams: typical[1] * q, label: plural(q, q === 1 ? 'unidad' : 'unidades') };
  const base = food?.baseAmount ?? 100;
  return { grams: base * q, label: `${r1(base * q)} ${food?.unitType ?? 'g'}` };
}

/** Parser completo: frase → ítems buscados en la base del usuario. */
export function parseExpressText(text: string, foods: FoodItem[]): ExpressItem[] {
  return splitPhrase(text).map((part) => {
    const chunk = parseChunk(part);
    const candidates = searchFoods(foods, chunk.foodText);
    // Probar también sin la última palabra ("huevos revueltos" → "huevos") si no hay coincidencia.
    let food = candidates[0] ?? null;
    if (!food) {
      const words = chunk.foodText.split(' ');
      for (let n = words.length - 1; n >= 1 && !food; n--) food = searchFoods(foods, words.slice(0, n).join(' '))[0] ?? null;
    }
    const { grams, label } = resolveGrams(chunk, food);
    const m = food ? macrosFor(food, grams) : { calories: 0, protein: 0, carbs: 0, fat: 0 };
    return { raw: chunk.raw, foodText: chunk.foodText, quantity: chunk.quantity, unit: chunk.unit, food, grams: Math.round(grams), portionLabel: label, ...m, source: food ? 'base' : 'sin-coincidencia' };
  });
}

// ---------------------------------------------------------------------------
// Respuesta de Gemini
// ---------------------------------------------------------------------------

export const EXPRESS_PROMPT = (text: string) => `Sos un nutricionista argentino. Convertí esta descripción de comida en un JSON con este formato exacto:
{"items":[{"nombre":"string","cantidad":number,"unidad":"string","gramosEstimados":number,"kcal":number,"proteinas":number,"carbohidratos":number,"grasas":number}]}
Reglas:
- Usá porciones caseras argentinas estándar (1 huevo = 55 g, 1 rodaja de pan lactal = 25 g, 1 taza = 200 ml, 1 empanada = 110 g, 1 milanesa mediana = 150 g, 1 cucharada = 15 g).
- Valores nutricionales de ARGENFOODS, SARA o USDA para la cantidad total del ítem (no por 100 g).
- Un ítem por alimento. Si dice "café con leche", es un solo ítem.
- Respondé SOLO el JSON, sin texto extra.
Descripción: "${text.replace(/"/g, "'")}"`;

/** "Foto al plato": identificar lo que se ve y estimar porciones (gastronomía argentina/latinoamericana). */
export const PLATE_PROMPT = `Sos un nutricionista argentino experto en estimar porciones a partir de fotos. Mirá la foto del plato y devolvé SOLO un JSON con este formato exacto:
{"items":[{"nombre":"string","cantidad":number,"unidad":"string","gramosEstimados":number,"kcal":number,"proteinas":number,"carbohidratos":number,"grasas":number,"fibra":number}]}
Reglas:
- Un ítem por cada alimento visible (ej. milanesa, puré, ensalada, pan). Ignorá cubiertos, platos y vasos vacíos.
- Estimá los gramos de lo que se ve usando referencias del plato (un plato playo mide ~26 cm) y porciones argentinas (1 milanesa mediana = 150 g, 1 empanada = 110 g, 1 porción de pizza = 1/8, 1 cucharada de aceite = 13 g).
- Considerá la cocción visible (frito, al horno, a la plancha) y el aceite o aderezo aparente.
- Valores de ARGENFOODS, SARA o USDA para la cantidad total del ítem (no por 100 g). "fibra" en gramos.
- Si no hay comida en la foto, devolvé {"items":[]}.
- Respondé SOLO el JSON, sin texto extra.`;

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Normaliza la respuesta de la IA. Si el alimento está en la base con buena coincidencia, se usan sus valores. */
export function itemsFromAi(json: unknown, foods: FoodItem[]): ExpressItem[] {
  const list = (json as { items?: unknown[] })?.items;
  if (!Array.isArray(list)) throw new Error('La IA no devolvió una lista de alimentos.');
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { nombre?: unknown }).nombre === 'string')
    .slice(0, 15)
    .map((x) => {
      const name = String(x.nombre).trim();
      const grams = Math.round(num(x.gramosEstimados));
      const quantity = num(x.cantidad) || 1;
      const unit = typeof x.unidad === 'string' && x.unidad.trim() ? x.unidad.trim() : null;
      const local = searchFoods(foods, name).find((f) => scoreFoodMatch(f.name, name) >= 70) ?? null;
      const label = `${String(quantity).replace('.', ',')} ${unit ?? ''}`.trim() + (grams ? ` (${grams} g)` : '');
      if (local && grams > 0) {
        return { raw: name, foodText: name, quantity, unit, food: local, grams, portionLabel: label, ...macrosFor(local, grams), source: 'base' as const };
      }
      return {
        raw: name,
        foodText: name,
        quantity,
        unit,
        food: null,
        grams,
        portionLabel: label,
        calories: Math.round(num(x.kcal)),
        protein: r1(num(x.proteinas)),
        carbs: r1(num(x.carbohidratos)),
        fat: r1(num(x.grasas)),
        ...(x.fibra != null ? { fiber: r1(num(x.fibra)) } : {}),
        source: 'ia' as const,
      };
    });
}

/** Los ítems de la foto de un plato sumados en un solo alimento (para "⚠️ No reconocido"): base = gramos del plato. */
export function plateToDraft(items: ExpressItem[], fallbackName: string): FoodDraft | null {
  const it = items.filter((x) => x.calories > 0 || x.protein > 0 || x.carbs > 0 || x.fat > 0);
  if (!it.length) return null;
  const sum = (k: 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber') => it.reduce((a, x) => a + (x[k] ?? 0), 0);
  const grams = it.reduce((a, x) => a + (x.grams > 0 ? x.grams : 0), 0);
  const names = it.map((x) => x.food?.name ?? x.foodText);
  const name = names.length <= 4 ? names.join(', ') : fallbackName;
  const fiber = sum('fiber');
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1),
    unitType: 'g',
    baseAmount: grams > 0 ? grams : 100,
    calories: Math.round(sum('calories')),
    protein: r1(sum('protein')),
    carbs: r1(sum('carbs')),
    fat: r1(sum('fat')),
    ...(fiber > 0 ? { fiber: r1(fiber) } : {}),
    portions: [],
    source: 'ocr',
  };
}
