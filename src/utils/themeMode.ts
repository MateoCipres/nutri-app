/** Tema por modo: el color vive en variables CSS (src/index.css) según data-mode de <html>. */
export type ThemeMode = 'normal' | 'recetada';

export const THEME_KEY = 'kcala_theme_mode';
/** Color de la barra del sistema (el fondo de cada modo). */
export const THEME_BAR: Record<ThemeMode, string> = { normal: '#FCFBF7', recetada: '#FDF8E7' };

export function applyThemeMode(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.dataset.mode !== mode) root.dataset.mode = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BAR[mode]);
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* sin almacenamiento: sólo esta sesión */
  }
}
