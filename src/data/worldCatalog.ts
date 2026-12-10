/**
 * Catálogo mundial offline de KCALA (v12): comidas cotidianas argentinas, latinoamericanas e internacionales,
 * panadería, fast food, comidas caseras, bebidas y fitness, con porciones naturales.
 *
 * No se guarda en Dexie: vive en el bundle y se busca en memoria. Cuando el usuario elige un ítem,
 * se copia a su base (db.foods) para que el registro tenga foodId (ver services/catalogSearch.ts).
 *
 * Valores por 100 g (o 100 ml) tomados como referencia típica de ARGENFOODS, SARA (Min. de Salud) y
 * USDA FoodData Central. Las variantes de cocción (al horno, frito, salteado…) se derivan por fórmula
 * (pérdida de agua + aceite absorbido) y quedan marcadas con ref "Estimado".
 */

export type CatalogCategory =
  | 'panaderia'
  | 'rapida'
  | 'casera'
  | 'carnes'
  | 'huevos'
  | 'verduras'
  | 'frutas'
  | 'lacteos'
  | 'cereales'
  | 'pastas'
  | 'legumbres'
  | 'frutos_secos'
  | 'grasas'
  | 'dulces'
  | 'snacks'
  | 'helados'
  | 'bebidas'
  | 'infusiones'
  | 'alcohol'
  | 'fitness'
  | 'internacional';

export interface CatalogPortion {
  label: string;
  gramsOrMl: number;
}

export interface CatalogFood {
  /** Id estable (slug del nombre) para materializarlo una sola vez. */
  key: string;
  name: string;
  category: CatalogCategory;
  unitType: 'g' | 'ml';
  /** Siempre por 100 g / 100 ml. */
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  sodiumMg: number;
  potassiumMg: number;
  portions: CatalogPortion[];
  ref: 'Tablas' | 'Estimado';
  /** Palabras extra para la búsqueda ("hamburguesa doble" también aparece con "burger"). */
  aliases?: string[];
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Porciones compactas: "u55" → 1 unidad (55 g) y 2 unidades; "p150" porción; "pl300" plato; "sc30" scoop;
 * "v200" vaso; "t200" taza; "b500" botella; "l354" lata; "r30" rodaja; "c15" cucharada; "cd5" cucharadita;
 * "s120" sándwich; "pz120" porción de pizza; "Etiqueta libre:80" para cualquier otra.
 */
const SHORT: Record<string, [string, string?]> = {
  u: ['1 unidad', '2 unidades'],
  p: ['1 porción'],
  pl: ['1 plato'],
  sc: ['1 scoop', '2 scoops'],
  v: ['1 vaso'],
  t: ['1 taza'],
  b: ['1 botella'],
  l: ['1 lata'],
  r: ['1 rodaja', '2 rodajas'],
  c: ['1 cucharada', '2 cucharadas'],
  cd: ['1 cucharadita'],
  s: ['1 sándwich'],
  pz: ['1 porción', '2 porciones'],
  k: ['1 copa'],
  pt: ['1 puñado'],
  bo: ['1 bocha', '2 bochas'],
};

function parsePortions(spec: string, unit: 'g' | 'ml'): CatalogPortion[] {
  const out: CatalogPortion[] = [];
  for (const raw of spec.split('|').map((s) => s.trim()).filter(Boolean)) {
    const free = raw.match(/^(.+):(\d+(?:\.\d+)?)$/);
    if (free) {
      out.push({ label: free[1].trim(), gramsOrMl: Number(free[2]) });
      continue;
    }
    const m = raw.match(/^([a-z]+)(\d+(?:\.\d+)?)$/);
    if (!m || !SHORT[m[1]]) continue;
    const [one, two] = SHORT[m[1]];
    const g = Number(m[2]);
    out.push({ label: one, gramsOrMl: g });
    if (two) out.push({ label: two, gramsOrMl: g * 2 });
  }
  if (!out.some((p) => p.gramsOrMl === 100 && /^100 /.test(p.label))) out.push({ label: `100 ${unit}`, gramsOrMl: 100 });
  return out;
}

/** Fila compacta: [nombre, kcal, prot, carbs, grasas, sodio mg, potasio mg, porciones, alias?] por 100 g. */
type Row = [string, number, number, number, number, number, number, string, string?];

const ALL: CatalogFood[] = [];
const seen = new Set<string>();

function push(f: Omit<CatalogFood, 'key'>) {
  const key = slug(f.name);
  if (seen.has(key)) return;
  seen.add(key);
  ALL.push({ ...f, key });
}

/** Bebidas que estaban cargadas en gramos dentro de bloques sólidos (v12.1): se muestran en ml ("1 vaso (250 ml)"). */
const DRINK_NAME = /^(Leche(?! en polvo| condensada)|Yogur bebible|Caldo|K[eé]fir|Batido|Shake|Licuado|Jugo|Bebida|Chocolatada)/;

function add(category: CatalogCategory, rows: Row[], blockUnit: 'g' | 'ml' = 'g') {
  for (const [name, calories, protein, carbs, fat, sodiumMg, potassiumMg, portions, aliases] of rows) {
    const unitType = blockUnit === 'g' && DRINK_NAME.test(name) ? 'ml' : blockUnit;
    push({
      name,
      category,
      unitType,
      calories,
      protein,
      carbs,
      fat,
      sodiumMg,
      potassiumMg,
      portions: parsePortions(portions, unitType),
      ref: 'Tablas',
      ...(aliases ? { aliases: aliases.split(',').map((a) => a.trim()) } : {}),
    });
  }
}

interface Base {
  kcal: number;
  p: number;
  c: number;
  f: number;
  na: number;
  k: number;
}

/** Concordancia de la preparación con el alimento: "Zanahoria hervida", "Tomate crudo", "Chauchas salteadas". */
function agree(name: string, prep: string): string {
  const w = (name.split(' ')[0] ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const plural = /s$/.test(w) && w !== 'mix';
  const fem = /as?$/.test(w) || w === 'coliflor' || w === 'carne';
  const suf = (fem ? 'a' : 'o') + (plural ? 's' : '');
  return prep.replace(/\b(crud|hervid|saltead|frit|rebozad|guisad)[oa]s?\b/g, (_m, root: string) => root + suf);
}

/** Variante derivada: concentra por pérdida de agua y suma aceite / rebozado. */
function derive(b: Base, opt: { concentrate?: number; oilG?: number; breadG?: number; saltMg?: number }): Base {
  const k = opt.concentrate ?? 1;
  const oil = opt.oilG ?? 0;
  const bread = opt.breadG ?? 0; // pan rallado + huevo por 100 g de producto terminado
  const p = b.p * k + bread * 0.12;
  const c = b.c * k + bread * 0.6;
  const f = b.f * k + oil + bread * 0.06;
  return {
    kcal: Math.round(p * 4 + c * 4 + f * 9),
    p: r1(p),
    c: r1(c),
    f: r1(f),
    na: Math.round(b.na * k + (opt.saltMg ?? 0) + bread * 4),
    k: Math.round(b.k * k * 0.9),
  };
}

function pushDerived(name: string, category: CatalogCategory, b: Base, portions: string, aliases?: string[]) {
  push({
    name,
    category,
    unitType: 'g',
    calories: b.kcal,
    protein: b.p,
    carbs: b.c,
    fat: b.f,
    sodiumMg: b.na,
    potassiumMg: b.k,
    portions: parsePortions(portions, 'g'),
    ref: 'Estimado',
    ...(aliases ? { aliases } : {}),
  });
}

// ===========================================================================
// Panadería, facturas y meriendas
// ===========================================================================
add('panaderia', [
  ['Medialuna de manteca', 406, 8.2, 45.8, 21, 470, 118, 'u55|3 unidades:165', 'medialunas,croissant,facturas'],
  ['Medialuna de grasa', 390, 7.5, 48, 18.5, 520, 100, 'u45|3 unidades:135', 'medialunas,facturas'],
  ['Medialuna rellena de jamón y queso', 360, 12, 36, 18.5, 820, 150, 'u90', 'medialunas'],
  ['Medialuna con dulce de leche', 400, 7, 52, 18, 380, 160, 'u70', 'medialunas,facturas'],
  ['Factura vigilante (con membrillo)', 380, 6.5, 55, 15, 300, 110, 'u60', 'facturas,vigilante'],
  ['Bola de fraile con dulce de leche', 390, 6.5, 50, 18, 280, 140, 'u70', 'facturas,berlinesa'],
  ['Bola de fraile con crema pastelera', 340, 6.5, 45, 15, 280, 120, 'u75', 'facturas,berlinesa'],
  ['Cañoncito de dulce de leche', 430, 6, 52, 22, 300, 150, 'u65', 'facturas,canoncito'],
  ['Sacramento', 400, 6.5, 50, 19, 300, 120, 'u60', 'facturas'],
  ['Churro simple', 380, 5, 45, 20, 380, 90, 'u35|3 unidades:105', 'churros'],
  ['Churro relleno de dulce de leche', 400, 6, 52, 19, 300, 150, 'u60', 'churros'],
  ['Tortita negra', 420, 6, 58, 18, 350, 110, 'u60', 'facturas'],
  ['Palmerita', 520, 6, 55, 31, 300, 90, 'u20', 'facturas,palmeritas'],
  ['Facturas surtidas (promedio)', 395, 6.8, 50, 18.5, 380, 120, 'u55|Media docena:330|1 docena:660', 'facturas,docena'],
  ['Bizcochos de grasa', 470, 8, 58, 23, 900, 110, '1 unidad:12|5 unidades:60|10 unidades:120', 'bizcochitos,bizcochos'],
  ['Bizcochos de grasa hojaldrados (cuernitos)', 480, 7.5, 56, 25, 850, 100, '1 unidad:15|5 unidades:75', 'bizcochos,cuernitos'],
  ['Criollitos', 450, 8.5, 56, 21, 780, 120, 'u35', 'criollos,bizcochos'],
  ['Chipá', 330, 9, 38, 16, 600, 90, '1 unidad:25|5 unidades:125|10 unidades:250', 'chipa'],
  ['Tostadas de pan francés', 372, 11.5, 76, 2.5, 650, 150, '1 tostada:10|3 tostadas:30', 'tostadas'],
  ['Tostadas de pan lactal', 322, 10.5, 60, 4.4, 520, 140, '1 tostada:22|2 tostadas:44', 'tostadas'],
  ['Tostadas de arroz', 387, 8, 81, 3, 30, 290, '1 unidad:9|3 unidades:27', 'galletas de arroz'],
  ['Galletitas de agua', 410, 10, 70, 10, 700, 140, '1 unidad:8|5 unidades:40', 'galletitas,crackers'],
  ['Galletitas de agua sin sal', 410, 10, 70, 10, 30, 140, '1 unidad:8|5 unidades:40', 'galletitas'],
  ['Galletitas integrales con salvado', 422, 10, 64, 14, 600, 300, '1 unidad:9|5 unidades:45', 'galletitas'],
  ['Galletitas dulces de vainilla', 449, 6.5, 72, 15, 300, 100, '1 unidad:8|5 unidades:40', 'galletitas,galletas'],
  ['Galletitas sándwich de chocolate', 480, 5, 70, 20, 400, 200, '1 unidad:11|4 unidades:44', 'galletitas,oreo'],
  ['Galletitas con chips de chocolate', 489, 5.5, 65, 23, 350, 180, '1 unidad:11|4 unidades:44', 'galletitas,cookies'],
  ['Galletitas de avena', 445, 7, 66, 17, 350, 220, '1 unidad:12|4 unidades:48', 'galletitas'],
  ['Galletitas rellenas de frutilla', 472, 4.5, 72, 18.5, 300, 100, '1 unidad:11|4 unidades:44', 'galletitas'],
  ['Galletitas de limón', 461, 6, 70, 17.5, 320, 100, '1 unidad:8|5 unidades:40', 'galletitas'],
  ['Galletitas marinas / tipo criollitas', 430, 9.5, 66, 14, 750, 130, '1 unidad:9|5 unidades:45', 'galletitas'],
  ['Alfajor de maicena', 412, 5, 62, 16, 220, 110, 'u50', 'alfajores'],
  ['Alfajor de chocolate', 442, 5.5, 60, 20, 250, 180, 'u50', 'alfajores'],
  ['Alfajor triple de chocolate', 450, 5.5, 61, 20.5, 260, 180, 'u75', 'alfajores'],
  ['Alfajor glaseado de fruta', 402, 4.5, 68, 12.5, 200, 110, 'u50', 'alfajores'],
  ['Alfajor santafesino', 400, 5, 68, 12, 180, 120, 'u60', 'alfajores'],
  ['Alfajor cordobés', 397, 4.5, 70, 11, 170, 110, 'u55', 'alfajores'],
  ['Alfajor de arroz', 430, 4, 72, 14, 120, 150, 'u30', 'alfajores'],
  ['Alfajor de chocolate blanco', 455, 5.5, 62, 20.5, 240, 170, 'u50', 'alfajores'],
  ['Budín de vainilla', 390, 5.5, 55, 16.5, 300, 100, '1 rodaja:50|2 rodajas:100', 'budines'],
  ['Budín de limón', 385, 5.5, 55, 16, 300, 100, '1 rodaja:50|2 rodajas:100', 'budines'],
  ['Budín marmolado', 395, 5.5, 55, 17, 300, 140, '1 rodaja:50|2 rodajas:100', 'budines'],
  ['Budín con frutas', 370, 5, 56, 14, 280, 180, '1 rodaja:50|2 rodajas:100', 'budines'],
  ['Budín de banana', 330, 5, 50, 12, 280, 220, '1 rodaja:60', 'budines,banana bread'],
  ['Bizcochuelo', 294, 7, 52, 6.5, 250, 110, 'p60'],
  ['Torta de chocolate rellena', 390, 5, 52, 18, 320, 200, 'p100', 'tortas'],
  ['Chocotorta', 418, 5, 50, 22, 330, 180, 'p120', 'tortas'],
  ['Lemon pie', 332, 4.5, 46, 14.5, 200, 80, 'p110', 'tortas'],
  ['Pastafrola de membrillo', 390, 5, 60, 14.5, 220, 100, 'p80', 'tortas'],
  ['Tarta de frutillas con crema', 259, 3.5, 32, 13, 120, 150, 'p120', 'tortas'],
  ['Cheesecake', 324, 5.5, 26, 22, 300, 120, 'p110', 'tortas'],
  ['Torta rogel', 430, 6, 58, 19.5, 200, 180, 'p100', 'tortas'],
  ['Selva negra', 320, 4.5, 38, 17, 180, 150, 'p110', 'tortas'],
  ['Tiramisú', 283, 5.5, 28, 16.5, 80, 140, 'p120'],
  ['Brownie', 451, 6, 55, 23, 300, 200, 'u60'],
  ['Muffin de vainilla', 394, 6, 52, 18, 330, 100, 'u80'],
  ['Muffin de chocolate', 400, 6, 52, 19, 330, 200, 'u80'],
  ['Pan francés', 265, 8.8, 54, 1.2, 600, 115, 'u50|1 flauta:250', 'pan,mignon,flauta'],
  ['Pan lactal blanco', 258, 8.5, 48, 3.5, 480, 120, 'r25', 'pan de molde,lactal'],
  ['Pan de hamburguesa', 276, 9, 50, 4.5, 470, 120, 'u60', 'pan'],
  ['Pan de pancho', 276, 9, 50, 4.5, 470, 120, 'u50', 'pan'],
  ['Pan integral', 244, 10, 43, 3.6, 450, 250, 'r30', 'pan'],
  ['Pan de salvado', 240, 10, 41, 4, 430, 280, 'r30', 'pan'],
  ['Pan árabe', 271, 9, 56, 1.2, 530, 120, 'u60', 'pan pita'],
  ['Pan de campo', 272, 8.5, 54, 2.5, 550, 120, 'r40', 'pan,pan casero'],
  ['Pan de molde sin gluten', 260, 3, 48, 6.5, 450, 100, 'r30', 'pan celiaco'],
  ['Pan de centeno', 259, 8.5, 48, 3.3, 600, 166, 'r30', 'pan'],
  ['Pan rallado', 395, 13, 72, 5, 730, 200, 'c10'],
  ['Grisines', 405, 12, 68, 9.5, 650, 130, '1 unidad:5|5 unidades:25', 'grisin'],
  ['Pan dulce', 377, 7, 58, 13, 250, 200, 'p80', 'panettone'],
  ['Rosca de Pascua', 358, 7.5, 55, 12, 250, 120, 'p80'],
  ['Scon', 378, 7.5, 50, 16.5, 600, 120, 'u40', 'scones'],
  ['Pepas de membrillo', 427, 5, 68, 15, 200, 80, '1 unidad:12|5 unidades:60', 'pepitas'],
  ['Vainillas', 388, 8, 80, 4, 120, 100, '1 unidad:7|5 unidades:35'],
  ['Magdalenas', 428, 6, 55, 20.5, 330, 100, 'u35'],
  ['Dona glaseada', 422, 5, 51, 22, 330, 100, 'u60', 'donas,donut'],
  ['Croissant relleno de chocolate', 418, 7, 47, 22.5, 360, 200, 'u70', 'medialuna de chocolate'],
  ['Sándwich de miga de jamón y queso', 270, 11, 25, 14, 750, 140, '1 simple:45|1 triple:90|4 simples:180', 'miga,sandwich de miga'],
  ['Sándwich de miga de jamón crudo y queso', 290, 12.5, 24, 16, 900, 160, '1 simple:45|1 triple:90', 'miga'],
  ['Sándwich de miga de huevo y lechuga', 240, 8, 24, 12.5, 450, 130, '1 simple:45|1 triple:90', 'miga'],
  ['Sándwich de miga de atún', 250, 11, 24, 12, 500, 150, '1 simple:45|1 triple:90', 'miga'],
  // Triples de miga de panadería (~70 g y ~185-190 kcal cada uno). Un triple es UN sándwich: nunca lleva papas fritas.
  ['Sándwich de miga triple de jamón y queso', 270, 11, 25, 14, 750, 140, '1 triple:70|2 triples:140|4 triples:280', 'triple,triples,triple de miga,triples de miga,sanguche de miga triple,sandwich de miga triple,sanguche de miga jamon y queso,triple de jamon y queso,triples de jamon y queso'],
  ['Sándwich de miga triple de verdura', 262, 7, 27, 14, 480, 190, '1 triple:70|2 triples:140|4 triples:280', 'triple de verdura,triples de verdura,triples de verduras,triple de verduras,miga de verdura,sanguche de miga de verdura,sandwich de miga de verdura,sanguche de miga triple de verdura'],
  ['Tostado de jamón y queso', 289, 14, 28, 13.5, 800, 150, '1 tostado:150', 'carlitos,tostado'],
  ['Pan con manteca y mermelada', 330, 6, 54, 10, 420, 110, '1 pancito untado:60'],
  ['Tostadas con queso crema y mermelada', 300, 7, 48, 9, 450, 120, '2 tostadas:70'],
  ['Pancakes / panqueques', 227, 6.4, 28, 10, 440, 130, '1 unidad:40|3 unidades:120', 'panqueque,hotcakes'],
  ['Waffles', 291, 7.9, 33, 14, 510, 160, 'u75'],
  ['Pan de leche', 300, 8.5, 52, 6.5, 400, 120, 'u40', 'pebete'],
]);

// ===========================================================================
// Comidas rápidas y platos compuestos
// ===========================================================================
add('rapida', [
  ['Hamburguesa simple (pan + medallón)', 255, 13, 25, 11, 460, 220, '1 hamburguesa:150', 'burger,hamburguesa'],
  ['Hamburguesa con queso', 265, 14, 22, 13.5, 600, 210, '1 hamburguesa:170', 'cheeseburger,burger'],
  ['Hamburguesa completa (lechuga, tomate, queso)', 230, 12, 20, 11.5, 520, 250, '1 hamburguesa:220', 'burger'],
  ['Hamburguesa doble con queso', 270, 16, 17, 15, 620, 240, '1 hamburguesa:250', 'burger,doble'],
  ['Hamburguesa doble completa (2 medallones, queso, lechuga, tomate, huevo, mayonesa)', 262, 14.5, 14, 16.5, 580, 240, '1 hamburguesa:360', 'burger,doble completa'],
  ['Hamburguesa con cheddar y panceta', 290, 16, 17, 17.5, 760, 230, '1 hamburguesa:260', 'burger,bacon'],
  ['Hamburguesa triple con cheddar y panceta', 295, 17.5, 12, 19.5, 800, 240, '1 hamburguesa:380', 'burger'],
  ['Hamburguesa de pollo crispy', 260, 12.5, 26, 12, 600, 220, '1 hamburguesa:200', 'burger,pollo'],
  ['Hamburguesa vegetariana (pan + medallón de legumbres)', 220, 9, 30, 7, 480, 300, '1 hamburguesa:180', 'veggie burger'],
  ['Lomito completo (lomo, jamón, queso, huevo, lechuga, tomate)', 230, 15, 17, 11.5, 560, 260, '1 lomito:350', 'lomito,lomo'],
  ['Lomito simple', 240, 17, 22, 9, 500, 260, '1 lomito:250', 'lomito'],
  ['Pancho simple', 290, 10, 27, 15.5, 860, 150, '1 pancho:100', 'hot dog,salchicha'],
  ['Pancho completo (con papas pay y salsas)', 300, 9, 29, 16.5, 900, 180, '1 pancho:140', 'hot dog,super pancho'],
  ['Choripán', 310, 13, 24, 18, 820, 220, '1 choripán:200', 'chori'],
  ['Choripán con chimichurri', 325, 12.5, 23, 20, 840, 230, '1 choripán:210', 'chori'],
  ['Bondiola en pan (sándwich)', 260, 16, 22, 12, 600, 280, '1 sándwich:250', 'sandwich de bondiola'],
  ['Sándwich de milanesa completo', 245, 13, 23, 11, 560, 230, '1 sándwich:300', 'milanga,sanguche'],
  ['Sándwich de milanesa de pollo', 235, 14, 23, 9.5, 540, 230, '1 sándwich:280', 'sanguche'],
  ['Sándwich de jamón y queso (pan francés)', 285, 14, 30, 12, 900, 160, 's150', 'sanguche'],
  ['Sándwich de jamón crudo y queso', 300, 15, 29, 13.5, 1100, 170, 's150', 'sanguche'],
  ['Sándwich de pollo con lechuga y tomate', 200, 14, 22, 6, 450, 250, 's200', 'sanguche'],
  ['Sándwich de atún', 210, 13, 24, 6.5, 500, 220, 's180', 'sanguche'],
  ['Sándwich vegetariano', 190, 7, 26, 6.5, 420, 300, 's180', 'sanguche'],
  ['Pizza de muzzarella', 266, 11.4, 33.3, 9.7, 600, 170, 'pz120|Pizza entera (8 porciones):960', 'pizza,muzza'],
  ['Pizza especial (jamón y morrón)', 255, 12, 31, 9.5, 700, 190, 'pz125|Pizza entera (8 porciones):1000', 'pizza'],
  ['Pizza fugazzeta', 280, 11, 30, 13, 560, 160, 'pz130|Pizza entera (8 porciones):1040', 'pizza,fugazza'],
  ['Pizza fugazza (sin queso)', 250, 6, 38, 8.5, 480, 140, 'pz100', 'pizza'],
  ['Pizza napolitana', 245, 11, 31, 8.5, 580, 220, 'pz125', 'pizza'],
  ['Pizza de calabresa', 290, 12, 31, 13, 780, 180, 'pz120', 'pizza'],
  ['Pizza de rúcula y jamón crudo', 255, 12.5, 30, 9.5, 760, 220, 'pz125', 'pizza'],
  ['Pizza cuatro quesos', 295, 13.5, 30, 13.5, 720, 160, 'pz120', 'pizza'],
  ['Pizza con anchoas', 250, 12, 31, 8.5, 1000, 190, 'pz120', 'pizza'],
  ['Pizza de palmitos', 240, 10, 31, 8.5, 620, 180, 'pz125', 'pizza'],
  ['Pizza con provolone', 285, 13, 30, 12.5, 680, 160, 'pz120', 'pizza'],
  ['Pizza a la parrilla / pizzeta', 260, 10.5, 34, 9, 560, 160, 'u200', 'pizzeta'],
  ['Pizza de pepperoni', 290, 12.5, 30, 13.5, 760, 180, 'pz120', 'pizza'],
  ['Fainá', 236, 9, 27, 10.5, 400, 330, 'pz80', 'faina'],
  ['Calzone de jamón y queso', 270, 13, 30, 11, 700, 180, 'u300', 'calzone'],
  ['Papas fritas', 312, 3.4, 41, 15, 210, 580, '1 porción chica:100|1 porción mediana:150|1 porción grande:220', 'papas,fritas'],
  ['Papas fritas con cheddar y panceta', 330, 7, 33, 19, 600, 500, 'p250', 'papas'],
  ['Papas noisette', 240, 3, 30, 12, 400, 400, 'p120'],
  ['Papas pay', 536, 6.6, 53, 34, 480, 1300, 'pt30', 'papitas'],
  ['Nuggets de pollo', 296, 15, 16, 19, 540, 260, '1 unidad:18|6 unidades:108|10 unidades:180', 'patitas,bocaditos'],
  ['Patitas de pollo', 260, 13, 18, 15, 560, 220, '1 unidad:35|4 unidades:140', 'nuggets'],
  ['Pollo frito (presa)', 280, 22, 10, 17, 700, 250, '1 presa:140|2 presas:280', 'pollo crispy'],
  ['Alitas de pollo (barbacoa)', 290, 24, 6, 19, 800, 220, '1 unidad:35|6 unidades:210', 'wings'],
  ['Aros de cebolla', 331, 4.5, 38, 18, 500, 150, 'p100', 'onion rings'],
  ['Wrap de pollo', 210, 12, 22, 8, 550, 250, 'u250', 'wrap'],
  ['Empanada gallega (porción)', 260, 11, 28, 11.5, 520, 220, 'p150'],
  ['Shawarma / kebab de pollo', 215, 15, 20, 8.5, 560, 260, 'u300', 'kebab,shawarma,doner'],
  ['Falafel en pan árabe', 250, 8.5, 32, 10, 520, 330, 'u250', 'falafel'],
  ['Sándwich de bondiola con cebolla caramelizada', 270, 15, 25, 12.5, 620, 280, 's260'],
  ['Pebete de jamón y queso', 290, 13, 34, 11, 780, 150, 'u120', 'pebete'],
  ['Superpancho con queso', 310, 11, 27, 17.5, 960, 160, 'u150', 'pancho'],
]);

// ===========================================================================
// Empanadas (relleno × cocción)
// ===========================================================================
const EMPANADAS: [string, Base][] = [
  ['carne', { kcal: 245, p: 10.5, c: 26, f: 10.8, na: 420, k: 200 }],
  ['carne cortada a cuchillo', { kcal: 250, p: 11.5, c: 25, f: 11.5, na: 430, k: 210 }],
  ['carne picante', { kcal: 248, p: 10.5, c: 26, f: 11, na: 450, k: 210 }],
  ['pollo', { kcal: 225, p: 11.8, c: 25.5, f: 8.2, na: 400, k: 190 }],
  ['jamón y queso', { kcal: 268, p: 12.2, c: 25, f: 13, na: 680, k: 140 }],
  ['humita', { kcal: 230, p: 6.5, c: 32, f: 8.5, na: 380, k: 180 }],
  ['caprese', { kcal: 250, p: 9.5, c: 26, f: 12, na: 450, k: 170 }],
  ['verdura', { kcal: 220, p: 7.5, c: 26, f: 9.5, na: 380, k: 260 }],
  ['queso y cebolla', { kcal: 265, p: 10, c: 26, f: 13.5, na: 500, k: 150 }],
  ['árabe', { kcal: 240, p: 10, c: 27, f: 10, na: 420, k: 220 }],
  ['atún', { kcal: 235, p: 11.5, c: 25.5, f: 9.5, na: 480, k: 190 }],
  ['roquefort', { kcal: 280, p: 10.5, c: 25, f: 15, na: 700, k: 140 }],
  ['calabresa', { kcal: 280, p: 11, c: 25, f: 15, na: 720, k: 170 }],
  ['champiñones', { kcal: 225, p: 7, c: 26, f: 10, na: 380, k: 260 }],
  ['salteña', { kcal: 240, p: 10, c: 27, f: 10, na: 430, k: 230 }],
  ['tucumana', { kcal: 245, p: 11, c: 25, f: 11, na: 420, k: 220 }],
];
for (const [fill, b] of EMPANADAS) {
  pushDerived(`Empanada de ${fill} (al horno)`, 'casera', b, 'u110|3 unidades:330|1 docena:1320', ['empanadas']);
  pushDerived(`Empanada de ${fill} (frita)`, 'casera', derive(b, { concentrate: 0.97, oilG: 7 }), 'u120|3 unidades:360', ['empanadas', 'frita']);
}

// ===========================================================================
// Pastas × salsas
// ===========================================================================
const PASTAS: [string, Base, number][] = [
  ['Fideos secos', { kcal: 158, p: 5.8, c: 30.9, f: 0.9, na: 5, k: 44 }, 220],
  ['Tallarines frescos', { kcal: 165, p: 6.2, c: 30, f: 2, na: 10, k: 50 }, 230],
  ['Ñoquis de papa', { kcal: 135, p: 3.5, c: 28, f: 0.8, na: 250, k: 250 }, 250],
  ['Ravioles de ricota', { kcal: 200, p: 9, c: 26, f: 6.5, na: 300, k: 120 }, 250],
  ['Ravioles de verdura', { kcal: 185, p: 7.5, c: 27, f: 5, na: 300, k: 180 }, 250],
  ['Sorrentinos de jamón y queso', { kcal: 215, p: 10, c: 26, f: 7.5, na: 450, k: 120 }, 250],
  ['Canelones de verdura', { kcal: 160, p: 7.5, c: 15, f: 7.5, na: 350, k: 220 }, 300],
  ['Lasaña de carne', { kcal: 170, p: 10, c: 15, f: 7.5, na: 400, k: 240 }, 300],
  ['Capeletinis de pollo', { kcal: 210, p: 10, c: 27, f: 6.5, na: 380, k: 140 }, 250],
  ['Fideos integrales', { kcal: 149, p: 6, c: 29, f: 1.5, na: 5, k: 90 }, 220],
  ['Ñoquis de calabaza', { kcal: 140, p: 3.5, c: 28, f: 1.5, na: 240, k: 280 }, 250],
  ['Fideos de arroz', { kcal: 109, p: 0.9, c: 24, f: 0.2, na: 10, k: 4 }, 220],
];
/** Salsa por 100 g de plato terminado (aporte sobre la pasta, ~25 % del peso). */
const SALSAS: [string, { p: number; c: number; f: number; na: number; k: number }][] = [
  ['con tuco', { p: 0.5, c: 2.5, f: 1.5, na: 180, k: 120 }],
  ['con salsa bolognesa', { p: 4, c: 2, f: 3.5, na: 200, k: 140 }],
  ['con crema', { p: 0.8, c: 1, f: 6, na: 80, k: 30 }],
  ['con pesto', { p: 1.2, c: 0.5, f: 7, na: 150, k: 40 }],
  ['con salsa mixta (tuco y crema)', { p: 0.7, c: 2, f: 3.5, na: 140, k: 80 }],
  ['con salsa cuatro quesos', { p: 3, c: 1, f: 6.5, na: 300, k: 30 }],
  ['con manteca y queso', { p: 2, c: 0, f: 5, na: 150, k: 10 }],
  ['con fileto', { p: 0.4, c: 2.5, f: 1.8, na: 170, k: 130 }],
  ['con aceite y queso rallado', { p: 2, c: 0, f: 4.5, na: 160, k: 10 }],
  ['con salsa blanca', { p: 1.2, c: 2.5, f: 3.5, na: 120, k: 50 }],
];
for (const [pasta, b, plate] of PASTAS) {
  for (const [salsa, s] of SALSAS) {
    const p = b.p + s.p;
    const c = b.c + s.c;
    const f = b.f + s.f;
    push({
      name: `${pasta} ${salsa}`,
      category: 'pastas',
      unitType: 'g',
      calories: Math.round(p * 4 + c * 4 + f * 9),
      protein: r1(p),
      carbs: r1(c),
      fat: r1(f),
      sodiumMg: b.na + s.na,
      potassiumMg: b.k + s.k,
      portions: parsePortions(`pl${plate}|1 plato chico:${Math.round(plate * 0.7)}`, 'g'),
      ref: 'Estimado',
      aliases: ['pastas', 'fideos'],
    });
  }
  push({
    name: `${pasta} (solos, cocidos)`,
    category: 'pastas',
    unitType: 'g',
    calories: b.kcal,
    protein: b.p,
    carbs: b.c,
    fat: b.f,
    sodiumMg: b.na,
    potassiumMg: b.k,
    portions: parsePortions(`pl${plate}|1 plato chico:${Math.round(plate * 0.7)}`, 'g'),
    ref: 'Tablas',
    aliases: ['pastas', 'fideos'],
  });
}

// ===========================================================================
// Pizzas ya están en rápidas · Comidas caseras argentinas y latinoamericanas
// ===========================================================================
add('casera', [
  ['Milanesa de carne (al horno)', 215, 19.5, 14.2, 8.6, 380, 280, '1 milanesa chica:110|1 milanesa mediana:150|1 milanesa grande:200', 'milanesa,milanga'],
  ['Milanesa de carne (frita)', 285, 18.2, 15.5, 16.5, 400, 270, '1 milanesa mediana:150|1 milanesa grande:200', 'milanesa,milanga'],
  ['Milanesa de pollo (al horno)', 198, 21, 13.8, 6.2, 380, 260, '1 milanesa mediana:150|1 milanesa grande:200', 'milanesa,suprema'],
  ['Milanesa de pollo (frita)', 265, 19.5, 14.5, 14.5, 400, 250, '1 milanesa mediana:150|1 milanesa grande:200', 'milanesa,suprema'],
  ['Milanesa napolitana', 245, 18, 13, 13.5, 620, 300, '1 milanesa:220', 'milanesa a la napolitana'],
  ['Milanesa napolitana con papas fritas', 270, 12.5, 26, 13.5, 450, 420, '1 plato:420', 'milanesa con fritas'],
  ['Milanesa con puré', 160, 11, 14, 6.5, 330, 330, '1 plato:400'],
  ['Pollo al horno con puré', 135, 12.5, 9, 5.5, 280, 340, '1 plato:400', 'pollo con pure'],
  ['Pollo a la plancha con ensalada', 105, 15, 3, 3.5, 230, 330, '1 plato:350', 'pollo con ensalada'],
  ['Milanesa a caballo (con huevo frito)', 245, 18, 12, 14, 420, 270, '1 plato:230'],
  ['Milanesa de soja', 220, 13, 20, 9.5, 450, 400, 'u120', 'milanesa vegana'],
  ['Milanesa de berenjena', 180, 4.5, 20, 9.5, 350, 250, 'u100'],
  ['Milanesa de pescado (merluza)', 210, 15, 15, 10, 380, 280, 'u150', 'filet rebozado'],
  ['Suprema a la maryland', 230, 17, 15, 11.5, 420, 280, '1 plato:350'],
  ['Asado de tira (a la parrilla)', 471, 21.6, 0, 42, 70, 250, '1 tira:200|1 porción:250', 'asado,costilla'],
  ['Vacío (a la parrilla)', 192, 27.1, 0, 8.5, 70, 330, 'p250', 'vacio'],
  ['Entraña (a la parrilla)', 260, 24, 0, 18, 80, 300, 'p200', 'entrana'],
  ['Matambre a la parrilla', 260, 25, 0, 17.5, 75, 290, 'p200'],
  ['Matambre arrollado', 210, 19, 4, 13, 650, 280, '1 rodaja:80'],
  ['Matambre a la pizza', 235, 22, 3, 15, 600, 300, 'p250'],
  ['Morcilla', 379, 14.6, 1.3, 34.5, 680, 38, '1 unidad:100|Media morcilla:50', 'morci'],
  ['Chorizo parrillero', 455, 24.1, 1.9, 38.3, 1200, 300, '1 unidad:100', 'chorizo'],
  ['Chinchulines', 280, 12, 0, 25, 70, 150, 'p150'],
  ['Mollejas', 320, 14, 0, 29, 90, 300, 'p150'],
  ['Provoleta a la parrilla', 351, 25.6, 2.1, 26.6, 870, 140, '1 provoleta:120'],
  ['Pollo al horno con papas', 160, 13, 11, 7, 280, 420, '1 plato:400'],
  ['Pollo a la parrilla (con piel)', 229, 22.4, 0, 14.9, 80, 230, '1 cuarto:250'],
  ['Arroz con pollo', 160, 10, 18, 5, 320, 180, '1 plato:350', 'arroz con pollo'],
  ['Guiso de lentejas', 125, 7.5, 13, 4.5, 330, 330, '1 plato:350', 'guiso'],
  ['Guiso de arroz', 135, 6.5, 18, 4, 320, 250, '1 plato:350', 'guiso'],
  ['Guiso de fideos', 140, 7, 18, 4.5, 330, 240, '1 plato:350', 'guiso'],
  ['Locro', 145, 7.5, 13, 7, 400, 350, '1 plato:350'],
  ['Carbonada', 105, 4.5, 15, 3, 250, 330, '1 plato:350'],
  ['Puchero', 95, 8, 7, 4, 280, 330, '1 plato:450'],
  ['Estofado de carne', 140, 12, 8, 6.5, 330, 360, '1 plato:350'],
  ['Estofado de papas', 115, 6.5, 12, 4.5, 300, 400, '1 plato:350', 'papas estofadas,estofado de papa'],
  ['Estofado de pollo', 120, 11, 7, 5, 300, 330, '1 plato:350'],
  ['Guiso de papas', 110, 5, 13, 4, 300, 400, '1 plato:350', 'guiso,papas guisadas'],
  ['Guiso de porotos', 130, 7.5, 14, 4.5, 330, 380, '1 plato:350', 'guiso'],
  ['Guiso de garbanzos', 135, 7, 14, 5, 330, 300, '1 plato:350', 'guiso'],
  ['Carne con papas al horno', 165, 12, 11, 8, 280, 450, '1 plato:400'],
  ['Pastel de papa', 140, 8, 12, 6.5, 330, 360, 'p300'],
  ['Tarta de jamón y queso', 265, 11, 20, 15.5, 650, 140, 'p150', 'tartas'],
  ['Tarta de verdura (acelga)', 200, 7.5, 18, 11, 420, 300, 'p150', 'tartas,pascualina'],
  ['Tarta de calabaza', 190, 6, 20, 9.5, 380, 300, 'p150', 'tartas'],
  ['Tarta de choclo', 210, 6.5, 24, 10, 400, 230, 'p150', 'tartas'],
  ['Tarta de atún', 220, 11.5, 18, 11.5, 450, 220, 'p150', 'tartas'],
  ['Tarta de cebolla y queso', 230, 8, 20, 13, 450, 180, 'p150', 'tartas'],
  ['Tarta de zapallitos', 190, 7, 17, 10.5, 400, 290, 'p150', 'tartas'],
  ['Tarta de pollo', 220, 12, 18, 11, 420, 230, 'p150', 'tartas'],
  ['Tarta de puerro', 215, 7, 19, 12.5, 420, 230, 'p150', 'tartas'],
  ['Tortilla de papa', 170, 6, 15, 9.5, 300, 400, 'p150|Tortilla entera (6 porciones):900', 'tortilla'],
  ['Tortilla de papa y cebolla', 165, 5.5, 15, 9.5, 300, 400, 'p150', 'tortilla española'],
  ['Tortilla de verdura', 130, 7.5, 6, 8.5, 320, 330, 'p150', 'tortilla'],
  ['Revuelto gramajo', 250, 9, 18, 16, 450, 400, 'p250'],
  ['Matambrito de cerdo a la pizza', 240, 22, 3, 15.5, 580, 320, 'p250'],
  ['Vitel toné', 210, 18, 2, 14.5, 380, 300, 'p150'],
  ['Niños envueltos', 165, 9, 13, 8.5, 380, 260, 'p200'],
  ['Albóndigas con salsa', 175, 11, 8, 11, 450, 300, '1 unidad:40|5 unidades:200', 'albondigas'],
  ['Zapallitos rellenos', 120, 7, 7, 7, 300, 330, 'u150'],
  ['Morrones rellenos', 140, 8, 9, 8, 320, 280, 'u180'],
  ['Pan de carne', 210, 15, 8, 13, 480, 280, 'p150'],
  ['Hamburguesa casera (medallón solo)', 250, 18, 3, 18.5, 320, 300, '1 medallón:100|2 medallones:200', 'medallon,carne picada'],
  ['Puré de papas', 106, 2, 15.5, 4.2, 300, 300, '1 porción:200', 'pure'],
  ['Puré de calabaza', 70, 1.2, 10, 3, 250, 280, '1 porción:200', 'pure'],
  ['Puré mixto (papa y calabaza)', 90, 1.6, 13, 3.6, 270, 290, '1 porción:200', 'pure'],
  ['Polenta con tuco', 95, 2, 17, 2.2, 300, 150, '1 plato:300', 'polenta'],
  ['Polenta con queso', 130, 4, 17, 5, 320, 80, '1 plato:300', 'polenta'],
  ['Sopa de verduras', 35, 1.2, 6, 0.8, 300, 200, '1 plato:300', 'sopa'],
  ['Sopa crema de calabaza', 60, 1.2, 8, 2.8, 320, 230, '1 plato:300', 'sopa'],
  ['Caldo de pollo casero', 15, 1.5, 0.5, 0.7, 300, 60, '1 taza:250', 'caldo'],
  ['Sopa de fideos', 55, 2.2, 9, 1, 350, 60, '1 plato:300', 'sopa'],
  ['Humita en chala', 150, 3.5, 23, 5.5, 280, 250, 'u200', 'humita'],
  ['Tamal', 190, 6, 22, 8.5, 450, 160, 'u150', 'tamales'],
  ['Arroz con leche', 130, 3.5, 22, 3, 50, 150, 'p150'],
  ['Flan casero', 150, 4.5, 22, 4.5, 70, 150, 'p120', 'flan'],
  ['Flan con dulce de leche', 190, 5, 30, 5.5, 90, 200, 'p150', 'flan'],
  ['Budín de pan', 240, 6, 40, 6, 200, 180, 'p120'],
  ['Ensalada rusa', 120, 2, 9.5, 8.5, 280, 250, '1 porción:150', 'ensalada'],
  ['Ensalada mixta (lechuga, tomate y cebolla)', 22, 1, 4.5, 0.2, 10, 220, '1 plato:150', 'ensalada'],
  ['Ensalada mixta con aceite', 70, 1, 4.5, 5.5, 10, 220, '1 plato:160', 'ensalada'],
  ['Ensalada completa (con huevo, zanahoria y choclo)', 75, 3, 8, 3.5, 150, 260, '1 plato:250', 'ensalada'],
  ['Ensalada César con pollo', 150, 11, 6, 9.5, 400, 230, '1 plato:250', 'ensalada,caesar'],
  ['Ensalada caprese', 165, 9, 3, 13, 300, 200, '1 plato:200', 'ensalada'],
  ['Ensalada de arroz', 150, 4.5, 20, 5.5, 250, 150, '1 plato:250', 'ensalada'],
  ['Ensalada de pollo', 135, 13, 5, 7, 250, 300, '1 plato:250', 'ensalada'],
  ['Ensalada de frutas', 55, 0.7, 13.5, 0.2, 2, 180, '1 compotera:200', 'macedonia'],
  ['Ensalada de atún', 120, 12, 4, 6.5, 330, 250, '1 plato:250', 'ensalada'],
  ['Ensalada de lentejas', 125, 7, 15, 4, 200, 330, '1 plato:250', 'ensalada'],
  ['Ensalada de quinoa', 135, 4.5, 18, 5, 150, 250, '1 plato:250', 'ensalada'],
  ['Wok de verduras con pollo', 110, 9.5, 7, 5, 400, 330, '1 plato:350', 'wok,salteado'],
  ['Wok de verduras', 65, 2.5, 8, 2.8, 350, 300, '1 plato:300', 'wok'],
  ['Pollo al disco', 150, 13, 6, 8, 400, 350, '1 plato:350'],
  ['Cazuela de mariscos', 110, 12, 5, 4.5, 500, 300, '1 plato:350'],
  ['Merluza a la romana', 210, 15, 15, 10, 380, 280, '1 filet:150', 'filet rebozado'],
  ['Merluza al horno con papas', 115, 10, 10, 3.5, 250, 420, '1 plato:350'],
  ['Revuelto de zapallitos', 95, 5.5, 4, 6.5, 250, 300, 'p200'],
  ['Huevos rellenos', 200, 11, 1.5, 16.5, 300, 130, '1 mitad:30|4 mitades:120'],
  ['Picada (fiambres y quesos)', 340, 20, 3, 27.5, 1400, 250, 'p150', 'picada'],
  ['Choclo hervido', 96, 3.4, 21, 1.5, 1, 218, '1 choclo:150', 'mazorca'],
  ['Papas al horno', 130, 2.5, 21, 4, 250, 500, 'p200'],
  ['Papas a la provenzal', 160, 2.5, 22, 7, 300, 480, 'p200'],
  ['Batatas al horno', 120, 2, 22, 2.8, 50, 430, 'p200'],
  ['Arroz primavera', 140, 3.5, 22, 4, 280, 120, '1 plato:250'],
  ['Risotto de hongos', 160, 4, 22, 6, 350, 130, '1 plato:300', 'risotto'],
  ['Pollo al verdeo', 160, 15, 3, 9.5, 380, 260, '1 plato:300'],
  ['Bife a la criolla', 135, 13, 7, 6, 350, 380, '1 plato:350'],
  ['Matambre al verdeo', 220, 20, 3, 14, 380, 300, 'p250'],
  ['Lengua a la vinagreta', 220, 15, 2, 17, 300, 200, 'p150'],
  ['Empanadas de vigilia (atún y huevo)', 235, 11, 25.5, 9.5, 480, 190, 'u110', 'empanada'],
  ['Pastel de choclo', 150, 7, 17, 6, 300, 280, 'p300'],
  ['Arepa rellena de queso', 240, 8, 30, 9.5, 450, 120, 'u150', 'arepa'],
  ['Arepa sola', 210, 4.5, 38, 4.5, 350, 100, 'u100', 'arepa'],
  ['Feijoada', 140, 9.5, 11, 6.5, 500, 380, '1 plato:350'],
  ['Ceviche de pescado', 90, 15, 4, 1.5, 400, 400, 'p200'],
  ['Lomo saltado', 165, 11, 12, 8, 500, 380, '1 plato:350'],
  ['Pabellón criollo', 170, 9, 22, 5, 380, 350, '1 plato:400'],
  ['Gallo pinto', 155, 5.5, 25, 3.5, 300, 300, '1 plato:250'],
  ['Mondongo / buseca', 95, 9, 5, 4, 380, 250, '1 plato:350'],
  ['Pollo a la portuguesa', 140, 13, 4, 8, 380, 330, '1 plato:350'],
]);

// ===========================================================================
// Carnes, pollo y pescado (base cocida) × preparación
// ===========================================================================
const CARNES: [string, Base, number, string[]?][] = [
  ['Bife de chorizo', { kcal: 250, p: 26, c: 0, f: 16, na: 60, k: 330 }, 250, ['bife', 'carne']],
  ['Bife angosto', { kcal: 230, p: 27, c: 0, f: 13.5, na: 60, k: 330 }, 250, ['bife', 'carne']],
  ['Ojo de bife', { kcal: 270, p: 25, c: 0, f: 19, na: 60, k: 320 }, 250, ['bife', 'carne']],
  ['Lomo', { kcal: 200, p: 28, c: 0, f: 9.5, na: 55, k: 350 }, 200, ['carne', 'bife']],
  ['Nalga', { kcal: 180, p: 29, c: 0, f: 7, na: 55, k: 350 }, 180, ['carne', 'bife']],
  ['Cuadril', { kcal: 190, p: 28.5, c: 0, f: 8, na: 55, k: 340 }, 180, ['carne', 'bife']],
  ['Peceto', { kcal: 170, p: 29.5, c: 0, f: 5.5, na: 55, k: 350 }, 180, ['carne']],
  ['Bola de lomo', { kcal: 180, p: 29, c: 0, f: 7, na: 55, k: 340 }, 180, ['carne']],
  ['Colita de cuadril', { kcal: 195, p: 28, c: 0, f: 9, na: 60, k: 340 }, 200, ['carne']],
  ['Tapa de asado', { kcal: 290, p: 24, c: 0, f: 21.5, na: 65, k: 300 }, 250, ['carne', 'asado']],
  ['Falda', { kcal: 300, p: 22, c: 0, f: 23.5, na: 65, k: 280 }, 250, ['carne', 'puchero']],
  ['Osobuco', { kcal: 230, p: 27, c: 0, f: 13.5, na: 70, k: 300 }, 250, ['carne']],
  ['Carne picada común', { kcal: 270, p: 25, c: 0, f: 18.5, na: 75, k: 310 }, 150, ['carne picada']],
  ['Carne picada especial / magra', { kcal: 215, p: 26.5, c: 0, f: 12, na: 70, k: 330 }, 150, ['carne picada']],
  ['Pechuga de pollo', { kcal: 165, p: 31, c: 0, f: 3.6, na: 74, k: 256 }, 150, ['pollo', 'pechuga']],
  ['Muslo de pollo sin piel', { kcal: 174, p: 24.8, c: 0, f: 7.8, na: 90, k: 240 }, 120, ['pollo']],
  ['Suprema de pollo', { kcal: 165, p: 31, c: 0, f: 3.6, na: 74, k: 256 }, 150, ['pollo']],
  ['Pavo (pechuga)', { kcal: 147, p: 30, c: 0, f: 2, na: 70, k: 300 }, 150, ['pavo']],
  ['Bondiola de cerdo', { kcal: 270, p: 24, c: 0, f: 19.5, na: 75, k: 330 }, 200, ['cerdo']],
  ['Lomo de cerdo', { kcal: 175, p: 29, c: 0, f: 6.5, na: 60, k: 400 }, 180, ['cerdo']],
  ['Carré de cerdo', { kcal: 230, p: 27, c: 0, f: 13.5, na: 60, k: 380 }, 200, ['cerdo', 'chuleta']],
  ['Pechito de cerdo', { kcal: 390, p: 22, c: 0, f: 33.5, na: 70, k: 300 }, 250, ['cerdo']],
  ['Cordero', { kcal: 280, p: 25, c: 0, f: 20, na: 70, k: 310 }, 200, ['cordero']],
  ['Merluza (filet)', { kcal: 105, p: 22.8, c: 0, f: 0.9, na: 80, k: 380 }, 150, ['pescado', 'merluza']],
  ['Salmón rosado', { kcal: 206, p: 22, c: 0, f: 12.4, na: 60, k: 380 }, 150, ['pescado', 'salmon']],
  ['Atún fresco', { kcal: 184, p: 30, c: 0, f: 6.3, na: 50, k: 320 }, 150, ['pescado']],
  ['Abadejo', { kcal: 100, p: 22, c: 0, f: 1, na: 80, k: 380 }, 150, ['pescado']],
  ['Pejerrey', { kcal: 110, p: 20, c: 0, f: 3, na: 80, k: 330 }, 150, ['pescado']],
  ['Trucha', { kcal: 168, p: 24, c: 0, f: 7.4, na: 60, k: 450 }, 150, ['pescado']],
  ['Lenguado', { kcal: 86, p: 18, c: 0, f: 1.5, na: 90, k: 300 }, 150, ['pescado']],
  ['Langostinos', { kcal: 99, p: 24, c: 0.2, f: 0.3, na: 110, k: 260 }, 120, ['mariscos', 'camarones']],
  ['Calamar', { kcal: 92, p: 15.6, c: 3.1, f: 1.4, na: 44, k: 246 }, 150, ['mariscos', 'rabas']],
  ['Hígado vacuno', { kcal: 175, p: 27, c: 5, f: 5, na: 80, k: 350 }, 150, ['higado', 'achuras']],
];
const PREP_CARNE: [string, (b: Base) => Base, string][] = [
  ['a la plancha', (b) => b, ''],
  ['a la parrilla', (b) => derive(b, { saltMg: 120 }), ''],
  ['al horno', (b) => derive(b, { oilG: 2 }), ''],
  ['frito', (b) => derive(b, { oilG: 8, saltMg: 100 }), ''],
  ['rebozado frito', (b) => derive(b, { concentrate: 0.8, oilG: 9, breadG: 18 }), ''],
  ['guisado / al disco', (b) => derive(b, { concentrate: 0.7, oilG: 3, saltMg: 200 }), ''],
];
for (const [name, b, portion, aliases] of CARNES) {
  for (const [prep, fn] of PREP_CARNE) {
    const isFish = aliases?.some((a) => /pescado|mariscos/.test(a));
    if (prep === 'a la parrilla' && isFish && name !== 'Salmón rosado') continue;
    const label = `${name} ${agree(name, prep)}`;
    const portions = `p${portion}|1 porción chica:${Math.round(portion * 0.7)}`;
    if (prep === 'a la plancha') {
      push({ name: label, category: 'carnes', unitType: 'g', calories: b.kcal, protein: b.p, carbs: b.c, fat: b.f, sodiumMg: b.na, potassiumMg: b.k, portions: parsePortions(portions, 'g'), ref: 'Tablas', aliases });
    } else pushDerived(label, 'carnes', fn(b), portions, aliases);
  }
}
add('carnes', [
  ['Jamón cocido', 145, 18, 1.5, 7.5, 1100, 290, '1 feta:20|3 fetas:60', 'fiambre,jamon'],
  ['Jamón crudo', 250, 26, 0.5, 16, 2000, 300, '1 feta:15|4 fetas:60', 'fiambre'],
  ['Paleta cocida', 160, 16, 2, 10, 1100, 250, '1 feta:20|3 fetas:60', 'fiambre'],
  ['Salame', 407, 22, 1.5, 34.5, 1700, 300, '1 feta:8|5 fetas:40', 'fiambre'],
  ['Mortadela', 311, 16, 3, 26, 1200, 160, '1 feta:15|3 fetas:45', 'fiambre'],
  ['Salchicha de Viena', 290, 11, 3, 26, 1000, 150, '1 unidad:40|2 unidades:80', 'salchichas,pancho'],
  ['Panceta / bacon', 541, 37, 1.4, 42, 1700, 560, '1 feta:10|3 fetas:30', 'tocino'],
  ['Pechuga de pavo en fetas', 105, 18, 3, 2, 1000, 300, '1 feta:20|3 fetas:60', 'fiambre'],
  ['Lomito ahumado', 130, 20, 1, 5, 1100, 300, '1 feta:15|4 fetas:60', 'fiambre'],
  ['Atún al natural (lata)', 116, 25.5, 0, 0.8, 330, 240, '1 lata escurrida:120|Media lata:60', 'atun'],
  ['Atún en aceite (lata)', 198, 29, 0, 8.2, 350, 210, '1 lata escurrida:120', 'atun'],
  ['Caballa en lata', 156, 23, 0, 6.3, 380, 200, '1 lata escurrida:125', 'caballa'],
  ['Sardinas en aceite', 208, 24.6, 0, 11.5, 307, 397, '1 lata escurrida:85'],
  ['Kanikama', 95, 7.6, 15, 0.5, 840, 90, '1 barrita:17|5 barritas:85', 'surimi'],
  ['Hamburguesa congelada de carne (cocida)', 270, 15, 5, 21, 650, 250, '1 medallón:80|2 medallones:160', 'medallon'],
  ['Hamburguesa congelada de pollo (cocida)', 230, 14, 8, 15.5, 600, 230, '1 medallón:80'],
  ['Medallón de merluza congelado (cocido)', 200, 12, 16, 9.5, 450, 250, '1 medallón:80|2 medallones:160'],
]);

// ===========================================================================
// Huevos
// ===========================================================================
add('huevos', [
  ['Huevo duro', 155, 12.6, 1.1, 10.6, 124, 126, 'u55|3 unidades:165', 'huevo hervido,huevos'],
  ['Huevo frito', 196, 13.6, 0.8, 15, 207, 152, 'u55', 'huevos'],
  ['Huevos revueltos', 167, 11, 1.6, 12.5, 160, 130, '2 huevos:110|3 huevos:165', 'revuelto'],
  ['Huevo poché', 143, 12.5, 0.7, 9.9, 297, 138, 'u55', 'huevos'],
  ['Omelette de 2 huevos', 154, 10.6, 0.6, 11.7, 155, 117, '1 omelette:120'],
  ['Omelette de jamón y queso', 210, 15, 1.5, 15.5, 500, 150, '1 omelette:150'],
  ['Claras de huevo', 52, 10.9, 0.7, 0.2, 166, 163, '1 clara:33|3 claras:99', 'claras'],
  ['Huevo de codorniz', 158, 13, 0.4, 11, 141, 132, '1 unidad:9|5 unidades:45'],
]);

// ===========================================================================
// Verduras × preparación
// ===========================================================================
const VERDURAS: [string, Base, string][] = [
  ['Acelga', { kcal: 19, p: 1.8, c: 3.7, f: 0.2, na: 213, k: 379 }, 'p150'],
  ['Espinaca', { kcal: 23, p: 2.9, c: 3.6, f: 0.4, na: 79, k: 558 }, 'p150'],
  ['Zapallo / calabaza', { kcal: 26, p: 1, c: 6.5, f: 0.1, na: 1, k: 340 }, 'p200'],
  ['Zapallito', { kcal: 17, p: 1.2, c: 3.1, f: 0.3, na: 8, k: 261 }, 'u150'],
  ['Zanahoria', { kcal: 41, p: 0.9, c: 9.6, f: 0.2, na: 69, k: 320 }, 'u80'],
  ['Brócoli', { kcal: 34, p: 2.8, c: 6.6, f: 0.4, na: 33, k: 316 }, 'p150'],
  ['Coliflor', { kcal: 25, p: 1.9, c: 5, f: 0.3, na: 30, k: 299 }, 'p150'],
  ['Berenjena', { kcal: 25, p: 1, c: 5.9, f: 0.2, na: 2, k: 229 }, 'u250'],
  ['Morrón rojo', { kcal: 31, p: 1, c: 6, f: 0.3, na: 4, k: 211 }, 'u150'],
  ['Morrón verde', { kcal: 20, p: 0.9, c: 4.6, f: 0.2, na: 3, k: 175 }, 'u150'],
  ['Cebolla', { kcal: 40, p: 1.1, c: 9.3, f: 0.1, na: 4, k: 146 }, 'u110'],
  ['Puerro', { kcal: 61, p: 1.5, c: 14, f: 0.3, na: 20, k: 180 }, 'u90'],
  ['Chauchas', { kcal: 31, p: 1.8, c: 7, f: 0.2, na: 6, k: 211 }, 'p150', ],
  ['Arvejas frescas', { kcal: 81, p: 5.4, c: 14.5, f: 0.4, na: 5, k: 244 }, 'p100'],
  ['Choclo en granos', { kcal: 86, p: 3.3, c: 19, f: 1.4, na: 15, k: 270 }, 'p100'],
  ['Papa', { kcal: 87, p: 1.9, c: 20.1, f: 0.1, na: 5, k: 379 }, 'u150'],
  ['Batata', { kcal: 86, p: 1.6, c: 20, f: 0.1, na: 55, k: 337 }, 'u200'],
  ['Mandioca', { kcal: 160, p: 1.4, c: 38, f: 0.3, na: 14, k: 271 }, 'p150'],
  ['Remolacha', { kcal: 43, p: 1.6, c: 9.6, f: 0.2, na: 78, k: 325 }, 'u100'],
  ['Champiñones', { kcal: 22, p: 3.1, c: 3.3, f: 0.3, na: 5, k: 318 }, 'p100', ],
  ['Hinojo', { kcal: 31, p: 1.2, c: 7.3, f: 0.2, na: 52, k: 414 }, 'u150'],
  ['Repollo', { kcal: 25, p: 1.3, c: 5.8, f: 0.1, na: 18, k: 170 }, 'p150'],
  ['Repollitos de Bruselas', { kcal: 43, p: 3.4, c: 9, f: 0.3, na: 25, k: 389 }, 'p120'],
  ['Espárragos', { kcal: 20, p: 2.2, c: 3.9, f: 0.1, na: 2, k: 202 }, 'p120'],
  ['Alcaucil', { kcal: 47, p: 3.3, c: 10.5, f: 0.2, na: 94, k: 370 }, 'u120'],
  ['Calabacín / zucchini', { kcal: 17, p: 1.2, c: 3.1, f: 0.3, na: 8, k: 261 }, 'u200'],
  ['Tomate', { kcal: 18, p: 0.9, c: 3.9, f: 0.2, na: 5, k: 237 }, 'u120'],
  ['Apio', { kcal: 16, p: 0.7, c: 3, f: 0.2, na: 80, k: 260 }, 'p100'],
  ['Kale', { kcal: 49, p: 4.3, c: 8.8, f: 0.9, na: 38, k: 491 }, 'p100'],
  ['Nabo', { kcal: 28, p: 0.9, c: 6.4, f: 0.1, na: 67, k: 191 }, 'u120'],
  ['Pepino', { kcal: 15, p: 0.7, c: 3.6, f: 0.1, na: 2, k: 147 }, 'u200'],
  ['Cebolla de verdeo', { kcal: 32, p: 1.8, c: 7.3, f: 0.2, na: 16, k: 276 }, 'p50'],
  ['Ajo', { kcal: 149, p: 6.4, c: 33, f: 0.5, na: 17, k: 401 }, '1 diente:5'],
  ['Palmitos', { kcal: 28, p: 2.5, c: 4.6, f: 0.6, na: 426, k: 177 }, '1 unidad:35|3 unidades:105'],
  ['Calabaza anco', { kcal: 45, p: 1, c: 11.7, f: 0.1, na: 4, k: 352 }, 'p200'],
  ['Rabanitos', { kcal: 16, p: 0.7, c: 3.4, f: 0.1, na: 39, k: 233 }, 'p80'],
];
const PREP_VERDURA: [string, (b: Base) => Base, RegExp?][] = [
  ['cruda', (b) => b, /^(Acelga|Espinaca|Papa|Batata|Mandioca|Alcaucil|Repollitos|Espárragos|Calabaza anco|Zapallo|Choclo|Arvejas|Puerro|Coliflor|Brócoli|Berenjena|Ajo|Palmitos|Nabo)/],
  ['hervida', (b) => b, /^(Tomate|Pepino|Rabanitos|Cebolla de verdeo|Ajo|Palmitos|Apio|Kale)/],
  ['al horno', (b) => derive(b, { concentrate: 1.25, oilG: 4, saltMg: 120 }), /^(Pepino|Rabanitos|Apio|Palmitos|Cebolla de verdeo|Acelga|Espinaca|Kale)/],
  ['salteada', (b) => derive(b, { concentrate: 1.1, oilG: 5, saltMg: 120 }), /^(Pepino|Rabanitos|Palmitos|Papa|Batata|Mandioca|Remolacha)/],
  ['frita', (b) => derive(b, { concentrate: 1.3, oilG: 13, saltMg: 150 }), /^(Pepino|Rabanitos|Palmitos|Apio|Acelga|Espinaca|Tomate|Kale|Repollo|Ajo|Cebolla de verdeo|Champiñones|Remolacha|Coliflor|Hinojo|Nabo|Repollitos|Espárragos|Alcaucil|Chauchas|Arvejas|Choclo|Morrón)/],
  ['al vapor', (b) => b, /^(Tomate|Pepino|Rabanitos|Cebolla|Ajo|Palmitos|Apio|Puerro|Morrón|Champiñones|Hinojo|Kale|Repollo)/],
];
for (const [name, b, portions] of VERDURAS) {
  for (const [prep, fn, skip] of PREP_VERDURA) {
    if (skip && skip.test(name)) continue;
    const label = `${name} ${agree(name, prep)}`;
    if (prep === 'cruda' || prep === 'hervida' || prep === 'al vapor') {
      push({ name: label, category: 'verduras', unitType: 'g', calories: b.kcal, protein: b.p, carbs: b.c, fat: b.f, sodiumMg: b.na, potassiumMg: Math.round(prep === 'cruda' ? b.k : b.k * 0.75), portions: parsePortions(portions, 'g'), ref: 'Tablas', aliases: ['verdura', 'verduras'] });
    } else pushDerived(label, 'verduras', fn(b), portions, ['verdura', 'verduras']);
  }
}
add('verduras', [
  ['Lechuga', 15, 1.4, 2.9, 0.2, 28, 194, '1 plato:80|1 hoja grande:15', 'ensalada'],
  // "Verdura" a secas (relleno de un triple, de una tarta, una guarnición): mezcla hervida típica, nunca papas fritas.
  ['Verduras mixtas hervidas', 40, 1.5, 7.5, 0.3, 30, 230, 'p150', 'verdura,verduras,verdura hervida,verduras hervidas,verduras cocidas'],
  ['Rúcula', 25, 2.6, 3.7, 0.7, 27, 369, '1 plato:50', 'rucula'],
  ['Radicheta', 23, 1.7, 4.7, 0.3, 45, 297, '1 plato:60'],
  ['Berro', 11, 2.3, 1.3, 0.1, 41, 330, '1 plato:50'],
  ['Escarola', 17, 1.3, 3.4, 0.2, 22, 314, '1 plato:60'],
  ['Brotes de soja', 30, 3, 5.9, 0.2, 6, 149, 'p50'],
  ['Aceitunas verdes', 145, 1, 3.8, 15.3, 1556, 42, '1 unidad:4|10 unidades:40', 'aceitunas'],
  ['Aceitunas negras', 115, 0.8, 6.3, 10.7, 735, 8, '1 unidad:4|10 unidades:40', 'aceitunas'],
  ['Pickles / pepinillos', 11, 0.3, 2.3, 0.2, 875, 23, 'p30'],
  ['Choclo en lata', 67, 2, 14, 0.8, 200, 150, '1 lata escurrida:200|2 cucharadas:30'],
  ['Arvejas en lata', 69, 4.4, 12, 0.4, 250, 170, '1 lata escurrida:200|2 cucharadas:30'],
  ['Tomate perita en lata', 21, 1, 4, 0.2, 180, 190, 'p100'],
  ['Puré de tomate', 38, 1.7, 8, 0.2, 280, 440, 'c15|Media taza:100'],
  ['Hongos portobello', 22, 2.1, 3.9, 0.4, 9, 364, 'u80'],
]);

// ===========================================================================
// Frutas
// ===========================================================================
add('frutas', [
  ['Banana', 89, 1.1, 22.8, 0.3, 1, 358, '1 banana mediana:120|1 banana chica:90|1 banana grande:150', 'platano'],
  ['Manzana roja', 52, 0.3, 13.8, 0.2, 1, 107, '1 unidad mediana:180|1 unidad chica:130', 'manzana'],
  ['Manzana verde', 52, 0.4, 13.6, 0.2, 1, 107, '1 unidad mediana:180', 'manzana'],
  ['Naranja', 47, 0.9, 11.8, 0.1, 0, 181, '1 unidad mediana:180', 'citricos'],
  ['Mandarina', 53, 0.8, 13.3, 0.3, 2, 166, '1 unidad mediana:90|2 unidades:180', 'citricos'],
  ['Pera', 57, 0.4, 15.2, 0.1, 1, 116, '1 unidad mediana:180'],
  ['Durazno', 39, 0.9, 9.5, 0.3, 0, 190, '1 unidad mediana:150', 'melocoton'],
  ['Durazno en almíbar', 74, 0.5, 19.9, 0.1, 6, 92, '1 mitad:50|2 mitades:100'],
  ['Frutillas', 32, 0.7, 7.7, 0.3, 1, 153, '1 taza:150|10 unidades:120', 'fresas'],
  ['Kiwi', 61, 1.1, 14.7, 0.5, 3, 312, 'u75'],
  ['Uvas', 69, 0.7, 18.1, 0.2, 2, 191, '1 racimo chico:100|1 taza:150'],
  ['Ananá', 50, 0.5, 13.1, 0.1, 1, 109, '1 rodaja:80|2 rodajas:160', 'pina'],
  ['Ananá en almíbar', 78, 0.4, 20, 0.1, 1, 105, '1 rodaja:40|3 rodajas:120'],
  ['Melón', 34, 0.8, 8.2, 0.2, 16, 267, '1 tajada:150'],
  ['Sandía', 30, 0.6, 7.6, 0.2, 1, 112, '1 tajada:250'],
  ['Mango', 60, 0.8, 15, 0.4, 1, 168, 'u200'],
  ['Palta', 160, 2, 8.5, 14.7, 7, 485, '1 palta mediana:150|Media palta:75|1 cucharada:15', 'aguacate'],
  ['Ciruela', 46, 0.7, 11.4, 0.3, 0, 157, '1 unidad:65|3 unidades:195'],
  ['Damasco', 48, 1.4, 11.1, 0.4, 1, 259, '1 unidad:35|3 unidades:105', 'albaricoque'],
  ['Cerezas', 63, 1.1, 16, 0.2, 0, 222, '1 taza:140|10 unidades:80'],
  ['Arándanos', 57, 0.7, 14.5, 0.3, 1, 77, '1 taza:150|1 puñado:50'],
  ['Frambuesas', 52, 1.2, 11.9, 0.7, 1, 151, '1 taza:125'],
  ['Moras', 43, 1.4, 9.6, 0.5, 1, 162, '1 taza:145'],
  ['Pomelo', 42, 0.8, 10.7, 0.1, 0, 135, 'Media unidad:150', 'toronja'],
  ['Limón', 29, 1.1, 9.3, 0.3, 2, 138, 'u60'],
  ['Higo', 74, 0.8, 19.2, 0.3, 1, 232, 'u50'],
  ['Granada', 83, 1.7, 18.7, 1.2, 3, 236, 'Media unidad:120'],
  ['Maracuyá', 97, 2.2, 23.4, 0.7, 28, 348, 'u40'],
  ['Papaya / mamón', 43, 0.5, 10.8, 0.3, 8, 182, 'p150'],
  ['Membrillo fresco', 57, 0.4, 15.3, 0.1, 4, 197, 'u150'],
  ['Pelón / nectarina', 44, 1.1, 10.6, 0.3, 0, 201, 'u150'],
  ['Kinotos', 71, 1.9, 15.9, 0.9, 10, 186, '1 unidad:20|5 unidades:100'],
  ['Coco rallado', 660, 6.9, 23.7, 64.5, 37, 543, 'c10'],
  ['Pasas de uva', 299, 3.1, 79, 0.5, 11, 749, 'c15|1 puñado:30', 'pasas'],
  ['Ciruelas pasas', 240, 2.2, 63.9, 0.4, 2, 732, '1 unidad:9|5 unidades:45', 'ciruela seca'],
  ['Dátiles', 282, 2.5, 75, 0.4, 2, 656, '1 unidad:8|5 unidades:40'],
  ['Orejones de damasco', 241, 3.4, 62.6, 0.5, 10, 1162, '1 unidad:7|5 unidades:35'],
  ['Banana deshidratada', 346, 3.9, 88.3, 1.8, 3, 1491, 'pt30'],
  ['Compota de manzana', 68, 0.2, 17.5, 0.1, 2, 75, 'p120'],
]);

// ===========================================================================
// Lácteos y quesos
// ===========================================================================
add('lacteos', [
  ['Leche entera', 61, 3.2, 4.8, 3.3, 43, 132, 'v250|t200|Medio litro:500', 'leche'],
  ['Leche parcialmente descremada', 47, 3.3, 4.9, 1.5, 44, 150, 'v250|t200', 'leche'],
  ['Leche descremada', 34, 3.3, 4.8, 0.1, 42, 156, 'v250|t200|Medio litro:500', 'leche'],
  ['Leche descremada sin lactosa', 35, 3.3, 5, 0.1, 44, 150, 'v250|t200', 'leche'],
  ['Leche chocolatada', 83, 3.2, 12, 2.5, 60, 170, 'v250|1 cajita:200', 'chocolatada'],
  ['Leche de almendras sin azúcar', 15, 0.6, 0.3, 1.2, 72, 70, 'v250', 'leche vegetal'],
  ['Leche de soja', 43, 3.3, 3, 1.8, 45, 120, 'v250', 'leche vegetal'],
  ['Leche de avena', 46, 1, 6.6, 1.5, 40, 90, 'v250', 'leche vegetal'],
  ['Leche de coco (bebida)', 31, 0.2, 2.9, 2.1, 19, 19, 'v250', 'leche vegetal'],
  ['Leche en polvo entera', 496, 26.3, 38.4, 26.7, 371, 1330, 'c10'],
  ['Leche en polvo descremada', 362, 36.2, 52, 0.8, 535, 1794, 'c10'],
  ['Yogur entero natural', 61, 3.5, 4.7, 3.3, 46, 155, '1 pote:190|1 taza:200', 'yogurt'],
  ['Yogur descremado natural', 41, 4.2, 5.8, 0.1, 50, 180, '1 pote:190', 'yogurt'],
  ['Yogur descremado de frutilla', 46, 4, 7, 0.1, 50, 170, '1 pote:190', 'yogurt'],
  ['Yogur entero de vainilla', 92, 3, 14.5, 2.5, 55, 140, '1 pote:190', 'yogurt'],
  ['Yogur bebible entero', 85, 3, 13, 2.3, 50, 140, 'v200|1 botella:1000', 'yogurt'],
  ['Yogur bebible descremado', 46, 3.4, 7, 0.4, 50, 150, 'v200|1 botella:1000', 'yogurt'],
  ['Yogur griego natural', 97, 9, 3.9, 5, 35, 141, '1 pote:160', 'yogurt'],
  ['Yogur griego descremado', 59, 10.2, 3.6, 0.4, 36, 141, '1 pote:160', 'yogurt'],
  ['Yogur con cereales', 105, 3.5, 17, 2.6, 60, 160, '1 pote:160', 'yogurt'],
  ['Yogur proteico', 70, 10, 5, 1, 50, 170, '1 pote:160', 'yogurt'],
  ['Postre de leche de chocolate', 120, 3, 20, 3, 80, 170, '1 pote:120', 'postrecito'],
  ['Postre de leche de vainilla', 110, 3, 19, 2.5, 80, 140, '1 pote:120', 'postrecito'],
  ['Queso cremoso', 300, 21, 1.5, 23.5, 600, 90, '1 porción:30|1 cubo:20', 'queso'],
  ['Queso de máquina / tybo', 330, 25, 1.5, 25, 650, 90, '1 feta:20|3 fetas:60', 'queso en fetas'],
  ['Queso muzzarella', 280, 22, 2.2, 20, 620, 76, '1 porción:30|1 taza rallada:110', 'muzza'],
  ['Queso port salut', 330, 22, 0.6, 26.5, 540, 136, '1 porción:30', 'queso'],
  ['Queso reggianito', 392, 33, 3.2, 27, 1200, 90, '1 cucharada rallada:6|1 porción:30', 'queso rallado'],
  ['Queso rallado', 420, 38, 3.4, 28, 1529, 125, 'c6|2 cucharadas:12', 'queso'],
  ['Queso sardo', 380, 30, 2, 28, 1100, 90, 'p30'],
  ['Queso provolone', 351, 25.6, 2.1, 26.6, 870, 138, 'p30'],
  ['Queso roquefort / azul', 353, 21.4, 2.3, 28.7, 1146, 256, 'p30', 'queso azul'],
  ['Queso cheddar', 403, 24.9, 1.3, 33.1, 621, 98, '1 feta:20|1 porción:30'],
  ['Queso de rallar light', 300, 35, 3, 16.5, 1200, 100, 'c6'],
  ['Queso untable entero', 250, 6, 4, 23, 400, 130, 'c15|2 cucharadas:30', 'queso crema,casancrem'],
  ['Queso untable descremado', 120, 11, 5, 6, 450, 150, 'c15|2 cucharadas:30', 'queso blanco,light'],
  ['Queso blanco descremado', 75, 12, 4, 1, 400, 150, 'c15|2 cucharadas:30', 'queso blanco'],
  ['Ricota entera', 174, 11.3, 3, 13, 84, 105, 'c30|Media taza:120', 'ricota'],
  ['Ricota descremada', 138, 11.4, 5.1, 7.9, 99, 125, 'c30|Media taza:120', 'ricota'],
  ['Queso fresco / cuartirolo', 260, 18, 2, 20, 500, 100, 'p40'],
  ['Queso de cabra', 364, 21.6, 0.1, 29.8, 515, 26, 'p30'],
  ['Queso feta', 264, 14.2, 4.1, 21.3, 1116, 62, 'p30'],
  ['Queso parmesano', 431, 38.5, 4.1, 28.6, 1529, 125, 'c6|1 porción:30'],
  ['Manteca', 717, 0.9, 0.1, 81.1, 11, 24, 'c10|1 cucharadita:5|1 rulo:5', 'mantequilla'],
  ['Crema de leche', 345, 2.1, 2.8, 37, 38, 75, 'c15|Media taza:100', 'nata'],
  ['Crema chantilly', 257, 3.2, 12.5, 22.2, 130, 147, 'c15', 'chantilly'],
  ['Dulce de leche', 315, 6.8, 55.4, 7.4, 140, 330, 'c20|1 cucharadita:7', 'dulce de leche'],
  ['Dulce de leche light', 220, 7, 40, 3.5, 140, 330, 'c20'],
]);

// ===========================================================================
// Cereales, granos y desayunos
// ===========================================================================
add('cereales', [
  ['Arroz blanco cocido', 130, 2.7, 28.2, 0.3, 1, 35, '1 plato:180|1 taza:160|1 cucharada colmada:35', 'arroz'],
  ['Arroz integral cocido', 123, 2.7, 25.6, 1, 4, 86, '1 plato:180|1 taza:160', 'arroz'],
  ['Arroz yamaní cocido', 125, 2.8, 26, 1, 3, 90, '1 plato:180', 'arroz'],
  ['Arroz con manteca', 165, 2.7, 28, 4.5, 50, 35, '1 plato:180', 'arroz'],
  ['Quinoa cocida', 120, 4.4, 21.3, 1.9, 7, 172, '1 taza:185|Media taza:90'],
  ['Polenta cocida', 70, 1.6, 15, 0.4, 3, 30, '1 plato:250'],
  ['Cuscús cocido', 112, 3.8, 23.2, 0.2, 5, 58, '1 taza:160'],
  ['Trigo burgol cocido', 83, 3.1, 18.6, 0.2, 5, 68, '1 taza:180'],
  ['Avena arrollada', 389, 16.9, 66.3, 6.9, 2, 429, '1/2 taza:40|1 cucharada:10|1 taza:80', 'avena'],
  ['Avena instantánea', 375, 13, 68, 6.5, 5, 360, '1/2 taza:40|1 cucharada:10', 'avena'],
  ['Porridge de avena con leche', 95, 4, 14, 2.5, 50, 190, '1 bowl:250', 'avena con leche'],
  ['Granola', 471, 10, 64, 20, 26, 400, '1/2 taza:50|1 cucharada:10'],
  ['Granola sin azúcar', 430, 12, 55, 18.5, 20, 400, '1/2 taza:50'],
  ['Copos de maíz', 357, 7.5, 84, 0.4, 729, 168, '1 taza:30|1 bowl:40', 'cereales,corn flakes'],
  ['Copos de maíz azucarados', 375, 4.5, 89, 0.5, 450, 80, '1 taza:30', 'cereales,zucaritas'],
  ['Cereales de chocolate', 389, 6.5, 83, 3.5, 450, 300, '1 taza:30', 'cereales'],
  ['Cereales con fibra (salvado)', 260, 14, 75, 5, 300, 1000, '1/2 taza:30', 'all bran,cereales'],
  ['Muesli', 340, 10, 66, 5, 200, 400, '1/2 taza:50'],
  ['Barrita de cereal', 400, 5, 70, 11, 200, 200, '1 barrita:23', 'barritas'],
  ['Barrita de cereal light', 370, 6, 68, 8, 200, 200, '1 barrita:21', 'barritas'],
  ['Salvado de avena', 246, 17.3, 66.2, 7, 4, 566, 'c10|3 cucharadas:30'],
  ['Germen de trigo', 360, 23, 52, 9.7, 12, 892, 'c10'],
  ['Semillas de chía', 486, 16.5, 42, 30.7, 16, 407, 'c10|1 cucharadita:5', 'chia'],
  ['Semillas de lino', 534, 18.3, 28.9, 42.2, 30, 813, 'c10', 'lino'],
  ['Semillas de girasol', 584, 20.8, 20, 51.5, 9, 645, 'c10|1 puñado:30'],
  ['Semillas de zapallo', 559, 30.2, 10.7, 49, 7, 809, 'c10|1 puñado:30'],
  ['Semillas de sésamo', 573, 17.7, 23.4, 49.7, 11, 468, 'c10'],
  ['Harina de trigo 000', 364, 10.3, 76.3, 1, 2, 107, 'c10|1 taza:120', 'harina'],
  ['Harina integral', 340, 13.2, 72, 2.5, 2, 363, 'c10|1 taza:120', 'harina'],
  ['Harina de maíz (polenta cruda)', 370, 8.1, 79, 1.8, 7, 287, '1/2 taza:80'],
  ['Fécula de maíz', 381, 0.3, 91.3, 0.1, 9, 3, 'c10', 'maicena'],
  ['Tapas de empanada', 300, 7, 52, 7, 500, 100, '1 tapa:33|12 tapas:400', 'masa'],
  ['Tapa de tarta', 330, 7, 49, 12, 600, 100, '1 tapa:200|Media tapa:100', 'masa'],
  ['Tortilla de trigo (rapiditas)', 300, 8.5, 50, 7, 650, 130, '1 unidad:40|2 unidades:80', 'rapiditas,tortillas'],
  ['Tortilla de maíz', 218, 5.7, 44.6, 2.9, 45, 186, '1 unidad:26|3 unidades:78', 'tortillas'],
  ['Maíz pisado (cocido)', 120, 2.5, 24, 1.2, 5, 80, '1 plato:200'],
]);

// ===========================================================================
// Legumbres y frutos secos
// ===========================================================================
add('legumbres', [
  ['Lentejas cocidas', 116, 9, 20.1, 0.4, 2, 369, '1 plato:200|1 taza:200|Media taza:100', 'lentejas'],
  ['Garbanzos cocidos', 164, 8.9, 27.4, 2.6, 7, 291, '1 taza:160|Media taza:80', 'garbanzos'],
  ['Porotos negros cocidos', 132, 8.9, 23.7, 0.5, 1, 355, '1 taza:170', 'porotos,frijoles'],
  ['Porotos colorados cocidos', 127, 8.7, 22.8, 0.5, 2, 405, '1 taza:170', 'porotos'],
  ['Porotos alubia cocidos', 139, 9.7, 25, 0.4, 6, 463, '1 taza:170', 'porotos'],
  ['Porotos de soja cocidos', 172, 18.2, 8.4, 9, 1, 515, '1 taza:170', 'soja'],
  ['Arvejas secas cocidas', 118, 8.3, 21.1, 0.4, 2, 362, '1 taza:190'],
  ['Hummus', 166, 7.9, 14.3, 9.6, 379, 228, 'c15|3 cucharadas:45', 'humus'],
  ['Tofu', 76, 8.1, 1.9, 4.8, 7, 121, 'p100'],
  ['Tempeh', 192, 20.3, 7.6, 10.8, 9, 412, 'p100'],
  ['Seitán', 370, 75, 14, 1.9, 29, 100, 'p100'],
  ['Medallón de lentejas', 200, 9, 25, 7, 380, 350, 'u80', 'hamburguesa de lentejas'],
  ['Medallón de garbanzos', 220, 8, 26, 9.5, 400, 300, 'u80', 'falafel'],
  ['Falafel', 333, 13.3, 31.8, 17.8, 294, 585, '1 unidad:17|5 unidades:85'],
  ['Lentejas en lata', 90, 7, 15, 0.3, 250, 280, '1 lata escurrida:240'],
  ['Garbanzos en lata', 139, 7, 22.5, 2.5, 250, 180, '1 lata escurrida:240'],
]);
add('frutos_secos', [
  ['Almendras', 579, 21.2, 21.6, 49.9, 1, 733, '1 puñado:30|10 unidades:12', 'frutos secos'],
  ['Nueces', 654, 15.2, 13.7, 65.2, 2, 441, '1 puñado:30|1 mitad:2.5', 'frutos secos'],
  ['Maní tostado sin sal', 585, 23.7, 21.5, 49.7, 6, 658, '1 puñado:30', 'mani,cacahuate'],
  ['Maní tostado salado', 599, 24.4, 21.3, 50.4, 410, 658, '1 puñado:30', 'mani'],
  ['Castañas de cajú', 553, 18.2, 30.2, 43.9, 12, 660, '1 puñado:30', 'caju,frutos secos'],
  ['Avellanas', 628, 15, 16.7, 60.8, 0, 680, '1 puñado:30', 'frutos secos'],
  ['Pistachos', 560, 20.2, 27.2, 45.3, 1, 1025, '1 puñado:30', 'frutos secos'],
  ['Mix de frutos secos', 594, 17.3, 25.4, 51.5, 120, 600, '1 puñado:30', 'frutos secos,mix'],
  ['Mix de frutos secos con pasas', 480, 14, 45, 30, 80, 650, '1 puñado:30', 'frutos secos,trail mix'],
  ['Pasta de maní', 588, 25.1, 20, 50.4, 17, 649, 'c15|1 cucharadita:5', 'mantequilla de mani'],
  ['Pasta de almendras', 614, 21, 18.8, 55.5, 7, 748, 'c15'],
  ['Garrapiñada', 520, 15, 45, 31, 5, 400, '1 paquete:60|1 puñado:30'],
  ['Castañas (cocidas)', 131, 2, 27.8, 1.4, 27, 715, 'p50'],
]);

// ===========================================================================
// Aceites, aderezos, untables y dulces
// ===========================================================================
add('grasas', [
  ['Aceite de oliva', 884, 0, 0, 100, 2, 1, 'c13|1 cucharadita:4.5|1 chorrito:5', 'aceite'],
  ['Aceite de girasol', 884, 0, 0, 100, 0, 0, 'c13|1 cucharadita:4.5', 'aceite'],
  ['Aceite de coco', 892, 0, 0, 99, 0, 0, 'c13'],
  ['Mayonesa', 680, 1, 0.6, 75, 635, 20, 'c15|1 cucharadita:5|1 sobrecito:8', 'mayo'],
  ['Mayonesa light', 300, 0.9, 6, 30, 800, 20, 'c15', 'mayo'],
  ['Ketchup', 101, 1, 27.4, 0.1, 907, 315, 'c15|1 sobrecito:9'],
  ['Mostaza', 66, 4.4, 5.8, 3.3, 1135, 138, 'c15|1 sobrecito:8'],
  ['Salsa golf', 450, 1, 10, 45, 800, 100, 'c15'],
  ['Salsa barbacoa', 172, 0.8, 40.8, 0.6, 1027, 232, 'c15'],
  ['Salsa de soja', 53, 8.1, 4.9, 0.6, 5493, 435, 'c15|1 cucharadita:5', 'soja'],
  ['Chimichurri', 380, 1, 4, 40, 700, 200, 'c15'],
  ['Salsa criolla', 60, 1, 6, 3.5, 300, 200, 'c30'],
  ['Salsa de tomate (tuco)', 50, 1.5, 7, 1.8, 400, 330, '1/2 taza:120|1 cucharón:80', 'tuco'],
  ['Salsa bolognesa', 110, 6.5, 6, 6.8, 400, 330, '1/2 taza:120|1 cucharón:80'],
  ['Salsa blanca', 120, 3.5, 8, 8.5, 300, 150, '1/2 taza:120'],
  ['Pesto', 450, 5, 6, 45, 700, 200, 'c15'],
  ['Guacamole', 157, 2, 8.5, 14.7, 300, 480, 'c30'],
  ['Aderezo César', 420, 2, 3, 44, 1000, 50, 'c15'],
  ['Vinagre', 18, 0, 0.04, 0, 2, 2, 'c15'],
  ['Sal fina', 0, 0, 0, 0, 38758, 8, '1 pizca:0.5|1 cucharadita:6', 'sal'],
  ['Caldo en cubo (preparado)', 7, 0.5, 0.5, 0.3, 300, 10, '1 taza:250', 'caldo'],
  ['Queso crema para untar', 342, 6, 4, 34, 321, 138, 'c15'],
]);
add('dulces', [
  ['Mermelada', 250, 0.4, 62, 0.1, 30, 80, 'c20|1 cucharadita:7', 'dulce'],
  ['Mermelada light', 120, 0.3, 30, 0.1, 30, 80, 'c20'],
  ['Dulce de membrillo', 270, 0.3, 67, 0.1, 10, 100, '1 porción:40', 'membrillo'],
  ['Dulce de batata', 260, 0.6, 64, 0.2, 15, 150, '1 porción:40', 'batata'],
  ['Miel', 304, 0.3, 82.4, 0, 4, 52, 'c20|1 cucharadita:7', 'miel'],
  ['Azúcar', 387, 0, 100, 0, 1, 2, '1 cucharadita:5|1 sobrecito:6|1 cucharada:12', 'azucar'],
  ['Azúcar mascabo', 380, 0.1, 98, 0, 28, 133, '1 cucharadita:5'],
  ['Edulcorante (sobrecito)', 0, 0, 0, 0, 0, 0, '1 sobrecito:1|1 gota:0.05'],
  ['Crema de avellanas y cacao', 539, 6.3, 57.5, 30.9, 41, 407, 'c15|1 cucharadita:7', 'nutella'],
  ['Chocolate con leche', 535, 7.7, 59.4, 29.7, 79, 372, '1 barrita:25|1 tableta:100|2 cuadraditos:10', 'chocolate'],
  ['Chocolate amargo 70%', 598, 7.8, 45.9, 42.6, 20, 715, '2 cuadraditos:10|1 tableta:100', 'chocolate'],
  ['Chocolate blanco', 539, 5.9, 59.2, 32.1, 90, 286, '2 cuadraditos:10'],
  ['Bombón relleno', 470, 5, 60, 24, 50, 300, '1 unidad:12|3 unidades:36'],
  ['Caramelos', 394, 0, 98, 0.2, 38, 5, '1 unidad:5|5 unidades:25'],
  ['Chupetín', 394, 0, 98, 0.2, 38, 5, '1 unidad:12'],
  ['Gomitas', 343, 6.9, 77, 0, 30, 5, '1 paquete chico:30|10 unidades:25'],
  ['Turrón de maní', 440, 10, 60, 18, 50, 300, '1 unidad:25'],
  ['Barrita de chocolate con maní', 488, 9, 60, 24, 220, 350, '1 barrita:50', 'golosina'],
  ['Oblea rellena', 520, 5.5, 64, 27, 120, 160, '1 unidad:25'],
  ['Mantecol', 545, 13, 45, 35, 50, 420, '1 porción:25'],
  ['Merengue', 390, 5.4, 92, 0, 120, 160, '1 unidad:10'],
  ['Gelatina preparada', 62, 1.2, 14.2, 0, 75, 1, '1 pote:120|1 taza:200'],
  ['Gelatina light preparada', 8, 1.2, 0.6, 0, 50, 1, '1 pote:120|1 taza:200'],
  ['Mousse de chocolate', 225, 4, 22, 13.5, 40, 200, '1 pote:100'],
  ['Natilla / postre de vainilla casero', 120, 3.5, 19, 3.5, 60, 150, 'p120'],
  ['Ensalada de frutas con crema', 115, 1, 15, 6, 10, 170, 'p200'],
  ['Panqueque con dulce de leche', 285, 6.5, 41, 10.5, 200, 230, 'u90'],
  ['Copos de azúcar / algodón', 390, 0, 99, 0, 0, 0, '1 unidad:30'],
]);

// ===========================================================================
// Snacks salados
// ===========================================================================
add('snacks', [
  ['Papas fritas de paquete', 536, 6.6, 53, 34, 525, 1275, '1 paquete chico:45|1 puñado:30', 'papitas,chips'],
  ['Palitos salados', 380, 9, 78, 3, 1200, 150, '1 puñado:30', 'pretzels'],
  ['Chizitos', 560, 6, 55, 35, 900, 150, '1 paquete chico:40', 'cheetos'],
  ['Nachos', 489, 7.8, 63, 22.8, 410, 210, '1 puñado:30|1 porción:60', 'tortilla chips'],
  ['Nachos con queso', 306, 8, 32, 16.8, 816, 172, 'p150'],
  ['Pochoclo salado', 500, 9, 58, 28, 880, 225, '1 balde chico:50|1 taza:10', 'pochoclos,popcorn'],
  ['Pochoclo dulce', 400, 4, 80, 8, 280, 120, '1 balde chico:50', 'pochoclos'],
  ['Pochoclo sin aceite', 387, 13, 78, 4.5, 8, 329, '1 taza:8|1 bowl:30', 'pochoclos'],
  ['Galletas de arroz inflado', 387, 8, 81, 3, 30, 290, '1 unidad:9|3 unidades:27'],
  ['Maníes japoneses', 510, 16, 45, 30, 650, 400, '1 puñado:30'],
  ['Mix salado (palitos, maní, chizitos)', 500, 10, 55, 27, 800, 300, '1 puñado:30'],
  ['Aceitunas rellenas', 140, 1, 4, 14, 1400, 50, '10 unidades:40'],
  ['Tostaditas de pan (snack)', 410, 11, 70, 9, 700, 140, '1 paquete chico:40'],
]);

// ===========================================================================
// Helados
// ===========================================================================
const HELADOS: [string, number, number, number, number][] = [
  ['dulce de leche', 230, 4, 30, 10.5],
  ['dulce de leche granizado', 245, 4, 30, 12],
  ['super dulce de leche', 250, 4.2, 33, 11],
  ['chocolate', 216, 3.8, 28, 11],
  ['chocolate amargo', 225, 3.8, 27, 12],
  ['chocolate con almendras', 240, 4.5, 26, 13.5],
  ['frutilla a la crema', 190, 3, 26, 8.5],
  ['crema americana', 207, 3.5, 23.6, 11],
  ['vainilla', 207, 3.5, 23.6, 11],
  ['sambayón', 220, 4, 25, 11.5],
  ['tramontana', 240, 4, 29, 12],
  ['menta granizada', 230, 3.5, 27, 12],
  ['banana split', 210, 3.5, 27, 10],
  ['mascarpone', 235, 4, 24, 13.5],
  ['pistacho', 230, 4.5, 24, 13],
  ['cookies', 235, 3.8, 29, 11.5],
  ['tiramisú', 225, 3.8, 27, 11.5],
  ['crema rusa', 225, 3.8, 27, 11.5],
  ['kinotos al whisky', 210, 3, 28, 9.5],
  ['limón al agua', 130, 0.3, 33, 0],
  ['frutilla al agua', 130, 0.4, 32.5, 0.1],
  ['frutos rojos al agua', 125, 0.5, 31, 0.1],
  ['durazno al agua', 128, 0.4, 32, 0],
  ['ananá al agua', 128, 0.3, 32, 0],
  ['mousse de limón', 200, 3, 26, 9.5],
];
for (const [flavor, kcal, p, c, f] of HELADOS) {
  push({
    name: `Helado de ${flavor}`,
    category: 'helados',
    unitType: 'g',
    calories: kcal,
    protein: p,
    carbs: c,
    fat: f,
    sodiumMg: f > 1 ? 80 : 10,
    potassiumMg: f > 1 ? 200 : 60,
    portions: parsePortions('bo80|1 cucurucho (2 bochas):170|1/4 kg:250', 'g'),
    ref: 'Estimado',
    aliases: ['helado', 'helados'],
  });
}
add('helados', [
  ['Palito helado de agua', 80, 0, 20, 0, 5, 10, '1 unidad:60', 'helado'],
  ['Palito helado de crema bañado', 300, 3.5, 30, 18.5, 60, 180, '1 unidad:70', 'helado'],
  ['Bombón helado', 310, 3.5, 30, 19.5, 60, 180, '1 unidad:70', 'helado'],
  ['Cucurucho de helado (solo cono)', 417, 8, 84, 6.9, 140, 120, '1 unidad:12', 'helado'],
  ['Frozen yogur', 159, 4, 24, 5.6, 87, 200, '1 vaso:150', 'helado'],
]);

// ===========================================================================
// Bebidas (por 100 ml)
// ===========================================================================
add(
  'bebidas',
  [
    ['Agua', 0, 0, 0, 0, 2, 0, 'v250|1 botella:500|1 botella grande:1500', 'agua'],
    ['Agua con gas / soda', 0, 0, 0, 0, 10, 1, 'v250|1 sifón:1000', 'soda'],
    ['Agua saborizada', 20, 0, 5, 0, 15, 5, 'v250|1 botella:500', 'saborizada'],
    ['Agua saborizada sin azúcar', 1, 0, 0.2, 0, 15, 5, 'v250|1 botella:500'],
    ['Gaseosa cola', 42, 0, 10.6, 0, 4, 2, 'v250|l354|1 botella chica:500|1 botella grande:2250', 'gaseosa,coca,coca cola,cocacola,manaos,manaos cola'],
    ['Gaseosa cola zero / light', 0.3, 0, 0, 0, 10, 5, 'v250|l354|1 botella chica:500', 'gaseosa,coca zero,coca cola zero,coca light'],
    ['Gaseosa lima-limón', 40, 0, 10, 0, 10, 1, 'v250|l354|1 botella chica:500', 'gaseosa,sprite'],
    ['Gaseosa lima-limón zero', 0.5, 0, 0, 0, 12, 3, 'v250|l354', 'gaseosa'],
    ['Gaseosa de naranja', 46, 0, 11.5, 0, 10, 2, 'v250|l354', 'gaseosa,fanta'],
    ['Gaseosa de pomelo', 38, 0, 9.5, 0, 10, 2, 'v250|l354', 'gaseosa,paso de los toros'],
    ['Gaseosa de pomelo light', 2, 0, 0.4, 0, 12, 2, 'v250|l354', 'gaseosa'],
    ['Agua tónica', 34, 0, 8.8, 0, 12, 0, 'v250|l354', 'tonica'],
    ['Jugo de naranja exprimido', 45, 0.7, 10.4, 0.2, 1, 200, 'v250|t200', 'jugo,exprimido'],
    ['Jugo de naranja envasado', 45, 0.6, 10.5, 0.1, 5, 180, 'v250|1 cajita:200', 'jugo'],
    ['Jugo de manzana envasado', 46, 0.1, 11.3, 0.1, 4, 101, 'v250|1 cajita:200', 'jugo'],
    ['Jugo de durazno envasado', 50, 0.2, 12.5, 0, 5, 80, 'v250|1 cajita:200', 'jugo'],
    ['Jugo en polvo preparado', 12, 0, 3, 0, 10, 10, 'v250|1 jarra:1000', 'jugo,tang'],
    ['Jugo en polvo light preparado', 2, 0, 0.4, 0, 10, 10, 'v250|1 jarra:1000', 'jugo'],
    ['Limonada', 40, 0.1, 10.5, 0, 4, 40, 'v250', 'limonada'],
    ['Limonada con menta y jengibre', 38, 0.1, 10, 0, 4, 50, 'v300'],
    ['Jugo de pomelo exprimido', 39, 0.5, 9.2, 0.1, 1, 162, 'v250'],
    ['Jugo de zanahoria y naranja', 40, 0.7, 9.3, 0.1, 30, 250, 'v250'],
    ['Bebida isotónica', 24, 0, 6, 0, 41, 12, '1 botella:500|v250', 'gatorade,powerade'],
    ['Bebida energizante', 45, 0, 11, 0, 80, 10, 'l250|1 lata grande:473', 'energizante,red bull,speed'],
    ['Bebida energizante sin azúcar', 2, 0, 0.3, 0, 80, 10, 'l250', 'energizante'],
    ['Agua de coco', 19, 0.7, 3.7, 0.2, 105, 250, 'v250|1 cajita:330'],
    ['Kombucha', 18, 0, 4.5, 0, 10, 20, '1 botella:350'],
    ['Licuado de banana con leche', 75, 2.9, 12.5, 1.6, 35, 230, 'v300|1 vaso grande:400', 'licuado,batido'],
    ['Licuado de banana con agua', 50, 0.6, 12.5, 0.2, 2, 200, 'v300', 'licuado'],
    ['Licuado de frutilla con leche', 55, 2.7, 7.5, 1.6, 35, 160, 'v300', 'licuado'],
    ['Licuado de frutilla con agua', 25, 0.4, 6, 0.2, 2, 90, 'v300', 'licuado'],
    ['Licuado de durazno con leche', 55, 2.6, 7.5, 1.6, 35, 170, 'v300', 'licuado'],
    ['Licuado de ananá con agua', 30, 0.3, 7.5, 0.1, 2, 60, 'v300', 'licuado'],
    ['Licuado de mango con leche', 65, 2.6, 10, 1.7, 35, 160, 'v300', 'licuado'],
    ['Licuado de frutos rojos con leche descremada', 45, 2.6, 8, 0.3, 35, 150, 'v300', 'licuado,smoothie'],
    ['Smoothie verde (espinaca, manzana, banana)', 45, 0.8, 10.5, 0.3, 20, 260, 'v300', 'smoothie'],
    ['Licuado de banana con leche descremada', 62, 2.9, 12.5, 0.2, 35, 240, 'v300', 'licuado'],
  ],
  'ml',
);

// ===========================================================================
// Infusiones (por 100 ml): café, mate y té con variantes de leche y azúcar
// ===========================================================================
add(
  'infusiones',
  [
    ['Mate amargo', 2, 0.1, 0.3, 0, 1, 20, '1 termo:800|1 mate (cebada):40|1 pava:1000', 'mate,yerba'],
    ['Mate dulce (con azúcar)', 18, 0.1, 4.3, 0, 1, 20, '1 termo:800|1 mate:40', 'mate'],
    ['Mate cocido', 2, 0.1, 0.3, 0, 1, 20, 't200|1 taza grande:300', 'mate cocido'],
    ['Mate cocido con leche', 32, 1.6, 2.5, 1.6, 22, 80, 't200', 'mate cocido'],
    ['Terere', 2, 0.1, 0.3, 0, 1, 20, '1 termo:1000', 'terere'],
    ['Café de filtro / americano', 2, 0.3, 0, 0, 2, 49, 't200|1 jarrito:300', 'cafe'],
    ['Café expreso', 9, 0.1, 1.7, 0.2, 14, 115, '1 pocillo:40|1 doble:80', 'cafe,expresso'],
    ['Café instantáneo preparado', 2, 0.1, 0.3, 0, 4, 30, 't200', 'cafe,nescafe'],
    ['Café helado / cold brew', 2, 0.3, 0, 0, 3, 50, 'v300', 'cafe'],
    ['Té negro', 1, 0, 0.3, 0, 3, 37, 't200|1 saquito:200', 'te'],
    ['Té verde', 1, 0.2, 0, 0, 1, 8, 't200', 'te'],
    ['Té de manzanilla', 1, 0, 0.2, 0, 1, 9, 't200', 'te,manzanilla'],
    ['Té de boldo', 1, 0, 0.2, 0, 1, 9, 't200', 'te'],
    ['Té de tilo', 1, 0, 0.2, 0, 1, 9, 't200', 'te'],
    ['Té de cedrón', 1, 0, 0.2, 0, 1, 9, 't200', 'te'],
    ['Té de jengibre y limón', 4, 0, 1, 0, 2, 15, 't200', 'te'],
    ['Té con leche', 22, 1.1, 1.9, 1, 15, 60, 't200', 'te'],
    ['Chai latte', 60, 2.2, 9.5, 1.6, 40, 120, 't250', 'te'],
    ['Chocolatada caliente / submarino', 85, 3.3, 11, 3, 60, 180, 't250', 'submarino,chocolate'],
    ['Infusión de hierbas', 1, 0, 0.2, 0, 1, 9, 't200', 'te'],
  ],
  'ml',
);
const CAFES_CON_LECHE: [string, number, string[]][] = [
  ['Café con leche', 0.5, ['cafe con leche']],
  ['Cortado', 0.25, ['cafe cortado']],
  ['Lágrima', 0.85, ['lagrima']],
  ['Capuchino', 0.55, ['capuccino', 'cappuccino']],
  ['Latte', 0.75, ['cafe latte']],
  ['Flat white', 0.6, ['flat white']],
  ['Moca / mocaccino', 0.6, ['mocha']],
];
const LECHES: [string, { kcal: number; p: number; c: number; f: number; na: number; k: number }][] = [
  ['leche entera', { kcal: 61, p: 3.2, c: 4.8, f: 3.3, na: 43, k: 132 }],
  ['leche descremada', { kcal: 34, p: 3.3, c: 4.8, f: 0.1, na: 42, k: 156 }],
  ['leche vegetal', { kcal: 40, p: 1.2, c: 4.5, f: 1.6, na: 50, k: 100 }],
];
for (const [cafe, share, aliases] of CAFES_CON_LECHE) {
  for (const [leche, l] of LECHES) {
    for (const sugar of [false, true]) {
      const extraC = (cafe.startsWith('Moca') ? 3 : 0) + (sugar ? 2.5 : 0);
      const p = r1(l.p * share + 0.1);
      const c = r1(l.c * share + extraC);
      const f = r1(l.f * share + (cafe.startsWith('Moca') ? 0.4 : 0));
      push({
        name: `${cafe} con ${leche}${sugar ? ' y azúcar' : ''}`,
        category: 'infusiones',
        unitType: 'ml',
        calories: Math.round(p * 4 + c * 4 + f * 9),
        protein: p,
        carbs: c,
        fat: f,
        sodiumMg: Math.round(l.na * share + 3),
        potassiumMg: Math.round(l.k * share + 40),
        portions: parsePortions(cafe === 'Cortado' ? '1 pocillo:90|1 jarrito:150' : 't200|1 taza grande:300', 'ml'),
        ref: 'Estimado',
        aliases: [...aliases, 'cafe'],
      });
    }
  }
}

// ===========================================================================
// Alcohol (por 100 ml; kcal incluyen alcohol, 7 kcal/g)
// ===========================================================================
add(
  'alcohol',
  [
    ['Cerveza rubia', 43, 0.5, 3.6, 0, 4, 27, 'v350|1 lata:473|1 botella (porrón):340|1 litro:1000|1 pinta:500', 'birra,cerveza,quilmes,porron'],
    ['Cerveza negra', 53, 0.5, 5.5, 0, 6, 40, 'v350|1 lata:473|1 pinta:500', 'birra,stout'],
    ['Cerveza roja', 48, 0.5, 4.5, 0, 5, 35, 'v350|1 lata:473|1 pinta:500', 'birra'],
    ['Cerveza IPA', 60, 0.6, 5, 0, 5, 40, 'v350|1 pinta:500', 'birra'],
    ['Cerveza sin alcohol', 22, 0.2, 4.8, 0, 4, 30, 'v350|1 lata:473', 'birra'],
    ['Cerveza light', 29, 0.2, 1.6, 0, 4, 21, 'v350|1 lata:473', 'birra'],
    ['Vino tinto', 85, 0.1, 2.6, 0, 4, 127, 'k150|1 botella:750', 'vino'],
    ['Vino blanco', 82, 0.1, 2.6, 0, 5, 71, 'k150|1 botella:750', 'vino'],
    ['Vino rosado', 83, 0.1, 3.8, 0, 5, 70, 'k150', 'vino'],
    ['Espumante / champagne', 76, 0.2, 1.5, 0, 5, 60, '1 copa flauta:120|1 botella:750', 'champagne'],
    ['Sidra', 49, 0, 6.5, 0, 4, 70, 'k150', 'sidra'],
    ['Fernet con cola', 85, 0, 9, 0, 6, 5, 'v300|1 vaso grande:500', 'fernet,fernecito'],
    ['Gin tonic', 75, 0, 6, 0, 8, 1, 'v300', 'gin'],
    ['Aperol spritz', 95, 0, 9, 0, 6, 30, 'k250', 'aperol'],
    ['Campari con naranja', 100, 0.4, 11, 0, 4, 130, 'v250', 'campari'],
    ['Daiquiri de frutilla', 110, 0.3, 14, 0, 5, 80, 'k200', 'trago'],
    ['Caipirinha / caipiroska', 140, 0.1, 14, 0, 3, 30, 'v250', 'trago'],
    ['Mojito', 80, 0.1, 9, 0, 4, 40, 'v300', 'trago'],
    ['Piña colada', 180, 0.4, 22, 2, 6, 70, 'v300', 'trago'],
    ['Destornillador (vodka con naranja)', 85, 0.5, 8.5, 0, 2, 150, 'v250', 'trago'],
    ['Whisky', 250, 0, 0, 0, 0, 2, '1 medida:45|1 vaso:60', 'whiskey'],
    ['Vodka', 231, 0, 0, 0, 1, 1, '1 medida:45|1 shot:30', 'vodka'],
    ['Ron', 231, 0, 0, 0, 1, 2, '1 medida:45', 'ron'],
    ['Tequila', 231, 0, 0, 0, 0, 0, '1 shot:30', 'tequila'],
    ['Licor dulce', 330, 0, 35, 0, 5, 10, '1 medida:45', 'licor'],
    ['Vermut', 140, 0, 14, 0, 8, 90, 'v150', 'vermouth'],
    ['Clericó', 70, 0.2, 7.5, 0, 4, 120, 'v250'],
    ['Cerveza artesanal Golden', 50, 0.5, 4, 0, 4, 30, '1 pinta:500', 'birra'],
  ],
  'ml',
);

// ===========================================================================
// Fitness, suplementos y básicos de gimnasio
// ===========================================================================
add('fitness', [
  ['Whey protein concentrada', 400, 78, 8, 6.5, 200, 500, 'sc30|1 scoop y medio:45', 'proteina,whey,batido'],
  ['Whey protein isolada', 370, 88, 3, 1, 200, 500, 'sc30', 'proteina,whey,iso'],
  ['Proteína vegana en polvo', 380, 75, 8, 6, 600, 300, 'sc30', 'proteina'],
  ['Caseína en polvo', 360, 80, 6, 1.5, 200, 400, 'sc30', 'proteina'],
  ['Ganador de peso (mass gainer)', 380, 16, 75, 2.5, 200, 400, '1 servicio:100|1 scoop:50', 'gainer'],
  ['Creatina monohidratada', 0, 0, 0, 0, 0, 0, '1 servicio:5|1 cucharadita:5', 'creatina'],
  ['BCAA en polvo', 30, 7.5, 0, 0, 0, 0, '1 servicio:10', 'aminoacidos'],
  ['Pre-entreno en polvo', 50, 0, 12, 0, 100, 100, '1 servicio:10', 'preworkout'],
  ['Colágeno hidrolizado', 360, 90, 0, 0, 200, 0, '1 servicio:10'],
  ['Barrita proteica', 360, 30, 38, 11, 250, 300, '1 barrita:45|1 barrita chica:30', 'barrita'],
  ['Barrita proteica chica', 370, 25, 45, 10, 250, 300, '1 barrita:30', 'barrita'],
  ['Batido de proteína con agua', 40, 7.8, 0.8, 0.7, 20, 50, '1 shaker:300|1 shaker grande:500', 'batido,shake'],
  ['Batido de proteína con leche descremada', 55, 7.5, 4, 0.3, 45, 150, '1 shaker:300', 'batido'],
  ['Pancakes de avena y claras', 160, 13, 18, 3.5, 200, 200, '1 unidad:60|3 unidades:180', 'pancakes proteicos'],
  ['Bowl de avena, banana y whey', 145, 10, 22, 2.5, 50, 250, '1 bowl:300', 'avena'],
  ['Tupper de pollo, arroz y brócoli', 140, 14, 16, 2, 150, 250, '1 tupper:350', 'tupper,meal prep'],
  ['Tupper de carne magra, batata y chauchas', 125, 12, 13, 2.8, 150, 400, '1 tupper:350', 'tupper,meal prep'],
  ['Tupper de merluza con arroz integral', 110, 10, 14, 1, 120, 250, '1 tupper:350', 'tupper'],
  ['Omelette de claras con avena', 110, 12, 10, 1.5, 200, 180, '1 unidad:150'],
  ['Gel energético', 250, 0, 62.5, 0, 200, 50, '1 gel:40', 'gel'],
  ['Mantequilla de maní en polvo', 400, 47, 33, 12, 300, 900, '2 cucharadas:12'],
  ['Yogur con granola y frutas', 120, 4.5, 18, 3.5, 50, 200, '1 bowl:250'],
  ['Tostada integral con palta y huevo', 200, 8.5, 17, 11, 300, 350, '1 unidad:120', 'avocado toast'],
  ['Batata con atún', 115, 10, 15, 1.2, 180, 330, '1 plato:300'],
  ['Wrap integral de pollo', 185, 13, 20, 5.5, 450, 250, 'u230', 'wrap'],
]);

// ===========================================================================
// Internacional
// ===========================================================================
add('internacional', [
  ['Sushi roll Philadelphia', 175, 6.5, 26, 5, 400, 120, '1 pieza:30|8 piezas:240|15 piezas:450', 'sushi,phila'],
  ['Sushi roll California', 150, 4.5, 26, 3.5, 420, 120, '1 pieza:30|8 piezas:240', 'sushi'],
  ['Sushi roll de salmón', 160, 6.5, 26, 3.5, 400, 140, '1 pieza:30|8 piezas:240', 'sushi'],
  ['Sushi roll tempura', 230, 5, 32, 9, 450, 120, '1 pieza:35|8 piezas:280', 'sushi'],
  ['Niguiri de salmón', 170, 8, 25, 4, 350, 140, '1 pieza:35|4 piezas:140', 'sushi'],
  ['Sashimi de salmón', 208, 20, 0, 13, 59, 363, '1 pieza:15|6 piezas:90', 'sushi'],
  ['Hot roll', 260, 6, 30, 13, 450, 120, '1 pieza:35|8 piezas:280', 'sushi'],
  ['Arrollado primavera', 230, 5, 28, 11, 450, 150, '1 unidad:80', 'spring roll'],
  ['Arroz chaufa / frito', 165, 5, 25, 5, 450, 120, '1 plato:300', 'chaufa,arroz frito'],
  ['Ramen', 90, 4, 12, 3, 700, 100, '1 bowl:500', 'ramen'],
  ['Pad thai', 175, 7.5, 22, 6.5, 600, 170, '1 plato:300'],
  ['Pollo al curry con arroz', 150, 9, 18, 4.5, 400, 200, '1 plato:350', 'curry'],
  ['Pollo agridulce', 190, 10, 20, 7.5, 450, 180, '1 plato:300'],
  ['Tacos de carne', 210, 10, 18, 11, 420, 220, '1 taco:90|3 tacos:270', 'taco'],
  ['Tacos de pollo', 190, 11, 18, 8, 400, 220, '1 taco:90|3 tacos:270', 'taco'],
  ['Burrito de carne', 200, 9.5, 23, 8, 500, 250, 'u250', 'burrito'],
  ['Burrito de pollo', 185, 10, 22, 6.5, 480, 250, 'u250', 'burrito'],
  ['Quesadilla de queso', 300, 12, 26, 16.5, 600, 120, 'u150', 'quesadilla'],
  ['Enchiladas', 170, 8, 17, 8, 450, 230, 'u130'],
  ['Fajitas de pollo', 140, 11, 12, 5.5, 450, 250, 'u200'],
  ['Chili con carne', 105, 8, 9, 4.5, 400, 330, '1 plato:300'],
  ['Kebab / döner de carne', 230, 13, 20, 11, 550, 250, 'u300', 'kebab'],
  ['Gyro', 220, 12, 22, 9.5, 550, 250, 'u300'],
  ['Moussaka', 140, 7, 8, 9, 350, 280, 'p300'],
  ['Paella', 160, 9, 20, 5, 450, 200, '1 plato:350', 'paella'],
  ['Risotto de queso', 175, 5, 22, 7, 400, 100, '1 plato:300'],
  ['Spaghetti carbonara', 210, 8.5, 25, 8.5, 450, 130, '1 plato:300', 'carbonara'],
  ['Lasaña bolognesa', 170, 10, 15, 7.5, 400, 240, 'p300', 'lasagna'],
  ['Poke bowl de salmón', 145, 9, 17, 4.5, 450, 280, '1 bowl:400', 'poke'],
  ['Bibimbap', 130, 6, 18, 4, 400, 230, '1 bowl:450'],
  ['Hot dog estilo americano', 290, 10, 24, 17.5, 900, 150, 'u120', 'hot dog'],
  ['Fish and chips', 230, 11, 20, 12, 380, 400, '1 plato:350'],
  ['Club sándwich', 230, 13, 20, 11, 650, 230, 's280', 'club'],
  ['Bagel con queso crema', 280, 9.5, 42, 8, 450, 110, 'u120', 'bagel'],
  ['Croque monsieur', 290, 15, 24, 15, 750, 180, 'u200'],
  ['Bowl de açaí', 110, 1.5, 20, 3.5, 10, 180, '1 bowl:350', 'acai'],
  ['Nachos con guacamole', 300, 4.5, 33, 17.5, 400, 330, 'p200'],
  ['Empanadas chilenas de pino', 230, 9.5, 25, 10, 420, 210, 'u180', 'empanada'],
  ['Salteña boliviana', 220, 8.5, 26, 9, 420, 220, 'u150', 'empanada'],
  ['Pupusa de queso', 230, 8, 30, 8.5, 400, 120, 'u120'],
  ['Pollo tikka masala', 150, 13, 6, 8.5, 450, 300, '1 plato:300', 'curry'],
  ['Dumplings / gyozas', 210, 8, 24, 9, 500, 150, '1 unidad:25|6 unidades:150', 'gyoza'],
  ['Pizza estilo New York', 270, 11, 33, 10, 600, 170, 'pz150', 'pizza'],
  ['Hamburguesa estilo americano con papas', 260, 10, 25, 13.5, 450, 330, '1 combo:400', 'combo,burger'],
  ['Combo hamburguesa, papas y gaseosa', 200, 6.5, 26, 8, 320, 230, '1 combo (sin bebida 350 g + 500 ml):850', 'combo'],
]);

// ===========================================================================
// Ampliación: más cortes, pescados, verduras y frutas
// ===========================================================================
const CARNES_2: [string, Base, number, string[]][] = [
  ['Alitas de pollo', { kcal: 203, p: 30.5, c: 0, f: 8.1, na: 92, k: 210 }, 150, ['pollo', 'alas']],
  ['Pata de pollo con piel', { kcal: 216, p: 27, c: 0, f: 11.2, na: 90, k: 230 }, 120, ['pollo']],
  ['Pollo entero con piel', { kcal: 239, p: 27.3, c: 0, f: 13.6, na: 82, k: 223 }, 250, ['pollo']],
  ['Corvina', { kcal: 105, p: 21, c: 0, f: 2.3, na: 70, k: 350 }, 150, ['pescado']],
  ['Dorado', { kcal: 110, p: 23.5, c: 0, f: 1, na: 90, k: 450 }, 150, ['pescado']],
  ['Surubí', { kcal: 120, p: 19, c: 0, f: 4.5, na: 60, k: 350 }, 150, ['pescado']],
  ['Brótola', { kcal: 90, p: 20, c: 0, f: 0.8, na: 90, k: 330 }, 150, ['pescado']],
  ['Mejillones', { kcal: 172, p: 23.8, c: 7.4, f: 4.5, na: 369, k: 268 }, 120, ['mariscos', 'cholgas']],
  ['Pulpo', { kcal: 164, p: 29.8, c: 4.4, f: 2.1, na: 460, k: 630 }, 150, ['mariscos']],
  ['Vieiras', { kcal: 111, p: 20.5, c: 5.4, f: 0.8, na: 667, k: 314 }, 120, ['mariscos']],
  ['Tilapia', { kcal: 128, p: 26, c: 0, f: 2.7, na: 56, k: 380 }, 150, ['pescado']],
  ['Bagre / bacalao', { kcal: 105, p: 22.8, c: 0, f: 0.9, na: 78, k: 244 }, 150, ['pescado']],
];
for (const [name, b, portion, aliases] of CARNES_2) {
  for (const [prep, fn] of PREP_CARNE) {
    if (prep === 'a la parrilla' && aliases.some((a) => /pescado|mariscos/.test(a))) continue;
    const portions = `p${portion}|1 porción chica:${Math.round(portion * 0.7)}`;
    if (prep === 'a la plancha') push({ name: `${name} a la plancha`, category: 'carnes', unitType: 'g', calories: b.kcal, protein: b.p, carbs: b.c, fat: b.f, sodiumMg: b.na, potassiumMg: b.k, portions: parsePortions(portions, 'g'), ref: 'Tablas', aliases });
    else pushDerived(`${name} ${agree(name, prep)}`, 'carnes', fn(b), portions, aliases);
  }
}
const VERDURAS_2: [string, Base, string][] = [
  ['Tomate cherry', { kcal: 18, p: 0.9, c: 3.9, f: 0.2, na: 5, k: 237 }, '10 unidades:120'],
  ['Morrón amarillo', { kcal: 27, p: 1, c: 6.3, f: 0.2, na: 2, k: 212 }, 'u150'],
  ['Cebolla morada', { kcal: 40, p: 1.1, c: 9.3, f: 0.1, na: 4, k: 146 }, 'u110'],
  ['Ají / pimiento picante', { kcal: 40, p: 1.9, c: 8.8, f: 0.4, na: 9, k: 322 }, 'u20'],
  ['Cardo', { kcal: 17, p: 0.7, c: 4.1, f: 0.1, na: 170, k: 400 }, 'p150'],
  ['Endivia', { kcal: 17, p: 1.3, c: 3.4, f: 0.2, na: 22, k: 314 }, 'u80'],
  ['Hojas de remolacha', { kcal: 22, p: 2.2, c: 4.3, f: 0.1, na: 226, k: 762 }, 'p100'],
  ['Zapallo cabutia', { kcal: 34, p: 1.5, c: 8.6, f: 0.1, na: 4, k: 350 }, 'p200'],
  ['Espinaca baby', { kcal: 23, p: 2.9, c: 3.6, f: 0.4, na: 79, k: 558 }, 'p60'],
  ['Mix de verduras congeladas', { kcal: 65, p: 2.9, c: 13, f: 0.5, na: 47, k: 212 }, 'p150'],
  ['Jengibre', { kcal: 80, p: 1.8, c: 17.8, f: 0.8, na: 13, k: 415 }, 'cd5'],
];
for (const [name, b, portions] of VERDURAS_2) {
  for (const [prep, fn] of [
    ['cruda', (x: Base) => x],
    ['hervida', (x: Base) => x],
    ['al horno', (x: Base) => derive(x, { concentrate: 1.25, oilG: 4, saltMg: 120 })],
    ['salteada', (x: Base) => derive(x, { concentrate: 1.1, oilG: 5, saltMg: 120 })],
  ] as [string, (x: Base) => Base][]) {
    if (prep === 'cruda' || prep === 'hervida') push({ name: `${name} ${agree(name, prep)}`, category: 'verduras', unitType: 'g', calories: b.kcal, protein: b.p, carbs: b.c, fat: b.f, sodiumMg: b.na, potassiumMg: b.k, portions: parsePortions(portions, 'g'), ref: 'Tablas', aliases: ['verdura'] });
    else pushDerived(`${name} ${agree(name, prep)}`, 'verduras', fn(b), portions, ['verdura']);
  }
}
add('frutas', [
  ['Lima', 30, 0.7, 10.5, 0.2, 2, 102, 'u60'],
  ['Pomelo rosado', 42, 0.8, 10.7, 0.1, 0, 135, 'Media unidad:150'],
  ['Frutos rojos congelados', 48, 0.8, 11, 0.3, 1, 150, '1 taza:140'],
  ['Uva verde', 69, 0.7, 18.1, 0.2, 2, 191, '1 racimo chico:100'],
  ['Níspero', 47, 0.4, 12.1, 0.2, 1, 266, '1 unidad:30|5 unidades:150'],
  ['Guayaba', 68, 2.6, 14.3, 1, 2, 417, 'u100'],
  ['Pitaya', 60, 1.2, 13, 0.4, 0, 120, 'u200'],
  ['Lichi', 66, 0.8, 16.5, 0.4, 1, 171, '1 unidad:10|10 unidades:100'],
  ['Carambola', 31, 1, 6.7, 0.3, 2, 133, 'u90'],
  ['Mandarina en gajos (lata)', 61, 0.5, 16.3, 0.1, 6, 78, 'p100'],
  ['Pera en almíbar', 74, 0.2, 19.6, 0.1, 5, 65, '1 mitad:50|2 mitades:100'],
  ['Cóctel de frutas en almíbar', 73, 0.4, 19, 0.1, 6, 88, 'p100'],
]);

// ===========================================================================
// Sándwiches y tostadas (pan × relleno)
// ===========================================================================
const PANES: [string, Base, number][] = [
  ['pan francés', { kcal: 265, p: 8.8, c: 54, f: 1.2, na: 600, k: 115 }, 80],
  ['pan lactal', { kcal: 258, p: 8.5, c: 48, f: 3.5, na: 480, k: 120 }, 50],
  ['pan integral', { kcal: 244, p: 10, c: 43, f: 3.6, na: 450, k: 250 }, 60],
  ['pan árabe', { kcal: 271, p: 9, c: 56, f: 1.2, na: 530, k: 120 }, 60],
  ['pan de campo', { kcal: 272, p: 8.5, c: 54, f: 2.5, na: 550, k: 120 }, 80],
];
const RELLENOS: [string, { g: number; p: number; c: number; f: number; na: number; k: number }][] = [
  ['jamón y queso', { g: 60, p: 12.5, c: 1, f: 9, na: 560, k: 120 }],
  ['pollo, lechuga y tomate', { g: 120, p: 19, c: 3, f: 4.5, na: 120, k: 380 }],
  ['atún y tomate', { g: 100, p: 19, c: 2.5, f: 1, na: 280, k: 360 }],
  ['milanesa', { g: 150, p: 28, c: 21, f: 13, na: 570, k: 410 }],
  ['huevo y queso', { g: 85, p: 13, c: 1, f: 13, na: 330, k: 110 }],
  ['vegetales grillados', { g: 120, p: 2, c: 8, f: 5, na: 140, k: 330 }],
  ['jamón crudo y queso', { g: 55, p: 13, c: 0.5, f: 10.5, na: 900, k: 130 }],
];
for (const [pan, b, gPan] of PANES) {
  for (const [rel, r] of RELLENOS) {
    const total = gPan + r.g;
    const p = (b.p * gPan) / 100 + r.p;
    const c = (b.c * gPan) / 100 + r.c;
    const f = (b.f * gPan) / 100 + r.f;
    const k100 = 100 / total;
    push({
      name: `Sándwich de ${rel} en ${pan}`,
      category: 'rapida',
      unitType: 'g',
      calories: Math.round((p * 4 + c * 4 + f * 9) * k100),
      protein: r1(p * k100),
      carbs: r1(c * k100),
      fat: r1(f * k100),
      sodiumMg: Math.round(((b.na * gPan) / 100 + r.na) * k100),
      potassiumMg: Math.round(((b.k * gPan) / 100 + r.k) * k100),
      portions: parsePortions(`s${total}`, 'g'),
      ref: 'Estimado',
      aliases: ['sandwich', 'sanguche'],
    });
  }
}
const TOSTADAS_BASE: [string, number, number, number, number][] = [
  ['pan francés', 30, 11.5, 76, 2.5],
  ['pan lactal', 44, 10.5, 60, 4.4],
  ['pan integral', 50, 12, 52, 4.5],
  ['pan de campo', 60, 10.5, 66, 3],
];
const UNTABLES: [string, number, number, number, number][] = [
  ['manteca', 10, 0.1, 0, 8.1],
  ['queso untable', 30, 1.8, 1.2, 6.9],
  ['mermelada', 20, 0.1, 12.4, 0],
  ['dulce de leche', 20, 1.4, 11.1, 1.5],
  ['palta', 40, 0.8, 3.4, 5.9],
  ['pasta de maní', 15, 3.8, 3, 7.6],
  ['queso untable y mermelada', 45, 1.9, 13.6, 6.9],
];
for (const [pan, gPan, pp, pc, pf] of TOSTADAS_BASE) {
  for (const [unt, g, up, uc, uf] of UNTABLES) {
    const total = gPan + g;
    const p = (pp * gPan) / 100 + up;
    const c = (pc * gPan) / 100 + uc;
    const f = (pf * gPan) / 100 + uf;
    const k100 = 100 / total;
    push({
      name: `Tostadas de ${pan} con ${unt}`,
      category: 'panaderia',
      unitType: 'g',
      calories: Math.round((p * 4 + c * 4 + f * 9) * k100),
      protein: r1(p * k100),
      carbs: r1(c * k100),
      fat: r1(f * k100),
      sodiumMg: Math.round(450 * (gPan / total)),
      potassiumMg: Math.round(150 * (gPan / total) + (unt === 'palta' ? 485 * (g / total) : 0)),
      portions: parsePortions(`2 tostadas untadas:${total}|1 tostada untada:${Math.round(total / 2)}`, 'g'),
      ref: 'Estimado',
      aliases: ['tostadas', 'desayuno'],
    });
  }
}

// ===========================================================================
// Licuados (fruta × base), yogures saborizados y ensaladas armadas
// ===========================================================================
const FRUTAS_LICUADO: [string, number, number, number][] = [
  ['banana', 89, 1.1, 22.8],
  ['frutilla', 32, 0.7, 7.7],
  ['durazno', 39, 0.9, 9.5],
  ['ananá', 50, 0.5, 13.1],
  ['mango', 60, 0.8, 15],
  ['frutos rojos', 48, 0.8, 11],
  ['manzana', 52, 0.3, 13.8],
  ['kiwi', 61, 1.1, 14.7],
  ['banana y frutilla', 60, 0.9, 15.2],
  ['naranja y zanahoria', 45, 0.8, 10.5],
];
const BASES_LICUADO: [string, number, number, number, number][] = [
  ['leche entera', 61, 3.2, 4.8, 3.3],
  ['leche descremada', 34, 3.3, 4.8, 0.1],
  ['agua', 0, 0, 0, 0],
  ['yogur', 41, 4.2, 5.8, 0.1],
];
for (const [fruta, , fp, fc] of FRUTAS_LICUADO) {
  for (const [base, , bp, bc, bf] of BASES_LICUADO) {
    const p = fp * 0.4 + bp * 0.6;
    const c = fc * 0.4 + bc * 0.6;
    const f = 0.1 + bf * 0.6;
    push({
      name: `Licuado de ${fruta} con ${base}`,
      category: 'bebidas',
      unitType: 'ml',
      calories: Math.round(p * 4 + c * 4 + f * 9),
      protein: r1(p),
      carbs: r1(c),
      fat: r1(f),
      sodiumMg: base === 'agua' ? 2 : 30,
      potassiumMg: 180,
      portions: parsePortions('v300|1 vaso grande:400', 'ml'),
      ref: 'Estimado',
      aliases: ['licuado', 'batido', 'smoothie'],
    });
  }
}
for (const flavor of ['frutilla', 'vainilla', 'durazno', 'banana', 'frutos rojos', 'dulce de leche']) {
  push({ name: `Yogur entero de ${flavor}`, category: 'lacteos', unitType: 'g', calories: 92, protein: 3, carbs: 14.5, fat: 2.5, sodiumMg: 55, potassiumMg: 140, portions: parsePortions('1 pote:190', 'g'), ref: 'Tablas', aliases: ['yogurt'] });
  push({ name: `Yogur descremado de ${flavor}`, category: 'lacteos', unitType: 'g', calories: 46, protein: 4, carbs: 7, fat: 0.1, sodiumMg: 50, potassiumMg: 170, portions: parsePortions('1 pote:190', 'g'), ref: 'Tablas', aliases: ['yogurt'] });
}
const HOJAS: [string, number, number, number][] = [
  ['lechuga', 15, 1.4, 2.9],
  ['rúcula', 25, 2.6, 3.7],
  ['espinaca', 23, 2.9, 3.6],
  ['mix de verdes', 20, 1.8, 3.4],
];
const PROTES: [string, number, number, number, number][] = [
  ['pollo', 80, 24.8, 0, 2.9],
  ['atún', 80, 20.4, 0, 0.6],
  ['huevo duro', 55, 6.9, 0.6, 5.8],
  ['queso fresco', 50, 9, 1, 10],
  ['garbanzos', 80, 7.1, 21.9, 2.1],
];
for (const [hoja, , hp, hc] of HOJAS) {
  for (const [prot, g, pp, pc, pf] of PROTES) {
    const total = 100 + g + 60 + 8; // hojas + proteína + tomate/zanahoria + aceite
    const p = hp + pp + 0.6;
    const c = hc + pc + 3;
    const f = 0.2 + pf + 8;
    const k100 = 100 / total;
    push({
      name: `Ensalada de ${hoja} con ${prot}`,
      category: 'casera',
      unitType: 'g',
      calories: Math.round((p * 4 + c * 4 + f * 9) * k100),
      protein: r1(p * k100),
      carbs: r1(c * k100),
      fat: r1(f * k100),
      sodiumMg: Math.round(200 * k100),
      potassiumMg: Math.round(600 * k100),
      portions: parsePortions(`1 plato:${total}`, 'g'),
      ref: 'Estimado',
      aliases: ['ensalada'],
    });
  }
}
for (const [fill, b] of [
  ['pollo al verdeo', { kcal: 230, p: 11.5, c: 25, f: 9, na: 400, k: 200 }],
  ['espinaca y ricota', { kcal: 225, p: 9, c: 25, f: 10, na: 380, k: 260 }],
  ['bondiola', { kcal: 255, p: 11, c: 25, f: 12, na: 450, k: 210 }],
  ['cordero', { kcal: 260, p: 10.5, c: 25, f: 13, na: 420, k: 210 }],
] as [string, Base][]) {
  pushDerived(`Empanada de ${fill} (al horno)`, 'casera', b, 'u110|3 unidades:330', ['empanadas']);
  pushDerived(`Empanada de ${fill} (frita)`, 'casera', derive(b, { concentrate: 0.97, oilG: 7 }), 'u120|3 unidades:360', ['empanadas', 'frita']);
}

// ===========================================================================
// Desayunos y meriendas armados
// ===========================================================================
add('panaderia', [
  ['Café con leche y 2 medialunas', 210, 5.4, 25, 9.7, 250, 140, '1 desayuno:310', 'desayuno,medialunas'],
  ['Café con leche y 3 medialunas', 240, 6, 28, 11.8, 290, 135, '1 desayuno:365', 'desayuno,medialunas'],
  ['Café con leche con tostadas, manteca y mermelada', 115, 3.5, 15, 4.5, 200, 130, '1 desayuno:290', 'desayuno'],
  ['Yogur con cereales y banana', 100, 3.3, 18, 1.7, 45, 220, '1 bowl:300', 'desayuno'],
  ['Desayuno completo (huevos, tostadas, jugo y café)', 120, 5, 14, 5, 200, 170, '1 desayuno:450', 'desayuno americano'],
  ['Submarino con medialunas', 170, 5, 22, 7, 180, 170, '1 merienda:360', 'merienda'],
  ['Té con tostadas y queso untable', 60, 2, 8, 2.2, 140, 50, '1 merienda:300', 'merienda'],
  ['Licuado y tostado de jamón y queso', 150, 6.5, 18, 5.5, 330, 200, '1 merienda:450', 'merienda'],
]);

add('cereales', [
  ['Arroz arborio cocido', 130, 2.4, 28.7, 0.2, 1, 30, '1 plato:180', 'arroz'],
  ['Arroz basmati cocido', 121, 3.5, 25.2, 0.4, 1, 30, '1 plato:180', 'arroz'],
  ['Amaranto inflado', 375, 13.6, 65, 7, 4, 366, '1/2 taza:20'],
  ['Mijo cocido', 119, 3.5, 23.7, 1, 2, 62, '1 taza:175'],
  ['Trigo sarraceno cocido', 92, 3.4, 19.9, 0.6, 4, 88, '1 taza:170'],
  ['Copos de avena con miel (cereal)', 390, 7, 82, 4, 300, 200, '1 taza:30', 'cereales'],
  ['Almohaditas rellenas', 430, 6.5, 70, 14, 250, 200, '1 taza:30', 'cereales'],
  ['Arroz inflado', 383, 6, 87, 1, 3, 100, '1 taza:15', 'cereales'],
]);
// Harina de avena (USDA "oat flour"): la "avena en polvo" del batido. Nunca es leche en polvo.
add('cereales', [['Harina de avena', 404, 14.7, 65.7, 9.1, 19, 371, 'sc30|c10', 'avena en polvo,avena molida,harina de avena']]);
// Productos de marca muy dictados (valores de referencia aproximados; si la persona escanea la etiqueta, manda la suya).
push({ name: 'Leche con más proteína (tipo Ilolay +Proteína)', category: 'lacteos', unitType: 'ml', calories: 46, protein: 4.5, carbs: 4.7, fat: 1, sodiumMg: 50, potassiumMg: 160, portions: parsePortions('v250|t200', 'ml'), ref: 'Estimado', aliases: ['ilolay', 'leche ilolay', 'leche ilolay proteina', 'ilolay proteina', 'leche proteina', 'leche alta en proteina'] });
push({ name: 'Cereal infantil Nestum (sin sabor)', category: 'cereales', unitType: 'g', calories: 385, protein: 8.5, carbs: 81, fat: 2, sodiumMg: 30, potassiumMg: 200, portions: parsePortions('sc30|c10', 'g'), ref: 'Estimado', aliases: ['nestum', 'cereal infantil'] });
add('lacteos', [
  ['Queso gruyere', 413, 29.8, 0.4, 32.3, 714, 81, 'p30'],
  ['Queso fontina', 389, 25.6, 1.6, 31.1, 800, 64, 'p30'],
  ['Queso mascarpone', 429, 4.6, 4.6, 44, 50, 100, 'c15'],
  ['Queso brie', 334, 20.8, 0.5, 27.7, 629, 152, 'p30'],
  ['Queso gouda', 356, 24.9, 2.2, 27.4, 819, 121, 'p30'],
  ['Queso light en fetas', 250, 25, 2, 15.5, 650, 90, '1 feta:20|3 fetas:60', 'queso'],
  ['Leche condensada', 321, 7.9, 54.4, 8.7, 127, 371, 'c20'],
  ['Kéfir', 52, 3.6, 4.5, 2, 40, 160, 'v200', 'kefir'],
]);
add('snacks', [
  ['Garbanzos tostados', 390, 20, 55, 7, 300, 800, '1 puñado:30'],
  ['Chips de banana', 519, 2.3, 58.4, 33.6, 6, 536, '1 puñado:30'],
  ['Chips de batata', 500, 3, 60, 28, 300, 900, '1 paquete chico:40'],
  ['Galletas de maíz inflado', 380, 7.5, 82, 2.5, 200, 250, '1 unidad:7|4 unidades:28'],
  ['Barra de frutos secos', 480, 13, 45, 28, 60, 450, '1 barrita:35'],
]);
add('bebidas', [
  ['Jugo de manzana exprimido', 46, 0.1, 11.3, 0.1, 4, 101, 'v250', 'jugo'],
  ['Jugo verde (apio, pepino, manzana)', 30, 0.6, 7, 0.1, 40, 250, 'v300', 'jugo detox'],
  ['Té helado con limón', 30, 0, 7.5, 0, 5, 20, '1 botella:500|v250', 'ice tea'],
  ['Té helado sin azúcar', 1, 0, 0.2, 0, 5, 20, '1 botella:500'],
  ['Bebida de soja saborizada', 55, 2.5, 8, 1.5, 50, 120, '1 cajita:200'],
  ['Leche chocolatada descremada', 60, 3.5, 10, 0.5, 70, 180, '1 cajita:200|v250', 'chocolatada'],
], 'ml');
add('fitness', [
  ['Barrita de proteína y maní', 400, 28, 35, 15, 250, 300, '1 barrita:45', 'barrita'],
  ['Protein pudding', 90, 10, 9, 1.5, 100, 200, '1 pote:200'],
  ['Pan proteico', 260, 20, 20, 10, 400, 200, 'r35'],
  ['Huevo líquido pasteurizado', 140, 12, 1, 9.5, 140, 130, '1 vaso:200|2 huevos:100'],
  ['Claras líquidas pasteurizadas', 48, 10.5, 0.7, 0.2, 166, 160, '1 vaso:200|3 claras:100'],
  ['Atún con arroz y choclo', 140, 9.5, 18, 2.5, 200, 180, '1 tupper:350', 'tupper'],
  ['Pollo con batata al horno', 135, 13, 12, 3.5, 200, 380, '1 tupper:350', 'tupper'],
  ['Shake de whey, banana y avena con leche', 90, 7, 12, 1.8, 50, 230, '1 shaker:400', 'batido'],
  ['Tortilla de claras y espinaca', 60, 9.5, 2, 1.5, 200, 330, '1 unidad:180'],
  ['Wrap de atún', 180, 13, 20, 5, 450, 230, 'u230', 'wrap'],
]);
add('dulces', [
  ['Alfajor proteico', 400, 20, 45, 15, 200, 200, 'u50', 'alfajores'],
  ['Dulce de leche repostero', 330, 7, 56, 8.5, 140, 330, 'c20'],
  ['Turrón de almendras', 480, 11, 54, 25, 30, 350, '1 porción:30'],
  ['Pastillas de menta', 390, 0, 98, 0, 10, 5, '1 unidad:1|5 unidades:5'],
  ['Chocolate en rama', 530, 6, 58, 30, 50, 350, '1 rama:15|3 ramas:45'],
  ['Galletitas bañadas en chocolate', 500, 6, 63, 25, 300, 200, '1 unidad:15|3 unidades:45', 'galletitas'],
]);
add('internacional', [
  ['Arepa de carne mechada', 220, 11, 27, 7.5, 420, 220, 'u180', 'arepa'],
  ['Empanada colombiana', 270, 7, 28, 14.5, 350, 220, 'u100', 'empanada'],
  ['Tortilla de patatas española', 165, 5.5, 15, 9.5, 300, 400, 'p150', 'tortilla'],
  ['Gazpacho', 45, 0.9, 4.5, 2.6, 300, 230, '1 bowl:250'],
  ['Hummus con pan pita', 230, 8, 32, 8, 450, 220, '1 porción:150'],
]);

// ===========================================================================
// Bloque 1 (v13): marcas y genéricos argentinos de todos los días (valores aproximados de etiqueta, por 100 g/ml)
// ===========================================================================
add('carnes', [
  ['Carne vacuna cocida (promedio)', 215, 28, 0, 11, 60, 330, 'p150|1 porción chica:105', 'carne,carne vacuna,carne cocida,carne de vaca'],
  ['Hamburguesa Paty (cocida)', 280, 15, 3, 23.5, 650, 250, '1 medallón:80|2 medallones:160', 'paty,medallon paty'],
  ['Salchichas Vienissima', 260, 11, 4, 22, 1000, 150, '1 unidad:38|2 unidades:76', 'vienissima,salchichas'],
]);
add('panaderia', [
  ['Torta (porción promedio)', 380, 5, 52, 17, 250, 150, 'p100', 'torta,tortas,torta de cumpleanos'],
  ['Bizcochitos Don Satur', 470, 8, 58, 23, 900, 110, '1 unidad:8|10 unidades:80', 'don satur,bizcochitos don satur'],
]);
add('dulces', [
  ['Alfajor Jorgito de chocolate', 430, 5, 64, 17, 190, 150, 'u55', 'jorgito,alfajor jorgito'],
  ['Alfajor Guaymallén de dulce de leche', 400, 4, 70, 11.5, 150, 100, 'u38', 'guaymallen,alfajor guaymallen'],
  ['Alfajor Havanna de chocolate', 445, 6, 58, 21, 140, 200, 'u55', 'havanna,alfajor havanna'],
  ['Alfajor Fantoche triple', 445, 5, 63, 19, 200, 150, 'u80', 'fantoche,alfajor fantoche'],
  ['Alfajor Capitán del Espacio', 440, 5, 63, 18.5, 180, 150, 'u70', 'capitan del espacio'],
  ['Alfajor Milka mousse', 470, 6, 57, 24, 150, 200, 'u42', 'alfajor milka'],
  ['Oblea Tita', 487, 5, 63, 23.5, 180, 150, 'u36', 'tita'],
  ['Oblea Rhodesia', 510, 5.5, 57, 29, 120, 150, 'u22', 'rhodesia'],
  ['Bon o Bon', 540, 8, 54, 32, 60, 300, '1 unidad:15|3 unidades:45', 'bon o bon,bonobon,bombon'],
  ['Chocolate Block (con maní)', 545, 11, 46, 35, 60, 400, '1 barra:38|1 tableta:110', 'block,chocolate block'],
  ['Chocolate Shot (con maní)', 540, 9, 52, 33, 60, 350, '1 barra:35', 'shot,chocolate shot'],
  ['Bananita Dolca', 470, 4, 66, 21, 60, 250, 'u18', 'bananita,dolca'],
  ['Rocklets', 480, 5, 70, 20, 50, 250, '1 paquete:40', 'rocklets,confites'],
  ['Gomitas Mogul', 330, 4, 78, 0, 30, 5, '1 paquete:30', 'mogul,gomitas'],
  ['Galletitas Oreo', 470, 5, 69, 20, 380, 170, '1 unidad:11|3 unidades:36', 'oreo,oreos'],
  ['Galletitas Pepitos', 490, 6, 66, 22, 300, 200, '1 unidad:12|3 unidades:36', 'pepitos'],
  ['Galletitas Chocolinas', 450, 7, 70, 15.5, 330, 250, '1 unidad:7|5 unidades:35', 'chocolinas'],
  ['Galletitas Criollitas', 420, 10, 67, 12.5, 800, 130, '1 unidad:8|5 unidades:40', 'criollitas'],
  ['Galletitas Express', 430, 10, 68, 13, 750, 130, '1 unidad:8|5 unidades:40', 'express'],
  ['Galletitas Lincoln', 460, 6.5, 70, 17, 350, 100, '1 unidad:8|5 unidades:40', 'lincoln'],
  ['Galletitas Serranitas', 450, 9, 64, 17, 700, 130, '1 unidad:6|5 unidades:30', 'serranitas'],
]);
add('lacteos', [
  ['Serenito', 120, 3.3, 19, 3.3, 70, 160, '1 pote:120', 'serenito,postrecito'],
  ['Danette', 130, 3, 20, 4, 80, 170, '1 pote:100', 'danette'],
  ['Yogurísimo firme', 95, 3, 14, 2.8, 50, 140, '1 pote:120', 'yogurisimo'],
  ['Queso crema Casancrem', 215, 7, 4, 19, 350, 140, 'c15|1 pote chico:290', 'casancrem'],
  ['Queso crema Finlandia', 210, 9, 4, 17.5, 650, 120, 'c15|1 pote chico:290', 'finlandia'],
]);
add('snacks', [
  ['Papas fritas Lays', 536, 6.6, 53, 34, 525, 1275, '1 paquete chico:45|1 puñado:30', 'lays,papas lays'],
  ['Pringles', 530, 4.5, 52, 33, 500, 500, '1 puñado:30|1 tubo chico:40', 'pringles'],
  ['Doritos', 500, 7, 62, 25, 650, 200, '1 paquete chico:45|1 puñado:30', 'doritos'],
  ['Saladix', 470, 9, 62, 20, 1100, 130, '1 paquete:30', 'saladix'],
]);
add(
  'bebidas',
  [
    ['Cindor', 72, 3, 11, 1.8, 55, 150, '1 cajita:200|v250', 'cindor,chocolatada cindor'],
    ['Cepita', 44, 0.3, 10.5, 0, 10, 150, 'v200|1 cajita:200|1 litro:1000', 'cepita,jugo cepita'],
    ['Speed', 46, 0, 11, 0, 80, 5, 'l250', 'speed,speed energizante'],
  ],
  'ml',
);

/** Catálogo completo (inmutable). */
export const WORLD_CATALOG: readonly CatalogFood[] = ALL;

export const CATALOG_BY_KEY: ReadonlyMap<string, CatalogFood> = new Map(ALL.map((f) => [f.key, f]));

export const CATALOG_CATEGORY_LABELS: Record<CatalogCategory, string> = {
  panaderia: 'Panadería y facturas',
  rapida: 'Comidas rápidas',
  casera: 'Comida casera',
  carnes: 'Carnes, pollo y pescado',
  huevos: 'Huevos',
  verduras: 'Verduras',
  frutas: 'Frutas',
  lacteos: 'Lácteos y quesos',
  cereales: 'Cereales y granos',
  pastas: 'Pastas',
  legumbres: 'Legumbres',
  frutos_secos: 'Frutos secos',
  grasas: 'Aceites y aderezos',
  dulces: 'Dulces y golosinas',
  snacks: 'Snacks',
  helados: 'Helados',
  bebidas: 'Bebidas',
  infusiones: 'Infusiones',
  alcohol: 'Bebidas alcohólicas',
  fitness: 'Fitness y suplementos',
  internacional: 'Internacional',
};
