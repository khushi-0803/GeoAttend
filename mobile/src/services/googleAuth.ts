/**
 * Native Google Sign-In (Android Credential/Google Sign-In SDK, iOS GoogleSignIn SDK).
 * Produces a Google-signed ID token that the backend verifies.
 */
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';

import { config } from '../config';

let configured = false;

export function configureGoogleSignIn() {
  if (configured) return;
  GoogleSignin.configure({
    // The WEB client ID makes Google issue an ID token whose audience the backend accepts.
    webClientId: config.googleWebClientId,
    iosClientId: config.googleIosClientId,
    scopes: ['openid', 'email', 'profile'],
    offlineAccess: false,
  });
  configured = true;
}

export class GoogleSignInError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

/** Returns a Google ID token, or null if the user cancelled. */
export async function getGoogleIdToken(): Promise<string | null> {
  configureGoogleSignIn();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return null; // cancelled
    let idToken = response.data.idToken;
    if (!idToken) idToken = (await GoogleSignin.getTokens()).idToken;
    if (!idToken) {
      throw new GoogleSignInError(
        'no_id_token',
        'Google did not return an ID token. Check that EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is the Web client ID.',
      );
    }
    return idToken;
  } catch (e) {
    if (e instanceof GoogleSignInError) throw e;
    if (isErrorWithCode(e)) {
      switch (e.code) {
        case statusCodes.SIGN_IN_CANCELLED:
          return null;
        case statusCodes.IN_PROGRESS:
          throw new GoogleSignInError(e.code, 'Sign-in is already in progress.');
        case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
          throw new GoogleSignInError(e.code, 'Google Play services is missing or out of date on this device.');
        case '10': // Android DEVELOPER_ERROR
        case 'DEVELOPER_ERROR':
          throw new GoogleSignInError(
            'developer_error',
            'Google Sign-In is not configured for this build. The Android package name and SHA-1 fingerprint must be registered in Google Cloud (see README › Google OAuth).',
          );
      }
    }
    throw new GoogleSignInError('google_sign_in_failed', 'Google sign-in failed. Please try again.');
  }
}

export async function googleSignOut() {
  configureGoogleSignIn();
  try {
    await GoogleSignin.signOut();
  } catch {
    // Ignore: local session is cleared regardless.
  }
}
