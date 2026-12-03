import { Stethoscope } from 'lucide-react';

/** Aviso clínico sobrio: KCALA organiza, no indica. */
export function ClinicalDisclaimer({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`flex gap-2 text-xs leading-snug text-creamMuted ${compact ? '' : 'rounded-xl border border-line bg-surface px-3 py-2'}`}>
      <Stethoscope size={14} className="mt-0.5 shrink-0" aria-hidden />
      <span>KCALA organiza las indicaciones cargadas de tu profesional; no reemplaza la consulta médica. Ante cualquier duda o síntoma, consultá a tu médico.</span>
    </p>
  );
}
