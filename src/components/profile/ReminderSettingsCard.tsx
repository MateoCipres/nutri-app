import { useState } from 'react';
import { Bell, BellOff, Droplet, Pill } from 'lucide-react';
import { db } from '../../db/database';
import { DEFAULT_REMINDERS, type ReminderSettings, type UserProfile } from '../../types/nutrition';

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
  const save = (next: ReminderSettings) => Promise.all([patch('creatine', next.creatine), patch('water', next.water)]);

  async function enable(kind: 'creatine' | 'water', on: boolean) {
    const saved = patch(kind, { enabled: on });
    if (on && supported && Notification.permission === 'default') {
      try {
        setPermission(await Notification.requestPermission());
      } catch {
        /* algunos navegadores no permiten pedirlo */
      }
    }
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
            <input type="time" className="field w-32" value={r.creatine.time} onChange={(e) => e.target.value && save({ ...r, creatine: { ...r.creatine, time: e.target.value } })} />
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
                  onClick={() => save({ ...r, water: { ...r.water, everyHours: h } })}
                  className={`chip justify-center ${r.water.everyHours === h ? 'chip-on' : 'chip-off'}`}
                >
                  Cada {h} h
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0">
                <span className="field-label">Desde</span>
                <input type="time" className="field px-2" value={r.water.from} onChange={(e) => e.target.value && save({ ...r, water: { ...r.water, from: e.target.value } })} />
              </label>
              <label className="min-w-0">
                <span className="field-label">Hasta</span>
                <input type="time" className="field px-2" value={r.water.to} onChange={(e) => e.target.value && save({ ...r, water: { ...r.water, to: e.target.value } })} />
              </label>
            </div>
          </div>
        )}
      </div>

      {(r.creatine.enabled || r.water.enabled) && (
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
