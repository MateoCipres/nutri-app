import { ActivitySleepCard } from './components/activity/ActivitySleepCard';
import { ShortNightCard } from './components/activity/ShortNightCard';
import { useDayActivity } from './hooks/useActivitySleep';
import { shortNightTips } from './utils/sleepRecoveryImpact';
import { LadderCard } from './components/dashboard/LadderCard';
import { OnTheGoCard } from './components/dashboard/OnTheGoCard';
import { useDayFlag, useWeeklyLadder } from './hooks/useWeeklyLadder';
import { applyLadder } from './utils/weeklyBalanceLadder';
import { isOutOfHome } from './data/onTheGoReplacements';
import { ClinicalToday } from './components/clinical/ClinicalToday';
import { applyThemeMode } from './utils/themeMode';
import { ClinicalProgressView, RecipesIdeasView } from './components/clinical/ClinicalViews';
import { PlanWizard } from './components/clinical/PlanWizard';
import { useMedicationReminders } from './hooks/useMedicationReminders';
import { isClinical, setAppMode, useActivePlan } from './hooks/useClinical';
import type { NutritionistPlan } from './types/nutrition';
import { readSharedContent } from './services/sharedContent';
import { pageStorage, readPendingImport, runPendingImport } from './services/pendingImport';
import { ImportedPlanNotice } from './components/clinical/ImportedPlanNotice';
import { ReceivePlanSheet } from './components/clinical/ReceivePlan';
import type { ReceivedPlan } from './services/clinicalTransfer';
import { SharedImageSheet } from './components/dashboard/SharedImageSheet';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Barcode, Camera, Check, ChevronLeft, ChevronRight, Loader2, Pill, Plus, ScanLine, Utensils, UtensilsCrossed } from 'lucide-react';
import { UpdateBanner } from './components/layout/UpdateBanner';
import { AutoBackupNotice } from './components/layout/AutoBackupNotice';
import { DayLogBar } from './components/dashboard/DayLogBar';
import { AssistantSheet } from './components/assistant/AssistantSheet';
import { createTapGuard } from './utils/tapGuard';
import { EntryActionsSheet, type EntryActionsTarget } from './components/dashboard/EntryActionsSheet';
import { WelcomeCard } from './components/dashboard/WelcomeCard';
import { ImportFoodSheet } from './components/foods/ImportFoodSheet';
import { cloneEntries, findHabitualMeal, HABIT_WINDOW_DAYS } from './utils/habitSuggestions';
import { decodeFoodShare } from './utils/foodShare';
import { useReminders } from './hooks/useReminders';
import { useWeeklyCheckIn } from './hooks/useWeeklyCheckIn';
import { markSupplementTaken } from './services/supplementStock';
import { MobileShell, releaseStrayScrollLock, type TabId } from './components/layout/MobileShell';
import { DailySummaryCard } from './components/dashboard/DailySummaryCard';
import { UtilityStrip } from './components/dashboard/UtilityStrip';
import { MealStageSection } from './components/dashboard/MealStageSection';
import { AddEntryModal } from './components/dashboard/AddEntryModal';
import { SmartSuggestions } from './components/dashboard/SmartSuggestions';
import { WaterTrackerCard } from './components/dashboard/WaterTrackerCard';
import { SupplementsCard } from './components/dashboard/SupplementsCard';
import { DailyCheckInBanner } from './components/dashboard/DailyCheckInBanner';
import { SupplementScannerModal } from './components/supplements/SupplementScannerModal';
import { useGoalData } from './hooks/useGoalData';
import { FoodDatabaseView } from './components/foods/FoodDatabaseView';
import { FoodFormModal } from './components/foods/FoodFormModal';
import { PhotoScannerModal, type ScannerMode } from './components/foods/PhotoScannerModal';
import { RecipeFormModal } from './components/foods/RecipeFormModal';
import { ProfileGoalsView } from './components/profile/ProfileGoalsView';
import { ProgressHistoryView } from './components/progress/ProgressHistoryView';
import { WorkoutsView } from './components/workouts/WorkoutsView';
import { db } from './db/database';
import { resolveGeminiApiKey, seedInitialData } from './db/seedData';
import { applyCalorieCycling, cyclingExtra, resolveTargets, sumMacros } from './services/nutritionMath';
import { DEFAULT_WATER_GOAL_ML, MEAL_STAGES, type FoodDraft, type FoodItem, type MealEntry, type MealStage, type SavedRecipe, type Supplement, type UserProfile } from './types/nutrition';
import type { GoalResult } from './services/nutritionMath';
import { currentTimeHHmm, defaultTimeForStage, relativeDayLabel, shiftDateKey, stageForHour, toDateKey } from './utils/helpers';

// Los accesos directos (?action=…) se atienden una sola vez por carga, aunque StrictMode monte dos veces.
let startupActionHandled = false;

export default function App() {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('diario');
  const [date, setDate] = useState(toDateKey());

  const [addStage, setAddStage] = useState<MealStage | null>(null);
  const [foodForm, setFoodForm] = useState<{ draft: FoodDraft | null; notice?: string } | null>(null);
  const [recipeForm, setRecipeForm] = useState<{ recipe: SavedRecipe | null } | null>(null);
  const [scanner, setScanner] = useState<ScannerMode | null>(null);
  const [suppEditor, setSuppEditor] = useState<{ initial: Supplement | null; scan: boolean } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [welcomeTap] = useState(() => createTapGuard());
  const [entryActions, setEntryActions] = useState<EntryActionsTarget | null>(null);
  // Eliminar con "Deshacer" (4 s): se guardan los registros borrados para reponerlos con el mismo id.
  // kind 'added' = "↻ Repetir ayer": deshacer borra lo copiado.
  const [undo, setUndo] = useState<{ entries: MealEntry[]; message: string; kind?: 'deleted' | 'added' } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 4000);
    return () => clearTimeout(t);
  }, [undo]);
  const deleteWithUndo = async (list: MealEntry[]) => {
    const ids = list.map((e) => e.id!).filter((id) => id != null);
    if (!ids.length) return;
    await db.entries.bulkDelete(ids);
    setToast(null);
    setUndo({ entries: list, message: list.length === 1 ? `Eliminado: ${list[0].foodName}` : 'Comida eliminada' });
  };
  const [importDraft, setImportDraft] = useState<FoodDraft | null>(null);
  // Aviso grande al importar un plan por enlace.
  const [imported, setImported] = useState<{ planName: string; meds: number } | null>(null);
  /** Plan recibido de un familiar (enlace, QR, código o archivo): aviso grande y a Hoy. */
  const showImported = useCallback((r: ReceivedPlan) => {
    setTab('diario');
    setDate(toDateKey());
    window.scrollTo(0, 0);
    setImported(r);
  }, []);
  // Contenido compartido desde otra app (Web Share Target).
  const [sharedInput, setSharedInput] = useState<{ text?: string; photo?: File | null } | null>(null);
  const [sharedImage, setSharedImage] = useState<File | null>(null);
  const plateInput = useRef<HTMLInputElement>(null);
  /** Foto de un plato: se abre "Agregar" de la comida de esta hora y la IA reconoce cada alimento. */
  const openPlatePhoto = (file: File) => {
    setTab('diario');
    setDate(toDateKey());
    setSharedInput({ photo: file });
    setAddStage(stageForHour());
  };
  const [sharedLabel, setSharedLabel] = useState<File | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Red de seguridad: si algún camino intenta guardar un valor imposible, la base lo frena (domainLimits) y acá se
  // muestra el motivo en vez de fallar en silencio.
  useEffect(() => {
    const onReject = (e: PromiseRejectionEvent) => {
      const r = e.reason as { name?: string; message?: string; inner?: { name?: string; message?: string } } | undefined;
      const d = r?.name === 'DomainError' ? r : r?.inner?.name === 'DomainError' ? r.inner : null;
      if (!d) return;
      e.preventDefault();
      setToast(`⚠️ No se guardó: ${d.message}`);
    };
    window.addEventListener('unhandledrejection', onReject);
    return () => window.removeEventListener('unhandledrejection', onReject);
  }, []);

  // Accesos directos del ícono de la app (manifest "shortcuts").
  useEffect(() => {
    if (!ready || startupActionHandled) return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const importFood = params.get('importFood');
    const shared = params.get('shared');
    const clinicalPlan = readPendingImport(window.location, pageStorage());
    if (!action && !importFood && !shared && !clinicalPlan) return;
    startupActionHandled = true;
    const today = toDateKey();
    if (clinicalPlan) {
      // Plan enviado por un familiar: queda activo en modo Dieta Recetada, offline y sin pedir ninguna API Key.
      // La URL y sessionStorage se limpian recién cuando el plan quedó guardado (una recarga a mitad no lo pierde).
      runPendingImport({ loc: window.location, storage: pageStorage(), history: window.history }).then((r) => {
        if (!r) return;
        if (!r.ok) return setToast(r.error);
        setTab('diario');
        setDate(toDateKey());
        window.scrollTo(0, 0);
        releaseStrayScrollLock();
        setImported({ planName: r.planName, meds: r.medsAdded + r.medsUpdated });
      });
      return;
    }
    // Se limpia la URL enseguida: recargar o volver atrás no repite la importación.
    window.history.replaceState(null, '', window.location.pathname);
    if (shared) {
      // Web Share Target: el service worker dejó la imagen/texto en Cache Storage; se lee una vez y se borra.
      readSharedContent().then((content) => {
        if (!content) return setToast('No llegó contenido para cargar.');
        setTab('diario');
        setDate(today);
        if (content.image) setSharedImage(content.image);
        else {
          setSharedInput({ text: content.text });
          setAddStage(stageForHour());
        }
      });
      return;
    }
    if (importFood) {
      // Producto compartido por otro usuario: se valida y se pide confirmación antes de guardarlo.
      try {
        setImportDraft(decodeFoodShare(importFood));
      } catch (err) {
        setToast((err as Error).message);
      }
      return;
    }
    if (action === 'water-250') {
      setTab('diario');
      setDate(today);
      db.waterLogs
        .add({ date: today, time: currentTimeHHmm(), ml: 250 })
        .then(() => setToast('💧 +250 ml sumados al agua de hoy'))
        .catch(() => setToast('No se pudo sumar el agua.'));
    } else if (action === 'scan') {
      setTab('escanear');
      setScanner('foto');
    } else if (action === 'quick-add') {
      setTab('diario');
      setDate(today);
      setAddStage(stageForHour());
    }
  }, [ready]);

  useEffect(() => {
    seedInitialData()
      .then(() => setReady(true))
      .catch((err: Error) => setBootError(err.message));
  }, []);

  const yesterday = shiftDateKey(date, -1);
  const profile = useLiveQuery(() => db.profile.get(1), []);
  const foodsRaw = useLiveQuery(() => db.foods.toArray(), []);
  const recipesRaw = useLiveQuery(() => db.recipes.toArray(), []);
  const supplementsRaw = useLiveQuery(() => db.supplements.toArray(), []);
  const entriesRaw = useLiveQuery(() => db.entries.where('date').equals(date).toArray(), [date]);
  const yesterdayRaw = useLiveQuery(() => db.entries.where('date').equals(yesterday).toArray(), [yesterday]);
  const waterRaw = useLiveQuery(() => db.waterLogs.where('date').equals(date).toArray(), [date]);
  const lastWeight = useLiveQuery(() => db.weightLogs.orderBy('date').last(), []);
  // Modo Dieta Recetada: plan activo y pestañas propias (Base, Foto y Entrenos se ocultan sin borrar nada).
  const activePlan = useActivePlan();
  const clinical = isClinical(profile);
  const [planWizard, setPlanWizard] = useState<{ initial: NutritionistPlan | null } | null>(null);
  const [openNewMed, setOpenNewMed] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  // Tema del modo: marfil + amarillo solar (Normal) o manteca + miel (Dieta Recetada). Se recuerda para el próximo
  // arranque (index.html lo aplica antes de pintar, sin parpadeo).
  useEffect(() => {
    if (!profile) return;
    applyThemeMode(clinical ? 'recetada' : 'normal');
  }, [clinical, profile]);
  useEffect(() => {
    if (!profile) return;
    if (clinical && (tab === 'alimentos' || tab === 'escanear' || tab === 'entrenos')) setTab('diario');
    if (!clinical && tab === 'recetas') setTab('diario');
  }, [clinical, tab, profile]);
  const suppLogsRaw = useLiveQuery(() => db.supplementLogs.where('date').equals(date).toArray(), [date]);
  const workoutsOnDay = useLiveQuery(() => db.workoutLogs.where('date').equals(date).count(), [date]);
  const habitRaw = useLiveQuery(() => db.entries.where('date').between(shiftDateKey(date, -HABIT_WINDOW_DAYS), date, true, false).toArray(), [date]);
  // Primer día: todavía no hay ninguna comida ni vaso de agua registrados.
  const hasAnyLog = useLiveQuery(async () => (await db.entries.limit(1).count()) + (await db.waterLogs.limit(1).count()) > 0, []);

  const foods = useMemo(() => [...(foodsRaw ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [foodsRaw]);
  const recipes = useMemo(() => [...(recipesRaw ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [recipesRaw]);
  const supplements = useMemo(() => [...(supplementsRaw ?? [])].sort((a, b) => a.createdAt - b.createdAt), [supplementsRaw]);
  const entries = useMemo(() => entriesRaw ?? [], [entriesRaw]);
  const yesterdayEntries = useMemo(() => yesterdayRaw ?? [], [yesterdayRaw]);
  const consumed = useMemo(() => sumMacros(entries), [entries]);
  const goals = useMemo(() => (profile ? resolveTargets(profile) : null), [profile]);
  const unitByFoodId = useMemo(() => new Map(foods.map((f) => [f.id!, f.unitType])), [foods]);
  const trainingExtra = goals && workoutsOnDay ? cyclingExtra(goals.targetCalories, profile?.calorieCycling) : 0;
  // Sistema Escalera (sólo modo Estándar y sólo para hoy): compensa la semana sobre la meta del día.
  const ladder = useWeeklyLadder(profile, goals);
  const isToday = date === toDateKey();
  const ladderKcal = isToday && ladder ? ladder.kcalToday : 0;
  const ladderProtein = isToday && ladder ? ladder.proteinToday : 0;
  const dayGoals = useMemo(
    () => (goals ? applyLadder(applyCalorieCycling(goals, trainingExtra), ladderKcal, ladderProtein) : null),
    [goals, trainingExtra, ladderKcal, ladderProtein],
  );
  const todayFlag = useDayFlag(toDateKey());
  // v11: sueño del día (la noche que terminó esa mañana): una noche corta suma agua a la meta.
  const dayActivity = useDayActivity(date);
  const sleepHours = dayActivity?.sleep?.hours ?? null;
  const extraWaterForSleep = shortNightTips(sleepHours)?.extraWaterMl ?? 0;
  const habits = useMemo(
    () => new Map(MEAL_STAGES.map((s) => [s.id, habitRaw ? findHabitualMeal(habitRaw, s.id, date) : null])),
    [habitRaw, date],
  );

  // Tamaño de letra: escala la tipografía base (16 → 18 → 20 px) con --font-scale; todo el diseño está en rem.
  useEffect(() => {
    const scale = profile?.textSize === 'extra' ? 1.25 : profile?.textSize === 'grande' ? 1.125 : 1;
    const root = document.documentElement;
    root.style.setProperty('--font-scale', String(scale));
    root.style.fontSize = scale === 1 ? '' : 'calc(100% * var(--font-scale))';
  }, [profile?.textSize]);

  const closeAdd = useCallback(() => {
    setAddStage(null);
    setSharedInput(null);
  }, []);
  const closeForm = useCallback(() => setFoodForm(null), []);
  const closeRecipe = useCallback(() => setRecipeForm(null), []);
  const closeScanner = useCallback(() => {
    setScanner(null);
    setSharedLabel(null);
  }, []);
  const closeSuppEditor = useCallback(() => setSuppEditor(null), []);

  /** "↻ Repetir ayer": copia esa comida de ayer con la hora actual (si es hoy) y ofrece deshacer. */
  const copyYesterday = useCallback(
    async (stage: MealStage) => {
      const time = date === toDateKey() ? currentTimeHHmm() : defaultTimeForStage(stage);
      const rows = yesterdayEntries.filter((e) => e.stage === stage && !e.supplementLogId).map(({ id: _id, ...rest }) => ({ ...rest, date, time }));
      if (!rows.length) return;
      const ids = (await db.entries.bulkAdd(rows, { allKeys: true })) as number[];
      setToast(null);
      setUndo({ entries: rows.map((r, i) => ({ ...r, id: ids[i] })), message: 'Copiado desde ayer', kind: 'added' });
    },
    [yesterdayEntries, date],
  );
  /** "↻ Repetir ayer" de la tira de Hoy: copia todas las comidas de ayer (cada una en su comida) y ofrece deshacer. */
  const copyAllYesterday = useCallback(async () => {
    const isTodayDate = date === toDateKey();
    const rows = yesterdayEntries
      .filter((e) => !e.supplementLogId)
      .map(({ id: _id, ...rest }) => ({ ...rest, date, time: isTodayDate ? rest.time : defaultTimeForStage(rest.stage) }));
    if (!rows.length) return;
    const ids = (await db.entries.bulkAdd(rows, { allKeys: true })) as number[];
    setToast(null);
    setUndo({ entries: rows.map((r, i) => ({ ...r, id: ids[i] })), message: 'Copiado desde ayer', kind: 'added' });
  }, [yesterdayEntries, date]);

  if (bootError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md items-center px-6 text-center text-cream">
        <p>No se pudo abrir la base de datos local: {bootError}. Revisá que el navegador no esté en modo incógnito.</p>
      </div>
    );
  }

  if (!ready || !profile || !goals || !dayGoals || !foodsRaw || !recipesRaw || !supplementsRaw) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-charcoal text-accent">
        <Loader2 className="animate-spin" size={32} aria-label="Cargando" />
      </div>
    );
  }

  const openRecipeCreator = () => {
    setAddStage(null);
    setRecipeForm({ recipe: null });
  };

  return (
    <MobileShell tab={tab} onTabChange={setTab} clinical={clinical} onAssistant={() => setAssistantOpen(true)}>
      {tab === 'diario' && clinical && (
        <ClinicalToday
          plan={activePlan ?? null}
          onLoadPlan={() => setPlanWizard({ initial: null })}
          onManageMeds={() => {
            setTab('perfil');
            setOpenNewMed(true);
          }}
          onReceivePlan={() => setReceiveOpen(true)}
        />
      )}
      {tab === 'recetas' && clinical && (
        <RecipesIdeasView plan={activePlan ?? null} onLoadPlan={() => setPlanWizard({ initial: null })} onEditPlan={() => activePlan && setPlanWizard({ initial: activePlan })} />
      )}
      {tab === 'diario' && !clinical && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="Día anterior"
              onClick={() => setDate((d) => shiftDateKey(d, -1))}
              className="press flex h-11 w-11 items-center justify-center rounded-full text-creamMuted"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              onClick={() => setDate(toDateKey())}
              className="min-h-[44px] flex-1 rounded-xl text-center text-base font-bold capitalize text-cream"
              aria-label="Volver a hoy"
            >
              {relativeDayLabel(date)}
            </button>
            <button
              type="button"
              aria-label="Día siguiente"
              onClick={() => setDate((d) => shiftDateKey(d, 1))}
              className="press flex h-11 w-11 items-center justify-center rounded-full text-creamMuted"
            >
              <ChevronRight size={22} />
            </button>
          </div>


          {hasAnyLog === false && <WelcomeCard
              onAddMeal={() => setAddStage(stageForHour())}
              onAddWater={() => { if (welcomeTap('agua')) void db.waterLogs.add({ date, time: currentTimeHHmm(), ml: 250 }).then(() => setToast('💧 +250 ml registrados')); }}
              onPrescribed={async () => {
                await setAppMode('recetada');
                if (!activePlan) setPlanWizard({ initial: null });
              }}
            />}
          {date === toDateKey() && hasAnyLog && <TodayBriefing profile={profile} goals={goals} />}
          {date === toDateKey() && hasAnyLog && <CheckInNotice goals={goals} onOpen={() => setTab('progreso')} />}
          {date === toDateKey() && <ReminderPills profile={profile} supplements={supplements} onTaken={() => setToast('💊 Creatina marcada como tomada')} onLoadStage={setAddStage} />}

          {isToday && ladder && <LadderCard ladder={ladder} today={date} />}
          {isToday && <ShortNightCard hours={sleepHours} />}

          <DailySummaryCard consumed={consumed} goals={dayGoals} trainingExtra={trainingExtra} />
          <UtilityStrip
            steps={dayActivity?.steps?.steps ?? null}
            sleepHours={sleepHours}
            repeatKcal={entries.length === 0 ? yesterdayEntries.filter((e) => !e.supplementLogId).reduce((a, e) => a + e.calories, 0) : 0}
            onRepeat={copyAllYesterday}
          />

          {isToday && todayFlag !== undefined && (
            <OnTheGoCard
              date={date}
              active={isOutOfHome(date, profile.outOfHomeDays, !!todayFlag?.outOfHome)}
              flaggedToday={!!todayFlag?.outOfHome}
              remaining={{ calories: Math.round(dayGoals.targetCalories - consumed.calories), protein: Math.round(dayGoals.targetProtein - consumed.protein) }}
              onAdded={setToast}
            />
          )}

          <section aria-label="Comidas de hoy" className="pt-3">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-creamMuted">Comidas de hoy</h2>
              <span className="text-xs text-creamMuted">Tocá para ver macros</span>
            </div>
            <div className="border-b border-line">
            {MEAL_STAGES.map((stage) => (
              <MealStageSection
                key={stage.id}
                stage={stage}
                entries={entries.filter((e) => e.stage === stage.id)}
                yesterdayEntries={yesterdayEntries.filter((e) => e.stage === stage.id && !e.supplementLogId)}
                unitByFoodId={unitByFoodId}
                onAdd={setAddStage}
                onCopyYesterday={copyYesterday}
                onActions={(list, title, focusEdit) =>
                  setEntryActions({ entries: list, title, date, focusEdit, unit: list.length === 1 ? unitByFoodId.get(list[0].foodId) : undefined })
                }
                onDelete={deleteWithUndo}
                habit={habits.get(stage.id)}
                onAddHabit={async (h) => {
                  await db.entries.bulkAdd(cloneEntries(h.entries, date, h.stage, defaultTimeForStage(h.stage)));
                  setToast(`Agregado tu ${stage.label.toLowerCase()} habitual (${h.calories} kcal)`);
                }}
              />
            ))}
            </div>
          </section>

          <WaterTrackerCard date={date} goalMl={(profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML) + extraWaterForSleep} logs={waterRaw ?? []} />
          <ActivitySleepCard date={date} profile={profile} weightKg={lastWeight?.weightKg ?? profile.weightKg} onToast={setToast} />
          <SupplementsCard
            date={date}
            supplements={supplements}
            logs={suppLogsRaw ?? []}
            sex={profile.sex}
            onOpenEditor={(initial, scan) => setSuppEditor({ initial, scan })}
          />
          <SmartSuggestions goals={dayGoals} consumed={consumed} foods={foods} />
          <DayLogBar
            date={date}
            clinical={false}
            foods={foods}
            recipes={recipes}
            weightKg={lastWeight?.weightKg ?? profile.weightKg}
            apiKey={resolveGeminiApiKey(profile)}
            remaining={{ calories: Math.round(dayGoals.targetCalories - consumed.calories), protein: Math.round(dayGoals.targetProtein - consumed.protein) }}
            onToast={setToast}
            onOpenAssistant={() => setAssistantOpen(true)}
            onPlatePhoto={openPlatePhoto}
          />
        </div>
      )}

      {tab === 'alimentos' && (
        <FoodDatabaseView
          foods={foods}
          recipes={recipes}
          onEdit={(food: FoodItem) => setFoodForm({ draft: food as FoodDraft })}
          onCreate={(draft) => setFoodForm({ draft: draft ?? null })}
          onEditRecipe={(recipe) => setRecipeForm({ recipe })}
          onCreateRecipe={openRecipeCreator}
          onImportShared={setImportDraft}
        />
      )}

      {tab === 'escanear' && (
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-cream">Escanear</h1>
          <div className="card flex flex-col items-center gap-4 p-6 text-center">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-golden/15 text-accent">
              <ScanLine size={40} />
            </span>
            <p className="text-sm text-creamMuted">
              Sacale una foto a tu plato y la IA reconoce cada alimento con sus gramos. Para un paquete, foto de la tabla nutricional o el código de barras.
            </p>
            <button type="button" className="btn-primary min-h-[56px] w-full text-base" onClick={() => plateInput.current?.click()} data-testid="scan-plate">
              <UtensilsCrossed size={22} /> Foto del plato de comida
            </button>
            {/* Sin "capture": el celular ofrece cámara o galería. */}
            <input
              ref={plateInput}
              type="file"
              accept="image/*"
              className="hidden"
              aria-label="Foto del plato"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) openPlatePhoto(f);
              }}
            />
            <button type="button" className="btn-secondary min-h-[56px] w-full text-base" onClick={() => setScanner('foto')}>
              <Camera size={22} /> Foto de la etiqueta
            </button>
            <button type="button" className="btn-secondary min-h-[56px] w-full text-base" onClick={() => setScanner('barcode')}>
              <Barcode size={22} /> Código de barras (paquete)
            </button>
            <button type="button" className="btn-secondary min-h-[56px] w-full text-base" onClick={() => setSuppEditor({ initial: null, scan: true })}>
              <Pill size={22} /> Escanear Suplemento / Vitaminas
            </button>
            <p className="text-xs text-creamMuted">
              Etiquetas: {resolveGeminiApiKey(profile) ? 'Gemini (IA) con respaldo offline' : 'lector offline (Tesseract)'} · Códigos: Open Food Facts
            </p>
          </div>
        </div>
      )}

      {tab === 'entrenos' && (
        <WorkoutsView
          profile={profile}
          weightKg={lastWeight?.weightKg ?? profile.weightKg}
          foods={foods}
          recipes={recipes}
          supplements={supplements}
          apiKey={resolveGeminiApiKey(profile)}
          onToast={setToast}
        />
      )}

      {tab === 'progreso' && clinical && <ClinicalProgressView plan={activePlan ?? null} onToast={setToast} />}
      {tab === 'progreso' && !clinical && <ProgressHistoryView profile={profile} goals={goals} supplements={supplements} onOpenProfile={() => setTab('perfil')} onGoToday={() => { setTab('diario'); setDate(toDateKey()); setAddStage(stageForHour()); }} />}

      {tab === 'perfil' && (
        <ProfileGoalsView
          profile={profile}
          goals={goals}
          plan={activePlan ?? null}
          openNewMed={openNewMed}
          onMedsOpened={() => setOpenNewMed(false)}
          onPlanWizard={(initial) => setPlanWizard({ initial })}
          onReceivePlan={() => setReceiveOpen(true)}
        />
      )}
      <PlanWizard
        open={planWizard !== null}
        initial={planWizard?.initial ?? null}
        apiKey={resolveGeminiApiKey(profile)}
        onClose={() => setPlanWizard(null)}
        onSaved={(m) => {
          setToast(m);
          setTab('diario');
        }}
        onImported={showImported}
      />
      <ReceivePlanSheet open={receiveOpen} onClose={() => setReceiveOpen(false)} onImported={showImported} />

      <AddEntryModal
        open={addStage !== null}
        stage={addStage ?? 'desayuno'}
        date={date}
        foods={foods}
        recipes={recipes}
        onClose={closeAdd}
        onCreateFood={() => {
          setAddStage(null);
          setFoodForm({ draft: null });
        }}
        onCreateRecipe={openRecipeCreator}
        apiKey={resolveGeminiApiKey(profile)}
        shared={sharedInput}
      />
      <SharedImageSheet
        file={sharedImage}
        onClose={() => setSharedImage(null)}
        onPlate={(file) => {
          setSharedImage(null);
          openPlatePhoto(file);
        }}
        onLabel={(file) => {
          setSharedImage(null);
          setSharedLabel(file);
          setScanner('foto');
        }}
      />
      <FoodFormModal open={foodForm !== null} initial={foodForm?.draft ?? null} notice={foodForm?.notice} onClose={closeForm} />
      <RecipeFormModal open={recipeForm !== null} initial={recipeForm?.recipe ?? null} foods={foods} onClose={closeRecipe} />
      <SupplementScannerModal
        open={suppEditor !== null}
        initial={suppEditor?.initial ?? null}
        startWithScan={suppEditor?.scan ?? false}
        apiKey={resolveGeminiApiKey(profile)}
        sex={profile.sex}
        onClose={closeSuppEditor}
      />
      <PhotoScannerModal
        open={scanner !== null}
        initialMode={scanner ?? 'foto'}
        initialFile={sharedLabel}
        apiKey={resolveGeminiApiKey(profile)}
        onClose={closeScanner}
        onExtracted={(draft, notice) => {
          setScanner(null);
          setSharedLabel(null);
          setFoodForm({ draft, notice });
        }}
        onPlate={
          clinical
            ? undefined
            : (file) => {
                setScanner(null);
                setSharedLabel(null);
                openPlatePhoto(file);
              }
        }
      />
      <AssistantSheet
        open={assistantOpen}
        mode={clinical ? 'prescribed' : 'standard'}
        foods={foods}
        onClose={() => setAssistantOpen(false)}
        onOpenRecipes={
          clinical
            ? () => {
                setAssistantOpen(false);
                setTab('recetas');
              }
            : undefined
        }
      />
      <EntryActionsSheet target={entryActions} onClose={() => setEntryActions(null)} onDone={setToast} onDelete={deleteWithUndo} />
      <ImportFoodSheet draft={importDraft} onClose={() => setImportDraft(null)} onDone={setToast} />
      <ImportedPlanNotice
        info={imported}
        onClose={() => {
          setImported(null);
          releaseStrayScrollLock();
          setTab('diario');
          setDate(toDateKey());
          window.scrollTo(0, 0);
        }}
      />
      <UpdateBanner />
      <AutoBackupNotice />
      <ReminderRunner profile={profile} supplements={supplements} clinical={clinical} />
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[60] flex justify-center px-4" role="status" aria-live="polite">
          <p className="max-w-md rounded-2xl border border-golden bg-surface px-4 py-2 text-center text-sm font-semibold text-cream shadow-lg shadow-backdrop/15">{toast}</p>
        </div>
      )}
      {undo && (
        <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[45] flex justify-center px-4" role="status" aria-live="polite">
          <div className="flex items-center gap-3 rounded-full bg-surface py-1.5 pl-4 pr-1.5 text-sm text-cream shadow-lg shadow-backdrop/15">
            <span className="max-w-[180px] truncate">{undo.message}</span>
            <button
              type="button"
              className="min-h-[44px] rounded-full bg-golden px-4 text-sm font-bold text-ink"
              onClick={async () => {
                const { entries: list, kind } = undo;
                setUndo(null);
                if (kind === 'added') await db.entries.bulkDelete(list.map((e) => e.id!).filter((id) => id != null));
                else await db.entries.bulkPut(list);
              }}
            >
              Deshacer
            </button>
          </div>
        </div>
      )}
    </MobileShell>
  );
}

/** Aviso discreto en Hoy cuando hay un check-in semanal pendiente (desaparece al resolverlo, por 7 días). */
function CheckInNotice({ goals, onOpen }: { goals: GoalResult; onOpen: () => void }) {
  const data = useWeeklyCheckIn(goals);
  if (!data?.result.available) return null;
  return (
    <button type="button" onClick={onOpen} className="flex min-h-[44px] w-full items-center gap-2 rounded-full border border-golden/60 bg-surface px-3 text-left text-sm text-cream">
      <span aria-hidden>📊</span>
      <span className="min-w-0 flex-1 truncate">Check-in semanal disponible</span>
      <span className="shrink-0 font-bold text-accent">Ver</span>
    </button>
  );
}

/** Siempre montado: revisa cada minuto si corresponde una notificación de creatina o agua. */
function ReminderRunner({ profile, supplements, clinical }: { profile: UserProfile; supplements: Supplement[]; clinical: boolean }) {
  // En Dieta Recetada no se avisa de creatina ni de comidas del diario; la medicación avisa en ambos modos.
  useReminders(profile, supplements, !clinical);
  useMedicationReminders();
  return null;
}

/** Píldoras en Hoy: comidas sin cargar después de su hora y creatina pendiente. */
function ReminderPills({
  profile,
  supplements,
  onTaken,
  onLoadStage,
}: {
  profile: UserProfile;
  supplements: Supplement[];
  onTaken: () => void;
  onLoadStage: (stage: MealStage) => void;
}) {
  const { creatine, creatinePending, creatineTime, mealsPending } = useReminders(profile, supplements);
  if (!mealsPending.length && !(creatinePending && creatine)) return null;
  const take = async () => {
    if (!creatine) return;
    // Mismo camino que Suplementación: registra la toma y descuenta 1 del stock.
    await markSupplementTaken(creatine, toDateKey(), currentTimeHHmm(), creatine.defaultAmount);
    onTaken();
  };
  return (
    <div className="space-y-2">
      {mealsPending.map((m) => (
        <div key={m.stage} className="flex items-center gap-2 rounded-full border border-golden/60 bg-surface py-1 pl-3 pr-1 text-sm" role="status">
          <Utensils size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate text-cream">
            {m.label} sin cargar ({m.time})
          </span>
          <button type="button" className="btn-primary min-h-[36px] shrink-0 rounded-full px-3 text-sm" onClick={() => onLoadStage(m.stage)}>
            <Plus size={16} strokeWidth={3} /> Cargar
          </button>
        </div>
      ))}
      {creatinePending && creatine && (
        <div className="flex items-center gap-2 rounded-full border border-golden/60 bg-surface py-1 pl-3 pr-1 text-sm" role="status">
          <Pill size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate text-cream">Creatina pendiente ({creatineTime})</span>
          <button type="button" className="btn-primary min-h-[36px] shrink-0 rounded-full px-3 text-sm" onClick={take}>
            <Check size={16} /> Tomada
          </button>
        </div>
      )}
    </div>
  );
}

/** Monta el resumen de ayer sólo al ver el día de hoy (sus consultas no corren en otros días ni pestañas). */
function TodayBriefing({ profile, goals }: { profile: UserProfile; goals: GoalResult }) {
  const goalData = useGoalData(profile, goals);
  return <DailyCheckInBanner profile={profile} goals={goals} goalData={goalData} />;
}
