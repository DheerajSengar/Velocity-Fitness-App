import * as Location from 'expo-location';
import type { LatLng } from './demoData';

const FALLBACK: LatLng = { lat: 28.6139, lng: 77.209 };

/** Where to place demo data: the phone's position if it can be read quickly, otherwise a fixed point in Delhi. */
export async function getDemoCenter(): Promise<{ center: LatLng; fromDevice: boolean }> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.granted) {
      const last = await Location.getLastKnownPositionAsync();
      if (last) return { center: { lat: last.coords.latitude, lng: last.coords.longitude }, fromDevice: true };
      const cur = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((r) => setTimeout(() => r(null), 8000)),
      ]);
      if (cur) return { center: { lat: cur.coords.latitude, lng: cur.coords.longitude }, fromDevice: true };
    }
  } catch {
    // fall through to the fixed location
  }
  return { center: FALLBACK, fromDevice: false };
}
