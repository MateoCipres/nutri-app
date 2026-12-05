import { useState } from 'react';
import { Hand, Plus, Utensils } from 'lucide-react';
import { db } from '../../db/database';
import { scaleVisualPortion, VISUAL_MULTIPLIERS, VISUAL_PORTIONS, type VisualPortion } from '../../data/visualPortions';
import type { MealStage } from '../../types/nutrition';

interface VisualPortionsPanelProps {
  date: string;
  stage: MealStage;
  stageLabel: string;
  time: string;
  onDone: () => void;
}

const fmtX = (m: number) => `${String(m).replace('.', ',')}×`;

/** "A ojo / Fuera de casa": método de la mano y clásicos argentinos, agregados en 2 toques. */
export function VisualPortionsPanel({ date, stage, stageLabel, time, onDone }: VisualPortionsPanelProps) {
  const [selected, setSelected] = useState<VisualPortion | null>(null);
  const [mult, setMult] = useState(1);
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!selected) return;
    setSaving(true);
    const s = scaleVisualPortion(selected, mult);
    await db.entries.add({
      date,
      stage,
      time,
      foodId: 0,
      foodName: selected.label.replace(/^1 /, '').replace(/^./, (c) => c.toUpperCase()),
      portionLabel: `${mult === 1 ? '1' : fmtX(mult)} porción a ojo (${s.grams} g)`,
      quantityMultiplier: mult,
      totalGramsOrMl: s.grams,
      calories: s.calories,
      protein: s.protein,
      carbs: s.carbs,
      fat: s.fat,
    });
    setSaving(false);
    onDone();
  }

  const group = (g: VisualPortion['group'], title: string, Icon: typeof Hand) => (
    <div>
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-creamMuted">
        <Icon size={14} /> {title}
      </p>
      <ul className="space-y-1.5">
        {VISUAL_PORTIONS.filter((p) => p.group === g).map((p) => {
          const on = selected?.id === p.id;
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setSelected(on ? null : p);
                  setMult(1);
                }}
                className={`flex min-h-[52px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${on ? 'border-golden bg-golden/10' : 'border-line bg-surfaceHover'}`}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-cream">{p.label}</span>
                  <span className="block text-xs text-creamMuted">
                    {p.hint} · {p.ref}
                    {p.estimate ? ' (estimación)' : ''}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-bold text-accent tabular-nums">{p.calories} kcal</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  const s = selected ? scaleVisualPortion(selected, mult) : null;

  return (
    <div className="space-y-4">
      {selected && s && (
        <div className="sticky top-0 z-10 space-y-2 rounded-2xl border border-golden bg-surface p-3 shadow-lg shadow-backdrop/15">
          <p className="text-sm font-semibold text-cream">{selected.label}</p>
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Cantidad">
            {VISUAL_MULTIPLIERS.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mult === m} onClick={() => setMult(m)} className={`chip justify-center ${mult === m ? 'chip-on' : 'chip-off'}`}>
                {fmtX(m)}
              </button>
            ))}
          </div>
          <p className="text-xs text-creamMuted tabular-nums">
            {s.grams} g · P {s.protein} · C {s.carbs} · G {s.fat}
          </p>
          <button type="button" className="btn-primary w-full" onClick={add} disabled={saving}>
            <Plus size={18} strokeWidth={3} /> Agregar {s.calories} kcal a {stageLabel}
          </button>
        </div>
      )}
      {group('mano', 'Método de la mano', Hand)}
      {group('clasico', 'Clásicos argentinos fuera de casa', Utensils)}
    </div>
  );
}
