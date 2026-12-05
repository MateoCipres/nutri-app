try {
await page.context().setOffline(false);
await fresh(390, 844);
await page.getByRole('button', { name: /Modo Dieta Recetada/ }).click(); await sleep(600);
await page.locator('[data-testid="import-plan-file"]').setInputFiles('__FIXTURES__/plan-renal.json'); await sleep(1500);
await page.getByRole('button', { name: 'Ver comidas de hoy' }).click(); await sleep(400);
const st = async () => page.evaluate(async () => { await navigator.serviceWorker.ready; const ks = await caches.keys(); let n = 0, idx = false; for (const k of ks) { const c = await caches.open(k); const reqs = await c.keys(); n += reqs.length; idx = idx || reqs.some(r => r.url.includes('index.html')); } return { url: location.href, ctrl: !!navigator.serviceWorker.controller, caches: ks, entries: n, idx }; });
out.push('antes: ' + JSON.stringify(await st()));
await page.reload(); await sleep(3000);
out.push('tras reload: ' + JSON.stringify(await st()));
await page.context().setOffline(true);
await page.reload(); await sleep(2000);
out.push('offline: ' + ((await page.locator('body').innerText()).trim().slice(0, 80).replace(/\s+/g, ' ')));
await page.locator('nav').getByRole('button', { name: 'Hoy' }).click(); await sleep(400);
out.push('frase: ' + (await writePhrase('almorzó pollo con arroz y tomó dos vasos de agua')).slice(0, 220));
await page.locator('[role="dialog"]').last().getByRole('button', { name: /Guardar todo en mi día|registrar igual/ }).click(); await sleep(700);
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
await page.locator('header').getByRole('button', { name: /Asistente/ }).first().click(); await sleep(500);
const d = page.locator('[role="dialog"]').last();
for (const q of ['¿Puede comer banana?', '¿Me falta algún remedio?', '¿Cómo viene hoy?']) { await d.locator('input').fill(q); await d.getByRole('button', { name: 'Enviar pregunta' }).click(); await sleep(1000); out.push(`${q} → ` + (await d.locator('[aria-live="polite"] > div').last().innerText()).replace(/\s+/g, ' ').slice(0, 170)); }
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
await page.reload(); await sleep(2000);
const today = await page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; });
out.push('persistencia offline: extras=' + (await dbq('clinicalExtras', 'date', today)).map(e => e.text).join(' / ') + ' | agua=' + (await dbq('waterLogs', 'date', today)).reduce((a, x) => a + x.ml, 0));
out.push(await audit('rec offline hoy'));
} catch (e) { out.push('ERR ' + String(e.message).slice(0, 300)); }
await page.context().setOffline(false);
out.push('errores: ' + JSON.stringify(globalThis.__errs.splice(0)));
return out.join('\n');
