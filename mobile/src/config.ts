/** Runtime configuration, inlined from EXPO_PUBLIC_* env vars at build time. */

export const config = {
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '',
  googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || undefined,
  /** Must match MAX_LOCATION_ACCURACY_METERS on the backend; the server is authoritative. */
  targetAccuracyMeters: 10,
  /** How long to wait for a single GPS fix before giving up. */
  locationTimeoutMs: 20_000,
  /** How many fixes to try when the first one is not precise enough. */
  locationAttempts: 3,
  requestTimeoutMs: 15_000,
};

export function missingConfig(): string[] {
  const missing: string[] = [];
  if (!config.apiUrl) missing.push('EXPO_PUBLIC_API_URL');
  if (!config.googleWebClientId) missing.push('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
  return missing;
}
