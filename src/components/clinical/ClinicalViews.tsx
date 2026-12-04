import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ClipboardList, Copy, Download, PencilLine, RefreshCw, Share2, Sparkles, Stethoscope, Dumbbell } from 'lucide-react';
import { db } from '../../db/database';
import { ideasFor } from '../../services/planGenerator';
import { FEELING_LABELS, buildClinicalSummary, dietCompliance, medicationCompliance } from '../../services/medications';
import { setAppMode } from '../../hooks/useClinical';
import { ClinicalDisclaimer } from './ClinicalDisclaimer';
import { CookingGuide, DishIngredients } from './CookingGuide';
import { WeightTrendChart } from '../progress/WeightTrendChart';
import type { NutritionistPlan, UserProfile } from '../../types/nutrition';
import { parseLocaleNumber } from '../../services/nutritionMath';
import { shiftDateKey, toDateKey } from '../../utils/helpers';

// ---------------------------------------------------------------------------
// Selector de modo (Perfil y bienvenida)
// ---------------------------------------------------------------------------

export function ModeSelectorCard({ profile, hasPlan, onNeedPlan }: { profile: UserProfile; hasPlan: boolean; onNeedPlan: () => void }) {
  const mode = profile.appMode ?? 'estandar';
  const choose = async (next: 'estandar' | 'recetada') => {
    if (next === mode) return;
    await setAppMode(next);
    if (next === 'recetada' && !hasPlan) onNeedPlan();
  };
  const options = [
    { id: 'estandar' as const, title: 'Estándar / Entrenamiento', desc: 'Calorías, macros, entrenos y suplementos.', Icon: Dumbbell },
    { id: 'recetada' as const, title: 'Dieta Recetada / Estricta 📋', desc: 'Seguí la indicación de tu médico o nutricionista y tu medicación.', Icon: Stethoscope },
  ];
  return (
    <section className="card space-y-3 p-4" aria-label="Modo de uso">
      <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Modo de uso</h2>
      <div className="space-y-2" role="radiogroup" aria-label="Modo de uso">
        {options.map(({ id, title, desc, Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mode === id}
            onClick={() => choose(id)}
            className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${mode === id ? 'border-golden bg-golden/10' : 'border-line bg-surfaceHover'}`}
          >
            <Icon size={22} className={mode === id ? 'shrink-0 text-golden' : 'shrink-0 text-creamMuted'} />
            <span className="min-w-0 flex-1">
              <span className="block font-bold text-cream">{title}</span>
              <span className="block text-xs text-creamMuted">{desc}</span>
            </span>
            <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${mode === id ? 'border-golden bg-golden' : 'border-line'}`} aria-hidden />
          </button>
        ))}
      </div>
      <p className="text-xs text-creamMuted">Podés cambiar de modo cuando quieras: tus comidas, entrenos y registros se conservan.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recetas / Ideas
// ---------------------------------------------------------------------------

export function RecipesIdeasView({ plan, onLoadPlan, onEditPlan }: { plan: NutritionistPlan | null; onLoadPlan: () => void; onEditPlan: () => void }) {
  const [salt, setSalt] = useState<Record<string, number>>({});
  if (!plan) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold text-cream">Recetas e ideas</h1>
        <section className="card space-y-3 p-4">
          <p className="text-sm text-creamMuted">Cuando cargues tu plan, acá vas a ver combinaciones que respetan tus gramos y tus alimentos prohibidos.</p>
          <button type="button" className="btn-primary w-full" onClick={onLoadPlan}>
            Cargar mi plan 📋
          </button>
        </section>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold text-cream">Recetas e ideas</h1>
      <section className="card space-y-2 p-4">
        <div className="flex items-start gap-2">
          <ClipboardList size={20} className="mt-0.5 shrink-0 text-golden" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-cream">{plan.name}</p>
            {plan.diagnosis && <p className="text-sm text-creamMuted">{plan.diagnosis}</p>}
            <p className="text-xs text-creamMuted">
              {plan.meals.length} comidas{plan.prohibited.length ? ` · ${plan.prohibited.length} alimentos prohibidos` : ''}
              {plan.noAddedSalt ? ' · sin sal agregada' : ''}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary text-sm" onClick={onEditPlan}>
            <PencilLine size={16} /> Ver / editar
          </button>
          <button type="button" className="btn-secondary text-sm" onClick={onLoadPlan}>
            Plan nuevo
          </button>
        </div>
      </section>
      {plan.meals.map((meal) => {
        const ideas = ideasFor(plan, meal, 3, salt[meal.id] ?? 0);
        return (
          <section key={meal.id} className="card p-4" aria-label={`Ideas para ${meal.label}`}>
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-base font-bold text-cream">{meal.label}</h2>
              <button
                type="button"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-golden"
                onClick={() => setSalt((s) => ({ ...s, [meal.id]: (s[meal.id] ?? 0) + 1 }))}
              >
                <RefreshCw size={16} /> Más ideas
              </button>
            </div>
            <ul className="mt-2 space-y-2">
              {ideas.map((d) => (
                <li key={d.name} className="rounded-xl bg-surfaceHover p-3">
                  <p className="flex items-start gap-1.5 font-semibold text-cream">
                    <Sparkles size={16} className="mt-0.5 shrink-0 text-golden" /> <span className="min-w-0 break-words">{d.name}</span>
                  </p>
                  {d.items.length > 0 ? (
                    <>
                      <DishIngredients dish={d} />
                      <CookingGuide plan={plan} dish={d} storageKey={`kcala-pasos-receta-${meal.id}-${d.seed}`} />
                    </>
                  ) : (
                    <p className="mt-1 text-sm text-creamMuted">Sin alimentos permitidos cargados para esta comida: completala en Ver / editar.</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <ClinicalDisclaimer />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Progreso Clínico
// ---------------------------------------------------------------------------

export function ClinicalProgressView({ plan, onToast }: { plan: NutritionistPlan | null; onToast: (m: string) => void }) {
  const today = toDateKey();
  const [range, setRange] = useState<7 | 15>(7);
  const from = shiftDateKey(today, -(range - 1));
  const data = useLiveQuery(async () => {
    const [planDays, meds, medLogs, weights, wellbeing] = await Promise.all([
      db.planDays.where('date').between(shiftDateKey(today, -14), today, true, true).toArray(),
      db.medications.toArray(),
      db.medicationLogs.where('date').between(shiftDateKey(today, -14), today, true, true).toArray(),
      db.weightLogs.orderBy('date').toArray(),
      db.wellbeingLogs.where('date').between(shiftDateKey(today, -14), today, true, true).toArray(),
    ]);
    return { planDays, meds, medLogs, weights, wellbeing };
  }, [today]);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const summary = useMemo(
    () => (data ? buildClinicalSummary({ days: range, today, nowMin, plan, ...data }) : ''),
    [data, range, today, nowMin, plan],
  );
  if (!data) return null;
  const diet = dietCompliance(data.planDays, from, today);
  const meds = medicationCompliance(data.meds, data.medLogs, from, today, today, nowMin);
  const wb = data.wellbeing.filter((w) => w.date >= from).sort((a, b) => b.date.localeCompare(a.date));

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: 'Resumen KCALA', text: summary });
      else {
        await navigator.clipboard.writeText(summary);
        onToast('Resumen copiado: pegalo en WhatsApp o en un mail');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') onToast('No se pudo compartir. Probá con "Copiar".');
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(summary);
      onToast('Resumen copiado');
    } catch {
      onToast('No se pudo copiar.');
    }
  }
  function download() {
    const url = URL.createObjectURL(new File([summary], `kcala-resumen-${today}.txt`, { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `kcala-resumen-${today}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold text-cream">Progreso clínico</h1>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1" role="tablist" aria-label="Período">
        {([7, 15] as const).map((d) => (
          <button key={d} type="button" role="tab" aria-selected={range === d} onClick={() => setRange(d)} className={`min-h-[44px] rounded-lg text-sm font-bold ${range === d ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}>
            Últimos {d} días
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Cumplimiento de la dieta" pct={diet.pct} detail={diet.total ? `${diet.eaten} de ${diet.total} comidas` : 'Sin menús todavía'} />
        <Stat label="Cumplimiento de la medicación" pct={meds.pct} detail={meds.scheduled ? `${meds.taken} de ${meds.scheduled} tomas` : 'Sin tomas programadas'} />
      </div>
      <WeightSection weights={data.weights} today={today} />
      <section className="card space-y-2 p-4" aria-label="Bienestar">
        <h2 className="text-base font-bold text-cream">Bienestar</h2>
        {wb.length === 0 ? (
          <p className="text-sm text-creamMuted">Sin registros en el período. Marcalo cada día desde Hoy.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {wb.map((w) => (
              <li key={w.id} className="py-2">
                <span className="font-semibold text-cream tabular-nums">{w.date.split('-').reverse().slice(0, 2).join('/')}</span>
                <span className="text-creamMuted"> · {FEELING_LABELS[w.feeling]}</span>
                {w.note && <p className="text-creamMuted">{w.note}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card space-y-3 p-4" aria-label="Resumen para el profesional">
        <h2 className="text-base font-bold text-cream">Compartir / Exportar Resumen para el Médico o Nutricionista 📋</h2>
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-charcoal p-3 font-sans text-xs leading-relaxed text-creamMuted">{summary}</pre>
        <button type="button" className="btn-primary w-full" onClick={share}>
          <Share2 size={18} /> Compartir resumen de {range} días
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary" onClick={copy}>
            <Copy size={16} /> Copiar
          </button>
          <button type="button" className="btn-secondary" onClick={download}>
            <Download size={16} /> Descargar
          </button>
        </div>
      </section>
      <ClinicalDisclaimer />
    </div>
  );
}

function Stat({ label, pct, detail }: { label: string; pct: number | null; detail: string }) {
  return (
    <section className="card p-3" aria-label={label}>
      <p className="text-xs font-semibold leading-tight text-creamMuted">{label}</p>
      <p className="mt-1 text-[28px] font-extrabold leading-none text-cream tabular-nums">{pct == null ? '—' : `${pct}%`}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surfaceHover" aria-hidden>
        <div className="h-full rounded-full bg-golden" style={{ width: `${pct ?? 0}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-creamMuted tabular-nums">{detail}</p>
    </section>
  );
}

function WeightSection({ weights, today }: { weights: { id?: number; date: string; weightKg: number }[]; today: string }) {
  const [text, setText] = useState('');
  const todayLog = weights.find((w) => w.date === today);
  const save = async () => {
    const kg = parseLocaleNumber(text);
    if (!(kg >= 25 && kg <= 350)) return;
    await db.transaction('rw', db.weightLogs, async () => {
      const cur = await db.weightLogs.where('date').equals(today).first();
      if (cur?.id != null) await db.weightLogs.update(cur.id, { weightKg: Math.round(kg * 10) / 10 });
      else await db.weightLogs.add({ date: today, weightKg: Math.round(kg * 10) / 10 });
    });
    setText('');
  };
  return (
    <section className="card space-y-3 p-4" aria-label="Peso">
      <h2 className="text-base font-bold text-cream">Peso</h2>
      <div className="flex gap-2">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">Peso de hoy en kg</span>
          <input className="field pr-10 tabular-nums" inputMode="decimal" placeholder={todayLog ? `Hoy: ${String(todayLog.weightKg).replace('.', ',')}` : 'Peso de hoy'} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">kg</span>
        </label>
        <button type="button" className="btn-primary shrink-0" disabled={!text.trim()} onClick={save}>
          Guardar
        </button>
      </div>
      {weights.length >= 2 ? <WeightTrendChart logs={weights} /> : <p className="text-sm text-creamMuted">Con 2 pesajes vas a ver la evolución.</p>}
    </section>
  );
}
