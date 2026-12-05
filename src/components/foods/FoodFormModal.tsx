import { ShareFoodButton } from './ShareFoodButton';
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { parseLocaleNumber, round1 } from '../../services/nutritionMath';
import type { FoodDraft, FoodItem } from '../../types/nutrition';
import { uid } from '../../utils/helpers';

interface FoodFormModalProps {
  open: boolean;
  initial: FoodDraft | null;
  notice?: string;
  onClose: () => void;
  onSaved?: (id: number) => void;
}

interface PortionRow {
  id: string;
  label: string;
  amount: string;
}

const emptyDraft: FoodDraft = {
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

const SOURCE_LABEL: Record<FoodItem['source'], string> = {
  manual: 'Manual',
  ocr: 'Escaneo de etiqueta',
  openfoodfacts: 'Open Food Facts',
  usda: 'USDA',
  catalogo: 'Catálogo KCALA',
};

const toText = (n: number) => (n ? String(n) : '');

export function FoodFormModal({ open, initial, notice, onClose, onSaved }: FoodFormModalProps) {
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unitType, setUnitType] = useState<'g' | 'ml'>('g');
  const [base, setBase] = useState('100');
  const [kcal, setKcal] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fiber, setFiber] = useState('');
  const [portions, setPortions] = useState<PortionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const draft = initial ?? emptyDraft;

  useEffect(() => {
    if (!open) return;
    const d = initial ?? emptyDraft;
    setName(d.name);
    setBrand(d.brand ?? '');
    setUnitType(d.unitType);
    setBase(toText(d.baseAmount) || '100');
    setKcal(toText(d.calories));
    setProtein(toText(d.protein));
    setCarbs(toText(d.carbs));
    setFat(toText(d.fat));
    setFiber(d.fiber != null ? String(d.fiber) : '');
    setPortions(d.portions.map((p) => ({ id: p.id, label: p.label, amount: String(p.gramsOrMl) })));
    setError(null);
    setConfirmDelete(false);
  }, [open, initial]);

  const updatePortion = (id: string, patch: Partial<PortionRow>) =>
    setPortions((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function handleSave() {
    const values = {
      baseAmount: parseLocaleNumber(base),
      calories: parseLocaleNumber(kcal || '0'),
      protein: parseLocaleNumber(protein || '0'),
      carbs: parseLocaleNumber(carbs || '0'),
      fat: parseLocaleNumber(fat || '0'),
      fiber: fiber.trim() ? parseLocaleNumber(fiber) : null,
    };
    if (!name.trim()) return setError('Poné un nombre al alimento.');
    if (!(values.baseAmount > 0)) return setError('La porción de referencia tiene que ser mayor a 0.');
    if ([values.calories, values.protein, values.carbs, values.fat, values.fiber ?? 0].some((v) => !Number.isFinite(v) || v < 0)) {
      return setError('Revisá los valores nutricionales: tienen que ser números positivos (podés usar coma).');
    }
    const cleanPortions = [];
    for (const row of portions) {
      if (!row.label.trim() && !row.amount.trim()) continue;
      const amount = parseLocaleNumber(row.amount);
      if (!row.label.trim() || !(amount > 0)) return setError('Cada porción necesita un nombre y una cantidad mayor a 0.');
      cleanPortions.push({ id: row.id, label: row.label.trim(), gramsOrMl: round1(amount) });
    }

    const food: FoodItem = {
      name: name.trim(),
      brand: brand.trim() || undefined,
      unitType,
      baseAmount: round1(values.baseAmount),
      calories: Math.round(values.calories),
      protein: round1(values.protein),
      carbs: round1(values.carbs),
      fat: round1(values.fat),
      ...(values.fiber != null ? { fiber: round1(values.fiber) } : {}),
      portions: cleanPortions,
      source: draft.source,
      createdAt: draft.createdAt ?? Date.now(),
    };

    setSaving(true);
    try {
      let id: number;
      if (draft.id != null) {
        id = draft.id;
        await db.foods.put({ ...food, id });
      } else {
        id = await db.foods.add(food);
      }
      onSaved?.(id);
      onClose();
    } catch (err) {
      setError(`No se pudo guardar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (draft.id == null) return;
    if (!confirmDelete) return setConfirmDelete(true);
    await db.foods.delete(draft.id);
    onClose();
  }

  const numField = (label: string, value: string, set: (v: string) => void, suffix: string) => (
    <label className="block">
      <span className="field-label">{label}</span>
      <span className="relative block">
        <input inputMode="decimal" className="field pr-12 tabular-nums" value={value} onChange={(e) => set(e.target.value)} placeholder="0" />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-creamMuted">{suffix}</span>
      </span>
    </label>
  );

  return (
    <BottomSheet
      open={open}
      title={draft.id != null ? 'Editar alimento' : 'Nuevo alimento'}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          {draft.id != null && (
            <button type="button" className="btn-secondary shrink-0" onClick={handleDelete} aria-label="Eliminar alimento">
              <Trash2 size={18} />
              {confirmDelete ? 'Confirmar' : ''}
            </button>
          )}
          <button type="button" className="btn-primary flex-1" onClick={handleSave} disabled={saving}>
            <Save size={18} /> {saving ? 'Guardando…' : 'Guardar alimento'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {notice && <p className="rounded-xl border border-golden/40 bg-golden/10 px-3 py-2 text-sm text-cream">{notice}</p>}
        <p className="text-xs text-creamMuted">Origen: {SOURCE_LABEL[draft.source]}</p>

        <label className="block">
          <span className="field-label">Nombre</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Pasta de maní" />
        </label>
        <label className="block">
          <span className="field-label">Marca (opcional)</span>
          <input className="field" value={brand} onChange={(e) => setBrand(e.target.value)} />
        </label>

        <div>
          <span className="field-label">Valores nutricionales cada…</span>
          <div className="flex gap-2">
            <input
              aria-label="Porción de referencia"
              inputMode="decimal"
              className="field flex-1 tabular-nums"
              value={base}
              onChange={(e) => setBase(e.target.value)}
            />
            <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-charcoal p-1">
              {(['g', 'ml'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnitType(u)}
                  aria-pressed={unitType === u}
                  className={`min-h-[40px] min-w-[48px] rounded-lg text-sm font-bold ${unitType === u ? 'bg-golden text-charcoal' : 'text-creamMuted'}`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {numField('Calorías', kcal, setKcal, 'kcal')}
          {numField('Proteínas', protein, setProtein, 'g')}
          {numField('Carbohidratos', carbs, setCarbs, 'g')}
          {numField('Grasas', fat, setFat, 'g')}
          {numField('Fibra (opcional)', fiber, setFiber, 'g')}
        </div>

        <div>
          <span className="field-label">Porciones caseras</span>
          <ul className="space-y-2">
            {portions.map((row) => (
              <li key={row.id} className="flex gap-2">
                <input
                  aria-label="Nombre de la porción"
                  className="field min-w-0 flex-1"
                  value={row.label}
                  placeholder="1 cucharada"
                  onChange={(e) => updatePortion(row.id, { label: e.target.value })}
                />
                <span className="relative w-24 shrink-0">
                  <input
                    aria-label={`Cantidad en ${unitType}`}
                    inputMode="decimal"
                    className="field pr-8 tabular-nums"
                    value={row.amount}
                    placeholder="15"
                    onChange={(e) => updatePortion(row.id, { amount: e.target.value })}
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-creamMuted">{unitType}</span>
                </span>
                <button
                  type="button"
                  aria-label="Quitar porción"
                  onClick={() => setPortions((rows) => rows.filter((r) => r.id !== row.id))}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
                >
                  <X size={18} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn-secondary mt-2 w-full"
            onClick={() => setPortions((rows) => [...rows, { id: uid(), label: '', amount: '' }])}
          >
            <Plus size={18} /> Agregar porción
          </button>
        </div>

        {draft.id != null && <ShareFoodButton food={draft} />}

        {error && (
          <p role="alert" className="rounded-xl border border-line bg-surfaceHover px-3 py-2 text-sm text-cream">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
