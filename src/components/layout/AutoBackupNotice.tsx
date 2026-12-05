import { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { onAutoBackup, saveBackupFile, takeUnseenEvent, type AutoBackupEvent } from '../../services/autoBackup';

/**
 * Aviso chico (no bloquea nada): "Tus datos se recuperaron automáticamente" o, después del respaldo de cada 5 días,
 * la opción de guardar una copia del archivo. Se cierra solo o con la cruz. Va debajo del encabezado para no tapar el
 * menú ni el Asistente.
 */
export function AutoBackupNotice() {
  const [event, setEvent] = useState<AutoBackupEvent | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const first = takeUnseenEvent();
    if (first) setEvent(first);
    return onAutoBackup((e) => setEvent((cur) => (cur?.kind === 'restored' && e.kind === 'saved' ? cur : e)));
  }, []);

  useEffect(() => {
    if (!event) return;
    const t = setTimeout(() => setEvent(null), event.kind === 'restored' ? 8000 : 20000);
    return () => clearTimeout(t);
  }, [event]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 4000);
    return () => clearTimeout(t);
  }, [done]);

  if (!event && !done) return null;
  return (
    <div className="fixed inset-x-0 top-[calc(4.25rem+env(safe-area-inset-top))] z-[45] px-3" role="status" aria-live="polite">
      <div className="mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-golden bg-surface p-2 pl-3 shadow-lg shadow-backdrop/15">
        <ShieldCheck size={20} className="shrink-0 text-accent" />
        {done ? (
          <p className="min-w-0 flex-1 text-sm font-semibold text-cream">{done}</p>
        ) : event?.kind === 'restored' ? (
          <p className="min-w-0 flex-1 text-sm font-semibold text-cream">Tus datos se recuperaron automáticamente</p>
        ) : (
          <>
            <p className="min-w-0 flex-1 text-sm font-semibold text-cream">Tus datos quedaron respaldados en este celular. ¿Guardás también una copia?</p>
            <button
              type="button"
              className="btn-primary min-h-[44px] shrink-0 px-3 text-sm"
              onClick={async () => {
                setEvent(null);
                const r = await saveBackupFile().catch(() => null);
                setDone(r === 'compartido' ? 'Copia guardada.' : r === 'descargado' ? 'Copia descargada en el celular.' : r === 'cancelado' ? null : 'No se pudo guardar la copia.');
              }}
            >
              Guardar copia
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Cerrar aviso"
          className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center text-creamMuted"
          onClick={() => {
            setEvent(null);
            setDone(null);
          }}
        >
          <X size={20} />
        </button>
      </div>
    </div>
  );
}
