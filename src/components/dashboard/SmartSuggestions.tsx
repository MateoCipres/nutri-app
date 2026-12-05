import { Sparkles } from 'lucide-react';
import { generateSmartSuggestions, type GoalResult } from '../../services/nutritionMath';
import type { FoodItem, Macros } from '../../types/nutrition';
import { fmt } from '../../utils/helpers';

interface SmartSuggestionsProps {
  goals: GoalResult;
  consumed: Macros;
  foods: FoodItem[];
}

export function SmartSuggestions({ goals, consumed, foods }: SmartSuggestionsProps) {
  const result = generateSmartSuggestions(goals, consumed, foods);

  return (
    <section className="card p-4" aria-label="Sugerencias">
      <div className="flex items-center gap-2">
        <Sparkles size={18} className="text-accent" />
        <h2 className="text-sm font-bold uppercase tracking-wide text-creamMuted">Sugerencias</h2>
      </div>
      <p className="mt-2 font-semibold text-cream">{result.headline}</p>

      {result.kind === 'suggestions' && (
        <ul className="mt-3 space-y-2">
          {result.suggestions.map((s) => (
            <li key={s.id} className="rounded-xl bg-surfaceHover px-3 py-2">
              <p className="text-sm text-cream">{s.text}</p>
              <p className="text-xs text-creamMuted tabular-nums">
                +{s.calories} kcal · +{fmt(s.protein)}g proteína
              </p>
            </li>
          ))}
        </ul>
      )}
      {result.kind === 'no_foods' && (
        <p className="mt-2 text-sm text-creamMuted">Cargá alimentos con porciones en la pestaña Base para recibir combinaciones.</p>
      )}
      {result.kind === 'no_match' && (
        <p className="mt-2 text-sm text-creamMuted">Ninguna porción guardada entra en lo que te falta sin pasarte. Probá con una cantidad exacta.</p>
      )}
    </section>
  );
}
