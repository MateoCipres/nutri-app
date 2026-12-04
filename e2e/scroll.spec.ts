import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Scroll vertical con UN dedo en un celular de 360×740 (bug crítico de v11).
 * El arrastre va por el canal táctil real de Chromium (CDP Input.dispatchTouchEvent): el scroll lo hace el navegador,
 * igual que en un teléfono, no un window.scrollTo. Si algo vuelve a bloquear el eje vertical, estas pruebas fallan.
 */

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

const MIN_SCROLL_PX = 150;

async function oneFingerDrag(context: BrowserContext, page: Page, from = 560, to = 140, x = 180) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from, id: 1 }] });
  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + ((to - from) * i) / steps, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
  await cdp.detach();
}

/** Arranca arriba de todo, arrastra con un dedo y verifica que la página bajó más de 150 px. */
async function expectOneFingerScroll(context: BrowserContext, page: Page, where: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(room, `${where}: la pantalla tiene que ser más alta que el celular para probar el scroll`).toBeGreaterThan(MIN_SCROLL_PX);
  await oneFingerDrag(context, page);
  const y = await page.evaluate(() => window.scrollY || document.documentElement.scrollTop);
  expect(y, `${where}: el scroll con 1 dedo no avanzó`).toBeGreaterThan(MIN_SCROLL_PX);
}

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name, exact: true });

/** Enlace de plan clínico como el que manda un familiar por WhatsApp (formato "j": JSON sin comprimir). */
function familyLink(): string {
  const comp = (group: string, label: string, grams?: number, ml?: number) => ({ group, label, ...(grams ? { grams } : {}), ...(ml ? { ml } : {}) });
  const payload = {
    kind: 'kcala-plan-clinico',
    v: 1,
    plan: {
      name: 'Plan renal de prueba',
      diagnosis: 'Insuficiencia renal',
      noAddedSalt: true,
      maxLiquidsMl: 1200,
      prohibited: ['embutidos', 'fiambres', 'banana'],
      meals: [
        { id: 'm1', label: 'Desayuno', time: '08:00', components: [comp('lacteo', 'Leche descremada', undefined, 200), comp('pan', 'Pan o galletitas', 40)] },
        { id: 'm2', label: 'Colación', time: '10:30', components: [comp('fruta', 'Fruta', 150)] },
        { id: 'm3', label: 'Almuerzo', time: '13:00', components: [comp('proteina', 'Carne magra', 120), comp('cereal', 'Guarnición', 150), comp('verdura', 'Verduras', 200), comp('aceite', 'Aceite', 10)] },
        { id: 'm4', label: 'Merienda', time: '17:00', components: [comp('lacteo', 'Yogur descremado', 200), comp('fruta', 'Fruta', 150)] },
        { id: 'm5', label: 'Cena', time: '21:00', components: [comp('proteina', 'Pollo o pescado', 120), comp('verdura', 'Verduras', 200), comp('cereal', 'Guarnición', 100)] },
      ],
    },
    medications: [
      { name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: false },
      { name: 'Furosemida', dose: '40 mg', times: ['09:00'], notify: false },
    ],
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `/?importClinicalPlan=j${b64}`;
}

async function openApp(page: Page, path = '/') {
  await page.goto(path);
  await expect(tab(page, 'Hoy')).toBeVisible();
}

test('modo Dieta Recetada (plan importado de un familiar): scroll con 1 dedo en Hoy, Recetas, Progreso y Perfil', async ({ context, page }) => {
  await openApp(page, familyLink());
  await expect(page.getByText(/Plan recibido ✅ con 2 medicamentos/)).toBeVisible();
  // La URL queda limpia y no se pidió ninguna API Key.
  expect(new URL(page.url()).search).toBe('');
  await expect(tab(page, 'Recetas')).toBeVisible();

  for (const name of ['Hoy', 'Recetas', 'Progreso', 'Perfil']) {
    await tab(page, name).click();
    await page.waitForTimeout(300);
    await expectOneFingerScroll(context, page, name);
  }

  // Perfil → Dieta Recetada: botones para reenviar el plan y versión visible al pie.
  await tab(page, 'Perfil').click();
  await expect(page.getByRole('link', { name: /Enviar plan listo por WhatsApp/ })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=.*importClinicalPlan%3D/);
  await expect(page.getByRole('button', { name: /Descargar plan \(\.json\)/ })).toBeVisible();
  await expect(page.getByTestId('app-version')).toHaveText(/^KCALA • v\d+\.\d+(\.\d+)? • DB v\d+$/);
});

test('después de abrir y cerrar una hoja el scroll con 1 dedo sigue andando', async ({ context, page }) => {
  await openApp(page, familyLink());
  await expect(page.getByText(/Plan recibido/)).toBeVisible();
  await tab(page, 'Perfil').click();
  await page.getByRole('button', { name: 'Ver / editar' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar mi plan' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => [document.documentElement.style.overflowY, document.body.style.overflow].join('|'))).toBe('|');
  await expectOneFingerScroll(context, page, 'Perfil tras cerrar la hoja');
});

test('modo Estándar: scroll con 1 dedo en todas las pestañas', async ({ context, page }) => {
  await openApp(page);
  for (const name of ['Hoy', 'Base', 'Entrenos', 'Progreso', 'Perfil']) {
    await tab(page, name).click();
    await page.waitForTimeout(300);
    const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    if (room <= MIN_SCROLL_PX) continue; // pantalla corta en un celular nuevo: no hay nada que scrollear
    await expectOneFingerScroll(context, page, `Estándar · ${name}`);
  }
});

test('celular sin API Key: "Cargar plan de tu profesional" ofrece importar el plan de un familiar y cargarlo a mano', async ({ page }) => {
  await openApp(page);
  await tab(page, 'Perfil').click();
  await page.getByRole('radio', { name: /Dieta Recetada/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Cargar plan de tu profesional' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/no hace falta ninguna clave/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Importar plan recibido de un familiar' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cargar a mano' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Subir PDF' })).toHaveCount(0);

  // Importar el archivo .json que mandó el familiar.
  const raw = decodeURIComponent(familyLink().split('=')[1]).slice(1);
  const json = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  await dialog.getByTestId('import-plan-file').setInputFiles({ name: 'plan-kcala.json', mimeType: 'application/json', buffer: json });
  await expect(page.getByText(/Plan recibido ✅/)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(tab(page, 'Recetas')).toBeVisible();
});

/** Elementos visibles que se salen del ancho del celular. */
async function overflowOffenders(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const W = window.innerWidth;
    const out: string[] = [];
    // Sólo se perdona lo que está dentro de algo con scroll horizontal a propósito o un texto cortado con "…".
    // (html, body y #root recortan con clip: eso NO cuenta, si no, un desborde quedaría escondido.)
    const clipped = (el: Element) => {
      if (getComputedStyle(el).textOverflow === 'ellipsis') return true;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll' || cs.textOverflow === 'ellipsis') return true;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if ((r.right > W + 0.5 || r.left < -0.5) && !clipped(el)) out.push(`${el.tagName}.${String((el as HTMLElement).className).slice(0, 40)} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    if (document.documentElement.scrollWidth > W) out.push(`scrollWidth ${document.documentElement.scrollWidth} > ${W}`);
    return out;
  });
}

async function expandAllGuides(page: Page) {
  const toggles = page.getByRole('button', { name: /Cómo cocinarlo paso a paso/ });
  const n = await toggles.count();
  for (let k = 0; k < n; k++) {
    const t = toggles.nth(k);
    if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
  }
  return n;
}

test('Dieta Recetada: ingredientes, aviso de restricciones y "Cómo cocinarlo paso a paso" con casillas; sin desbordes a 360 px (texto Normal y Grande)', async ({ page }) => {
  await openApp(page, familyLink());
  await expect(page.getByText(/Plan recibido/)).toBeVisible();

  // Hoy: ingredientes con gramos → aviso fijo → paso a paso desplegable con casillas.
  const first = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /Cómo cocinarlo paso a paso/ }) }).first();
  await expect(first.getByRole('list', { name: /Ingredientes de/ })).toContainText('200 ml');
  await expect(first.getByRole('note')).toHaveText(/^⚠️ Sin sal agregada • .*Solo los ingredientes de tu plan$/);
  const toggle = first.getByRole('button', { name: /Cómo cocinarlo paso a paso/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const boxes = first.getByRole('checkbox');
  expect(await boxes.count()).toBeGreaterThan(1);
  await expect(first.getByText(/^Paso 1\./)).toBeVisible();
  await boxes.first().check();
  await expect(toggle).toContainText(/1\/\d+/);

  for (const size of ['Normal', 'Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de lectura' }).getByRole('radio', { name: size, exact: true }).click();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(size === 'Grande' ? '18px' : '16px');
    for (const name of ['Hoy', 'Recetas']) {
      await tab(page, name).click();
      await page.waitForTimeout(300);
      const n = await expandAllGuides(page);
      expect(n, `${name}: tiene que haber guías de cocina`).toBeGreaterThan(0);
      await page.waitForTimeout(200);
      expect(await overflowOffenders(page), `${name} · texto ${size}`).toEqual([]);
    }
  }
});
