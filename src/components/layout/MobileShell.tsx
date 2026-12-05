import { holdUpdates } from '../../services/swUpdate';
import { useEffect, type ReactNode } from 'react';
import { useOnline } from '../../hooks/useOnline';
import { BookOpen, Camera, ChartLine, ChefHat, Dumbbell, MessageCircle, Target, UtensilsCrossed, X, type LucideIcon } from 'lucide-react';

export type TabId = 'diario' | 'alimentos' | 'escanear' | 'entrenos' | 'progreso' | 'perfil' | 'recetas';

const TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'diario', label: 'Hoy', icon: BookOpen },
  { id: 'alimentos', label: 'Base', icon: UtensilsCrossed },
  { id: 'escanear', label: 'Foto', icon: Camera },
  { id: 'entrenos', label: 'Entrenos', icon: Dumbbell },
  { id: 'progreso', label: 'Progreso', icon: ChartLine },
  { id: 'perfil', label: 'Perfil', icon: Target },
];

/** Modo Dieta Recetada: sin Base, Foto ni Entrenos. */
const CLINICAL_TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'diario', label: 'Hoy', icon: BookOpen },
  { id: 'recetas', label: 'Recetas', icon: ChefHat },
  { id: 'progreso', label: 'Progreso', icon: ChartLine },
  { id: 'perfil', label: 'Perfil', icon: Target },
];

interface MobileShellProps {
  tab: TabId;
  onTabChange: (tab: TabId) => void;
  children: ReactNode;
  clinical?: boolean;
  /** v12: acceso rápido al Asistente desde la cabecera. */
  onAssistant?: () => void;
}

/** "Sábado, 5 Dic" (hoy, en castellano). */
function headerDate(): string {
  const d = new Date();
  const wd = d.toLocaleDateString('es-AR', { weekday: 'long' });
  const mo = d.toLocaleDateString('es-AR', { month: 'short' }).replace('.', '');
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${d.getDate()} ${mo.charAt(0).toUpperCase()}${mo.slice(1)}`;
}

export function MobileShell({ tab, onTabChange, children, clinical = false, onAssistant }: MobileShellProps) {
  const tabs = clinical ? CLINICAL_TABS : TABS;
  const online = useOnline();
  return (
    <div className="max-w-md mx-auto min-h-screen bg-charcoal text-cream pb-24 selection:bg-golden selection:text-ink overflow-x-clip">
      {/* iPhone (barra de estado translúcida): franja fija del alto de la zona segura para que al bajar nada
          (+1 Vaso, Mate, ½ Litro…) pase por debajo de la hora y la batería. En Android/compu mide 0. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[env(safe-area-inset-top)] bg-charcoal" />
      <header className="app-header flex items-center gap-2 px-5 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1 leading-tight">
          <p className="text-xl font-black tracking-[0.14em] text-cream">KCALA</p>
          <p className="line-clamp-2 text-xs font-medium text-creamMuted">
            {headerDate()} · {clinical ? 'Dieta Recetada' : 'Seguimiento diario'}
          </p>
        </div>
        <span
          className="inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-surface px-2.5 text-xs font-semibold text-creamMuted transition-colors duration-300 ease-soft"
          title={online ? 'Con conexión: la IA de Gemini entiende lo que contás' : 'Sin conexión: KCALA entiende lo que contás con el motor del celular'}
        >
          {online ? '✨ IA Gemini' : '⚡ Offline'}
        </span>
        {onAssistant && (
          <button type="button" onClick={onAssistant} aria-label="Preguntarle al Asistente" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-golden text-ink">
            <MessageCircle size={20} />
          </button>
        )}
      </header>
      <main className="screen-content px-5 pt-4">{children}</main>

      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-40 bg-charcoal/90 backdrop-blur-md border-t border-line pb-[env(safe-area-inset-bottom)]"
      >
        <ul className={`max-w-md mx-auto grid h-16 ${clinical ? 'grid-cols-4' : 'grid-cols-6'}`}>
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = id === tab;
            return (
              <li key={id} className="flex">
                <button
                  type="button"
                  onClick={() => onTabChange(id)}
                  aria-current={active ? 'page' : undefined}
                  className="flex min-h-[48px] w-full flex-col items-center justify-center gap-0.5"
                >
                  <span
                    className={`flex h-8 w-12 items-center justify-center rounded-full transition-[background-color,color,transform] duration-300 ease-soft ${
                      active ? 'scale-100 bg-golden text-ink' : 'scale-95 text-creamMuted'
                    }`}
                  >
                    <Icon size={20} strokeWidth={active ? 2.5 : 2} />
                  </span>
                  <span className={`text-[11px] font-semibold transition-colors duration-300 ${active ? 'text-cream' : 'text-creamMuted'}`}>{label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

// Bloqueo del scroll de fondo con contador: con dos hojas abiertas que se cierran en otro orden, el viejo
// "guardar y restaurar overflow" dejaba la página trabada en 'hidden'. Ahora se libera al cerrarse la última.
let scrollLocks = 0;
export function lockPageScroll(): () => void {
  scrollLocks += 1;
  document.documentElement.style.overflowY = 'hidden';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (scrollLocks === 0) {
      document.documentElement.style.overflowY = '';
      document.body.style.overflow = '';
    }
  };
}

/**
 * Red de seguridad: si no hay ninguna hoja abierta, html y body no pueden quedar con overflow hidden
 * (ej. después de importar un plan por enlace o de una recarga a mitad de un modal).
 */
export function releaseStrayScrollLock(): void {
  if (scrollLocks > 0) return;
  document.documentElement.style.overflowY = '';
  document.documentElement.style.overflow = '';
  document.body.style.overflow = '';
}

interface BottomSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/** Modal tipo hoja inferior, pensado para uso con el pulgar. */
export function BottomSheet({ open, title, onClose, children, footer }: BottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const release = lockPageScroll();
    // Con un modal abierto (edición, escaneo, revisión) una actualización espera a que se cierre.
    const releaseUpdate = holdUpdates(`modal: ${title}`);
    window.addEventListener('keydown', onKey);
    return () => {
      release();
      releaseUpdate();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, title]);

  if (!open) return null;

  return (
    <div className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-backdrop/45" onClick={onClose}>
      {/* Franja sólida bajo el reloj / Dynamic Island: con la hoja abierta, el fondo oscurecido no se ve detrás de la hora. */}
      <div aria-hidden="true" data-testid="safe-top-mask" className="pointer-events-none fixed inset-x-0 top-0 h-[env(safe-area-inset-top)] bg-charcoal" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="sheet-panel flex max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-0.5rem))] w-full max-w-md flex-col rounded-t-[1.75rem] bg-charcoal shadow-[0_-12px_40px_rgb(var(--c-backdrop)/0.18)]"
      >
        <header className="flex items-center justify-between gap-2 border-b border-line px-5 py-2">
          {/* Sin truncar: con letra Extra Grande el título se parte en 2 líneas en vez de cortarse con "…". */}
          <h2 className="min-w-0 break-words text-lg font-bold leading-tight text-cream">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface text-cream hover:bg-surfaceHover"
          >
            <X size={22} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">{children}</div>
        {footer && <footer className="border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </div>
    </div>
  );
}
