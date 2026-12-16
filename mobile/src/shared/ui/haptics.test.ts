import { beforeEach, describe, expect, it, vi } from 'vitest';

const impactAsync = vi.fn<() => Promise<void>>();
const selectionAsync = vi.fn<() => Promise<void>>();
const notificationAsync = vi.fn<() => Promise<void>>();

vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  impactAsync,
  selectionAsync,
  notificationAsync,
}));

describe('haptics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    impactAsync.mockResolvedValue(undefined);
    selectionAsync.mockResolvedValue(undefined);
    notificationAsync.mockResolvedValue(undefined);
  });

  it('dispatches impact, selection, and notification haptics', async () => {
    const { tap, selection, success, warning, error, triggerHaptic } = await import('./haptics');

    tap('light');
    tap('heavy');
    selection();
    success();
    warning();
    error();
    triggerHaptic('selection');
    triggerHaptic('medium');
    triggerHaptic('error');

    expect(impactAsync).toHaveBeenCalledWith('light');
    expect(impactAsync).toHaveBeenCalledWith('heavy');
    expect(impactAsync).toHaveBeenCalledWith('medium');
    expect(selectionAsync).toHaveBeenCalledTimes(2);
    expect(notificationAsync).toHaveBeenCalledWith('success');
    expect(notificationAsync).toHaveBeenCalledWith('warning');
    expect(notificationAsync).toHaveBeenCalledWith('error');
  });

  it('swallows rejections when device has no haptic motor', async () => {
    impactAsync.mockRejectedValueOnce(new Error('no motor'));
    selectionAsync.mockRejectedValueOnce(new Error('no motor'));
    notificationAsync.mockRejectedValueOnce(new Error('no motor'));

    const { tap, selection, error } = await import('./haptics');
    expect(() => {
      tap('light');
      selection();
      error();
    }).not.toThrow();
  });
});
