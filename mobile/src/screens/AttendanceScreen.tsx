import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiError, type AttendanceAction, type AttendanceRecord, type TodayResponse } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { ResultCard } from '../components/ResultCard';
import { openFixFor } from '../services/location';
import { markAttendance, type MarkOutcome, type MarkStep } from '../services/markAttendance';
import { colors, radius } from '../theme';
import { formatDateTime, formatTime, STATUS_LABEL } from '../utils/format';

function stepText(step: MarkStep, info?: { attempt: number; bestAccuracy?: number }): string {
  switch (step) {
    case 'checking_services':
      return 'Checking location services…';
    case 'requesting_permission':
      return 'Requesting location permission…';
    case 'acquiring':
      return 'Getting your location…';
    case 'improving_accuracy':
      return info?.bestAccuracy != null
        ? `Improving accuracy (currently ±${info.bestAccuracy.toFixed(0)} m)…`
        : 'Retrying GPS fix…';
    case 'verifying':
      return 'Verifying with the server…';
  }
}

export function AttendanceScreen() {
  const { state, api, signOut, handleUnauthorized } = useAuth();
  const token = state.status === 'signedIn' ? state.token : '';
  const employee = state.status === 'signedIn' ? state.employee : null;

  const [today, setToday] = useState<TodayResponse | null>(null);
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<MarkOutcome | null>(null);
  const [action, setAction] = useState<AttendanceAction>('in');
  const inFlight = useRef(false);

  const applyError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.isUnauthorized) return handleUnauthorized();
      setLoadError(e instanceof Error ? e.message : 'Could not load attendance.');
    },
    [handleUnauthorized],
  );

  const fetchAll = useCallback(() => Promise.all([api.today(token), api.history(token, 10)]), [api, token]);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [t, h] = await fetchAll();
      setToday(t);
      setHistory(h.records);
      setLoadError(null);
    } catch (e) {
      await applyError(e);
    }
  }, [token, fetchAll, applyError]);

  // Initial load; state is only set from the promise callbacks.
  useEffect(() => {
    if (!token) return;
    let active = true;
    fetchAll().then(
      ([t, h]) => {
        if (!active) return;
        setToday(t);
        setHistory(h.records);
        setLoadError(null);
      },
      (e) => {
        if (active) applyError(e);
      },
    );
    return () => {
      active = false;
    };
  }, [token, fetchAll, applyError]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const onMark = useCallback(async (next: AttendanceAction) => {
    if (inFlight.current || !token) return;
    inFlight.current = true;
    setAction(next);
    setOutcome(null);
    setBusyStep(stepText('checking_services'));
    try {
      const result = await markAttendance(api, token, next, {
        onStep: (step, info) => setBusyStep(stepText(step, info)),
      });
      if (result.kind === 'unauthorized') {
        await handleUnauthorized();
        return;
      }
      setOutcome(result);
      await load();
    } finally {
      setBusyStep(null);
      inFlight.current = false;
    }
  }, [api, token, load, handleUnauthorized]);

  const onOpenFix = useCallback(() => {
    if (outcome?.kind === 'location_failed') openFixFor(outcome.reason).catch(() => {});
  }, [outcome]);

  const status = today?.current_status;
  const busy = busyStep !== null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.hello}>Hello,</Text>
            <Text testID="employee-name" style={styles.name} numberOfLines={1}>
              {employee?.name}
            </Text>
            <Text testID="employee-email" style={styles.email} numberOfLines={1}>
              {employee?.email}
            </Text>
          </View>
          <Button title="Sign out" variant="ghost" onPress={() => signOut()} />
        </View>

        <View testID="today-card" style={styles.card}>
          <Text style={styles.cardLabel}>Today{today ? ` · ${today.date}` : ''}</Text>
          {today === null && !loadError ? (
            <Text style={styles.muted}>Loading…</Text>
          ) : status === 'in_office' && today?.record ? (
            <Text testID="today-status" style={[styles.status, { color: colors.success }]}>
              In office — since {formatTime(today.record.timestamp)}
            </Text>
          ) : status === 'out_of_office' && today?.record && today.check_out ? (
            <>
              <Text testID="today-status" style={styles.status}>
                Out of office
              </Text>
              <Text style={styles.muted}>
                In {formatTime(today.record.timestamp)} · Out {formatTime(today.check_out.timestamp)}
              </Text>
            </>
          ) : (
            <Text testID="today-status" style={styles.status}>
              Not marked yet
            </Text>
          )}
          {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}
        </View>

        <View style={styles.markRow}>
          <Button
            testID="mark-in"
            title="Mark In"
            onPress={() => onMark('in')}
            loading={busy && action === 'in'}
            disabled={busy || status !== 'not_marked'}
            large
            style={styles.markButton}
          />
          <Button
            testID="mark-out"
            title="Mark Out"
            onPress={() => onMark('out')}
            loading={busy && action === 'out'}
            disabled={busy || status !== 'in_office'}
            large
            style={styles.markButton}
          />
        </View>
        {busyStep ? (
          <Text testID="busy-step" style={styles.step}>
            {busyStep}
          </Text>
        ) : (
          <Text style={styles.privacy}>
            Your location is read once, only when you tap a button. It is never tracked in the background.
          </Text>
        )}

        {outcome ? <ResultCard outcome={outcome} onRetry={() => onMark(action)} onOpenFix={onOpenFix} /> : null}

        <View style={styles.card}>
          <Text style={styles.cardLabel}>Recent attempts</Text>
          {history.length === 0 ? (
            <Text style={styles.muted}>No attempts yet.</Text>
          ) : (
            history.map((r) => (
              <View key={r.id} style={styles.row}>
                <View
                  style={[styles.dot, { backgroundColor: r.attendance_status === 'present' ? colors.success : r.attendance_status === 'checked_out' ? colors.info : colors.warn }]}
                />
                <Text style={styles.rowMain}>{STATUS_LABEL[r.attendance_status] ?? r.attendance_status}</Text>
                <Text style={styles.rowMeta}>
                  {r.distance_meters.toFixed(0)} m · {formatDateTime(r.timestamp)}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 16, paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center' },
  hello: { color: colors.muted, fontSize: 14 },
  name: { color: colors.text, fontSize: 22, fontWeight: '700' },
  email: { color: colors.muted, fontSize: 14 },
  card: { backgroundColor: colors.card, borderRadius: radius, padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border },
  cardLabel: { color: colors.muted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  markRow: { flexDirection: 'row', gap: 12 },
  markButton: { flex: 1 },
  status: { fontSize: 18, fontWeight: '600', color: colors.text },
  muted: { color: colors.muted },
  errorText: { color: colors.danger, fontSize: 14 },
  step: { textAlign: 'center', color: colors.primary, fontWeight: '600' },
  privacy: { textAlign: 'center', color: colors.muted, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rowMain: { flex: 1, color: colors.text, fontSize: 15 },
  rowMeta: { color: colors.muted, fontSize: 13 },
});
