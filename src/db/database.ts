import Dexie, { type Table } from 'dexie';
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
  }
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
}

const ALL_TABLES = () => [db.foods, db.entries, db.profile, db.recipes, db.waterLogs, db.supplements, db.supplementLogs, db.weightLogs];

export async function exportBackup(): Promise<BackupFile> {
  const [foods, entries, profile, recipes, waterLogs, supplements, supplementLogs, weightLogs] = await Promise.all(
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
    await Promise.all(ALL_TABLES().map((t) => t.clear()));
    await db.foods.bulkPut(d.foods);
    await db.entries.bulkPut(d.entries);
    await db.profile.bulkPut(d.profile.map((p) => ({ ...p, waterGoalMl: p.waterGoalMl ?? DEFAULT_WATER_GOAL_ML })));
    if (d.recipes) await db.recipes.bulkPut(d.recipes);
    if (d.waterLogs) await db.waterLogs.bulkPut(d.waterLogs);
    if (d.supplements) await db.supplements.bulkPut(d.supplements);
    if (d.supplementLogs) await db.supplementLogs.bulkPut(d.supplementLogs);
    if (d.weightLogs) await db.weightLogs.bulkPut(d.weightLogs);
  });
  return { foods: d.foods.length, entries: d.entries.length };
}
