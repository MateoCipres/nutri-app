import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { buildClinicalShare, CLINICAL_SHARE_PARAM, encodeClinicalShare } from './clinicalShare';
import { fluidGoal } from './foodGuide';
import { importedTitle, PENDING_IMPORT_KEY, readPendingImport, runPendingImport, stashPendingImport } from './pendingImport';
import { parsePrescription } from './planGenerator';
import { createUpdateManager, type UpdateDeps } from './swUpdate';
import { GUIDE_RESPONSE } from './__fixtures__/renalGuide';
import type { Medication, NutritionistPlan } from '../types/nutrition';

/** sessionStorage de mentira: sobrevive a la "recarga" (es la misma pestaña). */
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    size: () => m.size,
  };
}

/** Página de mentira: URL + history.replaceState. */
function page(url: string) {
  const u = new URL(url);
  const loc = { search: u.search, hash: u.hash, pathname: u.pathname };
  const history = {
    replaceState: vi.fn((_s: unknown, _t: string, to?: string | URL | null) => {
      const next = new URL(String(to ?? u.pathname), u.origin);
      loc.search = next.search;
      loc.hash = next.hash;
      loc.pathname = next.pathname;
    }),
  };
  return { loc, history };
}

/** Guía renal real: 9 grupos + procesamiento + líquidos mínimos + medicación. */
const { plan: GUIDE } = parsePrescription(GUIDE_RESPONSE);
const MEDS: Medication[] = [
  { id: 1, name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: true, active: true, createdAt: 1, instructions: 'con el desayuno y la cena' },
  { id: 2, name: 'Furosemida', dose: '40 mg', times: ['09:00'], notify: true, active: true, createdAt: 1 },
  { id: 3, name: 'Carbonato de calcio', dose: '500 mg', times: ['13:00', '21:00'], notify: false, active: true, createdAt: 1, instructions: 'con las comidas' },
];
async function renalLink() {
  const pkg = buildClinicalShare({ ...GUIDE, id: 7, name: 'Plan renal de Rosa' } as NutritionistPlan, MEDS);
  const code = await encodeClinicalShare(pkg);
  return { code, url: `https://kcala.app/?${CLINICAL_SHARE_PARAM}=${code}` };
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.profile.put({ id: 1, appMode: 'estandar' } as never);
});

describe('Enlace del plan a prueba de recargas del service worker', () => {
  it('el enlace largo real (guía renal de 9 grupos + procesamiento + medicación) se decodifica e importa sin errores', async () => {
    const { code, url } = await renalLink();
    expect(url.length).toBeGreaterThan(1500);
    const tab = page(url);
    const storage = memoryStorage();
    const r = await runPendingImport({ loc: tab.loc, storage, history: tab.history });
    expect(r).toEqual({ ok: true, planName: 'Plan renal de Rosa', medsAdded: 3, medsUpdated: 0 });
    const [saved] = await db.nutritionistPlans.toArray();
    expect(saved.active).toBe(true);
    expect(saved.foodGuide).toHaveLength(9);
    expect(saved.foodGuide).toEqual(GUIDE.foodGuide);
    expect(saved.processingRules?.length).toBeGreaterThan(0);
    expect(saved.processingRules).toEqual(GUIDE.processingRules);
    expect(fluidGoal(saved)).toEqual({ type: 'min', ml: 2000 });
    expect((await db.medications.toArray()).map((m) => m.name)).toEqual(['Enalapril', 'Furosemida', 'Carbonato de calcio']);
    expect((await db.profile.get(1))?.appMode).toBe('recetada');
    expect(JSON.stringify(saved)).not.toMatch(/AIza/);
    // Guardado en Dexie → se borra sessionStorage y se limpia la URL.
    expect(storage.size()).toBe(0);
    expect(tab.loc.search).toBe('');
    expect(code.length).toBeLessThan(60_000);
  });

  it('controllerchange recarga en medio: el plan queda en sessionStorage, la URL vuelve sin el parámetro y se importa igual (una sola vez)', async () => {
    const { code, url } = await renalLink();
    const storage = memoryStorage();
    // 1) Abre el enlace: el script de index.html / main.tsx lo copia a sessionStorage antes que nada.
    const first = page(url);
    expect(stashPendingImport(first.loc, storage)).toBe(code);
    expect(storage.getItem(PENDING_IMPORT_KEY)).toBe(code);

    // 2) El SW nuevo toma el control antes de importar → el gestor recarga (una sola vez).
    let swChange = () => {};
    const reload = vi.fn();
    const deps: UpdateDeps = {
      sw: { controller: {}, addEventListener: (_t, fn) => (swChange = fn), register: () => Promise.resolve({ update: () => Promise.resolve() }) },
      doc: { visibilityState: 'visible', addEventListener: () => undefined },
      win: { addEventListener: () => undefined, setInterval: () => 0 },
      reload,
      defer: (fn) => fn(),
    };
    await createUpdateManager(deps).start();
    swChange();
    swChange();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await db.nutritionistPlans.count()).toBe(0);

    // 3) Peor caso: la página recargada vuelve SIN ?importClinicalPlan. Lo que quedó en sessionStorage alcanza.
    const after = page('https://kcala.app/');
    expect(readPendingImport(after.loc, storage)).toBe(code);
    const r = await runPendingImport({ loc: after.loc, storage, history: after.history });
    expect(r).toMatchObject({ ok: true, planName: 'Plan renal de Rosa', medsAdded: 3 });
    expect(await db.nutritionistPlans.count()).toBe(1);
    expect(storage.getItem(PENDING_IMPORT_KEY)).toBeNull();

    // 4) Otra recarga ya no repite nada.
    expect(await runPendingImport({ loc: page('https://kcala.app/').loc, storage, history: after.history })).toBeNull();
    expect(await db.nutritionistPlans.count()).toBe(1);
  });

  it('mientras se guarda el plan, una versión nueva espera y recarga recién al terminar', async () => {
    const { url } = await renalLink();
    const tab = page(url);
    const storage = memoryStorage();
    let finish!: () => void;
    const slowSave = vi.fn(() => new Promise<{ planId: number; medsAdded: number; medsUpdated: number; toleranceAdded: number }>((res) => (finish = () => res({ planId: 1, medsAdded: 0, medsUpdated: 0, toleranceAdded: 0 }))));
    // El gestor de la app no corre en Node (sin service worker): withUpdateHold igual debe dejar pasar el guardado.
    const p = runPendingImport({ loc: tab.loc, storage, history: tab.history, save: slowSave });
    await vi.waitFor(() => expect(slowSave).toHaveBeenCalled());
    expect(storage.getItem(PENDING_IMPORT_KEY)).not.toBeNull(); // todavía no se guardó: sigue a salvo
    finish();
    expect(await p).toMatchObject({ ok: true });
    expect(storage.getItem(PENDING_IMPORT_KEY)).toBeNull();
  });

  it('si falla el guardado queda pendiente para reintentar; si el enlace está dañado se descarta y se avisa', async () => {
    const { url } = await renalLink();
    const storage = memoryStorage();
    const tab = page(url);
    const failed = await runPendingImport({ loc: tab.loc, storage, history: tab.history, save: () => Promise.reject(new TypeError('QuotaExceeded')) });
    expect(failed).toMatchObject({ ok: false });
    expect(storage.getItem(PENDING_IMPORT_KEY)).not.toBeNull();
    // Al reintentar (otra apertura) se importa bien.
    expect(await runPendingImport({ loc: page('https://kcala.app/').loc, storage, history: tab.history })).toMatchObject({ ok: true });

    const broken = page(`https://kcala.app/?${CLINICAL_SHARE_PARAM}=zDAÑADO`);
    const s2 = memoryStorage();
    s2.setItem(PENDING_IMPORT_KEY, 'jnoesjson');
    const r = await runPendingImport({ loc: page('https://kcala.app/').loc, storage: s2, history: broken.history });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/incompleto o dañado/) });
    expect(s2.size()).toBe(0);
  });

  it('acepta el parámetro en el #hash y el aviso nombra el plan', async () => {
    const { code } = await renalLink();
    const storage = memoryStorage();
    expect(stashPendingImport({ search: '', hash: `#${CLINICAL_SHARE_PARAM}=${code}` }, storage)).toBe(code);
    expect(stashPendingImport({ search: '?action=scan', hash: '' }, memoryStorage())).toBeNull();
    expect(importedTitle('Rosa')).toBe('✅ Plan médico de Rosa cargado correctamente');
    expect(importedTitle('Plan renal de Rosa')).toBe('✅ Plan médico «Plan renal de Rosa» cargado correctamente');
  });
});
