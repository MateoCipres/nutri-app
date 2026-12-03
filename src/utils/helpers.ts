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

/** Hora sugerida para cada etapa, así no queda todo grabado a la hora en que se carga (ej. 23:40). */
export const DEFAULT_STAGE_TIMES: Record<'desayuno' | 'almuerzo' | 'merienda' | 'cena', string> = {
  desayuno: '08:00',
  almuerzo: '12:00',
  merienda: '17:00',
  cena: '21:00',
};

/**
 * Hora por defecto al cargar una comida: la configurada por el usuario (si existe), si no la de la tabla.
 * Los snacks usan la hora actual del reloj.
 */
export function defaultTimeForStage(
  stage: 'desayuno' | 'almuerzo' | 'merienda' | 'cena' | 'snack',
  now: Date = new Date(),
  custom?: Partial<Record<string, string>>,
): string {
  if (stage === 'snack') return currentTimeHHmm(now);
  const own = custom?.[stage];
  if (own && /^\d{2}:\d{2}$/.test(own)) return own;
  return DEFAULT_STAGE_TIMES[stage];
}

/** Etapa más probable según la hora (para "Registrar comida" desde el acceso directo). */
export function stageForHour(now: Date = new Date()): 'desayuno' | 'almuerzo' | 'merienda' | 'cena' {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 5 && h < 11) return 'desayuno';
  if (h >= 11 && h < 16) return 'almuerzo';
  if (h >= 16 && h < 20) return 'merienda';
  return 'cena';
}
