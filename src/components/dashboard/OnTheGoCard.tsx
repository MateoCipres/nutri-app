import { useState } from 'react';
import { Backpack, Check, Plus } from 'lucide-react';
import { PLACE_LABELS, addComboToDiary, suggestCombos, type OnTheGoPlace } from '../../data/onTheGoReplacements';
import { setDayFlag } from '../../hooks/useWeeklyLadder';
import { currentTimeHHmm, stageForHour } from '../../utils/helpers';
import { formatThousands } from '../../services/progressMath';

interface OnTheGoCardProps {
  date: string;
  active: boolean;
  /** Marcado sólo para hoy (se puede desmarcar); los habituales se cambian en Perfil. */
  flaggedToday: boolean;
  remaining: { calories: number; protein: number };
  onAdded: (message: string) => void;
}

const PLACES = Object.keys(PLACE_LABELS) as OnTheGoPlace[];
const fmt = (n: number) => String(n).replace('.', ',');

/** "Hoy estoy fuera de casa 🎒": combos sin cocinar ni batidos para cubrir lo que falta del día. */
export function OnTheGoCard({ date, active, flaggedToday, remaining, onAdded }: OnTheGoCardProps) {
  const [place, setPlace] = useState<OnTheGoPlace | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);

  if (!active) {
    return (
      <button type="button" className="btn-secondary w-full" onClick={() => setDayFlag(date, { outOfHome: true })}>
        <Backpack size={18} /> Hoy estoy fuera de casa 🎒
      </button>
    );
  }

  const suggestions = suggestCombos(remaining, 3, place);
  return (
    <section className="card space-y-3 p-4" aria-label="Fuera de casa">
      <div className="flex items-start gap-2">
        <Backpack size={20} className="mt-0.5 shrink-0 text-golden" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-cream">Fuera de casa hoy</h2>
          <p className="text-sm text-creamMuted tabular-nums">
            {remaining.calories >= 150
              ? `Te faltan ${formatThousands(remaining.calories)} kcal y ${Math.max(0, remaining.protein)} g de proteína. Opciones sin cocinar ni batidos:`
              : 'Ya cubriste tu meta de hoy. 👌'}
          </p>
        </div>
      </div>
      {remaining.calories >= 150 && (
        <>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Dónde estás">
            <button type="button" role="radio" aria-checked={!place} className={`chip shrink-0 ${!place ? 'chip-on' : 'chip-off'}`} onClick={() => setPlace(undefined)}>
              Todo
            </button>
            {PLACES.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={place === p} className={`chip shrink-0 ${place === p ? 'chip-on' : 'chip-off'}`} onClick={() => setPlace(p)}>
                {PLACE_LABELS[p]}
              </button>
            ))}
          </div>
          <ul className="space-y-2">
            {suggestions.map(({ combo, totals, leftKcal }) => (
              <li key={combo.id} className="rounded-2xl border border-line p-3">
                <p className="font-semibold text-cream">{combo.name}</p>
                <p className="text-xs text-creamMuted">{combo.places.map((p) => PLACE_LABELS[p]).join(' · ')}</p>
                <p className="mt-1 text-sm font-semibold text-golden tabular-nums">
                  {totals.calories} kcal · P {fmt(totals.protein)} · C {fmt(totals.carbs)} · G {fmt(totals.fat)} · Fibra {fmt(totals.fiber)} g
                </p>
                <ul className="mt-1 space-y-0.5 text-xs text-creamMuted">
                  {combo.items.map((x, k) => (
                    <li key={k} className="flex justify-between gap-2 tabular-nums">
                      <span className="min-w-0">
                        {x.name} · {x.portion}
                      </span>
                      <span className="shrink-0">{x.calories} kcal</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-creamMuted">💡 {combo.tip}</p>
                <button
                  type="button"
                  disabled={busy != null}
                  className="btn-primary mt-2 w-full"
                  onClick={async () => {
                    setBusy(combo.id);
                    try {
                      await addComboToDiary(combo, date, stageForHour(), currentTimeHHmm());
                      onAdded(leftKcal > 0 ? `Combo agregado: te quedan ${leftKcal} kcal` : 'Combo agregado: meta de hoy cubierta');
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === combo.id ? <Check size={18} /> : <Plus size={18} strokeWidth={3} />} Agregar al diario
                </button>
              </li>
            ))}
          </ul>
          {suggestions.length === 0 && <p className="text-sm text-creamMuted">No hay combos para ese lugar con lo que te falta.</p>}
        </>
      )}
      {flaggedToday && (
        <button type="button" className="min-h-[40px] text-sm font-semibold text-creamMuted" onClick={() => setDayFlag(date, { outOfHome: false })}>
          Ya no estoy fuera de casa
        </button>
      )}
    </section>
  );
}
