import type { CookingMethod, NutritionistPlan, PlanGroup, ProcessingRule } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { FILLER, inList, rawWords } from './foodMatch';

/**
 * Procesamiento obligatorio indicado por el profesional (dieta renal / baja en potasio): pelar, quitar semillas, cortar
 * chico, remojar, hervir en abundante agua tirando el agua de cocción y segundo hervor.
 * Regla: sólo se aplica a los alimentos (o grupos) que nombra la indicación. Nunca se agrega por cuenta de KCALA.
 */

type Rules = Partial<Pick<NutritionistPlan, 'processingRules'>>;

const TUBERS = /papa|batata|mandioca|zanahoria|remolacha/;
/** "verduras", "carnes", "frutas"… escritos como grupo: abarcan a los alimentos de ese grupo del plan. */
const GROUP_WORDS: [RegExp, (food: string, group?: PlanGroup) => boolean][] = [
  [/^(verdura|vegetale?|hortaliza)$/, (t, g) => g === 'verdura' || TUBERS.test(t)],
  [/^tuberculo$/, (t) => /papa|batata|mandioca/.test(t)],
  [/^fruta$/, (_t, g) => g === 'fruta'],
  [/^legumbre$/, (t, g) => g === 'legumbre' || /lenteja|garbanzo|poroto|arveja/.test(t)],
  [/^carne$/, (_t, g) => g === 'proteina'],
  [/^lacteo$/, (t, g) => g === 'lacteo' || /leche|yogur|queso/.test(t)],
  [/^(cereale?|farinaceo)$/, (_t, g) => g === 'cereal'],
  [/^(pescado|marisco)$/, (t) => /pescado|merluza|abadejo|salmon|atun|lenguado|trucha|brotola|pejerrey|marisco/.test(t)],
];
const EXTRA_FILLER = new Set(['todas', 'todos', 'toda', 'cualquier']);

function groupMatcher(entry: string) {
  const ws = rawWords(entry).filter((w) => !FILLER.has(w) && !EXTRA_FILLER.has(w));
  if (ws.length !== 1) return null;
  const w = ws[0].replace(/s$/, '');
  return GROUP_WORDS.find(([re]) => re.test(w))?.[1] ?? null;
}

/** ¿La regla (por alimento o por grupo) alcanza a este alimento? */
export function ruleApplies(rule: ProcessingRule, food: string, group?: PlanGroup): boolean {
  const t = normalizeText(food);
  return rule.foods.some((entry) => {
    const g = groupMatcher(entry);
    return g ? g(t, group) : inList(food, [entry]);
  });
}

/** Alimentos que la regla nombra uno por uno (no grupos): están mencionados en la indicación. */
export const namedFoods = (rule: ProcessingRule) => rule.foods.filter((f) => f.trim() && !groupMatcher(f));

/** Todas las reglas que alcanzan a un alimento, sumadas en una sola. null = no requiere procesamiento especial. */
export function processingFor(plan: Rules, food: string, group?: PlanGroup): ProcessingRule | null {
  const hits = (plan.processingRules ?? []).filter((r) => ruleApplies(r, food, group));
  if (!hits.length) return null;
  const any = (k: keyof ProcessingRule) => hits.some((r) => r[k] === true);
  const hours = Math.max(0, ...hits.map((r) => r.soakHours ?? 0));
  const avoid = [...new Set(hits.flatMap((r) => r.avoidMethods ?? []))];
  const texts = [...new Set(hits.map((r) => r.text?.trim()).filter((x): x is string => !!x))];
  const merged: ProcessingRule = {
    foods: [...new Set(hits.flatMap((r) => r.foods))],
    ...(any('peel') ? { peel: true } : {}),
    ...(any('removeSeeds') ? { removeSeeds: true } : {}),
    ...(any('smallCuts') ? { smallCuts: true } : {}),
    ...(any('soak') ? { soak: true } : {}),
    ...(hours ? { soakHours: hours } : {}),
    ...(any('boilDiscard') || any('doubleBoil') ? { boilDiscard: true } : {}),
    ...(any('doubleBoil') ? { doubleBoil: true } : {}),
    ...(avoid.length ? { avoidMethods: avoid } : {}),
    ...(any('avoidMicrowave') ? { avoidMicrowave: true } : {}),
    ...(texts.length ? { text: texts.join(' ') } : {}),
  };
  return hasProcessing(merged) ? merged : null;
}

export const hasProcessing = (r: ProcessingRule) =>
  !!(r.peel || r.removeSeeds || r.smallCuts || r.soak || r.boilDiscard || r.doubleBoil || r.avoidMethods?.length || r.avoidMicrowave);

/** Cocciones que el profesional no permite para estos alimentos. */
export const forbiddenMethods = (rule: ProcessingRule): CookingMethod[] => [...new Set(rule.avoidMethods ?? [])];

const joinY = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : (xs[0] ?? ''));
const joinNi = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ni ${xs[xs.length - 1]}` : (xs[0] ?? ''));
const METHOD_NAME: Record<CookingMethod, string> = { hervido: 'hervido', 'a la plancha': 'a la plancha', 'al horno': 'al horno', 'al vapor': 'al vapor' };

function avoidList(rule: ProcessingRule): string[] {
  return [...forbiddenMethods(rule).filter((m) => m !== 'hervido').map((m) => METHOD_NAME[m]), ...(rule.avoidMicrowave ? ['en microondas'] : [])];
}

/**
 * Protocolo exacto, en pasos, para un alimento (f ya en minúscula, ej. "papa"). Sólo nombra el alimento y agua.
 * El orden es el de la indicación renal: pelar / semillas / cortar → remojo → hervir y tirar el agua → segundo hervor.
 */
export function processingSteps(rule: ProcessingRule, f: string, noSalt: boolean): string[] {
  const steps: string[] = [];
  const prep: string[] = [];
  if (rule.peel) prep.push(`pelá completamente ${f}`);
  if (rule.removeSeeds) prep.push(`quitá todas las semillas${rule.peel ? '' : ` de ${f}`}`);
  if (rule.smallCuts) prep.push(`cortá${rule.peel || rule.removeSeeds ? '' : ` ${f}`} en cubos chicos`);
  if (prep.length) {
    const s = joinY(prep);
    steps.push(`${s.charAt(0).toUpperCase()}${s.slice(1)} (indicación de tu médico).`);
  }
  if (rule.soak) steps.push(`Dejá ${f} en remojo en abundante agua${rule.soakHours ? ` durante ${rule.soakHours} horas` : ''}, como indica tu receta, y tirá esa agua.`);
  const water = noSalt ? 'abundante agua sin sal' : 'abundante agua';
  if (rule.boilDiscard) {
    steps.push(`Herví ${f} en ${water} hasta ablandar.`);
    steps.push('Tirá TODA el agua de cocción: no la reutilices (no sirve para sopas, salsas, purés ni caldos).');
  }
  if (rule.doubleBoil) steps.push(`Volvé a hervir ${f} en agua limpia${noSalt ? ' sin sal' : ''} y tirá también esa agua.`);
  const avoid = avoidList(rule);
  if (avoid.length) steps.push(`No cocines ${f} ${joinNi(avoid)}: tu médico pide ${rule.boilDiscard ? 'hervirlo y tirar el agua' : 'este procesamiento'}.`);
  return steps;
}

/** "pelado, cortado chico, hervido en abundante agua y descartando el agua de cocción" (para el semáforo). */
export function describeProcessing(rule: ProcessingRule): string {
  const parts: string[] = [];
  if (rule.peel) parts.push('pelado');
  if (rule.removeSeeds) parts.push('sin semillas');
  if (rule.smallCuts) parts.push('cortado chico');
  if (rule.soak) parts.push(`con remojo previo${rule.soakHours ? ` de ${rule.soakHours} horas` : ''} (tirando esa agua)`);
  if (rule.boilDiscard) parts.push('hervido en abundante agua y descartando el agua de cocción');
  if (rule.doubleBoil) parts.push('con un segundo hervor en agua limpia (también descartada)');
  return parts.join(', ');
}

/** Lo que falta avisar de una regla: lo que no se puede hacer. */
export function processingWarnings(rule: ProcessingRule): string[] {
  const out: string[] = [];
  const avoid = avoidList(rule);
  if (avoid.length) out.push(`Nunca ${joinNi(avoid)}.`);
  if (rule.boilDiscard) out.push('No reutilices el agua de cocción para sopas, salsas, purés ni caldos.');
  return out;
}

/** Etiqueta visible de una comida: "⚠️ Requiere procesamiento especial (descartar agua de cocción / pelar y quitar semillas)". */
export function processingAlert(plan: Rules, items: { food: string; group?: PlanGroup }[]): { label: string; foods: string[] } | null {
  const hits = items.map((i) => [i.food, processingFor(plan, i.food, i.group)] as const).filter((x): x is readonly [string, ProcessingRule] => !!x[1]);
  if (!hits.length) return null;
  const has = (k: keyof ProcessingRule) => hits.some(([, r]) => r[k] === true);
  const parts: string[] = [];
  if (has('boilDiscard')) parts.push('descartar agua de cocción');
  if (has('doubleBoil')) parts.push('doble hervor');
  if (has('peel') && has('removeSeeds')) parts.push('pelar y quitar semillas');
  else if (has('peel')) parts.push('pelar');
  else if (has('removeSeeds')) parts.push('quitar semillas');
  if (has('smallCuts')) parts.push('cortar chico');
  if (has('soak')) parts.push('remojo previo');
  if (!parts.length) parts.push('sin las cocciones que prohíbe tu médico');
  return { label: `⚠️ Requiere procesamiento especial (${parts.join(' / ')})`, foods: hits.map(([f]) => f) };
}

/** ¿Los pasos que escribió el profesional ya cubren el protocolo? (si no, KCALA lo antepone, nunca lo omite). */
export function stepsCoverProcessing(steps: string[], rule: ProcessingRule): boolean {
  const t = normalizeText(steps.join(' '));
  if (rule.peel && !/pel/.test(t)) return false;
  if (rule.removeSeeds && !/semilla/.test(t)) return false;
  if (rule.soak && !/remoj/.test(t)) return false;
  if (rule.boilDiscard && !(/herv/.test(t) && /(descart|tir|desech)[a-z]* [a-z ]{0,20}agua/.test(t))) return false;
  if (rule.doubleBoil && !/(segundo hervor|dos hervores|doble (coccion|hervor)|volver a hervir|volve a hervir|hervir nuevamente|herv[a-z]* de nuevo)/.test(t)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Lectura de la indicación
// ---------------------------------------------------------------------------

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const asBool = (v: unknown) => v === true || v === 'true' || v === 'si' || v === 'sí';

/** Reglas de la respuesta de Gemini ("procesamiento": [...]). Sólo se aceptan si nombran al menos un alimento. */
export function processingRulesFrom(v: unknown): ProcessingRule[] {
  const out: ProcessingRule[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const foods = (Array.isArray(r.alimentos) ? r.alimentos : typeof r.alimentos === 'string' ? r.alimentos.split(/,|;|\sy\s/) : [])
      .map((f) => (typeof f === 'string' ? f.trim() : ''))
      .filter(Boolean);
    if (!foods.length) continue;
    const text = typeof r.texto === 'string' ? r.texto.trim() : '';
    const hours = typeof r.horasRemojo === 'number' && r.horasRemojo > 0 && r.horasRemojo < 72 ? Math.round(r.horasRemojo) : undefined;
    const avoidText = (Array.isArray(r.evitarCoccion) ? r.evitarCoccion : []).map((m) => (typeof m === 'string' ? plain(m) : '')).join(' ');
    const avoidMethods = methodsIn(avoidText);
    const rule: ProcessingRule = {
      foods,
      ...(asBool(r.pelar) ? { peel: true } : {}),
      ...(asBool(r.quitarSemillas) ? { removeSeeds: true } : {}),
      ...(asBool(r.cortesChicos) ? { smallCuts: true } : {}),
      ...(asBool(r.remojo) ? { soak: true } : {}),
      ...(hours && asBool(r.remojo) ? { soakHours: hours } : {}),
      ...(asBool(r.hervirDescartarAgua) || asBool(r.dobleHervor) ? { boilDiscard: true } : {}),
      ...(asBool(r.dobleHervor) ? { doubleBoil: true } : {}),
      ...(avoidMethods.length ? { avoidMethods } : {}),
      ...(/microondas/.test(avoidText) ? { avoidMicrowave: true } : {}),
      ...(text ? { text } : {}),
    };
    // Una frase de la indicación completa lo que Gemini no marcó.
    const merged = text ? mergeFlags(rule, flagsFrom(plain(text))) : rule;
    if (hasProcessing(merged)) out.push(merged);
  }
  return out;
}

function methodsIn(t: string): CookingMethod[] {
  const out: CookingMethod[] = [];
  if (/vapor/.test(t)) out.push('al vapor');
  if (/horno/.test(t)) out.push('al horno');
  if (/plancha|grill/.test(t)) out.push('a la plancha');
  return out;
}

type Flags = Omit<ProcessingRule, 'foods' | 'text'>;
function flagsFrom(t: string): Flags {
  const f: Flags = {};
  if (/\bpelad|\bpelar|\bpelen|sin (piel|cascara)|quitar (la )?(piel|cascara)|retirar (la )?(piel|cascara)/.test(t)) f.peel = true;
  if (/semilla/.test(t)) f.removeSeeds = true;
  if (/(trozos|cubos|pedazos|cortes|cortad[oa]s?|cortar)[a-z ]{0,15}(chic|pequen)|(chic|pequen)[a-z]* (trozos|cubos|pedazos)/.test(t)) f.smallCuts = true;
  const soak = /remoj/.test(t);
  if (soak) {
    f.soak = true;
    const h = /(\d+)\s*(h|hs|horas)\b/.exec(t);
    if (h && Number(h[1]) < 72) f.soakHours = Number(h[1]);
  }
  if (/(descart|tirar|desech|eliminar|no (usar|utilizar|reutilizar|aprovechar))[a-z ]{0,25}agua|agua de (la )?coccion|herv[a-z]* en abundante agua/.test(t)) f.boilDiscard = true;
  if (/(doble (coccion|hervor)|dos hervores|segundo hervor|hervir dos veces|volver a hervir|hervir nuevamente|nuevamente en agua limpia)/.test(t)) {
    f.doubleBoil = true;
    f.boilDiscard = true;
  }
  const avoidPart = /(evitar|no (usar|cocinar|utilizar)|prohibid[oa]s?|nunca)([^.;]*)/.exec(t);
  if (avoidPart) {
    const ms = methodsIn(avoidPart[3]);
    if (ms.length) f.avoidMethods = ms;
    if (/microondas/.test(avoidPart[3])) f.avoidMicrowave = true;
  }
  return f;
}

function mergeFlags(rule: ProcessingRule, f: Flags): ProcessingRule {
  const out: ProcessingRule = { ...rule };
  for (const k of ['peel', 'removeSeeds', 'smallCuts', 'soak', 'boilDiscard', 'doubleBoil', 'avoidMicrowave'] as const) if (f[k]) out[k] = true;
  if (f.soakHours && !out.soakHours) out.soakHours = f.soakHours;
  if (f.avoidMethods?.length) out.avoidMethods = [...new Set([...(out.avoidMethods ?? []), ...f.avoidMethods])];
  return out;
}

/** Palabras de alimentos que suelen llevar procesamiento en una dieta renal (sólo para RECONOCER lo que escribió el profesional). */
const KNOWN = [
  'papas', 'papa', 'batatas', 'batata', 'mandioca', 'zanahorias', 'zanahoria', 'tomates', 'tomate', 'acelga', 'espinaca', 'zapallo', 'calabaza',
  'remolacha', 'zapallitos', 'zapallito', 'chauchas', 'brocoli', 'coliflor', 'legumbres', 'lentejas', 'porotos', 'garbanzos', 'arvejas', 'carnes', 'carne',
  'pollo', 'pescado', 'manzanas', 'manzana', 'peras', 'pera', 'duraznos', 'durazno', 'verduras', 'vegetales', 'hortalizas', 'frutas', 'tuberculos',
];

/**
 * Reglas escritas en un párrafo ("Papas y batatas: pelar, cortar en cubos chicos, hervir en abundante agua y descartar el
 * agua; repetir con agua limpia"). Cada oración con una técnica y al menos un alimento nombrado da una regla.
 */
export function processingRulesFromText(text: string, vocabulary: string[] = []): ProcessingRule[] {
  const out: ProcessingRule[] = [];
  const vocab = [...new Set([...vocabulary.map((v) => plain(v).trim()).filter(Boolean), ...KNOWN])].sort((a, b) => b.length - a.length);
  for (const raw of text.split(/[.\n]+/)) {
    const t = plain(raw).trim();
    if (!t) continue;
    const f = flagsFrom(t);
    if (!hasProcessing({ foods: [], ...f })) continue;
    // Los métodos a evitar no alcanzan solos para una regla por alimento si la oración no los ata a un alimento.
    let rest = ` ${t} `;
    const foods: string[] = [];
    for (const v of vocab) {
      const re = new RegExp(`(^|[^a-z])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[^a-z]|$)`);
      if (re.test(rest)) {
        foods.push(v);
        rest = rest.replace(re, '$1 ');
      }
    }
    if (!foods.length) continue;
    out.push({ foods, ...f, text: raw.trim() });
  }
  return out;
}

/** ¿La oración es una regla de procesamiento (para no tomarla como límite de cocción de TODO el plan)? */
export const isProcessingSentence = (sentence: string) => hasProcessing({ foods: [], ...flagsFrom(plain(sentence)) }) && /(remoj|semilla|descart|agua limpia|volver a hervir|hervir nuevamente|tirar[a-z ]{0,10}agua|desech|doble|segundo hervor|abundante agua|pelad|pelar)/.test(plain(sentence));
