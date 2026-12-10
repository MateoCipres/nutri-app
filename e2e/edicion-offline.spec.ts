import { expect, test, type Page } from '@playwright/test';

/**
 * Bloque 1: sin internet (la IA del servidor no responde) se edita lo ya anotado con una frase ("sacá la banana de la
 * merienda", con Deshacer) y lo no reconocido ofrece candidatos de un toque. 375×812 y 360×800.
 */
const reset = async (page: Page) => {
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
};

const savedEntries = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const g = r.result.transaction('entries').objectStore('entries').getAll();
          g.onsuccess = () => res((g.result as { foodName: string; stage: string }[]).map((e) => `${e.stage}:${e.foodName}`).sort());
        };
      }),
  );

for (const vp of [
  { width: 375, height: 812 },
  { width: 360, height: 800 },
]) {
  test(`edición offline: "sacá la banana de la merienda" con Deshacer · ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.route('**/api/parse-log', (route) => route.abort());
    await reset(page);
    const bar = page.getByRole('region', { name: 'Contame tu día' });
    const box = bar.getByRole('textbox');
    await box.fill('de merienda comí una banana y un yogur');
    await bar.getByRole('button', { name: 'Analizar' }).click();
    const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
    await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => savedEntries(page)).toEqual(['merienda:Banana', 'merienda:Yogur entero natural']);

    await box.fill('sacá la banana de la merienda');
    await bar.getByRole('button', { name: 'Analizar' }).click();
    await expect.poll(() => savedEntries(page)).toEqual(['merienda:Yogur entero natural']);
    const status = page.getByRole('status').filter({ hasText: 'Saqué Banana' }).filter({ has: page.getByRole('button', { name: /Deshacer/ }) });
    await expect(status).toBeVisible();
    const undo = status.getByRole('button', { name: /Deshacer/ });
    const b = (await undo.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/edicion-offline-${vp.width}.png` });
    await undo.click();
    await expect.poll(() => savedEntries(page)).toEqual(['merienda:Banana', 'merienda:Yogur entero natural']);
  });

  test(`no reconocido: candidatos de un toque · ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.route('**/api/parse-log', (route) => route.abort());
    await reset(page);
    const bar = page.getByRole('region', { name: 'Contame tu día' });
    await bar.getByRole('textbox').fill('de cena comí ñoquis con tuko');
    await bar.getByRole('button', { name: 'Analizar' }).click();
    const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
    const cands = sheet.getByTestId('unknown-candidates');
    await expect(cands).toBeVisible();
    const first = cands.getByRole('button').first();
    const b = (await first.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    const name = (await first.textContent())!.trim();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/candidatos-${vp.width}.png` });
    await first.click();
    await expect(cands).toHaveCount(0);
    await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => savedEntries(page)).toEqual([`cena:${name}`, 'cena:Ñoquis de papa (solos, cocidos)'].sort());
  });
}
