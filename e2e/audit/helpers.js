const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.__errs = globalThis.__errs || [];
if (!globalThis.__hooked) {
  globalThis.__hooked = true;
  page.on('pageerror', (e) => globalThis.__errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED|favicon/.test(m.text())) globalThis.__errs.push('console: ' + m.text().slice(0, 200)); });
}
/** Auditoría de la vista actual: desborde, contenido tapado por barras fijas al final del scroll, hojas abiertas. */
async function audit(tag) {
  const r = await page.evaluate(async () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const out = [];
    const visible = (el) => { if (el.closest('details:not([open])') && !el.closest('summary')) return false; const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && b.width > 0 && b.height > 0; };
    const isFixed = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return e; } return null; };
    const clipped = (el) => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if (o !== 'visible') return true; } return false; };
    if (document.documentElement.scrollWidth > vw) { const w = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > vw + 1).pop(); out.push(`overflow-x documento ${document.documentElement.scrollWidth}>${vw} (${w ? w.tagName + '.' + String(w.className).slice(0, 60) + ' "' + (w.textContent || '').trim().slice(0, 40) + '"' : '?'})`); }
    const wide = [...document.querySelectorAll('body *')].filter((e) => visible(e) && e.getBoundingClientRect().right > vw + 1 && !clipped(e)).slice(0, 3);
    for (const e of wide) out.push(`ancho > pantalla: <${e.tagName.toLowerCase()} class="${String(e.className).slice(0, 60)}"> "${(e.textContent || '').trim().slice(0, 40)}"`);
    const trunc = [...document.querySelectorAll('body *')].filter((e) => visible(e) && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && !/creamMuted/.test(String(e.className)));
    for (const e of trunc.slice(0, 3)) out.push(`texto cortado con …: "${(e.textContent || '').trim().slice(0, 50)}"`);
    const sheet = [...document.querySelectorAll('[role="dialog"], .fixed.inset-0')].filter(visible).pop();
    const interactive = 'button, a[href], input:not([type=hidden]), textarea, select, [role=button]';
    if (sheet) {
      // Hoja abierta: buscar su contenedor con scroll, ir al final y ver que el último control quede visible.
      const scroller = [...sheet.querySelectorAll('*')].find((e) => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2; });
      if (scroller) { scroller.scrollTop = scroller.scrollHeight; await new Promise((r) => setTimeout(r, 250)); }
      const box = (scroller ?? sheet).getBoundingClientRect();
      const ctrls = [...(scroller ?? sheet).querySelectorAll(interactive)].filter(visible);
      const last = ctrls.pop();
      if (last) {
        const b = last.getBoundingClientRect();
        if (b.bottom > Math.min(vh, box.bottom) + 1) out.push(`hoja: último control cortado (${Math.round(b.bottom)} > ${Math.round(Math.min(vh, box.bottom))}) "${(last.textContent || last.getAttribute('aria-label') || '').trim().slice(0, 40)}"`);
        const top = document.elementFromPoint(b.left + b.width / 2, Math.min(b.bottom - 2, vh - 2));
        if (top && !last.contains(top) && !top.contains(last)) out.push(`hoja: último control tapado por "${(top.textContent || top.className || '').toString().trim().slice(0, 40)}"`);
      }
      const close = [...sheet.querySelectorAll('button')].find((b) => /cerrar|close/i.test(b.getAttribute('aria-label') || b.textContent || ''));
      if (!close && sheet.querySelectorAll('button').length > 1) out.push('hoja sin botón Cerrar');
      if (!close) return { out, sheet: true };
      else { const c = close.getBoundingClientRect(); if (c.top < 0 || c.bottom > vh || c.width < 40 || c.height < 40) out.push(`botón Cerrar chico o fuera de pantalla (${Math.round(c.width)}x${Math.round(c.height)} @${Math.round(c.top)})`); }
      return { out, sheet: true, scrollH: scroller ? scroller.scrollHeight : 0 };
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 300));
    const fixedBottom = [...document.querySelectorAll('body *')].filter((e) => visible(e) && ['fixed', 'sticky'].includes(getComputedStyle(e).position)).map((e) => e.getBoundingClientRect()).filter((b) => b.bottom >= vh - 2 && b.height < vh / 2 && b.width > vw / 2);
    const barTop = Math.min(vh, ...fixedBottom.map((b) => b.top));
    for (const el of [...document.querySelectorAll(interactive + ', .card, section')].filter((e) => visible(e) && !isFixed(e))) {
      const b = el.getBoundingClientRect();
      if (b.bottom > barTop + 1 && b.top < vh) { out.push(`tapado al final: "${(el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 50)}" (bottom ${Math.round(b.bottom)} > barra ${Math.round(barTop)})`); break; }
    }
    window.scrollTo(0, 0);
    return { out, sheet: false };
  });
  const errs = globalThis.__errs.splice(0);
  return `${tag}: ${r.out.length || errs.length ? '❌ ' + [...r.out, ...errs].join(' | ') : '✅'}`;
}
async function setTextSize(size) {
  await page.evaluate((size) => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = () => { const tx = r.result.transaction('profile', 'readwrite'); const st = tx.objectStore('profile'); const g = st.get(1); g.onsuccess = () => st.put({ ...g.result, textSize: size }); tx.oncomplete = () => res(1); }; }), size);
  await page.reload(); await sleep(900);
}
async function setMode(mode) {
  await page.evaluate((mode) => new Promise((res) => { const r = indexedDB.open('nutri-app'); r.onsuccess = () => { const tx = r.result.transaction('profile', 'readwrite'); const st = tx.objectStore('profile'); const g = st.get(1); g.onsuccess = () => st.put({ ...g.result, appMode: mode }); tx.oncomplete = () => res(1); }; }), mode);
  await page.reload(); await sleep(900);
}
async function fresh(w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto('http://localhost:4317/');
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); await new Promise((res) => { const d = indexedDB.deleteDatabase('nutri-app'); d.onsuccess = d.onerror = d.onblocked = () => res(1); }); localStorage.clear(); });
  await page.reload(); await sleep(1500);
}
const tabs = async () => page.locator('nav button, nav a').allInnerTexts();
