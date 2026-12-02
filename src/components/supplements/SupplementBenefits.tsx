import { BadgeCheck, Info } from 'lucide-react';
import { analyzeSupplementIngredients, type BenefitSource } from '../../services/supplementBenefitsData';
import type { SupplementIngredient } from '../../types/nutrition';

const SOURCE_STYLE: Record<BenefitSource, string> = {
  EFSA: 'border-golden/50 text-golden',
  NIH: 'border-golden/50 text-golden',
  ISSN: 'border-line text-creamMuted',
};

/** Tarjeta "¿Qué te aporta este suplemento?" según la base oficial NIH / EFSA / ISSN. */
export function SupplementBenefits({ ingredients, sex }: { ingredients: SupplementIngredient[]; sex: 'M' | 'F' }) {
  const analysis = analyzeSupplementIngredients(ingredients, sex);

  return (
    <section className="rounded-2xl border border-golden/40 bg-charcoal p-4" aria-label="¿Qué te aporta este suplemento?">
      <h3 className="flex items-center gap-2 text-base font-bold text-cream">
        <BadgeCheck size={20} className="shrink-0 text-golden" /> ¿Qué te aporta este suplemento?
      </h3>

      {analysis.matches.length === 0 ? (
        <p className="mt-2 text-sm text-creamMuted">
          Ningún ingrediente coincide con la base oficial. Revisá los nombres (ej. “Vitamina B12”, “Magnesio”, “Creatina”).
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {analysis.summary.map((tag) => (
              <span key={tag} className="rounded-full bg-golden px-3 py-1 text-xs font-bold text-charcoal">
                {tag}
              </span>
            ))}
          </div>
          <ul className="mt-3 space-y-3">
            {analysis.matches.map((m) => (
              <li key={m.nutrient.key} className="rounded-xl border border-line bg-surface p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <p className="font-semibold text-cream">{m.nutrient.label}</p>
                  <p className="text-xs text-creamMuted tabular-nums">
                    {m.amount || 's/ dato'}
                    {m.percentOfReference != null && <span className="font-bold text-golden"> · {m.percentOfReference}% {m.nutrient.reference?.kind}</span>}
                  </p>
                </div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-creamMuted">{m.nutrient.category}</p>
                <ul className="mt-1.5 space-y-1">
                  {m.nutrient.benefits.map((b) => (
                    <li key={b.text} className="flex gap-2 text-sm leading-snug text-cream">
                      <span className={`mt-0.5 h-fit shrink-0 rounded border px-1 text-[10px] font-bold ${SOURCE_STYLE[b.source]}`}>{b.source}</span>
                      <span className="min-w-0">{b.text}</span>
                    </li>
                  ))}
                </ul>
                {m.nutrient.reference?.note && <p className="mt-1.5 text-xs text-creamMuted">{m.nutrient.reference.note}</p>}
              </li>
            ))}
          </ul>
        </>
      )}

      {analysis.unmatched.length > 0 && (
        <p className="mt-3 text-xs text-creamMuted">Sin datos oficiales: {analysis.unmatched.map((u) => u.name).join(', ')}.</p>
      )}
      <p className="mt-3 flex gap-1.5 text-[11px] leading-snug text-creamMuted">
        <Info size={14} className="mt-px shrink-0" />
        Información de EFSA (declaraciones autorizadas en la UE), NIH (dosis de referencia para adultos) e ISSN. No reemplaza la consulta médica.
      </p>
    </section>
  );
}
