/**
 * Auto-actualización inmediata de la PWA (v11.2).
 * El service worker se genera con skipWaiting + clientsClaim (vite.config.ts): cada deploy nuevo se instala y toma el
 * control solo. Este gestor:
 *  - busca versión nueva al iniciar, cada 60 s mientras la app está abierta, al volver a primer plano y al recuperar el foco;
 *  - recarga UNA sola vez apenas el SW nuevo toma el control (controllerchange), sin que haya que cerrar la app;
 *  - nunca corta lo que se está haciendo: con un modal abierto, un archivo subiéndose / leyéndose o un campo de texto en
 *    edición, la recarga espera y se hace apenas se cierra el modal, termina la subida o se sale del campo.
 */

export const CHECK_EVERY_MS = 60_000;

export interface UpdateDeps {
  sw: {
    readonly controller: unknown;
    addEventListener(type: 'controllerchange', fn: () => void): void;
    register(url: string, opts: { scope: string }): Promise<{ update(): Promise<unknown> }>;
  };
  doc: { readonly visibilityState: string; addEventListener(type: string, fn: () => void, opts?: boolean | AddEventListenerOptions): void };
  win: { addEventListener(type: string, fn: () => void): void; setInterval(fn: () => void, ms: number): unknown };
  reload: () => void;
  /** ¿Hay un campo de texto en edición? (en la app: el elemento con foco es un input / textarea / editable). */
  isEditing?: () => boolean;
  /** Para diferir el reintento al salir de un campo (en pruebas, inmediato). */
  defer?: (fn: () => void) => void;
  /** Freno contra bucles: false = ya se recargó solo hace muy poco en esta sesión (no se recarga otra vez sola). */
  canAutoReload?: () => boolean;
  /** Build de ESTA copia de la app y cómo leer el publicado (/version.json, sin caché). Distintos = hay versión nueva. */
  buildId?: string;
  remoteBuild?: () => Promise<string | null>;
  /** Si el service worker viejo no suelta el control a tiempo: se lo saca y se recarga desde el servidor. */
  hardReload?: () => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

/** Si a los 15 s de ver una versión nueva publicada el service worker no la tomó, se recarga igual desde el servidor. */
export const FORCE_AFTER_MS = 15_000;

export interface UpdateManager {
  start(swUrl?: string): Promise<void>;
  /** Bloquea la recarga mientras dura algo que no se puede cortar (modal, subida). Devuelve cómo liberarlo. */
  hold(reason: string): () => void;
  /** Hay una versión nueva esperando para recargar. */
  isPending(): boolean;
  onPending(fn: (pending: boolean) => void): () => void;
  /** Recarga ya, aunque haya algo abierto (lo pide la persona desde el aviso). */
  reloadNow(): void;
  /** Busca una versión nueva en el servidor. */
  check(): void;
  /** Botón "Buscar actualización": compara con lo publicado ahora mismo. */
  status(): Promise<'al-dia' | 'nueva' | 'sin-conexion'>;
  /** Trae la versión publicada ya (saca el service worker y recarga desde el servidor; los datos no se tocan). */
  forceUpdate(): void;
}

export function createUpdateManager(deps: UpdateDeps): UpdateManager {
  const holds = new Map<number, string>();
  let nextHold = 1;
  let pending = false;
  let reloading = false;
  let started = false;
  let reg: { update(): Promise<unknown> } | null = null;
  const listeners = new Set<(p: boolean) => void>();
  const editing = deps.isEditing ?? (() => false);
  const defer = deps.defer ?? ((fn: () => void) => setTimeout(fn, 0));
  const canAutoReload = deps.canAutoReload ?? (() => true);

  let stale = false;
  let forceArmed = false;
  const doReload = () => {
    if (reloading) return;
    reloading = true;
    if (stale && deps.hardReload) deps.hardReload();
    else deps.reload();
  };

  /** Recarga si hay versión nueva y nada que la frene; si algo la frena, avisa y espera. */
  const tryReload = () => {
    if (!pending || reloading) return;
    // Con algo abierto, o si ya se recargó sola hace instantes (posible bucle), avisa y espera el toque de la persona.
    if (holds.size > 0 || editing() || !canAutoReload()) {
      listeners.forEach((fn) => fn(true));
      return;
    }
    doReload();
  };

  /** ¿Lo publicado es otra versión? Se le pide al service worker que la baje y, si no la toma a tiempo, se recarga igual. */
  const checkRemote = async () => {
    if (!deps.remoteBuild || !deps.buildId || reloading) return;
    const remote = await deps.remoteBuild().catch(() => null);
    if (!remote || remote === deps.buildId) return;
    if (reg) await reg.update().catch(() => undefined);
    if (forceArmed) return;
    forceArmed = true;
    const force = () => {
      if (reloading) return;
      stale = true;
      pending = true;
      tryReload();
    };
    if (deps.setTimeout) deps.setTimeout(force, FORCE_AFTER_MS);
    else force();
  };

  const check = () => {
    if (reg) void reg.update().catch(() => undefined);
    void checkRemote();
  };

  return {
    async start(swUrl = '/sw.js') {
      if (started) return;
      started = true;
      // Sin controlador previo es la primera instalación (clientsClaim): no hay versión vieja que reemplazar.
      const hadController = !!deps.sw.controller;
      deps.sw.addEventListener('controllerchange', () => {
        if (!hadController) return;
        // Si lo que corre YA es lo publicado (se abrió o recargó la página nueva y el service worker llegó después),
        // no hay nada que recargar ni avisar.
        if (deps.remoteBuild && deps.buildId) {
          void deps
            .remoteBuild()
            .catch(() => null)
            .then((remote) => {
              if (remote && remote === deps.buildId) return;
              pending = true;
              tryReload();
            });
          return;
        }
        pending = true;
        tryReload();
      });
      // Al salir de un campo de texto, si había una recarga esperando, se hace.
      deps.doc.addEventListener('focusout', () => defer(tryReload), true);
      deps.doc.addEventListener('visibilitychange', () => {
        if (deps.doc.visibilityState !== 'visible') return;
        if (pending) tryReload();
        else check();
      });
      deps.win.addEventListener('focus', () => (pending ? tryReload() : check()));
      // Safari (iPhone) a veces vuelve a mostrar la pestaña desde memoria sin avisar con visibilitychange: pageshow sí.
      deps.win.addEventListener('pageshow', () => (pending ? tryReload() : check()));
      try {
        reg = await deps.sw.register(swUrl, { scope: '/' });
      } catch {
        /* sin service worker (navegador viejo o modo privado): igual se compara con lo publicado */
      }
      check();
      deps.win.setInterval(check, CHECK_EVERY_MS);
    },
    hold(reason) {
      const id = nextHold++;
      holds.set(id, reason);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds.delete(id);
        tryReload();
      };
    },
    isPending: () => pending,
    onPending(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    reloadNow: doReload,
    check,
    async status() {
      if (!deps.remoteBuild || !deps.buildId) return 'al-dia';
      const remote = await deps.remoteBuild().catch(() => null);
      if (!remote) return 'sin-conexion';
      return remote === deps.buildId ? 'al-dia' : 'nueva';
    },
    forceUpdate() {
      stale = true;
      doReload();
    },
  };
}

/** Un campo de texto con foco (escribir no se corta por una actualización). */
export function isTextEditing(doc: Document = document): boolean {
  const el = doc.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(type);
}

/** Clave de sesión con la hora de la última recarga automática por versión nueva. */
export const RELOAD_FLAG = 'kcala:sw-auto-reload';
/** Dentro de esta ventana no se vuelve a recargar sola (evita bucles si el SW cambia de control en cada carga). */
export const RELOAD_GUARD_MS = 30_000;

type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Permite UNA recarga automática por ventana de 30 s en esta pestaña y la anota en sessionStorage (sobrevive a la
 * recarga, a diferencia de una variable). Sólo usa sessionStorage: nunca toca IndexedDB (Dexie) ni los datos.
 */
export function allowAutoReload(store: SessionStore | null, now = Date.now()): boolean {
  if (!store) return true;
  try {
    const last = Number(store.getItem(RELOAD_FLAG) ?? 0);
    if (last && now - last >= 0 && now - last < RELOAD_GUARD_MS) return false;
    store.setItem(RELOAD_FLAG, String(now));
  } catch {
    /* modo privado sin storage: se permite (el freno en memoria evita la doble recarga) */
  }
  return true;
}

function sessionStore(): SessionStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Instancia de la app
// ---------------------------------------------------------------------------

let manager: UpdateManager | null = null;

/** Build publicado en el servidor (null sin conexión o si no se pudo leer). */
export async function fetchPublishedBuild(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === 'string' ? j.build : null;
  } catch {
    return null;
  }
}

function appManager(): UpdateManager | null {
  if (manager) return manager;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  manager = createUpdateManager({
    sw: navigator.serviceWorker,
    doc: document,
    win: { addEventListener: (t, fn) => window.addEventListener(t, fn), setInterval: (fn, ms) => window.setInterval(fn, ms) },
    reload: () => window.location.reload(),
    isEditing: () => isTextEditing(),
    canAutoReload: () => allowAutoReload(sessionStore()),
    buildId: typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : undefined,
    remoteBuild: fetchPublishedBuild,
    hardReload: () => {
      // Sólo el service worker (la app se vuelve a bajar del servidor). Los datos están en IndexedDB: no se tocan.
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined)
        .finally(() => window.location.reload());
    },
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  });
  return manager;
}

export function startServiceWorker(swUrl = '/sw.js') {
  if (import.meta.env.DEV) return;
  void appManager()?.start(swUrl);
}

/** Frena la recarga automática mientras dura algo que no se puede cortar. Sin service worker, no hace nada. */
export function holdUpdates(reason: string): () => void {
  return appManager()?.hold(reason) ?? (() => undefined);
}

/** Envuelve una tarea (subida / lectura de archivo) para que una actualización no la corte. */
export async function withUpdateHold<T>(reason: string, task: () => Promise<T>): Promise<T> {
  const release = holdUpdates(reason);
  try {
    return await task();
  } finally {
    release();
  }
}

export const isUpdateReady = () => appManager()?.isPending() ?? false;
/** "Buscar actualización" de Perfil. Sin service worker (modo dev), compara igual con lo publicado. */
export async function updateStatus(): Promise<'al-dia' | 'nueva' | 'sin-conexion'> {
  const m = appManager();
  if (m) return m.status();
  const remote = await fetchPublishedBuild();
  if (!remote) return 'sin-conexion';
  return typeof __BUILD_ID__ === 'string' && remote !== __BUILD_ID__ ? 'nueva' : 'al-dia';
}
export function forceUpdateNow() {
  const m = appManager();
  if (m) m.forceUpdate();
  else window.location.reload();
}
export const onUpdateReady = (fn: (ready: boolean) => void) => appManager()?.onPending(fn) ?? (() => undefined);
export function reloadToUpdate() {
  const m = appManager();
  if (m) m.reloadNow();
  else window.location.reload();
}
