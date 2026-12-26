import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { fixActionLabel } from '../services/location';
import type { MarkOutcome } from '../services/markAttendance';
import { colors, radius } from '../theme';
import { formatTime } from '../utils/format';
import { Button } from './Button';

interface Props {
  outcome: MarkOutcome;
  onRetry: () => void;
  onOpenFix: () => void;
}

type Tone = 'success' | 'warn' | 'danger' | 'info';

const toneStyle: Record<Tone, { bg: string; fg: string }> = {
  success: { bg: colors.successBg, fg: colors.success },
  warn: { bg: colors.warnBg, fg: colors.warn },
  danger: { bg: colors.dangerBg, fg: colors.danger },
  info: { bg: colors.infoBg, fg: colors.info },
};

export function ResultCard({ outcome, onRetry, onOpenFix }: Props) {
  let tone: Tone = 'info';
  let title = '';
  let body = '';
  const lines: string[] = [];
  let showRetry = false;
  let fixLabel: string | null = null;

  switch (outcome.kind) {
    case 'success': {
      const r = outcome.response;
      tone = 'success';
      title = outcome.action === 'out' ? 'Marked out' : 'Marked in';
      body = `Recorded at ${formatTime(r.record.timestamp)}.`;
      if (outcome.action === 'in') {
        lines.push(`Distance from office: ${r.distance_meters.toFixed(1)} m (limit ${r.allowed_radius_meters} m)`);
        lines.push(`GPS accuracy: ±${outcome.reading.accuracyMeters.toFixed(0)} m`);
      }
      break;
    }
    case 'rejected': {
      const r = outcome.response;
      showRetry = true;
      body = r.message;
      if (r.attendance_status === 'outside_radius') {
        tone = 'warn';
        title = 'You are outside the office area';
        lines.push(`Your distance: ${r.distance_meters.toFixed(0)} m`);
        lines.push(`Allowed radius: ${r.allowed_radius_meters} m`);
        lines.push(`GPS accuracy: ±${outcome.reading.accuracyMeters.toFixed(0)} m`);
      } else if (r.attendance_status === 'low_accuracy') {
        tone = 'warn';
        title = 'Location not precise enough';
        lines.push(`Your accuracy: ±${outcome.reading.accuracyMeters.toFixed(0)} m (needs ±${r.max_location_accuracy_meters} m or better)`);
        lines.push('Tips: step outside or next to a window, turn on Wi-Fi (improves accuracy), and wait 10–20 seconds before retrying.');
      } else {
        tone = 'danger';
        title = 'Location could not be trusted';
      }
      lines.push('This attempt was saved but does not count as attendance.');
      break;
    }
    case 'already_marked':
      tone = 'info';
      title = outcome.action === 'out' ? 'Already marked out today' : 'Already marked in today';
      body = outcome.record
        ? `This was recorded at ${formatTime(outcome.record.timestamp)}.`
        : outcome.message;
      break;
    case 'location_failed':
      tone = 'danger';
      title =
        outcome.reason === 'services_disabled'
          ? 'Location is turned off'
          : outcome.reason === 'permission_denied' || outcome.reason === 'permission_blocked'
            ? 'Location permission needed'
            : outcome.reason === 'precise_location_off'
              ? 'Precise location is off'
              : 'Location unavailable';
      body = outcome.message;
      showRetry = true;
      fixLabel = fixActionLabel(outcome.reason);
      break;
    case 'unauthorized':
      tone = 'danger';
      title = 'Signed out';
      body = outcome.message;
      break;
    case 'error':
      tone = 'danger';
      title = 'Could not mark attendance';
      body = outcome.message;
      showRetry = true;
      break;
  }

  const t = toneStyle[tone];
  return (
    <View testID="result-card" style={[styles.card, { backgroundColor: t.bg, borderColor: t.fg }]}>
      <Text testID="result-title" style={[styles.title, { color: t.fg }]}>
        {title}
      </Text>
      {body ? <Text style={styles.body}>{body}</Text> : null}
      {lines.map((l) => (
        <Text key={l} style={styles.line}>
          • {l}
        </Text>
      ))}
      {(showRetry || fixLabel) && (
        <View style={styles.actions}>
          {fixLabel ? <Button testID="fix-button" title={fixLabel} onPress={onOpenFix} style={styles.action} /> : null}
          {showRetry ? (
            <Button testID="retry-button" title="Try again" variant="secondary" onPress={onRetry} style={styles.action} />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius, borderWidth: 1, padding: 16, gap: 6 },
  title: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 15, color: colors.text, lineHeight: 21 },
  line: { fontSize: 14, color: colors.text, lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 10, flexWrap: 'wrap' },
  action: { flexGrow: 1 },
});
