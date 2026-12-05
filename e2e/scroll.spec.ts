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
function familyLink(extra: Record<string, unknown> = {}, medications?: Record<string, unknown>[]): string {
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
      ...extra,
    },
    medications: medications ?? [
      { name: 'Enalapril', dose: '10 mg', times: ['08:00', '20:00'], notify: false },
      { name: 'Furosemida', dose: '40 mg', times: ['09:00'], notify: false },
    ],
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `/?importClinicalPlan=j${b64}`;
}

/** Aviso grande del plan importado por enlace: se cierra con "Ver comidas de hoy" y no deja nada trabado. */
async function acceptImport(page: Page, meds?: number) {
  const notice = page.getByRole('alertdialog');
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('heading')).toHaveText(/^✅ Plan médico (de .+|«.+») cargado correctamente$/);
  if (meds) await expect(notice).toContainText(`con ${meds} medicamentos`);
  await notice.getByRole('button', { name: 'Ver comidas de hoy' }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByTestId('imported-plan-notice')).toHaveCount(0);
  await expect(tab(page, 'Hoy')).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => page.evaluate(() => [document.documentElement.style.overflowY, document.documentElement.style.overflow, document.body.style.overflow].join('|'))).toBe('||');
}

async function openApp(page: Page, path = '/') {
  await page.goto(path);
  await expect(tab(page, 'Hoy')).toBeVisible();
}

test('modo Dieta Recetada (plan importado de un familiar): scroll con 1 dedo en Hoy, Recetas, Progreso y Perfil', async ({ context, page }) => {
  await openApp(page, familyLink());
  await acceptImport(page, 2);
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
  await expect(page.getByRole('img', { name: /Código QR del plan/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar por WhatsApp (1 toque)' })).toBeEnabled();
  await expect(page.getByTestId('plan-share-code')).toHaveValue(/^[zj][A-Za-z0-9_-]{40,}$/);
  await expect(page.getByRole('button', { name: /Descargar plan \(\.json\)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recibir plan de un familiar' })).toBeVisible();
  await expect(page.getByTestId('app-version')).toHaveText(/^KCALA • v\d+\.\d+(\.\d+)? • DB v\d+$/);
});

test('después de abrir y cerrar una hoja el scroll con 1 dedo sigue andando', async ({ context, page }) => {
  await openApp(page, familyLink());
  await acceptImport(page);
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
  await expect(dialog.getByRole('button', { name: '📷 Escanear QR de mi familiar' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '📋 Pegar código recibido' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '📂 Elegir archivo (.json)' })).toBeVisible();
  // Android nunca lo muestra grisado: acepta cualquier tipo y se valida al leerlo.
  await expect(dialog.getByTestId('import-plan-file')).toHaveAttribute('accept', '*/*');
  await expect(dialog.getByRole('button', { name: 'Cargar a mano' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Subir PDF' })).toHaveCount(0);

  // Importar el archivo .json que mandó el familiar.
  const raw = decodeURIComponent(familyLink().split('=')[1]).slice(1);
  const json = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  await dialog.getByTestId('import-plan-file').setInputFiles({ name: 'plan-kcala.json', mimeType: '', buffer: json });
  await expect(dialog).toBeHidden();
  await acceptImport(page, 2);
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
  await acceptImport(page);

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

  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(size === 'Extra Grande' ? '20px' : size === 'Grande' ? '18px' : '16px');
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

/** Plan con lista blanca y reemplazos del médico, para las herramientas de Dieta Recetada. */
const TOOLS_PLAN = {
  sodiumMg: 1500,
  allowed: ['Leche descremada', 'Pan sin sal', 'Manzana', 'Pechuga de pollo', 'Merluza', 'Arroz blanco', 'Zapallo', 'Zanahoria', 'Yogur descremado', 'Aceite de oliva'],
  authorizedSubstitutions: [{ from: 'Pechuga de pollo', fromGrams: 120, to: 'Merluza', toGrams: 120 }],
};

test('Dieta Recetada: lista de compras, reemplazo del médico, ¿Puede comer esto?, líquidos y resumen para el médico; sin desbordes a 360 px', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // Hora fija de la noche: el resumen tiene tomas ya vencidas (de madrugada no habría ninguna).
  await page.clock.setSystemTime(new Date('2026-12-05T22:00:00'));
  await openApp(page, familyLink(TOOLS_PLAN));
  await acceptImport(page);

  // Sodio fijo arriba de Hoy.
  await expect(page.getByRole('note', { name: 'Restricción de sal' })).toContainText('🧂 Sin sal agregada');

  // Semáforo offline: los 3 estados.
  const safety = page.getByRole('region', { name: '¿Puede comer esto?' });
  const box = safety.getByRole('searchbox');
  await box.fill('zapallo');
  await expect(safety.getByRole('status')).toHaveAttribute('data-status', 'permitido');
  await expect(safety.getByRole('status')).toContainText('🟢 Permitido en la receta');
  await box.fill('caldo en cubos');
  await expect(safety.getByRole('status')).toHaveAttribute('data-status', 'prohibido');
  await expect(safety.getByRole('status')).toContainText(/Alto en sodio/);
  await box.fill('palta');
  await expect(safety.getByRole('status')).toContainText('No lo agregues sin consultar al médico.');

  // Líquidos: +250 ml de mate suma al medidor; el tope avisa.
  const fluids = page.getByRole('region', { name: 'Líquidos del día' });
  await fluids.getByRole('button', { name: 'Otra bebida o cantidad' }).click();
  await fluids.getByRole('radio', { name: 'Mate' }).click();
  await fluids.getByRole('button', { name: '+250 ml' }).click();
  await expect(fluids).toContainText('250 / 1200 ml máx.');
  // Ritmo humano (v12.1: dos toques a menos de 450 ms del mismo botón cuentan como uno solo, anti doble toque).
  for (let k = 0; k < 3; k++) {
    await page.waitForTimeout(500);
    await fluids.getByRole('button', { name: '+250 ml' }).click();
  }
  await expect(fluids.getByRole('alert')).toContainText('cerca del tope');
  await fluids.getByRole('button', { name: '+200 ml' }).click();
  await expect(fluids.getByRole('alert')).toContainText('Llegaste al tope');

  // Reemplazo del médico: sólo la opción autorizada (nada de buscador de alimentos).
  const swap = page.getByRole('button', { name: 'Cambiar por equivalente del médico' }).first();
  await swap.click();
  const group = page.getByRole('group', { name: /Equivalentes de/ }).first();
  await expect(group.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('searchbox', { name: /Buscar alimento/i })).toHaveCount(0);
  await group.getByRole('button').click();
  await expect(page.getByText(/\(equivalente de /).first()).toBeVisible();

  // Tolerancia en una comida.
  await page.getByRole('button', { name: /¿No cayó bien\?/ }).first().click();
  await page.getByRole('radio', { name: 'Acidez' }).click();
  await page.getByRole('textbox', { name: 'Nota breve' }).fill('ardor leve');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('😣 Acidez — ardor leve')).toBeVisible();

  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    await tab(page, 'Hoy').click();
    await page.waitForTimeout(300);
    expect(await overflowOffenders(page), `Hoy con herramientas · ${size}`).toEqual([]);

    // Recetas → Lista de compras (7 días).
    await tab(page, 'Recetas').click();
    await page.getByRole('button', { name: /Lista de compras \(7 días\)/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Lista de compras (7 días)' });
    await expect(sheet.getByRole('region', { name: 'Carnes y proteínas' })).toBeVisible();
    await expect(sheet.getByRole('note')).toContainText('No comprar: embutidos, fiambres, banana');
    const firstItem = sheet.getByRole('checkbox').first();
    if (!(await firstItem.isChecked())) await firstItem.check();
    await expect(firstItem).toBeChecked();
    expect(await overflowOffenders(page), `Lista de compras · ${size}`).toEqual([]);
    await sheet.getByRole('button', { name: 'Copiar lista para WhatsApp 📲' }).click();
    await expect(sheet.getByRole('status')).toContainText('Lista copiada');
    await sheet.getByRole('button', { name: 'Cerrar' }).click();
    await expect(sheet).toBeHidden();
    expect(await overflowOffenders(page), `Recetas con herramientas · ${size}`).toEqual([]);

    // Progreso → Resumen para el médico (7/14/30 días).
    await tab(page, 'Progreso').click();
    await page.getByRole('button', { name: /Resumen para el médico/ }).click();
    const summary = page.getByRole('dialog', { name: 'Resumen para el médico' });
    await summary.getByRole('tab', { name: '30 días' }).click();
    await expect(summary.getByTestId('doctor-summary')).toContainText('últimos 30 días');
    await expect(summary.getByTestId('doctor-summary')).toContainText('Medicación por horario');
    await expect(summary.getByTestId('doctor-summary')).toContainText(/Acidez \(ardor leve\)/);
    await expect(summary.getByRole('link', { name: /Enviar por WhatsApp/ })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=Resumen%20KCALA/);
    expect(await overflowOffenders(page), `Resumen para el médico · ${size}`).toEqual([]);
    await summary.getByRole('button', { name: 'Cerrar' }).click();
    await expect(summary).toBeHidden();
  }

  // La marca de comprado quedó guardada en IndexedDB y el scroll con 1 dedo sigue andando tras las hojas.
  await tab(page, 'Perfil').click();
  await expect(page.getByRole('button', { name: /Resumen para el médico/ })).toBeVisible();
  await page.getByRole('button', { name: /Lista de compras \(7 días\)/ }).click();
  const again = page.getByRole('dialog', { name: 'Lista de compras (7 días)' });
  await expect(again.getByRole('checkbox').first()).toBeChecked();
  await again.getByRole('button', { name: 'Cerrar' }).click();
  await expect(again).toBeHidden();
  await expectOneFingerScroll(context, page, 'Perfil tras las herramientas');
});

test('Dieta renal: etiqueta de procesamiento especial, protocolo paso a paso, 🟠 en "¿Puede comer esto?" y editor en la revisión; sin desbordes a 360 px', async ({ context, page }) => {
  await openApp(
    page,
    familyLink({
      allowed: ['Leche descremada', 'Pan sin sal', 'Manzana', 'Pechuga de pollo', 'Merluza', 'Papa', 'Zanahoria', 'Yogur descremado', 'Aceite de oliva'],
      processingRules: [
        { foods: ['papa', 'zanahoria'], peel: true, smallCuts: true, boilDiscard: true, doubleBoil: true, avoidMethods: ['al vapor'], text: 'Papa y zanahoria: pelar, cubos chicos, hervir y descartar el agua; segundo hervor' },
      ],
    }),
  );
  await acceptImport(page);

  const safety = page.getByRole('region', { name: '¿Puede comer esto?' });
  await safety.getByRole('searchbox').fill('papa');
  await expect(safety.getByRole('status')).toHaveAttribute('data-status', 'procesamiento');
  await expect(safety.getByRole('status')).toContainText('🟠 Permitido SOLO con procesamiento especial');
  await expect(safety.getByRole('status')).toContainText('Permitido únicamente pelado, cortado chico, hervido en abundante agua y descartando el agua de cocción');

  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    for (const name of ['Hoy', 'Recetas']) {
      await tab(page, name).click();
      await page.waitForTimeout(300);
      const alerts = page.getByTestId('processing-alert');
      expect(await alerts.count(), `${name}: tiene que haber comidas con procesamiento especial`).toBeGreaterThan(0);
      await expect(alerts.first()).toContainText('⚠️ Requiere procesamiento especial (descartar agua de cocción / doble hervor / pelar / cortar chico)');
      await expandAllGuides(page);
      await expect(page.getByText('Tirá TODA el agua de cocción: no la reutilices (no sirve para sopas, salsas, purés ni caldos).').first()).toBeVisible();
      expect(await overflowOffenders(page), `${name} con procesamiento · ${size}`).toEqual([]);
    }
    await tab(page, 'Perfil').click();
    await page.getByRole('button', { name: 'Ver / editar' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Editar mi plan' });
    const editor = dialog.getByRole('group', { name: /Procesamiento especial \(1\)/ });
    await expect(editor.getByRole('textbox', { name: 'Alimentos a los que se aplica' })).toHaveValue('papa, zanahoria');
    await expect(editor.getByRole('button', { name: 'Hervir y tirar el agua' })).toHaveAttribute('aria-pressed', 'true');
    await expect(editor.getByRole('button', { name: 'Vapor' })).toHaveAttribute('aria-pressed', 'true');
    await editor.scrollIntoViewIfNeeded();
    expect(await overflowOffenders(page), `Editor de procesamiento · ${size}`).toEqual([]);
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(dialog).toBeHidden();
  }
  await expectOneFingerScroll(context, page, 'Perfil tras el editor de procesamiento');
});

test('Guía renal por grupos: líquidos como meta MÍNIMA, semáforo de 4 niveles, tarjeta de la guía y revisión; sin desbordes a 360 px', async ({ context, page }) => {
  await openApp(
    page,
    familyLink({
      maxLiquidsMl: undefined,
      minLiquidsMl: 2000,
      fluidTargetType: 'min',
      allowed: ['Pollo sin piel', 'Pescado', 'Arroz blanco', 'Fideos', 'Zapallito', 'Zanahoria', 'Manzana', 'Pera', 'Aceite de oliva'],
      allowedSeasonings: ['limón', 'ajo', 'perejil', 'orégano'],
      proteinPortion: 'porción chica, tamaño de la palma de la mano',
      generalRules: ['Cociná sin sal.', 'Porción chica de carne: del tamaño de la palma de la mano.'],
      personal: { liquidsText: 'Líquidos por día: 2 LITROS MINIMO', potassium: 'sin-restriccion', phosphorus: 'sin-restriccion', nextControl: 'en 3 meses' },
      foodGuide: [
        { group: 'Carnes, pescados y huevos', allowed: ['pollo sin piel', 'pescado'], conditionalOrModeration: [], avoid: [{ food: 'fiambres', reason: 'tienen sodio y fósforo' }] },
        { group: 'Lácteos', allowed: [], conditionalOrModeration: [{ food: 'Lácteos', condition: 'hasta 1 porción por día' }], avoid: [] },
        { group: 'Legumbres, frutos secos y semillas', allowed: [], conditionalOrModeration: [{ food: 'Legumbres', condition: 'remojalas y descartá el agua de cocción, cuentan como proteína del día' }], avoid: [] },
        { group: 'Sal, condimentos y envasados', allowed: ['limón', 'ajo', 'perejil', 'orégano'], conditionalOrModeration: [], avoid: [{ food: 'sal light', reason: 'tiene potasio' }] },
      ],
    }),
  );
  await acceptImport(page);

  const fluids = page.getByRole('region', { name: 'Líquidos del día' });
  await expect(fluids).toHaveAttribute('data-fluid-type', 'min');
  await expect(fluids).toContainText('0 / 2000 ml mínimo');
  await expect(fluids).toContainText('Meta mínima: 2000 ml.');
  await expect(fluids.getByRole('alert')).toHaveCount(0);

  const safety = page.getByRole('region', { name: '¿Puede comer esto?' });
  const box = safety.getByRole('searchbox');
  const status = safety.getByRole('status');
  await box.fill('pollo sin piel');
  await expect(status).toContainText('🟢 Mejor elección (permitido)');
  await expect(status).toContainText('Grupo: Carnes, pescados y huevos.');
  await box.fill('yogur');
  await expect(status).toHaveAttribute('data-status', 'moderacion');
  await expect(status).toContainText('🟠 Con moderación / Con cuidado');
  await expect(status).toContainText('Hasta 1 porción por día.');
  await box.fill('sal light');
  await expect(status).toContainText('🔴 Limitar o evitar');
  await expect(status).toContainText('Evitar: tiene potasio.');
  await box.fill('palta');
  await expect(status).toContainText('🟡 No figura en la guía');

  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    await tab(page, 'Hoy').click();
    expect(await overflowOffenders(page), `Hoy con guía · ${size}`).toEqual([]);
    await tab(page, 'Recetas').click();
    const guide = page.getByRole('region', { name: 'Tu guía médica' });
    await expect(guide).toContainText('Líquidos: 2000 ml por día como MÍNIMO (meta a alcanzar)');
    await expect(guide).toContainText('Potasio: sin restricción');
    const toggle = guide.getByRole('button', { name: /Ver tabla por grupos/ });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await expect(guide).toContainText('🟠 Legumbres: remojalas y descartá el agua de cocción');
    await expandAllGuides(page);
    // Cada receta del recetario usa 2–3 condimentos de la guía (y sólo esos).
    await expect(page.getByText(/Condimentá solo con (limón|ajo|perejil|orégano)((, | y )(limón|ajo|perejil|orégano)){1,2} \(de tu guía\), sin sal\.$/).first()).toBeVisible();
    expect(await overflowOffenders(page), `Recetas con guía · ${size}`).toEqual([]);
    await tab(page, 'Perfil').click();
    await page.getByRole('button', { name: 'Ver / editar' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Editar mi plan' });
    await expect(dialog.getByRole('radiogroup', { name: 'La cifra de líquidos es' }).getByRole('radio', { name: 'Mínimo (meta)' })).toHaveAttribute('aria-checked', 'true');
    const review = dialog.getByRole('group', { name: /Guía por grupos \(4\)/ });
    await review.scrollIntoViewIfNeeded();
    await expect(review).toContainText('🔴 sal light (tiene potasio)');
    expect(await overflowOffenders(page), `Revisión de la guía · ${size}`).toEqual([]);
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(dialog).toBeHidden();
  }
  await expectOneFingerScroll(context, page, 'Perfil tras la guía');
});

test('enlace del plan a prueba de recargas: el script de index.html lo guarda antes que React y se importa tras recargar sin el parámetro', async ({ context, page }) => {
  // 1) Abre el enlace pero la app no llega a arrancar (como un service worker viejo que recarga enseguida).
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) => route.abort());
  const link = familyLink();
  await page.goto(link);
  const code = link.split('=')[1];
  expect(await page.evaluate(() => sessionStorage.getItem('kcal_pending_clinical_import'))).toBe(code);
  await page.unroute(/\/assets\/index-[^/]+\.js$/);

  // 2) La recarga vuelve sin ?importClinicalPlan (el peor caso): el plan se importa igual desde sessionStorage.
  await openApp(page, '/');
  await acceptImport(page, 2);
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(() => sessionStorage.getItem('kcal_pending_clinical_import'))).toBeNull();
  await expect(tab(page, 'Recetas')).toBeVisible();

  // 3) Recargar otra vez no lo vuelve a importar ni a mostrar el aviso.
  await page.reload();
  await expect(tab(page, 'Hoy')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  // 4) Android: pan-y explícito en el contenido y en las tarjetas; sin backdrops ni contenedores de alto fijo que corten.
  const audit = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const fixedFullScreen = [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.position === 'fixed' && r.height >= window.innerHeight * 0.9 && cs.pointerEvents !== 'none' && cs.display !== 'none';
    }).length;
    let tall = 0;
    for (let el: HTMLElement | null = main; el; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (el !== document.documentElement && /hidden/.test(cs.overflowY) && Math.abs(el.clientHeight - window.innerHeight) < 2) tall++;
    }
    return {
      main: getComputedStyle(main).touchAction,
      cards: [...document.querySelectorAll('main .card')].map((c) => getComputedStyle(c).touchAction),
      fixedFullScreen,
      tall,
      overflow: [getComputedStyle(document.documentElement).overflowY, getComputedStyle(document.body).overflowY],
    };
  });
  expect(audit.main).toBe('pan-y');
  expect(audit.cards.length).toBeGreaterThan(0);
  expect(new Set(audit.cards)).toEqual(new Set(['pan-y']));
  expect(audit.fixedFullScreen).toBe(0);
  expect(audit.tall).toBe(0);
  expect(audit.overflow).toEqual(['auto', 'visible']);
  for (const name of ['Hoy', 'Recetas', 'Progreso', 'Perfil']) {
    await tab(page, name).click();
    await page.waitForTimeout(300);
    await expectOneFingerScroll(context, page, `Tras recarga · ${name}`);
  }
});

test('plan en 1 toque: QR + código en el celular que comparte; "Pegar código recibido" en otro celular (Hoy) lo carga; sin portapapeles, se pega a mano', async ({ browser, context, page }) => {
  await openApp(page, familyLink({ prohibited: ['fiambres', 'embutidos', 'caldos en cubo', 'sal light', 'enlatados', 'quesos duros', 'snacks', 'aceitunas', 'salchichas', 'banana'] }));
  await acceptImport(page, 2);
  await tab(page, 'Perfil').click();
  await expect(page.getByTestId('plan-share-code')).toHaveValue(/^[zj][A-Za-z0-9_-]{40,}$/);
  const code = await page.getByTestId('plan-share-code').inputValue();
  const qr = page.getByTestId('plan-qr');
  await expect(qr).toBeVisible();
  // QR grande: ocupa casi todo el ancho del celular.
  expect((await qr.boundingBox())!.width).toBeGreaterThan(280);
  await page.getByRole('button', { name: 'Ver el QR más grande' }).click();
  await expect(page.getByRole('dialog', { name: 'QR del plan en grande' })).toBeVisible();
  await page.getByRole('dialog', { name: 'QR del plan en grande' }).getByRole('button', { name: 'Cerrar' }).click();
  expect(await overflowOffenders(page)).toEqual([]);

  // Otro celular (el del familiar), con el plan viejo: "Recibir plan nuevo" desde Hoy y "Pegar código recibido".
  const other = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  await other.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:4173' });
  const phone = await other.newPage();
  await openApp(phone, familyLink());
  await acceptImport(phone, 2);
  await phone.evaluate((c) => navigator.clipboard.writeText(c), code);
  await phone.getByRole('button', { name: /Recibir plan nuevo/ }).click();
  const sheet = phone.getByRole('dialog', { name: 'Recibir plan de un familiar' });
  await sheet.getByRole('button', { name: '📋 Pegar código recibido' }).click();
  await expect(sheet).toBeHidden();
  await acceptImport(phone, 2);
  // El plan nuevo trae la lista larga: el cartel de Hoy arranca colapsado.
  await expect(phone.getByRole('button', { name: /Ver todas las reglas del médico \(\d+\)/ })).toBeVisible();
  await other.close();

  // Sin permiso de portapapeles: aparece el cuadro para pegar a mano.
  const third = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const p3 = await third.newPage();
  await p3.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { readText: () => Promise.reject(new Error('denied')) } }));
  await openApp(p3);
  await tab(p3, 'Perfil').click();
  await p3.getByRole('radio', { name: /Dieta Recetada/ }).click();
  const wizard = p3.getByRole('dialog', { name: 'Cargar plan de tu profesional' });
  await wizard.getByRole('button', { name: '📋 Pegar código recibido' }).click();
  await wizard.getByLabel(/Pegá acá el código/).fill(`Te mando el plan:\n${code}`);
  await wizard.getByRole('button', { name: 'Cargar plan' }).click();
  await expect(wizard).toBeHidden();
  await acceptImport(p3, 2);
  await third.close();
  void context;
});

test('Hoy: cartel de restricciones colapsado a 2 líneas, se despliega y se vuelve a colapsar', async ({ page }) => {
  await openApp(
    page,
    familyLink({ prohibited: ['fiambres', 'embutidos', 'caldos en cubo', 'sal light', 'enlatados', 'quesos duros', 'snacks', 'aceitunas', 'salchichas', 'banana'] }),
  );
  await acceptImport(page, 2);
  const banner = page.getByRole('note', { name: 'Restricción de sal' });
  const toggle = banner.getByRole('button', { name: 'Ver todas las reglas del médico (10)' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const text = banner.locator('p');
  const lineHeight = await text.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect((await text.boundingBox())!.height).toBeLessThanOrEqual(lineHeight * 2 + 1);
  const collapsedHeight = (await banner.boundingBox())!.height;
  // Colapsado: 2 renglones + el botón, nada más (antes, con 10 alimentos, ocupaba 5 renglones). Desde v11.6 Hoy usa
  // letra de 18 px: 2 renglones de 27 px + el botón.
  expect(collapsedHeight).toBeLessThan(140);

  await toggle.click();
  await expect(banner.getByRole('button', { name: 'Ver menos' })).toHaveAttribute('aria-expanded', 'true');
  await expect(banner.getByRole('listitem')).toHaveCount(10);
  await expect(banner.getByRole('listitem').last()).toHaveText('• Evitar salchichas');
  expect((await banner.boundingBox())!.height).toBeGreaterThan(collapsedHeight);
  expect(await overflowOffenders(page)).toEqual([]);
  await banner.getByRole('button', { name: 'Ver menos' }).click();
  await expect(banner.getByRole('button', { name: 'Ver todas las reglas del médico (10)' })).toBeVisible();
});

test('escanear receta o cajas de medicamentos: Gemini copia, revisión editable y "Guardar medicamentos"', async ({ page }) => {
  // Respuesta de Gemini simulada (sin red ni clave real).
  let sentTemperature: unknown;
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    sentTemperature = JSON.parse(route.request().postData() ?? '{}').generationConfig?.temperature;
    const meds = {
      medicamentos: [
        { nombre: 'Losartán 50 mg', dosis: '1 comprimido', horarios: ['08:00', '20:00'], frecuencia: '', indicaciones: '' },
        { nombre: 'Omeprazol 20 mg', dosis: '1 cápsula', horarios: [], frecuencia: 'en ayunas', indicaciones: 'En ayunas' },
        { nombre: 'Ibuprofeno 400 mg', dosis: '', horarios: [], frecuencia: 'según dolor', indicaciones: '' },
      ],
    };
    await route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(meds) }] } }] } });
  });
  await openApp(page, familyLink());
  await acceptImport(page, 2);
  await tab(page, 'Perfil').click();
  // Sin API Key no aparece el escáner.
  await expect(page.getByRole('button', { name: /Escanear receta o cajas/ })).toHaveCount(0);
  await page.getByLabel('API Key de Gemini').fill('clave-de-prueba-e2e');
  await page.getByRole('button', { name: 'Guardar perfil' }).click();
  await page.getByRole('button', { name: 'Agregar medicamento' }).click();
  const editor = page.getByRole('dialog', { name: 'Nuevo medicamento' });
  await editor.getByRole('button', { name: /Escanear receta o cajas de medicamentos/ }).click();
  const scan = page.getByRole('dialog', { name: 'Escanear receta o cajas' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await scan.getByTestId('med-scan-photos').setInputFiles([{ name: 'receta.png', mimeType: 'image/png', buffer: png }]);
  const items = scan.getByRole('listitem');
  await expect(items).toHaveCount(3);
  expect(sentTemperature).toBe(0);
  await expect(items.nth(1).getByRole('note')).toContainText('La receta dice: "en ayunas"');
  await expect(items.nth(1).getByLabel(/Horario 1 de Omeprazol/)).toHaveValue('07:00');
  await expect(items.nth(2).getByRole('note')).toContainText('La receta no dice horarios');
  // Se corrige un nombre y se deja afuera el ibuprofeno.
  await items.nth(0).getByLabel('Nombre').fill('Losartán potásico 50 mg');
  await items.nth(2).getByRole('checkbox').uncheck();
  expect(await overflowOffenders(page)).toEqual([]);
  await scan.getByRole('button', { name: 'Guardar medicamentos' }).click();
  await expect(scan).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: '✅ 2 medicamentos guardados' })).toBeVisible();
  const list = page.getByRole('region', { name: 'Mi medicación' });
  await expect(list.getByRole('button', { name: 'Editar Losartán potásico 50 mg' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Editar Omeprazol 20 mg' })).toBeVisible();
  await expect(list.getByRole('button', { name: /Ibuprofeno/ })).toHaveCount(0);
});

/** Guía con varias proteínas y cereales, sin colación indicada por el médico (KCALA suma la de media mañana). */
const CATALOG_PLAN = {
  allowed: ['Pollo sin piel', 'Pescado', 'Carne vacuna magra', 'Huevo', 'Arroz blanco', 'Fideos', 'Polenta', 'Zapallito', 'Zanahoria', 'Manzana', 'Pera', 'Aceite de oliva'],
  allowedSeasonings: ['limón', 'ajo', 'perejil', 'orégano'],
  proteinPortion: 'porción chica, tamaño de la palma de la mano',
  meals: [
    { id: 'm1', label: 'Desayuno', time: '08:00', components: [{ group: 'huevo', label: 'Huevo' }, { group: 'fruta', label: 'Fruta', options: ['Manzana', 'Pera'] }] },
    { id: 'm2', label: 'Almuerzo', time: '13:00', components: [{ group: 'proteina', label: 'Proteína', options: ['Pollo sin piel', 'Pescado', 'Carne vacuna magra'] }, { group: 'cereal', label: 'Guarnición', options: ['Arroz blanco', 'Fideos', 'Polenta'] }, { group: 'verdura', label: 'Verdura', options: ['Zapallito', 'Zanahoria'] }, { group: 'aceite', label: 'Aceite', options: ['Aceite de oliva'] }] },
    { id: 'm3', label: 'Cena', time: '21:00', components: [{ group: 'proteina', label: 'Proteína', options: ['Pollo sin piel', 'Pescado', 'Carne vacuna magra'] }, { group: 'cereal', label: 'Guarnición', options: ['Arroz blanco', 'Fideos', 'Polenta'] }, { group: 'verdura', label: 'Verdura', options: ['Zapallito', 'Zanahoria'] }, { group: 'aceite', label: 'Aceite', options: ['Aceite de oliva'] }] },
  ],
  foodGuide: [
    { group: 'Verduras y hortalizas', allowed: ['zapallito', 'zanahoria'], conditionalOrModeration: [{ food: 'tomate', condition: 'pelado y sin semillas; moderar cantidad si el potasio está alto' }], avoid: [] },
    { group: 'Frutas', allowed: ['manzana', 'pera'], conditionalOrModeration: [], avoid: [] },
    { group: 'Carnes, pescados y huevos', allowed: ['pollo sin piel', 'pescado', 'carne vacuna magra', 'huevo'], conditionalOrModeration: [], avoid: [{ food: 'milanesas industriales o fritas' }, { food: 'fiambres', reason: 'tienen sodio y fósforo' }] },
    { group: 'Cereales, pan y pastas', allowed: ['arroz blanco', 'fideos', 'polenta'], conditionalOrModeration: [], avoid: [] },
    { group: 'Grasas y aceites', allowed: ['aceite de oliva'], conditionalOrModeration: [], avoid: [] },
    { group: 'Sal, condimentos y envasados', allowed: ['limón', 'ajo', 'perejil', 'orégano'], conditionalOrModeration: [], avoid: [{ food: 'caldos en cubo' }] },
  ],
};

test('Hoy: colación opcional, "Cambiar plato 🔄" con filtros, armador sólo con lo autorizado + favorito, y semáforo con frases; sin desbordes a 360 px', async ({ page }) => {
  await openApp(page, familyLink(CATALOG_PLAN));
  await acceptImport(page, 2);
  const planCard = page.getByRole('region', { name: 'Plan del día' });

  // Colación (media mañana) entre Desayuno y Almuerzo; "Hoy no hice colación" no cambia el contador.
  const meals = planCard.locator('li[data-meal]');
  await expect(meals).toHaveCount(4);
  await expect(meals.nth(1)).toHaveAttribute('data-meal', 'colacion');
  await expect(meals.nth(1)).toContainText('Colación (media mañana)');
  await expect(planCard).toContainText('0/3 comidas');
  await meals.nth(1).getByRole('button', { name: 'Hoy no hice colación' }).click();
  await expect(meals.nth(1)).toContainText('Hoy no hiciste colación');
  await expect(planCard).toContainText('0/3 comidas');
  await meals.nth(1).getByRole('button', { name: /deshacer/ }).click();
  await expect(meals.nth(1).getByRole('button', { name: 'Hoy no hice colación' })).toBeVisible();

  // "Cambiar plato 🔄" en Almuerzo: catálogo con filtros; elegir uno de pescado actualiza ingredientes y pasos.
  const lunch = planCard.locator('li[data-meal="m2"]');
  await lunch.getByRole('button', { name: 'Cambiar plato de Almuerzo' }).click();
  const chooser = page.getByRole('dialog', { name: 'Cambiar plato · Almuerzo' });
  await expect(chooser.getByRole('list', { name: 'Opciones de plato' }).getByRole('button')).toHaveCount(12);
  for (const f of ['Pollo', 'Carne', 'Pescado', 'Pastas/Arroz', 'Sin carne']) await expect(chooser.getByRole('button', { name: f, exact: true })).toBeVisible();
  expect(await overflowOffenders(page), 'Cambiar plato').toEqual([]);
  await chooser.getByRole('button', { name: 'Pescado', exact: true }).click();
  const fish = chooser.getByRole('list', { name: 'Opciones de plato' }).getByRole('button').first();
  const fishName = ((await fish.locator('span').first().textContent()) ?? '').trim();
  expect(fishName).toMatch(/^Pescado /);
  await fish.click();
  await expect(chooser).toBeHidden();
  await expect(lunch).toContainText(fishName);
  await expect(lunch.getByRole('list', { name: /Ingredientes de/ })).toContainText('Pescado');

  // Armador: sólo lo de la guía (🔴 visibles pero no elegibles), pasos al instante, favorito y guardar como Cena.
  await planCard.getByRole('button', { name: 'Armar comida / Elegir alimentos' }).click();
  const builder = page.getByRole('dialog', { name: 'Armar comida' });
  await builder.getByRole('group', { name: 'Comida' }).getByRole('button', { name: 'Cena', exact: true }).click();
  await expect(builder.getByRole('button', { name: /Fiambres/i })).toHaveCount(0);
  await expect(builder).toContainText('🔴 No se pueden elegir: milanesas industriales o fritas, fiambres.');
  await expect(builder.getByRole('button', { name: /Tomate/ })).toHaveCount(0);
  await builder.getByRole('button', { name: '🟢 Carne vacuna magra' }).click();
  await builder.getByRole('button', { name: '🟢 Polenta' }).click();
  await builder.getByRole('button', { name: '🟢 Orégano' }).click();
  await builder.getByRole('spinbutton', { name: 'Gramos de Polenta' }).fill('150');
  const steps = builder.getByRole('region', { name: 'Cómo cocinarlo paso a paso' });
  await expect(steps).toContainText('Carne vacuna magra a la plancha con orégano + polenta');
  await expect(steps).toContainText('Separá una porción de carne vacuna magra: porción chica, tamaño de la palma de la mano.');
  await expect(steps).toContainText('Condimentá solo con orégano (de tu guía), sin sal.');
  await expect(steps).not.toContainText('limón');
  expect(await overflowOffenders(page), 'Armador').toEqual([]);
  await builder.getByRole('button', { name: /Favorito/ }).click();
  await expect(builder.getByRole('status')).toContainText('Guardada en tus favoritas');
  await expect(builder.getByRole('region', { name: 'Mis combinaciones favoritas del plan' })).toContainText('Carne vacuna magra a la plancha con orégano + polenta');
  await builder.getByRole('button', { name: 'Guardar como Cena de hoy' }).click();
  await expect(builder).toBeHidden();
  const dinner = planCard.locator('li[data-meal="m3"]');
  await expect(dinner).toContainText('Carne vacuna magra a la plancha con orégano + polenta');
  await expect(dinner).toContainText('armada por vos');
  await expect(dinner.getByRole('list', { name: /Ingredientes de/ })).toContainText('150 g');
  // El favorito queda para otro día: 1 toque lo vuelve a cargar.
  await lunch.getByRole('button', { name: 'Armar comida de Almuerzo' }).click();
  await builder.getByRole('region', { name: 'Mis combinaciones favoritas del plan' }).getByRole('button', { name: /^Carne vacuna magra/ }).click();
  await expect(builder.getByRole('region', { name: 'Cómo cocinarlo paso a paso' })).toContainText('Carne vacuna magra a la plancha con orégano + polenta');
  await builder.getByRole('button', { name: 'Cerrar' }).click();
  await expect(builder).toBeHidden();

  // Semáforo con frases completas: ejemplos tocables y desglose por ingrediente.
  const safety = page.getByRole('region', { name: '¿Puede comer esto?' });
  await expect(safety.getByRole('searchbox')).toHaveAttribute('placeholder', 'Ej: "dos tomates a la mañana" o "arroz con pollo"');
  await safety.getByRole('button', { name: 'dos tomates a la mañana' }).click();
  await expect(safety.getByRole('status')).toHaveAttribute('data-status', 'moderacion');
  await expect(safety.getByRole('status')).toContainText('Tomate (dos)');
  await safety.getByRole('searchbox').fill('una porción de arroz y una milanesa');
  const verdict = safety.getByRole('status');
  await expect(verdict).toHaveAttribute('data-status', 'prohibido');
  await expect(verdict).toContainText('🔴 NO recomendado así como está (tiene un alimento a evitar)');
  await expect(verdict).toContainText('🟢 Arroz blanco (una porción) → Mejor elección (permitido).');
  await expect(verdict).toContainText('🔴 Milanesa → Evitar milanesas industriales o fritas.');
  await expect(verdict).toContainText('Si es casera de pollo sin piel o carne vacuna magra (porción chica, tamaño de la palma de la mano)');
  await safety.getByRole('searchbox').fill('pollo sin piel con zapallito y oregano');
  await expect(safety.getByRole('status')).toHaveAttribute('data-status', 'permitido');
  await expect(safety.locator('[data-part-status="permitido"]')).toHaveCount(3);

  // Recetas: colación incluida y "Ver las 12 ideas" con filtros.
  await tab(page, 'Recetas').click();
  await expect(page.getByRole('region', { name: 'Ideas para Colación (media mañana)' })).toBeVisible();
  const lunchIdeas = page.getByRole('region', { name: 'Ideas para Almuerzo' });
  await lunchIdeas.getByRole('button', { name: 'Ver las 12 ideas' }).click();
  await lunchIdeas.getByRole('group', { name: /Filtrar ideas/ }).getByRole('button', { name: 'Pescado' }).click();
  await expect(lunchIdeas.locator('li').filter({ hasText: /^Pescado|Pescado / }).first()).toBeVisible();

  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    for (const name of ['Hoy', 'Recetas']) {
      await tab(page, name).click();
      await page.waitForTimeout(300);
      expect(await overflowOffenders(page), `${name} · texto ${size}`).toEqual([]);
    }
  }
});

/** La barra fija de Hoy nunca tapa el final del contenido (con la página bajada hasta el fondo). */
async function barCoversNothing(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(200);
  return page.evaluate(() => {
    const bar = document.querySelector('.voice-bar')!.getBoundingClientRect();
    const kids = [...document.querySelector('.clinical-today')!.children].filter((e) => !e.classList.contains('voice-bar') && !e.classList.contains('voice-bar-spacer'));
    const last = kids[kids.length - 1].getBoundingClientRect();
    return { lastBottom: Math.round(last.bottom), barTop: Math.round(bar.top) };
  });
}

test('Hoy accesible: lo que toca ahora, medicación compacta, líquidos en 1 toque, carga libre, balance, escribir/preguntar y "Me equivoqué, deshacer"; 3 tamaños de letra a 360 px', async ({ context, page }) => {
  await page.clock.setSystemTime(new Date('2026-12-05T18:00:00'));
  await openApp(
    page,
    familyLink({}, [
      { name: 'Enalapril', dose: '10 mg', times: ['08:00'], notify: false },
      { name: 'Furosemida', dose: '40 mg', times: ['09:00'], notify: false },
    ]),
  );
  await acceptImport(page, 2);
  const undo = page.getByTestId('undo-banner');
  const undoBtn = undo.getByRole('button', { name: '↩️ Me equivoqué, deshacer' });

  // Orden de Hoy: líquidos (héroe) → lo que toca ahora → semáforo → reglas → medicación → plan → balance.
  await expect
    .poll(() =>
      page.evaluate(() => [...document.querySelectorAll('.clinical-today > section, .clinical-today > [role="note"]')].map((e) => e.getAttribute('aria-label')).slice(0, 7)),
    )
    .toEqual(['Líquidos del día', 'Lo que toca ahora', '¿Puede comer esto?', 'Restricción de sal', 'Medicación de Hoy', 'Plan del día', 'Balance clínico del día']);

  // 1) Lo que toca ahora: el remedio atrasado; "Ya lo tomé" y deshacer.
  const now = page.getByRole('region', { name: 'Lo que toca ahora' });
  await expect(now).toContainText('Enalapril · 08:00');
  await now.getByRole('button', { name: '✅ Ya lo tomé' }).click();
  await expect(undo).toContainText('Enalapril (08:00): marcado como tomado');
  await expect(now).toContainText('Furosemida · 09:00');
  await undoBtn.click();
  await expect(undo).toBeHidden();
  await expect(now).toContainText('Enalapril · 08:00');

  // 2) Medicación compacta: pendientes grandes; con todo marcado queda una línea.
  const meds = page.getByRole('region', { name: 'Medicación de Hoy' });
  await expect(meds.locator('li[data-med-pending]')).toHaveCount(2);
  await meds.locator('li[data-med-pending]').filter({ hasText: 'Enalapril' }).getByRole('button', { name: '✅ Ya lo tomé' }).click();
  await meds.locator('li[data-med-pending]').filter({ hasText: 'Furosemida' }).getByRole('button', { name: '✅ Ya lo tomé' }).click();
  await expect(meds).toHaveAttribute('data-med-collapsed', 'true');
  await expect(meds).toContainText('💊 Medicación de hoy: 2/2 tomadas');
  await meds.getByRole('button', { name: /Medicación de hoy: 2\/2 tomadas/ }).click();
  await expect(meds.getByRole('button', { name: /Deshacer/ })).toHaveCount(2);
  // Deshacer el último remedio con el cartel.
  await undoBtn.click();
  await expect(meds).toHaveAttribute('data-med-collapsed', 'false');
  await meds.locator('li[data-med-pending]').getByRole('button', { name: '✅ Ya lo tomé' }).click();
  await expect(meds).toHaveAttribute('data-med-collapsed', 'true');

  // 3) Líquidos en un toque y deshacer.
  const fluids = page.getByRole('region', { name: 'Líquidos del día' });
  await fluids.getByRole('button', { name: '💧 +1 Vaso' }).click();
  await expect(fluids).toContainText('200 / 1200 ml máx.');
  await undoBtn.click();
  await expect(fluids).toContainText('0 / 1200 ml máx.');
  await fluids.getByRole('button', { name: '🧉 +1 Mate' }).click();
  await fluids.getByRole('button', { name: '🫗 +½ Litro' }).click();
  await expect(fluids).toContainText('600 / 1200 ml máx.');
  await fluids.getByRole('button', { name: /Deshacer último \(500 ml\)/ }).click();
  await expect(fluids).toContainText('100 / 1200 ml máx.');

  // 4) La comida que toca ahora: comido y deshacer.
  const planCard = page.getByRole('region', { name: 'Plan del día' });
  await expect(now).toContainText('Merienda · 17:00');
  await now.getByRole('button', { name: 'Marcar como comido ✅' }).click();
  await expect(planCard).toContainText('1/5 comidas');
  await undoBtn.click();
  await expect(planCard).toContainText('0/5 comidas');
  await now.getByRole('button', { name: 'Marcar como comido ✅' }).click();
  await expect(planCard).toContainText('1/5 comidas');

  // 5) Carga libre: "Tutucas" 🟡 (no figura) en Merienda; "vanana" se entiende como banana 🔴 y pide confirmación.
  await planCard.getByRole('button', { name: 'Agregar alimento / comida libre' }).click();
  let sheet = page.getByRole('dialog', { name: 'Agregar alimento o comida libre' });
  await sheet.getByRole('searchbox').fill('Tutucas');
  await expect(sheet).toContainText('🟡 No figura en la hoja del médico. Se registrará en tu historial del día.');
  await sheet.getByRole('radiogroup', { name: 'Comida' }).getByRole('radio', { name: 'Merienda' }).click();
  expect(await overflowOffenders(page), 'Agregar comida libre').toEqual([]);
  await sheet.getByRole('button', { name: 'Agregar igual' }).click();
  await expect(sheet).toBeHidden();
  await expect(planCard.locator('li[data-meal="m4"]')).toContainText('Tutucas');
  await planCard.locator('li[data-meal="m3"]').getByRole('button', { name: 'Agregar comida libre en Almuerzo' }).click();
  sheet = page.getByRole('dialog', { name: 'Agregar alimento o comida libre' });
  await sheet.getByRole('searchbox').fill('vanana');
  await expect(sheet).toContainText("Entendí: Banana (escribiste 'vanana')");
  await expect(sheet.locator('[data-status="prohibido"]')).toBeVisible();
  await sheet.getByRole('button', { name: 'Sí, registrar igual' }).click();
  await expect(planCard.locator('li[data-meal="m3"]').locator('[data-extra-status="prohibido"]')).toContainText('vanana');

  // 6) Balance del día: con la banana, 🔴 y el aviso exacto.
  const balance = page.getByRole('region', { name: 'Balance clínico del día' });
  await expect(balance).toHaveAttribute('data-balance', 'exceso');
  await expect(balance).toContainText('⚠️ Atención: la suma de las comidas de hoy supera el límite diario de');
  await balance.getByRole('radio', { name: 'Lo que ya comí' }).click();
  await expect(balance.getByRole('radio', { name: 'Lo que ya comí' })).toHaveAttribute('aria-checked', 'true');

  // 7) Escribir: una pregunta responde cantidad + cupo de hoy y NO guarda nada.
  const bar = page.getByRole('region', { name: 'Contar lo que comió o preguntar' });
  await bar.getByRole('button', { name: /Escribir/ }).click();
  let voice = page.getByRole('dialog', { name: 'Escribí qué comiste o preguntá' });
  await voice.getByRole('textbox').fill('¿Cuánto pollo puede comer?');
  const answer = voice.getByTestId('voice-answer');
  await expect(answer).toContainText('Cantidad que indica el médico');
  await expect(answer).toContainText('no se guardó nada');
  expect(await overflowOffenders(page), 'Respuesta a la pregunta').toEqual([]);
  await voice.getByRole('button', { name: 'Cerrar' }).click();
  await expect(voice).toBeHidden();
  await expect(fluids).toContainText('100 / 1200 ml máx.');

  // 8) Escribir el día en 3ra persona: comidas a su comida, 800 ml y el remedio; guardar y deshacer todo junto.
  await bar.getByRole('button', { name: /Escribir/ }).click();
  voice = page.getByRole('dialog', { name: 'Escribí qué comiste o preguntá' });
  await voice.getByRole('textbox').fill('Hoy desayunó té con galletitas sin sal, merendó una manzana, tomó medio litro de agua y tres mates');
  await voice.getByRole('button', { name: 'Entender lo que dije' }).click();
  const cards = voice.getByTestId('voice-cards');
  await expect(cards.getByRole('region', { name: 'Comidas' }).locator('select')).toHaveCount(2);
  await expect(cards.getByRole('region', { name: 'Comidas' }).locator('select').nth(0)).toHaveValue('m1');
  await expect(cards.getByRole('region', { name: 'Comidas' }).locator('select').nth(1)).toHaveValue('m4');
  await expect(cards.getByRole('region', { name: 'Líquidos' })).toContainText('500 ml');
  await expect(cards.getByRole('region', { name: 'Líquidos' })).toContainText('300 ml');
  expect(await overflowOffenders(page), 'Tarjetas de confirmación').toEqual([]);
  // v12.1: el té del desayuno también es líquido (1 taza estimada, 200 ml, se puede quitar en la tarjeta).
  await expect(cards.getByRole('region', { name: 'Líquidos' })).toContainText('Té (1 taza estimada)');
  await cards.getByRole('button', { name: '✅ Guardar todo en mi día' }).click();
  await expect(voice).toBeHidden();
  await expect(fluids).toContainText('1100 / 1200 ml máx.');
  await expect(planCard.locator('li[data-meal="m4"]')).toContainText('una manzana');
  await expect(undo).toContainText('Guardaste 5 cosas en tu día.');
  await undoBtn.click();
  await expect(fluids).toContainText('100 / 1200 ml máx.');
  await expect(planCard.locator('li[data-meal="m4"]')).not.toContainText('una manzana');

  // 9) Tres tamaños de letra: sin desbordes, scroll con 1 dedo y la barra fija sin tapar nada.
  for (const size of ['Normal', 'Grande', 'Extra Grande']) {
    await tab(page, 'Perfil').click();
    await page.getByRole('radiogroup', { name: 'Tamaño de letra' }).getByRole('radio', { name: size, exact: true }).click();
    await tab(page, 'Hoy').click();
    await page.waitForTimeout(300);
    expect(await overflowOffenders(page), `Hoy · texto ${size}`).toEqual([]);
    const { lastBottom, barTop } = await barCoversNothing(page);
    expect(lastBottom, `Hoy · texto ${size}: la barra fija tapa el final`).toBeLessThanOrEqual(barTop);
    await expectOneFingerScroll(context, page, `Hoy · texto ${size}`);
  }
});
