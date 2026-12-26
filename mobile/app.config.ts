import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * GeoAttend native app configuration.
 *
 * Values come from `.env` (see `.env.example`). EXPO_PUBLIC_* values are
 * embedded in the app bundle, so never put secrets there – only public
 * OAuth client IDs and the backend URL.
 */

const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';
// iOS needs the *reversed* iOS client ID registered as a URL scheme.
const iosUrlScheme = iosClientId
  ? `com.googleusercontent.apps.${iosClientId.replace('.apps.googleusercontent.com', '')}`
  : 'com.googleusercontent.apps.SET-EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID';

const LOCATION_WHY =
  'GeoAttend uses your location only when you tap "Mark In" or "Mark Out", to confirm you are at the office. Your location is never tracked in the background.';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'GeoAttend',
  slug: 'geoattend',
  scheme: 'geoattend',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  ios: {
    supportsTablet: false,
    bundleIdentifier: process.env.APP_IOS_BUNDLE_ID ?? 'com.geoattend.app',
    infoPlist: {
      NSLocationWhenInUseUsageDescription: LOCATION_WHY,
    },
  },
  android: {
    package: process.env.APP_ANDROID_PACKAGE ?? 'com.geoattend.app',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Foreground (while-in-use) location only.
    permissions: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
    // Guarantee no library sneaks in background location.
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ],
  },
  plugins: [
    'expo-secure-store',
    [
      'expo-location',
      {
        locationWhenInUsePermission: LOCATION_WHY,
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    ['@react-native-google-signin/google-signin', { iosUrlScheme }],
  ],
});
