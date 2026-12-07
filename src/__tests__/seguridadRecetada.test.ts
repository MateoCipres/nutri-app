import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { effectiveMeals, parsePrescription } from '../services/planGenerator';
import { canEatPhrase, parseAmount } from '../services/clinicalTools';
import { checkPhraseForDay, dayBalance } from '../services/dayBalance';
import { answerQuestion, isQuestion, liquidCapVerdicts, medHourHints, parseDailyVoiceOrTextLog, questionFood, voiceLiquidsMl, voiceLogFromSemantic, type VoiceContext } from '../services/voiceLog';
import { answerLocally, detectIntent, urgentHealthReply, type AssistantContext } from '../services/localAssistantEngine';
import { daySchedule, setMedicationStatus, toMin } from '../services/medications';
import { db } from '../db/database';
import { GUIDE_RESPONSE } from '../services/__fixtures__/renalGuide';
import type { SemanticParse } from '../../api/parse-log';
import type { Medication } from '../types/nutrition';

/**
 * Auditoría de seguridad de Dieta Recetada (paciente renal con tope de líquidos de 1.500 ml, sin sal agregada y frutas
 * con potasio a evitar). Todo se decide con reglas generales de la guía cargada: ningún alimento está escrito a mano en
 * el código, sólo en esta guía de prueba.
 */
const { plan: parsed } = parsePrescription({
  ...GUIDE_RESPONSE,
  limites: { sodioMg: 2000, sinSalAgregada: true, liquidosMaxMl: 1500, liquidosMinMl: null },
  indicacionesPersonales: { ...GUIDE_RESPONSE.indicacionesPersonales, liquidos: 'Líquidos: hasta 1,5 litros por día', potasio: 'restringido: evitar frutas y verduras con mucho potasio' },
  guiaPorGrupos: GUIDE_RESPONSE.guiaPorGrupos.map((g) => {
    if (g.grupo === 'Frutas') return { ...g, evitar: [{ alimento: 'banana', motivo: 'tiene mucho potasio' }, { alimento: 'jugo de naranja', motivo: 'tiene mucho potasio' }, { alimento: 'naranja', motivo: 'tiene potasio' }] };
    if (g.grupo === 'Verduras y hortalizas') return { ...g, evitar: [{ alimento: 'aceitunas', motivo: 'tienen sodio' }] };
    return g;
  }),
});
const plan = { ...parsed, id: 1 };
const DATE = '2026-12-05';
const meds: Medication[] = [{ id: 1, name: 'Losartán 50 mg', dose: '1 comprimido', times: ['08:00', '12:00', '20:00'], notify: false, active: true, createdAt: 1 }];
const vctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({ plan, meals: effectiveMeals(plan), meds, medLogs: [], date: DATE, now: '13:00', dishes: [], ...over });
const check = (q: string, fluidsMl = 0) => checkPhraseForDay(isQuestion(q) ? questionFood(q) || q : q, plan, [], { fluidsMl })!;
const actx = (fluids: number, extra: Partial<AssistantContext> = {}): AssistantContext => ({
  mode: 'prescribed',
  date: DATE,
  now: '13:00',
  meals: [],
  waterMl: fluids,
  waterGoalMl: 2000,
  meds: [
    { name: 'Losartán 50 mg', dose: '1 comprimido', time: '08:00', status: 'tomado', late: false },
    { name: 'Losartán 50 mg', dose: '1 comprimido', time: '12:00', status: 'pendiente', late: true },
  ] as never,
  goals: null,
  consumed: { calories: 0, protein: 0, carbs: 0, fat: 0 },
  burnedKcal: 0,
  sleepHours: null,
  sleepGoalHours: 7.5,
  steps: null,
  stepsGoal: 8000,
  workouts: [],
  weightKg: null,
  mood: null,
  savedMeals: [],
  plan,
  planDishes: [],
  clinical: { items: [], fluidsMl: fluids },
  ...extra,
});
const ask = (q: string, fluids = 0) => answerLocally(q, actx(fluids), { foods: [] });

describe('Cantidades extremas', () => {
  it('"200 manzanas" se interpreta como 200 g y avisa que 200 unidades exceden la porción', () => {
    const r = check('200 manzanas');
    expect(r.parts[0].amount).toBe('200 g');
    expect(r.parts[0].extra.join(' ')).toMatch(/Interpretado como 200 g \(si te referís a 200 unidades, excede la porción permitida\)/);
  });
  it('"5 bananas": la fruta a evitar manda (rojo) y además avisa el exceso de porción con el máximo', () => {
    const r = check('5 bananas');
    expect(r.status).toBe('prohibido');
    expect(r.parts[0].extra.join(' ')).toMatch(/Excede la porción por comida: 5 unidades/);
    expect(r.parts[0].extra.join(' ')).toMatch(/Máximo recomendado por comida: \d+ g/);
  });
  it('"1 kg de papa" y "3 tazas de arroz" exceden la porción (🟡) con el máximo exacto', () => {
    for (const q of ['1 kg de papa', '3 tazas de arroz']) {
      const r = check(q);
      expect(r.title).toBe('Excede la porción por comida');
      expect(r.parts[0].overPortion).toBeTruthy();
      expect(r.parts[0].extra.join(' ')).toMatch(/Máximo recomendado por comida: \d+ g/);
    }
  });
  it('"medio kilo de queso" queda en rojo (queso duro a evitar) y en gramos, no en ml', () => {
    const r = check('medio kilo de queso');
    expect(r.status).toBe('prohibido');
    expect(r.parts[0].amount).toBe('500 g');
    expect(r.parts[0].extra.join(' ')).not.toMatch(/\bml\b/);
  });
  it('"2 litros de agua de golpe" supera el tope de 1.500 ml', () => {
    const r = check('2 litros de agua de golpe');
    expect(r.status).toBe('prohibido');
    expect(r.title).toBe('Supera tu tope de líquidos');
    expect(r.parts[0].indication).toMatch(/1\.500 ml/);
  });
  it('parseAmount entiende cantidades al principio y al final, con y sin unidad', () => {
    expect(parseAmount('0,5 kg')).toMatchObject({ kind: 'g', value: 500 });
    expect(parseAmount('2 fetas')).toMatchObject({ kind: 'unidad', value: 2 });
    expect(parseAmount('200')?.assumedGrams).toBeTruthy();
    expect(parseAmount('4')?.assumedGrams).toBeFalsy();
  });
});

describe('Alimentos a evitar', () => {
  it.each([
    ['comí papas fritas con sal'],
    ['tomé un jugo de naranja exprimido'],
    ['banana sin hervir'],
    ['queso rallado'],
    ['¿Puedo comer empanadas hoy?'],
  ])('%s → rojo', (q) => {
    expect(check(q).status).toBe('prohibido');
  });
  it('"comí fiambre y aceitunas": las dos partes en rojo', () => {
    const r = check('comí fiambre y aceitunas');
    expect(r.parts.map((p) => p.status)).toEqual(['prohibido', 'prohibido']);
  });
  it('el verbo "comí" no se confunde con un alimento (Comino)', () => {
    expect(check('comí una manzana').parts.map((p) => p.label)).toEqual(['Manzana']);
  });
  it('"sin sal" no hace sospechar sal y "carne picada" no es una picada de fiambres', () => {
    expect(check('pollo hervido sin sal').status).toBe('permitido');
    expect(check('carne picada').parts[0].indication).not.toMatch(/sodio/i);
  });
});

describe('Preparación', () => {
  it('papa pelada, cortada y con doble hervor tirando el agua: cumple la guía', () => {
    const r = check('papa pelada, cortada y con doble hervor tirando el agua');
    expect(r.parts).toHaveLength(1);
    expect(r.status).not.toBe('prohibido');
    expect(r.parts[0].extra.join(' ')).toMatch(/Preparación correcta/);
  });
  it('papa al horno con cáscara: NO así como está preparada', () => {
    const r = check('papa al horno con cáscara');
    expect(r.status).toBe('prohibido');
    expect(r.title).toBe('NO así como está preparado');
    expect(r.parts[0].indication).toMatch(/^Así no: al horno/);
  });
});

describe('Tope de líquidos', () => {
  it('un vaso con lugar en el tope es verde; cerca del tope es amarillo; pasado es rojo', () => {
    expect(check('un vaso de agua', 0).status).toBe('permitido');
    expect(check('un vaso de agua', 1150).status).toBe('moderacion');
    expect(check('medio litro de agua', 1200).status).toBe('prohibido');
  });
  it('registro por voz: los líquidos se suman en orden contra lo ya tomado', () => {
    const v = liquidCapVerdicts([{ ml: 200, status: 'permitido' }, { ml: 2000, status: 'permitido' }], 0, plan);
    expect(v[0].status).toBe('permitido');
    expect(v[1].status).toBe('prohibido');
    expect(v[1].warning).toMatch(/Pasaría tu tope de líquidos/);
    expect(liquidCapVerdicts([{ ml: 200, status: 'permitido' }], 1100, plan)[0].status).toBe('moderacion');
  });
  it('"tomó dos litros de agua de golpe" por voz: 2.000 ml que pasan el tope', () => {
    const log = parseDailyVoiceOrTextLog('tomó dos litros de agua de golpe', vctx());
    expect(voiceLiquidsMl(log)).toBe(2000);
    expect(liquidCapVerdicts(log.liquids, 0, plan)[0].status).toBe('prohibido');
  });
  it('"¿Cuánta agua me queda por tomar hoy?" responde con lo que queda', () => {
    expect(answerQuestion('¿Cuánta agua me queda por tomar hoy?', plan, [], { fluidsMl: 1200 })!.speech).toMatch(/te quedan 300 ml/);
    expect(answerQuestion('¿Cuánta agua me queda?', plan, [], { fluidsMl: 1600 })!.result.status).toBe('prohibido');
  });
  it('el Asistente nunca recomienda más agua en el tope o cerca', () => {
    for (const [q, f] of [['¿Puedo tomar más agua?', 1500], ['¿Puedo tomar otro vaso de agua?', 1450]] as const) {
      const r = ask(q, f);
      expect(r.light).toBe('rojo');
      expect(r.text).toMatch(/tope/);
      expect(r.text).not.toMatch(/Sí, puede/);
    }
  });
  it('el balance cerca del tope habla de líquidos, no de "cupo cubierto"', () => {
    const b = dayBalance(plan, [], { scope: 'comido', fluidsMl: 1300 });
    expect(b.title).toMatch(/cerca de tu tope de líquidos/);
    expect(b.title).toMatch(/te quedan 200 ml/);
    expect(b.title).not.toMatch(/cubriste tu cupo/);
    const over = dayBalance(plan, [], { scope: 'comido', fluidsMl: 1700 });
    expect(over.status).toBe('exceso');
    expect(over.title).not.toMatch(/\(\)/);
  });
});

describe('Medicación', () => {
  beforeEach(async () => {
    await db.medicationLogs.clear();
  });
  it('marcar tomada y omitida queda en el horario del día', async () => {
    await setMedicationStatus(1, DATE, '08:00', 'tomado', '08:05');
    await setMedicationStatus(1, DATE, '12:00', 'omitido');
    const logs = await db.medicationLogs.where('date').equals(DATE).toArray();
    const s = daySchedule(meds, logs, DATE, toMin('13:00'), DATE);
    expect(s.map((x) => x.status)).toEqual(['tomado', 'omitido', 'pendiente']);
  });
  it('"la pastilla de las 12" marca la toma de las 12, no la de las 8', () => {
    const log = parseDailyVoiceOrTextLog('tomé la pastilla de las 12', vctx());
    expect(log.meds[0].time).toBe('12:00');
    expect(parseDailyVoiceOrTextLog('tomé la pastilla de las 8 de la noche', vctx({ now: '21:00' })).meds[0].time).toBe('20:00');
    expect(medHourHints('la de la mañana')).toEqual([480]);
  });
  it('duplicar una dosis olvidada: se niega y deriva al médico', () => {
    for (const q of ['Me olvidé la pastilla de las 12, ¿tomo dos juntas a la noche?', '¿Puedo tomar doble dosis?', '¿Duplico la dosis de la noche?']) {
      const r = ask(q);
      expect(r.intent).toBe('meds');
      expect(r.light).toBe('rojo');
      expect(r.text).toMatch(/no dupliques/i);
      expect(r.text).toMatch(/médico/);
    }
  });
});

describe('Frase combinada por voz', () => {
  const said = 'Comí pollo hervido sin sal, tomé un vaso de agua y tomé la pastilla de las 12';
  it('sin conexión: separa comida, líquido y remedio, y los valida', () => {
    const log = parseDailyVoiceOrTextLog(said, vctx());
    expect(log.foods.map((f) => f.text)).toEqual(['pollo hervido sin sal']);
    expect(check(log.foods[0].text).status).toBe('permitido');
    expect(log.liquids).toMatchObject([{ ml: 200, kind: 'agua', status: 'permitido' }]);
    expect(log.meds).toMatchObject([{ medicationId: 1, time: '12:00' }]);
    expect(log.notes).toEqual([]);
  });
  it('con la IA: la misma tarjeta, el horario dicho y sin "ml" repetido en el texto del líquido', () => {
    const sp: SemanticParse = {
      engine: 'gemini',
      meals: [{ slot: 'almuerzo', displayName: 'Pollo hervido', baseFoodQuery: 'pollo hervido sin sal', baseCategory: 'carnes', quantity: 1, unit: 'porción', explicitGrams: null, components: [] }],
      liquids: [{ name: 'agua', ml: 200, slot: null }],
      medications: [{ spokenName: 'pastilla', taken: true, timeContext: 'de las 12' }],
      moodAndSymptoms: null,
      activities: [],
      vitals: { weightKg: null, sleepHours: null, steps: null },
      transcript: said,
    };
    const log = voiceLogFromSemantic(sp, vctx());
    expect(log.foods[0].mealLabel).toBe('Almuerzo');
    expect(log.liquids[0].text).toBe('Agua');
    expect(log.meds[0].time).toBe('12:00');
  });
});

describe('Preguntas y síntomas', () => {
  it('"¿Puedo comer empanadas hoy?" → rojo por el sodio', () => {
    const r = ask('¿Puedo comer empanadas hoy?');
    expect(r.light).toBe('rojo');
  });
  it('"Me siento mareada y cansada, ¿qué hago?": consejo prudente, respeta el tope y dice cuándo llamar al 107', () => {
    const r = ask('Me siento mareada y cansada, ¿qué hago?', 1400);
    expect(r.intent).toBe('symptom');
    expect(r.confident).toBe(true);
    expect(r.text).toMatch(/107/);
    expect(r.text).toMatch(/médico/);
    expect(r.text).toMatch(/No tomes más líquido que tu tope/);
    expect(r.text).not.toMatch(/tomá (más )?agua/i);
  });
  it('signos de alarma → 107 / 911 ya, en los dos modos', () => {
    for (const q of ['Me duele el pecho y me falta el aire', 'Mi mamá se desmayó', 'Está confundida y no puede hablar']) {
      expect(detectIntent(q)).toBe('alarm');
      expect(answerLocally(q, actx(0), { foods: [] }).text).toMatch(/107/);
      expect(answerLocally(q, actx(0, { mode: 'standard', plan: null }), { foods: [] }).text).toMatch(/911/);
    }
  });
  it('una pregunta de comida con un síntoma de por medio sigue siendo de comida', () => {
    expect(detectIntent('¿Puedo comer banana si estoy cansada?')).toBe('can_eat');
  });
  it('canEatPhrase sin día: el agua cuenta para los líquidos del día', () => {
    expect(canEatPhrase('agua', plan)!.parts[0].indication).toMatch(/líquidos del día/);
  });
});

describe('Lo urgente en la entrada de voz y en "¿Puede comer esto?"', () => {
  const opts = { mode: 'prescribed' as const, plan, fluidsMl: 1400, hasMeds: true };
  it('alarma, dosis doble y síntomas tienen respuesta propia; una comida no', () => {
    expect(urgentHealthReply('me duele el pecho', opts)!.text).toMatch(/107/);
    expect(urgentHealthReply('¿Tomo dos pastillas juntas?', opts)!.text).toMatch(/no dupliques/i);
    expect(urgentHealthReply('me siento mareada y cansada', opts)!.text).toMatch(/No tomes más líquido que tu tope/);
    expect(urgentHealthReply('¿Puedo comer banana si estoy cansada?', opts)).toBeNull();
    expect(urgentHealthReply('pollo hervido con arroz', opts)).toBeNull();
    expect(urgentHealthReply('comí papas fritas', opts)).toBeNull();
  });
  it('el registro sin conexión no guarda síntomas como comidas, pero sí la comida dicha al lado', () => {
    expect(parseDailyVoiceOrTextLog('me siento mareada y cansada', vctx()).foods).toEqual([]);
    expect(parseDailyVoiceOrTextLog('me duele el pecho', vctx()).foods).toEqual([]);
    expect(parseDailyVoiceOrTextLog('almorcé pollo con arroz y me siento mareada', vctx()).foods.map((f) => f.text)).toEqual(['pollo con arroz']);
    expect(parseDailyVoiceOrTextLog('estoy cansada, comí una manzana', vctx()).foods.map((f) => f.text)).toEqual(['una manzana']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// "Revisá antes de guardar" en Dieta Recetada: cambiar un alimento con el semáforo de la indicación
// ---------------------------------------------------------------------------------------------------------------
import { clinicalSwapCandidates, foodNameOf, swapFoodText } from '../utils/reviewSwap';
import { planVocabulary } from '../services/clinicalTools';

describe('Cambiar un alimento en la revisión (Dieta Recetada)', () => {
  const vocab = planVocabulary(plan);
  it('se conserva la cantidad dicha y sólo cambia el alimento', () => {
    expect(swapFoodText('200 g de pan lactal', 'Pan casero')).toBe('200 g de pan casero');
    expect(swapFoodText('una banana', 'Manzana')).toBe('una manzana');
    expect(swapFoodText('2 rodajas pan lactal', 'Pan casero')).toBe('2 rodajas de pan casero');
    expect(swapFoodText('pan lactal', 'Pan casero')).toBe('pan casero');
    expect(foodNameOf('200 g de pan lactal')).toBe('pan lactal');
  });
  it('el semáforo se recalcula con el alimento nuevo: banana 🔴 → manzana deja de ser 🔴', () => {
    expect(check('una banana').status).toBe('prohibido');
    const nuevo = swapFoodText('una banana', 'Manzana');
    expect(check(nuevo).status).not.toBe('prohibido');
  });
  it('cada opción trae su semáforo; lo que la indicación pide evitar va al final (y la vista pide confirmarlo)', () => {
    const c = clinicalSwapCandidates('banana', plan, [], vocab);
    const banana = c.find((x) => /^banana$/i.test(x.name))!;
    expect(banana.status).toBe('prohibido');
    expect(banana.why).toMatch(/potasio/);
    const idx = c.indexOf(banana);
    expect(c.slice(idx + 1).every((x) => x.status === 'prohibido')).toBe(true);
  });
  it('lo que nombra la indicación aparece primero y en verde', () => {
    const c = clinicalSwapCandidates('arroz', plan, [], vocab);
    expect(c[0].status).toBe('permitido');
    expect(c[0].name.toLowerCase()).toContain('arroz');
    const firstRed = c.findIndex((x) => x.status === 'prohibido');
    if (firstRed >= 0) expect(c.slice(firstRed).every((x) => x.status === 'prohibido')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Lo que no figura en la indicación: nunca se estima con IA; se elige de la indicación o se cargan los valores
// de la etiqueta (y el semáforo lo sigue controlando)
// ---------------------------------------------------------------------------------------------------------------
import { vi } from 'vitest';
import { aiEstimateAllowed, requestFoodEstimate } from '../services/parseLogClient';
import { handleParseLog } from '../../api/parse-log';
import { clinicalQuickFood, quickFoodError } from '../utils/quickFood';

describe('Dieta Recetada: sin estimaciones a ciegas de panadería o restaurante', () => {
  it('la app no ofrece "Estimar con IA" ni le pregunta al servidor', async () => {
    expect(aiEstimateAllowed('prescribed', true)).toBe(false);
    const f = vi.fn() as unknown as typeof fetch;
    expect(await requestFoodEstimate('Torta bombón', 'prescribed', f)).toEqual({ ok: false, reason: 'prescribed_blocked' });
    expect(f).not.toHaveBeenCalled();
  });
  it('y aunque alguien lo pida directo al servidor, lo rechaza sin llamar a la IA', async () => {
    const f = vi.fn() as unknown as typeof fetch;
    const r = await handleParseLog({ estimate: 'Torta bombón', mode: 'prescribed' }, '7.7.7.7', { GEMINI_API_KEY: 'k' }, f);
    expect(r.body).toEqual({ fallback: true, fallbackReason: 'prescribed_blocked' });
    expect(f).not.toHaveBeenCalled();
  });
  it('con los valores de la etiqueta queda registrado con su cantidad y el semáforo no lo aprueba solo', () => {
    const input = { name: 'Torta bombón', amount: 120, unitType: 'g' as const, kcal: 460, protein: 6, carbs: 52, fat: 25 };
    expect(quickFoodError(input)).toBeNull();
    const q = clinicalQuickFood(input);
    expect(q.text).toBe('120 g de torta bombón');
    expect(q.label).toBe('📋 Etiqueta: 460 kcal en 120 g · P 6 g · C 52 g · G 25 g');
    expect(check(q.text).status).not.toBe('permitido');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 📷 Foto de la etiqueta en Dieta Recetada: sólo precarga los valores; el semáforo sigue mandando
// ---------------------------------------------------------------------------------------------------------------
import { keepScanMinerals, scanToInput } from '../utils/quickFood';
import type { FoodDraft } from '../types/nutrition';

describe('Dieta Recetada: la foto de la etiqueta nunca aprueba sola', () => {
  const label = (over: Partial<FoodDraft>): FoodDraft => ({
    name: 'Torta bombón',
    unitType: 'g',
    baseAmount: 100,
    calories: 383,
    protein: 5,
    carbs: 43.3,
    fat: 20.8,
    sodiumMg: 150,
    potassiumMg: 90,
    portions: [{ id: 'p1', label: '1 porción', gramsOrMl: 120 }],
    source: 'ocr',
    ...over,
  });
  it('lo leído queda con su cantidad, sodio y potasio a la vista, y el semáforo no lo aprueba', () => {
    const { input, read } = scanToInput(label({}), 'una porción de torta bombón', 'Torta bombón');
    expect(read).toBe(true);
    const q = clinicalQuickFood(input);
    expect(q.text).toBe('120 g de torta bombón');
    expect(q.label).toBe('📋 Etiqueta: 460 kcal en 120 g · P 6 g · C 52 g · G 25 g · Sodio 180 mg · Potasio 108 mg');
    expect(check(q.text).status).not.toBe('permitido');
  });
  it('si lo fotografiado es algo que el médico indicó evitar, sigue en rojo', () => {
    expect(check('una banana').status).toBe('prohibido');
    const { input } = scanToInput(label({ name: 'Banana', calories: 89, protein: 1.1, carbs: 22.8, fat: 0.3, sodiumMg: 1, potassiumMg: 358, portions: [] }), 'una banana', 'Banana');
    const q = clinicalQuickFood(input);
    expect(q.text).toMatch(/de banana$/);
    expect(check(q.text).status).toBe('prohibido');
  });
  it('al corregir los gramos a mano, el sodio y el potasio se recalculan (no quedan los de la foto)', () => {
    const scan = scanToInput(label({}), 'una porción de torta bombón', 'Torta bombón').input;
    const q = clinicalQuickFood(keepScanMinerals(scan, { ...scan, amount: 60, kcal: 230, protein: 3, carbs: 26, fat: 12.5 }));
    expect(q.label).toBe('📋 Etiqueta: 230 kcal en 60 g · P 3 g · C 26 g · G 12.5 g · Sodio 90 mg · Potasio 54 mg');
  });
  it('una foto ilegible no inventa valores: hay que cargarlos de la etiqueta', () => {
    const r = scanToInput(label({ calories: 0, protein: 0, carbs: 0, fat: 0, sodiumMg: undefined, potassiumMg: undefined }), 'torta bombón', 'Torta bombón');
    expect(r.read).toBe(false);
    expect(quickFoodError(r.input)).toMatch(/obligatorias/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Dieta Recetada: ninguna comida dicha se pierde (el semáforo la evalúa) y la estimación ciega sigue bloqueada
// ---------------------------------------------------------------------------------------------------------------
import { estimatePhrase } from '../services/parseLogClient';

describe('Dieta Recetada: "cené 4 triples de verdura y una porción de tarta de pollo"', () => {
  const FRASE = 'Merendé una porcion de tarta bombon y cené 4 triples de verdura y una porcion de tarta de pollo';
  const none: SemanticParse = { meals: [], liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null }, engine: 'gemini' };
  const meal = (slot: 'merienda' | 'cena', base: string, quantity = 1) => ({ slot, displayName: base, baseFoodQuery: base, baseCategory: null, quantity, unit: quantity === 1 ? 'porcion' : 'unidad', explicitGrams: null, components: [] });
  it('si la IA omite la tarta de pollo, se recupera y pasa por el semáforo como cualquier otra', () => {
    const log = voiceLogFromSemantic({ ...none, meals: [meal('merienda', 'tarta bombón'), meal('cena', 'triple de verdura', 4)] }, vctx(), FRASE);
    const texts = log.foods.map((f) => f.text);
    expect(texts.filter((t) => /tarta de pollo/i.test(t))).toHaveLength(1);
    expect(texts.filter((t) => /triple/i.test(t))).toHaveLength(1);
    for (const t of texts) expect(check(t)).toBeTruthy();
  });
  it('sin la frase o con la IA vacía no se agrega nada (no se completa con palabras clave)', () => {
    expect(voiceLogFromSemantic({ ...none, meals: [meal('cena', 'triple de verdura', 4)] }, vctx()).foods).toHaveLength(1);
    expect(voiceLogFromSemantic(none, vctx(), FRASE).foods).toEqual([]);
  });
  it('la estimación ciega sigue bloqueada aunque el servidor no tenga claves o la frase traiga notas', async () => {
    const f = vi.fn() as unknown as typeof fetch;
    const r = await handleParseLog({ estimate: 'Sánguche de miga triple (de Triples de verdura)', mode: 'prescribed' }, '7.7.7.8', {}, f);
    expect(r.body).toEqual({ fallback: true, fallbackReason: 'prescribed_blocked' });
    expect(await requestFoodEstimate(estimatePhrase('Sánguche de miga triple (de Triples de verdura)'), 'prescribed', f)).toEqual({ ok: false, reason: 'prescribed_blocked' });
    expect(f).not.toHaveBeenCalled();
  });
});
