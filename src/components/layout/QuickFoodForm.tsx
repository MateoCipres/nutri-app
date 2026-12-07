import { useState } from 'react';
import { quickFoodError, type QuickFoodInput } from '../../utils/quickFood';

const num = (s: string): number | null => {
  const t = s.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const txt = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : String(n).replace('.', ','));

/**
 * "➕ Crear alimento rápido" dentro de la tarjeta (no es otra hoja): nombre, gramos/ml, kcal (obligatorias), macros
 * opcionales y "Guardar en mis alimentos". También sirve para revisar lo que estimó la IA.
 */
export function QuickFoodForm({
  initial,
  keepDefault,
  badge,
  submitLabel = 'Usar este alimento',
  onSubmit,
  onCancel,
}: {
  initial: QuickFoodInput;
  keepDefault: boolean;
  badge?: string;
  submitLabel?: string;
  onSubmit: (input: QuickFoodInput, keep: boolean) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [amount, setAmount] = useState(txt(initial.amount));
  const [unit, setUnit] = useState<'g' | 'ml'>(initial.unitType);
  const [kcal, setKcal] = useState(txt(initial.kcal));
  const [p, setP] = useState(txt(initial.protein));
  const [c, setC] = useState(txt(initial.carbs));
  const [f, setF] = useState(txt(initial.fat));
  const [keep, setKeep] = useState(keepDefault);
  const [error, setError] = useState<string | null>(null);
  const field = 'field h-11 min-h-0 text-base tabular-nums';

  const submit = () => {
    const k = num(kcal);
    const input: QuickFoodInput = { name, amount: num(amount) ?? 0, unitType: unit, kcal: k ?? NaN, protein: num(p), carbs: num(c), fat: num(f), portionLabel: initial.portionLabel };
    const e = k == null ? 'Las calorías son obligatorias.' : quickFoodError(input);
    if (e) {
      setError(e);
      return;
    }
    void onSubmit(input, keep);
  };

  return (
    <div className="mt-1.5 space-y-2 rounded-xl border border-line bg-charcoal p-3" data-testid="quick-food-form" onChangeCapture={() => setError(null)}>
      {badge && <p className="text-xs font-bold uppercase tracking-wide text-accent">{badge}</p>}
      <label className="block text-sm font-semibold text-cream">
        Nombre
        <input className="field mt-1 h-11 min-h-0 text-base" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-cream">
          Gramos / ml
          <span className="mt-1 flex gap-1">
            <input className={`${field} min-w-[80px] flex-1`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Gramos o ml" />
            <select className="field h-11 min-h-0 w-[64px] shrink-0 px-2 text-base" value={unit} onChange={(e) => setUnit(e.target.value as 'g' | 'ml')} aria-label="Unidad">
              <option value="g">g</option>
              <option value="ml">ml</option>
            </select>
          </span>
        </label>
        <label className="block text-sm font-semibold text-cream">
          Calorías (kcal)
          <input className={`${field} mt-1`} inputMode="decimal" value={kcal} onChange={(e) => setKcal(e.target.value)} aria-label="Calorías (kcal)" aria-required="true" />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ['Proteínas', p, setP],
            ['Carbos', c, setC],
            ['Grasas', f, setF],
          ] as const
        ).map(([label, v, set]) => (
          <label key={label} className="block text-xs font-semibold text-creamMuted">
            {label} (g)
            <input className={`${field} mt-1`} inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} aria-label={`${label} (g)`} />
          </label>
        ))}
      </div>
      <label className="flex min-h-[44px] items-center gap-3 text-sm text-cream">
        <input type="checkbox" className="h-6 w-6 shrink-0 accent-golden" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        <span>Guardar en mis alimentos (la próxima vez lo reconozco solo)</span>
      </label>
      {error && (
        <p role="alert" className="text-sm font-semibold text-avoid-ink">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn-secondary min-h-[48px] flex-1 text-base" onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" className="btn-primary min-h-[48px] flex-1 text-base" onClick={submit}>
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
