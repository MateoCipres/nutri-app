import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3 } from 'lucide-react';
import { db } from '../../db/database';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

type Status = 'ok' | 'off' | 'empty';
export interface AdherenceDay {
  date: string;
  calories: number;
  status: Status;
}

/** Dentro de ±10 % de la meta = cumplido; afuera = desvío; sin comidas = sin registro. */
export function buildAdherence(entries: { date: string; calories: number }[], today: string, days: number, target: number): AdherenceDay[] {
  const totals = new Map<string, number>();
  for (const e of entries) totals.set(e.date, (totals.get(e.date) ?? 0) + e.calories);
  return Array.from({ length: days }, (_, i) => {
    const date = shiftDateKey(today, i - days + 1);
    const kcal = totals.get(date);
    if (kcal == null) return { date, calories: 0, status: 'empty' as const };
    return { date, calories: Math.round(kcal), status: Math.abs(kcal - target) <= target * 0.1 ? ('ok' as const) : ('off' as const) };
  });
}

// Sobre fondo claro: ámbar del modo (≥ 3:1) para lo que está en la meta y rojo ladrillo para lo que no (se distinguen también
// en daltonismo por luminosidad); sin registro, gris cálido tenue.
const COLORS: Record<Status, string> = { ok: 'rgb(var(--c-chart))', off: 'rgb(var(--c-avoid-ink))', empty: 'rgb(var(--c-muted) / 0.3)' };
const LABELS: Record<Status, string> = { ok: 'Dentro de ±10 %', off: 'Fuera de la meta', empty: 'Sin registro' };

const dayLabel = (key: string, long = false) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', long ? { weekday: 'long', day: 'numeric', month: 'short' } : { day: 'numeric' });
};

/** Barras de calorías por día frente a la meta (línea punteada), 7 o 30 días. */
export function AdherenceChart({ targetCalories }: { targetCalories: number }) {
  const [range, setRange] = useState<7 | 30>(7);
  const [selected, setSelected] = useState<string | null>(null);
  const today = toDateKey();
  const entries = useLiveQuery(() => db.entries.where('date').between(shiftDateKey(today, -29), today, true, true).toArray(), [today]);
  const days = useMemo(() => buildAdherence(entries ?? [], today, range, targetCalories), [entries, today, range, targetCalories]);
  const logged = days.filter((d) => d.status !== 'empty');
  const onTarget = logged.filter((d) => d.status === 'ok').length;

  const W = 320;
  const H = 150;
  const top = 12;
  const bottom = 18;
  const maxV = Math.max(targetCalories * 1.3, ...days.map((d) => d.calories));
  const y = (v: number) => top + (1 - v / maxV) * (H - top - bottom);
  const slot = W / days.length;
  const gap = 2;
  const bw = Math.max(3, slot - gap);
  const sel = days.find((d) => d.date === selected) ?? null;

  return (
    <section className="card relative space-y-3 overflow-hidden p-4" aria-label="Adherencia calórica">
      <div className="flex items-center gap-2">
        <BarChart3 size={20} className="shrink-0 text-accent" />
        <h2 className="min-w-0 flex-1 text-base font-bold text-cream">Adherencia calórica</h2>
        <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="radiogroup" aria-label="Período">
          {([7, 30] as const).map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={range === r}
              onClick={() => {
                setRange(r);
                setSelected(null);
              }}
              className={`min-h-[36px] rounded-lg px-2.5 text-xs font-bold ${range === r ? 'bg-golden text-ink' : 'text-creamMuted'}`}
            >
              {r} días
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-creamMuted">
        <span className="font-bold text-cream tabular-nums">
          {onTarget} de {logged.length}
        </span>{' '}
        días registrados dentro de ±10 % de tu meta ({targetCalories} kcal).
      </p>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-manipulation" role="img" aria-label={`Calorías por día de los últimos ${range} días frente a la meta`}>
        <line x1={0} x2={W} y1={H - bottom} y2={H - bottom} style={{ stroke: 'var(--c-line)' }} strokeWidth={1} />
        {days.map((d, i) => {
          const x = i * slot + gap / 2;
          const h = d.status === 'empty' ? 3 : Math.max(3, H - bottom - y(d.calories));
          const yTop = H - bottom - h;
          const active = selected === d.date;
          return (
            <g key={d.date} onClick={() => setSelected(active ? null : d.date)} className="cursor-pointer">
              {/* Zona de toque más grande que la barra */}
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              <path
                d={`M${x},${H - bottom} V${yTop + Math.min(4, h / 2)} Q${x},${yTop} ${x + Math.min(4, bw / 2)},${yTop} H${x + bw - Math.min(4, bw / 2)} Q${x + bw},${yTop} ${x + bw},${yTop + Math.min(4, h / 2)} V${H - bottom} Z`}
                style={{ fill: COLORS[d.status] }}
                opacity={selected && !active ? 0.45 : 1}
              />
              {(range === 7 || i % 5 === 4) && (
                <text x={x + bw / 2} y={H - 4} fontSize="9" style={{ fill: 'rgb(var(--c-muted))' }} textAnchor="middle">
                  {dayLabel(d.date)}
                </text>
              )}
            </g>
          );
        })}
        <line x1={0} x2={W} y1={y(targetCalories)} y2={y(targetCalories)} style={{ stroke: 'rgb(var(--c-text))' }} strokeWidth={1.5} strokeDasharray="5 4" opacity={0.8} />
        <text x={W - 2} y={y(targetCalories) - 4} fontSize="9" style={{ fill: 'rgb(var(--c-text))' }} textAnchor="end">
          Meta {targetCalories}
        </text>
      </svg>

      <p className="min-h-[1.25rem] text-sm text-cream tabular-nums" aria-live="polite">
        {sel
          ? `${dayLabel(sel.date, true)}: ${sel.status === 'empty' ? 'sin registro' : `${sel.calories} kcal (${sel.calories >= targetCalories ? '+' : ''}${sel.calories - targetCalories}) · ${LABELS[sel.status]}`}`
          : 'Tocá una barra para ver el detalle del día.'}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-creamMuted">
        {(Object.keys(LABELS) as Status[]).map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[s] }} aria-hidden /> {LABELS[s]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="w-3 border-t-2 border-dashed border-cream" aria-hidden /> Meta diaria
        </li>
      </ul>
      <table className="sr-only">
        <caption>Calorías por día</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <th>{d.date}</th>
              <td>{d.status === 'empty' ? 'sin registro' : `${d.calories} kcal, ${LABELS[d.status]}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
