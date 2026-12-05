const closeAll = async () => { for (let i = 0; i < 4 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click().catch(() => {}); await sleep(250); } };
let fails = 0, checks = 0;
const rec = async (tag) => { const r = await audit(tag); checks++; if (!r.includes('✅')) { fails++; out.push(r); } };
try {
for (const [w, h] of [[360, 740], [390, 844]]) {
  // ESTÁNDAR
  await fresh(w, h);
  await page.locator('textarea').first().fill('desayuné café con leche y 2 medialunas, almorcé milanesa con puré y tomé 3 vasos de agua, dormí 7 horas, 8000 pasos, me pesé 76,4 kg');
  await page.getByRole('button', { name: 'Analizar' }).click(); await sleep(700);
  await rec(`std ${w} preview`);
  await page.getByRole('button', { name: /Guardar todo en mi día/ }).click(); await sleep(900);
  for (const size of ['normal', 'grande', 'extra']) {
    await setTextSize(size); await sleep(400);
    for (const t of await tabs()) { const name = t.trim(); if (!name) continue; await page.locator('nav').getByRole('button', { name }).click(); await sleep(450); await rec(`std ${w} ${size} ${name}`); }
    await page.locator('nav').getByRole('button', { name: 'Hoy' }).click(); await sleep(300);
    await page.getByRole('button', { name: /^Agregar a Cena/ }).first().click(); await sleep(500); await rec(`std ${w} ${size} modal agregar`); await closeAll();
    await page.locator('header').getByRole('button', { name: 'Preguntarle al Asistente' }).click(); await sleep(500); await rec(`std ${w} ${size} modal asistente`); await closeAll();
  }
  // DIETA RECETADA
  await fresh(w, h);
  await page.getByRole('button', { name: /Modo Dieta Recetada/ }).click(); await sleep(600);
  await page.locator('[data-testid="import-plan-file"]').setInputFiles('__FIXTURES__/plan-renal.json'); await sleep(1500);
  await page.getByRole('button', { name: 'Ver comidas de hoy' }).click(); await sleep(400);
  for (const size of ['normal', 'grande', 'extra']) {
    await setTextSize(size); await sleep(400);
    for (const t of await tabs()) { const name = t.trim(); if (!name) continue; await page.locator('nav').getByRole('button', { name }).click(); await sleep(450); await rec(`rec ${w} ${size} ${name}`); }
  }
}
// Dieta Recetada OFFLINE con SW
await sleep(4000); await page.reload(); await sleep(5000);
out.push('SW controla: ' + await page.evaluate(() => !!navigator.serviceWorker.controller));
await page.context().setOffline(true);
await page.reload(); await sleep(2000);
out.push('rec offline recarga: ' + ((await page.locator('body').innerText()).trim().length > 50 ? 'OK' : '❌ BLANCO'));
await page.locator('nav').getByRole('button', { name: 'Hoy' }).click(); await sleep(400);
const r1 = await writePhrase('almorzó pollo con arroz y tomó dos vasos de agua');
out.push('rec offline frase: ' + r1.slice(0, 200));
await dlg().getByRole('button', { name: /Guardar todo en mi día|registrar igual/ }).click(); await sleep(700);
await closeAll();
await page.locator('header').getByRole('button', { name: /Asistente/ }).first().click(); await sleep(500);
await dlg().locator('input').fill('¿Puede comer banana?'); await dlg().getByRole('button', { name: 'Enviar pregunta' }).click(); await sleep(1000);
out.push('rec offline semáforo: ' + (await dlg().locator('[aria-live="polite"] > div').last().innerText()).replace(/\s+/g, ' ').slice(0, 160));
await dlg().locator('input').fill('¿Me falta algún remedio?'); await dlg().getByRole('button', { name: 'Enviar pregunta' }).click(); await sleep(1000);
out.push('rec offline remedios: ' + (await dlg().locator('[aria-live="polite"] > div').last().innerText()).replace(/\s+/g, ' ').slice(0, 160));
await closeAll();
await page.reload(); await sleep(2000);
const today = await page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; });
out.push('rec offline persistencia: extras=' + (await dbq('clinicalExtras', 'date', today)).length + ' agua=' + (await dbq('waterLogs', 'date', today)).reduce((a, x) => a + x.ml, 0));
await page.context().setOffline(false);
} catch (e) { out.push('ERR ' + String(e.message).slice(0, 300)); await page.context().setOffline(false); }
out.push(`MATRIZ: ${checks - fails}/${checks} pantallas OK`);
out.push('errores: ' + JSON.stringify(globalThis.__errs.splice(0)));
return out.join('\n');
