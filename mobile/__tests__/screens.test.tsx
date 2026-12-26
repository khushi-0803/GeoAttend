import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import React from 'react';

import { Root } from '../App';
import { AuthProvider } from '../src/auth/AuthContext';
import { AttendanceScreen } from '../src/screens/AttendanceScreen';
import { LoginScreen } from '../src/screens/LoginScreen';

const L = Location as jest.Mocked<typeof Location>;
const G = GoogleSignin as jest.Mocked<typeof GoogleSignin>;
const store = (SecureStore as any).__store as Map<string, string>;

const employee = { name: 'Alice Example', email: 'alice@example.com' };

function makeApi(overrides: Record<string, jest.Mock> = {}) {
  return {
    loginWithGoogle: jest.fn(async () => ({ session_token: 'sess', expires_at: Date.now() / 1000 + 3600, employee })),
    me: jest.fn(async () => ({ employee })),
    today: jest.fn(async () => ({
      date: '2026-12-24',
      marked: false,
      record: null,
      current_status: 'not_marked',
      check_out: null,
      allowed_radius_meters: 10,
      max_location_accuracy_meters: 10,
    })),
    history: jest.fn(async () => ({ records: [] })),
    markAttendance: jest.fn(),
    ...overrides,
  } as any;
}

function seedSession() {
  store.set('geoattend.session.v1', JSON.stringify({ token: 'sess', expiresAt: Date.now() / 1000 + 3600, employee }));
}

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  L.hasServicesEnabledAsync.mockResolvedValue(true);
  L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true, android: { accuracy: 'fine' } } as any);
  L.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 10, longitude: 20, accuracy: 6 }, timestamp: 1 } as any);
});

describe('login', () => {
  it('Google sign-in → backend login → attendance home with verified identity', async () => {
    G.signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-id-token', user: {} } } as any);
    const api = makeApi();
    await render(
      <AuthProvider api={api}>
        <Root />
      </AuthProvider>,
    );
    await fireEvent.press(await screen.findByTestId('google-sign-in'));
    expect(await screen.findByTestId('employee-email')).toHaveTextContent('alice@example.com');
    expect(api.loginWithGoogle).toHaveBeenCalledWith('google-id-token');
    expect(JSON.parse(store.get('geoattend.session.v1')!).token).toBe('sess');
  });

  it('cancelled Google sign-in stays on login without error', async () => {
    G.signIn.mockResolvedValue({ type: 'cancelled', data: null } as any);
    const api = makeApi();
    await render(
      <AuthProvider api={api}>
        <LoginScreen />
      </AuthProvider>,
    );
    await fireEvent.press(await screen.findByTestId('google-sign-in'));
    await waitFor(() => expect(G.signIn).toHaveBeenCalled());
    expect(api.loginWithGoogle).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sign-in-error')).toBeNull();
  });

  it('Android DEVELOPER_ERROR shows configuration hint', async () => {
    G.signIn.mockRejectedValue(Object.assign(new Error('DEVELOPER_ERROR'), { code: '10' }));
    await render(
      <AuthProvider api={makeApi()}>
        <LoginScreen />
      </AuthProvider>,
    );
    await fireEvent.press(await screen.findByTestId('google-sign-in'));
    expect(await screen.findByTestId('sign-in-error')).toHaveTextContent(/SHA-1/);
  });
});

describe('attendance home', () => {
  const renderHome = async (api: any) => {
    seedSession();
    await render(
      <AuthProvider api={api}>
        <Root />
      </AuthProvider>,
    );
    await screen.findByTestId('employee-name');
    await waitFor(() => expect(screen.getByTestId('today-status')).toHaveTextContent('Not marked yet'));
  };

  it('success shows confirmation', async () => {
    const api = makeApi({
      markAttendance: jest.fn(async () => ({
        success: true,
        attendance_status: 'present',
        message: 'Attendance marked successfully.',
        distance_meters: 3.2,
        within_radius: true,
        allowed_radius_meters: 10,
        max_location_accuracy_meters: 10,
        record: { id: 'r1', timestamp: '2026-12-24T04:30:00Z' },
      })),
    });
    await renderHome(api);
    await fireEvent.press(screen.getByTestId('mark-in'));
    expect(await screen.findByTestId('result-title')).toHaveTextContent('Marked in');
    expect(api.markAttendance).toHaveBeenCalledWith('sess', { action: 'in', latitude: 10, longitude: 20, accuracy_meters: 6, is_mocked: false });
  });

  it('outside radius shows distance and limit', async () => {
    const api = makeApi({
      markAttendance: jest.fn(async () => ({
        success: false,
        attendance_status: 'outside_radius',
        message: 'You are about 85 m from the office. You must be within 10 m to mark attendance.',
        distance_meters: 85,
        within_radius: false,
        allowed_radius_meters: 10,
        max_location_accuracy_meters: 10,
        record: { id: 'r1', timestamp: '2026-12-24T04:30:00Z' },
      })),
    });
    await renderHome(api);
    await fireEvent.press(screen.getByTestId('mark-in'));
    expect(await screen.findByTestId('result-title')).toHaveTextContent('You are outside the office area');
    expect(screen.getByText('• Your distance: 85 m')).toBeTruthy();
    expect(screen.getByText('• Allowed radius: 10 m')).toBeTruthy();
    expect(screen.getByTestId('retry-button')).toBeTruthy();
  });

  it('permission denied explains why and offers retry, which re-prompts', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied', canAskAgain: true } as any);
    const api = makeApi({
      markAttendance: jest.fn(async () => ({
        success: true,
        attendance_status: 'present',
        message: 'ok',
        distance_meters: 1,
        within_radius: true,
        allowed_radius_meters: 10,
        max_location_accuracy_meters: 10,
        record: { id: 'r1', timestamp: '2026-12-24T04:30:00Z' },
      })),
    });
    await renderHome(api);
    await fireEvent.press(screen.getByTestId('mark-in'));
    expect(await screen.findByTestId('result-title')).toHaveTextContent('Location permission needed');
    expect(screen.getByText(/needs location access to confirm/)).toBeTruthy();
    expect(api.markAttendance).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('retry-button'));
    expect(await screen.findByText('Marked in')).toBeTruthy();
    expect(L.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  it('blocked permission offers Open Settings', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
    await renderHome(makeApi());
    await fireEvent.press(screen.getByTestId('mark-in'));
    await screen.findByTestId('result-card');
    expect(screen.getByTestId('fix-button')).toHaveTextContent('Open Settings');
  });

  it('location services off', async () => {
    L.hasServicesEnabledAsync.mockResolvedValue(false);
    await renderHome(makeApi());
    await fireEvent.press(screen.getByTestId('mark-in'));
    expect(await screen.findByTestId('result-title')).toHaveTextContent('Location is turned off');
    expect(screen.getByTestId('fix-button')).toBeTruthy();
  });

  it('expired session on attendance returns to login', async () => {
    const { ApiError } = jest.requireActual('../src/api/client');
    const api = makeApi({
      markAttendance: jest.fn(async () => {
        throw new ApiError(401, 'session_expired', 'expired');
      }),
    });
    await renderHome(api);
    await fireEvent.press(screen.getByTestId('mark-in'));
    expect(await screen.findByTestId('google-sign-in')).toBeTruthy();
    expect(store.has('geoattend.session.v1')).toBe(false);
  });

  it('only the button for the next step is enabled: in, then out, then neither', async () => {
    seedSession();
    const rec = (id: string, attendance_status: string, timestamp: string) => ({ id, attendance_status, timestamp, distance_meters: 1 });
    const day = { date: '2026-12-24', marked: false, record: null, current_status: 'not_marked', check_out: null, allowed_radius_meters: 10, max_location_accuracy_meters: 10 } as any;
    const api = makeApi({
      today: jest.fn(async () => ({ ...day })),
      markAttendance: jest.fn(async (_token: string, { action }: any) => {
        const record = rec(action, action === 'in' ? 'present' : 'checked_out', '2026-12-24T04:30:00Z');
        if (action === 'in') Object.assign(day, { marked: true, record, current_status: 'in_office' });
        else Object.assign(day, { check_out: record, current_status: 'out_of_office' });
        return { success: true, attendance_status: record.attendance_status, message: 'ok', distance_meters: 1, within_radius: true, allowed_radius_meters: 10, max_location_accuracy_meters: 10, record };
      }),
    });
    await render(
      <AuthProvider api={api}>
        <AttendanceScreen />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('today-status')).toHaveTextContent('Not marked yet'));
    expect(screen.getByTestId('mark-in')).toBeEnabled();
    expect(screen.getByTestId('mark-out')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('mark-in'));
    await waitFor(() => expect(screen.getByTestId('today-status')).toHaveTextContent(/In office/));
    await waitFor(() => expect(screen.getByTestId('mark-out')).toBeEnabled());
    expect(screen.getByTestId('mark-in')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('mark-out'));
    await waitFor(() => expect(screen.getByTestId('today-status')).toHaveTextContent('Out of office'));
    expect(await screen.findByTestId('result-title')).toHaveTextContent('Marked out');
    expect(api.markAttendance).toHaveBeenLastCalledWith('sess', expect.objectContaining({ action: 'out' }));
    expect(screen.getByTestId('mark-in')).toBeDisabled();
    expect(screen.getByTestId('mark-out')).toBeDisabled();
  });
});
