/** Orchestrates: native location capture → backend verification → typed outcome. */
import { ApiError, type Api, type AttendanceAction, type AttendanceRecord, type MarkAttendanceResponse } from '../api/client';
import {
  captureAttendanceLocation,
  type CaptureOptions,
  type LocationFailureReason,
  type LocationReading,
  type LocationStep,
} from './location';

export type MarkStep = LocationStep | 'verifying';

export type MarkOutcome =
  | { kind: 'success'; action: AttendanceAction; response: MarkAttendanceResponse; reading: LocationReading }
  | { kind: 'rejected'; response: MarkAttendanceResponse; reading: LocationReading }
  | { kind: 'already_marked'; action: AttendanceAction; record: AttendanceRecord | null; message: string }
  | { kind: 'location_failed'; reason: LocationFailureReason; message: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'error'; message: string };

export async function markAttendance(
  api: Api,
  token: string,
  action: AttendanceAction,
  opts: { onStep?: (step: MarkStep, info?: { attempt: number; bestAccuracy?: number }) => void; capture?: CaptureOptions } = {},
): Promise<MarkOutcome> {
  const onStep = opts.onStep ?? (() => {});
  const loc = await captureAttendanceLocation({
    // Marking out is not restricted by accuracy, so the first fix is good enough.
    ...(action === 'out' ? { targetAccuracyMeters: Infinity } : {}),
    ...opts.capture,
    onStep,
  });
  if (!loc.ok) return { kind: 'location_failed', reason: loc.reason, message: loc.message };

  onStep('verifying');
  try {
    const response = await api.markAttendance(token, {
      action,
      latitude: loc.reading.latitude,
      longitude: loc.reading.longitude,
      accuracy_meters: loc.reading.accuracyMeters,
      is_mocked: loc.reading.isMocked,
    });
    return response.success
      ? { kind: 'success', action, response, reading: loc.reading }
      : { kind: 'rejected', response, reading: loc.reading };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401) return { kind: 'unauthorized', message: e.message };
      if (e.code === 'already_marked' || e.code === 'already_checked_out') {
        return {
          kind: 'already_marked',
          action,
          record: (e.details.record as AttendanceRecord | null) ?? null,
          message: e.message,
        };
      }
      return { kind: 'error', message: e.message };
    }
    return { kind: 'error', message: 'Something went wrong. Please try again.' };
  }
}
