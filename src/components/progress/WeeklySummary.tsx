import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, Share2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { buildWeeklySummary, dayShort, dm, TREND_LABEL, weeklySummaryText, type RubroDays, type WeeklySummary } from '../../services/weeklySummary';
import type { NutritionistPlan } from '../../types/nutrition';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

/** "Resumen semanal 📅": últimos 7 días en pantalla y para mandar al médico o nutricionista. */
export function WeeklySummaryButton({ clinical, plan = null, kcalGoal = null }: { clinical: boolean; plan?: NutritionistPlan | null; kcalGoal?: number | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-secondary min-h-[52px] w-full text-base" onClick={() => setOpen(true)}>
        <CalendarDays size={20} /> Resumen semanal
      </button>
      {open && <WeeklySummarySheet clinical={clinical} plan={plan} kcalGoal={kcalGoal} onClose={() => setOpen(false)} />}
    </>
  );
}

async function shareOrCopy(title: string, text: string): Promise<string | null> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return null;
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return null;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'Resumen copiado: pegalo en WhatsApp.';
  } catch {
    // Último recurso (navegadores viejos): selección + copiar.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok ? 'Resumen copiado: pegalo en WhatsApp.' : 'No se pudo copiar. Mantené apretado el texto para copiarlo.';
  }
}

function WeeklySummarySheet({ clinical, plan, kcalGoal, onClose }: { clinical: boolean; plan: NutritionistPlan | null; kcalGoal: number | null; onClose: () => void }) {
  const today = toDateKey();
  const [status, setStatus] = useState<string | null>(null);
  const summary = useLiveQuery(async () => {
    const from = shiftDateKey(today, -6);
    const [entries, planDays, extras, water, meds, medLogs, wellbeing, steps, sleep, weights] = await Promise.all([
      clinical ? Promise.resolve([]) : db.entries.where('date').between(from, today, true, true).toArray(),
      db.planDays.where('date').between(from, today, true, true).toArray(),
      db.clinicalExtras.where('date').between(from, today, true, true).toArray(),
      db.waterLogs.where('date').between(from, today, true, true).toArray(),
      db.medications.toArray(),
      db.medicationLogs.where('date').between(from, today, true, true).toArray(),
      db.wellbeingLogs.where('date').between(from, today, true, true).toArray(),
      db.dailySteps.where('date').between(from, today, true, true).toArray(),
      db.dailySleep.where('date').between(from, today, true, true).toArray(),
      db.weightLogs.where('date').between(from, today, true, true).toArray(),
    ]);
    const now = new Date();
    return buildWeeklySummary({
      today,
      nowMin: now.getHours() * 60 + now.getMinutes(),
      clinical,
      entries,
      kcalGoal,
      plan,
      planDays,
      extras,
      water,
      meds,
      medLogs,
      wellbeing,
      steps,
      sleep,
      weights,
    });
  }, [today, clinical, plan, kcalGoal]);
  const text = summary ? weeklySummaryText(summary, { planName: clinical ? plan?.name : null }) : '';

  const footer = (
    <button
      type="button"
      className="btn-primary min-h-[52px] w-full text-base"
      disabled={!text}
      onClick={async () => setStatus(await shareOrCopy('Resumen semanal KCALA', text))}
    >
      <Share2 size={18} /> Compartir / Copiar resumen
    </button>
  );

  return (
    <BottomSheet open title="Resumen semanal" onClose={onClose} footer={footer}>
      {!summary ? (
        <p className="py-6 text-center text-creamMuted">Preparando…</p>
      ) : (
        <div className="space-y-4 text-base" data-testid="weekly-summary">
          <p className="text-sm text-creamMuted">
            Del {dm(summary.from)} al {dm(summary.to)} · sólo cuenta lo que registraste.
          </p>
          {summary.nutrition && <NutritionBlock s={summary} />}
          {summary.clinical && <ClinicalBlock s={summary} />}
          <MoodBlock s={summary} />
          <ActivityBlock s={summary} />
          {status && (
            <p role="status" className="text-center text-sm font-semibold text-golden">
              {status}
            </p>
          )}
        </div>
      )}
    </BottomSheet>
  );
}

const n = (x: number) => x.toLocaleString('es-AR');
const dec = (x: number) => x.toLocaleString('es-AR', { maximumFractionDigits: 1 });

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-surfaceHover p-3">
      <p className="text-xs font-semibold text-creamMuted">{label}</p>
      <p className="break-words text-lg font-bold text-cream tabular-nums">{value}</p>
      {detail && <p className="break-words text-xs text-creamMuted">{detail}</p>}
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-bold uppercase tracking-wide text-golden">{title}</h3>
      {children}
    </section>
  );
}

function NutritionBlock({ s }: { s: WeeklySummary }) {
  const x = s.nutrition!;
  if (!x.loggedDays) return <Block title="🍽️ Alimentación"><p className="text-sm text-creamMuted">Sin comidas registradas esta semana.</p></Block>;
  return (
    <Block title={`🍽️ Alimentación · promedio de ${x.loggedDays} ${x.loggedDays === 1 ? 'día' : 'días'}`}>
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Calorías por día" value={`${n(x.kcal)} kcal`} detail={x.kcalGoal ? `Objetivo ${n(Math.round(x.kcalGoal))}` : undefined} />
        <Tile label="Proteínas" value={`${dec(x.protein)} g`} />
        <Tile label="Carbohidratos" value={`${dec(x.carbs)} g`} />
        <Tile label="Grasas" value={`${dec(x.fat)} g`} />
        {x.sodiumMg != null && <Tile label="Sodio" value={`${n(x.sodiumMg)} mg`} />}
        {x.potassiumMg != null && <Tile label="Potasio" value={`${n(x.potassiumMg)} mg`} />}
        {s.waterAvgMl != null && <Tile label="Agua por día" value={`${n(s.waterAvgMl)} ml`} detail={`${s.waterDays} ${s.waterDays === 1 ? 'día' : 'días'} con registro`} />}
      </div>
    </Block>
  );
}

const rubroText = (r: RubroDays) => (r.days ? `${r.ok} de ${r.days} días` : 'Sin registros');

function ClinicalBlock({ s }: { s: WeeklySummary }) {
  const c = s.clinical!;
  const g = c.liquids.goal;
  return (
    <Block title="🩺 Dieta indicada">
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Sal/sodio dentro de lo indicado" value={rubroText(c.sodium)} detail={c.sodium.over ? `${c.sodium.over} con exceso` : undefined} />
        <Tile label="Potasio dentro de lo indicado" value={rubroText(c.potassium)} detail={c.potassium.over ? `${c.potassium.over} con exceso` : undefined} />
        <Tile
          label="Líquidos por día"
          value={c.liquids.avgMl != null ? `${n(c.liquids.avgMl)} ml` : 'Sin registros'}
          detail={g && c.liquids.days ? `${g.type === 'max' ? `Tope ${n(g.ml)} ml` : `Meta ${n(g.ml)} ml`}: ${c.liquids.metDays} de ${c.liquids.days} días` : undefined}
        />
        <Tile label="Medicación tomada" value={c.meds.pct == null ? 'Sin tomas' : `${c.meds.pct}%`} detail={c.meds.scheduled ? `${c.meds.taken} de ${c.meds.scheduled} tomas` : undefined} />
      </div>
    </Block>
  );
}

const MOOD_EMOJI = ['', '😞', '😕', '😐', '🙂', '😄'];

function MoodBlock({ s }: { s: WeeklySummary }) {
  const any = s.mood.some((m) => m.label);
  return (
    <Block title={`🧠 Ánimo y energía${s.moodTrend ? ` · ${TREND_LABEL[s.moodTrend]}` : ''}`}>
      {any ? (
        <ol className="grid grid-cols-7 gap-1" aria-label="Ánimo de cada día">
          {s.mood.map((m) => (
            <li key={m.date} className="flex min-w-0 flex-col items-center rounded-lg bg-surfaceHover py-1.5" title={m.label ?? 'Sin registro'}>
              <span className="text-xs font-semibold text-creamMuted">{dayShort(m.date)}</span>
              <span className="text-xl leading-tight" aria-label={m.label ?? 'Sin registro'}>
                {m.score ? MOOD_EMOJI[m.score] : '·'}
              </span>
              {m.energy && <span className="text-[10px] text-creamMuted">{m.energy}</span>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-creamMuted">Sin registros de ánimo esta semana.</p>
      )}
    </Block>
  );
}

function ActivityBlock({ s }: { s: WeeklySummary }) {
  if (s.stepsAvg == null && s.sleepAvg == null && !s.weight) return null;
  const w = s.weight;
  return (
    <Block title="🚶 Actividad, sueño y peso">
      <div className="grid grid-cols-2 gap-2">
        {s.stepsAvg != null && <Tile label="Pasos por día" value={n(s.stepsAvg)} detail={`${s.stepsDays} ${s.stepsDays === 1 ? 'día' : 'días'}`} />}
        {s.sleepAvg != null && <Tile label="Sueño por noche" value={`${dec(s.sleepAvg)} h`} detail={`${s.sleepDays} ${s.sleepDays === 1 ? 'noche' : 'noches'}`} />}
        {w && (
          <Tile
            label="Peso"
            value={`${dec(w.last)} kg`}
            detail={w.firstDate === w.lastDate ? dm(w.lastDate) : `${w.delta > 0 ? '+' : ''}${dec(w.delta)} kg desde el ${dm(w.firstDate)}`}
          />
        )}
      </div>
    </Block>
  );
}
