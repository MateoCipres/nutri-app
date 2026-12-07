import { expect, test, type Page } from '@playwright/test';
import { BATIDO, FOODS, FRASE2, SUPPS } from '../src/__tests__/comboFixture';

/**
 * "Un scoop de proteína, la que cargué en suplementos": es ESE suplemento (Vegetal Protein Isolate Gold Nutrition),
 * no un genérico; la creatina usa su medida; al guardar se marcan las dos tomas del día. 375×812 y 360×800.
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


const FRASE =
  'Bien, estoy merendando un batido con una banana, un scoop y medio de avena, un scoop y medio de Nestum, una cucharada de pasta de maní, una cucharada de miel, un scoop de proteína la que acabo de cargar recién que la tengo en suplementos y un scoop de una medida digamos de creatina que la cargué también en el suplemento. Aproximadamente 250 ml de leche y 400 ml de agua.';

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('el batido usa la proteína y la creatina cargadas y las marca como tomadas hoy', async ({ page }) => {
      await freshStart(page);
      await seed(page, {
        supplements: [
          { name: 'Vegetal Protein Isolate Gold Nutrition', defaultAmount: 35, unit: 'g', active: true, createdAt: Date.now(), addMacrosToDiary: true, macrosPerServing: { calories: 130, protein: 27, carbs: 2, fat: 1.5 } },
          { name: 'Creatina + Magnesio', defaultAmount: 7.5, unit: 'g', active: true, createdAt: Date.now() + 1 },
        ],
      });
      // La app nueva trae de ejemplo "Creatina Monohidratada": "creatina" es la que se cargó después (la más nueva).
      await page.reload();
      await page.locator('textarea').first().fill(FRASE);
      await page.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog').last();
      const marked = sheet.getByTestId('supplements-marked');
      await expect(marked).toContainText('Vegetal Protein Isolate Gold Nutrition');
      await expect(marked).toContainText('Creatina + Magnesio');
      await marked.scrollIntoViewIfNeeded();
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/suplementos-${vp.name}.png`, fullPage: false });
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      await expect.poll(async () => (await rows(page, 'supplementLogs')).length).toBe(2);
      const logs = await rows(page, 'supplementLogs');
      expect(logs.map((l) => l.amountTaken).sort()).toEqual([35, 7.5]);
      expect(logs.every((l) => l.viaMeal === true)).toBe(true);
      const entries = await rows(page, 'entries');
      expect(entries.some((e) => /Vegetal Protein/.test(String(e.foodName)) || JSON.stringify(e.ingredients ?? '').includes('Vegetal Protein'))).toBe(true);
      expect(entries.some((e) => e.supplementLogId != null)).toBe(false);
      expect((await rows(page, 'foods')).some((f) => /Vegetal Protein|Creatina/.test(String(f.name)))).toBe(false);
      await expect(page.getByRole('checkbox', { name: 'Vegetal Protein Isolate Gold Nutrition tomado' })).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'Creatina + Magnesio tomado' })).toBeVisible();
    });
    test('con la combinada "Batido" guardada: una sola leche (la entera), SU proteína y la creatina adentro', async ({ page }) => {
      await freshStart(page);
      await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = () => { const tx = r.result.transaction('supplements', 'readwrite'); tx.objectStore('supplements').clear(); tx.oncomplete = () => { r.result.close(); res(1); }; }; }));
      // Sin ids fijos: la app nueva ya trae alimentos y suplementos de ejemplo con esos ids.
      await seed(page, { foods: FOODS.map(({ id: _i, ...r }) => r), recipes: [BATIDO].map(({ id: _i, ...r }) => r), supplements: SUPPS.map(({ id: _i, ...r }) => r) });
      await page.reload();
      await page.locator('textarea').first().fill(FRASE2);
      await page.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog').last();
      await expect(sheet.getByText('Leche entera', { exact: false }).first()).toBeVisible();
      await expect(sheet.getByText(/Leche descremada/)).toHaveCount(0);
      await expect(sheet.getByText(/Proteína Whey/)).toHaveCount(0);
      await expect(sheet.getByTestId('supplements-marked')).toContainText('Creatina + Magnesio');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/batido-${vp.name}.png`, fullPage: false });
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      await expect.poll(async () => (await rows(page, 'supplementLogs')).length).toBe(2);
      const entries = await rows(page, 'entries');
      expect(entries.length).toBe(1);
      const names = (entries[0].ingredients as { foodName: string }[]).map((x) => x.foodName);
      expect(names.filter((n) => /leche/i.test(n))).toEqual(['Leche entera']);
    });
  });
}
