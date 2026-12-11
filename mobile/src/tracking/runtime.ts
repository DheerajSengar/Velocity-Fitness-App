import { ExpoLocationPlatform } from './expoLocationPlatform';
import { openExpoSqliteDriver } from './expoSqliteDriver';
import { RouteStore } from './routeStore';
import { TrackingService } from './trackingService';

let instance: Promise<TrackingService> | null = null;

function newId(): string {
  // Not security sensitive: the server never trusts this id as identity, only as an idempotency key for the session.
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Process-wide singleton, shared by the UI and the background task. The task can run when no screen is
 * mounted, so it must be able to build the whole stack on its own.
 */
export function getTrackingService(): Promise<TrackingService> {
  if (!instance) {
    instance = (async () => {
      const store = new RouteStore(await openExpoSqliteDriver());
      await store.init();
      return new TrackingService({ store, platform: new ExpoLocationPlatform(), newId });
    })().catch((e) => {
      instance = null; // allow a retry rather than caching a failure forever
      throw e;
    });
  }
  return instance;
}
