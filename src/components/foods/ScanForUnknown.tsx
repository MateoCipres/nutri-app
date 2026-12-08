import { createPortal } from 'react-dom';
import { PhotoScannerModal } from './PhotoScannerModal';
import type { FoodDraft } from '../../types/nutrition';
import { askGeminiJson, compressImageToBase64 } from '../../services/ocrService';
import { itemsFromAi, PLATE_PROMPT, plateToDraft } from '../../utils/naturalLanguageParser';

/**
 * El escáner de siempre (foto de etiqueta o código de barras), abierto desde "⚠️ No reconocido" dentro de otra hoja.
 * Si la foto es de un plato (Gemini no encontró tabla), se reconoce el plato y se suma en un solo alimento.
 * Va al <body>: la hoja de la revisión está animada (transform) y un `fixed` adentro quedaría encerrado en ella.
 */
export function ScanForUnknown({ open, apiKey, name, plates = false, onClose, onExtracted }: { open: boolean; apiKey?: string; name?: string; /** Reconocer platos (sólo modo Normal: en la dieta recetada no se estima). */ plates?: boolean; onClose: () => void; onExtracted: (draft: FoodDraft, notice?: string) => void }) {
  if (!open) return null;
  const plate = async (file: File) => {
    try {
      const dataUrl = await compressImageToBase64(file, 'longest');
      const draft = plateToDraft(itemsFromAi(await askGeminiJson(PLATE_PROMPT, dataUrl, apiKey ?? ''), []), name ?? 'Plato de la foto');
      if (draft) onExtracted(draft, '📷 Plato reconocido por la foto: revisá los gramos.');
      else onExtracted({ name: name ?? '', unitType: 'g', baseAmount: 100, calories: NaN, protein: NaN, carbs: NaN, fat: NaN, portions: [], source: 'ocr' }, 'No reconocí comida en la foto. Completá los valores a mano.');
    } catch (err) {
      onExtracted({ name: name ?? '', unitType: 'g', baseAmount: 100, calories: NaN, protein: NaN, carbs: NaN, fat: NaN, portions: [], source: 'ocr' }, `No se pudo analizar la foto (${(err as Error).message}). Completá los valores a mano.`);
    }
  };
  // El aviso de siempre ("…agregá porciones") es de la pantalla de Alimentos: acá sólo se muestran las advertencias.
  return createPortal(
    <PhotoScannerModal
      open
      initialMode="foto"
      apiKey={apiKey}
      onClose={onClose}
      onPlate={apiKey && plates ? plate : undefined}
      onExtracted={(draft, notice) => onExtracted(draft, notice && !/^Datos leídos con Gemini/.test(notice) ? notice.replace(' y agregá porciones', '') : undefined)}
    />,
    document.body,
  );
}
