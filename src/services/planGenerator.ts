import type { AuthorizedSubstitution, CookingMethod, NutritionistPlan, PlanComponent, PlanDish, PlanDishItem, PlanGroup, PlanMeal } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { FILLER, inList, rawWords, variants } from './foodMatch';
import { fluidAmountMl, fluidDirection, foodGuideFrom, guideAvoid, guideBest, guideLookup, guideModerationFoods, guideProcessingRules, guideSeasonings, isModerationOnly, moderationCondition, personalFrom, splitFoods } from './foodGuide';
import { forbiddenMethods, isProcessingSentence, processingFor, processingRulesFrom, processingRulesFromText, processingSteps, stepsCoverProcessing } from './processing';

export { inList };

/**
 * Generador local de platos para el modo Dieta Recetada.
 * Respeta al 100 % los gramos de cada componente del plan y nunca usa un alimento prohibido:
 * cada opción tiene etiquetas (carne roja, harina, cítrico, sal…) que se comparan palabra por palabra.
 *
 * v11.1 — CERO INVENCIÓN: un plato sólo puede llevar alimentos escritos en la indicación (la lista de permitidos,
 * el texto de cada componente o sus opciones). El catálogo FOOD_OPTIONS ya no se usa para elegir comida: sólo para
 * deducir etiquetas ("vacuna" → carne roja) al chequear prohibidos. Los pasos de cocina sólo nombran los alimentos
 * del plato y agua.
 */

interface FoodOption {
  name: string;
  tags: string[];
}

export const GROUP_LABELS: Record<PlanGroup, string> = {
  proteina: 'Proteína',
  cereal: 'Guarnición',
  verdura: 'Verdura',
  fruta: 'Fruta',
  lacteo: 'Lácteo',
  pan: 'Pan / galletitas',
  huevo: 'Huevo',
  aceite: 'Aceite',
  legumbre: 'Legumbre',
  infusion: 'Infusión',
  otro: 'Otro',
};

const o = (name: string, ...tags: string[]): FoodOption => ({ name, tags });

export const FOOD_OPTIONS: Record<Exclude<PlanGroup, 'otro'>, FoodOption[]> = {
  proteina: [
    o('Pechuga de pollo sin piel', 'pollo', 'ave', 'carne blanca', 'carne'),
    o('Carne vacuna magra (nalga o peceto)', 'vacuna', 'carne roja', 'carne'),
    o('Filet de merluza', 'merluza', 'pescado'),
    o('Lomo de cerdo magro', 'cerdo', 'carne roja', 'carne'),
    o('Pavita sin piel', 'pavo', 'ave', 'carne blanca', 'carne'),
    o('Filet de abadejo', 'abadejo', 'pescado'),
    o('Atún al natural', 'atun', 'pescado', 'enlatado', 'conserva'),
  ],
  cereal: [
    o('Arroz blanco', 'arroz', 'cereal'),
    o('Fideos secos', 'fideo', 'pasta', 'harina', 'trigo', 'gluten'),
    o('Polenta', 'maiz', 'cereal'),
    o('Papa', 'papa', 'tuberculo'),
    o('Batata', 'batata', 'tuberculo'),
    o('Arroz integral', 'arroz', 'integral', 'cereal'),
    o('Quinoa', 'quinoa', 'pseudocereal'),
    o('Fideos de arroz', 'fideo', 'pasta', 'arroz', 'sin gluten'),
  ],
  verdura: [
    o('Zapallo', 'zapallo'),
    o('Zanahoria', 'zanahoria'),
    o('Zapallito', 'zapallito'),
    o('Chauchas', 'chaucha'),
    o('Brócoli', 'brocoli', 'cruciferas'),
    o('Espinaca', 'espinaca', 'hoja verde'),
    o('Calabaza', 'calabaza'),
    o('Berenjena', 'berenjena'),
    o('Lechuga y tomate', 'lechuga', 'tomate', 'crudo', 'ensalada', 'hoja verde'),
    o('Remolacha', 'remolacha'),
  ],
  fruta: [
    o('Manzana', 'manzana'),
    o('Pera', 'pera'),
    o('Banana', 'banana'),
    o('Naranja', 'naranja', 'citrico'),
    o('Durazno', 'durazno'),
    o('Mandarina', 'mandarina', 'citrico'),
    o('Frutillas', 'frutilla'),
    o('Kiwi', 'kiwi'),
  ],
  lacteo: [
    o('Leche descremada', 'leche', 'lacteo', 'descremado'),
    o('Yogur descremado', 'yogur', 'lacteo', 'descremado'),
    o('Queso blanco descremado', 'queso', 'lacteo', 'descremado'),
    o('Leche descremada sin lactosa', 'leche', 'lacteo', 'descremado', 'sin lactosa'),
  ],
  pan: [
    o('Pan francés', 'pan', 'harina', 'trigo', 'gluten'),
    o('Pan integral', 'pan', 'integral', 'harina', 'trigo', 'gluten'),
    o('Galletitas de agua sin sal', 'galletita', 'harina', 'trigo', 'gluten'),
    o('Tostadas de arroz', 'tostada', 'arroz', 'sin gluten'),
  ],
  huevo: [o('Huevo duro', 'huevo'), o('Huevo poché', 'huevo'), o('Omelette de claras', 'huevo', 'clara')],
  aceite: [o('Aceite de oliva', 'aceite', 'oliva', 'grasa'), o('Aceite de girasol', 'aceite', 'girasol', 'grasa'), o('Aceite de canola', 'aceite', 'canola', 'grasa')],
  legumbre: [o('Lentejas', 'lenteja', 'legumbre'), o('Garbanzos', 'garbanzo', 'legumbre'), o('Porotos', 'poroto', 'legumbre')],
  infusion: [o('Té', 'te', 'infusion', 'cafeina'), o('Mate cocido', 'mate', 'infusion', 'cafeina'), o('Té de hierbas', 'hierbas', 'infusion'), o('Café', 'cafe', 'infusion', 'cafeina')],
};

// ---------------------------------------------------------------------------
// Prohibiciones
// ---------------------------------------------------------------------------

/** Términos prohibidos ya separados en palabras clave (cada palabra con sus variantes). */
export function parseProhibited(list: string[]): string[][][] {
  return list.map((t) => rawWords(t).filter((w) => !FILLER.has(w)).map(variants)).filter((t) => t.length > 0);
}

/** ¿El alimento (o su método de cocción) cae en algún término prohibido? Todas las palabras del término deben aparecer. */
export function isProhibited(text: string, tags: string[], prohibited: string[][][]): boolean {
  if (!prohibited.length) return false;
  const ws = rawWords([text, ...tags].join(' '));
  const have = new Set<string>();
  const negated = new Set<string>();
  ws.forEach((w, i) => {
    // "sin gluten" / "sin lactosa" no chocan con "gluten" / "lactosa" prohibidos.
    if (ws[i - 1] === 'sin') variants(w).forEach((v) => negated.add(v));
    else variants(w).forEach((v) => have.add(v));
  });
  return prohibited.some((term) => term.every((vs) => vs.some((v) => have.has(v) && !negated.has(v))));
}

// ---------------------------------------------------------------------------
// Clasificación de componentes del plan
// ---------------------------------------------------------------------------

const GROUP_KEYWORDS: [PlanGroup, RegExp][] = [
  ['aceite', /aceite|oliva/],
  ['huevo', /huevo|clara/],
  ['legumbre', /legumbre|lenteja|garbanzo|poroto/],
  ['lacteo', /lacte|leche|yogur|queso/],
  ['pan', /\bpan\b|galletit|tostada/],
  ['fruta', /fruta|manzana|pera|banana|naranja|durazno|mandarina/],
  ['verdura', /verdura|vegetal|hortaliza|ensalada|zapall|zanahoria|acelga|espinaca|brocoli|chaucha|calabaza|berenjena|remolacha|lechuga|tomate|coliflor|zucchini/],
  ['cereal', /cereal|fideo|pasta|arroz|polenta|papa|batata|quinoa|guarnicion|farinacio|harina/],
  ['proteina', /proteina|milanesa|carne|pollo|pescado|merluza|abadejo|atun|salmon|lenguado|trucha|brotola|cerdo|pavo|pavita|\bave\b|vacuna/],
  ['infusion', /infusion|\bte\b|mate|cafe/],
];

/** Clasifica un texto libre de la indicación ("Carne magra 120 g") en un grupo. */
export function classifyGroup(text: string): PlanGroup {
  const t = normalizeText(text);
  return GROUP_KEYWORDS.find(([, re]) => re.test(t))?.[0] ?? 'otro';
}

// ---------------------------------------------------------------------------
// Generación con rotación
// ---------------------------------------------------------------------------

/** PRNG determinístico (mulberry32): mismo seed = mismo plato. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const seedFor = (date: string, salt = 0) => {
  let h = 2166136261 ^ salt;
  for (const c of date) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** Etiquetas de un alimento escrito a mano ("carne vacuna" → carne roja), tomadas del catálogo por su palabra clave. */
export function inferTags(name: string): string[] {
  const have = new Set(rawWords(name).flatMap(variants));
  const tags = new Set<string>();
  for (const list of Object.values(FOOD_OPTIONS))
    for (const f of list) if (variants(rawWords(f.tags[0])[0] ?? '').some((v) => have.has(v))) f.tags.forEach((t) => tags.add(t));
  return [...tags];
}

/** Palabras que describen un grupo en general (no un alimento puntual): "Fruta", "Verduras cocidas", "Carne magra". */
const GENERIC = new Set(
  ['fruta', 'verdura', 'vegetal', 'hortaliza', 'cocido', 'crudo', 'variado', 'estacion', 'carne', 'magro', 'proteina', 'lacteo', 'cereal', 'guarnicion',
    'farinaceo', 'legumbre', 'infusion', 'aceite', 'porcion', 'mixto', 'fresco', 'colacion', 'opcion', 'gusto', 'eleccion']
    .flatMap(variants),
);
export const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** ¿La indicación nombra un grupo en general (se puede rotar) o un alimento puntual (se respeta tal cual)? */
export function isGenericLabel(label: string): boolean {
  const ws = rawWords(label).filter((w) => !FILLER.has(w));
  return ws.length > 0 && ws.every((w) => variants(w).some((v) => GENERIC.has(v)));
}

export const COOKING_METHODS: CookingMethod[] = ['hervido', 'a la plancha', 'al horno', 'al vapor'];
export const METHOD_SHORT: Record<CookingMethod, string> = { hervido: 'hervido', 'a la plancha': 'plancha', 'al horno': 'horno', 'al vapor': 'vapor' };

/** Métodos de cocción permitidos: los de la indicación (si los limita) y nunca uno prohibido. */
export function allowedMethods(plan: Pick<NutritionistPlan, 'prohibited' | 'cookingMethods'>): CookingMethod[] {
  const prohibited = parseProhibited(plan.prohibited);
  const base = plan.cookingMethods?.length ? COOKING_METHODS.filter((m) => plan.cookingMethods!.includes(m)) : COOKING_METHODS;
  const ok = base.filter((m) => !isProhibited(m, [], prohibited));
  return ok.length ? ok : ['hervido'];
}

/** Texto genérico que no es un alimento: queda a completar por la persona (nunca se rellena con algo inventado). */
export const PLACEHOLDER_LABEL = 'A completar según tu indicación';
export const isPlaceholder = (label: string) => normalizeText(label) === normalizeText(PLACEHOLDER_LABEL);

/** Alimentos permitidos de la indicación que caen en un grupo (y no están prohibidos). */
export function allowedPool(allowed: string[] | undefined, group: PlanGroup, prohibited: string[][][]): string[] {
  return (allowed ?? []).filter((a) => a.trim() && classifyGroup(a) === group && !isProhibited(a, inferTags(a), prohibited));
}

/**
 * Opciones para un componente, SÓLO con alimentos de la indicación:
 * 1) las que listó el profesional ("opciones" o "arroz o fideos"); 2) si la indicación es genérica ("Fruta"), los alimentos
 * de la lista de permitidos de ese grupo; 3) si no hay, el texto tal cual lo escribió el profesional. Siempre sin prohibidos.
 */
export function allowedOptions(c: PlanComponent, prohibited: string[][][], allowed: string[] = []): FoodOption[] {
  if (isPlaceholder(c.label)) return [];
  let explicit = (c.options ?? []).map((n) => n.trim()).filter(Boolean);
  if (!explicit.length) {
    const parts = c.label.split(/\s+o\s+|,|\//i).map((n) => n.trim()).filter(Boolean);
    if (parts.length > 1) explicit = parts;
  }
  const pool = c.group !== 'otro' && isGenericLabel(c.label) ? allowedPool(allowed, c.group, prohibited) : [];
  const base: FoodOption[] = (explicit.length ? explicit : pool.length ? pool : [c.label.trim()]).map((n) => ({ name: capitalize(n), tags: inferTags(n) }));
  return base.filter((f) => !isProhibited(f.name, f.tags, prohibited));
}

/** Todo lo que la indicación nombra como comida: permitidos, componentes y sus opciones (normalizado). */
export function authorizedFoods(plan: Pick<NutritionistPlan, 'allowed' | 'meals'> & Partial<Pick<NutritionistPlan, 'authorizedSubstitutions'>>): Set<string> {
  const out = new Set<string>();
  const add = (t: string) => t.trim() && out.add(normalizeText(t));
  (plan.allowed ?? []).forEach(add);
  for (const sub of plan.authorizedSubstitutions ?? []) [sub.from, sub.to].forEach(add);
  for (const m of plan.meals)
    for (const c of m.components) {
      add(c.label);
      (c.options ?? []).forEach(add);
      c.label.split(/\s+o\s+|,|\//i).forEach(add);
    }
  return out;
}

/** ¿Este alimento figura en la indicación? (lista blanca estricta) */
export const isAuthorizedFood = (food: string, plan: Pick<NutritionistPlan, 'allowed' | 'meals'> & Partial<Pick<NutritionistPlan, 'authorizedSubstitutions'>>) => authorizedFoods(plan).has(normalizeText(food));

export const short = (name: string) => name.replace(/\s*\(.*\)/, '').replace(/ sin piel| magro| al natural/g, '');
export const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export interface GenerateContext {
  /** Alimentos usados en los últimos 3 días (para rotar). */
  recentFoods: Set<string>;
  /** Alimentos ya usados hoy en otras comidas. */
  todayFoods?: Set<string>;
  /** Alimentos a evitar sí o sí si hay alternativa (ej. el plato que se está cambiando). */
  avoid?: Set<string>;
}

type PlanRules = Pick<NutritionistPlan, 'prohibited' | 'noAddedSalt'> & Partial<Pick<NutritionistPlan, 'allowed' | 'cookingMethods' | 'sodiumMg' | 'processingRules' | 'foodGuide' | 'includeModeration' | 'allowedSeasonings' | 'proteinPortion'>>;

/**
 * Opciones de un componente para armar el plato: las de la indicación, sin lo "Con moderación / Con cuidado" de la guía
 * (salvo que la persona lo active: entonces se suman los de ese grupo, con su condición en los pasos).
 */
function dishOptions(plan: PlanRules, c: PlanComponent, prohibited: string[][][]): FoodOption[] {
  let comp = c;
  if (plan.includeModeration && plan.foodGuide && (c.options?.length || isGenericLabel(c.label)) && c.label === GROUP_LABELS[c.group]) {
    const extra = guideModerationFoods(plan).filter((f) => classifyGroup(f) === c.group).map(capitalize);
    comp = { ...c, options: [...new Set([...(c.options ?? allowedPool(plan.allowed, c.group, prohibited)), ...extra])] };
  }
  return allowedOptions(comp, prohibited, plan.allowed).filter((o) => !isModerationOnly(plan, o.name, c.group));
}

/** Cocciones posibles para un plato: las del plan, sin las que el profesional prohíbe para alguno de sus alimentos. */
export function dishMethods(plan: Pick<NutritionistPlan, 'prohibited' | 'cookingMethods'> & Partial<Pick<NutritionistPlan, 'processingRules'>>, items: { food: string; group?: PlanGroup }[]): CookingMethod[] {
  const base = allowedMethods(plan);
  const banned = new Set(items.flatMap((i) => { const r = processingFor(plan, i.food, i.group); return r ? forbiddenMethods(r) : []; }));
  const ok = base.filter((m) => !banned.has(m));
  return ok.length ? ok : base.includes('hervido') || !banned.has('hervido') ? ['hervido'] : base;
}

/** Arma un plato para una comida del plan. Los gramos salen tal cual del plan y los alimentos, sólo de la indicación. */
export function generateDish(plan: PlanRules, meal: PlanMeal, seed: number, ctx: GenerateContext): PlanDish {
  const rand = rng(seed);
  const prohibited = parseProhibited(plan.prohibited);
  const items: PlanDishItem[] = [];
  for (const c of meal.components) {
    const options = dishOptions(plan, c, prohibited);
    if (!options.length) continue; // todo lo indicado está prohibido o falta completar: no se inventa un reemplazo
    const score = (f: FoodOption) =>
      (ctx.avoid?.has(f.name) ? 100 : 0) + (ctx.recentFoods.has(f.name) ? 10 : 0) + (ctx.todayFoods?.has(f.name) ? 5 : 0) + rand();
    const pick = [...options].sort((a, b) => score(a) - score(b))[0];
    items.push({ group: c.group, label: c.label, food: pick.name, ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) });
  }

  const methods = dishMethods(plan, items);
  const method = methods[Math.floor(rand() * methods.length)] ?? methods[0];
  const prot = items.find((i) => i.group === 'proteina' || i.group === 'huevo' || i.group === 'legumbre');
  const side = items.filter((i) => i.group === 'cereal' || i.group === 'verdura');
  let name: string;
  if (prot && prot.group === 'proteina') {
    name = `${short(prot.food)} ${method}`;
    if (side.length) name += ` con ${side.map((s) => lowerFirst(short(s.food))).join(' y ')}`;
  } else {
    name = items
      .filter((i) => i.group !== 'aceite')
      .map((i, idx) => (idx === 0 ? short(i.food) : lowerFirst(short(i.food))))
      .join(' + ');
  }

  // Consejo corto: sólo restricciones (nunca sugiere condimentos ni ingredientes que no estén en el plan).
  const tips: string[] = [];
  if (plan.noAddedSalt) tips.push('Sin sal agregada.');
  tips.push('No agregues nada que no figure en tu plan.');
  tips.push('Pesá las porciones como indica tu plan.');

  return { mealId: meal.id, mealLabel: meal.label, time: meal.time, name: name || meal.label, items, tip: tips.join(' '), seed, method };
}

// ---------------------------------------------------------------------------
// Preparación paso a paso
// ---------------------------------------------------------------------------

type StepItem = { group: PlanGroup; food: string; grams?: number; ml?: number };
const amountText = (i: StepItem) => (i.ml ? `${i.ml} ml de ` : i.grams ? `${i.grams} g de ` : '');
const low = (t: string) => lowerFirst(t.trim());
const MEATS = /pollo|pavo|pavita|ave|carne|vacun|cerdo|lomo|pechuga|bife|nalga|peceto|cuadril|milanesa/;
const FISH = /pescado|merluza|abadejo|salmon|atun|filet|lenguado|trucha|brotola|pejerrey/;
const RAW_VEG = /crud|ensalada|lechuga|tomate|rucula|pepino/;

/** Restricciones de cocción del profesional para el aviso fijo arriba de la preparación. */
export function cookingRestrictions(plan: Pick<NutritionistPlan, 'noAddedSalt' | 'prohibited' | 'cookingMethods' | 'sodiumMg'>): string[] {
  const out: string[] = [];
  if (plan.noAddedSalt) out.push('Sin sal agregada');
  if (plan.sodiumMg) out.push(`Sodio máx. ${plan.sodiumMg} mg/día`);
  const methods = allowedMethods(plan);
  if (plan.cookingMethods?.length) {
    const names = methods.map((m) => METHOD_SHORT[m]);
    out.push(`Solo ${names.length > 1 ? `${names.slice(0, -1).join(', ')} u ${names[names.length - 1]}` : names[0]}`);
  }
  if (plan.prohibited.some((p) => /frit|fritura/i.test(normalizeText(p)))) out.push('Sin frituras');
  out.push('Solo los ingredientes de tu plan');
  return out;
}

/**
 * Pasos para cocinar un plato. Sólo nombran los alimentos del plato (con sus gramos) y agua: nunca un condimento,
 * grasa o acompañamiento que no esté en la indicación. Respeta "sin sal" y el método de cocción permitido.
 */
type CookRules = Pick<NutritionistPlan, 'noAddedSalt' | 'prohibited' | 'cookingMethods'> & Partial<Pick<NutritionistPlan, 'processingRules' | 'foodGuide' | 'includeModeration' | 'allowedSeasonings' | 'proteinPortion'>>;

const joinOr = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} u ${xs[xs.length - 1]}` : (xs[0] ?? ''));
export const joinY = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : (xs[0] ?? ''));

export function buildCookingSteps(items: StepItem[], method: CookingMethod, plan: CookRules, chosenSeasonings?: string[]): string[] {
  const methods = dishMethods(plan, items);
  const m: CookingMethod = methods.includes(method) ? method : methods[0];
  // Condimentos: SÓLO los que la guía permite por escrito ("Mejor elección" de sal / condimentos). Si el plato eligió
  // algunos (recetario, armador), sólo esos, y siempre dentro de los de la guía.
  const allowedSeas = guideSeasonings(plan);
  const seasonings = (chosenSeasonings ? chosenSeasonings.filter((x) => inList(x, allowedSeas)) : allowedSeas).map(low);
  const own = !!chosenSeasonings;
  const extra = own
    ? plan.noAddedSalt
      ? 'sin sal'
      : 'sin agregar nada que no esté en tu plan'
    : seasonings.length
    ? `${plan.noAddedSalt ? 'sin sal; si querés' : 'si querés'}, condimentá solo con ${joinOr(seasonings)} (lo que permite tu guía)`
    : plan.noAddedSalt
      ? 'sin agregar sal ni ningún otro condimento'
      : 'sin agregar nada que no esté en tu plan';
  const steps: string[] = [];
  const real = items.filter((i) => i.food.trim() && !isPlaceholder(i.food));
  if (!real.length) return ['Completá esta comida con lo que indica tu profesional (Perfil → Ver / editar).'];

  const weighed = real.map((i) => `${amountText(i)}${low(i.food)}`);
  steps.push(`Lavate las manos y separá los ingredientes de esta comida: ${weighed.join('; ')}.${real.some((i) => i.grams || i.ml) ? ' Pesá cada uno con balanza o medidor.' : ''}`);

  const softMethod = (): 'al vapor' | 'hervido' => (methods.includes('al vapor') && m === 'al vapor' ? 'al vapor' : methods.includes('hervido') ? 'hervido' : methods.includes('al vapor') ? 'al vapor' : 'hervido');
  for (const i of real) {
    const f = low(i.food);
    const t = normalizeText(i.food);
    // Porción de proteína de la guía ("tamaño de la palma de la mano") cuando no hay gramos.
    if ((i.group === 'proteina' || i.group === 'legumbre') && !i.grams && !i.ml && plan.proteinPortion) steps.push(`Separá una porción de ${f}: ${lowerFirst(plan.proteinPortion)}.`);
    // Alimento "Con moderación" que la persona eligió sumar: la condición exacta del médico.
    const condition = plan.includeModeration ? moderationCondition(plan, i.food, i.group) : undefined;
    if (condition) steps.push(`Condición de tu médico para ${f}: ${lowerFirst(condition.replace(/\.$/, ''))}.`);
    // Procesamiento obligatorio del médico (pelar, remojar, hervir y tirar el agua…): va primero y reemplaza la cocción común.
    const rule = processingFor(plan, i.food, i.group);
    if (rule) {
      if (i.group === 'proteina' && MEATS.test(t)) steps.push(`Retirá la piel y toda la grasa visible de ${f}.`);
      else if (i.group === 'proteina' && FISH.test(t)) steps.push(`Revisá que ${f} no tenga espinas.`);
      else if (!rule.peel) steps.push(`Lavá muy bien ${f} con agua.`);
      steps.push(...processingSteps(rule, f, plan.noAddedSalt));
      const banned = new Set(forbiddenMethods(rule));
      const cook = (): CookingMethod => (methods.includes(m) && !banned.has(m) ? m : methods.find((x) => !banned.has(x)) ?? 'hervido');
      if (rule.boilDiscard) {
        if (i.group === 'proteina' && (MEATS.test(t) || FISH.test(t))) steps.push(`Cortá ${f} en el centro: tiene que estar bien cocido, sin partes crudas ni rosadas.`);
        if (/papa|batata|mandioca|zapallo|calabaza/.test(t)) steps.push(`Hacé puré con ${f} o servilo solo, únicamente con lo autorizado en tu plan.`);
        else steps.push(`Serví ${f} escurrido, únicamente con lo autorizado en tu plan.`);
      } else if (i.group === 'proteina') {
        const c = cook();
        steps.push(c === 'hervido' ? `Herví ${f} solo en agua, a fuego suave, 20 a 25 minutos, ${extra}.` : c === 'al horno' ? `Cociná ${f} al horno a 200 °C durante 25 a 30 minutos, en una fuente sin grasa, ${extra}.` : c === 'a la plancha' ? `Cociná ${f} a la plancha bien caliente, 4 a 5 minutos por lado, ${extra}.` : `Cociná ${f} al vapor, tapado, 15 a 20 minutos, ${extra}.`);
        if (MEATS.test(t) || FISH.test(t)) steps.push(`Cortá ${f} en el centro: tiene que estar bien cocido, sin partes crudas ni rosadas.`);
      } else if (i.group === 'fruta' || (i.group === 'verdura' && RAW_VEG.test(t))) {
        steps.push(`Serví ${f} así preparado, ${extra}.`);
      } else {
        const c = cook();
        steps.push(`${c === 'al vapor' ? 'Cociná al vapor' : 'Herví en agua'} ${f} hasta que esté tierno, ${extra}.`);
      }
      continue;
    }
    switch (i.group) {
      case 'proteina': {
        if (MEATS.test(t)) steps.push(`Retirá la piel y toda la grasa visible de ${f}.`);
        else if (FISH.test(t)) steps.push(`Revisá que ${f} no tenga espinas.`);
        const how: Record<CookingMethod, string> = {
          'a la plancha': `Cociná ${f} a la plancha bien caliente, 4 a 5 minutos por lado, ${extra}.`,
          'al horno': `Cociná ${f} al horno a 200 °C durante 25 a 30 minutos, en una fuente sin grasa, ${extra}.`,
          'al vapor': `Cociná ${f} al vapor, tapado, 15 a 20 minutos, ${extra}.`,
          hervido: `Herví ${f} solo en agua, a fuego suave, 20 a 25 minutos, ${extra}.`,
        };
        steps.push(how[m]);
        if (MEATS.test(t) || FISH.test(t)) steps.push(`Cortá ${f} en el centro: tiene que estar bien cocido, sin partes crudas ni rosadas.`);
        break;
      }
      case 'huevo':
        steps.push(`Herví ${f} en agua 10 minutos, pasalo por agua fría y pelalo.`);
        break;
      case 'legumbre':
        steps.push(`Si ${f} son secas, dejalas en remojo en agua la noche anterior. Hervilas solo en agua hasta que estén tiernas, ${extra}, y escurrilas.`);
        break;
      case 'cereal':
        if (/papa|batata|mandioca/.test(t)) steps.push(`Pelá ${f}, cortala en trozos y ${softMethod() === 'al vapor' ? 'cocinala al vapor' : 'hervila en agua'} hasta que esté tierna, ${extra}.`);
        else if (/polenta/.test(t)) steps.push(`Cociná ${f} en agua hirviendo revolviendo sin parar unos 5 minutos, hasta que espese, ${extra}.`);
        else steps.push(`Herví ${f} solo en agua hasta que esté tierno, ${extra}, y escurrilo.`);
        break;
      case 'verdura':
        if (RAW_VEG.test(t)) steps.push(`Lavá muy bien ${f} con agua y servilo crudo, ${extra}.`);
        else steps.push(`Lavá ${f}, cortalo en trozos y ${softMethod() === 'al vapor' ? 'cocinalo al vapor' : 'hervilo en agua'} hasta que esté tierno, ${extra}.`);
        break;
      case 'fruta':
        steps.push(`Lavá ${f}, pelala si hace falta y servila.`);
        break;
      case 'lacteo':
        steps.push(`Serví ${amountText(i)}${f}.`);
        break;
      case 'infusion':
        steps.push(`Prepará ${f} solo con agua caliente, sin agregar nada que no esté en tu plan.`);
        break;
      case 'pan':
        steps.push(`Serví ${amountText(i)}${f}.`);
        break;
      case 'aceite':
        steps.push(`Al servir, agregá ${i.grams ? `${i.grams} g (≈ ${Math.round((i.grams / 5) * 2) / 2} cucharadita/s chica/s) de ` : ''}${f} en crudo, nunca para cocinar.`);
        break;
      default:
        steps.push(`Prepará ${f} tal como te lo indicó tu profesional.`);
    }
  }
  if (own) {
    // Condimentos del plato (elegidos de la guía): un paso propio, antes del aceite en crudo.
    const line = seasonings.length
      ? `Condimentá solo con ${joinY(seasonings)} (de tu guía)${plan.noAddedSalt ? ', sin sal' : ''}.`
      : plan.noAddedSalt
        ? 'No agregues sal ni ningún otro condimento.'
        : '';
    const oil = steps.findIndex((x) => x.startsWith('Al servir, agregá'));
    if (line) steps.splice(oil >= 0 ? oil : steps.length, 0, line);
  }
  steps.push('Serví todo junto y no agregues nada que no figure en tu plan.');
  return steps;
}

/** Pasos de un plato del día (los concretos del alimento elegido), o los que escribió el profesional para esa comida. */
export function dishCookingSteps(plan: CookRules & Pick<NutritionistPlan, 'meals'>, dish: PlanDish): string[] {
  const meal = plan.meals.find((m) => m.id === dish.mealId);
  // Un plato armado a mano tiene sus propios ingredientes: los pasos se arman con ellos (nunca los de otra receta).
  if (!dish.custom && meal?.cookingStepsSource === 'profesional' && meal.cookingSteps?.length) return withProcessing(plan, dish.items, meal.cookingSteps);
  const method = dish.method ?? COOKING_METHODS.find((m) => dish.name.includes(m)) ?? allowedMethods(plan)[0];
  return buildCookingSteps(dish.items, method, plan, dish.seasonings);
}

/**
 * Pasos escritos por el profesional + el protocolo de procesamiento que esos pasos no mencionen (nunca se omite: si la
 * indicación pide tirar el agua de la papa y la receta de esa comida no lo dice, se antepone).
 */
function withProcessing(plan: CookRules, items: StepItem[], steps: string[]): string[] {
  const pre: string[] = [];
  for (const i of items) {
    if (!i.food.trim() || isPlaceholder(i.food)) continue;
    const rule = processingFor(plan, i.food, i.group);
    if (rule && !stepsCoverProcessing(steps, rule)) pre.push(...processingSteps(rule, low(i.food), plan.noAddedSalt));
  }
  return pre.length ? [...pre, ...steps] : steps;
}

/** Pasos de una comida del plan (para guardar y compartir): con los alimentos tal como figuran en la indicación. */
export function mealCookingSteps(plan: CookRules & Pick<NutritionistPlan, 'allowed'>, meal: PlanMeal): string[] {
  const prohibited = parseProhibited(plan.prohibited);
  const items: StepItem[] = [];
  for (const c of meal.components) {
    const opts = dishOptions(plan, c, prohibited);
    if (!opts.length) continue;
    const food = opts.length > 1 ? opts.map((o, k) => (k ? lowerFirst(o.name) : o.name)).join(' o ') : opts[0].name;
    items.push({ group: c.group, food, grams: c.grams, ml: c.ml });
  }
  return buildCookingSteps(items, dishMethods(plan, items)[0], plan);
}

/** Completa (o rearma) la preparación de cada comida. Respeta la del profesional; la de KCALA se recalcula. */
export function withCookingSteps<T extends CookRules & Pick<NutritionistPlan, 'allowed' | 'meals'>>(plan: T): T {
  return {
    ...plan,
    meals: plan.meals.map((m) =>
      m.cookingStepsSource === 'profesional' && m.cookingSteps?.some((x) => x.trim())
        ? { ...m, cookingSteps: m.cookingSteps.map((x) => x.trim()).filter(Boolean) }
        : { ...m, cookingSteps: mealCookingSteps(plan, m), cookingStepsSource: 'kcala' as const },
    ),
  };
}

/** Menú completo de un día, rotando respecto de los últimos 3 días y sin repetir la proteína/guarnición del mismo día. */
export function generateDay(plan: NutritionistPlan, date: string, recentDays: PlanDish[][]): PlanDish[] {
  const recentFoods = new Set(recentDays.slice(-3).flatMap((d) => d.flatMap((dish) => dish.items.map((i) => i.food))));
  const todayFoods = new Set<string>();
  return effectiveMeals(plan).map((meal) => {
    // Semilla por la posición en el plan (la colación agregada usa otra), así el menú de siempre no cambia.
    const idx = plan.meals.indexOf(meal);
    const dish = generateDish(plan, meal, seedFor(date, idx >= 0 ? idx + 1 : 50), { recentFoods, todayFoods });
    dish.items.forEach((i) => todayFoods.add(i.food));
    // Sólo la colación que suma KCALA es opcional; una colación indicada por el médico cuenta como cualquier comida.
    return meal.id === SNACK_MEAL_ID && !plan.meals.includes(meal) ? { ...dish, optional: true } : dish;
  });
}

/**
 * Pone al día un menú ya guardado sin tocar lo que hay: suma las comidas nuevas (la colación) en su lugar y saca la
 * colación sólo si la persona la quitó y no la había comido. null = no hay nada que cambiar.
 */
export function mergeDay(plan: NutritionistPlan, date: string, dishes: PlanDish[], recentDays: PlanDish[][]): PlanDish[] | null {
  const meals = effectiveMeals(plan);
  const ids = new Set(meals.map((m) => m.id));
  const kept = dishes.filter((d) => ids.has(d.mealId) || !d.optional || d.eatenAt);
  const missing = meals.filter((m) => !kept.some((d) => d.mealId === m.id));
  if (!missing.length && kept.length === dishes.length) return null;
  const fresh = generateDay(plan, date, recentDays);
  const order = (id: string) => {
    const i = meals.findIndex((m) => m.id === id);
    return i >= 0 ? i : meals.length;
  };
  return [...kept, ...fresh.filter((d) => missing.some((m) => m.id === d.mealId))].sort((a, b) => order(a.mealId) - order(b.mealId));
}

/** "Cambiar plato 🔄": otro plato para la misma comida, distinto del actual. */
export function swapDish(plan: NutritionistPlan, meal: PlanMeal, current: PlanDish, dayDishes: PlanDish[], recentDays: PlanDish[][]): PlanDish {
  const recentFoods = new Set(recentDays.slice(-3).flatMap((d) => d.flatMap((dish) => dish.items.map((i) => i.food))));
  const todayFoods = new Set(dayDishes.filter((d) => d.mealId !== current.mealId).flatMap((d) => d.items.map((i) => i.food)));
  const avoid = new Set(current.items.filter((i) => i.group !== 'aceite').map((i) => i.food));
  return generateDish(plan, meal, (current.seed * 31 + 7) >>> 0, { recentFoods, todayFoods, avoid });
}

// ---------------------------------------------------------------------------
// Colación y recetario clínico (v11.5)
// ---------------------------------------------------------------------------

export const SNACK_MEAL_ID = 'colacion';
export const SNACK_LABEL = 'Colación (media mañana)';
const SNACK_GROUPS: PlanGroup[] = ['fruta', 'pan', 'infusion'];
const isSnackLabel = (label: string) => /colacion|media manana/.test(normalizeText(label));
export const isSnackMeal = (m: Pick<PlanMeal, 'id' | 'label'>) => m.id === SNACK_MEAL_ID || isSnackLabel(m.label);

/** Colación de media mañana armada sólo con lo autorizado (fruta, pan/galletitas, infusión). null si no hay nada. */
export function snackMeal(plan: Pick<NutritionistPlan, 'prohibited' | 'allowed'> & Partial<Pick<NutritionistPlan, 'foodGuide' | 'includeModeration'>>): PlanMeal | null {
  const terms = parseProhibited(plan.prohibited);
  const components = templateComponents(SNACK_GROUPS, terms, plan.allowed ?? [])
    .filter((c) => c.group !== 'otro')
    .map((c) => (c.options ? { ...c, options: c.options.filter((o) => !isModerationOnly(plan, o, c.group)) } : c))
    .filter((c) => (c.options ? c.options.length > 0 : !isModerationOnly(plan, c.label, c.group)))
    .map((c) => (c.options?.length === 1 ? { group: c.group, label: c.options[0] } : c));
  return components.length ? { id: SNACK_MEAL_ID, label: SNACK_LABEL, time: '10:30', components } : null;
}

/**
 * Comidas del día: las del plan + la colación de media mañana entre Desayuno y Almuerzo (opcional: no se suma si el
 * plan ya tiene una colación, si la persona la sacó o si no hay ningún alimento autorizado para armarla).
 */
export function effectiveMeals(plan: NutritionistPlan): PlanMeal[] {
  if (plan.snack === false || plan.meals.some((m) => isSnackMeal(m))) return plan.meals;
  const snack = snackMeal(plan);
  if (!snack) return plan.meals;
  const breakfast = plan.meals.findIndex((m) => /desayuno/.test(normalizeText(m.label)));
  const later = plan.meals.findIndex((m) => !!m.time && m.time > '10:30');
  const at = breakfast >= 0 ? breakfast + 1 : later >= 0 ? later : plan.meals.length;
  return [...plan.meals.slice(0, at), snack, ...plan.meals.slice(at)];
}

export type DishFilter = 'pollo' | 'carne' | 'pescado' | 'pastas' | 'sin-carne';
export const DISH_FILTERS: { id: DishFilter; label: string }[] = [
  { id: 'pollo', label: 'Pollo' },
  { id: 'carne', label: 'Carne' },
  { id: 'pescado', label: 'Pescado' },
  { id: 'pastas', label: 'Pastas/Arroz' },
  { id: 'sin-carne', label: 'Sin carne' },
];

/** Etiquetas para filtrar el recetario: qué proteína y qué guarnición tiene el plato. */
export function dishTags(dish: Pick<PlanDish, 'items'>): DishFilter[] {
  const foods = dish.items.map((i) => normalizeText(i.food)).join(' | ');
  const tags: DishFilter[] = [];
  if (/pollo|pavo|pavita|\bave\b|gallina/.test(foods)) tags.push('pollo');
  if (/carne|vacun|cerdo|lomo|bife|nalga|peceto|cuadril|cordero|ternera|bola de lomo/.test(foods)) tags.push('carne');
  if (FISH.test(foods)) tags.push('pescado');
  if (/fideo|pasta|arroz|polenta|semola|noqui|tallarin|cuscus|quinoa/.test(foods)) tags.push('pastas');
  if (!tags.some((t) => t === 'pollo' || t === 'carne' || t === 'pescado')) tags.push('sin-carne');
  return tags;
}

export const dishTip = (plan: PlanRules) => [plan.noAddedSalt ? 'Sin sal agregada.' : '', 'No agregues nada que no figure en tu plan.', 'Pesá las porciones como indica tu plan.'].filter(Boolean).join(' ');
export const METHOD_ORDER: CookingMethod[] = ['a la plancha', 'al horno', 'al vapor', 'hervido'];
const PROTEIN_GROUPS = new Set<PlanGroup>(['proteina', 'huevo', 'legumbre']);

/** Nombre claro del plato: "Pollo sin piel a la plancha con limón y orégano + arroz blanco, zapallito y zanahoria". */
export function catalogName(items: PlanDishItem[], method: CookingMethod | undefined, seasonings: string[]): string {
  const prot = items.find((i) => PROTEIN_GROUPS.has(i.group));
  const sides = items.filter((i) => i !== prot && i.group !== 'aceite').map((i) => lowerFirst(i.food));
  const seas = seasonings.length ? ` con ${joinY(seasonings.map(lowerFirst))}` : '';
  if (prot) {
    const how = prot.group === 'huevo' ? ' duro' : prot.group === 'proteina' && method ? ` ${method}` : '';
    return `${capitalize(prot.food)}${how}${seas}${sides.length ? ` + ${joinY(sides)}` : ''}`;
  }
  const all = items.filter((i) => i.group !== 'aceite').map((i, k) => (k ? lowerFirst(i.food) : capitalize(i.food)));
  return `${all.join(' + ')}${seas}`;
}

/**
 * Recetario de una comida, determinístico y 100 % con lo autorizado: Almuerzo/Cena rota cada proteína de "Mejor
 * elección" (y huevo/legumbre si están autorizados) con cada cereal/pasta, 2 verduras, el aceite y 2–3 condimentos de
 * la guía (hasta 12 platos); Desayuno/Merienda/Colación combina sus componentes (hasta 8). Nada "Con moderación" salvo
 * que la persona lo active; nada de "Limitar o evitar" ni prohibido.
 */
export function mealCatalog(plan: NutritionistPlan, meal: PlanMeal): PlanDish[] {
  const prohibited = parseProhibited(plan.prohibited);
  const comps = meal.components
    .map((c) => ({ c, opts: dishOptions(plan, c, prohibited).map((o) => o.name) }))
    .filter((x) => x.opts.length);
  if (!comps.length) return [];
  const seasonings = guideSeasonings(plan).filter((x) => !isProhibited(x, inferTags(x), prohibited)).map(capitalize);
  const protIdx = comps.findIndex((x) => x.c.group === 'proteina' || x.c.group === 'legumbre');
  const isMain = protIdx >= 0;
  const target = isMain ? 12 : 8;
  const tip = dishTip(plan);
  const out: PlanDish[] = [];
  const seen = new Set<string>();
  const push = (items: PlanDishItem[], seed: number, rot: number) => {
    if (!items.length) return;
    const methods = dishMethods(plan, items);
    const ordered = METHOD_ORDER.filter((m) => methods.includes(m));
    const method = isMain ? ordered[rot % ordered.length] : undefined;
    let seas: string[] = [];
    if (isMain && seasonings.length) {
      const count = Math.min(seasonings.length, seasonings.length >= 3 ? 2 + (rot % 2) : seasonings.length);
      for (let t = 0; seas.length < count && t < seasonings.length * 2; t++) {
        const s = seasonings[(seed * 2 + rot + t * 3) % seasonings.length];
        if (!seas.includes(s)) seas.push(s);
      }
    }
    const name = catalogName(items, method, seas);
    const key = normalizeText(name);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ mealId: meal.id, mealLabel: meal.label, time: meal.time, name, items, tip, seed: seed + 1, ...(method ? { method } : {}), ...(seas.length ? { seasonings: seas } : {}) });
  };

  if (isMain) {
    const pc = comps[protIdx].c;
    const pool: { food: string; group: PlanGroup }[] = comps[protIdx].opts.map((food) => ({ food, group: pc.group }));
    // Huevo y legumbres de "Mejor elección" también son proteína de un plato principal ("Sin carne").
    for (const g of ['huevo', 'legumbre'] as PlanGroup[]) {
      if (pool.some((p) => p.group === g)) continue;
      for (const f of allowedPool(plan.allowed, g, prohibited).filter((f) => !isModerationOnly(plan, f, g))) pool.push({ food: capitalize(f), group: g });
    }
    for (let i = 0; out.length < target && i < target * 8; i++) {
      const p = pool[i % pool.length];
      const round = Math.floor(i / pool.length);
      const items: PlanDishItem[] = [];
      comps.forEach(({ c, opts }, k) => {
        if (k === protIdx) {
          items.push({ group: p.group, label: c.label, food: p.food, ...(p.group === c.group && c.grams ? { grams: c.grams } : {}) });
          return;
        }
        if (c.group === 'verdura' && opts.length >= 2) {
          const j = (i + round) % opts.length;
          const half = c.grams ? { grams: Math.round(c.grams / 2) } : {};
          items.push({ group: c.group, label: c.label, food: opts[j], ...half }, { group: c.group, label: c.label, food: opts[(j + 1) % opts.length], ...half });
          return;
        }
        items.push({ group: c.group, label: c.label, food: opts[(i + round * (k + 1)) % opts.length], ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) });
      });
      push(items, i, i + round);
    }
  } else {
    // Todas las combinaciones de los componentes; si son pocas, también con menos componentes.
    const combos: number[][] = [[]];
    for (const { opts } of comps) {
      const next: number[][] = [];
      for (const prev of combos) for (let j = 0; j < opts.length; j++) next.push([...prev, j]);
      combos.splice(0, combos.length, ...next.slice(0, 64));
    }
    const ordered = combos.map((combo, n) => ({ combo, n })).sort((a, b) => (a.n % 7) - (b.n % 7) || a.n - b.n);
    ordered.forEach(({ combo }, n) =>
      push(
        comps.map(({ c, opts }, k) => ({ group: c.group, label: c.label, food: opts[combo[k]], ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) })),
        n,
        n,
      ),
    );
    if (comps.length > 1)
      for (let skip = comps.length - 1; out.length < target && skip >= 0; skip--)
        for (let j = 0; out.length < target && j < 8; j++) {
          const items = comps
            .filter((_, k) => k !== skip)
            .filter(({ c }) => c.group !== 'aceite' || comps.length > 2)
            .map(({ c, opts }) => ({ group: c.group, label: c.label, food: opts[j % opts.length], ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) }));
          if (items.some((x) => x.group !== 'aceite')) push(items, 100 + j, j);
        }
  }
  return out.slice(0, target);
}

/** Ideas para la pestaña Recetas: n platos del recetario de esa comida, corriendo con "Más ideas". */
export function ideasFor(plan: NutritionistPlan, meal: PlanMeal, n: number, salt: number): PlanDish[] {
  const all = mealCatalog(plan, meal);
  if (all.length <= n) return all;
  const start = (salt * n) % all.length;
  return Array.from({ length: n }, (_, k) => all[(start + k) % all.length]);
}

// ---------------------------------------------------------------------------
// Lectura de la indicación con Gemini
// ---------------------------------------------------------------------------

/** Lectura de la indicación: modo estrictamente extractivo (sin creatividad). */
export const PRESCRIPTION_GEMINI_OPTIONS = { temperature: 0 } as const;

export const PRESCRIPTION_PROMPT = `Sos un transcriptor ESTRICTO de indicaciones alimentarias escritas por un médico o nutricionista (Argentina).
Tu única tarea es copiar lo que está escrito. Está PROHIBIDO inventar, sugerir o agregar alimentos, ingredientes, condimentos,
acompañamientos, comidas, cantidades o pasos que no figuren en la indicación.
La indicación puede ser una tabla por comidas, una lista de alimentos permitidos y prohibidos, pautas generales en un párrafo
(dieta hiposódica, renal, para diabetes…) o letra manuscrita. Leé las imágenes o el PDF y devolvé SOLO un JSON con esta forma exacta:
{"nombrePlan": string, "diagnostico": string | null,
 "limites": {"sodioMg": number | null, "sinSalAgregada": boolean, "liquidosMaxMl": number | null, "liquidosMinMl": number | null},
 "alimentosProhibidos": string[],
 "alimentosPermitidos": string[],
 "metodosCoccion": ("hervido"|"a la plancha"|"al horno"|"al vapor")[],
 "reemplazos": [{"alimento": string, "gramos": number | null, "ml": number | null, "reemplazo": string, "gramosReemplazo": number | null, "mlReemplazo": number | null}],
 "procesamiento": [{"alimentos": string[], "pelar": boolean, "quitarSemillas": boolean, "cortesChicos": boolean, "remojo": boolean,
   "horasRemojo": number | null, "hervirDescartarAgua": boolean, "dobleHervor": boolean, "evitarCoccion": string[], "texto": string}],
 "guiaPorGrupos": [{"grupo": string, "mejorEleccion": string[], "conModeracion": [{"alimento": string, "condicion": string}],
   "evitar": [{"alimento": string, "motivo": string | null}], "nota": string | null}],
 "condimentosPermitidos": string[],
 "porcionProteina": string | null,
 "reglasGenerales": string[],
 "indicacionesPersonales": {"liquidos": string | null, "potasio": "sin restriccion" | "restringido" | null,
   "fosforo": "sin restriccion" | "restringido" | null, "proximoControl": string | null, "otras": string[]},
 "indicacionesGenerales": string[],
 "comidas": [{"nombre": string, "hora": "HH:mm" | null,
   "componentes": [{"grupo": "proteina"|"cereal"|"verdura"|"fruta"|"lacteo"|"pan"|"huevo"|"aceite"|"legumbre"|"infusion"|"otro",
     "descripcion": string, "gramos": number | null, "ml": number | null, "opciones": string[]}],
   "preparacion": string[]}],
 "plantillaArmada": boolean,
 "notas": string | null}
Reglas:
- Copiá textual. Si no hay gramos o ml escritos, usá null. Si algo no se lee, usá null o una lista vacía.
- "alimentosPermitidos" y "alimentosProhibidos": cada alimento que el texto permita o prohíba ("evitar", "no consumir", "limitar").
- "metodosCoccion": sólo si la indicación limita cómo cocinar ("solo hervido o al horno"); si no lo dice, lista vacía.
- "preparacion": sólo los pasos de preparación que estén escritos en la indicación para esa comida; si no hay, lista vacía.
- "reemplazos": sólo las equivalencias que el profesional escribió ("120 g de merluza equivale a 120 g de pechuga", "arroz o fideos en igual cantidad"). Si no hay, lista vacía.
- "procesamiento": sólo las técnicas de procesamiento que el profesional escribió para alimentos concretos o grupos (ej. dieta renal /
  baja en potasio: "pelar y quitar las semillas del tomate", "papa en cubos chicos, en remojo", "hervir en abundante agua y descartar
  el agua de cocción", "doble cocción / segundo hervor en agua limpia", "no cocinar al vapor ni al horno"). "alimentos" son los
  alimentos o grupos tal como figuran ("papa", "verduras"); "texto" es la frase textual. Si no hay, lista vacía. Nunca lo agregues por tu cuenta.
- "guiaPorGrupos": si la indicación es una TABLA por grupos de alimentos (Verduras y hortalizas, Frutas, Carnes/pescados/huevos,
  Lácteos, Legumbres/frutos secos/semillas, Cereales/pan/pastas, Grasas y aceites, Bebidas, Sal/condimentos y envasados…), una fila
  por grupo con sus columnas: "mejorEleccion" (Mejor elección / Elegí), "conModeracion" (Con moderación / Con cuidado, con la
  condición textual: "hasta 1 porción por día", "remojar y descartar el agua de cocción") y "evitar" (Limitar / Evitar, con el motivo
  si figura: "tiene potasio"). Un alimento por ítem, sin juntar. Si no hay tabla, lista vacía.
- "condimentosPermitidos": sólo los condimentos que la indicación permite por escrito (limón, vinagre, ajo, orégano…). Nunca otros.
- "porcionProteina": el tamaño de porción de carne/proteína si está escrito ("porción chica, tamaño de la palma de la mano").
- "reglasGenerales": las pautas generales de la guía (las que van arriba de la tabla), textuales.
- "indicacionesPersonales": el bloque "Tus indicaciones personales" (impreso o a mano): "liquidos" textual ("2 LITROS MINIMO"),
  casillas de potasio y fósforo (sin restricción / restringido), próximo control y otras indicaciones.
- Líquidos: si dice "mínimo", "al menos" o "como mínimo", va en "liquidosMinMl" (es una META a alcanzar, nunca un tope). Sólo si dice
  "máximo", "tope", "no más de" o "restringir", va en "liquidosMaxMl".
- "indicacionesGenerales": cada pauta suelta ("cocinar sin sal", "restringir líquidos a 1 litro").
- Si la indicación NO divide el día en comidas, podés armar Desayuno (08:00), Almuerzo (13:00), Merienda (17:00) y Cena (21:00)
  usando EXCLUSIVAMENTE alimentos de "alimentosPermitidos" (nunca otro), con gramos de la indicación o null, y poné "plantillaArmada": true.
  Si no hay alimentos permitidos, dejá "comidas" vacía.
- Incluí colaciones como comidas propias ("Colación"). "opciones" son alternativas que el texto permite para ese componente ("carne o pollo").
- Si dice "sin sal" o "hiposódica", sinSalAgregada = true. Litros a ml.
- Nunca devuelvas un error: aunque se lea una sola regla, devolvé el JSON con lo que se pudo leer.`;

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** Lista de textos: acepta un array o un texto separado por comas, punto y coma o renglones (respuestas parciales de Gemini). */
const strList = (v: unknown): string[] => {
  const raw = Array.isArray(v) ? v.map(str) : typeof v === 'string' ? v.split(/[,;\n•]+/) : [];
  const seen = new Set<string>();
  return raw
    .map((x) => x.replace(/^[-*·\s]+/, '').replace(/[.\s]+$/, '').trim())
    .filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
};
/** Lista de pautas: igual que strList pero corta por oraciones (las pautas suelen tener comas adentro). */
const sentenceList = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(str) : typeof v === 'string' ? v.split(/(?<=[.!?])\s+|\n+/) : []).map((x) => x.trim()).filter(Boolean);
const GROUPS = new Set<PlanGroup>(['proteina', 'cereal', 'verdura', 'fruta', 'lacteo', 'pan', 'huevo', 'aceite', 'legumbre', 'infusion', 'otro']);

/** "Pollo 120 g", "leche 200 cc" → cantidad escrita en la descripción (sólo si Gemini no la puso aparte). */
/** Minúsculas y sin tildes, pero conservando puntos y comas (normalizeText los borra y rompe "1,5 litros"). */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function amountFromText(label: string): { grams?: number; ml?: number } {
  const t = plain(label);
  const ml = /(\d+(?:[.,]\d+)?)\s*(ml|cc|mililitros?)\b/.exec(t);
  if (ml) return { ml: num(ml[1]) };
  const g = /(\d+(?:[.,]\d+)?)\s*(g|gr|grs|gramos?)\b/.exec(t);
  return g ? { grams: num(g[1]) } : {};
}

/** Acepta el JSON ya parseado, un texto con JSON adentro (```json … ```) o null. */
function asRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    const m = /\{[\s\S]*\}/.exec(raw);
    if (m) {
      try {
        return obj(JSON.parse(m[0]));
      } catch {
        /* no era JSON: se trata como texto libre */
      }
    }
    return raw.trim() ? { indicacionesGenerales: raw } : {};
  }
  return obj(raw);
}

/** Reemplazos de Gemini → AuthorizedSubstitution (se descarta lo incompleto). */
function substitutionsFrom(v: unknown): AuthorizedSubstitution[] {
  const out: AuthorizedSubstitution[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const r = obj(x);
    const from = str(r.alimento) || str(r.from);
    const to = str(r.reemplazo) || str(r.to);
    if (!from || !to || normalizeText(from) === normalizeText(to)) continue;
    const fg = num(r.gramos), fm = num(r.ml), tg = num(r.gramosReemplazo), tm = num(r.mlReemplazo);
    out.push({ from, to, ...(fg ? { fromGrams: fg } : {}), ...(fm ? { fromMl: fm } : {}), ...(tg ? { toGrams: tg } : {}), ...(tm ? { toMl: tm } : {}) });
  }
  return out;
}

/** Reemplazos escritos en un párrafo: "120 g de merluza equivale a 120 g de pechuga", "arroz ↔ fideos". */
export function substitutionsFromText(text: string): AuthorizedSubstitution[] {
  const amount = '(?:(\\d+)\\s*(g|gr|grs|gramos|ml|cc)\\s*(?:de\\s+)?)?';
  const food = "([a-záéíóúüñ][a-záéíóúüñ ]{1,40}?)";
  const link = '\\s*(?:↔|<->|<=>|=|equivalen? a|puede(?:n)? (?:reemplazarse|cambiarse|sustituirse|intercambiarse) por|se puede(?:n)? (?:reemplazar|cambiar|sustituir) por|reemplazable por|en lugar de)\\s*';
  const re = new RegExp(`${amount}${food}${link}${amount}${food}(?=[.,;\\n]|$)`, 'g');
  const out: AuthorizedSubstitution[] = [];
  for (const sentence of text.toLowerCase().split(/[.;\n]+/)) {
    re.lastIndex = 0;
    for (let m = re.exec(sentence.trim()); m; m = re.exec(sentence.trim())) {
      const [, fq, fu, from, tq, tu, to] = m;
      const clean = (t: string) => t.replace(/^(el|la|los|las|un|una)\s+/, '').trim();
      // Del lado izquierdo quedan sólo las últimas palabras ("se indica que la merluza" → "merluza").
      const f = clean(clean(from).split(/\s+/).slice(-3).join(' ').replace(/^(que|la|el|los|las|de)\s+/, '')), t = clean(to);
      if (!f || !t || f === t) continue;
      const isMl = (u?: string) => !!u && /ml|cc/.test(u);
      out.push({
        from: f, to: t,
        ...(fq ? (isMl(fu) ? { fromMl: Number(fq) } : { fromGrams: Number(fq) }) : {}),
        ...(tq ? (isMl(tu) ? { toMl: Number(tq) } : { toGrams: Number(tq) }) : {}),
      });
    }
  }
  return out;
}

/** Métodos de cocción nombrados en un texto ("hervido o al horno" → ['hervido', 'al horno']). */
function parseMethods(text: string): CookingMethod[] {
  const t = plain(text);
  const found: CookingMethod[] = [];
  if (/herv/.test(t)) found.push('hervido');
  if (/plancha|grill/.test(t)) found.push('a la plancha');
  if (/horno/.test(t)) found.push('al horno');
  if (/vapor/.test(t)) found.push('al vapor');
  return found;
}

/** Convierte la respuesta de Gemini (o cualquier JSON parecido) en un plan editable. */
export function planFromAi(raw: unknown, now = Date.now()): NutritionistPlan {
  const r = asRecord(raw);
  const lim = obj(r.limites);
  const meals = (Array.isArray(r.comidas) ? r.comidas : []).map((m, i): PlanMeal => {
    const mm = obj(m);
    const comps = (Array.isArray(mm.componentes) ? mm.componentes : [])
      .map((c): PlanComponent | null => {
        const cc = typeof c === 'string' ? { descripcion: c } : obj(c);
        const label = str(cc.descripcion) || str(cc.nombre) || str(cc.alimento);
        if (!label) return null;
        const g = str(cc.grupo) as PlanGroup;
        const options = strList(cc.opciones);
        const grams = num(cc.gramos);
        const ml = num(cc.ml);
        const fromText = grams || ml ? {} : amountFromText(label);
        return {
          group: GROUPS.has(g) && g !== 'otro' ? g : classifyGroup(label),
          label,
          ...(grams ? { grams } : {}),
          ...(ml ? { ml } : {}),
          ...fromText,
          ...(options.length > 1 ? { options } : {}),
        };
      })
      .filter((c): c is PlanComponent => !!c);
    const hora = str(mm.hora);
    const prep = sentenceList(mm.preparacion).map((x) => x.replace(/^(paso\s*)?\d+\s*[.):-]\s*/i, '')).filter(Boolean);
    return {
      id: `m${i + 1}`,
      label: str(mm.nombre) || `Comida ${i + 1}`,
      ...(/^\d{2}:\d{2}$/.test(hora) ? { time: hora } : {}),
      components: comps,
      ...(prep.length ? { cookingSteps: prep, cookingStepsSource: 'profesional' as const } : {}),
    };
  });
  const sodium = num(lim.sodioMg);
  const liquids = num(lim.liquidosMaxMl);
  const minLiquids = num(lim.liquidosMinMl);
  const foodGuide = foodGuideFrom(r.guiaPorGrupos);
  const seasonings = strList(r.condimentosPermitidos);
  const proteinPortion = str(r.porcionProteina);
  const generalRules = sentenceList(r.reglasGenerales);
  const personal = personalFrom(r.indicacionesPersonales);
  const allowed = strList(r.alimentosPermitidos);
  const subs = substitutionsFrom(r.reemplazos);
  const processing = processingRulesFrom(r.procesamiento);
  const methods = parseMethods(Array.isArray(r.metodosCoccion) ? r.metodosCoccion.map(str).join(', ') : str(r.metodosCoccion));
  const guidelines = sentenceList(r.indicacionesGenerales);
  const notes = [str(r.notas), ...guidelines].filter(Boolean).join('\n');
  return {
    name: str(r.nombrePlan) || 'Plan de mi profesional',
    ...(str(r.diagnostico) ? { diagnosis: str(r.diagnostico) } : {}),
    ...(sodium ? { sodiumMg: sodium } : {}),
    noAddedSalt: lim.sinSalAgregada === true || lim.sinSalAgregada === 'true',
    ...(liquids ? { maxLiquidsMl: liquids } : {}),
    ...(minLiquids ? { minLiquidsMl: minLiquids } : {}),
    ...(minLiquids && !liquids ? { fluidTargetType: 'min' as const } : liquids ? { fluidTargetType: 'max' as const } : {}),
    prohibited: strList(r.alimentosProhibidos),
    ...(foodGuide.length ? { foodGuide } : {}),
    ...(seasonings.length ? { allowedSeasonings: seasonings } : {}),
    ...(proteinPortion ? { proteinPortion } : {}),
    ...(generalRules.length ? { generalRules } : {}),
    ...(personal ? { personal } : {}),
    ...(allowed.length ? { allowed } : {}),
    ...(methods.length ? { cookingMethods: methods } : {}),
    ...(subs.length ? { authorizedSubstitutions: subs } : {}),
    ...(processing.length ? { processingRules: processing } : {}),
    meals: meals.filter((m) => m.components.length > 0),
    ...(notes ? { notes } : {}),
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Validador flexible + plantilla de 4 comidas (fallback determinista)
// ---------------------------------------------------------------------------

/** Reglas que se leen de un párrafo de pautas aunque Gemini no las haya puesto en "limites" o en las listas. */
export function rulesFromText(text: string): Pick<NutritionistPlan, 'prohibited'> & { noAddedSalt: boolean; sodiumMg?: number; maxLiquidsMl?: number; minLiquidsMl?: number; cookingMethods: CookingMethod[] } {
  const t = plain(text);
  const noAddedSalt = /hiposodic|sin sal|bajo en sodio|baja en sodio|restringir (la )?sal|no agregar sal|sal ?0/.test(t);
  const sodium = /(\d[\d.]*)\s*(mg)\s*(de )?sodio|sodio[^.\d]{0,20}(\d[\d.]*)\s*mg/.exec(t);
  const sodiumMg = sodium ? num((sodium[1] ?? sodium[4]).replace(/\./g, '')) : undefined;
  let maxLiquidsMl: number | undefined;
  const liq = /(liquido|agua|hidric)(?:[^.\n\d]|\.(?=\d)){0,40}?(\d+(?:[.,]\d+)?)\s*(litros?|lts?|l|ml|cc)\b/.exec(t);
  if (liq) {
    const n = Number(liq[2].replace(',', '.'));
    maxLiquidsMl = /^l/.test(liq[3]) ? Math.round(n * 1000) : Math.round(n);
    if (!(maxLiquidsMl > 0)) maxLiquidsMl = undefined;
  }
  // "2 LITROS MINIMO" es una meta a alcanzar, no un tope.
  let minLiquidsMl: number | undefined;
  if (liq && maxLiquidsMl && fluidDirection(t.slice(Math.max(0, liq.index - 30), liq.index + liq[0].length + 30)) === 'min') {
    minLiquidsMl = maxLiquidsMl;
    maxLiquidsMl = undefined;
  }
  // "Evitar: embutidos, fiambres y quesos duros." → cada alimento hasta el punto.
  const prohibited: string[] = [];
  // Se lee del texto con tildes (sólo en minúsculas) para que "jamón" no quede "jamon".
  const lower = text.toLowerCase();
  const re = /(?:evitar|no consumir|prohibid[oa]s?|suprimir|no comer|eliminar)\s*:?\s*([^.\n]+)/g;
  for (let m = re.exec(lower); m; m = re.exec(lower)) {
    for (const item of m[1].split(/,|;|\sy\s|\so\s/)) {
      const clean = item.replace(/^(el|la|los|las|de|del|consumo de|todo tipo de)\s+/g, '').trim();
      if (clean && clean.split(/\s+/).length <= 4 && !prohibited.includes(clean)) prohibited.push(clean);
    }
  }
  // Métodos de cocción permitidos: los que se nombran en oraciones de cocción que no son una prohibición ("evitar horno").
  const cookingMethods: CookingMethod[] = [];
  for (const sentence of t.split(/[.\n;]+/)) {
    if (!/herv|plancha|horno|vapor|grill/.test(sentence) || /evitar|no (usar|cocinar)|prohibid/.test(sentence) || isProcessingSentence(sentence)) continue;
    for (const m of parseMethods(sentence)) if (!cookingMethods.includes(m)) cookingMethods.push(m);
  }
  return { noAddedSalt, prohibited, cookingMethods, ...(sodiumMg ? { sodiumMg } : {}), ...(maxLiquidsMl ? { maxLiquidsMl } : {}), ...(minLiquidsMl ? { minLiquidsMl } : {}) };
}

/** ¿La lectura trajo al menos una regla útil (comida, permitido, prohibido, tope o pauta)? */
export function hasClinicalContent(p: NutritionistPlan): boolean {
  return p.meals.length > 0 || p.prohibited.length > 0 || (p.allowed?.length ?? 0) > 0 || p.noAddedSalt || !!p.sodiumMg || !!p.maxLiquidsMl || !!p.notes?.trim();
}

/** Grupos de cada momento del día para la plantilla (sólo se llenan con alimentos permitidos de la indicación). */
const BREAKFAST_GROUPS: PlanGroup[] = ['lacteo', 'infusion', 'pan', 'huevo', 'fruta'];
const MAIN_GROUPS: PlanGroup[] = ['proteina', 'legumbre', 'cereal', 'verdura', 'aceite'];
const TEMPLATE: { id: string; label: string; time: string; groups: PlanGroup[] }[] = [
  { id: 'm1', label: 'Desayuno', time: '08:00', groups: BREAKFAST_GROUPS },
  { id: 'm2', label: 'Almuerzo', time: '13:00', groups: MAIN_GROUPS },
  { id: 'm3', label: 'Merienda', time: '17:00', groups: BREAKFAST_GROUPS },
  { id: 'm4', label: 'Cena', time: '21:00', groups: MAIN_GROUPS },
];

/**
 * Componentes de una comida armados EXCLUSIVAMENTE con los alimentos permitidos de la indicación (sin gramos inventados).
 * Un grupo sin alimentos permitidos no se agrega; si no queda nada, la comida queda "a completar" (nunca se rellena).
 */
function templateComponents(groups: PlanGroup[], prohibitedTerms: string[][][], allowed: string[]): PlanComponent[] {
  const out: PlanComponent[] = [];
  for (const g of groups) {
    // Proteína o legumbre: una sola fuente principal por comida.
    if (g === 'legumbre' && out.some((c) => c.group === 'proteina')) continue;
    const pool = allowedPool(allowed, g, prohibitedTerms).map(capitalize);
    if (!pool.length) continue;
    out.push(pool.length > 1 ? { group: g, label: GROUP_LABELS[g], options: pool } : { group: g, label: pool[0] });
  }
  return out.length ? out : [{ group: 'otro', label: PLACEHOLDER_LABEL }];
}

/** Plantilla editable de Desayuno, Almuerzo, Merienda y Cena con sólo lo permitido (sin inventar alimentos ni gramos). */
export function buildMealTemplate(plan: Pick<NutritionistPlan, 'prohibited' | 'allowed'>): PlanMeal[] {
  const terms = parseProhibited(plan.prohibited);
  return TEMPLATE.map((t) => ({ id: t.id, label: t.label, time: t.time, components: templateComponents(t.groups, terms, plan.allowed ?? []) }));
}

const groupsFor = (label: string): PlanGroup[] => {
  const t = normalizeText(label);
  if (/desayuno|merienda/.test(t)) return BREAKFAST_GROUPS;
  if (/colacion/.test(t)) return ['fruta', 'lacteo'];
  return MAIN_GROUPS;
};

/** Lo que Gemini "armó" (plantillaArmada) se filtra contra la lista blanca: queda sólo lo permitido y no prohibido. */
function onlyAllowed(meals: PlanMeal[], allowed: string[], terms: string[][][]): PlanMeal[] {
  return meals.map((m) => ({
    ...m,
    components: m.components
      .map((c): PlanComponent | null => {
        const opts = (c.options ?? []).filter((o) => inList(o, allowed) && !isProhibited(o, inferTags(o), terms));
        if (opts.length > 1) return { ...c, options: opts };
        if (opts.length === 1) return { ...c, label: capitalize(opts[0]), options: undefined };
        return inList(c.label, allowed) && !isProhibited(c.label, inferTags(c.label), terms) ? { ...c, options: undefined } : null;
      })
      .filter((c): c is PlanComponent => !!c),
  }));
}

export interface PrescriptionResult {
  plan: NutritionistPlan;
  /** Se armó (toda o en parte) la plantilla de comidas porque la indicación no las detallaba. */
  usedTemplate: boolean;
  /** Mensaje para la pantalla de revisión (nunca un error: siempre se puede editar y guardar). */
  notice?: string;
}

/**
 * Validador del parser clínico (estricto y sin callejones sin salida):
 * - NUNCA rechaza una lectura: completa reglas leídas del texto y siempre devuelve un plan editable;
 * - NUNCA inventa: lo que Gemini armó por su cuenta se filtra contra los permitidos, y la plantilla de 4 comidas sólo usa
 *   alimentos permitidos; lo que no se puede armar queda "a completar" por la persona.
 */
export function parsePrescription(raw: unknown, now = Date.now()): PrescriptionResult {
  const r = asRecord(raw);
  const base = planFromAi(r, now);
  const text = [base.notes ?? '', base.diagnosis ?? '', base.name].join('. ');
  const fromText = rulesFromText(text);
  const prohibited = [...base.prohibited];
  // La columna "Limitar o evitar" de la guía también es lista negra.
  for (const p of [...fromText.prohibited, ...guideAvoid(base)]) if (!prohibited.some((x) => normalizeText(x) === normalizeText(p))) prohibited.push(p);
  // Lista blanca = "Mejor elección" (sin los condimentos, que van aparte). Lo "Con moderación" NO entra en los platos.
  const allowedAll: string[] = [];
  for (const a of [...(base.allowed ?? []).flatMap(splitFoods), ...guideBest(base)]) {
    const hit = base.foodGuide ? guideLookup(base, a) : null;
    if (hit && hit.level !== 'allowed') continue;
    if (!allowedAll.some((x) => normalizeText(x) === normalizeText(a))) allowedAll.push(a);
  }
  const seasonings = guideSeasonings(base);
  const fluids = fluidsFor(base, fromText);
  const cookingMethods = base.cookingMethods?.length ? base.cookingMethods : fromText.cookingMethods;
  const subs = base.authorizedSubstitutions?.length ? base.authorizedSubstitutions : substitutionsFromText(text);
  const vocabulary = [...(base.allowed ?? []), ...base.meals.flatMap((m) => m.components.flatMap((c) => [c.label, ...(c.options ?? [])]))];
  const processing = [...(base.processingRules?.length ? base.processingRules : processingRulesFromText(text, vocabulary)), ...guideProcessingRules(base.foodGuide ?? [])];
  const plan: NutritionistPlan = {
    ...base,
    prohibited,
    ...(allowedAll.length ? { allowed: allowedAll } : {}),
    ...(seasonings.length ? { allowedSeasonings: seasonings } : {}),
    noAddedSalt: base.noAddedSalt || fromText.noAddedSalt,
    ...(cookingMethods.length ? { cookingMethods } : {}),
    ...(subs.length ? { authorizedSubstitutions: subs } : {}),
    ...(processing.length ? { processingRules: processing } : {}),
    ...(base.sodiumMg || fromText.sodiumMg ? { sodiumMg: base.sodiumMg ?? fromText.sodiumMg } : {}),
  };
  delete plan.maxLiquidsMl;
  delete plan.minLiquidsMl;
  delete plan.fluidTargetType;
  Object.assign(plan, fluids);
  const terms = parseProhibited(plan.prohibited);
  const allowed = plan.allowed ?? [];
  const geminiBuilt = r.plantillaArmada === true;
  let usedTemplate = geminiBuilt;
  if (geminiBuilt) plan.meals = onlyAllowed(plan.meals, allowed, terms).filter((m) => m.components.length);

  // Comidas que vinieron con nombre pero sin componentes legibles: se completan con los permitidos de ese momento del día.
  const rawMeals = Array.isArray(r.comidas) ? r.comidas.map(obj) : [];
  const emptyNamed = geminiBuilt
    ? []
    : rawMeals.map((m, i) => ({ id: `m${i + 1}`, label: str(m.nombre), time: str(m.hora) })).filter((m) => m.label && !plan.meals.some((x) => x.id === m.id));
  const found = hasClinicalContent(plan) || emptyNamed.length > 0;
  if (emptyNamed.length) {
    usedTemplate = true;
    const filled = emptyNamed.map(
      (m): PlanMeal => ({ id: m.id, label: m.label, ...(/^\d{2}:\d{2}$/.test(m.time) ? { time: m.time } : {}), components: templateComponents(groupsFor(m.label), terms, allowed) }),
    );
    plan.meals = [...plan.meals, ...filled].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }
  if (!plan.meals.length) {
    usedTemplate = true;
    plan.meals = buildMealTemplate(plan);
  }
  const pending = plan.meals.some((m) => m.components.some((c) => isPlaceholder(c.label)));
  const finalPlan = withCookingSteps(plan);

  const notice = !found
    ? 'No se pudo leer ninguna regla clara en la indicación. Completá cada comida a mano con lo que dice tu profesional.'
    : usedTemplate
      ? `La indicación no detallaba todas las comidas: armamos Desayuno, Almuerzo, Merienda y Cena sólo con los alimentos permitidos, sin agregar nada.${pending ? ' Las marcadas "A completar" no tenían alimentos permitidos: completalas con lo que indica tu profesional.' : ''} Completá los gramos que te indicaron.`
      : undefined;
  return { plan: finalPlan, usedTemplate, ...(notice ? { notice } : {}) };
}

/**
 * Líquidos: "2 LITROS MINIMO" es una meta mínima, nunca un tope. Manda lo que diga el texto de "Tus indicaciones
 * personales" (aunque Gemini haya puesto la cifra en el campo equivocado); si no, los campos de Gemini y el texto.
 */
function fluidsFor(base: NutritionistPlan, fromText: { maxLiquidsMl?: number; minLiquidsMl?: number }): Pick<NutritionistPlan, 'maxLiquidsMl' | 'minLiquidsMl' | 'fluidTargetType'> {
  const said = base.personal?.liquidsText ?? '';
  const dir = said ? fluidDirection(said) : undefined;
  const amount = said ? fluidAmountMl(said) : undefined;
  if (dir === 'min') {
    const ml = amount ?? base.minLiquidsMl ?? base.maxLiquidsMl;
    const max = base.maxLiquidsMl && base.maxLiquidsMl !== ml ? base.maxLiquidsMl : undefined;
    return ml ? { minLiquidsMl: ml, ...(max ? { maxLiquidsMl: max } : {}), fluidTargetType: 'min' } : {};
  }
  if (dir === 'max') {
    const ml = amount ?? base.maxLiquidsMl ?? base.minLiquidsMl;
    return ml ? { maxLiquidsMl: ml, fluidTargetType: 'max' } : {};
  }
  const max = base.maxLiquidsMl ?? (base.minLiquidsMl ? undefined : fromText.maxLiquidsMl);
  const min = base.minLiquidsMl ?? (base.maxLiquidsMl ? undefined : fromText.minLiquidsMl);
  if (!max && !min) return {};
  return { ...(max ? { maxLiquidsMl: max } : {}), ...(min ? { minLiquidsMl: min } : {}), fluidTargetType: min && !max ? 'min' : 'max' };
}

/** Plan vacío para cargar a mano: 4 comidas sin ningún alimento (nada inventado: se completa con la indicación). */
export function blankPlan(now = Date.now()): NutritionistPlan {
  const empty = (id: string, label: string, time: string): PlanMeal => ({ id, label, time, components: [{ group: 'otro', label: '' }] });
  return {
    name: 'Plan de mi profesional',
    noAddedSalt: false,
    prohibited: [],
    meals: [empty('m1', 'Desayuno', '08:00'), empty('m2', 'Almuerzo', '13:00'), empty('m3', 'Merienda', '17:00'), empty('m4', 'Cena', '21:00')],
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}
