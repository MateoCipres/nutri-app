/**
 * Anti doble toque: un adulto mayor (o un dedo apurado) suele tocar dos veces seguidas. Dentro de `windowMs`
 * el segundo toque del mismo botón se ignora; un toque deliberado posterior sí cuenta.
 */
export function createTapGuard(windowMs = 450, now: () => number = () => Date.now()) {
  const last = new Map<string, number>();
  return (key: string): boolean => {
    const t = now();
    const prev = last.get(key);
    if (prev != null && t - prev < windowMs) return false;
    last.set(key, t);
    return true;
  };
}
