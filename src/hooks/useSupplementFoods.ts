import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db } from '../db/database';
import { supplementFoods } from '../services/supplementFoods';
import type { FoodItem } from '../types/nutrition';

/** Tus suplementos activos como alimentos (con la medida de cada uno), para elegirlos al cargar una comida. */
export function useSupplementFoods(): FoodItem[] {
  const sups = useLiveQuery(() => db.supplements.toArray(), []);
  return useMemo(() => supplementFoods(sups ?? []), [sups]);
}
