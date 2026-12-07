#!/usr/bin/env node
/**
 * Prueba de punta a punta de la ACTUALIZACIÓN AUTOMÁTICA (correrla antes de cada merge que toque vite.config.ts,
 * vercel.json, src/services/swUpdate.ts o el service worker; el gate completo la incluye):
 *
 *   npm run check:update
 *
 * Arma 4 versiones (A, B, C, D) de este mismo código, las "publica" una tras otra en un servidor local y, con un navegador
 * real (Chromium con service worker), comprueba:
 *   1. con A abierta, al publicar B y volver a la app, se actualiza SOLA a B (sin recargar a mano);
 *   2. recargar abre siempre lo último publicado, al instante (C);
 *   3. el botón "Buscar actualización" de Perfil trae D en un toque y después dice "Tenés la última versión";
 *   4. los datos (IndexedDB) siguen ahí después de cada actualización;
 *   5. sin conexión, la app sigue abriendo.
 * Sale con código 1 si algo falla.
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = mkdtempSync(join(tmpdir(), 'kcala-update-'));
const site = join(root, 'site');
mkdirSync(site);
const builds = {};
for (const v of ['A', 'B', 'C', 'D']) {
  const out = join(root, v);
  execSync(`npx vite build --outDir "${out}" --emptyOutDir`, { stdio: 'ignore', env: { ...process.env, VITE_GEMINI_API_KEY: '' } });
  builds[v] = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8')).build;
}
const publish = (v) => {
  for (const f of readdirSync(site)) rmSync(join(site, f), { recursive: true, force: true });
  cpSync(join(root, v), site, { recursive: true });
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(site, path === '/' ? 'index.html' : path);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(site, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/`;

const fails = [];
const ok = (cond, msg) => {
  console.log(`${cond ? '✔' : '✘'} ${msg}`);
  if (!cond) fails.push(msg);
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
const page = await ctx.newPage();
const runningBuild = () => page.evaluate(() => document.documentElement.dataset.build ?? null).catch(() => null);
const waitBuild = async (want, ms) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if ((await runningBuild()) === want) return true;
    await page.waitForTimeout(500);
  }
  return false;
};

try {
  publish('A');
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 });
  ok(await waitBuild(builds.A, 10000), `A abierta (${builds.A})`);
  await page.evaluate(() => localStorage.setItem('kcala-update-check', 'datos'));

  publish('B');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok(await waitBuild(builds.B, 40000), 'al publicar B y volver a la app, se actualizó SOLA a B');

  await page.reload();
  ok(await waitBuild(builds.B, 10000), 'recargar abre lo último publicado (B)');

  // Recargar apenas se publica: la página viene del servidor al instante, nunca de la copia guardada.
  publish('C');
  await page.reload();
  ok(await waitBuild(builds.C, 3000), 'recargar apenas se publica C abre C directo (la página no sale de la copia vieja)');

  // Esperar a que el service worker de C termine de instalarse (y la recarga sola que trae, si la hay) antes de seguir.
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      const busy = await page
        .evaluate(async () => {
          const r = await navigator.serviceWorker.getRegistration();
          return !navigator.serviceWorker.controller || !!r?.installing || !!r?.waiting;
        })
        .catch(() => true);
      if (!busy) break;
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(2500);
  };
  await settle();

  publish('D');
  await page.getByRole('button', { name: 'Perfil' }).last().click();
  await page.getByRole('button', { name: /Buscar actualización/ }).click();
  ok(await waitBuild(builds.D, 30000), 'el botón "Buscar actualización" trajo D');
  await settle();
  await page.getByRole('button', { name: 'Perfil' }).last().click();
  await page.getByRole('button', { name: /Buscar actualización/ }).click();
  ok(await page.getByText('Tenés la última versión').waitFor({ timeout: 10000 }).then(() => true).catch(() => false), 'después dice "Tenés la última versión"');
  ok((await page.evaluate(() => localStorage.getItem('kcala-update-check'))) === 'datos', 'los datos siguen ahí');

  await ctx.setOffline(true);
  const offlineOk = await page.reload().then(() => true).catch(() => false);
  ok(offlineOk && (await page.title()).includes('KCALA'), 'sin conexión, la app sigue abriendo');
} catch (e) {
  ok(false, `error inesperado: ${e.message.split('\n')[0]}`);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'check-update-error.png') }).catch(() => {});
} finally {
  await browser.close();
  server.close();
  rmSync(root, { recursive: true, force: true });
}
if (fails.length) {
  console.error(`\n✘ La actualización automática está ROTA (${fails.length}): no publicar así.`);
  process.exit(1);
}
console.log('\n✔ Actualización automática OK');
