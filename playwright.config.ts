import { defineConfig } from '@playwright/test';

/**
 * Pruebas en el navegador sobre el build de producción (con service worker incluido).
 * `npm run test:e2e` compila y levanta `vite preview`; si ya hay uno en el puerto 4173, lo reusa.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
  },
  webServer: {
    command: 'npx vite build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
