import { Droplet, Plus } from 'lucide-react';

/** Primer día: en vez de rachas en cero y métricas vacías, una bienvenida con el primer paso. */
export function WelcomeCard({ onAddMeal, onAddWater }: { onAddMeal: () => void; onAddWater?: () => void }) {
  return (
    <section className="card space-y-3 border-golden/50 p-4" aria-label="Bienvenida">
      <h2 className="text-lg font-extrabold leading-snug text-cream">Bienvenido a KCALA</h2>
      <p className="text-sm leading-relaxed text-creamMuted">Registrá tu primera comida o vaso de agua para iniciar tu seguimiento.</p>
      <div className={`grid gap-2 ${onAddWater ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <button type="button" className="btn-primary" onClick={onAddMeal}>
          <Plus size={18} strokeWidth={3} /> Comida
        </button>
        {onAddWater && (
          <button type="button" className="btn-secondary" onClick={onAddWater}>
            <Droplet size={18} /> Vaso de agua
          </button>
        )}
      </div>
    </section>
  );
}
