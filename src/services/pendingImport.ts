import { CLINICAL_SHARE_PARAM, decodeClinicalShare, friendlyImportError, importClinicalShare, type ClinicalSharePayload } from './clinicalShare';
import { withUpdateHold } from './swUpdate';

/**
 * Importación por enlace a prueba de recargas (v11.3).
 * El enlace ?importClinicalPlan=… se copia a sessionStorage apenas abre la página (script en index.html y main.tsx),
 * antes de que el service worker pueda recargar. Si la app se recarga (versión nueva, Android que reabre la pestaña),
 * el plan se sigue importando desde ahí. Sólo se borra cuando el plan quedó guardado en Dexie, o si el enlace está
 * dañado (para no insistir con algo que nunca va a andar).
 */

export const PENDING_IMPORT_KEY = 'kcal_pending_clinical_import';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Loc = Pick<Location, 'search' | 'hash' | 'pathname'>;
type Hist = Pick<History, 'replaceState'>;

const CODE = new RegExp(`(?:^|[?&#])${CLINICAL_SHARE_PARAM}=([A-Za-z0-9_-]+)`);

/** Código del plan en la URL: en ?query o en #hash (algunos lectores mueven los parámetros al hash). */
export function importCodeFromUrl(loc: Pick<Loc, 'search' | 'hash'>): string | null {
  return CODE.exec(loc.search)?.[1] ?? CODE.exec(loc.hash)?.[1] ?? null;
}

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback; // sessionStorage bloqueado (modo privado estricto): se sigue con la URL
  }
};

/** Guarda el código de la URL en sessionStorage. Se llama lo antes posible, antes de cualquier recarga. */
export function stashPendingImport(loc: Pick<Loc, 'search' | 'hash'>, storage: Storage): string | null {
  const code = importCodeFromUrl(loc);
  if (code) safe(() => storage.setItem(PENDING_IMPORT_KEY, code), undefined);
  return code;
}

/** Código a importar: el de la URL (si llegó uno nuevo) o el que quedó guardado antes de una recarga. */
export function readPendingImport(loc: Pick<Loc, 'search' | 'hash'>, storage: Storage): string | null {
  return importCodeFromUrl(loc) ?? safe(() => storage.getItem(PENDING_IMPORT_KEY), null);
}

/** Saca el plan de sessionStorage y de la URL (recargar o volver atrás ya no repite nada). */
export function clearPendingImport(loc: Loc, storage: Storage, history: Hist): void {
  safe(() => storage.removeItem(PENDING_IMPORT_KEY), undefined);
  if (importCodeFromUrl(loc)) history.replaceState(null, '', loc.pathname);
}

export type PendingImportResult =
  | { ok: true; planName: string; medsAdded: number; medsUpdated: number }
  | { ok: false; error: string };

export interface PendingImportDeps {
  loc: Loc;
  storage: Storage;
  history: Hist;
  decode?: (code: string) => Promise<ClinicalSharePayload>;
  save?: typeof importClinicalShare;
}

/**
 * Importa el plan pendiente, si hay uno. Mientras se guarda, una versión nueva de la app espera (no recarga a mitad).
 * - Guardado en Dexie → se borra sessionStorage y se limpia la URL.
 * - Enlace dañado → también se borra (nunca va a andar) y se avisa.
 * - Falló el guardado → queda en sessionStorage: al volver a abrir la app se reintenta.
 */
export async function runPendingImport(deps: PendingImportDeps): Promise<PendingImportResult | null> {
  const { loc, storage, history } = deps;
  const code = readPendingImport(loc, storage);
  if (!code) return null;
  // Por si el script de index.html no llegó a correr (app vieja en caché): se guarda ya.
  safe(() => storage.setItem(PENDING_IMPORT_KEY, code), undefined);
  let payload: ClinicalSharePayload;
  try {
    payload = await (deps.decode ?? decodeClinicalShare)(code);
  } catch (err) {
    clearPendingImport(loc, storage, history);
    return { ok: false, error: friendlyImportError(err) };
  }
  try {
    const { medsAdded, medsUpdated } = await withUpdateHold('importar plan compartido', () => (deps.save ?? importClinicalShare)(payload));
    clearPendingImport(loc, storage, history);
    return { ok: true, planName: payload.plan.name, medsAdded, medsUpdated };
  } catch (err) {
    return { ok: false, error: friendlyImportError(err) };
  }
}

/** "✅ Plan médico de Juan cargado correctamente" (si el nombre ya dice "Plan…", va entre comillas). */
export function importedTitle(planName: string): string {
  const name = planName.trim();
  return /^plan\b/i.test(name) ? `✅ Plan médico «${name}» cargado correctamente` : `✅ Plan médico de ${name} cargado correctamente`;
}

const NO_STORAGE: Storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
/** sessionStorage de la página (en algunos modos privados acceder a él tira error: entonces, sólo la URL). */
export const pageStorage = (): Storage => safe(() => window.sessionStorage, NO_STORAGE);
