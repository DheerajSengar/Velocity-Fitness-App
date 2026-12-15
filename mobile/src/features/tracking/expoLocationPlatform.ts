import * as Location from 'expo-location';
import { locationToFix } from './fixes';
import { LOCATION_TASK_NAME } from './taskName';
import { TRACKING_CONFIG } from './trackingConfig';
import type { LocationPlatform } from './trackingService';
import type { RawFix, TrackingMode } from './types';

/**
 * expo-location implementation.
 *  - background: startLocationUpdatesAsync with an Android foreground service. Fixes are delivered to the
 *    task defined in backgroundTask.ts, which keeps running with the screen off.
 *  - foreground: watchPositionAsync while the app is open (used when background permission was refused).
 */
export class ExpoLocationPlatform implements LocationPlatform {
  private watcher: Location.LocationSubscription | null = null;

  async start(mode: TrackingMode, onFixes: (fixes: RawFix[]) => void): Promise<void> {
    await this.stop();
    const common = {
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: TRACKING_CONFIG.locationTimeIntervalMs,
      distanceInterval: TRACKING_CONFIG.distanceIntervalM,
    };
    if (mode === 'background') {
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
        ...common,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: TRACKING_CONFIG.foregroundService.title,
          notificationBody: TRACKING_CONFIG.foregroundService.body,
          notificationColor: TRACKING_CONFIG.foregroundService.color,
        },
      });
      return;
    }
    this.watcher = await Location.watchPositionAsync(common, (loc) => onFixes([locationToFix(loc)]));
  }

  async stop(): Promise<void> {
    this.watcher?.remove();
    this.watcher = null;
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
  }

  async isRunning(): Promise<boolean> {
    if (this.watcher) return true;
    return Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  }
}
