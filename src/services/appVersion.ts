import { db } from '../db/database';

/** Versión de la app (package.json, la inyecta vite.config.ts) y del esquema de Dexie. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
export const DB_VERSION: number = db.verno;

/** "11.1.0" → "v11.1" (el parche sólo si no es 0). */
export function shortVersion(v: string): string {
  const [major = '0', minor = '0', patch = '0'] = v.split('.');
  return `v${major}.${minor}${patch !== '0' ? `.${patch}` : ''}`;
}

/** Pie de Perfil: "KCALA • v11.1 • DB v11", para ver en 2 segundos si el celular ya bajó la última versión. */
export const APP_VERSION_LABEL = `KCALA • ${shortVersion(APP_VERSION)} • DB v${DB_VERSION}`;
