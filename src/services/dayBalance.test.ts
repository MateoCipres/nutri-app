import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { parsePrescription, effectiveMeals } from './planGenerator';
import { canEatPhrase } from './clinicalTools';
import { fuzzyMatchFood, correctWords, COMMON_FOODS } from './fuzzyFood';
import { checkPhraseForDay, dailyLimits, dayBalance, dayItems, balanceHistory, balanceIssues } from './dayBalance';
import { answerQuestion, isQuestion, parseDailyVoiceOrTextLog, questionFood, voiceLiquidsMl, voiceLogFromSemantic } from './voiceLog';
import { moodSummary } from '../utils/llmGrounding';
import { buildClinicalSummary } from './medications';
import { addClinicalExtra, saveDayBalance } from '../hooks/useClinical';
import { GUIDE_RESPONSE } from './__fixtures__/renalGuide';
import type { ClinicalExtra, Medication, NutritionistPlan, PlanDay, PlanDish } from '../types/nutrition';

/** Guía renal + frutas "hasta 1 por vez y 2 por día" (con durazno) + "hasta 2 porciones de carne por día". */
const { plan: base } = parsePrescription({
  ...GUIDE_RESPONSE,
  reglasGenerales: [...GUIDE_RESPONSE.reglasGenerales, 'Carne, pollo o pescado: hasta 2 porciones por día.'],
  guiaPorGrupos: GUIDE_RESPONSE.guiaPorGrupos.map((g) =>
    g.grupo === 'Frutas' ? { ...g, mejorEleccion: [...g.mejorEleccion, 'durazno'], conModeracion: [{ alimento: 'frutas', condicion: 'hasta 1 por vez y 2 por día' }] } : g,
  ),
});
const plan: NutritionistPlan = { ...base, id: 1 };
const meals = effectiveMeals(plan);

const dish = (mealId: string, mealLabel: string, foods: [string, PlanDish['items'][number]['group']][], eaten = true): PlanDish => ({
  mealId,
  mealLabel,
  time: '12:00',
  name: foods.map((f) => f[0]).join(' con '),
  items: foods.map(([food, group]) => ({ group, label: group, food })),
  tip: '',
  seed: 0,
  ...(eaten ? { eatenAt: '2026-12-05T12:00:00' } : {}),
});
const extra = (text: string, mealLabel = 'Merienda', date = '2026-12-05', planned = false): ClinicalExtra => ({ date, mealId: 'm3', mealLabel, text, status: 'no-figura', createdAt: 1, ...(planned ? { planned } : {}) });

describe('Tipeo: fuzzyMatchFood y corrección de frases', () => {
  it('entiende "vanana", "durazn", "arros" y "losartan"', () => {
    expect(fuzzyMatchFood('vanana', COMMON_FOODS)?.match).toBe('banana');
    expect(fuzzyMatchFood('durazn', COMMON_FOODS)).toMatchObject({ match: 'durazno', kind: 'prefijo' });
    expect(fuzzyMatchFood('arros', COMMON_FOODS)?.match).toBe('arroz');
    expect(fuzzyMatchFood('losartan', ['Losartán', 'Enalapril'])).toMatchObject({ match: 'losartan', kind: 'exacta' });
    expect(fuzzyMatchFood('lozartan', ['Losartán', 'Enalapril'])?.match).toBe('losartan');
    expect(fuzzyMatchFood('xyz', COMMON_FOODS)).toBeNull();
  });
  it('el semáforo dice qué entendió', () => {
    const r = canEatPhrase('arros con poyo', plan)!;
    expect(r.parts.map((p) => p.label.toLowerCase())).toEqual(expect.arrayContaining([expect.stringMatching(/arroz/), expect.stringMatching(/pollo/)]));
    expect(r.parts.some((p) => /Entendí:/.test(p.understood ?? ''))).toBe(true);
    expect(correctWords('vananas', COMMON_FOODS).text).toBe('bananas');
  });
});

describe('Balance acumulativo del día', () => {
  it('lee los topes escritos por el médico', () => {
    const l = dailyLimits(plan);
    expect(l.get('fruta')).toMatchObject({ perDay: 2, perServing: 1 });
    expect(l.get('proteina')?.perDay).toBe(2);
  });
  it('2 comidas permitidas no superan; la 3ra supera y lo dice', () => {
    const two = [dish('m2', 'Almuerzo', [['pollo sin piel', 'proteina'], ['arroz blanco', 'cereal']]), dish('m4', 'Cena', [['pescado', 'proteina']])];
    const b2 = dayBalance(plan, dayItems(plan, two, []), { scope: 'comido' });
    expect(b2.status).not.toBe('exceso');
    expect(b2.rubros.find((r) => r.id === 'proteina')?.level).toBe('full');
    expect(b2.title).toMatch(/Ya cubriste tu cupo diario de proteínas/i);
    const three = [...two, dish('m3', 'Merienda', [['huevo', 'huevo']])];
    const b3 = dayBalance(plan, dayItems(plan, three, []), { scope: 'comido' });
    expect(b3.status).toBe('exceso');
    expect(b3.title).toMatch(/^⚠️ Atención: la suma de las comidas de hoy supera el límite diario de proteínas indicado por el médico/);
    expect(balanceIssues(b3).join(' ')).toMatch(/Merienda: huevo/);
  });
  it('"dos duraznos" supera lo indicado por vez; "pollo" a la tarde después del almuerzo y la cena', () => {
    const r = checkPhraseForDay('dos duraznos', plan, [])!;
    expect(r.parts[0].qty).toBe(2);
    expect(r.parts[0].status).toBe('moderacion');
    expect(r.parts[0].extra.join(' ')).toMatch(/hasta 1 por vez/);
    const today = dayItems(plan, [dish('m1', 'Desayuno', [['pollo sin piel', 'proteina']]), dish('m2', 'Almuerzo', [['pollo sin piel', 'proteina']])], []);
    const p = checkPhraseForDay('pollo', plan, today)!;
    expect(p.status).toBe('moderacion');
    expect(p.parts[0].extra.join(' ')).toMatch(/Ya registraste hoy: Desayuno: pollo sin piel; Almuerzo: pollo sin piel.*serían 3 de 2/);
  });
  it('lo cargado fuera del plan (Tutucas, Ensure) cuenta y llega al resumen del médico', () => {
    const planDays: PlanDay[] = [{ planId: 1, date: '2026-12-04', dishes: [dish('m2', 'Almuerzo', [['pollo sin piel', 'proteina']])] } as PlanDay];
    const extras = [extra('Tutucas', 'Merienda', '2026-12-04'), extra('Ensure', 'Colación', '2026-12-04')];
    const h = balanceHistory(plan, planDays, extras, '2026-11-28', '2026-12-05', '2026-12-05');
    expect(h).toHaveLength(1);
    expect(['fuera-guia', 'exceso']).toContain(h[0].status);
    const s = buildClinicalSummary({ today: '2026-12-05', nowMin: 600, days: 7, plan, planDays, meds: [], medLogs: [], weights: [], wellbeing: [], tolerance: [], extras });
    expect(s).toMatch(/Balance diario/);
    expect(s).toMatch(/Alimentos cargados fuera del plan: 2/);
    expect(s).toMatch(/04\/12 Merienda: Tutucas/);
    expect(s).toMatch(/04\/12 Colación: Ensure/);
  });
});

describe('Guardado del día en Dexie (sin tocar lo anterior)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
  it('saveDayBalance guarda el estado del día y lo libre va a clinicalExtras', async () => {
    const id = await db.planDays.add({ planId: 1, date: '2026-12-05', dishes: [dish('m2', 'Almuerzo', [['pollo sin piel', 'proteina']])] } as PlanDay);
    await saveDayBalance('2026-12-05', 'exceso', ['Proteínas: Merienda: huevo']);
    const day = await db.planDays.get(id);
    expect(day?.balance).toMatchObject({ status: 'exceso', issues: ['Proteínas: Merienda: huevo'] });
    expect(day?.dishes).toHaveLength(1);
    await addClinicalExtra({ date: '2026-12-05', mealId: 'm3', mealLabel: 'Merienda', text: ' Tutucas ', status: 'no-figura' });
    expect((await db.clinicalExtras.toArray()).map((e) => e.text)).toEqual(['Tutucas']);
  });
});

const MEDS = [{ id: 7, name: 'Losartán 50 mg', dose: '50 mg', times: ['08:00', '20:00'], active: true, notify: false, createdAt: 1 } as Medication];

describe('Registro por voz o texto (1ra y 3ra persona)', () => {
  const ctx = { plan, meals, meds: MEDS, date: '2026-12-05', now: '18:00' };
  it('la frase completa: desayuno, merienda, 800 ml y Losartán', () => {
    const log = parseDailyVoiceOrTextLog('Hoy desayunó té con galletitas sin sal, merendó una manzana, tomó medio litro de agua, tres mates y tomó el Losartán', ctx);
    expect(log.foods).toEqual([
      { mealId: 'm1', mealLabel: 'Desayuno', text: 'te con galletitas sin sal' },
      { mealId: 'm3', mealLabel: 'Merienda', text: 'una manzana' },
    ]);
    // v12.1: la taza de té del desayuno también cuenta como líquido (200 ml estimados, se puede quitar al confirmar).
    expect(voiceLiquidsMl(log)).toBe(1000);
    expect(log.liquids.map((l) => l.kind)).toEqual(['te', 'agua', 'mate']);
    expect(log.liquids[0].text).toBe('Té (1 taza estimada)');
    expect(log.meds).toEqual([{ medicationId: 7, name: 'Losartán 50 mg', time: '08:00' }]);
  });
  it('primera persona, sin momento → la comida pendiente más cercana; "lozartan" con error', () => {
    const log = parseDailyVoiceOrTextLog('almorcé pollo con arroz. me tomé el lozartan', { ...ctx, now: '13:00' });
    expect(log.foods[0]).toMatchObject({ mealLabel: 'Almuerzo', text: 'pollo con arroz' });
    expect(log.meds[0]?.medicationId).toBe(7);
    expect(parseDailyVoiceOrTextLog('comí una pera', { ...ctx, now: '17:30' }).foods[0].mealLabel).toBe('Merienda');
  });
  it('una gaseosa cola con cantidad se marca 🔴', () => {
    const log = parseDailyVoiceOrTextLog('tomó un vaso de gaseosa cola', ctx);
    expect(log.liquids[0]).toMatchObject({ ml: 200, status: 'prohibido' });
  });
});

describe('Preguntas: cantidad indicada + cupo de hoy, sin guardar nada', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
  it('"¿Puede comer dos duraznos?" y "¿Cuánto pollo puede comer?"', async () => {
    expect(isQuestion('¿Puede comer dos duraznos?')).toBe(true);
    expect(isQuestion('Cuánto pollo puede comer')).toBe(true);
    expect(isQuestion('Hoy desayunó té')).toBe(false);
    expect(questionFood('¿Cuánto pollo puede comer hoy?')).toBe('pollo');
    const d = answerQuestion('¿Puede comer dos duraznos?', plan, [])!;
    expect(d.answers[0].portion).toMatch(/1 por vez/);
    expect(d.answers[0].warnings.join(' ')).toMatch(/más de lo indicado/);
    expect(d.speech).toMatch(/durazno/i);
    const p = answerQuestion('¿Cuánto pollo puede comer?', plan, [])!;
    expect(p.answers[0].portion).toMatch(/palma de la mano/);
    expect(p.answers[0].today).toMatch(/Hoy todavía no registraste proteínas/);
    const after = dayItems(plan, [dish('m2', 'Almuerzo', [['pollo sin piel', 'proteina']]), dish('m4', 'Cena', [['pescado', 'proteina']])], []);
    expect(answerQuestion('¿Puede comer pollo?', plan, after)!.answers[0].today).toMatch(/ya cubriste/i);
    expect(await db.clinicalExtras.count()).toBe(0);
    expect(await db.waterLogs.count()).toBe(0);
  });
});

describe('Medicación: traba de doble toque y voz sólo si el navegador la trae', () => {
  it('otra toma del mismo remedio marcada hace menos de 10 minutos traba la siguiente', async () => {
    const { medLock } = await import('../components/clinical/Medication');
    const med = { id: 7, name: 'Losartán', dose: '50 mg', times: ['08:00', '20:00'], active: true, notify: false, createdAt: 1 } as Medication;
    const taken = { medication: med, time: '08:00', status: 'tomado' as const, takenAt: '08:05', late: false };
    const next = { medication: med, time: '20:00', status: 'pendiente' as const, late: false };
    expect(medLock(next, [taken, next], 8 * 60 + 10)).toBe('08:05');
    expect(medLock(next, [taken, next], 8 * 60 + 16)).toBeNull();
  });
  it('sin SpeechRecognition no aparece el micrófono: queda "Escribir"', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { VoiceBar } = await import('../components/clinical/DayLog');
    const html = renderToStaticMarkup(createElement(VoiceBar, { plan, date: '2026-12-05' }));
    expect(html).toContain('Escribir lo que comí o pregunto');
    expect(html).not.toContain('Hablar');
  });
});

describe('Auditoría v12.1: lo comido de verdad reemplaza a lo propuesto', () => {
  it('pollo cargado en almuerzo y cena no se suma al pescado/carne que el plan proponía (sin falso exceso)', () => {
    const dishes = [dish('m2', 'Almuerzo', [['pescado', 'proteina'], ['zapallito', 'verdura']], false), dish('m4', 'Cena', [['carne vacuna magra', 'proteina']], false)];
    const extras: ClinicalExtra[] = [
      { ...extra('pollo con arroz', 'Almuerzo'), mealId: 'm2', status: 'permitido' },
      { ...extra('pollo con zapallito', 'Cena'), mealId: 'm4', status: 'permitido' },
    ];
    const items = dayItems(plan, dishes, extras);
    const prot = items.filter((i) => i.group === 'proteina');
    expect(prot.map((i) => i.name.toLowerCase()).join(' ')).not.toMatch(/pescado|vacuna/);
    expect(prot).toHaveLength(2);
    // La verdura propuesta del almuerzo sigue planificada (no se reemplazó nada de otro grupo).
    expect(items.some((i) => i.name === 'zapallito' && !i.eaten)).toBe(true);
    expect(dayBalance(plan, items).rubros.find((r) => r.id === 'proteina')!.level).not.toBe('over');
  });

  it('un tercer pollo sí supera el tope de 2 porciones de carne por día', () => {
    const extras: ClinicalExtra[] = ['m1', 'm2', 'm4'].map((m) => ({ ...extra('pollo', 'X'), mealId: m, status: 'permitido' as const }));
    expect(dayBalance(plan, dayItems(plan, [], extras), { scope: 'comido' }).rubros.find((r) => r.id === 'proteina')!.level).toBe('over');
  });
});

describe('Dieta Recetada con IA (v12.2): se confía en la comprensión y se valida contra la guía', () => {
  const ctx = { plan, meals, meds: MEDS, date: '2026-12-05', now: '18:00' };
  const vitals = { weightKg: null, sleepHours: null, steps: null };
  const jose = {
    engine: 'gemini' as const,
    meals: [],
    liquids: [],
    medications: [{ spokenName: 'este medicamento', taken: true, timeContext: 'ahora' }],
    moodAndSymptoms: { moodLevel: 'regular' as const, energyLevel: null, spokenPhrase: 'se siente más o menos', notes: null },
    activities: [],
    vitals,
  };

  it('"José ahora tomó este medicamento… se siente más o menos": remedio marcado + Ánimo: Regular', () => {
    const log = voiceLogFromSemantic(jose, ctx);
    expect(log.engine).toBe('ia');
    expect(log.meds).toEqual([expect.objectContaining({ medicationId: 7, name: 'Losartán 50 mg' })]);
    expect(moodSummary(log.mood!)).toBe('Ánimo: Regular («se siente más o menos»)');
  });

  it('con varios remedios no se adivina: se elige en la tarjeta (o queda "Medicación tomada")', () => {
    const two = [...MEDS, { ...MEDS[0], id: 8, name: 'Calcitriol' }];
    const log = voiceLogFromSemantic(jose, { ...ctx, meds: two });
    expect(log.meds).toEqual([]);
    expect(log.unnamedMeds).toEqual(['este medicamento (ahora)']);
  });

  it('cada componente de un plato pasa por el semáforo de la guía (el texto lleva base + componentes)', () => {
    const log = voiceLogFromSemantic(
      { ...jose, medications: [], moodAndSymptoms: null, meals: [{ slot: 'cena', displayName: 'Hamburguesa con queso', baseFoodQuery: 'medallón de carne de hamburguesa', baseCategory: 'carnes', quantity: 1, unit: 'unidad', explicitGrams: null, components: [{ query: 'queso', grams: 20, category: 'lacteos' }] }] },
      ctx,
    );
    expect(log.foods).toEqual([expect.objectContaining({ mealLabel: 'Cena', text: 'medallón de carne de hamburguesa con queso' })]);
  });
});
