import { expect, test, type Page } from '@playwright/test';

/**
 * Cargar un plato sin saber los gramos: un guiso sin porciones (como los de la base mundial) ofrece "1 plato" y
 * "Medio plato" con los gramos estimados, y el catálogo trae "Estofado de papas". 375×812 y 360×800.
 */

const VIEWPORTS = [
  { name: '375x812', width: 375, height: 812 },
  { name: '360x800', width: 360, height: 800 },
] as const;

async function freshStart(page: Page) {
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
}

/** Escribe filas en IndexedDB (la app ya creó la base). */
async function seed(page: Page, rows: Record<string, unknown[]>) {
  await page.evaluate(
    (rows) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const tx = r.result.transaction(Object.keys(rows), 'readwrite');
          for (const [store, list] of Object.entries(rows)) for (const row of list) tx.objectStore(store).add(row);
          tx.oncomplete = () => {
            r.result.close();
            res(1);
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
    rows,
  );
}

function rows(page: Page, store: string) {
  return page.evaluate(
    (store) =>
      new Promise<Record<string, unknown>[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const q = r.result.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => {
            r.result.close();
            res(q.result);
          };
        };
      }),
    store,
  );
}


for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('un guiso sin porciones se carga por plato: 1 plato ≈ 350 g, y medio plato', async ({ page }) => {
      await freshStart(page);
      await seed(page, {
        foods: [{ name: 'Estofado de papas de la abuela', unitType: 'g', baseAmount: 100, calories: 120, protein: 6, carbs: 12, fat: 5, portions: [], source: 'openfoodfacts', createdAt: 1 }],
      });
      await page.reload();
      await page.getByRole('button', { name: /^Agregar a Cena/ }).first().click();
      const sheet = page.getByRole('dialog').last();
      await sheet.locator('input[placeholder*="Buscar"]').first().fill('estofado de papas de la abuela');
      await sheet.getByRole('button', { name: /Estofado de papas de la abuela/ }).first().click();
      const plato = sheet.getByRole('button', { name: '1 plato (≈350g)' });
      await expect(plato).toBeVisible();
      await expect(plato).toHaveClass(/chip-on/);
      await expect(sheet.getByTestId('estimated-portion-note')).toContainText('1 plato son unos 350 g');
      await expect(sheet.getByText('Total: 350 g')).toBeVisible();
      await sheet.getByRole('button', { name: 'Medio plato (≈175g)' }).click();
      await expect(sheet.getByText('Total: 175 g')).toBeVisible();
      const box = await sheet.getByRole('button', { name: 'Medio plato (≈175g)' }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plato-${vp.name}.png`, fullPage: false });
      await sheet.getByRole('button', { name: /^Agregar 210 kcal a Cena/ }).click();
      await expect.poll(async () => (await rows(page, 'entries')).length).toBe(1);
      const [e] = await rows(page, 'entries');
      expect(e).toMatchObject({ foodName: 'Estofado de papas de la abuela', portionLabel: 'Medio plato', totalGramsOrMl: 175, calories: 210 });
    });

    test('"estofado de papas" está en el catálogo y arranca en 1 plato (350 g)', async ({ page }) => {
      await freshStart(page);
      await page.getByRole('button', { name: /^Agregar a Cena/ }).first().click();
      const sheet = page.getByRole('dialog').last();
      await sheet.locator('input[placeholder*="Buscar"]').first().fill('estofado de papas');
      await sheet.getByRole('button', { name: /^Estofado de papas/ }).first().click();
      await expect(sheet.getByRole('button', { name: '1 plato (350g)' })).toHaveClass(/chip-on/);
      await expect(sheet.getByRole('button', { name: 'Medio plato (≈175g)' })).toBeVisible();
      await expect(sheet.getByText('Total: 350 g')).toBeVisible();
    });
  });
}
