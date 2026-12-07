import { expect, test, type Page } from '@playwright/test';

/**
 * "Mi rutina y cargas" guarda pesos, reps y notas con historial semana a semana; NO crea el entreno del día.
 * El entreno (tiempo y calorías del reloj) se carga una sola vez, en el formulario de Entrenos. Lo que antes quedó
 * repetido (sesión de la rutina + entreno del reloj) se une en uno. 375×812 y 360×800.
 */

const VIEWPORTS = [
  { name: '375x812', width: 375, height: 812 },
  { name: '360x800', width: 360, height: 800 },
] as const;

const dateKey = (offset: number) => {
  const x = new Date();
  x.setDate(x.getDate() + offset);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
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

const ROUTINE = {
  name: 'Rutina 3 días',
  source: 'manual',
  createdAt: 1,
  updatedAt: 1,
  days: [
    { id: 'd1', dayName: 'Día 1 - Pecho', exercises: [{ id: 'e1', orderIndex: 0, name: 'Press de banca', sets: 4, reps: '10' }, { id: 'e2', orderIndex: 1, name: 'Aperturas', sets: 3, reps: '12' }] },
    { id: 'd2', dayName: 'Día 2 - Espalda', exercises: [{ id: 'e3', orderIndex: 0, name: 'Remo con barra', sets: 4, reps: '10' }] },
  ],
};
const mark = (date: string, name: string, weightKg: number, routineDayId: string) => ({ date, exerciseKey: name.toLowerCase(), exerciseName: name, weightKg, reps: 10, routineDayId, createdAt: Date.parse(date) });

async function openEntrenos(page: Page) {
  await page.reload();
  await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Entrenos', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Mi rutina y cargas' })).toBeVisible();
}

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`scroll horizontal ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      const b = d.getBoundingClientRect();
      if (b.width && (b.right > window.innerWidth + 1 || b.bottom > window.innerHeight + 1)) out.push(`hoja cortada: ${d.getAttribute('aria-label')}`);
    }
    return out;
  });
}

for (const vp of VIEWPORTS) {
  test.describe(`Rutina sin duplicar el entreno · ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test('lo ya repetido se une en uno; "la semana pasada levantaste…" → Mantener; las cargas no suman otro entreno', async ({ page }) => {
      await freshStart(page);
      const today = dateKey(0);
      await seed(page, {
        workoutRoutines: [ROUTINE],
        // Hace una semana hizo el Día 2; hace 9 días, el Día 1: hoy toca el Día 1.
        exerciseLogs: [mark(dateKey(-9), 'Press de banca', 40, 'd1'), mark(dateKey(-9), 'Aperturas', 12, 'd1'), mark(dateKey(-7), 'Remo con barra', 30, 'd2')],
        workoutLogs: [
          { date: today, activity: 'pesas_moderado', durationMin: 55, caloriesBurned: 270, caloriesSource: 'met', rpe: 7, notes: 'Día 1 - Pecho · 0/2 ejercicios con marca', routineDayId: 'd1', createdAt: 1 },
          { date: today, activity: 'pesas_vigoroso', durationMin: 70, caloriesBurned: 420, caloriesSource: 'reloj', rpe: 8, createdAt: 2 },
        ],
      });
      await openEntrenos(page);
      await expect.poll(async () => (await rows(page, 'workoutLogs')).length).toBe(1);
      expect((await rows(page, 'workoutLogs'))[0]).toMatchObject({ caloriesSource: 'reloj', caloriesBurned: 420, notes: 'Día 1 - Pecho' });

      const card = page.getByRole('region', { name: 'Mi rutina y cargas' });
      await expect(card.getByRole('radio', { name: /Día 1 · toca hoy/ })).toHaveAttribute('aria-checked', 'true');
      const prompt = card.getByTestId('last-session-prompt');
      await expect(prompt).toContainText('hace 9 días');
      await expect(prompt).toContainText('Press de banca');
      await expect(prompt).toContainText('40 kg × 10');
      await expect(card.getByText(/Registrar sesión en Entrenos/)).toHaveCount(0);
      await expect(card.getByTestId('today-workout')).toContainText('420 kcal');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rutina-${vp.name}.png`, fullPage: false });
      expect(await layoutProblems(page)).toEqual([]);

      await prompt.getByRole('button', { name: 'Mantener los mismos' }).click();
      await expect(prompt).toHaveCount(0);
      await expect.poll(async () => (await rows(page, 'exerciseLogs')).filter((l) => l.date === today).map((l) => [l.exerciseName, l.weightKg])).toEqual(
        expect.arrayContaining([
          ['Press de banca', 40],
          ['Aperturas', 12],
        ]),
      );
      // Actualizar uno, con nota.
      const press = card.getByRole('listitem').filter({ hasText: 'Press de banca ·' });
      await press.getByRole('button', { name: '+2,5 kg' }).click();
      await press.getByRole('button', { name: /Agregar nota/ }).click();
      await press.getByRole('textbox', { name: 'Nota (opcional)' }).fill('última serie al fallo');
      await press.getByRole('button', { name: /Actualizar marca/ }).click();
      await expect.poll(async () => (await rows(page, 'exerciseLogs')).find((l) => l.date === today && l.exerciseName === 'Press de banca')).toMatchObject({ weightKg: 42.5, notes: 'última serie al fallo' });
      // Sigue habiendo UN solo entreno hoy.
      expect((await rows(page, 'workoutLogs')).length).toBe(1);
      await card.getByRole('button', { name: /Historial de sesiones/ }).click();
      const hist = card.getByRole('list', { name: 'Historial de sesiones' });
      await expect(hist.getByRole('listitem').first()).toContainText('Día 1 - Pecho');
      await expect(hist).toContainText('42,5 kg × 10');
      await expect(hist).toContainText('última serie al fallo');
      await expect(hist).toContainText('Día 2 - Espalda');
    });

    test('sin entreno hoy: el botón abre el formulario prellenado; se guarda una vez y después sólo se edita', async ({ page }) => {
      await freshStart(page);
      await seed(page, { workoutRoutines: [ROUTINE] });
      await openEntrenos(page);
      const card = page.getByRole('region', { name: 'Mi rutina y cargas' });
      await expect(card.getByTestId('last-session-prompt')).toHaveCount(0);
      const press = card.getByRole('listitem').filter({ hasText: 'Press de banca ·' });
      await press.getByLabel('Peso (kg)').fill('40');
      await press.getByRole('button', { name: /Guardar marca/ }).click();
      await expect.poll(async () => (await rows(page, 'exerciseLogs')).length).toBe(1);
      expect(await rows(page, 'workoutLogs')).toEqual([]);

      await card.getByRole('button', { name: /Registrar el entreno de hoy/ }).click();
      const form = page.getByRole('dialog', { name: 'Registrar entreno' });
      await expect(form.getByPlaceholder(/Ej\. Piernas/)).toHaveValue('Día 1 - Pecho');
      await form.getByPlaceholder(/Sin reloj/).fill('380');
      expect(await layoutProblems(page)).toEqual([]);
      await form.getByRole('button', { name: 'Guardar entreno' }).click();
      await expect(form).toHaveCount(0);
      await expect.poll(async () => (await rows(page, 'workoutLogs')).length).toBe(1);
      expect((await rows(page, 'workoutLogs'))[0]).toMatchObject({ caloriesBurned: 380, caloriesSource: 'reloj', routineDayId: 'd1', notes: 'Día 1 - Pecho' });

      await expect(card.getByTestId('today-workout')).toContainText('380 kcal');
      await card.getByRole('button', { name: /Editar el entreno de hoy/ }).click();
      const edit = page.getByRole('dialog', { name: 'Editar entreno' });
      await edit.getByPlaceholder(/Sin reloj/).fill('400');
      await edit.getByRole('button', { name: 'Guardar entreno' }).click();
      await expect.poll(async () => (await rows(page, 'workoutLogs')).map((w) => w.caloriesBurned)).toEqual([400]);
    });
  });
}
