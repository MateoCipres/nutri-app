import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Scale, Target } from 'lucide-react';
import { db } from '../../db/database';
import type { GoalData } from '../../hooks/useGoalData';
import {
  calculateWeightRanges,
  parseLocaleNumber,
  projectGoalArrival,
  recommendedWeeklyRate,
  round1,
  type ArrivalProjection,
  type GoalResult,
} from '../../services/nutritionMath';
import type { UserProfile } from '../../types/nutrition';
import { formatLongDate } from '../progress/GoalDotsCalendar';

const kg = (n: number) => `${String(round1(n)).replace('.', ',')} kg`;
const num = (n: number) => String(n).replace('.', ',');

const SOURCES = [
  { label: 'Devine BJ (1974). Gentamicin therapy. Drug Intell Clin Pharm 8:650–655 — fórmula de peso ideal.', url: 'https://doi.org/10.1177/106002807400801104' },
  { label: 'OMS — Clasificación del IMC en adultos (rango saludable 18,5–24,9).', url: 'https://www.who.int/europe/news-room/fact-sheets/item/a-healthy-lifestyle---who-recommendations' },
  { label: 'Kouri EM et al. (1995). Fat-free mass index in users and nonusers of anabolic-androgenic steroids. Clin J Sport Med 5:223–228 — FFMI.', url: 'https://doi.org/10.1097/00042752-199510000-00003' },
  { label: 'Hall KD (2008). What is the required energy deficit per unit weight loss? Int J Obes 32:573–576 — ~7.700 kcal/kg.', url: 'https://doi.org/10.1038/sj.ijo.0803720' },
  { label: 'ISSN — Postura oficial: dietas y composición corporal (Aragon et al., 2017). Ritmo de cambio recomendado.', url: 'https://doi.org/10.1186/s12970-017-0174-y' },
];

function ProjectionRow({ title, subtitle, p }: { title: string; subtitle: string; p: ArrivalProjection | null }) {
  return (
    <div className="rounded-xl border border-line bg-charcoal p-3">
      <p className="text-sm font-semibold text-cream">{title}</p>
      <p className="text-xs text-creamMuted">{subtitle}</p>
      {!p ? (
        <p className="mt-1 text-sm text-creamMuted">Cargá comidas al menos 3 de los últimos 7 días para calcular tu ritmo real.</p>
      ) : p.status === 'reached' ? (
        <p className="mt-1 text-sm font-semibold text-golden">Ya estás en tu peso objetivo.</p>
      ) : p.status === 'on_track' ? (
        <>
          <p className="mt-1 text-xl font-extrabold text-golden tabular-nums">
            {p.days} días <span className="text-sm font-semibold text-cream">· {num(p.weeks!)} semanas · {num(p.months!)} meses</span>
          </p>
          <p className="text-sm text-cream">
            Llegada estimada: <span className="font-semibold">{formatLongDate(p.arrivalDate!)}</span>
          </p>
          <p className="text-xs text-creamMuted tabular-nums">
            {p.dailyDelta > 0 ? '+' : ''}
            {p.dailyDelta} kcal/día ≈ {p.kgPerWeek > 0 ? '+' : ''}
            {num(p.kgPerWeek)} kg/semana
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-[#D97706]">
          {p.status === 'no_delta'
            ? `Con un balance de ${p.dailyDelta} kcal/día tu peso se mantiene: no te acercás al objetivo.`
            : `Con ${p.dailyDelta > 0 ? '+' : ''}${p.dailyDelta} kcal/día vas en sentido contrario al objetivo.`}
        </p>
      )}
    </div>
  );
}

/** Calculadora de peso objetivo: peso ideal, rangos por contextura y tiempo estimado de llegada. */
export function GoalWeightPlannerCard({ profile, goals, goalData }: { profile: UserProfile; goals: GoalResult; goalData: GoalData }) {
  const [custom, setCustom] = useState('');
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const ranges = calculateWeightRanges(profile.heightCm, profile.sex);
  const current = goalData.currentWeightKg;
  const target = profile.targetWeightKg;

  async function chooseTarget(weight: number) {
    if (!(weight >= 30 && weight <= 250)) return setSaved('El peso objetivo tiene que estar entre 30 y 250 kg.');
    await db.profile.update(1, { targetWeightKg: round1(weight), goalStartDate: goalData.today, goalStartWeightKg: round1(current) });
    setCustom('');
    setSaved(`Objetivo guardado: ${kg(weight)}. La cuenta regresiva arranca hoy.`);
  }

  const plan = target != null ? projectGoalArrival({ currentWeightKg: current, targetWeightKg: target, dailyDelta: goalData.plannedDelta, today: goalData.today }) : null;
  const real =
    target != null && goalData.realDelta
      ? projectGoalArrival({ currentWeightKg: current, targetWeightKg: target, dailyDelta: goalData.realDelta.avgDelta, today: goalData.today })
      : null;

  const direction = target != null && target < current ? 'lose' : 'gain';
  const rate = recommendedWeeklyRate(current, direction);
  const planRate = plan ? Math.abs(plan.kgPerWeek) : 0;
  const rateWarning =
    plan?.status === 'on_track'
      ? planRate > rate.maxKg
        ? `Tu plan apunta a ${num(planRate)} kg/semana, por encima del ${num(rate.maxPct)}% de tu peso (${num(rate.maxKg)} kg/sem). ${
            direction === 'gain' ? 'Subir más rápido suele sumar más grasa que músculo.' : 'Bajar más rápido aumenta el riesgo de perder músculo.'
          }`
        : planRate < rate.minKg
          ? `Tu plan apunta a ${num(planRate)} kg/semana, por debajo del rango sugerido (${num(rate.minKg)}–${num(rate.maxKg)} kg/sem): vas a avanzar, pero lento.`
          : null
      : null;

  return (
    <section className="card space-y-4 p-4" aria-label="Peso objetivo">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold text-cream">
          <Scale size={20} className="text-golden" /> Peso objetivo
        </h2>
        <p className="text-sm text-creamMuted tabular-nums">
          Peso actual {kg(current)} · {profile.heightCm} cm
          {target != null && (
            <>
              {' '}
              · Objetivo <span className="font-semibold text-golden">{kg(target)}</span>
            </>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-charcoal p-3">
          <p className="text-xs text-creamMuted">Peso ideal (Devine)</p>
          <p className="text-lg font-bold text-cream tabular-nums">{kg(ranges.devine)}</p>
        </div>
        <div className="rounded-xl bg-charcoal p-3">
          <p className="text-xs text-creamMuted">Rango saludable OMS</p>
          <p className="text-lg font-bold text-cream tabular-nums">
            {num(ranges.healthyBmi.min)}–{kg(ranges.healthyBmi.max)}
          </p>
        </div>
      </div>

      <ul className="space-y-2">
        {ranges.ranges.map((r) => {
          const active = target != null && target >= r.min && target <= r.max;
          return (
            <li key={r.id} className={`rounded-2xl border p-3 ${active ? 'border-golden bg-golden/10' : 'border-line bg-surface'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-semibold text-cream">{r.label}</p>
                <p className="shrink-0 font-bold text-golden tabular-nums">
                  {num(r.min)}–{kg(r.max)}
                </p>
              </div>
              <p className="text-sm text-creamMuted">{r.description}</p>
              <p className="text-[11px] text-creamMuted">{r.basis}</p>
              <button type="button" className={`${active ? 'btn-secondary' : 'btn-primary'} mt-2 w-full whitespace-nowrap text-sm`} onClick={() => chooseTarget(r.suggested)}>
                {active ? <Check size={18} /> : <Target size={18} />} Elegir este objetivo ({kg(r.suggested)})
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex gap-2">
        <label className="min-w-0 flex-1">
          <span className="field-label">Peso objetivo personalizado</span>
          <span className="relative block">
            <input className="field pr-10 tabular-nums" inputMode="decimal" placeholder={target != null ? num(target) : 'Ej. 78'} value={custom} onChange={(e) => setCustom(e.target.value)} />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">kg</span>
          </span>
        </label>
        <button type="button" className="btn-primary mt-auto shrink-0" disabled={!(parseLocaleNumber(custom) > 0)} onClick={() => chooseTarget(parseLocaleNumber(custom))}>
          Guardar
        </button>
      </div>
      {saved && (
        <p className="text-sm text-golden" role="status">
          {saved}
        </p>
      )}

      {target != null && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-creamMuted">¿Cuánto tardo en llegar?</h3>
          <ProjectionRow
            title="Si cumplís tu plan"
            subtitle={`${goals.targetCalories} kcal/día vs. ${goals.tdee} kcal de mantenimiento`}
            p={plan}
          />
          <ProjectionRow
            title="A tu ritmo real"
            subtitle={goalData.realDelta ? `Promedio de tus últimos ${goalData.realDelta.days} días registrados` : 'Promedio de los últimos 7 días'}
            p={real}
          />
          {rateWarning && (
            <p className="flex gap-2 rounded-xl border border-[#D97706]/60 p-3 text-sm text-cream">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#D97706]" /> {rateWarning}
            </p>
          )}
          <p className="text-xs leading-snug text-creamMuted">
            Ritmo sugerido para {direction === 'gain' ? 'ganar masa (ISSN)' : 'definir'}: {num(rate.minPct)}–{num(rate.maxPct)}% de tu peso por semana ≈ {num(rate.minKg)}–
            {num(rate.maxKg)} kg/semana. Se estima con 7.700 kcal por kg; el resultado real varía según agua, glucógeno y adherencia.
          </p>
        </div>
      )}

      <div>
        <button
          type="button"
          aria-expanded={sourcesOpen}
          onClick={() => setSourcesOpen((v) => !v)}
          className="flex min-h-[44px] w-full items-center justify-between text-sm font-semibold text-golden"
        >
          Fuentes y supuestos
          <ChevronDown size={18} className={`transition ${sourcesOpen ? 'rotate-180' : ''}`} />
        </button>
        {sourcesOpen && (
          <div className="space-y-2 text-xs leading-snug text-creamMuted">
            <ul className="space-y-1.5">
              {SOURCES.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:text-cream">
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
            <p>
              Supuestos de la app: los rangos Tonificado y Musculoso combinan el FFMI con un % de grasa típico de cada perfil (
              {profile.sex === 'M' ? 'hombres: 12–15% y 13–17%' : 'mujeres: 20–24% y 21–25%'}). Son referencias, no metas obligatorias: el FFMI depende de tu genética y
              años de entrenamiento.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
