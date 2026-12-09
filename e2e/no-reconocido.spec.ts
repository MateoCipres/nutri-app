import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * "⚠️ No reconocido" con salida ("Torta bombón"): ➕ Crear alimento rápido (los dos modos) y ✨ Estimar con IA (sólo
 * modo Normal; en Dieta Recetada nunca). Se resuelve y se guarda sin perder el resto de lo que se contó.
 * (Basado en las ayudas de revision-reemplazo.spec.ts.)
 *
 * Antes: "Revisá antes de guardar": tocar el nombre de un alimento (o de un ingrediente de un plato) lo cambia por otro sin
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

/** Lo que "lee" Gemini de la etiqueta (simulado): cada 100 g. */
const LABEL = { name: 'Torta bombón', unitType: 'g', baseAmount: 100, calories: 383, protein: 5, carbs: 43.3, fat: 20.8, fiber: null };
/** PNG de 1×1 para "sacar la foto". */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** API Key de Gemini en el Perfil (la de la persona, como en la app) y Gemini simulado: nada sale a internet. */
async function withVisionKey(page: Page) {
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(LABEL) }] } }] } }),
  );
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
}

/** Toca "📷 Sacar foto al plato / etiqueta" y "saca" la foto en el escáner de siempre. */
async function takePhoto(page: Page, scope: ReturnType<Page['locator']>) {
  await scope.getByRole('button', { name: /Sacar foto al plato \/ etiqueta/ }).click();
  const scanner = page.getByRole('dialog', { name: 'Escanear' });
  await expect(scanner.getByRole('button', { name: /Sacar foto/ })).toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/scanner-${Date.now()}.png` });
  await scanner.locator('input[type="file"][capture]').setInputFiles({ name: 'etiqueta.png', mimeType: 'image/png', buffer: PNG });
  await expect(scanner).toHaveCount(0);
}

const EST = { name: 'Torta bombón', grams: 120, unitType: 'g', portionLabel: '1 porción', kcal: 460, protein: 6, carbs: 52, fat: 25 };

for (const vp of VIEWPORTS) {
  test.describe(`No reconocido: Torta bombón · ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('Normal: ➕ Crear alimento rápido la resuelve, se guarda con el café con leche y queda en mis alimentos', async ({ page }) => {
      await page.route('**/api/parse-log', (route) => route.fulfill({ json: { fallback: true, fallbackReason: 'gemini_http_403' } }));
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('De merienda comí una porción de torta bombón y un café con leche');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet.getByText(/No reconocido: “.*torta bombon/i)).toBeVisible();
      await expect(sheet.getByText(/Café con leche/).first()).toBeVisible();
      // Sin IA (respuesta de respaldo) igual se ofrece: el botón de IA está, pero se usa el formulario.
      await sheet.getByRole('button', { name: /Crear alimento rápido/ }).click();
      const form = sheet.getByTestId('quick-food-form');
      await expect(form.getByLabel('Nombre')).toHaveValue(/Torta bomb/i);
      await expect(form.getByRole('textbox', { name: 'Gramos o ml' })).toHaveValue('100');
      // Sin kcal no deja seguir.
      await form.getByRole('button', { name: 'Usar este alimento' }).click();
      await expect(form.getByRole('alert')).toContainText('obligatorias');
      await form.getByLabel('Nombre').fill('Torta bombón');
      await form.getByRole('textbox', { name: 'Gramos o ml' }).fill('120');
      await form.getByRole('textbox', { name: 'Calorías (kcal)' }).fill('460');
      await form.getByRole('textbox', { name: 'Grasas (g)' }).fill('25');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/quick-normal-${vp.name}.png` });
      await expect(form.getByRole('checkbox')).toBeChecked();
      await form.getByRole('button', { name: 'Usar este alimento' }).click();
      await expect(sheet.getByText(/No reconocido/)).toHaveCount(0);
      await expect(sheet.getByRole('textbox', { name: 'Cantidad de Torta bombón' })).toHaveValue('120');
      await expect(sheet.getByTestId('created-food').getByRole('checkbox')).toBeChecked();
      await expect(sheet.getByText(/Lo marcado con ⚠️/)).toHaveCount(0);
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).map((e) => String(e.foodName)).sort()).toEqual([expect.stringMatching(/Café con leche/), 'Torta bombón'].sort());
      expect((await rows(page, 'entries', d)).find((e) => e.foodName === 'Torta bombón')).toMatchObject({ calories: 460, totalGramsOrMl: 120 });
      await expect.poll(async () => (await rows(page, 'foods')).some((f) => f.name === 'Torta bombón' && f.calories === 460)).toBe(true);
    });

    test('Normal: ✨ Estimar con IA la completa como "Estimado IA" (editable) y sin guardarla en la base si se destilda', async ({ page }) => {
      await page.route('**/api/parse-log', async (route) => {
        const b = JSON.parse(route.request().postData() ?? '{}');
        await route.fulfill({ json: b.estimate ? { estimate: EST, engine: 'gemini' } : { fallback: true, fallbackReason: 'gemini_http_403' } });
      });
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('De merienda comí una porción de torta bombón y un café con leche');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await sheet.getByRole('button', { name: /Estimar con IA/ }).click();
      await expect(sheet.getByRole('textbox', { name: 'Cantidad de Torta bombón' })).toHaveValue('120');
      await expect(sheet.getByText(/Estimado IA/).first()).toBeVisible();
      await sheet.getByRole('button', { name: /Editar valores/ }).click();
      await expect(sheet.getByTestId('quick-food-form').getByRole('textbox', { name: 'Calorías (kcal)' })).toHaveValue('460');
      await sheet.getByTestId('quick-food-form').getByRole('textbox', { name: 'Calorías (kcal)' }).fill('480');
      await sheet.getByTestId('quick-food-form').getByRole('textbox', { name: 'Carbos (g)' }).fill('57');
      await sheet.getByTestId('quick-food-form').getByRole('button', { name: 'Actualizar' }).click();
      await sheet.getByTestId('created-food').getByRole('checkbox').uncheck();
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).length).toBe(2);
      expect((await rows(page, 'entries', d)).find((e) => String(e.foodName).startsWith('Torta bombón'))).toMatchObject({ calories: 480, foodId: 0 });
      expect((await rows(page, 'foods')).some((f) => f.name === 'Torta bombón')).toBe(false);
    });

    test('Dieta Recetada: sin "Estimar con IA"; se carga con los valores de la etiqueta y sigue en 🟡', async ({ page }) => {
      await fakeMic(page);
      await page.route('**/api/parse-log', (route) =>
        route.fulfill({
          json: {
            ...SEMANTIC_NONE,
            transcript: 'comí una porción de torta bombón y arroz blanco',
            meals: [
              { slot: 'merienda', displayName: 'Torta bombón', baseFoodQuery: 'torta bombón', baseCategory: 'dulces', quantity: 1, unit: 'porcion', explicitGrams: null, components: [] },
              { slot: 'almuerzo', displayName: 'Arroz blanco', baseFoodQuery: 'arroz blanco', baseCategory: 'cereales', quantity: 1, unit: 'porcion', explicitGrams: null, components: [] },
            ],
          },
        }),
      );
      await prescribedStart(page);
      await page.locator('.voice-bar').getByRole('button', { name: /Hablar/ }).click();
      const sheet = page.locator('[role="dialog"]').last();
      await page.waitForTimeout(900);
      await sheet.getByRole('button', { name: /Listo, ya terminé/ }).click();
      const card = sheet.locator('[data-food-status]').filter({ hasText: /torta/i });
      await expect(card).toHaveAttribute('data-food-status', 'no-figura');
      await expect(sheet.getByRole('button', { name: /Estimar con IA/ })).toHaveCount(0);
      await expect(card.getByTestId('unlisted-actions')).toContainText('no se estima con IA');
      await card.getByRole('button', { name: /Crear alimento rápido/ }).click();
      const form = card.getByTestId('quick-food-form');
      await expect(form.getByRole('checkbox')).not.toBeChecked();
      await form.getByRole('textbox', { name: 'Gramos o ml' }).fill('120');
      await form.getByRole('textbox', { name: 'Calorías (kcal)' }).fill('460');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/quick-recetada-${vp.name}.png` });
      await form.getByRole('button', { name: 'Usar este alimento' }).click();
      await expect(card).toContainText('120 g de torta bombón');
      await expect(card.getByTestId('label-values')).toContainText('460 kcal en 120 g');
      await expect(card).not.toHaveAttribute('data-food-status', 'permitido');
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día|Sí, registrar igual/ }).click();
      if (await sheet.getByRole('button', { name: /Sí, registrar igual/ }).count()) await sheet.getByRole('button', { name: /Sí, registrar igual/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'clinicalExtras', d)).map((e) => String(e.text)).sort()).toEqual(['120 g de torta bombón', expect.stringMatching(/arroz/i)].sort());
    });

    test('Normal: "cené 4 triples de verdura y una porción de tarta de pollo" da las dos cosas, sin papas ni ⚠️ duplicado; ✨ estima la torta y se guarda', async ({ page }) => {
      const estimates: string[] = [];
      await page.route('**/api/parse-log', async (route) => {
        const b = JSON.parse(route.request().postData() ?? '{}');
        if (b.estimate) {
          estimates.push(b.estimate);
          await route.fulfill({ json: { estimate: { name: 'Tarta bombón', grams: 100, unitType: 'g', portionLabel: '1 porción', kcal: 380, protein: 5, carbs: 45, fat: 20 }, engine: 'local' } });
          return;
        }
        // Lo que devolvió la IA en el caso real: los triples armados como plato con "verdura" y sin la tarta de pollo.
        await route.fulfill({
          json: {
            ...SEMANTIC_NONE,
            meals: [
              { slot: 'merienda', displayName: 'Tarta bombón', baseFoodQuery: 'tarta bombón', baseCategory: 'dulces', quantity: 1, unit: 'porcion', explicitGrams: null, components: [] },
              { slot: 'cena', displayName: 'Triples de verdura', baseFoodQuery: 'sánguche de miga triple', baseCategory: 'panaderia', quantity: 4, unit: 'unidad', explicitGrams: null, components: [{ query: 'verdura', grams: 30, category: 'verduras' }] },
            ],
          },
        });
      });
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('Merendé una porcion de tarta bombon y cené 4 triples de verdura y una porcion de tarta de pollo');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet.getByRole('textbox', { name: 'Cantidad de Sándwich de miga triple de verdura' })).toHaveValue('280');
      await expect(sheet.getByRole('textbox', { name: 'Cantidad de Tarta de pollo' })).toHaveValue('150');
      await expect(sheet.getByText(/Papa frita/)).toHaveCount(0);
      await expect(sheet.getByText(/No reconocido/)).toHaveCount(1);
      await expect(sheet.getByText(/No reconocido: “Tarta bombón”/)).toBeVisible();
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/triples-${vp.name}.png` });
      await sheet.getByRole('button', { name: /Estimar con IA/ }).click();
      await expect(sheet.getByText(/No reconocido/)).toHaveCount(0);
      await expect(sheet.getByText(/porción típica/).first()).toBeVisible();
      expect(estimates).toEqual(['Tarta bombón']);
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).map((e) => [String(e.foodName), e.stage]).sort()).toEqual(
        [
          ['Sándwich de miga triple de verdura', 'cena'],
          ['Tarta de pollo', 'cena'],
          ['Tarta bombón', 'merienda'],
        ].sort(),
      );
    });

    test('Normal: ✨ sobre un ⚠️ con nota "(de …)" manda sólo el alimento', async ({ page }) => {
      const estimates: string[] = [];
      await page.route('**/api/parse-log', async (route) => {
        const b = JSON.parse(route.request().postData() ?? '{}');
        if (b.estimate) {
          estimates.push(b.estimate);
          await route.fulfill({ json: { estimate: { name: 'Salsa rara', grams: 40, unitType: 'g', portionLabel: '1 porción', kcal: 80, protein: 1, carbs: 6, fat: 6 }, engine: 'gemini' } });
          return;
        }
        await route.fulfill({
          json: {
            ...SEMANTIC_NONE,
            meals: [{ slot: 'cena', displayName: 'Milanesa con salsa rara', baseFoodQuery: 'milanesa', baseCategory: 'carnes', quantity: 1, unit: 'unidad', explicitGrams: null, components: [{ query: 'salsa xqzv', grams: 40, category: null }] }],
          },
        });
      });
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('cené milanesa con salsa xqzv');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet.getByText(/No reconocido: “Salsa xqzv \(de Milanesa con salsa rara\)”/)).toBeVisible();
      await sheet.getByRole('button', { name: /Estimar con IA/ }).click();
      await expect(sheet.getByText(/No reconocido/)).toHaveCount(0);
      expect(estimates).toEqual(['Salsa xqzv']);
    });

    test('Normal: 📷 la foto de la etiqueta reemplaza al ⚠️ en la merienda, se ajusta la porción y se guarda como escaneado', async ({ page }) => {
      await page.route('**/api/parse-log', (route) => route.fulfill({ json: { fallback: true, fallbackReason: 'gemini_http_403' } }));
      await freshStart(page);
      await withVisionKey(page);
      await page.reload();
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('De merienda comí una porción de torta bombón y un café con leche');
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet.getByText(/No reconocido: “.*torta bombon/i)).toBeVisible();
      await takePhoto(page, sheet);
      // En el mismo lugar (Merienda), con los valores de la etiqueta (cada 100 g) y "Guardar en mis alimentos" tildado.
      await expect(sheet.getByText(/No reconocido/)).toHaveCount(0);
      const qty = sheet.getByRole('textbox', { name: 'Cantidad de Torta bombón' });
      await expect(qty).toHaveValue('100');
      await expect(sheet.getByRole('combobox', { name: /^Comida/ })).toHaveValue('merienda');
      await expect(sheet.getByTestId('created-food')).toContainText('📷 de la foto');
      await expect(sheet.getByTestId('created-food').getByRole('checkbox')).toBeChecked();
      await qty.fill('120');
      await qty.blur();
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/foto-normal-${vp.name}.png` });
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).length).toBe(2);
      expect((await rows(page, 'entries', d)).find((e) => e.foodName === 'Torta bombón')).toMatchObject({ calories: 460, totalGramsOrMl: 120, stage: 'merienda' });
      await expect.poll(async () => (await rows(page, 'foods')).find((f) => f.name === 'Torta bombón')).toMatchObject({ source: 'ocr' });
    });

    test('Dieta Recetada: 📷 la foto sólo precarga la etiqueta; hay que revisarla y el semáforo no la aprueba', async ({ page }) => {
      await fakeMic(page);
      await page.route('**/api/parse-log', (route) =>
        route.fulfill({
          json: {
            ...SEMANTIC_NONE,
            transcript: 'comí una porción de torta bombón',
            meals: [{ slot: 'merienda', displayName: 'Torta bombón', baseFoodQuery: 'torta bombón', baseCategory: 'dulces', quantity: 1, unit: 'porcion', explicitGrams: null, components: [] }],
          },
        }),
      );
      await prescribedStart(page);
      await withVisionKey(page);
      await page.locator('.voice-bar').getByRole('button', { name: /Hablar/ }).click();
      const sheet = page.locator('[role="dialog"]').last();
      await page.waitForTimeout(900);
      await sheet.getByRole('button', { name: /Listo, ya terminé/ }).click();
      const card = sheet.locator('[data-food-status]').filter({ hasText: /torta/i });
      await expect(card).toHaveAttribute('data-food-status', 'no-figura');
      await takePhoto(page, card);
      // No se usa sola: queda el formulario con lo leído, para revisarlo contra la etiqueta.
      await expect(card.getByTestId('scan-review')).toContainText('Revisá cada valor');
      const form = card.getByTestId('quick-food-form');
      await expect(form).toContainText('Leído de la foto de la etiqueta');
      await expect(form.getByRole('textbox', { name: 'Calorías (kcal)' })).toHaveValue('383');
      await expect(form.getByRole('checkbox')).not.toBeChecked();
      await form.getByRole('textbox', { name: 'Gramos o ml' }).fill('120');
      await form.getByRole('textbox', { name: 'Calorías (kcal)' }).fill('460');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/foto-recetada-${vp.name}.png` });
      await form.getByRole('button', { name: 'Usar este alimento' }).click();
      await expect(card).toContainText('120 g de torta bombón');
      await expect(card.getByTestId('label-values')).toContainText('460 kcal en 120 g');
      await expect(card).not.toHaveAttribute('data-food-status', 'permitido');
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día|Sí, registrar igual/ }).click();
      if (await sheet.getByRole('button', { name: /Sí, registrar igual/ }).count()) await sheet.getByRole('button', { name: /Sí, registrar igual/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'clinicalExtras', d)).map((e) => String(e.text))).toEqual(['120 g de torta bombón']);
      expect((await rows(page, 'foods')).some((f) => f.name === 'Torta bombón')).toBe(false);
    });
  });
}
