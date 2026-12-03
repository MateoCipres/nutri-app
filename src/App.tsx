import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Barcode, Camera, ChevronLeft, ChevronRight, Loader2, Pill, ScanLine } from 'lucide-react';
import { MobileShell, type TabId } from './components/layout/MobileShell';
import { DailySummaryCard } from './components/dashboard/DailySummaryCard';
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
import { resolveTargets, sumMacros } from './services/nutritionMath';
import { DEFAULT_WATER_GOAL_ML, MEAL_STAGES, type FoodDraft, type FoodItem, type MealStage, type SavedRecipe, type Supplement, type UserProfile } from './types/nutrition';
import type { GoalResult } from './services/nutritionMath';
import { relativeDayLabel, shiftDateKey, toDateKey } from './utils/helpers';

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
  const suppLogsRaw = useLiveQuery(() => db.supplementLogs.where('date').equals(date).toArray(), [date]);

  const foods = useMemo(() => [...(foodsRaw ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [foodsRaw]);
  const recipes = useMemo(() => [...(recipesRaw ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [recipesRaw]);
  const supplements = useMemo(() => [...(supplementsRaw ?? [])].sort((a, b) => a.createdAt - b.createdAt), [supplementsRaw]);
  const entries = useMemo(() => entriesRaw ?? [], [entriesRaw]);
  const yesterdayEntries = useMemo(() => yesterdayRaw ?? [], [yesterdayRaw]);
  const consumed = useMemo(() => sumMacros(entries), [entries]);
  const goals = useMemo(() => (profile ? resolveTargets(profile) : null), [profile]);
  const unitByFoodId = useMemo(() => new Map(foods.map((f) => [f.id!, f.unitType])), [foods]);

  const closeAdd = useCallback(() => setAddStage(null), []);
  const closeForm = useCallback(() => setFoodForm(null), []);
  const closeRecipe = useCallback(() => setRecipeForm(null), []);
  const closeScanner = useCallback(() => setScanner(null), []);
  const closeSuppEditor = useCallback(() => setSuppEditor(null), []);

  const copyYesterday = useCallback(
    (stage: MealStage) =>
      db.entries.bulkAdd(
        yesterdayEntries
          .filter((e) => e.stage === stage && !e.supplementLogId)
          .map(({ id: _id, ...rest }) => ({ ...rest, date })),
      ),
    [yesterdayEntries, date],
  );

  if (bootError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md items-center px-6 text-center text-cream">
        <p>No se pudo abrir la base de datos local: {bootError}. Revisá que el navegador no esté en modo incógnito.</p>
      </div>
    );
  }

  if (!ready || !profile || !goals || !foodsRaw || !recipesRaw || !supplementsRaw) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-charcoal text-golden">
        <Loader2 className="animate-spin" size={32} aria-label="Cargando" />
      </div>
    );
  }

  const openRecipeCreator = () => {
    setAddStage(null);
    setRecipeForm({ recipe: null });
  };

  return (
    <MobileShell tab={tab} onTabChange={setTab}>
      {tab === 'diario' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="Día anterior"
              onClick={() => setDate((d) => shiftDateKey(d, -1))}
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-cream"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              onClick={() => setDate(toDateKey())}
              className="min-h-[44px] flex-1 rounded-xl text-center text-xl font-extrabold capitalize text-cream"
              aria-label="Volver a hoy"
            >
              {relativeDayLabel(date)}
            </button>
            <button
              type="button"
              aria-label="Día siguiente"
              onClick={() => setDate((d) => shiftDateKey(d, 1))}
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-cream"
            >
              <ChevronRight size={22} />
            </button>
          </div>

          {date === toDateKey() && <TodayBriefing profile={profile} goals={goals} />}

          <DailySummaryCard consumed={consumed} goals={goals} />

          <div className="flex flex-col gap-3">
            {MEAL_STAGES.map((stage) => (
              <MealStageSection
                key={stage.id}
                stage={stage}
                entries={entries.filter((e) => e.stage === stage.id)}
                yesterdayEntries={yesterdayEntries.filter((e) => e.stage === stage.id && !e.supplementLogId)}
                unitByFoodId={unitByFoodId}
                onAdd={setAddStage}
                onDelete={(id) => db.entries.delete(id)}
                onCopyYesterday={copyYesterday}
              />
            ))}
          </div>

          <WaterTrackerCard date={date} goalMl={profile.waterGoalMl ?? DEFAULT_WATER_GOAL_ML} logs={waterRaw ?? []} />
          <SupplementsCard
            date={date}
            supplements={supplements}
            logs={suppLogsRaw ?? []}
            sex={profile.sex}
            onOpenEditor={(initial, scan) => setSuppEditor({ initial, scan })}
          />
          <SmartSuggestions goals={goals} consumed={consumed} foods={foods} />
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
        />
      )}

      {tab === 'escanear' && (
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-cream">Escanear</h1>
          <div className="card flex flex-col items-center gap-4 p-6 text-center">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-golden/15 text-golden">
              <ScanLine size={40} />
            </span>
            <p className="text-sm text-creamMuted">
              Sacale una foto a la tabla nutricional o escaneá el código de barras del paquete: los valores se cargan solos en el formulario.
            </p>
            <button type="button" className="btn-primary min-h-[56px] w-full text-base" onClick={() => setScanner('foto')}>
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
        <WorkoutsView profile={profile} weightKg={lastWeight?.weightKg ?? profile.weightKg} foods={foods} recipes={recipes} supplements={supplements} />
      )}

      {tab === 'progreso' && <ProgressHistoryView profile={profile} goals={goals} supplements={supplements} onOpenProfile={() => setTab('perfil')} />}

      {tab === 'perfil' && <ProfileGoalsView profile={profile} goals={goals} />}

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
        apiKey={resolveGeminiApiKey(profile)}
        onClose={closeScanner}
        onExtracted={(draft, notice) => {
          setScanner(null);
          setFoodForm({ draft, notice });
        }}
      />
    </MobileShell>
  );
}

/** Monta el resumen de ayer sólo al ver el día de hoy (sus consultas no corren en otros días ni pestañas). */
function TodayBriefing({ profile, goals }: { profile: UserProfile; goals: GoalResult }) {
  const goalData = useGoalData(profile, goals);
  return <DailyCheckInBanner profile={profile} goals={goals} goalData={goalData} />;
}
