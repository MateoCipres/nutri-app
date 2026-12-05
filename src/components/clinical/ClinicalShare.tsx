import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Copy, Download, Maximize2, Send, X } from 'lucide-react';
import { db } from '../../db/database';
import { buildClinicalShare } from '../../services/clinicalShare';
import { importLink, planFile, planQr, sharePlanFile, shareCode, type PlanQr } from '../../services/clinicalTransfer';
import type { NutritionistPlan } from '../../types/nutrition';

/** Texto de WhatsApp (respaldo sin "compartir archivo"): el enlace ya trae el plan; el familiar sólo lo toca. */
export const whatsappShareText = (url: string) =>
  `Te mando tu plan de KCALA listo para usar 📋\nTocá este enlace en tu celular y se carga solo (no hace falta ninguna clave ni configurar nada):\n${url}`;

/** QR nítido en SVG: un solo trazo, bordes rectos y el margen blanco que piden los lectores. */
export function QrSvg({ qr, label }: { qr: PlanQr; label: string }) {
  const d = useMemo(() => {
    let path = '';
    for (let r = 0; r < qr.size; r++) for (let c = 0; c < qr.size; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return path;
  }, [qr]);
  const side = qr.size + 8;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" className="block h-auto w-full rounded-xl bg-white" data-testid="plan-qr" data-modules={qr.size}>
      <rect width={side} height={side} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/**
 * Compartir el plan con un familiar (v11.4): QR grande en pantalla, "Enviar por WhatsApp (1 toque)" con el archivo
 * adjunto y, de respaldo, el código para copiar y pegar. Sólo plan + medicamentos (+ tolerancia): nunca la API Key.
 */
export function ClinicalShareActions({ plan, compact = false }: { plan: NutritionistPlan; compact?: boolean }) {
  const meds = useLiveQuery(() => db.medications.toArray(), []);
  const tolerance = useLiveQuery(() => db.toleranceLogs.toArray(), []);
  const payload = useMemo(() => (meds && tolerance ? buildClinicalShare(plan, meds, tolerance) : null), [plan, meds, tolerance]);
  const json = payload ? JSON.stringify(payload) : '';
  const [code, setCode] = useState<string | null>(null);
  const [qr, setQr] = useState<PlanQr | null | undefined>(undefined);
  const [big, setBig] = useState(false);
  // El QR a pantalla completa también se cierra con Escape / Atrás del teclado.
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBig(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [big]);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!payload) return;
    let alive = true;
    void shareCode(payload).then((c) => alive && setCode(c));
    void planQr(payload, window.location.origin).then((q) => alive && setQr(q));
    return () => {
      alive = false;
    };
    // `json` resume plan + medicamentos + tolerancia: sólo se rearma si cambió algo.
  }, [json]);

  const file = useMemo(() => (payload ? planFile(payload) : null), [json]);
  const url = code ? importLink(window.location.origin, code) : null;
  const waFallback = url ? `https://wa.me/?text=${encodeURIComponent(whatsappShareText(url))}` : undefined;

  async function sendWhatsApp() {
    if (!file) return;
    const r = await sharePlanFile(file);
    if (r === 'shared') setStatus('Listo: tu familiar abre KCALA, toca "Importar plan" y elige el archivo.');
    // Sin "compartir archivo" (algunas compus y iPhone viejos): WhatsApp con el enlace que carga el plan solo.
    else if (r === 'unsupported' && waFallback) window.open(waFallback, '_blank', 'noopener,noreferrer');
  }

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setStatus('No se pudo copiar solo: mantené apretado el código y elegí "Copiar".');
    }
  }

  function download() {
    if (!file) return;
    const href = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = href;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  const medsCount = payload?.medications.length ?? 0;
  const qrLabel = `Código QR del plan ${plan.name}`;
  return (
    <div className="space-y-3" aria-label="Compartir plan con un familiar">
      {!compact && (
        <p className="text-sm text-creamMuted">
          Pasale el plan{medsCount ? ` y ${medsCount === 1 ? 'el medicamento' : `los ${medsCount} medicamentos`} con sus horarios` : ''} a un familiar: queda listo sin configurar nada ni cargar claves.
        </p>
      )}

      {qr ? (
        <div className="space-y-1">
          {/* Nada encima del QR: un ícono tapando una esquina le complica la lectura a la cámara. */}
          <QrSvg qr={qr} label={qrLabel} />
          <button type="button" className="btn-secondary min-h-[44px] w-full text-sm" onClick={() => setBig(true)} aria-label="Ver el QR más grande">
            <Maximize2 size={16} /> Ver QR en pantalla completa
          </button>
          <p className="text-center text-xs text-creamMuted">
            ¿Están juntos? Que escanee este QR con la cámara de su celular o con "Escanear QR" en KCALA.
            {qr.withoutTolerance ? ' (El QR lleva el plan y los medicamentos; el registro de síntomas va por WhatsApp.)' : ''}
          </p>
        </div>
      ) : qr === null ? (
        <p className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">El plan es muy largo para un QR: mandalo por WhatsApp o con el código.</p>
      ) : (
        <div className="aspect-square w-full animate-pulse rounded-xl bg-surfaceHover" aria-label="Armando el QR" />
      )}

      <button type="button" className="btn-primary min-h-[56px] w-full text-base" disabled={!file || !url} onClick={sendWhatsApp}>
        <Send size={20} /> Enviar por WhatsApp (1 toque)
      </button>

      <div className="space-y-1">
        <label className="field-label" htmlFor="plan-share-code">
          Código del plan (para copiar y pegar)
        </label>
        <div className="flex gap-2">
          <input id="plan-share-code" readOnly value={code ?? ''} onFocus={(e) => e.currentTarget.select()} className="field min-w-0 flex-1 font-mono text-xs" data-testid="plan-share-code" />
          <button type="button" className="btn-secondary shrink-0 px-3" disabled={!code} onClick={copy}>
            {copied ? <Check size={18} /> : <Copy size={18} />} {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
        <p className="text-xs text-creamMuted">Tu familiar lo pega en KCALA con "Pegar código recibido".</p>
      </div>

      <button type="button" className="btn-secondary w-full" disabled={!file} onClick={download}>
        <Download size={18} /> Descargar plan (.json)
      </button>
      {status && (
        <p role="status" className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">
          {status}
        </p>
      )}

      {big && qr && (
        <div className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4 bg-black p-3" role="dialog" aria-modal="true" aria-label="QR del plan en grande">
          <div className="w-full max-w-[min(100vw,100vh)]">
            <QrSvg qr={qr} label={qrLabel} />
          </div>
          <button type="button" className="btn-secondary min-h-[48px]" onClick={() => setBig(false)}>
            <X size={18} /> Cerrar
          </button>
        </div>
      )}
    </div>
  );
}
