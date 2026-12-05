import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, BellOff, Camera, Check, Pill, Plus, Save, Trash2, Undo2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { MedicationScanSheet } from './MedicationScan';
import { useUndo } from './Undo';
import { db } from '../../db/database';
import { daySchedule, saveMedication, setMedicationStatus, toMin, type ScheduleItem } from '../../services/medications';
import type { Medication } from '../../types/nutrition';
import { currentTimeHHmm, toDateKey } from '../../utils/helpers';

/** Agenda de hoy en vivo (se recalcula cada minuto). */
export function useTodayMedication() {
  const today = toDateKey();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const meds = useLiveQuery(() => db.medications.toArray(), []);
  const logs = useLiveQuery(() => db.medicationLogs.where('date').equals(today).toArray(), [today]);
  if (!meds || !logs) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return { today, nowMin, items: daySchedule(meds, logs, today, nowMin, today) };
}

export const mark = (i: ScheduleItem, status: 'tomado' | 'omitido' | null, date: string) =>
  setMedicationStatus(i.medication.id!, date, i.time, status, status === 'tomado' ? currentTimeHHmm() : undefined);

/** Píldoras arriba de Hoy: tomas ya vencidas que siguen pendientes. Desaparecen al marcarlas. */
export function MedicationPills() {
  const data = useTodayMedication();
  const late = data?.items.filter((i) => i.late) ?? [];
  if (!data || !late.length) return null;
  return (
    <div className="space-y-2">
      {late.map((i) => (
        <div key={`${i.medication.id}-${i.time}`} className="flex items-center gap-2 rounded-full border border-golden/60 bg-surface py-1 pl-3 pr-1 text-sm" role="status">
          <Pill size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate text-cream">
            {i.medication.name} · {i.time}
          </span>
          <button type="button" className="btn-primary min-h-[44px] shrink-0 rounded-full px-3 text-sm" onClick={() => mark(i, 'tomado', data.today)}>
            <Check size={16} strokeWidth={3} /> Tomado
          </button>
        </div>
      ))}
    </div>
  );
}

export const MED_LOCK_MIN = 10;

/**
 * Traba de doble toque: si otra toma del mismo remedio se marcó como tomada hace menos de 10 minutos, no se deja marcar
 * esta (evita anotar la de la noche por tocar dos veces). Devuelve la hora en que se marcó, o null.
 */
export function medLock(item: ScheduleItem, items: ScheduleItem[], nowMin: number): string | null {
  const recent = items.find((o) => o !== item && o.medication.id === item.medication.id && o.status === 'tomado' && o.takenAt && nowMin - toMin(o.takenAt) >= 0 && nowMin - toMin(o.takenAt) < MED_LOCK_MIN);
  return recent?.takenAt ?? null;
}

/** Marca y ofrece "Me equivoqué, deshacer" (vuelve exactamente al estado anterior). */
export function useMarkWithUndo() {
  const offer = useUndo();
  return async (i: ScheduleItem, status: 'tomado' | 'omitido', date: string) => {
    const prev = { status: i.status === 'pendiente' ? null : i.status, takenAt: i.takenAt };
    await mark(i, status, date);
    offer(`${i.medication.name} (${i.time}): ${status === 'tomado' ? 'marcado como tomado' : 'omitido'}.`, () => setMedicationStatus(i.medication.id!, date, i.time, prev.status, prev.takenAt));
  };
}

/**
 * "Medicación de Hoy 💊": lo pendiente, grande, con "✅ Ya lo tomé"; lo ya marcado queda en una línea
 * ("💊 Medicación de hoy: 2/2 tomadas — Ver").
 */
export function MedicationTodayCard({ onManage }: { onManage: () => void }) {
  const data = useTodayMedication();
  const markUndo = useMarkWithUndo();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const { items, today, nowMin } = data;
  const pending = items.filter((i) => i.status === 'pendiente');
  const marked = items.filter((i) => i.status !== 'pendiente');
  const taken = items.filter((i) => i.status === 'tomado').length;
  if (items.length === 0)
    return (
      <section className="card py-4" aria-label="Medicación de Hoy">
        <h2 className="text-base font-bold text-cream">Medicación de Hoy 💊</h2>
        <div className="mt-2 space-y-2">
          <p className="text-sm text-creamMuted">No cargaste medicación. Si tu médico te indicó alguna, sumala para recibir los recordatorios.</p>
          <button type="button" className="btn-secondary w-full" onClick={onManage}>
            <Plus size={18} /> Agregar medicamento
          </button>
        </div>
      </section>
    );
  return (
    <section className="card py-4" aria-label="Medicación de Hoy" data-med-collapsed={pending.length === 0 ? 'true' : 'false'}>
      {pending.length > 0 && (
        <>
          <div className="flex items-center gap-2">
            <h2 className="flex-1 text-base font-bold text-cream">Medicación de Hoy 💊</h2>
            <span className="text-sm text-creamMuted tabular-nums">
              {marked.length}/{items.length}
            </span>
          </div>
          <ul className="kc-enter mt-1 divide-y divide-line">
            {pending.map((i) => {
              const soon = !i.late && toMin(i.time) - nowMin <= 60;
              const lock = medLock(i, items, nowMin);
              return (
                <li key={`${i.medication.id}-${i.time}`} data-med-pending className={`py-3 ${i.late ? '-mx-3 rounded-2xl bg-golden/15 px-3' : ''}`}>
                  <div className="flex items-start gap-3">
                    <span className="w-16 shrink-0 text-xl font-extrabold text-cream tabular-nums">{i.time}</span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-lg font-bold text-cream">{i.medication.name}</p>
                      <p className="text-sm text-creamMuted">{i.medication.dose}</p>
                      {i.medication.instructions && <p className="text-sm text-creamMuted">{i.medication.instructions}</p>}
                      <p className={`mt-1 text-sm font-bold ${i.late ? 'text-accent' : 'text-creamMuted'}`}>{i.late ? 'Pendiente · ya es la hora' : soon ? 'Pendiente · en menos de 1 h' : 'Pendiente'}</p>
                    </div>
                  </div>
                  {lock ? (
                    <p role="status" className="mt-2 rounded-xl bg-surface px-3 py-2 text-sm font-semibold text-cream">
                      🔒 Ya marcaste {i.medication.name} a las {lock}. Para no anotarlo dos veces, esta toma se puede marcar en unos minutos.
                    </p>
                  ) : (
                    <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                      <button type="button" className="btn-primary min-h-[56px] text-lg" onClick={() => void markUndo(i, 'tomado', today)}>
                        ✅ Ya lo tomé
                      </button>
                      <button type="button" className="btn-secondary min-h-[56px] px-4" onClick={() => void markUndo(i, 'omitido', today)}>
                        Omitir
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {marked.length > 0 && (
        <button type="button" aria-expanded={open} className={`flex min-h-[52px] w-full items-center gap-2 text-left text-base font-bold text-cream ${pending.length ? 'mt-2' : ''}`} onClick={() => setOpen((o) => !o)}>
          <span className="min-w-0 flex-1 break-words">
            💊 Medicación de hoy: {taken}/{items.length} {taken === 1 ? 'tomada' : 'tomadas'}
          </span>
          <span className="shrink-0 text-accent underline decoration-dotted underline-offset-4">{open ? 'Ocultar' : 'Ver'}</span>
        </button>
      )}
      {open && marked.length > 0 && (
        <ul className="kc-enter mt-1 divide-y divide-line">
          {marked.map((i) => (
            <li key={`${i.medication.id}-${i.time}`} className="flex flex-wrap items-center gap-2 py-2 opacity-65 transition-opacity duration-300 ease-soft">
              <span className="min-w-0 flex-1 break-words text-sm text-cream">
                <span className="font-bold tabular-nums">{i.time}</span> {i.medication.name} · {i.status === 'tomado' ? `Tomado ✅ ${i.takenAt ?? ''}` : 'Omitido'}
              </span>
              <button type="button" className="inline-flex min-h-[48px] items-center gap-1.5 text-sm font-semibold text-creamMuted" onClick={() => mark(i, null, today)}>
                <Undo2 size={16} /> Deshacer
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Gestor de medicamentos (Perfil): lista y editor. */
export function MedicationManager({ autoOpen = false, onAutoOpened, apiKey }: { autoOpen?: boolean; onAutoOpened?: () => void; apiKey?: string }) {
  const [scanOpen, setScanOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const meds = useLiveQuery(() => db.medications.orderBy('createdAt').toArray(), []);
  const [editing, setEditing] = useState<Medication | 'new' | null>(null);
  // Pedido de alta desde Hoy: se abre una sola vez y se consume.
  useEffect(() => {
    if (!autoOpen) return;
    setEditing('new');
    onAutoOpened?.();
  }, [autoOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = (meds ?? []).filter((m) => m.active);

  return (
    <section className="card space-y-3 p-4" aria-label="Mi medicación">
      <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-creamMuted">
        <Pill size={16} className="text-accent" /> Mi medicación
      </h2>
      {active.length === 0 && <p className="text-sm text-creamMuted">Todavía no cargaste medicamentos.</p>}
      <ul className="divide-y divide-line">
        {active.map((m) => (
          <li key={m.id}>
            <button type="button" className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left" onClick={() => setEditing(m)} aria-label={`Editar ${m.name}`}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-cream">{m.name}</span>
                <span className="block truncate text-xs text-creamMuted tabular-nums">
                  {m.dose} · {m.times.join(', ')}
                </span>
              </span>
              {m.notify ? <Bell size={16} className="shrink-0 text-accent" aria-label="Con aviso" /> : <BellOff size={16} className="shrink-0 text-creamMuted" aria-label="Sin aviso" />}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-secondary w-full" onClick={() => setEditing('new')}>
        <Plus size={18} /> Agregar medicamento
      </button>
      {apiKey && (
        <button type="button" className="btn-secondary w-full" onClick={() => setScanOpen(true)}>
          <Camera size={18} /> Escanear receta o cajas de medicamentos 📷
        </button>
      )}
      {saved && (
        <p role="status" className="rounded-xl bg-golden/15 px-3 py-2 text-sm text-cream">
          {saved}. Se incluyen al compartir el plan con un familiar.
        </p>
      )}
      <MedicationEditor
        value={editing}
        onClose={() => setEditing(null)}
        onScan={
          apiKey
            ? () => {
                setEditing(null);
                setScanOpen(true);
              }
            : undefined
        }
      />
      {apiKey && <MedicationScanSheet open={scanOpen} apiKey={apiKey} onClose={() => setScanOpen(false)} onSaved={setSaved} />}
    </section>
  );
}

function MedicationEditor({ value, onClose, onScan }: { value: Medication | 'new' | null; onClose: () => void; onScan?: () => void }) {
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [instructions, setInstructions] = useState('');
  const [times, setTimes] = useState<string[]>(['08:00']);
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const existing = value && value !== 'new' ? value : null;

  useEffect(() => {
    if (!value) return;
    setName(existing?.name ?? '');
    setDose(existing?.dose ?? '');
    setInstructions(existing?.instructions ?? '');
    setTimes(existing?.times.length ? [...existing.times] : ['08:00']);
    setNotify(existing?.notify ?? true);
    setError(null);
    setConfirmDelete(false);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      await saveMedication({ ...(existing ?? {}), name, dose, instructions, times, notify, active: true });
      if (notify && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          /* sin permiso: quedan las píldoras en Hoy */
        }
      }
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove() {
    if (!existing?.id) return;
    // Se desactiva (no se borra) para conservar el historial de tomas del resumen.
    await db.medications.update(existing.id, { active: false });
    onClose();
  }

  return (
    <BottomSheet
      open={!!value}
      title={existing ? 'Editar medicamento' : 'Nuevo medicamento'}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          {existing && (
            <button type="button" aria-label="Quitar medicamento" className="btn-secondary w-12 shrink-0 px-0" onClick={() => (confirmDelete ? remove() : setConfirmDelete(true))}>
              {confirmDelete ? <Check size={18} /> : <Trash2 size={18} />}
            </button>
          )}
          <button type="button" className="btn-primary flex-1" onClick={save}>
            <Save size={18} /> Guardar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {confirmDelete && <p className="text-sm text-cream">Tocá ✓ otra vez para quitarlo. Su historial de tomas se conserva.</p>}
        {!existing && onScan && (
          <button type="button" className="btn-primary min-h-[56px] w-full" onClick={onScan}>
            <Camera size={20} /> Escanear receta o cajas de medicamentos 📷
          </button>
        )}
        <label className="block">
          <span className="field-label">Nombre</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Enalapril" />
        </label>
        <label className="block">
          <span className="field-label">Dosis</span>
          <input className="field" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="Ej. 1 comprimido de 10 mg" />
        </label>
        <label className="block">
          <span className="field-label">Indicaciones (opcional)</span>
          <input className="field" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Ej. En ayunas, con un vaso de agua" />
        </label>
        <fieldset>
          <legend className="field-label">Horarios del día</legend>
          <div className="flex flex-wrap gap-2">
            {times.map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                <input
                  type="time"
                  aria-label={`Horario ${i + 1}`}
                  className="field w-[112px] px-2"
                  value={t}
                  onChange={(e) => setTimes(times.map((x, k) => (k === i ? e.target.value : x)))}
                />
                {times.length > 1 && (
                  <button type="button" aria-label={`Quitar horario ${t}`} className="flex h-11 w-9 items-center justify-center text-creamMuted" onClick={() => setTimes(times.filter((_, k) => k !== i))}>
                    <X size={16} />
                  </button>
                )}
              </span>
            ))}
            <button type="button" className="btn-secondary min-h-[48px]" onClick={() => setTimes([...times, '20:00'])}>
              <Plus size={16} /> Horario
            </button>
          </div>
        </fieldset>
        <label className="flex min-h-[44px] items-center justify-between gap-3">
          <span>
            <span className="block text-sm font-semibold text-cream">Avisarme con una notificación</span>
            <span className="block text-xs text-creamMuted">Hasta 2 h después de cada horario, con KCALA abierta o en segundo plano.</span>
          </span>
          <input type="checkbox" className="h-6 w-6 shrink-0 accent-golden" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-cream">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
