const dlg = () => page.locator('[role="dialog"]').last();
async function writePhrase(text) {
  await page.locator('nav').getByRole('button', { name: 'Hoy' }).click(); await sleep(300);
  await page.locator('.voice-bar').getByRole('button', { name: /Escribir/ }).click(); await sleep(500);
  await dlg().locator('textarea').fill(text); await sleep(200);
  const u = dlg().getByRole('button', { name: 'Entender lo que dije' });
  if (await u.isVisible().catch(() => false)) await u.click();
  await sleep(700);
  return (await dlg().innerText()).replace(/\s+/g, ' ').slice(0, 420);
}
const dbq = (store, idx, val) => page.evaluate(([store, idx, val]) => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = () => { const st = r.result.transaction(store).objectStore(store); const q = idx ? st.index(idx).getAll(val) : st.getAll(); q.onsuccess = () => res(q.result); }; }), [store, idx, val]);
