export type TickStrength = 'light' | 'medium' | 'heavy';

export const HOLD_TICK_MS = 120;

/** Vibration ticks get stronger as a held button fills up, so the finger can feel how close it is to completing. */
export function holdTickStrength(progress: number): TickStrength {
  return progress < 0.4 ? 'light' : progress < 0.75 ? 'medium' : 'heavy';
}
