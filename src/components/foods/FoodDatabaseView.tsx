import { useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, Download, Globe, Loader2, Plus, Search } from 'lucide-react';
import { searchOnlineFoods, type OnlineFoodResult } from '../../services/foodApiService';
import type { FoodDraft, FoodItem } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';

interface FoodDatabaseViewProps {
  foods: FoodItem[];
  onEdit: (food: FoodItem) => void;
  onCreate: (draft?: FoodDraft) => void;
}

export function FoodDatabaseView({ foods, onEdit, onCreate }: FoodDatabaseViewProps) {
  const [mode, setMode] = useState<'mine' | 'online'>('mine');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<OnlineFoodResult[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const mine = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? foods.filter((f) => `${f.name} ${f.brand ?? ''}`.toLowerCase().includes(q)) : foods;
  }, [foods, query]);

  async function handleOnlineSearch(e?: FormEvent) {
    e?.preventDefault();
    if (!query.trim() || loading) return;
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
        <button type="button" className="btn-primary" onClick={() => onCreate()}>
          <Plus size={20} strokeWidth={3} /> Nuevo
        </button>
      </header>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface p-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'mine'}
          onClick={() => setMode('mine')}
          className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === 'mine' ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
        >
          Mis Alimentos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'online'}
          onClick={() => setMode('online')}
          className={`min-h-[44px] rounded-lg text-sm font-bold ${mode === 'online' ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
        >
          Buscar en Internet
        </button>
      </div>

      <form onSubmit={handleOnlineSearch} className="flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Buscar</span>
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-creamMuted" />
          <input
            className="field pl-10"
            type="search"
            placeholder={mode === 'mine' ? 'Buscar en mis alimentos…' : 'Ej. yogur, arroz, atún…'}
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

      {mode === 'mine' ? (
        <ul className="space-y-2">
          {mine.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => onEdit(f)} className="card block w-full p-3 text-left active:scale-[0.99]">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate font-bold text-cream">{f.name}</p>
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
              No encontraste lo que buscás. Probá en <button type="button" className="font-bold text-golden underline" onClick={() => setMode('online')}>Buscar en Internet</button> o creá uno nuevo.
            </li>
          )}
        </ul>
      ) : (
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
          {results && results.length === 0 && !loading && errors.length === 0 && (
            <p className="text-sm text-creamMuted">Sin resultados para “{query}”.</p>
          )}
          <ul className="space-y-2">
            {results?.map((r) => (
              <li key={r.key} className="card p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate font-bold text-cream">{r.draft.name}</p>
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
    </div>
  );
}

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
