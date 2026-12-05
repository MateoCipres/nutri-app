import { expect, test, type Page } from '@playwright/test';

/**
 * Regresiones de la auditoría v12.1 (QA humano + caos) en modo Estándar, sobre el build de producción.
 * Cada prueba reproduce un defecto real encontrado y verifica que no vuelva.
 */

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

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

function rows(page: Page, store: string, date: string) {
  return page.evaluate(
    ([store, date]) =>
      new Promise<Record<string, unknown>[]>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const q = r.result.transaction(store).objectStore(store).index('date').getAll(date);
          q.onsuccess = () => res(q.result);
        };
      }),
    [store, date] as const,
  );
}

async function setTextSize(page: Page, size: 'normal' | 'grande' | 'extra') {
  await page.evaluate(
    (size) =>
      new Promise((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const tx = r.result.transaction('profile', 'readwrite');
          const st = tx.objectStore('profile');
          const g = st.get(1);
          g.onsuccess = () => st.put({ ...g.result, textSize: size });
          tx.oncomplete = () => res(1);
        };
      }),
    size,
  );
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analizar' })).toBeVisible();
}

test('"Contame tu día": un peso imposible no se registra como comida, y "…y tomé 3 vasos de agua" suma el agua', async ({ page }) => {
  await freshStart(page);
  const box = page.locator('textarea').first();
  await box.fill('me pesé -5 kg');
  await page.getByRole('button', { name: 'Analizar' }).click();
  await expect(page.getByText(/fuera de rango/)).toBeVisible();
  await expect(page.getByText(/Ganador de peso/)).toHaveCount(0);

  await box.fill('almorcé 2 empanadas de carne y tomé 3 vasos de agua');
  await page.getByRole('button', { name: 'Analizar' }).click();
  const sheet = page.getByRole('dialog').last();
  await expect(sheet.getByText(/Empanada de carne \(al horno\)/)).toBeVisible();
  // Doble toque en guardar: un solo registro.
  await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).dblclick();
  await expect.poll(async () => (await rows(page, 'waterLogs', todayKey())).reduce((a, w) => a + Number(w.ml), 0)).toBe(600);
  expect((await rows(page, 'entries', todayKey())).length).toBe(1);
});

test('"Desarmar el plato" desde el buscador analiza solo lo escrito y guarda una vez', async ({ page }) => {
  await freshStart(page);
  await page.getByRole('button', { name: /^Agregar a Cena/ }).first().click();
  const sheet = page.getByRole('dialog').last();
  await sheet.locator('input[placeholder*="Buscar"]').first().fill('hamburguesa doble con lechuga, tomate, huevo y mayonesa');
  await sheet.getByRole('button', { name: /Desarmar el plato|Estimar con IA/ }).click();
  await expect(sheet.locator('textarea')).toHaveValue('hamburguesa doble con lechuga, tomate, huevo y mayonesa');
  const addAll = sheet.getByRole('button', { name: /Agregar todo a Cena/ });
  await expect(addAll).toBeVisible();
  await addAll.dblclick();
  await expect.poll(async () => (await rows(page, 'entries', todayKey())).length).toBe(1);
});

test('agua: doble toque en "+ 250 ml" registra 250 ml, no 500', async ({ page }) => {
  await freshStart(page);
  await page.getByRole('button', { name: /Agregar 1 vaso de agua/ }).dblclick();
  await page.waitForTimeout(600);
  expect((await rows(page, 'waterLogs', todayKey())).reduce((a, w) => a + Number(w.ml), 0)).toBe(250);
});

test('letra Extra Grande: sin scroll horizontal y sin nombres de alimentos cortados con "…" (Hoy, Base, Progreso, Perfil)', async ({ page }) => {
  await freshStart(page);
  await setTextSize(page, 'extra');
  for (const name of ['Hoy', 'Base', 'Progreso', 'Perfil']) {
    await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      cut: [...document.querySelectorAll('main *')]
        .filter((e) => getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && !e.closest('details:not([open])'))
        .map((e) => (e.textContent ?? '').trim().slice(0, 40)),
    }));
    expect(r.sw, `${name}: scroll horizontal`).toBeLessThanOrEqual(r.vw);
    expect(r.cut, `${name}: texto cortado`).toEqual([]);
  }
});

test('"Contame tu día": lo no reconocido se marca ⚠️, se elige en 1 toque y la frase reportada arma bien medialunas, termo y hamburguesa', async ({ page }) => {
  await freshStart(page);
  const box = page.locator('textarea').first();
  await box.fill('comí dos medialunas y un plato de quinchoncho');
  await page.getByRole('button', { name: 'Analizar' }).click();
  const sheet = page.getByRole('dialog').last();
  await expect(sheet.getByText(/No reconocido: “un plato de quinchoncho”/)).toBeVisible();
  await sheet.getByRole('button', { name: /Buscar \/ elegir alimento/ }).click();
  await sheet.getByRole('textbox', { name: /Buscar alimento para/ }).fill('lentejas');
  await sheet.getByRole('list', { name: 'Resultados' }).getByRole('button').first().click();
  await expect(sheet.getByText(/No reconocido/)).toHaveCount(0);
  await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
  await expect.poll(async () => (await rows(page, 'entries', todayKey())).length).toBe(2);

  await box.fill('A la tarde como snack comí dos medialunas con queso adentro tomé un termo de mate de 800 ml y cené una hamburguesa con doble bife completa con huevo lechuga tomate una feta de paleta y una feta de queso');
  await page.getByRole('button', { name: 'Analizar' }).click();
  const s2 = page.getByRole('dialog').last();
  await expect(s2.getByText(/Hamburguesa doble con huevo, lechuga, tomate, paleta y queso/)).toBeVisible();
  await expect(s2.getByText(/Lomo frito|Milanesa|Lomito|Empanada/)).toHaveCount(0);
  await expect(s2.getByText(/No reconocido/)).toHaveCount(0);
  await s2.getByRole('button', { name: /Guardar todo en mi día/ }).click();
  await expect.poll(async () => (await rows(page, 'waterLogs', todayKey())).reduce((a, w) => a + Number(w.ml), 0)).toBe(800);
});
