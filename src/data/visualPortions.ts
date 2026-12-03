/**
 * Porciones "a ojo" para comer fuera de casa.
 * Cada ítem se calcula desde valores cada 100 g de ARGENFOODS / SARA / USDA FoodData Central.
 * Los marcados como `estimate` no tienen ficha propia: se arman con el análogo más cercano y se avisa en pantalla.
 */

interface Per100 {
  kcal: number;
  p: number;
  c: number;
  f: number;
}

export interface VisualPortion {
  id: string;
  group: 'mano' | 'clasico';
  label: string;
  hint: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  ref: string;
  estimate?: boolean;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function scale(per: Per100, grams: number) {
  const k = grams / 100;
  return { calories: Math.round(per.kcal * k), protein: r1(per.p * k), carbs: r1(per.c * k), fat: r1(per.f * k) };
}

function sum(...parts: ReturnType<typeof scale>[]) {
  return parts.reduce(
    (a, b) => ({ calories: a.calories + b.calories, protein: r1(a.protein + b.protein), carbs: r1(a.carbs + b.carbs), fat: r1(a.fat + b.fat) }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );
}

// Valores cada 100 g (cocidos / listos para comer).
const V = {
  carneMagra: { kcal: 195, p: 28.5, c: 0, f: 8.2 }, // IPCVA / ARGENFOODS
  pechuga: { kcal: 165, p: 31, c: 0, f: 3.6 }, // USDA pechuga cocida
  pescadoBlanco: { kcal: 105, p: 22.8, c: 0, f: 0.9 }, // USDA bacalao cocido
  arroz: { kcal: 130, p: 2.7, c: 28.2, f: 0.3 }, // USDA / ARGENFOODS
  fideos: { kcal: 158, p: 5.8, c: 30.9, f: 0.9 }, // USDA / ARGENFOODS
  papa: { kcal: 87, p: 1.9, c: 20.1, f: 0.1 }, // USDA / ARGENFOODS
  lentejas: { kcal: 116, p: 9, c: 20.1, f: 0.4 }, // USDA lentejas hervidas
  ensalada: { kcal: 17, p: 1.1, c: 3.4, f: 0.2 }, // lechuga + tomate (ARGENFOODS)
  aceite: { kcal: 884, p: 0, c: 0, f: 100 }, // USDA aceite vegetal
  manteca: { kcal: 717, p: 0.9, c: 0.1, f: 81.1 }, // USDA manteca
  pastaMani: { kcal: 588, p: 25.1, c: 20, f: 50.4 }, // USDA
  frutosSecos: { kcal: 594, p: 17.3, c: 25.4, f: 51.5 }, // USDA mix tostado
  pizzaMuzza: { kcal: 266, p: 11.4, c: 33.3, f: 9.7 }, // USDA pizza de queso, masa común
  empanadaCarne: { kcal: 245, p: 10.5, c: 26, f: 10.8 }, // SARA
  empanadaFrita: { kcal: 300, p: 10, c: 26, f: 17.5 }, // estimación: empanada de carne + absorción de aceite
  medialunaManteca: { kcal: 406, p: 8.2, c: 45.8, f: 21 }, // USDA croissant de manteca
  medialunaGrasa: { kcal: 420, p: 8, c: 48, f: 22 }, // estimación: masa hojaldrada con grasa vacuna
  chorizo: { kcal: 455, p: 24.1, c: 1.9, f: 38.3 }, // USDA chorizo de cerdo y carne
  panFrances: { kcal: 265, p: 8.8, c: 54, f: 1.2 }, // ARGENFOODS
  milaFrita: { kcal: 285, p: 18.2, c: 15.5, f: 16.5 }, // ARGENFOODS / SARA
  milaHorno: { kcal: 215, p: 19.5, c: 14.2, f: 8.6 }, // ARGENFOODS / SARA
  asadoTira: { kcal: 471, p: 21.6, c: 0, f: 42 }, // USDA costilla (short ribs) cocida
  vacio: { kcal: 192, p: 27.1, c: 0, f: 8.5 }, // USDA flank cocido
  helado: { kcal: 207, p: 3.5, c: 23.6, f: 11 }, // USDA helado de crema
} satisfies Record<string, Per100>;

const item = (id: string, group: VisualPortion['group'], label: string, hint: string, grams: number, per: Per100, ref: string, estimate = false): VisualPortion => ({
  id,
  group,
  label,
  hint,
  grams,
  ...scale(per, grams),
  ref,
  estimate,
});

export const VISUAL_PORTIONS: VisualPortion[] = [
  // Método de la mano
  item('palma-carne', 'mano', '1 palma de carne vacuna magra', 'Grosor y tamaño de tu palma, sin dedos', 120, V.carneMagra, 'IPCVA / ARGENFOODS'),
  item('palma-pollo', 'mano', '1 palma de pollo (pechuga)', 'Grosor y tamaño de tu palma', 120, V.pechuga, 'USDA'),
  item('palma-pescado', 'mano', '1 palma de pescado blanco', 'Merluza, abadejo o similar', 120, V.pescadoBlanco, 'USDA'),
  item('puno-arroz', 'mano', '1 puño de arroz cocido', 'Lo que entra en tu puño cerrado', 150, V.arroz, 'USDA / ARGENFOODS'),
  item('puno-fideos', 'mano', '1 puño de fideos cocidos', 'Lo que entra en tu puño cerrado', 150, V.fideos, 'USDA / ARGENFOODS'),
  item('puno-papa', 'mano', '1 puño de papa cocida', 'Hervida, al horno o puré', 150, V.papa, 'USDA / ARGENFOODS'),
  item('cuenco-legumbres', 'mano', '1 cuenco de mano de legumbres', 'Lentejas, garbanzos o porotos', 100, V.lentejas, 'USDA'),
  item('cuenco-ensalada', 'mano', '1 cuenco de mano de ensalada', 'Lechuga, tomate y verdes', 100, V.ensalada, 'ARGENFOODS'),
  item('pulgar-aceite', 'mano', '1 pulgar de aceite', '≈ 1 cucharada', 15, V.aceite, 'USDA'),
  item('pulgar-manteca', 'mano', '1 pulgar de manteca', '≈ 1 cucharada', 15, V.manteca, 'USDA'),
  item('pulgar-mani', 'mano', '1 pulgar de pasta de maní', '≈ 1 cucharada', 15, V.pastaMani, 'USDA'),
  item('mano-frutos-secos', 'mano', '1 mano ahuecada de frutos secos', 'Nueces, almendras, maní', 30, V.frutosSecos, 'USDA'),
  // Clásicos argentinos
  item('pizza-muzza', 'clasico', '1 porción de pizza de muzzarella', '1/8 de pizza grande', 120, V.pizzaMuzza, 'USDA'),
  item('empanada-horno', 'clasico', '1 empanada de carne al horno', '110 g', 110, V.empanadaCarne, 'SARA'),
  item('empanada-frita', 'clasico', '1 empanada de carne frita', '110 g', 110, V.empanadaFrita, 'Estimación (SARA + aceite)', true),
  item('medialuna-manteca', 'clasico', '1 medialuna de manteca', '40 g', 40, V.medialunaManteca, 'USDA (croissant)'),
  item('medialuna-grasa', 'clasico', '1 medialuna de grasa', '35 g', 35, V.medialunaGrasa, 'Estimación (masa hojaldrada)', true),
  {
    id: 'choripan',
    group: 'clasico',
    label: '1 choripán completo',
    hint: 'Chorizo (100 g) + pan francés (80 g)',
    grams: 180,
    ...sum(scale(V.chorizo, 100), scale(V.panFrances, 80)),
    ref: 'USDA + ARGENFOODS',
  },
  item('mila-frita', 'clasico', '1 milanesa mediana frita', '150 g', 150, V.milaFrita, 'ARGENFOODS / SARA'),
  item('mila-horno', 'clasico', '1 milanesa mediana al horno', '150 g', 150, V.milaHorno, 'ARGENFOODS / SARA'),
  {
    id: 'asado',
    group: 'clasico',
    label: '1 plato de asado (tira + vacío)',
    hint: '150 g de tira + 150 g de vacío, cocidos',
    grams: 300,
    ...sum(scale(V.asadoTira, 150), scale(V.vacio, 150)),
    ref: 'USDA (análogos)',
    estimate: true,
  },
  item('helado', 'clasico', '1 bocha de helado artesanal', '≈ 80 g', 80, V.helado, 'USDA (helado de crema)'),
];

export const VISUAL_MULTIPLIERS = [0.5, 1, 1.5, 2];

export function scaleVisualPortion(p: VisualPortion, multiplier: number) {
  return {
    grams: Math.round(p.grams * multiplier),
    calories: Math.round(p.calories * multiplier),
    protein: r1(p.protein * multiplier),
    carbs: r1(p.carbs * multiplier),
    fat: r1(p.fat * multiplier),
  };
}
