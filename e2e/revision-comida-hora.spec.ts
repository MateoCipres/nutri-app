import { expect, test } from '@playwright/test';

/**
 * "Revisá antes de guardar": se elige a qué comida va y a qué hora (09/12: "no me deja elegir ni el horario ni si es
 * desayuno, merienda…"). La IA se simula (nada sale a internet). 390×844 y 360×800.
 */
const SEMANTIC = {
  engine: 'gemini',
  meals: [{ slot: 'almuerzo', displayName: 'Banana', baseFoodQuery: 'banana', baseCategory: 'frutas', quantity: 120, unit: 'g', explicitGrams: 120, components: [] }],
  liquids: [],
  medications: [],
  moodAndSymptoms: null,
  activities: [],
  vitals: { weightKg: null, sleepHours: null, steps: null },
};

for (const vp of [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test(`revisión: elegir Merienda y 16:30 antes de guardar · ${vp.width}x${vp.height}`, async ({ page }) => {
    test.info().annotations.push({ type: 'viewport', description: `${vp.width}` });
    await page.setViewportSize(vp);
    await page.route('**/api/parse-log', (route) => route.fulfill({ json: SEMANTIC }));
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
    const bar = page.getByRole('region', { name: 'Contame tu día' });
    await bar.getByRole('textbox').fill('comí una banana');
    await bar.getByRole('button', { name: 'Analizar' }).click();
    const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
    const stage = sheet.getByRole('combobox', { name: /^Comida/ });
    const time = sheet.getByLabel(/^Hora/);
    await expect(stage).toHaveValue('almuerzo');
    await expect(time).toHaveValue('12:00');
    for (const l of [stage, time]) {
      const b = (await l.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    }
    // Cambiar de comida mueve la hora a la de esa comida; una hora puesta a mano se respeta.
    await stage.selectOption('merienda');
    await expect(time).toHaveValue('17:00');
    await time.fill('16:30');
    await stage.selectOption('cena');
    await stage.selectOption('merienda');
    await expect(time).toHaveValue('16:30');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/revision-hora-${vp.width}.png` });
    await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
    await expect(sheet).toHaveCount(0);
    const saved = await page.evaluate(
      () =>
        new Promise<string[]>((res) => {
          const r = indexedDB.open('nutri-app');
          r.onsuccess = () => {
            const g = r.result.transaction('entries').objectStore('entries').getAll();
            g.onsuccess = () => res((g.result as { foodName: string; stage: string; time: string }[]).map((e) => `${e.stage} ${e.time}`));
          };
        }),
    );
    expect(saved).toEqual(['merienda 16:30']);
  });
}
