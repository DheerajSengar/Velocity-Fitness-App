import type { LocationObject } from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { locationToFix } from './fixes';
import { getTrackingService } from './runtime';
import { LOCATION_TASK_NAME } from './taskName';

interface LocationTaskData {
  locations?: LocationObject[];
}

/**
 * Must run at module top level (imported from index.ts) so the task exists before React mounts and when
 * the OS wakes the app's JS runtime only to deliver locations.
 */
TaskManager.defineTask<LocationTaskData>(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn('Location task error:', error.message);
    return;
  }
  const locations = data?.locations ?? [];
  if (locations.length === 0) return;
  try {
    const service = await getTrackingService();
    await service.ingest(locations.map(locationToFix));
  } catch (e) {
    // Nothing useful to do in a headless task except not crash; the next batch will try again.
    console.warn('Failed to store location batch:', e);
  }
});
