import { useState } from 'react';
import { Download } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { normalizeFoodName } from '../../db/officialFoods';
import type { FoodDraft } from '../../types/nutrition';

interface ImportFoodSheetProps {
  draft: FoodDraft | null;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Confirmación para sumar a la base un producto que compartió otro usuario de KCALA. Nunca pisa uno existente. */
export function ImportFoodSheet({ draft, onClose, onDone }: ImportFoodSheetProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const added = await db.transaction('rw', db.foods, async () => {
        const key = normalizeFoodName(`${draft.name} ${draft.brand ?? ''}`);
        const exists = (await db.foods.toArray()).some((f) => normalizeFoodName(`${f.name} ${f.brand ?? ''}`) === key);
        if (exists) return false;
        await db.foods.add({ ...draft, createdAt: Date.now() });
        return true;
      });
      onDone(added ? `"${draft.name}" se sumó a tu base` : `"${draft.name}" ya estaba en tu base`);
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open={!!draft}
      title="Producto compartido"
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary w-full" disabled={busy} onClick={save}>
          <Download size={18} /> Sumar a mi base
        </button>
      }
    >
      {draft && (
        <div className="space-y-3">
          <div>
            <p className="text-lg font-bold text-cream">{draft.name}</p>
            {draft.brand && <p className="text-sm text-creamMuted">{draft.brand}</p>}
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
            {(
              [
                ['Calorías', `${draft.calories} kcal`],
                ['Proteínas', `${draft.protein} g`],
                ['Carbohidratos', `${draft.carbs} g`],
                ['Grasas', `${draft.fat} g`],
                ...(draft.fiber != null ? [['Fibra', `${draft.fiber} g`]] : []),
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-surfaceHover px-3 py-2">
                <dt className="text-xs text-creamMuted">{k}</dt>
                <dd className="font-bold text-cream">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-creamMuted">
            Valores cada {draft.baseAmount} {draft.unitType}
            {draft.portions.length ? ` · Porciones: ${draft.portions.map((p) => `${p.label} (${p.gramsOrMl} ${draft.unitType})`).join(', ')}` : ''}.
          </p>
          {error && <p className="text-sm text-caution-ink">{error}</p>}
        </div>
      )}
    </BottomSheet>
  );
}
