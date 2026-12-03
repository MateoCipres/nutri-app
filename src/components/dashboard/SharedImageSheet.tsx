import { useEffect, useState } from 'react';
import { ScanLine, UtensilsCrossed } from 'lucide-react';
import { BottomSheet } from '../layout/MobileShell';

interface SharedImageSheetProps {
  file: File | null;
  onClose: () => void;
  onPlate: (file: File) => void;
  onLabel: (file: File) => void;
}

/** Imagen compartida desde otra app: ¿es un plato o una etiqueta nutricional? */
export function SharedImageSheet({ file, onClose, onPlate, onLabel }: SharedImageSheetProps) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  return (
    <BottomSheet open={!!file} title="¿Qué compartiste?" onClose={onClose}>
      {file && (
        <div className="space-y-3">
          {url && <img src={url} alt="Imagen compartida" className="max-h-48 w-full rounded-xl object-contain bg-charcoal" />}
          <button type="button" className="btn-primary min-h-[56px] w-full" onClick={() => onPlate(file)}>
            <UtensilsCrossed size={18} /> Un plato de comida
          </button>
          <button type="button" className="btn-secondary min-h-[56px] w-full" onClick={() => onLabel(file)}>
            <ScanLine size={18} /> Una etiqueta nutricional
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
