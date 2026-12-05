import { useEffect, useState } from 'react';
import { Download, Loader2, Share2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { computeWeeklyShareStats, drawWeeklyCard } from '../../services/weeklyShare';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

/** "Compartir mi semana 📸": genera una imagen 1080×1350 y la comparte o descarga. */
export function WeeklyShareButton() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  async function generate() {
    setBusy(true);
    setStatus(null);
    try {
      const today = toDateKey();
      const since = shiftDateKey(today, -120);
      const [entries, workouts, water] = await Promise.all([
        db.entries.where('date').between(since, today, true, true).toArray(),
        db.workoutLogs.where('date').between(shiftDateKey(today, -6), today, true, true).toArray(),
        db.waterLogs.where('date').between(shiftDateKey(today, -6), today, true, true).toArray(),
      ]);
      const stats = computeWeeklyShareStats({ today, entries, workouts, water });
      const canvas = document.createElement('canvas');
      drawWeeklyCard(canvas, stats);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('el navegador no pudo generar la imagen');
      const f = new File([blob], `kcala-mi-semana-${today}.png`, { type: 'image/png' });
      setFile(f);
      setPreview(URL.createObjectURL(f));
    } catch (err) {
      setStatus(`No se pudo generar la tarjeta: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const canShareFile = !!file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

  async function share() {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: 'Mi semana en KCALA' });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') setStatus('No se pudo compartir: descargá la imagen.');
    }
  }

  function download() {
    if (!file || !preview) return;
    const a = document.createElement('a');
    a.href = preview;
    a.download = file.name;
    a.click();
    setStatus('Imagen descargada.');
  }

  const close = () => {
    setFile(null);
    setPreview(null);
    setStatus(null);
  };

  return (
    <>
      <button type="button" className="btn-primary min-h-[52px] w-full text-base" onClick={generate} disabled={busy}>
        {busy ? <Loader2 size={20} className="animate-spin" /> : null} Compartir mi semana 📸
      </button>
      {status && !preview && <p className="text-sm text-caution-ink">{status}</p>}
      <BottomSheet
        open={!!preview}
        title="Mi semana"
        onClose={close}
        footer={
          <div className={`grid gap-2 ${canShareFile ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {canShareFile && (
              <button type="button" className="btn-primary" onClick={share}>
                <Share2 size={18} /> Compartir
              </button>
            )}
            <button type="button" className={canShareFile ? 'btn-secondary' : 'btn-primary'} onClick={download}>
              <Download size={18} /> Descargar PNG
            </button>
          </div>
        }
      >
        {preview && <img src={preview} alt="Tarjeta con el resumen de tu semana" className="mx-auto w-full max-w-[320px] rounded-2xl border border-line" />}
        {status && (
          <p role="status" className="mt-3 text-center text-sm text-accent">
            {status}
          </p>
        )}
      </BottomSheet>
    </>
  );
}
