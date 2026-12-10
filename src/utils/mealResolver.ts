import { matchSupplementFood } from '../services/supplementFoods';
import type { FoodItem, RecipeIngredient, SavedRecipe } from '../types/nutrition';
import { catalogFoods } from './catalogFoods';
import { AR_SYNONYM_GROUPS, editDistance, normalizeText, scoreFoodMatch, wordVariants } from './foodSearch';
import { WORLD_CATALOG } from '../data/worldCatalog';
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
  /** v12.2 (plato entendido por IA): alimento y gramos de cada componente, para editarlos uno por uno. No se guarda. */
  parts?: { food: FoodItem; grams: number }[];
  /** v12.4: pidió guardar esta comida como combinada reutilizable con este nombre (no se guarda en la comida). */
  saveAsComboName?: string;
  /** Casilla "💾 Guardar también en Mis Combinadas" (por defecto, marcada). */
  saveAsCombo?: boolean;
  /** Alimento creado en la revisión: "ia" (✨ Estimado IA) o "manual" (➕ Crear alimento rápido). */
  created?: 'ia' | 'manual' | 'foto';
  /** Casilla "Guardar en mis alimentos": false = sólo se anota en el día, no se agrega a la base. */
  keepInFoods?: boolean;
}

export interface FoodPool {
  foods: FoodItem[];
  recipes: SavedRecipe[];
  /** Por defecto, todo el catálogo mundial. */
  catalog?: FoodItem[];
  /** Suplementos cargados (como alimentos en memoria): "proteína" / "creatina" son los propios, no el catálogo. */
  supplements?: FoodItem[];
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
  // "Verdura" a secas: todas las verduras del catálogo la tienen de alias (y la más corta era "Papa frita").
  verdura: 'Verduras mixtas hervidas',
  verduras: 'Verduras mixtas hervidas',
  'verduras hervidas': 'Verduras mixtas hervidas',
  // Triples de miga (~70 g cada uno): el clásico es de jamón y queso.
  triple: 'Sándwich de miga triple de jamón y queso',
  'triple de miga': 'Sándwich de miga triple de jamón y queso',
  'sanguche de miga triple': 'Sándwich de miga triple de jamón y queso',
  'sandwich de miga triple': 'Sándwich de miga triple de jamón y queso',
  'sanguche de miga jamon y queso': 'Sándwich de miga triple de jamón y queso',
  'sandwich de miga jamon y queso': 'Sándwich de miga triple de jamón y queso',
  'triple de verdura': 'Sándwich de miga triple de verdura',
  'sanguche de miga triple de verdura': 'Sándwich de miga triple de verdura',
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
  chocolate: 'Chocolate con leche',
  'mate cocido': 'Mate cocido',
  pescado: 'Merluza (filet) al horno',
  'pescado al horno': 'Merluza (filet) al horno',
  'pescado a la plancha': 'Merluza (filet) a la plancha',
  merluza: 'Merluza (filet) al horno',
  calabaza: 'Zapallo / calabaza hervido',
  zapallo: 'Zapallo / calabaza hervido',
  'calabaza al horno': 'Zapallo / calabaza al horno',
  'zapallo al horno': 'Zapallo / calabaza al horno',
  'whey protein': 'Whey protein concentrada',
  'proteina en polvo': 'Whey protein concentrada',
  ensalada: 'Ensalada mixta (lechuga, tomate y cebolla)',
  'barrita de proteina': 'Barrita proteica',
  'barrita proteica': 'Barrita proteica',
  'barra de proteina': 'Barrita proteica',
  'barrita de cereal': 'Barrita de cereal',
  barrita: 'Barrita de cereal',
  te: 'Té negro',
  paleta: 'Paleta cocida',
  jamon: 'Jamón cocido',
  'galletitas sin sal': 'Galletitas de agua sin sal',
  'galletita sin sal': 'Galletitas de agua sin sal',
  mate: 'Mate amargo',
  // Bloque 1: lo genérico y simple antes que platos compuestos o variantes raras.
  'queso crema': 'Queso crema para untar',
  'queso blanco': 'Queso crema para untar',
  'pollo al horno': 'Pechuga de pollo al horno',
  'pollo a la plancha': 'Pechuga de pollo a la plancha',
  'pollo a la parrilla': 'Pechuga de pollo a la parrilla',
  'pollo grillado': 'Pechuga de pollo a la plancha',
  'pollo hervido': 'Pechuga de pollo a la plancha',
  pechuga: 'Pechuga de pollo a la plancha',
  'pechuga de pollo': 'Pechuga de pollo a la plancha',
  'pechuga a la plancha': 'Pechuga de pollo a la plancha',
  'pechuga al horno': 'Pechuga de pollo al horno',
  carne: 'Carne vacuna cocida (promedio)',
  'carne vacuna': 'Carne vacuna cocida (promedio)',
  'carne cocida': 'Carne vacuna cocida (promedio)',
  'carne asada': 'Carne vacuna cocida (promedio)',
  'carne a la plancha': 'Carne vacuna cocida (promedio)',
  'carne al horno': 'Carne vacuna cocida (promedio)',
  bife: 'Bife de chorizo a la parrilla',
  'bife de chorizo': 'Bife de chorizo a la parrilla',
  'bife de lomo': 'Lomo a la parrilla',
  lomo: 'Lomo a la parrilla',
  'bife angosto': 'Bife angosto a la parrilla',
  'ojo de bife': 'Ojo de bife a la parrilla',
  salmon: 'Salmón rosado a la plancha',
  brocoli: 'Brócoli hervido',
  mani: 'Maní tostado salado',
  torta: 'Torta (porción promedio)',
  'sandwich de miga': 'Sándwich de miga triple de jamón y queso',
  'sanguche de miga': 'Sándwich de miga triple de jamón y queso',
  'sanguchito de miga': 'Sándwich de miga triple de jamón y queso',
  'sandwichito de miga': 'Sándwich de miga triple de jamón y queso',
  salsa: 'Salsa de tomate (tuco)',
  'salsa de tomate': 'Salsa de tomate (tuco)',
  coca: 'Gaseosa cola',
  'coca cola': 'Gaseosa cola',
  cocacola: 'Gaseosa cola',
  aceituna: 'Aceitunas verdes',
  lenteja: 'Lentejas cocidas',
  'papas fritas': 'Papas fritas',
  'papa frita': 'Papas fritas',
  'mantequilla de mani': 'Pasta de maní',
  'pasta de mani': 'Pasta de maní',
  'pizza de muzza': 'Pizza de muzzarella',
  'pizza muzza': 'Pizza de muzzarella',
  'pizza de muzzarella': 'Pizza de muzzarella',
  'pizza de mozzarella': 'Pizza de muzzarella',
  ravioles: 'Ravioles de ricota (solos, cocidos)',
  raviol: 'Ravioles de ricota (solos, cocidos)',
  'ravioles con salsa': 'Ravioles de ricota con tuco',
  'fideos con salsa': 'Fideos secos con tuco',
  'noquis con salsa': 'Ñoquis de papa con tuco',
  noquis: 'Ñoquis de papa (solos, cocidos)',
  'sorrentinos con salsa': 'Sorrentinos de jamón y queso con tuco',
};
const singular = (w: string) => w.replace(/es$/, '').replace(/s$/, '');

// ---------------------------------------------------------------------------
// Matching ESTRICTO (v12.1): confianza 0–1, umbral 0,82. Antes de inventar, "No reconocido".
// ---------------------------------------------------------------------------

/** Umbral mínimo de confianza para aceptar un alimento sin preguntar. */
export const STRICT_MIN = 0.82;

const STOPWORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'e', 'al', 'a', 'en', 'un', 'una', 'unos', 'unas', 'o', 'para', 'tipo', 'estilo']);
/** Palabras del nombre que describen y no cuentan para la cobertura ("(promedio)", "casero"). */
const SOFT = new Set(['promedio', 'casero', 'casera', 'caseros', 'caseras', 'comun', 'clasico', 'clasica', 'tradicional', 'natural', 'entero', 'entera', 'cocido', 'cocida', 'crudo', 'cruda', 'solo', 'sola', 'estimado']);
const contentTokens = (s: string) => normalizeText(s).split(' ').filter((w) => w && !STOPWORDS.has(w) && !/^\d+$/.test(w));

const SYN = new Map<string, Set<string>>();
for (const g of AR_SYNONYM_GROUPS) {
  const words = g.map(normalizeText).filter((w) => !w.includes(' '));
  for (const w of words) SYN.set(w, new Set([...(SYN.get(w) ?? []), ...words.filter((x) => x !== w)]));
}

/** Qué tan bien un token de la búsqueda coincide con un token del nombre: 1 exacto · 0,97 sinónimo · 0,9 error de tipeo. */
function tokenScore(q: string, n: string): number {
  const qv = wordVariants(q);
  const nv = wordVariants(n);
  if (qv.some((v) => nv.includes(v))) return 1;
  if (qv.some((v) => SYN.get(v) && nv.some((x) => SYN.get(v)!.has(x)))) return 0.97;
  // Errores de tipeo sólo en palabras largas: "vanana" ~ "banana", "durazn" ~ "durazno". "como" nunca es "lomo".
  if (q.length >= 5 && n.length >= 4) {
    // 2 letras de diferencia sólo en palabras largas con el mismo principio y final ("tornillo" ≠ "tortilla").
    const max = q.length >= 8 && q.slice(0, 2) === n.slice(0, 2) && q.at(-1) === n.at(-1) ? 2 : 1;
    // Mismo largo (letra cambiada: "vanana" ~ "banana") pesa más que una letra de más o de menos ("anana").
    if (qv.some((v) => nv.some((x) => x.length === v.length && editDistance(v, x, max) <= max))) return 0.9;
    if (qv.some((v) => nv.some((x) => editDistance(v, x, max) <= max))) return 0.88;
  }
  return 0;
}

/**
 * Confianza (0–1) de que `name` es lo que se dijo en `query`. Cada palabra dicha tiene que estar en el nombre
 * (exacta, sinónimo o con un error de tipeo); si sobra alguna, la confianza cae por debajo del umbral.
 */
export function matchConfidence(name: string, query: string): number {
  const nq = normalizeText(query);
  const nn = normalizeText(name);
  if (!nq || !nn) return 0;
  if (nn === nq || wordVariants(nn).includes(nq) || wordVariants(nq).includes(nn)) return 1;
  const q = contentTokens(query);
  const n = contentTokens(name);
  if (!q.length || !n.length) return 0;
  const used = new Set<number>();
  let minTok = 1;
  let matched = 0;
  for (const qt of q) {
    let best = 0;
    let at = -1;
    n.forEach((nt, i) => {
      const sc = tokenScore(qt, nt);
      if (sc > best || (sc === best && sc > 0 && used.has(at) && !used.has(i))) {
        best = sc;
        at = i;
      }
    });
    if (best === 0) return Math.min(0.5, 0.5 * (matched / q.length));
    matched++;
    used.add(at);
    minTok = Math.min(minTok, best);
  }
  const hard = n.filter((w) => !SOFT.has(w));
  const coverage = hard.length ? [...used].filter((i) => !SOFT.has(n[i])).length / hard.length : 1;
  const head = tokenScore(q[0], n[0]) > 0 ? 1 : 0;
  return Math.round((0.8 + 0.1 * Math.min(1, coverage) + 0.1 * head) * minTok * 1000) / 1000;
}

/**
 * Parecido semántico-léxico (0–1) entre un nombre de la base y lo que entendió la IA: coeficiente de Dice sobre las
 * palabras con contenido (sinónimos y errores de tipeo cuentan). "medallón de carne de hamburguesa" ~ "Hamburguesa
 * casera (medallón solo)" = 0,8; ~ "Medallón de merluza" = 0,33. Se usa sólo dentro de la misma familia de alimentos.
 */
export function semanticSimilarity(name: string, query: string): number {
  const exact = matchConfidence(name, query);
  if (exact >= STRICT_MIN) return exact;
  const q = contentTokens(query).filter((w) => !SOFT.has(w));
  const n = contentTokens(name).filter((w) => !SOFT.has(w));
  if (!q.length || !n.length) return 0;
  const used = new Set<number>();
  let hit = 0;
  for (const qt of q) {
    let best = 0;
    let at = -1;
    n.forEach((nt, i) => {
      if (used.has(i)) return;
      const sc = tokenScore(qt, nt);
      if (sc > best) {
        best = sc;
        at = i;
      }
    });
    if (at >= 0) {
      used.add(at);
      hit += best;
    }
  }
  return Math.round(((2 * hit) / (q.length + n.length)) * 1000) / 1000;
}

/** Variantes que sólo cuentan si se dijeron: "con …" (plato compuesto), frito, rebozado, inflado, saborizado, light. */
const ODD_WORDS = ['con', 'frito', 'frita', 'fritos', 'fritas', 'rebozado', 'rebozada', 'inflado', 'saborizado', 'saborizada', 'light', 'diet', 'relleno', 'rellena'];
function oddPenalty(name: string, query: string): number {
  const n = ` ${normalizeText(name)} `;
  const q = ` ${normalizeText(query)} `;
  return ODD_WORDS.reduce((acc, w) => acc + (n.includes(` ${w} `) && !q.includes(` ${w} `) ? 0.03 : 0), 0);
}

/** Mejor alimento de una lista por confianza (empates: el nombre más corto, o sea el más genérico). */
export function bestStrict<T extends { name: string }>(items: T[], query: string, aliasesOf?: (item: T) => string[] | undefined): { item: T; conf: number } | null {
  let best: { item: T; conf: number; rank: number } | null = null;
  for (const item of items) {
    let conf = matchConfidence(item.name, query);
    const al = aliasesOf?.(item);
    if (al) for (const a of al) conf = Math.max(conf, Math.min(0.92, matchConfidence(a, query)));
    if (conf < STRICT_MIN) continue;
    // Lo simple antes que el plato compuesto o la variante rara cuando no se la nombró ("ravioles" ≠ "con tuco").
    const rank = conf - oddPenalty(item.name, query);
    if (!best || rank > best.rank || (rank === best.rank && item.name.length < best.item.name.length)) best = { item, conf, rank };
  }
  return best ? { item: best.item, conf: best.conf } : null;
}

const CATALOG_ALIASES = new Map<string, string[]>(WORLD_CATALOG.filter((c) => c.aliases?.length).map((c) => [c.name, c.aliases!]));

/**
 * Busca un alimento con matching estricto: tu base primero, después el genérico ("medialuna" = de manteca) y el
 * catálogo mundial. Si nada alcanza la confianza mínima (0,82), devuelve null: se muestra "No reconocido".
 * `score` = confianza × 100.
 */
const OWN_STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'e', 'un', 'una', 'unos', 'unas', 'mi', 'mis', 'su', 'que', 'a', 'al', 'en', 'sabor', 'marca', 'tipo', 'mas']);
/** Lo que se dice para señalar algo propio ("que guardé ayer", "que escaneé") no es parte del nombre. */
const OWN_HINT = /\b(?:(?:el|la|lo)\s+)?que\s+(?:(?:te|me|le|les)\s+)?(?:guarde|escanee|cargue|anote|saque|compre|registre|pase|mostre|pasaste)(?:\s+(?:ayer|hoy|antes|el otro dia|la otra vez|recien|anoche))?\b/g;
/** Palabras de "tipo" que se dicen delante de la marca ("el yogur … del Ilolay"): una sola puede sobrar. */
const OWN_KIND = new Set(['leche', 'yogur', 'yogurt', 'bebida', 'batido', 'producto', 'postre', 'queso', 'cereal', 'barrita', 'galletita']);
const ownTokens = (s: string) =>
  normalizeText(s.replace(/\+/g, ' mas ').replace(OWN_HINT, ' '))
    .split(' ')
    .filter((w) => w.length >= 2 && !OWN_STOP.has(w) && !/^\d/.test(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
const tokEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * Coincidencia por palabras SÓLO contra lo propio de la persona (sus alimentos cargados a mano o escaneados, y sus
 * combinadas): "yogur frutilla proteina" encuentra "Yogur de frutilla con proteína" aunque falten "de" y "con" o
 * cambie el orden. Cada palabra dicha tiene que estar en el nombre (o la marca) y lo dicho tiene que cubrir al menos el
 * 60 % del nombre. El catálogo genérico NO pasa por acá: ahí sigue la coincidencia estricta (nunca recetas al azar).
 * coverage 1 = se nombraron todas las palabras del producto.
 */
export function matchOwnByTokens<T extends { name: string; brand?: string }>(query: string, items: T[]): { item: T; coverage: number } | null {
  const q = ownTokens(query);
  if (!q.length) return null;
  let best: { item: T; coverage: number; len: number } | null = null;
  for (const it of items) {
    const f = ownTokens(`${it.name} ${it.brand ?? ''}`);
    if (!f.length) continue;
    const miss = q.filter((w) => !f.some((x) => tokEq(w, x)));
    // Una palabra de "tipo" de más se tolera si lo demás nombra al producto con al menos 2 palabras.
    if (miss.length > 1 || (miss.length === 1 && (!OWN_KIND.has(miss[0]) || q.length - 1 < 2))) continue;
    const named = ownTokens(it.name);
    const coverage = named.length ? named.filter((x) => q.some((w) => tokEq(w, x))).length / named.length : 0;
    if (coverage < 0.6 || (q.length === 1 && named.length > 1 && coverage < 1)) continue;
    if (!best || coverage > best.coverage || (coverage === best.coverage && it.name.length < best.len)) best = { item: it, coverage, len: it.name.length };
  }
  return best ? { item: best.item, coverage: best.coverage } : null;
}

/** Alimentos que cargó la persona (a mano, por etiqueta o código de barras): no las copias del catálogo. */
export const ownFoods = (foods: FoodItem[]) => foods.filter((f) => f.source !== 'catalogo');

export function fuzzyMatchFood(query: string, pool: Pick<FoodPool, 'foods' | 'catalog' | 'supplements'>, _minScore?: number): { food: FoodItem; score: number; from: 'base' | 'catalogo' } | null {
  void _minScore;
  const nq = normalizeText(query);
  if (!nq) return null;
  // "Un scoop de proteína (la que cargué)": el suplemento propio manda sobre la base y el catálogo.
  const sup = matchSupplementFood(query, pool.supplements);
  if (sup) return { food: sup, score: 100, from: 'base' };
  const mine = bestStrict(pool.foods, query);
  if (mine && mine.conf >= 0.95) return { food: mine.item, score: Math.round(mine.conf * 100), from: 'base' };
  // Lo propio por palabras ("yogur frutilla proteina" → su yogur escaneado), antes que cualquier genérico.
  const own = matchOwnByTokens(query, ownFoods(pool.foods));
  if (own) return { food: own.item, score: own.coverage === 1 ? 99 : 90, from: 'base' };
  const catalog = pool.catalog ?? catalogFoods();
  const sing = nq.split(' ').map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)).join(' ');
  const generic = GENERIC_DEFAULTS[nq] ?? GENERIC_DEFAULTS[singular(nq)] ?? GENERIC_DEFAULTS[sing];
  if (generic) {
    const g = catalog.find((f) => f.name === generic);
    if (g) return { food: g, score: 100, from: 'catalogo' };
  }
  const cat = bestStrict(catalog, query, (f) => CATALOG_ALIASES.get(f.name));
  if (mine && (!cat || mine.conf >= cat.conf)) return { food: mine.item, score: Math.round(mine.conf * 100), from: 'base' };
  if (cat) return { food: cat.item, score: Math.round(cat.conf * 100), from: 'catalogo' };
  return null;
}

export const nutrientsFor = (food: FoodItem, grams: number) => {
  const k = grams / food.baseAmount;
  return {
    ...macrosFor(food, grams),
    ...(food.sodiumMg != null ? { sodiumMg: Math.round(food.sodiumMg * k) } : {}),
    ...(food.potassiumMg != null ? { potassiumMg: Math.round(food.potassiumMg * k) } : {}),
  };
};

/** Palabras de relleno que no forman parte del nombre del alimento. */
const FOOD_FILLER = /\b(?:adentro|encima|arriba|aparte|nomas|nada mas|solamente|solo un poco|un poquito|poquito|rico|rica|ricos|ricas)\b/g;
const cleanFoodText = (s: string) => s.replace(FOOD_FILLER, ' ').replace(/\s+/g, ' ').trim();

/** Ítem que no se pudo reconocer con confianza: se muestra como "⚠️ No reconocido" para elegirlo a mano. */
export function unknownItem(raw: string): ResolvedItem {
  const text = raw.trim();
  return { raw: text, name: text, food: null, grams: 0, portionLabel: '', calories: 0, protein: 0, carbs: 0, fat: 0, source: 'sin-coincidencia' };
}

/** Ítem ya resuelto para un alimento y gramos dados. */
/** Gramos enteros, salvo los suplementos propios: la creatina de 7,5 g no se redondea a 8. */
const gramsOf = (food: FoodItem, g: number) => (food.supplementId != null ? Math.round(g * 10) / 10 : Math.round(g));

export function itemFor(raw: string, food: FoodItem, grams: number, portionLabel: string, from: ResolvedItem['source']): ResolvedItem {
  return { raw, name: food.name, food, grams: gramsOf(food, grams), portionLabel, ...nutrientsFor(food, grams), source: from };
}

/** Un alimento simple ("2 medialunas", "150 g de pollo", "dos pedacitos de chocolate") → ítem con gramos y macros. */
export function resolveSimple(raw: string, pool: FoodPool): ResolvedItem {
  const chunk = parseChunk(cleanFoodText(raw));
  // "un paquete de papas fritas": primero la versión de paquete ("Papas fritas de paquete").
  const packed = chunk.unit === 'paquete' && !/paquete/.test(chunk.foodText) ? fuzzyMatchFood(`${cleanFoodText(chunk.foodText)} de paquete`, pool) : null;
  const hit = packed ?? fuzzyMatchFood(cleanFoodText(chunk.foodText), pool);
  if (!hit) return resolveSalad(raw, pool) ?? unknownItem(raw);
  const { grams, label } = resolveGrams(chunk, hit.food);
  return itemFor(raw, hit.food, grams, label, hit.from);
}

/**
 * "ensalada de lechuga tomate y zanahoria" (sin coincidencia exacta en la base): se arma con cada verdura nombrada,
 * ~60 g de cada una, en un solo ítem. Si alguna verdura no se reconoce, no se inventa: queda "No reconocido".
 */
function resolveSalad(raw: string, pool: FoodPool): ResolvedItem | null {
  const m = normalizeText(raw).match(/^(?:(?:una?|1)\s+)?ensalada\s+de\s+(.+)$/);
  if (!m) return null;
  const parts = m[1].split(/\s*,\s*|\s+y\s+|\s+con\s+|\s+/).filter((w) => w && !/^(?:de|con|y|e)$/.test(w));
  if (parts.length < 2 || parts.length > 8) return null;
  const VEG = /lechuga|tomate|zanahoria|cebolla|repollo|pepino|rucula|espinaca|choclo|huevo|palta|morron|remolacha|apio|radicheta|acelga|chaucha|arveja|aceituna|brote|kale|berro/;
  const ings: RecipeIngredient[] = [];
  for (const w of parts) {
    const hit = fuzzyMatchFood(w, pool);
    if (!hit || !VEG.test(normalizeText(hit.food.name))) return null;
    ings.push(ingredientFrom(hit.food, 60, '60 g'));
  }
  const tot = totalsOf(ings);
  const title = `Ensalada de ${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
  return { raw, name: title, food: null, ingredients: ings, grams: tot.grams, portionLabel: '1 plato', calories: tot.calories, protein: tot.protein, carbs: tot.carbs, fat: tot.fat, source: 'plato' };
}

// ---------------------------------------------------------------------------
// Platos armados: hamburguesas, lomitos, sándwiches (constructor determinístico)
// ---------------------------------------------------------------------------

interface Component {
  /** Texto que se busca en tu base / catálogo. */
  q: string;
  grams: number;
  label: string;
}

/**
 * Bases de platos armados. Con "hamburguesa" / "lomito" / "sándwich" NO se busca en combos genéricos del catálogo
 * ("Lomito completo", "Milanesa", "Empanada"): se arma con pan + carne + SOLO los agregados que se nombraron.
 */
const DISH_BASES: { re: RegExp; name: string; bread?: Component; protein?: Component & { unit: string; plural: string }; completa: string[] }[] = [
  { re: /\bhamburguesas?\b/, name: 'Hamburguesa', bread: { q: 'Pan de hamburguesa', grams: 60, label: '1 pan' }, protein: { q: 'Hamburguesa casera (medallón solo)', grams: 100, label: '1 medallón', unit: 'medallón', plural: 'medallones' }, completa: ['lechuga', 'tomate', 'queso'] },
  { re: /\blomitos?\b/, name: 'Lomito', bread: { q: 'Pan francés', grams: 100, label: '1 pan' }, protein: { q: 'Lomo a la plancha', grams: 150, label: '1 bife de lomo', unit: 'bife de lomo', plural: 'bifes de lomo' }, completa: ['jamon', 'queso', 'huevo', 'lechuga', 'tomate', 'mayonesa'] },
  { re: /\b(?:sandwich|sanguche|sanguchito|sanguich)e?s? de milanesa\b/, name: 'Sándwich de milanesa', bread: { q: 'Pan francés', grams: 80, label: '1 pan' }, protein: { q: 'Milanesa de carne (al horno)', grams: 150, label: '1 milanesa', unit: 'milanesa', plural: 'milanesas' }, completa: ['lechuga', 'tomate', 'mayonesa'] },
  { re: /\bpanchos?\b|\bhot ?dogs?\b/, name: 'Pancho', bread: { q: 'Pan de pancho', grams: 50, label: '1 pan' }, protein: { q: 'Salchicha de Viena', grams: 40, label: '1 salchicha', unit: 'salchicha', plural: 'salchichas' }, completa: ['papas pay', 'mostaza', 'ketchup'] },
  { re: /\bchoripan(?:es)?\b/, name: 'Choripán', bread: { q: 'Pan francés', grams: 80, label: '1 pan' }, protein: { q: 'Chorizo parrillero', grams: 100, label: '1 chorizo', unit: 'chorizo', plural: 'chorizos' }, completa: ['chimichurri', 'salsa criolla'] },
  { re: /\btostados?\b/, name: 'Tostado', bread: { q: 'Pan lactal blanco', grams: 50, label: '2 rodajas' }, completa: ['jamon', 'queso'] },
  { re: /\b(?:sandwich|sanguche|sanguchito|sanguich)e?s?\b/, name: 'Sándwich', bread: { q: 'Pan francés', grams: 80, label: '1 pan' }, completa: [] },
];

/** Agregados con su porción por unidad (1 feta = 20 g, 1 huevo = 55 g…). `name`: cómo se muestra en el título. */
const TOPPINGS: { re: RegExp; alias: string; q: string; grams: number; label: string; name: string }[] = [
  { re: /^lechuga$/, alias: 'lechuga', q: 'Lechuga', grams: 20, label: '1 hoja', name: 'lechuga' },
  { re: /^tomates?$/, alias: 'tomates?', q: 'Tomate crudo', grams: 40, label: '2 rodajas', name: 'tomate' },
  { re: /^huevos?( fritos?)?$/, alias: 'huevos? fritos?|huevos?', q: 'Huevo frito', grams: 55, label: '1 huevo', name: 'huevo' },
  { re: /^mayonesa$|^mayo$/, alias: 'mayonesa|mayo', q: 'Mayonesa', grams: 15, label: '1 cucharada', name: 'mayonesa' },
  { re: /^ketchup$/, alias: 'ketchup', q: 'Ketchup', grams: 15, label: '1 cucharada', name: 'ketchup' },
  { re: /^mostaza$/, alias: 'mostaza', q: 'Mostaza', grams: 10, label: '1 cucharadita', name: 'mostaza' },
  { re: /^(queso cheddar|cheddar)$/, alias: 'queso cheddar|cheddar', q: 'Queso cheddar', grams: 20, label: '1 feta', name: 'cheddar' },
  { re: /^queso$|^queso de maquina$|^tybo$|^quesos$/, alias: 'queso de maquina|quesos?|tybo', q: 'Queso de máquina / tybo', grams: 20, label: '1 feta', name: 'queso' },
  { re: /^(panceta|bacon)$/, alias: 'panceta|bacon', q: 'Panceta / bacon', grams: 20, label: '2 fetas', name: 'panceta' },
  { re: /^jamon( cocido)?$/, alias: 'jamon cocido|jamon', q: 'Jamón cocido', grams: 20, label: '1 feta', name: 'jamón' },
  { re: /^paleta( cocida)?$/, alias: 'paleta cocida|paleta', q: 'Paleta cocida', grams: 20, label: '1 feta', name: 'paleta' },
  { re: /^cebolla( caramelizada)?$/, alias: 'cebolla caramelizada|cebolla', q: 'Cebolla salteada', grams: 25, label: 'Cebolla', name: 'cebolla' },
  { re: /^palta$/, alias: 'palta', q: 'Palta', grams: 40, label: '1/4 palta', name: 'palta' },
  { re: /^pepinillos?|^pickles?$/, alias: 'pepinillos?|pickles?', q: 'Pickles / pepinillos', grams: 15, label: 'Pepinillos', name: 'pepinillos' },
  { re: /^(salsa )?barbacoa$/, alias: 'salsa barbacoa|barbacoa', q: 'Salsa barbacoa', grams: 15, label: '1 cucharada', name: 'barbacoa' },
  { re: /^papas pay$/, alias: 'papas pay', q: 'Papas pay', grams: 15, label: 'Papas pay', name: 'papas pay' },
  { re: /^chimichurri$/, alias: 'chimichurri', q: 'Chimichurri', grams: 15, label: '1 cucharada', name: 'chimichurri' },
  { re: /^(salsa )?criolla$/, alias: 'salsa criolla|criolla', q: 'Salsa criolla', grams: 30, label: '2 cucharadas', name: 'salsa criolla' },
  { re: /^salsa golf$/, alias: 'salsa golf', q: 'Salsa golf', grams: 15, label: '1 cucharada', name: 'salsa golf' },
  { re: /^rucula$/, alias: 'rucula', q: 'Rúcula', grams: 10, label: 'Rúcula', name: 'rúcula' },
  { re: /^morron(es)?$/, alias: 'morrones|morron', q: 'Morrón rojo al horno', grams: 30, label: 'Morrón', name: 'morrón' },
  { re: /^dulce de leche$/, alias: 'dulce de leche', q: 'Dulce de leche', grams: 20, label: '1 cucharada', name: 'dulce de leche' },
  { re: /^manteca$/, alias: 'manteca', q: 'Manteca', grams: 10, label: '1 cucharadita', name: 'manteca' },
  { re: /^mermelada$/, alias: 'mermelada', q: 'Mermelada', grams: 15, label: '1 cucharada', name: 'mermelada' },
];

const toppingFor = (t: string) => TOPPINGS.find((x) => x.re.test(normalizeText(t).replace(/^(un|una|unos|unas|el|la|de|doble)\s+/, '')));

const TOP_UNITS = '(?:fetas?|rodajas?|rebanadas?|hojas?|cucharadas?|cucharaditas?|porcion(?:es)?|pedazos?|pedacitos?)';
const TOP_NUM = '(\\d+|un|una|uno|dos|tres|cuatro|doble|triple)';
const TOP_WORDS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, doble: 2, triple: 3 };
const TOPPING_SCAN = new RegExp(
  `(?:\\b${TOP_NUM}\\s+)?(?:\\b${TOP_UNITS}\\s+(?:de\\s+)?)?\\b(${TOPPINGS.map((t) => t.alias)
    .join('|')
    .split('|')
    .sort((a, b) => b.length - a.length)
    .join('|')})\\b`,
  'g',
);

/** Agregados nombrados en un texto, con su cantidad: "huevo lechuga tomate una feta de paleta y dos de queso". */
export function scanToppings(text: string): { top: (typeof TOPPINGS)[number]; count: number; span: string }[] {
  const out: { top: (typeof TOPPINGS)[number]; count: number; span: string }[] = [];
  const t = normalizeText(text);
  let m: RegExpExecArray | null;
  const g = new RegExp(TOPPING_SCAN.source, 'g');
  while ((m = g.exec(t))) {
    const top = toppingFor(m[2]);
    if (!top) continue;
    const n = m[1] ? (TOP_WORDS[m[1]] ?? Number(m[1])) : 1;
    const prev = out.find((x) => x.top.q === top.q);
    if (prev) prev.count = Math.max(prev.count, n);
    else out.push({ top, count: n, span: m[0] });
  }
  return out;
}

/** Lista "lechuga, tomate, huevo y mayonesa" → partes. */
const listParts = (s: string) =>
  s
    .split(/\s*(?:,|\by\b|\be\b|\bcon\b|\bmas\b)\s*/)
    .map((x) => normalizeText(x))
    .filter(Boolean);

export function ingredientFrom(food: FoodItem, grams: number, label: string): RecipeIngredient {
  const m = nutrientsFor(food, grams);
  return { foodId: food.id ?? 0, foodName: food.name, portionLabel: label, totalGramsOrMl: gramsOf(food, grams), calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, ...(m.fiber != null ? { fiber: m.fiber } : {}), ...(food.supplementId != null ? { supplementId: food.supplementId } : {}) };
}

export function totalsOf(ings: RecipeIngredient[]) {
  return {
    calories: Math.round(ings.reduce((a, i) => a + i.calories, 0)),
    protein: r1(ings.reduce((a, i) => a + i.protein, 0)),
    carbs: r1(ings.reduce((a, i) => a + i.carbs, 0)),
    fat: r1(ings.reduce((a, i) => a + i.fat, 0)),
    grams: Math.round(ings.reduce((a, i) => a + i.totalGramsOrMl, 0)),
  };
}

/** Palabras que describen el plato y no son agregados ("doble bife completa"). */
const DISH_WORDS = new Set([
  'hamburguesa', 'hamburguesas', 'lomito', 'lomitos', 'sandwich', 'sandwiches', 'sanguche', 'sanguches', 'sanguchito', 'tostado', 'tostados', 'pancho', 'panchos', 'hot', 'dog', 'choripan',
  'completa', 'completo', 'completas', 'completos', 'doble', 'triple', 'bife', 'bifes', 'medallon', 'medallones', 'carne', 'carnes', 'pan', 'de', 'con', 'y', 'e', 'un', 'una', 'uno', 'dos', 'tres',
  'feta', 'fetas', 'rodaja', 'rodajas', 'hoja', 'hojas', 'cucharada', 'cucharadas', 'la', 'el', 'los', 'las', 'mas', 'casera', 'casero', 'grande', 'chica', 'comun', 'simple', 'milanesa', 'salchicha', 'chorizo',
]);

/** Plato armado ("hamburguesa con doble bife completa con huevo lechuga tomate…") → componentes reales. */
export function decomposeDish(raw: string, pool: FoodPool): ResolvedItem | null {
  const t = normalizeText(raw);
  // "sándwich de miga" / "triple": es un alimento del catálogo, no un pan francés con agregados.
  if (/\bmiga\b|^(?:(?:un|una|dos|tres|cuatro|\d+) )?triples?\b/.test(t)) return null;
  const base = DISH_BASES.find((d) => d.re.test(t));
  if (!base) return null;
  const qty = Math.max(1, Math.min(10, parseChunk(raw).quantity || 1));
  const tops = scanToppings(t);
  // Regla general: "doble"/"triple" multiplica SÓLO la carne del plato. Si califica a un agregado ("doble queso"),
  // es de ese agregado (ya contado en scanToppings) y no toca la carne; pan y demás agregados quedan en 1.
  let meatText = ` ${t} `;
  for (const x of tops) if (/^(doble|triple)\b/.test(x.span)) meatText = meatText.replace(` ${x.span} `, ' ');
  const proteins = /\btriple\b/.test(meatText) ? 3 : /\bdoble\b/.test(meatText) ? 2 : 1;
  const explicit = tops.length > 0;
  const completa = /\bcomplet[oa]s?\b/.test(t);
  if (!explicit && completa) for (const c of base.completa) {
    const top = toppingFor(c);
    if (top) tops.push({ top, count: 1, span: c });
  }
  const ings: RecipeIngredient[] = [];
  const add = (q: string, grams: number, label: string) => {
    const food = (pool.catalog ?? catalogFoods()).find((f) => f.name === q) ?? fuzzyMatchFood(q, pool)?.food;
    if (food) ings.push(ingredientFrom(food, grams * qty, label));
  };
  if (base.bread) add(base.bread.q, base.bread.grams, base.bread.label);
  if (base.protein) add(base.protein.q, base.protein.grams * proteins, proteins === 1 ? base.protein.label : `${proteins} ${base.protein.plural}`);
  for (const { top, count } of tops) add(top.q, top.grams * count, count === 1 ? top.label : `${count} × ${top.label.replace(/^1 /, '')}`);
  if (!ings.length) return null;
  // Lo que sobra (ni base ni agregado conocido) se avisa, no se inventa.
  let rest = ` ${t} `;
  for (const x of scanToppings(t)) rest = rest.replace(` ${x.span} `, ' ');
  const unknown = rest.split(' ').filter((w) => w.length > 2 && !DISH_WORDS.has(w) && !STOPWORDS.has(w) && !(w in TOP_WORDS));
  const names = [...new Set(tops.map((x) => x.top.name))];
  const sizeWord = proteins === 3 ? ' triple' : proteins === 2 ? ' doble' : '';
  const tot = totalsOf(ings);
  return {
    raw,
    name: `${base.name}${sizeWord}${names.length ? ` con ${names.join(', ')}` : ''}`.replace(/, ([^,]+)$/, ' y $1'),
    food: null,
    grams: tot.grams,
    portionLabel: qty > 1 ? `${qty} unidades` : '1 unidad',
    calories: tot.calories,
    protein: tot.protein,
    carbs: tot.carbs,
    fat: tot.fat,
    ingredients: ings,
    source: 'plato',
    ...(unknown.length ? { note: `No reconocí: ${[...new Set(unknown)].join(', ')}` } : {}),
  };
}

// ---------------------------------------------------------------------------
// "[alimento] con [agregados]" y "[alimento] sin [algo]"
// ---------------------------------------------------------------------------

/**
 * "dos medialunas con queso" → [2 × Medialuna, 2 fetas de Queso de máquina]. Si el nombre completo existe con
 * confianza casi exacta ("café con leche", "pollo con puré", "arroz con pollo"), se usa tal cual.
 */
export function resolveWithAddons(raw: string, pool: FoodPool): ResolvedItem[] {
  const t = cleanFoodText(normalizeText(raw));
  const hasCon = /\scon\s/.test(` ${t} `);
  const hasSin = /\ssin\s/.test(` ${t} `);
  if (!hasCon && !hasSin) return [resolveSimple(raw, pool)];
  const whole = resolveSimple(raw, pool);
  const chunk = parseChunk(t);
  const wholeConf = whole.food ? fuzzyMatchFood(cleanFoodText(chunk.foodText), pool)?.score ?? 0 : 0;
  // El nombre completo con "con" sólo si coincide entero ("Café con leche"), no "Medialuna rellena de jamón y queso".
  if (whole.food && wholeConf >= 99) return [whole];
  // Un producto propio ("Yogur de frutilla con proteína") es UNO solo: nunca yogur + un scoop de proteína aparte.
  if (whole.food && whole.food.source !== 'catalogo' && wholeConf >= 90) return [whole];
  // "galletitas sin sal" / "café sin azúcar": el nombre con "sin" si existe; si no, la base con la nota.
  if (hasSin && !hasCon) {
    if (whole.food && wholeConf >= 90) return [whole];
    const [head, ...tail] = t.split(/\ssin\s/);
    const base = resolveSimple(head, pool);
    return [base.food ? { ...base, raw, note: `sin ${tail.join(' sin ')}` } : unknownItem(raw)];
  }
  const [head, ...tail] = t.split(/\scon\s/);
  const base = resolveSimple(head, pool);
  const baseChunk = parseChunk(head);
  const perUnit = baseChunk.unit == null || baseChunk.unit === 'unidad' ? Math.max(1, Math.min(6, Math.round(baseChunk.quantity))) : 1;
  const out: ResolvedItem[] = [base];
  for (const part of listParts(tail.join(' con '))) {
    // "queso crema", "dulce de leche": si el agregado tiene nombre propio en el catálogo, va ese (no "queso" = tybo).
    const direct = normalizeText(part).split(' ').length > 1 ? fuzzyMatchFood(parseChunk(part).foodText, pool) : null;
    if (direct && direct.score >= 100) {
      out.push(resolveSimple(part, pool));
      continue;
    }
    const tops = scanToppings(part);
    if (tops.length) {
      for (const { top, count } of tops) {
        const food = fuzzyMatchFood(top.q, pool)?.food;
        const n = count * perUnit;
        if (food) out.push(itemFor(part, food, top.grams * n, n === 1 ? top.label : `${n} × ${top.label.replace(/^1 /, '')}`, 'catalogo'));
      }
      continue;
    }
    out.push(resolveSimple(part, pool));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Combos guardados con variantes al vuelo
// ---------------------------------------------------------------------------


/** Encuentra un combo guardado mencionado en el texto ("mi batido", "el desayuno de siempre"). */
export function findSavedMeal(text: string, recipes: SavedRecipe[]): { recipe: SavedRecipe; rest: string } | null {
  // Regla general (sin parecidos): una combinada guardada se reconoce SÓLO si su título completo aparece tal cual en
  // el texto (sin tildes ni mayúsculas, como palabras enteras). Nada de "se parece a": eso inventaba recetas ajenas.
  // Lo que no coincide queda como "No reconocido" para elegirlo a mano.
  const t = ` ${normalizeText(text)} `;
  let best: { recipe: SavedRecipe; at: number; len: number } | null = null;
  for (const r of recipes) {
    const name = normalizeText(r.name);
    if (name.length < 3) continue;
    const at = t.indexOf(` ${name} `);
    if (at < 0) continue;
    if (!best || name.length > best.len) best = { recipe: r, at, len: name.length };
  }
  if (best) return { recipe: best.recipe, rest: t.slice(best.at + best.len + 2).trim() };
  // Lo propio por palabras: "batido de proteina que guarde" → su combinada "Mi batido de proteína". Sólo si se nombra
  // TODO el título (sin "mi", "de", "con"), en cualquier orden, y es una frase corta (no se pierde lo que sigue).
  if (normalizeText(text).split(' ').length > 8) return null;
  const tok = matchOwnByTokens(text, recipes);
  return tok && tok.coverage === 1 ? { recipe: tok.item, rest: '' } : null;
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
      const prevIsDish = DISH_BASES.some((d) => d.re.test(prevN));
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
    out.push(...resolveWithAddons(chunk, pool));
  }
  return out;
}
