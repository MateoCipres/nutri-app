import { useEffect, useState } from 'react';
import { Check, Pill, Plus, Settings2, Trash2 } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { parseLocaleNumber, round1 } from '../../services/nutritionMath';
import { formatSupplementAmount, supplementQuickAmounts } from '../../services/progressMath';
import type { Supplement, SupplementLog } from '../../types/nutrition';
import { currentTimeHHmm } from '../../utils/helpers';

interface SupplementsCardProps {
  date: string;
  supplements: Supplement[];
  logs: SupplementLog[];
}

const UNITS = ['g', 'mg', 'mcg', 'cápsula', 'comprimido', 'ml', 'gota', 'unidad'];

function SupplementRow({ supplement, log, date }: { supplement: Supplement; log?: SupplementLog; date: string }) {
  const [freeText, setFreeText] = useState('');
  const taken = !!log;
  const quick = supplementQuickAmounts(supplement);

  useEffect(() => {
    setFreeText(log ? String(log.amountTaken) : '');
  }, [log?.amountTaken]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggle() {
    if (log?.id != null) await db.supplementLogs.delete(log.id);
    else await db.supplementLogs.add({ date, supplementId: supplement.id!, time: currentTimeHHmm(), amountTaken: supplement.defaultAmount });
  }

  async function setAmount(amount: number) {
    if (!(amount > 0)) return;
    if (log?.id != null) await db.supplementLogs.update(log.id, { amountTaken: round1(amount) });
    else await db.supplementLogs.add({ date, supplementId: supplement.id!, time: currentTimeHHmm(), amountTaken: round1(amount) });
  }

  return (
    <li className="py-2">
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={taken}
          aria-label={`${supplement.name} ${taken ? 'tomado' : 'sin tomar'}`}
          onClick={toggle}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 transition active:scale-95 ${
            taken ? 'border-golden bg-golden text-charcoal' : 'border-line bg-surfaceHover text-transparent'
          }`}
        >
          <Check size={26} strokeWidth={3.5} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-cream">{supplement.name}</p>
          <p className="text-xs text-creamMuted tabular-nums">
            {taken ? `${formatSupplementAmount(log!.amountTaken, supplement.unit)} · ${log!.time} ✓` : `Dosis: ${formatSupplementAmount(supplement.defaultAmount, supplement.unit)}`}
          </p>
        </div>
      </div>

      {taken && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-[60px]">
          {quick.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAmount(a)}
              className={`chip min-h-[36px] ${log!.amountTaken === a ? 'chip-on' : 'chip-off'}`}
            >
              {formatSupplementAmount(a, supplement.unit)}
            </button>
          ))}
          <input
            aria-label={`Cantidad libre de ${supplement.name}`}
            inputMode="decimal"
            className="field h-10 min-h-[40px] w-16 px-2 text-center text-sm"
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            onBlur={() => setAmount(parseLocaleNumber(freeText))}
            onKeyDown={(e) => e.key === 'Enter' && setAmount(parseLocaleNumber(freeText))}
          />
          <input
            type="time"
            aria-label={`Hora de toma de ${supplement.name}`}
            className="field h-10 min-h-[40px] w-[104px] px-2 text-sm"
            value={log!.time}
            onChange={(e) => e.target.value && db.supplementLogs.update(log!.id!, { time: e.target.value })}
          />
          <button
            type="button"
            aria-label={`Borrar registro de ${supplement.name}`}
            onClick={toggle}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
          >
            <Trash2 size={16} />
          </button>
        </div>
      )}
    </li>
  );
}

function ManageRow({ s }: { s: Supplement }) {
  const [name, setName] = useState(s.name);
  const [amount, setAmount] = useState(String(s.defaultAmount));
  const [unit, setUnit] = useState(s.unit);
  const dirty = name !== s.name || amount !== String(s.defaultAmount) || unit !== s.unit;

  return (
    <li className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex items-center gap-2">
        <input aria-label="Nombre del suplemento" className="field min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="flex min-h-[44px] shrink-0 items-center gap-2 text-sm text-creamMuted">
          Activo
          <input
            type="checkbox"
            className="h-6 w-6 accent-[#F5B700]"
            checked={s.active}
            onChange={(e) => db.supplements.update(s.id!, { active: e.target.checked })}
          />
        </label>
      </div>
      <div className="flex gap-2">
        <input aria-label="Dosis objetivo" inputMode="decimal" className="field w-24" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <select aria-label="Unidad" className="field flex-1" value={unit} onChange={(e) => setUnit(e.target.value)}>
          {[...new Set([...UNITS, s.unit])].map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
        {dirty && (
          <button
            type="button"
            className="btn-primary shrink-0 px-3"
            aria-label="Guardar suplemento"
            onClick={() => {
              const a = parseLocaleNumber(amount);
              if (name.trim() && a > 0) db.supplements.update(s.id!, { name: name.trim(), defaultAmount: round1(a), unit });
            }}
          >
            <Check size={18} strokeWidth={3} />
          </button>
        )}
      </div>
    </li>
  );
}

export function SupplementsCard({ date, supplements, logs }: SupplementsCardProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAmount, setNewAmount] = useState('1');
  const [newUnit, setNewUnit] = useState('cápsula');
  const active = supplements.filter((s) => s.active);
  const takenCount = active.filter((s) => logs.some((l) => l.supplementId === s.id)).length;

  async function addSupplement() {
    const a = parseLocaleNumber(newAmount);
    if (!newName.trim() || !(a > 0)) return;
    await db.supplements.add({ name: newName.trim(), defaultAmount: round1(a), unit: newUnit, active: true, createdAt: Date.now() });
    setNewName('');
    setNewAmount('1');
  }

  return (
    <section className="card p-4" aria-label="Suplementación del Día">
      <div className="flex items-center gap-2">
        <Pill size={20} className="shrink-0 text-golden" />
        <h2 className="flex-1 text-base font-bold text-cream">Suplementación del Día</h2>
        <span className="text-sm text-creamMuted tabular-nums">
          {takenCount}/{active.length}
        </span>
        <button
          type="button"
          onClick={() => setManageOpen(true)}
          aria-label="Gestionar suplementos"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-creamMuted hover:bg-surfaceHover"
        >
          <Settings2 size={18} />
        </button>
      </div>

      {active.length === 0 ? (
        <p className="mt-2 text-sm text-creamMuted">No tenés suplementos activos. Tocá el engranaje para agregar.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {active.map((s) => (
            <SupplementRow key={s.id} supplement={s} date={date} log={logs.find((l) => l.supplementId === s.id)} />
          ))}
        </ul>
      )}

      <BottomSheet open={manageOpen} title="Mis suplementos" onClose={() => setManageOpen(false)}>
        <div className="space-y-4">
          <ul className="space-y-2">
            {supplements.map((s) => (
              <ManageRow key={s.id} s={s} />
            ))}
          </ul>
          <fieldset className="space-y-2 rounded-2xl border border-line p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-creamMuted">Agregar suplemento</legend>
            <input aria-label="Nombre" className="field" placeholder="Ej. Omega 3, Vitamina D, Magnesio" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <div className="flex gap-2">
              <input aria-label="Dosis" inputMode="decimal" className="field w-24" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
              <select aria-label="Unidad" className="field flex-1" value={newUnit} onChange={(e) => setNewUnit(e.target.value)}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn-primary w-full" disabled={!newName.trim()} onClick={addSupplement}>
              <Plus size={18} strokeWidth={3} /> Agregar
            </button>
          </fieldset>
        </div>
      </BottomSheet>
    </section>
  );
}
