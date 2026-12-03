import { useState } from 'react';
import { Pause, Play, TrendingUp } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { setDayFlag } from '../../hooks/useWeeklyLadder';
import { ladderMessage, weekdayName, type LadderResult } from '../../utils/weeklyBalanceLadder';
import { formatThousands } from '../../services/progressMath';

const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

/** Píldora del Sistema Escalera en Hoy, con el balance de la semana y la opción de pausar hoy. */
export function LadderCard({ ladder, today }: { ladder: LadderResult; today: string }) {
  const [open, setOpen] = useState(false);
  const message = ladderMessage(ladder);
  if (!message && !ladder.pausedToday) return null;
  const togglePause = () => setDayFlag(today, { ladderPaused: !ladder.pausedToday });

  return (
    <>
      <section className="rounded-2xl border border-golden/50 bg-surface p-3" aria-label="Sistema Escalera">
        <p className="flex items-start gap-2 text-sm text-cream">
          <TrendingUp size={18} className="mt-0.5 shrink-0 text-golden" />
          <span>{ladder.pausedToday ? 'Sistema Escalera pausado hoy: tu meta es la de siempre.' : message}</span>
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary min-h-[40px] text-sm" onClick={() => setOpen(true)}>
            Ver semana
          </button>
          <button type="button" className="btn-secondary min-h-[40px] text-sm" onClick={togglePause}>
            {ladder.pausedToday ? <Play size={16} /> : <Pause size={16} />} {ladder.pausedToday ? 'Reanudar' : 'Pausar hoy'}
          </button>
        </div>
      </section>

      <BottomSheet open={open} title="Balance de la semana" onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <p className="text-sm text-creamMuted">
            {ladder.mode === 'superavit'
              ? 'Lo que faltó en días anteriores se reparte de a poco en los que quedan (máx. +300 kcal y +30 g de proteína por día).'
              : 'Lo que sobró en días anteriores se recorta de a poco en los que quedan (máx. −200 kcal por día, nunca bajo tu metabolismo basal).'}
          </p>
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">Meta, consumo y diferencia por día</caption>
            <thead>
              <tr className="text-left text-xs text-creamMuted">
                <th className="py-1 font-semibold">Día</th>
                <th className="py-1 text-right font-semibold">Meta</th>
                <th className="py-1 text-right font-semibold">Comiste</th>
                <th className="py-1 text-right font-semibold">Dif.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {ladder.days.map((d) => (
                <tr key={d.date} className={d.phase === 'hoy' ? 'text-golden' : 'text-cream'}>
                  <td className="py-2 capitalize">
                    {weekdayName(d.date).slice(0, 3)}
                    {d.phase === 'hoy' && ' · hoy'}
                    {d.paused && ' ⏸'}
                  </td>
                  <td className="py-2 text-right">
                    {formatThousands(d.adjustedTarget)}
                    {d.adjustedTarget !== d.baseTarget && <span className="block text-[11px] text-creamMuted">({sign(d.adjustedTarget - d.baseTarget)})</span>}
                  </td>
                  <td className="py-2 text-right">{d.eaten ? formatThousands(Math.round(d.eaten.calories)) : d.phase === 'pasado' ? <span className="text-creamMuted">sin registro</span> : '—'}</td>
                  <td className="py-2 text-right">{d.deltaKcal != null ? sign(d.deltaKcal) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-creamMuted">
            Pendiente de la semana: {formatThousands(ladder.pendingKcal)} kcal
            {ladder.pendingProtein ? ` y ${ladder.pendingProtein} g de proteína` : ''} · {ladder.remainingDays} {ladder.remainingDays === 1 ? 'día' : 'días'} para compensar.
            {ladder.uncoveredKcal > 0 && ` ${formatThousands(ladder.uncoveredKcal)} kcal no entran en los topes: no se fuerzan.`}
          </p>
          <p className="text-xs text-creamMuted">Los días sin comidas cargadas no se compensan. La fibra no se arrastra de un día a otro.</p>
        </div>
      </BottomSheet>
    </>
  );
}
