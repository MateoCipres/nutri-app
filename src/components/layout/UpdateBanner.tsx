import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

const CHECK_EVERY_MS = 60 * 60 * 1000;

/** Aviso flotante cuando hay una versión nueva desplegada. No se actualiza solo: el usuario decide cuándo. */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Buscar versiones nuevas cada hora mientras la app está abierta.
      if (registration) setInterval(() => void registration.update().catch(() => undefined), CHECK_EVERY_MS);
    },
  });

  if (!needRefresh) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 px-3" role="status" aria-live="polite">
      <div className="mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-golden bg-surface p-2 pl-3 shadow-lg shadow-black/40">
        <RefreshCw size={18} className="shrink-0 text-golden" />
        <p className="min-w-0 flex-1 text-sm font-semibold text-cream">Nueva versión de KCALA disponible</p>
        <button type="button" className="btn-primary min-h-[40px] shrink-0 px-3 text-sm" onClick={() => void updateServiceWorker(true)}>
          Actualizar ahora
        </button>
        <button
          type="button"
          aria-label="Cerrar aviso de actualización"
          onClick={() => setNeedRefresh(false)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
