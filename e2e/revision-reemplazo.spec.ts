import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * "Revisá antes de guardar": tocar el nombre de un alimento (o de un ingrediente de un plato) lo cambia por otro sin
 * borrar la comida ni volver a grabar. Se conserva la cantidad y se recalculan el plato y el total de arriba.
 * En Dieta Recetada cada opción trae su semáforo y lo que la indicación pide evitar necesita un segundo toque.
 * La IA se simula acá (nada sale a internet). 375×812 y 360×800.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/plan-renal-tope.json', import.meta.url));
const VIEWPORTS = [
  { name: '375x812', width: 375, height: 812 },
  { name: '360x800', width: 360, height: 800 },
] as const;

/** Micrófono falso: graba 4 KB de "audio" para que el grabador lo acepte y lo mande. */
async function fakeMic(page: Page) {
  await page.addInitScript(() => {
    class FakeRecorder {
      static isTypeSupported = (t: string) => t.startsWith('audio/webm');
      state = 'inactive';
      mimeType = 'audio/webm;codecs=opus';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        if (this.state !== 'recording') return;
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: this.mimeType }) });
        setTimeout(() => this.onstop?.(), 0);
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: FakeRecorder, configurable: true, writable: true });
    const md = navigator.mediaDevices ?? ({} as MediaDevices);
    Object.defineProperty(md, 'getUserMedia', { value: async () => ({ getTracks: () => [{ stop() {} }] }), configurable: true });
    if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  });
}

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

async function prescribedStart(page: Page) {
  await freshStart(page);
  await page.getByRole('button', { name: /Modo Dieta Recetada/ }).click();
  await page.locator('[data-testid="import-plan-file"]').setInputFiles(FIXTURE);
  await page.getByRole('button', { name: 'Ver comidas de hoy' }).click();
  await expect(page.getByRole('region', { name: '¿Puede comer esto?' })).toBeVisible();
}

const today = (page: Page) => page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; });

function rows(page: Page, store: string, date?: string) {
  return page.evaluate(
    ([store, date]) =>
      new Promise<Record<string, unknown>[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const st = r.result.transaction(store).objectStore(store);
          const q = date ? st.index('date').getAll(date) : st.getAll();
          q.onsuccess = () => res(q.result);
        };
      }),
    [store, date] as const,
  );
}

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`scroll horizontal ${document.documentElement.scrollWidth} > ${vw}`);
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      const b = d.getBoundingClientRect();
      if (!b.width) continue;
      if (b.right > vw + 1 || b.left < -1) out.push(`hoja más ancha que la pantalla: ${d.getAttribute('aria-label')}`);
      if (b.bottom > vh + 1) out.push(`hoja cortada abajo: ${d.getAttribute('aria-label')} (${Math.round(b.bottom)} > ${vh})`);
    }
    return out;
  });
}

const SEMANTIC_NONE = { engine: 'gemini', meals: [], liquids: [], medications: [], moodAndSymptoms: null, activities: [], vitals: { weightKg: null, sleepHours: null, steps: null } };

const TOSTADO = {
  ...SEMANTIC_NONE,
  meals: [
    { slot: 'merienda', displayName: 'Tostado de jamón y queso', baseFoodQuery: 'pan lactal', baseCategory: 'panaderia', quantity: 50, unit: 'g', explicitGrams: 50, components: [{ query: 'jamón cocido', grams: 40, category: 'carnes' }, { query: 'queso de máquina', grams: 40, category: 'lacteos' }] },
    { slot: 'merienda', displayName: 'Banana', baseFoodQuery: 'banana', baseCategory: 'frutas', quantity: 120, unit: 'g', explicitGrams: 120, components: [] },
  ],
};

const headerKcal = async (page: Page) => {
  const t = (await page.getByRole('dialog', { name: 'Revisá antes de guardar' }).getByRole('heading', { name: /Comidas ·/ }).textContent()) ?? '';
  return Number(t.replace(/\D/g, ''));
};

for (const vp of VIEWPORTS) {
  test.describe(`Cambiar un alimento en la revisión · ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('Normal: Pan lactal → pan casero dentro del tostado y Banana → Manzana; mismos gramos, totales al instante y se guarda', async ({ page }) => {
      await page.route('**/api/parse-log', (route) => route.fulfill({ json: TOSTADO }));
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('merendé un tostado de jamón y queso y una banana');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet.getByText('Tostado de jamón y queso')).toBeVisible();
      const before = await headerKcal(page);
      // Con la hoja abierta, la franja sólida bajo el reloj está en el mismo color del fondo de la app.
      const mask = page.getByTestId('safe-top-mask');
      await expect(mask).toHaveCount(1);
      expect(await mask.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));

      // Ingrediente del plato: tocar el nombre abre el buscador, se escribe y se elige.
      await sheet.getByRole('button', { name: 'Cambiar Pan lactal blanco' }).click();
      const picker = sheet.getByTestId('food-swap-picker');
      await expect(picker).toBeVisible();
      await picker.getByRole('textbox').fill('pan casero');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/swap-normal-${vp.name}.png` });
      await picker.getByRole('button', { name: /^Pan de campo/ }).click();
      await expect(picker).toHaveCount(0);
      const parts = sheet.getByTestId('ingredient-breakdown');
      await expect(parts).toContainText('Pan de campo');
      await expect(parts).not.toContainText('Pan lactal');
      await expect(sheet.getByRole('textbox', { name: 'Gramos de Pan de campo' })).toHaveValue('50');
      // Pan lactal 50 g = 129 kcal → Pan de campo 50 g = 136 kcal.
      await expect.poll(() => headerKcal(page)).toBe(before + 7);

      // Alimento suelto: Banana 120 g → Manzana roja 120 g.
      await sheet.getByRole('button', { name: 'Cambiar Banana' }).click();
      await sheet.getByTestId('food-swap-picker').getByRole('textbox').fill('manzana');
      await sheet.getByTestId('food-swap-picker').getByRole('button', { name: /^Manzana roja/ }).click();
      await expect(sheet.getByRole('textbox', { name: 'Cantidad de Manzana roja' })).toHaveValue('120');
      const after = await headerKcal(page);
      expect(after).not.toBe(before + 7);
      // Siguen el campo de gramos y la ✕ de cada cosa.
      await expect(sheet.getByRole('button', { name: 'Quitar Manzana roja' })).toBeVisible();
      expect(await layoutProblems(page)).toEqual([]);

      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).reduce((a, e) => a + Number(e.calories), 0)).toBe(after);
      const names = (await rows(page, 'entries', d)).map((e) => String(e.foodName));
      expect(names.some((n) => /Manzana roja/.test(n))).toBe(true);
      expect(names.some((n) => /Banana/.test(n))).toBe(false);
    });

    test('Dieta Recetada: banana 🔴 → manzana con el semáforo en cada opción; lo prohibido pide un segundo toque', async ({ page }) => {
      await fakeMic(page);
      await page.route('**/api/parse-log', (route) =>
        route.fulfill({ json: { ...SEMANTIC_NONE, transcript: 'comí una banana', meals: [{ slot: 'merienda', displayName: 'Banana', baseFoodQuery: 'banana', baseCategory: 'frutas', quantity: 1, unit: 'unidad', explicitGrams: null, components: [] }] } }),
      );
      await prescribedStart(page);
      await page.locator('.voice-bar').getByRole('button', { name: /Hablar/ }).click();
      const sheet = page.locator('[role="dialog"]').last();
      await page.waitForTimeout(900);
      await sheet.getByRole('button', { name: /Listo, ya terminé/ }).click();
      const card = sheet.locator('[data-food-status]').first();
      await expect(card).toHaveAttribute('data-food-status', 'prohibido');

      await card.getByRole('button', { name: /^Cambiar .*banana/i }).click();
      const picker = sheet.getByTestId('food-swap-picker');
      // Lo prohibido se ve con 🔴 y no se elige de un toque.
      await picker.getByRole('textbox').fill('banana');
      const red = picker.getByRole('button', { name: /🔴.*banana/i }).first();
      await red.click();
      await expect(picker.getByRole('alert')).toContainText(/Tu médico indicó evitarlo/);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/swap-recetada-${vp.name}.png` });
      await expect(picker).toBeVisible();
      // Se cambia por algo que no esté en rojo.
      await picker.getByRole('textbox').fill('manzana');
      const ok = picker.getByRole('button', { name: /^(🟢|🟡|🟠|⚪|❔).*manzana/i }).first();
      await ok.click();
      await expect(picker).toHaveCount(0);
      await expect(card).not.toHaveAttribute('data-food-status', 'prohibido');
      await expect(card).toContainText(/manzana/i);
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'clinicalExtras', d)).map((e) => String(e.text))).toEqual([expect.stringMatching(/manzana/i)]);
    });
  });
}
