import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

/** v12.2 · Comprensión semántica: la revisión muestra lo que entendió Gemini (simulado) y el motor offline sólo sin IA. */

const FRASE =
  'Comí unas medialunas de snacks dos precisamente con queso derretido adentro y de cena comí una hamburguesa con doble bife lechuga tomate Paleta y queso y tomé un termo de mate de 800 ml también en la merienda barra snack así que eso puedes agregarlo ahí y ahora me siento más o menos';

const GEMINI = {
  engine: 'gemini',
  meals: [
    { slot: 'snack', displayName: 'Medialunas con queso derretido', baseFoodQuery: 'medialuna', baseCategory: 'panaderia', quantity: 2, unit: 'unidad', explicitGrams: null, components: [{ query: 'queso', grams: 40, category: 'lacteos' }] },
    {
      slot: 'cena',
      displayName: 'Hamburguesa doble con lechuga, tomate, paleta y queso',
      baseFoodQuery: 'medallón de carne de hamburguesa',
      baseCategory: 'carnes',
      quantity: 2,
      unit: 'unidad',
      explicitGrams: null,
      components: [
        { query: 'pan de hamburguesa', grams: 70, category: 'panaderia' },
        { query: 'lechuga', grams: 15, category: 'verduras' },
        { query: 'tomate', grams: 30, category: 'verduras' },
        { query: 'paleta', grams: 20, category: 'carnes' },
        { query: 'queso', grams: 20, category: 'lacteos' },
      ],
    },
  ],
  liquids: [{ name: 'mate', ml: 800, slot: 'merienda' }],
  medications: [],
  moodAndSymptoms: { moodLevel: 'regular', energyLevel: null, spokenPhrase: 'me siento más o menos', notes: null },
  activities: [],
  vitals: { weightKg: null, sleepHours: null, steps: null },
};

async function analyze(page: Page, text: string) {
  await page.goto('/');
  const bar = page.getByRole('region', { name: 'Contame tu día' });
  await bar.getByRole('textbox').fill(text);
  await bar.getByRole('button', { name: 'Analizar' }).click();
  const sheet = page.getByRole('dialog', { name: 'Revisá antes de guardar' });
  await expect(sheet).toBeVisible();
  return sheet;
}

const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('con IA: platos con sus ingredientes editables, termo de 800 ml, ánimo con la frase y CERO barrita; sin desbordes a 360 px', async ({ page }) => {
  let posted: { text?: string } = {};
  await page.route('**/api/parse-log', async (route) => {
    posted = JSON.parse(route.request().postData() ?? '{}');
    await route.fulfill({ json: GEMINI });
  });
  const sheet = await analyze(page, FRASE);
  expect(posted.text).toBe(FRASE);
  await expect(sheet.getByTestId('engine-pill')).toHaveText('✨ IA Gemini');
  await expect(sheet.getByText(/barr/i)).toHaveCount(0);
  await expect(sheet.getByText('Medialunas con queso derretido')).toBeVisible();
  const burger = sheet.getByRole('list', { name: /Ingredientes de Hamburguesa doble/ });
  await expect(burger.getByRole('listitem')).toHaveCount(6);
  for (const n of ['Pan', 'Lechuga', 'Tomate', 'Paleta', 'Queso']) await expect(burger.getByText(new RegExp(n)).first()).toBeVisible();
  await expect(sheet.getByText(/Líquidos · 800 ml/)).toBeVisible();
  await expect(sheet.getByTestId('mood-summary')).toHaveText('Ánimo: Regular («me siento más o menos»)');

  // Editar los gramos de un componente recalcula las calorías del plato.
  const title = sheet.getByText(/^🍽️ Comidas · /);
  const before = await title.textContent();
  const queso = burger.getByRole('spinbutton', { name: /Gramos de Queso/ }).or(burger.getByLabel(/Gramos de Queso/)).first();
  await queso.fill('60');
  await queso.blur();
  await expect(title).not.toHaveText(before!);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await burger.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/nlu-revision-ia.png', fullPage: false });
  await sheet.getByTestId('mood-summary').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/nlu-revision-animo.png', fullPage: false });

  await sheet.getByRole('button', { name: /Guardar todo en mi día/ }).click();
  await expect(sheet).toBeHidden();
});

test('sin IA ({ fallback: true }) o sin red: el motor offline entiende y la píldora dice "⚡ Offline"', async ({ page }) => {
  await page.route('**/api/parse-log', (route) => route.fulfill({ json: { fallback: true } }));
  let sheet = await analyze(page, 'tomé dos mates y comí una banana');
  await expect(sheet.getByTestId('engine-pill')).toHaveText('⚡ Offline');
  await expect(sheet.getByText(/Líquidos · 200 ml/)).toBeVisible();

  await page.unroute('**/api/parse-log');
  await page.route('**/api/parse-log', (route) => route.abort('internetdisconnected'));
  sheet = await analyze(page, 'tomé dos mates');
  await expect(sheet.getByTestId('engine-pill')).toHaveText('⚡ Offline');
});
