import { describe, expect, it } from 'vitest';
import { find, items, kcal, known, ml, names, noneOf, parse, stageOf, unknownItems } from './dictationHelpers';

/**
 * v12.1 · Batería de dictados reales (voz sin comas, rioplatense). Cada caso reproduce cómo habla la gente de verdad.
 * Reglas: nunca inventar comidas, envases sin duplicar, mate cebado = 100 ml, platos armados limpios.
 */

describe('Frase reportada (dictado continuo, sin comas)', () => {
  const frase =
    'A la tarde como snack comí dos medialunas con queso adentro tomé un termo de mate de 800 ml y cené una hamburguesa con doble bife completa con huevo lechuga tomate una feta de paleta y una feta de queso';
  const p = parse(frase);

  it('medialunas + queso en Snack, 0 "Lomo frito"', () => {
    expect(find(p, /^Medialuna/)).toBeTruthy();
    expect(find(p, /^Medialuna/)!.grams).toBeGreaterThan(55);
    expect(find(p, /Queso/)).toBeTruthy();
    expect(stageOf(p, /^Medialuna/)).toBe('Snack');
    expect(noneOf(p, /Lomo frito/, /rellena/)).toEqual([]);
  });

  it('termo de mate de 800 ml = 800 ml (no 1600, no 1800)', () => {
    expect(ml(p, /Mate/)).toBe(800);
    expect(p.liquids).toHaveLength(1);
  });

  it('hamburguesa doble completa ≈ 850–950 kcal, sin Milanesa / Lomito completo / Empanada', () => {
    const h = find(p, /^Hamburguesa/)!;
    expect(h).toBeTruthy();
    expect(h.calories).toBeGreaterThanOrEqual(850);
    expect(h.calories).toBeLessThanOrEqual(950);
    expect(h.name).toMatch(/doble/);
    expect(h.name).toMatch(/huevo/);
    expect(h.name).toMatch(/queso/);
    expect(h.ingredients!.map((x) => x.foodName).join(' ')).toMatch(/Paleta/);
    expect(stageOf(p, /^Hamburguesa/)).toBe('Cena');
    expect(noneOf(p, /Milanesa/, /Lomito/, /Empanada/)).toEqual([]);
  });

  it('el título no repite palabras', () => {
    const words = find(p, /^Hamburguesa/)!.name.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2);
    expect(new Set(words).size).toBe(words.length);
  });

  it('no quedan restos como "como" o "adentro"', () => {
    expect(unknownItems(p)).toEqual([]);
  });
});

describe('Encadenados con gimnasio y mates', () => {
  const p = parse('Me comí dos pedacitos de chocolate, tomé un litro de leche, fui al gimnasio y ahí comí una barrita de proteína, después volví y tomé dos mates');
  it('2 pedacitos de chocolate = 20 g de chocolate con leche', () => {
    expect(find(p, /^Chocolate/)!.grams).toBe(20);
  });
  it('un litro de leche = 1000 ml de leche (no "Pan de leche")', () => {
    expect(find(p, /^Leche/)!.grams).toBe(1000);
    expect(noneOf(p, /Pan de leche/)).toEqual([]);
  });
  it('gimnasio como entrenamiento y la barrita va al post entreno', () => {
    expect(p.workouts.length).toBe(1);
    expect(find(p, /Barrita proteica/)).toBeTruthy();
    expect(stageOf(p, /Barrita/)).toBe('Snack');
  });
  it('dos mates = 200 ml', () => {
    expect(ml(p, /Mate/)).toBe(200);
  });
});

describe('Adulto mayor en 3ra persona + medicación', () => {
  const p = parse('Hoy desayunó té con dos galletitas sin sal y tomó la pastilla de la presión');
  it('té = 1 taza de líquido, nunca "Tempeh"', () => {
    expect(ml(p, /Té/)).toBe(200);
    expect(noneOf(p, /Tempeh/)).toEqual([]);
  });
  it('galletitas sin sal en el desayuno', () => {
    expect(find(p, /Galletitas de agua sin sal/)).toBeTruthy();
    expect(stageOf(p, /Galletitas/)).toBe('Desayuno');
  });
  it('la pastilla es medicación, no comida ("Tapa de asado")', () => {
    expect(p.medications.length).toBe(1);
    expect(noneOf(p, /Tapa/, /asado/)).toEqual([]);
  });
});

type Case = [frase: string, check: (p: ReturnType<typeof parse>) => void];
const cases: Case[] = [
  ['desayuné café con leche y dos medialunas', (p) => {
    expect(find(p, /Café con leche/)).toBeTruthy();
    expect(find(p, /^Medialuna/)).toBeTruthy();
  }],
  ['a la mañana me tomé un mate cocido con tres galletitas de agua', (p) => {
    expect(ml(p, /Mate cocido/)).toBe(200);
    expect(find(p, /Galletitas de agua/)!.grams).toBe(24);
    expect(noneOf(p, /Garbanzo/)).toEqual([]);
  }],
  ['al mediodía comí dos empanadas de carne y una de jamón y queso', (p) => {
    expect(find(p, /Empanada de carne/)!.grams).toBe(220);
    expect(find(p, /Empanada de jamón y queso/)).toBeTruthy();
    expect(noneOf(p, /Tarta/)).toEqual([]);
  }],
  ['almorcé milanesa con puré y un vaso de agua', (p) => {
    expect(names(p).join()).toMatch(/Milanesa/);
    expect(ml(p, /Agua/)).toBe(200);
  }],
  ['merendé un té con dos tostadas con manteca y mermelada', (p) => {
    expect(ml(p, /Té/)).toBe(200);
    expect(find(p, /Tostadas/)).toBeTruthy();
    expect(find(p, /Manteca/)).toBeTruthy();
    expect(find(p, /Mermelada/)).toBeTruthy();
    expect(stageOf(p, /Tostadas/)).toBe('Merienda');
  }],
  ['cené fideos con tuco y un vaso de vino', (p) => {
    expect(find(p, /Fideos/)).toBeTruthy();
    expect(find(p, /Vino/)!.grams).toBe(200);
  }],
  ['comí tres facturas y tomé dos mates', (p) => {
    expect(find(p, /Facturas/)).toBeTruthy();
    expect(ml(p, /Mate/)).toBe(200);
  }],
  ['tomé dos botellas de agua de 500 ml', (p) => expect(ml(p, /Agua/)).toBe(1000)],
  ['tomé un termo de mate', (p) => expect(ml(p, /Mate/)).toBe(1000)],
  ['tomé medio litro de agua y tres mates', (p) => {
    expect(ml(p, /Agua/)).toBe(500);
    expect(ml(p, /Mate/)).toBe(300);
  }],
  ['tomé un sorbo de gaseosa', (p) => expect(find(p, /Gaseosa/)!.grams).toBe(30)],
  ['me comí un puñado de almendras', (p) => expect(find(p, /Almendras/)!.grams).toBe(30)],
  ['comí dos fetas de jamón y una feta de queso', (p) => {
    expect(find(p, /Jamón/)!.grams).toBe(40);
    expect(find(p, /Queso/)!.grams).toBe(20);
  }],
  ['me comí una hamburguesa completa', (p) => {
    const h = find(p, /^Hamburguesa/)!;
    expect(h.calories).toBeGreaterThan(350);
    expect(h.calories).toBeLessThan(650);
    expect(noneOf(p, /Milanesa/, /Lomito/)).toEqual([]);
  }],
  ['cené un lomito completo', (p) => {
    expect(find(p, /^Lomito/)).toBeTruthy();
    expect(stageOf(p, /^Lomito/)).toBe('Cena');
  }],
  ['almorzó un sándwich de milanesa con lechuga y tomate', (p) => {
    expect(find(p, /^Sándwich de milanesa con lechuga y tomate/)).toBeTruthy();
    expect(known(p)).toHaveLength(1);
  }],
  ['mi mamá almorzó pollo con zapallo y tomó un vaso de agua', (p) => {
    expect(find(p, /pollo/i)).toBeTruthy();
    expect(find(p, /Zapallo/)).toBeTruthy();
    expect(unknownItems(p)).toEqual([]);
    expect(ml(p, /Agua/)).toBe(200);
  }],
  ['merendó una manzana y un yogur', (p) => {
    expect(find(p, /Manzana/)).toBeTruthy();
    expect(find(p, /Yogur/)).toBeTruthy();
    expect(stageOf(p, /Manzana/)).toBe('Merienda');
  }],
  ['a la noche cenó sopa de verduras', (p) => expect(stageOf(p, /Sopa de verduras/)).toBe('Cena')],
  ['después del gimnasio me tomé un shaker de proteína con agua', (p) => {
    expect(find(p, /Whey/)!.grams).toBe(30);
    expect(ml(p, /Agua/)).toBe(300);
    expect(kcal(p)).toBeLessThan(200);
  }],
  ['comí arroz con pollo', (p) => expect(find(p, /Arroz con pollo/)).toBeTruthy()],
  ['me comí una porción de pizza de muzzarella y una cerveza', (p) => {
    expect(find(p, /Pizza de muzzarella/)).toBeTruthy();
    expect(find(p, /Cerveza/)).toBeTruthy();
  }],
  ['comí ensalada de lechuga tomate y zanahoria', (p) => {
    const e = find(p, /^Ensalada/)!;
    expect(e.ingredients).toHaveLength(3);
    expect(e.calories).toBeLessThan(120);
  }],
  ['comí un alfajor de chocolate y tomé un vaso de coca', (p) => {
    expect(find(p, /Alfajor/)).toBeTruthy();
    expect(find(p, /Gaseosa cola/)!.grams).toBe(200);
  }],
  ['cené pescado al horno con calabaza', (p) => {
    expect(find(p, /Merluza/)).toBeTruthy();
    expect(find(p, /calabaza/i)!.name).not.toMatch(/frit/);
  }],
  ['tomé una lata de gaseosa cola', (p) => expect(find(p, /Gaseosa cola/)!.grams).toBe(354)],
  ['me pesé 76,4 kg dormí 7 horas y media hice 8500 pasos', (p) => {
    expect(p.weightKg).toBe(76.4);
    expect(p.sleepHours).toBe(7.5);
    expect(p.steps).toBe(8500);
    expect(items(p)).toEqual([]);
  }],
  ['comí xyzzy y un tornillo', (p) => {
    // Nunca inventa: lo que no reconoce queda marcado (o avisado), sin calorías.
    expect(known(p)).toEqual([]);
    expect(unknownItems(p).length + p.unknown.length).toBeGreaterThan(0);
  }],
];

describe('Batería de dictados reales', () => {
  it.each(cases)('%s', (frase, check) => check(parse(frase)));
  it('hay al menos 30 frases reales en la batería', () => expect(cases.length + 3).toBeGreaterThanOrEqual(30));
});
