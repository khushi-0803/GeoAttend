import * as Location from 'expo-location';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

import { captureAttendanceLocation, fixActionLabel, openFixFor } from '../src/services/location';

const L = Location as jest.Mocked<typeof Location>;

const granted = (extra: Partial<Location.LocationPermissionResponse> = {}) =>
  ({
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'fine' },
    ...extra,
  }) as Location.LocationPermissionResponse;

const fix = (accuracy: number | null, extra: Partial<Location.LocationObject> = {}) =>
  ({
    coords: {
      latitude: 10.00001,
      longitude: 20.00002,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: 1_700_000_000_000,
    ...extra,
  }) as Location.LocationObject;

const fast = { retryDelayMs: 0, timeoutMs: 50, attempts: 3, targetAccuracyMeters: 10 };

beforeEach(() => {
  jest.clearAllMocks();
  L.hasServicesEnabledAsync.mockResolvedValue(true);
  L.requestForegroundPermissionsAsync.mockResolvedValue(granted());
});

afterEach(() => {
  // Foreground-only, on-demand: never background or continuous tracking.
  expect(L.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  expect(L.watchPositionAsync).not.toHaveBeenCalled();
  expect(L.startLocationUpdatesAsync).not.toHaveBeenCalled();
});

describe('captureAttendanceLocation', () => {
  it('permission granted + precise fix → returns coordinates and accuracy', async () => {
    L.getCurrentPositionAsync.mockResolvedValue(fix(4.2));
    const steps: string[] = [];
    const res = await captureAttendanceLocation({ ...fast, onStep: (s) => steps.push(s) });
    expect(res).toEqual({
      ok: true,
      meetsTargetAccuracy: true,
      reading: { latitude: 10.00001, longitude: 20.00002, accuracyMeters: 4.2, isMocked: false, timestamp: 1_700_000_000_000 },
    });
    expect(steps).toEqual(['checking_services', 'requesting_permission', 'acquiring']);
    expect(L.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(L.getCurrentPositionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ accuracy: Location.Accuracy.Highest }),
    );
  });

  it('checks services before asking for permission', async () => {
    L.getCurrentPositionAsync.mockResolvedValue(fix(3));
    await captureAttendanceLocation(fast);
    expect(L.hasServicesEnabledAsync.mock.invocationCallOrder[0]).toBeLessThan(
      L.requestForegroundPermissionsAsync.mock.invocationCallOrder[0],
    );
  });

  it('location services disabled → services_disabled, never asks permission', async () => {
    L.hasServicesEnabledAsync.mockResolvedValue(false);
    const res = await captureAttendanceLocation(fast);
    expect(res).toMatchObject({ ok: false, reason: 'services_disabled' });
    expect(L.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(L.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('permission denied (can ask again) → permission_denied with explanation', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue(granted({ status: 'denied' as any, granted: false, canAskAgain: true }));
    const res = await captureAttendanceLocation(fast);
    expect(res).toMatchObject({ ok: false, reason: 'permission_denied' });
    if (!res.ok) expect(res.message).toMatch(/needs location access/);
    expect(L.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('permission permanently denied → permission_blocked (send to Settings)', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue(granted({ status: 'denied' as any, granted: false, canAskAgain: false }));
    const res = await captureAttendanceLocation(fast);
    expect(res).toMatchObject({ ok: false, reason: 'permission_blocked' });
  });

  it('Android approximate-only grant → precise_location_off', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue(granted({ android: { accuracy: 'coarse' } }));
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: false, reason: 'precise_location_off' });
  });

  it('iOS reduced accuracy → precise_location_off', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue(
      granted({ android: undefined, ios: { scope: 'whenInUse', accuracy: 'reduced' } as any }),
    );
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: false, reason: 'precise_location_off' });
  });

  it('poor first fix → retries and keeps the most precise', async () => {
    L.getCurrentPositionAsync
      .mockResolvedValueOnce(fix(40))
      .mockResolvedValueOnce(fix(18))
      .mockResolvedValueOnce(fix(7));
    const steps: string[] = [];
    const res = await captureAttendanceLocation({ ...fast, onStep: (s) => steps.push(s) });
    expect(res).toMatchObject({ ok: true, meetsTargetAccuracy: true, reading: { accuracyMeters: 7 } });
    expect(steps.filter((s) => s === 'improving_accuracy')).toHaveLength(2);
  });

  it('never precise enough → returns best reading flagged inaccurate (backend stores low_accuracy)', async () => {
    L.getCurrentPositionAsync
      .mockResolvedValueOnce(fix(60))
      .mockResolvedValueOnce(fix(25))
      .mockResolvedValueOnce(fix(35));
    const res = await captureAttendanceLocation(fast);
    expect(res).toMatchObject({ ok: true, meetsTargetAccuracy: false, reading: { accuracyMeters: 25 } });
  });

  it('readings without accuracy are ignored', async () => {
    L.getCurrentPositionAsync.mockResolvedValueOnce(fix(null)).mockResolvedValueOnce(fix(5));
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: true, reading: { accuracyMeters: 5 } });
  });

  it('location unavailable (provider error every time) → unavailable', async () => {
    L.getCurrentPositionAsync.mockRejectedValue(new Error('E_LOCATION_UNAVAILABLE'));
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(L.getCurrentPositionAsync).toHaveBeenCalledTimes(3);
  });

  it('GPS hangs → timeout', async () => {
    L.getCurrentPositionAsync.mockImplementation(() => new Promise(() => {}));
    expect(await captureAttendanceLocation({ ...fast, timeoutMs: 10 })).toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('passes through Android mock-location flag', async () => {
    L.getCurrentPositionAsync.mockResolvedValue(fix(3, { mocked: true }));
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: true, reading: { isMocked: true } });
  });

  it('hasServicesEnabledAsync throwing is treated as disabled', async () => {
    L.hasServicesEnabledAsync.mockRejectedValue(new Error('x'));
    expect(await captureAttendanceLocation(fast)).toMatchObject({ ok: false, reason: 'services_disabled' });
  });
});

describe('openFixFor', () => {
  const setOS = (os: 'android' | 'ios') => Object.defineProperty(Platform, 'OS', { get: () => os, configurable: true });

  it('Android services off → in-app enable dialog', async () => {
    setOS('android');
    L.enableNetworkProviderAsync.mockResolvedValue();
    await openFixFor('services_disabled');
    expect(L.enableNetworkProviderAsync).toHaveBeenCalled();
    expect(fixActionLabel('services_disabled')).toBe('Turn on location');
  });

  it('Android services off, dialog fails → system location settings', async () => {
    setOS('android');
    L.enableNetworkProviderAsync.mockRejectedValue(new Error('cancel'));
    await openFixFor('services_disabled');
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith('android.settings.LOCATION_SOURCE_SETTINGS');
  });

  it('blocked permission → app settings', async () => {
    setOS('ios');
    const spy = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await openFixFor('permission_blocked');
    expect(spy).toHaveBeenCalled();
    expect(fixActionLabel('permission_blocked')).toBe('Open Settings');
    expect(fixActionLabel('permission_denied')).toBeNull(); // retry re-prompts instead
  });
});
