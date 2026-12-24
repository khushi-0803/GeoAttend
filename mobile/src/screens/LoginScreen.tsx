import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { missingConfig } from '../config';
import { colors, radius } from '../theme';

export function LoginScreen() {
  const { state, signIn, signingIn, signInError } = useAuth();
  const notice = state.status === 'signedOut' ? state.notice : undefined;
  const missing = missingConfig();

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        <View style={styles.hero}>
          <View style={styles.logo}>
            <Text style={styles.logoText}>GA</Text>
          </View>
          <Text style={styles.title}>GeoAttend</Text>
          <Text style={styles.subtitle}>Mark your office attendance with your phone’s location.</Text>
        </View>

        {notice ? <Text style={[styles.banner, styles.info]}>{notice}</Text> : null}
        {signInError ? (
          <Text testID="sign-in-error" style={[styles.banner, styles.error]}>
            {signInError}
          </Text>
        ) : null}
        {missing.length > 0 ? (
          <Text style={[styles.banner, styles.error]}>
            App is missing configuration: {missing.join(', ')}. Add them to mobile/.env and rebuild.
          </Text>
        ) : null}

        <Button
          testID="google-sign-in"
          title="Sign in with Google"
          onPress={signIn}
          loading={signingIn}
          disabled={missing.length > 0}
          large
        />
        <Text style={styles.footnote}>
          Your Google name and email are used to identify you in attendance records.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { flex: 1, padding: 24, justifyContent: 'center', gap: 16 },
  hero: { alignItems: 'center', marginBottom: 24 },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  logoText: { color: '#fff', fontSize: 28, fontWeight: '800' },
  title: { fontSize: 30, fontWeight: '800', color: colors.text },
  subtitle: { fontSize: 16, color: colors.muted, textAlign: 'center', marginTop: 8 },
  banner: { padding: 12, borderRadius: radius, fontSize: 14, overflow: 'hidden' },
  info: { backgroundColor: colors.infoBg, color: colors.info },
  error: { backgroundColor: colors.dangerBg, color: colors.danger },
  footnote: { fontSize: 13, color: colors.muted, textAlign: 'center' },
});
