import { useState } from 'react';
import { Check, ClipboardCheck, Info } from 'lucide-react';
import { resolveCheckIn, useWeeklyCheckIn } from '../../hooks/useWeeklyCheckIn';
import { CHECKIN_MIN_DAYS } from '../../utils/adaptiveMetabolism';
import type { GoalResult } from '../../services/nutritionMath';

const fmtKg = (n: number) => `${n > 0 ? '+' : ''}${String(n).replace('.', ',')} kg`;

/** Check-in semanal adaptativo: gasto real estimado y ajuste prudente de la meta. */
export function CheckInCard({ goals }: { goals: GoalResult }) {
  const data = useWeeklyCheckIn(goals);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  if (!data) return null;
  const { result: r, last } = data;

  if (done) {
    return (
      <section className="card flex items-start gap-3 p-4" aria-label="Check-in semanal">
        <Check size={20} className="mt-0.5 shrink-0 text-accent" />
        <p className="text-sm text-cream">{done}</p>
      </section>
    );
  }

  if (!r.available) {
    if (r.reason === 'ya-hecho') return null;
    return (
      <section className="card space-y-1 p-4" aria-label="Check-in semanal">
        <h2 className="flex items-center gap-2 text-base font-bold text-cream">
          <ClipboardCheck size={20} className="text-accent" /> Check-in semanal
        </h2>
        <p className="text-sm text-creamMuted">
          Se habilita con {CHECKIN_MIN_DAYS} días con comidas y 2 pesajes en las últimas 2 semanas. Llevás {r.daysLogged} {r.daysLogged === 1 ? 'día' : 'días'} y {r.weighIns}{' '}
          {r.weighIns === 1 ? 'pesaje' : 'pesajes'}.
        </p>
        {last && <p className="text-xs text-creamMuted">Último check-in: {last.date.split('-').reverse().join('/')}.</p>}
      </section>
    );
  }

  async function decide(apply: boolean) {
    if (!r.available) return;
    setBusy(true);
    try {
      await resolveCheckIn(r, apply);
      setDone(
        apply && r.adjustment !== 0
          ? `Listo: tu meta pasa a ${r.suggestedTarget} kcal (${r.adjustment > 0 ? '+' : ''}${r.adjustment} kcal, en carbohidratos). Próximo check-in en 7 días.`
          : 'Meta actual mantenida. Próximo check-in en 7 días.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3 border-golden/60 p-4" aria-label="Check-in semanal">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <ClipboardCheck size={20} className="text-accent" /> Check-in semanal disponible 📊
      </h2>
      <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
        <div className="rounded-xl bg-surfaceHover px-3 py-2">
          <dt className="text-xs text-creamMuted">Comiste en promedio</dt>
          <dd className="font-bold text-cream">{r.avgIntake} kcal</dd>
        </div>
        <div className="rounded-xl bg-surfaceHover px-3 py-2">
          <dt className="text-xs text-creamMuted">Peso de tendencia</dt>
          <dd className="font-bold text-cream">{fmtKg(r.kgPerWeek)}/sem</dd>
        </div>
        <div className="col-span-2 rounded-xl bg-surfaceHover px-3 py-2">
          <dt className="text-xs text-creamMuted">Tu gasto real estimado</dt>
          <dd className="font-bold text-cream">
            {r.estimatedTdee} kcal <span className="font-normal text-creamMuted">(la fórmula decía {goals.tdee})</span>
          </dd>
        </div>
      </dl>
      <p className="text-sm text-cream">
        {r.status === 'en-ritmo'
          ? 'Vas al ritmo que planeaste: no hace falta cambiar la meta.'
          : `Para mantener el ritmo planeado, conviene ${r.adjustment > 0 ? 'subir' : 'bajar'} tu meta ${Math.abs(r.adjustment)} kcal: de ${goals.targetCalories} a ${r.suggestedTarget} kcal por día.`}
        {r.flooredAtTmb && ' (No baja de tu tasa metabólica basal.)'}
      </p>
      <p className="flex gap-1.5 text-xs leading-snug text-creamMuted">
        <Info size={14} className="mt-0.5 shrink-0" />
        Basado en {r.daysLogged} días con comidas y la variación del peso de tendencia (7.700 kcal ≈ 1 kg). Los ajustes son de 100 a 200 kcal por semana.
      </p>
      <div className={`grid gap-2 ${r.status === 'ajustar' ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {r.status === 'ajustar' && (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => decide(true)}>
            Aplicar ajuste a mi meta
          </button>
        )}
        <button type="button" className={r.status === 'ajustar' ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={() => decide(false)}>
          Mantener meta actual
        </button>
      </div>
    </section>
  );
}
