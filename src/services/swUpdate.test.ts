import { describe, expect, it, vi } from 'vitest';
import { CHECK_EVERY_MS, createUpdateManager, type UpdateDeps } from './swUpdate';

/** Navegador falso: guarda los listeners para dispararlos a mano. */
function fakeEnv(opts: { controller?: unknown; editing?: boolean } = {}) {
  const swListeners: Record<string, (() => void)[]> = {};
  const docListeners: Record<string, (() => void)[]> = {};
  const winListeners: Record<string, (() => void)[]> = {};
  const on = (bag: Record<string, (() => void)[]>) => (type: string, fn: () => void) => {
    (bag[type] ??= []).push(fn);
  };
  const state = { editing: opts.editing ?? false, visibility: 'visible' };
  const update = vi.fn(() => Promise.resolve());
  const reload = vi.fn();
  const setInterval = vi.fn();
  const deps: UpdateDeps = {
    sw: {
      controller: 'controller' in opts ? opts.controller : {},
      addEventListener: on(swListeners) as UpdateDeps['sw']['addEventListener'],
      register: vi.fn(() => Promise.resolve({ update })),
    },
    doc: {
      get visibilityState() {
        return state.visibility;
      },
      addEventListener: on(docListeners),
    },
    win: { addEventListener: on(winListeners), setInterval },
    reload,
    isEditing: () => state.editing,
    defer: (fn) => fn(),
  };
  const fire = (bag: Record<string, (() => void)[]>, type: string) => (bag[type] ?? []).forEach((fn) => fn());
  return {
    deps,
    state,
    update,
    reload,
    setInterval,
    controllerChange: () => fire(swListeners, 'controllerchange'),
    focusOut: () => fire(docListeners, 'focusout'),
    visibility: (v: string) => {
      state.visibility = v;
      fire(docListeners, 'visibilitychange');
    },
    windowFocus: () => fire(winListeners, 'focus'),
    windowShow: () => fire(winListeners, 'pageshow'),
  };
}

describe('gestor de actualización de la PWA', () => {
  it('controllerchange dispara una sola recarga limpia (guarda reloading)', async () => {
    const env = fakeEnv();
    const m = createUpdateManager(env.deps);
    await m.start();
    env.controllerChange();
    env.controllerChange();
    env.windowFocus();
    env.visibility('visible');
    m.reloadNow();
    expect(env.reload).toHaveBeenCalledTimes(1);
    expect(m.isPending()).toBe(true);
  });

  it('con un modal abierto o un archivo subiéndose, espera y recarga una vez al cerrarlo', async () => {
    const env = fakeEnv();
    const m = createUpdateManager(env.deps);
    const seen: boolean[] = [];
    m.onPending((p) => seen.push(p));
    await m.start();
    const releaseModal = m.hold('modal: Editar comida');
    const releaseUpload = m.hold('lectura con Gemini');
    env.controllerChange();
    env.windowFocus();
    expect(env.reload).not.toHaveBeenCalled();
    expect(seen).toContain(true);
    releaseModal();
    expect(env.reload).not.toHaveBeenCalled(); // todavía se está subiendo el archivo
    releaseUpload();
    expect(env.reload).toHaveBeenCalledTimes(1);
    releaseUpload(); // liberar dos veces no hace nada
    releaseModal();
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it('con un campo de texto en edición, espera y recarga al salir del campo', async () => {
    const env = fakeEnv({ editing: true });
    const m = createUpdateManager(env.deps);
    await m.start();
    env.controllerChange();
    env.focusOut(); // pasa a otro campo: sigue editando
    expect(env.reload).not.toHaveBeenCalled();
    env.state.editing = false;
    env.focusOut();
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it('la primera instalación (sin controlador previo) no recarga', async () => {
    const env = fakeEnv({ controller: null });
    const m = createUpdateManager(env.deps);
    await m.start();
    env.controllerChange();
    expect(env.reload).not.toHaveBeenCalled();
    expect(m.isPending()).toBe(false);
  });

  it('busca versión al iniciar, cada 60 s, al volver a primer plano y al recuperar el foco', async () => {
    const env = fakeEnv();
    const m = createUpdateManager(env.deps);
    await m.start();
    await m.start(); // iniciar dos veces no duplica nada
    expect(CHECK_EVERY_MS).toBe(60_000);
    expect(env.deps.sw.register).toHaveBeenCalledTimes(1);
    expect(env.update).toHaveBeenCalledTimes(1);
    expect(env.setInterval).toHaveBeenCalledTimes(1);
    expect(env.setInterval).toHaveBeenCalledWith(expect.any(Function), 60_000);
    env.setInterval.mock.calls[0][0]();
    expect(env.update).toHaveBeenCalledTimes(2);
    env.visibility('hidden');
    expect(env.update).toHaveBeenCalledTimes(2);
    env.visibility('visible');
    expect(env.update).toHaveBeenCalledTimes(3);
    env.windowFocus();
    expect(env.update).toHaveBeenCalledTimes(4);
    expect(env.reload).not.toHaveBeenCalled();
  });

  it('sin service worker disponible, la app sigue sin errores', async () => {
    const env = fakeEnv();
    (env.deps.sw.register as ReturnType<typeof vi.fn>).mockImplementation(() => Promise.reject(new Error('no SW')));
    const m = createUpdateManager(env.deps);
    await expect(m.start()).resolves.toBeUndefined();
    // Igual se sigue comparando con la versión publicada cada minuto.
    expect(env.setInterval).toHaveBeenCalledWith(expect.any(Function), CHECK_EVERY_MS);
    expect(env.reload).not.toHaveBeenCalled();
  });

  describe('versión publicada (/version.json) distinta de la que corre', () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const withRemote = (remote: string | null, editing = false) => {
      const env = fakeEnv({ editing });
      const timers: (() => void)[] = [];
      const hardReload = vi.fn();
      Object.assign(env.deps, { buildId: 'aaa', remoteBuild: vi.fn(() => Promise.resolve(remote)), hardReload, setTimeout: (fn: () => void) => timers.push(fn) });
      return { env, timers, hardReload };
    };

    it('igual: no hace nada', async () => {
      const { env, timers } = withRemote('aaa');
      await createUpdateManager(env.deps).start();
      await flush();
      expect(timers).toHaveLength(0);
      expect(env.reload).not.toHaveBeenCalled();
    });

    it('distinta: pide al service worker que la baje y, si a los 15 s no la tomó, recarga desde el servidor', async () => {
      const { env, timers, hardReload } = withRemote('bbb');
      await createUpdateManager(env.deps).start();
      await flush();
      expect(env.update).toHaveBeenCalled();
      expect(timers).toHaveLength(1);
      timers[0]();
      expect(hardReload).toHaveBeenCalledTimes(1);
    });

    it('el service worker nuevo llega cuando ya corre lo publicado: no recarga ni avisa', async () => {
      const { env } = withRemote('aaa');
      const m = createUpdateManager(env.deps);
      await m.start();
      env.controllerChange();
      await flush();
      expect(env.reload).not.toHaveBeenCalled();
      expect(m.isPending()).toBe(false);
    });

    it('distinta y el service worker la toma a tiempo: recarga normal una sola vez', async () => {
      const { env, timers, hardReload } = withRemote('bbb');
      await createUpdateManager(env.deps).start();
      await flush();
      env.controllerChange();
      await flush();
      timers[0]();
      expect(env.reload).toHaveBeenCalledTimes(1);
      expect(hardReload).not.toHaveBeenCalled();
    });

    it('escribiendo: espera a que salgas del campo', async () => {
      const { env, timers, hardReload } = withRemote('bbb', true);
      const m = createUpdateManager(env.deps);
      await m.start();
      await flush();
      timers[0]();
      expect(hardReload).not.toHaveBeenCalled();
      expect(m.isPending()).toBe(true);
      env.state.editing = false;
      env.focusOut();
      expect(hardReload).toHaveBeenCalledTimes(1);
    });

    it('Safari muestra la pestaña desde memoria (pageshow): también compara y actualiza', async () => {
      const { env, timers, hardReload } = withRemote('aaa');
      await createUpdateManager(env.deps).start();
      await flush();
      (env.deps as { remoteBuild: () => Promise<string> }).remoteBuild = () => Promise.resolve('ccc');
      env.windowShow();
      await flush();
      await flush();
      expect(timers).toHaveLength(1);
      timers[0]();
      expect(hardReload).toHaveBeenCalledTimes(1);
    });

    it('botón "Buscar actualización": dice si está al día, si hay nueva o si no hay conexión, y fuerza la nueva', async () => {
      for (const [remote, want] of [['aaa', 'al-dia'], ['bbb', 'nueva'], [null, 'sin-conexion']] as const) {
        const { env, hardReload } = withRemote(remote);
        const m = createUpdateManager(env.deps);
        expect(await m.status()).toBe(want);
        m.forceUpdate();
        expect(hardReload).toHaveBeenCalledTimes(1);
      }
    });

    it('sin conexión (null): no hace nada', async () => {
      const { env, timers } = withRemote(null);
      await createUpdateManager(env.deps).start();
      await flush();
      expect(timers).toHaveLength(0);
    });
  });
});
