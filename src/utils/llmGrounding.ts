import { supplementFoods, supplementGrams } from '../services/supplementFoods';
import { foldIntoCombo } from './comboFold';
import type { EnergyLevel, FoodCategory, MoodLevel, SemanticComponent, SemanticMeal, SemanticMood, SemanticParse, Slot } from '../../api/parse-log';
import type { FoodItem, MealStage, RecipeIngredient, WellbeingFeeling } from '../types/nutrition';
import { WORLD_CATALOG } from '../data/worldCatalog';
import { catalogFoods } from './catalogFoods';
import { contentWords, recoverDroppedClauses, wordsIn } from './clauseCoverage';
import { extractWorkouts, isPlainOnly, parseFullDayConversationalLog, sanitizeDayLog, matchLoadedMed, normalizeDayText, plainLiquidLabel, type DayLogContext, type DayLogParse, type ParsedMeal, type ParsedMood, type ParsedWorkout } from './fullDayParser';
import { applySavedMealVariants, findSavedMeal, fuzzyMatchFood, ingredientFrom, itemFor, nutrientsFor, semanticSimilarity, totalsOf, unknownItem, type FoodPool, type ResolvedItem } from './mealResolver';
import { parseChunk, resolveGrams } from './naturalLanguageParser';
import { normalizeText } from './foodSearch';

/**
 * Capa de aterrizaje semántico (Nivel 1): la IA (Gemini) ya decidió QUÉ se dijo — el plato, sus componentes, el momento,
 * el remedio, el ánimo. Acá eso se CONFÍA tal cual y sólo se resuelve contra la base local para obtener números
 * verificados (kcal, P/C/G, sodio, potasio). El motor offline no interviene ni corrige nada.
 *
 * Elegir el alimento de la base:
 *  1) coincidencia estricta (tu base, el genérico argentino, el catálogo) si es de la misma familia de alimentos;
 *  2) si no, el más parecido DENTRO de la misma familia (nunca una medialuna por una carne) con parecido ≥ 0,75;
 *  3) si nada llega a 0,75: "⚠️ No reconocido", para elegirlo a mano (nunca se inventan calorías).
 */

export const SEMANTIC_MIN = 0.75;

const SLOT_STAGE: Record<Slot, { stage: MealStage; label: string }> = {
  desayuno: { stage: 'desayuno', label: 'Desayuno' },
  almuerzo: { stage: 'almuerzo', label: 'Almuerzo' },
  merienda: { stage: 'merienda', label: 'Merienda' },
  cena: { stage: 'cena', label: 'Cena' },
  snack: { stage: 'snack', label: 'Snack' },
};

/** Familias que se pueden intercambiar al buscar el equivalente más cercano. */
const FAMILY: Record<FoodCategory, string> = {
  panaderia: 'masa', cereales: 'masa', pastas: 'masa', snacks: 'masa', dulces: 'masa', helados: 'lacteo', fitness: 'masa',
  carnes: 'proteina', huevos: 'proteina', lacteos: 'lacteo', verduras: 'vegetal', legumbres: 'vegetal', frutas: 'fruta',
  frutos_secos: 'fruta', grasas: 'grasa', bebidas: 'bebida', infusiones: 'bebida', alcohol: 'bebida',
  rapida: 'plato', casera: 'plato', internacional: 'plato',
};
const CATEGORY_BY_KEY = new Map<string, FoodCategory>(WORLD_CATALOG.map((c) => [c.key, c.category as FoodCategory]));

/** Categoría de un alimento de la base (los que cargó la persona no tienen: valen para cualquier familia). */
export const categoryOf = (f: FoodItem): FoodCategory | null => (f.catalogKey ? (CATEGORY_BY_KEY.get(f.catalogKey) ?? null) : null);

/** ¿El alimento de la base es de la misma familia que lo que entendió la IA? Los platos preparados combinan con todo. */
export function sameFamily(food: FoodItem, category: FoodCategory | null): boolean {
  if (!category) return true;
  const fc = categoryOf(food);
  if (!fc || fc === category) return true;
  const a = FAMILY[fc];
  const b = FAMILY[category];
  return a === b || a === 'plato' || b === 'plato';
}

export interface Grounded {
  food: FoodItem;
  from: 'base' | 'catalogo';
  similarity: number;
  /** Equivalente cercano (no coincidencia exacta): se avisa en la revisión. */
  approx: boolean;
}

/** Alimento de la base para lo que entendió la IA, sin cruzar de familia. null = "No reconocido". */
export function groundFood(query: string, category: FoodCategory | null, pool: Pick<FoodPool, 'foods' | 'catalog'>): Grounded | null {
  const strict = fuzzyMatchFood(query, pool);
  // Un nombre exacto (o su genérico: "triple", "verdura") manda aunque la IA haya elegido otra categoría.
  if (strict && (strict.score >= 100 || sameFamily(strict.food, category))) return { food: strict.food, from: strict.from, similarity: strict.score / 100, approx: false };
  let best: Grounded | null = null;
  const consider = (f: FoodItem, from: Grounded['from']) => {
    if (!sameFamily(f, category)) return;
    const sim = semanticSimilarity(f.name, query);
    if (sim < SEMANTIC_MIN) return;
    const cur = best as Grounded | null;
    if (!cur || sim > cur.similarity || (sim === cur.similarity && f.name.length < cur.food.name.length)) best = { food: f, from, similarity: sim, approx: sim < 0.82 };
  };
  for (const f of pool.foods) consider(f, 'base');
  for (const f of pool.catalog ?? catalogFoods()) consider(f, 'catalogo');
  return best;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => String(r1(n)).replace('.', ',');
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const UNIT_WORD: Record<string, string> = { unidad: '', unidades: '', feta: 'fetas', porcion: 'porciones', plato: 'platos', cucharada: 'cucharadas', cucharadita: 'cucharaditas', vaso: 'vasos', taza: 'tazas', scoop: 'scoops' };

/** Gramos del alimento base: los dichos, los estimados por la IA o la porción típica de la base. */
function baseGrams(m: SemanticMeal, food: FoodItem): { grams: number; label: string } {
  const g = baseGramsRaw(m, food);
  // Nunca colapsar a 1 g: con cantidad ≥ 1 y una porción conocida de más de 10 g, se usa cantidad × porción.
  if (g.grams < 10 && m.quantity >= 1 && normalizeText(m.unit) !== 'g' && normalizeText(m.unit) !== 'ml') {
    const serving = servingOf(food);
    if (serving) return { grams: serving.grams * m.quantity, label: `${fmt(m.quantity)} × ${serving.label}` };
  }
  return g;
}

/** Porción habitual de un alimento (la primera de más de 10 g que no sea la de referencia "100 g"). */
export function servingOf(food: FoodItem): { grams: number; label: string } | null {
  const p = (food.portions ?? []).find((x) => x.gramsOrMl > 10 && !/^100 (?:g|ml)$/.test(x.label.trim()));
  return p ? { grams: p.gramsOrMl, label: p.label } : null;
}

function baseGramsRaw(m: SemanticMeal, food: FoodItem): { grams: number; label: string } {
  const unit = normalizeText(m.unit);
  // Suplemento propio: "un scoop" / "una medida" es la toma de ESE suplemento (la creatina no pesa 30 g).
  const sup = food.supplementId != null && unit !== 'g' && unit !== 'ml' && unit !== 'cc' ? food.portions[0] : null;
  if (sup) {
    const word = sup.label.replace(/^1 /, '');
    return { grams: Math.round(sup.gramsOrMl * m.quantity * 10) / 10, label: `${fmt(m.quantity)} ${m.quantity === 1 ? word : `${word}s`}` };
  }
  if (unit === 'g' || unit === 'ml' || unit === 'cc') {
    // "250 ml" a veces llega como quantity 1 + explicitGrams 250: mandan los gramos/ml dichos (ml = g, 1 a 1).
    const v = m.explicitGrams && m.explicitGrams > m.quantity ? m.explicitGrams : m.quantity;
    const u = unit === 'cc' ? 'ml' : unit;
    return { grams: v, label: `${fmt(v)} ${u}` };
  }
  const units = `${fmt(m.quantity)} ${unit === 'unidad' || unit === 'unidades' ? (m.quantity === 1 ? 'unidad' : 'unidades') : (UNIT_WORD[unit] ?? unit)}`;
  if (m.explicitGrams && m.explicitGrams > 0) return { grams: m.explicitGrams, label: `${units} (${Math.round(m.explicitGrams)} ${food.unitType})` };
  const word = UNIT_WORD[unit];
  return resolveGrams(parseChunk(`${m.quantity} ${word ? `${word} de ` : ''}${m.baseFoodQuery}`), food);
}

/**
 * Cambia los gramos de un componente de un plato entendido por IA (o de todo el plato, si idx es null) y recalcula
 * calorías, macros, sodio y potasio desde la base: nada se estima "a ojo".
 */
export function setPartGrams(it: ResolvedItem, idx: number | null, grams: number): ResolvedItem {
  if (!it.parts || !it.ingredients || it.parts.length !== it.ingredients.length) return it;
  const g = Math.max(0, Math.round(grams));
  const f = idx == null && it.grams > 0 ? g / it.grams : 1;
  const parts = it.parts.map((p, i) => ({ food: p.food, grams: idx == null ? Math.round(p.grams * f) : i === idx ? g : p.grams }));
  const ings = parts.map((p, i) => ingredientFrom(p.food, p.grams, i === idx || idx == null ? `${p.grams} ${p.food.unitType}` : it.ingredients![i].portionLabel));
  const tot = totalsOf(ings);
  const { sodiumMg: _na, potassiumMg: _k, ...rest } = it;
  return withMinerals({ ...rest, parts, ingredients: ings, grams: tot.grams, calories: tot.calories, protein: tot.protein, carbs: tot.carbs, fat: tot.fat }, parts);
}

/**
 * Cambia el alimento de un componente de un plato (el "Pan lactal" del sándwich por "Pan casero") manteniendo sus
 * gramos, y recalcula ese componente y el total del plato (peso, kcal, P/C/G, sodio y potasio) desde la base.
 */
export function setPartFood(it: ResolvedItem, idx: number, food: FoodItem): ResolvedItem {
  if (!it.parts || !it.ingredients || it.parts.length !== it.ingredients.length || !it.parts[idx]) return it;
  const parts = it.parts.map((p, i) => (i === idx ? { food, grams: p.grams } : p));
  const ings = parts.map((p, i) => (i === idx ? ingredientFrom(food, p.grams, `${p.grams} ${food.unitType}`) : it.ingredients![i]));
  const tot = totalsOf(ings);
  const { sodiumMg: _na, potassiumMg: _k, note: _note, ...rest } = it;
  return withMinerals({ ...rest, parts, ingredients: ings, grams: tot.grams, calories: tot.calories, protein: tot.protein, carbs: tot.carbs, fat: tot.fat }, parts);
}

function withMinerals(it: ResolvedItem, parts: { food: FoodItem; grams: number }[]): ResolvedItem {
  let na = 0;
  let k = 0;
  let anyNa = false;
  let anyK = false;
  for (const p of parts) {
    const n = nutrientsFor(p.food, p.grams);
    if (n.sodiumMg != null) {
      na += n.sodiumMg;
      anyNa = true;
    }
    if (n.potassiumMg != null) {
      k += n.potassiumMg;
      anyK = true;
    }
  }
  return { ...it, ...(anyNa ? { sodiumMg: Math.round(na) } : {}), ...(anyK ? { potassiumMg: Math.round(k) } : {}) };
}

const scaleIngredients = (ings: RecipeIngredient[], f: number) => ings.map((x) => ({ ...x, totalGramsOrMl: Math.round(x.totalGramsOrMl * f), calories: Math.round(x.calories * f), protein: r1(x.protein * f), carbs: r1(x.carbs * f), fat: r1(x.fat * f) }));

/**
 * ¿El plato completo es un alimento de la base? Se busca por el nombre que dijo la persona y por "base de componentes";
 * vale sólo si el alimento nombra a todos los componentes y no agrega nada que no se dijo (así "medialunas con queso"
 * no se vuelve "Medialuna de jamón y queso" ni "milanesa con puré" se vuelve "Milanesa").
 */
function wholeDishFood(m: SemanticMeal, pool: FoodPool): { food: FoodItem; from: 'base' | 'catalogo' } | null {
  const comps = m.components.map((c) => c.query).join(' ');
  if (!contentWords(comps).length) return null;
  const said = `${m.displayName} ${m.baseFoodQuery} ${comps}`;
  for (const q of [m.displayName, `${m.baseFoodQuery} de ${m.components.map((c) => c.query).join(' y ')}`]) {
    if (!q?.trim()) continue;
    const hit = fuzzyMatchFood(q, pool);
    if (!hit || hit.score < 90) continue;
    if (wordsIn(comps, hit.food.name) && wordsIn(hit.food.name, said)) return { food: hit.food, from: hit.from };
  }
  return null;
}

const COMBO_FILLER = new Set(['mi', 'mis', 'de', 'del', 'con', 'la', 'el', 'los', 'las', 'y', 'en', 'al']);

/**
 * ¿La persona nombró la combinada? Su título completo, o alguna palabra propia de él ("batido" de "Batido",
 * "hamburguesa" de "Mi hamburguesa"). Que coincidan los ingredientes no alcanza: "en una taza nestum, avena y leche"
 * no es "Batido" (09/12).
 */
export function comboNamed(name: string, text: string): boolean {
  const t = ` ${normalizeText(text)} `;
  const words = normalizeText(name).split(' ').filter((w) => w.length >= 4 && !COMBO_FILLER.has(w));
  if (t.includes(` ${normalizeText(name)} `)) return true;
  return words.some((w) => new RegExp(`\\b${w.replace(/[^a-z0-9]/g, '')}(s|es)?\\b`).test(t));
}

/** "Nestum, avena, granola, leche y miel": nombre de una comida suelta armada con lo que dijo. */
function listName(parts: string[]): string {
  const seen = new Set<string>();
  const ps = parts.map((x) => x.trim()).filter((x) => x && !seen.has(normalizeText(x)) && seen.add(normalizeText(x)));
  if (ps.length <= 1) return cap(ps[0] ?? 'Comida');
  return cap(`${ps.slice(0, -1).join(', ')} y ${ps[ps.length - 1]}`.toLowerCase());
}

/** Un plato tal como lo entendió la IA: base × cantidad + todos sus componentes, en UN solo ítem. */
function groundMeal(meal: SemanticMeal, pool: FoodPool, text = ''): ResolvedItem[] {
  let m = meal;
  // 1) Combo guardado: sus componentes son cambios ("con leche descremada"). Sólo si la persona lo nombró.
  let combo = findSavedMeal(m.baseFoodQuery, pool.recipes);
  if (combo && text.trim() && !comboNamed(combo.recipe.name, text)) {
    const comboName = combo.recipe.name;
    combo = null;
    if (m.components.length) {
      const own = normalizeText(m.displayName).includes(normalizeText(comboName));
      m = { ...m, baseFoodQuery: '', displayName: own || !m.displayName ? listName(m.components.map((c) => c.query)) : m.displayName };
    }
  }
  // "Batido casero" para una taza de nestum y avena: si el nombre usa una combinada tuya que no nombraste, el nombre
  // sale de lo que dijiste ("Nestum, avena, granola, leche y miel").
  if (!combo && text.trim() && m.components.length && (pool.recipes ?? []).some((r) => comboNamed(r.name, m.displayName) && !comboNamed(r.name, text))) {
    m = { ...m, displayName: listName([m.baseFoodQuery, ...m.components.map((c) => c.query)]) };
  }
  const display = cap(m.displayName || m.baseFoodQuery);
  if (combo) {
    // Lo que dijo de la combinada ("con leche entera 250 ml, un scoop y un cuarto de Nestum") reemplaza a lo que tenía,
    // con los gramos dichos; lo que no se reconoce se aplica como antes ("sin banana", "doble scoop").
    const said: ResolvedItem[] = [];
    const leftover: string[] = [];
    for (const c of m.components) {
      const hit = c.grams > 0 ? groundFood(c.query, c.category, pool) : null;
      if (!hit) {
        leftover.push(`con ${c.query}`);
        continue;
      }
      const cg = supplementGrams(hit.food, c.grams);
      said.push(itemFor(cap(c.query), hit.food, cg.grams, cg.label ?? `${cg.grams} ${hit.food.unitType}`, hit.from));
    }
    const varied = applySavedMealVariants(combo.recipe, [combo.rest, ...leftover].filter(Boolean).join(' '), pool, display);
    const folded = foldIntoCombo(varied, said, true);
    const it = folded.combo;
    const unit = normalizeText(m.unit);
    const f = unit === 'unidad' || unit === 'porcion' ? m.quantity : 1;
    if (f === 1) return [it];
    return [{ ...it, grams: Math.round(it.grams * f), calories: Math.round(it.calories * f), protein: r1(it.protein * f), carbs: r1(it.carbs * f), fat: r1(it.fat * f), portionLabel: `${fmt(f)} × ${it.portionLabel}`, ...(it.ingredients ? { ingredients: scaleIngredients(it.ingredients, f) } : {}) }];
  }

  // 2) El plato entero ya existe como un alimento ("4 triples de verdura" = Sándwich de miga triple de verdura × 4):
  //    sus "componentes" sólo lo describen, no se desarma (ni se le suma nada).
  const whole = m.components.length ? wholeDishFood(m, pool) : null;
  if (whole) {
    const g = baseGrams(m, whole.food);
    return [itemFor(display, whole.food, g.grams, g.label, whole.from)];
  }
  // Sin base (una comida suelta de varios alimentos, sin combinada): sólo sus componentes.
  const noBase = !m.baseFoodQuery.trim() && m.components.length > 0;
  const base = noBase ? null : groundFood(m.baseFoodQuery, m.baseCategory, pool);
  // Plato cuya base no se reconoce: UN solo "⚠️ No reconocido" con la frase entera (y su cantidad). Nunca un plato
  // armado con los componentes y, aparte, el mismo plato como ⚠️.
  if (!base && !noBase && m.components.length) return [unknownItem(m.quantity !== 1 ? `${fmt(m.quantity)} ${display.toLowerCase()}` : display)];
  // 3) Alimento solo.
  if (!m.components.length) {
    if (!base) return [unknownItem(display)];
    const g = baseGrams(m, base.food);
    const it = itemFor(display, base.food, g.grams, g.label, base.from);
    return [base.approx ? { ...it, note: `≈ equivalente más cercano a “${m.baseFoodQuery}”` } : it];
  }

  // 3) Plato compuesto: ningún componente se pierde; lo que no se reconoce queda aparte para elegirlo.
  const ings: RecipeIngredient[] = [];
  const parts: { food: FoodItem; grams: number }[] = [];
  const unknown: ResolvedItem[] = [];
  const approx: string[] = [];
  if (base) {
    const g = baseGrams(m, base.food);
    ings.push(ingredientFrom(base.food, g.grams, g.label));
    parts.push({ food: base.food, grams: g.grams });
    if (base.approx) approx.push(m.baseFoodQuery);
  } else if (!noBase) unknown.push(unknownItem(`${cap(m.baseFoodQuery)} (de ${display})`));
  for (const c of m.components as SemanticComponent[]) {
    const hit = groundFood(c.query, c.category, pool);
    if (!hit) {
      unknown.push(unknownItem(`${cap(c.query)} (de ${display})`));
      continue;
    }
    const cg = supplementGrams(hit.food, c.grams);
    ings.push(ingredientFrom(hit.food, cg.grams, cg.label ?? `${cg.grams} ${hit.food.unitType}`));
    parts.push({ food: hit.food, grams: cg.grams });
    if (hit.approx) approx.push(c.query);
  }
  if (!ings.length) return unknown;
  const tot = totalsOf(ings);
  const dish: ResolvedItem = withMinerals(
    {
      raw: display,
      name: display,
      food: null,
      grams: tot.grams,
      portionLabel: m.quantity !== 1 ? `${fmt(m.quantity)} unidades` : '1 unidad',
      calories: tot.calories,
      protein: tot.protein,
      carbs: tot.carbs,
      fat: tot.fat,
      ingredients: ings,
      parts,
      source: 'ia',
      ...(approx.length ? { note: `≈ equivalente cercano para: ${approx.join(', ')}` } : {}),
    },
    parts,
  );
  return [dish, ...unknown];
}

export const MOOD_LABEL: Record<MoodLevel, string> = { muy_bien: 'Muy bien', bien: 'Bien', normal: 'Normal', regular: 'Regular', mal: 'Mal' };
export const ENERGY_LABEL: Record<EnergyLevel, string> = { alta: 'alta', normal: 'normal', baja: 'baja' };

/** Ánimo de la IA → registro de bienestar de la app (sin perder la frase ni los síntomas). */
export function moodFromSemantic(m: SemanticMood): ParsedMood {
  const feeling: WellbeingFeeling = m.notes || m.moodLevel === 'mal' ? 'molestia' : m.energyLevel === 'baja' || m.moodLevel === 'regular' ? 'cansancio' : 'bien';
  const tags = [m.moodLevel ? `Ánimo: ${MOOD_LABEL[m.moodLevel]}` : null, m.energyLevel ? `Energía: ${ENERGY_LABEL[m.energyLevel]}` : null, m.notes ? cap(m.notes) : null].filter((x): x is string => !!x);
  const note = [m.spokenPhrase ? `«${m.spokenPhrase}»` : null, m.notes ? cap(m.notes) : null].filter(Boolean).join(' · ');
  return { tags: tags.length ? tags : ['Ánimo'], feeling, note, level: m.moodLevel, energy: m.energyLevel, spokenPhrase: m.spokenPhrase, symptoms: m.notes };
}

/** Texto visible del ánimo: "Ánimo: Regular («se siente más o menos»)". */
export function moodSummary(mood: ParsedMood): string {
  const head = mood.level ? `Ánimo: ${MOOD_LABEL[mood.level]}` : mood.tags.join(' · ');
  return mood.spokenPhrase ? `${head} («${mood.spokenPhrase}»)` : head;
}

function groundActivity(type: string, minutes: number | null, notes: string | null): ParsedWorkout {
  const t = normalizeDayText(type);
  const found = extractWorkouts(t).workouts[0] ?? extractWorkouts(`fui al gimnasio ${t}`).workouts[0];
  const label = cap(type);
  const base: ParsedWorkout = found ? { ...found, raw: type } : { raw: type, label, muscleGroups: [], activity: 'estiramiento', durationMin: 30, durationAssumed: true };
  const out = minutes ? { ...base, durationMin: Math.round(minutes), durationAssumed: false } : base;
  return notes ? { ...out, label: `${out.label} (${notes})` } : out;
}

/** Lo que entendió la IA → la misma tarjeta de revisión que el resto de la app, con números de la base local. */
export function groundSemanticParse(sp: SemanticParse, ctx: DayLogContext, text = ''): DayLogParse {
  const ai = sanitizeDayLog(groundSemanticRaw(sp, ctx, text));
  // Ninguna cláusula se pierde: lo que la IA salteó ("… y una porción de tarta de pollo") se recupera del parser offline.
  return text.trim() ? sanitizeDayLog(recoverDroppedClauses(ai, parseFullDayConversationalLog(text, ctx))) : ai;
}

function groundSemanticRaw(sp: SemanticParse, ctx: DayLogContext, _text = ''): DayLogParse {
  void _text;
  const pool: FoodPool = { foods: ctx.foods, recipes: ctx.recipes, catalog: ctx.catalog, supplements: supplementFoods(ctx.supplements) };
  const out: DayLogParse = { meals: [], liquids: [], sleepHours: null, steps: null, workouts: [], weightKg: null, mood: null, repeatYesterday: [], unknown: [], medications: [], engine: 'ia' };
  const byStage = new Map<string, ParsedMeal>();
  const push = (slot: Slot, it: ResolvedItem) => {
    const s = SLOT_STAGE[slot];
    const meal = byStage.get(s.stage) ?? { stage: s.stage, stageLabel: s.label, items: [] };
    meal.items.push(it);
    byStage.set(s.stage, meal);
  };

  for (const m of sp.meals) {
    if (!(m.quantity > 0)) continue;
    const items = groundMeal(m, pool, _text);
    // "Guardala como combinada X": se ofrece sobre la comida reconocida (no sobre lo "No reconocido").
    const target = m.saveAsComboName ? items.find((x) => x.food || x.ingredients) : undefined;
    for (const it of items) push(m.slot, it === target ? { ...it, saveAsComboName: m.saveAsComboName!, saveAsCombo: true } : it);
  }

  for (const l of sp.liquids) {
    const bev = normalizeText(l.name);
    const plain = plainLiquidLabel(bev);
    if (plain && isPlainOnly(bev)) {
      out.liquids.push({ raw: l.name, label: plain, ml: l.ml, detail: `${l.ml} ml` });
      continue;
    }
    // Bebida con calorías (leche, jugo…): va a comidas en ml, con los números de la base.
    const hit = groundFood(l.name, 'bebidas', pool) ?? groundFood(l.name, null, pool);
    if (hit) push(l.slot ?? 'snack', itemFor(cap(l.name), hit.food, l.ml, `${l.ml} ml`, hit.from));
    else out.liquids.push({ raw: l.name, label: cap(l.name), ml: l.ml, detail: `${l.ml} ml` });
  }

  const active = (ctx.medications ?? []).filter((m) => m.active !== false);
  for (const md of sp.medications) {
    if (!md.taken) continue;
    // Nombrado ("el losartán") o, si hay un solo remedio cargado, ése. Si no, se confirma en la revisión.
    const med = matchLoadedMed(normalizeText(md.spokenName), active) ?? (active.length === 1 ? active[0] : null);
    if (med?.id != null) {
      if (!out.medications.some((x) => x.medicationId === med.id)) out.medications.push({ raw: md.spokenName, name: med.name, medicationId: med.id, timeContext: md.timeContext });
    } else out.medications.push({ raw: md.spokenName, name: 'Medicación tomada', generic: true, timeContext: md.timeContext });
  }

  out.mood = sp.moodAndSymptoms ? moodFromSemantic(sp.moodAndSymptoms) : null;
  out.workouts = sp.activities.map((a) => groundActivity(a.type, a.durationMinutes, a.notes));
  const v = sp.vitals ?? { weightKg: null, sleepHours: null, steps: null };
  out.sleepHours = v.sleepHours != null && v.sleepHours > 0 && v.sleepHours <= 20 ? Math.round(v.sleepHours * 100) / 100 : null;
  out.steps = v.steps != null && v.steps > 0 ? Math.min(150000, Math.round(v.steps)) : null;
  out.weightKg = v.weightKg != null && v.weightKg >= 25 && v.weightKg <= 350 ? r1(v.weightKg) : null;
  const order: MealStage[] = ['desayuno', 'almuerzo', 'merienda', 'snack', 'cena'];
  out.meals = [...byStage.values()].sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage));
  return out;
}
