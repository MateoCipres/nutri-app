import { useMemo, useState } from 'react';
import { trendWeights } from '../../utils/adaptiveMetabolism';
import type { WeightLog } from '../../types/nutrition';

const shortDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
};
const kg = (n: number) => n.toFixed(1).replace('.', ',');

/** Pesajes diarios (puntos sutiles) + Peso de tendencia (línea dorada), con detalle al tocar. */
export function WeightTrendChart({ logs }: { logs: WeightLog[] }) {
  // La tendencia se calcula con todo el historial y se muestran los últimos 30 pesajes.
  const points = useMemo(() => trendWeights(logs).slice(-30), [logs]);
  const [selected, setSelected] = useState<number | null>(null);
  if (points.length < 2) return null;

  const W = 320;
  const H = 130;
  const pad = 14;
  const values = points.flatMap((p) => [p.weightKg, p.trendKg]);
  const min = Math.min(...values) - 0.3;
  const max = Math.max(...values) + 0.3;
  const x = (i: number) => pad + (i * (W - pad * 2)) / (points.length - 1);
  const y = (v: number) => pad + (1 - (v - min) / (max - min || 1)) * (H - pad * 2 - 10);
  const sel = selected != null ? points[selected] : null;
  const last = points.at(-1)!;

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-manipulation rounded-xl bg-charcoal" role="img" aria-label="Pesajes diarios y peso de tendencia">
        {points.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.weightKg)} r={selected === i ? 5 : 3.5} style={{ fill: 'rgb(var(--c-text))' }} opacity={selected === i ? 0.95 : 0.35} />
        ))}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.trendKg)}`).join(' ')} fill="none" style={{ stroke: 'rgb(var(--c-chart))' }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {selected != null && <line x1={x(selected)} x2={x(selected)} y1={pad / 2} y2={H - 14} style={{ stroke: 'rgb(var(--c-muted))' }} strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />}
        <text x={x(points.length - 1)} y={y(last.trendKg) - 7} fontSize="10" fontWeight="700" style={{ fill: 'rgb(var(--c-text))' }} textAnchor="end">
          {kg(last.trendKg)} kg
        </text>
        <text x={pad} y={H - 3} fontSize="10" style={{ fill: 'rgb(var(--c-muted))' }}>
          {shortDate(points[0].date)}
        </text>
        <text x={W - pad} y={H - 3} fontSize="10" style={{ fill: 'rgb(var(--c-muted))' }} textAnchor="end">
          {shortDate(last.date)}
        </text>
        {/* Zonas de toque por pesaje */}
        {points.map((p, i) => (
          <rect
            key={`hit-${p.date}`}
            x={x(i) - (W - pad * 2) / (points.length - 1) / 2}
            y={0}
            width={Math.max(12, (W - pad * 2) / (points.length - 1))}
            height={H}
            fill="transparent"
            className="cursor-pointer"
            onClick={() => setSelected(selected === i ? null : i)}
          />
        ))}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-creamMuted">
        <li className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-cream/40" aria-hidden /> Pesaje del día
        </li>
        <li className="flex items-center gap-1.5">
          <span className="w-3 border-t-2 border-golden" aria-hidden /> Peso de tendencia
        </li>
      </ul>
      <p className="min-h-[1.25rem] text-sm text-cream tabular-nums" aria-live="polite">
        {sel ? `${shortDate(sel.date)}: pesaste ${kg(sel.weightKg)} kg · tendencia ${kg(sel.trendKg)} kg` : 'Tocá un punto para ver el detalle.'}
      </p>
      <p className="text-xs leading-snug text-creamMuted">
        La tendencia suaviza los saltos diarios por retención de líquidos y glucógeno: mirá la línea, no cada punto.
      </p>
    </div>
  );
}
