/* KCALA · Web Share Target.
 * Recibe lo que se comparte desde otra app (POST multipart a /share-target), lo guarda un momento en
 * Cache Storage (sólo en este dispositivo) y abre la app en /?shared=1, que lo lee y lo borra. */
const SHARE_CACHE = 'kcala-share';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/share-target') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open(SHARE_CACHE);
        await cache.delete('/__shared/image');
        await cache.delete('/__shared/text');
        const file = form.getAll('image').find((f) => f && typeof f !== 'string' && f.type && f.type.startsWith('image/'));
        if (file) await cache.put('/__shared/image', new Response(file, { headers: { 'content-type': file.type } }));
        const text = ['title', 'text', 'url']
          .map((k) => form.get(k))
          .filter((v) => typeof v === 'string' && v.trim())
          .join('\n');
        if (text) await cache.put('/__shared/text', new Response(text, { headers: { 'content-type': 'text/plain;charset=utf-8' } }));
      } catch (err) {
        // Si algo falla, la app abre igual sin contenido compartido.
      }
      return Response.redirect('/?shared=1', 303);
    })(),
  );
});
