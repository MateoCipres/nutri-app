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
  const [open, setOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const sorted = [...entries].sort((a, b) => a.time.localeCompare(b.time));
  const totalKcal = sorted.reduce((acc, e) => acc + e.calories, 0);
  const time = sorted[0]?.time ?? stage.defaultTime;
  const yesterdayKcal = yesterdayEntries.reduce((acc, e) => acc + e.calories, 0);
  // Si lo habitual es exactamente lo de ayer, alcanza con una sola sugerencia.
  const sig = (list: MealEntry[]) => [...new Set(list.map((e) => e.foodName.toLowerCase()))].sort().join('|');
  const showYesterday = yesterdayEntries.length > 0 && !(habit && sig(habit.entries) === sig(yesterdayEntries));

  const isCombo = sorted.some((e) => !!e.ingredients?.length);
  const summary = sorted.map((e) => e.foodName).join(', ');
  const sum = (k: 'protein' | 'carbs' | 'fat') => sorted.reduce((acc, e) => acc + e[k], 0);

  return (
    <section className="card py-3.5" aria-label={stage.label}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-h-[44px] min-w-0 flex-1 text-left">
          <span className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-xs text-creamMuted tabular-nums">{time}</span>
              <span className="truncate text-[15px] font-bold text-cream">{stage.label}</span>
              {isCombo && <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-accent">Mis Combinadas</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-cream tabular-nums">
              {totalKcal.toLocaleString('es-AR')} kcal
              <ChevronDown size={16} aria-hidden className={`text-creamMuted transition-transform duration-300 ease-soft ${open ? 'rotate-180' : ''}`} />
            </span>
          </span>
          <span className="mt-0.5 block truncate text-xs leading-relaxed text-creamMuted">
            {sorted.length ? summary : 'Sin alimentos cargados.'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onAdd(stage.id)}
          aria-label={`Agregar a ${stage.label}`}
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-accent"
        >
          <Plus size={20} strokeWidth={2.5} />
        </button>
      </div>

      {open && (
        <div className="kc-enter mt-2">
          {sorted.length > 0 && (
            <p className="flex flex-wrap gap-1.5 pb-1 text-[11px] font-semibold text-cream tabular-nums" aria-label={`Macros de ${stage.label}`}>
              <span className="rounded-full bg-surface px-2.5 py-1">{fmt(sum('protein'))}g Prot</span>
              <span className="rounded-full bg-surface px-2.5 py-1">{fmt(sum('carbs'))}g Carb</span>
              <span className="rounded-full bg-surface px-2.5 py-1">{fmt(sum('fat'))}g Grasas</span>
            </p>
          )}
          {sorted.length === 0 && habit && onAddHabit && (
            <div className="mt-1 flex items-center gap-2 rounded-2xl bg-golden/15 p-2.5">
              <Repeat size={18} className="shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-cream">¿Repetir tu habitual?</p>
                <p className="truncate text-xs text-creamMuted">
                  {habit.names.join(' + ')} · {habit.calories} kcal
                </p>
              </div>
              <button
                type="button"
                disabled={copying}
                className="btn-primary min-h-[44px] shrink-0 px-3 text-sm"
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
            showYesterday && (
            <div className="flex flex-wrap items-center gap-2 py-1">
              {(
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
                  className="inline-flex min-h-[44px] items-center gap-1.5 press rounded-xl bg-golden/15 px-3 text-sm font-bold text-accent disabled:opacity-50"
                >
                  ↻ Repetir ayer ({yesterdayKcal} kcal)
                </button>
              )}
            </div>
            )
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
                  <div className="flex items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="line-clamp-2 break-words text-sm font-semibold leading-snug text-cream">{e.foodName}</p>
                        <p className="shrink-0 text-sm font-bold text-cream tabular-nums">{e.calories} kcal</p>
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
                          {fmt(e.protein)}g Prot · {fmt(e.carbs)}g Carb · {fmt(e.fat)}g Grasas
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
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-accent"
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
