import { useRef, useState, type ReactNode } from 'react';
import { PencilLine, Trash2 } from 'lucide-react';

interface SwipeableFoodRowProps {
  children: ReactNode;
  /** Deslizar a la izquierda: eliminar (con "Deshacer"). */
  onSwipeLeft?: () => void;
  /** Deslizar a la derecha: editar gramos / duplicar. */
  onSwipeRight?: () => void;
  label: string;
}

const THRESHOLD = 80;
const MAX = 120;

/**
 * Fila deslizable sin dependencias (Pointer Events: táctil y mouse).
 * El gesto sólo se toma si el movimiento es claramente horizontal; el scroll vertical sigue funcionando.
 */
export function SwipeableFoodRow({ children, onSwipeLeft, onSwipeRight, label }: SwipeableFoodRowProps) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const horizontal = useRef(false);

  const reset = () => {
    start.current = null;
    horizontal.current = false;
    setDragging(false);
    setDx(0);
  };

  return (
    <div className="relative overflow-hidden" aria-label={label}>
      {/* Fondo revelado al deslizar */}
      <div className="absolute inset-0 flex items-stretch justify-between" aria-hidden>
        <div className={`flex items-center gap-1.5 bg-golden pl-4 text-sm font-bold text-charcoal transition-opacity ${dx > 0 ? 'opacity-100' : 'opacity-0'}`} style={{ width: Math.max(0, dx) }}>
          <PencilLine size={18} className="shrink-0" />
          {dx > 60 && <span className="truncate">Editar</span>}
        </div>
        <div className={`flex items-center justify-end gap-1.5 bg-red-600 pr-4 text-sm font-bold text-white transition-opacity ${dx < 0 ? 'opacity-100' : 'opacity-0'}`} style={{ width: Math.max(0, -dx) }}>
          {dx < -60 && <span className="truncate">Eliminar</span>}
          <Trash2 size={18} className="shrink-0" />
        </div>
      </div>
      <div
        className={`relative bg-surface ${dragging ? '' : 'transition-transform duration-200'}`}
        style={{ transform: `translateX(${dx}px)`, touchAction: 'pan-y' }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          horizontal.current = false;
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || s.id !== e.pointerId) return;
          const mx = e.clientX - s.x;
          const my = e.clientY - s.y;
          if (!horizontal.current) {
            // El eje vertical es del scroll: sólo se toma el gesto si es claramente horizontal.
            if (Math.abs(my) > 10 && Math.abs(my) >= Math.abs(mx)) return reset();
            if (!(Math.abs(mx) > 15 && Math.abs(mx) > Math.abs(my) * 1.5)) return;
            horizontal.current = true;
            setDragging(true);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }
          const limited = Math.max(onSwipeLeft ? -MAX : 0, Math.min(onSwipeRight ? MAX : 0, mx));
          setDx(limited);
        }}
        onPointerUp={() => {
          const d = dx;
          const wasHorizontal = horizontal.current;
          reset();
          if (!wasHorizontal) return;
          if (d <= -THRESHOLD) onSwipeLeft?.();
          else if (d >= THRESHOLD) onSwipeRight?.();
        }}
        onPointerCancel={reset}
        onClickCapture={(e) => {
          // Un arrastre no debe disparar el botón que quedó debajo del dedo.
          if (dragging) e.stopPropagation();
        }}
      >
        {children}
      </div>
    </div>
  );
}
