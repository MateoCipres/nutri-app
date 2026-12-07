import { useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { BUILD_LABEL } from '../../services/appVersion';
import { forceUpdateNow, updateStatus } from '../../services/swUpdate';

/**
 * "Buscar actualización": la app ya se actualiza sola (al abrirla, al volver a ella y cada minuto); esto es para
 * verlo y, si hiciera falta, traer la versión publicada en un toque. Nunca toca los datos (están en el celular).
 */
export function UpdateCheck() {
  const [state, setState] = useState<'idle' | 'buscando' | 'al-dia' | 'nueva' | 'sin-conexion'>('idle');
  const run = async () => {
    setState('buscando');
    const s = await updateStatus();
    setState(s);
    if (s === 'nueva') setTimeout(forceUpdateNow, 600);
  };
  return (
    <div className="space-y-1 pb-2 text-center" data-testid="update-check">
      <p className="text-xs text-creamMuted tabular-nums" data-testid="app-build">
        {BUILD_LABEL} · se actualiza sola
      </p>
      <button type="button" onClick={run} disabled={state === 'buscando' || state === 'nueva'} className="btn-secondary mx-auto min-h-[44px] px-4 text-sm">
        {state === 'buscando' || state === 'nueva' ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Buscar actualización
      </button>
      <p className="min-h-[1.25rem] text-xs font-semibold text-cream" role="status" aria-live="polite">
        {state === 'al-dia' && (
          <>
            <CheckCircle2 size={14} className="inline text-accent" /> Tenés la última versión
          </>
        )}
        {state === 'nueva' && 'Hay una versión nueva: actualizando… (tus datos no se tocan)'}
        {state === 'sin-conexion' && (
          <>
            <WifiOff size={14} className="inline" /> Sin conexión: se actualiza sola cuando vuelva internet
          </>
        )}
      </p>
    </div>
  );
}
