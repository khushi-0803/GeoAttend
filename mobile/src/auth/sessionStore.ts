/** Backend session persisted in the OS keystore (Android Keystore / iOS Keychain). */
import * as SecureStore from 'expo-secure-store';

import type { Employee } from '../api/client';

const KEY = 'geoattend.session.v1';

export interface StoredSession {
  token: string;
  expiresAt: number; // unix seconds
  employee: Employee;
}

export async function loadSession(): Promise<StoredSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.token || !parsed.expiresAt || parsed.expiresAt * 1000 <= Date.now()) {
      await clearSession();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveSession(session: StoredSession) {
  await SecureStore.setItemAsync(KEY, JSON.stringify(session));
}

export async function clearSession() {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // ignore
  }
}
