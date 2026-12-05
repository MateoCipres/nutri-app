import type { ClinicalExtra, DayBalanceStatus, NutritionistPlan, PlanDay, PlanDish, PlanGroup } from '../types/nutrition';
import { normalizeText } from '../utils/foodSearch';
import { canEatPhrase, isHighSodiumText, phraseResultFrom, type PhrasePart, type PhraseResult, type SafetyStatus } from './clinicalTools';
import { fluidGoal, guideLookup } from './foodGuide';
import { classifyGroup, isPlaceholder, joinY } from './planGenerator';

/**
 * Balance clínico del día: suma TODO lo del día (platos del plan, platos armados y lo cargado a mano) y lo compara con
 * los topes del médico. Los topes salen sólo de la indicación cargada (números escritos en la guía, las reglas o las
 * comidas del plan); si el médico no puso un número, no se inventa uno.
 */

export type RubroId = 'proteina' | 'lacteo' | 'fruta' | 'verdura' | 'cereal' | 'sal' | 'potasio' | 'liquidos' | 'evitar' | 'fuera-guia';
export type RubroLevel = 'ok' | 'full' | 'over' | 'off-guide';

export interface BalanceItem {
  name: string;
  text: string;
  group: PlanGroup;
  qty: number;
  mealLabel: string;
  status: SafetyStatus;
  /** Ya comido (o registrado como comido); si no, planificado. */
  eaten: boolean;
  source: 'plan' | 'libre';
  potassium: boolean;
  salty: boolean;
}

export interface BalanceRubro {
  id: RubroId;
  label: string;
  count: number;
  limit?: number;
  level: RubroLevel;
  message: string;
  /** Qué comidas lo causaron ("Almuerzo: pollo sin piel"). */
  causes: string[];
  /** De dónde sale el tope ("tu guía: hasta 1 porción por día"). */
  basis?: string;
}

export interface DayBalance {
  status: DayBalanceStatus;
  title: string;
  rubros: BalanceRubro[];
}

export type BalanceScope = 'dia' | 'comido';

const LABELS: Record<RubroId, string> = {
  proteina: 'Proteínas',
  lacteo: 'Lácteos',
  fruta: 'Frutas',
  verdura: 'Verduras',
  cereal: 'Cereales y pan',
  sal: 'Sal/Sodio',
  potasio: 'Alimentos con potasio',
  liquidos: 'Líquidos',
  evitar: 'Limitar o evitar',
  'fuera-guia': 'Fuera de la guía',
};

const GROUP_RUBRO: Partial<Record<PlanGroup, RubroId>> = { proteina: 'proteina', huevo: 'proteina', legumbre: 'proteina', lacteo: 'lacteo', fruta: 'fruta', verdura: 'verdura', cereal: 'cereal', pan: 'cereal' };
export const rubroOfGroup = (g: PlanGroup): RubroId | undefined => GROUP_RUBRO[g];

const NUM = '(\\d+|un|una|uno|dos|tres|cuatro|cinco)';
const NUM_WORDS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUM_WORDS[w]);

/** Topes escritos en un texto del médico: "hasta 1 porción por día" → perDay 1; "1 por vez" → perServing 1. */
export function parseLimits(text: string): { perDay?: number; perServing?: number } {
  const t = normalizeText(text);
  const day = t.match(new RegExp(`${NUM}(?: [a-z]+){0,2} (?:por|al) dia`));
  const serving = t.match(new RegExp(`${NUM}(?: [a-z]+){0,2} (?:por vez|por comida|por toma|cada vez)`));
  return { ...(day ? { perDay: toNum(day[1]) } : {}), ...(serving ? { perServing: toNum(serving[1]) } : {}) };
}

function rowRubro(name: string): RubroId | undefined {
  const t = normalizeText(name);
  if (/carne|pescad|pollo|proteina/.test(t)) return 'proteina';
  if (/lacte|leche|yogur|queso/.test(t)) return 'lacteo';
  if (/fruta/.test(t)) return 'fruta';
  if (/verdur|hortaliz/.test(t)) return 'verdura';
  if (/cereal|\bpan\b|pasta|harina/.test(t)) return 'cereal';
  return undefined;
}

export interface RubroLimit {
  perDay?: number;
  perServing?: number;
  /** El grupo es "Con moderación" sin número: se avisa al usarlo, nunca se marca exceso. */
  moderation?: boolean;
  basis?: string;
}

const RULE_WORDS: Partial<Record<RubroId, RegExp>> = { proteina: /carne|proteina|pollo|pescado/, lacteo: /lacte|leche|yogur/, fruta: /fruta/ };

/** Topes diarios por rubro, sólo con lo que figura en el plan del médico. */
export function dailyLimits(plan: NutritionistPlan): Map<RubroId, RubroLimit> {
  const out = new Map<RubroId, RubroLimit>();
  const take = (rid: RubroId, text: string, basis: string) => {
    const l = parseLimits(text);
    if (l.perDay == null && l.perServing == null) return;
    const cur = out.get(rid) ?? {};
    out.set(rid, {
      ...cur,
      ...(l.perDay != null && (cur.perDay == null || l.perDay < cur.perDay) ? { perDay: l.perDay, basis } : {}),
      ...(l.perServing != null && (cur.perServing == null || l.perServing < cur.perServing) ? { perServing: l.perServing } : {}),
      ...(cur.basis || l.perDay == null ? {} : { basis }),
    });
  };
  for (const g of plan.foodGuide ?? []) {
    const rid = rowRubro(g.group);
    if (!rid) continue;
    if (g.note) take(rid, g.note, `tu guía: ${g.note}`);
    for (const m of g.conditionalOrModeration) {
      take(rid, m.condition, `tu guía: ${m.food} ${m.condition}`);
      // "Lácteos: con moderación" sin número: se avisa, sin inventar un tope.
      if (rowRubro(m.food) === rid && !out.get(rid)?.perDay) out.set(rid, { ...out.get(rid), moderation: true, basis: `tu guía: ${m.food} con moderación` });
    }
  }
  for (const [rid, re] of Object.entries(RULE_WORDS) as [RubroId, RegExp][])
    for (const r of plan.generalRules ?? []) if (re.test(normalizeText(r))) take(rid, r, `indicación: ${r}`);
  if (plan.proteinPortion) take('proteina', plan.proteinPortion, `porción de tu guía: ${plan.proteinPortion}`);
  // Sin número escrito: lo que trae el plan de comidas (ej. proteína en almuerzo y cena = 2 por día).
  for (const rid of ['proteina', 'lacteo'] as RubroId[]) {
    if (out.get(rid)?.perDay != null) continue;
    const n = plan.meals.reduce((a, m) => a + m.components.filter((c) => rubroOfGroup(c.group) === rid && !isPlaceholder(c.label)).length, 0);
    if (n > 0) out.set(rid, { ...out.get(rid), perDay: n, moderation: false, basis: `las comidas de tu plan (${n} por día)` });
  }
  return out;
}

const POTASSIUM = /potasio/;
const SODIUM = /sodio|\bsal\b/;

function potassiumTexts(plan: NutritionistPlan): string[] {
  return (plan.foodGuide ?? []).flatMap((g) => [...g.conditionalOrModeration.map((m) => `${m.food} ${m.condition}`), ...g.avoid.map((a) => `${a.food} ${a.reason ?? ''}`)]).filter((t) => POTASSIUM.test(normalizeText(t)));
}

function flags(plan: NutritionistPlan, text: string, status: SafetyStatus): { potassium: boolean; salty: boolean } {
  const hit = plan.foodGuide?.length ? guideLookup(plan, text, classifyGroup(text)) : null;
  const why = normalizeText(`${hit?.item ?? ''} ${hit?.level !== 'allowed' ? (hit?.detail ?? '') : ''}`);
  const potassium = !!hit && hit.level !== 'allowed' && POTASSIUM.test(why);
  const salty = isHighSodiumText(text) || (status === 'prohibido' && hit?.level === 'avoid' && SODIUM.test(why));
  return { potassium, salty };
}

function partItem(plan: NutritionistPlan, p: PhrasePart, mealLabel: string, eaten: boolean, source: BalanceItem['source']): BalanceItem {
  return { name: p.label, text: p.text, group: classifyGroup(p.text), qty: p.qty, mealLabel, status: p.status, eaten, source, ...flags(plan, p.text, p.status) };
}

/** Todo lo del día como ítems: los platos (salvo la colación salteada) y lo cargado a mano. */
export function dayItems(plan: NutritionistPlan, dishes: PlanDish[], extras: ClinicalExtra[]): BalanceItem[] {
  const out: BalanceItem[] = [];
  // Lo que se comió de verdad en una comida (carga libre) reemplaza a lo que el plan proponía para esa comida, grupo por
  // grupo: "almorzó pollo con arroz" no suma además el pescado propuesto (v12.1: evita un falso "supera el límite").
  const replaced = new Map<string, Set<string>>();
  const extraParts = extras.map((e) => ({ e, parts: canEatPhrase(e.text, plan)?.parts ?? [] }));
  for (const { e, parts } of extraParts) {
    if (e.planned) continue;
    const set = replaced.get(e.mealId) ?? new Set<string>();
    for (const p of parts) set.add(classifyGroup(p.text));
    replaced.set(e.mealId, set);
  }
  for (const d of dishes) {
    if (d.skipped) continue;
    for (const i of d.items ?? []) {
      if (i.group === 'aceite' || !i.food.trim() || isPlaceholder(i.food)) continue;
      if (!d.eatenAt && replaced.get(d.mealId)?.has(i.group)) continue;
      const part = canEatPhrase(i.food, plan)?.parts[0];
      const status: SafetyStatus = part?.status ?? 'permitido';
      out.push({ name: i.food, text: i.food, group: i.group, qty: 1, mealLabel: d.mealLabel.replace(/\s*\(.*\)/, ''), status, eaten: !!d.eatenAt, source: 'plan', ...flags(plan, i.food, status) });
    }
  }
  for (const { e, parts } of extraParts) for (const p of parts) out.push(partItem(plan, p, e.mealLabel.replace(/\s*\(.*\)/, ''), !e.planned, 'libre'));
  return out;
}

const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','));
const cause = (i: BalanceItem) => `${i.mealLabel}: ${i.name.toLowerCase()}${i.qty !== 1 ? ` ×${fmtQty(i.qty)}` : ''}`;

/** Balance del día: por rubro (🟢 dentro, 🟠 cupo cubierto, 🔴 supera, 🟡 fuera de la guía) y el estado del día. */
export function dayBalance(plan: NutritionistPlan, items: BalanceItem[], opts: { scope?: BalanceScope; fluidsMl?: number } = {}): DayBalance {
  const sel = opts.scope === 'comido' ? items.filter((i) => i.eaten) : items;
  const rubros: BalanceRubro[] = [];
  const limits = dailyLimits(plan);
  for (const rid of ['proteina', 'lacteo', 'fruta', 'verdura', 'cereal'] as RubroId[]) {
    const l = limits.get(rid);
    if (!l || (l.perDay == null && !l.moderation)) continue;
    const its = sel.filter((i) => rubroOfGroup(i.group) === rid);
    const count = its.reduce((a, i) => a + i.qty, 0);
    const label = LABELS[rid];
    let level: RubroLevel = 'ok';
    let message: string;
    if (l.perDay != null) {
      level = count > l.perDay ? 'over' : count === l.perDay ? 'full' : 'ok';
      const rest = l.perDay - count;
      message =
        level === 'over'
          ? `Supera el límite diario: ${fmtQty(count)} de ${fmtQty(l.perDay)} porciones.`
          : level === 'full'
            ? `Cupo diario cubierto (${fmtQty(l.perDay)} de ${fmtQty(l.perDay)}). Otra porción hoy supera lo indicado.`
            : `${fmtQty(count)} de ${fmtQty(l.perDay)} · te ${rest === 1 ? 'queda 1 porción' : `quedan ${fmtQty(rest)} porciones`}.`;
    } else {
      level = count > 0 ? 'full' : 'ok';
      message = count > 0 ? `Con moderación según tu guía: ya sumaste ${fmtQty(count)} hoy.` : 'Con moderación según tu guía: todavía nada hoy.';
    }
    rubros.push({ id: rid, label, count, ...(l.perDay != null ? { limit: l.perDay } : {}), level, message, causes: its.map(cause), ...(l.basis ? { basis: l.basis } : {}) });
  }
  if (plan.noAddedSalt || plan.sodiumMg) {
    const its = sel.filter((i) => i.salty);
    rubros.push({
      id: 'sal',
      label: LABELS.sal,
      count: its.length,
      limit: 0,
      level: its.length ? 'over' : 'ok',
      message: its.length ? `Productos con sal o sodio: ${its.map((i) => i.name.toLowerCase()).join(', ')}.` : `Sin productos salados (${plan.noAddedSalt ? 'sin sal agregada' : `sodio máx. ${plan.sodiumMg} mg/día`}).`,
      causes: its.map(cause),
      basis: plan.noAddedSalt ? 'indicación: sin sal agregada' : `indicación: sodio máx. ${plan.sodiumMg} mg/día`,
    });
  }
  const kTexts = potassiumTexts(plan);
  if (kTexts.length || plan.personal?.potassium === 'restringido') {
    const its = sel.filter((i) => i.potassium);
    const count = its.reduce((a, i) => a + i.qty, 0);
    const perDay = kTexts.map((t) => parseLimits(t).perDay).find((n) => n != null);
    const avoid = its.some((i) => i.status === 'prohibido');
    const level: RubroLevel = avoid || (perDay != null && count > perDay) ? 'over' : count > 0 ? 'full' : 'ok';
    rubros.push({
      id: 'potasio',
      label: LABELS.potasio,
      count,
      ...(perDay != null ? { limit: perDay } : {}),
      level,
      message: !count ? 'Ninguno hoy.' : avoid ? 'Hay un alimento con potasio que tu guía pide evitar.' : `Con cuidado: ${its.map((i) => i.name.toLowerCase()).join(', ')} (preparalos como indica tu guía).`,
      causes: its.map(cause),
      basis: kTexts[0] ? `tu guía: ${kTexts[0]}` : 'potasio restringido',
    });
  }
  const goal = fluidGoal(plan);
  if (goal && opts.fluidsMl != null) {
    const ml = opts.fluidsMl;
    const level: RubroLevel = goal.type === 'max' ? (ml > goal.ml ? 'over' : ml >= goal.ml * 0.8 ? 'full' : 'ok') : 'ok';
    rubros.push({
      id: 'liquidos',
      label: LABELS.liquidos,
      count: ml,
      limit: goal.ml,
      level,
      message:
        goal.type === 'min'
          ? ml >= goal.ml
            ? `Llegaste al mínimo (${mlAR(goal.ml)}).`
            : `${mlAR(ml)} de ${mlAR(goal.ml)} mínimo · te faltan ${mlAR(goal.ml - ml)}.`
          : ml > goal.ml
            ? `${mlAR(ml)} de ${mlAR(goal.ml)} máximo · te pasaste ${mlAR(ml - goal.ml)}.`
            : ml === goal.ml
              ? `${mlAR(ml)} de ${mlAR(goal.ml)} máximo · llegaste al tope.`
              : `${mlAR(ml)} de ${mlAR(goal.ml)} máximo · te quedan ${mlAR(goal.ml - ml)}.`,
      causes: goal.type === 'max' && ml > goal.ml ? [`líquidos: ${mlAR(ml)} de ${mlAR(goal.ml)}`] : [],
      basis: `indicación: ${goal.type === 'min' ? 'mínimo' : 'máximo'} ${goal.ml} ml por día`,
    });
  }
  const avoid = sel.filter((i) => i.status === 'prohibido' && !i.salty && !i.potassium);
  if (avoid.length) rubros.push({ id: 'evitar', label: LABELS.evitar, count: avoid.length, level: 'over', message: `En "Limitar o evitar": ${avoid.map((i) => i.name.toLowerCase()).join(', ')}.`, causes: avoid.map(cause) });
  const off = sel.filter((i) => i.status === 'no-figura');
  if (off.length) rubros.push({ id: 'fuera-guia', label: LABELS['fuera-guia'], count: off.length, level: 'off-guide', message: `No figuran en la hoja del médico: ${off.map((i) => i.name).join(', ')}.`, causes: off.map(cause) });

  const over = rubros.filter((r) => r.level === 'over');
  const full = rubros.filter((r) => r.level === 'full' && r.limit != null && r.id !== 'liquidos');
  const nearFluids = rubros.find((r) => r.id === 'liquidos' && r.level === 'full');
  if (over.length)
    return { status: 'exceso', title: `⚠️ Atención: la suma de las comidas de hoy supera el límite diario de ${joinY(over.map((r) => r.label.toLowerCase()))} indicado por el médico (${over.flatMap((r) => r.causes).join('; ')}).`, rubros };
  if (off.length) return { status: 'fuera-guia', title: `Hay alimentos que no figuran en la hoja del médico (${off.map((i) => i.name).join(', ')}). Quedan registrados en tu historial del día.`, rubros };
  if (full.length) return { status: 'limite', title: `Ya cubriste tu cupo diario de ${joinY(full.map((r) => r.label.toLowerCase()))}. Si agregás otra porción hoy, vas a superar lo indicado.${nearFluids ? ` Líquidos: ${nearFluids.message}` : ''}`, rubros };
  if (nearFluids) return { status: 'limite', title: `Estás cerca de tu tope de líquidos: ${nearFluids.message} Repartí lo que queda en el resto del día.`, rubros };
  return { status: 'dentro', title: 'Con estas comidas no superás ningún límite del día recetado por el médico.', rubros };
}

/** Líneas para el historial: lo que no quedó dentro de lo indicado. */
export const balanceIssues = (b: DayBalance) => b.rubros.filter((r) => r.level === 'over' || r.level === 'off-guide').map((r) => `${r.label}: ${r.causes.join('; ') || r.message}`);

/**
 * "¿Puede comer esto?" contra lo ya registrado hoy: cantidad por vez y por día de la guía, y si con esto se pasa del
 * cupo diario ("ya comiste pollo en el desayuno").
 */
export function checkPhraseForDay(query: string, plan: NutritionistPlan, today: BalanceItem[], opts: { fluidsMl?: number } = {}): PhraseResult | null {
  const r = canEatPhrase(query, plan, opts);
  if (!r) return null;
  const limits = dailyLimits(plan);
  const registered = today.filter((i) => i.eaten);
  const added = new Map<RubroId, number>();
  const parts = r.parts.map((p) => {
    const rid = rubroOfGroup(classifyGroup(p.text));
    const l = rid ? limits.get(rid) : undefined;
    if (!rid || !l) return p;
    const extra = [...p.extra];
    let warn = false;
    if (l.perServing != null && p.qty > l.perServing) {
      extra.push(`⚠️ Tu guía indica hasta ${fmtQty(l.perServing)} por vez: ${fmtQty(p.qty)} es más de lo indicado.`);
      warn = true;
    }
    if (l.perDay != null) {
      const before = registered.filter((i) => rubroOfGroup(i.group) === rid);
      const prev = before.reduce((a, i) => a + i.qty, 0) + (added.get(rid) ?? 0);
      const after = prev + p.qty;
      added.set(rid, (added.get(rid) ?? 0) + p.qty);
      const label = LABELS[rid].toLowerCase();
      const already = before.length ? ` Ya registraste hoy: ${before.map(cause).join('; ')}.` : '';
      if (after > l.perDay) {
        extra.push(`⚠️ Supera tu cupo diario de ${label}: ${l.basis ?? `${fmtQty(l.perDay)} por día`}.${already} Con esto serían ${fmtQty(after)} de ${fmtQty(l.perDay)}.`);
        warn = true;
      } else if (after === l.perDay && prev > 0) extra.push(`Con esto cubrís tu cupo diario de ${label} (${fmtQty(l.perDay)} por día).${already}`);
    }
    if (!warn) return extra.length === p.extra.length ? p : { ...p, extra };
    const status: SafetyStatus = p.status === 'permitido' || p.status === 'procesamiento' ? 'moderacion' : p.status;
    return { ...p, extra, status };
  });
  return phraseResultFrom(parts);
}

export interface DayHistory {
  date: string;
  status: DayBalanceStatus;
  issues: string[];
}

/**
 * Historial del balance con lo comido: el guardado de cada día (el de ese momento) o, si no hay, calculado con los
 * registros de ese día. Sólo días con algo registrado.
 */
export function balanceHistory(plan: NutritionistPlan, planDays: PlanDay[], extras: ClinicalExtra[], from: string, to: string, today: string): DayHistory[] {
  const dates = new Set([...planDays.map((d) => d.date), ...extras.map((e) => e.date)].filter((d) => d >= from && d <= to));
  const out: DayHistory[] = [];
  for (const date of [...dates].sort()) {
    const day = planDays.find((d) => d.date === date);
    const ex = extras.filter((e) => e.date === date && !e.planned);
    const anyEaten = ex.length > 0 || !!day?.dishes?.some((d) => d.eatenAt);
    if (!anyEaten) continue;
    if (day?.balance && date < today) {
      out.push({ date, status: day.balance.status, issues: day.balance.issues });
      continue;
    }
    const b = dayBalance(plan, dayItems(plan, day?.dishes ?? [], ex), { scope: 'comido' });
    out.push({ date, status: b.status, issues: balanceIssues(b) });
  }
  return out;
}

function mlAR(ml: number): string {
  return `${Math.round(ml).toLocaleString('es-AR')} ml`;
}
