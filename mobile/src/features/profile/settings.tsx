import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getTrackingService } from '../tracking/runtime';
import type { ActivityType } from '../tracking/types';
import { DEFAULT_NAME, sanitizeName, type Units } from './profileLogic';

export interface AppSettings {
  readonly name: string;
  /** Profile photo as a data URI, small enough to keep with the settings. Null shows the initials. */
  readonly photo: string | null;
  readonly units: Units;
  /** Only the activities the app offers. */
  readonly defaultActivity: Extract<ActivityType, 'walking' | 'running'>;
}

const DEFAULTS: AppSettings = { name: DEFAULT_NAME, photo: null, units: 'km', defaultActivity: 'walking' };
export const PROFILE_NAME_KEY = 'profile.name';
export const PROFILE_PHOTO_KEY = 'profile.photo';
/** Changes with every new photo, so the upload can tell cheaply whether the server has the latest one. */
export const PROFILE_PHOTO_VERSION_KEY = 'profile.photoVersion';
export const PHOTO_PREFIX = 'data:image/jpeg;base64,';
const KEYS = { name: PROFILE_NAME_KEY, photo: PROFILE_PHOTO_KEY, units: 'settings.units', defaultActivity: 'settings.defaultActivity' } as const;

interface Ctx {
  readonly settings: AppSettings;
  readonly loaded: boolean;
  update(patch: Partial<AppSettings>): Promise<void>;
}

const SettingsContext = createContext<Ctx>({ settings: DEFAULTS, loaded: false, update: async () => undefined });

/** Parses stored strings defensively: anything unexpected falls back to the default instead of crashing. */
export function parseSettings(raw: { name: string | null; photo: string | null; units: string | null; defaultActivity: string | null }): AppSettings {
  return {
    name: raw.name === null ? DEFAULTS.name : sanitizeName(raw.name),
    photo: raw.photo?.startsWith(PHOTO_PREFIX) ? raw.photo : null,
    units: raw.units === 'mi' ? 'mi' : 'km',
    defaultActivity: raw.defaultActivity === 'running' ? 'running' : 'walking',
  };
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const service = await getTrackingService();
        const [name, photo, units, defaultActivity] = await Promise.all([
          service.getSetting(KEYS.name),
          service.getSetting(KEYS.photo),
          service.getSetting(KEYS.units),
          service.getSetting(KEYS.defaultActivity),
        ]);
        if (!cancelled) setSettings(parseSettings({ name, photo, units, defaultActivity }));
      } catch (e) {
        console.warn('Could not load settings, using defaults:', e);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    const clean: Partial<AppSettings> = { ...patch, ...(patch.name !== undefined && { name: sanitizeName(patch.name) }) };
    setSettings((s) => ({ ...s, ...clean }));
    const service = await getTrackingService();
    for (const [k, v] of Object.entries(clean)) await service.setSetting(KEYS[k as keyof typeof KEYS], String(v ?? ''));
    if (clean.photo !== undefined) await service.setSetting(PROFILE_PHOTO_VERSION_KEY, String(Date.now()));
  }, []);

  const value = useMemo(() => ({ settings, loaded, update }), [settings, loaded, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): Ctx {
  return useContext(SettingsContext);
}