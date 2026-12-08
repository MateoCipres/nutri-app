import { expect, test, type Page } from '@playwright/test';

/**
 * Foto de un plato de comida (pedido del 08/12: "saco una foto del plato y no lo reconoce"). Antes, la pestaña Foto sólo
 * leía etiquetas: con un plato, Gemini no encontraba tabla y abría "Nuevo alimento" vacío.
 * Ahora: botón "Foto del plato de comida" primero; y si igual se usa "Foto de la etiqueta" con un plato, se analiza como plato.
 * Gemini se simula acá (nada sale a internet). 390×844 y 360×800.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Lo que devolvería Gemini para la milanesa con puré, tomate y palta. */
const PLATE = {
  items: [
    { nombre: 'Milanesa de pollo al horno', cantidad: 1, unidad: 'unidad', gramosEstimados: 150, kcal: 330, proteinas: 32, carbohidratos: 15, grasas: 15, fibra: 1 },
    { nombre: 'Puré de papas', cantidad: 1, unidad: 'porción', gramosEstimados: 200, kcal: 210, proteinas: 4, carbohidratos: 32, grasas: 8, fibra: 3 },
    { nombre: 'Tomate', cantidad: 1, unidad: 'porción', gramosEstimados: 120, kcal: 22, proteinas: 1, carbohidratos: 5, grasas: 0, fibra: 1.4 },
    { nombre: 'Palta', cantidad: 0.5, unidad: 'unidad', gramosEstimados: 60, kcal: 96, proteinas: 1.2, carbohidratos: 5, grasas: 8.8, fibra: 4 },
  ],
};
/** Lo que devuelve el lector de etiquetas cuando la foto no tiene tabla (un plato). */
const NO_LABEL = { name: '', unitType: 'g', baseAmount: 100, calories: 0, protein: 0, carbs: 0, fat: 0, fiber: null };

async function start(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    for (const k of await caches.keys()) await caches.delete(k);
    await new Promise((res) => {
      const d = indexedDB.deleteDatabase('nutri-app');
      d.onsuccess = d.onerror = d.onblocked = () => res(1);
    });
    localStorage.clear();
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analizar' })).toBeVisible();
  // Gemini simulado: el pedido del plato lleva "nutricionista"; el de la etiqueta, "extractor de tablas".
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const body = route.request().postData() ?? '';
    const out = /nutricionista/.test(body) ? PLATE : NO_LABEL;
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] } });
  });
  await page.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const st = r.result.transaction('profile', 'readwrite').objectStore('profile');
          const g = st.get(1);
          g.onsuccess = () => {
            st.put({ ...g.result, geminiApiKey: 'clave-de-prueba' });
            st.transaction.oncomplete = () => res(1);
          };
        };
      }),
  );
  await page.reload();
}

const entries = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const g = r.result.transaction('entries').objectStore('entries').getAll();
          g.onsuccess = () => res((g.result as { foodName: string }[]).map((e) => e.foodName));
        };
      }),
  );

async function expectPlateRecognized(page: Page) {
  const sheet = page.getByRole('dialog', { name: /^Agregar a / });
  // La milanesa y el tomate salen de la base; lo demás, estimado por la IA.
  for (const n of ['Milanesa de pollo (al horno)', 'Puré de papas', 'Tomate redondo / perita', 'Palta']) await expect(sheet.getByRole('checkbox', { name: `Incluir ${n}` })).toBeChecked();
  await expect(page.getByRole('dialog', { name: 'Nuevo alimento' })).toHaveCount(0);
  await sheet.getByRole('button', { name: /^Agregar todo a / }).click();
  await expect(sheet).toHaveCount(0);
  expect((await entries(page)).sort()).toEqual(['Milanesa de pollo (al horno)', 'Palta', 'Puré de papas', 'Tomate redondo / perita']);
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test.describe(`Foto del plato · ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('en Hoy, el 📷 de "Contame tu día" saca la foto del plato y reconoce cada alimento (sin desbordar)', async ({ page }) => {
      await start(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      const cam = bar.getByRole('button', { name: 'Foto del plato' });
      await expect(cam).toBeVisible();
      const box = (await cam.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hoy-camara-${vp.width}.png` });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cam.click()]);
      await chooser.setFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      await expectPlateRecognized(page);
    });

    test('pestaña Foto: "Foto del plato de comida" va primero y reconoce cada alimento', async ({ page }) => {
      await start(page);
      await page.getByRole('button', { name: 'Foto', exact: true }).click();
      const first = page.locator('main button').filter({ hasText: /Foto del plato|Foto de la etiqueta/ }).first();
      await expect(first).toHaveText(/Foto del plato de comida/);
      await page.getByLabel('Foto del plato').setInputFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      await expectPlateRecognized(page);
    });

    test('si se usa "Foto de la etiqueta" con un plato, no abre un alimento vacío: lo analiza como plato', async ({ page }) => {
      await start(page);
      await page.getByRole('button', { name: 'Foto', exact: true }).click();
      await page.getByRole('button', { name: /Foto de la etiqueta/ }).click();
      const scanner = page.getByRole('dialog', { name: 'Escanear' });
      await scanner.locator('input[type="file"][capture]').setInputFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      await expectPlateRecognized(page);
    });
  });
}
