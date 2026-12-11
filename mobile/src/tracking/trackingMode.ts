import type { TrackingMode } from './types';

export type PermissionStatus = 'granted' | 'denied' | 'blocked' | 'undetermined';

export interface PermissionSnapshot {
  readonly foreground: PermissionStatus;
  readonly background: PermissionStatus;
  readonly notifications: PermissionStatus;
  /** The device-wide location switch (GPS) is on. */
  readonly servicesEnabled: boolean;
}

export type TrackingBlocker = 'location_services_off' | 'foreground_denied' | 'foreground_blocked' | 'foreground_undetermined';
export type TrackingWarning = 'background_not_granted' | 'notifications_not_granted';

export interface TrackingDecision {
  readonly canTrack: boolean;
  /** null when canTrack is false. */
  readonly mode: TrackingMode | null;
  readonly blocker: TrackingBlocker | null;
  readonly warnings: readonly TrackingWarning[];
}

/**
 * Pure decision: what can the app do with the permissions it currently has?
 *  - No foreground permission or GPS switched off: cannot track.
 *  - Foreground + background: track in the background with a foreground service (survives screen lock).
 *  - Foreground only: track while the app stays open and on screen; warn that locking the phone may stop it.
 */
export function decideTracking(p: PermissionSnapshot): TrackingDecision {
  if (!p.servicesEnabled) return { canTrack: false, mode: null, blocker: 'location_services_off', warnings: [] };
  if (p.foreground !== 'granted') {
    const blocker: TrackingBlocker =
      p.foreground === 'blocked' ? 'foreground_blocked' : p.foreground === 'denied' ? 'foreground_denied' : 'foreground_undetermined';
    return { canTrack: false, mode: null, blocker, warnings: [] };
  }
  const warnings: TrackingWarning[] = [];
  if (p.notifications !== 'granted') warnings.push('notifications_not_granted');
  if (p.background !== 'granted') {
    warnings.push('background_not_granted');
    return { canTrack: true, mode: 'foreground', blocker: null, warnings };
  }
  return { canTrack: true, mode: 'background', blocker: null, warnings };
}
