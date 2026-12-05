import { useEffect, useState } from 'react';
import { rangeError } from '../../services/domainLimits';
import { CalendarPlus, Copy, CopyPlus, Save, Trash2 } from 'lucide-react';
import { scaleEntryToAmount } from '../../utils/entryEdit';
import { parseLocaleNumber } from '../../services/nutritionMath';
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
  /** Unidad del alimento (para editar la cantidad). */
  unit?: 'g' | 'ml';
  /** Abierto con el gesto "deslizar a la derecha": la edición va primero. */
  focusEdit?: boolean;
}

interface EntryActionsSheetProps {
  target: EntryActionsTarget | null;
  onClose: () => void;
  onDone: (message: string) => void;
  /** Eliminar con opción de "Deshacer". */
  onDelete: (entries: MealEntry[]) => void;
}

/** Acciones rápidas de un registro (o de toda una etapa): copiar a hoy en otra etapa, copiar al día siguiente, eliminar. */
export function EntryActionsSheet({ target, onClose, onDone, onDelete }: EntryActionsSheetProps) {
  const [busy, setBusy] = useState(false);
  const [amountText, setAmountText] = useState('');
  const entry = target?.entries.length === 1 ? target.entries[0] : null;
  const editable = !!entry && !entry.supplementLogId && entry.totalGramsOrMl > 0;
  const unit = target?.unit ?? 'g';
  useEffect(() => setAmountText(entry ? String(entry.totalGramsOrMl) : ''), [entry]);
  const newAmount = parseLocaleNumber(amountText);
  const amountError = editable && amountText.trim() ? (newAmount > 0 ? rangeError(newAmount, 'entryGrams') : 'La cantidad tiene que ser mayor a 0.') : null;
  const preview = editable && newAmount > 0 && !amountError ? scaleEntryToAmount(entry!, newAmount, unit) : null;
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
        <div className="flex flex-col gap-4">
          {editable && (
            <div className={`space-y-2 rounded-xl border border-golden/40 p-3 ${target.focusEdit ? 'order-first' : 'order-last'}`}>
              <label className="block">
                <span className="field-label">Cantidad ({unit})</span>
                <span className="flex gap-2">
                  <input
                    className="field min-w-0 flex-1 text-lg font-bold tabular-nums"
                    inputMode="decimal"
                    value={amountText}
                    autoFocus={target.focusEdit}
                    onChange={(e) => setAmountText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-primary shrink-0"
                    disabled={busy || !preview || newAmount === entry!.totalGramsOrMl}
                    onClick={() => run(() => db.entries.put(preview!), `Cantidad actualizada: ${preview!.calories} kcal`)}
                  >
                    <Save size={16} /> Guardar
                  </button>
                </span>
              </label>
              {amountError && (
                <p role="alert" className="text-sm font-semibold text-caution-ink">
                  {amountError}
                </p>
              )}
              {preview && (
                <p className="text-xs text-creamMuted tabular-nums">
                  {preview.calories} kcal · P {preview.protein} · C {preview.carbs} · G {preview.fat}
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                className="btn-secondary w-full"
                onClick={() => run(() => db.entries.bulkAdd(cloneEntries([entry!], entry!.date, entry!.stage)), 'Duplicado')}
              >
                <Copy size={16} /> Duplicar
              </button>
            </div>
          )}
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-cream">
              <CopyPlus size={18} className="text-accent" /> Copiar a hoy (otra etapa)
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
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-avoid-ink/25 text-sm font-bold text-avoid-ink"
            onClick={() => {
              onDelete(target.entries);
              onClose();
            }}
          >
            <Trash2 size={18} /> {single ? 'Eliminar' : 'Eliminar toda la comida'}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
