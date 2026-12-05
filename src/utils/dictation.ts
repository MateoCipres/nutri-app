/**
 * Dictado continuo (v12.1): reglas compartidas por "Contame tu día" (Estándar) y la barra de voz clínica.
 *
 *  · breakClauses: corta una frase dicha sin comas en cláusulas atómicas, delante de cada verbo de ingesta/acción
 *    ("comí", "tomó", "cené", "fui", "me pesé"…) y de cada marcador de momento ("a la tarde", "como snack"…).
 *  · Medidas caseras: envases con capacidad explícita SIN duplicar ("un termo de mate de 800 ml" = 800 ml),
 *    mate cebado = 100 ml, sorbo = 30 ml, pedacito = 10 g, feta = 20 g, cucharada = 15 g, cucharadita = 5 g, puñado = 30 g.
 *
 * Todo trabaja sobre texto ya normalizado: minúsculas y sin tildes.
 */

/** Verbos (1ra y 3ra persona) que abren una cláusula nueva. */
const ACTION_VERBS = [
  'comi', 'comio', 'comimos', 'comieron', 'tome', 'tomo', 'tomamos', 'tomaron', 'bebi', 'bebio',
  'desayune', 'desayuno', 'desayunamos', 'almorce', 'almorzo', 'almorzamos', 'merende', 'merendo', 'merendamos',
  'cene', 'ceno', 'cenamos', 'pique', 'pico', 'picotee', 'probe', 'probo',
  'dormi', 'durmio', 'hice', 'hizo', 'fui', 'fue al', 'sali', 'salio', 'camine', 'camino', 'corri', 'entrene', 'entreno',
  'volvi', 'volvio', 'me pese', 'se peso', 'me siento', 'se siente', 'me senti', 'estoy', 'esta',
];

/** Marcadores de momento: cortan antes, y se conservan para asignar la comida del día. */
const TIME_MARKERS = [
  'a la manana', 'por la manana', 'a media manana', 'al mediodia', 'al medio dia', 'a la tarde', 'por la tarde', 'a la noche', 'por la noche',
  'como snack', 'de snack', 'como colacion', 'de colacion', 'de postre', 'como postre', 'en el desayuno', 'en el almuerzo', 'en la merienda', 'en la cena',
  'en el gimnasio', 'en el gym', 'despues', 'luego', 'mas tarde', 'antes de dormir',
];
const CUT_RE = new RegExp(`\\b(?:(${TIME_MARKERS.join('|')})|(?:(?:me|se|le|nos)\\s+)?(?:${ACTION_VERBS.join('|')}))\\b`, 'g');

/** Relleno espacial / de conversación sin valor nutricional. */
const FILLER_RE = /\b(?:adentro|encima|arriba|aparte|tambien|ahi|alli|mira|bueno|che|eh|o sea|digamos|viste)\b/g;

/**
 * "a la tarde como snack comi dos medialunas con queso adentro tome un termo de mate de 800 ml y cene …"
 * → "a la tarde , como snack , comi dos medialunas con queso , tome un termo de mate de 800 ml , cene …"
 * No corta números decimales ni el "y" que une alimentos ("lechuga y tomate").
 */
export function breakClauses(t: string): string {
  let s = ` ${t} `.replace(FILLER_RE, ' ');
  // Un "y" o "e" justo antes de un verbo o marcador es un conector de cláusula: se reemplaza por el corte.
  s = s.replace(new RegExp(`\\s(?:y|e)\\s+(?=(?:(?:me|se|le|nos)\\s+)?(?:${ACTION_VERBS.join('|')})\\b)`, 'g'), ' , ');
  s = s.replace(new RegExp(`\\s(?:y|e)\\s+(?=(?:${TIME_MARKERS.join('|')})\\b)`, 'g'), ' , ');
  // Una sola pasada: los marcadores van primero en la alternancia ("en el desayuno" no se corta en "desayuno").
  s = s.replace(CUT_RE, (m: string, marker: string | undefined) => (marker ? ` , ${m} , ` : ` , ${m}`));
  return s
    .replace(/\s*,\s*(?:,\s*)+/g, ' , ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .trim();
}

// ---------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------

export const NUM_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, quince: 15, veinte: 20, medio: 0.5, media: 0.5, unos: 2, unas: 2, par: 2,
};
export const NUM = `(\\d+(?:\\.\\d+)?|${Object.keys(NUM_WORDS).join('|')})`;
export const toNumber = (s: string | undefined): number | null => {
  if (!s) return null;
  if (s in NUM_WORDS) return NUM_WORDS[s];
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------------
// Líquidos: envases y unidades caseras
// ---------------------------------------------------------------------------

/** ml por unidad cuando no se dice la capacidad. */
export const LIQUID_UNITS: { re: RegExp; name: string; ml: number }[] = [
  { re: /^termos?$/, name: 'termo', ml: 1000 },
  { re: /^botellitas?$/, name: 'botellita', ml: 500 },
  { re: /^botellas?$/, name: 'botella', ml: 500 },
  { re: /^vasos?$/, name: 'vaso', ml: 200 },
  { re: /^tazas?$/, name: 'taza', ml: 200 },
  { re: /^tazones?$/, name: 'tazón', ml: 300 },
  { re: /^shakers?$/, name: 'shaker', ml: 600 },
  { re: /^latas?$|^latitas?$/, name: 'lata', ml: 354 },
  { re: /^jarras?$/, name: 'jarra', ml: 1000 },
  { re: /^pavas?$/, name: 'pava', ml: 1000 },
  { re: /^pocillos?$/, name: 'pocillo', ml: 90 },
  { re: /^jarritos?$/, name: 'jarrito', ml: 300 },
  { re: /^copas?$/, name: 'copa', ml: 150 },
  { re: /^cajitas?$/, name: 'cajita', ml: 200 },
  // Mate cebado: cada mate ~100 ml de agua (no el termo entero).
  { re: /^mates?$|^matecitos?$/, name: 'mate', ml: 100 },
  { re: /^sorbos?$|^traguitos?$|^tragos?$/, name: 'sorbo', ml: 30 },
];
const LIQUID_WORD = '(termos?|botellitas?|botellas?|vasos?|tazas?|tazones?|shakers?|latas?|latitas?|jarras?|pavas?|pocillos?|jarritos?|copas?|cajitas?|mates|mate|matecitos?|sorbos?|traguitos?|tragos?)';

/** Capacidad dicha en cualquier parte: "de 800 ml", "de 500 cc", "de 1 litro", "de medio litro", "de litro". */
const CAPACITY_RE = /\bde\s+(?:(\d+(?:\.\d+)?)\s*(ml|cc|l|lts?|litros?)|(medio|un|1|uno)\s+litros?|litro)\b/;

export interface LiquidAmount {
  ml: number;
  /** Cómo se calculó ("1 termo de 800 ml", "2 botellas × 500 ml"). */
  detail: string;
  /** Lo que queda (la bebida): "de mate", "de agua", "de leche". */
  rest: string;
}

const fmtN = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

/**
 * Cantidad de líquido al principio de un pedazo de texto. null si no empieza con una medida de bebida.
 * Regla: total = cantidad de envases × (capacidad explícita || capacidad por defecto). Nunca se suman ambas.
 */
export function parseLiquidMeasure(chunk: string): LiquidAmount | null {
  const t = chunk.trim().replace(/^(?:unos|unas)\s+/, (w) => (/^(un|una)\s/.test(w) ? w : 'dos '));
  let m = t.match(new RegExp(`^(?:${NUM}\\s+)?(litros?|l|lts?)\\b(\\s+y\\s+medio)?`));
  if (m && (m[1] || /^litro/.test(m[2]))) {
    const q = toNumber(m[1]) ?? 1;
    const ml = Math.round((q + (m[3] ? 0.5 : 0)) * 1000);
    return { ml, detail: `${fmtN(ml / 1000)} L`, rest: tidy(t.slice(m[0].length)) };
  }
  m = t.match(/^(\d+(?:\.\d+)?)\s*(ml|cc)\b/);
  if (m) return { ml: Math.round(Number(m[1])), detail: `${m[1]} ml`, rest: tidy(t.slice(m[0].length)) };
  m = t.match(new RegExp(`^(?:${NUM}\\s+)?(?:(medio|media)\\s+)?${LIQUID_WORD}\\b`));
  if (!m) return null;
  const unit = LIQUID_UNITS.find((u) => u.re.test(m![3]));
  if (!unit) return null;
  // "un mate cocido" es la infusión (una taza), no "1 mate cebado de cocido".
  if (unit.name === 'mate' && /^\s*cocidos?\b/.test(t.slice(m[0].length))) return null;
  const count = m[2] ? 0.5 : (toNumber(m[1]) ?? 1);
  let rest = t.slice(m[0].length);
  const cap = rest.match(CAPACITY_RE);
  let per = unit.ml;
  if (cap) {
    if (cap[1]) per = /^l/.test(cap[2]) ? Number(cap[1]) * 1000 : Number(cap[1]);
    else per = cap[3] === 'medio' ? 500 : 1000;
    rest = rest.replace(cap[0], ' ');
  }
  const ml = Math.round(count * per);
  const plural = count === 1 ? unit.name : `${unit.name}${/[aeiou]$/.test(unit.name) ? 's' : 'es'}`;
  const detail = count === 1 ? `1 ${unit.name} de ${per} ml` : `${fmtN(count)} ${plural} × ${per} ml`;
  // "dos mates" sin decir de qué: la bebida es el mate.
  const bev = tidy(rest);
  return { ml, detail, rest: bev || (unit.name === 'mate' ? 'mate' : '') };
}

const tidy = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:de|del)\s+/, '')
    .trim();

/** Busca la primera medida de líquido en cualquier parte de un texto (para la barra clínica). */
export function findLiquidMl(text: string): number | null {
  const words = text.trim().split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    const hit = parseLiquidMeasure(words.slice(i).join(' '));
    if (hit) return hit.ml;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sólidos: unidades caseras
// ---------------------------------------------------------------------------

/** Gramos por unidad casera (si el alimento no trae esa porción cargada). */
export const SOLID_UNITS: { re: RegExp; unit: string; grams: number }[] = [
  { re: /^(pedacitos?|cuadraditos?|trocitos?)$/, unit: 'pedacito', grams: 10 },
  { re: /^(fetas?|rebanadas?|rodajas?)$/, unit: 'feta', grams: 20 },
  { re: /^(cucharaditas?|cditas?)$/, unit: 'cucharadita', grams: 5 },
  { re: /^(cucharadas?|cdas?)$/, unit: 'cucharada', grams: 15 },
  { re: /^punados?$/, unit: 'puñado', grams: 30 },
];
