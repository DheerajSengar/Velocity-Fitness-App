import * as Haptics from 'expo-haptics';
import { HOLD_TICK_MS, holdTickStrength, type TickStrength } from './holdTicks';

const STYLE: Record<TickStrength, Haptics.ImpactFeedbackStyle> = {
  light: Haptics.ImpactFeedbackStyle.Light,
  medium: Haptics.ImpactFeedbackStyle.Medium,
  heavy: Haptics.ImpactFeedbackStyle.Heavy,
};

/** Vibration is a nicety: a device without a motor must never turn a button press into an error. */
const quietly = (p: Promise<void>) => void p.catch(() => undefined);

export type HapticKind = TickStrength | 'selection' | 'success' | 'warning' | 'error';

export const tap = (strength: TickStrength = 'light') => quietly(Haptics.impactAsync(STYLE[strength]));
export const selection = () => quietly(Haptics.selectionAsync());
export const success = () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const warning = () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
export const error = () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));

export function triggerHaptic(kind: HapticKind) {
  if (kind === 'selection') selection();
  else if (kind === 'success') success();
  else if (kind === 'warning') warning();
  else if (kind === 'error') error();
  else tap(kind);
}

/** Vibrates with growing strength until stopped. Returns the stop function. */
export function startHoldTicks(durationMs: number): () => void {
  const startedAt = Date.now();
  tap('light');
  const timer = setInterval(() => tap(holdTickStrength((Date.now() - startedAt) / durationMs)), HOLD_TICK_MS);
  return () => clearInterval(timer);
}
