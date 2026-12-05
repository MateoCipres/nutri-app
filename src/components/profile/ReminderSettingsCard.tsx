import { useState } from 'react';
import { Bell, BellOff, Droplet, Pill, Utensils } from 'lucide-react';
import { db } from '../../db/database';
import { MAIN_MEAL_LABELS } from '../../services/reminders';
import { DEFAULT_MEAL_REMINDERS, DEFAULT_REMINDERS, type MainMealStage, type ReminderSettings, type UserProfile } from '../../types/nutrition';

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-full border transition ${checked ? 'border-golden bg-golden' : 'border-line bg-surfaceHover'}`}
    >
      <span className={`absolute top-1 h-6 w-6 rounded-full transition-all ${checked ? 'left-7 bg-charcoal' : 'left-1 bg-creamMuted'}`} />
    </button>
  );
}

/** Recordatorios cotidianos: creatina diaria e hidratación periódica. El permiso se pide sólo al activar. */
export function ReminderSettingsCard({ profile }: { profile: UserProfile }) {
  const r = profile.reminders ?? DEFAULT_REMINDERS;
  const supported = typeof Notification !== 'undefined';
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(supported ? Notification.permission : 'unsupported');

  /** Lee el valor actual dentro de la transacción: dos cambios seguidos no se pisan. */
  const patch = <K extends keyof ReminderSettings>(kind: K, fields: Partial<ReminderSettings[K]>) =>
    db.transaction('rw', db.profile, async () => {
      const cur = (await db.profile.get(1))?.reminders ?? DEFAULT_REMINDERS;
      await db.profile.update(1, { reminders: { ...cur, [kind]: { ...cur[kind], ...fields } } });
    });
  const meals = { ...DEFAULT_MEAL_REMINDERS, ...r.meals };
  /** Igual que patch, pero para una comida puntual (no pisa las otras tres). */
  const patchMeal = (stage: MainMealStage, fields: Partial<{ enabled: boolean; time: string }>) =>
    db.transaction('rw', db.profile, async () => {
      const cur = (await db.profile.get(1))?.reminders ?? DEFAULT_REMINDERS;
      const curMeals = { ...DEFAULT_MEAL_REMINDERS, ...cur.meals };
      await db.profile.update(1, { reminders: { ...cur, meals: { ...curMeals, [stage]: { ...curMeals[stage], ...fields } } } });
    });

  async function askPermission(on: boolean) {
    if (on && supported && Notification.permission === 'default') {
      try {
        setPermission(await Notification.requestPermission());
      } catch {
        /* algunos navegadores no permiten pedirlo */
      }
    }
  }

  async function enableMeal(stage: MainMealStage, on: boolean) {
    const saved = patchMeal(stage, { enabled: on });
    await askPermission(on);
    await saved;
  }

  async function enable(kind: 'creatine' | 'water', on: boolean) {
    const saved = patch(kind, { enabled: on });
    await askPermission(on);
    await saved;
  }

  return (
    <section className="card space-y-4 p-4" aria-label="Recordatorios cotidianos">
      <h2 className="flex items-center gap-2 text-base font-bold text-cream">
        <Bell size={20} className="text-golden" /> Recordatorios cotidianos
      </h2>

      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <Pill size={20} className="shrink-0 text-golden" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-cream">Creatina diaria</p>
            <p className="text-xs text-creamMuted">Aviso si pasó la hora y no la marcaste.</p>
          </div>
          <Toggle checked={r.creatine.enabled} onChange={(v) => enable('creatine', v)} label="Recordatorio de creatina" />
        </div>
        {r.creatine.enabled && (
          <label className="flex items-center justify-between gap-2 pl-8">
            <span className="text-sm text-creamMuted">Hora</span>
            <input type="time" className="field w-32" value={r.creatine.time} onChange={(e) => e.target.value && patch('creatine', { time: e.target.value })} />
          </label>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <Droplet size={20} className="shrink-0 text-golden" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-cream">Hidratación periódica</p>
            <p className="text-xs text-creamMuted">Sólo si todavía no llegaste a tu meta.</p>
          </div>
          <Toggle checked={r.water.enabled} onChange={(v) => enable('water', v)} label="Recordatorio de agua" />
        </div>
        {r.water.enabled && (
          <div className="space-y-2 pl-8">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Frecuencia">
              {([2, 3] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  role="radio"
                  aria-checked={r.water.everyHours === h}
                  onClick={() => patch('water', { everyHours: h })}
                  className={`chip justify-center ${r.water.everyHours === h ? 'chip-on' : 'chip-off'}`}
                >
                  Cada {h} h
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0">
                <span className="field-label">Desde</span>
                <input type="time" className="field px-2" value={r.water.from} onChange={(e) => e.target.value && patch('water', { from: e.target.value })} />
              </label>
              <label className="min-w-0">
                <span className="field-label">Hasta</span>
                <input type="time" className="field px-2" value={r.water.to} onChange={(e) => e.target.value && patch('water', { to: e.target.value })} />
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex items-center gap-3">
          <Utensils size={20} className="shrink-0 text-golden" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-cream">Recordatorios de comidas</p>
            <p className="text-xs text-creamMuted">Aviso si pasó la hora y esa comida sigue vacía.</p>
          </div>
        </div>
        <ul className="space-y-2 pl-8">
          {(Object.keys(MAIN_MEAL_LABELS) as MainMealStage[]).map((st) => (
            <li key={st} className="flex flex-wrap items-center gap-2">
              <span className="min-w-[5.5rem] flex-1 break-words text-sm font-semibold text-cream">{MAIN_MEAL_LABELS[st]}</span>
              <input
                type="time"
                className="field h-10 min-h-0 w-[104px] px-2"
                aria-label={`Hora de ${MAIN_MEAL_LABELS[st]}`}
                value={meals[st].time}
                disabled={!meals[st].enabled}
                onChange={(e) => e.target.value && patchMeal(st, { time: e.target.value })}
              />
              <Toggle checked={meals[st].enabled} onChange={(v) => enableMeal(st, v)} label={`Recordatorio de ${MAIN_MEAL_LABELS[st]}`} />
            </li>
          ))}
        </ul>
      </div>

      {(r.creatine.enabled || r.water.enabled || Object.values(meals).some((m) => m.enabled)) && (
        <p className="flex gap-2 text-xs leading-snug text-creamMuted">
          {permission === 'granted' ? <Bell size={14} className="mt-0.5 shrink-0 text-golden" /> : <BellOff size={14} className="mt-0.5 shrink-0" />}
          {permission === 'granted'
            ? 'Las notificaciones llegan mientras KCALA esté abierta o en segundo plano. En Hoy también vas a ver un aviso.'
            : permission === 'denied'
              ? 'Las notificaciones están bloqueadas en este navegador: vas a ver los avisos dentro de Hoy.'
              : 'Sin permiso de notificaciones: vas a ver los avisos dentro de Hoy.'}
        </p>
      )}
    </section>
  );
}
