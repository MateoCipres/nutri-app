import { db } from '../db/database';
import { savePlan } from '../hooks/useClinical';
import { normalizeTimes } from './medications';
import { COOKING_METHODS, withCookingSteps } from './planGenerator';
import type { AuthorizedSubstitution, CookingMethod, FoodGuideGroup, GuideAvoid, GuideModeration, NutrientRestriction, PersonalIndications, ProcessingRule, Medication, NutritionistPlan, PlanComponent, PlanGroup, PlanMeal, ToleranceLog, ToleranceSymptom } from '../types/nutrition';

/**
 * Plan clínico listo para un familiar (v11.1).
 * Viaja dentro del enlace (/?importClinicalPlan=…) o en un archivo .json, sin pasar por ningún servidor.
 * Lleva SÓLO el plan y los medicamentos con sus horarios: cada campo se copia a mano desde una lista cerrada,
 * así que ni la API Key ni ningún otro dato del perfil pueden colarse aunque vengan en el objeto.
 */

export const CLINICAL_SHARE_KIND = 'kcala-plan-clinico';
export const CLINICAL_SHARE_PARAM = 'importClinicalPlan';
const MAX_CODE_LENGTH = 60_000;
const MAX_FILE_BYTES = 512 * 1024;

export interface SharedMedication {
  name: string;
  dose: string;
  instructions?: string;
  times: string[];
  notify: boolean;
}

export type SharedTolerance = Omit<ToleranceLog, 'id'>;

export interface ClinicalSharePayload {
  kind: typeof CLINICAL_SHARE_KIND;
  v: 1;
  plan: Pick<
    NutritionistPlan,
    'name' | 'diagnosis' | 'sodiumMg' | 'noAddedSalt' | 'maxLiquidsMl' | 'minLiquidsMl' | 'fluidTargetType' | 'foodGuide' | 'allowedSeasonings' | 'proteinPortion' | 'generalRules' | 'personal' | 'includeModeration' | 'prohibited' | 'allowed' | 'cookingMethods' | 'authorizedSubstitutions' | 'processingRules' | 'shoppingChecked' | 'meals' | 'notes'
  >;
  medications: SharedMedication[];
  /** Registro de tolerancia ("No cayó bien / Náuseas / Acidez") para que el familiar vea lo mismo. */
  tolerance: SharedTolerance[];
}

const GROUPS = new Set<PlanGroup>(['proteina', 'cereal', 'verdura', 'fruta', 'lacteo', 'pan', 'huevo', 'aceite', 'legumbre', 'infusion', 'otro']);
const text = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 100_000 ? Math.round(v) : undefined);
const texts = (v: unknown, max = 80): string[] => (Array.isArray(v) ? v.map((x) => text(x)).filter(Boolean).slice(0, max) : []);

function cleanComponent(c: unknown): PlanComponent | null {
  const r = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
  const label = text(r.label);
  if (!label) return null;
  const group = GROUPS.has(r.group as PlanGroup) ? (r.group as PlanGroup) : 'otro';
  const grams = pos(r.grams);
  const ml = pos(r.ml);
  const options = texts(r.options, 20);
  return { group, label, ...(grams ? { grams } : {}), ...(ml ? { ml } : {}), ...(options.length ? { options } : {}) };
}

function cleanMeal(m: unknown, i: number): PlanMeal | null {
  const r = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const components = (Array.isArray(r.components) ? r.components : []).map(cleanComponent).filter((c): c is PlanComponent => !!c).slice(0, 30);
  const label = text(r.label, 60);
  if (!label || !components.length) return null;
  const time = text(r.time, 5);
  const cookingSteps = texts(r.cookingSteps, 25).map((x) => x.slice(0, 400));
  const source = r.cookingStepsSource === 'profesional' ? 'profesional' : 'kcala';
  return {
    id: text(r.id, 20) || `m${i + 1}`,
    label,
    ...(/^\d{2}:\d{2}$/.test(time) ? { time } : {}),
    components,
    ...(cookingSteps.length ? { cookingSteps, cookingStepsSource: source } : {}),
  };
}

const posOpt = (k: string, v: unknown) => (pos(v) ? { [k]: pos(v) } : {});
function cleanSubstitution(x: unknown): AuthorizedSubstitution | null {
  const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const from = text(r.from, 120);
  const to = text(r.to, 120);
  if (!from || !to) return null;
  return { from, to, ...posOpt('fromGrams', r.fromGrams), ...posOpt('fromMl', r.fromMl), ...posOpt('toGrams', r.toGrams), ...posOpt('toMl', r.toMl) } as AuthorizedSubstitution;
}

function cleanProcessing(x: unknown): ProcessingRule | null {
  const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const foods = texts(r.foods, 30).map((f) => f.slice(0, 80));
  if (!foods.length) return null;
  const flag = (k: string) => (r[k] === true ? { [k]: true } : {});
  const avoidMethods = (Array.isArray(r.avoidMethods) ? r.avoidMethods : []).filter((m): m is CookingMethod => COOKING_METHODS.includes(m as CookingMethod));
  const hours = pos(r.soakHours);
  const rule = {
    foods,
    ...flag('peel'),
    ...flag('removeSeeds'),
    ...flag('smallCuts'),
    ...flag('soak'),
    ...(hours && hours < 72 ? { soakHours: hours } : {}),
    ...flag('boilDiscard'),
    ...flag('doubleBoil'),
    ...(avoidMethods.length ? { avoidMethods } : {}),
    ...flag('avoidMicrowave'),
    ...(text(r.text, 400) ? { text: text(r.text, 400) } : {}),
  } as ProcessingRule;
  return Object.keys(rule).some((k) => k !== 'foods' && k !== 'text') ? rule : null;
}

function cleanGuideGroup(x: unknown): FoodGuideGroup | null {
  const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const group = text(r.group, 80);
  const arr = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 60).map((y) => (y && typeof y === 'object' ? (y as Record<string, unknown>) : {}));
  const allowed = texts(r.allowed, 60).map((f) => f.slice(0, 120));
  const conditionalOrModeration = arr(r.conditionalOrModeration)
    .map((m): GuideModeration | null => (text(m.food, 120) ? { food: text(m.food, 120), condition: text(m.condition, 300) } : null))
    .filter((m): m is GuideModeration => !!m);
  const avoid = arr(r.avoid)
    .map((a): GuideAvoid | null => (text(a.food, 120) ? { food: text(a.food, 120), ...(text(a.reason, 200) ? { reason: text(a.reason, 200) } : {}) } : null))
    .filter((a): a is GuideAvoid => !!a);
  if (!group || (!allowed.length && !conditionalOrModeration.length && !avoid.length)) return null;
  return { group, allowed, conditionalOrModeration, avoid, ...(text(r.note, 300) ? { note: text(r.note, 300) } : {}) };
}

const RESTRICTIONS: NutrientRestriction[] = ['sin-restriccion', 'restringido'];
function cleanPersonal(x: unknown): PersonalIndications | undefined {
  const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const p: PersonalIndications = {
    ...(text(r.liquidsText, 120) ? { liquidsText: text(r.liquidsText, 120) } : {}),
    ...(RESTRICTIONS.includes(r.potassium as NutrientRestriction) ? { potassium: r.potassium as NutrientRestriction } : {}),
    ...(RESTRICTIONS.includes(r.phosphorus as NutrientRestriction) ? { phosphorus: r.phosphorus as NutrientRestriction } : {}),
    ...(text(r.nextControl, 120) ? { nextControl: text(r.nextControl, 120) } : {}),
    ...(texts(r.other, 20).length ? { other: texts(r.other, 20) } : {}),
  };
  return Object.keys(p).length ? p : undefined;
}

const SYMPTOMS: ToleranceSymptom[] = ['no-cayo-bien', 'nauseas', 'acidez'];
function cleanTolerance(x: unknown): SharedTolerance | null {
  const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const date = text(r.date, 10);
  const symptom = r.symptom as ToleranceSymptom;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !SYMPTOMS.includes(symptom) || !text(r.mealId, 20)) return null;
  const note = text(r.note, 300);
  return {
    date,
    mealId: text(r.mealId, 20),
    mealLabel: text(r.mealLabel, 60) || 'Comida',
    dishName: text(r.dishName, 160),
    symptom,
    ...(note ? { note } : {}),
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : 0,
  };
}

function cleanPlan(p: unknown): ClinicalSharePayload['plan'] {
  const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  const meals = (Array.isArray(r.meals) ? r.meals : []).map(cleanMeal).filter((m): m is PlanMeal => !!m).slice(0, 12);
  const allowed = texts(r.allowed);
  const authorizedSubstitutions = (Array.isArray(r.authorizedSubstitutions) ? r.authorizedSubstitutions : []).map(cleanSubstitution).filter((x): x is AuthorizedSubstitution => !!x).slice(0, 60);
  const processingRules = (Array.isArray(r.processingRules) ? r.processingRules : []).map(cleanProcessing).filter((x): x is ProcessingRule => !!x).slice(0, 40);
  const foodGuide = (Array.isArray(r.foodGuide) ? r.foodGuide : []).map(cleanGuideGroup).filter((g): g is FoodGuideGroup => !!g).slice(0, 15);
  const allowedSeasonings = texts(r.allowedSeasonings, 40);
  const generalRules = texts(r.generalRules, 20);
  const personal = cleanPersonal(r.personal);
  const fluidTargetType = r.fluidTargetType === 'min' || r.fluidTargetType === 'max' ? r.fluidTargetType : undefined;
  const shoppingChecked = texts(r.shoppingChecked, 300).filter((k) => /^\d{4}-\d{2}-\d{2}\|/.test(k));
  const cookingMethods = (Array.isArray(r.cookingMethods) ? r.cookingMethods : []).filter((m): m is CookingMethod => COOKING_METHODS.includes(m as CookingMethod));
  return {
    name: text(r.name, 120) || 'Plan de mi profesional',
    ...(text(r.diagnosis, 200) ? { diagnosis: text(r.diagnosis, 200) } : {}),
    ...(pos(r.sodiumMg) ? { sodiumMg: pos(r.sodiumMg) } : {}),
    noAddedSalt: r.noAddedSalt === true,
    ...(pos(r.maxLiquidsMl) ? { maxLiquidsMl: pos(r.maxLiquidsMl) } : {}),
    ...(pos(r.minLiquidsMl) ? { minLiquidsMl: pos(r.minLiquidsMl) } : {}),
    ...(fluidTargetType ? { fluidTargetType } : {}),
    ...(foodGuide.length ? { foodGuide } : {}),
    ...(allowedSeasonings.length ? { allowedSeasonings } : {}),
    ...(text(r.proteinPortion, 160) ? { proteinPortion: text(r.proteinPortion, 160) } : {}),
    ...(generalRules.length ? { generalRules } : {}),
    ...(personal ? { personal } : {}),
    ...(r.includeModeration === true ? { includeModeration: true } : {}),
    prohibited: texts(r.prohibited),
    ...(allowed.length ? { allowed } : {}),
    ...(cookingMethods.length ? { cookingMethods } : {}),
    ...(authorizedSubstitutions.length ? { authorizedSubstitutions } : {}),
    ...(processingRules.length ? { processingRules } : {}),
    ...(shoppingChecked.length ? { shoppingChecked } : {}),
    meals,
    ...(text(r.notes, 3000) ? { notes: text(r.notes, 3000) } : {}),
  };
}

function cleanMedication(m: unknown): SharedMedication | null {
  const r = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const name = text(r.name, 120);
  const times = normalizeTimes(texts(r.times, 12));
  if (!name || !times.length) return null;
  return { name, dose: text(r.dose, 120), ...(text(r.instructions) ? { instructions: text(r.instructions) } : {}), times, notify: r.notify !== false };
}

/** Arma el paquete a compartir: sólo plan + medicamentos activos (nunca perfil ni claves). */
export function buildClinicalShare(plan: NutritionistPlan, medications: Medication[], tolerance: ToleranceLog[] = []): ClinicalSharePayload {
  return {
    kind: CLINICAL_SHARE_KIND,
    v: 1,
    // Cada comida viaja con su preparación paso a paso (planes viejos sin pasos: se arman acá).
    plan: cleanPlan(withCookingSteps(plan)),
    medications: medications.filter((m) => m.active).map(cleanMedication).filter((m): m is SharedMedication => !!m),
    tolerance: tolerance.map(cleanTolerance).filter((t): t is SharedTolerance => !!t).slice(-200),
  };
}

/** Valida un paquete recibido (archivo o enlace). Lanza un Error en español, sin jerga técnica. */
export function parseClinicalShare(raw: unknown): ClinicalSharePayload {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (r.kind !== CLINICAL_SHARE_KIND) throw new Error('Este archivo no es un plan de KCALA. Pedile a tu familiar que te lo vuelva a enviar.');
  const plan = cleanPlan(r.plan);
  if (!plan.meals.length) throw new Error('El plan recibido no tiene comidas. Pedile a tu familiar que lo revise y te lo vuelva a enviar.');
  const medications = (Array.isArray(r.medications) ? r.medications : []).map(cleanMedication).filter((m): m is SharedMedication => !!m).slice(0, 40);
  const tolerance = (Array.isArray(r.tolerance) ? r.tolerance : []).map(cleanTolerance).filter((t): t is SharedTolerance => !!t).slice(-200);
  return { kind: CLINICAL_SHARE_KIND, v: 1, plan, medications, tolerance };
}

// ---------------------------------------------------------------------------
// Enlace: JSON → (deflate si el navegador lo permite) → Base64 URL-safe. Prefijo "z" = comprimido, "j" = sin comprimir.
// ---------------------------------------------------------------------------

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(code: string): Uint8Array {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encodeClinicalShare(payload: ClinicalSharePayload): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream === 'function') {
    try {
      return `z${toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
    } catch {
      /* sin compresión */
    }
  }
  return `j${toBase64Url(bytes)}`;
}

/** Acepta el código solo o el enlace completo. */
export async function decodeClinicalShare(input: string): Promise<ClinicalSharePayload> {
  let code = input.trim();
  const m = new RegExp(`[?&]${CLINICAL_SHARE_PARAM}=([A-Za-z0-9_-]+)`).exec(code);
  if (m) code = m[1];
  const bad = new Error('El enlace del plan está incompleto o dañado. Pedile a tu familiar que te lo vuelva a enviar.');
  if (!code || code.length > MAX_CODE_LENGTH || !/^[zj][A-Za-z0-9_-]+$/.test(code)) throw bad;
  let json: string;
  try {
    const bytes = fromBase64Url(code.slice(1));
    const plain = code[0] === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
    json = new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    throw bad;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw bad;
  }
  return parseClinicalShare(raw);
}

export const clinicalShareUrl = (origin: string, code: string) => `${origin}/?${CLINICAL_SHARE_PARAM}=${code}`;

/** Lee un archivo .json recibido (WhatsApp, mail, Drive). */
export async function readClinicalShareFile(file: File): Promise<ClinicalSharePayload> {
  if (file.size > MAX_FILE_BYTES) throw new Error('El archivo es demasiado grande para ser un plan de KCALA.');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error('No se pudo abrir el archivo. Tiene que ser el "plan .json" que te envió tu familiar.');
  }
  return parseClinicalShare(raw);
}

const medKey = (m: Pick<SharedMedication, 'name' | 'dose'>) => `${m.name.trim().toLowerCase()}|${m.dose.trim().toLowerCase()}`;

/**
 * Importa el plan en este celular: lo deja como plan activo (los anteriores quedan en el historial), suma o actualiza
 * los medicamentos (nunca borra ninguno ni toca registros pasados) y activa el modo Dieta Recetada.
 * No necesita internet ni API Key.
 */
export async function importClinicalShare(payload: ClinicalSharePayload, now = Date.now()): Promise<{ planId: number; medsAdded: number; medsUpdated: number; toleranceAdded: number }> {
  const clean = parseClinicalShare(payload);
  return db.transaction('rw', [db.profile, db.nutritionistPlans, db.planDays, db.medications, db.toleranceLogs], async () => {
    const planId = await savePlan({ ...clean.plan, active: true, createdAt: now, updatedAt: now });
    const existing = await db.medications.toArray();
    let medsAdded = 0;
    let medsUpdated = 0;
    for (const m of clean.medications) {
      const same = existing.find((e) => medKey(e) === medKey(m));
      if (same?.id != null) {
        await db.medications.update(same.id, { times: m.times, notify: m.notify, instructions: m.instructions, active: true });
        medsUpdated++;
      } else {
        await db.medications.add({ ...m, active: true, createdAt: now });
        medsAdded++;
      }
    }
    // Tolerancia: se suma lo que no esté ya (mismo día, comida, síntoma y nota); nunca se borra nada.
    let toleranceAdded = 0;
    for (const t of clean.tolerance) {
      const same = await db.toleranceLogs.where('date').equals(t.date).filter((x) => x.mealId === t.mealId && x.symptom === t.symptom && (x.note ?? '') === (t.note ?? '')).count();
      if (!same) {
        await db.toleranceLogs.add({ ...t });
        toleranceAdded++;
      }
    }
    if (await db.profile.get(1)) await db.profile.update(1, { appMode: 'recetada' });
    return { planId, medsAdded, medsUpdated, toleranceAdded };
  });
}

/** Mensaje para la persona que importa: los avisos propios ya vienen en criollo; cualquier otro error, sin tecnicismos. */
export function friendlyImportError(err: unknown): string {
  return err instanceof Error && err.constructor === Error && err.message
    ? err.message
    : 'No se pudo guardar el plan en este celular. Cerrá la app, volvé a abrir el enlace y, si sigue igual, pedile ayuda a tu familiar.';
}
