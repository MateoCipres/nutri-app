import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, ChevronLeft, ChevronRight, Loader2, ScanLine } from 'lucide-react';
import { MobileShell, type TabId } from './components/layout/MobileShell';
import { DailySummaryCard } from './components/dashboard/DailySummaryCard';
import { MealStageSection } from './components/dashboard/MealStageSection';
import { AddEntryModal } from './components/dashboard/AddEntryModal';
import { SmartSuggestions } from './components/dashboard/SmartSuggestions';
import { FoodDatabaseView } from './components/foods/FoodDatabaseView';
import { FoodFormModal } from './components/foods/FoodFormModal';
import { PhotoScannerModal } from './components/foods/PhotoScannerModal';
import { ProfileGoalsView } from './components/profile/ProfileGoalsView';
import { db } from './db/database';
import { resolveGeminiApiKey, seedInitialData } from './db/seedData';
import { resolveTargets, sumMacros } from './services/nutritionMath';
import { MEAL_STAGES, type FoodDraft, type FoodItem, type MealStage } from './types/nutrition';
import { relativeDayLabel, shiftDateKey, toDateKey } from './utils/helpers';

export default function App() {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('diario');
  const [date, setDate] = useState(toDateKey());

  const [addStage, setAddStage] = useState<MealStage | null>(null);
  const [foodForm, setFoodForm] = useState<{ draft: FoodDraft | null; notice?: string } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  useEffect(() => {
    seedInitialData()
      .then(() => setReady(true))
      .catch((err: Error) => setBootError(err.message));
  }, []);

  const profile = useLiveQuery(() => db.profile.get(1), []);
  const foodsRaw = useLiveQuery(() => db.foods.toArray(), []);
  const entriesRaw = useLiveQuery(() => db.entries.where('date').equals(date).toArray(), [date]);

  const foods = useMemo(() => [...(foodsRaw ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es')), [foodsRaw]);
  const entries = useMemo(() => entriesRaw ?? [], [entriesRaw]);
  const consumed = useMemo(() => sumMacros(entries), [entries]);
  const goals = useMemo(() => (profile ? resolveTargets(profile) : null), [profile]);
  const unitByFoodId = useMemo(() => new Map(foods.map((f) => [f.id!, f.unitType])), [foods]);

  const closeAdd = useCallback(() => setAddStage(null), []);
  const closeForm = useCallback(() => setFoodForm(null), []);
  const closeScanner = useCallback(() => setScannerOpen(false), []);

  if (bootError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md items-center px-6 text-center text-cream">
        <p>No se pudo abrir la base de datos local: {bootError}. Revisá que el navegador no esté en modo incógnito.</p>
      </div>
    );
  }

  if (!ready || !profile || !goals || !foodsRaw) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-charcoal text-golden">
        <Loader2 className="animate-spin" size={32} aria-label="Cargando" />
      </div>
    );
  }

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

          <DailySummaryCard consumed={consumed} goals={goals} />

          <div className="flex flex-col gap-3">
            {MEAL_STAGES.map((stage) => (
              <MealStageSection
                key={stage.id}
                stage={stage}
                entries={entries.filter((e) => e.stage === stage.id)}
                unitByFoodId={unitByFoodId}
                onAdd={setAddStage}
                onDelete={(id) => db.entries.delete(id)}
              />
            ))}
          </div>

          <SmartSuggestions goals={goals} consumed={consumed} foods={foods} />
        </div>
      )}

      {tab === 'alimentos' && (
        <FoodDatabaseView
          foods={foods}
          onEdit={(food: FoodItem) => setFoodForm({ draft: food as FoodDraft })}
          onCreate={(draft) => setFoodForm({ draft: draft ?? null })}
        />
      )}

      {tab === 'escanear' && (
        <div className="space-y-4">
          <h1 className="text-2xl font-extrabold text-cream">Escanear etiqueta</h1>
          <div className="card flex flex-col items-center gap-4 p-6 text-center">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-golden/15 text-golden">
              <ScanLine size={40} />
            </span>
            <p className="text-sm text-creamMuted">
              Sacale una foto a la tabla nutricional de cualquier producto y los valores se cargan solos en el formulario.
            </p>
            <button type="button" className="btn-primary min-h-[56px] w-full text-base" onClick={() => setScannerOpen(true)}>
              <Camera size={22} /> Escanear con la cámara
            </button>
            <p className="text-xs text-creamMuted">
              Motor: {resolveGeminiApiKey(profile) ? 'Gemini (IA) con respaldo offline' : 'Lector offline (Tesseract)'}
            </p>
          </div>
        </div>
      )}

      {tab === 'perfil' && <ProfileGoalsView profile={profile} />}

      <AddEntryModal
        open={addStage !== null}
        stage={addStage ?? 'desayuno'}
        date={date}
        foods={foods}
        onClose={closeAdd}
        onCreateFood={() => {
          setAddStage(null);
          setFoodForm({ draft: null });
        }}
      />
      <FoodFormModal open={foodForm !== null} initial={foodForm?.draft ?? null} notice={foodForm?.notice} onClose={closeForm} />
      <PhotoScannerModal
        open={scannerOpen}
        apiKey={resolveGeminiApiKey(profile)}
        onClose={closeScanner}
        onExtracted={(draft, notice) => {
          setScannerOpen(false);
          setFoodForm({ draft, notice });
        }}
      />
    </MobileShell>
  );
}
