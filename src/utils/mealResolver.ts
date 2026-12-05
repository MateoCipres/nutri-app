import type { FoodItem, RecipeIngredient, SavedRecipe } from '../types/nutrition';
import { catalogFoods } from './catalogFoods';
import { normalizeText, scoreFoodMatch } from './foodSearch';
import { macrosFor, parseChunk, resolveGrams, splitPhrase } from './naturalLanguageParser';

/**
 * Resolvedor offline de comidas (v12):
 *  · fuzzyMatchFood: tu base primero, después el catálogo mundial, con tolerancia a errores ("vanana" → Banana).
 *  · Platos compuestos: "hamburguesa doble con lechuga, tomate, huevo y mayonesa" → componentes editables.
 *  · Combos guardados (comidas combinadas): "mi batido con leche descremada y sin banana", "mi batido con doble scoop".
 */

const r1 = (n: number) => Math.round(n * 10) / 10;

export interface ResolvedItem {
  raw: string;
  name: string;
  food: FoodItem | null;
  grams: number;
  portionLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  sodiumMg?: number;
  potassiumMg?: number;
  source: 'base' | 'catalogo' | 'combo' | 'plato' | 'ia' | 'sin-coincidencia';
  /** Combos y platos compuestos: componentes ya escalados (se guardan como comida combinada). */
  ingredients?: RecipeIngredient[];
  recipeId?: number;
  /** Explicación corta de lo que se cambió ("sin banana · doble scoop"). */
  note?: string;
}

export interface FoodPool {
  foods: FoodItem[];
  recipes: SavedRecipe[];
  /** Por defecto, todo el catálogo mundial. */
  catalog?: FoodItem[];
}

// ---------------------------------------------------------------------------
// Coincidencia difusa
// ---------------------------------------------------------------------------

/** Mejor coincidencia en una lista (score de foodSearch: 100 exacta … 25 con errores de tipeo). */
/** Letras en la misma posición entre la búsqueda y la primera palabra del nombre ("vanana" ~ "banana" = 5). */
function positional(query: string, name: string): number {
  const a = normalizeText(query).split(' ')[0] ?? '';
  const b = normalizeText(name).split(' ')[0] ?? '';
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) n++;
  return n;
}

export function bestMatch<T extends { name: string; brand?: string }>(items: T[], query: string, minScore = 25): { item: T; score: number } | null {
  if (!normalizeText(query)) return null;
  let best: { item: T; score: number; pos: number } | null = null;
  for (const item of items) {
    const score = scoreFoodMatch(item.name, query);
    if (score < minScore) continue;
    const pos = score <= 25 ? positional(query, item.name) : 0;
    // Empates: con errores de tipeo gana el más parecido letra a letra; si no, el nombre más corto
    // (el más genérico: "Banana" antes que "Banana deshidratada").
    if (!best || score > best.score || (score === best.score && (pos > best.pos || (pos === best.pos && item.name.length < best.item.name.length)))) best = { item, score, pos };
  }
  return best ? { item: best.item, score: best.score } : null;
}

/** Qué se entiende por la palabra sola ("medialuna" = de manteca, "factura" = surtidas…). */
const GENERIC_DEFAULTS: Record<string, string> = {
  medialuna: 'Medialuna de manteca',
  'cafe con leche': 'Café con leche con leche entera',
  'pollo con pure': 'Pollo al horno con puré',
  'empanada de carne': 'Empanada de carne (al horno)',
  'empanada de jamon y queso': 'Empanada de jamón y queso (al horno)',
  'empanada de pollo': 'Empanada de pollo (al horno)',
  factura: 'Facturas surtidas (promedio)',
  bizcocho: 'Bizcochos de grasa',
  bizcochito: 'Bizcochos de grasa',
  empanada: 'Empanada de carne (al horno)',
  milanesa: 'Milanesa de carne (al horno)',
  pizza: 'Pizza de muzzarella',
  hamburguesa: 'Hamburguesa simple (pan + medallón)',
  pancho: 'Pancho simple',
  cafe: 'Café de filtro / americano',
  leche: 'Leche entera',
  yogur: 'Yogur entero natural',
  pan: 'Pan francés',
  arroz: 'Arroz blanco cocido',
  fideo: 'Fideos secos (solos, cocidos)',
  pollo: 'Pechuga de pollo a la plancha',
  huevo: 'Huevo duro',
  helado: 'Helado de dulce de leche',
  alfajor: 'Alfajor de chocolate',
  tostada: 'Tostadas de pan francés',
  manzana: 'Manzana roja',
  queso: 'Queso cremoso',
  cerveza: 'Cerveza rubia',
  vino: 'Vino tinto',
  gaseosa: 'Gaseosa cola',
  galletita: 'Galletitas de agua',
  scoop: 'Whey protein concentrada',
  whey: 'Whey protein concentrada',
  proteina: 'Whey protein concentrada',
  batido: 'Batido de proteína con agua',
  chipa: 'Chipá',
};
const singular = (w: string) => w.replace(/es$/, '').replace(/s$/, '');

/**
 * Busca un alimento con tolerancia a errores: primero en tu base y después en el catálogo mundial.
 * Tu base gana si coincide igual o mejor (respeta los valores que cargaste vos).
 */
export function fuzzyMatchFood(query: string, pool: Pick<FoodPool, 'foods' | 'catalog'>, minScore = 25): { food: FoodItem; score: number; from: 'base' | 'catalogo' } | null {
  const mine = bestMatch(pool.foods, query, minScore);
  if (mine && mine.score >= 70) return { food: mine.item, score: mine.score, from: 'base' };
  const catalog = pool.catalog ?? catalogFoods();
  const nq = normalizeText(query);
  // v12.1: plural → singular palabra por palabra ("empanadas de carne" → "empanada de carne", no "Pan de carne").
  const sing = nq.split(' ').map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)).join(' ');
  const generic = GENERIC_DEFAULTS[nq] ?? GENERIC_DEFAULTS[singular(nq)] ?? GENERIC_DEFAULTS[sing];
  // Tu base ya ganó arriba si coincidía fuerte (≥70); una coincidencia parcial ("carne" en "Carne vacuna magra") no tapa al genérico.
  if (generic) {
    const g = catalog.find((f) => f.name === generic);
    if (g) return { food: g, score: 90, from: 'catalogo' };
  }
  let cat = bestMatch(catalog, query, minScore);
  if (sing !== nq && (!cat || cat.score < 90)) {
    const alt = bestMatch(catalog, sing, minScore);
    if (alt && (!cat || alt.score > cat.score)) cat = alt;
  }
  if (mine && (!cat || mine.score >= cat.score)) return { food: mine.item, score: mine.score, from: 'base' };
  if (cat) return { food: cat.item, score: cat.score, from: 'catalogo' };
  // Último intento: sin la última palabra ("huevos revueltos con queso" → "huevos revueltos").
  const words = normalizeText(query).split(' ');
  if (words.length > 1) return fuzzyMatchFood(words.slice(0, -1).join(' '), pool, minScore);
  return null;
}

const nutrientsFor = (food: FoodItem, grams: number) => {
  const k = grams / food.baseAmount;
  return {
    ...macrosFor(food, grams),
    ...(food.sodiumMg != null ? { sodiumMg: Math.round(food.sodiumMg * k) } : {}),
    ...(food.potassiumMg != null ? { potassiumMg: Math.round(food.potassiumMg * k) } : {}),
  };
};

/** Un alimento simple ("2 medialunas", "150 g de pollo") → ítem con gramos y macros. */
export function resolveSimple(raw: string, pool: FoodPool): ResolvedItem {
  const chunk = parseChunk(raw);
  const hit = fuzzyMatchFood(chunk.foodText, pool);
  if (!hit) {
    return { raw, name: chunk.foodText, food: null, grams: 0, portionLabel: '', calories: 0, protein: 0, carbs: 0, fat: 0, source: 'sin-coincidencia' };
  }
  const { grams, label } = resolveGrams(chunk, hit.food);
  return { raw, name: hit.food.name, food: hit.food, grams: Math.round(grams), portionLabel: label, ...nutrientsFor(hit.food, grams), source: hit.from };
}

// ---------------------------------------------------------------------------
// Platos compuestos
// ---------------------------------------------------------------------------

interface Component {
  /** Texto que se busca en tu base / catálogo. */
  q: string;
  grams: number;
  label: string;
}

/** Bases de platos armados: lo que siempre trae (el resto se agrega con "con …"). */
const DISH_BASES: { re: RegExp; name: string; parts: Component[]; completa: string[] }[] = [
  { re: /\bhamburguesa(s)? triple\b/, name: 'Hamburguesa triple', parts: [{ q: 'Pan de hamburguesa', grams: 60, label: '1 pan' }, { q: 'Hamburguesa casera (medallón solo)', grams: 300, label: '3 medallones' }], completa: ['queso', 'lechuga', 'tomate'] },
  { re: /\bhamburguesa(s)? doble\b/, name: 'Hamburguesa doble', parts: [{ q: 'Pan de hamburguesa', grams: 60, label: '1 pan' }, { q: 'Hamburguesa casera (medallón solo)', grams: 200, label: '2 medallones' }], completa: ['queso', 'lechuga', 'tomate', 'huevo', 'mayonesa'] },
  { re: /\bhamburguesa(s)?\b/, name: 'Hamburguesa', parts: [{ q: 'Pan de hamburguesa', grams: 60, label: '1 pan' }, { q: 'Hamburguesa casera (medallón solo)', grams: 100, label: '1 medallón' }], completa: ['queso', 'lechuga', 'tomate'] },
  { re: /\blomito\b/, name: 'Lomito', parts: [{ q: 'Pan francés', grams: 100, label: '1 pan' }, { q: 'Lomo a la plancha', grams: 150, label: '1 bife de lomo' }], completa: ['jamon', 'queso', 'huevo', 'lechuga', 'tomate', 'mayonesa'] },
  { re: /\bpancho(s)?\b|\bhot ?dog\b/, name: 'Pancho', parts: [{ q: 'Pan de pancho', grams: 50, label: '1 pan' }, { q: 'Salchicha de Viena', grams: 40, label: '1 salchicha' }], completa: ['papas pay', 'mostaza', 'ketchup'] },
  { re: /\bchoripan\b/, name: 'Choripán', parts: [{ q: 'Pan francés', grams: 80, label: '1 pan' }, { q: 'Chorizo parrillero', grams: 100, label: '1 chorizo' }], completa: ['chimichurri', 'salsa criolla'] },
  { re: /\b(sandwich|sanguche|sanguchito) de milanesa\b/, name: 'Sándwich de milanesa', parts: [{ q: 'Pan francés', grams: 80, label: '1 pan' }, { q: 'Milanesa de carne (al horno)', grams: 150, label: '1 milanesa' }], completa: ['lechuga', 'tomate', 'mayonesa'] },
  { re: /\btostado\b/, name: 'Tostado', parts: [{ q: 'Pan lactal blanco', grams: 50, label: '2 rodajas' }], completa: ['jamon', 'queso'] },
];

/** Agregados con su porción estándar. */
const TOPPINGS: { re: RegExp; q: string; grams: number; label: string }[] = [
  { re: /^lechuga$/, q: 'Lechuga', grams: 20, label: '1 hoja' },
  { re: /^tomates?$/, q: 'Tomate', grams: 40, label: '2 rodajas' },
  { re: /^huevos?( fritos?)?$/, q: 'Huevo frito', grams: 55, label: '1 huevo' },
  { re: /^mayonesa$|^mayo$/, q: 'Mayonesa', grams: 15, label: '1 cucharada' },
  { re: /^ketchup$/, q: 'Ketchup', grams: 15, label: '1 cucharada' },
  { re: /^mostaza$/, q: 'Mostaza', grams: 10, label: '1 cucharadita' },
  { re: /^(queso cheddar|cheddar)$/, q: 'Queso cheddar', grams: 20, label: '1 feta' },
  { re: /^queso$|^queso de maquina$|^tybo$/, q: 'Queso de máquina / tybo', grams: 20, label: '1 feta' },
  { re: /^(panceta|bacon)$/, q: 'Panceta / bacon', grams: 20, label: '2 fetas' },
  { re: /^jamon$/, q: 'Jamón cocido', grams: 20, label: '1 feta' },
  { re: /^cebolla( caramelizada)?$/, q: 'Cebolla salteada', grams: 25, label: 'Cebolla' },
  { re: /^palta$/, q: 'Palta', grams: 40, label: '1/4 palta' },
  { re: /^pepinillos?|^pickles?$/, q: 'Pickles / pepinillos', grams: 15, label: 'Pepinillos' },
  { re: /^(salsa )?barbacoa$/, q: 'Salsa barbacoa', grams: 15, label: '1 cucharada' },
  { re: /^papas pay$/, q: 'Papas pay', grams: 15, label: 'Papas pay' },
  { re: /^chimichurri$/, q: 'Chimichurri', grams: 15, label: '1 cucharada' },
  { re: /^(salsa )?criolla$/, q: 'Salsa criolla', grams: 30, label: '2 cucharadas' },
  { re: /^salsa golf$/, q: 'Salsa golf', grams: 15, label: '1 cucharada' },
  { re: /^(rucula|rúcula)$/, q: 'Rúcula', grams: 10, label: 'Rúcula' },
  { re: /^morron(es)?$/, q: 'Morrón rojo al horno', grams: 30, label: 'Morrón' },
];

const toppingFor = (t: string) => TOPPINGS.find((x) => x.re.test(normalizeText(t).replace(/^(un|una|unos|unas|el|la|los|las|de|doble)\s+/, '')));

/** Lista "lechuga, tomate, huevo y mayonesa" → partes. */
const listParts = (s: string) =>
  s
    .split(/\s*(?:,|\by\b|\be\b|\bcon\b|\bmas\b)\s*/)
    .map((x) => normalizeText(x))
    .filter(Boolean)
    // "lechuga tomate huevo" (dictado sin comas): si cada palabra es un agregado, se separan.
    .flatMap((x) => (x.includes(' ') && !toppingFor(x) && x.split(' ').every((w) => !!toppingFor(w)) ? x.split(' ') : [x]));

function ingredientFrom(food: FoodItem, grams: number, label: string): RecipeIngredient {
  const m = nutrientsFor(food, grams);
  return { foodId: food.id ?? 0, foodName: food.name, portionLabel: label, totalGramsOrMl: Math.round(grams), calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, ...(m.fiber != null ? { fiber: m.fiber } : {}) };
}

function totalsOf(ings: RecipeIngredient[]) {
  return {
    calories: Math.round(ings.reduce((a, i) => a + i.calories, 0)),
    protein: r1(ings.reduce((a, i) => a + i.protein, 0)),
    carbs: r1(ings.reduce((a, i) => a + i.carbs, 0)),
    fat: r1(ings.reduce((a, i) => a + i.fat, 0)),
    grams: Math.round(ings.reduce((a, i) => a + i.totalGramsOrMl, 0)),
  };
}

/** ¿El texto es un plato armado con agregados? Devuelve el desglose o null. */
export function decomposeDish(raw: string, pool: FoodPool): ResolvedItem | null {
  const t = normalizeText(raw);
  const base = DISH_BASES.find((d) => d.re.test(t));
  if (!base) return null;
  // Sin borrar las comas: separan los agregados.
  const keepCommas = raw.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const afterCon = keepCommas.split(/\bcon\b/).slice(1).join(' con ');
  const completa = /\bcompleta?\b|\bcompletos?\b/.test(t);
  const extras = [...(completa ? base.completa : []), ...listParts(afterCon)];
  if (!extras.length) return null;
  // Cantidad delante ("2 hamburguesas …") multiplica el plato entero.
  const qty = parseChunk(raw).quantity || 1;
  const ings: RecipeIngredient[] = [];
  const unknown: string[] = [];
  for (const part of base.parts) {
    const hit = fuzzyMatchFood(part.q, pool, 40);
    if (hit) ings.push(ingredientFrom(hit.food, part.grams * qty, part.label));
  }
  const seenExtra = new Set<string>();
  for (const e of extras) {
    const top = toppingFor(e);
    const key = top?.q ?? e;
    if (seenExtra.has(key)) continue;
    seenExtra.add(key);
    const doble = /\bdoble\b/.test(e) ? 2 : 1;
    if (top) {
      const hit = fuzzyMatchFood(top.q, pool, 40);
      if (hit) ings.push(ingredientFrom(hit.food, top.grams * doble * qty, top.label));
      continue;
    }
    const simple = resolveSimple(e, pool);
    if (simple.food) ings.push(ingredientFrom(simple.food, simple.grams * qty, simple.portionLabel));
    else unknown.push(e);
  }
  if (!ings.length) return null;
  const tot = totalsOf(ings);
  const extraNames = extras.filter((e) => !unknown.includes(e));
  return {
    raw,
    name: `${base.name}${extraNames.length ? ` con ${extraNames.join(', ')}` : ''}`.replace(/, ([^,]+)$/, ' y $1'),
    food: null,
    grams: tot.grams,
    portionLabel: qty > 1 ? `${qty} unidades` : '1 unidad',
    calories: tot.calories,
    protein: tot.protein,
    carbs: tot.carbs,
    fat: tot.fat,
    ingredients: ings,
    source: 'plato',
    ...(unknown.length ? { note: `No encontré: ${unknown.join(', ')}` } : {}),
  };
}

// ---------------------------------------------------------------------------
// Combos guardados con variantes al vuelo
// ---------------------------------------------------------------------------

const STOP = new Set(['mi', 'mis', 'el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'tome', 'comi', 'hoy', 'me', 'hice']);

/** Encuentra un combo guardado mencionado en el texto ("mi batido", "el desayuno de siempre"). */
export function findSavedMeal(text: string, recipes: SavedRecipe[]): { recipe: SavedRecipe; rest: string } | null {
  const t = normalizeText(text);
  const head = t.split(/\b(?:con|sin|pero|doble|triple|agregando|agregandole|mas)\b/)[0].trim();
  const headWords = head.split(' ').filter((w) => !STOP.has(w));
  if (!headWords.length) return null;
  let best: { recipe: SavedRecipe; score: number } | null = null;
  for (const r of recipes) {
    const name = normalizeText(r.name);
    const nameWords = name.split(' ').filter((w) => !STOP.has(w));
    let score = scoreFoodMatch(name, headWords.join(' '));
    // "Mi batido" guardado: el texto "mi batido" debe coincidir aunque haya más palabras alrededor.
    if (nameWords.length && nameWords.every((w) => headWords.some((h) => scoreFoodMatch(w, h) >= 70))) score = Math.max(score, 90);
    const mentionsMi = /\bmis?\b/.test(head) || /\bde siempre\b/.test(t);
    if (score >= 40 && (mentionsMi || score >= 70) && (!best || score > best.score)) best = { recipe: r, score };
  }
  if (!best) return null;
  const idx = t.indexOf(head) + head.length;
  return { recipe: best.recipe, rest: t.slice(idx).trim() };
}

type Mod = { kind: 'add' | 'remove' | 'times'; text: string; factor?: number };

/** "pero con leche descremada y sin banana" / "con doble scoop" → modificaciones. */
export function parseModifiers(rest: string): Mod[] {
  const mods: Mod[] = [];
  let mode: 'add' | 'remove' = 'add';
  const tokens = normalizeText(rest)
    .replace(/\bpero\b/g, ' ')
    .split(/\s*(,|\by\b|\bcon\b|\bsin\b|\bagregando(?:le)?\b|\bmas\b)\s*/)
    .map((x) => x.trim())
    .filter((x) => x !== '');
  for (const tok of tokens) {
    if (tok === ',' || tok === 'y') continue;
    if (tok === 'con' || tok === 'mas' || tok.startsWith('agregando')) {
      mode = 'add';
      continue;
    }
    if (tok === 'sin') {
      mode = 'remove';
      continue;
    }
    const m = tok.match(/^(doble|triple|el doble de|x ?2|x ?3)\s*(.*)$/);
    if (m) {
      mods.push({ kind: 'times', text: m[2].replace(/^de\s+/, ''), factor: m[1].startsWith('triple') || m[1].endsWith('3') ? 3 : 2 });
      continue;
    }
    const n = tok.match(/^(\d+(?:\.\d+)?|dos|tres|cuatro)\s+(scoops?|medidas?|cucharadas?|bananas?|huevos?|rodajas?|unidades?)\b\s*(.*)$/);
    if (n && mode === 'add') {
      const words: Record<string, number> = { dos: 2, tres: 3, cuatro: 4 };
      mods.push({ kind: 'times', text: `${n[2]} ${n[3]}`.trim(), factor: words[n[1]] ?? Number(n[1]) });
      continue;
    }
    mods.push({ kind: mode, text: tok });
  }
  return mods;
}

/** Ingrediente del combo al que se refiere un texto ("scoop" → la proteína; "leche" → la leche). */
function findIngredient(ings: RecipeIngredient[], text: string): number {
  const t = normalizeText(text);
  if (!t) return -1;
  if (/\bscoops?\b|\bmedidas?\b|\bproteina\b|\bwhey\b/.test(t)) {
    const i = ings.findIndex((x) => /scoop|medida/.test(normalizeText(x.portionLabel)) || /whey|prote/.test(normalizeText(x.foodName)));
    if (i >= 0) return i;
  }
  let best = -1;
  let bestScore = 0;
  ings.forEach((x, i) => {
    const s = Math.max(scoreFoodMatch(x.foodName, t), scoreFoodMatch(x.foodName, t.split(' ')[0]));
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return bestScore >= 25 ? best : -1;
}

const scaleIng = (x: RecipeIngredient, f: number): RecipeIngredient => ({
  ...x,
  totalGramsOrMl: Math.round(x.totalGramsOrMl * f),
  calories: Math.round(x.calories * f),
  protein: r1(x.protein * f),
  carbs: r1(x.carbs * f),
  fat: r1(x.fat * f),
  ...(x.fiber != null ? { fiber: r1(x.fiber * f) } : {}),
  portionLabel: f === 1 ? x.portionLabel : `${x.portionLabel} ×${String(r1(f)).replace('.', ',')}`,
});

/** Aplica "con / sin / doble" a un combo guardado y recalcula todo. */
export function applySavedMealVariants(recipe: SavedRecipe, rest: string, pool: FoodPool, raw = rest): ResolvedItem {
  // Una porción del combo (si la tanda rinde varias, se toma 1).
  const servings = recipe.servings && recipe.servings > 0 ? recipe.servings : 1;
  let ings = recipe.ingredients.map((x) => scaleIng(x, 1 / servings)).map((x) => ({ ...x, portionLabel: x.portionLabel.replace(/ ×[\d,]+$/, '') }));
  const notes: string[] = [];
  let wholeFactor = 1;
  for (const mod of parseModifiers(rest)) {
    if (mod.kind === 'times') {
      const i = findIngredient(ings, mod.text);
      if (i >= 0) {
        ings[i] = scaleIng(ings[i], mod.factor!);
        notes.push(`${mod.factor === 3 ? 'triple' : 'doble'} ${ings[i].foodName.toLowerCase()}`);
      } else if (!mod.text) {
        wholeFactor *= mod.factor!;
        notes.push(`×${mod.factor}`);
      }
      continue;
    }
    if (mod.kind === 'remove') {
      const i = findIngredient(ings, mod.text);
      if (i >= 0) {
        notes.push(`sin ${ings[i].foodName.toLowerCase()}`);
        ings = ings.filter((_, k) => k !== i);
      }
      continue;
    }
    // Agregar o reemplazar: "con leche descremada" cambia la leche que ya tenía (mismos ml).
    const hit = fuzzyMatchFood(parseChunk(mod.text).foodText, pool, 40);
    if (!hit) continue;
    const family = normalizeText(hit.food.name).split(' ')[0];
    const same = ings.findIndex((x) => normalizeText(x.foodName).split(' ')[0] === family);
    if (same >= 0 && normalizeText(ings[same].foodName) !== normalizeText(hit.food.name)) {
      ings[same] = ingredientFrom(hit.food, ings[same].totalGramsOrMl, ings[same].portionLabel);
      notes.push(`con ${hit.food.name.toLowerCase()}`);
    } else if (same < 0) {
      const simple = resolveSimple(mod.text, pool);
      if (simple.food) {
        ings.push(ingredientFrom(simple.food, simple.grams, simple.portionLabel));
        notes.push(`+ ${simple.food.name.toLowerCase()}`);
      }
    }
  }
  if (wholeFactor !== 1) ings = ings.map((x) => scaleIng(x, wholeFactor));
  const tot = totalsOf(ings);
  return {
    raw,
    name: recipe.name,
    food: null,
    grams: tot.grams,
    portionLabel: wholeFactor !== 1 ? `${wholeFactor} porciones` : '1 porción',
    calories: tot.calories,
    protein: tot.protein,
    carbs: tot.carbs,
    fat: tot.fat,
    ingredients: ings,
    recipeId: recipe.id,
    source: 'combo',
    ...(notes.length ? { note: notes.join(' · ') } : {}),
  };
}

// ---------------------------------------------------------------------------
// Frase completa de comidas
// ---------------------------------------------------------------------------

const isToppingList = (s: string) => {
  const parts = listParts(s);
  return parts.length > 0 && parts.every((p) => !!toppingFor(p));
};

/** Une de nuevo los pedazos que splitPhrase separó por comas dentro de un plato o combo ("con lechuga, tomate, huevo"). */
export function chunkMeals(text: string, recipes: SavedRecipe[]): string[] {
  const parts = splitPhrase(text);
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    const n = normalizeText(part);
    if (prev) {
      const prevN = normalizeText(prev);
      const prevIsDish = DISH_BASES.some((d) => d.re.test(prevN)) && /\bcon\b/.test(prevN);
      const prevIsCombo = !!findSavedMeal(prev, recipes);
      if ((prevIsDish && isToppingList(part)) || (prevIsCombo && /^(sin|con|doble|triple|pero|agregando)\b/.test(n))) {
        out[out.length - 1] = `${prev}, ${part}`;
        continue;
      }
    }
    out.push(part);
  }
  return out;
}

/** Resuelve un texto de comidas en ítems: combos guardados → platos compuestos → alimentos simples. */
export function resolveMealText(text: string, pool: FoodPool): ResolvedItem[] {
  const out: ResolvedItem[] = [];
  for (const chunk of chunkMeals(text, pool.recipes)) {
    const combo = findSavedMeal(chunk, pool.recipes);
    if (combo) {
      out.push(applySavedMealVariants(combo.recipe, combo.rest, pool, chunk));
      continue;
    }
    const dish = decomposeDish(chunk, pool);
    if (dish) {
      out.push(dish);
      continue;
    }
    out.push(resolveSimple(chunk, pool));
  }
  return out;
}
