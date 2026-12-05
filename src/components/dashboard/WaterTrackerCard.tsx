import { useState } from 'react';
import { LIMITS, rangeError } from '../../services/domainLimits';
import { Check, ChevronDown, Droplet, Pencil, Trash2, X } from 'lucide-react';
import { db } from '../../db/database';
import { parseLocaleNumber } from '../../services/nutritionMath';
import { formatLiters, planWaterAdjustment, sumWaterMl } from '../../services/progressMath';
import type { WaterLog } from '../../types/nutrition';
import { currentTimeHHmm } from '../../utils/helpers';
import { createTapGuard } from '../../utils/tapGuard';

interface WaterTrackerCardProps {
  date: string;
  goalMl: number;
  logs: WaterLog[];
}

const QUICK: { ml: number; label: string; hint: string }[] = [
  { ml: 250, label: '+ 250 ml', hint: '1 vaso' },
  { ml: 500, label: '+ 500 ml', hint: 'Medio litro' },
  { ml: 1000, label: '+ 1 L', hint: '1000 ml' },
];

export function WaterTrackerCard({ date, goalMl, logs }: WaterTrackerCardProps) {
  const [open, setOpen] = useState(false);
  const [editingTotal, setEditingTotal] = useState(false);
  const [totalText, setTotalText] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const total = sumWaterMl(logs);
  const pct = goalMl > 0 ? Math.min(100, (total / goalMl) * 100) : 0;
  const sorted = [...logs].sort((a, b) => a.time.localeCompare(b.time) || (a.id ?? 0) - (b.id ?? 0));

  const [tapOk] = useState(() => createTapGuard());
  // Doble toque accidental: un solo vaso.
  const addWater = async (ml: number) => {
    if (!tapOk(`agua-${ml}`)) return;
    await db.waterLogs.add({ date, time: currentTimeHHmm(), ml });
  };

  async function applyTotal() {
    const liters = parseLocaleNumber(totalText);
    if (!Number.isFinite(liters) || liters < 0 || liters * 1000 > LIMITS.dayFluidMl.max) return setError(`Ingresá los litros del día, entre 0 y ${LIMITS.dayFluidMl.max / 1000} L (por ejemplo 2,5)`);
    const plan = planWaterAdjustment(logs, liters * 1000);
    await db.transaction('rw', db.waterLogs, async () => {
      if (plan.add) await db.waterLogs.add({ date, time: currentTimeHHmm(), ml: plan.add });
      for (const u of plan.updates) await db.waterLogs.update(u.id, { ml: u.ml });
      if (plan.deletes.length) await db.waterLogs.bulkDelete(plan.deletes);
    });
    setEditingTotal(false);
    setError(null);
  }

  async function saveEdit(id: number) {
    const ml = Math.round(parseLocaleNumber(editText));
    if (!(ml > 0)) return setError('La cantidad tiene que ser mayor a 0 ml.');
    const tooMuch = rangeError(ml, 'fluidMl');
    if (tooMuch) return setError(tooMuch);
    await db.waterLogs.update(id, { ml });
    setEditId(null);
    setError(null);
  }

  return (
    <section className="card p-4" aria-label="Hidratación">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-[44px] w-full items-center gap-2 text-left">
        <Droplet size={20} className="shrink-0 text-accent" />
        <span className="flex-1 text-base font-bold text-cream">Hidratación</span>
        <span className="tabular-nums text-sm text-creamMuted">
          <span className="text-lg font-extrabold text-cream">{formatLiters(total)}</span> / {formatLiters(goalMl)}
        </span>
        <ChevronDown size={18} className={`shrink-0 text-creamMuted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <div
        role="progressbar"
        aria-label="Progreso de hidratación"
        aria-valuemin={0}
        aria-valuemax={goalMl}
        aria-valuenow={total}
        className="mt-2 h-3 w-full overflow-hidden rounded-full bg-surfaceHover"
      >
        <div className="kc-bar h-full w-full rounded-full bg-golden" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {QUICK.map((q) => (
          <button
            key={q.ml}
            type="button"
            onClick={() => addWater(q.ml)}
            aria-label={`Agregar ${q.hint} de agua`}
            className="flex min-h-[52px] flex-col items-center justify-center press rounded-xl bg-surfaceHover font-bold text-cream"
          >
            <span className="text-sm text-accent">{q.label}</span>
            <span className="text-[11px] font-medium text-creamMuted">{q.hint}</span>
          </button>
        ))}
      </div>

      {editingTotal ? (
        <div className="mt-3 flex gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">Total de litros del día</span>
            <input
              autoFocus
              inputMode="decimal"
              className="field pr-8 tabular-nums"
              value={totalText}
              onChange={(e) => setTotalText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyTotal()}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">L</span>
          </label>
          <button type="button" className="btn-primary shrink-0" onClick={applyTotal} aria-label="Guardar total de litros">
            <Check size={18} strokeWidth={3} />
          </button>
          <button type="button" className="btn-secondary shrink-0" onClick={() => setEditingTotal(false)} aria-label="Cancelar">
            <X size={18} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setTotalText((total / 1000).toFixed(2));
            setEditingTotal(true);
            setError(null);
          }}
          className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-creamMuted"
        >
          <Pencil size={14} /> Editar total en L
        </button>
      )}

      {error && <p className="mt-1 text-sm text-cream">{error}</p>}

      {open && (
        <div className="mt-2 border-t border-line pt-2">
          {sorted.length === 0 ? (
            <p className="py-2 text-sm text-creamMuted">Sin tomas registradas en este día.</p>
          ) : (
            <ul className="kc-enter divide-y divide-line">
              {sorted.map((log) => (
                <li key={log.id} className="flex items-center gap-2 py-1.5">
                  <span className="w-12 shrink-0 text-sm text-creamMuted tabular-nums">{log.time}</span>
                  {editId === log.id ? (
                    <>
                      <label className="relative block flex-1">
                        <span className="sr-only">Mililitros</span>
                        <input
                          autoFocus
                          inputMode="numeric"
                          className="field pr-10 tabular-nums"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && saveEdit(log.id!)}
                        />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">ml</span>
                      </label>
                      <button type="button" onClick={() => saveEdit(log.id!)} aria-label="Guardar toma" className="flex h-11 w-11 items-center justify-center rounded-xl bg-golden text-ink">
                        <Check size={18} strokeWidth={3} />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 font-semibold text-cream tabular-nums">{log.ml} ml</span>
                      <button
                        type="button"
                        aria-label={`Editar toma de las ${log.time}`}
                        onClick={() => {
                          setEditId(log.id!);
                          setEditText(String(log.ml));
                        }}
                        className="flex h-11 w-11 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Eliminar toma de las ${log.time}`}
                        onClick={() => db.waterLogs.delete(log.id!)}
                        className="flex h-11 w-11 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                      >
                        <Trash2 size={16} />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
