import { dayBalance, dayItems, type RubroLevel } from './dayBalance';
import { eatenDishLiquidsMl } from './clinicalTools';
import { fluidGoal } from './foodGuide';
import { FEELING_LABELS, medicationCompliance } from './medications';
import { shiftDateKey } from '../utils/helpers';
import type { ClinicalExtra, DailySleep, DailySteps, MealEntry, Medication, MedicationLog, NutritionistPlan, PlanDay, WaterLog, WeightLog, WellbeingLog } from '../types/nutrition';

/**
 * Resumen semanal (últimos 7 días) para la pantalla y para mandar por WhatsApp al médico o al nutricionista.
 * Sólo cuenta lo registrado: los días sin datos no bajan los promedios y nada se estima ni se inventa.
 */

export interface WeeklyInput {
  today: string;
  nowMin: number;
  clinical: boolean;
  entries: MealEntry[];
  kcalGoal?: number | null;
  plan: NutritionistPlan | null;
  planDays: PlanDay[];
  extras: ClinicalExtra[];
  water: WaterLog[];
  meds: Medication[];
  medLogs: MedicationLog[];
  wellbeing: WellbeingLog[];
  steps: DailySteps[];
  sleep: DailySleep[];
  weights: WeightLog[];
}

export interface DayMood {
  date: string;
  /** 1 (mal) a 5 (muy bien); null sin registro. */
  score: number | null;
  label: string | null;
  energy: string | null;
}

export interface RubroDays {
  ok: number;
  over: number;
  days: number;
}

export interface WeeklySummary {
  from: string;
  to: string;
  nutrition: { loggedDays: number; kcal: number; protein: number; carbs: number; fat: number; kcalGoal: number | null; sodiumMg: number | null; potassiumMg: number | null } | null;
  clinical: {
    loggedDays: number;
    sodium: RubroDays;
    potassium: RubroDays;
    liquids: { goal: { type: 'min' | 'max'; ml: number } | null; avgMl: number | null; metDays: number; days: number };
    meds: { pct: number | null; taken: number; scheduled: number };
  } | null;
  waterAvgMl: number | null;
  waterDays: number;
  mood: DayMood[];
  moodTrend: 'mejora' | 'empeora' | 'estable' | null;
  stepsAvg: number | null;
  stepsDays: number;
  sleepAvg: number | null;
  sleepDays: number;
  weight: { first: number; last: number; delta: number; firstDate: string; lastDate: string } | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

const MOOD_SCORE: Record<string, number> = { 'muy bien': 5, bien: 4, normal: 3, regular: 2, mal: 1 };
const FEELING_SCORE: Record<WellbeingLog['feeling'], number> = { bien: 4, cansancio: 2, molestia: 2 };

/** Ánimo del día: la etiqueta "Ánimo: X" (voz con IA) manda; si no, lo que eligió en "Cómo me siento". */
export function moodOfDay(logs: WellbeingLog[]): Omit<DayMood, 'date'> {
  if (!logs.length) return { score: null, label: null, energy: null };
  const last = [...logs].sort((a, b) => a.createdAt - b.createdAt).at(-1)!;
  const tags = logs.flatMap((l) => l.moods ?? []);
  const moodTag = [...tags].reverse().find((t) => /^Ánimo:/i.test(t));
  const energyTag = [...tags].reverse().find((t) => /^Energía:/i.test(t));
  const moodWord = moodTag?.replace(/^Ánimo:\s*/i, '').trim();
  const score = (moodWord && MOOD_SCORE[moodWord.toLowerCase()]) || FEELING_SCORE[last.feeling];
  return { score, label: moodWord || FEELING_LABELS[last.feeling], energy: energyTag ? energyTag.replace(/^Energía:\s*/i, '').trim() : null };
}

const okLevel = (l: RubroLevel | undefined) => l === 'ok' || l === 'full';

export function buildWeeklySummary(i: WeeklyInput): WeeklySummary {
  const to = i.today;
  const from = shiftDateKey(to, -6);
  const dates = Array.from({ length: 7 }, (_, k) => shiftDateKey(from, k));

  // Agua y líquidos sin calorías (los dos modos).
  const waterByDay = new Map<string, number>();
  for (const w of i.water) if (inRange(w.date, from, to)) waterByDay.set(w.date, (waterByDay.get(w.date) ?? 0) + w.ml);

  // Modo Normal: promedios de los días con comidas registradas.
  let nutrition: WeeklySummary['nutrition'] = null;
  if (!i.clinical) {
    const byDay = new Map<string, MealEntry[]>();
    for (const e of i.entries) if (inRange(e.date, from, to)) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
    const days = [...byDay.values()];
    const sum = (list: MealEntry[], k: 'calories' | 'protein' | 'carbs' | 'fat') => list.reduce((a, e) => a + (e[k] ?? 0), 0);
    const mineral = (k: 'sodiumMg' | 'potassiumMg') => {
      const vals = days.filter((l) => l.some((e) => e[k] != null)).map((l) => l.reduce((a, e) => a + (e[k] ?? 0), 0));
      const v = avg(vals);
      return v == null ? null : Math.round(v);
    };
    nutrition = {
      loggedDays: days.length,
      kcal: Math.round(avg(days.map((l) => sum(l, 'calories'))) ?? 0),
      protein: r1(avg(days.map((l) => sum(l, 'protein'))) ?? 0),
      carbs: r1(avg(days.map((l) => sum(l, 'carbs'))) ?? 0),
      fat: r1(avg(days.map((l) => sum(l, 'fat'))) ?? 0),
      kcalGoal: i.kcalGoal ?? null,
      sodiumMg: mineral('sodiumMg'),
      potassiumMg: mineral('potassiumMg'),
    };
  }

  // Dieta Recetada: sal/sodio, potasio y líquidos contra lo indicado, día por día; medicación.
  let clinical: WeeklySummary['clinical'] = null;
  if (i.clinical) {
    const sodium: RubroDays = { ok: 0, over: 0, days: 0 };
    const potassium: RubroDays = { ok: 0, over: 0, days: 0 };
    const goal = i.plan ? fluidGoal(i.plan) : null;
    const fluids: number[] = [];
    let metDays = 0;
    let loggedDays = 0;
    for (const d of dates) {
      const day = i.planDays.find((p) => p.date === d && (!i.plan || p.planId === i.plan.id));
      const ex = i.extras.filter((e) => e.date === d);
      const dishes = day?.dishes ?? [];
      const ate = dishes.some((x) => x.eatenAt) || ex.some((e) => !e.planned);
      const fluidsMl = (waterByDay.get(d) ?? 0) + eatenDishLiquidsMl(dishes);
      if (fluidsMl > 0) {
        fluids.push(fluidsMl);
        if (goal && (goal.type === 'max' ? fluidsMl <= goal.ml : fluidsMl >= goal.ml)) metDays++;
      }
      if (!ate || !i.plan) continue;
      loggedDays++;
      const b = dayBalance(i.plan, dayItems(i.plan, dishes, ex), { scope: 'comido', fluidsMl });
      for (const [id, acc] of [['sal', sodium], ['potasio', potassium]] as const) {
        const r = b.rubros.find((x) => x.id === id);
        if (!r) continue;
        acc.days++;
        if (okLevel(r.level)) acc.ok++;
        else acc.over++;
      }
    }
    const a = avg(fluids);
    const m = medicationCompliance(i.meds, i.medLogs, from, to, i.today, i.nowMin);
    clinical = {
      loggedDays,
      sodium,
      potassium,
      liquids: { goal, avgMl: a == null ? null : Math.round(a), metDays, days: fluids.length },
      meds: { pct: m.pct, taken: m.taken, scheduled: m.scheduled },
    };
  }

  // Ánimo y energía, día por día, y la tendencia (primera mitad vs. segunda mitad de los días con registro).
  const mood: DayMood[] = dates.map((date) => ({ date, ...moodOfDay(i.wellbeing.filter((w) => w.date === date)) }));
  const scored = mood.filter((x) => x.score != null).map((x) => x.score!);
  let moodTrend: WeeklySummary['moodTrend'] = null;
  if (scored.length >= 3) {
    const half = Math.floor(scored.length / 2);
    const diff = (avg(scored.slice(-half)) ?? 0) - (avg(scored.slice(0, half)) ?? 0);
    moodTrend = diff >= 0.5 ? 'mejora' : diff <= -0.5 ? 'empeora' : 'estable';
  }

  const st = i.steps.filter((x) => inRange(x.date, from, to));
  const sl = i.sleep.filter((x) => inRange(x.date, from, to));
  const w = i.weights.filter((x) => inRange(x.date, from, to)).sort((a, b) => a.date.localeCompare(b.date));
  const water = [...waterByDay.values()];
  const wAvg = avg(water);
  const stAvg = avg(st.map((x) => x.steps));
  const slAvg = avg(sl.map((x) => x.hours));

  return {
    from,
    to,
    nutrition,
    clinical,
    waterAvgMl: wAvg == null ? null : Math.round(wAvg),
    waterDays: water.length,
    mood,
    moodTrend,
    stepsAvg: stAvg == null ? null : Math.round(stAvg),
    stepsDays: st.length,
    sleepAvg: slAvg == null ? null : Math.round(slAvg * 10) / 10,
    sleepDays: sl.length,
    weight: w.length ? { first: w[0].weightKg, last: w.at(-1)!.weightKg, delta: r1(w.at(-1)!.weightKg - w[0].weightKg), firstDate: w[0].date, lastDate: w.at(-1)!.date } : null,
  };
}

// ---------------------------------------------------------------------------
// Texto para compartir
// ---------------------------------------------------------------------------

export const dm = (key: string) => key.split('-').reverse().slice(0, 2).join('/');
const n = (x: number) => x.toLocaleString('es-AR');
const dec = (x: number) => x.toLocaleString('es-AR', { maximumFractionDigits: 1 });
const DAY_LETTER = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];
export const dayShort = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return DAY_LETTER[new Date(y, m - 1, d).getDay()];
};
export const TREND_LABEL = { mejora: 'mejorando', empeora: 'empeorando', estable: 'estable' } as const;

/** Informe en texto plano, listo para WhatsApp. */
export function weeklySummaryText(s: WeeklySummary, opts: { planName?: string | null } = {}): string {
  const L: string[] = [];
  L.push(`Resumen semanal KCALA (${dm(s.from)} al ${dm(s.to)})`);
  if (opts.planName) L.push(`Plan: ${opts.planName}`);
  L.push('');
  if (s.nutrition) {
    const x = s.nutrition;
    if (x.loggedDays) {
      L.push(`Alimentación (promedio de ${x.loggedDays} ${x.loggedDays === 1 ? 'día registrado' : 'días registrados'}):`);
      L.push(`• Calorías: ${n(x.kcal)} kcal/día${x.kcalGoal ? ` (objetivo ${n(Math.round(x.kcalGoal))})` : ''}`);
      L.push(`• Proteínas ${dec(x.protein)} g · Carbohidratos ${dec(x.carbs)} g · Grasas ${dec(x.fat)} g`);
      if (x.sodiumMg != null) L.push(`• Sodio: ${n(x.sodiumMg)} mg/día`);
      if (x.potassiumMg != null) L.push(`• Potasio: ${n(x.potassiumMg)} mg/día`);
    } else L.push('Alimentación: sin comidas registradas en la semana.');
  }
  if (s.clinical) {
    const c = s.clinical;
    const rub = (label: string, r: RubroDays) => (r.days ? `• ${label}: ${r.ok} de ${r.days} días dentro de lo indicado${r.over ? ` (${r.over} con exceso)` : ''}` : `• ${label}: sin comidas registradas`);
    L.push(`Dieta indicada (${c.loggedDays} ${c.loggedDays === 1 ? 'día' : 'días'} con comidas registradas):`);
    L.push(rub('Sal/sodio', c.sodium));
    L.push(rub('Potasio', c.potassium));
    if (c.liquids.days) {
      const g = c.liquids.goal;
      L.push(
        `• Líquidos: ${n(c.liquids.avgMl ?? 0)} ml/día en promedio${g ? ` · ${g.type === 'max' ? `tope ${n(g.ml)} ml` : `meta mínima ${n(g.ml)} ml`}: cumplido ${c.liquids.metDays} de ${c.liquids.days} días` : ''}`,
      );
    } else L.push('• Líquidos: sin registros');
    L.push(`• Medicación: ${c.meds.pct == null ? 'sin tomas programadas' : `${c.meds.pct}% de las tomas (${c.meds.taken} de ${c.meds.scheduled})`}`);
  } else if (s.waterAvgMl != null) L.push(`• Agua: ${n(s.waterAvgMl)} ml/día (${s.waterDays} ${s.waterDays === 1 ? 'día' : 'días'} con registro)`);
  L.push('');
  const moods = s.mood.filter((m) => m.label);
  if (moods.length) {
    L.push(`Ánimo y energía${s.moodTrend ? ` (tendencia: ${TREND_LABEL[s.moodTrend]})` : ''}:`);
    for (const m of moods) L.push(`• ${dayShort(m.date)} ${dm(m.date)}: ${m.label}${m.energy ? ` · energía ${m.energy}` : ''}`);
  } else L.push('Ánimo: sin registros en la semana.');
  const act: string[] = [];
  if (s.stepsAvg != null) act.push(`Pasos: ${n(s.stepsAvg)}/día (${s.stepsDays} ${s.stepsDays === 1 ? 'día' : 'días'})`);
  if (s.sleepAvg != null) act.push(`Sueño: ${dec(s.sleepAvg)} h/noche (${s.sleepDays} ${s.sleepDays === 1 ? 'noche' : 'noches'})`);
  if (s.weight) {
    const w = s.weight;
    act.push(
      w.firstDate === w.lastDate
        ? `Peso: ${dec(w.last)} kg (${dm(w.lastDate)})`
        : `Peso: ${dec(w.first)} → ${dec(w.last)} kg (${w.delta > 0 ? '+' : ''}${dec(w.delta)} kg entre ${dm(w.firstDate)} y ${dm(w.lastDate)})`,
    );
  }
  if (act.length) {
    L.push('');
    for (const a of act) L.push(`• ${a}`);
  }
  L.push('');
  L.push('Datos registrados por el paciente en KCALA. No reemplaza la consulta profesional.');
  return L.join('\n');
}
