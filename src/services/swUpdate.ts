/**
 * Actualización forzada de la PWA (v11.1).
 * El service worker se genera con skipWaiting + clientsClaim (vite.config.ts): una versión nueva se instala y toma el
 * control sola. Acá sólo se decide CUÁNDO recargar, para no cortar a nadie en medio de lo que está cargando:
 *  - si llega apenas se abrió la app y todavía no se tocó nada, se recarga en el acto (el fix se ve en 2 segundos);
 *  - si no, se avisa y se recarga al volver a primer plano (visibilitychange), o antes si la persona toca "Recargar".
 * Al volver a primer plano también se busca una versión nueva, y cada hora mientras la app está abierta.
 */

const CHECK_EVERY_MS = 60 * 60 * 1000;
const FRESH_START_MS = 10_000;

type Listener = (ready: boolean) => void;
let updateReady = false;
const listeners = new Set<Listener>();
let started = false;

export const isUpdateReady = () => updateReady;
export function onUpdateReady(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function reloadToUpdate() {
  window.location.reload();
}

export function startServiceWorker(swUrl = '/sw.js') {
  if (started || typeof window === 'undefined' || !('serviceWorker' in navigator) || import.meta.env.DEV) return;
  started = true;
  const startedAt = Date.now();
  let touched = false;
  window.addEventListener('pointerdown', () => (touched = true), { once: true, capture: true });
  window.addEventListener('keydown', () => (touched = true), { once: true, capture: true });

  // Sin controlador previo es la primera instalación: no hay nada viejo que reemplazar.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || updateReady) return;
    updateReady = true;
    if (document.visibilityState === 'hidden' || (!touched && Date.now() - startedAt < FRESH_START_MS)) return reloadToUpdate();
    listeners.forEach((fn) => fn(true));
  });

  void navigator.serviceWorker
    .register(swUrl, { scope: '/' })
    .then((reg) => {
      const check = () => void reg.update().catch(() => undefined);
      setInterval(check, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (updateReady) reloadToUpdate();
        else check();
      });
    })
    .catch(() => undefined);
}
