import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { daySchedule, dueMedicationAlerts } from '../services/medications';
import { toDateKey } from '../utils/helpers';
import { showLocalNotification } from './useReminders';

const key = (id: number, date: string, time: string) => `reminded_med_${id}_${date}_${time}`;

/**
 * Avisos locales de medicación: una notificación por toma pendiente, dentro de las 2 h posteriores a su horario.
 * Funcionan con KCALA abierta o en segundo plano (no hay servidor de push).
 */
export function useMedicationReminders() {
  const today = toDateKey();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const meds = useLiveQuery(() => db.medications.toArray(), []);
  const logs = useLiveQuery(() => db.medicationLogs.where('date').equals(today).toArray(), [today]);
  useEffect(() => {
    if (!meds?.length || !logs) return;
    const nowMin = now.getHours() * 60 + now.getMinutes();
    for (const i of dueMedicationAlerts(daySchedule(meds, logs, today, nowMin, today), nowMin)) {
      const k = key(i.medication.id!, today, i.time);
      try {
        if (localStorage.getItem(k) === '1') continue;
        localStorage.setItem(k, '1');
      } catch {
        /* sin almacenamiento: igual se avisa */
      }
      void showLocalNotification(`💊 ${i.medication.name} · ${i.time}`, `${i.medication.dose}${i.medication.instructions ? ` · ${i.medication.instructions}` : ''}. Marcala como tomada en KCALA.`, `kcala-med-${i.medication.id}-${i.time}`);
    }
  }, [meds, logs, now, today]);
}
