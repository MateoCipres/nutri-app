/** Lee (y borra) lo que dejó el service worker al recibir algo por "Compartir" (Web Share Target). */
export const SHARE_CACHE = 'kcala-share';

export interface SharedContent {
  image?: File;
  text?: string;
}

/** Extrae el texto útil de lo compartido: sin líneas repetidas ni espacios sobrantes. */
export function cleanSharedText(raw: string): string {
  const seen = new Set<string>();
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !seen.has(l) && seen.add(l))
    .join('\n')
    .slice(0, 1000);
}

export async function readSharedContent(): Promise<SharedContent | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const [imgRes, textRes] = await Promise.all([cache.match('/__shared/image'), cache.match('/__shared/text')]);
    const out: SharedContent = {};
    if (imgRes) {
      const blob = await imgRes.blob();
      if (blob.type.startsWith('image/') && blob.size > 0) out.image = new File([blob], 'compartida', { type: blob.type });
    }
    if (textRes) {
      const text = cleanSharedText(await textRes.text());
      if (text) out.text = text;
    }
    await Promise.all([cache.delete('/__shared/image'), cache.delete('/__shared/text')]);
    return out.image || out.text ? out : null;
  } catch {
    return null;
  }
}
