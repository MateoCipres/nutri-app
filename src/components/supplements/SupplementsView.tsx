import { Camera, ChevronDown, PencilLine, Plus } from 'lucide-react';
import { useState } from 'react';
import { SupplementBenefits } from './SupplementBenefits';
import { db } from '../../db/database';
import { formatSupplementAmount } from '../../services/progressMath';
import type { Supplement, SupplementCategory } from '../../types/nutrition';

const CATEGORY_LABEL: Record<SupplementCategory, string> = { creatina: 'Creatina', proteina: 'Proteína', vitaminas: 'Vitaminas', otro: 'Otro' };

interface SupplementsViewProps {
  supplements: Supplement[];
  sex: 'M' | 'F';
  onScan: () => void;
  onCreateManual: () => void;
  onEdit: (s: Supplement) => void;
}

function SupplementItemCard({ s, sex, onEdit }: { s: Supplement; sex: 'M' | 'F'; onEdit: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const m = s.macrosPerServing;
  return (
    <li className={`rounded-2xl border border-line bg-surface p-3 ${s.active ? '' : 'opacity-60'}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-cream">{s.name}</p>
          <p className="text-xs text-creamMuted tabular-nums">
            {CATEGORY_LABEL[s.category ?? 'otro']} · {s.servingLabel || formatSupplementAmount(s.defaultAmount, s.unit)}
            {m && ` · ${m.calories} kcal · P ${m.protein}g`}
          </p>
        </div>
        <button type="button" onClick={onEdit} aria-label={`Editar ${s.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover">
          <PencilLine size={18} />
        </button>
      </div>

      {!!s.benefitsSummary?.length && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {s.benefitsSummary.map((t) => (
            <span key={t} className="rounded-full border border-golden/40 px-2 py-0.5 text-[11px] font-semibold text-golden">
              {t}
            </span>
          ))}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4">
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-creamMuted">
          <input type="checkbox" className="h-5 w-5 accent-[#F5B700]" checked={s.active} onChange={(e) => db.supplements.update(s.id!, { active: e.target.checked })} />
          Activo
        </label>
        {m && (
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-creamMuted">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#F5B700]"
              checked={!!s.addMacrosToDiary}
              onChange={(e) => db.supplements.update(s.id!, { addMacrosToDiary: e.target.checked })}
            />
            Sumar macros al diario
          </label>
        )}
      </div>

      {!!s.ingredients?.length && (
        <>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="flex min-h-[40px] w-full items-center justify-between text-sm font-semibold text-golden"
          >
            ¿Qué te aporta?
            <ChevronDown size={18} className={`transition ${expanded ? 'rotate-180' : ''}`} />
          </button>
          {expanded && <SupplementBenefits ingredients={s.ingredients} sex={sex} />}
        </>
      )}
    </li>
  );
}

/** Lista de suplementos guardados con sus beneficios oficiales, y accesos para escanear o cargar uno nuevo. */
export function SupplementsView({ supplements, sex, onScan, onCreateManual, onEdit }: SupplementsViewProps) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-primary min-h-[48px]" onClick={onScan}>
          <Camera size={18} /> Escanear
        </button>
        <button type="button" className="btn-secondary min-h-[48px]" onClick={onCreateManual}>
          <Plus size={18} /> A mano
        </button>
      </div>
      {supplements.length === 0 ? (
        <p className="text-sm text-creamMuted">Todavía no cargaste suplementos.</p>
      ) : (
        <ul className="space-y-2">
          {supplements.map((s) => (
            <SupplementItemCard key={s.id} s={s} sex={sex} onEdit={() => onEdit(s)} />
          ))}
        </ul>
      )}
    </div>
  );
}
