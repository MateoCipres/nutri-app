import type { Macros, SupplementCategory, SupplementIngredient } from '../types/nutrition';
import { parseLocaleNumber, round1 } from './nutritionMath';
import { askGeminiJson, compressImageToBase64, parseNutritionText, recognizeTextOffline } from './ocrService';
import { findNutrient, normalizeText } from './supplementBenefitsData';

export interface SupplementDraft {
  name: string;
  category: SupplementCategory;
  servingLabel: string;
  defaultAmount: number;
  unit: string;
  macrosPerServing?: Macros;
  ingredients: SupplementIngredient[];
}

export interface SupplementScanResult {
  draft: SupplementDraft;
  engine: 'gemini' | 'tesseract';
  notice?: string;
}

const CATEGORIES: SupplementCategory[] = ['creatina', 'proteina', 'vitaminas', 'otro'];

const SUPPLEMENT_PROMPT = `Sos un lector de etiquetas de suplementos deportivos y complejos vitamínicos (creatina, proteína en polvo, multivitamínicos). La etiqueta puede estar en español con coma decimal.
Devolvé SOLO un JSON con esta forma exacta:
{"name": string, "category": "creatina" | "proteina" | "vitaminas" | "otro", "servingLabel": string, "defaultAmount": number, "unit": string, "macrosPerServing": {"calories": number, "protein": number, "carbs": number, "fat": number}, "ingredients": [{"name": string, "amount": string}]}
Reglas:
- servingLabel es la porción que indica la etiqueta, por ejemplo "1 scoop (30g)", "1 comprimido", "5 g".
- defaultAmount y unit describen esa porción en la unidad en que se toma (ej. 5 y "g", 1 y "cápsula", 30 y "g").
- macrosPerServing son las calorías y macros POR PORCIÓN (no por 100 g). Si la etiqueta no los trae, poné 0.
- ingredients lista cada vitamina, mineral o activo con su cantidad por porción y unidad tal como figura (ej. {"name": "Vitamina B12", "amount": "2,4 µg"}, {"name": "Creatina monohidratada", "amount": "5 g"}). No incluyas excipientes (celulosa, estearato, colorantes) ni las filas de calorías y macros.
- Si hay kJ y kcal, usá kcal. Usá punto decimal en los números.`;

const num = (v: unknown): number => {
  const n = parseLocaleNumber(v as string | number | null | undefined);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export function normalizeSupplementDraft(raw: Record<string, unknown>): SupplementDraft {
  const category = CATEGORIES.includes(raw.category as SupplementCategory) ? (raw.category as SupplementCategory) : 'otro';
  const m = (raw.macrosPerServing ?? {}) as Record<string, unknown>;
  const macros: Macros = { calories: Math.round(num(m.calories)), protein: round1(num(m.protein)), carbs: round1(num(m.carbs)), fat: round1(num(m.fat)) };
  const hasMacros = macros.calories > 0 || macros.protein > 0 || macros.carbs > 0 || macros.fat > 0;
  const ingredients = Array.isArray(raw.ingredients)
    ? (raw.ingredients as Record<string, unknown>[])
        .map((i) => ({ name: String(i?.name ?? '').trim(), amount: String(i?.amount ?? '').trim() }))
        .filter((i) => i.name)
    : [];
  const defaultAmount = num(raw.defaultAmount) || 1;
  const unit = String(raw.unit ?? '').trim() || (category === 'vitaminas' ? 'cápsula' : 'g');
  return {
    name: String(raw.name ?? '').trim(),
    category,
    servingLabel: String(raw.servingLabel ?? '').trim() || `${defaultAmount} ${unit}`,
    defaultAmount: round1(defaultAmount),
    unit,
    macrosPerServing: hasMacros ? macros : undefined,
    ingredients,
  };
}

// ---------------------------------------------------------------------------
// Lectura offline (Tesseract): busca vitaminas, minerales y activos con su cantidad
// ---------------------------------------------------------------------------

const AMOUNT = String.raw`(\d+(?:[.,]\d+)?)\s*(mcg|µg|μg|ug|mg|g|ui|iu)\b`;

const KEYWORDS: { label: string; re: RegExp }[] = [
  { label: 'Creatina monohidratada', re: /creatin[a-z]*(?:\s+monohidrat[a-z]*)?/ },
  { label: 'Vitamina A', re: /vitamina\s*a\b/ },
  { label: 'Vitamina B1', re: /vitamina\s*b1\b|tiamina/ },
  { label: 'Vitamina B2', re: /vitamina\s*b2\b|riboflavina/ },
  { label: 'Vitamina B3', re: /vitamina\s*b3\b|niacina/ },
  { label: 'Vitamina B5', re: /vitamina\s*b5\b|pantotenico/ },
  { label: 'Vitamina B6', re: /vitamina\s*b6\b|piridoxina/ },
  { label: 'Vitamina B12', re: /vitamina\s*b12\b|cobalamina/ },
  { label: 'Ácido fólico', re: /acido\s*folico|folato/ },
  { label: 'Biotina', re: /biotina/ },
  { label: 'Vitamina C', re: /vitamina\s*c\b/ },
  { label: 'Vitamina D', re: /vitamina\s*d3?\b/ },
  { label: 'Vitamina E', re: /vitamina\s*e\b/ },
  { label: 'Magnesio', re: /magnesio/ },
  { label: 'Zinc', re: /\bzinc\b|\bcinc\b/ },
  { label: 'Hierro', re: /hierro/ },
  { label: 'Calcio', re: /calcio/ },
  { label: 'Cafeína', re: /cafeina/ },
  { label: 'Omega 3', re: /omega\s*3|\bepa\b|\bdha\b/ },
];

export function parseSupplementText(text: string): SupplementDraft {
  const t = normalizeText(text).replace(/[|]/g, ' ');
  const lines = t.split(/\n+/);
  const ingredients: SupplementIngredient[] = [];
  for (const k of KEYWORDS) {
    // El nombre suele aparecer también en el título del envase: preferir la línea que trae la cantidad.
    const candidates = lines.filter((l) => k.re.test(l));
    if (candidates.length === 0) continue;
    const amountIn = (l: string) => l.slice(l.search(k.re)).match(new RegExp(AMOUNT));
    const m = candidates.map(amountIn).find((x) => x) ?? null;
    const unit = m ? m[2].replace(/µg|μg|ug/, 'mcg').replace('iu', 'UI').replace('ui', 'UI') : '';
    ingredients.push({ name: k.label, amount: m ? `${m[1]} ${unit}` : '' });
  }

  // Macros por porción para proteínas en polvo (reutiliza el parser de tablas nutricionales).
  const n = parseNutritionText(text);
  const hasMacros = n.protein >= 5 || n.calories >= 20;
  const isProtein = /whey|proteina\s+(de suero|aislada|concentrada)|isolate/.test(t) || (hasMacros && n.protein >= 10);
  const creatine = ingredients.find((i) => i.name.startsWith('Creatina'));
  const micro = ingredients.filter((i) => !i.name.startsWith('Creatina'));

  const category: SupplementCategory = isProtein ? 'proteina' : creatine && micro.length < 2 ? 'creatina' : micro.length >= 2 ? 'vitaminas' : 'otro';
  if (isProtein && !ingredients.some((i) => findNutrient(i.name)?.key === 'proteina')) {
    ingredients.unshift({ name: 'Proteína de suero (whey)', amount: n.protein ? `${n.protein} g` : '' });
  }
  const creatineGrams = creatine ? parseLocaleNumber(creatine.amount) : NaN;
  const defaultAmount = category === 'proteina' ? n.baseAmount : category === 'creatina' && creatineGrams > 0 ? creatineGrams : 1;
  const unit = category === 'proteina' || category === 'creatina' ? 'g' : 'cápsula';

  return {
    name: '',
    category,
    servingLabel: category === 'proteina' ? `1 scoop (${n.baseAmount}g)` : `${defaultAmount} ${unit}`,
    defaultAmount,
    unit,
    macrosPerServing: hasMacros ? { calories: n.calories, protein: n.protein, carbs: n.carbs, fat: n.fat } : undefined,
    ingredients,
  };
}

/** Gemini si hay API Key y conexión; si no (o si falla), lectura offline por palabras clave. */
export async function scanSupplementLabel(file: File, apiKey?: string, onProgress?: (msg: string) => void): Promise<SupplementScanResult> {
  onProgress?.('Optimizando la foto…');
  const dataUrl = await compressImageToBase64(file);
  const key = apiKey?.trim();
  let notice: string | undefined;
  if (key && navigator.onLine) {
    try {
      onProgress?.('Analizando el suplemento con Gemini…');
      const raw = (await askGeminiJson(SUPPLEMENT_PROMPT, dataUrl, key)) as Record<string, unknown>;
      return { draft: normalizeSupplementDraft(raw ?? {}), engine: 'gemini' };
    } catch (err) {
      notice = `Gemini falló (${(err as Error).message}). Se usó el lector offline: revisá los datos.`;
    }
  } else {
    notice = key ? 'Sin conexión: se usó el lector offline. Revisá los datos.' : 'Sin API Key de Gemini: se usó el lector offline. Revisá los datos.';
  }
  try {
    const text = await recognizeTextOffline(dataUrl, onProgress);
    const draft = parseSupplementText(text);
    if (draft.ingredients.length === 0 && !draft.macrosPerServing) notice = 'No se reconocieron vitaminas ni activos en la foto. Completalos a mano o probá con una foto más nítida.';
    return { draft, engine: 'tesseract', notice };
  } catch (err) {
    throw new Error(`No se pudo leer la etiqueta (${(err as Error).message}). La primera vez el lector offline necesita internet para descargar el idioma.`);
  }
}
