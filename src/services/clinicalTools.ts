import type { AuthorizedSubstitution, NutritionistPlan, PlanDish, PlanDishItem, PlanGroup, ToleranceSymptom } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import {
  METHOD_SHORT,
  allowedMethods,
  capitalize,
  inList,
  inferTags,
  isGenericLabel,
  isPlaceholder,
  isProhibited,
  lowerFirst,
  parseProhibited,
  short,
  classifyGroup,
} from './planGenerator';
import { guideLookup, guideSeasonings, splitFoods } from './foodGuide';
import { COMMON_FOODS, correctWords } from './fuzzyFood';
import { describeProcessing, namedFoods, processingFor, processingWarnings } from './processing';

/**
 * Herramientas del modo Dieta Recetada (v11.1). Todo es local, offline y sin API Key.
 * Regla común: nada sale de fuera de la indicación del profesional.
 */

// ---------------------------------------------------------------------------
// 1. Lista de compras semanal (sólo lo que piden los menús del plan)
// ---------------------------------------------------------------------------

export type ShoppingCategory = 'proteinas' | 'verduras-frutas' | 'almacen';
export const SHOPPING_CATEGORY_LABELS: Record<ShoppingCategory, string> = {
  proteinas: 'Carnes y proteínas',
  'verduras-frutas': 'Verduras y frutas',
  almacen: 'Almacén y otros',
};
const CATEGORY_OF: Record<PlanGroup, ShoppingCategory> = {
  proteina: 'proteinas',
  huevo: 'proteinas',
  legumbre: 'proteinas',
  verdura: 'verduras-frutas',
  fruta: 'verduras-frutas',
  cereal: 'almacen',
  lacteo: 'almacen',
  pan: 'almacen',
  aceite: 'almacen',
  infusion: 'almacen',
  otro: 'almacen',
};

export interface ShoppingItem {
  /** Clave estable (alimento normalizado) para tildarlo como comprado. */
  key: string;
  food: string;
  category: ShoppingCategory;
  grams: number;
  ml: number;
  /** Veces que aparece sin cantidad (se compra "por porción", como lo indique el plan). */
  portions: number;
}

/** Suma exacta de lo que piden los menús de esos días. Sólo alimentos de los platos (ya filtrados contra la indicación). */
export function buildShoppingList(days: PlanDish[][]): ShoppingItem[] {
  const map = new Map<string, ShoppingItem>();
  for (const dishes of days)
    for (const dish of dishes)
      for (const i of dish.items) {
        if (!i.food.trim() || isPlaceholder(i.food)) continue;
        const key = normalizeText(i.food);
        const cur = map.get(key) ?? { key, food: i.food, category: CATEGORY_OF[i.group] ?? 'almacen', grams: 0, ml: 0, portions: 0 };
        if (i.grams) cur.grams += i.grams;
        else if (i.ml) cur.ml += i.ml;
        else cur.portions += 1;
        map.set(key, cur);
      }
  const order: ShoppingCategory[] = ['proteinas', 'verduras-frutas', 'almacen'];
  return [...map.values()].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.food.localeCompare(b.food, 'es'));
}

const fmtNum = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });

/** "840 g", "1,26 kg", "1,4 L", "+ 3 porciones". */
export function shoppingQuantity(i: Pick<ShoppingItem, 'grams' | 'ml' | 'portions'>): string {
  const parts: string[] = [];
  if (i.grams) parts.push(i.grams >= 1000 ? `${fmtNum(i.grams / 1000)} kg` : `${i.grams} g`);
  if (i.ml) parts.push(i.ml >= 1000 ? `${fmtNum(i.ml / 1000)} L` : `${i.ml} ml`);
  if (i.portions) parts.push(`${i.portions} ${i.portions === 1 ? 'porción' : 'porciones'}`);
  return parts.join(' + ');
}

/** Prohibidos para recordar en la compra (los de la indicación, tal cual). */
export const shoppingReminder = (plan: Pick<NutritionistPlan, 'prohibited'>) => plan.prohibited.filter((p) => p.trim());

/** Texto para pegar en WhatsApp. */
export function shoppingListText(plan: Pick<NutritionistPlan, 'name' | 'prohibited'>, items: ShoppingItem[], from: string, to: string, checked: Set<string> = new Set()): string {
  const d = (k: string) => k.split('-').reverse().slice(0, 2).join('/');
  const lines = [`🛒 Lista de compras KCALA (${d(from)} al ${d(to)})`, `Plan: ${plan.name}`];
  for (const cat of ['proteinas', 'verduras-frutas', 'almacen'] as ShoppingCategory[]) {
    const list = items.filter((i) => i.category === cat);
    if (!list.length) continue;
    lines.push('', `*${SHOPPING_CATEGORY_LABELS[cat]}*`);
    for (const i of list) lines.push(`${checked.has(i.key) ? '✅' : '▫️'} ${i.food}: ${shoppingQuantity(i)}`);
  }
  const no = shoppingReminder(plan);
  if (no.length) lines.push('', `⛔ No comprar (prohibido por el profesional): ${no.join(', ')}`);
  lines.push('', 'Comprá sólo lo de esta lista: es lo que indica la receta.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 2. Reemplazos equivalentes autorizados por el médico
// ---------------------------------------------------------------------------

export interface SubstituteOption {
  food: string;
  grams?: number;
  ml?: number;
  /** Índice del reemplazo en plan.authorizedSubstitutions (-1 = volver al alimento original). */
  subIndex: number;
}

const scale = (amount: number | undefined, num: number | undefined, den: number | undefined) =>
  amount && num && den ? Math.round((amount * num) / den) : (num ?? amount);

/**
 * Reemplazos posibles para un ingrediente: SÓLO los que escribió el profesional para ese alimento (en los dos sentidos),
 * nunca uno prohibido. Si ya se reemplazó, también se puede volver al original.
 */
export function substitutesFor(item: PlanDishItem, plan: Pick<NutritionistPlan, 'authorizedSubstitutions' | 'prohibited'>): SubstituteOption[] {
  const terms = parseProhibited(plan.prohibited);
  const base = item.substitutedFrom ?? item;
  const amount = base.ml ?? base.grams;
  const out: SubstituteOption[] = [];
  (plan.authorizedSubstitutions ?? []).forEach((s: AuthorizedSubstitution, idx) => {
    for (const [a, aG, aMl, b, bG, bMl] of [
      [s.from, s.fromGrams, s.fromMl, s.to, s.toGrams, s.toMl],
      [s.to, s.toGrams, s.toMl, s.from, s.fromGrams, s.fromMl],
    ] as const) {
      if (!a.trim() || !b.trim() || !inList(base.food, [a])) continue;
      if (isProhibited(b, inferTags(b), terms)) continue;
      // Cantidad: la del profesional; si el plato pide otra cantidad del original, se mantiene la proporción que él indicó.
      const useMl = base.ml != null || (bMl != null && bG == null);
      const qty = useMl ? scale(amount, bMl ?? bG, aMl ?? aG) : scale(amount, bG ?? bMl, aG ?? aMl);
      const opt: SubstituteOption = { food: capitalize(b.trim()), subIndex: idx, ...(qty ? (useMl ? { ml: qty } : { grams: qty }) : {}) };
      if (normalizeText(opt.food) !== normalizeText(item.food) && !out.some((o) => normalizeText(o.food) === normalizeText(opt.food))) out.push(opt);
    }
  });
  if (item.substitutedFrom && normalizeText(item.substitutedFrom.food) !== normalizeText(item.food))
    out.unshift({ food: item.substitutedFrom.food, grams: item.substitutedFrom.grams, ml: item.substitutedFrom.ml, subIndex: -1 });
  return out;
}

/** Cambia un ingrediente del plato por un equivalente. Rechaza cualquier reemplazo que el profesional no haya autorizado. */
export function applySubstitution(dish: PlanDish, itemIndex: number, choice: SubstituteOption, plan: Pick<NutritionistPlan, 'authorizedSubstitutions' | 'prohibited'>): PlanDish {
  const item = dish.items[itemIndex];
  if (!item) throw new Error('Ese ingrediente ya no está en el plato.');
  const ok = substitutesFor(item, plan).find((o) => o.subIndex === choice.subIndex && normalizeText(o.food) === normalizeText(choice.food));
  if (!ok) throw new Error('Ese reemplazo no está autorizado por tu profesional.');
  const original = item.substitutedFrom ?? { food: item.food, ...(item.grams ? { grams: item.grams } : {}), ...(item.ml ? { ml: item.ml } : {}) };
  const back = ok.subIndex === -1;
  const { grams: _g, ml: _m, substitutedFrom: _s, ...rest } = item;
  void _g;
  void _m;
  void _s;
  const next: PlanDishItem = {
    ...rest,
    food: ok.food,
    ...(ok.grams ? { grams: ok.grams } : {}),
    ...(ok.ml ? { ml: ok.ml } : {}),
    ...(back ? {} : { substitutedFrom: original }),
  };
  const items = dish.items.map((x, k) => (k === itemIndex ? next : x));
  const oldShort = short(item.food);
  const name = dish.name.includes(oldShort) ? dish.name.replace(oldShort, short(ok.food)) : dish.name.replace(lowerFirst(oldShort), lowerFirst(short(ok.food)));
  return { ...dish, items, name };
}

// ---------------------------------------------------------------------------
// 3. "¿Puede comer esto?" (semáforo)
// ---------------------------------------------------------------------------

export type SafetyStatus = 'permitido' | 'moderacion' | 'procesamiento' | 'prohibido' | 'no-figura';
export interface SafetyResult {
  status: SafetyStatus;
  title: string;
  details: string[];
}

/** Productos altos en sodio: sólo se usan para RESTRINGIR cuando la indicación es sin sal / hiposódica (nunca para permitir). */
const HIGH_SODIUM = [
  'sal', 'caldo', 'cubo', 'fiambre', 'embutido', 'salame', 'salamin', 'jamon', 'mortadela', 'salchicha', 'chorizo', 'morcilla', 'panceta',
  'bondiola', 'snack', 'chizito', 'aceituna', 'encurtido', 'enlatado', 'conserva', 'soja', 'ketchup', 'mostaza', 'mayonesa', 'sopa instantanea',
  'sopa de sobre', 'queso', 'manteca con sal', 'papas fritas', 'picada', 'pate', 'hamburguesa', 'nugget', 'salsa', 'bizcochito', 'grisin',
  'criollita', 'pizza', 'empanada',
];

/** ¿Es un producto alto en sodio? ("bizcochitos sin sal" o "bajo en sodio" no cuentan). Sólo sirve para restringir. */
export function isHighSodiumText(text: string): boolean {
  const words = normalizeText(text).replace(/\b(sin|bajo en|bajos en|reducido en) [a-z]+/g, ' ');
  return / con sal( |$)/.test(` ${words} `) || HIGH_SODIUM.some((k) => new RegExp(`(^| )${k}(s|es)?( |$)`).test(words));
}

const joinOr = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} u ${xs[xs.length - 1]}` : (xs[0] ?? ''));

/**
 * Semáforo local contra el plan activo. Orden: 🔴 prohibido explícito → 🟢 nombrado en la indicación →
 * 🔴 alto en sodio con dieta sin sal → 🟡 no figura (no se agrega sin consultar).
 */
export function canEat(query: string, plan: NutritionistPlan): SafetyResult | null {
  const q = query.trim();
  if (normalizeText(q).replace(/\s/g, '').length < 2) return null;
  const terms = parseProhibited(plan.prohibited);
  const tags = inferTags(q);

  const guide = plan.foodGuide?.length ? guideLookup(plan, q, classifyGroup(q)) : null;
  const groupLine = guide ? [`Grupo: ${guide.group}.`] : [];
  const noteLine = guide?.note ? [`Nota de tu médica: ${guide.note}`] : [];
  if (guide?.level === 'avoid') {
    const why = guide.detail ? (/^(evitar|limitar)/i.test(guide.detail) ? guide.detail : `Evitar: ${lowerFirst(guide.detail)}`) : `Figura en "Limitar o evitar" de tu guía ("${guide.item}").`;
    return { status: 'prohibido', title: 'Limitar o evitar', details: [why.replace(/\.?$/, '.'), ...groupLine, ...noteLine, 'No lo compres ni lo prepares.'] };
  }
  const hit = plan.prohibited.find((p) => isProhibited(q, tags, parseProhibited([p])));
  if (hit && isProhibited(q, tags, terms)) {
    if (plan.foodGuide?.length) return { status: 'prohibido', title: 'Limitar o evitar', details: [`Evitar: figura en "${hit}".`, 'No lo compres ni lo prepares.'] };
    return { status: 'prohibido', title: 'Prohibido por indicación médica', details: [`Figura en tus alimentos prohibidos: "${hit}".`, 'No lo compres ni lo prepares.'] };
  }

  const where: string[] = [];
  for (const m of plan.meals)
    for (const c of m.components) {
      // Un rótulo genérico ("Verdura", "Fruta") no nombra un alimento: "sopa de verduras" no queda permitida por eso.
      const names = [c.label, ...(c.options ?? []), ...c.label.split(/\s+o\s+|,|\//i)].filter((x) => x.trim() && !isPlaceholder(x) && !isGenericLabel(x));
      if (inList(q, names)) {
        const amt = c.ml ? `${c.ml} ml` : c.grams ? `${c.grams} g` : 'la porción que indica tu plan';
        const line = `${m.label}: ${amt} (figura como "${c.label}").`;
        if (!where.includes(line)) where.push(line);
      }
    }
  const inAllowed = inList(q, plan.allowed ?? []);
  const subs = (plan.authorizedSubstitutions ?? []).filter((s) => inList(q, [s.from]) || inList(q, [s.to]));
  // 🟠 "Con moderación / Con cuidado" de la guía: la condición exacta del médico.
  if (guide?.level === 'moderation') {
    const r = processingFor(plan, q, classifyGroup(q));
    const how = r ? describeProcessing(r) : '';
    const details = [guide.detail ? `${capitalize(guide.detail).replace(/\.?$/, '.')}` : 'Con moderación: consultá la cantidad con tu médico.', ...groupLine];
    if (how) details.push(`Preparación: ${how}.`);
    details.push(...noteLine, 'No se suma solo a tus platos: sólo si lo activás en tu plan, con esta condición.');
    return { status: 'moderacion', title: 'Con moderación / Con cuidado', details };
  }
  const seasoning = inList(q, guideSeasonings(plan));
  // 🟠 En la receta, pero sólo con el procesamiento que indica el médico (o nombrado en esa misma regla).
  const rule = processingFor(plan, q, classifyGroup(q));
  const namedInRule = (plan.processingRules ?? []).some((r) => inList(q, namedFoods(r)));
  if (rule && (where.length || inAllowed || subs.length || namedInRule)) {
    const details = [`Permitido únicamente ${describeProcessing(rule) || 'con la preparación que indica tu médico'}.`, ...processingWarnings(rule), ...where];
    if (rule.text) details.push(`Indicación: “${rule.text}”`);
    if (plan.noAddedSalt) details.push('Sin sal agregada.');
    return { status: 'procesamiento', title: 'Permitido SOLO con procesamiento especial', details };
  }
  if (where.length || inAllowed || subs.length || seasoning || guide?.level === 'allowed') {
    const details = [...groupLine, ...where];
    if (seasoning) details.push('Condimento permitido por tu guía.');
    else if (inAllowed || guide) details.push(guide ? 'Está en "Mejor elección" de tu guía.' : 'Está en tu lista de alimentos permitidos.');
    for (const s of subs) details.push(`Reemplazo autorizado: ${s.fromGrams ? `${s.fromGrams} g ` : ''}${s.from} ↔ ${s.toGrams ? `${s.toGrams} g ` : ''}${s.to}.`);
    const methods = plan.cookingMethods?.length ? `Cocción permitida: ${joinOr(allowedMethods(plan).map((x) => METHOD_SHORT[x]))}` : '';
    const how = [methods, plan.noAddedSalt ? 'sin sal agregada' : ''].filter(Boolean).join(' · ');
    if (how) details.push(`${capitalize(how)}.`);
    details.push(...noteLine);
    return { status: 'permitido', title: plan.foodGuide?.length ? 'Mejor elección (permitido)' : 'Permitido en la receta', details };
  }

  if (plan.noAddedSalt || plan.sodiumMg) {
    // "galletitas sin sal" / "bajo en sodio" no cuentan como salados.
    const words = normalizeText(q).replace(/\b(sin|bajo en|bajos en|reducido en) [a-z]+/g, ' ');
    const salty = HIGH_SODIUM.find((k) => new RegExp(`(^| )${k}(s|es)?( |$)`).test(words));
    if (salty) {
      return {
        status: 'prohibido',
        title: plan.foodGuide?.length ? 'Limitar o evitar' : 'Prohibido por indicación médica',
        details: [`Alto en sodio: tu indicación es ${plan.noAddedSalt ? 'sin sal agregada / hiposódica' : `con sodio máx. ${plan.sodiumMg} mg/día`}.`, 'No lo agregues sin consultar al médico.'],
      };
    }
  }

  return {
    status: 'no-figura',
    title: plan.foodGuide?.length ? 'No figura en la guía' : 'No figura en la receta',
    details: ['Este alimento no está mencionado en la indicación del profesional. No lo agregues sin consultar al médico.'],
  };
}

// ---------------------------------------------------------------------------
// 3b. "¿Puede comer esto?" con frases completas ("dos tomates a la mañana", "arroz con pollo")
// ---------------------------------------------------------------------------

/** Una parte de la frase ya evaluada: "🟠 Tomate (dos) → Con cuidado (potasio): pelado y sin semillas…". */
export interface PhrasePart {
  /** El pedazo de la frase tal como quedó ("tomates", "pollo sin piel"). */
  text: string;
  /** Nombre a mostrar: el alimento de la guía si coincide ("Arroz blanco"), si no lo que escribió la persona. */
  label: string;
  /** Cantidad que dijo la persona ("dos", "una porción"), si dijo alguna. */
  amount?: string;
  status: SafetyStatus;
  /** Indicación exacta del médico para esta parte, en una línea. */
  indication: string;
  /** Líneas extra (porción de la guía, alternativa casera). */
  extra: string[];
  result: SafetyResult;
  /** Cantidad como número ("dos" → 2, "media" → 0,5); 1 si no dijo. */
  qty: number;
  /** Si se corrigió un error de tipeo: "Entendí: Banana (escribiste 'vanana')". */
  understood?: string;
}

export interface PhraseResult {
  /** Estado global: gana el peor (🔴 > 🟡 > 🟠 > 🟢). */
  status: SafetyStatus;
  title: string;
  parts: PhrasePart[];
}

export const PHRASE_TITLES: Record<'prohibido' | 'no-figura' | 'cuidado' | 'permitido', string> = {
  prohibido: 'NO recomendado así como está (tiene un alimento a evitar)',
  'no-figura': 'Revisar antes de comer (hay un ingrediente que no figura en la guía)',
  cuidado: 'Con cuidado / Procesamiento especial',
  permitido: 'Sí, puede comerlo (todos los ingredientes están permitidos)',
};

/** Momentos del día y comidas: no cambian qué es el alimento. */
const TIME_PHRASES =
  /(^| )(a la (manana|tarde|noche)|de (manana|tarde|noche)|al medio ?dia|esta (manana|tarde|noche)|en el (desayuno|almuerzo)|en la (cena|merienda|colacion|comida)|para (merendar|desayunar|almorzar|cenar|la cena|el almuerzo|el desayuno|la merienda)|todos los dias|cada dia|hoy)(?= |$)/g;
/** Formas de cocción neutras (las que importan, como "frita", se conservan). */
const PREP_PHRASES = /(^| )(al horno|al vapor|a la plancha|crud[oa]s?|hervid[oa]s?|cocid[oa]s?)(?= |$)/g;
/** Modificadores clínicos con conector adentro: se mantienen pegados al alimento. */
const KEEP_TOGETHER = /(^| )(en (lata|latas|conserva|almibar|salmuera)|con (sal|piel|azucar|grasa|hueso))(?= |$)/g;
/** Conectores entre alimentos. "sin" NO separa: "sin sal" y "sin piel" son parte del alimento. */
const CONNECTORS = / (y|e|o|u|con|mas|para|al|a la|en|junto con|junto a)(?= )/g;
/** Cantidades y porciones (se muestran aparte como cantidad). */
const QUANTITY_WORDS = new Set([
  'un', 'una', 'uno', 'unos', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'medio', 'media', 'mitad', 'poco', 'poquito', 'poquita', 'algo', 'porcion',
  'porciones', 'plato', 'platos', 'platito', 'taza', 'tazas', 'tacita', 'vaso', 'vasos', 'feta', 'fetas', 'rodaja', 'rodajas', 'cucharada', 'cucharadas',
  'cucharadita', 'cucharaditas', 'pedazo', 'pedacito', 'trozo', 'trozos', 'unidad', 'unidades', 'g', 'gr', 'gramos', 'ml', 'cc', 'kg',
]);
/** Palabras de la pregunta que no son comida. */
const QUESTION_WORDS = new Set(['quiero', 'puedo', 'puede', 'podria', 'comer', 'come', 'tomar', 'toma', 'le', 'me', 'mi', 'se']);
const ARTICLES = new Set(['un', 'una', 'uno', 'unos', 'unas']);
const AMOUNT_ACCENTS: Record<string, string> = { porcion: 'porción', porciones: 'porciones' };
const NUTRIENTS = ['potasio', 'fosforo', 'sodio', 'azucar', 'grasa', 'colesterol', 'purinas', 'fibra'];
const NUTRIENT_LABEL: Record<string, string> = { fosforo: 'fósforo', azucar: 'azúcar' };
/** Modificador de la frase → palabras con las que la guía o los prohibidos lo nombran. */
const RISKY_MODIFIERS: [RegExp, RegExp, string][] = [
  [/(^| )frit[oa]s?( |$)/, /fritur|frit/, 'frituras'],
  [/(^| )(en latas?|enlatad[oa]s?|en conserva)( |$)/, /enlatad|lata|conserva/, 'enlatados'],
  [/(^| )industrial(es)?( |$)/, /industrial|ultraprocesad|envasad/, 'productos industriales'],
  [/(^| )de paquete( |$)/, /paquete|envasad/, 'productos de paquete'],
];

/**
 * Sinónimos argentinos que sólo pueden RESTRINGIR: si el alias está en "Limitar o evitar", el alimento también
 * ("queso rallado" es un queso duro, el salame es un fiambre). Nunca se usan para permitir.
 */
const RESTRICTING_ALIASES: [RegExp, string][] = [
  [/\bqueso(s)? (rallado|reggianito|parmesano|sardo|provolone|tybo|holanda|de maquina)|\b(reggianito|parmesano|sardo|provolone)\b/, 'quesos duros'],
  [/\bqueso(s)? (cremoso|untable|fundido|en fetas|de maquina)|\bcasancrem|\bqueso crema/, 'quesos fundidos'],
  [/\b(jamon|salame|salamin|mortadela|bondiola|lomito ahumado|leberwurst|paleta)\b/, 'fiambres'],
  [/\b(salchicha|salchichas|chorizo|morcilla|pancho|panchos|longaniza)\b/, 'embutidos'],
  [/\b(coca|cola|gaseosa|gaseosas|pepsi)\b/, 'gaseosas cola'],
  [/\b(cubito|cubitos|caldo en cubo|caldo de cubo|caldo knorr|saborizador)\b/, 'caldos en cubo'],
  [/\b(nugget|nuggets|patita|patitas)\b/, 'milanesas industriales'],
  [/\b(atun|caballa|sardina|sardinas|choclo|arvejas) en lata\b/, 'enlatados'],
];

/** Separa la frase en alimentos, sin cantidades ni momentos del día, conservando los modificadores clínicos. */
export function splitPhrase(query: string): { text: string; label?: string; amount?: string }[] {
  let s = ` ${query.split(/[,;+/]/).map(normalizeText).join(' ,, ')} `;
  s = s.replace(TIME_PHRASES, ' ').replace(PREP_PHRASES, ' ');
  s = s.replace(KEEP_TOGETHER, (m) => m.replace(/(\S) (\S)/, '$1\u0001$2'));
  s = s.replace(CONNECTORS, ' ,,');
  // Para mostrar con las tildes que escribió la persona ("café", no "cafe").
  const original = new Map<string, string>();
  for (const w of query.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) original.set(normalizeText(w), w);
  const out: { text: string; label?: string; amount?: string }[] = [];
  for (const raw of s.split(/,+/)) {
    const words = raw.replace(/\u0001/g, ' ').trim().split(/\s+/).filter(Boolean);
    const amount: string[] = [];
    const food: string[] = [];
    for (const w of words) {
      if (QUANTITY_WORDS.has(w) || /^\d+([.,]\d+)?$/.test(w)) {
        if (!food.length) amount.push(w);
        continue;
      }
      if (QUESTION_WORDS.has(w) && !food.length) continue;
      food.push(w);
    }
    while (food.length && ['de', 'del', 'la', 'el', 'los', 'las', 'que'].includes(food[0])) food.shift();
    while (food.length && ['de', 'del', 'la', 'el', 'y', 'con'].includes(food[food.length - 1])) food.pop();
    const text = food.join(' ');
    if (normalizeText(text).replace(/\s/g, '').length < 2 || out.some((o) => o.text === text)) continue;
    const shown = amount.filter((w) => !ARTICLES.has(w) || amount.length > 1).length ? amount.map((w) => AMOUNT_ACCENTS[w] ?? w).join(' ') : undefined;
    const label = food.map((w) => original.get(w) ?? w).join(' ');
    out.push({ text, ...(label !== text ? { label } : {}), ...(shown ? { amount: shown } : {}) });
  }
  return out;
}

const nutrientOf = (...texts: (string | undefined)[]) => {
  const t = normalizeText(texts.filter(Boolean).join(' '));
  const n = NUTRIENTS.find((x) => t.includes(x));
  return n ? (NUTRIENT_LABEL[n] ?? n) : undefined;
};

/** Evalúa una parte: el semáforo de siempre + modificadores de la frase (frita, en lata, con sal, con piel). */
function phrasePart(seg: { text: string; label?: string; amount?: string }, plan: NutritionistPlan): PhrasePart | null {
  let base = canEat(seg.text, plan);
  if (!base) return null;
  let aliasNote = '';
  if (base.status !== 'prohibido') {
    const t0 = normalizeText(seg.text);
    for (const [re, alias] of RESTRICTING_ALIASES) {
      if (!re.test(t0)) continue;
      const viaAlias = canEat(alias, plan);
      if (viaAlias?.status === 'prohibido' && (plan.foodGuide ?? []).some((g) => g.avoid.some((a) => inList(alias, splitFoods(a.food)))) ) {
        base = viaAlias;
        aliasNote = alias;
        break;
      }
    }
  }
  const group = classifyGroup(seg.text);
  const guide = plan.foodGuide?.length ? guideLookup(plan, aliasNote || seg.text, aliasNote ? classifyGroup(aliasNote) : group) : null;
  const extra: string[] = [];
  let result = base;
  let indication = '';
  const guideFood = guide && guide.level !== 'avoid' ? splitFoods(guide.item).find((f) => inList(seg.text, [f])) : undefined;
  let label = capitalize(guideFood ?? seg.label ?? seg.text);

  // Modificadores que la indicación pide evitar ("pollo frito", "atún en lata", "pollo con piel", "con sal").
  const avoidTexts = [...(plan.foodGuide ?? []).flatMap((g) => g.avoid.map((a) => a.food)), ...plan.prohibited].map((x) => normalizeText(x));
  const t = ` ${normalizeText(seg.text)} `;
  if (base.status !== 'prohibido') {
    const risky = RISKY_MODIFIERS.find(([re, list]) => re.test(t) && avoidTexts.some((a) => list.test(a)));
    const withWord = [...t.matchAll(/ con ([a-z]+)/g)].map((m) => m[1]);
    const itemText = normalizeText(guide?.item ?? '');
    const contradicts = withWord.find((w) => itemText.includes(`sin ${w}`));
    const salted = withWord.includes('sal') && (plan.noAddedSalt || plan.sodiumMg);
    if (risky || contradicts || salted) {
      const why = salted
        ? `Tu indicación es sin sal agregada: preparalo sin sal.`
        : contradicts
          ? `Tu guía indica ${lowerFirst(guide!.item)}: así como está, no.`
          : `Evitar ${risky![2]} (figura en "Limitar o evitar").`;
      label = capitalize(seg.label ?? seg.text);
      result = { status: 'prohibido', title: plan.foodGuide?.length ? 'Limitar o evitar' : 'Prohibido por indicación médica', details: [why, ...base.details.slice(0, 1)] };
      indication = why;
    }
  }

  if (!indication) {
    if (result.status === 'prohibido') {
      if (guide?.level === 'avoid') {
        const reason = guide.detail ? ` (${lowerFirst(guide.detail.replace(/\.$/, ''))})` : '';
        indication = /^(evitar|limitar)/i.test(guide.item) ? `${capitalize(guide.item)}${reason}.` : `Evitar ${lowerFirst(guide.item)}${reason}.`;
        if (aliasNote) indication = `${indication.replace(/\.$/, '')}: ${seg.label ?? seg.text} entra en "${guide.item}".`;
        // "milanesa" coincide con "milanesas industriales o fritas": la casera con proteínas de la guía sí entra.
        const qualifier = /industrial|frit|comercial|paquete|rebozad|envasad|congelad/.test(normalizeText(guide.item)) && !/industrial|frit|comercial|paquete|rebozad|envasad|congelad/.test(t);
        if (qualifier && group === 'proteina') {
          const meats = guideBestFoods(plan).filter((f) => classifyGroup(f) === 'proteina' && !/pescad|merluza|atun|salmon/.test(normalizeText(f)));
          if (meats.length) {
            const methods = allowedMethods(plan);
            const pick = methods.filter((m) => m === 'al horno' || m === 'a la plancha');
            const how = joinOr((pick.length ? pick : methods).map((m) => m as string)).replace(/ u /, ' o ');
            const portion = plan.proteinPortion ? ` (${plan.proteinPortion.replace(/\.$/, '')})` : '';
            const salt = plan.noAddedSalt || plan.sodiumMg ? ' sin sal y' : '';
            extra.push(`Si es casera de ${joinOr(meats.map(lowerFirst)).replace(/ u /, ' o ')}${portion}, hacela ${how}${salt} sin rebozados comerciales.`);
          }
        }
      } else indication = result.details[0] ?? result.title;
    } else if (result.status === 'moderacion') {
      const n = nutrientOf(guide?.detail, guide?.note);
      indication = `Con cuidado${n ? ` (${n})` : ''}: ${guide?.detail ? lowerFirst(guide.detail.replace(/\.$/, '')) : 'consultá la cantidad con tu médico'}.`;
    } else if (result.status === 'procesamiento') {
      indication = `Con procesamiento especial: ${lowerFirst(result.details[0] ?? 'con la preparación que indica tu médico.')}`;
    } else if (result.status === 'permitido') {
      indication = `${result.title}.`;
      if (group === 'proteina' && plan.proteinPortion) extra.push(`Porción: ${plan.proteinPortion.replace(/\.$/, '')}.`);
    } else {
      indication = `${result.title}: no lo agregues sin consultar al médico.`;
    }
  }
  return { text: seg.text, label, ...(seg.amount ? { amount: seg.amount } : {}), status: result.status, indication, extra, result, qty: 1 };
}

/** Alimentos "Mejor elección" de la guía, separados ("aceite de oliva/girasol" → dos). */
const guideBestFoods = (plan: NutritionistPlan) => (plan.foodGuide ?? []).flatMap((g) => g.allowed.flatMap(splitFoods));

/**
 * Semáforo para frases naturales: separa por conectores (y, con, o, más, para, al, a la, en, comas), descarta
 * cantidades y momentos del día, conserva modificadores clínicos ("sin sal", "en lata", "frita", "integral", "light")
 * y evalúa cada alimento contra el plan. Veredicto global: el peor (🔴 evitar > 🟡 no figura > 🟠 con cuidado > 🟢).
 */
/** Palabras de alimentos que conoce el plan (guía, permitidos, prohibidos, comidas, condimentos) + alimentos comunes. */
export function planVocabulary(plan: NutritionistPlan): string[] {
  const guide = (plan.foodGuide ?? []).flatMap((g) => [...g.allowed, ...g.conditionalOrModeration.map((m) => m.food), ...g.avoid.map((a) => a.food)]).flatMap(splitFoods);
  const meals = plan.meals.flatMap((m) => m.components.flatMap((c) => [c.label, ...(c.options ?? [])]));
  return [...guide, ...(plan.allowed ?? []), ...plan.prohibited, ...meals, ...guideSeasonings(plan), ...COMMON_FOODS];
}

const QTY_WORDS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, medio: 0.5, media: 0.5, mitad: 0.5 };
/** "dos" → 2, "una porción" → 1, "media taza" → 0,5, "3" → 3. Gramos o ml no son unidades: cuentan como 1 porción. */
export function amountQty(amount?: string): number {
  if (!amount) return 1;
  const words = normalizeText(amount).split(/\s+/);
  if (words.some((w) => /^(g|gr|gramos|ml|cc|kg)$/.test(w))) return 1;
  for (const w of words) {
    if (/^\d+([.,]\d+)?$/.test(w)) return Number(w.replace(',', '.'));
    if (QTY_WORDS[w] != null) return QTY_WORDS[w];
  }
  return 1;
}

export function canEatPhrase(query: string, plan: NutritionistPlan): PhraseResult | null {
  const vocab = planVocabulary(plan);
  const parts = splitPhrase(query)
    .map((seg) => {
      // Errores de tipeo: "vanana" → "banana", "arros" → "arroz", "durazn" → "durazno".
      const fixed = correctWords(seg.text, vocab);
      const p = phrasePart(fixed.fixes.length ? { text: fixed.text, ...(seg.amount ? { amount: seg.amount } : {}) } : seg, plan);
      if (!p) return null;
      return { ...p, qty: amountQty(seg.amount), ...(fixed.fixes.length ? { understood: `Entendí: ${capitalize(fixed.text)} (escribiste '${seg.label ?? seg.text}')` } : {}) };
    })
    .filter((p): p is PhrasePart => !!p);
  return parts.length ? phraseResultFrom(parts) : null;
}

/** Veredicto global de las partes: gana el peor (🔴 > 🟡 > 🟠 > 🟢). */
export function phraseResultFrom(parts: PhrasePart[]): PhraseResult {
  const has = (...s: SafetyStatus[]) => parts.some((p) => s.includes(p.status));
  if (has('prohibido')) return { status: 'prohibido', title: PHRASE_TITLES.prohibido, parts };
  if (has('no-figura')) return { status: 'no-figura', title: PHRASE_TITLES['no-figura'], parts };
  if (has('moderacion', 'procesamiento')) return { status: has('moderacion') ? 'moderacion' : 'procesamiento', title: PHRASE_TITLES.cuidado, parts };
  return { status: 'permitido', title: PHRASE_TITLES.permitido, parts };
}

// ---------------------------------------------------------------------------
// 4. Líquidos y sodio
// ---------------------------------------------------------------------------

export type FluidLevel = 'ok' | 'cerca' | 'tope';
/** Estado del tope de líquidos: "cerca" desde el 80 %, "tope" al llegar o pasarse. */
export function fluidLevel(ml: number, max: number): FluidLevel {
  if (ml >= max) return 'tope';
  if (ml >= max * 0.8) return 'cerca';
  return 'ok';
}

/** Líquidos de las comidas del plan ya marcadas como comidas (leche, infusiones, caldos con ml en la indicación). */
export const eatenDishLiquidsMl = (dishes: PlanDish[]) => dishes.filter((d) => d.eatenAt).reduce((a, d) => a + d.items.reduce((b, i) => b + (i.ml ?? 0), 0), 0);

const SODIUM_WORDS = /sal|sodio|caldo|cubo|fiambre|embutid|salame|jamon|enlatad|conserva|envasad|snack|queso|salchich|chorizo|aceituna|soja|aderezo/;

/** Indicador fijo de sal/sodio: "🧂 Sin sal agregada • Sodio máx. 1500 mg/día • Evitar: fiambres, embutidos". */
export function sodiumBanner(plan: Pick<NutritionistPlan, 'noAddedSalt' | 'sodiumMg' | 'prohibited'>): string | null {
  if (!plan.noAddedSalt && !plan.sodiumMg) return null;
  const parts = [plan.noAddedSalt ? 'Sin sal agregada' : 'Sal controlada'];
  if (plan.sodiumMg) parts.push(`Sodio máx. ${plan.sodiumMg} mg/día`);
  const salty = plan.prohibited.filter((p) => SODIUM_WORDS.test(normalizeText(p)));
  parts.push(salty.length ? `Evitar: ${salty.join(', ')}` : 'Evitar envasados/fiambres');
  return `🧂 ${parts.join(' • ')}`;
}

/** Desde cuántos caracteres el cartel de Hoy arranca colapsado a 2 líneas (en 360 px entran ~45 por línea). */
export const BANNER_COLLAPSE_CHARS = 90;

export interface RestrictionsBanner {
  /** El texto de siempre (colapsado: 2 líneas como máximo). */
  text: string;
  /** Una regla por renglón para la lista completa: sal, sodio y cada alimento a evitar. */
  rules: string[];
  collapsible: boolean;
}

/** Cartel de restricciones de Hoy: texto corto + lista completa para desplegar cuando es largo. */
export function restrictionsBanner(plan: Pick<NutritionistPlan, 'noAddedSalt' | 'sodiumMg' | 'prohibited'>): RestrictionsBanner | null {
  const text = sodiumBanner(plan);
  if (!text) return null;
  const salty = plan.prohibited.filter((p) => SODIUM_WORDS.test(normalizeText(p)));
  const rules = [
    plan.noAddedSalt ? 'Sin sal agregada' : 'Sal controlada',
    ...(plan.sodiumMg ? [`Sodio máx. ${plan.sodiumMg} mg/día`] : []),
    ...(salty.length ? salty.map((f) => `Evitar ${f}`) : ['Evitar envasados/fiambres']),
  ];
  return { text, rules, collapsible: text.length > BANNER_COLLAPSE_CHARS };
}

// ---------------------------------------------------------------------------
// 5. Tolerancia
// ---------------------------------------------------------------------------

export const SYMPTOM_LABELS: Record<ToleranceSymptom, string> = {
  'no-cayo-bien': 'No cayó bien',
  nauseas: 'Náuseas',
  acidez: 'Acidez',
};
