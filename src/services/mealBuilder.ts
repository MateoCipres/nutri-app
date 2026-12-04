import type { BuilderPick, NutritionistPlan, PlanDish, PlanDishItem, PlanGroup, PlanMeal } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { guideLookup, guideSeasonings, moderationCondition, splitFoods } from './foodGuide';
import {
  GROUP_LABELS,
  METHOD_ORDER,
  capitalize,
  catalogName,
  classifyGroup,
  dishMethods,
  dishTip,
  inList,
  inferTags,
  isGenericLabel,
  isPlaceholder,
  isProhibited,
  lowerFirst,
  parseProhibited,
} from './planGenerator';
import { describeProcessing, processingFor } from './processing';

/**
 * Armador libre de comidas (modo Dieta Recetada): sólo los alimentos del plan activo. Nunca la base general de
 * alimentos ni el buscador: 🟢 "Mejor elección", 🟠 "Con moderación" sólo si la persona lo activó, 🔴 nunca.
 */

export interface BuilderFood {
  food: string;
  group: PlanGroup;
  /** Fila de la guía (o grupo) donde se muestra. */
  section: string;
  level: 'allowed' | 'moderation';
  /** Condición exacta del médico para lo "Con moderación". */
  condition?: string;
  /** Porción que indica el médico ("Porción chica, tamaño de la palma de la mano", "150 g"). */
  portion: string;
  grams?: number;
  ml?: number;
  seasoning?: boolean;
}

export interface BuilderSection {
  title: string;
  foods: BuilderFood[];
  /** 🔴 "Limitar o evitar" de esa fila: se muestran, nunca se pueden elegir. */
  avoid: string[];
}

const SEASONING_ROW = /condiment|sal\b|aderez|especia/;
const key = (s: string) => normalizeText(s).trim();

/** Gramos que el plan le da a ese alimento en alguna comida (el primero que lo nombre con cantidad). */
function planAmount(plan: NutritionistPlan, food: string): { grams?: number; ml?: number } {
  for (const m of plan.meals)
    for (const c of m.components) {
      if (!c.grams && !c.ml) continue;
      const names = [c.label, ...(c.options ?? [])].filter((x) => !isPlaceholder(x) && !isGenericLabel(x));
      if (inList(food, names) || (c.options ?? []).some((o) => key(o) === key(food))) return { ...(c.grams ? { grams: c.grams } : {}), ...(c.ml ? { ml: c.ml } : {}) };
    }
  return {};
}

function makeFood(plan: NutritionistPlan, food: string, section: string, level: BuilderFood['level'], condition?: string, seasoning = false): BuilderFood {
  const group: PlanGroup = seasoning ? 'otro' : classifyGroup(food);
  const amt = seasoning ? {} : planAmount(plan, food);
  const portion = seasoning
    ? 'A gusto, sin sal'
    : amt.ml
      ? `${amt.ml} ml`
      : amt.grams
        ? `${amt.grams} g`
        : (group === 'proteina' || group === 'legumbre') && plan.proteinPortion
          ? capitalize(plan.proteinPortion.replace(/\.$/, ''))
          : 'La porción que indica tu plan';
  return { food: capitalize(food.trim()), group, section, level, ...(condition ? { condition } : {}), portion, ...amt, ...(seasoning ? { seasoning: true } : {}) };
}

/** Alimentos que se pueden elegir, agrupados por la fila de la guía (o por grupo si el plan no tiene guía). */
export function builderFoods(plan: NutritionistPlan): BuilderSection[] {
  const prohibited = parseProhibited(plan.prohibited);
  const ok = (f: string) => !!f.trim() && !isPlaceholder(f) && !isProhibited(f, inferTags(f), prohibited) && guideLookup(plan, f)?.level !== 'avoid';
  const sections: BuilderSection[] = [];
  const seen = new Set<string>();
  const add = (sec: BuilderSection, f: BuilderFood) => {
    const k = `${f.seasoning ? 's' : 'f'}|${key(f.food)}`;
    if (seen.has(k)) return;
    seen.add(k);
    sec.foods.push(f);
  };

  if (plan.foodGuide?.length) {
    for (const g of plan.foodGuide) {
      if (SEASONING_ROW.test(key(g.group))) continue;
      const sec: BuilderSection = { title: g.group, foods: [], avoid: g.avoid.map((a) => a.food) };
      for (const f of g.allowed.flatMap(splitFoods)) if (ok(f)) add(sec, makeFood(plan, f, g.group, 'allowed'));
      if (plan.includeModeration)
        for (const m of g.conditionalOrModeration) for (const f of splitFoods(m.food)) if (ok(f)) add(sec, makeFood(plan, f, g.group, 'moderation', m.condition));
      if (sec.foods.length || sec.avoid.length) sections.push(sec);
    }
  } else {
    const pool = [
      ...(plan.allowed ?? []),
      ...plan.meals.flatMap((m) => m.components.flatMap((c) => (c.options?.length ? c.options : isGenericLabel(c.label) ? [] : [c.label]))),
    ];
    const byGroup = new Map<PlanGroup, BuilderSection>();
    for (const f of pool) {
      if (!ok(f)) continue;
      const g = classifyGroup(f);
      const title = g === 'otro' ? 'Otros de tu plan' : GROUP_LABELS[g];
      if (!byGroup.has(g)) byGroup.set(g, { title, foods: [], avoid: [] });
      add(byGroup.get(g)!, makeFood(plan, f, title, 'allowed'));
    }
    sections.push(...[...byGroup.values()].filter((s) => s.foods.length));
    if (plan.prohibited.length) sections.push({ title: 'Prohibidos por tu médico', foods: [], avoid: plan.prohibited });
  }

  const seasRow = plan.foodGuide?.find((g) => SEASONING_ROW.test(key(g.group)));
  const seas: BuilderSection = { title: 'Condimentos de tu guía', foods: [], avoid: seasRow?.avoid.map((a) => a.food) ?? [] };
  for (const s of guideSeasonings(plan)) if (ok(s)) add(seas, makeFood(plan, s, seas.title, 'allowed', undefined, true));
  if (seas.foods.length || seas.avoid.length) sections.push(seas);
  return sections;
}

/** Busca un alimento elegido entre los autorizados (exacto, sin tildes ni mayúsculas). */
export function findBuilderFood(plan: NutritionistPlan, food: string, sections = builderFoods(plan)): BuilderFood | undefined {
  const all = sections.flatMap((s) => s.foods);
  return all.find((f) => key(f.food) === key(food) && !f.seasoning) ?? all.find((f) => key(f.food) === key(food));
}

/**
 * Arma el plato con lo elegido. Rechaza cualquier alimento que no esté autorizado (aunque venga de un favorito viejo
 * o de un plan anterior). Los condimentos van aparte: los pasos usan sólo esos.
 */
export function buildCustomDish(plan: NutritionistPlan, meal: Pick<PlanMeal, 'id' | 'label' | 'time'>, picks: BuilderPick[]): PlanDish {
  const sections = builderFoods(plan);
  const items: PlanDishItem[] = [];
  const seasonings: string[] = [];
  for (const p of picks) {
    const f = findBuilderFood(plan, p.food, sections);
    if (!f) throw new Error(`"${p.food}" no está autorizado en tu plan: no se puede agregar.`);
    if (f.seasoning) {
      if (!seasonings.includes(f.food)) seasonings.push(f.food);
      continue;
    }
    if (items.some((i) => key(i.food) === key(f.food))) continue;
    const grams = p.grams && p.grams > 0 ? Math.round(p.grams) : f.grams;
    items.push({ group: f.group, label: f.section, food: f.food, ...(grams ? { grams } : {}), ...(f.ml ? { ml: f.ml } : {}) });
  }
  if (!items.length) throw new Error('Elegí al menos un alimento (los condimentos solos no son una comida).');
  const methods = dishMethods(plan, items);
  const method = METHOD_ORDER.find((m) => methods.includes(m)) ?? methods[0];
  const hasProt = items.some((i) => i.group === 'proteina');
  return {
    mealId: meal.id,
    mealLabel: meal.label,
    time: meal.time,
    name: catalogName(items, hasProt ? method : undefined, seasonings),
    items,
    tip: dishTip(plan),
    seed: 0,
    method,
    seasonings,
    custom: true,
  };
}

/** Avisos de procesamiento del médico para lo elegido ("Papa: hervir en abundante agua que se descarta"). */
export function builderAlerts(plan: NutritionistPlan, dish: Pick<PlanDish, 'items'>): string[] {
  const out: string[] = [];
  for (const i of dish.items) {
    const rule = processingFor(plan, i.food, i.group);
    const how = rule ? describeProcessing(rule) : '';
    const cond = moderationCondition({ ...plan, includeModeration: false }, i.food, i.group);
    if (how) out.push(`${i.food}: ${how}.`);
    else if (cond) out.push(`${i.food}: ${lowerFirst(cond.replace(/\.$/, ''))}.`);
  }
  if (plan.noAddedSalt || plan.sodiumMg) out.push('Sin sal agregada.');
  return [...new Set(out)];
}
