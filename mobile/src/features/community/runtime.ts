import Constants from 'expo-constants';
import { readEnv } from '../../shared/config/env';
import { sanitizeName } from '../profile/profileLogic';
import { PHOTO_PREFIX, PROFILE_NAME_KEY, PROFILE_PHOTO_KEY, PROFILE_PHOTO_VERSION_KEY } from '../profile/settings';
import { getTrackingService } from '../tracking/runtime';
import { SocialApi } from './api';

/** Release builds must set EXPO_PUBLIC_API_URL. In development the backend runs on the computer serving the app. */
function apiBaseUrl(): string {
  const configured = readEnv().apiBaseUrl.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const devHost = __DEV__ ? Constants.expoConfig?.hostUri?.split(':')[0] : undefined;
  return devHost ? `http://${devHost}:3000` : '';
}

export const socialApi = new SocialApi({
  baseUrl: apiBaseUrl(),
  fetch: (...args) => fetch(...args),
  getSetting: async (k) => (await getTrackingService()).getSetting(k),
  setSetting: async (k, v) => (await getTrackingService()).setSetting(k, v),
  displayName: async () => sanitizeName((await (await getTrackingService()).getSetting(PROFILE_NAME_KEY)) ?? ''),
  photoVersion: async () => (await (await getTrackingService()).getSetting(PROFILE_PHOTO_VERSION_KEY)) ?? '',
  photoJpeg: async () => {
    const uri = await (await getTrackingService()).getSetting(PROFILE_PHOTO_KEY);
    return uri?.startsWith(PHOTO_PREFIX) ? uri.slice(PHOTO_PREFIX.length) : null;
  },
});

/** Downloads a player's photo as a data URI to keep on this phone, or null if that is not possible right now. */
export async function downloadPhoto(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' && reader.result.startsWith(PHOTO_PREFIX) ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
