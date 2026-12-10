import { describe, expect, it } from 'vitest';
import { parseFullDayConversationalLog, type DayLogParse } from '../utils/fullDayParser';

/**
 * Bloque 1 — precisión del parser offline (sin Gemini). Cada frase dice qué alimentos tienen que salir y en qué rango
 * de gramos/ml. Una frase cuenta como correcta sólo si salen TODOS los esperados, ninguno de más y nada "No
 * reconocido". Meta: ≥ 90 %.
 *
 * Formato: [frase, [[alimento (regex sobre el nombre), mín, máx], …], líquidos sin calorías esperados?]
 */
type Exp = [RegExp, number, number];
type Case = [string, Exp[], string[]?];

const CASES: Case[] = [
  // --- Fallas reportadas -----------------------------------------------------------------------------------------
  ['dos tostadas con queso crema y un café con leche', [[/^Tostadas de pan/, 15, 70], [/^Queso crema para untar/, 10, 40], [/^Café con leche/, 150, 300]]],
  ['almorcé arroz con atún, medio plato', [[/^Arroz blanco cocido/, 70, 130], [/^Atún/, 40, 130]]],
  ['tarta de jamón y queso, una porción', [[/^Tarta de jamón y queso/, 120, 200]]],
  ['me clavé media pizza de muzza', [[/^Pizza de muzzarella/, 400, 560]]],
  ['bife de chorizo de 300 g con papas fritas', [[/^Bife de chorizo/, 300, 300], [/^Papas fritas$/, 80, 220]]],
  ['pechuga a la plancha 180g y calabaza', [[/^Pechuga de pollo a la plancha/, 180, 180], [/calabaza/i, 100, 250]]],
  ['huevo duro', [[/^Huevo duro/, 50, 60]]],
  ['pollo al horno', [[/^Pechuga de pollo al horno/, 100, 250]]],
  ['200 gramos de carne', [[/^Carne vacuna cocida/, 200, 200]]],
  ['un alfajor jorgito', [[/^Alfajor Jorgito/, 40, 70]]],
  ['dos facturas y unos mates', [[/^Facturas/, 60, 140]], ['Mate']],
  ['me bajé un paquete de papas fritas', [[/^Papas fritas de paquete/, 30, 100]]],
  ['me morfé una hamburguesa doble con papas', [[/hamburguesa/i, 200, 450], [/^Papas fritas$/, 80, 220]]],
  ['un bife de lomo', [[/^Lomo a la (parrilla|plancha)/, 150, 250]]],
  ['una lata de coca cola', [[/^Gaseosa cola$/, 330, 360]]],
  ['picoteé unas aceitunas', [[/^Aceitunas/, 20, 60]]],
  ['una pizza entera', [[/^Pizza de muzzarella/, 800, 1000]]],
  ['lentejas, un plato', [[/^Lentejas cocidas/, 180, 260]]],
  ['queso cremoso 50 g', [[/^Queso cremoso/, 50, 50]]],
  ['un puñado de mani', [[/^Maní tostado/, 25, 40]]],
  ['una porcion de torta', [[/^Torta/, 80, 150]]],
  ['salmon 150g y brocoli', [[/^Salmón/, 150, 150], [/^Brócoli/, 80, 200]]],
  ['250 g de ravioles con salsa', [[/^Ravioles de ricota con tuco/, 250, 250]]],
  ['un cuarto de helado', [[/^Helado/, 250, 250]]],
  ['un sandwich de miga', [[/^Sándwich de miga/, 40, 100]]],
  ['una galletita oreo', [[/^Galletitas Oreo/, 8, 15]]],
  ['un alfajor guaymallen', [[/^Alfajor Guaymallén/, 30, 50]]],
  // --- Básicas ------------------------------------------------------------------------------------------------------
  ['comí dos empanadas de carne', [[/^Empanada de carne/, 180, 260]]],
  ['una banana', [[/^Banana$/, 100, 180]]],
  ['un yogur con granola', [[/^Yogur/, 120, 250], [/^Granola/, 20, 60]]],
  ['150 g de pollo con arroz', [[/^Pechuga de pollo/, 150, 150], [/^Arroz blanco cocido/, 120, 250]]],
  ['un plato de fideos con tuco', [[/^Fideos/, 180, 300], [/tuco/i, 50, 150]]],
  ['una manzana y un puñado de almendras', [[/^Manzana/, 120, 200], [/^Almendras/, 25, 40]]],
  ['tres galletitas de agua con queso', [[/^Galletitas de agua/, 20, 30], [/^Queso/, 20, 70]]],
  ['un sanguche de jamon y queso', [[/(Pan|Jamón|Sándwich)/, 80, 200]]],
  ['un vaso de leche', [[/^Leche entera/, 200, 250]]],
  ['una taza de cafe con leche', [[/^Café con leche/, 150, 250]]],
  ['2 huevos revueltos', [[/^Huevos revueltos/, 100, 230]]],
  ['una feta de jamon', [[/^Jamón cocido/, 15, 25]]],
  ['dos rodajas de pan integral', [[/^Pan integral/, 40, 80]]],
  ['una cucharada de dulce de leche', [[/^Dulce de leche/, 15, 25]]],
  ['medio plato de ensalada de lechuga y tomate', [[/^Ensalada/, 60, 160]]],
  ['una porcion de lasagna', [[/^Lasaña/, 200, 350]]],
  ['200g de merluza al horno', [[/^Merluza \(filet\) al horno/, 200, 200]]],
  ['una medialuna', [[/^Medialuna de manteca/, 35, 60]]],
  ['un choripan', [[/(Chorizo|Pan)/, 150, 220]]],
  ['un tostado de jamon y queso', [[/(Pan lactal|Jamón|Tostado)/, 70, 150]]],
  ['dos porciones de pizza', [[/^Pizza de muzzarella/, 200, 280]]],
  ['una ensalada de frutas', [[/^Ensalada de frutas/, 150, 250]]],
  ['avena con leche', [[/^Avena/, 30, 60], [/^Leche/, 150, 300]]],
  ['arroz integral', [[/^Arroz integral cocido/, 150, 200]]],
  ['guiso de lentejas', [[/^Guiso de lentejas/, 250, 400]]],
  ['una pera', [[/^Pera/, 130, 200]]],
  ['2 mandarinas', [[/^Mandarina/, 140, 220]]],
  ['una barrita de cereal', [[/^Barrita de cereal/, 20, 30]]],
  ['un turron', [[/^Turrón/, 20, 50]]],
  ['una porcion de flan con dulce de leche', [[/^Flan/, 100, 180]]],
  ['un pancho', [[/(Salchicha|Pan de pancho|Pancho)/, 80, 120]]],
  ['cafe con leche y dos medialunas', [[/^Café con leche/, 150, 300], [/^Medialuna/, 70, 120]]],
  ['almorce milanesa con ensalada', [[/^Milanesa de carne/, 100, 200], [/^Ensalada/, 100, 200]]],
  ['una manzna', [[/^Manzana/, 120, 200]]],
  ['un vaso de jugo de naranja', [[/^Jugo de naranja/, 200, 250]]],
  ['100 gr de jamon cocido', [[/^Jamón cocido/, 100, 100]]],
  ['un sanguche de milanesa', [[/(Milanesa|Pan)/, 180, 280]]],
  ['unas papas al horno', [[/^Papa/, 80, 250]]],
  ['calabaza al horno', [[/calabaza al horno/i, 150, 250]]],
  ['dos tazas de te', [], ['Té / infusión']],
  ['un mantecol', [[/^Mantecol/, 20, 40]]],
  ['una porcion de chocotorta', [[/^Chocotorta/, 90, 150]]],
  ['una porcion de vacio', [[/^Vacío/, 200, 300]]],
  ['dos chorizos', [[/^Chorizo/, 160, 240]]],
  ['una rodaja de pan con manteca', [[/^Pan francés/, 15, 30], [/^Manteca/, 5, 15]]],
  ['un vaso de vino', [[/^Vino/, 150, 250]]],
  ['una cerveza', [[/^Cerveza/, 330, 500]]],
  // --- Frases reales: sin tildes, dictado, comidas mezcladas -----------------------------------------------------
  ['desayune un cafe con leche y dos tostadas con manteca', [[/^Café con leche/, 150, 300], [/^Tostadas/, 15, 70], [/^Manteca/, 5, 30]]],
  ['a la mañana tome mate con tres galletitas de agua', [[/^Galletitas de agua/, 20, 30]], ['Mate']],
  ['almorze milanesa con pure', [[/^Milanesa/, 150, 450]]],
  ['cene fideos con tuco, un plato', [[/^Fideos/, 180, 300], [/tuco/i, 50, 150]]],
  ['me comi dos empanadas de jamon y queso y una de carne', [[/^Empanada de jamón y queso/, 180, 260], [/^Empanada de carne/, 90, 130]]],
  ['merende un yogur con granola y una banana', [[/^Yogur/, 120, 250], [/^Granola/, 20, 60], [/^Banana/, 100, 180]]],
  ['comi una ensalada de lechuga tomate y zanahoria', [[/(Lechuga|Ensalada)/, 100, 250]]],
  ['tome un licuado de banana con leche', [[/^Licuado de banana/, 250, 400]]],
  ['me hice dos huevos revueltos con una tostada', [[/^Huevos revueltos/, 100, 230], [/^Tostadas/, 8, 40]]],
  ['un sanguche de milanesa con lechuga y tomate', [[/(Milanesa|Pan)/, 230, 350]]],
  ['comi 150 g de arroz y 120 g de pollo', [[/^Arroz blanco cocido/, 150, 150], [/^Pechuga de pollo/, 120, 120]]],
  ['cene pechuga a la plancha con ensalada', [[/^Pechuga de pollo a la plancha/, 100, 200], [/^Ensalada/, 100, 200]]],
  ['una porcion de tarta de verdura', [[/^Tarta de verdura/, 120, 200]]],
  ['comi medio plato de lentejas', [[/^Lentejas cocidas/, 80, 130]]],
  ['un plato de guiso de lentejas', [[/^Guiso de lentejas/, 250, 400]]],
  ['me clave tres porciones de pizza', [[/^Pizza de muzzarella/, 300, 420]]],
  ['picotee un puñado de almendras', [[/^Almendras/, 25, 40]]],
  ['un alfajor de maicena', [[/^Alfajor de maicena/, 40, 60]]],
  ['dos medialunas de grasa', [[/^Medialuna de grasa/, 70, 110]]],
  ['tome un vaso de agua y un cafe', [], ['Agua', 'Café']],
  ['almorce ravioles con salsa', [[/^Ravioles de ricota con tuco/, 200, 300]]],
  ['comi 200 g de ñoquis', [[/^Ñoquis de papa/, 200, 200]]],
  ['una manzana verde', [[/^Manzana verde/, 120, 200]]],
  ['dos mandarinas y una banana', [[/^Mandarina/, 140, 220], [/^Banana/, 100, 180]]],
  ['tome una cerveza y comi un choripan', [[/^Cerveza/, 330, 500], [/(Chorizo|Pan)/, 150, 220]]],
  ['cene un bife de chorizo con ensalada', [[/^Bife de chorizo/, 200, 300], [/^Ensalada/, 100, 200]]],
  ['una porcion de flan', [[/^Flan/, 100, 160]]],
  ['un helado de dos bochas', [[/^Helado/, 140, 180]]],
  ['comi una hamburguesa completa', [[/(Hamburguesa|Pan de hamburguesa)/, 180, 320]]],
  ['me bajé una lata de cerveza', [[/^Cerveza/, 330, 480]]],
  ['comi 100 g de queso cremoso', [[/^Queso cremoso/, 100, 100]]],
  ['un yogur bebible', [[/^Yogur bebible/, 180, 250]]],
  ['un vaso de leche descremada', [[/^Leche descremada/, 200, 250]]],
  ['media taza de avena', [[/^Avena/, 30, 50]]],
  ['una cucharada de mantequilla de mani', [[/^Pasta de maní/, 12, 20]]],
  ['tres galletitas de arroz', [[/(Tostadas|Galletitas) de arroz/, 20, 35]]],
  ['un huevo frito', [[/^Huevo frito/, 45, 65]]],
  ['dos huevos duros', [[/^Huevo duro/, 100, 120]]],
  ['200 gr de pollo al horno', [[/^Pechuga de pollo al horno/, 200, 200]]],
  ['un pancho con papas fritas', [[/(Salchicha|Pan de pancho|Pancho)/, 80, 120], [/^Papas fritas$/, 80, 220]]],
  ['una tostada con palta', [[/^Tostadas/, 8, 30], [/^Palta/, 20, 60]]],
  ['almorce arroz con pollo', [[/^Arroz con pollo/, 250, 400]]],
  ['un pedazo de torta', [[/^Torta/, 80, 150]]],
  ['tome un jugo de naranja', [[/^Jugo de naranja/, 200, 300]]],
  ['un puñado de nueces', [[/^Nueces/, 25, 40]]],
  ['una barrita de proteina', [[/^Barrita proteica/, 30, 60]]],
  ['una milanesa de pollo', [[/^Milanesa de pollo/, 120, 180]]],
  ['cene sopa de verduras', [[/^Sopa de verduras/, 250, 400]]],
  ['comi una porcion de papas fritas', [[/^Papas fritas$/, 80, 220]]],
  ['un bon o bon', [[/^Bon o Bon/, 12, 20]]],
  ['una oblea tita', [[/^Oblea Tita/, 30, 40]]],
  ['una galletita pepitos', [[/^Galletitas Pepitos/, 10, 15]]],
  ['un paquete de doritos', [[/^Doritos/, 30, 100]]],
  ['cene un plato de fideos con manteca', [[/^Fideos/, 180, 300], [/^Manteca/, 5, 20]]],
  ['desayune avena con banana', [[/^Avena/, 30, 60], [/^Banana/, 100, 180]]],
  ['comi un tomate y un huevo duro', [[/^Tomate/, 80, 150], [/^Huevo duro/, 50, 60]]],
  ['me morfe un tostado de jamon y queso', [[/(Pan lactal|Jamón|Tostado)/, 70, 150]]],
  ['tome una coca', [[/^Gaseosa cola$/, 200, 360]]],
  ['una rhodesia', [[/^Oblea Rhodesia/, 18, 30]]],
  ['una vanana', [[/^Banana/, 100, 180]]],
  ['dos empanadsa de carne', [[/^Empanada de carne/, 180, 260]]],
  ['fideos con tuko', [[/^Fideos/, 180, 300], [/tuco/i, 50, 150]]],
  ['tome un yogurt', [[/^Yogur/, 120, 250]]],
  ['un sanguche de jamon y qeso', [[/(Pan|Jamón|Sándwich)/, 80, 200]]],
  ['al mediodia comi 2 porciones de tarta de jamon y queso y a la noche una sopa', [[/^Tarta de jamón y queso/, 240, 400], [/^Sopa/, 200, 400]]],
  ['a la tarde un cafe con leche con 3 galletitas de agua', [[/^Café con leche/, 150, 300], [/^Galletitas de agua/, 20, 30]]],
  ['comi 4 bizcochitos de grasa', [[/^Bizcochos de grasa/, 40, 60]]],
  ['una porcion de pastafrola', [[/^Pastafrola/, 60, 120]]],
];

const IS_DRINK_LIQ = (p: DayLogParse) => p.liquids.map((l) => l.label);

function check(text: string, exp: Exp[], liquids: string[] = []): string | null {
  const p = parseFullDayConversationalLog(text, { foods: [], recipes: [], now: new Date(2026, 11, 10, 13) });
  const items = p.meals.flatMap((m) => m.items);
  const unknown = items.filter((i) => !i.food && !i.ingredients);
  if (unknown.length || p.unknown.length) return `no reconocido: ${[...unknown.map((u) => u.raw), ...p.unknown].join(', ')}`;
  if (items.length !== exp.length) return `salieron ${items.length} ítems (${items.map((i) => i.name).join(' | ')}), se esperaban ${exp.length}`;
  const left = [...items];
  for (const [re, min, max] of exp) {
    const at = left.findIndex((i) => {
      const names = [i.food?.name ?? i.name, ...(i.ingredients ?? []).map((x) => x.foodName)].join(' | ');
      return re.test(names) && i.grams >= min && i.grams <= max;
    });
    if (at < 0) return `falta ${re} entre ${min} y ${max} (salió: ${items.map((i) => `${i.name} ${i.grams}`).join(' | ')})`;
    left.splice(at, 1);
  }
  const liq = IS_DRINK_LIQ(p);
  for (const l of liquids) if (!liq.includes(l)) return `falta el líquido ${l} (salió: ${liq.join(', ')})`;
  return null;
}

describe('Bloque 1 — precisión del parser offline (sin Gemini)', () => {
  it(`≥ 90 % de ${CASES.length} frases con alimento y gramos correctos`, () => {
    const fails = CASES.map(([t, e, l]) => [t, check(t, e, l)] as const).filter(([, r]) => r);
    const acc = (CASES.length - fails.length) / CASES.length;
    console.log(`PRECISIÓN PARSER OFFLINE: ${(acc * 100).toFixed(1)} % (${CASES.length - fails.length}/${CASES.length})`);
    for (const [t, r] of fails) console.log(`  ✗ "${t}" → ${r}`);
    expect(CASES.length).toBeGreaterThanOrEqual(130);
    expect(acc).toBeGreaterThanOrEqual(0.9);
  });

  // Las fallas reportadas, una por una (tienen que andar todas).
  it.each(CASES.slice(0, 27))('%s', (text, exp, liq) => {
    expect(check(text, exp, liq)).toBeNull();
  });
});
