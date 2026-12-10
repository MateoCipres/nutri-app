import type { EnergyLevel, MoodLevel } from '../../api/parse-log';
import { cleanText, inRange, LIMITS } from '../services/domainLimits';
import type { FoodItem, MealStage, SavedRecipe, Supplement, WellbeingFeeling, WorkoutActivityId } from '../types/nutrition';
import { supplementFoods } from '../services/supplementFoods';
import { foldMealsIntoCombos } from './comboFold';
import { decomposeDish, findSavedMeal, resolveMealText, type ResolvedItem, type FoodPool, fuzzyMatchFood } from './mealResolver';
import { macrosFor, splitPhrase } from './naturalLanguageParser';
import { breakClauses, parseLiquidMeasure } from './dictation';
import { editDistance, normalizeText } from './foodSearch';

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
  /** Hora elegida en la revisión ("HH:mm"); sin ella, la de siempre de esa comida. */
  time?: string;
  /** La hora la puso la persona: al cambiar de comida no se pisa. */
  timeTouched?: boolean;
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
  /** v12.2 (IA): ánimo y energía en la escala de la app, y la frase tal como se dijo ("se siente más o menos"). */
  level?: MoodLevel | null;
  energy?: EnergyLevel | null;
  spokenPhrase?: string | null;
  symptoms?: string | null;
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
  /** Remedios que dijo haber tomado ("la pastilla de la presión", "el losartán"). */
  medications: ParsedMedication[];
  /** Quién lo entendió: la IA del servidor (Nivel 1, semántico) o el parser offline (Nivel 2). */
  engine?: 'ia' | 'local';
  /** Por qué se usó el motor offline ("missing_key", "gemini_http_429", "timeout", "offline"…). */
  fallbackReason?: string;
}

export interface ParsedMedication {
  raw: string;
  name: string;
  /** Medicamento cargado en Perfil → Medicación (si se reconoció). */
  medicationId?: number;
  /** v12.2: dijo que tomó un remedio sin nombrarlo ("tomó este medicamento"): se confirma en la revisión. */
  generic?: boolean;
  /** Cuándo, si lo dijo ("ahora", "a la mañana"). */
  timeContext?: string | null;
  /** Casilla de la revisión: false = no guardar esta toma. */
  confirmed?: boolean;
}

export interface DayLogContext {
  foods: FoodItem[];
  recipes: SavedRecipe[];
  catalog?: FoodItem[];
  /** Para el momento por defecto cuando no se dice ("tomé un café" a las 17 h → merienda). */
  now?: Date;
  /** Medicación cargada (para reconocer "me tomé el losartán"). */
  medications?: { id?: number; name: string; active?: boolean }[];
  /** Nombres de lo registrado en los últimos 14 días (para mandarle a la IA lo que la persona come de verdad). */
  recentFoodNames?: string[];
  /** Suplementos cargados ("un scoop de la proteína que cargué"): se reconocen antes que el catálogo. */
  supplements?: Supplement[];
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
    .replace(/(\d)\s*(ml|cc|kg|hs|h|km|min|g|gr|grs|gramos)\b/g, '$1 $2')
    // "unos 200 g" / "unas 3 galletitas": el "unos" delante de un número no es otra cantidad.
    .replace(/\b(?:unos|unas)\s+(?=\d)/g, '')
    // "un litro y medio" / "2 litros y medio" → "1.5 litros" (así no se corta en la "y").
    // "un scoop y medio de avena" / "un scoop y un cuarto de Nestum" → "1.5 scoop" / "1.25 scoop" (no se corta en la "y").
    .replace(/\b(un|uno|una|dos|tres|\d+(?:\.\d+)?) (scoops?|medidas?|cucharadas?|cucharaditas?|tazas?|vasos?|rodajas?|fetas?|porciones?|unidades?) y (medio|media|un cuarto|cuarto)\b/g, (_m, n: string, u: string, fr: string) => `${(n === 'dos' ? 2 : n === 'tres' ? 3 : /^\d/.test(n) ? Number(n) : 1) + (fr.includes('cuarto') ? 0.25 : 0.5)} ${u}`)
    // "leche entera, aproximadamente 250 ml," → "250 ml de leche entera" (la cantidad suelta es de lo anterior, no agua).
    .replace(/(^|[,;:]|\bcon\b)\s*([a-z][a-z ]{2,40}?)\s*,\s*(?:aproximadamente|aprox|unos|unas|como|mas o menos|masomenos)?\s*(\d+(?:\.\d+)?) ?(ml|cc|g|gr|gramos)\b(?!\s*de\b)/g, (_m, pre: string, what: string, n: string, u: string) => `${pre} ${n} ${u} de ${what.trim()}`)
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

/** Bebidas que cuentan como agua/líquido sin calorías relevantes (van al registro de agua). */
const PLAIN_LIQUIDS: [RegExp, string][] = [
  [/\bagua con gas\b|\bsoda\b/, 'Soda'],
  [/\bagua\b/, 'Agua'],
  [/\bterere\b/, 'Tereré'],
  [/\bmate cocido\b/, 'Mate cocido'],
  [/\b(?:mates?|matecitos?)\b(?! con leche)/, 'Mate'],
  [/\bte\b(?! con leche)|\binfusion\b|\bmanzanilla\b|\bboldo\b|\btilo\b/, 'Té / infusión'],
  [/\bcafe\b(?! con leche)(?!.*\bleche\b)/, 'Café'],
  [/\bcaldo\b/, 'Caldo'],
];


/**
 * Cantidad de líquido de un pedazo de texto (ver dictation.parseLiquidMeasure). null si no habla de una bebida medible.
 * "dos botellas de agua de 500 ml" → 1000 · "un termo de mate de 800 ml" → 800 · "dos mates" → 200 · "tres vasos" → 600.
 */
export const parseLiquidAmount = parseLiquidMeasure;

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
  [/\b(?:a la manana|por la manana|en el desayuno|de desayuno|desayune|desayunamos|desayuno|desayunaste|desayunando|al despertar|en ayunas)\b/, 'desayuno', 'Desayuno'],
  [/\b(?:al mediodia|al medio dia|en el almuerzo|de almuerzo|almorce|almorzamos|almorzo|almorzando|almuerzo)\b/, 'almuerzo', 'Almuerzo'],
  [/\b(?:a la tarde|por la tarde|en la merienda|de merienda|merende|merendamos|merendo|merendando|merienda)\b/, 'merienda', 'Merienda'],
  [/\b(?:a la noche|por la noche|en la cena|de cena|cene|cenamos|ceno|cenando|cena|antes de dormir)\b/, 'cena', 'Cena'],
];

const STAGE_LABEL: Record<MealStage, string> = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', merienda: 'Merienda', cena: 'Cena', snack: 'Snack' };

export function defaultStage(now: Date): MealStage {
  const h = now.getHours();
  if (h < 11) return 'desayuno';
  if (h < 15) return 'almuerzo';
  if (h < 19) return 'merienda';
  return 'cena';
}

const FILLER_RE = /^(?:a eso|a esto|aproximadamente|y|e|mira|bueno|bien|che|hoy|tambien|despues|luego|ademas|entonces|aparte|igual|nada|que|eh|este|ah|ya|mas tarde|al final|por ultimo|y despues|y luego|me|le|se|nos|lo|como|ahi|alli|adentro|y ahi|recien|un poco de|algo de|mi mama|mi papa|mi abuela|mi abuelo|mi hijo|mi hija|mi esposa|mi esposo|mi marido|mi senora|mi viejo|mi vieja|el abuelo|la abuela)\b\s*/;
const VERB_RE = /^(?:comi|come|comio|comimos|comieron|tome|tomo|tomamos|tomaron|bebi|bebio|me comi|me tome|me clave|clave|baje|morfe|mande|devore|manduque|pedi|me pedi|me hice|me prepare|prepare|(?:se )?hizo(?=\s+(?:un|una|unos|unas|dos|tres|\d))|hice(?=\s+(?:un|una|unos|unas|dos|tres|\d))|agregue|agrego|sume|sumo|puse|meti|le agregue|le sume|le puse|le meti|almorce|almorze|almorse|almorzo|almorzamos|cene|ceno|cenamos|desayune|desayuno|desayunamos|merende|merendo|merendamos|probe|probo|pique|pico|picotee|le di|se comio|se tomo|fue|hubo|un poco de|algo de)\b\s*/;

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
  // "De snack comí…": la preposición suelta antes del momento no es una comida.
  if (head.replace(/\b(?:de|del|a|al|la|el|en|para|por|y|e|hoy|mira|bueno|bien|che|ahora|estoy|estaba|estamos|recien)\b/g, '').replace(/[\s,.;]/g, '')) segs.push({ stage: fallback, label: STAGE_LABEL[fallback], text: head });
  cuts.forEach((c, i) => segs.push({ stage: c.stage, label: c.label, text: t.slice(c.end, cuts[i + 1]?.at ?? t.length) }));
  return segs;
}

// ---------------------------------------------------------------------------
// Parser integral
// ---------------------------------------------------------------------------

/** Cláusulas que no hablan de comida: estados, trabajo, negaciones ("no pude", "nada"). */
const NOT_FOOD_RE = /^(?:no\s|nunca\b|estuve|estoy|estaba|estuvimos|tuve|tengo|tenia|hice|hago|pude|puedo|trabaj\w*|labure|laburo|el trabajo|la oficina|la facu|el colegio|la escuela|muy ocupad\w*|ocupad\w*|re ocupad\w*|cansad\w*|todo el dia|mucho trabajo|nada)\b/;

const REPEAT_RE = /\b(?:lo mismo (?:de|que) ayer|igual que ayer|lo de ayer|repeti lo de ayer|como ayer)\b/;

const MED_RE = /\b(?:pastillas?|pastillitas?|remedios?|medicacion|medicamentos?|pildoras?|comprimidos?|capsulas?|gotas|insulina|inhalador|jarabe)\b/;
/** Cláusulas que no dicen nada para registrar ("volví", "llegué a casa"). */
const JUNK_RE = /^(?:volvi|volvio|llegue|llego|sali|salio|me fui|se fue|fui|fue|estuve|estaba|despues|luego|ahi|nada|bueno|y|e|que|a casa|de vuelta|a la casa|al trabajo|a trabajar)(?:\s+(?:a casa|de vuelta|al trabajo|a trabajar|del trabajo|del gimnasio|a mi casa))?$/;

/** Medicamento cargado que se nombra ("losartan" → "Losartán 50 mg"), con un error de tipeo como mucho. */
export function matchLoadedMed(clause: string, meds: DayLogContext['medications']) {
  const words = clause.split(' ').filter((w) => w.length >= 4);
  for (const m of (meds ?? []).filter((x) => x.active !== false)) {
    const names = normalizeText(m.name).split(' ').filter((w) => w.length >= 4 && !/^\d/.test(w));
    if (words.some((w) => names.some((n) => n === w || (w.length >= 5 && editDistance(w, n, 1) <= 1)))) return m;
  }
  return null;
}

/**
 * "guardala como combinada Mi hamburguesa" / "agregalo a mis combinadas como Desayuno de siempre" → nombre de la
 * combinada y el texto sin ese pedido (para no leerlo como comida). Regla general: verbo guardar/agregar + combinada.
 */
export function extractSaveAsCombo(text: string): { name: string; rest: string } | null {
  const re = /\b(?:gu[aá]rd|agreg|anot)[a-záéíóú]*\s+(?:[^.;\n]{0,40}?\s)?(?:como|en|a)\s+(?:una\s+|mis?\s+|las\s+)?(?:comidas?\s+)?combinadas?\s*(?:como\s+|llamad[ao]\s+|:\s*)?["«“']?([^"»”'.,;\n]{2,60})["»”']?/i;
  const m = text.match(re);
  if (!m) return null;
  const name = m[1].trim().replace(/\s+/g, ' ');
  if (!name) return null;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), rest: `${text.slice(0, m.index)} ${text.slice(m.index! + m[0].length)}`.trim() };
}

/**
 * Topes de cordura sobre lo entendido (offline o por la IA): lo imposible no se inventa ni se recorta en silencio.
 * Pasa a "No entendí" con el motivo, para que la persona lo corrija en la revisión.
 */
export function sanitizeDayLog(p: DayLogParse): DayLogParse {
  const unknown = [...p.unknown];
  const note = (what: string) => unknown.push(cleanText(what, 140));
  const n = (v: number) => Math.round(v).toLocaleString('es-AR');
  const liquids = p.liquids.filter((l) => {
    if (inRange(l.ml, 'fluidMl')) return true;
    note(`${l.label}: ${Number.isFinite(l.ml) ? n(l.ml) : '?'} ml de una vez no es posible, revisá la cantidad`);
    return false;
  });
  const meals = foldMealsIntoCombos(p.meals)
    .map((m) => {
      const ok = m.items.filter((i) => {
        const bad = !Number.isFinite(i.grams) || i.grams < 0 || i.grams > LIMITS.entryGrams.max || !Number.isFinite(i.calories) || i.calories < 0 || i.calories > LIMITS.entryKcal.max;
        if (bad) note(`${i.name}: ${Number.isFinite(i.grams) ? n(i.grams) : '?'} g no es una porción posible, revisá la cantidad`);
        return !bad;
      });
      if (ok.length > LIMITS.mealItemsMax) note(`${m.stageLabel}: ${ok.length - LIMITS.mealItemsMax} cosas más quedaron afuera (máximo ${LIMITS.mealItemsMax} por comida)`);
      return { ...m, items: ok.slice(0, LIMITS.mealItemsMax) };
    })
    .filter((m) => m.items.length > 0);
  let { sleepHours, steps, weightKg } = p;
  if (sleepHours != null && !inRange(sleepHours, 'sleepHours')) {
    note(`Sueño de ${n(sleepHours)} h no es posible, revisalo`);
    sleepHours = null;
  }
  if (steps != null && !inRange(steps, 'steps')) {
    note(`${n(steps)} pasos no es posible, revisalo`);
    steps = null;
  }
  if (weightKg != null && !inRange(weightKg, 'weightKg')) {
    note(`Peso de ${n(weightKg)} kg no es posible, revisalo`);
    weightKg = null;
  }
  const workouts = p.workouts.filter((w) => {
    if (inRange(w.durationMin, 'workoutMin')) return true;
    note(`${w.label}: ${n(w.durationMin)} min no es posible, revisalo`);
    return false;
  });
  return { ...p, meals, liquids, sleepHours, steps, weightKg, workouts, unknown: unknown.map((u) => cleanText(u, 140)).filter(Boolean) };
}

export function parseFullDayConversationalLog(text: string, context: DayLogContext): DayLogParse {
  return sanitizeDayLog(parseFullDayRaw(text, context));
}

/**
 * Arreglos del dictado (rioplatense) ANTES de cortar la frase: marcas que el reconocimiento de voz rompe, fracciones de
 * scoop y el "batido con …" que sólo anuncia los ingredientes. Trabaja sobre texto normalizado (sin tildes).
 */
export function fixDictationPhonetics(t: string): string {
  return (
    t
      // "Hilex" / "Ilolay" + "más proteína" = una leche con más proteína (un solo alimento, nunca leche + whey).
      .replace(/\b(?:hilex|hilez|ilex|hilolay|ilolai|ilo lay|hilo lay|y lo lay)\b/g, 'ilolay')
      .replace(/\b(leche\s+)?ilolay\s+(?:mas\s+|\+\s*)?(?:proteinas?|pro)\b/g, (_m, l?: string) => `${l ?? ''}ilolay proteina`)
      // "X más proteína" pegado (sin cantidad en el medio) es el nombre del producto: no se corta en el "más".
      .replace(/\b([a-z]{3,})\s+(?:mas|\+)\s+(proteinas?)\b(?!\s+(?:en polvo|whey))/g, (m, w: string, p: string) => (/^(?:un|una|dos|tres|scoops?|medidas?|cucharadas?)$/.test(w) ? m : `${w} ${p}`))
      // "estum" / "nestun" = Nestum (cereal infantil).
      .replace(/\b(?:n?estum|nestun|nes tum)\b/g, 'nestum')
      // Fracciones de scoop: "un scoop de un cuarto de X" / "un cuarto de scoop de X" = 0,25 scoop.
      .replace(/\b(?:un|1) (?:scoop|medida) de (?:un|1) cuarto de\b/g, '0.25 scoop de')
      .replace(/\b(?:un|1) cuarto de (?:scoop|medida) de\b/g, '0.25 scoop de')
      .replace(/\b1\/4 (?:de )?(?:scoop|medida) de\b/g, '0.25 scoop de')
      .replace(/\bmedio (?:scoop|medida) de\b/g, '0.5 scoop de')
      .replace(/\b(?:un|1) (?:scoop|medida) y medio de\b/g, '1.5 scoop de')
      // Porciones dichas a la argentina: media pizza = 4 porciones, pizza entera = 8, un cuarto de helado = 250 g.
      .replace(/\b(?:una |1 )?media pizza\b/g, '4 porciones de pizza')
      .replace(/\b(?:una |1 )?pizza entera\b/g, '8 porciones de pizza')
      .replace(/\b(?:una |1 )?pizza (de [a-z ]+?) entera\b/g, '8 porciones de pizza $1')
      .replace(/\b(?:un|1) cuarto(?: de kilo| kilo| kg)? de helado\b|\b1\/4(?: de kilo| kilo| kg)? de helado\b/g, '250 g de helado')
      .replace(/\bmedio kilo de helado\b/g, '500 g de helado')
      .replace(/\b(?:un|1) helado de (una|1|dos|2|tres|3) bochas?\b/g, (_m, n: string) => `${n} bochas de helado`)
      .replace(/\bmedia docena de\b/g, '6')
      .replace(/\b(?:una|1) docena de\b/g, '12')
      // "avena en polvo" / "avena molida" = harina de avena (nunca leche en polvo).
      .replace(/\bavena (?:en polvo|molida)\b/g, 'harina de avena')
      // "me hice un batido con 250 ml de leche, …": el batido sólo anuncia los ingredientes que siguen.
      .replace(/\b(?:(?:me )?(?:hice|prepare)\s+)?(?:un|1)\s+(?:batido|licuado|shake|smoothie)\s+con\s+(?=(?:\d|un |una |dos |tres |medio |media ))/g, '')
  );
}

function parseFullDayRaw(text: string, context: DayLogContext): DayLogParse {
  const saveCombo = extractSaveAsCombo(text);
  const original = (saveCombo ? saveCombo.rest : text).trim();
  // Dictado continuo: se corta en cláusulas delante de cada verbo y de cada marcador de momento.
  let t = breakClauses(fixDictationPhonetics(normalizeDayText(original)));
  const result: DayLogParse = { meals: [], liquids: [], sleepHours: null, steps: null, workouts: [], weightKg: null, mood: null, repeatYesterday: [], unknown: [], medications: [], engine: 'local' };
  if (!t) return result;
  const cut = (span: string, replacement = ' , ') => {
    t = t.replace(span, replacement);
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
  // Lo que se come después de ir al gimnasio va a Snack (post entreno) hasta que se nombre otra comida.
  wk.spans.forEach((sp) => cut(sp, wk.workouts.some((w) => w.activity.startsWith('pesas')) ? ' , post entreno , ' : ' , '));
  const mood = extractMood(t, original);
  if (mood) {
    result.mood = mood.mood;
    mood.spans.forEach((sp) => cut(sp));
  }

  const pool = { foods: context.foods, recipes: context.recipes, catalog: context.catalog, supplements: supplementFoods(context.supplements) };
  const fallback = defaultStage(context.now ?? new Date());
  const byStage = new Map<string, ParsedMeal>();
  const pushItems = (stage: MealStage, label: string, all: ResolvedItem[]) => {
    // Basura (una "palabra" de 30 letras, sin vocales): se avisa abajo, no se ofrece como comida a elegir.
    const junk = (it: ResolvedItem) => !it.food && !it.ingredients && (/\S{26,}/.test(it.raw) || !/[aeiou]/.test(it.raw));
    // Lo no reconocido que es claramente otra cosa ("estuve muy ocupada", "el trabajo", "no pude hacer nada") no se
    // ofrece como comida a elegir: se descarta sin aviso.
    const notFood = (it: ResolvedItem) => !it.food && !it.ingredients && NOT_FOOD_RE.test(normalizeText(it.raw));
    all = all.filter((it) => !notFood(it));
    all.filter(junk).forEach((it) => result.unknown.push(it.raw));
    const items = all.filter((it) => !junk(it));
    if (!items.length) return;
    const key = `${stage}|${label}`;
    const meal = byStage.get(key) ?? { stage, stageLabel: label, items: [] };
    meal.items.push(...items);
    byStage.set(key, meal);
  };

  for (const seg of segmentByStage(t, fallback)) {
    if (REPEAT_RE.test(seg.text)) {
      if (!result.repeatYesterday.includes(seg.stage)) result.repeatYesterday.push(seg.stage);
      seg.text = seg.text.replace(REPEAT_RE, ' , ');
    }
    for (const rawClause of attachTrailingQty(joinDishToppings(seg.text.split(/\s*(?:[,;]|\.(?!\d))\s*/)))) {
      const clause = breakAfterQty(stripLead(rawClause.replace(/^[,\s]+|[,\s]+$/g, '')));
      if (!clause || clause.replace(/[\s,]/g, '').length < 2 || JUNK_RE.test(clause)) continue;

      // Remedios ("tomó la pastilla de la presión", "me tomé el losartán")
      const med = matchLoadedMed(clause, context.medications);
      if (med || MED_RE.test(clause)) {
        const name = med?.name ?? clause.replace(/^(?:la|el|las|los|mi|su|sus|mis)\s+/, '');
        if (!result.medications.some((x) => x.name === name)) result.medications.push({ raw: clause, name: capitalizeFirst(name), ...(med?.id != null ? { medicationId: med.id } : {}) });
        continue;
      }

      // Plato armado (hamburguesa, lomito, sándwich): la cláusula entera va al constructor, sin cortarla.
      if (isBuiltDish(clause)) {
        // "hamburguesa doble con papas": las papas fritas van aparte (no son un agregado del pan).
        const side = clause.match(/\s+(?:con|y|mas|e)\s+(?:unas\s+|una porcion de\s+)?(?:papas fritas|papas|fritas|papitas)$/);
        const dishText = side ? clause.slice(0, side.index) : clause;
        const combo = findSavedMeal(dishText, pool.recipes);
        const dish = combo ? null : decomposeDish(dishText, pool);
        pushItems(seg.stage, seg.label, dish ? [dish] : resolveMealText(dishText, pool));
        if (side) pushItems(seg.stage, seg.label, resolveMealText('1 porcion de papas fritas', pool));
        continue;
      }

      // Cada pedazo: "y" / "con" + cantidad separan ítems ("té con dos galletitas" → té | dos galletitas).
      let lastHead = '';
      for (const p0 of splitPhrase(clause)) {
        let p = postfixToPrefix(stripLead(p0));
        if (!p || JUNK_RE.test(p)) continue;
        // "dos empanadas de carne y una de jamón y queso": el "una de …" hereda el alimento anterior.
        const elided = p.match(/^(un|una|uno|dos|tres|cuatro|cinco|seis|\d+)\s+de\s+(.+)$/);
        if (elided && lastHead && !parseLiquidMeasure(p)) p = `${elided[1]} ${lastHead} de ${elided[2]}`;
        const head = p.match(/^(?:un|una|dos|tres|cuatro|cinco|seis|\d+)\s+([a-z]+?s?)\s+de\s/);
        lastHead = head && /^(empanadas?|porcion(?:es)?|pizzas?|tartas?|medialunas?|facturas?|sandwich(?:es)?|alfajor(?:es)?|tostados?)$/.test(head[1]) ? head[1] : '';
        // "un shaker de proteína (con agua)": 1 scoop de proteína + el agua como líquido, no 600 g de polvo.
        const shake = p.match(/^(?:un|1)?\s*(shaker|vaso|batido|licuado)\s+de\s+(?:proteina|whey)(?:\s+con\s+(agua|leche))?/);
        if (shake) {
          pushItems(seg.stage, seg.label, resolveMealText('1 scoop de whey protein', pool));
          const ml = shake[1] === 'shaker' ? 300 : 200;
          if (shake[2] === 'leche') pushItems(seg.stage, seg.label, resolveMealText(`${ml} ml de leche`, pool));
          else result.liquids.push({ raw: p, label: 'Agua', ml, detail: `${shake[1]} con agua · ${ml} ml` });
          continue;
        }
        // "0 empanadas" / "cero vasos": cantidad nula, no se registra nada.
        if (/^(?:0+(?:[.,]0+)?|cero)\s/.test(p)) continue;
        const liq = parseLiquidMeasure(p);
        const bev = liq ? liq.rest : p;
        const plain = plainLiquidLabel(bev || p);
        if (liq && plain && isPlainOnly(bev)) {
          result.liquids.push({ raw: p, label: plain, ml: liq.ml, detail: liq.detail });
          continue;
        }
        if (liq && !bev) {
          // "tres vasos" sin decir de qué: agua.
          result.liquids.push({ raw: p, label: 'Agua', ml: liq.ml, detail: liq.detail });
          continue;
        }
        if (liq && bev) {
          // Bebida con calorías ("un litro de leche", "una lata de gaseosa"): va como comida en ml.
          const asDrink = resolveMealText(`${liq.ml} ml de ${bev}`, pool);
          // "media taza de avena": la taza es medida casera de un sólido, no 100 ml de avena.
          const solid = asDrink.length === 1 && asDrink[0].food?.unitType === 'g' && !/\b(?:litros?|ml|cc)\b/.test(p);
          if (!solid) {
            pushItems(seg.stage, seg.label, asDrink.map((it) => (it.food ? it : { ...it, raw: p, name: p })));
            continue;
          }
        }
        if (plain && isPlainOnly(p.replace(/^(?:un|una|1)\s+/, ''))) {
          // "un té", "un café", "mate": una unidad (mate cebado = 100 ml, taza = 200 ml).
          const isMate = plain === 'Mate';
          result.liquids.push({ raw: p, label: plain, ml: isMate ? 100 : 200, detail: isMate ? '1 mate de 100 ml' : '1 taza de 200 ml' });
          continue;
        }
        pushItems(seg.stage, seg.label, resolveOrSplit(p, pool));
      }
    }
  }
  result.meals = [...byStage.values()];
  if (saveCombo) {
    // Se ofrece sobre la última comida reconocida antes del pedido.
    const last = [...result.meals].reverse().flatMap((m) => [...m.items].reverse()).find((i) => i.food || i.ingredients);
    if (last) Object.assign(last, { saveAsComboName: saveCombo.name, saveAsCombo: true });
  }
  return result;
}

const capitalizeFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * ", medio plato" / ", una porción" / ", un plato": la cantidad suelta es del alimento anterior ("arroz con atún, medio
 * plato" = medio plato de arroz con atún), nunca un ítem aparte.
 */
const QTY_ONLY_RE = /^(?:(un|una|uno|medio|media|dos|tres|cuatro|\d+(?:\.\d+)?)\s+)?(platos?|porcion(?:es)?|tazas?|cucharadas?|punados?|vasos?|rodajas?|fetas?|unidad(?:es)?)$/;
export function attachTrailingQty(clauses: string[]): string[] {
  const out: string[] = [];
  for (const raw of clauses) {
    const c = stripLead(raw.replace(/^[,\s]+|[,\s]+$/g, ''));
    const m = c.match(QTY_ONLY_RE);
    const prev = out.length ? stripLead(out[out.length - 1].replace(/^[,\s]+|[,\s]+$/g, '')) : '';
    if (m && prev && !/^(?:\d|un |una |unos |unas |dos |tres |medio |media )/.test(prev) && !parseLiquidMeasure(prev)) {
      out[out.length - 1] = `${m[1] ?? 'un'} ${m[2]} de ${prev}`;
      continue;
    }
    out.push(raw);
  }
  return out;
}

/** "bife de chorizo de 300 g con papas fritas": después de una cantidad en gramos, "con"/"y" empiezan otro ítem. */
const breakAfterQty = (s: string) => s.replace(/(\d+(?:\.\d+)? (?:g|gr|grs|gramos|ml|cc|kg))\s+(?:y|con|e)\s+/g, '$1, ');

/** "pechuga a la plancha 180 g" / "bife de chorizo de 300 g" → "180 g de pechuga a la plancha". */
const POSTFIX_RE = /^([a-z][a-z ]*?[a-z])\s+(?:de\s+)?(\d+(?:\.\d+)?) (g|gr|grs|gramos|ml|cc|kg)$/;
export function postfixToPrefix(p: string): string {
  const m = p.match(POSTFIX_RE);
  if (!m || /^(?:un|una|unos|unas|dos|tres|medio|media)\b/.test(m[1])) return p;
  return `${m[2]} ${m[3]} de ${m[1]}`;
}

const resolvedOk = (it: ResolvedItem) => !!(it.food || it.ingredients);

/**
 * "pechuga a la plancha y calabaza": si el pedazo entero no se reconoce, se prueba cortarlo en cada "y" (sin cantidad
 * delante). Sólo se corta si TODAS las partes se reconocen; si no, queda como estaba (nunca se inventa).
 */
function resolveOrSplit(p: string, pool: FoodPool, depth = 0): ResolvedItem[] {
  const whole = resolveMealText(p, pool);
  if (whole.every(resolvedOk) || depth > 2 || !/\s(?:y|e)\s/.test(p)) return whole;
  const parts = p.split(/\s+(?:y|e)\s+/);
  for (let i = 1; i < parts.length; i++) {
    const left = resolveMealText(postfixToPrefix(parts.slice(0, i).join(' y ')), pool);
    if (!left.every(resolvedOk)) continue;
    const right = resolveOrSplit(postfixToPrefix(parts.slice(i).join(' y ')), pool, depth + 1);
    if (right.every(resolvedOk)) return [...left, ...right];
  }
  return whole;
}

/**
 * "hamburguesa doble con tomate, lechuga, huevo, paleta y queso": las comas de la lista de ingredientes no cortan el
 * plato. Después de un plato armado con "con", se le pegan los pedazos que siguen mientras sean sólo ingredientes (sin
 * verbo, sin medida de bebida, sin remedio y cortos).
 */
function joinDishToppings(raw: string[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const r of raw) {
    const c = r.trim();
    const bare = c && stripLead(c) === c && !VERB_RE.test(c) && !MED_RE.test(c) && !parseLiquidMeasure(c) && !isPlainOnly(c) && c.split(/\s+/).length <= 4 && !/^(?:\d|un |una |dos |tres )/.test(c);
    if (open && bare) {
      out[out.length - 1] += `, ${c}`;
      continue;
    }
    out.push(r);
    const lead = stripLead(c);
    open = isBuiltDish(lead) && /\bcon\b/.test(lead);
  }
  return out;
}

/** ¿El pedazo es SÓLO la bebida sin calorías? ("agua", "mate", "té") — "té con leche" o "café con leche" no. */
export const isPlainOnly = (s: string) => /^(?:de\s+)?(?:agua(?: con gas| mineral| fria| caliente)?|soda|mates?|matecitos?|mate amargo|terere|mate cocido|te|tecito|te verde|te negro|infusion|manzanilla|boldo|tilo|cafe|cafecito|cafe solo|cafe negro|caldo)$/.test(s.trim());

export const isBuiltDish = (s: string) => /\b(?:hamburguesas?|lomitos?|sandwich|sanguche|sanguchito|sanguich|panchos?|hot ?dogs?|choripan(?:es)?|tostados?)\b/.test(s);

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
  !p.meals.length && !p.liquids.length && p.sleepHours == null && p.steps == null && !p.workouts.length && p.weightKg == null && !p.mood && !p.repeatYesterday.length && !(p.medications ?? []).length;

export { fuzzyMatchFood };
