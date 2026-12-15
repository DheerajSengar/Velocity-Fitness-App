/**
 * Public, build-time configuration. Expo inlines `process.env.EXPO_PUBLIC_*` only when it is referenced
 * literally, so every variable is read by its full name. Everything here ships inside the app bundle and
 * is readable by anyone who installs it: never put a secret in an EXPO_PUBLIC_ variable.
 */
export interface MobileEnv {
  readonly mapboxAccessToken: string;
  readonly apiBaseUrl: string;
}

export interface EnvProblem {
  readonly variable: string;
  readonly message: string;
}

export function readEnv(): MobileEnv {
  return {
    mapboxAccessToken: process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '',
    apiBaseUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
  };
}

export function checkEnv(env: MobileEnv): EnvProblem[] {
  const problems: EnvProblem[] = [];
  const token = env.mapboxAccessToken.trim();
  if (token === '') {
    problems.push({ variable: 'EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN', message: 'Not set. The map cannot load without a public Mapbox token.' });
  } else if (token.startsWith('sk.')) {
    problems.push({
      variable: 'EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN',
      message: 'This is a SECRET Mapbox token (sk.*). Secret tokens must never ship in the app. Use a public pk.* token.',
    });
  } else if (!token.startsWith('pk.')) {
    problems.push({ variable: 'EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN', message: 'Expected a public Mapbox token starting with pk.' });
  }
  return problems;
}