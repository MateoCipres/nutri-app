try {
await fresh(360, 740);
const today = await page.evaluate(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; });
const scanBad = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = async () => { const dbx = r.result; const bad = []; const names = [...dbx.objectStoreNames]; for (const n of names) { const rows = await new Promise((ok) => { const q = dbx.transaction(n).objectStore(n).getAll(); q.onsuccess = () => ok(q.result); }); const walk = (v, path) => { if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${n}.${path}=${v}`); else if (v === undefined) bad.push(`${n}.${path}=undefined`); else if (typeof v === 'string' && /^(NaN|undefined|null|Infinity)$/.test(v)) bad.push(`${n}.${path}="${v}"`); else if (v && typeof v === 'object' && !(v instanceof Blob) && !(v instanceof ArrayBuffer)) for (const k of Object.keys(v)) walk(v[k], path ? path + '.' + k : k); }; rows.forEach((row, i) => walk(row, '#' + i)); } res(bad.slice(0, 20)); }; }));
const counts = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = async () => { const dbx = r.result; const o = {}; for (const n of dbx.objectStoreNames) o[n] = await new Promise((ok) => { const q = dbx.transaction(n).objectStore(n).count(); q.onsuccess = () => ok(q.result); }); res(o); }; }));
const ta = page.locator('textarea').first();
const analyze = async (t) => { await ta.fill(t); const b = page.getByRole('button', { name: 'Analizar' }); if (await b.isDisabled()) return 'Analizar deshabilitado'; await b.click(); await sleep(700); const dlg = page.locator('[role="dialog"]').last(); const txt = (await page.locator('[role="dialog"]').count()) ? (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 160) : (await page.locator('body').innerText()).replace(/\s+/g, ' ').match(/(No entend[^.]*\.|No encontr[^.]*\.)/)?.[0] ?? 'sin hoja'; return txt; };
out.push('1000 sin espacios: ' + await analyze('a'.repeat(1000)));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
out.push(await audit('tras 1000 chars'));
out.push('vacío: ' + await analyze('   '));
out.push('peso -5: ' + await analyze('me pesé -5 kg'));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
out.push('peso 0: ' + await analyze('me pesé 0 kg'));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
out.push('peso 76.4: ' + await analyze('me pesé 76.4 kg'));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
out.push('0 vasos: ' + await analyze('tomé 0 vasos de agua y comí 0 empanadas'));
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
// Agua: editar total
await page.getByRole('button', { name: /Editar total en L/ }).click(); await sleep(300);
const tot = page.getByLabel('Total de litros del día');
for (const v of ['-5', 'abc', '', '1000000']) { await tot.fill(v); await page.getByRole('button', { name: 'Guardar total de litros' }).click(); await sleep(300); out.push(`agua total "${v}": ` + ((await page.locator('[role="alert"], .text-sm').filter({ hasText: /Ingresá los litros/ }).count()) ? 'rechazado con mensaje' : 'aceptado?')); }
await tot.fill('1,5'); await page.getByRole('button', { name: 'Guardar total de litros' }).click(); await sleep(500);
out.push('agua 1,5 → ' + (await dbq('waterLogs', 'date', today)).reduce((a, w) => a + w.ml, 0) + ' ml');
// Buscador con 1000 caracteres
await page.getByRole('button', { name: /^Agregar a Cena/ }).first().click({ timeout: 5000 }); await sleep(500);
let d = page.locator('[role="dialog"]').last();
await d.locator('input[placeholder*="Buscar"]').first().fill('x'.repeat(1000)); await sleep(800);
out.push(await audit('buscador 1000'));
await d.locator('input[placeholder*="Buscar"]').first().fill('banana'); await sleep(500);
await d.locator('li button').first().click(); await sleep(500);
const exact = d.getByRole('button', { name: /exacta|gramos|Cantidad/i }).first();
if (await exact.count()) { await exact.click(); await sleep(300); }
const num = d.locator('input[inputmode="decimal"]').last();
for (const v of ['0', '-5', 'abc', '']) { await num.fill(v); await sleep(200); const save = d.locator('button.btn-primary:visible').last(); out.push(`cantidad "${v}": guardar ${await save.isDisabled() ? 'deshabilitado' : 'HABILITADO → ' + (await save.innerText()).replace(/\s+/g, ' ')}`); }
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(250); }
// Peso en Progreso
await page.locator('nav').getByRole('button', { name: 'Progreso' }).click(); await sleep(600);
const pw = page.locator('section[aria-label="Peso corporal"]');
for (const v of ['-5', '0', '76.4', '76,4']) { await pw.locator('input').fill(v); await pw.locator('button.btn-primary').click(); await sleep(400); out.push(`peso progreso "${v}": ` + JSON.stringify((await dbq('weightLogs', 'date', today)).map(w => w.weightKg)) + ' ' + ((await pw.innerText()).match(/(Ingres[^.]*\.|inválid[^.]*\.|entre [^.]*\.)/)?.[0] ?? '')); }
out.push('NaN/undefined en Dexie: ' + JSON.stringify(await scanBad()));
// Cambio rápido de modo
for (const m of ['recetada', 'estandar', 'recetada', 'estandar']) { await setMode(m); await sleep(150); }
await sleep(1200);
out.push('tras cambios de modo: ' + ((await page.locator('nav').innerText()).replace(/\s+/g, ' ')) + ' perfil.weight=' + (await dbq('profile'))[0]?.weightKg);
// Backup export → modificar → restaurar
const before = await counts();
await page.locator('nav').getByRole('button', { name: 'Perfil' }).click(); await sleep(600);
const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('section[aria-label="Respaldo y Seguridad de Datos"]').getByRole('button', { name: /Exportar/ }).click()]);
const fpath = '__TMP__/backup-test.json';
await dl.saveAs(fpath);
await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = () => { const tx = r.result.transaction('waterLogs', 'readwrite'); tx.objectStore('waterLogs').add({ date: '2020-01-01', time: '10:00', ml: 999 }); tx.oncomplete = res; }; }));
await page.locator('section[aria-label="Respaldo y Seguridad de Datos"] input[type="file"]').setInputFiles(fpath); await sleep(800);
await page.getByRole('button', { name: /^Restaurar$/ }).click(); await sleep(2500);
const after = await counts();
const diff = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]).map(k => `${k}:${before[k]}→${after[k]}`);
out.push('backup ida/vuelta diferencias: ' + (diff.length ? diff.join(', ') : 'ninguna'));
} catch (e) { out.push('ERR ' + String(e.message).slice(0, 200)); }
out.push('errores: ' + JSON.stringify(globalThis.__errs.splice(0)));
return out.join('\n');
