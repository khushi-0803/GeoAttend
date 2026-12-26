import * as Location from 'expo-location';

import { ApiError, createApi } from '../src/api/client';
import { markAttendance } from '../src/services/markAttendance';

const L = Location as jest.Mocked<typeof Location>;

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe('api client', () => {
  it('sends bearer token and JSON body', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(201, { success: true }));
    const api = createApi({ baseUrl: 'https://api.test', fetchImpl: fetchImpl as any });
    await api.markAttendance('tok', { action: 'in', latitude: 1, longitude: 2, accuracy_meters: 3, is_mocked: false });
    const [url, init] = (fetchImpl.mock.calls[0] as unknown) as [string, RequestInit];
    expect(url).toBe('https://api.test/api/attendance');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({ action: 'in', latitude: 1, longitude: 2, accuracy_meters: 3, is_mocked: false });
  });

  it('does not send name or email with attendance', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(201, {}));
    const api = createApi({ baseUrl: 'https://api.test', fetchImpl: fetchImpl as any });
    await api.markAttendance('tok', { action: 'in', latitude: 1, longitude: 2, accuracy_meters: 3, is_mocked: false });
    const body = JSON.parse(((fetchImpl.mock.calls[0] as unknown) as [string, RequestInit])[1].body as string);
    expect(body).not.toHaveProperty('employee_email');
    expect(body).not.toHaveProperty('employee_name');
  });

  it('maps backend error envelope to ApiError', async () => {
    const fetchImpl = jest.fn(async () =>
      jsonResponse(409, { error: { code: 'already_marked', message: 'Already', record: { id: 'r1' } } }),
    );
    const api = createApi({ baseUrl: 'https://api.test', fetchImpl: fetchImpl as any });
    await expect(api.today('t')).rejects.toMatchObject({ status: 409, code: 'already_marked', details: { record: { id: 'r1' } } });
  });

  it('network failure → network_error', async () => {
    const api = createApi({
      baseUrl: 'https://api.test',
      fetchImpl: (async () => {
        throw new TypeError('Network request failed');
      }) as any,
    });
    await expect(api.me('t')).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });
});

describe('markAttendance flow', () => {
  const reading = { coords: { latitude: 10, longitude: 20, accuracy: 5 }, timestamp: 1, mocked: false } as any;
  const okResponse = (success: boolean, status = 'present') => ({
    success,
    attendance_status: status,
    message: 'msg',
    distance_meters: 3,
    within_radius: success,
    allowed_radius_meters: 10,
    max_location_accuracy_meters: 10,
    record: { id: 'r', timestamp: '2026-12-24T04:30:00Z' },
  });
  const fakeApi = (impl: () => Promise<any>) => ({ markAttendance: jest.fn(impl) }) as any;

  beforeEach(() => {
    jest.clearAllMocks();
    L.hasServicesEnabledAsync.mockResolvedValue(true);
    L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true, android: { accuracy: 'fine' } } as any);
    L.getCurrentPositionAsync.mockResolvedValue(reading);
  });

  it('sends captured coordinates to backend and returns success', async () => {
    const api = fakeApi(async () => okResponse(true));
    const steps: string[] = [];
    const out = await markAttendance(api, 'tok', 'in', { onStep: (s) => steps.push(s), capture: { retryDelayMs: 0 } });
    expect(out.kind).toBe('success');
    expect(api.markAttendance).toHaveBeenCalledWith('tok', { action: 'in', latitude: 10, longitude: 20, accuracy_meters: 5, is_mocked: false });
    expect(steps.at(-1)).toBe('verifying');
  });

  it('outside radius → rejected', async () => {
    const out = await markAttendance(fakeApi(async () => okResponse(false, 'outside_radius')), 'tok', 'in');
    expect(out).toMatchObject({ kind: 'rejected', response: { attendance_status: 'outside_radius' } });
  });

  it('location failure never calls the backend', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    const api = fakeApi(async () => okResponse(true));
    expect(await markAttendance(api, 'tok', 'in')).toMatchObject({ kind: 'location_failed', reason: 'permission_denied' });
    expect(api.markAttendance).not.toHaveBeenCalled();
  });

  it('409 → already_marked', async () => {
    const api = fakeApi(async () => {
      throw new ApiError(409, 'already_marked', 'Already', { record: { id: 'x', timestamp: 't' } });
    });
    expect(await markAttendance(api, 'tok', 'in')).toMatchObject({ kind: 'already_marked', record: { id: 'x' } });
  });

  it('marking out sends the action and accepts the first fix', async () => {
    L.getCurrentPositionAsync.mockResolvedValue({ ...reading, coords: { latitude: 11, longitude: 21, accuracy: 60 } });
    const api = fakeApi(async () => okResponse(true, 'checked_out'));
    expect(await markAttendance(api, 'tok', 'out')).toMatchObject({ kind: 'success', action: 'out' });
    expect(L.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(api.markAttendance).toHaveBeenCalledWith('tok', { action: 'out', latitude: 11, longitude: 21, accuracy_meters: 60, is_mocked: false });
  });

  it('401 → unauthorized', async () => {
    const api = fakeApi(async () => {
      throw new ApiError(401, 'session_expired', 'Expired');
    });
    expect((await markAttendance(api, 'tok', 'in')).kind).toBe('unauthorized');
  });

  it('server/network error → error', async () => {
    const api = fakeApi(async () => {
      throw new ApiError(0, 'network_error', 'Could not reach');
    });
    expect(await markAttendance(api, 'tok', 'in')).toMatchObject({ kind: 'error', message: 'Could not reach' });
  });
});
