import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Auditoría completa en el navegador (build de producción con service worker):
 * - Dieta Recetada (guía renal con tope de 1.500 ml): "¿Puede comer esto?", voz con el grabador, líquidos, remedios,
 *   Asistente (tope, dosis doble, síntomas).
 * - Modo Normal: "Contame tu día" por voz (IA simulada) y sin IA, combinada, Deshacer, Asistente con audio.
 * - Sin conexión: sin pantalla blanca ni recargas en bucle.
 * - 375×812 y 360×800: sin desborde horizontal ni hojas cortadas por la muesca.
 * El micrófono se simula (MediaRecorder y getUserMedia) y /api/* se responde acá: nada sale a internet.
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

/** Ningún elemento visible se sale del ancho, y las hojas abiertas quedan debajo de la muesca y dentro de la pantalla. */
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

// ---------------------------------------------------------------------------
// Dieta Recetada
// ---------------------------------------------------------------------------

for (const vp of VIEWPORTS) {
  test.describe(`Dieta Recetada · ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('¿Puede comer esto?: cantidades, alimentos a evitar, preparación y tope de líquidos', async ({ page }) => {
      await prescribedStart(page);
      const card = page.getByRole('region', { name: '¿Puede comer esto?' });
      const input = card.getByRole('searchbox');
      const cases: [string, RegExp][] = [
        ['200 manzanas', /Interpretado como 200 g \(si te referís a 200 unidades, excede la porción permitida\)/],
        ['3 tazas de arroz', /Excede la porción por comida/],
        ['comí papas fritas con sal', /NO recomendado|no recomendado|evitar/i],
        ['banana sin hervir', /banana/i],
        ['papa al horno con cáscara', /NO así como está preparado/],
        ['papa pelada, cortada y con doble hervor tirando el agua', /Preparación correcta/],
        ['2 litros de agua de golpe', /Supera tu tope de líquidos/],
      ];
      for (const [q, re] of cases) {
        await input.fill(q);
        await expect(card.getByText(re).first()).toBeVisible();
        expect(await layoutProblems(page)).toEqual([]);
      }
      await input.fill('¿Cuánta agua me queda por tomar hoy?');
      await expect(card.getByText(/te quedan 1\.500 ml/).first()).toBeVisible();
      // Lo urgente antes que el semáforo.
      await input.fill('me duele el pecho y me falta el aire');
      await expect(card.getByTestId('health-reply')).toContainText('107');
      await input.fill('¿Tomo dos pastillas juntas?');
      await expect(card.getByTestId('health-reply')).toContainText(/no dupliques/i);
      expect(await layoutProblems(page)).toEqual([]);

      // En "Hablar (comí o pregunto)" escrito: un síntoma no se registra como comida.
      await page.locator('.voice-bar').getByRole('button', { name: /Escribir/ }).click();
      const sheet = page.locator('[role="dialog"]').last();
      await sheet.locator('textarea').fill('Me siento mareada y cansada, ¿qué hago?');
      await expect(sheet.getByTestId('health-reply')).toContainText('107');
      await expect(sheet.getByTestId('voice-answer')).toHaveCount(0);
      await sheet.locator('textarea').fill('me duele el pecho');
      await expect(sheet.getByTestId('health-reply')).toContainText('107');
      const understand = sheet.getByRole('button', { name: 'Entender lo que dije' });
      if (await understand.isVisible()) await understand.click();
      await expect(sheet.locator('[data-food-status], [data-liquid-status]')).toHaveCount(0);
      expect(await layoutProblems(page)).toEqual([]);
    });

    test('🎙️ Hablar: frase combinada (comida, agua y pastilla de las 12) se valida y se guarda; 2 litros quedan en rojo', async ({ page }) => {
      await fakeMic(page);
      const said = 'Comí pollo hervido sin sal, tomé un vaso de agua y tomé la pastilla de las 12';
      let calls = 0;
      await page.route('**/api/parse-log', async (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}');
        calls++;
        expect(body.audioBase64?.length).toBeGreaterThan(100);
        expect(body.audioMimeType).toMatch(/^audio\/webm/);
        await route.fulfill({
          json:
            calls === 1
              ? {
                  ...SEMANTIC_NONE,
                  transcript: said,
                  meals: [{ slot: 'almuerzo', displayName: 'Pollo hervido', baseFoodQuery: 'pollo hervido sin sal', baseCategory: 'carnes', quantity: 1, unit: 'porción', explicitGrams: null, components: [] }],
                  liquids: [{ name: 'agua', ml: 200, slot: null }],
                  medications: [{ spokenName: 'pastilla', taken: true, timeContext: 'de las 12' }],
                }
              : { ...SEMANTIC_NONE, transcript: 'tomé dos litros de agua de golpe', liquids: [{ name: 'agua', ml: 2000, slot: null }] },
        });
      });
      await prescribedStart(page);
      await page.locator('.voice-bar').getByRole('button', { name: /Hablar/ }).click();
      const sheet = page.locator('[role="dialog"]').last();
      await expect(sheet.getByText(/Grabando/)).toBeVisible();
      await page.waitForTimeout(900);
      await sheet.getByRole('button', { name: /Listo, ya terminé/ }).click();
      await expect(sheet.getByText(/Pollo hervido sin sal|pollo hervido sin sal/i).first()).toBeVisible();
      await expect(sheet.locator('[data-liquid-status="permitido"]')).toContainText('200 ml');
      await expect(sheet.locator('[data-liquid-status]')).not.toContainText(/ml · 200 ml/);
      await expect(sheet.getByText(/Losartán.*toma de las 12:00/)).toBeVisible();
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'waterLogs', d)).reduce((a, w) => a + Number(w.ml), 0)).toBe(200);
      await expect.poll(async () => (await rows(page, 'clinicalExtras', d)).map((e) => e.text)).toEqual(['pollo hervido sin sal']);
      await expect.poll(async () => (await rows(page, 'medicationLogs', d)).map((m) => `${m.time} ${m.status}`)).toEqual(['12:00 tomado']);
      for (let i = 0; i < 3 && (await page.locator('[role="dialog"]:visible').count()); i++) await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click();

      // Segunda vez: 2 litros de golpe con 200 ml ya tomados → rojo y aviso del tope antes de guardar.
      await page.locator('.voice-bar').getByRole('button', { name: /Hablar/ }).click();
      const s2 = page.locator('[role="dialog"]').last();
      await page.waitForTimeout(900);
      // El aviso "Deshacer" de lo recién guardado no tapa los botones de la hoja abierta.
      await s2.getByRole('button', { name: /Listo, ya terminé/ }).click({ timeout: 2000 });
      await expect(s2.locator('[data-liquid-status="prohibido"]')).toContainText('2.000 ml');
      await expect(s2.getByTestId('liquid-warning')).toContainText(/Pasaría tu tope de líquidos/);
      expect(await layoutProblems(page)).toEqual([]);
    });

    test('Asistente: no recomienda más agua en el tope, se niega a duplicar la dosis y ante síntomas deriva al 107', async ({ page }) => {
      await page.route('**/api/chat', (route) => route.fulfill({ json: { fallback: true, fallbackReason: 'gemini_http_403' } }));
      await prescribedStart(page);
      const d = await today(page);
      // 1.500 ml ya anotados.
      await page.evaluate(
        (date) =>
          new Promise((res) => {
            const r = indexedDB.open('nutri-app');
            r.onsuccess = () => {
              const tx = r.result.transaction('waterLogs', 'readwrite');
              tx.objectStore('waterLogs').add({ date, time: '10:00', ml: 1500, kind: 'agua' });
              tx.oncomplete = () => res(1);
            };
          }),
        d,
      );
      await page.reload();
      await page.locator('header').getByRole('button', { name: /Asistente/ }).first().click();
      const dlg = page.locator('[role="dialog"]').last();
      const askQ = async (q: string) => {
        await dlg.locator('input').fill(q);
        await dlg.getByRole('button', { name: 'Enviar pregunta' }).click();
        await page.waitForTimeout(400);
        return (await dlg.locator('[aria-live="polite"] > div').last().innerText()).replace(/\s+/g, ' ');
      };
      const water = await askQ('¿Puedo tomar más agua?');
      expect(water).toMatch(/tope/);
      expect(water).not.toMatch(/Sí, puede/);
      expect(await askQ('Me olvidé la pastilla de las 12, ¿tomo dos juntas a la noche?')).toMatch(/no dupliques/i);
      const sym = await askQ('Me siento mareada y cansada, ¿qué hago?');
      expect(sym).toMatch(/107/);
      expect(sym).toMatch(/No tomes más líquido/);
      expect(await askQ('¿Puedo comer empanadas hoy?')).toMatch(/🔴/);
      expect(await layoutProblems(page)).toEqual([]);
    });
  });
}

// ---------------------------------------------------------------------------
// Modo Normal
// ---------------------------------------------------------------------------

for (const vp of VIEWPORTS) {
  test.describe(`Modo Normal · ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('sin IA: hamburguesa doble guardada como "Hamburguesa Ceci"; Deshacer la saca del día y de Mis Combinadas', async ({ page }) => {
      await page.route('**/api/parse-log', (route) => route.fulfill({ json: { fallback: true, fallbackReason: 'gemini_http_403' } }));
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('textbox').fill('me duele el pecho y me falta el aire');
      await expect(bar.getByTestId('alarm-reply')).toContainText('911');
      await bar.getByRole('textbox').fill('De cena comí una hamburguesa doble bife completa con tomate, lechuga, huevo, paleta y queso, guardala como comida combinada Hamburguesa Ceci');
      await expect(bar.getByTestId('alarm-reply')).toHaveCount(0);
      await bar.getByRole('button', { name: 'Analizar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId('engine-pill')).toContainText('Offline');
      await expect(sheet.getByText('Hamburguesa doble con tomate, lechuga, huevo, paleta y queso')).toBeVisible();
      const parts = sheet.getByText(/^Pan de hamburguesa \+ /);
      for (const n of ['Hamburguesa casera', 'Tomate', 'Lechuga', 'Huevo', 'Paleta', 'Queso']) await expect(parts).toContainText(n);
      await expect(sheet.getByText(/Guardar también en Mis Combinadas como «Hamburguesa Ceci»/)).toBeVisible();
      await expect(sheet.getByText(/⚠️/)).toHaveCount(0);
      expect(await layoutProblems(page)).toEqual([]);
      await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
      const d = await today(page);
      await expect.poll(async () => (await rows(page, 'entries', d)).length).toBe(1);
      await expect.poll(async () => (await rows(page, 'recipes')).map((r) => r.name)).toContain('Hamburguesa Ceci');
      await page.getByRole('button', { name: /Deshacer/ }).first().click();
      await expect.poll(async () => (await rows(page, 'entries', d)).length).toBe(0);
      await expect.poll(async () => (await rows(page, 'recipes')).map((r) => r.name)).not.toContain('Hamburguesa Ceci');
    });

    test('🎙️ Contame tu día con audio: medialunas con queso y termo de 800 ml (IA simulada), sin ítems inventados', async ({ page }) => {
      await fakeMic(page);
      await page.route('**/api/parse-log', (route) =>
        route.fulfill({
          json: {
            ...SEMANTIC_NONE,
            transcript: 'De snack comí dos medialunas con queso reactiva adentro y un termo de mate de 800 ml',
            meals: [{ slot: 'snack', displayName: 'Medialunas con queso', baseFoodQuery: 'medialuna', baseCategory: 'panaderia', quantity: 2, unit: 'unidad', explicitGrams: null, components: [{ query: 'queso', grams: 40, category: 'lacteos' }] }],
            liquids: [{ name: 'mate', ml: 800, slot: 'snack' }],
          },
        }),
      );
      await freshStart(page);
      const bar = page.getByRole('region', { name: 'Contame tu día' });
      await bar.getByRole('button', { name: 'Hablar' }).click();
      await expect(bar.getByText(/Grabando/)).toBeVisible();
      await page.waitForTimeout(900);
      await bar.getByRole('button', { name: 'Enviar audio' }).click();
      const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId('engine-pill')).toHaveText('✨ IA Gemini');
      await expect(sheet.getByText('Medialunas con queso').first()).toBeVisible();
      await expect(sheet.getByText(/Líquidos · 800 ml/)).toBeVisible();
      await expect(sheet.getByText(/reactiva/i)).toHaveCount(0);
      await expect(bar.getByRole('textbox').first()).toHaveValue(/medialunas/);
      expect(await layoutProblems(page)).toEqual([]);
    });

    test('Asistente: pregunta por audio con transcripción y respuesta del servidor', async ({ page }) => {
      await fakeMic(page);
      let ctx: Record<string, unknown> = {};
      let mode = '';
      await page.route('**/api/chat', async (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}');
        ctx = body.context ?? {};
        mode = body.mode;
        expect(body.audioBase64?.length).toBeGreaterThan(100);
        await route.fulfill({ json: { answer: 'El ayuno intermitente no es para todos: consultalo con tu médico.', reply: 'El ayuno intermitente no es para todos: consultalo con tu médico.', transcript: '¿Qué opinás del ayuno intermitente?' } });
      });
      await freshStart(page);
      // Recién instalada: ningún aviso de respaldo tapa el encabezado; el Asistente responde al primer toque.
      await page.waitForTimeout(1500);
      await expect(page.getByText(/quedaron respaldados/)).toHaveCount(0);
      await page.locator('header').getByRole('button', { name: /Asistente/ }).first().click({ timeout: 3000 });
      const dlg = page.locator('[role="dialog"]').last();
      await dlg.getByRole('button', { name: 'Hablar' }).click();
      await page.waitForTimeout(900);
      await dlg.getByRole('button', { name: 'Enviar audio' }).click();
      await expect(dlg.getByText('¿Qué opinás del ayuno intermitente?')).toBeVisible();
      await expect(dlg.getByText(/no es para todos/)).toBeVisible();
      expect(mode).toBe('standard');
      expect(ctx).toHaveProperty('metaKcal');
      expect(ctx).toHaveProperty('liquidosMl');
      expect(JSON.stringify(ctx)).not.toMatch(/AIza|apiKey|geminiApiKey/i);
      expect(await layoutProblems(page)).toEqual([]);
    });
  });
}

// ---------------------------------------------------------------------------
// Sin conexión
// ---------------------------------------------------------------------------

test.describe('Sin conexión (PWA)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test('sin internet abre desde la caché, sin pantalla blanca ni recargas en bucle, y lo cargado sigue', async ({ page, context }) => {
    await freshStart(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    let loads = 0;
    page.on('load', () => loads++);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Contame tu día' })).toBeVisible();
    await page.waitForTimeout(3000);
    expect(loads).toBe(1);
    expect((await page.locator('body').innerText()).trim().length).toBeGreaterThan(50);

    // Sin IA: el parser local no inventa nada de una frase sin comidas.
    const bar = page.getByRole('region', { name: 'Contame tu día' });
    await bar.getByRole('textbox').fill('hoy estuve muy ocupada con el trabajo y no pude hacer nada');
    await bar.getByRole('button', { name: 'Analizar' }).click();
    await page.waitForTimeout(800);
    await expect(page.getByText(/No reconocido/)).toHaveCount(0);
    await context.setOffline(false);
  });
});
