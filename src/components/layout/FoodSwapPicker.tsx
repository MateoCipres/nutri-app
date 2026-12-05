import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';

export interface SwapOption {
  key: string;
  label: string;
  /** Detalle chico a la derecha ("70 kcal/100 g", "Tuyo"). */
  sub?: string;
  /** Semáforo de Dieta Recetada. */
  emoji?: string;
  /** Pide un segundo toque antes de elegirlo (🔴 en Dieta Recetada). */
  warn?: string;
  /** Lo elegido (el FoodItem en modo Normal). */
  payload?: unknown;
}

/**
 * Buscador compacto para cambiar un alimento dentro de "Revisá antes de guardar": se abre debajo del ítem (no es otra
 * hoja), arranca con el nombre actual seleccionado para escribir encima y devuelve lo elegido.
 */
export function FoodSwapPicker({ current, search, onPick, onClose }: { current: string; search: (q: string) => SwapOption[]; onPick: (o: SwapOption) => void; onClose: () => void }) {
  const [q, setQ] = useState(current);
  const [confirm, setConfirm] = useState<string | null>(null);
  const results = useMemo(() => search(q), [q, search]);
  return (
    <div className="mt-1.5 space-y-1.5 rounded-xl border border-line bg-charcoal p-2" data-testid="food-swap-picker">
      <div className="flex items-center gap-1.5">
        <label className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" aria-hidden />
          <input
            className="field h-11 min-h-0 pl-9 text-base"
            aria-label={`Cambiar ${current} por`}
            placeholder="Buscá el alimento correcto"
            value={q}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setQ(e.target.value);
              setConfirm(null);
            }}
          />
        </label>
        <button type="button" onClick={onClose} aria-label="Cerrar buscador" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-creamMuted hover:bg-surfaceHover">
          <X size={20} />
        </button>
      </div>
      <ul className="max-h-64 space-y-1 overflow-y-auto" aria-label="Alimentos para cambiar">
        {results.map((o) => (
          <li key={o.key}>
            <button
              type="button"
              className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl bg-surface px-3 text-left"
              onClick={() => {
                if (o.warn && confirm !== o.key) {
                  setConfirm(o.key);
                  return;
                }
                onPick(o);
              }}
            >
              <span className="min-w-0 break-words font-semibold text-cream">
                {o.emoji ? `${o.emoji} ` : ''}
                {o.label}
              </span>
              {o.sub && <span className="shrink-0 text-xs text-creamMuted tabular-nums">{o.sub}</span>}
            </button>
            {confirm === o.key && o.warn && (
              <p role="alert" className="px-1 pt-1 text-sm font-semibold text-avoid-ink">
                {o.warn} Tocalo otra vez para elegirlo igual.
              </p>
            )}
          </li>
        ))}
        {q.trim().length >= 2 && !results.length && <li className="px-1 text-sm text-creamMuted">Sin resultados: probá con otra palabra.</li>}
      </ul>
    </div>
  );
}
