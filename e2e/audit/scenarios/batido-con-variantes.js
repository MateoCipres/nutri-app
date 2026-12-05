await fresh(390, 844);
await page.getByRole('button', { name: /^Comida$/ }).first().click(); await sleep(600);
let d = page.locator('[role="dialog"]').last();
await d.locator('input[placeholder*="Buscar"]').first().fill('medialunas'); await sleep(600);
out.push('medialunas 1º: ' + (await d.locator('li button').first().innerText()).replace(/\s+/g, ' '));
await d.getByText('Combinada', { exact: true }).click(); await sleep(400);
await d.getByRole('button', { name: /Crear comida combinada/ }).click(); await sleep(700);
d = page.locator('[role="dialog"]').last();
out.push(await audit('form combinada'));
await d.locator('input[placeholder*="Batido"]').fill('Mi batido');
for (const [q, pick] of [['leche entera', /^Leche entera/], ['banana', /^Banana/], ['whey', /Whey/]]) {
  await d.getByLabel('Buscar alimento').fill(q); await sleep(400);
  await d.getByLabel('Resultados').getByRole('button', { name: pick }).first().click(); await sleep(600);
  out.push(`${q}: ${(await d.getByRole('button', { name: /^Agregar / }).innerText()).replace(/\s+/g, ' ')}`);
  await d.getByRole('button', { name: /^Agregar / }).click(); await sleep(400);
}
const saveBtn = d.locator('button.btn-primary.flex-1').first();
out.push('guardar: ' + (await saveBtn.innerText()).trim());
await saveBtn.click(); await sleep(800);
const recs = await dbq('recipes');
const mine = recs.find(r => r.name === 'Mi batido');
out.push(`Mi batido guardado: ${mine ? mine.totalCalories + ' kcal ' + mine.ingredients.map(i => `${i.foodName}:${i.totalGramsOrMl}/${i.calories}`).join(' + ') : 'NO'}`);
// Cerrar el modal de agregar y usar "Contame tu día"
for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count(); i++) { await page.locator('[role="dialog"] button[aria-label="Cerrar"]').last().click(); await sleep(300); }
await page.locator('textarea').first().fill('Hoy tomé mi batido con leche y sin banana');
await page.getByRole('button', { name: 'Analizar' }).click(); await sleep(800);
out.push('preview: ' + (await page.locator('[role="dialog"]').last().innerText()).replace(/\s+/g, ' ').slice(0, 300));
out.push(`esperado = ${mine.totalCalories} - banana(${mine.ingredients.find(i => /Banana/.test(i.foodName))?.calories}) = ${mine.totalCalories - (mine.ingredients.find(i => /Banana/.test(i.foodName))?.calories ?? 0)}`);
return out.join('\n');
