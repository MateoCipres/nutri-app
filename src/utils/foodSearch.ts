/**
 * Buscador local de alimentos: sin tildes, tolerante a plurales, errores de tipeo
 * y sinónimos rioplatenses (palta ↔ aguacate, bife ↔ carne vacuna, birra ↔ cerveza…).
 */

export const normalizeText = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Grupos de sinónimos: buscar cualquiera encuentra a los demás. Frases de varias palabras permitidas. */
export const AR_SYNONYM_GROUPS: string[][] = [
  ['palta', 'aguacate'],
  ['bife', 'churrasco', 'carne vacuna', 'nalga', 'cuadril', 'lomo', 'peceto', 'bola de lomo'],
  ['carne', 'vacuna', 'bife'],
  ['yogur', 'yogurt', 'yoghurt'],
  ['papa', 'patata'],
  ['batata', 'boniato', 'camote'],
  ['zapallo', 'calabaza', 'anco'],
  ['zapallito', 'calabacin', 'zucchini'],
  ['tostada', 'pan lactal', 'pan de molde'],
  ['factura', 'medialuna', 'bizcocho'],
  ['mate', 'yerba', 'yerba mate'],
  ['birra', 'cerveza'],
  ['fideos', 'pasta', 'tallarines', 'spaghetti', 'tirabuzones', 'mostachol'],
  ['pollo', 'pechuga', 'muslo', 'suprema', 'pata y muslo'],
  ['porotos', 'frijoles', 'alubias', 'judias'],
  ['choclo', 'maiz', 'elote'],
  ['frutilla', 'fresa'],
  ['durazno', 'melocoton'],
  ['banana', 'platano'],
  ['anana', 'pina'],
  ['arvejas', 'guisantes', 'chicharos'],
  ['morron', 'pimiento', 'aji'],
  ['chaucha', 'judia verde', 'vainita'],
  ['manteca', 'mantequilla'],
  ['crema', 'nata'],
  ['mani', 'cacahuate', 'cacahuete'],
  ['remolacha', 'betarraga', 'betabel'],
  ['pomelo', 'toronja'],
  ['damasco', 'albaricoque'],
  ['gaseosa', 'refresco', 'soda'],
  ['jugo', 'zumo'],
  ['torta', 'pastel'],
  ['facturas', 'medialunas'],
];

const MAX_EDIT = (len: number) => (len >= 7 ? 2 : len >= 3 ? 1 : 0);

/** Variantes de una palabra para tolerar plurales simples (s / es). */
export function wordVariants(w: string): string[] {
  const out = new Set([w]);
  if (w.length > 3 && w.endsWith('es')) out.add(w.slice(0, -2));
  if (w.length > 2 && w.endsWith('s')) out.add(w.slice(0, -1));
  return [...out];
}

/** Distancia de edición (Damerau, transposiciones adyacentes) con corte temprano. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

function tokenMatch(q: string, nameTokens: string[], allowFuzzy: boolean): 'exact' | 'prefix' | 'fuzzy' | null {
  const qv = wordVariants(q);
  let best: 'exact' | 'prefix' | 'fuzzy' | null = null;
  for (const t of nameTokens) {
    const tv = wordVariants(t);
    if (qv.some((v) => tv.includes(v))) return 'exact';
    if (q.length >= 3 && t.startsWith(q)) best = 'prefix';
    else if (!best && allowFuzzy) {
      const max = MAX_EDIT(q.length);
      if (max > 0 && qv.some((v) => tv.some((x) => editDistance(v, x, max) <= max))) best = 'fuzzy';
    }
  }
  return best;
}

const hasPhrase = (haystack: string, phrase: string) => ` ${haystack} `.includes(` ${phrase} `) || wordVariants(phrase).some((v) => ` ${haystack} `.includes(` ${v} `));

/** Grupos de sinónimos que menciona la búsqueda (por palabra o frase, con plurales). */
function synonymTargets(nq: string): string[] {
  const out = new Set<string>();
  for (const group of AR_SYNONYM_GROUPS) {
    const hit = group.some((term) => {
      const t = normalizeText(term);
      return hasPhrase(nq, t) || wordVariants(nq).includes(t);
    });
    if (hit) group.forEach((term) => out.add(normalizeText(term)));
  }
  return [...out];
}

/**
 * Relevancia de un nombre para la búsqueda (0 = no coincide):
 * 100 exacta · 80 empieza con · 70 contiene la frase · 60 sinónimo · 40 todas las palabras · 25 con errores de tipeo.
 */
export function scoreFoodMatch(name: string, query: string): number {
  const nq = normalizeText(query);
  if (!nq) return 1;
  const nn = normalizeText(name);
  if (!nn) return 0;
  if (nn === nq || wordVariants(nn).includes(nq) || wordVariants(nq).includes(nn)) return 100;
  if (nn.startsWith(nq)) return 80;
  if (hasPhrase(nn, nq) || nn.includes(nq)) return 70;

  const nameTokens = nn.split(' ');
  const qTokens = nq.split(' ').filter((t) => t.length > 1 || /\d/.test(t));

  const syn = synonymTargets(nq);
  if (syn.some((term) => hasPhrase(nn, term))) return 60;

  if (!qTokens.length) return 0;
  const results = qTokens.map((q) => tokenMatch(q, nameTokens, true));
  if (results.every((r) => r === 'exact' || r === 'prefix')) return 40;
  if (results.every((r) => r !== null)) return 25;
  return 0;
}

/** Filtra y ordena por relevancia (empates: orden alfabético). */
export function searchFoods<T extends { name: string; brand?: string }>(items: T[], query: string): T[] {
  if (!normalizeText(query)) return items;
  return items
    .map((item) => ({ item, score: Math.max(scoreFoodMatch(item.name, query), item.brand ? Math.min(39, scoreFoodMatch(item.brand, query)) : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, 'es'))
    .map((x) => x.item);
}
