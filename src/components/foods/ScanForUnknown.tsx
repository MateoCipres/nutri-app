import { createPortal } from 'react-dom';
import { PhotoScannerModal } from './PhotoScannerModal';
import type { FoodDraft } from '../../types/nutrition';

/**
 * El escáner de siempre (foto de etiqueta o código de barras), abierto desde "⚠️ No reconocido" dentro de otra hoja.
 * Va al <body>: la hoja de la revisión está animada (transform) y un `fixed` adentro quedaría encerrado en ella.
 */
export function ScanForUnknown({ open, apiKey, onClose, onExtracted }: { open: boolean; apiKey?: string; onClose: () => void; onExtracted: (draft: FoodDraft, notice?: string) => void }) {
  if (!open) return null;
  // El aviso de siempre ("…agregá porciones") es de la pantalla de Alimentos: acá sólo se muestran las advertencias.
  return createPortal(
    <PhotoScannerModal
      open
      initialMode="foto"
      apiKey={apiKey}
      onClose={onClose}
      onExtracted={(draft, notice) => onExtracted(draft, notice && !/^Datos leídos con Gemini/.test(notice) ? notice.replace(' y agregá porciones', '') : undefined)}
    />,
    document.body,
  );
}
