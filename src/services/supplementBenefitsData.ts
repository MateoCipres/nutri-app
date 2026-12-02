/**
 * Base de conocimiento de micronutrientes y suplementos deportivos.
 *
 * Criterio: cada beneficio corresponde a una declaración de propiedades saludables autorizada por la EFSA
 * (Reglamento UE 432/2012 y posteriores), a las fichas del NIH Office of Dietary Supplements, o — para
 * suplementos deportivos sin declaración EFSA (creatina como volumen celular, whey) — a las posturas oficiales
 * de la International Society of Sports Nutrition (ISSN). La fuente de cada frase va en `source`.
 * Las referencias diarias (RDA/AI) son las del NIH para adultos de 19 a 50 años.
 *
 * No es consejo médico: describe para qué sirve cada nutriente según esas entidades, no diagnostica ni trata.
 */

export type BenefitCategory = 'Energía y Fatiga' | 'Sueño y Recuperación' | 'Fuerza y Músculo' | 'Inmunidad y Huesos' | 'Sistema Nervioso' | 'Corazón y Cerebro';

export type BenefitSource = 'EFSA' | 'NIH' | 'ISSN';

export interface Benefit {
  text: string;
  source: BenefitSource;
}

export interface ReferenceIntake {
  /** Cantidad de referencia diaria para hombres y mujeres adultos. */
  male: number;
  female: number;
  unit: 'mg' | 'mcg' | 'g';
  kind: 'RDA' | 'AI' | 'Dosis de estudio' | 'Límite seguro';
  note?: string;
}

export interface NutrientInfo {
  key: string;
  label: string;
  category: BenefitCategory;
  /** Frase corta para el resumen de la tarjeta (ej. "Menos cansancio y fatiga"). */
  summaryTag: string;
  aliases: RegExp;
  benefits: Benefit[];
  reference?: ReferenceIntake;
}

export const NUTRIENTS: NutrientInfo[] = [
  {
    key: 'creatina',
    label: 'Creatina monohidratada',
    category: 'Fuerza y Músculo',
    summaryTag: 'Más fuerza explosiva',
    aliases: /creatin/,
    benefits: [
      { text: 'Aumenta el rendimiento físico en series sucesivas de ejercicio corto y de alta intensidad (con 3 g/día).', source: 'EFSA' },
      { text: 'Aumenta las reservas de fosfocreatina muscular, lo que permite más repeticiones y potencia en entrenamientos de fuerza.', source: 'ISSN' },
      { text: 'Aumenta el agua dentro de la célula muscular (volumen celular); no es retención bajo la piel.', source: 'ISSN' },
    ],
    reference: { male: 3, female: 3, unit: 'g', kind: 'Dosis de estudio', note: 'EFSA: 3 g/día. ISSN: 3–5 g/día de mantenimiento.' },
  },
  {
    key: 'proteina',
    label: 'Proteína (whey / aislada)',
    category: 'Fuerza y Músculo',
    summaryTag: 'Recuperación y masa muscular',
    aliases: /whey|suero de leche|proteina (de suero|aislada|concentrada)|aislado de proteina|isolate|^proteinas?$/,
    benefits: [
      { text: 'Las proteínas contribuyen a aumentar y a conservar la masa muscular.', source: 'EFSA' },
      { text: 'Las proteínas contribuyen al mantenimiento de los huesos en condiciones normales.', source: 'EFSA' },
      { text: 'Aporta aminoácidos esenciales (en especial leucina) que estimulan la síntesis de proteína muscular después de entrenar.', source: 'ISSN' },
    ],
    reference: { male: 0, female: 0, unit: 'g', kind: 'Dosis de estudio', note: 'ISSN: 1,4–2,0 g de proteína por kg de peso al día en total; 20–40 g por toma.' },
  },
  {
    key: 'b1',
    label: 'Vitamina B1 (tiamina)',
    category: 'Energía y Fatiga',
    summaryTag: 'Metabolismo energético',
    aliases: /\bb1\b|tiamina|thiamin/,
    benefits: [
      { text: 'Contribuye al metabolismo energético normal.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema nervioso y del corazón.', source: 'EFSA' },
    ],
    reference: { male: 1.2, female: 1.1, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'b2',
    label: 'Vitamina B2 (riboflavina)',
    category: 'Energía y Fatiga',
    summaryTag: 'Menos cansancio y fatiga',
    aliases: /\bb2\b|riboflavin/,
    benefits: [
      { text: 'Contribuye al metabolismo energético normal.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye a proteger las células frente al daño oxidativo.', source: 'EFSA' },
    ],
    reference: { male: 1.3, female: 1.1, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'b3',
    label: 'Vitamina B3 (niacina)',
    category: 'Energía y Fatiga',
    summaryTag: 'Menos cansancio y fatiga',
    aliases: /\bb3\b|niacin|nicotinamid|\bpp\b/,
    benefits: [
      { text: 'Contribuye al metabolismo energético normal.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema nervioso.', source: 'EFSA' },
    ],
    reference: { male: 16, female: 14, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'b5',
    label: 'Vitamina B5 (ácido pantoténico)',
    category: 'Energía y Fatiga',
    summaryTag: 'Menos cansancio y fatiga',
    aliases: /\bb5\b|pantoten/,
    benefits: [
      { text: 'Contribuye al metabolismo energético normal.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye al rendimiento intelectual normal.', source: 'EFSA' },
    ],
    reference: { male: 5, female: 5, unit: 'mg', kind: 'AI' },
  },
  {
    key: 'b6',
    label: 'Vitamina B6 (piridoxina)',
    category: 'Energía y Fatiga',
    summaryTag: 'Menos cansancio y fatiga',
    aliases: /\bb6\b|piridox|pyridox/,
    benefits: [
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye al metabolismo normal de las proteínas y del glucógeno.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema nervioso y del sistema inmunitario.', source: 'EFSA' },
    ],
    reference: { male: 1.3, female: 1.3, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'b12',
    label: 'Vitamina B12 (cobalamina)',
    category: 'Sistema Nervioso',
    summaryTag: 'Energía y sistema nervioso',
    aliases: /\bb12\b|cobalamin|cianocobal|metilcobal/,
    benefits: [
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema nervioso.', source: 'EFSA' },
      { text: 'Contribuye a la formación normal de glóbulos rojos.', source: 'EFSA' },
    ],
    reference: { male: 2.4, female: 2.4, unit: 'mcg', kind: 'RDA' },
  },
  {
    key: 'folato',
    label: 'Ácido fólico (B9)',
    category: 'Energía y Fatiga',
    summaryTag: 'Menos cansancio y fatiga',
    aliases: /folic|folato|\bb9\b/,
    benefits: [
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye a la formación normal de la sangre y al funcionamiento del sistema inmunitario.', source: 'EFSA' },
    ],
    reference: { male: 400, female: 400, unit: 'mcg', kind: 'RDA', note: 'En DFE (equivalentes de folato).' },
  },
  {
    key: 'biotina',
    label: 'Biotina (B7)',
    category: 'Energía y Fatiga',
    summaryTag: 'Metabolismo energético',
    aliases: /biotin|\bb7\b|\bb8\b/,
    benefits: [
      { text: 'Contribuye al metabolismo energético normal.', source: 'EFSA' },
      { text: 'Contribuye al mantenimiento del cabello y la piel en condiciones normales.', source: 'EFSA' },
    ],
    reference: { male: 30, female: 30, unit: 'mcg', kind: 'AI' },
  },
  {
    key: 'magnesio',
    label: 'Magnesio',
    category: 'Fuerza y Músculo',
    summaryTag: 'Músculo y menos fatiga',
    aliases: /magnes/,
    benefits: [
      { text: 'Contribuye al funcionamiento normal de los músculos y del sistema nervioso.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
      { text: 'Contribuye al equilibrio electrolítico y a la síntesis proteica normal.', source: 'EFSA' },
      { text: 'Contribuye al mantenimiento de los huesos en condiciones normales.', source: 'EFSA' },
    ],
    reference: { male: 400, female: 310, unit: 'mg', kind: 'RDA', note: 'Límite máximo de magnesio en suplementos: 350 mg/día (NIH).' },
  },
  {
    key: 'vitd',
    label: 'Vitamina D3',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Huesos, músculo e inmunidad',
    aliases: /vitamina\s*d\b|vit\.?\s*d\b|\bd3\b|colecalciferol|cholecalciferol/,
    benefits: [
      { text: 'Contribuye a la absorción normal del calcio y al mantenimiento de los huesos.', source: 'EFSA' },
      { text: 'Contribuye al mantenimiento del funcionamiento normal de los músculos.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema inmunitario.', source: 'EFSA' },
    ],
    reference: { male: 15, female: 15, unit: 'mcg', kind: 'RDA', note: '15 mcg = 600 UI.' },
  },
  {
    key: 'zinc',
    label: 'Zinc',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Defensas y síntesis proteica',
    aliases: /\bzinc\b|\bcinc\b/,
    benefits: [
      { text: 'Contribuye al funcionamiento normal del sistema inmunitario.', source: 'EFSA' },
      { text: 'Contribuye a la síntesis proteica normal y al metabolismo de los macronutrientes.', source: 'EFSA' },
      { text: 'Contribuye al mantenimiento de niveles normales de testosterona en sangre.', source: 'EFSA' },
    ],
    reference: { male: 11, female: 8, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'vitc',
    label: 'Vitamina C',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Defensas y antioxidante',
    aliases: /vitamina\s*c\b|vit\.?\s*c\b|ascorb/,
    benefits: [
      { text: 'Contribuye a proteger las células frente al daño oxidativo.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema inmunitario durante y después del ejercicio intenso (con 200 mg/día extra).', source: 'EFSA' },
      { text: 'Contribuye a la formación normal de colágeno.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
    ],
    reference: { male: 90, female: 75, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'hierro',
    label: 'Hierro',
    category: 'Energía y Fatiga',
    summaryTag: 'Oxígeno y menos cansancio',
    aliases: /hierro|\biron\b|ferros|ferric/,
    benefits: [
      { text: 'Contribuye al transporte normal de oxígeno en el cuerpo.', source: 'EFSA' },
      { text: 'Contribuye a la formación normal de glóbulos rojos y hemoglobina.', source: 'EFSA' },
      { text: 'Ayuda a disminuir el cansancio y la fatiga.', source: 'EFSA' },
    ],
    reference: { male: 8, female: 18, unit: 'mg', kind: 'RDA', note: 'No suplementar hierro sin indicación: el exceso es perjudicial (NIH).' },
  },
  {
    key: 'omega3',
    label: 'Omega 3 (EPA / DHA)',
    category: 'Corazón y Cerebro',
    summaryTag: 'Corazón y cerebro',
    aliases: /omega|\bepa\b|\bdha\b|aceite de pescado|fish oil/,
    benefits: [
      { text: 'EPA y DHA contribuyen al funcionamiento normal del corazón (con 250 mg/día).', source: 'EFSA' },
      { text: 'El DHA contribuye a mantener el funcionamiento normal del cerebro y de la visión (con 250 mg/día).', source: 'EFSA' },
    ],
    reference: { male: 250, female: 250, unit: 'mg', kind: 'Dosis de estudio', note: 'EFSA: 250 mg/día de EPA + DHA. El NIH no fija una RDA para EPA/DHA.' },
  },
  {
    key: 'cafeina',
    label: 'Cafeína / Pre-entreno',
    category: 'Sistema Nervioso',
    summaryTag: 'Alerta y resistencia',
    aliases: /cafein|caffein|guarana/,
    benefits: [
      { text: 'Aumenta el estado de alerta y la concentración (desde 75 mg).', source: 'EFSA' },
      { text: 'Aumenta el rendimiento y la capacidad de resistencia (3 mg/kg una hora antes del ejercicio).', source: 'EFSA' },
      { text: 'Reduce la percepción del esfuerzo durante el ejercicio.', source: 'EFSA' },
    ],
    reference: { male: 400, female: 400, unit: 'mg', kind: 'Límite seguro', note: 'EFSA: hasta 400 mg/día en adultos sanos; 200 mg por toma.' },
  },
  {
    key: 'vita',
    label: 'Vitamina A',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Visión e inmunidad',
    aliases: /vitamina\s*a\b|vit\.?\s*a\b|retinol|betacarot/,
    benefits: [
      { text: 'Contribuye al mantenimiento de la visión en condiciones normales.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal del sistema inmunitario.', source: 'EFSA' },
    ],
    reference: { male: 900, female: 700, unit: 'mcg', kind: 'RDA', note: 'En RAE (equivalentes de actividad de retinol).' },
  },
  {
    key: 'vite',
    label: 'Vitamina E',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Antioxidante',
    aliases: /vitamina\s*e\b|vit\.?\s*e\b|tocoferol|tocopherol/,
    benefits: [{ text: 'Contribuye a proteger las células frente al daño oxidativo.', source: 'EFSA' }],
    reference: { male: 15, female: 15, unit: 'mg', kind: 'RDA' },
  },
  {
    key: 'calcio',
    label: 'Calcio',
    category: 'Inmunidad y Huesos',
    summaryTag: 'Huesos y músculo',
    aliases: /calcio|calcium/,
    benefits: [
      { text: 'Es necesario para el mantenimiento de los huesos en condiciones normales.', source: 'EFSA' },
      { text: 'Contribuye al funcionamiento normal de los músculos.', source: 'EFSA' },
    ],
    reference: { male: 1000, female: 1000, unit: 'mg', kind: 'RDA' },
  },
];

// ---------------------------------------------------------------------------
// Análisis
// ---------------------------------------------------------------------------

export const normalizeText = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/µ|μ/g, 'mc')
    .trim();

export function findNutrient(name: string): NutrientInfo | undefined {
  const n = normalizeText(name);
  if (!n) return undefined;
  // Complejo B genérico: no se puede atribuir a una vitamina puntual.
  return NUTRIENTS.find((x) => x.aliases.test(n));
}

/** "375 mg" → { value: 375, unit: 'mg' }; "1.000 UI" de vitamina D → mcg. */
export function parseAmount(amount: string, nutrientKey?: string): { value: number; unit: 'mg' | 'mcg' | 'g' } | null {
  const a = normalizeText(amount).replace(/\s+/g, ' ');
  const m = a.match(/(\d+(?:[.,]\d+)*)\s*(mcg|ug|mg|g|ui|iu)\b/);
  if (!m) return null;
  let raw = m[1];
  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, '');
  const value = parseFloat(raw.replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  const unit = m[2];
  if (unit === 'ui' || unit === 'iu') {
    if (nutrientKey === 'vitd') return { value: value / 40, unit: 'mcg' };
    if (nutrientKey === 'vita') return { value: value * 0.3, unit: 'mcg' };
    if (nutrientKey === 'vite') return { value: value * 0.67, unit: 'mg' };
    return null;
  }
  return { value, unit: unit === 'ug' ? 'mcg' : (unit as 'mg' | 'mcg' | 'g') };
}

const toMg = (v: number, unit: 'mg' | 'mcg' | 'g') => (unit === 'g' ? v * 1000 : unit === 'mcg' ? v / 1000 : v);

export interface IngredientAnalysis {
  ingredientName: string;
  amount: string;
  nutrient: NutrientInfo;
  /** % de la referencia diaria (RDA/AI) que aporta esta porción, si se puede calcular. */
  percentOfReference?: number;
}

export interface SupplementAnalysis {
  matches: IngredientAnalysis[];
  unmatched: { name: string; amount: string }[];
  /** Frases cortas sin repetir, para `benefitsSummary`. */
  summary: string[];
  categories: BenefitCategory[];
}

/** Cruza los ingredientes escaneados o cargados con la base oficial y devuelve qué aporta cada uno. */
export function analyzeSupplementIngredients(ingredients: { name: string; amount: string }[], sex: 'M' | 'F' = 'M'): SupplementAnalysis {
  const matches: IngredientAnalysis[] = [];
  const unmatched: { name: string; amount: string }[] = [];
  const seen = new Set<string>();
  for (const ing of ingredients) {
    const nutrient = findNutrient(ing.name);
    if (!nutrient) {
      if (ing.name.trim()) unmatched.push(ing);
      continue;
    }
    if (seen.has(nutrient.key)) continue;
    seen.add(nutrient.key);
    let percentOfReference: number | undefined;
    const ref = nutrient.reference;
    const parsed = parseAmount(ing.amount, nutrient.key);
    if (ref && parsed && (ref.kind === 'RDA' || ref.kind === 'AI')) {
      const refValue = sex === 'M' ? ref.male : ref.female;
      if (refValue > 0) percentOfReference = Math.round((toMg(parsed.value, parsed.unit) / toMg(refValue, ref.unit)) * 100);
    }
    matches.push({ ingredientName: ing.name, amount: ing.amount, nutrient, percentOfReference });
  }
  return {
    matches,
    unmatched,
    summary: [...new Set(matches.map((m) => m.nutrient.summaryTag))],
    categories: [...new Set(matches.map((m) => m.nutrient.category))],
  };
}

export const OFFICIAL_SOURCES = [
  { label: 'NIH Office of Dietary Supplements — fichas por nutriente', url: 'https://ods.od.nih.gov/factsheets/list-all/' },
  { label: 'EFSA / Comisión Europea — Registro de declaraciones de salud (Reg. 432/2012)', url: 'https://ec.europa.eu/food/food-feed-portal/screen/health-claims/eu-register' },
  { label: 'ISSN — Postura oficial sobre creatina (Kreider et al., 2017)', url: 'https://doi.org/10.1186/s12970-017-0173-z' },
  { label: 'ISSN — Postura oficial sobre proteína y ejercicio (Jäger et al., 2017)', url: 'https://doi.org/10.1186/s12970-017-0177-8' },
];
