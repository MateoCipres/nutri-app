import { useEffect, useRef } from 'react';
import { holdUpdates } from '../../services/swUpdate';
import { importedTitle } from '../../services/pendingImport';

/**
 * Aviso grande apenas se importa un plan por enlace (v11.3).
 * No bloquea el scroll de html/body ni deja nada montado al cerrarse: al tocar "Ver comidas de hoy" desaparece entero.
 */
export function ImportedPlanNotice({ info, onClose }: { info: { planName: string; meds: number } | null; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!info) return;
    button.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    // Con el aviso a la vista, una versión nueva espera a que se cierre.
    const release = holdUpdates('aviso de plan importado');
    return () => {
      window.removeEventListener('keydown', onKey);
      release();
    };
  }, [info, onClose]);

  if (!info) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/55 px-4" data-testid="imported-plan-notice">
      <div role="alertdialog" aria-modal="true" aria-labelledby="imported-plan-title" className="card w-full max-w-sm space-y-4 border-golden p-5 text-center shadow-xl shadow-backdrop/15">
        <h2 id="imported-plan-title" className="text-xl font-extrabold leading-snug text-cream">
          {importedTitle(info.planName)}
        </h2>
        <p className="text-base text-creamMuted">
          Ya está activo en modo Dieta Recetada
          {info.meds ? `, con ${info.meds} medicamento${info.meds === 1 ? '' : 's'} y sus horarios` : ''}. No hace falta internet ni ninguna clave.
        </p>
        <button ref={button} type="button" className="btn-primary min-h-[56px] w-full text-lg" onClick={onClose}>
          Ver comidas de hoy
        </button>
      </div>
    </div>
  );
}
