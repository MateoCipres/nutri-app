import { useState } from 'react';

/** "7h 20m" a partir de horas con decimales. */
export function sleepLabel(hours: number): string {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Renglón compacto de Hoy (modo Normal), directo sobre la página: pasos y sueño a la izquierda y, si hoy no hay
 * nada cargado y ayer sí, "↻ Repetir ayer" a la derecha.
 */
export function UtilityStrip({ steps, sleepHours, repeatKcal, onRepeat }: { steps: number | null; sleepHours: number | null; repeatKcal: number; onRepeat: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  if (steps == null && sleepHours == null && repeatKcal <= 0) return null;
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3 text-xs">
      <p className="flex min-w-0 items-center gap-2 font-medium text-cream tabular-nums">
        {steps != null && <span>👟 {steps.toLocaleString('es-AR')} pasos</span>}
        {steps != null && sleepHours != null && <span className="text-creamMuted">·</span>}
        {sleepHours != null && <span>😴 {sleepLabel(sleepHours)}</span>}
      </p>
      {repeatKcal > 0 && (
        <button
          type="button"
          disabled={busy}
          className="press min-h-[44px] shrink-0 rounded-full bg-surface px-3.5 font-semibold text-cream tabular-nums disabled:opacity-50"
          onClick={async () => {
            setBusy(true);
            try {
              await onRepeat();
            } finally {
              setBusy(false);
            }
          }}
        >
          ↻ Repetir ayer ({repeatKcal.toLocaleString('es-AR')} kcal)
        </button>
      )}
    </div>
  );
}
