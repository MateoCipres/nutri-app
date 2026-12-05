import { shiftDateKey } from '../utils/helpers';

export interface WeeklyShareStats {
  from: string;
  to: string;
  streak: number;
  daysLogged: number;
  avgCalories: number;
  avgProtein: number;
  workouts: number;
  workoutMinutes: number;
  waterLiters: number;
}

/**
 * Resumen de los últimos 7 días (hoy incluido) para la tarjeta compartible.
 * Racha: días seguidos con comidas cargadas, contando desde hoy (o desde ayer si hoy todavía no hay nada).
 */
export function computeWeeklyShareStats(p: {
  today: string;
  entries: { date: string; calories: number; protein: number }[];
  workouts: { date: string; durationMin: number }[];
  water: { date: string; ml: number }[];
}): WeeklyShareStats {
  const from = shiftDateKey(p.today, -6);
  const inWeek = (d: string) => d >= from && d <= p.today;
  const byDay = new Map<string, { calories: number; protein: number }>();
  for (const e of p.entries) {
    const t = byDay.get(e.date) ?? { calories: 0, protein: 0 };
    t.calories += e.calories;
    t.protein += e.protein;
    byDay.set(e.date, t);
  }
  const weekDays = [...byDay.entries()].filter(([d]) => inWeek(d)).map(([, t]) => t);
  let streak = 0;
  let cursor = byDay.has(p.today) ? p.today : shiftDateKey(p.today, -1);
  while (byDay.has(cursor)) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  const ws = p.workouts.filter((w) => inWeek(w.date));
  return {
    from,
    to: p.today,
    streak,
    daysLogged: weekDays.length,
    avgCalories: weekDays.length ? Math.round(weekDays.reduce((a, t) => a + t.calories, 0) / weekDays.length) : 0,
    avgProtein: weekDays.length ? Math.round(weekDays.reduce((a, t) => a + t.protein, 0) / weekDays.length) : 0,
    workouts: ws.length,
    workoutMinutes: ws.reduce((a, w) => a + w.durationMin, 0),
    waterLiters: Math.round(p.water.filter((w) => inWeek(w.date)).reduce((a, w) => a + w.ml, 0) / 100) / 10,
  };
}

// Paleta del modo Normal (la imagen se comparte fuera de la app): marfil, arena, ámbar para acentos y texto espresso.
const C = { bg: '#FCFBF7', surface: '#F4F0E4', line: 'rgba(31, 29, 24, 0.08)', gold: '#A84C08', cream: '#1F1D18', muted: '#645E50' };
const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const shortDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
};

/** Dibuja la tarjeta 1080×1350 con la identidad de KCALA. */
export function drawWeeklyCard(canvas: HTMLCanvasElement, s: WeeklyShareStats): void {
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d')!;
  const nf = (n: number) => n.toLocaleString('es-AR');

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, 1080, 1350);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 4;
  roundRect(ctx, 36, 36, 1008, 1278, 56);
  ctx.stroke();

  // Encabezado
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.gold;
  ctx.font = `900 72px ${FONT}`;
  ctx.letterSpacing = '14px';
  ctx.fillText('KCALA', 96, 168);
  ctx.letterSpacing = '0px';
  ctx.fillStyle = C.cream;
  ctx.font = `700 52px ${FONT}`;
  ctx.fillText('Mi semana', 96, 258);
  ctx.fillStyle = C.muted;
  ctx.font = `500 34px ${FONT}`;
  ctx.fillText(`${shortDate(s.from)} – ${shortDate(s.to)}`, 96, 310);

  // Racha
  roundRect(ctx, 96, 360, 888, 300, 40);
  ctx.fillStyle = C.surface;
  ctx.fill();
  ctx.fillStyle = C.muted;
  ctx.font = `600 34px ${FONT}`;
  ctx.fillText('Racha activa', 144, 428);
  ctx.fillStyle = C.gold;
  ctx.font = `900 150px ${FONT}`;
  ctx.fillText(`🔥 ${s.streak} ${s.streak === 1 ? 'día' : 'días'}`, 136, 600);

  // Métricas
  const tiles: [string, string, string][] = [
    ['Promedio diario', `${nf(s.avgCalories)}`, 'kcal'],
    ['Proteína promedio', `${nf(s.avgProtein)}`, 'g por día'],
    ['Entrenamientos', `${s.workouts}`, s.workoutMinutes ? `${nf(s.workoutMinutes)} min en total` : 'esta semana'],
    ['Agua', `${String(s.waterLiters).replace('.', ',')}`, 'litros en la semana'],
  ];
  tiles.forEach(([label, value, unit], i) => {
    const x = 96 + (i % 2) * 456;
    const y = 700 + Math.floor(i / 2) * 270;
    roundRect(ctx, x, y, 432, 246, 36);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.fillStyle = C.muted;
    ctx.font = `600 32px ${FONT}`;
    ctx.fillText(label, x + 40, y + 66);
    ctx.fillStyle = C.cream;
    ctx.font = `800 96px ${FONT}`;
    ctx.fillText(value, x + 40, y + 168);
    ctx.fillStyle = C.gold;
    ctx.font = `600 30px ${FONT}`;
    ctx.fillText(unit, x + 40, y + 214);
  });

  ctx.fillStyle = C.muted;
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText(`${s.daysLogged} de 7 días registrados`, 96, 1262);
  ctx.textAlign = 'right';
  ctx.fillText('KCALA • Creada por Mateo Ciprés', 984, 1262);
  ctx.textAlign = 'left';
}
