import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * "↩️ Me equivoqué, deshacer": después de cada registro (comida, agua/mate, remedio, alimento libre, guardado por voz)
 * aparece 8 segundos un cartel que revierte exactamente esa operación.
 */

interface UndoEntry {
  id: number;
  label: string;
  revert: () => Promise<unknown> | unknown;
}

const UndoCtx = createContext<(label: string, revert: UndoEntry['revert']) => void>(() => {});

export const useUndo = () => useContext(UndoCtx);

export const UNDO_MS = 8000;

export function UndoProvider({ children }: { children: ReactNode }) {
  const [entry, setEntry] = useState<UndoEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const offer = useCallback((label: string, revert: UndoEntry['revert']) => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++seq.current;
    setEntry({ id, label, revert });
    timer.current = setTimeout(() => setEntry((e) => (e?.id === id ? null : e)), UNDO_MS);
  }, []);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const undo = async () => {
    if (!entry || busy) return;
    setBusy(true);
    try {
      await entry.revert();
    } finally {
      setBusy(false);
      setEntry(null);
    }
  };

  return (
    <UndoCtx.Provider value={offer}>
      {children}
      {entry && (
        <div className="undo-banner" role="status" aria-live="polite" data-testid="undo-banner">
          <p className="min-w-0 flex-1 break-words text-base font-semibold text-cream">{entry.label}</p>
          <button type="button" disabled={busy} className="btn-primary min-h-[52px] shrink-0 px-3 text-base" onClick={() => void undo()}>
            ↩️ Me equivoqué, deshacer
          </button>
        </div>
      )}
    </UndoCtx.Provider>
  );
}
