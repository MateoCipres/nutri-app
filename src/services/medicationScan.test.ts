import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { buildClinicalShare } from './clinicalShare';
import { MEDICATION_SCAN_GEMINI_OPTIONS, MEDICATION_SCAN_PROMPT, parseClockTime, parseMedicationScan, saveScannedMedications, suggestTimes } from './medicationScan';
import type { NutritionistPlan } from '../types/nutrition';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

/** Respuesta de Gemini para una receta + 2 cajas (temperatura 0). */
const GEMINI = {
  medicamentos: [
    { nombre: 'Losartán 50 mg', dosis: '1 comprimido', horarios: ['08:00', '20 hs'], frecuencia: '', indicaciones: '' },
    { nombre: 'Omeprazol 20 mg', dosis: '1 cápsula', horarios: [], frecuencia: 'en ayunas', indicaciones: 'En ayunas, 30 minutos antes del desayuno' },
    { nombre: 'Amoxicilina 500 mg', dosis: '', horarios: [], frecuencia: 'cada 8 hs', indicaciones: '' },
    { nombre: 'Levotiroxina 50 mcg', dosis: '1 comprimido', horarios: [], frecuencia: '', indicaciones: 'Separar 2 hs de otros remedios' },
    { nombre: 'Losartán 50 mg', dosis: '1 comprimido', horarios: [], frecuencia: 'cada 12 hs', indicaciones: '' }, // la caja del mismo remedio
    { nombre: '', dosis: '1 comprimido', horarios: ['09:00'] }, // sin nombre: no es un medicamento
    { nombre: 'Atorvastatina 10 mg', dosis: '1 comprimido', horarios: 'a las 22 hs', frecuencia: 'antes de dormir' },
  ],
};

describe('Lectura de recetas y cajas de medicamentos', () => {
  it('la consulta a Gemini es a temperatura 0 y prohíbe inventar', () => {
    expect(MEDICATION_SCAN_GEMINI_OPTIONS.temperature).toBe(0);
    expect(MEDICATION_SCAN_PROMPT).toMatch(/PROHIBIDO inventar/);
    expect(MEDICATION_SCAN_PROMPT).toMatch(/No conviertas frecuencias en horarios/);
  });

  it('copia nombre, dosis y aclaraciones; horarios escritos se respetan; frecuencias dan horarios sugeridos a confirmar', () => {
    const meds = parseMedicationScan(GEMINI);
    expect(meds.map((m) => m.name)).toEqual(['Losartán 50 mg', 'Omeprazol 20 mg', 'Amoxicilina 500 mg', 'Levotiroxina 50 mcg', 'Atorvastatina 10 mg']);
    expect(meds[0]).toEqual({ name: 'Losartán 50 mg', dose: '1 comprimido', times: ['08:00', '20:00'], needsConfirmation: false });
    expect(meds[1]).toMatchObject({ dose: '1 cápsula', times: ['07:00'], frequency: 'en ayunas', notes: 'En ayunas, 30 minutos antes del desayuno', needsConfirmation: true });
    // Sin dosis escrita: queda vacía (no se inventa).
    expect(meds[2]).toMatchObject({ dose: '', times: ['06:00', '14:00', '22:00'], frequency: 'cada 8 hs', needsConfirmation: true });
    // Sin horario ni frecuencia: sin horarios, para que la persona elija.
    expect(meds[3]).toMatchObject({ times: [], notes: 'Separar 2 hs de otros remedios', needsConfirmation: true });
    // "a las 22 hs" escrito en la receta: horario real, no sugerido.
    expect(meds[4]).toMatchObject({ name: 'Atorvastatina 10 mg', times: ['22:00'], frequency: 'antes de dormir', needsConfirmation: false });
  });

  it('horarios sugeridos estándar (editables) para las frecuencias de siempre', () => {
    expect(suggestTimes('cada 12 hs')).toEqual(['08:00', '20:00']);
    expect(suggestTimes('Cada 24 horas')).toEqual(['08:00']);
    expect(suggestTimes('cada 6 h')).toEqual(['00:00', '06:00', '12:00', '18:00']);
    expect(suggestTimes('En ayunas, 30 minutos antes del desayuno')).toEqual(['07:00']);
    expect(suggestTimes('1 vez por día')).toEqual(['08:00']);
    expect(suggestTimes('dos veces al día')).toEqual(['08:00', '20:00']);
    expect(suggestTimes('con el desayuno y la cena')).toEqual(['08:00', '21:00']);
    expect(suggestTimes('antes de dormir')).toEqual(['22:00']);
    expect(suggestTimes('según dolor')).toEqual([]);
    expect(suggestTimes('')).toEqual([]);
  });

  it('entiende horas escritas de varias formas y descarta las inválidas', () => {
    expect(parseClockTime('8')).toBe('08:00');
    expect(parseClockTime('20 hs')).toBe('20:00');
    expect(parseClockTime('8.30')).toBe('08:30');
    expect(parseClockTime('9 pm')).toBe('21:00');
    expect(parseClockTime('24:00')).toBe('00:00');
    expect(parseClockTime('a las 22 hs')).toBe('22:00');
    expect(parseClockTime('25:00')).toBeNull();
    expect(parseClockTime('mañana')).toBeNull();
    expect(parseMedicationScan({ medicamentos: [{ nombre: 'X', horarios: ['99:99', 'tarde'] }] })[0]).toMatchObject({ times: [], needsConfirmation: true });
  });

  it('respuestas vacías o raras no rompen ni inventan', () => {
    expect(parseMedicationScan(null)).toEqual([]);
    expect(parseMedicationScan({ medicamentos: [] })).toEqual([]);
    expect(parseMedicationScan({ texto: 'nada' })).toEqual([]);
    expect(parseMedicationScan([{ name: 'Enalapril 10 mg', dose: '1 comp.', times: ['08:00'] }])).toHaveLength(1);
  });

  it('guardar: suma los nuevos, actualiza el mismo remedio sin duplicarlo ni tocar sus tomas, y se incluyen al compartir el plan', async () => {
    const oldId = (await db.medications.add({ name: 'Losartán 50 mg', dose: '1 comprimido', times: ['09:00'], notify: false, active: true, createdAt: 1 })) as number;
    await db.medicationLogs.add({ medicationId: oldId, date: '2026-12-01', time: '09:00', status: 'tomado', updatedAt: 1 });
    const meds = parseMedicationScan(GEMINI).slice(0, 3);
    await expect(saveScannedMedications(parseMedicationScan(GEMINI))).rejects.toThrow(/Elegí al menos un horario para Levotiroxina/);
    expect(await db.medications.count()).toBe(1);

    const r = await saveScannedMedications(meds, 100);
    expect(r).toEqual({ added: 2, updated: 1 });
    const all = await db.medications.orderBy('createdAt').toArray();
    expect(all.map((m) => [m.name, m.times])).toEqual([
      ['Losartán 50 mg', ['08:00', '20:00']],
      ['Omeprazol 20 mg', ['07:00']],
      ['Amoxicilina 500 mg', ['06:00', '14:00', '22:00']],
    ]);
    expect(all[1].instructions).toBe('En ayunas, 30 minutos antes del desayuno');
    expect(await db.medicationLogs.count()).toBe(1);

    const pkg = buildClinicalShare({ name: 'Plan', prohibited: [], meals: [{ id: 'm1', label: 'Desayuno', components: [{ group: 'lacteo', label: 'Leche', ml: 200 }] }] } as unknown as NutritionistPlan, all);
    expect(pkg.medications.map((m) => m.name)).toEqual(['Losartán 50 mg', 'Omeprazol 20 mg', 'Amoxicilina 500 mg']);
    expect(pkg.medications[1].instructions).toBe('En ayunas, 30 minutos antes del desayuno');
  });
});
