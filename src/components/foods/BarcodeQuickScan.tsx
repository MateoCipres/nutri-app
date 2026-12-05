import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { useBarcodeCamera } from '../../hooks/useBarcodeCamera';
import { lookupBarcodeCached, saveDraftAsFood } from '../../services/catalogSearch';

interface BarcodeQuickScanProps {
  open: boolean;
  onClose: () => void;
  /** Alimento ya guardado en la base (con id), listo para elegir porción. */
  onFound: (foodId: number) => void;
}

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (opts: { formats: string[] }) => NativeDetector;

const READER_ID = 'quick-barcode-reader';

/**
 * "📷 Escanear código de barras" desde el buscador: BarcodeDetector nativo (EAN-13 / UPC-A) si el navegador lo trae;
 * si no, el lector html5-qrcode. El producto se busca primero en la caché local (offline) y después en Open Food Facts.
 */
export function BarcodeQuickScan({ open, onClose, onFound }: BarcodeQuickScanProps) {
  const Native = (typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector : undefined) ?? null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<'idle' | 'scanning' | 'buscando'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const handled = useRef(false);

  const resolve = async (code: string) => {
    if (handled.current) return;
    handled.current = true;
    setStatus('buscando');
    setError(null);
    try {
      const draft = await lookupBarcodeCached(code);
      const id = await saveDraftAsFood(draft);
      onFound(id);
    } catch (err) {
      handled.current = false;
      setStatus('idle');
      setError((err as Error).message);
    }
  };

  const fallback = useBarcodeCamera(READER_ID, (code) => void resolve(code));

  useEffect(() => {
    if (!open) return;
    handled.current = false;
    setError(null);
    setManual('');
    let stream: MediaStream | null = null;
    let raf = 0;
    let alive = true;
    if (Native) {
      setStatus('scanning');
      const detector = new Native({ formats: ['ean_13', 'upc_a', 'ean_8', 'upc_e'] });
      navigator.mediaDevices
        ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        .then(async (s) => {
          if (!alive) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          const v = videoRef.current;
          if (!v) return;
          v.srcObject = s;
          await v.play().catch(() => undefined);
          const tick = async () => {
            if (!alive || handled.current) return;
            try {
              const found = await detector.detect(v);
              if (found[0]?.rawValue) {
                stream?.getTracks().forEach((t) => t.stop());
                void resolve(found[0].rawValue);
                return;
              }
            } catch {
              /* frame sin datos todavía */
            }
            raf = window.setTimeout(tick, 250);
          };
          void tick();
        })
        .catch(() => {
          setStatus('idle');
          setError('No pude abrir la cámara. Permití el acceso o escribí el número del código.');
        });
    } else {
      setStatus('scanning');
      fallback.start().catch(() => {
        setStatus('idle');
        setError('No pude abrir la cámara. Permití el acceso o escribí el número del código.');
      });
    }
    return () => {
      alive = false;
      window.clearTimeout(raf);
      stream?.getTracks().forEach((t) => t.stop());
      if (!Native) void fallback.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <BottomSheet open={open} title="📷 Escanear código de barras" onClose={onClose}>
      <div className="space-y-3">
        {Native ? (
          <video ref={videoRef} className="aspect-video w-full rounded-2xl bg-black object-cover" muted playsInline aria-label="Cámara" />
        ) : (
          <div id={READER_ID} className="aspect-video w-full overflow-hidden rounded-2xl bg-black" />
        )}
        {status === 'scanning' && <p className="text-sm text-creamMuted">Apuntá al código del envase (EAN-13 / UPC-A). Se lee solo.</p>}
        {status === 'buscando' && (
          <p className="flex items-center gap-2 text-sm text-cream">
            <Loader2 size={16} className="animate-spin" /> Buscando el producto…
          </p>
        )}
        {error && <p className="text-sm text-[#FFF8E6]">{error}</p>}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.replace(/\D/g, '').length >= 8) void resolve(manual);
          }}
        >
          <input className="field min-w-0 flex-1" inputMode="numeric" placeholder="O escribí el número del código" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Número del código de barras" />
          <button type="submit" className="btn-secondary shrink-0" disabled={manual.replace(/\D/g, '').length < 8 || status === 'buscando'}>
            Buscar
          </button>
        </form>
      </div>
    </BottomSheet>
  );
}
