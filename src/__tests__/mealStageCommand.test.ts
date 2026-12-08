import { describe, expect, it } from 'vitest';
import { mealStageCommand } from '../utils/mealStageCommand';

describe('"agregalo al almuerzo" elige la comida (08/12: decía "no encontrado")', () => {
  it.each([
    ['agregalo a almuerzo', 'almuerzo'],
    ['Agregalo al almuerzo', 'almuerzo'],
    ['agrégalo al almuerzo', 'almuerzo'],
    ['es del almuerzo', 'almuerzo'],
    ['fue al mediodía', 'almuerzo'],
    ['ponelo en la cena', 'cena'],
    ['para la merienda', 'merienda'],
    ['almuerzo', 'almuerzo'],
    ['pasalo al desayuno.', 'desayuno'],
    ['como colación', 'snack'],
  ])('"%s" → %s, sin resto', (t, stage) => {
    expect(mealStageCommand(t)).toEqual({ stage, rest: '' });
  });

  it('con comida además de la instrucción, deja la comida para analizar', () => {
    expect(mealStageCommand('una milanesa con puré, agregalo al almuerzo')).toEqual({ stage: 'almuerzo', rest: 'una milanesa con puré' });
    expect(mealStageCommand('2 empanadas en la cena')).toEqual({ stage: 'cena', rest: '2 empanadas' });
  });

  it('sin instrucción de comida, nada', () => {
    expect(mealStageCommand('una milanesa con puré')).toBeNull();
    expect(mealStageCommand('cenamos milanesas')).toBeNull();
    expect(mealStageCommand('')).toBeNull();
  });
});
