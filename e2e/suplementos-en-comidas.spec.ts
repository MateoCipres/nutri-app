import { expect, test, type Page } from '@playwright/test';

/**
 * 10/12: "armé una comida combinada y no me aparece la proteína que cargué en los suplementos". Los suplementos son
 * opción al armar una combinada y al cargar un alimento, y al guardar la comida se tildan en los suplementos del día.
 * 390×844 y 360×800.
 */
const PROTE = { name: 'Vegetal Protein Isolate Gold Nutrition', defaultAmount: 35, unit: 'g', active: true, createdAt: 1, addMacrosToDiary: true, stockServings: 20, macrosPerServing: { calories: 130, protein: 27, carbs: 2, fat: 1.5 } };
const CREA = { name: 'Creatina + Magnesio', defaultAmount: 7.5, unit: 'g', active: true, createdAt: 2 };

async function start(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    await new Promise((res) => {
      const d = indexedDB.deleteDatabase('nutri-app');
      d.onsuccess = d.onerror = d.onblocked = () => res(1);
    });
    localStorage.clear();
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analizar' })).toBeVisible();
  await page.evaluate(
    (sups) =>
      new Promise((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const tx = r.result.transaction('supplements', 'readwrite');
          for (const s of sups) tx.objectStore('supplements').add(s);
          tx.oncomplete = () => res(1);
        };
      }),
    [PROTE, CREA],
  );
  // Dexie no ve lo escrito por fuera: se recarga.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analizar' })).toBeVisible();
}

/** Las tomas del día con el nombre del suplemento (la app trae otros suplementos de ejemplo: los ids varían). */
const logs = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ name: string; amountTaken: number; viaMeal?: boolean }[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const tx = r.result.transaction(['supplementLogs', 'supplements']);
          const g = tx.objectStore('supplementLogs').getAll();
          const s = tx.objectStore('supplements').getAll();
          tx.oncomplete = () => {
            const names = new Map((s.result as { id: number; name: string }[]).map((x) => [x.id, x.name]));
            res((g.result as { supplementId: number; amountTaken: number; viaMeal?: boolean }[]).map((l) => ({ name: names.get(l.supplementId) ?? '?', amountTaken: l.amountTaken, viaMeal: l.viaMeal })));
          };
        };
      }),
  );

for (const vp of [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test.describe(`Suplementos en comidas · ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('combinada con la proteína de mis suplementos: se arma, se come y queda tildada', async ({ page }) => {
      await start(page);
      await page.getByRole('button', { name: 'Base', exact: true }).click();
      await page.getByRole('tab', { name: 'Comidas Combinadas' }).click();
      await page.getByRole('button', { name: 'Nueva combinada' }).click();
      const form = page.getByRole('dialog', { name: 'Nueva comida combinada' });
      await form.getByPlaceholder('Ej. Batido post-entreno').fill('Mi licuado');
      await form.getByLabel('Buscar alimento').fill('proteína');
      const hit = form.getByRole('button', { name: /💪 Vegetal Protein Isolate Gold Nutrition \(suplemento\)/ });
      await expect(hit).toBeVisible();
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/combinada-sup-${vp.width}.png` });
      await hit.click();
      await form.getByRole('button', { name: /^Agregar 35 g · 130 kcal/ }).click();
      await form.getByLabel('Buscar alimento').fill('leche descremada');
      await form.getByRole('button', { name: /Leche descremada/ }).first().click();
      await form.getByRole('button', { name: /^Agregar / }).last().click();
      await form.getByRole('button', { name: /^Guardar · / }).click();
      await expect(form).toHaveCount(0);

      // Se come desde Hoy → Comida → Combinada.
      await page.getByRole('button', { name: 'Hoy', exact: true }).click();
      await page.getByRole('button', { name: /Comida/ }).first().click();
      const add = page.getByRole('dialog', { name: /^Agregar a / });
      await add.getByRole('tab', { name: 'Combinada' }).click();
      await add.getByRole('button', { name: /Mi licuado/ }).click();
      await page.getByRole('button', { name: /^Agregar \d+ kcal a / }).click();
      await expect(add).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect.poll(() => logs(page)).toEqual([{ name: PROTE.name, amountTaken: 35, viaMeal: true }]);
    });

    test('Agregar → Alimento: la creatina aparece en "Mis suplementos" y se tilda al guardarla', async ({ page }) => {
      await start(page);
      await page.getByRole('button', { name: /Comida/ }).first().click();
      const add = page.getByRole('dialog', { name: /^Agregar a / });
      await add.getByPlaceholder(/Buscar: medialunas/).fill('creatina');
      const sups = add.getByTestId('supplement-results');
      await expect(sups.getByRole('button', { name: /Creatina \+ Magnesio/ })).toBeVisible();
      await sups.getByRole('button', { name: /Creatina \+ Magnesio/ }).click();
      await page.getByRole('button', { name: /^Agregar \d+ kcal a / }).click();
      await expect(add).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect.poll(() => logs(page)).toEqual([{ name: CREA.name, amountTaken: 7.5, viaMeal: true }]);
      // No se copió a "mis alimentos".
      const foods = await page.evaluate(
        () =>
          new Promise<string[]>((res) => {
            const r = indexedDB.open('nutri-app');
            r.onsuccess = () => {
              const g = r.result.transaction('foods').objectStore('foods').getAll();
              g.onsuccess = () => res((g.result as { name: string }[]).map((f) => f.name));
            };
          }),
      );
      expect(foods).not.toContain('Creatina + Magnesio');
    });
  });
}
