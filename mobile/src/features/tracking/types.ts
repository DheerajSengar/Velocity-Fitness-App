import type { ActivityType } from '@fitness/geo-engine';

export type { ActivityType };

/** active: tracking is expected to be running. interrupted: the app/OS stopped it. finished: user ended it. */
export type SessionStatus = 'active' | 'interrupted' | 'finished';

/** background: Android foreground service + task (survives screen lock). foreground: in-app watcher only. */
export type TrackingMode = 'background' | 'foreground';

export interface SessionRecord {
  readonly id: string;
  readonly activity: ActivityType;
  readonly status: SessionStatus;
  readonly trackingMode: TrackingMode;
  /** Epoch ms, device clock. */
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** Sequence number of the most recently stored point (0 = none). */
  readonly lastSeq: number;
  /** How many times tracking was interrupted and resumed. */
  readonly interruptions: number;
  /** Total time spent paused or interrupted, excluded from the duration. */
  readonly pausedMs: number;
  /** When the current pause began (epoch ms); null unless paused or interrupted. */
  readonly pausedAt: number | null;
}

/**
 * A platform-neutral location fix, before any validation. `null` means the OS did not report the value
 * (expo-location reports unknown accuracy/speed as null or a negative number).
 */
export interface RawFix {
  readonly latitude: number;
  readonly longitude: number;
  /** Epoch ms. */
  readonly timestamp: number;
  readonly accuracy: number | null;
  readonly speed: number | null;
  readonly altitude: number | null;
  readonly heading: number | null;
  readonly mocked: boolean;
}

export class TrackingError extends Error {
  constructor(
    readonly code: 'SESSION_EXISTS' | 'NO_ACTIVE_SESSION' | 'SESSION_NOT_FOUND' | 'PLATFORM_START_FAILED' | 'BAD_STATE',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'TrackingError';
  }
}
