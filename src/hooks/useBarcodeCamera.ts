import { useCallback, useEffect, useRef, useState } from 'react';

type Html5QrcodeInstance = import('html5-qrcode').Html5Qrcode;

export type CameraStatus = 'off' | 'starting' | 'on';

/** Configuración estable para EAN-13 horizontales en iOS y Android. */
export const BARCODE_SCAN_CONFIG = { fps: 10, qrbox: { width: 250, height: 150 }, aspectRatio: 1.777 };
/** QR del plan de un familiar: cuadro cuadrado grande (los QR del plan son densos). */
export const QR_SCAN_CONFIG = { fps: 10, qrbox: (w: number, h: number) => { const side = Math.floor(Math.min(w, h) * 0.85); return { width: side, height: side }; }, aspectRatio: 1 };

export type ScanKind = 'barcode' | 'qr';

// Estados internos de html5-qrcode: 2 = escaneando, 3 = en pausa.
const RUNNING_STATES = new Set([2, 3]);

/** Detiene todas las pistas de cámara de los <video> dentro de `root` (o de toda la página). */
export function stopVideoTracks(root: ParentNode = document): number {
  let stopped = 0;
  root.querySelectorAll('video').forEach((v) => {
    const stream = v.srcObject;
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach((t) => {
        if (t.readyState === 'live') stopped++;
        t.stop();
      });
    }
    v.srcObject = null;
  });
  return stopped;
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}

const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);

async function createReader(elementId: string, kind: ScanKind): Promise<Html5QrcodeInstance> {
  const { Html5Qrcode, Html5QrcodeSupportedFormats: F } = await import('html5-qrcode');
  return new Html5Qrcode(elementId, {
    verbose: false,
    formatsToSupport: kind === 'qr' ? [F.QR_CODE] : [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
}

/** Elige la cámara trasera por etiqueta (respaldo si `facingMode` falla en algún equipo). */
async function findBackCameraId(): Promise<string | null> {
  const { Html5Qrcode } = await import('html5-qrcode');
  const cams = await Html5Qrcode.getCameras();
  if (!cams.length) return null;
  const back = cams.find((c) => /back|rear|trás|tras|environment|posterior/i.test(c.label));
  return (back ?? cams[cams.length - 1]).id;
}

/**
 * Cámara para códigos de barras que nunca queda colgada:
 * - start y stop se ejecutan en fila (nunca se pisan);
 * - si se pide apagar mientras la cámara todavía arranca, se apaga apenas termina de arrancar;
 * - además de `scanner.stop()` + `clear()`, se detienen a mano las pistas del stream;
 * - se apaga al desmontar, al cambiar de modo y cuando la app pasa a segundo plano.
 */
export function useBarcodeCamera(elementId: string, onDecoded: (code: string) => void, kind: ScanKind = 'barcode') {
  const config = kind === 'qr' ? QR_SCAN_CONFIG : BARCODE_SCAN_CONFIG;
  const [status, setStatus] = useState<CameraStatus>('off');
  const readerRef = useRef<Html5QrcodeInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const wantedRef = useRef(false);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const onDecodedRef = useRef(onDecoded);
  onDecodedRef.current = onDecoded;

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(task, task);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  /** Apaga el hardware sin importar en qué estado haya quedado el lector. */
  const hardStop = useCallback(async () => {
    const reader = readerRef.current;
    readerRef.current = null;
    if (reader) {
      try {
        if (RUNNING_STATES.has(reader.getState())) await withTimeout(reader.stop(), 1500);
      } catch {
        /* no estaba corriendo */
      }
      try {
        reader.clear();
      } catch {
        /* el contenedor ya no existe */
      }
    }
    stopStream(streamRef.current);
    streamRef.current = null;
    const el = containerRef.current ?? document.getElementById(elementId);
    if (el) stopVideoTracks(el);
  }, [elementId]);

  /** Corte inmediato y sincrónico de las pistas conocidas (para desmontes y segundo plano). */
  const killTracksNow = useCallback(() => {
    stopStream(streamRef.current);
    const el = containerRef.current ?? document.getElementById(elementId);
    if (el) stopVideoTracks(el);
  }, [elementId]);

  const stop = useCallback(() => {
    wantedRef.current = false;
    setStatus('off');
    killTracksNow();
    return enqueue(hardStop);
  }, [enqueue, hardStop, killTracksNow]);

  const start = useCallback(() => {
    wantedRef.current = true;
    setStatus('starting');
    return enqueue(async () => {
      await hardStop();
      if (!wantedRef.current) return;
      containerRef.current = document.getElementById(elementId);
      const reader = await createReader(elementId, kind);
      readerRef.current = reader;
      const onSuccess = (decoded: string) => {
        wantedRef.current = false;
        setStatus('off');
        killTracksNow();
        void enqueue(hardStop);
        onDecodedRef.current(decoded);
      };
      const noop = () => undefined;
      try {
        await reader.start({ facingMode: 'environment' }, config, onSuccess, noop);
      } catch (err) {
        if (/permission|notallowed|denied/i.test(String((err as Error)?.message ?? err))) throw err;
        // Algunos equipos rechazan facingMode: se reintenta con la cámara trasera por id.
        const id = await findBackCameraId();
        if (!id) throw err;
        await hardStop();
        const retry = await createReader(elementId, kind);
        readerRef.current = retry;
        await retry.start(id, config, onSuccess, noop);
      }
      const video = containerRef.current?.querySelector('video');
      streamRef.current = video?.srcObject instanceof MediaStream ? video.srcObject : null;
      // Si mientras arrancaba se cerró el modal, se cambió de modo o la app pasó a segundo plano: apagar ya.
      if (!wantedRef.current) await hardStop();
      else setStatus('on');
    }).catch(async (err) => {
      wantedRef.current = false;
      setStatus('off');
      await enqueue(hardStop);
      throw err;
    });
  }, [elementId, enqueue, hardStop, killTracksNow, kind, config]);

  const restart = useCallback(() => {
    killTracksNow();
    return start();
  }, [killTracksNow, start]);

  // Segundo plano (cambio de app, bloqueo de pantalla o PWA minimizada): iOS corta el stream y el visor queda congelado.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && wantedRef.current) void stop();
    };
    const onPageHide = () => {
      if (wantedRef.current) void stop();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [stop]);

  // Desmontaje: corte sincrónico de las pistas y limpieza del lector.
  useEffect(
    () => () => {
      wantedRef.current = false;
      killTracksNow();
      void enqueue(hardStop);
    },
    [enqueue, hardStop, killTracksNow],
  );

  return { status, start, stop, restart };
}
