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
/** Build de esta copia (commit + hora del deploy) y su fecha: cambia en cada publicación. */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
export const BUILD_DATE: string = typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '';
const buildWhen = () => {
  const d = BUILD_DATE ? new Date(BUILD_DATE) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return ` del ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const APP_VERSION_LABEL = `KCALA • ${shortVersion(APP_VERSION)} • DB v${DB_VERSION}`;
/** "Publicada el 07/12 23:07 · a1b2c3d": para ver que el celular tiene la última publicación. */
export const BUILD_LABEL = `Publicada${buildWhen().replace(' del', ' el')} · ${BUILD_ID.split('-')[0]}`;
