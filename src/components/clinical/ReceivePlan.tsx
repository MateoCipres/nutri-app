import { useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, Loader2, QrCode, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { useBarcodeCamera } from '../../hooks/useBarcodeCamera';
import { friendlyImportError, readClinicalShareFile, type ClinicalSharePayload } from '../../services/clinicalShare';
import { importReceived, payloadFromText, type ReceivedPlan } from '../../services/clinicalTransfer';

const QR_READER_ID = 'plan-qr-reader';

/**
 * Recibir el plan de un familiar con 3 botones grandes (v11.4): escanear su QR, pegar el código o elegir el archivo.
 * Sin internet ni claves: el plan queda activo en Dieta Recetada y no se borra ningún registro.
 */
export function ReceivePlanPanel({ onImported }: { onImported: (r: ReceivedPlan) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState(false);
  const [pasted, setPasted] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  async function load(get: () => Promise<ClinicalSharePayload>) {
    setError(null);
    setBusy(true);
    try {
      const r = await importReceived(await get());
      setManual(false);
      setPasted('');
      onImported(r);
    } catch (err) {
      setError(friendlyImportError(err));
    } finally {
      setBusy(false);
    }
  }

  const camera = useBarcodeCamera(
    QR_READER_ID,
    (text) => {
      setScanning(false);
      void load(() => payloadFromText(text));
    },
    'qr',
  );

  function scan() {
    setError(null);
    setManual(false);
    setScanning(true);
    // El contenedor del lector tiene que estar en pantalla antes de prender la cámara.
    requestAnimationFrame(() =>
      camera.start().catch(() => {
        setScanning(false);
        setError('No se pudo abrir la cámara. Revisá que KCALA tenga permiso de cámara, o pedí el código y tocá "Pegar código recibido".');
      }),
    );
  }

  function stopScan() {
    setScanning(false);
    void camera.stop();
  }

  async function paste() {
    setError(null);
    if (scanning) stopScan();
    let text = '';
    try {
      text = (await navigator.clipboard?.readText?.()) ?? '';
    } catch {
      /* sin permiso para leer el portapapeles: se pega a mano */
    }
    if (text.trim()) return load(() => payloadFromText(text));
    setManual(true);
  }

  return (
    <div className="space-y-3" aria-label="Recibir plan de un familiar">
      <button type="button" className="btn-primary min-h-[56px] w-full text-base" disabled={busy} onClick={scanning ? stopScan : scan}>
        {scanning ? <X size={22} /> : <QrCode size={22} />} {scanning ? 'Dejar de escanear' : '📷 Escanear QR de mi familiar'}
      </button>
      {scanning && (
        <div className="space-y-2">
          <div id={QR_READER_ID} className="aspect-square w-full overflow-hidden rounded-xl bg-black" />
          <p className="text-center text-xs text-creamMuted">Apuntá al QR que tiene tu familiar en su pantalla, bien cerca y derecho.</p>
        </div>
      )}
      <button type="button" className="btn-secondary min-h-[56px] w-full text-base" disabled={busy} onClick={paste}>
        <ClipboardPaste size={22} /> 📋 Pegar código recibido
      </button>
      {manual && (
        <div className="space-y-2">
          <label className="field-label" htmlFor="pasted-plan-code">
            Pegá acá el código (mantené apretado y elegí "Pegar")
          </label>
          <textarea id="pasted-plan-code" className="field min-h-[96px] py-2 font-mono text-xs" value={pasted} onChange={(e) => setPasted(e.target.value)} autoFocus />
          <button type="button" className="btn-primary w-full" disabled={busy || !pasted.trim()} onClick={() => load(() => payloadFromText(pasted))}>
            Cargar plan
          </button>
        </div>
      )}
      <button type="button" className="btn-secondary min-h-[56px] w-full text-base" disabled={busy} onClick={() => fileRef.current?.click()}>
        <FolderOpen size={22} /> 📂 Elegir archivo (.json)
      </button>
      {/* accept="*\/*": en Android un .json recibido por WhatsApp a veces llega sin tipo y con otro filtro aparece grisado. */}
      <input
        ref={fileRef}
        type="file"
        accept="*/*"
        className="hidden"
        aria-label="Archivo del plan recibido"
        data-testid="import-plan-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void load(() => readClinicalShareFile(f));
        }}
      />
      {busy && (
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-cream">
          <Loader2 size={18} className="animate-spin text-golden" /> Cargando el plan…
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
          {error}
        </p>
      )}
    </div>
  );
}

/** Hoja "Recibir plan de un familiar" (desde Hoy y Perfil → Dieta Recetada). */
export function ReceivePlanSheet({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (r: ReceivedPlan) => void }) {
  return (
    <BottomSheet open={open} title="Recibir plan de un familiar" onClose={onClose}>
      <p className="mb-3 text-sm text-creamMuted">
        Cuando el médico cambia la dieta, tu familiar te pasa el plan nuevo y lo cargás con un toque. <span className="font-semibold text-cream">No hace falta ninguna clave ni internet.</span> Los registros anteriores no se borran.
      </p>
      {open && (
        <ReceivePlanPanel
          onImported={(r) => {
            onClose();
            onImported(r);
          }}
        />
      )}
    </BottomSheet>
  );
}
