import type { FoodItem, MealStage, SavedRecipe, WellbeingFeeling, WorkoutActivityId } from '../types/nutrition';
import { resolveMealText, type ResolvedItem, fuzzyMatchFood } from './mealResolver';
import { macrosFor } from './naturalLanguageParser';

/**
 * Registro conversacional del día completo (v12), 100 % offline:
 * "hoy dormí 7 horas y media, hice 8500 pasos, fui al gimnasio a hacer pecho y tríceps, me siento con mucha energía,
 *  me pesé 76,4 kg, al mediodía comí hamburguesa doble completa, a la tarde tomé mi batido con leche,
 *  dos botellas de agua de 500 ml y un termo de mate de 800 ml"
 * → comidas por momento del día, líquidos (con multiplicadores de envase), sueño, pasos, entreno, peso y ánimo.
 */

export interface ParsedMeal {
  stage: MealStage;
  /** "Colación" se guarda como Snack pero se muestra con su nombre. */
  stageLabel: string;
  items: ResolvedItem[];
}

export interface ParsedLiquid {
  raw: string;
  label: string;
  ml: number;
  /** Cómo se calculó ("2 × 500 ml"). */
  detail: string;
}

export interface ParsedWorkout {
  raw: string;
  label: string;
  muscleGroups: string[];
  activity: WorkoutActivityId;
  durationMin: number;
  /** La duración no se dijo: se usa una estándar. */
  durationAssumed: boolean;
}

export interface ParsedMood {
  tags: string[];
  feeling: WellbeingFeeling;
  note: string;
}

export interface DayLogParse {
  meals: ParsedMeal[];
  liquids: ParsedLiquid[];
  sleepHours: number | null;
  steps: number | null;
  workouts: ParsedWorkout[];
  weightKg: number | null;
  mood: ParsedMood | null;
  /** "Desayuné lo mismo de ayer": momentos a copiar de ayer. */
  repeatYesterday: MealStage[];
  /** Pedazos que no se pudieron interpretar (para avisar sin inventar). */
  unknown: string[];
}

export interface DayLogContext {
  foods: FoodItem[];
  recipes: SavedRecipe[];
  catalog?: FoodItem[];
  /** Para el momento por defecto cuando no se dice ("tomé un café" a las 17 h → merienda). */
  now?: Date;
}

// ---------------------------------------------------------------------------
// Normalización y números
// ---------------------------------------------------------------------------

const NUM_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, veinte: 20, treinta: 30, cuarenta: 40,
  cincuenta: 50, sesenta: 60, noventa: 90, medio: 0.5, media: 0.5,
};
const NUM_RE = `(\\d+(?:\\.\\d+)?|${Object.keys(NUM_WORDS).join('|')})`;
const toNum = (s: string | undefined): number | null => {
  if (!s) return null;
  if (s in NUM_WORDS) return NUM_WORDS[s];
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Minúsculas, sin tildes, "76,4" → "76.4", "10.000" → "10000"; conserva comas y puntos que separan frases. */
export function normalizeDayText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*(ml|cc|kg|hs|h|km|min)\b/g, '$1 $2')
    // "un litro y medio" / "2 litros y medio" → "1.5 litros" (así no se corta en la "y").
    .replace(/\b(un|uno|una|dos|tres|\d+(?:\.\d+)?) (litros?) y medio\b/g, (_m, n: string) => `${(n === 'dos' ? 2 : n === 'tres' ? 3 : /^\d/.test(n) ? Number(n) : 1) + 0.5} litros`)
    .replace(/[¡!¿?"“”()]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Sueño, pasos, peso
// ---------------------------------------------------------------------------

const SLEEP_RE = new RegExp(
  `\\b(?:dormi|descanse|dormimos|durmio|dormido)\\s+(?:como\\s+|unas?\\s+|casi\\s+|solo\\s+|apenas\\s+|mas o menos\\s+)?${NUM_RE}\\s*(?:horas?|hs|h)\\b(?:\\s*(?:y\\s+(media|cuarto|\\d{1,2})(?:\\s*(?:minutos?|min))?|(\\d{1,2})(?:\\s*(?:minutos?|min))?))?`,
);

export function extractSleep(t: string): { hours: number; span: string } | null {
  const m = t.match(SLEEP_RE);
  if (!m) return null;
  let h = toNum(m[1]);
  if (h == null) return null;
  const extra = m[2] ?? m[3];
  if (extra === 'media') h += 0.5;
  else if (extra === 'cuarto') h += 0.25;
  else if (extra && /^\d+$/.test(extra)) h += Number(extra) / 60;
  if (!(h > 0 && h <= 20)) return null;
  return { hours: Math.round(h * 100) / 100, span: m[0] };
}

const STEPS_RE = new RegExp(`(?:\\b(?:hice|camine|di|meti|llegue a|sume|tengo|llevo)\\s+)?(?:unos?\\s+)?${NUM_RE}\\s*(mil)?\\s*pasos\\b`);

export function extractSteps(t: string): { steps: number; span: string } | null {
  const m = t.match(STEPS_RE);
  if (!m) return null;
  let n = toNum(m[1]);
  if (n == null) return null;
  if (m[2]) n *= 1000;
  if (!(n > 0 && n <= 150000)) return null;
  return { steps: Math.round(n), span: m[0] };
}

const WEIGHT_RE = /\b(?:me pese|me pesé|peso|pesaba|pesando|estoy en|marque|marco la balanza)\s*(?:en\s+|unos?\s+|de\s+)?(-?\d{1,4}(?:\.\d{1,2})?)\s*(?:kg|kilos?|kilogramos?)?\b/;

/** kg = null: dijo un peso imposible ("me pesé -5 kg", "0 kilos"): se descarta en vez de leerlo como comida. */
export function extractWeight(t: string): { kg: number | null; span: string } | null {
  const m = t.match(WEIGHT_RE);
  if (!m) return null;
  const kg = Number(m[1]);
  if (!(kg >= 25 && kg <= 350)) {
    // Sólo si claramente habla de peso ("estoy en 3 comidas" no es un peso).
    return /pes|balanza|kg|kilo/.test(m[0]) ? { kg: null, span: m[0] } : null;
  }
  return { kg: Math.round(kg * 10) / 10, span: m[0] };
}

// ---------------------------------------------------------------------------
// Entrenamiento
// ---------------------------------------------------------------------------

const MUSCLES: [RegExp, string][] = [
  [/\bpecho\b|\bpectorales?\b/, 'Pecho'],
  [/\btriceps\b/, 'Tríceps'],
  [/\bbiceps\b/, 'Bíceps'],
  [/\bespalda\b|\bdorsales?\b/, 'Espalda'],
  [/\bhombros?\b|\bdeltoides\b/, 'Hombros'],
  [/\bpiernas?\b|\bcuadriceps\b|\bisquios?\b/, 'Piernas'],
  [/\bgluteos?\b|\bcola\b/, 'Glúteos'],
  [/\babdominales?\b|\babdomen\b|\bcore\b|\babs\b/, 'Abdominales'],
  [/\bbrazos?\b/, 'Brazos'],
  [/\bgemelos?\b|\bpantorrillas?\b/, 'Gemelos'],
  [/\bfull ?body\b|\bcuerpo completo\b/, 'Cuerpo completo'],
  [/\btren superior\b/, 'Tren superior'],
  [/\btren inferior\b/, 'Tren inferior'],
];

const ACTIVITIES: [RegExp, WorkoutActivityId, string, number][] = [
  [/\b(?:sali a correr|corri|fui a correr|running|trote|sali a trotar)\b/, 'correr', 'Correr', 30],
  [/\b(?:sali a caminar|camine|caminata)\b(?!\s+\d+\s*pasos)/, 'cinta_caminar', 'Caminata', 40],
  [/\b(?:bici|bicicleta|spinning|pedale)\b/, 'bici_fija', 'Bici', 45],
  [/\b(?:nade|natacion|pileta)\b/, 'natacion', 'Natación', 45],
  [/\b(?:futbol|picado)\b/, 'futbol', 'Fútbol', 60],
  [/\b(?:tenis|padel)\b/, 'tenis', 'Tenis / pádel', 60],
  [/\bbasquet\b/, 'basquet', 'Básquet', 60],
  [/\byoga\b/, 'yoga', 'Yoga', 50],
  [/\b(?:crossfit|funcional|circuito)\b/, 'circuito', 'Funcional', 50],
  [/\bhiit\b/, 'hiit', 'HIIT', 30],
  [/\b(?:estiramiento|elongacion|movilidad)\b/, 'estiramiento', 'Movilidad', 20],
];

const GYM_TRIGGER = /\b(?:fui al (?:gimnasio|gym|gimna)|entrene|hice (?:gimnasio|gym|pesas|rutina)|meti|me mate (?:en el gym|en el gimnasio)|gimnasio|gym|pesas)\b/;

/** Divide en cláusulas por coma, punto o punto y coma (las comas decimales ya se convirtieron a punto). */
const clauses = (t: string) => t.split(/\s*(?:[,;]|\.(?!\d))\s*/).map((c) => c.trim()).filter(Boolean);

export function extractWorkouts(t: string): { workouts: ParsedWorkout[]; spans: string[] } {
  const workouts: ParsedWorkout[] = [];
  const spans: string[] = [];
  for (const c of clauses(t)) {
    if (/\bpasos\b/.test(c) && !GYM_TRIGGER.test(c)) continue;
    const muscles = MUSCLES.filter(([re]) => re.test(c)).map(([, l]) => l);
    const act = ACTIVITIES.find(([re]) => re.test(c));
    const gym = GYM_TRIGGER.test(c) || (muscles.length > 0 && /\b(?:hice|entrene|meti|trabaje|toco|tocaba|dia de)\b/.test(c));
    if (!gym && !act) continue;
    const dur = c.match(new RegExp(`${NUM_RE}\\s*(?:minutos?|min)\\b`)) ?? null;
    const durH = c.match(new RegExp(`${NUM_RE}\\s*(?:horas?|hs)\\b(?:\\s*y\\s*media)?`));
    let durationMin = 0;
    if (dur) durationMin = toNum(dur[1]) ?? 0;
    else if (durH && !/\bdormi|descanse/.test(c)) durationMin = Math.round(((toNum(durH[1]) ?? 0) + (/y\s*media/.test(durH[0]) ? 0.5 : 0)) * 60);
    else if (/\buna hora\b/.test(c)) durationMin = 60;
    if (act && !gym) {
      workouts.push({ raw: c, label: act[2], muscleGroups: [], activity: act[1], durationMin: durationMin || act[3], durationAssumed: !durationMin });
    } else {
      const label = muscles.length ? `Gimnasio: ${muscles.join(' y ')}` : 'Gimnasio';
      workouts.push({ raw: c, label, muscleGroups: muscles, activity: /pesad|fuerza maxima|powerlifting/.test(c) ? 'pesas_vigoroso' : 'pesas_moderado', durationMin: durationMin || 60, durationAssumed: !durationMin });
    }
    spans.push(c);
  }
  return { workouts, spans };
}

// ---------------------------------------------------------------------------
// Ánimo y energía
// ---------------------------------------------------------------------------

const MOODS: [RegExp, string, WellbeingFeeling][] = [
  [/\bmucha energia\b|\blleno de energia\b|\bcon energia\b|\benergic[oa]\b|\bre bien\b|\bexcelente\b|\bjoya\b/, 'Con mucha energía', 'bien'],
  [/\bme siento bien\b|\bme senti bien\b|\bbien de animo\b|\bcontent[oa]\b|\bmotivad[oa]\b|\bde buen humor\b/, 'Bien', 'bien'],
  [/\bsin energia\b|\bsin pilas\b|\bbajonead[oa]\b|\bdecaid[oa]\b/, 'Sin energía', 'cansancio'],
  [/\bcansad[oa]\b|\bagotad[oa]\b|\bfusilad[oa]\b|\bfatigad[oa]\b|\bmuert[oa] de sueno\b/, 'Cansado', 'cansancio'],
  [/\bestresad[oa]\b|\bansios[oa]\b|\bnervios[oa]\b|\bestres\b/, 'Estresado', 'cansancio'],
  [/\bdolor muscular\b|\bcontracturad[oa]\b|\bdolorid[oa]\b|\btodo dolorido\b|\bme duele(?:n)? (?:las piernas|los brazos|todo)\b/, 'Dolor muscular', 'molestia'],
  [/\bhinchad[oa]\b|\bacidez\b|\bnauseas?\b|\bmal de la panza\b|\bpesadez\b|\bme cayo mal\b/, 'Molestia digestiva', 'molestia'],
  [/\bdolor de cabeza\b|\bjaqueca\b/, 'Dolor de cabeza', 'molestia'],
];

const MOOD_VERB = /\b(?:me siento|me senti|me encuentro|ando|estoy|estuve|siento|quede)\b/;

export function extractMood(t: string, original: string): { mood: ParsedMood; spans: string[] } | null {
  const tags: string[] = [];
  const spans: string[] = [];
  let feeling: WellbeingFeeling | null = null;
  const rank: Record<WellbeingFeeling, number> = { bien: 0, cansancio: 1, molestia: 2 };
  for (const c of clauses(t)) {
    const hits = MOODS.filter(([re]) => re.test(c));
    if (!hits.length) continue;
    for (const [, tag, f] of hits) {
      if (!tags.includes(tag)) tags.push(tag);
      if (!feeling || rank[f] > rank[feeling]) feeling = f;
    }
    // Sólo se consume la cláusula si es de ánimo ("me siento…") o si es corta (no tiene comida adentro).
    if (MOOD_VERB.test(c) || c.split(' ').length <= 5) spans.push(c);
  }
  if (!feeling) return null;
  // Nota literal: las frases del texto original que hablan de cómo se siente.
  const origClauses = original.split(/\s*[,;.]\s*/).filter((c) => MOODS.some(([re]) => re.test(normalizeDayText(c))));
  const note = origClauses.join(', ').trim();
  return { mood: { tags, feeling, note: note.charAt(0).toUpperCase() + note.slice(1) }, spans };
}

// ---------------------------------------------------------------------------
// Líquidos con multiplicadores de envase
// ---------------------------------------------------------------------------

/** ml por envase cuando no se dice la capacidad. */
const CONTAINERS: [RegExp, string, number][] = [
  [/^botellit/, 'botella', 500],
  [/^botell/, 'botella', 500],
  [/^vas/, 'vaso', 200],
  [/^taz/, 'taza', 200],
  [/^term/, 'termo', 1000],
  [/^shaker/, 'shaker', 600],
  [/^lat/, 'lata', 354],
  [/^jarr/, 'jarra', 1000],
  [/^pav/, 'pava', 1000],
  [/^mates?$/, 'mate', 40],
  [/^pocill/, 'pocillo', 90],
  [/^jarrit/, 'jarrito', 300],
  [/^cop/, 'copa', 150],
];

/** Bebidas que cuentan como agua/líquido sin calorías relevantes (van al registro de agua). */
const PLAIN_LIQUIDS: [RegExp, string][] = [
  [/\bagua con gas\b|\bsoda\b/, 'Soda'],
  [/\bagua\b/, 'Agua'],
  [/\bterere\b/, 'Tereré'],
  [/\bmate cocido\b/, 'Mate cocido'],
  [/\bmates?\b(?! con leche)/, 'Mate'],
  [/\bte\b(?! con leche)|\binfusion\b|\bmanzanilla\b|\bboldo\b|\btilo\b/, 'Té / infusión'],
  [/\bcafe\b(?! con leche)(?!.*\bleche\b)/, 'Café'],
  [/\bcaldo\b/, 'Caldo'],
];

const CONT_WORD = '(botellitas?|botellas?|vasos?|tazas?|termos?|shakers?|latas?|jarras?|pavas?|mates|pocillos?|jarritos?|copas?)';

/**
 * Cantidad de líquido de un pedazo de texto. Devuelve null si no habla de una bebida medible.
 * "dos botellas de agua de 500 ml" → 1000 · "un termo de mate de 800 ml" → 800 · "tres vasos" → 600 ·
 * "medio litro" → 500 · "un litro y medio" → 1500.
 */
export function parseLiquidAmount(chunk: string): { ml: number; detail: string; rest: string } | null {
  const t = chunk.trim();
  // "un litro y medio (de agua)", "medio litro", "2 litros", "1.5 l", "750 ml"
  let m = t.match(new RegExp(`^(?:${NUM_RE}\\s+)?(litros?|l|lts?)\\b(\\s+y\\s+medio)?`));
  if (m && (m[1] || /^litro/.test(m[2]))) {
    const q = toNum(m[1]) ?? 1;
    const ml = Math.round((q + (m[3] ? 0.5 : 0)) * 1000);
    return { ml, detail: `${String(ml / 1000).replace('.', ',')} L`, rest: t.slice(m[0].length) };
  }
  m = t.match(/^(\d+(?:\.\d+)?)\s*(ml|cc)\b/);
  if (m) return { ml: Math.round(Number(m[1])), detail: `${m[1]} ml`, rest: t.slice(m[0].length) };
  // "dos botellas de agua de 500 ml", "un termo de 800 ml de mate", "tres vasos"
  m = t.match(new RegExp(`^(?:${NUM_RE}\\s+)?${CONT_WORD}\\b`));
  if (!m) return null;
  const count = toNum(m[1]) ?? 1;
  const cont = CONTAINERS.find(([re]) => re.test(m![2]));
  if (!cont) return null;
  const rest = t.slice(m[0].length);
  const cap = rest.match(/\bde\s+(\d+(?:\.\d+)?)\s*(ml|cc|l|litros?|lts?)\b|\bde\s+(medio|un|1)\s+litro\b/);
  let per = cont[2];
  if (cap) {
    if (cap[3]) per = cap[3] === 'medio' ? 500 : 1000;
    else per = /^l/.test(cap[2]) ? Number(cap[1]) * 1000 : Number(cap[1]);
  }
  const ml = Math.round(count * per);
  const plural = count === 1 ? cont[1] : `${cont[1]}s`;
  const detail = count === 1 ? `1 ${cont[1]} de ${per} ml` : `${String(count).replace('.', ',')} ${plural} × ${per} ml`;
  return { ml, detail, rest: rest.replace(cap?.[0] ?? '', ' ').replace(/\s+/g, ' ').trim() };
}

/** Bebida "sin calorías" del texto (Agua, Mate…) o null si es otra cosa (leche, gaseosa, batido…). */
export function plainLiquidLabel(text: string): string | null {
  return PLAIN_LIQUIDS.find(([re]) => re.test(text))?.[1] ?? null;
}

// ---------------------------------------------------------------------------
// Momentos del día
// ---------------------------------------------------------------------------

const STAGE_CUES: [RegExp, MealStage, string][] = [
  [/\b(?:a media manana|media manana|colacion|de colacion)\b/, 'snack', 'Colación'],
  [/\b(?:post ?entreno|despues de entrenar|despues del gimnasio|pre ?entreno|antes de entrenar|snack|picoteo|picotee|entre comidas)\b/, 'snack', 'Snack'],
  [/\b(?:a la manana|por la manana|en el desayuno|de desayuno|desayune|desayunamos|desayuno|desayunaste|al despertar|en ayunas)\b/, 'desayuno', 'Desayuno'],
  [/\b(?:al mediodia|al medio dia|en el almuerzo|de almuerzo|almorce|almorzamos|almorzo|almuerzo)\b/, 'almuerzo', 'Almuerzo'],
  [/\b(?:a la tarde|por la tarde|en la merienda|de merienda|merende|merendamos|merendo|merienda)\b/, 'merienda', 'Merienda'],
  [/\b(?:a la noche|por la noche|en la cena|de cena|cene|cenamos|ceno|cena|antes de dormir)\b/, 'cena', 'Cena'],
];

const STAGE_LABEL: Record<MealStage, string> = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', merienda: 'Merienda', cena: 'Cena', snack: 'Snack' };

function defaultStage(now: Date): MealStage {
  const h = now.getHours();
  if (h < 11) return 'desayuno';
  if (h < 15) return 'almuerzo';
  if (h < 19) return 'merienda';
  return 'cena';
}

const FILLER_RE = /^(?:y|e|mira|bueno|che|hoy|tambien|despues|luego|ademas|entonces|aparte|igual|nada|que|eh|este|ah|ya|mas tarde|al final|por ultimo|y despues|y luego|me|le|se|nos|lo)\b\s*/;
const VERB_RE = /^(?:comi|come|comio|comimos|tome|tomo|tomamos|bebi|bebio|me comi|me tome|me clave|me hice|me prepare|prepare|almorce|almorzo|cene|ceno|desayune|desayuno|merende|merendo|probe|pique|picotee|le di|se comio|se tomo|fue|hubo|un poco de|algo de)\b\s*/;

function stripLead(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 6; i++) {
    const next = out.replace(FILLER_RE, '').replace(VERB_RE, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Corta el texto en segmentos con su momento del día ("al mediodía …", "a la tarde …"). */
function segmentByStage(t: string, fallback: MealStage): { stage: MealStage; label: string; text: string }[] {
  type Cut = { at: number; end: number; stage: MealStage; label: string };
  const cuts: Cut[] = [];
  for (const [re, stage, label] of STAGE_CUES) {
    const g = new RegExp(re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(t))) {
      if (cuts.some((c) => m!.index < c.end && m!.index + m![0].length > c.at)) continue;
      cuts.push({ at: m.index, end: m.index + m[0].length, stage, label });
    }
  }
  cuts.sort((a, b) => a.at - b.at);
  const segs: { stage: MealStage; label: string; text: string }[] = [];
  if (!cuts.length) return [{ stage: fallback, label: STAGE_LABEL[fallback], text: t }];
  const head = t.slice(0, cuts[0].at);
  if (head.replace(/[\s,.;]/g, '')) segs.push({ stage: fallback, label: STAGE_LABEL[fallback], text: head });
  cuts.forEach((c, i) => segs.push({ stage: c.stage, label: c.label, text: t.slice(c.end, cuts[i + 1]?.at ?? t.length) }));
  return segs;
}

// ---------------------------------------------------------------------------
// Parser integral
// ---------------------------------------------------------------------------

const REPEAT_RE = /\b(?:lo mismo (?:de|que) ayer|igual que ayer|lo de ayer|repeti lo de ayer|como ayer)\b/;

export function parseFullDayConversationalLog(text: string, context: DayLogContext): DayLogParse {
  const original = text.trim();
  let t = normalizeDayText(original);
  const result: DayLogParse = { meals: [], liquids: [], sleepHours: null, steps: null, workouts: [], weightKg: null, mood: null, repeatYesterday: [], unknown: [] };
  if (!t) return result;
  const cut = (span: string) => {
    t = t.replace(span, ' , ');
  };

  const sleep = extractSleep(t);
  if (sleep) {
    result.sleepHours = sleep.hours;
    cut(sleep.span);
  }
  const steps = extractSteps(t);
  if (steps) {
    result.steps = steps.steps;
    cut(steps.span);
  }
  const weight = extractWeight(t);
  if (weight) {
    if (weight.kg != null) result.weightKg = weight.kg;
    else result.unknown.push(`${weight.span.trim()} (peso fuera de rango)`);
    cut(weight.span);
  }
  const wk = extractWorkouts(t);
  result.workouts = wk.workouts;
  wk.spans.forEach(cut);
  const mood = extractMood(t, original);
  if (mood) {
    result.mood = mood.mood;
    mood.spans.forEach(cut);
  }

  const pool = { foods: context.foods, recipes: context.recipes, catalog: context.catalog };
  const fallback = defaultStage(context.now ?? new Date());
  const byStage = new Map<string, ParsedMeal>();

  for (const seg of segmentByStage(t, fallback)) {
    if (REPEAT_RE.test(seg.text)) {
      if (!result.repeatYesterday.includes(seg.stage)) result.repeatYesterday.push(seg.stage);
      seg.text = seg.text.replace(REPEAT_RE, ' , ');
    }
    for (const rawChunk of seg.text.split(/\s*(?:[;]|\.(?!\d))\s*/)) {
      const body = stripLead(rawChunk.replace(/^[,\s]+|[,\s]+$/g, ''));
      if (!body || body.replace(/[\s,]/g, '').length < 2) continue;
      // Líquidos primero: cada pedazo separado por coma / "y" + cantidad / "y" + verbo ("…y tomé 3 vasos de agua").
      const parts = body.split(/\s*,\s*|\s+y\s+(?=(?:\d|un[ao]?\b|dos\b|tres\b|cuatro\b|cinco\b|medio\b|media\b|(?:me |se )?(?:tome|tomo|tomamos|bebi|bebio|comi|comio|comimos|pique|probe)\b))/);
      const foodParts: string[] = [];
      for (const p0 of parts) {
        const p = stripLead(p0);
        if (!p) continue;
        // "0 empanadas" / "cero vasos": cantidad nula, no se registra nada (antes sumaba 1 unidad).
        if (/^(?:0+(?:[.,]0+)?|cero)\s/.test(p)) continue;
        const liq = parseLiquidAmount(p);
        const plain = plainLiquidLabel(liq ? liq.rest || p : p);
        if (liq && plain) {
          result.liquids.push({ raw: p, label: plain, ml: liq.ml, detail: liq.detail });
          continue;
        }
        if (liq && !liq.rest.replace(/\b(?:de|del)\b/g, '').trim()) {
          // "tres vasos" sin decir de qué: agua.
          result.liquids.push({ raw: p, label: 'Agua', ml: liq.ml, detail: liq.detail });
          continue;
        }
        if (liq && liq.rest) {
          // Bebida con calorías ("un vaso de leche", "una lata de gaseosa", "un shaker de batido"): va como comida en ml.
          foodParts.push(`${liq.ml} ml de ${liq.rest.replace(/^(?:de|del)\s+/, '')}`);
          continue;
        }
        if (!liq && plain && /^(?:un|una|1)?\s*(?:agua|mate|te|cafe|soda)$/.test(p)) {
          // "tomé un café" / "un té": una taza.
          result.liquids.push({ raw: p, label: plain, ml: plain === 'Mate' ? 500 : 200, detail: plain === 'Mate' ? 'mate (estimado 500 ml)' : '1 taza de 200 ml' });
          continue;
        }
        foodParts.push(p);
      }
      if (!foodParts.length) continue;
      const items = resolveMealText(foodParts.join(', '), pool).filter((it) => {
        if (it.source !== 'sin-coincidencia') return true;
        const words = it.name.split(' ').filter((w) => w.length > 2);
        if (words.length) result.unknown.push(it.raw);
        return false;
      });
      if (!items.length) continue;
      const key = `${seg.stage}|${seg.label}`;
      const meal = byStage.get(key) ?? { stage: seg.stage, stageLabel: seg.label, items: [] };
      meal.items.push(...items);
      byStage.set(key, meal);
    }
  }
  result.meals = [...byStage.values()];
  return result;
}

/** Macros de una bebida en ml con un alimento de la base (para recalcular al editar). */
export const liquidMacros = (food: FoodItem, ml: number) => macrosFor(food, ml);

/** Resumen de una línea de lo detectado ("2 comidas · 1800 ml · 7,5 h de sueño…"). */
export function summarizeParse(p: DayLogParse): string {
  const bits: string[] = [];
  const items = p.meals.reduce((a, m) => a + m.items.length, 0);
  if (items) bits.push(`${items} ${items === 1 ? 'comida' : 'comidas'}`);
  const ml = p.liquids.reduce((a, l) => a + l.ml, 0);
  if (ml) bits.push(`${ml} ml de líquidos`);
  if (p.sleepHours != null) bits.push(`${String(p.sleepHours).replace('.', ',')} h de sueño`);
  if (p.steps != null) bits.push(`${p.steps.toLocaleString('es-AR')} pasos`);
  if (p.workouts.length) bits.push(p.workouts.map((w) => w.label).join(', '));
  if (p.weightKg != null) bits.push(`${String(p.weightKg).replace('.', ',')} kg`);
  if (p.mood) bits.push(p.mood.tags.join(', ').toLowerCase());
  return bits.join(' · ');
}

export const isEmptyParse = (p: DayLogParse) =>
  !p.meals.length && !p.liquids.length && p.sleepHours == null && p.steps == null && !p.workouts.length && p.weightKg == null && !p.mood && !p.repeatYesterday.length;

export { fuzzyMatchFood };
