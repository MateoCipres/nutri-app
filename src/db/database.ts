import Dexie, { type Table } from 'dexie';
import { analyzeSupplementIngredients } from '../services/supplementBenefitsData';
import { BACKUP_TABLES, buildBackup, type BackupTable, type KcalaBackup, type Row } from '../services/backupService';
import {
  DEFAULT_WATER_GOAL_ML,
  type FoodItem,
  type MealEntry,
  type SavedRecipe,
  type Supplement,
  type SupplementLog,
  type UserProfile,
  type WaterLog,
  type WeightLog,
  type WorkoutLog,
  type CheckInRecord,
  type ShoppingItem,
  type NutritionistPlan,
  type PlanDay,
  type Medication,
  type MedicationLog,
  type WellbeingLog,
  type DayFlag,
  type WorkoutRoutine,
  type ExerciseLog,
  type DailySteps,
  type DailySleep,
  type ToleranceLog,
  type PlanFavorite,
  type ClinicalExtra,
  type OnlineFoodCache,
} from '../types/nutrition';

import { assertRow, ROW_INVARIANTS } from '../services/domainLimits';

export class NutritionDB extends Dexie {
  foods!: Table<FoodItem, number>;
  entries!: Table<MealEntry, number>;
  profile!: Table<UserProfile, number>;
  recipes!: Table<SavedRecipe, number>;
  waterLogs!: Table<WaterLog, number>;
  supplements!: Table<Supplement, number>;
  supplementLogs!: Table<SupplementLog, number>;
  weightLogs!: Table<WeightLog, number>;
  workoutLogs!: Table<WorkoutLog, number>;
  checkIns!: Table<CheckInRecord, number>;
  shoppingItems!: Table<ShoppingItem, number>;
  nutritionistPlans!: Table<NutritionistPlan, number>;
  planDays!: Table<PlanDay, number>;
  medications!: Table<Medication, number>;
  medicationLogs!: Table<MedicationLog, number>;
  wellbeingLogs!: Table<WellbeingLog, number>;
  dayFlags!: Table<DayFlag, number>;
  workoutRoutines!: Table<WorkoutRoutine, number>;
  exerciseLogs!: Table<ExerciseLog, number>;
  dailySteps!: Table<DailySteps, number>;
  dailySleep!: Table<DailySleep, number>;
  toleranceLogs!: Table<ToleranceLog, number>;
  planFavorites!: Table<PlanFavorite, number>;
  clinicalExtras!: Table<ClinicalExtra, number>;
  onlineFoodCache!: Table<OnlineFoodCache, number>;

  constructor() {
    super('nutri-app');
    // v1: NO tocar. Los datos existentes (alimentos, registros, perfil y API Key) se conservan.
    this.version(1).stores({
      foods: '++id, name, source, createdAt',
      entries: '++id, date, stage, foodId',
      profile: 'id',
    });
    // v2: sólo agrega tablas nuevas y completa la meta de agua en el perfil existente.
    this.version(2)
      .stores({
        recipes: '++id, name, createdAt',
        waterLogs: '++id, date, time, ml',
        supplements: '++id, name, active',
        supplementLogs: '++id, date, supplementId, time, amountTaken',
        weightLogs: '++id, date',
      })
      .upgrade((tx) =>
        tx
          .table('profile')
          .toCollection()
          .modify((p: UserProfile) => {
            if (p.waterGoalMl == null) p.waterGoalMl = DEFAULT_WATER_GOAL_ML;
          }),
      );
    // v4: suplementos con categoría, porción, ingredientes y beneficios. Sólo completa campos faltantes.
    this.version(4)
      .stores({})
      .upgrade((tx) =>
        tx
          .table('supplements')
          .toCollection()
          .modify((s: Supplement) => fillSupplementDefaults(s)),
      );
    // v5: perfil con fecha y peso de inicio del objetivo (campos opcionales, sin cambios de índices).
    this.version(5).stores({});
    // v6: tabla nueva de entrenamientos. No modifica ninguna tabla existente.
    this.version(6).stores({ workoutLogs: '++id, date, activity' });
    // v7: tabla nueva de check-ins semanales. Fibra, ciclado calórico y tamaño de lectura son campos
    // opcionales (sin índices): los alimentos, registros y el perfil existentes quedan intactos.
    this.version(7).stores({ checkIns: '++id, date' });
    // v8: lista de compras. Porciones/peso cocido de recetas y stock de suplementos son campos opcionales.
    this.version(8).stores({ shoppingItems: '++id, supplementId, createdAt' });
    // v9: Dieta Recetada y medicación. Sólo tablas nuevas; no se toca ningún registro existente.
    // medicationLogs tiene un índice único por toma (medicamento + día + horario): una toma no se duplica.
    this.version(9).stores({
      nutritionistPlans: '++id, createdAt',
      planDays: '++id, &date',
      medications: '++id, createdAt',
      medicationLogs: '++id, &[medicationId+date+time], date, medicationId',
      wellbeingLogs: '++id, date',
    });
    // v10: marcas por día (pausa del Sistema Escalera, fuera de casa). Sólo una tabla nueva.
    this.version(10).stores({ dayFlags: '++id, &date' });
    // v11: rutina de gimnasio, marcas por ejercicio, pasos y sueño. Sólo tablas nuevas.
    this.version(11).stores({
      workoutRoutines: '++id, createdAt',
      exerciseLogs: '++id, date, exerciseKey, &[exerciseKey+date]',
      dailySteps: '++id, &date',
      dailySleep: '++id, &date',
    });
    // v12 (app v11.1): tolerancia por comida del modo Dieta Recetada. Sólo una tabla nueva: no toca ningún dato.
    this.version(12).stores({ toleranceLogs: '++id, date, mealId' });
    // v13 (app v11.5): combinaciones favoritas del armador de comidas. Sólo una tabla nueva: no toca ningún dato.
    this.version(13).stores({ planFavorites: '++id, planId, createdAt' });
    // v14 (app v11.6): alimentos y comidas cargadas a mano en Dieta Recetada. Sólo una tabla nueva: no toca ningún dato.
    this.version(14).stores({ clinicalExtras: '++id, date, mealId' });
    // v15 (app v12): caché offline de la búsqueda mundial (Open Food Facts / USDA). Sólo una tabla nueva: no toca ningún dato.
    this.version(15).stores({ onlineFoodCache: '++id, &key, query, barcode, createdAt' });
  }
}

/** Completa los campos v4 de un suplemento viejo sin pisar lo que ya tenga. */
export function fillSupplementDefaults(s: Supplement): void {
  const n = s.name.toLowerCase();
  if (!s.category) {
    s.category = /creatin/.test(n) ? 'creatina' : /whey|prote/.test(n) ? 'proteina' : /vitamin|multi|magnes|zinc|omega|hierro/.test(n) ? 'vitaminas' : 'otro';
  }
  if (!s.servingLabel) s.servingLabel = `${s.defaultAmount} ${s.unit}`;
  if (!s.ingredients) s.ingredients = s.category === 'creatina' ? [{ name: 'Creatina monohidratada', amount: `${s.defaultAmount} ${s.unit}` }] : [];
  if (!s.benefitsSummary || s.benefitsSummary.length === 0) s.benefitsSummary = analyzeSupplementIngredients(s.ingredients).summary;
  if (s.addMacrosToDiary == null) s.addMacrosToDiary = false;
}

export const db = new NutritionDB();

// Invariantes del dominio en la base misma (no cambia el esquema v15): nada absurdo (NaN, negativos, 999.999 kcal,
// fechas rotas) se guarda, venga de un formulario, de la voz, de la IA o de un respaldo.
for (const name of Object.keys(ROW_INVARIANTS)) {
  const table = db.table(name);
  table.hook('creating', (_pk, obj) => assertRow(name, obj as Record<string, unknown>));
  table.hook('updating', (mods, _pk, obj) => {
    const next: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
    for (const [k, v] of Object.entries(mods as Record<string, unknown>)) {
      if (!k.includes('.')) next[k] = v;
    }
    assertRow(name, next);
  });
}

// ---------------------------------------------------------------------------
// Respaldo JSON (formato en services/backupService.ts)
// ---------------------------------------------------------------------------

/** Lee todas las tablas de respaldo tal como están en el dispositivo. */
export async function exportAllTables(): Promise<Partial<Record<BackupTable, Row[]>>> {
  const out: Partial<Record<BackupTable, Row[]>> = {};
  for (const name of BACKUP_TABLES) {
    const table = db.tables.find((t) => t.name === name);
    if (table) out[name] = (await table.toArray()) as Row[];
  }
  return out;
}

export async function createBackup(): Promise<KcalaBackup> {
  return buildBackup(await exportAllTables(), db.verno);
}

/**
 * Restaura un respaldo ya validado, todo en una sola transacción (si algo falla, no cambia nada).
 * Reemplaza las tablas que trae el archivo; las que no trae (ej. entrenos en un respaldo viejo) quedan como están.
 * La API Key guardada en este celular se conserva.
 */
export async function restoreBackup(backup: KcalaBackup): Promise<void> {
  const tables = BACKUP_TABLES.filter((t) => backup.data[t]).map((t) => db.table(t));
  await db.transaction('rw', tables, async () => {
    const currentKey = (await db.profile.get(1))?.geminiApiKey;
    for (const name of BACKUP_TABLES) {
      const rows = backup.data[name];
      if (!rows) continue;
      const table = db.table(name);
      await table.clear();
      if (name === 'profile') {
        await table.bulkPut(
          (rows as unknown as UserProfile[]).map((p) => ({
            ...p,
            waterGoalMl: p.waterGoalMl ?? DEFAULT_WATER_GOAL_ML,
            ...(p.id === 1 && currentKey ? { geminiApiKey: currentKey } : {}),
          })),
        );
      } else {
        await table.bulkPut(rows);
      }
    }
  });
}
