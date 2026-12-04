import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Send } from 'lucide-react';
import { db } from '../../db/database';
import { buildClinicalShare, clinicalShareUrl, encodeClinicalShare } from '../../services/clinicalShare';
import type { NutritionistPlan } from '../../types/nutrition';

/** Texto de WhatsApp: el enlace ya trae el plan; el familiar sólo lo toca. */
export const whatsappShareText = (url: string) =>
  `Te mando tu plan de KCALA listo para usar 📋\nTocá este enlace en tu celular y se carga solo (no hace falta ninguna clave ni configurar nada):\n${url}`;

/**
 * "Enviar plan listo por WhatsApp 📲" y "Descargar plan (.json)".
 * Exporta sólo el plan y los medicamentos con sus horarios: nunca la API Key ni el perfil.
 * El enlace se arma antes del toque para que el navegador no bloquee la apertura de WhatsApp.
 */
export function ClinicalShareActions({ plan, compact = false }: { plan: NutritionistPlan; compact?: boolean }) {
  const meds = useLiveQuery(() => db.medications.toArray(), []);
  const tolerance = useLiveQuery(() => db.toleranceLogs.toArray(), []);
  const [url, setUrl] = useState<string | null>(null);
  const payload = meds && tolerance ? buildClinicalShare(plan, meds, tolerance) : null;
  const json = payload ? JSON.stringify(payload, null, 2) : '';

  useEffect(() => {
    if (!payload) return;
    let alive = true;
    void encodeClinicalShare(payload).then((code) => alive && setUrl(clinicalShareUrl(window.location.origin, code)));
    return () => {
      alive = false;
    };
    // `json` resume plan + medicamentos: sólo se rearma el enlace si cambió algo.
  }, [json]);

  function download() {
    const name = `plan-kcala-${plan.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'clinico'}.json`;
    const href = URL.createObjectURL(new File([json], name, { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  const medsCount = payload?.medications.length ?? 0;
  return (
    <div className="space-y-2" aria-label="Compartir plan con un familiar">
      {!compact && (
        <p className="text-xs text-creamMuted">
          Mandale el plan{medsCount ? ` y ${medsCount === 1 ? 'el medicamento' : `los ${medsCount} medicamentos`} con sus horarios` : ''} a un familiar: lo abre y queda listo, sin configurar nada ni cargar claves.
        </p>
      )}
      <a
        className={`btn-primary w-full ${url ? '' : 'pointer-events-none opacity-50'}`}
        href={url ? `https://wa.me/?text=${encodeURIComponent(whatsappShareText(url))}` : undefined}
        target="_blank"
        rel="noopener noreferrer"
        aria-disabled={!url}
      >
        <Send size={18} /> Enviar plan listo por WhatsApp 📲
      </a>
      <button type="button" className="btn-secondary w-full" disabled={!payload} onClick={download}>
        <Download size={18} /> Descargar plan (.json)
      </button>
    </div>
  );
}
