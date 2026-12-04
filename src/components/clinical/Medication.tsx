import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, BellOff, Camera, Check, Pill, Plus, Save, Trash2, Undo2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { MedicationScanSheet } from './MedicationScan';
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

const mark = (i: ScheduleItem, status: 'tomado' | 'omitido' | null, date: string) =>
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
          <Pill size={16} className="shrink-0 text-golden" />
          <span className="min-w-0 flex-1 truncate text-cream">
            {i.medication.name} · {i.time}
          </span>
          <button type="button" className="btn-primary min-h-[40px] shrink-0 rounded-full px-3 text-sm" onClick={() => mark(i, 'tomado', data.today)}>
            <Check size={16} strokeWidth={3} /> Tomado
          </button>
        </div>
      ))}
    </div>
  );
}

/** "Medicación de Hoy 💊": tomas ordenadas por horario con botones grandes. */
export function MedicationTodayCard({ onManage }: { onManage: () => void }) {
  const data = useTodayMedication();
  if (!data) return null;
  const { items, today, nowMin } = data;
  const done = items.filter((i) => i.status !== 'pendiente').length;
  return (
    <section className="card p-4" aria-label="Medicación de Hoy">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-bold text-cream">Medicación de Hoy 💊</h2>
        {items.length > 0 && (
          <span className="text-sm text-creamMuted tabular-nums">
            {done}/{items.length}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-creamMuted">No cargaste medicación. Si tu médico te indicó alguna, sumala para recibir los recordatorios.</p>
          <button type="button" className="btn-secondary w-full" onClick={onManage}>
            <Plus size={18} /> Agregar medicamento
          </button>
        </div>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((i) => {
            const soon = i.status === 'pendiente' && !i.late && toMin(i.time) - nowMin <= 60;
            return (
              <li
                key={`${i.medication.id}-${i.time}`}
                className={`rounded-2xl border p-3 ${i.status === 'tomado' ? 'border-golden/40 bg-golden/5' : i.late ? 'border-golden/70' : 'border-line'}`}
              >
                <div className="flex items-start gap-3">
                  <span className="w-14 shrink-0 text-lg font-extrabold text-cream tabular-nums">{i.time}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-cream">{i.medication.name}</p>
                    <p className="text-sm text-creamMuted">{i.medication.dose}</p>
                    {i.medication.instructions && <p className="text-xs text-creamMuted">{i.medication.instructions}</p>}
                    <p className={`mt-1 text-xs font-bold ${i.status === 'tomado' ? 'text-golden' : i.status === 'omitido' ? 'text-creamMuted' : i.late ? 'text-golden' : 'text-creamMuted'}`}>
                      {i.status === 'tomado' ? `Tomado ✅ ${i.takenAt ?? ''}` : i.status === 'omitido' ? 'Omitido' : i.late ? 'Pendiente · ya es la hora' : soon ? 'Pendiente · en menos de 1 h' : 'Pendiente'}
                    </p>
                  </div>
                </div>
                {i.status === 'pendiente' ? (
                  <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                    <button type="button" className="btn-primary min-h-[52px] text-base" onClick={() => mark(i, 'tomado', today)}>
                      <Check size={20} strokeWidth={3} /> Tomado
                    </button>
                    <button type="button" className="btn-secondary min-h-[52px] px-4" onClick={() => mark(i, 'omitido', today)}>
                      Omitir
                    </button>
                  </div>
                ) : (
                  <button type="button" className="mt-2 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-creamMuted" onClick={() => mark(i, null, today)}>
                    <Undo2 size={16} /> Deshacer
                  </button>
                )}
              </li>
            );
          })}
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
        <Pill size={16} className="text-golden" /> Mi medicación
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
              {m.notify ? <Bell size={16} className="shrink-0 text-golden" aria-label="Con aviso" /> : <BellOff size={16} className="shrink-0 text-creamMuted" aria-label="Sin aviso" />}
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
        <p role="status" className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">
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
          <input type="checkbox" className="h-6 w-6 shrink-0 accent-[#F5B700]" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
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
