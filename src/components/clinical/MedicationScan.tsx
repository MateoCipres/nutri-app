import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, FileText, Loader2, Plus, Save, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { askGeminiMedia, compressImageToBase64 } from '../../services/ocrService';
import { MEDICATION_SCAN_GEMINI_OPTIONS, MEDICATION_SCAN_PROMPT, parseMedicationScan, saveScannedMedications, type ScannedMedication } from '../../services/medicationScan';

const MAX_PDF_BYTES = 15 * 1024 * 1024;
const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });

type Row = ScannedMedication & { include: boolean };

/**
 * "Escanear receta o cajas de medicamentos 📷": fotos (1 o varias) o PDF → Gemini copia lo escrito (temperatura 0) →
 * revisión editable → "Guardar medicamentos". Nada se guarda sin revisar.
 */
export function MedicationScanSheet({ open, apiKey, onClose, onSaved }: { open: boolean; apiKey: string; onClose: () => void; onSaved: (message: string) => void }) {
  const [step, setStep] = useState<'source' | 'loading' | 'review'>('source');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const photosRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setStep('source');
    setRows([]);
    setError(null);
    setSaving(false);
  }, [open]);

  async function read(files: File[], kind: 'fotos' | 'pdf') {
    if (!files.length) return;
    if (!navigator.onLine) return setError('Sin conexión no se puede leer la receta. Probá más tarde o cargá el medicamento a mano.');
    setError(null);
    setStep('loading');
    try {
      let urls: string[];
      if (kind === 'pdf') {
        const pdf = files[0];
        if (pdf.type !== 'application/pdf') throw new Error('El archivo no es un PDF.');
        if (pdf.size > MAX_PDF_BYTES) throw new Error('El PDF pesa más de 15 MB. Probá sacándole fotos.');
        urls = [await readAsDataUrl(pdf)];
      } else {
        urls = await Promise.all(files.slice(0, 8).map((f) => compressImageToBase64(f, 'longest', 1600, 0.88)));
      }
      const found = parseMedicationScan(await askGeminiMedia(MEDICATION_SCAN_PROMPT, urls, apiKey, MEDICATION_SCAN_GEMINI_OPTIONS));
      if (!found.length) throw new Error('no se encontró ningún medicamento. Probá con una foto más cerca y con buena luz.');
      setRows(found.map((m) => ({ ...m, include: true })));
      setStep('review');
    } catch (err) {
      setError(`No se pudo leer: ${(err as Error).message}`);
      setStep('source');
    }
  }

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.include);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const { added, updated } = await saveScannedMedications(chosen);
      const total = added + updated;
      onSaved(`✅ ${total} medicamento${total === 1 ? '' : 's'} guardado${total === 1 ? '' : 's'}${updated ? ` (${updated} actualizado${updated === 1 ? '' : 's'})` : ''}`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      title="Escanear receta o cajas"
      onClose={onClose}
      footer={
        step === 'review' ? (
          <button type="button" className="btn-primary w-full" disabled={saving || !chosen.length} onClick={save}>
            <Save size={18} /> {saving ? 'Guardando…' : 'Guardar medicamentos'}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {step === 'source' && (
          <>
            <p className="text-sm text-creamMuted">Sacale fotos a la receta o a las cajas de los remedios (o subí el PDF). KCALA copia lo que está escrito y te lo muestra para revisar antes de guardar.</p>
            <button type="button" className="btn-primary min-h-[56px] w-full" onClick={() => photosRef.current?.click()}>
              <Camera size={20} /> Fotos de la receta o las cajas
            </button>
            <button type="button" className="btn-secondary min-h-[56px] w-full" onClick={() => pdfRef.current?.click()}>
              <FileText size={20} /> Subir PDF de la receta
            </button>
            <input ref={photosRef} type="file" accept="image/*" multiple className="hidden" aria-label="Fotos de la receta" data-testid="med-scan-photos" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void read(f, 'fotos'); }} />
            <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" aria-label="PDF de la receta" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void read(f, 'pdf'); }} />
            <p className="text-xs text-creamMuted">Las fotos se envían a Gemini (Google) con tu clave sólo para leerlas; no se guardan en KCALA.</p>
          </>
        )}

        {step === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-10 text-center" role="status">
            <Loader2 size={32} className="animate-spin text-golden" />
            <p className="text-sm text-cream">Leyendo la receta…</p>
          </div>
        )}

        {step === 'review' && (
          <>
            <p className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">Revisá nombre, dosis y horarios antes de guardar. Destildá lo que no quieras cargar.</p>
            <ul className="space-y-3">
              {rows.map((r, i) => (
                <li key={i} className={`space-y-2 rounded-2xl border p-3 ${r.include ? 'border-line' : 'border-line opacity-60'}`} aria-label={`Medicamento detectado ${i + 1}`}>
                  <label className="flex min-h-[44px] items-center gap-3">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-[#F5B700]" checked={r.include} onChange={(e) => set(i, { include: e.target.checked })} />
                    <span className="text-sm font-semibold text-cream">Cargar este medicamento</span>
                  </label>
                  <label className="block">
                    <span className="field-label">Nombre</span>
                    <input className="field" value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
                  </label>
                  <label className="block">
                    <span className="field-label">Dosis</span>
                    <input className="field" value={r.dose} placeholder="No figura: completala si la sabés" onChange={(e) => set(i, { dose: e.target.value })} />
                  </label>
                  <label className="block">
                    <span className="field-label">Indicaciones</span>
                    <input className="field" value={r.notes ?? ''} placeholder="Ej. En ayunas" onChange={(e) => set(i, { notes: e.target.value })} />
                  </label>
                  {r.needsConfirmation && (
                    <p className="flex items-start gap-2 rounded-xl border border-golden/60 bg-golden/10 px-3 py-2 text-xs text-cream" role="note">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-golden" />
                      <span>
                        {r.times.length ? 'Horarios sugeridos: confirmalos o cambialos.' : 'La receta no dice horarios: elegí al menos uno.'}
                        {r.frequency ? ` La receta dice: "${r.frequency}".` : ''}
                      </span>
                    </p>
                  )}
                  <fieldset>
                    <legend className="field-label">Horarios</legend>
                    <div className="flex flex-wrap gap-2">
                      {r.times.map((t, k) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          <input type="time" aria-label={`Horario ${k + 1} de ${r.name || 'medicamento'}`} className="field w-[112px] px-2" value={t} onChange={(e) => set(i, { times: r.times.map((x, j) => (j === k ? e.target.value : x)) })} />
                          <button type="button" aria-label={`Quitar horario ${t}`} className="flex h-11 w-9 items-center justify-center text-creamMuted" onClick={() => set(i, { times: r.times.filter((_, j) => j !== k) })}>
                            <X size={16} />
                          </button>
                        </span>
                      ))}
                      <button type="button" className="btn-secondary min-h-[48px]" onClick={() => set(i, { times: [...r.times, r.times.length ? '20:00' : '08:00'] })}>
                        <Plus size={16} /> Horario
                      </button>
                    </div>
                  </fieldset>
                </li>
              ))}
            </ul>
          </>
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
