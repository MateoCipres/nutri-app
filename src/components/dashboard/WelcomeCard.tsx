import { Droplet, Plus, Stethoscope } from 'lucide-react';

/** Primer día: en vez de rachas en cero y métricas vacías, una bienvenida con el primer paso. */
export function WelcomeCard({ onAddMeal, onAddWater, onPrescribed }: { onAddMeal: () => void; onAddWater?: () => void; onPrescribed?: () => void }) {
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
      {onPrescribed && (
        <button type="button" className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-line px-3 text-left text-sm text-creamMuted" onClick={onPrescribed}>
          <Stethoscope size={16} className="shrink-0 text-golden" />
          <span>¿Seguís una dieta indicada por tu médico? <span className="font-semibold text-golden">Modo Dieta Recetada 📋</span></span>
        </button>
      )}
    </section>
  );
}
