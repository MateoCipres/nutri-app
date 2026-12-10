import { holdUpdates, withUpdateHold } from '../../services/swUpdate';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, Download, Share2, ShieldCheck, Upload } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { createBackup, restoreBackup } from '../../db/database';
import { backupFileName, parseBackup, type ParsedBackup } from '../../services/backupService';
import { daysAgoLabel, lastAutoBackupAt, lastFileBackupAt, markFileBackup, onAutoBackup, runAutoBackup } from '../../services/autoBackup';

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function backupFile(): Promise<{ file: File; total: number }> {
  const backup = await createBackup();
  const total = Object.values(backup.data).reduce((a, rows) => a + (rows?.length ?? 0), 0);
  const file = new File([JSON.stringify(backup, null, 2)], backupFileName(), { type: 'application/json' });
  return { file, total };
}

const formatDate = (iso: string) =>
  iso ? new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : 'fecha desconocida';

/** Respaldo y Seguridad de Datos: exportar, compartir e importar con confirmación. */
export function BackupSection() {
  const importRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<ParsedBackup | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoAt, setAutoAt] = useState<number | null>(() => lastAutoBackupAt());
  const [fileAt, setFileAt] = useState<number | null>(() => lastFileBackupAt());
  useEffect(
    () =>
      onAutoBackup((e) => {
        if (e.kind === 'saved') setAutoAt(e.at);
        if (e.kind === 'file') setFileAt(e.at);
      }),
    [],
  );

  async function handleExport() {
    try {
      const { file, total } = await backupFile();
      downloadFile(file);
      markFileBackup();
      setMessage({ ok: true, text: `Respaldo descargado: ${file.name} (${total} registros).` });
      void runAutoBackup({ force: true }); // de paso, renueva la copia guardada en el celular
    } catch (err) {
      setMessage({ ok: false, text: `No se pudo exportar: ${(err as Error).message}` });
    }
  }

  async function handleShare() {
    try {
      const { file } = await backupFile();
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Respaldo de KCALA' });
          markFileBackup();
          setMessage({ ok: true, text: 'Respaldo compartido. Guardalo en Archivos, iCloud o Drive.' });
        } catch (err) {
          if ((err as DOMException)?.name !== 'AbortError') throw err;
        }
        return;
      }
      downloadFile(file);
      markFileBackup();
      setMessage({ ok: true, text: 'Este navegador no permite compartir archivos: el respaldo se descargó.' });
    } catch (err) {
      setMessage({ ok: false, text: `No se pudo compartir: ${(err as Error).message}` });
    }
  }

  async function handlePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMessage(null);
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error('El archivo es demasiado grande para ser un respaldo.');
      setPending(parseBackup(await withUpdateHold('lectura de respaldo', () => file.text())));
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  }

  async function confirmRestore() {
    if (!pending) return;
    setBusy(true);
    try {
      await withUpdateHold('restaurar respaldo', () => restoreBackup(pending.backup));
      setMessage({ ok: true, text: `Respaldo restaurado: ${pending.summary.counts.comidas} comidas y ${pending.summary.counts.entrenos} entrenos.` });
      setPending(null);
    } catch (err) {
      setMessage({ ok: false, text: `No se restauró nada (los datos actuales siguen intactos): ${(err as Error).message}` });
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  // Con un respaldo elegido y sin confirmar, una actualización espera.
  useEffect(() => (pending ? holdUpdates('respaldo a confirmar') : undefined), [pending]);

  const c = pending?.summary.counts;

  return (
    <section className="card space-y-3 p-4" aria-label="Respaldo y Seguridad de Datos">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <ShieldCheck size={20} className="text-accent" /> Respaldo y Seguridad de Datos
      </h2>
      <p className="text-sm text-creamMuted">
        Tus datos viven en este celular. Cada 5 días KCALA guarda sola una copia acá mismo y, si un día la app aparece vacía, la recupera
        sin que hagas nada. Para cambiar de teléfono, descargá el respaldo y restauralo en el nuevo. El archivo no incluye tu API Key.
      </p>
      <p className="text-sm font-semibold text-cream" data-testid="file-backup-at">
        Último respaldo guardado fuera del celular: {daysAgoLabel(fileAt)}
      </p>
      <p className="text-sm text-creamMuted" data-testid="auto-backup-at">
        Último respaldo automático: {daysAgoLabel(autoAt)}
      </p>
      <div className="grid grid-cols-1 gap-2">
        <button type="button" className="btn-primary min-h-[48px]" onClick={handleExport}>
          <Download size={18} /> Descargar respaldo ahora
        </button>
        <button type="button" className="btn-secondary min-h-[48px]" onClick={() => importRef.current?.click()}>
          <Upload size={18} /> Restaurar archivo
        </button>
      </div>
      <button type="button" className="btn-secondary w-full" onClick={handleShare}>
        <Share2 size={18} /> Guardar en Archivos / iCloud (compartir)
      </button>
      <input ref={importRef} type="file" accept="application/json,.json" className="hidden" onChange={handlePick} />
      {message && (
        <p role="status" className={`text-sm ${message.ok ? 'text-accent' : 'text-caution-ink'}`}>
          {message.text}
        </p>
      )}

      <BottomSheet
        open={pending !== null}
        title="¿Restaurar este respaldo?"
        onClose={() => !busy && setPending(null)}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-secondary" onClick={() => setPending(null)} disabled={busy}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" onClick={confirmRestore} disabled={busy}>
              {busy ? 'Restaurando…' : 'Restaurar'}
            </button>
          </div>
        }
      >
        {pending && c && (
          <div className="space-y-3 text-sm">
            <p className="text-cream">
              Respaldo del <span className="font-semibold">{formatDate(pending.summary.exportedAt)}</span>
              {pending.summary.legacy && <span className="text-creamMuted"> (versión anterior de la app)</span>}.
            </p>
            <ul className="grid grid-cols-2 gap-2 tabular-nums">
              {(
                [
                  ['Comidas', c.comidas],
                  ['Entrenos', c.entrenos],
                  ['Suplementos', c.suplementos],
                  ['Recetas', c.recetas],
                  ['Alimentos', c.alimentos],
                  ['Registros de agua', c.agua],
                ] as const
              ).map(([label, n]) => (
                <li key={label} className="rounded-xl bg-charcoal px-3 py-2">
                  <span className="block text-xs text-creamMuted">{label}</span>
                  <span className="text-lg font-bold text-cream">{n}</span>
                </li>
              ))}
            </ul>
            <p className="flex gap-2 rounded-xl bg-caution p-3 text-cream">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-caution-ink" />
              Los datos de este celular se reemplazan por los del respaldo{pending.backup.data.workoutLogs ? '' : ' (este respaldo no trae entrenos: los tuyos se conservan)'}. Tu API Key
              se mantiene.
            </p>
          </div>
        )}
      </BottomSheet>
    </section>
  );
}
