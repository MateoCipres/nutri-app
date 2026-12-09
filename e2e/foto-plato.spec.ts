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

    test('la foto de las 12 cargada a la tarde: se elige Almuerzo con un toque o escribiendo "agregalo a almuerzo"', async ({ page }) => {
      await start(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bar.getByRole('button', { name: 'Foto del plato' }).click()]);
      await chooser.setFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      const sheet = page.getByRole('dialog', { name: /^Agregar a / });
      await expect(sheet.getByRole('checkbox', { name: 'Incluir Palta' })).toBeChecked();
      const meals = sheet.getByRole('radiogroup', { name: '¿A qué comida va?' });
      for (const n of ['Desayuno', 'Almuerzo', 'Merienda', 'Cena', 'Snacks']) {
        const b = (await meals.getByRole('radio', { name: n, exact: true }).boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      }
      // Escrito: no se busca como alimento y no se pierde lo de la foto.
      await sheet.getByRole('textbox', { name: 'Describí lo que comiste' }).fill('agregalo a almuerzo');
      await sheet.getByRole('button', { name: 'Analizar' }).click();
      await expect(page.getByRole('dialog', { name: 'Agregar a Almuerzo' })).toBeVisible();
      await expect(meals.getByRole('radio', { name: 'Almuerzo' })).toHaveAttribute('aria-checked', 'true');
      await expect(sheet.getByText(/no encontrado/)).toHaveCount(0);
      await expect(sheet.getByRole('checkbox', { name: 'Incluir Palta' })).toBeChecked();
      // Con un toque también (y se puede volver).
      await meals.getByRole('radio', { name: 'Cena' }).click();
      await expect(page.getByRole('dialog', { name: 'Agregar a Cena' })).toBeVisible();
      await meals.getByRole('radio', { name: 'Almuerzo' }).click();
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/comida-${vp.width}.png` });
      await sheet.getByRole('button', { name: /^Agregar todo a Almuerzo/ }).click();
      await expect(sheet).toHaveCount(0);
      const stages = await page.evaluate(
        () =>
          new Promise<string[]>((res) => {
            const r = indexedDB.open('nutri-app');
            r.onsuccess = () => {
              const g = r.result.transaction('entries').objectStore('entries').getAll();
              g.onsuccess = () => res((g.result as { stage: string; time: string }[]).map((e) => `${e.stage} ${e.time}`));
            };
          }),
      );
      expect(stages).toEqual(Array(4).fill('almuerzo 12:00'));
    });

    test('Gemini saturado (503): reintenta solo; si sigue, "Reintentar la foto" sin volver a sacarla', async ({ page }) => {
      await start(page);
      // Saturado las primeras 13 llamadas (3 vueltas × 4 modelos, más una): la app se rinde con el botón; después responde.
      let n = 0;
      await page.route('https://generativelanguage.googleapis.com/**', (route) => {
        n++;
        if (n <= 13) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(PLATE) }] } }] } });
      });
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bar.getByRole('button', { name: 'Foto del plato' }).click()]);
      await chooser.setFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      const sheet = page.getByRole('dialog', { name: /^Agregar a / });
      await expect(sheet.getByText(/saturado en este momento: reintento solo/)).toBeVisible();
      const retry = sheet.getByRole('button', { name: /Reintentar la foto/ });
      await expect(retry).toBeVisible({ timeout: 20000 });
      await expect(sheet.getByText(/sigue saturado/)).toBeVisible();
      // 3 vueltas × 4 modelos = 12 llamadas y se rindió.
      expect(n).toBe(12);
      await retry.click();
      // La llamada 13 vuelve a fallar: espera 2,5 s y la 14 responde.
      await expect(sheet.getByRole('checkbox', { name: 'Incluir Palta' })).toBeChecked({ timeout: 15000 });
      await expect(retry).toHaveCount(0);
      await expect(sheet.getByText(/saturado/)).toHaveCount(0);
    });

    test('"¿Cuántos platos comiste?": repetir el plato duplica cada alimento (y se guarda así)', async ({ page }) => {
      await start(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bar.getByRole('button', { name: 'Foto del plato' }).click()]);
      await chooser.setFiles({ name: 'plato.jpg', mimeType: 'image/png', buffer: PNG });
      const sheet = page.getByRole('dialog', { name: /^Agregar a / });
      const plates = sheet.getByRole('radiogroup', { name: '¿Cuántos platos comiste?' });
      await expect(plates.getByRole('radio', { name: '1 plato', exact: true })).toHaveAttribute('aria-checked', 'true');
      for (const n of ['Medio plato', '1 plato', '1 plato y medio', '2 platos', '3 platos']) {
        const b = (await plates.getByRole('radio', { name: n, exact: true }).boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      }
      const grams = (n: string) => sheet.getByRole('textbox', { name: `Gramos de ${n}` });
      const names = ['Milanesa de pollo (al horno)', 'Puré de papas', 'Tomate redondo / perita', 'Palta'];
      const read = async () => Promise.all(names.map((n) => grams(n).inputValue()));
      const kcal1 = Number(/\((\d+) kcal\)/.exec((await sheet.getByRole('button', { name: /^Agregar todo a / }).textContent())!)![1]);
      await plates.getByRole('radio', { name: '2 platos' }).click();
      expect(await read()).toEqual(['300', '400', '240', '120']);
      await expect(sheet.getByText('Gramos de cada alimento × 2.')).toBeVisible();
      // La mitad y de vuelta: sin redondeos acumulados.
      await plates.getByRole('radio', { name: 'Medio plato' }).click();
      expect(await read()).toEqual(['75', '100', '60', '30']);
      await plates.getByRole('radio', { name: '2 platos' }).click();
      expect(await read()).toEqual(['300', '400', '240', '120']);
      const kcal2 = Number(/\((\d+) kcal\)/.exec((await sheet.getByRole('button', { name: /^Agregar todo a / }).textContent())!)![1]);
      expect(Math.abs(kcal2 - 2 * kcal1)).toBeLessThanOrEqual(2);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/platos-${vp.width}.png` });
      await sheet.getByRole('button', { name: /^Agregar todo a / }).click();
      await expect(sheet).toHaveCount(0);
      const saved = await page.evaluate(
        () =>
          new Promise<string[]>((res) => {
            const r = indexedDB.open('nutri-app');
            r.onsuccess = () => {
              const g = r.result.transaction('entries').objectStore('entries').getAll();
              g.onsuccess = () => res((g.result as { foodName: string; totalGramsOrMl: number; portionLabel: string }[]).map((e) => `${e.foodName}: ${e.totalGramsOrMl} · ${e.portionLabel}`).sort());
            };
          }),
      );
      expect(saved.map((x) => x.split(' · ')[0])).toEqual(['Milanesa de pollo (al horno): 300', 'Palta: 120', 'Puré de papas: 400', 'Tomate redondo / perita: 240']);
      // La etiqueta que queda guardada dice los gramos reales, no los de un plato.
      for (const x of saved) expect(x).not.toMatch(/\((150|200|60) g\)/);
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
