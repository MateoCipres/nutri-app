/** @type {import('tailwindcss').Config} */
// Colores por variables CSS: cada modo (data-mode="normal" | "recetada" en <html>) define sus valores en src/index.css.
// Los nombres viejos se mantienen para no tocar cada componente: `charcoal` es el FONDO de la página (marfil o
// manteca), `cream` el texto principal y `creamMuted` el secundario. `ink` es el texto sobre amarillo y `accent`
// el amarillo oscuro para texto chico (el amarillo de marca solo no llega a 4.5:1 sobre fondo claro).
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        charcoal: v('bg'),
        surface: v('surface'),
        surfaceHover: v('surface-2'),
        line: 'var(--c-line)',
        golden: v('gold'),
        accent: v('accent'),
        ink: v('ink'),
        cream: v('text'),
        creamMuted: v('muted'),
        backdrop: v('backdrop'), track: v('track'), limit: v('limit'),
        safe: { DEFAULT: v('safe-bg'), ink: v('safe-ink') },
        caution: { DEFAULT: v('caution-bg'), ink: v('caution-ink') },
        warn: { DEFAULT: v('warn-bg'), ink: v('warn-ink') },
        avoid: { DEFAULT: v('avoid-bg'), ink: v('avoid-ink') },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      transitionTimingFunction: {
        soft: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};
