import { db, fillSupplementDefaults } from './database';
import { missingOfficialFoods, OFFICIAL_AR_FOODS, OFFICIAL_AR_FOODS_V2, type OfficialFood } from './officialFoods';
import { calculateGoalsFromProfile } from '../services/nutritionMath';
import { buildRecipeIngredient, sumRecipeIngredients } from '../services/progressMath';
import { DEFAULT_WATER_GOAL_ML, type FoodItem, type Supplement, type UserProfile } from '../types/nutrition';
import { uid } from '../utils/helpers';

type SeedFood = Omit<FoodItem, 'id' | 'createdAt' | 'portions' | 'source'> & { portions: [string, number][] };

const SEED_FOODS: SeedFood[] = [
  { name: 'Pasta de maní', unitType: 'g', baseAmount: 15, calories: 89, protein: 4.1, carbs: 2.1, fat: 7.5, portions: [['1 cucharada', 15], ['1 cucharadita', 5]] },
  { name: 'Banana', unitType: 'g', baseAmount: 100, calories: 89, protein: 1.1, carbs: 22.8, fat: 0.3, portions: [['1 banana mediana', 120], ['1 banana chica', 90]] },
  { name: 'Avena arrollada', unitType: 'g', baseAmount: 40, calories: 152, protein: 5.2, carbs: 27.0, fat: 2.8, portions: [['1/2 taza / porción', 40], ['1 cucharada sopera', 12]] },
  { name: 'Leche descremada', unitType: 'ml', baseAmount: 200, calories: 68, protein: 6.6, carbs: 9.6, fat: 0.2, portions: [['1 vaso', 250], ['Medio litro', 500], ['1 taza', 200]] },
  { name: 'Proteína Whey', unitType: 'g', baseAmount: 30, calories: 120, protein: 24.0, carbs: 3.0, fat: 1.5, portions: [['1 scoop', 30], ['1 scoop y medio', 45]] },
  { name: 'Huevo entero', unitType: 'g', baseAmount: 55, calories: 78, protein: 6.3, carbs: 0.6, fat: 5.3, portions: [['1 unidad mediana', 55]] },
  { name: 'Yogur bebible descremado', unitType: 'ml', baseAmount: 200, calories: 92, protein: 6.8, carbs: 14.0, fat: 0.8, portions: [['1 vaso', 200], ['1 botella chica', 190]] },
  { name: 'Miel pura', unitType: 'g', baseAmount: 20, calories: 61, protein: 0.1, carbs: 16.5, fat: 0, portions: [['1 cucharada', 20], ['1 cucharadita', 7]] },
];

export const DEFAULT_PROFILE_BODY = {
  weightKg: 75,
  heightCm: 175,
  age: 25,
  sex: 'M',
  activityLevel: 1.55,
  goalType: 'mantenimiento',
} as const satisfies Pick<UserProfile, 'weightKg' | 'heightCm' | 'age' | 'sex' | 'activityLevel' | 'goalType'>;

/**
 * La API Key de Gemini es SÓLO la que cada usuario carga en su perfil (queda en su celular).
 * v11.1: se quitó la "clave de fábrica" (VITE_GEMINI_API_KEY): toda variable VITE_ termina escrita en el bundle público
 * de dist/. scripts/check-dist-secrets.mjs hace fallar el build si aparece una clave en dist/.
 */
export function resolveGeminiApiKey(profile: Pick<UserProfile, 'geminiApiKey'> | undefined): string | undefined {
  return profile?.geminiApiKey?.trim() || undefined;
}

const SEED_V2_FLAG = 'nutri-seed-v2';

/** Receta de ejemplo: se arma con los alimentos guardados para usar sus valores reales. */
async function seedExampleRecipe() {
  const foods = await db.foods.toArray();
  const find = (name: string) => foods.find((f) => f.name.toLowerCase() === name.toLowerCase());
  const parts: [string, string, number][] = [
    ['Banana', '1 banana mediana', 120],
    ['Leche descremada', '250 ml', 250],
    ['Pasta de maní', '1 cucharada', 15],
  ];
  const ingredients = parts
    .map(([name, label, amount]) => {
      const food = find(name);
      return food ? buildRecipeIngredient(food, amount, label) : null;
    })
    .filter((i): i is NonNullable<typeof i> => i !== null);
  if (ingredients.length === 0) return;
  await db.recipes.add({ name: 'Batido Energético Base', ingredients, ...sumRecipeIngredients(ingredients), createdAt: Date.now() });
}

const OFFICIAL_FOODS_FLAG = 'nutri-official-ar-foods-v1';

/**
 * Agrega el catálogo de comidas argentinas y frescos. Compara uno por uno por nombre normalizado
 * e inserta sólo los que faltan: nunca modifica ni borra alimentos existentes.
 * Corre una vez por versión del catálogo, así no reaparecen los que el usuario borre a propósito.
 */
/** Cada ampliación del catálogo tiene su propia marca: se agrega una sola vez y sin tocar lo existente. */
const OFFICIAL_CATALOGS: { flag: string; foods: OfficialFood[] }[] = [
  { flag: OFFICIAL_FOODS_FLAG, foods: OFFICIAL_AR_FOODS },
  { flag: 'nutri-official-ar-foods-v2', foods: OFFICIAL_AR_FOODS_V2 },
];

export async function ensureOfficialArgentineFoods(): Promise<number> {
  let total = 0;
  for (const c of OFFICIAL_CATALOGS) total += await addOfficialCatalog(c.flag, c.foods);
  return total;
}

async function addOfficialCatalog(flag: string, catalog: OfficialFood[]): Promise<number> {
  if (localStorage.getItem(flag) === '1') return 0;
  const added = await db.transaction('rw', db.foods, async () => {
    const missing = missingOfficialFoods(await db.foods.toArray(), catalog);
    const now = Date.now();
    await db.foods.bulkAdd(
      missing.map((f, i) => ({
        name: f.name,
        brand: `Ref: ${f.ref}`,
        unitType: f.unitType,
        baseAmount: f.baseAmount,
        calories: f.calories,
        protein: f.protein,
        carbs: f.carbs,
        fat: f.fat,
        portions: f.portions.map(([label, gramsOrMl]) => ({ id: uid(), label, gramsOrMl })),
        source: f.ref.startsWith('USDA') ? ('usda' as const) : ('manual' as const),
        createdAt: now + i,
      })),
    );
    return missing.length;
  });
  localStorage.setItem(flag, '1');
  return added;
}

let seeding: Promise<void> | null = null;

/** Carga datos iniciales una sola vez (idempotente aunque StrictMode lo llame dos veces). Nunca borra datos existentes. */
export function seedInitialData(): Promise<void> {
  if (!seeding) {
    seeding = db.transaction('rw', [db.foods, db.profile, db.recipes, db.supplements], async () => {
      if ((await db.foods.count()) === 0) {
        const now = Date.now();
        await db.foods.bulkAdd(
          SEED_FOODS.map((f, i) => ({
            ...f,
            portions: f.portions.map(([label, gramsOrMl]) => ({ id: uid(), label, gramsOrMl })),
            source: 'manual' as const,
            createdAt: now + i,
          })),
        );
      }
      if ((await db.profile.count()) === 0) {
        const goals = calculateGoalsFromProfile(DEFAULT_PROFILE_BODY);
        await db.profile.put({
          id: 1,
          ...DEFAULT_PROFILE_BODY,
          targetCalories: goals.targetCalories,
          targetProtein: goals.targetProtein,
          targetCarbs: goals.targetCarbs,
          targetFat: goals.targetFat,
          manualOverride: false,
          waterGoalMl: DEFAULT_WATER_GOAL_ML,
        });
      }
      // Datos de ejemplo de la v2: sólo la primera vez, así no reaparecen si el usuario los borra.
      if (localStorage.getItem(SEED_V2_FLAG) !== '1') {
        if ((await db.recipes.count()) === 0) await seedExampleRecipe();
        if ((await db.supplements.count()) === 0) {
          const now = Date.now();
          const seeded: Supplement[] = [
            { name: 'Creatina Monohidratada', defaultAmount: 5, unit: 'g', active: true, createdAt: now },
            { name: 'Multivitamínico / Vitaminas', defaultAmount: 1, unit: 'cápsula', active: true, createdAt: now + 1 },
          ];
          seeded.forEach(fillSupplementDefaults);
          await db.supplements.bulkAdd(seeded);
        }
      }
    });
    seeding = seeding.then(async () => {
      localStorage.setItem(SEED_V2_FLAG, '1');
      await ensureOfficialArgentineFoods();
    });
    seeding.then(
      () => undefined,
      () => {
        seeding = null;
      },
    );
  }
  return seeding;
}
