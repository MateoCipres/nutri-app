import { ROW_INVARIANTS } from './domainLimits';
/**
 * Respaldo portable de KCALA en JSON.
 * Formato: { app: "KCALA", schemaVersion, exportedAt, data: { tabla: filas[] } }.
 * La API Key de Gemini NUNCA viaja en el archivo (el respaldo se puede compartir por WhatsApp o Drive).
 */

export const BACKUP_TABLES = ['foods', 'entries', 'profile', 'recipes', 'waterLogs', 'supplements', 'supplementLogs', 'weightLogs', 'workoutLogs', 'checkIns', 'shoppingItems', 'nutritionistPlans', 'planDays', 'medications', 'medicationLogs', 'wellbeingLogs', 'dayFlags', 'workoutRoutines', 'exerciseLogs', 'dailySteps', 'dailySleep', 'toleranceLogs', 'planFavorites', 'clinicalExtras', 'onlineFoodCache'] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];
export const REQUIRED_TABLES: BackupTable[] = ['foods', 'entries', 'profile'];

export type Row = Record<string, unknown>;

export interface KcalaBackup {
  app: 'KCALA';
  schemaVersion: number;
  exportedAt: string;
  data: Partial<Record<BackupTable, Row[]>>;
}

export interface BackupSummary {
  exportedAt: string;
  schemaVersion: number;
  legacy: boolean;
  counts: { comidas: number; entrenos: number; suplementos: number; recetas: number; alimentos: number; agua: number; pesos: number };
}

export interface ParsedBackup {
  backup: KcalaBackup;
  summary: BackupSummary;
}

/** Quita secretos del perfil antes de exportar. */
export function stripSecrets(profileRows: Row[]): Row[] {
  return profileRows.map((p) => {
    const { geminiApiKey: _omit, ...rest } = p;
    return rest;
  });
}

export function buildBackup(tables: Partial<Record<BackupTable, Row[]>>, schemaVersion: number, now = new Date()): KcalaBackup {
  const data: Partial<Record<BackupTable, Row[]>> = {};
  for (const t of BACKUP_TABLES) {
    const rows = tables[t];
    if (rows) data[t] = t === 'profile' ? stripSecrets(rows) : rows;
  }
  return { app: 'KCALA', schemaVersion, exportedAt: now.toISOString(), data };
}

export const backupFileName = (now = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `kcala-respaldo-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
};

const isObj = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown) => typeof v === 'string';
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v as string);

/** Chequeos mínimos por tabla: si una fila no los cumple, el archivo se rechaza entero. */
const ROW_CHECKS: Partial<Record<BackupTable, (r: Row) => boolean>> = {
  foods: (r) => isStr(r.name) && isNum(r.calories) && isNum(r.baseAmount) && (r.baseAmount as number) > 0,
  entries: (r) => isDate(r.date) && isStr(r.stage) && isNum(r.calories) && isStr(r.foodName),
  profile: (r) => isNum(r.id) && isNum(r.weightKg) && isNum(r.heightCm),
  recipes: (r) => isStr(r.name) && Array.isArray(r.ingredients),
  waterLogs: (r) => isDate(r.date) && isNum(r.ml),
  supplements: (r) => isStr(r.name) && isNum(r.defaultAmount),
  supplementLogs: (r) => isDate(r.date) && isNum(r.supplementId),
  weightLogs: (r) => isDate(r.date) && isNum(r.weightKg),
  workoutLogs: (r) => isDate(r.date) && isNum(r.durationMin) && isNum(r.caloriesBurned),
  checkIns: (r) => isDate(r.date) && isNum(r.adjustment) && isStr(r.decision),
  shoppingItems: (r) => isStr(r.name),
  nutritionistPlans: (r) => isStr(r.name) && Array.isArray(r.meals) && Array.isArray(r.prohibited),
  planDays: (r) => isDate(r.date) && Array.isArray(r.dishes),
  medications: (r) => isStr(r.name) && Array.isArray(r.times),
  medicationLogs: (r) => isNum(r.medicationId) && isDate(r.date) && isStr(r.time) && isStr(r.status),
  wellbeingLogs: (r) => isDate(r.date) && isStr(r.feeling),
  toleranceLogs: (r) => isDate(r.date) && isStr(r.mealId) && isStr(r.symptom),
  planFavorites: (r) => isNum(r.planId) && isStr(r.name) && Array.isArray(r.picks),
  clinicalExtras: (r) => isDate(r.date) && isStr(r.mealId) && isStr(r.text),
  dayFlags: (r) => isDate(r.date),
  workoutRoutines: (r) => isStr(r.name) && Array.isArray(r.days),
  exerciseLogs: (r) => isDate(r.date) && isStr(r.exerciseKey) && isNum(r.weightKg) && isNum(r.reps),
  dailySteps: (r) => isDate(r.date) && isNum(r.steps),
  dailySleep: (r) => isDate(r.date) && isNum(r.hours),
  onlineFoodCache: (r) => isStr(r.key) && isObj(r.draft),
};

const LABELS: Record<BackupTable, string> = {
  foods: 'alimentos',
  entries: 'comidas',
  profile: 'perfil',
  recipes: 'recetas',
  waterLogs: 'agua',
  supplements: 'suplementos',
  supplementLogs: 'tomas de suplementos',
  weightLogs: 'pesos',
  workoutLogs: 'entrenos',
  checkIns: 'check-ins semanales',
  shoppingItems: 'lista de compras',
  nutritionistPlans: 'planes del profesional',
  planDays: 'menús del plan',
  medications: 'medicamentos',
  medicationLogs: 'tomas de medicación',
  wellbeingLogs: 'registros de bienestar',
  toleranceLogs: 'registros de tolerancia',
  planFavorites: 'combinaciones favoritas del plan',
  clinicalExtras: 'alimentos cargados a mano (Dieta Recetada)',
  dayFlags: 'marcas por día',
  workoutRoutines: 'rutinas de gimnasio',
  exerciseLogs: 'marcas de ejercicios',
  dailySteps: 'registros de pasos',
  dailySleep: 'registros de sueño',
  onlineFoodCache: 'caché de la base mundial',
};

/**
 * Valida el archivo ANTES de tocar la base. Acepta respaldos KCALA y los viejos de "nutri-app".
 * Lanza un error con un mensaje claro si algo no cierra.
 */
export function parseBackup(raw: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('El archivo no es un JSON válido (puede estar incompleto o dañado).');
  }
  if (!isObj(json)) throw new Error('El archivo no tiene el formato de un respaldo de KCALA.');

  let data: Row;
  let legacy = false;
  let schemaVersion = 0;
  if (json.app === 'KCALA') {
    if (!isObj(json.data)) throw new Error('El respaldo no trae la sección "data".');
    data = json.data;
    schemaVersion = isNum(json.schemaVersion) ? (json.schemaVersion as number) : 0;
  } else if (json.app === 'nutri-app') {
    // Respaldo de la versión anterior: las tablas venían en la raíz.
    legacy = true;
    data = json;
    schemaVersion = isNum(json.version) ? (json.version as number) : 1;
  } else {
    throw new Error('Este archivo no es un respaldo de KCALA.');
  }

  const out: Partial<Record<BackupTable, Row[]>> = {};
  for (const t of BACKUP_TABLES) {
    const rows = data[t];
    if (rows === undefined) {
      if (REQUIRED_TABLES.includes(t)) throw new Error(`Al respaldo le falta la tabla de ${LABELS[t]}.`);
      continue;
    }
    if (!Array.isArray(rows)) throw new Error(`La tabla de ${LABELS[t]} está dañada.`);
    const check = ROW_CHECKS[t];
    const bad = rows.findIndex((r) => !isObj(r) || (check && !check(r)));
    if (bad >= 0) throw new Error(`La tabla de ${LABELS[t]} tiene un registro inválido (fila ${bad + 1}).`);
    // Valores imposibles (999.999 kcal, pesos negativos, fechas rotas): se rechaza el archivo antes de tocar nada.
    const inv = ROW_INVARIANTS[t];
    if (inv) {
      for (let i = 0; i < rows.length; i++) {
        const problem = inv(rows[i] as Row);
        if (problem) throw new Error(`La tabla de ${LABELS[t]} tiene un valor imposible en la fila ${i + 1}: ${problem}`);
      }
    }
    out[t] = rows as Row[];
  }
  if (!out.profile?.length) throw new Error('El respaldo no trae datos de perfil.');

  const exportedAt = isStr(json.exportedAt) && !Number.isNaN(Date.parse(json.exportedAt as string)) ? (json.exportedAt as string) : '';
  const backup: KcalaBackup = { app: 'KCALA', schemaVersion, exportedAt, data: { ...out, profile: stripSecrets(out.profile) } };
  const n = (t: BackupTable) => out[t]?.length ?? 0;
  return {
    backup,
    summary: {
      exportedAt,
      schemaVersion,
      legacy,
      counts: {
        comidas: n('entries'),
        entrenos: n('workoutLogs'),
        suplementos: n('supplements'),
        recetas: n('recipes'),
        alimentos: n('foods'),
        agua: n('waterLogs'),
        pesos: n('weightLogs'),
      },
    },
  };
}

/** Datos para el reporte técnico, sin secretos (oculta cualquier cosa con forma de API Key). */
export function redactSecrets(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[clave oculta]').replace(/([?&]key=)[^&\s"']+/gi, '$1[oculta]');
}
