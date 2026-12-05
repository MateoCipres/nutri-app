import { useEffect, useMemo, useRef, useState } from 'react';
import { rangeError } from '../../services/domainLimits';
import { useLiveQuery } from 'dexie-react-hooks';
import { Footprints, Loader2, Moon, Save, Watch } from 'lucide-react';
import { db } from '../../db/database';
import { BottomSheet } from '../layout/MobileShell';
import { addSteps, setSleep, setSteps, useDayActivity } from '../../hooks/useActivitySleep';
import { scanFailMessage, scanWatchImage } from '../../services/watchScan';
import { withUpdateHold } from '../../services/swUpdate';
import { EnginePill } from '../layout/EnginePill';
import { formatThousands } from '../../services/progressMath';
import type { UserProfile } from '../../types/nutrition';
import { DEFAULT_SLEEP_GOAL_H, DEFAULT_STEPS_GOAL, formatSleep, neatForDay } from '../../utils/activitySleep';
import { sleepImpact } from '../../utils/sleepRecoveryImpact';

interface ActivitySleepCardProps {
  date: string;
  profile: UserProfile;
  weightKg: number;
  onToast: (message: string) => void;
}

const QUICK = [1000, 2500, 5000];

/** Pasos (NEAT) y sueño del día, con "Escanear pantalla del reloj ⌚". */
export function ActivitySleepCard({ date, profile, weightKg, onToast }: ActivitySleepCardProps) {
  const day = useDayActivity(date);
  const workouts = useLiveQuery(() => db.workoutLogs.where('date').equals(date).toArray(), [date]);
  const [stepsInput, setStepsInput] = useState('');
  const [sleepH, setSleepH] = useState('');
  const [sleepM, setSleepM] = useState('');
  const [scanOpen, setScanOpen] = useState(false);

  const steps = day?.steps?.steps ?? 0;
  const sleep = day?.sleep?.hours ?? null;
  const goal = profile.stepsGoal ?? DEFAULT_STEPS_GOAL;
  const sleepGoal = profile.sleepGoalHours ?? DEFAULT_SLEEP_GOAL_H;
  const pct = Math.min(100, Math.round((steps / goal) * 100));
  const neat = useMemo(() => neatForDay(steps, weightKg, workouts ?? [], profile.activityLevel), [steps, weightKg, workouts, profile.activityLevel]);
  const impact = sleep != null ? sleepImpact(sleep) : null;

  useEffect(() => {
    if (sleep == null) return;
    const total = Math.round(sleep * 60);
    setSleepH(String(Math.floor(total / 60)));
    setSleepM(String(total % 60));
  }, [sleep]);

  async function saveStepsManual() {
    const n = parseInt(stepsInput.replace(/\D/g, ''), 10);
    if (!Number.isFinite(n)) return onToast('Escribí la cantidad de pasos, por ejemplo 8500');
    const err = rangeError(n, 'steps');
    if (err) return onToast(err);
    await setSteps(date, n);
    setStepsInput('');
    onToast(`Pasos guardados: ${formatThousands(n)}`);
  }

  async function saveSleepManual() {
    const h = parseInt(sleepH || '0', 10);
    const m = parseInt(sleepM || '0', 10);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 20 || m < 0 || m > 59 || h + m === 0) return onToast('Revisá las horas y minutos de sueño');
    await setSleep(date, h + m / 60);
    onToast(`Sueño guardado: ${formatSleep(h + m / 60)}`);
  }

  return (
    <section className="card space-y-4 p-4" aria-label="Actividad y sueño">
      <h2 className="text-base font-bold text-cream">Actividad y sueño ⌚</h2>

      <button type="button" className="btn-primary w-full" onClick={() => setScanOpen(true)}>
        Escanear pantalla del {'reloj ⌚'}
      </button>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-cream">
            <Footprints size={16} className="text-accent" /> Pasos de hoy
          </p>
          <p className="text-sm tabular-nums text-creamMuted">
            <span className="font-bold text-cream">{formatThousands(steps)}</span> / {formatThousands(goal)}
          </p>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-surfaceHover" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Pasos hacia la meta">
          <div className="kc-bar h-full w-full rounded-full bg-golden" style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
        {steps > 0 && (
          <p className="text-xs leading-snug text-creamMuted tabular-nums">
            ≈ {neat.kcal} kcal de caminar (NEAT)
            {neat.workoutSteps > 0 && `, sin contar ${formatThousands(neat.workoutSteps)} pasos de entrenos ya cargados`}.{' '}
            {neat.extraKcal > 0 ? `+${neat.extraKcal} kcal por encima de tu nivel de actividad se suman a tu gasto.` : 'Ya están contempladas en tu nivel de actividad.'}
          </p>
        )}
        <div className="grid grid-cols-3 gap-2">
          {QUICK.map((q) => (
            <button key={q} type="button" className="btn-secondary min-h-[44px] px-1 text-sm" onClick={() => addSteps(date, q)}>
              +{formatThousands(q)}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            className="field min-w-0 flex-1"
            inputMode="numeric"
            placeholder="Pasos exactos"
            aria-label="Pasos exactos"
            value={stepsInput}
            onChange={(e) => setStepsInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveStepsManual()}
          />
          <button type="button" className="btn-secondary shrink-0" onClick={saveStepsManual} disabled={!stepsInput.trim()}>
            <Save size={16} /> Guardar
          </button>
        </div>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-cream">
            <Moon size={16} className="text-accent" /> Sueño de anoche
          </p>
          <p className="text-sm tabular-nums text-creamMuted">
            {sleep != null ? <span className="font-bold text-cream">{formatSleep(sleep)}</span> : 'Sin cargar'} · meta {String(sleepGoal).replace('.', ',')} h
          </p>
        </div>
        {impact && (
          <p className="text-xs font-semibold text-cream">
            {impact.emoji} {impact.label}
          </p>
        )}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="field-label">Horas</span>
            <input className="field w-full" inputMode="numeric" value={sleepH} onChange={(e) => setSleepH(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          </label>
          <label className="min-w-0 flex-1">
            <span className="field-label">Minutos</span>
            <input className="field w-full" inputMode="numeric" value={sleepM} onChange={(e) => setSleepM(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          </label>
          <button type="button" className="btn-secondary shrink-0" onClick={saveSleepManual} disabled={!sleepH && !sleepM}>
            <Save size={16} /> Guardar
          </button>
        </div>
      </div>

      <WatchScanSheet open={scanOpen} date={date} onClose={() => setScanOpen(false)} onSaved={onToast} />
    </section>
  );
}

/** Foto o captura del reloj → /api/parse-watch (Gemini con la clave del servidor) → confirmación editable. Sin internet o si falla: carga manual. */
function WatchScanSheet({ open, date, onClose, onSaved }: { open: boolean; date: string; onClose: () => void; onSaved: (m: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'pick' | 'loading' | 'confirm'>('pick');
  const [stepsTxt, setStepsTxt] = useState('');
  const [h, setH] = useState('');
  const [m, setM] = useState('');
  const [kgTxt, setKgTxt] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [engine, setEngine] = useState<'ia' | 'local' | null>(null);

  useEffect(() => {
    if (!open) return;
    setStepsTxt('');
    setH('');
    setM('');
    setKgTxt('');
    setEngine(null);
    if (navigator.onLine) {
      setNote(null);
      setStep('pick');
    } else {
      setNote('Sin conexión: cargá los datos a mano.');
      setEngine('local');
      setStep('confirm');
    }
  }, [open]);

  async function scan(file: File | undefined) {
    if (!file) return;
    setStep('loading');
    const r = await withUpdateHold('lectura del reloj', () => scanWatchImage(file));
    if (!r.ok) {
      setEngine('local');
      setNote(scanFailMessage(r.reason, r.detail));
      setStep('confirm');
      return;
    }
    const x = r.reading;
    setEngine('ia');
    if (x.steps != null) setStepsTxt(String(x.steps));
    if (x.sleepHours != null) {
      const total = Math.round(x.sleepHours * 60);
      setH(String(Math.floor(total / 60)));
      setM(String(total % 60));
    }
    if (x.weightKg != null) setKgTxt(String(x.weightKg).replace('.', ','));
    const parts = [x.steps != null && `${formatThousands(x.steps)} pasos`, x.sleepHours != null && `${formatSleep(x.sleepHours)} de sueño`, x.weightKg != null && `${String(x.weightKg).replace('.', ',')} kg`].filter(Boolean);
    const day = x.dateHint ? ` La pantalla dice: «${x.dateHint}»; fijate que sea de hoy.` : '';
    const doubt = x.confidence === 'low' ? ' La imagen no se ve del todo clara: revisá bien cada número.' : '';
    setNote(parts.length ? `Detectado: ${parts.join(', ')}. Revisá antes de guardar.${day}${doubt}` : 'No se detectaron pasos, sueño ni peso en la imagen. Cargalos a mano.');
    setStep('confirm');
  }

  async function save() {
    const steps = parseInt(stepsTxt.replace(/\D/g, ''), 10);
    const hh = parseInt(h || '0', 10);
    const mm = parseInt(m || '0', 10);
    const hasSleep = (h || m) && hh + mm > 0 && mm < 60 && hh <= 20;
    const kg = kgTxt ? Number(kgTxt.replace(',', '.')) : NaN;
    const hasKg = Number.isFinite(kg) && kg >= 25 && kg <= 350;
    if (kgTxt && !hasKg) return setNote('Revisá el peso: tiene que estar entre 25 y 350 kg.');
    if (!Number.isFinite(steps) && !hasSleep && !hasKg) return setNote('Cargá los pasos, el sueño o el peso.');
    const source = engine === 'ia' ? 'reloj' : 'manual';
    if (Number.isFinite(steps) && rangeError(steps, 'steps')) return setNote(rangeError(steps, 'steps'));
    if (Number.isFinite(steps)) await setSteps(date, steps, source);
    if (hasSleep) await setSleep(date, hh + mm / 60, source);
    if (hasKg) {
      const w = Math.round(kg * 10) / 10;
      const cur = await db.weightLogs.where('date').equals(date).first();
      if (cur?.id != null) await db.weightLogs.update(cur.id, { weightKg: w });
      else await db.weightLogs.add({ date, weightKg: w });
    }
    onSaved(
      [Number.isFinite(steps) && `${formatThousands(steps)} pasos`, hasSleep && `${formatSleep(hh + mm / 60)} de sueño`, hasKg && `${String(Math.round(kg * 10) / 10).replace('.', ',')} kg`]
        .filter(Boolean)
        .join(', ') + ' guardados',
    );
    onClose();
  }

  const footer =
    step === 'confirm' ? (
      <button type="button" className="btn-primary min-h-[52px] w-full" onClick={save}>
        <Save size={18} /> Guardar
      </button>
    ) : undefined;

  return (
    <BottomSheet open={open} title="Pantalla del reloj ⌚" onClose={onClose} footer={footer}>
      <div className="space-y-4">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void scan(f); }} aria-label="Foto del reloj" />
        {step === 'pick' && (
          <>
            <p className="text-sm text-creamMuted">Sacale una foto a la pantalla del reloj o la balanza, o elegí una captura de su app al final del día. KCALA lee los pasos, las horas de sueño y el peso.</p>
            <button type="button" className="btn-primary min-h-[56px] w-full" onClick={() => fileRef.current?.click()}>
              <Watch size={20} /> Foto o captura del reloj
            </button>
            <button type="button" className="btn-secondary min-h-[48px] w-full" onClick={() => { setEngine('local'); setStep('confirm'); }}>
              Cargar a mano
            </button>
          </>
        )}
        {step === 'loading' && (
          <p className="flex items-center justify-center gap-2 py-8 text-cream" role="status">
            <Loader2 size={20} className="animate-spin text-accent" /> Leyendo la pantalla…
          </p>
        )}
        {step === 'confirm' && (
          <>
            {engine === 'ia' && (
              <div className="flex justify-end">
                <EnginePill engine="ia" />
              </div>
            )}
            {note && <p className="rounded-xl bg-charcoal p-3 text-sm text-cream" role="status">{note}</p>}
            <label className="block">
              <span className="field-label">Pasos</span>
              <input className="field w-full" inputMode="numeric" value={stepsTxt} onChange={(e) => setStepsTxt(e.target.value.replace(/\D/g, ''))} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Sueño: horas</span>
                <input className="field w-full" inputMode="numeric" value={h} onChange={(e) => setH(e.target.value.replace(/\D/g, '').slice(0, 2))} />
              </label>
              <label>
                <span className="field-label">Minutos</span>
                <input className="field w-full" inputMode="numeric" value={m} onChange={(e) => setM(e.target.value.replace(/\D/g, '').slice(0, 2))} />
              </label>
            </div>
            <label className="block">
              <span className="field-label">Peso (kg)</span>
              <input className="field w-full" inputMode="decimal" placeholder="Ej: 72,4" value={kgTxt} onChange={(e) => setKgTxt(e.target.value.replace(/[^\d,.]/g, '').slice(0, 6))} />
            </label>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
