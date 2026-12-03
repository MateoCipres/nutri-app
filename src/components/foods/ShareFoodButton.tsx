import { useState } from 'react';
import { Copy, Share2 } from 'lucide-react';
import { encodeFoodShare, foodShareUrl } from '../../utils/foodShare';
import type { FoodDraft } from '../../types/nutrition';

/** Comparte el producto como enlace: otro familiar con KCALA lo importa con 1 toque, sin escanear ni tipear. */
export function ShareFoodButton({ food }: { food: FoodDraft }) {
  const [status, setStatus] = useState<string | null>(null);
  const url = foodShareUrl(window.location.origin, encodeFoodShare(food));
  const text = `${food.name}${food.brand && !food.brand.startsWith('Ref:') ? ` (${food.brand})` : ''} en KCALA: ${food.calories} kcal cada ${food.baseAmount} ${food.unitType}. Tocá para sumarlo a tu base:`;

  async function share() {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: food.name, text, url });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Enlace copiado. Si el otro celular usa iPhone con KCALA instalada, que lo pegue en Base → "Importar producto compartido".');
    } catch {
      setStatus(url);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <p className="text-sm font-semibold text-cream">Compartir este producto</p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-secondary" onClick={share}>
          <Share2 size={16} /> WhatsApp
        </button>
        <button type="button" className="btn-secondary" onClick={copy}>
          <Copy size={16} /> Copiar enlace
        </button>
      </div>
      {status && (
        <p role="status" className="break-all text-xs text-creamMuted">
          {status}
        </p>
      )}
    </div>
  );
}
