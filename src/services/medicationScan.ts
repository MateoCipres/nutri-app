import { db } from '../db/database';
import { normalizeTimes } from './medications';
import type { Medication } from '../types/nutrition';

/**
 * Escáner de recetas y cajas de medicamentos (v11.4).
 * Gemini (temperatura 0) sólo COPIA lo que está escrito: nombre, dosis, frecuencia tal cual, horarios con hora y
 * aclaraciones. Los horarios sugeridos ("cada 12 hs" → 08:00 y 20:00) los arma KCALA con reglas fijas y quedan marcados
 * para confirmar: nada se guarda sin pasar por la revisión editable.
 */

export const MEDICATION_SCAN_GEMINI_OPTIONS = { temperature: 0 } as const;

export const MEDICATION_SCAN_PROMPT = `Sos un transcriptor ESTRICTO de recetas médicas y de cajas o envases de medicamentos (Argentina).
Tu única tarea es copiar lo que está escrito en las imágenes o el PDF. Está PROHIBIDO inventar medicamentos, dosis, horarios,
frecuencias o indicaciones que no figuren. Si un dato no está escrito, dejalo vacío ("" o []).
Devolvé SOLO este JSON:
{
  "medicamentos": [
    {
      "nombre": "nombre comercial y/o droga activa con su concentración, tal como figura (ej. \\"Losartán 50 mg\\")",
      "dosis": "cantidad por toma o presentación si figura (ej. \\"1 comprimido\\"); si no figura, \\"\\"",
      "horarios": ["sólo horas escritas explícitamente, en formato HH:mm de 24 h (ej. \\"08:00\\", \\"20:00\\")"],
      "frecuencia": "la frecuencia copiada tal cual si figura (ej. \\"cada 12 hs\\", \\"1 vez por día\\", \\"en ayunas\\", \\"con el desayuno y la cena\\"); si no, \\"\\"",
      "indicaciones": "aclaraciones de toma copiadas tal cual si figuran (ej. \\"Con el desayuno\\", \\"En ayunas\\", \\"Separar 2 hs de otros remedios\\"); si no, \\"\\""
    }
  ]
}
Reglas:
- Un elemento por medicamento distinto. Si la receta y la caja son del mismo medicamento, uno solo.
- No conviertas frecuencias en horarios: "cada 12 hs" va en "frecuencia" y "horarios" queda [].
- No copies precios, códigos de barras, lotes, vencimientos, nombre del médico ni datos del paciente.
- Si no se lee ningún medicamento, devolvé {"medicamentos": []}.`;

export interface ScannedMedication {
  name: string;
  dose: string;
  times: string[];
  /** Frecuencia copiada de la receta ("cada 12 hs"). */
  frequency?: string;
  /** Aclaraciones de toma ("En ayunas"). */
  notes?: string;
  /** Los horarios los sugirió KCALA (o no hay): hay que confirmarlos en la revisión. */
  needsConfirmation: boolean;
}

const str = (v: unknown, max = 160): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');

/** "8", "8 hs", "8:00", "20.30", "8 am", "9 pm" → HH:mm (o null). */
export function parseClockTime(v: unknown): string | null {
  const t = plain(str(v, 30)).replace(/^(?:a\s+)?(?:las?|la)\s+/, '');
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(?:hs?|horas?)?\.?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(t.replace(/\s+/g, ' '));
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3]?.startsWith('p') && h < 12) h += 12;
  if (m[3]?.startsWith('a') && h === 12) h = 0;
  if (h === 24 && min === 0) h = 0;
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

/** Horarios estándar (editables) para una frecuencia escrita. Vacío si la frecuencia no dice nada reconocible. */
export function suggestTimes(frequency: string): string[] {
  const t = plain(frequency);
  if (!t) return [];
  const every = /cada\s+(\d{1,2})\s*(?:h|hs|hora|horas)\b/.exec(t);
  const n = every ? Number(every[1]) : null;
  if (n === 24) return ['08:00'];
  if (n === 12) return ['08:00', '20:00'];
  if (n === 8) return ['06:00', '14:00', '22:00'];
  if (n === 6) return normalizeTimes(['06:00', '12:00', '18:00', '00:00']);
  const times = /(\d|una|dos|tres|cuatro)\s*(?:vez|veces)\s*(?:al|por|a el)?\s*dia/.exec(t);
  const k = times ? ({ una: 1, dos: 2, tres: 3, cuatro: 4 } as Record<string, number>)[times[1]] ?? Number(times[1]) : null;
  const meals: string[] = [];
  // "En ayunas, antes del desayuno" es UNA toma (la de ayunas), no dos.
  const fasting = /ayunas/.test(t);
  if (fasting) meals.push('07:00');
  if (/desayuno|por la manana|a la manana/.test(t) && !(fasting && /antes del desayuno/.test(t))) meals.push('08:00');
  if (/almuerzo|mediodia/.test(t)) meals.push('13:00');
  if (/merienda/.test(t)) meals.push('17:00');
  if (/cena/.test(t)) meals.push('21:00');
  if (/dormir|acostarse|por la noche|a la noche/.test(t)) meals.push('22:00');
  if (meals.length) return normalizeTimes(meals);
  if (k === 1 || (k == null && /diari|por dia|al dia/.test(t))) return ['08:00'];
  if (k === 2) return ['08:00', '20:00'];
  if (k === 3) return ['06:00', '14:00', '22:00'];
  if (k === 4) return normalizeTimes(['06:00', '12:00', '18:00', '00:00']);
  return [];
}

const medKey = (m: Pick<ScannedMedication, 'name' | 'dose'>) => `${plain(m.name)}|${plain(m.dose)}`;
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/\s*(?:,|;|\by\b)\s*/) : []);

/** Lee la respuesta de Gemini. Nunca agrega datos: lo que no vino queda vacío y, sin horario escrito, se pide confirmar. */
export function parseMedicationScan(raw: unknown): ScannedMedication[] {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(raw) ? raw : Array.isArray(r.medicamentos) ? r.medicamentos : Array.isArray(r.medications) ? r.medications : [];
  const out: ScannedMedication[] = [];
  const seen = new Set<string>();
  for (const item of list.slice(0, 30)) {
    const x = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const name = str(x.nombre ?? x.name, 120);
    if (!name) continue;
    const dose = str(x.dosis ?? x.dose, 120);
    const frequency = str(x.frecuencia ?? x.frequency, 160);
    const notes = str(x.indicaciones ?? x.notes ?? x.instructions, 200);
    const written = normalizeTimes(asArray(x.horarios ?? x.times).map(parseClockTime).filter((t): t is string => !!t));
    const times = written.length ? written : suggestTimes([frequency, notes].filter(Boolean).join(' '));
    const med: ScannedMedication = {
      name,
      dose,
      times,
      ...(frequency ? { frequency } : {}),
      ...(notes ? { notes } : {}),
      needsConfirmation: !written.length,
    };
    const key = medKey(med);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(med);
  }
  return out;
}

/**
 * Guarda los medicamentos revisados: los nuevos se agregan; si ya había uno con el mismo nombre y dosis, se actualizan
 * sus horarios e indicaciones (nunca se borra nada ni se tocan las tomas registradas).
 */
export async function saveScannedMedications(items: Pick<ScannedMedication, 'name' | 'dose' | 'times' | 'notes'>[], now = Date.now()): Promise<{ added: number; updated: number }> {
  const clean = items
    .map((m) => ({ name: m.name.trim(), dose: m.dose.trim(), times: normalizeTimes(m.times), notes: m.notes?.trim() || undefined }))
    .filter((m) => m.name);
  const missing = clean.find((m) => !m.times.length);
  if (missing) throw new Error(`Elegí al menos un horario para ${missing.name}.`);
  return db.transaction('rw', db.medications, async () => {
    const existing = await db.medications.toArray();
    let added = 0;
    let updated = 0;
    for (const m of clean) {
      const same = existing.find((e) => medKey(e) === medKey(m));
      if (same?.id != null) {
        await db.medications.update(same.id, { times: m.times, ...(m.notes ? { instructions: m.notes } : {}), active: true });
        updated++;
      } else {
        const med: Medication = { name: m.name, dose: m.dose, ...(m.notes ? { instructions: m.notes } : {}), times: m.times, notify: true, active: true, createdAt: now };
        await db.medications.add(med);
        added++;
      }
    }
    return { added, updated };
  });
}
