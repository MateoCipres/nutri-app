import { db } from '../db/database';
import type { ClinicalExtra, Medication, MedicationLog, MedicationStatus, NutritionistPlan, PlanDay, PlanDish, ToleranceLog, WeightLog, WellbeingLog } from '../types/nutrition';
import { balanceHistory } from './dayBalance';
import { shiftDateKey, toDateKey } from '../utils/helpers';

/** Ventana de aviso: hasta 2 h después del horario programado. */
export const MED_WINDOW_MIN = 120;

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export type ScheduleStatus = 'pendiente' | MedicationStatus;

export interface ScheduleItem {
  medication: Medication;
  time: string;
  status: ScheduleStatus;
  takenAt?: string;
  /** Ya pasó el horario y sigue pendiente. */
  late: boolean;
}

/** Horarios limpios: HH:mm válidos, sin repetir y ordenados. */
export function normalizeTimes(times: string[]): string[] {
  return [...new Set(times.map((t) => t.trim()).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))].sort();
}

/** "Medicación de Hoy": todas las tomas del día de los medicamentos activos, ordenadas por horario. */
export function daySchedule(meds: Medication[], logs: MedicationLog[], date: string, nowMin: number, today = toDateKey()): ScheduleItem[] {
  const items: ScheduleItem[] = [];
  for (const m of meds) {
    if (!m.active || m.id == null) continue;
    for (const time of normalizeTimes(m.times)) {
      const log = logs.find((l) => l.medicationId === m.id && l.date === date && l.time === time);
      const status: ScheduleStatus = log?.status ?? 'pendiente';
      const late = status === 'pendiente' && (date < today || (date === today && nowMin >= toMin(time)));
      items.push({ medication: m, time, status, ...(log?.takenAt ? { takenAt: log.takenAt } : {}), late });
    }
  }
  return items.sort((a, b) => a.time.localeCompare(b.time) || a.medication.name.localeCompare(b.medication.name));
}

/** Tomas pendientes que corresponde avisar ahora (dentro de las 2 h posteriores y con aviso activo). */
export function dueMedicationAlerts(items: ScheduleItem[], nowMin: number): ScheduleItem[] {
  return items.filter((i) => i.status === 'pendiente' && i.medication.notify && nowMin >= toMin(i.time) && nowMin - toMin(i.time) <= MED_WINDOW_MIN);
}

/**
 * Marca una toma (Tomado / Omitido) o la vuelve a Pendiente (status null), en una transacción.
 * El índice único [medicationId+date+time] garantiza un solo registro por toma aunque se toque dos veces seguidas.
 */
export async function setMedicationStatus(medicationId: number, date: string, time: string, status: MedicationStatus | null, takenAt?: string): Promise<void> {
  await db.transaction('rw', db.medicationLogs, async () => {
    const existing = await db.medicationLogs.where('[medicationId+date+time]').equals([medicationId, date, time]).first();
    if (status == null) {
      if (existing?.id != null) await db.medicationLogs.delete(existing.id);
      return;
    }
    const row: MedicationLog = {
      medicationId,
      date,
      time,
      status,
      ...(status === 'tomado' && takenAt ? { takenAt } : {}),
      updatedAt: Date.now(),
    };
    if (existing?.id != null) await db.medicationLogs.put({ ...row, id: existing.id });
    else await db.medicationLogs.add(row);
  });
}

/** Guarda (alta o edición) un medicamento con horarios normalizados. */
export async function saveMedication(med: Omit<Medication, 'createdAt'> & { createdAt?: number }): Promise<number> {
  const clean: Medication = {
    ...med,
    name: med.name.trim(),
    dose: med.dose.trim(),
    instructions: med.instructions?.trim() || undefined,
    times: normalizeTimes(med.times),
    createdAt: med.createdAt ?? Date.now(),
  };
  if (!clean.name) throw new Error('Poné el nombre del medicamento.');
  if (!clean.times.length) throw new Error('Agregá al menos un horario.');
  return db.medications.put(clean) as Promise<number>;
}

// ---------------------------------------------------------------------------
// Cumplimiento y resumen para el profesional
// ---------------------------------------------------------------------------

const dayOf = (ms: number) => toDateKey(new Date(ms));

/** % de tomas hechas sobre las programadas (desde que se cargó cada medicamento; hoy, sólo las que ya pasaron). */
export function medicationCompliance(meds: Medication[], logs: MedicationLog[], from: string, to: string, today: string, nowMin: number) {
  let scheduled = 0;
  let taken = 0;
  let skipped = 0;
  for (let d = from; d <= to; d = shiftDateKey(d, 1)) {
    for (const m of meds) {
      if (!m.active || m.id == null || dayOf(m.createdAt) > d) continue;
      for (const t of normalizeTimes(m.times)) {
        if (d === today && toMin(t) > nowMin) continue;
        if (d > today) continue;
        scheduled++;
        const log = logs.find((l) => l.medicationId === m.id && l.date === d && l.time === t);
        if (log?.status === 'tomado') taken++;
        else if (log?.status === 'omitido') skipped++;
      }
    }
  }
  return { scheduled, taken, skipped, pct: scheduled ? Math.round((taken / scheduled) * 100) : null };
}

/** % de comidas del plan marcadas como comidas, sobre los días con menú generado. */
export function dietCompliance(days: PlanDay[], from: string, to: string) {
  const inRange = days.filter((d) => d.date >= from && d.date <= to);
  // La colación (opcional) suma sólo si se comió; salteada ("Hoy no hice colación") no cuenta.
  const counted = (x: PlanDish) => !x.skipped && (!x.optional || !!x.eatenAt);
  const total = inRange.reduce((a, d) => a + d.dishes.filter(counted).length, 0);
  const eaten = inRange.reduce((a, d) => a + d.dishes.filter((x) => counted(x) && x.eatenAt).length, 0);
  return { total, eaten, pct: total ? Math.round((eaten / total) * 100) : null };
}

export const FEELING_LABELS: Record<WellbeingLog['feeling'], string> = { bien: 'Bien', cansancio: 'Cansancio', molestia: 'Molestia digestiva' };

const fmtDate = (key: string) => key.split('-').reverse().slice(0, 2).join('/');
const kg = (n: number) => n.toFixed(1).replace('.', ',');

export interface SummaryInput {
  days: number;
  today: string;
  nowMin: number;
  plan: NutritionistPlan | null;
  planDays: PlanDay[];
  meds: Medication[];
  medLogs: MedicationLog[];
  weights: WeightLog[];
  wellbeing: WellbeingLog[];
  /** "No cayó bien / Náuseas / Acidez" por comida (v11.1). */
  tolerance?: ToleranceLog[];
  /** Alimentos y comidas cargadas a mano (v11.6). */
  extras?: ClinicalExtra[];
}

const EXTRA_STATUS: Record<ClinicalExtra['status'], string> = {
  permitido: 'permitido',
  procesamiento: 'con procesamiento',
  moderacion: 'con moderación',
  prohibido: 'en "Limitar o evitar"',
  'no-figura': 'no figura en la guía',
};
const BALANCE_EMOJI = { dentro: '🟢', limite: '🟠', 'fuera-guia': '🟡', exceso: '🔴' } as const;

const SYMPTOM_TEXT: Record<ToleranceLog['symptom'], string> = { 'no-cayo-bien': 'No cayó bien', nauseas: 'Náuseas', acidez: 'Acidez' };

/** Cumplimiento de cada medicamento en cada horario ("Enalapril 08:00: 6 de 7 (86 %)"). */
export function medicationComplianceByTime(meds: Medication[], logs: MedicationLog[], from: string, to: string, today: string, nowMin: number) {
  const out: { name: string; time: string; taken: number; scheduled: number; pct: number | null }[] = [];
  for (const m of meds) {
    if (!m.active || m.id == null) continue;
    for (const t of normalizeTimes(m.times)) {
      const c = medicationCompliance([{ ...m, times: [t] }], logs, from, to, today, nowMin);
      out.push({ name: m.name, time: t, taken: c.taken, scheduled: c.scheduled, pct: c.pct });
    }
  }
  return out;
}

/** Resumen en texto plano para compartir con el médico o nutricionista. */
export function buildClinicalSummary(i: SummaryInput): string {
  const from = shiftDateKey(i.today, -(i.days - 1));
  const diet = dietCompliance(i.planDays, from, i.today);
  const meds = medicationCompliance(i.meds, i.medLogs, from, i.today, i.today, i.nowMin);
  const lines: string[] = [];
  lines.push(`Resumen KCALA · últimos ${i.days} días (${fmtDate(from)} al ${fmtDate(i.today)})`);
  if (i.plan) lines.push(`Plan: ${i.plan.name}${i.plan.diagnosis ? ` · ${i.plan.diagnosis}` : ''}`);
  lines.push('');
  lines.push(`Cumplimiento de la dieta: ${diet.pct == null ? 'sin registros' : `${diet.pct}% (${diet.eaten} de ${diet.total} comidas)`}`);
  lines.push(
    `Cumplimiento de la medicación: ${meds.pct == null ? 'sin tomas programadas' : `${meds.pct}% (${meds.taken} de ${meds.scheduled} tomas${meds.skipped ? `, ${meds.skipped} omitidas` : ''})`}`,
  );
  const byTime = medicationComplianceByTime(i.meds, i.medLogs, from, i.today, i.today, i.nowMin).filter((x) => x.scheduled > 0);
  if (byTime.length) {
    lines.push('Medicación por horario:');
    for (const x of byTime) lines.push(`• ${x.name} ${x.time}: ${x.taken} de ${x.scheduled} (${x.pct}%)`);
  }
  // Balance diario: lo comido contra los topes del médico, día por día.
  if (i.plan) {
    const hist = balanceHistory(i.plan, i.planDays, i.extras ?? [], from, i.today, i.today);
    lines.push('');
    if (hist.length) {
      const n = (st: keyof typeof BALANCE_EMOJI) => hist.filter((h) => h.status === st).length;
      lines.push(`Balance diario (lo comido vs. límites del médico): ${n('dentro') + n('limite')} de ${hist.length} días dentro de lo indicado (${n('limite')} al límite) · ${n('exceso')} con exceso · ${n('fuera-guia')} con alimentos fuera de la guía`);
      for (const h of hist.filter((h) => h.issues.length)) lines.push(`• ${fmtDate(h.date)} ${BALANCE_EMOJI[h.status]} ${h.issues.join(' · ')}`);
    } else lines.push('Balance diario: sin comidas registradas en el período.');
    const extras = (i.extras ?? []).filter((x) => x.date >= from && x.date <= i.today && !x.planned).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    if (extras.length) {
      lines.push(`Alimentos cargados fuera del plan: ${extras.length}`);
      for (const x of extras) lines.push(`• ${fmtDate(x.date)} ${x.mealLabel.replace(/\s*\(.*\)/, '')}: ${x.text} (${EXTRA_STATUS[x.status]})`);
    }
  }
  const tol = (i.tolerance ?? []).filter((x) => x.date >= from && x.date <= i.today).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  lines.push('');
  if (tol.length) {
    lines.push(`Tolerancia (comidas que cayeron mal): ${tol.length}`);
    for (const x of tol) lines.push(`• ${fmtDate(x.date)} ${x.mealLabel}${x.dishName ? ` — ${x.dishName}` : ''}: ${SYMPTOM_TEXT[x.symptom]}${x.note ? ` (${x.note})` : ''}`);
  } else lines.push('Tolerancia: sin malestar registrado en las comidas.');
  const activeMeds = i.meds.filter((m) => m.active);
  if (activeMeds.length) {
    lines.push('');
    lines.push('Medicación indicada:');
    for (const m of activeMeds) {
      const mLogs = i.medLogs.filter((l) => l.medicationId === m.id && l.date >= from && l.date <= i.today);
      const missed = mLogs.filter((l) => l.status === 'omitido').map((l) => `${fmtDate(l.date)} ${l.time}`);
      lines.push(`• ${m.name} — ${m.dose} (${normalizeTimes(m.times).join(', ')})${missed.length ? ` · omitida: ${missed.join('; ')}` : ''}`);
    }
  }
  const w = i.weights.filter((x) => x.date >= from && x.date <= i.today).sort((a, b) => a.date.localeCompare(b.date));
  lines.push('');
  if (w.length >= 2) {
    const diff = w.at(-1)!.weightKg - w[0].weightKg;
    lines.push(`Peso: ${kg(w[0].weightKg)} kg (${fmtDate(w[0].date)}) → ${kg(w.at(-1)!.weightKg)} kg (${fmtDate(w.at(-1)!.date)}), ${diff > 0 ? '+' : ''}${kg(diff)} kg`);
  } else if (w.length === 1) lines.push(`Peso: ${kg(w[0].weightKg)} kg (${fmtDate(w[0].date)})`);
  else lines.push('Peso: sin registros en el período');
  const wb = i.wellbeing.filter((x) => x.date >= from && x.date <= i.today).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  if (wb.length) {
    const count = (f: WellbeingLog['feeling']) => wb.filter((x) => x.feeling === f).length;
    lines.push(`Bienestar: ${(['bien', 'cansancio', 'molestia'] as const).map((f) => `${FEELING_LABELS[f]} ${count(f)}`).join(' · ')}`);
    for (const x of wb.filter((x) => x.note)) lines.push(`  ${fmtDate(x.date)} (${FEELING_LABELS[x.feeling]}): ${x.note}`);
  }
  lines.push('');
  lines.push('KCALA organiza las indicaciones cargadas del profesional; no reemplaza la consulta médica.');
  return lines.join('\n');
}
