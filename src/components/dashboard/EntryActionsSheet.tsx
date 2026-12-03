import { useState } from 'react';
import { CalendarPlus, CopyPlus, Trash2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { cloneEntries } from '../../utils/habitSuggestions';
import { defaultTimeForStage, relativeDayLabel, shiftDateKey, toDateKey } from '../../utils/helpers';
import { MEAL_STAGES, type MealEntry, type MealStage } from '../../types/nutrition';

export interface EntryActionsTarget {
  /** Un alimento o la etapa completa. */
  entries: MealEntry[];
  title: string;
  /** Día que se está mirando. */
  date: string;
}

interface EntryActionsSheetProps {
  target: EntryActionsTarget | null;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Acciones rápidas de un registro (o de toda una etapa): copiar a hoy en otra etapa, copiar al día siguiente, eliminar. */
export function EntryActionsSheet({ target, onClose, onDone }: EntryActionsSheetProps) {
  const [busy, setBusy] = useState(false);
  const today = toDateKey();
  const stage = target?.entries[0]?.stage ?? 'desayuno';
  const next = target ? shiftDateKey(target.date, 1) : today;
  const nextLabel = next === shiftDateKey(today, 1) ? 'mañana' : relativeDayLabel(next).toLowerCase();
  const single = target?.entries.length === 1;

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await action();
      onDone(message);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const copyTo = (date: string, st: MealStage, label: string) =>
    run(() => db.entries.bulkAdd(cloneEntries(target!.entries, date, st, defaultTimeForStage(st))), `Copiado a ${label}`);

  return (
    <BottomSheet open={!!target} title={target?.title ?? ''} onClose={onClose}>
      {target && (
        <div className="space-y-4">
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-cream">
              <CopyPlus size={18} className="text-golden" /> Copiar a hoy (otra etapa)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {MEAL_STAGES.filter((s) => !(target.date === today && s.id === stage)).map((s) => (
                <button key={s.id} type="button" disabled={busy} className="chip chip-off justify-center" onClick={() => copyTo(today, s.id, `${s.label.toLowerCase()} de hoy`)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" disabled={busy} className="btn-secondary w-full" onClick={() => copyTo(next, stage, nextLabel)}>
            <CalendarPlus size={18} /> Copiar a {nextLabel} ({MEAL_STAGES.find((s) => s.id === stage)?.label})
          </button>
          <button
            type="button"
            disabled={busy}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-red-500/40 text-sm font-bold text-red-300"
            onClick={() => run(() => db.entries.bulkDelete(target.entries.map((e) => e.id!).filter((id) => id != null)), single ? 'Alimento eliminado' : 'Comida eliminada')}
          >
            <Trash2 size={18} /> {single ? 'Eliminar' : 'Eliminar toda la comida'}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
