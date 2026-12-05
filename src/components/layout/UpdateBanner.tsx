import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { isUpdateReady, onUpdateReady, reloadToUpdate, startServiceWorker } from '../../services/swUpdate';

/** Aviso cuando hay una versión nueva esperando (algo abierto la frena): se aplica sola al terminar, o ya con "Recargar". */
export function UpdateBanner() {
  const [ready, setReady] = useState(isUpdateReady());
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    startServiceWorker();
    return onUpdateReady(setReady);
  }, []);

  if (!ready || hidden) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[45] px-3" role="status" aria-live="polite">
      <div className="mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-golden bg-surface p-2 pl-3 shadow-lg shadow-backdrop/15">
        <RefreshCw size={18} className="shrink-0 text-accent" />
        <p className="min-w-0 flex-1 text-sm font-semibold text-cream">Hay una versión nueva de KCALA: se aplica sola apenas termines lo que estás haciendo.</p>
        <button type="button" className="btn-primary min-h-[40px] shrink-0 px-3 text-sm" onClick={reloadToUpdate}>
          Recargar
        </button>
        <button
          type="button"
          aria-label="Cerrar aviso de actualización"
          onClick={() => setHidden(true)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
