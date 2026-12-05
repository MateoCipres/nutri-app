import { SwipeableFoodRow } from './SwipeableFoodRow';
import { useState } from 'react';
import { ChevronDown, CopyPlus, MoreVertical, Plus, Repeat } from 'lucide-react';
import type { HabitualMeal } from '../../utils/habitSuggestions';
import type { MealEntry, MealStage } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';

interface MealStageSectionProps {
  stage: { id: MealStage; label: string; defaultTime: string };
  entries: MealEntry[];
  yesterdayEntries: MealEntry[];
  unitByFoodId: Map<number, 'g' | 'ml'>;
  onAdd: (stage: MealStage) => void;
  onCopyYesterday: (stage: MealStage) => Promise<unknown> | void;
  /** Abre el menú de acciones (copiar / eliminar) para un alimento o toda la etapa. */
  onActions: (entries: MealEntry[], title: string, focusEdit?: boolean) => void;
  /** Deslizar a la izquierda: eliminar con "Deshacer". */
  onDelete: (entries: MealEntry[]) => void;
  /** Combinación habitual de esta etapa (sólo se muestra si la etapa está vacía). */
  habit?: HabitualMeal | null;
  onAddHabit?: (habit: HabitualMeal) => Promise<unknown> | void;
}

export function MealStageSection({ stage, entries, yesterdayEntries, unitByFoodId, onAdd, onCopyYesterday, onActions, onDelete, habit, onAddHabit }: MealStageSectionProps) {
  const [open, setOpen] = useState(true);
  const [copying, setCopying] = useState(false);
  const sorted = [...entries].sort((a, b) => a.time.localeCompare(b.time));
  const totalKcal = sorted.reduce((acc, e) => acc + e.calories, 0);
  const time = sorted[0]?.time ?? stage.defaultTime;
  const yesterdayKcal = yesterdayEntries.reduce((acc, e) => acc + e.calories, 0);
  // Si lo habitual es exactamente lo de ayer, alcanza con una sola sugerencia.
  const sig = (list: MealEntry[]) => [...new Set(list.map((e) => e.foodName.toLowerCase()))].sort().join('|');
  const showYesterday = yesterdayEntries.length > 0 && !(habit && sig(habit.entries) === sig(yesterdayEntries));

  return (
    <section className="card overflow-hidden" aria-label={stage.label}>
      <div className="flex items-center gap-2 py-2 pl-4 pr-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronDown size={18} className={`shrink-0 text-creamMuted transition-transform ${open ? '' : '-rotate-90'}`} />
          <span className="min-w-0">
            <span className="block truncate text-base font-bold text-cream">{stage.label}</span>
            <span className="block text-xs text-creamMuted tabular-nums">
              {time} · {sorted.length} {sorted.length === 1 ? 'alimento' : 'alimentos'}
            </span>
          </span>
          <span className="ml-auto shrink-0 pr-1 text-sm font-bold text-cream tabular-nums">{totalKcal} kcal</span>
        </button>
        <button
          type="button"
          onClick={() => onAdd(stage.id)}
          aria-label={`Agregar a ${stage.label}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-golden font-bold text-charcoal active:scale-95"
        >
          <Plus size={22} strokeWidth={3} />
        </button>
      </div>

      {open && (
        <div className="border-t border-line">
          {sorted.length === 0 && habit && onAddHabit && (
            <div className="mx-3 mt-3 flex items-center gap-2 rounded-xl border border-golden/50 bg-golden/10 p-2.5">
              <Repeat size={18} className="shrink-0 text-golden" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-cream">¿Repetir tu habitual?</p>
                <p className="truncate text-xs text-creamMuted">
                  {habit.names.join(' + ')} · {habit.calories} kcal
                </p>
              </div>
              <button
                type="button"
                disabled={copying}
                className="btn-primary min-h-[40px] shrink-0 px-3 text-sm"
                onClick={async () => {
                  setCopying(true);
                  try {
                    await onAddHabit(habit);
                  } finally {
                    setCopying(false);
                  }
                }}
              >
                <Plus size={16} strokeWidth={3} /> Agregar todo
              </button>
            </div>
          )}
          {sorted.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-2">
              <button type="button" onClick={() => onAdd(stage.id)} className="min-h-[44px] flex-1 text-left text-sm text-creamMuted">
                Sin alimentos cargados.
              </button>
              {showYesterday && (
                <button
                  type="button"
                  disabled={copying}
                  onClick={async () => {
                    setCopying(true);
                    try {
                      await onCopyYesterday(stage.id);
                    } finally {
                      setCopying(false);
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-golden/50 px-3 text-sm font-bold text-golden active:scale-[0.98] disabled:opacity-50"
                >
                  <CopyPlus size={16} /> Copiar de ayer ({yesterdayKcal} kcal)
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {sorted.map((e) => {
                const isRecipe = !!e.ingredients?.length;
                const unit = unitByFoodId.get(e.foodId) ?? 'g';
                const showAmount = !isRecipe && !e.supplementLogId && !e.portionLabel.trim().endsWith(unit);
                return (
                  <li key={e.id}>
                  <SwipeableFoodRow
                    label={e.foodName}
                    onSwipeLeft={() => onDelete([e])}
                    onSwipeRight={() => onActions([e], e.foodName, true)}
                  >
                  <div className="flex items-center gap-2 py-2 pl-4 pr-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="line-clamp-2 break-words font-semibold leading-snug text-cream">{e.foodName}</p>
                        <p className="shrink-0 font-bold text-golden tabular-nums">{e.calories} kcal</p>
                      </div>
                      {isRecipe && (
                        <p className="text-xs leading-snug text-creamMuted">
                          {e.ingredients!.map((i) => `${i.foodName} ${fmt(i.totalGramsOrMl)}${unitByFoodId.get(i.foodId) ?? 'g'}`).join(' · ')}
                        </p>
                      )}
                      <p className="flex flex-wrap gap-x-2 text-xs text-creamMuted tabular-nums">
                        <span>
                          {e.portionLabel}
                          {showAmount && ` · ${fmt(e.totalGramsOrMl)}${unit}`}
                        </span>
                        <span>
                          P: {fmt(e.protein)}g · C: {fmt(e.carbs)}g · G: {fmt(e.fat)}g
                        </span>
                        <span>{e.time}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onActions([e], e.foodName)}
                      aria-label={`Opciones de ${e.foodName}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover hover:text-cream"
                    >
                      <MoreVertical size={18} />
                    </button>
                  </div>
                  </SwipeableFoodRow>
                  </li>
                );
              })}
              {sorted.length > 1 && (
                <li>
                  <button
                    type="button"
                    onClick={() => onActions(sorted, `${stage.label} completo`)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-golden"
                  >
                    <CopyPlus size={16} /> Copiar o eliminar {stage.label.toLowerCase()} completo
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
