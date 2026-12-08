import type { MealStage } from '../types/nutrition';

/** Palabra de la comida → etapa ("al mediodía" es el almuerzo). */
const STAGE_WORDS: [RegExp, MealStage][] = [
  [/desayuno/, 'desayuno'],
  [/almuerzo|mediodia/, 'almuerzo'],
  [/merienda/, 'merienda'],
  [/cena/, 'cena'],
  [/snacks?|colacion|picoteo/, 'snack'],
];

const strip = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const VERB = String.raw`(?:agrega(?:lo|la|los|las|r)?|pone(?:lo|la|los|las|r)?|pasa(?:lo|la|los|las|r)?|carga(?:lo|la|los|las|r)?|suma(?:lo|la|los|las|r)?|move(?:lo|la|los|las|r)?|anota(?:lo|la|los|las|r)?|guarda(?:lo|la|los|las|r)?|es|fue|era|son|fueron|lo comi|la comi|me lo comi|comido)`;
const PREP = String.raw`(?:a|al|a la|en|en el|en la|para|para el|para la|de|del|de la|como)`;
const STAGE = String.raw`(?:desayuno|almuerzo|mediodia|merienda|cena|snacks?|colacion|picoteo)`;
const COMMAND = new RegExp(String.raw`(?:^|[\s,.;])(?:y\s+)?(?:${VERB}\s+)?(?:(?:todo|esto|eso)\s+)?${PREP}\s+${STAGE}\b|^\s*${STAGE}\s*$`);

/**
 * "agregalo al almuerzo", "es del almuerzo", "para la cena", "almuerzo": a qué comida va (y lo que queda del texto).
 * Así una instrucción no se busca como alimento ("agregalo a almuerzo · no encontrado").
 */
export function mealStageCommand(text: string): { stage: MealStage; rest: string } | null {
  const t = strip(text).trim();
  if (!t) return null;
  const m = COMMAND.exec(t);
  if (!m) return null;
  const word = m[0];
  const stage = STAGE_WORDS.find(([re]) => re.test(word))?.[1];
  if (!stage) return null;
  // Se saca la instrucción del texto original (misma longitud: el NFD sólo quita acentos de letras sueltas).
  const plain = text.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const rest = (plain.length === text.length ? text.slice(0, m.index) + text.slice(m.index + word.length) : (t.slice(0, m.index) + t.slice(m.index + word.length)))
    .replace(/^[\s,.;y]+|[\s,.;]+$/g, '')
    .replace(/\s+y\s*$/i, '')
    .trim();
  return { stage, rest };
}
