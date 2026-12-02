import Dexie, { type Table } from 'dexie';
import type { FoodItem, MealEntry, UserProfile } from '../types/nutrition';

export class NutritionDB extends Dexie {
  foods!: Table<FoodItem, number>;
  entries!: Table<MealEntry, number>;
  profile!: Table<UserProfile, number>;

  constructor() {
    super('nutri-app');
    this.version(1).stores({
      foods: '++id, name, source, createdAt',
      entries: '++id, date, stage, foodId',
      profile: 'id',
    });
  }
}

export const db = new NutritionDB();

// ---------------------------------------------------------------------------
// Respaldo JSON
// ---------------------------------------------------------------------------

export interface BackupFile {
  app: 'nutri-app';
  version: 1;
  exportedAt: string;
  foods: FoodItem[];
  entries: MealEntry[];
  profile: UserProfile[];
}

export async function exportBackup(): Promise<BackupFile> {
  const [foods, entries, profile] = await Promise.all([db.foods.toArray(), db.entries.toArray(), db.profile.toArray()]);
  return { app: 'nutri-app', version: 1, exportedAt: new Date().toISOString(), foods, entries, profile };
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
  const { foods, entries, profile } = data as BackupFile;
  await db.transaction('rw', db.foods, db.entries, db.profile, async () => {
    await Promise.all([db.foods.clear(), db.entries.clear(), db.profile.clear()]);
    await db.foods.bulkPut(foods);
    await db.entries.bulkPut(entries);
    await db.profile.bulkPut(profile);
  });
  return { foods: foods.length, entries: entries.length };
}
