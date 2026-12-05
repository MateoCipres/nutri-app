import type { FoodGuideGroup, GuideAvoid, GuideModeration, NutrientRestriction, NutritionistPlan, PersonalIndications, PlanGroup, ProcessingRule } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { inList } from './foodMatch';
import { processingRulesFromText, ruleApplies } from './processing';

/**
 * Guías clínicas "matriciales" por grupo de alimentos (ej. enfermedad renal crónica): una tabla con 9 grupos y tres
 * columnas ("Mejor elección" / "Con moderación — Con cuidado" / "Limitar o evitar"), reglas generales arriba y el bloque
 * "Tus indicaciones personales" abajo. Todo se copia de la receta: nada se agrega.
 */

type Guide = Partial<Pick<NutritionistPlan, 'foodGuide' | 'allowedSeasonings' | 'includeModeration'>>;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/[,;\n]+/) : []);
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Separa un ítem de la tabla en alimentos: "papa/batata" → papa, batata; "quesos duros/fundidos" → quesos duros,
 * quesos fundidos; "aceite de oliva/girasol" → aceite de oliva, aceite de girasol. Nunca agrega palabras nuevas.
 */
export function splitFoods(item: string): string[] {
  const out: string[] = [];
  for (const chunk of item.split(/\s*[,;]\s*|\s+(?:y|o|u|e)\s+/)) {
    const parts = chunk.split('/').map((p) => p.trim()).filter(Boolean);
    if (!parts.length) continue;
    const first = parts[0].split(/\s+/);
    out.push(parts[0]);
    for (const p of parts.slice(1)) out.push(p.split(/\s+/).length === 1 && first.length > 1 ? [...first.slice(0, -1), p].join(' ') : p);
  }
  return [...new Set(out.map((x) => x.replace(/^(el|la|los|las)\s+/i, '').trim()).filter(Boolean))];
}

const SEASONING_GROUP = /condiment|sal\b|aderez|especia/;

/** Lee la tabla que devolvió Gemini ("guiaPorGrupos"). Una fila sin ningún alimento no se guarda. */
export function foodGuideFrom(v: unknown): FoodGuideGroup[] {
  const out: FoodGuideGroup[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const r = obj(x);
    const group = str(r.grupo) || str(r.group);
    const allowed = list(r.mejorEleccion ?? r.allowed).map(str).filter(Boolean);
    const conditionalOrModeration = list(r.conModeracion ?? r.conditionalOrModeration)
      .map((m): GuideModeration | null => {
        if (typeof m === 'string') {
          const [food, ...cond] = m.split(':');
          return food.trim() ? { food: food.trim(), condition: cond.join(':').trim() } : null;
        }
        const mm = obj(m);
        const food = str(mm.alimento) || str(mm.food);
        return food ? { food, condition: str(mm.condicion) || str(mm.condition) } : null;
      })
      .filter((m): m is GuideModeration => !!m);
    const avoid = list(r.evitar ?? r.avoid)
      .map((a): GuideAvoid | null => {
        if (typeof a === 'string') return a.trim() ? { food: a.trim() } : null;
        const aa = obj(a);
        const food = str(aa.alimento) || str(aa.food);
        const reason = str(aa.motivo) || str(aa.reason);
        return food ? { food, ...(reason ? { reason } : {}) } : null;
      })
      .filter((a): a is GuideAvoid => !!a);
    const note = str(r.nota) || str(r.note);
    if (!group || (!allowed.length && !conditionalOrModeration.length && !avoid.length)) continue;
    out.push({ group, allowed, conditionalOrModeration, avoid, ...(note ? { note } : {}) });
  }
  return out;
}

const restriction = (v: unknown): NutrientRestriction | undefined => {
  const t = plain(str(v));
  if (!t) return undefined;
  if (/sin restric|libre|no restring|normal|^no$/.test(t)) return 'sin-restriccion';
  if (/restring|limit|bajo|reducid|controlad|^si$|activa/.test(t)) return 'restringido';
  return undefined;
};

/** Bloque "Tus indicaciones personales" (impreso o a mano). */
export function personalFrom(v: unknown): PersonalIndications | undefined {
  const r = obj(v);
  const liquidsText = str(r.liquidos) || str(r.liquidsText);
  const potassium = restriction(r.potasio ?? r.potassium);
  const phosphorus = restriction(r.fosforo ?? r.phosphorus);
  const nextControl = str(r.proximoControl) || str(r.nextControl);
  const other = list(r.otras ?? r.other).map(str).filter(Boolean);
  const p: PersonalIndications = {
    ...(liquidsText ? { liquidsText } : {}),
    ...(potassium ? { potassium } : {}),
    ...(phosphorus ? { phosphorus } : {}),
    ...(nextControl ? { nextControl } : {}),
    ...(other.length ? { other } : {}),
  };
  return Object.keys(p).length ? p : undefined;
}

// ---------------------------------------------------------------------------
// Líquidos: meta mínima o tope máximo
// ---------------------------------------------------------------------------

/** "2 LITROS MINIMO" → 'min'; "máximo 1 litro" / "restringir a…" → 'max'; si el texto no lo dice, undefined. */
export function fluidDirection(text: string): 'min' | 'max' | undefined {
  const t = plain(text);
  if (/minim|al menos|como poco|no menos de|por lo menos|tomar (mas|abundante)/.test(t)) return 'min';
  if (/maxim|tope|no mas de|no superar|hasta|restring|limitar|no exceder/.test(t)) return 'max';
  return undefined;
}

/** Cantidad en ml de un texto ("2 LITROS", "1,5 l", "1500 ml"). */
export function fluidAmountMl(text: string): number | undefined {
  const m = /(\d+(?:[.,]\d+)?)\s*(litros?|lts?|l|ml|cc)\b/.exec(plain(text));
  if (!m) return undefined;
  const n = Number(m[1].replace(',', '.'));
  const ml = /^l/.test(m[2]) ? Math.round(n * 1000) : Math.round(n);
  return ml > 0 && ml < 10_000 ? ml : undefined;
}

/** Lo que mide el medidor de Hoy: meta mínima o tope máximo (planes viejos: tope). */
export function fluidGoal(plan: Pick<NutritionistPlan, 'maxLiquidsMl'> & Partial<Pick<NutritionistPlan, 'minLiquidsMl' | 'fluidTargetType'>>): { type: 'min' | 'max'; ml: number } | null {
  if (plan.fluidTargetType === 'min' && plan.minLiquidsMl) return { type: 'min', ml: plan.minLiquidsMl };
  if (plan.maxLiquidsMl) return { type: 'max', ml: plan.maxLiquidsMl };
  if (plan.minLiquidsMl) return { type: 'min', ml: plan.minLiquidsMl };
  return null;
}

// ---------------------------------------------------------------------------
// Consultas sobre la guía
// ---------------------------------------------------------------------------

const ruleOf = (foods: string[]): ProcessingRule => ({ foods });

/** ¿Este alimento cae en un ítem de la guía (por nombre o por grupo: "legumbres", "lácteos")? */
export const matchesGuideItem = (item: string, food: string, group?: PlanGroup) => ruleApplies(ruleOf(splitFoods(item)), food, group);

export const guideBest = (plan: Guide) => (plan.foodGuide ?? []).filter((g) => !SEASONING_GROUP.test(plain(g.group))).flatMap((g) => g.allowed.flatMap(splitFoods));
export const guideAvoid = (plan: Guide) => (plan.foodGuide ?? []).flatMap((g) => g.avoid.flatMap((a) => splitFoods(a.food)));
export const guideModerationFoods = (plan: Guide) => (plan.foodGuide ?? []).flatMap((g) => g.conditionalOrModeration.flatMap((m) => splitFoods(m.food)));

/** Condimentos permitidos: los de la receta y los de "Mejor elección" de la fila de sal / condimentos. */
export function guideSeasonings(plan: Guide): string[] {
  const fromRow = (plan.foodGuide ?? []).filter((g) => SEASONING_GROUP.test(plain(g.group))).flatMap((g) => g.allowed.flatMap(splitFoods));
  const all = [...(plan.allowedSeasonings ?? []), ...fromRow].map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  return all.filter((s) => !seen.has(normalizeText(s)) && seen.add(normalizeText(s)));
}

export type GuideLevel = 'allowed' | 'moderation' | 'avoid';
export interface GuideHit {
  level: GuideLevel;
  group: string;
  item: string;
  /** Condición (moderación) o motivo (evitar). */
  detail?: string;
  note?: string;
}

/**
 * Dónde figura un alimento en la tabla. Orden: "Limitar o evitar" → "Con moderación" → "Mejor elección".
 * Un alimento escrito por su nombre en "Mejor elección" gana sobre un grupo entero en "Con moderación".
 */
export function guideLookup(plan: Guide, food: string, group?: PlanGroup): GuideHit | null {
  const groups = plan.foodGuide ?? [];
  const byName = (item: string) => inList(food, splitFoods(item));
  for (const g of groups)
    for (const a of g.avoid) if (byName(a.food)) return { level: 'avoid', group: g.group, item: a.food, detail: a.reason, note: g.note };
  const best = groups.flatMap((g) => g.allowed.map((item) => ({ g, item }))).find(({ item }) => byName(item));
  for (const g of groups)
    for (const m of g.conditionalOrModeration)
      if (byName(m.food) || (!best && matchesGuideItem(m.food, food, group))) return { level: 'moderation', group: g.group, item: m.food, detail: m.condition, note: g.note };
  if (best) return { level: 'allowed', group: best.g.group, item: best.item, note: best.g.note };
  return null;
}

/** "Con moderación" que no se puede usar en un plato salvo que la persona lo active (includeModeration). */
export function isModerationOnly(plan: Guide, food: string, group?: PlanGroup): boolean {
  if (plan.includeModeration) return false;
  const hit = guideLookup(plan, food, group);
  return hit?.level === 'moderation';
}

/** Condición del médico para un alimento "Con moderación" (para el paso a paso cuando se incluye). */
export function moderationCondition(plan: Guide, food: string, group?: PlanGroup): string | undefined {
  const hit = guideLookup(plan, food, group);
  return hit?.level === 'moderation' && hit.detail ? hit.detail : undefined;
}

/**
 * Reglas de procesamiento que salen de las condiciones de la columna "Con moderación"
 * ("Legumbres: remojalas y descartá el agua de cocción" → remojo + hervir y tirar el agua, para legumbres).
 */
export function guideProcessingRules(guide: FoodGuideGroup[]): ProcessingRule[] {
  const out: ProcessingRule[] = [];
  for (const g of guide)
    for (const m of g.conditionalOrModeration) {
      if (!m.condition) continue;
      const foods = splitFoods(m.food);
      for (const r of processingRulesFromText(`${m.food}: ${m.condition.replace(/\.(?=\s|$)/g, ",")}`, foods)) out.push({ ...r, foods, text: `${m.food}: ${m.condition}` });
    }
  return out;
}

export const restrictionLabel = (r?: NutrientRestriction) => (r === 'restringido' ? 'restringido' : r === 'sin-restriccion' ? 'sin restricción' : undefined);
