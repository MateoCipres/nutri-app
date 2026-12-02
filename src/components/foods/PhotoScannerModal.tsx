import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Barcode, Camera, CameraOff, ImageUp, Loader2, PencilLine, Search } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { lookupBarcode } from '../../services/foodApiService';
import { scanNutritionLabel } from '../../services/ocrService';
import type { FoodDraft } from '../../types/nutrition';

export type ScannerMode = 'foto' | 'barcode';

interface PhotoScannerModalProps {
  open: boolean;
  initialMode?: ScannerMode;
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

const READER_ID = 'barcode-reader';

type Html5QrcodeInstance = import('html5-qrcode').Html5Qrcode;

async function createReader(): Promise<Html5QrcodeInstance> {
  const { Html5Qrcode, Html5QrcodeSupportedFormats: F } = await import('html5-qrcode');
  return new Html5Qrcode(READER_ID, {
    verbose: false,
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
}

export function PhotoScannerModal({ open, initialMode = 'foto', apiKey, onClose, onExtracted }: PhotoScannerModalProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const barcodeFileRef = useRef<HTMLInputElement>(null);
  const readerRef = useRef<Html5QrcodeInstance | null>(null);
  const [mode, setMode] = useState<ScannerMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [code, setCode] = useState('');

  const stopCamera = useCallback(async () => {
    const reader = readerRef.current;
    readerRef.current = null;
    setCameraOn(false);
    if (!reader) return;
    try {
      if (reader.isScanning) await reader.stop();
      reader.clear();
    } catch {
      /* la cámara ya estaba detenida */
    }
  }, []);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      return;
    }
    stopCamera();
    setBusy(false);
    setProgress('');
    setError(null);
    setCode('');
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p);
      return null;
    });
  }, [open, initialMode, stopCamera]);

  useEffect(() => {
    if (mode !== 'barcode') stopCamera();
  }, [mode, stopCamera]);

  useEffect(() => () => void stopCamera(), [stopCamera]);

  async function findBarcode(raw: string) {
    setError(null);
    setBusy(true);
    setProgress(`Buscando ${raw} en Open Food Facts…`);
    try {
      const draft = await lookupBarcode(raw);
      onExtracted(draft, `Datos de Open Food Facts (código ${raw.replace(/\D/g, '')}). Revisalos y agregá porciones.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function startCamera() {
    setError(null);
    try {
      await stopCamera();
      const reader = await createReader();
      readerRef.current = reader;
      await reader.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: (w: number) => ({ width: Math.round(w * 0.85), height: Math.round(w * 0.4) }) },
        (decoded) => {
          setCode(decoded);
          stopCamera();
          findBarcode(decoded);
        },
        () => {
          /* frame sin código: se sigue intentando */
        },
      );
      setCameraOn(true);
    } catch (err) {
      await stopCamera();
      const msg = String((err as Error)?.message ?? err);
      setError(
        /permission|notallowed/i.test(msg)
          ? 'No hay permiso para usar la cámara. Habilitalo en el navegador o escribí el código a mano.'
          : 'No se pudo abrir la cámara. Probá con una foto del código o escribilo a mano.',
      );
    }
  }

  async function handleBarcodeFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setBusy(true);
    setProgress('Leyendo el código de la foto…');
    try {
      await stopCamera();
      const reader = await createReader();
      const decoded = await reader.scanFile(file, false);
      reader.clear();
      setCode(decoded);
      await findBarcode(decoded);
    } catch {
      setBusy(false);
      setError('No se encontró un código de barras en la foto. Probá más de cerca o escribilo a mano.');
    }
  }

  async function handleLabelFile(e: ChangeEvent<HTMLInputElement>) {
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

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim() && !busy) findBarcode(code.trim());
  };

  return (
    <BottomSheet open={open} title="Escanear" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="tablist">
          {(
            [
              ['foto', 'Foto de etiqueta'],
              ['barcode', 'Código de Barras'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === m ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'foto' ? (
          <>
            <p className="text-sm text-creamMuted">
              Sacale una foto a la tabla nutricional, bien de frente y con luz.{' '}
              {apiKey ? 'Se analiza con Gemini.' : 'Se lee offline en tu celular (cargá tu API Key de Gemini en Perfil para más precisión).'}
            </p>
            {preview && (
              <div className="overflow-hidden rounded-2xl border border-line">
                <img src={preview} alt="Foto de la etiqueta" className="max-h-56 w-full bg-charcoal object-contain" />
              </div>
            )}
            {!busy && (
              <div className="grid gap-2">
                <button type="button" className="btn-primary min-h-[56px] text-base" onClick={() => cameraRef.current?.click()}>
                  <Camera size={22} /> Sacar foto
                </button>
                <button type="button" className="btn-secondary" onClick={() => galleryRef.current?.click()}>
                  <ImageUp size={20} /> Elegir de la galería
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-creamMuted">Apuntá al código de barras del paquete. Los datos se buscan en Open Food Facts (cada 100 g).</p>
            <div id={READER_ID} className={`overflow-hidden rounded-2xl border border-line bg-charcoal ${cameraOn ? '' : 'hidden'}`} />
            {!busy && (
              <div className="grid gap-2">
                {cameraOn ? (
                  <button type="button" className="btn-secondary" onClick={stopCamera}>
                    <CameraOff size={20} /> Apagar cámara
                  </button>
                ) : (
                  <button type="button" className="btn-primary min-h-[56px] text-base" onClick={startCamera}>
                    <Barcode size={22} /> Escanear con la cámara
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => barcodeFileRef.current?.click()}>
                  <ImageUp size={20} /> Leer código desde una foto
                </button>
              </div>
            )}
            <form onSubmit={submitCode} className="flex gap-2">
              <label className="block flex-1">
                <span className="sr-only">Número del código de barras</span>
                <input
                  inputMode="numeric"
                  className="field tabular-nums"
                  placeholder="O escribí el número (ej. 7790…)"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <button type="submit" className="btn-primary shrink-0" disabled={busy || code.replace(/\D/g, '').length < 8} aria-label="Buscar código">
                <Search size={20} />
              </button>
            </form>
          </>
        )}

        {busy && (
          <div className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-surfaceHover px-3 text-cream" aria-live="polite">
            <Loader2 size={20} className="animate-spin text-golden" />
            <span className="text-sm font-semibold">{progress || 'Procesando…'}</span>
          </div>
        )}

        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleLabelFile} />
        <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={handleLabelFile} />
        <input ref={barcodeFileRef} type="file" accept="image/*" className="hidden" onChange={handleBarcodeFile} />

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
