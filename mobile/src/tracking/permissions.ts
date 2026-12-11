import * as Location from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';
import type { PermissionSnapshot, PermissionStatus } from './trackingMode';

function fromExpo(r: Location.LocationPermissionResponse): PermissionStatus {
  if (r.granted || r.status === 'granted') return 'granted';
  if (r.status === 'undetermined') return 'undetermined';
  return r.canAskAgain ? 'denied' : 'blocked';
}

async function notificationStatus(): Promise<PermissionStatus> {
  // POST_NOTIFICATIONS only exists as a runtime permission from Android 13 (API 33).
  if (Platform.OS !== 'android' || Platform.Version < 33) return 'granted';
  const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  return granted ? 'granted' : 'undetermined';
}

export async function readPermissions(): Promise<PermissionSnapshot> {
  const [fg, bg, notifications, servicesEnabled] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
    notificationStatus(),
    Location.hasServicesEnabledAsync(),
  ]);
  return { foreground: fromExpo(fg), background: fromExpo(bg), notifications, servicesEnabled };
}

/**
 * Walks the permission ladder in the order Android requires: foreground location first, then background
 * (a separate prompt on Android 11+), then notifications for the foreground-service notification.
 * Each step is skipped if it is already granted or the OS will not show the prompt again.
 */
export async function requestPermissions(): Promise<PermissionSnapshot> {
  const current = await readPermissions();
  if (current.foreground !== 'granted') {
    if (current.foreground === 'blocked') return current;
    const fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) return readPermissions();
  }
  if ((await Location.getBackgroundPermissionsAsync()).granted === false) {
    await Location.requestBackgroundPermissionsAsync();
  }
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
  return readPermissions();
}
