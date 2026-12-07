import type { FoodItem, SavedRecipe, Supplement } from '../types/nutrition';

/** Lo del usuario de la captura: alimentos propios, la combinada "Batido" y sus dos suplementos. */
const food = (id: number, name: string, unitType: 'g' | 'ml', kcal: number, p: number, c: number, f: number, portions: FoodItem['portions'] = []): FoodItem => ({
  id, name, unitType, baseAmount: 100, calories: kcal, protein: p, carbs: c, fat: f, portions, source: 'ocr', createdAt: id,
});
export const FOODS: FoodItem[] = [
  food(11, 'Leche descremada', 'ml', 34, 3.3, 4.8, 0.1),
  food(12, 'Avena Instantánea', 'g', 404, 13, 64, 7),
  food(13, 'NESTUM Arroz', 'g', 377, 6, 85, 1),
  food(14, 'pasta de Maní', 'g', 593, 25, 16, 48),
  food(15, 'Miel de abejas', 'g', 320, 0.3, 80, 0),
  food(16, 'Proteína Whey', 'g', 400, 80, 8, 5, [{ id: 'w', label: '1 scoop', gramsOrMl: 30 }]),
];
const ing = (f: FoodItem, g: number, label = `${g} ${f.unitType}`) => ({ foodId: f.id!, foodName: f.name, portionLabel: label, totalGramsOrMl: g, calories: Math.round((f.calories * g) / 100), protein: (f.protein * g) / 100, carbs: (f.carbs * g) / 100, fat: (f.fat * g) / 100 });
const BANANA = { foodId: 0, foodName: 'Banana', portionLabel: '1 unidad', totalGramsOrMl: 120, calories: 107, protein: 1.3, carbs: 27, fat: 0.4 };
const ings = [ing(FOODS[0], 250), BANANA, ing(FOODS[1], 45), ing(FOODS[2], 31), ing(FOODS[3], 15), ing(FOODS[4], 20), ing(FOODS[5], 30, '1 scoop')];
export const BATIDO: SavedRecipe = {
  id: 5,
  name: 'Batido',
  ingredients: ings,
  totalCalories: ings.reduce((a, x) => a + x.calories, 0),
  totalProtein: ings.reduce((a, x) => a + x.protein, 0),
  totalCarbs: ings.reduce((a, x) => a + x.carbs, 0),
  totalFat: ings.reduce((a, x) => a + x.fat, 0),
  totalGramsOrMl: ings.reduce((a, x) => a + x.totalGramsOrMl, 0),
  createdAt: 1,
} as SavedRecipe;
export const SUPPS: Supplement[] = [
  { id: 1, name: 'Vegetal Protein Isolate Gold Nutrition', defaultAmount: 35, unit: 'g', active: true, createdAt: 1, addMacrosToDiary: true, macrosPerServing: { calories: 130, protein: 27, carbs: 2, fat: 1.5 } },
  { id: 2, name: 'Creatina + Magnesio', defaultAmount: 7.5, unit: 'g', active: true, createdAt: 2 },
];
export const FRASE2 =
  'Me merendé un batido con banana, leche entera, aproximadamente 250 ml, 400 ml de agua, un scoop y medio de avena instantánea, un scoop y un cuarto de Nestum, una cucharada de pasta de maní y una cucharada de miel, un scoop de la proteína que tengo en el suplemento y un scoop de la creatina que tengo en el suplemento.';
