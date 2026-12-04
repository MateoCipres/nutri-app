import { db } from '../db/database';
import { savePlan } from '../hooks/useClinical';
import { normalizeTimes } from './medications';
import { COOKING_METHODS, withCookingSteps } from './planGenerator';
import type { CookingMethod, Medication, NutritionistPlan, PlanComponent, PlanGroup, PlanMeal } from '../types/nutrition';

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

export interface ClinicalSharePayload {
  kind: typeof CLINICAL_SHARE_KIND;
  v: 1;
  plan: Pick<NutritionistPlan, 'name' | 'diagnosis' | 'sodiumMg' | 'noAddedSalt' | 'maxLiquidsMl' | 'prohibited' | 'allowed' | 'cookingMethods' | 'meals' | 'notes'>;
  medications: SharedMedication[];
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

function cleanPlan(p: unknown): ClinicalSharePayload['plan'] {
  const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  const meals = (Array.isArray(r.meals) ? r.meals : []).map(cleanMeal).filter((m): m is PlanMeal => !!m).slice(0, 12);
  const allowed = texts(r.allowed);
  const cookingMethods = (Array.isArray(r.cookingMethods) ? r.cookingMethods : []).filter((m): m is CookingMethod => COOKING_METHODS.includes(m as CookingMethod));
  return {
    name: text(r.name, 120) || 'Plan de mi profesional',
    ...(text(r.diagnosis, 200) ? { diagnosis: text(r.diagnosis, 200) } : {}),
    ...(pos(r.sodiumMg) ? { sodiumMg: pos(r.sodiumMg) } : {}),
    noAddedSalt: r.noAddedSalt === true,
    ...(pos(r.maxLiquidsMl) ? { maxLiquidsMl: pos(r.maxLiquidsMl) } : {}),
    prohibited: texts(r.prohibited),
    ...(allowed.length ? { allowed } : {}),
    ...(cookingMethods.length ? { cookingMethods } : {}),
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
export function buildClinicalShare(plan: NutritionistPlan, medications: Medication[]): ClinicalSharePayload {
  return {
    kind: CLINICAL_SHARE_KIND,
    v: 1,
    // Cada comida viaja con su preparación paso a paso (planes viejos sin pasos: se arman acá).
    plan: cleanPlan(withCookingSteps(plan)),
    medications: medications.filter((m) => m.active).map(cleanMedication).filter((m): m is SharedMedication => !!m),
  };
}

/** Valida un paquete recibido (archivo o enlace). Lanza un Error en español, sin jerga técnica. */
export function parseClinicalShare(raw: unknown): ClinicalSharePayload {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (r.kind !== CLINICAL_SHARE_KIND) throw new Error('Este archivo no es un plan de KCALA. Pedile a tu familiar que te lo vuelva a enviar.');
  const plan = cleanPlan(r.plan);
  if (!plan.meals.length) throw new Error('El plan recibido no tiene comidas. Pedile a tu familiar que lo revise y te lo vuelva a enviar.');
  const medications = (Array.isArray(r.medications) ? r.medications : []).map(cleanMedication).filter((m): m is SharedMedication => !!m).slice(0, 40);
  return { kind: CLINICAL_SHARE_KIND, v: 1, plan, medications };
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
export async function importClinicalShare(payload: ClinicalSharePayload, now = Date.now()): Promise<{ planId: number; medsAdded: number; medsUpdated: number }> {
  const clean = parseClinicalShare(payload);
  return db.transaction('rw', [db.profile, db.nutritionistPlans, db.planDays, db.medications], async () => {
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
    if (await db.profile.get(1)) await db.profile.update(1, { appMode: 'recetada' });
    return { planId, medsAdded, medsUpdated };
  });
}

/** Mensaje para la persona que importa: los avisos propios ya vienen en criollo; cualquier otro error, sin tecnicismos. */
export function friendlyImportError(err: unknown): string {
  return err instanceof Error && err.constructor === Error && err.message
    ? err.message
    : 'No se pudo guardar el plan en este celular. Cerrá la app, volvé a abrir el enlace y, si sigue igual, pedile ayuda a tu familiar.';
}
