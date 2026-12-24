/** Orchestrates: native location capture → backend verification → typed outcome. */
import { ApiError, type Api, type AttendanceRecord, type MarkAttendanceResponse } from '../api/client';
import {
  captureAttendanceLocation,
  type CaptureOptions,
  type LocationFailureReason,
  type LocationReading,
  type LocationStep,
} from './location';

export type MarkStep = LocationStep | 'verifying';

export type MarkOutcome =
  | { kind: 'success'; response: MarkAttendanceResponse; reading: LocationReading }
  | { kind: 'rejected'; response: MarkAttendanceResponse; reading: LocationReading }
  | { kind: 'already_marked'; record: AttendanceRecord | null; message: string }
  | { kind: 'location_failed'; reason: LocationFailureReason; message: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'error'; message: string };

export async function markAttendance(
  api: Api,
  token: string,
  opts: { onStep?: (step: MarkStep, info?: { attempt: number; bestAccuracy?: number }) => void; capture?: CaptureOptions } = {},
): Promise<MarkOutcome> {
  const onStep = opts.onStep ?? (() => {});
  const loc = await captureAttendanceLocation({ ...opts.capture, onStep });
  if (!loc.ok) return { kind: 'location_failed', reason: loc.reason, message: loc.message };

  onStep('verifying');
  try {
    const response = await api.markAttendance(token, {
      latitude: loc.reading.latitude,
      longitude: loc.reading.longitude,
      accuracy_meters: loc.reading.accuracyMeters,
      is_mocked: loc.reading.isMocked,
    });
    return response.success
      ? { kind: 'success', response, reading: loc.reading }
      : { kind: 'rejected', response, reading: loc.reading };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401) return { kind: 'unauthorized', message: e.message };
      if (e.code === 'already_marked') {
        return {
          kind: 'already_marked',
          record: (e.details.record as AttendanceRecord | null) ?? null,
          message: e.message,
        };
      }
      return { kind: 'error', message: e.message };
    }
    return { kind: 'error', message: 'Something went wrong. Please try again.' };
  }
}
