/**
 * Impacto del sueño en la recuperación, las cargas y las comidas del día.
 * Criterio: Dattilo et al. (2011, Med Hypotheses) — la restricción de sueño baja la síntesis proteica
 * y sube el cortisol; ISSN / ACSM — recuperación de 24–72 h entre estímulos del mismo grupo muscular;
 * Spiegel et al. (2004, Ann Intern Med) — dormir poco sube la grelina y el apetito por harinas y dulces.
 */

export type SleepLevel = 'optima' | 'parcial' | 'insuficiente';

export interface SleepImpact {
  level: SleepLevel;
  hours: number;
  label: string;
  emoji: string;
  /** Horas extra de recuperación muscular para los grupos trabajados. */
  extraRestHours: [number, number];
  /** Segundos extra de descanso entre series pesadas. */
  extraSetRestSec: [number, number];
  /** ¿Conviene intentar subir el peso hoy? */
  allowProgression: boolean;
  training: string;
}

export const SLEEP_OPTIMAL_H = 7.5;
export const SLEEP_MIN_H = 6;
/** Por debajo de esto se muestra la tarjeta de comidas e hidratación en Hoy. */
export const SLEEP_SHORT_NIGHT_H = 6.5;
export const CAFFEINE_CUTOFF = '15:30';

export function sleepImpact(hours: number): SleepImpact {
  if (hours >= SLEEP_OPTIMAL_H) {
    return {
      level: 'optima',
      hours,
      label: 'Recuperación óptima',
      emoji: '🟢',
      extraRestHours: [0, 0],
      extraSetRestSec: [0, 0],
      allowProgression: true,
      training: 'Descanso normal entre sesiones (24–72 h según el grupo muscular). Si la última marca salió bien, probá subir el peso.',
    };
  }
  if (hours >= SLEEP_MIN_H) {
    return {
      level: 'parcial',
      hours,
      label: 'Recuperación parcial',
      emoji: '🟡',
      extraRestHours: [0, 0],
      extraSetRestSec: [30, 45],
      allowProgression: false,
      training: 'Descansá 30–45 s más entre series pesadas y mantené las cargas de la semana pasada, sin buscar máximos.',
    };
  }
  return {
    level: 'insuficiente',
    hours,
    label: 'Descanso insuficiente (< 6 h)',
    emoji: '🔴',
    extraRestHours: [12, 24],
    extraSetRestSec: [45, 60],
    allowProgression: false,
    training:
      'Con menos de 6 h baja la síntesis de proteína muscular y sube el cortisol: priorizá técnica, bajá 1–2 series o un 10–20 % la carga, y sumá 12–24 h de recuperación a los músculos que trabajes.',
  };
}

/** Ajusta la ventana de descanso de un entreno según cómo dormiste. */
export function adjustRestForSleep(rest: { minHours: number; maxHours: number }, impact: SleepImpact | null): { minHours: number; maxHours: number; label: string; extra: boolean } {
  const [a, b] = impact?.extraRestHours ?? [0, 0];
  const minHours = rest.minHours + a;
  const maxHours = rest.maxHours + b;
  return { minHours, maxHours, label: minHours === maxHours ? `${minHours} h` : `${minHours}–${maxHours} h`, extra: a + b > 0 };
}

export interface ShortNightTips {
  extraWaterMl: number;
  caffeineCutoff: string;
  tips: string[];
}

/** Tarjeta de Hoy tras una noche corta (< 6,5 h): proteína magra, fibra, agua y cafeína. */
export function shortNightTips(hours: number | null | undefined): ShortNightTips | null {
  if (hours == null || hours >= SLEEP_SHORT_NIGHT_H) return null;
  const extraWaterMl = hours < SLEEP_MIN_H ? 500 : 250;
  return {
    extraWaterMl,
    caffeineCutoff: CAFFEINE_CUTOFF,
    tips: [
      'Priorizá proteína magra y fibra en cada comida: frenan el hambre extra por harinas y dulces que trae dormir poco.',
      `Sumá ${extraWaterMl} ml de agua a tu meta de hoy.`,
      `Nada de cafeína (café, mate, energizantes) después de las ${CAFFEINE_CUTOFF} para dormir mejor esta noche.`,
    ],
  };
}
