import { createBackup, db, restoreBackup } from '../db/database';
import { backupFileName, parseBackup, type BackupTable, type KcalaBackup, type Row } from './backupService';

/**
 * Respaldo automático y silencioso (v12.3), sin cuentas ni servicios pagos:
 *  1) Pide al sistema almacenamiento PERSISTENTE (navigator.storage.persist) para que iOS / Android no borren la base.
 *  2) Cada 5 días, si hay datos cargados, guarda una foto completa de Dexie en localStorage, con 2 copias rotativas
 *     (kcal_auto_backup_latest + kcal_auto_backup_prev), comprimida con gzip si el navegador puede, y ofrece (sin
 *     interrumpir) guardar el archivo kcala-respaldo-AAAA-MM-DD.json.
 *  3) Al abrir, si la base quedó VACÍA de golpe y hay una copia, la restaura sola.
 * Nunca cambia el esquema ni pisa datos: la restauración automática sólo corre con la base completamente vacía.
 */

export const AUTO_BACKUP_EVERY_MS = 5 * 24 * 60 * 60 * 1000;
export const KEY_LATEST = 'kcal_auto_backup_latest';
export const KEY_PREV = 'kcal_auto_backup_prev';
export const KEY_AT = 'lastAutoBackupAt';
/** Bloque 2: última copia guardada FUERA del celular (archivo compartido o descargado) y hasta cuándo no se insiste. */
export const KEY_FILE_AT = 'lastFileBackupAt';
export const KEY_FILE_SNOOZE = 'fileBackupSnoozeUntil';
export const FILE_BACKUP_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** Con menos registros que esto todavía no vale la pena pedir una copia (recién instalada). */
export const FILE_BACKUP_MIN_ROWS = 10;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function local(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1) Almacenamiento persistente
// ---------------------------------------------------------------------------

/** Pide (en silencio) que el navegador no desaloje la base. Devuelve si quedó persistente. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!s?.persist) return false;
    if (s.persisted && (await s.persisted())) return true;
    return await s.persist();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Codificación compacta (gzip + base64 si hay CompressionStream; si no, JSON plano)
// ---------------------------------------------------------------------------

const hasGzip = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encodeSnapshot(json: string): Promise<string> {
  if (!hasGzip()) return `json:${json}`;
  try {
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
    return `gz:${toBase64(new Uint8Array(await new Response(stream).arrayBuffer()))}`;
  } catch {
    return `json:${json}`;
  }
}

export async function decodeSnapshot(stored: string): Promise<string> {
  if (stored.startsWith('json:')) return stored.slice(5);
  if (stored.startsWith('gz:')) {
    const stream = new Blob([fromBase64(stored.slice(3))]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  }
  return stored;
}

// ---------------------------------------------------------------------------
// 2) Respaldo cada 5 días
// ---------------------------------------------------------------------------

/** Tablas con cosas que cargó la persona (si todas están vacías, no hay nada que respaldar… ni que pisar). */
const USER_TABLES: BackupTable[] = [
  'entries',
  'waterLogs',
  'medications',
  'medicationLogs',
  'wellbeingLogs',
  'workoutLogs',
  'weightLogs',
  'dailySteps',
  'dailySleep',
  'nutritionistPlans',
  'planDays',
  'clinicalExtras',
  'recipes',
];

export async function userRowCount(): Promise<number> {
  let n = 0;
  for (const t of USER_TABLES) n += await db.table(t).count();
  return n;
}

/**
 * Recortes progresivos para entrar en el cupo de localStorage (~5 MB), sin perder lo que cargó la persona:
 *  0) todo menos la caché de búsquedas online (se vuelve a bajar sola);
 *  1) además, sin los alimentos copiados del catálogo que no usa ninguna comida guardada;
 *  2) además, sin el registro de tolerancia y la lista de compras (lo menos crítico).
 */
export function trimForQuota(backup: KcalaBackup, level: number): KcalaBackup {
  const data: Partial<Record<BackupTable, Row[]>> = { ...backup.data };
  delete data.onlineFoodCache;
  if (level >= 1 && data.foods) {
    const used = new Set<unknown>((data.entries ?? []).map((e) => e.foodId));
    data.foods = data.foods.filter((f) => !f.catalogKey || used.has(f.id));
  }
  if (level >= 2) {
    delete data.toleranceLogs;
    delete data.shoppingItems;
  }
  return { ...backup, data };
}

const isQuota = (err: unknown) => {
  const e = err as DOMException | null;
  return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
};

/** Guarda la copia nueva y rota la anterior. Si no entra, libera la anterior y recorta; nunca tira error. */
export async function storeSnapshot(backup: KcalaBackup, store: Store | null = local()): Promise<boolean> {
  if (!store) return false;
  const prev = store.getItem(KEY_LATEST);
  for (let level = 0; level <= 2; level++) {
    const encoded = await encodeSnapshot(JSON.stringify(trimForQuota(backup, level)));
    for (const keepPrev of [true, false]) {
      try {
        if (keepPrev && prev) store.setItem(KEY_PREV, prev);
        else store.removeItem(KEY_PREV);
        store.setItem(KEY_LATEST, encoded);
        return true;
      } catch (err) {
        if (!isQuota(err)) return false;
      }
    }
  }
  // No entró ni la copia más recortada: se deja la anterior como "última" (mejor una vieja que ninguna).
  try {
    if (prev) store.setItem(KEY_LATEST, prev);
  } catch {
    /* nada más para hacer */
  }
  return false;
}

export function lastAutoBackupAt(store: Store | null = local()): number | null {
  const n = Number(store?.getItem(KEY_AT) ?? 0);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** "hoy", "hace 1 día", "hace 3 días"… */
export function daysAgoLabel(at: number | null, now = Date.now()): string {
  if (!at) return 'todavía no se hizo';
  const d = Math.floor((now - at) / (24 * 60 * 60 * 1000));
  if (d <= 0) return 'hoy';
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}

const readTime = (store: Store | null, key: string) => {
  const n = Number(store?.getItem(key) ?? 0);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Cuándo se guardó la última copia en archivo (Compartir → Archivos / iCloud / Drive, o descarga). */
export const lastFileBackupAt = (store: Store | null = local()) => readTime(store, KEY_FILE_AT);

/** Anota que se guardó una copia fuera del celular (y apaga el recordatorio por una semana). */
export function markFileBackup(now = Date.now(), store: Store | null = local()): void {
  try {
    store?.setItem(KEY_FILE_AT, String(now));
    store?.removeItem(KEY_FILE_SNOOZE);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
  emit({ kind: 'file', at: now });
}

/** "Ahora no": no se vuelve a pedir hasta dentro de `ms` (por defecto, una semana). */
export function snoozeFileBackup(now = Date.now(), ms = FILE_BACKUP_EVERY_MS, store: Store | null = local()): void {
  try {
    store?.setItem(KEY_FILE_SNOOZE, String(now + ms));
  } catch {
    /* nada */
  }
}

/**
 * ¿Toca recordar la copia semanal? Sí, si hay datos de verdad, pasó una semana (o nunca se guardó una) y no se pidió
 * "Ahora no" hace poco. Nunca bloquea: es sólo un aviso.
 */
export function fileBackupDue(rows: number, now = Date.now(), store: Store | null = local()): boolean {
  if (rows < FILE_BACKUP_MIN_ROWS) return false;
  const snooze = readTime(store, KEY_FILE_SNOOZE);
  if (snooze && now < snooze) return false;
  const last = lastFileBackupAt(store);
  return !last || now - last >= FILE_BACKUP_EVERY_MS;
}

/** Si toca, avisa (una vez por apertura) con cuántos días pasaron desde la última copia en archivo. */
let weeklyShown = false;
export async function checkWeeklyFileBackup(now = Date.now()): Promise<boolean> {
  if (weeklyShown) return false;
  try {
    const store = local();
    if (!fileBackupDue(await userRowCount(), now, store)) return false;
    const last = lastFileBackupAt(store);
    weeklyShown = true;
    emit({ kind: 'weekly', days: last ? Math.floor((now - last) / (24 * 60 * 60 * 1000)) : null });
    return true;
  } catch {
    return false;
  }
}
/** Sólo para pruebas. */
export const resetWeeklyShown = () => {
  weeklyShown = false;
};

const listeners = new Set<(e: AutoBackupEvent) => void>();
export type AutoBackupEvent = { kind: 'saved'; at: number } | { kind: 'restored' } | { kind: 'weekly'; days: number | null } | { kind: 'file'; at: number };
export function onAutoBackup(fn: (e: AutoBackupEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
let unseen: AutoBackupEvent | null = null;
/** El último aviso que nadie mostró todavía (el arranque puede terminar antes de que se monte la pantalla). */
export function takeUnseenEvent(): AutoBackupEvent | null {
  const e = unseen;
  unseen = null;
  return e;
}
/** Qué aviso gana si hay dos pendientes: recuperado > copia semanal > respaldo hecho. */
export const rank = (e: AutoBackupEvent) => (e.kind === 'restored' ? 3 : e.kind === 'weekly' ? 2 : e.kind === 'saved' ? 1 : 0);
const emit = (e: AutoBackupEvent) => {
  if (listeners.size) listeners.forEach((fn) => fn(e));
  // "Se recuperaron tus datos" tiene prioridad sobre "respaldo hecho" si ninguno se mostró aún.
  else if (!(unseen && rank(unseen) > rank(e))) unseen = e;
};

let running = false;

/** Hace el respaldo si pasaron 5 días (o si se fuerza). Silencioso: nunca muestra errores ni frena la app. */
export async function runAutoBackup(opts: { force?: boolean; now?: number } = {}): Promise<boolean> {
  if (running) return false;
  const store = local();
  if (!store) return false;
  const now = opts.now ?? Date.now();
  const last = lastAutoBackupAt(store);
  if (!opts.force && last && now - last < AUTO_BACKUP_EVERY_MS) return false;
  running = true;
  try {
    if ((await userRowCount()) === 0) return false;
    const ok = await storeSnapshot(await createBackup(), store);
    if (!ok) return false;
    store.setItem(KEY_AT, String(now));
    // El primer respaldo (recién instalada, casi sin datos) es silencioso: el aviso de "¿Guardás también una copia?"
    // aparece desde el respaldo de cada 5 días.
    if (last) emit({ kind: 'saved', at: now });
    return true;
  } catch {
    return false;
  } finally {
    running = false;
  }
}

/** Archivo para guardar o compartir (el completo, con caché incluida, igual que "Descargar respaldo ahora"). */
export async function backupAsFile(): Promise<File> {
  const backup = await createBackup();
  return new File([JSON.stringify(backup)], backupFileName(), { type: 'application/json' });
}

/** Comparte el archivo si el celular puede; si no, lo descarga. Devuelve cómo quedó. */
export async function saveBackupFile(): Promise<'compartido' | 'descargado' | 'cancelado'> {
  const file = await backupAsFile();
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Respaldo de KCALA' });
      markFileBackup();
      return 'compartido';
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return 'cancelado';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markFileBackup();
  return 'descargado';
}

// ---------------------------------------------------------------------------
// 3) Recuperación automática
// ---------------------------------------------------------------------------

/**
 * Si la base está COMPLETAMENTE vacía (ninguna comida, líquido, remedio, plan…) y hay una copia, la restaura.
 * Prueba la última y, si está dañada, la anterior. Con cualquier dato cargado no hace nada.
 */
export async function autoRestoreIfEmpty(store: Store | null = local()): Promise<boolean> {
  if (!store) return false;
  try {
    if ((await db.entries.count()) > 0 || (await userRowCount()) > 0) return false;
    for (const key of [KEY_LATEST, KEY_PREV]) {
      const stored = store.getItem(key);
      if (!stored) continue;
      try {
        const parsed = parseBackup(await decodeSnapshot(stored));
        // Doble control justo antes de escribir: si algo se cargó mientras tanto, no se toca nada.
        if ((await userRowCount()) > 0) return false;
        await restoreBackup(parsed.backup);
        emit({ kind: 'restored' });
        return true;
      } catch {
        /* copia dañada: probar la anterior */
      }
    }
  } catch {
    /* sin acceso a la base: la app sigue igual */
  }
  return false;
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

let started = false;

/** Se llama una vez al iniciar: persistencia, recuperación si hace falta, respaldo y control al volver a la app. */
export function startAutoBackup(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  void (async () => {
    await requestPersistentStorage();
    await autoRestoreIfEmpty();
    await runAutoBackup();
    await checkWeeklyFileBackup();
  })();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void runAutoBackup().then(() => checkWeeklyFileBackup());
  });
}
