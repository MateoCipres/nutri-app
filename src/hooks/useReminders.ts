import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { creatinePending, dueReminders, pendingMeals } from '../services/reminders';
import { DEFAULT_REMINDERS, DEFAULT_WATER_GOAL_ML, type Supplement, type UserProfile } from '../types/nutrition';
import { toDateKey } from '../utils/helpers';

/** Muestra una notificación del sistema (vía Service Worker si está, así funciona también con la PWA instalada). */
export async function showLocalNotification(title: string, body: string, tag: string): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const options: NotificationOptions = { body, tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, options));
  } catch {
    /* sin SW: notificación directa */
  }
  new Notification(title, options);
}

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignorar */
  }
};

/**
 * Revisa cada minuto si corresponde avisar de la creatina o del agua.
 * Las notificaciones salen mientras KCALA está abierta o en segundo plano (no hay servidor de push).
 */
export function useReminders(profile: UserProfile, supplements: Supplement[], notify = false) {
  const settings = profile.reminders ?? DEFAULT_REMINDERS;
  const today = toDateKey();
  const [now, setNow] = useState(() => new Date());
  const creatine = supplements.find((s) => s.active && (s.category === 'creatina' || /creatin/i.test(s.name))) ?? null;
  const logs = useLiveQuery(() => db.supplementLogs.where('date').equals(today).toArray(), [today]);
  const water = useLiveQuery(() => db.waterLogs.where('date').equals(today).toArray(), [today]);
  const creatineTakenToday = !!creatine && !!logs?.some((l) => l.supplementId === creatine.id);
  const stagesList = useLiveQuery(async () => [...new Set((await db.entries.where('date').equals(today).toArray()).map((e) => e.stage))].sort().join(','), [today]);
  const stagesWithFood = new Set(stagesList ? stagesList.split(',') : []);
  const mealsPending = stagesList === undefined ? [] : pendingMeals({ now, settings, stagesWithFood });

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!notify || !logs || !water) return;
    const sorted = [...water].sort((a, b) => a.time.localeCompare(b.time));
    const lastNotified = read(`reminded_agua_${today}`);
    const due = dueReminders({
      now,
      settings,
      hasCreatine: !!creatine,
      creatineTakenToday,
      creatineNotifiedToday: read(`reminded_creatina_${today}`) === '1',
      waterTodayMl: water.reduce((a, w) => a + w.ml, 0),
      waterGoalMl: profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML,
      lastWaterTime: sorted.at(-1)?.time ?? null,
      lastWaterNotifiedMin: lastNotified == null ? null : Number(lastNotified),
    });
    // Comidas: un aviso por día y sólo dentro de las 2 h posteriores a la hora elegida.
    const nowMin = now.getHours() * 60 + now.getMinutes();
    for (const m of mealsPending) {
      const [h, mi] = m.time.split(':').map(Number);
      if (nowMin - (h * 60 + mi) <= 120 && read(`reminded_comida-${m.stage}_${today}`) !== '1') {
        due.push({ id: `comida-${m.stage}`, title: `${m.label} sin cargar`, body: `Ya pasaron las ${m.time}: tocá para registrar tu ${m.label.toLowerCase()}.` });
      }
    }
    for (const r of due) {
      void showLocalNotification(r.title, r.body, `kcala-${r.id}`);
      write(`reminded_${r.id}_${today}`, r.id === 'agua' ? String(nowMin) : '1');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify, now, logs, water, settings, creatine, creatineTakenToday, profile.waterGoalMl, today, stagesList]);

  return {
    creatine,
    creatinePending: creatinePending({ now, settings, hasCreatine: !!creatine, creatineTakenToday }),
    creatineTime: settings.creatine.time,
    mealsPending,
  };
}
