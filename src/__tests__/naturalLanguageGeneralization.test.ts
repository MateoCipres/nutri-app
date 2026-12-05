import { describe, expect, it } from 'vitest';
import { breakClauses, parseLiquidMeasure } from '../utils/dictation';
import { matchConfidence, STRICT_MIN } from '../utils/mealResolver';
import { find, kcal, known, ml, names, noneOf, parse, stageOf, unknownItems } from './dictationHelpers';

/**
 * v12.1 · Generalización del parser offline (Nivel 2): no depende de frases memorizadas, sino de reglas
 * (cortes por verbo/momento, unidades caseras, envases sin duplicar, matching estricto ≥ 0,82, platos armados).
 */

describe('Segmentación por verbos y momentos', () => {
  it.each([
    ['comi dos medialunas tome un cafe', 'comi dos medialunas , tome un cafe'],
    ['a la tarde como snack comi una banana', 'a la tarde , como snack , comi una banana'],
    ['desayune te y despues almorce fideos', 'desayune te , despues , almorce fideos'],
    ['comio pollo y tomo agua', 'comio pollo , tomo agua'],
    ['me pese 80 kg y dormi 7 horas', 'me pese 80 kg , dormi 7 horas'],
  ])('"%s"', (t, out) => expect(breakClauses(t)).toBe(out));

  it('no corta el "y" que une alimentos', () => expect(breakClauses('comi lechuga y tomate')).toBe('comi lechuga y tomate'));
});

describe('Envases y medidas caseras (sin duplicar)', () => {
  it.each([
    ['dos mates', 200],
    ['un mate', 100],
    ['tres matecitos', 300],
    ['un termo de mate', 1000],
    ['un termo de mate de 800 ml', 800],
    ['un termo de 1 litro', 1000],
    ['dos botellas de agua de 500 ml', 1000],
    ['una botella de agua', 500],
    ['medio vaso de agua', 100],
    ['un vaso de agua', 200],
    ['una taza de te', 200],
    ['un sorbo de agua', 30],
    ['dos traguitos de soda', 60],
    ['un litro y medio de agua', 1500],
    ['350 ml de agua', 350],
    ['una lata de cerveza', 354],
  ])('"%s" = %i ml', (t, expected) => expect(parseLiquidMeasure(t)!.ml).toBe(expected));

  it('"dos mates" (200) vs "un termo de mate de 800 ml" (800) en la misma frase', () => {
    const p = parse('a la mañana tomé dos mates y a la tarde tomé un termo de mate de 800 ml');
    expect(ml(p, /Mate/)).toBe(1000);
  });
});

describe('Fracciones, pedacitos y fetas', () => {
  it.each([
    ['comí medio alfajor', /Alfajor/, (g: number) => expect(g).toBeLessThan(40)],
    ['comí tres pedacitos de chocolate', /Chocolate/, (g: number) => expect(g).toBe(30)],
    ['una feta de queso', /Queso/, (g: number) => expect(g).toBe(20)],
    ['tres fetas de jamón', /Jamón/, (g: number) => expect(g).toBe(60)],
    ['dos cucharadas de azúcar', /Azúcar/, (g: number) => expect(g).toBeGreaterThanOrEqual(20)],
    ['un puñado de maní', /Maní/, (g: number) => expect(g).toBe(30)],
  ] as const)('"%s"', (t, re, check) => {
    const p = parse(t);
    const it = find(p, re);
    expect(it, names(p).join()).toBeTruthy();
    check(it!.grams);
  });
});

describe('Cadenas con gimnasio', () => {
  it('lo que se come después del gimnasio va a Snack (post entreno)', () => {
    const p = parse('almorcé arroz con pollo fui al gimnasio y después comí una banana');
    expect(p.workouts).toHaveLength(1);
    expect(stageOf(p, /Banana/)).toBe('Snack');
    expect(stageOf(p, /Arroz con pollo/)).toBe('Almuerzo');
  });
  it('entrenamiento con grupo muscular', () => {
    const p = parse('entrené pecho y tríceps una hora y tomé un shaker de proteína');
    expect(p.workouts.length).toBeGreaterThanOrEqual(1);
    expect(find(p, /Whey/)!.grams).toBe(30);
  });
});

describe('Panadería', () => {
  it.each([
    ['dos medialunas', /^Medialuna/],
    ['tres facturas', /Facturas/],
    ['cuatro bizcochitos de grasa', /Bizcocho/],
    ['un chipá', /Chipá/],
    ['un alfajor de maicena', /Alfajor de maicena/],
  ])('"%s"', (t, re) => expect(find(parse(t), re)).toBeTruthy());

  it('"medialunas con dulce de leche" no se vuelve "Lomo frito"', () => {
    const p = parse('comí dos medialunas con dulce de leche');
    expect(noneOf(p, /Lomo/)).toEqual([]);
    expect(find(p, /Medialuna/)).toBeTruthy();
  });
});

describe('Platos armados', () => {
  it('hamburguesa simple con queso y tomate: pan + 1 medallón + lo nombrado', () => {
    const h = find(parse('una hamburguesa con queso y tomate'), /^Hamburguesa/)!;
    expect(h.ingredients!.length).toBe(4);
    expect(h.name).not.toMatch(/doble/);
  });
  it('hamburguesa triple', () => {
    const h = find(parse('una hamburguesa triple con cheddar'), /^Hamburguesa/)!;
    expect(h.name).toMatch(/triple/);
  });
  it('lomito con huevo no trae la versión "completa" de catálogo', () => {
    const p = parse('cené un lomito con huevo');
    expect(find(p, /^Lomito/)!.name).toMatch(/huevo/);
    expect(find(p, /^Lomito/)!.name).not.toMatch(/jamón/);
  });
  it('pancho con mostaza', () => expect(find(parse('un pancho con mostaza'), /Pancho/)).toBeTruthy());
  it('dos hamburguesas = el doble de calorías que una', () => {
    const one = kcal(parse('una hamburguesa con queso'));
    const two = kcal(parse('dos hamburguesas con queso'));
    expect(two).toBeGreaterThan(one * 1.8);
  });
});

describe('Adultos mayores (1ra y 3ra persona)', () => {
  it.each([
    ['almorcé sopa y un poco de pollo', /Sopa/, 'Almuerzo'],
    ['almorzó sopa y un poco de pollo', /Sopa/, 'Almuerzo'],
    ['cené una tortilla de verdura', /Tortilla/, 'Cena'],
    ['cenó una tortilla de verdura', /Tortilla/, 'Cena'],
    ['merendó un vaso de leche con dos galletitas', /Galletitas/, 'Merienda'],
  ])('"%s"', (t, re, stage) => expect(stageOf(parse(t), re)).toBe(stage));
});

describe('Medicación', () => {
  const medications = [{ id: 7, name: 'Losartán 50 mg', active: true }];
  it('"tomé el losartán" se reconoce con la medicación cargada', () => {
    const p = parse('desayuné té y tomé el losartán', { medications });
    expect(p.medications.map((m) => m.medicationId)).toEqual([7]);
    expect(known(p).map((i) => i.name).join()).not.toMatch(/Los/);
  });
  it('"la pastilla de la presión" sin medicación cargada queda como remedio, no comida', () => {
    const p = parse('tomó la pastilla de la presión');
    expect(p.medications).toHaveLength(1);
    expect(known(p)).toEqual([]);
  });
});

describe('Hábitos', () => {
  it('peso, sueño y pasos en una frase', () => {
    const p = parse('dormí 8 horas, me pesé 72,5 kg y caminé 10000 pasos');
    expect(p.sleepHours).toBe(8);
    expect(p.weightKg).toBe(72.5);
    expect(p.steps).toBe(10000);
  });
  it('peso imposible: no se registra', () => expect(parse('me pesé 900 kg').weightKg).toBeNull());
});

describe('Matching estricto (≥ 0,82) y "No reconocido"', () => {
  it('umbral', () => expect(STRICT_MIN).toBeCloseTo(0.82));
  it.each([
    ['Lomo frito', 'como'],
    ['Tempeh', 'te'],
    ['Tortilla de papa', 'tornillo'],
    ['Tapa de asado', 'pastilla de la presion'],
  ])('"%s" no coincide con "%s"', (name, q) => expect(matchConfidence(name, q)).toBeLessThan(STRICT_MIN));
  it('typo de una letra sí: "vanana" ~ Banana', () => expect(matchConfidence('Banana', 'vanana')).toBeGreaterThanOrEqual(STRICT_MIN));
  it('lo desconocido queda como ítem sin calorías para elegirlo a mano', () => {
    const p = parse('comí un plato de quinchoncho');
    expect(known(p)).toEqual([]);
    expect(unknownItems(p)).toHaveLength(1);
    expect(unknownItems(p)[0].calories).toBe(0);
  });
});
