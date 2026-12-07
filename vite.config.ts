/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const APP_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

const iconSvg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'><rect width='512' height='512' rx='112' fill='#1C1C1C'/><circle cx='256' cy='256' r='150' fill='none' stroke='#333333' stroke-width='40'/><path d='M256 106 A150 150 0 1 1 113 302' fill='none' stroke='#F5B700' stroke-width='40' stroke-linecap='round'/><circle cx='256' cy='256' r='56' fill='#FFF8E6'/></svg>`;
const maskableSvg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'><rect width='512' height='512' fill='#1C1C1C'/><circle cx='256' cy='256' r='120' fill='none' stroke='#333333' stroke-width='32'/><path d='M256 136 A120 120 0 1 1 142 293' fill='none' stroke='#F5B700' stroke-width='32' stroke-linecap='round'/><circle cx='256' cy='256' r='44' fill='#FFF8E6'/></svg>`;

/**
 * Identificador de ESTE build (commit de Vercel + hora): va dentro de la app y en /version.json. Si el del servidor es
 * otro, la app sabe que hay versión nueva aunque el service worker todavía no se haya enterado (iPhone).
 */
const BUILD_ID = `${(process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)}-${Date.now().toString(36)}`;
const BUILD_DATE = new Date().toISOString();

const toDataUri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
  },
  plugins: [
    react(),
    {
      name: 'kcala-version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, date: BUILD_DATE }) });
      },
    },
    VitePWA({
      // v11.1 'autoUpdate': el SW nuevo se instala y toma el control solo (skipWaiting + clientsClaim).
      // La recarga la controla src/services/swUpdate.ts: busca versión cada 60 s y recarga sola apenas el SW nuevo toma el
      // control, salvo con un modal abierto, un archivo subiéndose o un campo en edición (entonces, apenas termina).
      registerType: 'autoUpdate',
      injectRegister: false,
      includeManifestIcons: false,
      manifest: {
        name: 'KCALA — Kilocalorías, Control, Alimentación y Logros Atléticos',
        short_name: 'KCALA',
        description: 'Kilocalorías, Control, Alimentación y Logros Atléticos. Conteo de calorías, macros y entrenos, gratis y offline.',
        lang: 'es',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#FCFBF7',
        background_color: '#FCFBF7',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: toDataUri(iconSvg), sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: toDataUri(iconSvg), sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
          { src: toDataUri(maskableSvg), sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' },
        ],
        // Compartir a KCALA desde la galería, WhatsApp o el navegador (lo atiende public/share-target.js).
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'image', accept: ['image/*'] }] },
        },
        shortcuts: [
          { name: '+250 ml Agua', short_name: '+250 ml', url: '/?action=water-250', icons: [{ src: '/icons/shortcut-water.png', sizes: '96x96', type: 'image/png' }] },
          { name: 'Escanear Etiqueta', short_name: 'Escanear', url: '/?action=scan', icons: [{ src: '/icons/shortcut-scan.png', sizes: '96x96', type: 'image/png' }] },
          { name: 'Registrar Comida', short_name: 'Comida', url: '/?action=quick-add', icons: [{ src: '/icons/shortcut-add.png', sizes: '96x96', type: 'image/png' }] },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // La página NUNCA sale del precache con conexión: si saliera, al abrir o recargar se vería la versión guardada
        // (vieja) hasta que el service worker nuevo tome el control. Se pide SIEMPRE al servidor (NetworkFirst) y la
        // guardada sólo se usa sin conexión. Los .js/.css llevan hash en el nombre: la página nueva trae los suyos.
        // index.html SÍ va en el precache, pero sólo como respaldo sin conexión: directoryIndex inexistente para que el
        // precache NO atienda "/" (lo atiende la ruta NetworkFirst de abajo, que siempre pide la página al servidor).
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        directoryIndex: '__kcala-sin-indice__',
        importScripts: ['/share-target.js'],
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'kcala-pages',
              networkTimeoutSeconds: 4,
              matchOptions: { ignoreSearch: true },
              expiration: { maxEntries: 5 },
              cacheableResponse: { statuses: [200] },
              // Sin conexión y sin copia en kcala-pages (recién actualizada): la página del precache, de este mismo build.
              precacheFallback: { fallbackURL: 'index.html' },
            },
          },
          {
            // Worker, core WASM y datos de idioma de Tesseract: se cachean tras el primer uso
            // para que el escáner funcione sin conexión.
            urlPattern: ({ url }) =>
              url.origin === 'https://cdn.jsdelivr.net' || url.origin === 'https://tessdata.projectnaptha.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-assets',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'api/**/*.test.ts'],
  },
});
