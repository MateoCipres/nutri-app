import { decodeFoodShare } from '../../utils/foodShare';
import { searchFoods } from '../../utils/foodSearch';
import { useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, Download, Globe, Loader2, Plus, Search } from 'lucide-react';
import { searchOnlineFoods, type OnlineFoodResult } from '../../services/foodApiService';
import type { FoodDraft, FoodItem, SavedRecipe } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';

interface FoodDatabaseViewProps {
  foods: FoodItem[];
  recipes: SavedRecipe[];
  onEdit: (food: FoodItem) => void;
  onCreate: (draft?: FoodDraft) => void;
  onEditRecipe: (recipe: SavedRecipe) => void;
  onCreateRecipe: () => void;
  /** Producto compartido por otro usuario (enlace o código ya validado). */
  onImportShared?: (draft: FoodDraft) => void;
}

type Mode = 'mine' | 'recipes' | 'online';

const MODES: { id: Mode; label: string }[] = [
  { id: 'mine', label: 'Mis Alimentos' },
  { id: 'recipes', label: 'Comidas Combinadas' },
  { id: 'online', label: 'Buscar Online' },
];

const blankDraft: FoodDraft = {
  name: '',
  unitType: 'g',
  baseAmount: 100,
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  portions: [],
  source: 'manual',
};

export function FoodDatabaseView({ foods, recipes, onEdit, onCreate, onEditRecipe, onCreateRecipe, onImportShared }: FoodDatabaseViewProps) {
  const [mode, setMode] = useState<Mode>('mine');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<OnlineFoodResult[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const q = query.trim().toLowerCase();
  const mine = useMemo(() => searchFoods(foods, query), [foods, query]);
  const myRecipes = useMemo(
    () => (q ? recipes.filter((r) => `${r.name} ${r.ingredients.map((i) => i.foodName).join(' ')}`.toLowerCase().includes(q)) : recipes),
    [recipes, q],
  );

  async function handleOnlineSearch(e?: FormEvent) {
    e?.preventDefault();
    if (mode !== 'online' || !query.trim() || loading) return;
    setLoading(true);
    setErrors([]);
    try {
      const res = await searchOnlineFoods(query);
      setResults(res.results);
      setErrors(res.errors);
    } catch (err) {
      setResults([]);
      setErrors([(err as Error).message]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-extrabold text-cream">Alimentos</h1>
        <button type="button" className="btn-primary" onClick={() => (mode === 'recipes' ? onCreateRecipe() : onCreate())}>
          <Plus size={20} strokeWidth={3} /> {mode === 'recipes' ? 'Nueva combinada' : 'Nuevo'}
        </button>
      </header>

      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface p-1" role="tablist">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => setMode(m.id)}
            className={`min-h-[44px] rounded-lg px-1 text-xs font-bold leading-tight ${mode === m.id ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleOnlineSearch} className="flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Buscar</span>
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" />
          <input
            className="field pl-10"
            type="search"
            placeholder={mode === 'online' ? 'Ej. yogur, arroz, atún…' : mode === 'recipes' ? 'Buscar comidas combinadas…' : 'Buscar en mis alimentos…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {mode === 'online' && (
          <button type="submit" className="btn-primary shrink-0" disabled={loading || !query.trim()} aria-label="Buscar en internet">
            {loading ? <Loader2 size={20} className="animate-spin" /> : <Globe size={20} />}
          </button>
        )}
      </form>

      {mode === 'mine' && (
        <ul className="space-y-2">
          {mine.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => onEdit(f)} className="card block w-full p-3 text-left active:scale-[0.99]">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="break-words font-bold leading-snug text-cream">{f.name}</p>
                  <p className="shrink-0 font-bold text-golden tabular-nums">{f.calories} kcal</p>
                </div>
                <p className="text-xs text-creamMuted tabular-nums">
                  cada {fmt(f.baseAmount)} {f.unitType} · P: {fmt(f.protein)}g · C: {fmt(f.carbs)}g · G: {fmt(f.fat)}g
                  {f.brand ? ` · ${f.brand}` : ''}
                </p>
                {f.portions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {f.portions.map((p) => (
                      <span key={p.id} className="rounded-full border border-line bg-surfaceHover px-2 py-0.5 text-xs text-creamMuted">
                        {p.label} ({fmt(p.gramsOrMl)}
                        {f.unitType})
                      </span>
                    ))}
                  </div>
                )}
              </button>
            </li>
          ))}
          {mine.length === 0 && (
            <li className="card p-4 text-sm text-creamMuted">
              No encontraste lo que buscás. Probá en{' '}
              <button type="button" className="font-bold text-golden underline" onClick={() => setMode('online')}>
                Buscar Online
              </button>{' '}
              o creá uno nuevo.
            </li>
          )}
        </ul>
      )}

      {mode === 'recipes' && (
        <ul className="space-y-2">
          {myRecipes.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onEditRecipe(r)} className="card block w-full p-3 text-left active:scale-[0.99]">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="break-words font-bold leading-snug text-cream">{r.name}</p>
                  <p className="shrink-0 font-bold text-golden tabular-nums">
                    {r.servings && r.servings > 1 ? `${Math.round(r.totalCalories / r.servings)} kcal/porción` : `${r.totalCalories} kcal`}
                  </p>
                </div>
                <p className="text-xs text-creamMuted tabular-nums">
                  {r.servings && r.servings > 1 ? `Tanda: ${r.totalCalories} kcal, rinde ${fmt(r.servings)} porciones${r.cookedWeightG ? ` (${fmt(r.cookedWeightG)} g)` : ''} · ` : ''}
                  P: {fmt(r.totalProtein)}g · C: {fmt(r.totalCarbs)}g · G: {fmt(r.totalFat)}g · {r.ingredients.length} ingredientes
                </p>
                <p className="mt-1 text-xs text-creamMuted">{r.ingredients.map((i) => `${i.portionLabel} ${i.foodName.toLowerCase()}`).join(' + ')}</p>
              </button>
            </li>
          ))}
          {myRecipes.length === 0 && (
            <li className="card p-4 text-sm text-creamMuted">
              Armá preparaciones con varios alimentos (un batido, un desayuno fijo) y cargalas al diario con un toque.
            </li>
          )}
        </ul>
      )}

      {mode === 'online' && (
        <div className="space-y-3">
          {errors.length > 0 && (
            <div role="alert" className="card flex gap-2 p-3 text-sm text-cream">
              <AlertCircle size={18} className="mt-0.5 shrink-0 text-golden" />
              <div>
                {errors.map((e) => (
                  <p key={e}>{e}</p>
                ))}
                <button type="button" className="mt-2 font-bold text-golden underline" onClick={() => onCreate({ ...blankDraft, name: query.trim() })}>
                  Cargarlo manualmente
                </button>
              </div>
            </div>
          )}
          {!results && !loading && <p className="text-sm text-creamMuted">Buscá en Open Food Facts y USDA. Los valores vienen cada 100 g.</p>}
          {results && results.length === 0 && !loading && errors.length === 0 && <p className="text-sm text-creamMuted">Sin resultados para “{query}”.</p>}
          <ul className="space-y-2">
            {results?.map((r) => (
              <li key={r.key} className="card p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 break-words font-bold leading-snug text-cream">{r.draft.name}</p>
                  <p className="shrink-0 font-bold text-golden tabular-nums">{r.draft.calories} kcal</p>
                </div>
                <p className="text-xs text-creamMuted tabular-nums">
                  {r.sourceLabel}
                  {r.draft.brand ? ` · ${r.draft.brand}` : ''} · cada 100 g · P: {fmt(r.draft.protein)}g · C: {fmt(r.draft.carbs)}g · G:{' '}
                  {fmt(r.draft.fat)}g
                </p>
                <button type="button" className="btn-secondary mt-2 w-full text-sm" onClick={() => onCreate(r.draft)}>
                  <Download size={16} /> Importar y configurar porciones
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {onImportShared && <ImportSharedField onImport={onImportShared} />}
    </div>
  );
}

function ImportSharedField({ onImport }: { onImport: (draft: FoodDraft) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    try {
      onImport(decodeFoodShare(code));
      setCode('');
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <details className="card p-3">
      <summary className="min-h-[36px] cursor-pointer py-1.5 text-sm font-semibold text-cream">Importar producto compartido</summary>
      <p className="mt-1 text-xs text-creamMuted">Pegá el enlace que te mandaron por WhatsApp (sirve si el enlace se abrió en el navegador y no en la app).</p>
      <div className="mt-2 flex gap-2">
        <input className="field min-w-0 flex-1" aria-label="Enlace o código del producto" placeholder="https://…/?importFood=…" value={code} onChange={(e) => setCode(e.target.value)} />
        <button type="button" className="btn-primary shrink-0" disabled={!code.trim()} onClick={submit}>
          Importar
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-[#D97706]">{error}</p>}
    </details>
  );
}
