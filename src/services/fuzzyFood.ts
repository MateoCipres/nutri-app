import { normalizeText } from '../utils/foodSearch';

/**
 * Tolerancia a errores de tipeo, ortografía y palabras cortadas (100 % sin internet). Sólo sirve para ENTENDER lo que
 * la persona escribió: nunca agrega alimentos a un plato ni cambia qué permite la guía.
 */

/** Alimentos comunes en Argentina (para entender "vanana" o "durazn" aunque no estén en la guía). */
export const COMMON_FOODS = [
  'acelga', 'agua', 'aceite', 'aceituna', 'ajo', 'alfajor', 'almendra', 'anana', 'apio', 'arandano', 'arroz', 'arveja', 'atun', 'avena', 'azucar',
  'banana', 'batata', 'berenjena', 'bife', 'bizcochito', 'bondiola', 'brocoli', 'budin', 'cafe', 'calabaza', 'caldo', 'canelones', 'carne', 'cebolla',
  'cerdo', 'cereza', 'chaucha', 'chocolate', 'choclo', 'chorizo', 'ciruela', 'coliflor', 'comino', 'cordero', 'crema', 'criollita', 'dulce', 'durazno',
  'empanada', 'ensalada', 'ensure', 'espinaca', 'facturas', 'fideos', 'frutilla', 'galletitas', 'garbanzo', 'gaseosa', 'grisines', 'hamburguesa',
  'harina', 'helado', 'higo', 'huevo', 'jamon', 'jugo', 'kiwi', 'laurel', 'leche', 'lechuga', 'lenteja', 'limon', 'lomo', 'mandarina', 'mandioca',
  'manteca', 'manzana', 'mate', 'mayonesa', 'melon', 'membrillo', 'merluza', 'mermelada', 'milanesa', 'morron', 'mortadela', 'naranja', 'nuez', 'oregano',
  'palta', 'pan', 'papa', 'pasas', 'pascualina', 'pastel', 'pavita', 'pavo', 'pepino', 'pera', 'perejil', 'pescado', 'pimenton', 'pizza', 'pollo',
  'polenta', 'pomelo', 'poroto', 'postre', 'puchero', 'pure', 'queso', 'rabanito', 'ravioles', 'remolacha', 'repollo', 'ricota', 'rucula', 'salame',
  'salchicha', 'salmon', 'sandia', 'semola', 'soja', 'sopa', 'tarta', 'te', 'tomate', 'tortilla', 'tostada', 'tutucas', 'uva', 'vainilla', 'vinagre',
  'yogur', 'zanahoria', 'zapallito', 'zapallo', 'zucchini',
];

/** Palabras que no son alimentos pero modifican uno ("sin sal", "en lata"): se reconocen tal cual, nunca se corrigen. */
const KNOWN_WORDS = [
  'sin', 'con', 'sal', 'piel', 'lata', 'latas', 'conserva', 'frita', 'frito', 'fritas', 'fritos', 'industrial', 'industriales', 'integral', 'integrales',
  'light', 'casera', 'casero', 'caseras', 'caseros', 'paquete', 'blanco', 'blanca', 'magra', 'magro', 'molido', 'molida', 'rallado', 'rallada',
  'descremada', 'descremado', 'entera', 'natural', 'agua', 'grasa', 'hueso', 'azucar', 'dulce', 'salado', 'salada', 'duro', 'dura', 'duros', 'fresco',
  'fresca', 'cocida', 'cruda', 'asado', 'asada', 'plancha', 'horno', 'vapor', 'hervido', 'hervida', 'pure',
];

/** Forma fonética rioplatense: b=v, s=c(e,i)=z, ll=y, h muda, qu=k, sin letras dobles. */
export function phonetic(word: string): string {
  return normalizeText(word)
    .replace(/[^a-zñ]/g, '')
    .replace(/ch/g, '§')
    .replace(/h/g, '')
    .replace(/§/g, 'ch')
    .replace(/ll/g, 'y')
    .replace(/v/g, 'b')
    .replace(/z/g, 's')
    .replace(/c([ei])/g, 's$1')
    .replace(/qu([ei])/g, 'k$1')
    .replace(/c(?!h)/g, 'k')
    .replace(/(.)\1+/g, '$1');
}

/** Distancia de edición (Levenshtein). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export type FuzzyKind = 'exacta' | 'fonetica' | 'prefijo' | 'edicion';
export interface FuzzyMatch {
  match: string;
  kind: FuzzyKind;
  distance: number;
}

const singulars = (w: string) => [w, w.replace(/es$/, ''), w.replace(/s$/, '')].filter((x) => x.length >= 2);

/**
 * El candidato más parecido a una palabra: igual (sin tildes), igual por sonido (b/v, s/c/z, ll/y, h), palabra cortada
 * (desde 4 letras) o con errores (1 en palabras de 4 a 6 letras, 2 desde 7). null si nada se parece lo suficiente.
 */
export function fuzzyMatchFood(queryToken: string, candidateList: string[]): FuzzyMatch | null {
  const q = normalizeText(queryToken).trim();
  if (q.length < 2) return null;
  const cands = [...new Set(candidateList.map((c) => normalizeText(c).trim()).filter(Boolean))];
  for (const s of singulars(q)) {
    const hit = cands.find((c) => c === s || singulars(c).includes(s));
    if (hit) return { match: hit, kind: 'exacta', distance: 0 };
  }
  if (q.length < 4) return null;
  const pq = phonetic(q);
  for (const s of singulars(pq)) {
    const hit = cands.find((c) => singulars(phonetic(c)).includes(s));
    if (hit) return { match: hit, kind: 'fonetica', distance: 0 };
  }
  // Palabra cortada: "durazn" → "durazno" (el candidato más corto que empieza así).
  const prefix = cands.filter((c) => c.length > q.length && (c.startsWith(q) || phonetic(c).startsWith(pq))).sort((a, b) => a.length - b.length)[0];
  if (prefix) return { match: prefix, kind: 'prefijo', distance: prefix.length - q.length };
  const max = q.length >= 7 ? 2 : 1;
  let best: FuzzyMatch | null = null;
  for (const c of cands) {
    if (Math.abs(c.length - q.length) > max) continue;
    const d = Math.min(levenshtein(q, c), levenshtein(pq, phonetic(c)));
    if (d <= max && (!best || d < best.distance || (d === best.distance && c.length < best.match.length))) best = { match: c, kind: 'edicion', distance: d };
  }
  return best;
}

/** Corrección de una frase palabra por palabra contra un vocabulario. Devuelve el texto entendido y qué cambió. */
export function correctWords(text: string, vocabulary: string[]): { text: string; fixes: { from: string; to: string }[] } {
  const words = normalizeText(text).split(/\s+/).filter(Boolean);
  const vocab = [...new Set([...vocabulary.flatMap((v) => normalizeText(v).split(/\s+/)), ...KNOWN_WORDS].filter((w) => w.length >= 2))];
  const known = new Set(vocab.flatMap(singulars));
  const fixes: { from: string; to: string }[] = [];
  const out = words.map((w) => {
    if (w.length < 4 || /\d/.test(w) || singulars(w).some((s) => known.has(s))) return w;
    const m = fuzzyMatchFood(w, vocab);
    if (!m || m.kind === 'exacta') return w;
    // Plural: "vananas" → "bananas".
    const to = /s$/.test(w) && !/s$/.test(m.match) && m.kind !== 'prefijo' ? `${m.match}s` : m.match;
    fixes.push({ from: w, to });
    return to;
  });
  return { text: out.join(' '), fixes };
}
