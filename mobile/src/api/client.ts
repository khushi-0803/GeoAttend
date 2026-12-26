import { config } from '../config';

export type AttendanceStatus = 'present' | 'checked_out' | 'outside_radius' | 'low_accuracy' | 'mock_location';

export type AttendanceAction = 'in' | 'out';
export type CurrentStatus = 'not_marked' | 'in_office' | 'out_of_office';

export interface Employee {
  name: string;
  email: string;
  picture?: string | null;
}

export interface AttendanceRecord {
  id: string;
  employee_name: string;
  employee_email: string;
  timestamp: string;
  attendance_date: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number;
  distance_meters: number;
  within_radius: boolean;
  attendance_status: AttendanceStatus;
}

export interface LoginResponse {
  session_token: string;
  expires_at: number;
  employee: Employee;
}

export interface MarkAttendanceResponse {
  success: boolean;
  attendance_status: AttendanceStatus;
  message: string;
  distance_meters: number;
  within_radius: boolean;
  allowed_radius_meters: number;
  max_location_accuracy_meters: number;
  record: AttendanceRecord;
}

export interface TodayResponse {
  date: string;
  marked: boolean;
  /** Today's mark-in. */
  record: AttendanceRecord | null;
  current_status: CurrentStatus;
  check_out: AttendanceRecord | null;
  allowed_radius_meters: number;
  max_location_accuracy_meters: number;
}

export interface AttendancePayload {
  action: AttendanceAction;
  latitude: number;
  longitude: number;
  accuracy_meters: number;
  is_mocked: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isUnauthorized() {
    return this.status === 401;
  }
}

type FetchLike = typeof fetch;

export function createApi(opts: { baseUrl?: string; fetchImpl?: FetchLike; timeoutMs?: number } = {}) {
  const baseUrl = opts.baseUrl ?? config.apiUrl;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? config.requestTimeoutMs;

  async function request<T>(method: 'GET' | 'POST', path: string, token?: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (e) {
      const aborted = (e as { name?: string })?.name === 'AbortError';
      throw new ApiError(
        0,
        aborted ? 'timeout' : 'network_error',
        aborted
          ? 'The server took too long to respond. Check your connection and try again.'
          : 'Could not reach the GeoAttend server. Check your internet connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }

    let data: any = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }
    if (!resp.ok) {
      const err = data?.error ?? {};
      const { code, message, ...rest } = err;
      throw new ApiError(
        resp.status,
        typeof code === 'string' ? code : 'http_error',
        typeof message === 'string' ? message : `Request failed (HTTP ${resp.status}).`,
        rest,
      );
    }
    return data as T;
  }

  return {
    loginWithGoogle: (idToken: string) => request<LoginResponse>('POST', '/api/auth/google', undefined, { id_token: idToken }),
    me: (token: string) => request<{ employee: Employee }>('GET', '/api/me', token),
    today: (token: string) => request<TodayResponse>('GET', '/api/attendance/today', token),
    history: (token: string, limit = 10) =>
      request<{ records: AttendanceRecord[] }>('GET', `/api/attendance/history?limit=${limit}`, token),
    markAttendance: (token: string, payload: AttendancePayload) =>
      request<MarkAttendanceResponse>('POST', '/api/attendance', token, payload),
  };
}

export type Api = ReturnType<typeof createApi>;
export const api = createApi();
