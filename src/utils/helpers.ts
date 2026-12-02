/** Fecha local en formato YYYY-MM-DD (no usa UTC, para no saltar de día a la noche). */
export function toDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

/** Etiqueta amigable: Ayer / Hoy / Mañana o "lun 3 nov". */
export function relativeDayLabel(dateKey: string): string {
  const today = toDateKey();
  if (dateKey === today) return 'Hoy';
  if (dateKey === shiftDateKey(today, -1)) return 'Ayer';
  if (dateKey === shiftDateKey(today, 1)) return 'Mañana';
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function currentTimeHHmm(date: Date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** ID único que funciona también fuera de contextos seguros (http en la red local). */
export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' && globalThis.isSecureContext !== false) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Formatea un número sin decimales innecesarios: 4 → "4", 4.1 → "4.1". */
export function fmt(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0';
  return String(Number(value.toFixed(decimals)));
}
