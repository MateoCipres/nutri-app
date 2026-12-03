import Dexie, { type Table } from 'dexie';
import { analyzeSupplementIngredients } from '../services/supplementBenefitsData';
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
} from '../types/nutrition';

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

// ---------------------------------------------------------------------------
// Respaldo JSON
// ---------------------------------------------------------------------------

export interface BackupFile {
  app: 'nutri-app';
  version: 1 | 2;
  exportedAt: string;
  foods: FoodItem[];
  entries: MealEntry[];
  profile: UserProfile[];
  recipes?: SavedRecipe[];
  waterLogs?: WaterLog[];
  supplements?: Supplement[];
  supplementLogs?: SupplementLog[];
  weightLogs?: WeightLog[];
  workoutLogs?: WorkoutLog[];
}

const ALL_TABLES = () => [db.foods, db.entries, db.profile, db.recipes, db.waterLogs, db.supplements, db.supplementLogs, db.weightLogs, db.workoutLogs];

export async function exportBackup(): Promise<BackupFile> {
  const [foods, entries, profile, recipes, waterLogs, supplements, supplementLogs, weightLogs, workoutLogs] = await Promise.all(
    ALL_TABLES().map((t) => t.toArray()),
  );
  return {
    app: 'nutri-app',
    version: 2,
    exportedAt: new Date().toISOString(),
    foods: foods as FoodItem[],
    entries: entries as MealEntry[],
    profile: profile as UserProfile[],
    recipes: recipes as SavedRecipe[],
    waterLogs: waterLogs as WaterLog[],
    supplements: supplements as Supplement[],
    supplementLogs: supplementLogs as SupplementLog[],
    weightLogs: weightLogs as WeightLog[],
    workoutLogs: workoutLogs as WorkoutLog[],
  };
}

export async function importBackup(raw: string): Promise<{ foods: number; entries: number }> {
  let data: Partial<BackupFile>;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('El archivo no es un JSON válido.');
  }
  if (data.app !== 'nutri-app' || !Array.isArray(data.foods) || !Array.isArray(data.entries) || !Array.isArray(data.profile)) {
    throw new Error('El archivo no es un respaldo de esta app.');
  }
  const d = data as BackupFile;
  await db.transaction('rw', ALL_TABLES(), async () => {
    // Un respaldo anterior a v6 no trae entrenos: en ese caso se conservan los que ya hay.
    await Promise.all(ALL_TABLES().filter((t) => t !== db.workoutLogs || d.workoutLogs).map((t) => t.clear()));
    await db.foods.bulkPut(d.foods);
    await db.entries.bulkPut(d.entries);
    await db.profile.bulkPut(d.profile.map((p) => ({ ...p, waterGoalMl: p.waterGoalMl ?? DEFAULT_WATER_GOAL_ML })));
    if (d.recipes) await db.recipes.bulkPut(d.recipes);
    if (d.waterLogs) await db.waterLogs.bulkPut(d.waterLogs);
    if (d.supplements) await db.supplements.bulkPut(d.supplements);
    if (d.supplementLogs) await db.supplementLogs.bulkPut(d.supplementLogs);
    if (d.weightLogs) await db.weightLogs.bulkPut(d.weightLogs);
    if (d.workoutLogs) await db.workoutLogs.bulkPut(d.workoutLogs);
  });
  return { foods: d.foods.length, entries: d.entries.length };
}
