import { resolveGeminiApiKey } from '../../db/seedData';
import { ActivityGoalsCard, CalorieCyclingCard, OutOfHomeDaysCard, ReadingSizeCard } from './PreferenceCards';
import { ModeSelectorCard } from '../clinical/ClinicalViews';
import { MedicationManager } from '../clinical/Medication';
import { ClipboardList, Inbox, PencilLine } from 'lucide-react';
import { ReminderSettingsCard } from './ReminderSettingsCard';
import { BackupSection } from './BackupSection';
import { AboutKcalaCard } from './AboutKcalaCard';
import { ClinicalShareActions } from '../clinical/ClinicalShare';
import { DoctorSummaryButton, ShoppingListButton } from '../clinical/ClinicalTools';
import { APP_VERSION_LABEL, BUILD_LABEL } from '../../services/appVersion';
import { fluidGoal } from '../../services/foodGuide';
import { useEffect, useState } from 'react';
import { Eye, EyeOff, Save } from 'lucide-react';
import { db } from '../../db/database';
import { calculateGoalsFromProfile, parseLocaleNumber, type GoalResult } from '../../services/nutritionMath';
import { useGoalData } from '../../hooks/useGoalData';
import { GoalDotsCalendar } from '../progress/GoalDotsCalendar';
import { GoalWeightPlannerCard } from './GoalWeightPlannerCard';
import { ACTIVITY_LEVELS, DEFAULT_WATER_GOAL_ML, type ActivityLevel, type GoalType, type NutritionistPlan, type UserProfile } from '../../types/nutrition';

interface ProfileGoalsViewProps {
  goals: GoalResult;
  profile: UserProfile;
  /** Plan activo del modo Dieta Recetada. */
  plan?: NutritionistPlan | null;
  /** Abrir el alta de un medicamento (pedido desde Hoy; se consume con onMedsOpened). */
  openNewMed?: boolean;
  onMedsOpened?: () => void;
  onPlanWizard?: (initial: NutritionistPlan | null) => void;
  /** Recibir un plan nuevo de un familiar (QR, código o archivo). */
  onReceivePlan?: () => void;
}

const GOALS: { id: GoalType; label: string }[] = [
  { id: 'deficit', label: 'Déficit' },
  { id: 'mantenimiento', label: 'Mantenimiento' },
  { id: 'superavit', label: 'Superávit' },
];

export function ProfileGoalsView({ profile, goals, plan = null, openNewMed = false, onMedsOpened, onPlanWizard, onReceivePlan }: ProfileGoalsViewProps) {
  const clinical = profile.appMode === 'recetada';
  const modeCard = <ModeSelectorCard profile={profile} hasPlan={!!plan} onNeedPlan={() => onPlanWizard?.(null)} />;
  const goalData = useGoalData(profile, goals);
  const [weight, setWeight] = useState(String(profile.weightKg));
  const [height, setHeight] = useState(String(profile.heightCm));
  const [age, setAge] = useState(String(profile.age));
  const [sex, setSex] = useState(profile.sex);
  const [activity, setActivity] = useState<ActivityLevel>(profile.activityLevel);
  const [goalType, setGoalType] = useState<GoalType>(profile.goalType);
  const [manual, setManual] = useState(profile.manualOverride);
  const [tKcal, setTKcal] = useState(String(profile.targetCalories));
  const [tProt, setTProt] = useState(String(profile.targetProtein));
  const [tCarbs, setTCarbs] = useState(String(profile.targetCarbs));
  const [tFat, setTFat] = useState(String(profile.targetFat));
  const [apiKey, setApiKey] = useState(profile.geminiApiKey ?? '');
  const [waterL, setWaterL] = useState(String((profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML) / 1000));
  const [showKey, setShowKey] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Si el perfil cambia desde afuera (p. ej. al importar un respaldo), refrescar el formulario.
  useEffect(() => {
    setWeight(String(profile.weightKg));
    setHeight(String(profile.heightCm));
    setAge(String(profile.age));
    setSex(profile.sex);
    setActivity(profile.activityLevel);
    setGoalType(profile.goalType);
    setManual(profile.manualOverride);
    setTKcal(String(profile.targetCalories));
    setTProt(String(profile.targetProtein));
    setTCarbs(String(profile.targetCarbs));
    setTFat(String(profile.targetFat));
    setApiKey(profile.geminiApiKey ?? '');
    setWaterL(String((profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML) / 1000));
  }, [profile]);

  const body = {
    weightKg: parseLocaleNumber(weight),
    heightCm: parseLocaleNumber(height),
    age: parseLocaleNumber(age),
    sex,
    activityLevel: activity,
    goalType,
  };
  const bodyValid = body.weightKg > 0 && body.heightCm > 0 && body.age > 0;
  const calc = bodyValid ? calculateGoalsFromProfile(body) : null;

  async function handleSave() {
    if (!calc) return setMessage('Revisá peso, altura y edad: tienen que ser mayores a 0.');
    const manualTargets = {
      targetCalories: Math.round(parseLocaleNumber(tKcal)),
      targetProtein: Math.round(parseLocaleNumber(tProt)),
      targetCarbs: Math.round(parseLocaleNumber(tCarbs)),
      targetFat: Math.round(parseLocaleNumber(tFat)),
    };
    if (manual && Object.values(manualTargets).some((v) => !(v > 0))) {
      return setMessage('Las metas manuales tienen que ser números mayores a 0.');
    }
    const waterGoal = parseLocaleNumber(waterL);
    if (!(waterGoal > 0 && waterGoal <= 10)) return setMessage('La meta de agua tiene que estar entre 0.1 y 10 litros.');
    const targets = manual
      ? manualTargets
      : { targetCalories: calc.targetCalories, targetProtein: calc.targetProtein, targetCarbs: calc.targetCarbs, targetFat: calc.targetFat };
    // Conserva los campos que este formulario no edita (peso objetivo, fecha de inicio, etc.).
    await db.profile.put({
      ...profile,
      id: 1,
      ...body,
      ...targets,
      manualOverride: manual,
      geminiApiKey: apiKey.trim() || undefined,
      waterGoalMl: Math.round(waterGoal * 1000),
    });
    setMessage('Perfil guardado.');
  }

  const numInput = (label: string, value: string, set: (v: string) => void, suffix: string, disabled = false) => (
    <label className="block">
      <span className="field-label">{label}</span>
      <span className="relative block">
        <input
          inputMode="decimal"
          disabled={disabled}
          className="field pr-12 tabular-nums disabled:opacity-60"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">{suffix}</span>
      </span>
    </label>
  );

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold text-cream">{clinical ? 'Perfil' : 'Metas y perfil'}</h1>

      {clinical && (
        <>
          {modeCard}
          <section className="card space-y-3 p-4" aria-label="Dieta Recetada: mi plan">
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-creamMuted">
              <ClipboardList size={16} className="text-accent" /> Dieta Recetada · Mi plan
            </h2>
            {plan ? (
              <>
                <p className="font-bold text-cream">{plan.name}</p>
                <p className="text-xs text-creamMuted">
                  {plan.meals.length} comidas · {plan.prohibited.length} prohibidos{fluidGoal(plan) ? ` · líquidos ${fluidGoal(plan)!.type === 'min' ? 'mín.' : 'máx.'} ${fluidGoal(plan)!.ml} ml` : ''}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary text-sm" onClick={() => onPlanWizard?.(plan)}>
                    <PencilLine size={16} /> Ver / editar
                  </button>
                  <button type="button" className="btn-secondary text-sm" onClick={() => onPlanWizard?.(null)}>
                    Plan nuevo
                  </button>
                </div>
                <ShoppingListButton plan={plan} />
                <DoctorSummaryButton plan={plan} />
                <ClinicalShareActions plan={plan} />
                {onReceivePlan && (
                  <button type="button" className="btn-secondary min-h-[48px] w-full" onClick={onReceivePlan}>
                    <Inbox size={18} /> Recibir plan de un familiar
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="button" className="btn-primary w-full" onClick={() => onPlanWizard?.(null)}>
                  Cargar mi plan 📋
                </button>
                {onReceivePlan && (
                  <button type="button" className="btn-secondary min-h-[48px] w-full" onClick={onReceivePlan}>
                    <Inbox size={18} /> Recibir plan de un familiar
                  </button>
                )}
              </>
            )}
          </section>
          <MedicationManager autoOpen={openNewMed} onAutoOpened={onMedsOpened} apiKey={resolveGeminiApiKey(profile)} />
        </>
      )}

      {!clinical && profile.targetWeightKg != null && <GoalDotsCalendar profile={profile} goals={goals} goalData={goalData} />}

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Datos físicos</h2>
        <div className="grid grid-cols-3 gap-2">
          {numInput('Peso', weight, setWeight, 'kg')}
          {numInput('Altura', height, setHeight, 'cm')}
          {numInput('Edad', age, setAge, 'años')}
        </div>
        <div>
          <span className="field-label">Sexo</span>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-charcoal p-1">
            {(['M', 'F'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={sex === s}
                onClick={() => setSex(s)}
                className={`min-h-[44px] rounded-lg text-sm font-bold ${sex === s ? 'bg-golden text-ink' : 'text-creamMuted'}`}
              >
                {s === 'M' ? 'Hombre' : 'Mujer'}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="field-label">Actividad</span>
          <select className="field" value={activity} onChange={(e) => setActivity(Number(e.target.value) as ActivityLevel)}>
            {ACTIVITY_LEVELS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label} — {a.hint}
              </option>
            ))}
          </select>
        </label>
      </section>

      {!clinical && (
        <>
      <GoalWeightPlannerCard profile={profile} goals={goals} goalData={goalData} />

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Objetivo</h2>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-charcoal p-1">
          {GOALS.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={goalType === g.id}
              onClick={() => setGoalType(g.id)}
              className={`min-h-[44px] rounded-lg text-xs font-bold sm:text-sm ${goalType === g.id ? 'bg-golden text-ink' : 'text-creamMuted'}`}
            >
              {g.label}
            </button>
          ))}
        </div>
        {calc && (
          <p className="text-sm text-creamMuted tabular-nums">
            TMB: <span className="font-bold text-cream">{calc.tmb}</span> kcal · Mantenimiento:{' '}
            <span className="font-bold text-cream">{calc.tdee}</span> kcal
          </p>
        )}

        <label className="flex min-h-[44px] items-center justify-between gap-3">
          <span className="text-sm font-semibold text-cream">Fijar metas a mano</span>
          <input type="checkbox" className="h-6 w-6 accent-golden" checked={manual} onChange={(e) => setManual(e.target.checked)} />
        </label>

        <div className="grid grid-cols-2 gap-2">
          {numInput('Calorías', manual ? tKcal : String(calc?.targetCalories ?? ''), setTKcal, 'kcal', !manual)}
          {numInput('Proteínas', manual ? tProt : String(calc?.targetProtein ?? ''), setTProt, 'g', !manual)}
          {numInput('Carbohidratos', manual ? tCarbs : String(calc?.targetCarbs ?? ''), setTCarbs, 'g', !manual)}
          {numInput('Grasas', manual ? tFat : String(calc?.targetFat ?? ''), setTFat, 'g', !manual)}
        </div>
        {numInput('Meta de agua diaria', waterL, setWaterL, 'L')}
      </section>

      <CalorieCyclingCard profile={profile} targetCalories={goals.targetCalories} />
      <OutOfHomeDaysCard profile={profile} />
      <ActivityGoalsCard profile={profile} />
        </>
      )}

      <section className="card space-y-2 p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Escáner con IA (opcional)</h2>
        <p className="text-sm text-creamMuted">
          Pegá tu API Key gratuita de Google AI Studio para leer etiquetas con Gemini. Se guarda sólo en este celular.
        </p>
        <div className="flex gap-2">
          <input
            aria-label="API Key de Gemini"
            type={showKey ? 'text' : 'password'}
            autoComplete="off"
            className="field min-w-0 flex-1"
            placeholder="AIza…"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setShowKey((s) => !s)}
            aria-label={showKey ? 'Ocultar API Key' : 'Mostrar API Key'}
            className="btn-secondary w-11 shrink-0 px-0"
          >
            {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </section>

      <button type="button" className="btn-primary w-full" onClick={handleSave}>
        <Save size={18} /> Guardar perfil
      </button>
      {message && (
        <p role="status" className="text-center text-sm text-cream">
          {message}
        </p>
      )}

      {!clinical && modeCard}

      <ReadingSizeCard profile={profile} />

      {!clinical && <ReminderSettingsCard profile={profile} />}

      <BackupSection />

      <AboutKcalaCard />

      <p className="pb-2 text-center text-xs font-semibold tracking-wide text-creamMuted tabular-nums" data-testid="app-version">
        {APP_VERSION_LABEL}
      </p>
      <p className="-mt-1 pb-2 text-center text-xs text-creamMuted tabular-nums" data-testid="app-build">
        {BUILD_LABEL} · se actualiza sola
      </p>
    </div>
  );
}
