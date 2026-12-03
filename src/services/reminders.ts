import { DEFAULT_MEAL_REMINDERS, type MainMealStage, type ReminderSettings } from '../types/nutrition';

export const MAIN_MEAL_LABELS: Record<MainMealStage, string> = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', merienda: 'Merienda', cena: 'Cena' };

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export interface ReminderState {
  now: Date;
  settings: ReminderSettings;
  /** Hay una creatina activa cargada en Suplementos. */
  hasCreatine: boolean;
  creatineTakenToday: boolean;
  creatineNotifiedToday: boolean;
  waterTodayMl: number;
  waterGoalMl: number;
  /** Hora (HH:mm) del último vaso registrado hoy, o null. */
  lastWaterTime: string | null;
  /** Minuto del día del último aviso de agua, o null. */
  lastWaterNotifiedMin: number | null;
}

export interface DueReminder {
  id: 'creatina' | 'agua' | `comida-${MainMealStage}`;
  title: string;
  body: string;
}

/** La creatina ya pasó su hora y no se marcó hoy (para la píldora de Hoy). */
export function creatinePending(s: Pick<ReminderState, 'now' | 'settings' | 'hasCreatine' | 'creatineTakenToday'>): boolean {
  const c = s.settings.creatine;
  const nowMin = s.now.getHours() * 60 + s.now.getMinutes();
  return c.enabled && s.hasCreatine && !s.creatineTakenToday && nowMin >= toMin(c.time);
}

/** Comidas con recordatorio activo cuya hora ya pasó hoy y que siguen con 0 alimentos cargados. */
export function pendingMeals(p: { now: Date; settings: ReminderSettings; stagesWithFood: ReadonlySet<string> }): { stage: MainMealStage; label: string; time: string }[] {
  const nowMin = p.now.getHours() * 60 + p.now.getMinutes();
  const meals = { ...DEFAULT_MEAL_REMINDERS, ...p.settings.meals };
  return (Object.keys(MAIN_MEAL_LABELS) as MainMealStage[])
    .filter((st) => meals[st].enabled && nowMin >= toMin(meals[st].time) && !p.stagesWithFood.has(st))
    .map((st) => ({ stage: st, label: MAIN_MEAL_LABELS[st], time: meals[st].time }));
}

/** Qué recordatorios corresponde avisar ahora (sin repetir el de creatina en el día, agua cada N horas). */
export function dueReminders(s: ReminderState): DueReminder[] {
  const out: DueReminder[] = [];
  const nowMin = s.now.getHours() * 60 + s.now.getMinutes();
  if (creatinePending(s) && !s.creatineNotifiedToday) {
    out.push({ id: 'creatina', title: 'Creatina de hoy', body: `Son más de las ${s.settings.creatine.time} y todavía no la marcaste como tomada.` });
  }
  const w = s.settings.water;
  if (w.enabled && s.waterTodayMl < s.waterGoalMl && nowMin >= toMin(w.from) && nowMin <= toMin(w.to)) {
    const every = w.everyHours * 60;
    const sinceDrink = nowMin - (s.lastWaterTime ? toMin(s.lastWaterTime) : toMin(w.from));
    const sinceNotice = s.lastWaterNotifiedMin == null ? Infinity : nowMin - s.lastWaterNotifiedMin;
    if (sinceDrink >= every && sinceNotice >= every) {
      const left = ((s.waterGoalMl - s.waterTodayMl) / 1000).toFixed(1).replace('.', ',');
      out.push({ id: 'agua', title: 'Hora de tomar agua', body: `Te faltan ${left} L para tu meta de hoy.` });
    }
  }
  return out;
}
