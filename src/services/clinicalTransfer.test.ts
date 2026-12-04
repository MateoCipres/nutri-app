import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { buildClinicalShare, CLINICAL_SHARE_PARAM, decodeClinicalShare } from './clinicalShare';
import { compactShare, importLink, importReceived, makeQr, payloadFromText, planFile, planQr, SHARE_FILE_TEXT, shareCode, sharePlanFile } from './clinicalTransfer';
import { parsePrescription } from './planGenerator';
import { GUIDE_RESPONSE } from './__fixtures__/renalGuide';
import type { Medication, NutritionistPlan } from '../types/nutrition';

/** El mismo decodificador (zxing) que usa el lector de QR de la app cuando el teléfono no trae BarcodeDetector. */
const Z = createRequire(import.meta.url)('html5-qrcode/third_party/zxing-js.umd.js');

/** Dibuja el QR como una foto en escala de grises (4 px por módulo + margen) y lo lee con zxing. */
function readQr(qr: NonNullable<ReturnType<typeof makeQr>>): string {
  const px = 4;
  const side = (qr.size + 8) * px;
  const lum = new Uint8ClampedArray(side * side).fill(255);
  for (let r = 0; r < qr.size; r++)
    for (let c = 0; c < qr.size; c++)
      if (qr.isDark(r, c)) for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) lum[((r + 4) * px + y) * side + (c + 4) * px + x] = 0;
  const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, side, side)));
  const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.QR_CODE]]]);
  return new Z.QRCodeReader().decode(bitmap, hints).getText();
}

const { plan: GUIDE } = parsePrescription(GUIDE_RESPONSE);
const MEDS: Medication[] = [
  { id: 1, name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: true, active: true, createdAt: 1, instructions: 'con el desayuno y la cena' },
  { id: 2, name: 'Furosemida', dose: '40 mg', times: ['09:00'], notify: true, active: true, createdAt: 1 },
  { id: 3, name: 'Carbonato de calcio', dose: '500 mg', times: ['13:00', '21:00'], notify: false, active: true, createdAt: 1, instructions: 'con las comidas' },
];
const PLAN = { ...GUIDE, id: 7, name: 'Plan renal de Rosa', geminiApiKey: 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00' } as NutritionistPlan;
const ORIGIN = 'https://kcala.vercel.app';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.profile.put({ id: 1, appMode: 'estandar' } as never);
});

describe('Código copiado / pegado', () => {
  it('el código, el enlace, el mensaje entero de WhatsApp, el código cortado en renglones y el .json pegado dan el mismo plan', async () => {
    const pkg = buildClinicalShare(PLAN, MEDS);
    const code = await shareCode(pkg);
    expect(code).toMatch(/^[zj][A-Za-z0-9_-]+$/);
    const link = importLink(ORIGIN, code);
    const inputs = [
      code,
      `  ${code}\n`,
      link,
      `Te mando tu plan de KCALA 📋\nTocá este enlace:\n${link}\n¡Gracias!`,
      code.replace(/(.{60})/g, '$1\n'), // algunos teclados pegan con saltos de línea
      `Te mando el plan:\n${code}\nAbrazo`, // el código suelto dentro de un mensaje
      JSON.stringify(pkg, null, 2),
    ];
    for (const text of inputs) {
      const back = await payloadFromText(text);
      expect(back.plan.name).toBe('Plan renal de Rosa');
      expect(back.plan.foodGuide).toEqual(GUIDE.foodGuide);
      expect(back.medications.map((m) => m.name)).toEqual(['Enalapril', 'Furosemida', 'Carbonato de calcio']);
    }
    expect(JSON.stringify(await payloadFromText(code))).not.toMatch(/AIza|apiKey/i);
  });

  it('pegar algo que no es un plan avisa en criollo, sin importar nada', async () => {
    await expect(payloadFromText('')).rejects.toThrow(/No hay ningún código/);
    await expect(payloadFromText('hola, ¿cómo estás?')).rejects.toThrow(/incompleto o dañado/);
    await expect(payloadFromText('{"kind":"otra-cosa"}')).rejects.toThrow(/no es un plan de KCALA/);
    await expect(payloadFromText('{"kind":"kcala-plan')).rejects.toThrow(/incompleto/);
    expect(await db.nutritionistPlans.count()).toBe(0);
  });

  it('importar el código pegado deja el plan activo en Dieta Recetada con su medicación; los pasos de cocina se rearman iguales', async () => {
    const pkg = buildClinicalShare(PLAN, MEDS);
    const r = await importReceived(await payloadFromText(await shareCode(pkg)));
    expect(r).toEqual({ planName: 'Plan renal de Rosa', meds: 3 });
    const [saved] = await db.nutritionistPlans.toArray();
    expect(saved.active).toBe(true);
    expect((await db.profile.get(1))?.appMode).toBe('recetada');
    // El código no lleva los pasos que arma KCALA, pero al guardar quedan idénticos a los del original.
    expect(saved.meals.map((m) => m.cookingSteps)).toEqual(pkg.plan.meals.map((m) => m.cookingSteps));
    expect(saved.meals.every((m) => m.cookingSteps?.length)).toBe(true);
  });

  it('el código compacto es más corto y conserva los pasos que escribió el profesional', async () => {
    const pkg = buildClinicalShare(PLAN, MEDS);
    const withPro = { ...pkg, plan: { ...pkg.plan, meals: pkg.plan.meals.map((m, i) => (i === 0 ? { ...m, cookingSteps: ['Hervir la papa en dos aguas'], cookingStepsSource: 'profesional' as const } : m)) } };
    const compact = compactShare(withPro);
    expect(compact.plan.meals[0].cookingSteps).toEqual(['Hervir la papa en dos aguas']);
    expect(compact.plan.meals.slice(1).every((m) => !m.cookingSteps)).toBe(true);
    const { encodeClinicalShare } = await import('./clinicalShare');
    expect((await shareCode(pkg)).length).toBeLessThan((await encodeClinicalShare(pkg)).length * 0.85);
  });
});

describe('QR y archivo', () => {
  it('el QR del plan renal real (9 grupos + procesamiento + 3 medicamentos) se lee con zxing y trae el enlace que importa el plan', async () => {
    const pkg = buildClinicalShare(PLAN, MEDS);
    const qr = (await planQr(pkg, ORIGIN))!;
    expect(qr).not.toBeNull();
    expect(qr.withoutTolerance).toBe(false);
    expect(qr.size).toBeLessThanOrEqual(177);
    const text = readQr(qr);
    expect(text).toBe(qr.text);
    expect(text.startsWith(`${ORIGIN}/?${CLINICAL_SHARE_PARAM}=`)).toBe(true);
    const back = await decodeClinicalShare(text);
    expect(back.plan.foodGuide).toHaveLength(9);
    expect(back.plan.processingRules).toEqual(GUIDE.processingRules);
    expect(back.medications).toHaveLength(3);
    expect(text).not.toMatch(/AIza/);
  });

  it('un plan corto usa corrección M (más robusta); con un registro de síntomas enorme el QR lo deja afuera y lo avisa', async () => {
    const small = buildClinicalShare({ ...PLAN, foodGuide: undefined, processingRules: undefined, generalRules: undefined, notes: undefined }, []);
    const q1 = (await planQr(small, ORIGIN))!;
    expect(q1.level).toBe('M');
    expect(readQr(q1)).toBe(q1.text);

    const tolerance = Array.from({ length: 200 }, (_, i) => ({
      date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      mealId: `m${(i % 4) + 1}`,
      mealLabel: 'Almuerzo',
      dishName: `Plato número ${i} con verduras hervidas y pollo`,
      symptom: (['no-cayo-bien', 'nauseas', 'acidez'] as const)[i % 3],
      note: `Nota distinta ${i * 7919} sobre cómo cayó`,
      createdAt: i,
    }));
    const big = buildClinicalShare(PLAN, MEDS, tolerance);
    const q2 = (await planQr(big, ORIGIN))!;
    expect(q2.withoutTolerance).toBe(true);
    expect((await decodeClinicalShare(readQr(q2))).tolerance).toEqual([]);
  });

  it('el archivo .json se adjunta con "Abrí KCALA y tocá Importar plan"; sin soporte o al cancelar no rompe nada', async () => {
    const file = planFile(buildClinicalShare(PLAN, MEDS));
    expect(file.name).toBe('plan-kcala-plan-renal-de-rosa.json');
    expect(file.type).toBe('application/json');
    expect(await file.text()).not.toMatch(/AIza/);
    const share = vi.fn(() => Promise.resolve());
    expect(await sharePlanFile(file, { share, canShare: () => true })).toBe('shared');
    expect(share).toHaveBeenCalledWith({ files: [file], text: SHARE_FILE_TEXT });
    expect(SHARE_FILE_TEXT).toBe('Abrí KCALA y tocá Importar plan');
    expect(await sharePlanFile(file, { share, canShare: () => false })).toBe('unsupported');
    expect(await sharePlanFile(file, {})).toBe('unsupported');
    const abort = Object.assign(new Error('cancel'), { name: 'AbortError' });
    expect(await sharePlanFile(file, { share: () => Promise.reject(abort), canShare: () => true })).toBe('cancelled');
  });
});
