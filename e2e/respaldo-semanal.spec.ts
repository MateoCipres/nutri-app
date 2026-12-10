import { expect, test, type Page } from '@playwright/test';

/**
 * Bloque 2: recordatorio semanal (no bloquea) para guardar el respaldo fuera del celular, "último respaldo hace X días"
 * en Perfil y restaurar desde el archivo. 375×812 y 360×800.
 */
const DAY = 24 * 60 * 60 * 1000;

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
  await page.getByRole('region', { name: 'Contame tu día' }).waitFor();
};

const idb = (page: Page, op: 'seed' | 'clear' | 'count') =>
  page.evaluate(
    (op) =>
      new Promise<number>((res) => {
        const r = indexedDB.open('nutri-app');
        r.onsuccess = () => {
          const tx = r.result.transaction('entries', op === 'count' ? 'readonly' : 'readwrite');
          const st = tx.objectStore('entries');
          if (op === 'count') {
            const c = st.count();
            c.onsuccess = () => res(c.result);
            return;
          }
          if (op === 'clear') st.clear();
          else {
            const d = new Date();
            const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            for (let i = 0; i < 12; i++)
              st.add({ date, stage: 'almuerzo', time: '13:00', foodId: 0, foodName: `Banana ${i}`, portionLabel: '100 g', quantityMultiplier: 1, totalGramsOrMl: 100, calories: 89, protein: 1, carbs: 23, fat: 0 });
          }
          tx.oncomplete = () => res(0);
        };
      }),
    op,
  );

const goPerfil = async (page: Page) => {
  await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Perfil', exact: true }).click();
  const sec = page.getByRole('region', { name: 'Respaldo y Seguridad de Datos' });
  await sec.scrollIntoViewIfNeeded();
  return sec;
};

for (const vp of [
  { width: 375, height: 812 },
  { width: 360, height: 800 },
]) {
  test(`respaldo semanal: aviso, "Ahora no", "hace X días" y restaurar el archivo · ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    await reset(page);
    await idb(page, 'seed');
    await page.evaluate((at) => {
      localStorage.setItem('lastFileBackupAt', String(at));
      localStorage.setItem('lastAutoBackupAt', String(Date.now()));
    }, Date.now() - 8 * DAY);
    await page.reload();

    // 1) Recordatorio que no bloquea, con "Guardar copia" y "Ahora no".
    const notice = page.getByTestId('weekly-backup');
    await expect(notice).toHaveText(/Hace 8 días que no guardás una copia fuera del celular/);
    const later = page.getByRole('button', { name: 'Ahora no' });
    for (const b of [page.getByRole('button', { name: 'Guardar copia' }), later]) {
      const box = (await b.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/respaldo-semanal-${vp.width}.png` });
    // La app se sigue usando con el aviso arriba.
    await page.getByRole('region', { name: 'Contame tu día' }).getByRole('textbox').fill('una banana');
    await later.click();
    await expect(notice).toHaveCount(0);
    await page.reload();
    await page.getByRole('region', { name: 'Contame tu día' }).waitFor();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('weekly-backup')).toHaveCount(0);

    // 2) Perfil: "último respaldo hace X días"; descargar lo pone en "hoy".
    let sec = await goPerfil(page);
    await expect(sec.getByTestId('file-backup-at')).toHaveText(/hace 8 días/);
    const dl = page.waitForEvent('download');
    await sec.getByRole('button', { name: /Descargar respaldo ahora/ }).click();
    const file = await (await dl).path();
    await expect(sec.getByTestId('file-backup-at')).toHaveText(/hoy/);

    // 3) Se pierde todo (también la copia interna) y se restaura desde el archivo.
    await idb(page, 'clear');
    await page.evaluate(() => {
      localStorage.removeItem('kcal_auto_backup_latest');
      localStorage.removeItem('kcal_auto_backup_prev');
    });
    await page.reload();
    expect(await idb(page, 'count')).toBe(0);
    sec = await goPerfil(page);
    await sec.locator('input[type="file"]').setInputFiles(file!);
    const sheet = page.getByRole('dialog', { name: '¿Restaurar este respaldo?' });
    await expect(sheet).toContainText('12');
    await sheet.getByRole('button', { name: 'Restaurar', exact: true }).click();
    await expect.poll(() => idb(page, 'count')).toBe(12);
  });
}
