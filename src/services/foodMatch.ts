import { normalizeText } from '../utils/foodSearch';

/** Variantes de una palabra (singular/plural, masculino/femenino) para comparar "carnes rojas" con "carne roja" o "panes" con "pan". */
export const variants = (w: string): string[] => [...new Set([w, w.replace(/s$/, ''), w.replace(/es$/, '')].map((x) => x.replace(/a$/, 'o')))];
export const rawWords = (text: string) => normalizeText(text).split(/[^a-z0-9ñ]+/).filter(Boolean);

/** Palabras de relleno que no definen un alimento. */
export const FILLER = new Set(['de', 'del', 'la', 'el', 'lo', 'los', 'las', 'y', 'o', 'con', 'en', 'al', 'todo', 'tipo', 'alimento', 'comida', 'producto', 'evitar', 'no', 'sin', 'nada']);

/** ¿El texto nombra un alimento de la lista (todas sus palabras importantes, o al revés)? */
export function inList(text: string, list: string[]): boolean {
  const words = (x: string) => rawWords(x).filter((w) => !FILLER.has(w)).map((w) => variants(w));
  const a = words(text);
  if (!a.length) return false;
  return list.some((entry) => {
    const b = words(entry);
    const has = (xs: string[][], ys: string[][]) => xs.every((vs) => ys.some((ws) => ws.some((w) => vs.includes(w))));
    return b.length > 0 && (has(a, b) || has(b, a));
  });
}

