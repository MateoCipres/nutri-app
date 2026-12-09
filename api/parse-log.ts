/**
 * KCALA · Comprensión de dictado con IA (Vercel Serverless Function) — Nivel 1 del registro por voz/texto.
 *
 * - El LLM SÓLO estructura la frase (qué, cuánto, cuándo). Las calorías y macros NO salen del modelo: el cliente
 *   "aterriza" cada ítem contra su base local de +1.500 alimentos, los combos guardados y las reglas médicas.
 * - Comprensión semántica (no reglas palabra por palabra): relato en 1ra/3ra persona, correcciones, artefactos del
 *   dictado ("barra" = "/"), platos compuestos con sus componentes, remedios aunque no se nombren, ánimo y síntomas.
 * - Acepta texto y/o audio (audioBase64 + audioMimeType, grabado con MediaRecorder): un solo pedido escucha, transcribe
 *   ("transcript") y estructura.
 * - Lee la clave SÓLO del servidor: process.env.GEMINI_API_KEY (gemini-flash-latest primero, JSON con responseSchema) y, de
 *   respaldo, process.env.GROQ_API_KEY (llama-3.3-70b-versatile, JSON mode). Nunca VITE_*: no llega al bundle.
 * - Sin clave, con error o con demasiados pedidos: 200 { fallback: true } y la app usa su parser offline.
 * - Rate limit en memoria: 60 pedidos por hora por IP. temperature 0.1.
 */


export type ParseMode = 'prescribed' | 'standard';

export interface ParseLogBody {
  text: string;
  mode: ParseMode;
  /** Nombres de los combos guardados ("Mi batido"). */
  savedMeals: string[];
  /** Nombres de la medicación cargada ("Losartán 50 mg"). */
  medications: string[];
  /** Hora local "HH:mm" del celular (para ubicar lo que no dice cuándo). */
  localTime: string | null;
  /** Audio grabado en el celular (base64 sin "data:"): Gemini lo escucha y lo entiende en el mismo pedido. */
  audio?: { data: string; mimeType: string } | null;
  /** Alimentos propios de la persona (cargados a mano, escaneados de etiqueta o usados en los últimos 14 días). */
  userFoods?: UserFoodCtx[];
  /** Comidas combinadas guardadas ("Mis Combinadas") con sus totales. */
  savedCombos?: SavedComboCtx[];
}

/** Alimento propio tal como lo ve la IA: nombre exacto, marca y macros por porción de referencia. */
export interface UserFoodCtx {
  name: string;
  brand?: string;
  /** "100 g", "100 ml", "1 pote (190 g)"… */
  per: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Porción habitual ("1 vaso 250 ml"), si la tiene. */
  serving?: string;
  /** escaneado | propio | reciente */
  origin: 'escaneado' | 'propio' | 'reciente';
}
export interface SavedComboCtx {
  name: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  grams: number;
}

const MAX_USER_FOODS = 80;
const MAX_COMBOS = 40;
const ctxNum = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v * 10) / 10) : null);
const ctxStr = (v: unknown, len: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, len) : '');

/** Valida y recorta los alimentos propios: nada que no sea un nombre corto y números realistas. */
export function parseUserFoods(v: unknown): UserFoodCtx[] {
  if (!Array.isArray(v)) return [];
  const out: UserFoodCtx[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = ctxStr(r.name, 80);
    const kcal = ctxNum(r.kcal, 2000);
    if (!name || kcal == null || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const origin = r.origin === 'escaneado' || r.origin === 'reciente' ? r.origin : 'propio';
    const brand = ctxStr(r.brand, 40);
    const serving = ctxStr(r.serving, 40);
    out.push({ name, ...(brand ? { brand } : {}), per: ctxStr(r.per, 30) || '100 g', kcal, protein: ctxNum(r.protein, 200) ?? 0, carbs: ctxNum(r.carbs, 200) ?? 0, fat: ctxNum(r.fat, 200) ?? 0, ...(serving ? { serving } : {}), origin });
    if (out.length >= MAX_USER_FOODS) break;
  }
  return out;
}

export function parseSavedCombos(v: unknown): SavedComboCtx[] {
  if (!Array.isArray(v)) return [];
  const out: SavedComboCtx[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = ctxStr(r.name, 60);
    const kcal = ctxNum(r.kcal, 10000);
    if (!name || kcal == null || out.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, kcal, protein: ctxNum(r.protein, 1500) ?? 0, carbs: ctxNum(r.carbs, 1500) ?? 0, fat: ctxNum(r.fat, 1500) ?? 0, grams: ctxNum(r.grams, 5000) ?? 0 });
    if (out.length >= MAX_COMBOS) break;
  }
  return out;
}

/** Formatos de MediaRecorder: Safari (iPhone) graba mp4/aac; Chrome (Android) webm/opus. */
export const AUDIO_MIME_TYPES = ['audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/m4a'] as const;
/** ~1,5 MB de audio: 45 s a 64 kbps son ~360 KB (~480.000 caracteres en base64); el tope deja margen a Safari, que a veces ignora el bitrate. */
export const MAX_AUDIO_BASE64_CHARS = 2_000_000;

/** Valida el audio; null si falta o no sirve. Quita ";codecs=…" del tipo y acepta un data URL. */
export function parseAudio(data: unknown, mime: unknown): { data: string; mimeType: string } | null {
  if (typeof data !== 'string') return null;
  let d = data.trim();
  let m = typeof mime === 'string' ? mime : '';
  const du = d.match(/^data:([^;,]+)(?:;[^,]*)?,(.*)$/s);
  if (du) {
    m = m || du[1];
    d = du[2];
  }
  m = m.split(';')[0].trim().toLowerCase();
  if (m === 'audio/x-m4a' || m === 'audio/m4a') m = 'audio/mp4';
  if (!(AUDIO_MIME_TYPES as readonly string[]).includes(m)) return null;
  if (d.length < 200 || d.length > MAX_AUDIO_BASE64_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(d)) return null;
  return { data: d.replace(/\s/g, ''), mimeType: m };
}

export const SLOTS = ['desayuno', 'almuerzo', 'merienda', 'cena', 'snack'] as const;
export type Slot = (typeof SLOTS)[number];
export const MOOD_LEVELS = ['muy_bien', 'bien', 'normal', 'regular', 'mal'] as const;
export type MoodLevel = (typeof MOOD_LEVELS)[number];
export const ENERGY_LEVELS = ['alta', 'normal', 'baja'] as const;
export type EnergyLevel = (typeof ENERGY_LEVELS)[number];
/** Familias de alimentos (las mismas del catálogo de KCALA): el aterrizaje nunca cruza de una a otra. */
export const FOOD_CATEGORIES = [
  'panaderia', 'rapida', 'casera', 'carnes', 'huevos', 'verduras', 'frutas', 'lacteos', 'cereales', 'pastas', 'legumbres',
  'frutos_secos', 'grasas', 'dulces', 'snacks', 'helados', 'bebidas', 'infusiones', 'alcohol', 'fitness', 'internacional',
] as const;
export type FoodCategory = (typeof FOOD_CATEGORIES)[number];

export interface SemanticComponent {
  query: string;
  grams: number;
  category: FoodCategory | null;
}
export interface SemanticMeal {
  slot: Slot;
  displayName: string;
  baseFoodQuery: string;
  /** Familia del alimento base (para no confundir una medialuna con una carne al buscar en la base). */
  baseCategory: FoodCategory | null;
  quantity: number;
  unit: string;
  explicitGrams: number | null;
  components: SemanticComponent[];
  /** Pidió guardar esta comida como combinada reutilizable ("guardala como combinada Mi hamburguesa"). */
  saveAsComboName?: string | null;
}
export interface SemanticLiquid {
  name: string;
  ml: number;
  slot: Slot | null;
}
export interface SemanticMedication {
  spokenName: string;
  taken: boolean;
  timeContext: string | null;
}
export interface SemanticMood {
  moodLevel: MoodLevel | null;
  energyLevel: EnergyLevel | null;
  spokenPhrase: string | null;
  notes: string | null;
}
export interface SemanticActivity {
  type: string;
  durationMinutes: number | null;
  notes: string | null;
}
export interface SemanticVitals {
  weightKg: number | null;
  sleepHours: number | null;
  steps: number | null;
}
/** Lo que entendió el modelo. Las kcal y los macros NUNCA salen de acá: los calcula el cliente con su base. */
export interface SemanticParse {
  engine: 'gemini' | 'groq';
  meals: SemanticMeal[];
  liquids: SemanticLiquid[];
  medications: SemanticMedication[];
  moodAndSymptoms: SemanticMood | null;
  activities: SemanticActivity[];
  vitals: SemanticVitals;
  /** Sólo con audio: lo que se dijo, transcripto. */
  transcript?: string | null;
}

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

/** IP del cliente (autocontenido: en ESM de Vercel no se resuelven imports relativos sin extensión). */
export function clientIp(req: Req): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  const real = req.headers['x-real-ip'];
  return first || (Array.isArray(real) ? real[0] : real) || req.socket?.remoteAddress || 'desconocida';
}

export const RATE_LIMIT = 60;
export const RATE_WINDOW_MS = 60 * 60 * 1000;
export const TEMPERATURE = 0.1;
export const MAX_TOKENS = 2048;

const hits = new Map<string, number[]>();

/** true = se permite el pedido (y se cuenta). */
export function rateLimit(ip: string, now = Date.now(), store = hits): boolean {
  const list = (store.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    store.set(ip, list);
    return false;
  }
  list.push(now);
  store.set(ip, list);
  if (store.size > 5000) for (const [k, v] of store) if (!v.some((t) => now - t < RATE_WINDOW_MS)) store.delete(k);
  return true;
}

const strList = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, max).map((x) => x.trim().slice(0, len)) : [];

/** Valida y recorta el cuerpo. null si no sirve. */
export function parseBody(raw: unknown): ParseLogBody | null {
  let body = raw;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 1500) : '';
  const hasAudio = b.audioBase64 != null;
  const audio = hasAudio ? parseAudio(b.audioBase64, b.audioMimeType) : null;
  if (hasAudio && !audio) return null;
  if (!text && !audio) return null;
  const localTime = typeof b.localTime === 'string' && /^\d{1,2}:\d{2}$/.test(b.localTime) ? b.localTime : null;
  const savedCombos = parseSavedCombos(b.savedCombos);
  const savedMeals = [...new Set([...strList(b.savedMeals, 50, 60), ...savedCombos.map((c) => c.name)])].slice(0, 50);
  return { text, mode: b.mode === 'prescribed' ? 'prescribed' : 'standard', savedMeals, medications: strList(b.medications, 30, 60), localTime, audio, userFoods: parseUserFoods(b.userFoods), savedCombos };
}

/**
 * Dieta Recetada: la app controla cada cosa contra la indicación médica (prohibidos, sodio, potasio, tope de líquidos,
 * horarios de remedios) con reglas fijas en el celular. Para que ese control no falle, la IA tiene que registrar TODO
 * tal cual, sin suavizar ni esconder nada.
 */
export const PRESCRIBED_RULES = `Quien habla suele ser una persona mayor o su cuidador/a en una dieta indicada por el médico (puede tener tope de sodio, potasio o líquidos, alimentos prohibidos y remedios con horario). La app controla cada cosa contra esa indicación con lo que vos registres, así que:
- Registrá fielmente lo que se dice; no juzgues, no recomiendes, no agregues nada que no se haya dicho.
- NUNCA omitas, cambies ni "suavices" un alimento aunque parezca no permitido (fiambre, embutido, queso duro, frito, dulce, fruta seca, banana, papa, palta, tomate, caldo en cubo, gaseosa, alcohol…): con su nombre real, para que la app avise.
- La sal o el sodio agregado ("le puse sal", "con sal", "salado", "con caldito", "con salsa de soja") va como component del plato (query "sal", grams 1 por pizca / 5 por cucharadita).
- Cómo se cocinó cambia el control (frito, hervido, al horno, pelado, remojado, hervido y tirada el agua): dejalo en displayName ("papa hervida y tirada el agua").
- TODO líquido cuenta para el tope: agua, mate, té, café, caldo, sopa (también va en liquids con sus ml), gelatina, helado, jugo, leche, yogur bebible. Si dicen cantidad, respetala exacta.
- Cada remedio con su timeContext si dice la hora o el momento ("la de las 8", "la de la noche"); si dice que NO lo tomó, taken false.`;

export function systemPrompt(mode: ParseMode): string {
  return `Sos el motor de comprensión de lenguaje natural de KCALA, una app argentina de nutrición y cuidado de la salud. Recibís lo que una persona dijo o escribió (español rioplatense, a menudo dictado por voz, sin puntuación, con muletillas y correcciones) y devolvés lo que QUISO DECIR, estructurado en JSON. No calculás calorías ni nutrientes: sólo entendés qué, cuánto, cuándo y cómo está.
${mode === 'prescribed' ? PRESCRIBED_RULES : 'Modo estándar (control de comidas y entrenamiento).'}

LO PROPIO DE LA PERSONA PRIMERO (lo más importante):
0. Te paso sus alimentos propios ("userFoods": cargados a mano, escaneados de una etiqueta o usados hace poco) y sus comidas combinadas ("savedCombos"), con nombre exacto y macros. ANTES de pensar en un alimento genérico, fijate si lo que dice es uno de ésos, aunque lo diga incompleto, en otro orden, con palabras de más o mal transcripto por el dictado ("el yogur de frutilla con proteína que guardé ayer", "el yogur frutilla proteína", "mi batido", "la Ilolay más proteína"). Si lo es, usá su nombre EXACTO como baseFoodQuery (y en displayName), con la cantidad dicha, y sin components que ya estén en el producto. Una combinada (savedCombos) va SÓLO si la nombra ("mi batido", "el batido", "el desayuno de siempre"): que coincidan los ingredientes NO alcanza ("en una taza: nestum, avena, granola, leche y miel" no es su "Batido" si no dice batido); ahí es una comida suelta con esos components. Y su displayName no usa el nombre de la combinada ni otro que no dijo (nada de "Batido casero" si no dijo batido): nombrala con lo que dijo ("Nestum, avena, granola, leche y miel").
   - Un producto de marca con "+ proteína", "con proteína", "alto en proteína", "light", "zero", "sin azúcar", "de frutilla" es UN solo alimento: NUNCA lo partas en el genérico + un scoop de proteína (ni + azúcar, ni + fruta) aparte. "Yogur de frutilla con proteína" es un yogur, no yogur + whey.
   - Si no coincide con nada propio, seguí con las reglas de abajo (alimento genérico).

CÓMO ENTENDER (principios, no palabras sueltas):
1. Relato y persona: puede hablar en 1ra persona ("comí") o contar lo de otra persona en 3ra ("José tomó", "mamá almorzó"). Todo lo contado se registra igual, para la persona de la app. Ignorá muletillas ("sí, porque", "y bueno", "este", "o sea", "viste").
2. Correcciones: si la persona se corrige ("dos, no, perdón, fueron tres"; "unas medialunas... dos precisamente"), vale SÓLO la última versión. Nunca dupliques un alimento por haberlo nombrado dos veces al corregirse.
3. Artefactos del dictado: el reconocimiento de voz a veces escribe signos dichos en voz alta ("barra" = "/", "coma", "punto", "guion"). "merienda barra snack" significa "merienda o snack" (un momento del día), NO un alimento. Sólo es una barrita si habla claramente de comerla ("una barrita de cereal", "una barra de proteína").
3b. Errores fonéticos del dictado (iPhone / Android): el reconocimiento de voz a veces escribe palabras que SUENAN parecido pero no tienen sentido en una comida. Reconstruí la palabra de comida obvia por el sonido y el contexto antes de entender la frase, por ejemplo: "queso reactiva" → "queso derretido"; "una receta de queso" / "afrentar de queso" → "una feta de queso"; "milanesa a la napo litana" → "milanesa a la napolitana"; "cien gramos de arroz" dicho como "sien gramos" → 100 g. Hacelo sólo cuando la intención sea evidente; si no lo es, dejá lo que se dijo (no inventes alimentos para "arreglar" la frase).
   Marcas argentinas que el dictado suele romper (reconstruilas por el sonido):
   - "Hilex", "Ilex", "Hilolay", "y lo lay", "Ilo Lay" + "más proteína" / "+ proteína" / "pro" → "Leche Ilolay +Proteína" (es LECHE con más proteína: un solo alimento lácteo en ml, categoría lacteos). Nunca la registres dos veces (una como líquido desconocido "Hilex" y otra dentro del batido), ni la partas en leche + whey.
   - "estum", "nestun", "nes tum", "el estum" → "Nestum" (cereal infantil, categoría cereales). Nestum a secas = el común; NO agregues sabor (banana, miel, frutas…) si no lo dice.
   - "avena en polvo", "avena molida", "harina de avena" → "Harina de avena" (cereales). NUNCA es "leche en polvo": el "en polvo" no convierte la avena en leche.
3c. Fracciones de medida: "un cuarto de scoop", "un scoop de un cuarto", "1/4 de scoop" = 0,25 scoop (un scoop ≈ 30 g → ~7–8 g); "medio scoop" = 0,5 (~15 g); "un scoop y medio" = 1,5. La fracción manda sobre la palabra "un": nunca la cuentes como un scoop entero.
4. Momento del día (slot): usá el que se dice o se deduce del relato ("a la mañana", "al mediodía" = almuerzo, "a la tarde" = merienda, "a la noche" = cena, "de snack"/"de colación"/"entre comidas" = snack). Si se pide mover algo a un momento ("eso agregalo en la merienda"), respetalo. Si no hay ninguna pista, usá la hora local que te paso.
5. Platos y alimentos compuestos: un plato que se come junto es UNA sola comida. "baseFoodQuery" es el alimento principal en singular y genérico (como figura en una tabla de alimentos: "medialuna", "medallón de carne de hamburguesa", "milanesa de carne", "churrasco"), "quantity" cuántas unidades de ese base, y "components" TODO lo demás que lleva (rellenos, agregados, pan, guarniciones dichas en la misma frase) con gramos realistas por el total. Ejemplos:
   - "dos medialunas con queso derretido adentro" → base "medialuna" ×2 (categoría panaderia) + components [{"query":"queso","grams":40,"category":"lacteos"}].
   - "una hamburguesa con doble bife, lechuga, tomate, paleta y queso" → displayName "Hamburguesa doble con lechuga, tomate, paleta y queso", base "medallón de carne de hamburguesa" ×2 (carnes) + components pan de hamburguesa 70 g, lechuga 15 g, tomate 30 g, paleta 20 g, queso 20 g. Ningún componente nombrado se pierde.
   - MULTIPLICADORES ("doble", "triple", "x2"): multiplican SÓLO lo que califican. "hamburguesa doble" / "doble carne" / "con doble bife" → quantity 2 del medallón (triple → 3); el pan y cada agregado (lechuga, tomate, huevo, fiambre, queso…) quedan en 1 porción. Un agregado se duplica sólo si la palabra lo acompaña ("doble queso" → queso 40 g; "dos huevos" → huevo 110 g). Nunca dupliques todo el plato por un "doble".
   - "un churrasquito con puré" → base "churrasco" ×1 (carnes, diminutivo = porción chica ~120 g en explicitGrams) + components [{"query":"puré de papa","grams":200}].
   - "café con leche" o "arroz con pollo" (nombres de plato conocidos) → un solo base con ese nombre, sin components.
   - SÁNDWICHES DE MIGA ARGENTINOS: "triple", "triples", "triple de miga", "sánguche de miga triple", "sánguche/sándwich de miga de jamón y queso", "triples de verdura" son UN alimento de panadería (~70 g y ~180–200 kcal por unidad), NO un plato con components. "4 triples de verdura" → UNA comida displayName "Triples de verdura", baseFoodQuery "triple de verdura" (categoría panaderia), quantity 4, unit "unidad", components []. "un triple de jamón y queso" → baseFoodQuery "triple de jamón y queso" ×1. Un triple NUNCA lleva papas fritas ni se parte en pan + relleno.
   - BATIDOS / LICUADOS / SHAKES ARMADOS: "me hice un batido con 250 ml de leche, un scoop de whey, avena y una cucharada de pasta de maní" → UNA comida displayName "Batido" (unit "unidad", quantity 1) con base = el primer ingrediente con calorías (la leche, con sus gramos/ml) y TODO el resto como components con sus gramos (whey 30 g por scoop, avena 30 g por scoop, pasta de maní 15 g por cucharada, miel 20 g por cucharada). El agua que se le agrega va en "liquids" (ml dichos) y NO como componente. Cada ingrediente aparece UNA sola vez.
   - VARIAS COSAS EN EL MISMO MOMENTO: cada cosa separada por "y", coma o "después" es OTRO objeto en meals con el mismo slot. "cené 4 triples de verdura y una porción de tarta de pollo" → DOS comidas en cena: triples de verdura ×4 y tarta de pollo ×1 (unit "porcion"). Nunca metas la segunda dentro de la primera ni la omitas.
   - LO QUE SIGUE DESPUÉS DE UNA LISTA LARGA: si al final dice otra cosa que comió aparte ("…una cucharada de miel y me hice un huevo"), es OTRA comida del mismo momento del día (otro objeto en meals, mismo slot), nunca se pierde ni se mete dentro del batido. "me hice un huevo" = 1 huevo (base "huevo", quantity 1, categoría huevos).
6. explicitGrams = gramos TOTALES del alimento base (todas las unidades juntas), sólo si la persona dice el peso o el tamaño cambia la porción; si no, null y la app usa la porción típica. Porciones argentinas realistas de referencia (también para los gramos de cada componente): medialuna 55 g, factura 55 g, galletita de agua 8 g, feta de queso o fiambre 20 g, milanesa 150 g, churrasco 180 g, medallón de hamburguesa 110 g, empanada 110 g, huevo 55 g, porción de puré 200 g, plato de fideos 250 g, cucharada 15 g, puñado 30 g. Diminutivos ("churrasquito", "un poquito") = porción más chica.
7. Líquidos ("liquids"): bebidas sin calorías relevantes: agua, soda, mate, tereré, té, café solo, infusiones, caldo. 1 mate cebado = 100 ml, 1 vaso = 200 ml, medio vaso = 100 ml, taza = 200 ml, botella = 500 ml, termo = 1000 ml. Si dice la capacidad ("un termo de mate de 800 ml") esa capacidad manda (800, no 1800). "dos mates" = 200 ml. Leche, jugo, gaseosa, yogur bebible, batidos, cerveza y vino van en "meals" con unit "ml" y explicitGrams = ml.
8. Medicación: cada vez que diga que tomó (o no tomó) un remedio, pastilla, gotas, insulina, aunque no lo nombre ("tomó este medicamento", "la pastilla de la presión"). spokenName = cómo lo nombró; si coincide con la medicación cargada, usá ese nombre exacto. timeContext = cuándo, si lo dice ("ahora", "a la mañana").
9. Ánimo y síntomas ("moodAndSymptoms"): traducí cómo dice que se siente a la escala, sin perder nada:
   - moodLevel: "bárbaro", "joya", "re bien", "espléndido" → muy_bien; "bien", "contento", "tranquilo" → bien; "normal", "como siempre" → normal; "más o menos", "tirando", "medio flojo", "medio bajoneado", "regular", "ahí anda" → regular; "mal", "decaído", "re mal", "triste", "angustiado" → mal.
   - energyLevel: "con pilas", "con mucha energía" → alta; "cansado", "sin ganas", "flojo", "decaído", "sin fuerzas", "con sueño" → baja.
   - spokenPhrase: la frase textual con la que lo dijo ("se siente más o menos"). notes: síntomas o molestias dichas ("dolor de cabeza", "le cayó pesado", "mareos"), en castellano claro. null si no habla de cómo está.
10. Actividad ("activities"): caminatas, gimnasio, bici, yoga, etc. type en castellano simple ("caminata", "gimnasio: pecho y tríceps"). durationMinutes si lo dice; "un ratito" ≈ 15, "una hora" = 60; si no hay pista, null.
11. vitals: peso en kg (25–350; "76,4" = 76.4), horas de sueño, pasos. null si no se dice.
12. Guardar como combinada: si pide guardar una comida para reusarla ("guardala como combinada Mi hamburguesa", "agregala a mis combinadas como Desayuno de siempre"), poné ese nombre (sin comillas) en "saveAsComboName" de ESA comida; si no lo pide, null. No es una comida aparte.
13. Nunca inventes alimentos, remedios ni síntomas que no se dijeron. Si algo no se entiende, omitilo. Cantidades siempre > 0.

Devolvé SÓLO el JSON con esta forma exacta:
{"meals":[{"slot":"desayuno|almuerzo|merienda|cena|snack","displayName":"...","baseFoodQuery":"...","baseCategory":"${FOOD_CATEGORIES.join('|')}|null","quantity":number,"unit":"unidad|porcion|plato|feta|g|ml|cucharada|vaso|taza|scoop","explicitGrams":number|null,"components":[{"query":"...","grams":number,"category":"...|null"}],"saveAsComboName":"..."|null}],
 "liquids":[{"name":"agua|mate|té|café|soda|caldo|...","ml":number,"slot":"desayuno|almuerzo|merienda|cena|snack|null"}],
 "medications":[{"spokenName":"...","taken":true,"timeContext":"..."|null}],
 "moodAndSymptoms":{"moodLevel":"muy_bien|bien|normal|regular|mal|null","energyLevel":"alta|normal|baja|null","spokenPhrase":"..."|null,"notes":"..."|null}|null,
 "activities":[{"type":"...","durationMinutes":number|null,"notes":"..."|null}],
 "vitals":{"weightKg":number|null,"sleepHours":number|null,"steps":number|null}}`;
}

export const AUDIO_INSTRUCTIONS = `AUDIO: además del texto (o en lugar de él) recibís una grabación de la persona hablando en español rioplatense. Escuchala completa y entendela con las mismas reglas, como si fuera el texto. En "transcript" devolvé lo que dijo, palabra por palabra, con ortografía y puntuación correctas (sin muletillas repetidas). Si hay texto escrito antes, el audio lo continúa: entendé las dos cosas juntas, pero en "transcript" va SÓLO lo del audio. Si el audio no se entiende o está en silencio, transcript "" y todo vacío.`;

export function userPrompt(b: ParseLogBody): string {
  const foods = (b.userFoods ?? []).map((f) => `- ${f.name}${f.brand ? ` (${f.brand})` : ''} · ${f.origin} · ${f.kcal} kcal, P ${f.protein} g, C ${f.carbs} g, G ${f.fat} g por ${f.per}${f.serving ? ` · porción: ${f.serving}` : ''}`);
  const combos = (b.savedCombos ?? []).map((c) => `- ${c.name} · ${c.kcal} kcal, P ${c.protein} g, C ${c.carbs} g, G ${c.fat} g · ${c.grams} g en total`);
  const ctx = [
    `Hora local: ${b.localTime ?? 'desconocida'}`,
    `Combos guardados (SÓLO si nombra uno, usá ese nombre exacto como baseFoodQuery; si no lo nombra, aunque los ingredientes se parezcan, no): ${JSON.stringify(b.savedMeals)}`,
    ...(combos.length ? [`savedCombos (Mis Combinadas, con sus totales):\n${combos.join('\n')}`] : []),
    ...(foods.length ? [`userFoods (sus alimentos propios: coincidí con éstos PRIMERO, con su nombre exacto):\n${foods.join('\n')}`] : []),
    `Medicación cargada: ${JSON.stringify(b.medications)}`,
  ].join('\n');
  if (b.audio) return `${ctx}\n\n${AUDIO_INSTRUCTIONS}\n\nTexto escrito antes del audio: ${b.text ? `"""${b.text}"""` : '(ninguno)'}`;
  return `${ctx}\n\nTexto: """${b.text}"""`;
}

/** Esquema para el modo JSON estricto de Gemini (responseSchema). */
const S = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra });
const NS = (type: string, extra: Record<string, unknown> = {}) => ({ type, nullable: true, ...extra });
export const RESPONSE_SCHEMA = S('OBJECT', {
  properties: {
    meals: S('ARRAY', {
      items: S('OBJECT', {
        properties: {
          slot: S('STRING', { enum: [...SLOTS] }),
          displayName: S('STRING'),
          baseFoodQuery: S('STRING'),
          baseCategory: NS('STRING', { enum: [...FOOD_CATEGORIES] }),
          quantity: S('NUMBER'),
          unit: S('STRING'),
          explicitGrams: NS('NUMBER'),
          components: S('ARRAY', { items: S('OBJECT', { properties: { query: S('STRING'), grams: S('NUMBER'), category: NS('STRING', { enum: [...FOOD_CATEGORIES] }) }, required: ['query', 'grams'] }) }),
          saveAsComboName: NS('STRING'),
        },
        required: ['slot', 'displayName', 'baseFoodQuery', 'quantity', 'unit', 'components'],
      }),
    }),
    liquids: S('ARRAY', { items: S('OBJECT', { properties: { name: S('STRING'), ml: S('NUMBER'), slot: NS('STRING', { enum: [...SLOTS] }) }, required: ['name', 'ml'] }) }),
    medications: S('ARRAY', { items: S('OBJECT', { properties: { spokenName: S('STRING'), taken: S('BOOLEAN'), timeContext: NS('STRING') }, required: ['spokenName', 'taken'] }) }),
    moodAndSymptoms: NS('OBJECT', {
      properties: { moodLevel: NS('STRING', { enum: [...MOOD_LEVELS] }), energyLevel: NS('STRING', { enum: [...ENERGY_LEVELS] }), spokenPhrase: NS('STRING'), notes: NS('STRING') },
    }),
    activities: S('ARRAY', { items: S('OBJECT', { properties: { type: S('STRING'), durationMinutes: NS('NUMBER'), notes: NS('STRING') }, required: ['type'] }) }),
    vitals: S('OBJECT', { properties: { weightKg: NS('NUMBER'), sleepHours: NS('NUMBER'), steps: NS('NUMBER') } }),
  },
  required: ['meals', 'liquids', 'medications', 'activities'],
});
/** Con audio, el esquema pide además la transcripción (para mostrarla en la caja de texto). */
export const RESPONSE_SCHEMA_AUDIO = {
  ...RESPONSE_SCHEMA,
  properties: { transcript: S('STRING'), ...(RESPONSE_SCHEMA as unknown as { properties: Record<string, unknown> }).properties },
  required: ['transcript', ...(RESPONSE_SCHEMA as unknown as { required: string[] }).required],
};

// ---------------------------------------------------------------------------
// Validación de la respuesta del modelo (nunca se confía a ciegas en tipos y rangos)
// ---------------------------------------------------------------------------

const num = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const str = (v: unknown, len: number): string | null => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim().slice(0, len) : null);
const plainKey = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_').trim();
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => {
  const k = plainKey(v);
  return (list as readonly string[]).includes(k) ? (k as T) : null;
};
const SLOT_ALIASES: Record<string, Slot> = { colacion: 'snack', 'media_manana': 'snack', 'media_tarde': 'merienda', mediodia: 'almuerzo', noche: 'cena', manana: 'desayuno' };
const slotOf = (v: unknown): Slot | null => oneOf(v, SLOTS) ?? SLOT_ALIASES[plainKey(v)] ?? null;
const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

/** Coerciona el JSON del modelo al formato esperado y descarta lo inválido (cantidades ≤ 0, NaN, textos vacíos). */
export function sanitizeSemanticParse(raw: unknown, engine: SemanticParse['engine'] = 'gemini'): SemanticParse | null {
  let o = raw;
  if (typeof o === 'string') {
    const m = o.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      o = JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const meals: SemanticMeal[] = [];
  for (const x of arr(r.meals, 40)) {
    const base = str(x.baseFoodQuery, 120) ?? str(x.displayName, 120);
    if (!base) continue;
    const components: SemanticComponent[] = [];
    for (const c of arr(x.components, 15)) {
      const q = str(c.query, 80);
      const g = num(c.grams, 0.5, 2000);
      if (q && g) components.push({ query: q, grams: Math.round(g), category: oneOf(c.category, FOOD_CATEGORIES) });
    }
    meals.push({
      slot: slotOf(x.slot) ?? 'snack',
      displayName: str(x.displayName, 160) ?? base,
      baseFoodQuery: base,
      baseCategory: oneOf(x.baseCategory, FOOD_CATEGORIES),
      quantity: num(x.quantity, 0.01, 50) ?? 1,
      unit: str(x.unit, 20)?.toLowerCase() ?? 'unidad',
      explicitGrams: num(x.explicitGrams, 0.5, 3000),
      components,
      saveAsComboName: str(x.saveAsComboName, 60),
    });
  }
  const liquids: SemanticLiquid[] = [];
  for (const x of arr(r.liquids, 20)) {
    const name = str(x.name, 60);
    const ml = num(x.ml, 1, 6000);
    if (name && ml) liquids.push({ name, ml: Math.round(ml), slot: slotOf(x.slot) });
  }
  const medications: SemanticMedication[] = [];
  for (const x of arr(r.medications, 10)) {
    const spokenName = str(x.spokenName, 80);
    if (spokenName) medications.push({ spokenName, taken: x.taken !== false, timeContext: str(x.timeContext, 60) });
  }
  const m = r.moodAndSymptoms && typeof r.moodAndSymptoms === 'object' ? (r.moodAndSymptoms as Record<string, unknown>) : null;
  const mood: SemanticMood | null = m ? { moodLevel: oneOf(m.moodLevel, MOOD_LEVELS), energyLevel: oneOf(m.energyLevel, ENERGY_LEVELS), spokenPhrase: str(m.spokenPhrase, 160), notes: str(m.notes, 240) } : null;
  const activities: SemanticActivity[] = [];
  for (const x of arr(r.activities, 10)) {
    const type = str(x.type, 80);
    if (type) activities.push({ type, durationMinutes: num(x.durationMinutes, 1, 600), notes: str(x.notes, 160) });
  }
  const v = r.vitals && typeof r.vitals === 'object' ? (r.vitals as Record<string, unknown>) : {};
  return {
    engine,
    meals,
    liquids,
    medications,
    moodAndSymptoms: mood && (mood.moodLevel || mood.energyLevel || mood.spokenPhrase || mood.notes) ? mood : null,
    activities,
    vitals: { weightKg: num(v.weightKg, 25, 350), sleepHours: num(v.sleepHours, 0.25, 20), steps: num(v.steps, 1, 150000) },
    ...(typeof r.transcript === 'string' ? { transcript: r.transcript.trim().slice(0, 3000) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Proveedores
// ---------------------------------------------------------------------------

type Fetch = typeof fetch;

async function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await p(c.signal);
  } finally {
    clearTimeout(t);
  }
}

export async function askGroq(b: ParseLogBody, key: string, f: Fetch = fetch, req?: CustomAsk): Promise<string | null> {
  return withTimeout(async (signal) => {
    const res = await f('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        temperature: TEMPERATURE,
        max_tokens: MAX_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req?.system ?? systemPrompt(b.mode) },
          { role: 'user', content: req?.user ?? userPrompt(b) },
        ],
      }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return j.choices?.[0]?.message?.content?.trim() || null;
  }, 8000);
}

/** Pedido distinto del de comprensión (la estimación de un alimento): su propio prompt y esquema. */
export interface CustomAsk {
  system: string;
  user: string;
  schema: unknown;
}

/** Resultado de un proveedor: el texto o por qué falló (se devuelve como fallbackReason). */
export type Ask = { text: string } | { error: string };

/**
 * Modelos de Gemini en orden (v1beta/models/<modelo>:generateContent). Los nombres fijos se retiran con el tiempo y
 * dan 404 (gemini-2.0-flash ya no existe y gemini-2.5-flash no está habilitado para claves nuevas): por eso siguen
 * los alias "-latest", que Google mantiene apuntando a un modelo vigente. GEMINI_MODEL (env) va primero si existe.
 */
export const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
/**
 * Menos "thinking" = menos espera. La familia 2.5 acepta thinkingBudget 0; los alias "-latest" (familia nueva) usan
 * thinkingLevel. Si un modelo rechaza el campo (400), se repite el MISMO modelo sin él.
 */
export const thinkingVariants = (model: string): (Record<string, unknown> | null)[] =>
  model.startsWith('gemini-2.5') ? [{ thinkingBudget: 0 }, null] : [{ thinkingLevel: 'low' }, null];
/** El motivo más útil: un error que no sea "modelo inexistente" (404) dice más que el 404 del último alias. */
const worse = (prev: string | null, next: string) => (prev && !prev.startsWith('gemini_http_404') && next.startsWith('gemini_http_404') ? prev : next);

/** "gemini_http_403_key_restricted": el código HTTP y, si Google lo dice, por qué (sin datos de la clave). */
export async function geminiHttpReason(res: Response): Promise<string> {
  const base = `gemini_http_${res.status}`;
  try {
    const j = (await res.json()) as { error?: { status?: string; message?: string; details?: { reason?: string }[] } };
    const why = `${(j.error?.details ?? []).map((d) => d.reason ?? '').join(' ')} ${j.error?.status ?? ''} ${j.error?.message ?? ''}`;
    if (/leak/i.test(why)) return `${base}_key_leaked`;
    if (/SERVICE_DISABLED|has not been used|is disabled/i.test(why)) return `${base}_api_off`;
    if (/API_KEY_SERVICE_BLOCKED|blocked/i.test(why) && !/REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP/i.test(why)) return `${base}_api_blocked`;
    if (/REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP/i.test(why)) return `${base}_key_restricted`;
    if (/API_KEY_INVALID|API key not valid/i.test(why)) return `${base}_key_invalid`;
    if (/location|region|country/i.test(why)) return `${base}_region`;
  } catch {
    /* cuerpo ilegible: alcanza con el código */
  }
  return base;
}

export async function askGemini(b: ParseLogBody, key: string, f: Fetch = fetch, perModelMs = 10000, budgetMs = 22000, req?: CustomAsk): Promise<Ask> {
  const models = [...new Set([process.env.GEMINI_MODEL, ...GEMINI_MODELS].filter(Boolean) as string[])];
  const start = Date.now();
  let last: string | null = null;
  const parts: Record<string, unknown>[] = [{ text: req?.user ?? userPrompt(b) }];
  if (b.audio) parts.push({ inlineData: { mimeType: b.audio.mimeType, data: b.audio.data } });
  for (const model of models) {
    for (const thinking of thinkingVariants(model)) {
      // Tope total por debajo de maxDuration (25 s): nunca se corta la función a mitad de un pedido.
      const left = budgetMs - (Date.now() - start);
      if (left < 1500) return { error: worse(last, 'timeout') };
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), Math.min(perModelMs, left));
      try {
        const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          signal: c.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req?.system ?? systemPrompt(b.mode) }] },
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: TEMPERATURE,
              maxOutputTokens: MAX_TOKENS,
              responseMimeType: 'application/json',
              responseSchema: req?.schema ?? (b.audio ? RESPONSE_SCHEMA_AUDIO : RESPONSE_SCHEMA),
              ...(thinking ? { thinkingConfig: thinking } : {}),
            },
          }),
        });
        if (!res.ok) {
          last = worse(last, await geminiHttpReason(res));
          if (res.status === 400 && thinking) continue; // el mismo modelo, sin el campo de "thinking"
          break;
        }
        const j = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] } | null;
        const text = j?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
        if (text) return { text };
        last = worse(last, 'gemini_empty');
        break;
      } catch (err) {
        last = worse(last, (err as Error)?.name === 'AbortError' ? 'timeout' : 'gemini_network');
        break;
      } finally {
        clearTimeout(t);
      }
    }
  }
  return { error: last ?? 'gemini_error' };
}

// ---------------------------------------------------------------------------------------------------------------
// Estimación de un alimento que no está en ninguna base ("Torta bombón"): SÓLO modo Normal.
// ---------------------------------------------------------------------------------------------------------------

export interface FoodEstimate {
  name: string;
  /** Porción típica en gramos (o ml). */
  grams: number;
  unitType: 'g' | 'ml';
  portionLabel: string;
  /** kcal y macros de ESA porción. */
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export const ESTIMATE_SYSTEM = `Sos nutricionista en Argentina. Te paso el nombre de UN alimento o plato (comprado, de panadería, de restaurante o casero) que no está en ninguna tabla. Estimá UNA porción típica argentina: su peso en gramos (o ml si es bebida), y las kcal, proteínas, carbohidratos y grasas de ESA porción, con valores realistas de productos parecidos. Las kcal TIENEN que cerrar con los macros (proteínas × 4 + carbohidratos × 4 + grasas × 9) y los macros no pueden pesar más que la porción. Referencias: un triple de miga ~70 g y ~190 kcal; una porción de tarta ~150 g y ~330 kcal; una porción de torta ~100 g y ~380 kcal; una empanada ~90 g y ~250 kcal; una factura ~50 g y ~200 kcal. No inventes marcas ni detalles que no se dijeron. Si dice una cantidad ("dos porciones", "media"), estimá esa cantidad. Si no es un alimento, devolvé grams 0. Devolvé sólo el JSON.`;

export const ESTIMATE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    grams: { type: 'NUMBER' },
    unitType: { type: 'STRING', enum: ['g', 'ml'] },
    portionLabel: { type: 'STRING' },
    kcal: { type: 'NUMBER' },
    protein: { type: 'NUMBER' },
    carbs: { type: 'NUMBER' },
    fat: { type: 'NUMBER' },
  },
  required: ['name', 'grams', 'unitType', 'portionLabel', 'kcal', 'protein', 'carbs', 'fat'],
};

/** Pedido de estimación: { estimate: "Torta bombón", mode }. null si no es uno. */
export function parseEstimateBody(raw: unknown): { phrase: string; mode: ParseMode } | null {
  let b = raw;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      return null;
    }
  }
  if (!b || typeof b !== 'object' || !('estimate' in b)) return null;
  const o = b as Record<string, unknown>;
  // Las notas de la revisión ("(de Triples de verdura)") no son parte del alimento.
  const phrase = ctxStr(typeof o.estimate === 'string' ? o.estimate.replace(/\s*\([^)]*\)\s*/g, ' ') : o.estimate, 120);
  if (phrase.replace(/[^a-záéíóúñü]/gi, '').length < 2) return null;
  return { phrase, mode: o.mode === 'prescribed' ? 'prescribed' : 'standard' };
}

/**
 * Valida lo que estimó el modelo: porción de 5 a 2.000 g, kcal de 0 a 3.000, macros que no pesan más que la porción y
 * kcal coherentes con los macros (4/4/9, con margen). Si no cierra, null: mejor cargarlo a mano que guardar un disparate.
 */
export function sanitizeEstimate(raw: unknown): FoodEstimate | null {
  let o = raw;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : null);
  const grams = n(r.grams);
  const kcal = n(r.kcal);
  const protein = n(r.protein) ?? 0;
  const carbs = n(r.carbs) ?? 0;
  const fat = n(r.fat) ?? 0;
  const name = ctxStr(r.name, 80);
  if (!name || grams == null || kcal == null || grams < 5 || grams > 2000 || kcal > 3000) return null;
  if (protein + carbs + fat > grams * 1.02) return null;
  const fromMacros = protein * 4 + carbs * 4 + fat * 9;
  if (kcal > 20 && Math.abs(fromMacros - kcal) > Math.max(40, kcal * 0.35)) return null;
  const unitType = r.unitType === 'ml' ? 'ml' : 'g';
  return { name, grams: Math.round(grams), unitType, portionLabel: ctxStr(r.portionLabel, 40) || `1 porción (${Math.round(grams)} ${unitType})`, kcal: Math.round(kcal), protein, carbs, fat };
}

/**
 * Lo que devolvió el modelo, arreglado si se puede en vez de descartarlo: kcal que no salen de los macros se recalculan
 * con 4/4/9, una porción más liviana que sus macros se agranda, números como texto ("190") se leen. null si no hay forma.
 */
export function repairEstimate(raw: unknown): FoodEstimate | null {
  const direct = sanitizeEstimate(raw);
  if (direct) return direct;
  let o = raw;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      return null;
    }
  }
  if (Array.isArray(o)) o = o[0];
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const num = (v: unknown) => {
    const x = typeof v === 'string' ? Number(v.replace(',', '.').replace(/[^\d.]/g, '')) : v;
    return typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null;
  };
  const protein = num(r.protein) ?? 0;
  const carbs = num(r.carbs) ?? 0;
  const fat = num(r.fat) ?? 0;
  const macroKcal = protein * 4 + carbs * 4 + fat * 9;
  let grams = num(r.grams);
  let kcal = num(r.kcal);
  if (grams == null || grams < 5) return null;
  grams = Math.max(grams, Math.ceil((protein + carbs + fat) * 1.15));
  if (macroKcal > 20 && (kcal == null || Math.abs(macroKcal - kcal) > Math.max(40, kcal * 0.35))) kcal = macroKcal;
  if (kcal == null) return null;
  return sanitizeEstimate({ ...r, grams, kcal, protein, carbs, fat });
}

/** [palabras, porción (g/ml), kcal, P, C, G, etiqueta, ml?] de UNA unidad o porción típica argentina (4/4/9 cierran). */
const LOCAL_ESTIMATES: [RegExp, number, number, number, number, number, string, boolean?][] = [
  [/\b(miga|triples?)\b/, 70, 190, 7, 20, 9, '1 triple'],
  [/\bempanadas?\b/, 90, 250, 9, 25, 13, '1 empanada'],
  [/\b(tortas?|bomb[oó]n|pastel|lemon pie|cheesecake|chocotorta|tiramis[uú]|postre)\b/, 100, 380, 5, 45, 20, '1 porción'],
  [/\b(tartas?|pascualina|quiche)\b/, 150, 330, 12, 28, 19, '1 porción'],
  [/\b(facturas?|medialunas?|croissants?|bolas? de fraile|vigilantes?|cuernitos?|ca[nñ]oncitos?)\b/, 50, 200, 3.5, 24, 10, '1 unidad'],
  [/\balfajor(es)?\b/, 50, 220, 3, 32, 9, '1 alfajor'],
  [/\b(galletit|galleta|cookies?|bud[ií]n|bizcochuelo|brownies?|muffins?|magdalenas?)/, 60, 250, 3.5, 34, 11, '1 porción'],
  [/\bpizzas?\b|\bfugazz/, 120, 300, 12, 34, 13, '1 porción'],
  [/\bmilanesas?\b|\bmilanga/, 150, 380, 25, 20, 22, '1 milanesa'],
  [/\bhamburguesas?\b/, 200, 520, 26, 40, 28, '1 hamburguesa'],
  [/\b(s[aá]n(d|g)(w)?i(ch|gu)\w*|sanguche|tostados?|lomitos?|chorip[aá]n|pancho|bondiola)\b/, 150, 380, 18, 38, 17, '1 sándwich'],
  [/\bensaladas?\b/, 200, 150, 4, 12, 10, '1 plato'],
  [/\b(guisos?|locro|estofado|cazuela|puchero)\b/, 300, 360, 18, 38, 15, '1 plato'],
  [/\b(pastas?|fideos|[nñ]oquis|ravioles|sorrentinos|lasa[gñ]n?a|canelones|tallarines)\b/, 250, 400, 15, 58, 12, '1 plato'],
  [/\bhelados?\b/, 100, 200, 3.5, 25, 10, '1 bocha'],
  [/\b(licuados?|batidos?|smoothies?)\b/, 300, 210, 8, 32, 5, '1 vaso', true],
  [/\b(jugos?|gaseosas?|limonadas?)\b/, 300, 120, 1, 29, 0, '1 vaso', true],
];
const WORD_QTY: Record<string, number> = { un: 1, una: 1, uno: 1, media: 0.5, medio: 0.5, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12 };

/**
 * Último recurso (modo Normal): sin respuesta válida de la IA, una porción típica por tipo de comida (panadería,
 * tarta, sándwich, plato casero…). Queda como "Estimado" y editable en la revisión; nunca se usa en Dieta Recetada.
 */
export function localEstimate(phrase: string): FoodEstimate {
  const t = phrase
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const q = /^\s*(\d+(?:[.,]\d+)?)/.exec(t);
  const w = /^\s*(\w+)/.exec(t)?.[1] ?? '';
  const said = q ? Number(q[1].replace(',', '.')) : Object.prototype.hasOwnProperty.call(WORD_QTY, w) ? WORD_QTY[w] : 1;
  const qty = Number.isFinite(said) ? Math.min(12, Math.max(0.5, said)) : 1;
  const row = LOCAL_ESTIMATES.find(([re]) => re.test(t));
  const [, g, kcal0, p, c, f, label, isMl] = row ?? [/./, 250, 375, 18, 40, 15, '1 plato'];
  // Nunca más de 2.000 g ni de 3.000 kcal de una vez (los topes de la revisión).
  const k = Math.min(qty, 2000 / g, 3000 / kcal0);
  const kcal = kcal0;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const name = ctxStr(phrase.replace(/^\s*(\d+(?:[.,]\d+)?|un|una|uno|media|medio|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)\s+(porci[oó]n(es)?\s+de\s+|unidad(es)?\s+de\s+)?/i, ''), 80) || ctxStr(phrase, 80);
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1),
    grams: Math.round(g * k),
    unitType: isMl ? 'ml' : 'g',
    portionLabel: k === 1 ? label : `${String(r1(k)).replace('.', ',')} × ${label}`,
    kcal: Math.round(kcal * k),
    protein: r1(p * k),
    carbs: r1(c * k),
    fat: r1(f * k),
  };
}

async function handleEstimate(e: { phrase: string; mode: ParseMode }, ip: string, gemini: string | undefined, groq: string | undefined, f: Fetch) {
  const fb = (fallbackReason: string) => ({ status: 200, body: { fallback: true, fallbackReason } });
  // Dieta Recetada: nunca se aprueba a ciegas una estimación de panadería o restaurante (se elige de la indicación o
  // se cargan los valores de la etiqueta).
  if (e.mode === 'prescribed') return fb('prescribed_blocked');
  if (!rateLimit(ip)) return fb('rate_limit');
  const b: ParseLogBody = { text: e.phrase, mode: 'standard', savedMeals: [], medications: [], localTime: null };
  const req: CustomAsk = { system: ESTIMATE_SYSTEM, user: `Alimento: «${e.phrase}»`, schema: ESTIMATE_SCHEMA };
  let text: string | null = null;
  let reason = 'missing_key';
  let engine: SemanticParse['engine'] = 'gemini';
  if (gemini) {
    const r = await askGemini(b, gemini, f, 8000, 15000, req).catch(() => ({ error: 'gemini_error' }) as Ask);
    if ('text' in r) text = r.text;
    else reason = r.error;
  }
  if (!text && groq) {
    const g = await askGroq(b, groq, f, req).catch(() => null);
    if (g) {
      text = g;
      engine = 'groq';
    } else if (!gemini) reason = 'groq_error';
  }
  let est = text ? repairEstimate(text) : null;
  // Gemini respondió algo que no cierra: se le pregunta a Groq antes de rendirse.
  if (!est && text && engine === 'gemini' && groq) {
    const g = await askGroq(b, groq, f, req).catch(() => null);
    const fixed = g ? repairEstimate(g) : null;
    if (fixed) {
      est = fixed;
      engine = 'groq';
    }
  }
  // Ninguna IA dio un número usable (clave, cupo, red o formato): porción típica por tipo de comida, editable.
  if (!est) return { status: 200, body: { estimate: localEstimate(e.phrase), engine: 'local', fallbackReason: text ? 'schema_error' : reason } };
  return { status: 200, body: { estimate: est, engine } };
}

/** Lógica completa sin depender de Vercel (se testea con fetch simulado). */
export async function handleParseLog(raw: unknown, ip: string, env: Record<string, string | undefined> = process.env, f: Fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  const fb = (fallbackReason: string) => ({ status: 200, body: { fallback: true, fallbackReason } });
  const groq = env.GROQ_API_KEY?.trim();
  const gemini = env.GEMINI_API_KEY?.trim();
  // La estimación responde siempre en modo Normal (aun sin claves: porción típica); en Dieta Recetada, nunca.
  const est = parseEstimateBody(raw);
  if (est) return handleEstimate(est, ip, gemini, groq, f).catch(() => (est.mode === 'prescribed' ? fb('prescribed_blocked') : { status: 200, body: { estimate: localEstimate(est.phrase), engine: 'local', fallbackReason: 'server_error' } }));
  if (!groq && !gemini) return fb('missing_key');
  const b = parseBody(raw);
  if (!b) return fb('invalid_body');
  if (!rateLimit(ip)) return fb('rate_limit');
  try {
    // Gemini primero (cadena GEMINI_MODELS); Groq sólo si no hay clave de Gemini o Gemini no respondió.
    let engine: SemanticParse['engine'] = 'gemini';
    let reason = 'missing_key';
    let text: string | null = null;
    if (gemini) {
      const r = await askGemini(b, gemini, f).catch(() => ({ error: 'gemini_error' }) as Ask);
      if ('text' in r) text = r.text;
      else reason = r.error;
    }
    // Groq no escucha audio: con grabación, si Gemini falla el celular pasa al dictado del sistema.
    if (!text && groq && !b.audio) {
      const g = await askGroq(b, groq, f).catch(() => null);
      if (g) {
        engine = 'groq';
        text = g;
      } else if (!gemini) reason = 'groq_error';
    }
    if (!text) return fb(reason);
    const parsed = sanitizeSemanticParse(text, engine);
    if (!parsed) return fb('schema_error');
    return { status: 200, body: { ...parsed, engine } };
  } catch {
    return fb('server_error');
  }
}

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    res.status(200).json({ available: !!(process.env.GROQ_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim()) });
    return;
  }
  if (req.method !== 'POST') {
    res.status(200).json({ fallback: true, fallbackReason: 'method' });
    return;
  }
  const out = await handleParseLog(req.body, clientIp(req));
  res.status(out.status).json(out.body);
}
