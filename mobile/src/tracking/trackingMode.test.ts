import { describe, expect, it } from 'vitest';
import { decideTracking, type PermissionSnapshot } from './trackingMode';

const base: PermissionSnapshot = { foreground: 'granted', background: 'granted', notifications: 'granted', servicesEnabled: true };

describe('decideTracking', () => {
  it('uses background mode when everything is granted', () => {
    expect(decideTracking(base)).toEqual({ canTrack: true, mode: 'background', blocker: null, warnings: [] });
  });

  it('falls back to foreground mode with a warning when background is not granted', () => {
    for (const background of ['denied', 'blocked', 'undetermined'] as const) {
      const d = decideTracking({ ...base, background });
      expect(d.mode).toBe('foreground');
      expect(d.canTrack).toBe(true);
      expect(d.warnings).toContain('background_not_granted');
    }
  });

  it('still tracks, with a warning, when notifications are not granted', () => {
    const d = decideTracking({ ...base, notifications: 'denied' });
    expect(d.mode).toBe('background');
    expect(d.warnings).toEqual(['notifications_not_granted']);
  });

  it.each([
    ['denied', 'foreground_denied'],
    ['blocked', 'foreground_blocked'],
    ['undetermined', 'foreground_undetermined'],
  ] as const)('cannot track when foreground is %s', (foreground, blocker) => {
    const d = decideTracking({ ...base, foreground });
    expect(d).toEqual({ canTrack: false, mode: null, blocker, warnings: [] });
  });

  it('cannot track when device location is switched off, even with permissions', () => {
    expect(decideTracking({ ...base, servicesEnabled: false }).blocker).toBe('location_services_off');
  });

  it('background permission alone never enables tracking without foreground', () => {
    expect(decideTracking({ ...base, foreground: 'denied', background: 'granted' }).canTrack).toBe(false);
  });
});
