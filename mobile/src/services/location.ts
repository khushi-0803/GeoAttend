/**
 * One-shot native location capture for attendance, using expo-location
 * (Android FusedLocationProvider / iOS CoreLocation). No browser APIs.
 *
 * Called ONLY when the employee taps "Mark In" or "Mark Out". It never starts a
 * watcher and never requests background permission.
 */
import * as Location from 'expo-location';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

import { config } from '../config';

export interface LocationReading {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  isMocked: boolean;
  timestamp: number;
}

export type LocationFailureReason =
  | 'services_disabled'
  | 'permission_denied'
  | 'permission_blocked'
  | 'precise_location_off'
  | 'unavailable'
  | 'timeout';

export type LocationResult =
  | { ok: true; reading: LocationReading; meetsTargetAccuracy: boolean }
  | { ok: false; reason: LocationFailureReason; message: string };

export type LocationStep = 'checking_services' | 'requesting_permission' | 'acquiring' | 'improving_accuracy';

export interface CaptureOptions {
  targetAccuracyMeters?: number;
  timeoutMs?: number;
  attempts?: number;
  retryDelayMs?: number;
  onStep?: (step: LocationStep, info?: { attempt: number; bestAccuracy?: number }) => void;
}

export const FAILURE_MESSAGES: Record<LocationFailureReason, string> = {
  services_disabled:
    'Location services are turned off on this device. Turn on Location so GeoAttend can confirm you are at the office.',
  permission_denied:
    'GeoAttend needs location access to confirm you are within the office area. Your location is read only once, when you tap Mark In or Mark Out, and is never tracked in the background.',
  permission_blocked:
    'Location access is blocked for GeoAttend. Open Settings, tap Permissions › Location (Android) or Location (iOS), and choose "Allow only while using the app".',
  precise_location_off:
    'GeoAttend needs your precise location. Approximate location is accurate only to a few kilometres, which is not enough to verify office attendance. Turn on "Use precise location" (Android) or "Precise Location" (iOS) in Settings.',
  unavailable:
    'Your location could not be determined right now. Move near a window or outdoors and try again.',
  timeout:
    'Getting a GPS fix took too long. Move near a window or outdoors, make sure Location is on, and try again.',
};

const fail = (reason: LocationFailureReason): LocationResult => ({ ok: false, reason, message: FAILURE_MESSAGES[reason] });

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new TimeoutError('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toReading(loc: Location.LocationObject): LocationReading | null {
  const { latitude, longitude, accuracy } = loc.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy < 0) return null;
  return {
    latitude,
    longitude,
    accuracyMeters: accuracy,
    isMocked: loc.mocked === true,
    timestamp: loc.timestamp,
  };
}

/**
 * Check services → request permission → take up to N high-accuracy fixes,
 * keeping the most precise. Returns the best reading even if it is less
 * precise than the target: the backend records it as a failed
 * `low_accuracy` attempt and the UI explains what to do.
 */
export async function captureAttendanceLocation(opts: CaptureOptions = {}): Promise<LocationResult> {
  const target = opts.targetAccuracyMeters ?? config.targetAccuracyMeters;
  const timeoutMs = opts.timeoutMs ?? config.locationTimeoutMs;
  const attempts = Math.max(1, opts.attempts ?? config.locationAttempts);
  const retryDelayMs = opts.retryDelayMs ?? 1500;
  const onStep = opts.onStep ?? (() => {});

  // 1. Device-level location services.
  onStep('checking_services');
  let servicesOn = false;
  try {
    servicesOn = await Location.hasServicesEnabledAsync();
  } catch {
    servicesOn = false;
  }
  if (!servicesOn) return fail('services_disabled');

  // 2. Foreground ("while using the app") permission – asked only now, on tap.
  onStep('requesting_permission');
  let perm: Location.LocationPermissionResponse;
  try {
    perm = await Location.requestForegroundPermissionsAsync();
  } catch {
    return fail('permission_denied');
  }
  if (perm.status !== 'granted') {
    return fail(perm.canAskAgain ? 'permission_denied' : 'permission_blocked');
  }
  // Approximate-only grants cannot verify a 10 m radius.
  if (perm.android?.accuracy === 'coarse' || perm.ios?.accuracy === 'reduced') {
    return fail('precise_location_off');
  }

  // 3. Acquire fixes.
  let best: LocationReading | null = null;
  let sawTimeout = false;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    onStep(attempt === 1 ? 'acquiring' : 'improving_accuracy', { attempt, bestAccuracy: best?.accuracyMeters });
    try {
      const loc = await withTimeout(
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Highest,
          // Android: lets Google Play services prompt to turn on high-accuracy mode.
          mayShowUserSettingsDialog: true,
        }),
        timeoutMs,
      );
      const reading = toReading(loc);
      if (reading && (!best || reading.accuracyMeters < best.accuracyMeters)) best = reading;
    } catch (e) {
      if (e instanceof TimeoutError) sawTimeout = true;
    }
    if (best && best.accuracyMeters <= target) break;
    if (attempt < attempts) await sleep(retryDelayMs);
  }

  if (!best) return fail(sawTimeout ? 'timeout' : 'unavailable');
  return { ok: true, reading: best, meetsTargetAccuracy: best.accuracyMeters <= target };
}

/** Open the screen that fixes a given failure. */
export async function openFixFor(reason: LocationFailureReason): Promise<void> {
  if (reason === 'services_disabled' && Platform.OS === 'android') {
    try {
      // Shows Google Play services' in-app "Turn on location" dialog.
      await Location.enableNetworkProviderAsync();
      return;
    } catch {
      await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.LOCATION_SOURCE_SETTINGS);
      return;
    }
  }
  // iOS cannot deep-link to Location Services; app settings is the closest.
  await Linking.openSettings();
}

export function fixActionLabel(reason: LocationFailureReason): string | null {
  switch (reason) {
    case 'services_disabled':
      return Platform.OS === 'android' ? 'Turn on location' : 'Open Settings';
    case 'permission_blocked':
    case 'precise_location_off':
      return 'Open Settings';
    default:
      return null;
  }
}
