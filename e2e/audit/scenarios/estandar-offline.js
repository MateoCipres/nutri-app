await fresh(360, 740);
await sleep(2500); await page.reload(); await sleep(2500);
out.push('SW controla: ' + await page.evaluate(() => !!navigator.serviceWorker.controller));
await page.context().setOffline(true);
await page.reload(); await sleep(2000);
const body = (await page.locator('body').innerText()).trim();
out.push('offline recarga: ' + (body.length > 50 ? 'OK (' + body.slice(0, 60).replace(/\s+/g, ' ') + '…)' : '❌ PANTALLA EN BLANCO'));
out.push(await audit('offline/hoy'));
for (const t of ['Base', 'Foto', 'Entrenos', 'Progreso', 'Perfil', 'Hoy']) { await page.locator('nav').getByRole('button', { name: t }).click(); await sleep(600); out.push(await audit(`offline/${t}`)); }
// Buscar alimentos y base mundial sin red
await page.getByRole('button', { name: /^Comida$/ }).first().click(); await sleep(600);
const d = page.locator('[role="dialog"]').last();
await d.locator('input[placeholder*="Buscar"]').first().fill('milanesa'); await sleep(600);
out.push('offline catálogo milanesa: ' + (await d.locator('li button').count()) + ' resultados');
await d.getByRole('button', { name: /Buscar más en base mundial/ }).click(); await sleep(2500);
out.push('offline base mundial: ' + (await d.innerText()).replace(/\s+/g, ' ').match(/(Base mundial[^.]*\.|Sin conexión[^.]*\.|No hay conexión[^.]*\.|sin internet[^.]*\.|La base mundial[^.]*\.|[^.]*conexi[oó]n[^.]*\.)/i)?.[0]);
out.push(await audit('offline/buscador'));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(300); }
// Registro por texto y asistente
await page.locator('textarea').first().fill('almorcé 2 empanadas de carne y tomé 3 vasos de agua');
await page.getByRole('button', { name: 'Analizar' }).click(); await sleep(800);
await page.getByRole('button', { name: /Guardar todo en mi día/ }).click(); await sleep(900);
const today = await page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; });
out.push('offline guardado: entries=' + (await dbq('entries', 'date', today)).length + ' agua=' + (await dbq('waterLogs', 'date', today)).reduce((a, w) => a + w.ml, 0));
await page.locator('header').getByRole('button', { name: 'Preguntarle al Asistente' }).click(); await sleep(600);
const a = page.locator('[role="dialog"]').last();
await a.locator('input').fill('qué opinás del ayuno intermitente'); await a.getByRole('button', { name: 'Enviar pregunta' }).click(); await sleep(1200);
out.push('offline asistente: ' + (await a.locator('[aria-live="polite"] > div').last().innerText()).replace(/\s+/g, ' ').slice(0, 120));
await page.reload(); await sleep(2000);
out.push('offline 2ª recarga: entries=' + (await dbq('entries', 'date', today)).length + ' texto=' + ((await page.locator('body').innerText()).length > 50));
await page.context().setOffline(false);
out.push('errores acumulados: ' + JSON.stringify(globalThis.__errs.splice(0)));
return out.join('\n');
