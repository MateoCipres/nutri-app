import type { NutritionistPlan, PlanComponent, PlanDish, PlanDishItem, PlanGroup, PlanMeal } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';

/**
 * Generador local de platos para el modo Dieta Recetada.
 * Respeta al 100 % los gramos de cada componente del plan y nunca usa un alimento prohibido:
 * cada opción tiene etiquetas (carne roja, harina, cítrico, sal…) que se comparan palabra por palabra.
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

/** Variantes de una palabra (singular/plural, masculino/femenino) para comparar "carnes rojas" con "carne roja" o "panes" con "pan". */
const variants = (w: string): string[] => [...new Set([w, w.replace(/s$/, ''), w.replace(/es$/, '')].map((x) => x.replace(/a$/, 'o')))];
const rawWords = (text: string) => normalizeText(text).split(/[^a-z0-9ñ]+/).filter(Boolean);

/** Palabras de relleno que no definen un alimento. */
const FILLER = new Set(['de', 'del', 'la', 'el', 'lo', 'los', 'las', 'y', 'o', 'con', 'en', 'al', 'todo', 'tipo', 'alimento', 'comida', 'producto', 'evitar', 'no', 'sin', 'nada']);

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
  ['verdura', /verdura|vegetal|hortaliza|ensalada|zapall|zanahoria|acelga|espinaca|brocoli/],
  ['cereal', /cereal|fideo|pasta|arroz|polenta|papa|batata|quinoa|guarnicion|farinacio|harina/],
  ['proteina', /proteina|carne|pollo|pescado|merluza|cerdo|pavo|ave|vacuna/],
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

const METHODS = [
  { id: 'al horno', tip: 'Horno a 200 °C, 25–30 min, en fuente apenas pincelada con el aceite indicado.' },
  { id: 'a la plancha', tip: 'Plancha bien caliente, 4–5 min por lado, sin manteca ni rebozado.' },
  { id: 'al vapor', tip: 'Al vapor 15–20 min, tapado; conserva jugosidad sin agregar grasa.' },
  { id: 'hervido', tip: 'Hervido en agua o caldo casero sin sal, a fuego suave.' },
];

/** Opciones permitidas para un componente (las explícitas del profesional, o las del grupo). */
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
const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** ¿La indicación nombra un grupo en general (se puede rotar) o un alimento puntual (se respeta tal cual)? */
export function isGenericLabel(label: string): boolean {
  const ws = rawWords(label).filter((w) => !FILLER.has(w));
  return ws.length > 0 && ws.every((w) => variants(w).some((v) => GENERIC.has(v)));
}

/**
 * Opciones permitidas para un componente:
 * 1) las que listó el profesional ("opciones" o "arroz o fideos"), 2) si la indicación es genérica ("Fruta"), el catálogo del grupo,
 * 3) si nombra un alimento puntual ("Leche descremada"), ese alimento tal cual. Siempre sin prohibidos.
 */
export function allowedOptions(c: PlanComponent, prohibited: string[][][]): FoodOption[] {
  let explicit = (c.options ?? []).map((n) => n.trim()).filter(Boolean);
  if (!explicit.length) {
    const parts = c.label.split(/\s+o\s+|,|\//i).map((n) => n.trim()).filter(Boolean);
    if (parts.length > 1) explicit = parts;
  }
  const base: FoodOption[] = explicit.length
    ? explicit.map((n) => ({ name: capitalize(n), tags: inferTags(n) }))
    : c.group !== 'otro' && isGenericLabel(c.label)
      ? FOOD_OPTIONS[c.group]
      : [{ name: capitalize(c.label.trim()), tags: inferTags(c.label) }];
  return base.filter((f) => !isProhibited(f.name, f.tags, prohibited));
}

const short = (name: string) => name.replace(/\s*\(.*\)/, '').replace(/ sin piel| magro| al natural/g, '');
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export interface GenerateContext {
  /** Alimentos usados en los últimos 3 días (para rotar). */
  recentFoods: Set<string>;
  /** Alimentos ya usados hoy en otras comidas. */
  todayFoods?: Set<string>;
  /** Alimentos a evitar sí o sí si hay alternativa (ej. el plato que se está cambiando). */
  avoid?: Set<string>;
}

/** Arma un plato para una comida del plan. Los gramos salen tal cual del plan. */
export function generateDish(plan: Pick<NutritionistPlan, 'prohibited' | 'noAddedSalt'>, meal: PlanMeal, seed: number, ctx: GenerateContext): PlanDish {
  const rand = rng(seed);
  const prohibited = parseProhibited(plan.prohibited);
  const items: PlanDishItem[] = [];
  for (const c of meal.components) {
    const options = allowedOptions(c, prohibited);
    if (!options.length) continue; // todo el grupo está prohibido: no se inventa un reemplazo
    const score = (f: FoodOption) =>
      (ctx.avoid?.has(f.name) ? 100 : 0) + (ctx.recentFoods.has(f.name) ? 10 : 0) + (ctx.todayFoods?.has(f.name) ? 5 : 0) + rand();
    const pick = [...options].sort((a, b) => score(a) - score(b))[0];
    items.push({ group: c.group, label: c.label, food: pick.name, ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) });
  }

  const methods = METHODS.filter((m) => !isProhibited(m.id, [], prohibited));
  const method = methods[Math.floor(rand() * methods.length)] ?? METHODS[0];
  const prot = items.find((i) => i.group === 'proteina' || i.group === 'huevo' || i.group === 'legumbre');
  const side = items.filter((i) => i.group === 'cereal' || i.group === 'verdura');
  let name: string;
  if (prot && prot.group === 'proteina') {
    name = `${short(prot.food)} ${method.id}`;
    if (side.length) name += ` con ${side.map((s) => lowerFirst(short(s.food))).join(' y ')}`;
  } else {
    name = items
      .filter((i) => i.group !== 'aceite')
      .map((i, idx) => (idx === 0 ? short(i.food) : lowerFirst(short(i.food))))
      .join(' + ');
  }

  const tips: string[] = [];
  if (prot?.group === 'proteina') tips.push(method.tip);
  if (side.some((s) => s.group === 'verdura')) tips.push('Verduras hervidas o al vapor hasta que estén tiernas.');
  const oil = items.find((i) => i.group === 'aceite');
  if (oil?.grams) tips.push(`El aceite va en crudo al servir: ${oil.grams} g ≈ ${Math.round((oil.grams / 5) * 2) / 2} cucharadita(s) de té.`);
  if (plan.noAddedSalt) tips.push('Sin sal agregada: condimentá con orégano, ajo, perejil, limón o pimentón.');
  tips.push('Pesá las porciones como indica tu plan.');

  return { mealId: meal.id, mealLabel: meal.label, time: meal.time, name: name || meal.label, items, tip: tips.join(' '), seed };
}

/** Menú completo de un día, rotando respecto de los últimos 3 días y sin repetir la proteína/guarnición del mismo día. */
export function generateDay(plan: NutritionistPlan, date: string, recentDays: PlanDish[][]): PlanDish[] {
  const recentFoods = new Set(recentDays.slice(-3).flatMap((d) => d.flatMap((dish) => dish.items.map((i) => i.food))));
  const todayFoods = new Set<string>();
  return plan.meals.map((meal, idx) => {
    const dish = generateDish(plan, meal, seedFor(date, idx + 1), { recentFoods, todayFoods });
    dish.items.forEach((i) => todayFoods.add(i.food));
    return dish;
  });
}

/** "Cambiar plato 🔄": otro plato para la misma comida, distinto del actual. */
export function swapDish(plan: NutritionistPlan, meal: PlanMeal, current: PlanDish, dayDishes: PlanDish[], recentDays: PlanDish[][]): PlanDish {
  const recentFoods = new Set(recentDays.slice(-3).flatMap((d) => d.flatMap((dish) => dish.items.map((i) => i.food))));
  const todayFoods = new Set(dayDishes.filter((d) => d.mealId !== current.mealId).flatMap((d) => d.items.map((i) => i.food)));
  const avoid = new Set(current.items.filter((i) => i.group !== 'aceite').map((i) => i.food));
  return generateDish(plan, meal, (current.seed * 31 + 7) >>> 0, { recentFoods, todayFoods, avoid });
}

/** Ideas para la pestaña Recetas: n combinaciones distintas para una comida. */
export function ideasFor(plan: NutritionistPlan, meal: PlanMeal, n: number, salt: number): PlanDish[] {
  const out: PlanDish[] = [];
  const used = new Set<string>();
  for (let i = 0; out.length < n && i < n * 6; i++) {
    const avoid = new Set(out.flatMap((d) => d.items.map((x) => x.food)));
    const d = generateDish(plan, meal, seedFor(`${meal.id}-${salt}`, i), { recentFoods: new Set(), avoid });
    if (!used.has(d.name)) {
      used.add(d.name);
      out.push(d);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lectura de la indicación con Gemini
// ---------------------------------------------------------------------------

export const PRESCRIPTION_PROMPT = `Sos un asistente que transcribe indicaciones alimentarias escritas por un médico o nutricionista (Argentina).
Leé las imágenes o el PDF y devolvé SOLO un JSON con esta forma exacta:
{"nombrePlan": string, "diagnostico": string | null,
 "limites": {"sodioMg": number | null, "sinSalAgregada": boolean, "liquidosMaxMl": number | null},
 "alimentosProhibidos": string[],
 "comidas": [{"nombre": string, "hora": "HH:mm" | null,
   "componentes": [{"grupo": "proteina"|"cereal"|"verdura"|"fruta"|"lacteo"|"pan"|"huevo"|"aceite"|"legumbre"|"infusion"|"otro",
     "descripcion": string, "gramos": number | null, "ml": number | null, "opciones": string[]}]}],
 "notas": string | null}
Reglas: transcribí sólo lo que está escrito, sin inventar cantidades. Incluí colaciones como comidas propias ("Colación"). "opciones" son alternativas que el texto permite para ese componente ("carne o pollo"). Si dice "sin sal" o "hiposódica", sinSalAgregada = true. Litros a ml. Si algo no se lee, usá null.`;

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const GROUPS = new Set<PlanGroup>(['proteina', 'cereal', 'verdura', 'fruta', 'lacteo', 'pan', 'huevo', 'aceite', 'legumbre', 'infusion', 'otro']);

/** Convierte la respuesta de Gemini (o cualquier JSON parecido) en un plan editable. */
export function planFromAi(raw: unknown, now = Date.now()): NutritionistPlan {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const lim = (r.limites && typeof r.limites === 'object' ? r.limites : {}) as Record<string, unknown>;
  const meals = (Array.isArray(r.comidas) ? r.comidas : []).map((m, i): PlanMeal => {
    const mm = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
    const comps = (Array.isArray(mm.componentes) ? mm.componentes : [])
      .map((c): PlanComponent | null => {
        const cc = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        const label = str(cc.descripcion);
        if (!label) return null;
        const g = str(cc.grupo) as PlanGroup;
        const options = (Array.isArray(cc.opciones) ? cc.opciones : []).map(str).filter(Boolean);
        return {
          group: GROUPS.has(g) && g !== 'otro' ? g : classifyGroup(label),
          label,
          ...(num(cc.gramos) ? { grams: num(cc.gramos) } : {}),
          ...(num(cc.ml) ? { ml: num(cc.ml) } : {}),
          ...(options.length > 1 ? { options } : {}),
        };
      })
      .filter((c): c is PlanComponent => !!c);
    const hora = str(mm.hora);
    return { id: `m${i + 1}`, label: str(mm.nombre) || `Comida ${i + 1}`, ...(/^\d{2}:\d{2}$/.test(hora) ? { time: hora } : {}), components: comps };
  });
  const sodium = num(lim.sodioMg);
  const liquids = num(lim.liquidosMaxMl);
  return {
    name: str(r.nombrePlan) || 'Plan de mi profesional',
    ...(str(r.diagnostico) ? { diagnosis: str(r.diagnostico) } : {}),
    ...(sodium ? { sodiumMg: sodium } : {}),
    noAddedSalt: lim.sinSalAgregada === true,
    ...(liquids ? { maxLiquidsMl: liquids } : {}),
    prohibited: (Array.isArray(r.alimentosProhibidos) ? r.alimentosProhibidos : []).map(str).filter(Boolean),
    meals: meals.filter((m) => m.components.length > 0),
    ...(str(r.notas) ? { notes: str(r.notas) } : {}),
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}

/** Plan vacío para cargar a mano. */
export function blankPlan(now = Date.now()): NutritionistPlan {
  return {
    name: 'Plan de mi profesional',
    noAddedSalt: false,
    prohibited: [],
    meals: [
      { id: 'm1', label: 'Desayuno', time: '08:00', components: [{ group: 'lacteo', label: 'Leche descremada', ml: 200 }] },
      { id: 'm2', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Carne magra', grams: 120 }, { group: 'verdura', label: 'Verduras', grams: 200 }] },
      { id: 'm3', label: 'Cena', time: '21:00', components: [{ group: 'proteina', label: 'Pollo o pescado', grams: 120 }, { group: 'cereal', label: 'Arroz o fideos cocidos', grams: 150 }] },
    ],
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}
