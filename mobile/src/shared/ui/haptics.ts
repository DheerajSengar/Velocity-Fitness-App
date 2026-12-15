import * as Haptics from 'expo-haptics';
import { HOLD_TICK_MS, holdTickStrength, type TickStrength } from './holdTicks';

const STYLE: Record<TickStrength, Haptics.ImpactFeedbackStyle> = {
  light: Haptics.ImpactFeedbackStyle.Light,
  medium: Haptics.ImpactFeedbackStyle.Medium,
  heavy: Haptics.ImpactFeedbackStyle.Heavy,
};

/** Vibration is a nicety: a device without a motor must never turn a button press into an error. */
const quietly = (p: Promise<void>) => void p.catch(() => undefined);

export const tap = (strength: TickStrength = 'light') => quietly(Haptics.impactAsync(STYLE[strength]));
export const success = () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const warning = () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));

/** Vibrates with growing strength until stopped. Returns the stop function. */
export function startHoldTicks(durationMs: number): () => void {
  const startedAt = Date.now();
  tap('light');
  const timer = setInterval(() => tap(holdTickStrength((Date.now() - startedAt) / durationMs)), HOLD_TICK_MS);
  return () => clearInterval(timer);
}
