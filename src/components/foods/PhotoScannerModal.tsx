import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, ImageUp, Loader2, PencilLine } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { scanNutritionLabel } from '../../services/ocrService';
import type { FoodDraft } from '../../types/nutrition';

interface PhotoScannerModalProps {
  open: boolean;
  apiKey?: string;
  onClose: () => void;
  onExtracted: (draft: FoodDraft, notice?: string) => void;
}

const manualDraft: FoodDraft = {
  name: '',
  unitType: 'g',
  baseAmount: 100,
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  portions: [],
  source: 'ocr',
};

export function PhotoScannerModal({ open, apiKey, onClose, onExtracted }: PhotoScannerModalProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setBusy(false);
    setProgress('');
    setError(null);
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p);
      return null;
    });
  }, [open]);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('El archivo elegido no es una imagen.');
      return;
    }
    setError(null);
    setBusy(true);
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p);
      return URL.createObjectURL(file);
    });
    try {
      const result = await scanNutritionLabel(file, apiKey, setProgress);
      onExtracted(result.draft, result.notice ?? (result.engine === 'gemini' ? 'Datos leídos con Gemini. Revisalos y agregá porciones.' : undefined));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open={open} title="Escanear etiqueta" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-creamMuted">
          Sacale una foto a la tabla nutricional, bien de frente y con luz. {apiKey ? 'Se analiza con Gemini.' : 'Se lee offline en tu celular (cargá tu API Key de Gemini en Perfil para más precisión).'}
        </p>

        {preview && (
          <div className="overflow-hidden rounded-2xl border border-line">
            <img src={preview} alt="Foto de la etiqueta" className="max-h-56 w-full object-contain bg-charcoal" />
          </div>
        )}

        {busy ? (
          <div className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-surfaceHover text-cream" aria-live="polite">
            <Loader2 size={20} className="animate-spin text-golden" />
            <span className="text-sm font-semibold">{progress || 'Procesando…'}</span>
          </div>
        ) : (
          <div className="grid gap-2">
            <button type="button" className="btn-primary min-h-[56px] text-base" onClick={() => cameraRef.current?.click()}>
              <Camera size={22} /> Sacar foto
            </button>
            <button type="button" className="btn-secondary" onClick={() => galleryRef.current?.click()}>
              <ImageUp size={20} /> Elegir de la galería
            </button>
          </div>
        )}

        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFile} />
        <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />

        {error && (
          <div role="alert" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
            <p>{error}</p>
            <button
              type="button"
              className="mt-2 inline-flex min-h-[40px] items-center gap-1 font-bold text-golden"
              onClick={() => onExtracted(manualDraft, 'Completá los valores a mano.')}
            >
              <PencilLine size={16} /> Cargar manualmente
            </button>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
