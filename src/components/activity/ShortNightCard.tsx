import { Moon } from 'lucide-react';
import { formatSleep } from '../../utils/activitySleep';
import { shortNightTips } from '../../utils/sleepRecoveryImpact';

/** Noche corta (< 6,5 h): qué priorizar hoy en comidas, agua y cafeína. */
export function ShortNightCard({ hours }: { hours: number | null }) {
  const t = shortNightTips(hours);
  if (!t || hours == null) return null;
  return (
    <section className="rounded-2xl border border-golden/50 bg-surface p-3" aria-label="Dormiste poco">
      <p className="flex items-center gap-2 text-sm font-bold text-cream">
        <Moon size={18} className="shrink-0 text-accent" /> Dormiste {formatSleep(hours)}: hoy cuidate así
      </p>
      <ul className="mt-2 space-y-1 text-sm leading-snug text-creamMuted">
        {t.tips.map((tip) => (
          <li key={tip} className="flex gap-2">
            <span aria-hidden className="text-accent">•</span>
            <span>{tip}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-creamMuted">Ya sumamos los {t.extraWaterMl} ml a tu meta de agua de hoy.</p>
    </section>
  );
}
