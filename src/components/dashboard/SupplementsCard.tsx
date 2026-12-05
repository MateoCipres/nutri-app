import { useEffect, useState } from 'react';
import { Check, Pill, Settings2, ShoppingCart, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addSupplementToShopping, markSupplementTaken, needsRestock, unmarkSupplementTaken } from '../../services/supplementStock';
import { BottomSheet } from '../layout/MobileShell';
import { db } from '../../db/database';
import { parseLocaleNumber, round1 } from '../../services/nutritionMath';
import { formatSupplementAmount, supplementQuickAmounts } from '../../services/progressMath';
import { syncSupplementDiaryEntry } from '../../services/supplementDiary';
import { SupplementsView } from '../supplements/SupplementsView';
import type { Supplement, SupplementLog } from '../../types/nutrition';
import { currentTimeHHmm } from '../../utils/helpers';

interface SupplementsCardProps {
  date: string;
  supplements: Supplement[];
  logs: SupplementLog[];
  sex: 'M' | 'F';
  /** Abre el editor/escáner de suplementos (initial = null para uno nuevo). */
  onOpenEditor: (initial: Supplement | null, scan: boolean) => void;
}

function SupplementRow({ supplement, log, date }: { supplement: Supplement; log?: SupplementLog; date: string }) {
  const [freeText, setFreeText] = useState('');
  const taken = !!log;
  const quick = supplementQuickAmounts(supplement);

  useEffect(() => {
    setFreeText(log ? String(log.amountTaken) : '');
  }, [log?.amountTaken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Marcar descuenta 1 toma del stock; desmarcar la devuelve.
  const logTaken = (amountTaken: number) => markSupplementTaken(supplement, date, currentTimeHHmm(), amountTaken);
  const [shopMsg, setShopMsg] = useState<string | null>(null);

  async function toggle() {
    if (log?.id != null) await unmarkSupplementTaken(supplement, log, date);
    else await logTaken(supplement.defaultAmount);
  }

  async function setAmount(amount: number) {
    if (!(amount > 0)) return;
    if (log?.id != null) {
      await db.supplementLogs.update(log.id, { amountTaken: round1(amount) });
      await syncSupplementDiaryEntry(supplement, { ...log, amountTaken: round1(amount) }, date);
    } else await logTaken(round1(amount));
  }

  async function setTime(time: string) {
    if (!time || log?.id == null) return;
    await db.supplementLogs.update(log.id, { time });
    await syncSupplementDiaryEntry(supplement, { ...log, time }, date);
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
          <p className="break-words font-semibold leading-snug text-cream">{supplement.name}</p>
          <p className="text-xs text-creamMuted tabular-nums">
            {taken ? `${formatSupplementAmount(log!.amountTaken, supplement.unit)} · ${log!.time} ✓` : `Dosis: ${formatSupplementAmount(supplement.defaultAmount, supplement.unit)}`}
            {supplement.addMacrosToDiary && supplement.macrosPerServing && ' · suma al diario'}
          </p>
          {supplement.stockServings != null && !needsRestock(supplement) && (
            <p className="text-xs text-creamMuted tabular-nums">Stock: {supplement.stockServings} tomas</p>
          )}
        </div>
      </div>
      {needsRestock(supplement) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-[60px]">
          <span className="rounded-full border border-[#D97706]/60 bg-[#D97706]/15 px-2.5 py-1 text-xs font-bold text-amber-300 tabular-nums">
            {supplement.stockServings === 0 ? 'Sin stock' : `Quedan ${supplement.stockServings} ${supplement.stockServings === 1 ? 'toma' : 'tomas'}`}
          </span>
          <button
            type="button"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-golden/50 px-2.5 text-xs font-bold text-golden"
            onClick={async () => setShopMsg((await addSupplementToShopping(supplement)) ? 'Agregado a la lista de compras' : 'Ya está en la lista de compras')}
          >
            <ShoppingCart size={14} /> Agregar a Lista de Compras
          </button>
          {shopMsg && (
            <span role="status" className="text-xs text-creamMuted">
              {shopMsg}
            </span>
          )}
        </div>
      )}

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
            onChange={(e) => setTime(e.target.value)}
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

export function SupplementsCard({ date, supplements, logs, sex, onOpenEditor }: SupplementsCardProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const active = supplements.filter((s) => s.active);
  const takenCount = active.filter((s) => logs.some((l) => l.supplementId === s.id)).length;
  const openEditor = (initial: Supplement | null, scan: boolean) => {
    setManageOpen(false);
    onOpenEditor(initial, scan);
  };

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
        <p className="mt-2 text-sm text-creamMuted">No tenés suplementos activos. Tocá el engranaje para agregar o escanear uno.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {active.map((s) => (
            <SupplementRow key={s.id} supplement={s} date={date} log={logs.find((l) => l.supplementId === s.id)} />
          ))}
        </ul>
      )}

      <ShoppingList />

      <BottomSheet open={manageOpen} title="Mis suplementos" onClose={() => setManageOpen(false)}>
        <SupplementsView
          supplements={supplements}
          sex={sex}
          onScan={() => openEditor(null, true)}
          onCreateManual={() => openEditor(null, false)}
          onEdit={(s) => openEditor(s, false)}
        />
      </BottomSheet>
    </section>
  );
}

/** Lista de compras (reposición): tocar "Comprado" la saca de la lista. */
function ShoppingList() {
  const items = useLiveQuery(() => db.shoppingItems.orderBy('createdAt').toArray(), []);
  if (!items?.length) return null;
  return (
    <div className="mt-3 rounded-xl border border-line p-3">
      <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-cream">
        <ShoppingCart size={16} className="text-golden" /> Lista de compras ({items.length})
      </p>
      <ul className="divide-y divide-line">
        {items.map((it) => (
          <li key={it.id} className="flex items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 break-words text-sm text-cream">
              {it.name}
              {it.note ? <span className="text-creamMuted"> · {it.note}</span> : null}
            </span>
            <button type="button" className="chip chip-off min-h-[36px] shrink-0 text-xs" onClick={() => db.shoppingItems.delete(it.id!)}>
              <Check size={14} /> Comprado
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
