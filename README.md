# GeoAttend

A native mobile attendance app. Employees sign in with Google, tap **Mark In** or **Mark Out**, and the phone's own location services (Android FusedLocationProvider / iOS CoreLocation, via `expo-location`) provide their coordinates. A Flask backend checks the distance to the office and stores every attempt in Supabase PostgreSQL.

```
Open App → Google Login → Attendance Home → Tap Mark In / Mark Out
  → Native location permission → Device coordinates (lat, lng, ±accuracy)
  → Flask: verify session, haversine distance, radius + accuracy check
  → Supabase: save attempt (success or failure) → Result shown in app
```

| Layer | Tech |
|---|---|
| Mobile | React Native 0.88 + Expo SDK 58 + TypeScript (development build, **not** Expo Go) |
| Auth | Native Google Sign-In (`@react-native-google-signin/google-signin`) → Google ID token → backend session JWT |
| Location | `expo-location`: `hasServicesEnabledAsync`, `requestForegroundPermissionsAsync`, `getCurrentPositionAsync` |
| Backend | Python 3.12 + Flask 3 |
| Database | Supabase PostgreSQL (accessed only by the backend) |

```
geoattend/
├── backend/            Flask API (+ pytest suite)
├── mobile/             Expo React Native app (+ Jest suite)
└── supabase/schema.sql Tables, constraints, unique index, RLS
```

---

## How the rules work

- **No allowlist.** Any Google account that can open the app can sign in. There is no domain restriction, manual registration or approval step. An employee row is created the first time someone signs in.
- **Identity comes only from Google.** The backend verifies the Google ID token's signature, issuer, expiry and audience, and requires a verified email. Then it issues its own session token. Attendance records take the name and email from that verified session. Any name or email the app sends in a request is ignored.
- **Location is read on demand only.** Permission is requested only when the employee taps the button. There is no watcher and no background permission; `ACCESS_BACKGROUND_LOCATION` is explicitly stripped from the Android manifest.
- **Decision (backend):**
  1. A mock or fake-GPS reading → `mock_location` (fail)
  2. Accuracy worse than `MAX_LOCATION_ACCURACY_METERS` → `low_accuracy` (fail)
  3. Distance greater than `ALLOWED_RADIUS_METERS` → `outside_radius` (fail)
  4. Otherwise → `present` (success)
- **Failed attempts are stored** but never count as attendance.
- **Mark Out** is enabled only while the status is *In office*. The location is stored but not checked, so leaving is never blocked by GPS. It is saved with status `checked_out`.
- **One mark-in and one mark-out per employee per local day.** The day is computed in `OFFICE_TIMEZONE` on the server. A partial unique index in Postgres enforces this, so it holds even when two requests race.

> ⚠️ **10 m radius + 10 m accuracy is strict.** Phones usually get ±3–8 m outdoors, but indoors ±10–30 m is common. The app takes up to 3 fixes and keeps the best one, and it explains what to do when the fix is too coarse. If employees routinely fail indoors, raise both values in the backend `.env`. You don't need to change any code.

---

## 0. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| **Node.js** | **≥ 22.13** | Expo SDK 58 requires it. This machine has **v20.10, so upgrade first**: install the "LTS" from <https://nodejs.org> (or `nvm install 22`). |
| Python | 3.12+ | for the backend |
| Android Studio | latest | Provides the Android SDK, an emulator and JDK 17. During setup, tick **Android SDK**, **Android SDK Platform**, **Android Virtual Device**. |
| Xcode (iOS only) | latest | Mac only |

After installing Android Studio, add this to `~/.zshrc`, then open a new terminal:

```bash
export ANDROID_HOME=$HOME/Library/Android/sdk
export PATH=$PATH:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools
```

---

## 1. Supabase setup

1. Go to <https://supabase.com/dashboard> and click **New project**. Choose a name (e.g. `geoattend`), set a database password (store it in a password manager), pick the region nearest your office, and click **Create new project**. Wait about a minute.
2. Open **SQL Editor** in the left sidebar and click **New query**.
3. Open [`supabase/schema.sql`](supabase/schema.sql), copy **all** of it, paste it into the editor and click **Run**. You should see "Success. No rows returned".
4. Open **Table Editor**. You should see `employees` and `attendance_records`, each marked RLS enabled.
5. Get the credentials:
   - **Project URL**: **Project Settings → Data API** (or the **Connect** button), e.g. `https://abcdefghijkl.supabase.co`. This becomes `SUPABASE_URL`.
   - **Service role key**: **Project Settings → API Keys**, tab **Legacy API keys**, then **service_role** → **Reveal** → copy. This becomes `SUPABASE_SERVICE_ROLE_KEY`.

   > This key bypasses Row Level Security. Put it **only** in `backend/.env`, never in the mobile app or git. The newer `sb_secret_…` keys should also work, because the backend sends the key in both the `apikey` and `Authorization` headers. Only the legacy `service_role` key has been verified with this code.

### Tables

`attendance_records`: `id`, `employee_name`, `employee_email`, `timestamp`, `latitude`, `longitude`, `distance_meters`, `within_radius`, `attendance_status`, plus `attendance_date` (office-local day, used for duplicate prevention), `accuracy_meters`, `is_mocked`, `employee_id`, `created_at`.
`attendance_status` is one of `present | checked_out | outside_radius | low_accuracy | mock_location`.

`employees`: `id`, `google_sub` (Google's stable account ID), `email`, `name`, `created_at`, `last_login_at`.

---

## 2. Google OAuth for mobile

You will create **three OAuth clients in one Google Cloud project**: Web, Android and (optionally) iOS. With native Google Sign-In, the ID token's audience is the **Web** client ID. The app sends it, and the backend verifies it.

### 2a. Project and consent screen

1. Go to <https://console.cloud.google.com/>. In the project dropdown (top left), click **New Project**, name it `GeoAttend` and click **Create**. Make sure it is selected.
2. Open the menu ☰ → **Google Auth Platform** (older UI: **APIs & Services → OAuth consent screen**) and click **Get started**.
   - **App name**: `GeoAttend`. **User support email**: your email. Click **Next**.
   - **Audience**: **External**. Click **Next**.
   - **Contact information**: your email. Click **Next**, tick the policy box, then **Create**.
3. **Data Access** → **Add or remove scopes**: tick `.../auth/userinfo.email`, `.../auth/userinfo.profile` and `openid`, then click **Update** and **Save**. These are non-sensitive scopes, so Google does not need to review the app.
4. **Audience**: while the app is in **Testing**, only the Google accounts listed under **Test users** can sign in. Choose one:
   - add each employee's address under **Test users → Add users** (100 max), **or**
   - click **Publish app** → **Confirm** so any Google account can sign in. This matches the "no allowlist" requirement.

### 2b. Web client (required, Android and iOS)

1. **Google Auth Platform → Clients → + Create client**.
2. **Application type**: **Web application**. **Name**: `GeoAttend Web (backend audience)`. Leave the redirect URIs empty and click **Create**.
3. Copy the **Client ID** (`123…-abc.apps.googleusercontent.com`). It goes in two places:
   - `mobile/.env` → `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
   - `backend/.env` → `GOOGLE_CLIENT_IDS`

   You do not need the client secret.

### 2c. Android client (required for Android)

Google matches your **package name and SHA-1 signing fingerprint**. If they don't match, sign-in fails with `DEVELOPER_ERROR`, and the app shows a hint pointing back to this section.

1. Generate the native project once (from `mobile/`, after step 4's `npm install`):
   ```bash
   npx expo prebuild --platform android
   ```
2. Print the debug SHA-1:
   ```bash
   keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android -keypass android | grep SHA1
   ```
   Copy the value after `SHA1:` (e.g. `5E:8F:16:…`).
3. **Clients → + Create client → Android**:
   - **Package name**: `com.geoattend.app` (or whatever you set as `APP_ANDROID_PACKAGE`)
   - **SHA-1 certificate fingerprint**: paste the value from step 2
   - Click **Create**. You don't copy this client ID anywhere; Google uses it to recognise the app.
4. Later, for **EAS / release builds**, add another Android client with the release SHA-1. Get it from `npx eas-cli@latest credentials -p android`, or from Play Console → **App integrity → App signing key certificate**.

### 2d. iOS client (only for iOS builds)

1. **Clients → + Create client → iOS**. **Bundle ID**: `com.geoattend.app`. Click **Create**.
2. Copy the client ID into `mobile/.env` → `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`. `app.config.ts` builds the reversed URL scheme from it automatically.
3. Also append it to `GOOGLE_CLIENT_IDS` in `backend/.env`, comma-separated, as a fallback.

---

## 3. Backend (Flask)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
```

Edit `backend/.env`:

| Variable | What to put |
|---|---|
| `OFFICE_LATITUDE`, `OFFICE_LONGITUDE` | Your **real** office coordinates. In Google Maps, long-press the spot where people stand (e.g. the reception desk) and click the coordinates in the pop-up to copy `12.345678, 98.765432`. The first number is the latitude, the second the longitude. **The server will not start without them.** |
| `ALLOWED_RADIUS_METERS` | `10` |
| `MAX_LOCATION_ACCURACY_METERS` | `10` |
| `OFFICE_TIMEZONE` | IANA name, e.g. `Asia/Kolkata`, `Europe/London`. Defines the "local calendar day". |
| `GOOGLE_CLIENT_IDS` | The Web client ID from 2b (plus the iOS ID from 2d, comma-separated) |
| `SESSION_SECRET` | Output of `python3 -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | From step 1.5 |

Run the server and check that it can reach the database:

```bash
flask --app wsgi run --host 0.0.0.0 --port 5000
```

```bash
curl http://localhost:5000/api/health
```

A healthy server returns `{"status":"ok","database":true}`. A `503` with `"database":false` means the Supabase URL or key is wrong, or the schema wasn't run.

Run the tests (no network or database needed):

```bash
pytest -q
```

### API

| Method | Path | Auth | Body / result |
|---|---|---|---|
| GET | `/api/health` | – | `{status, database}` |
| POST | `/api/auth/google` | – | `{id_token}` → `{session_token, expires_at, employee}` |
| GET | `/api/me` | Bearer | `{employee}` |
| POST | `/api/attendance` | Bearer | `{action, latitude, longitude, accuracy_meters, is_mocked}` (`action`: `in`, the default, or `out`) → `201` success / `200` failed attempt / `409 already_marked`, `not_checked_in`, `already_checked_out` |
| GET | `/api/attendance/today` | Bearer | `{date, marked, record, current_status, check_out}` (`current_status`: `not_marked`, `in_office`, `out_of_office`) |
| GET | `/api/attendance/history?limit=` | Bearer | `{records}` (own records only) |
| POST | `/api/admin/login` | none | `{username, password}` → `{session_token, expires_at, username}` |
| GET | `/api/admin/attendance?from=&to=&employee=&page=` | Admin | `{records, total, page, page_size}` (everyone's records) |

Security measures:
- Google token verification against Google's public keys.
- HS256 session JWT with an expiry, a pinned algorithm, and issuer/audience checks.
- Identity taken only from the token.
- Strict input validation: finite numbers, lat/lng ranges, booleans.
- 16 KB body limit and JSON-only requests.
- Per-user and per-IP rate limits.
- Security headers.
- Uniform JSON error responses.
- The service key never leaves the server.
- RLS locks out direct client access.

### Admin dashboard

Open `/admin` on the backend (for example `https://YOUR-BACKEND/admin`) to see every
attendance record, including unsuccessful attempts, with date, time, coordinates, a Google
Map, the distance from the office and whether it was within 25 m. Filter by date and employee.

Set `ADMIN_PASSWORD` (at least 12 characters) in the backend environment, and optionally
`ADMIN_USERNAME` (default `admin`). Without a password nobody can sign in. Changing either
value signs everyone out. Sign-in is limited to 5 attempts a minute per address.

The page lives in `admin/` (React, Tailwind CSS, shadcn/ui). Its built files are committed
under `backend/geoattend/static/admin`, so the server needs no Node.js. After changing it:

```bash
cd admin
npm install
npm run lint && npm run build   # writes to backend/geoattend/static/admin; commit the result
```

`npm run dev` serves it with live reload and forwards `/api` to a backend on port 5000.

The 25 m column is display only (`NEAR_OFFICE_METERS`); marking in still uses
`ALLOWED_RADIUS_METERS`. Maps use Google's keyless embed, so no Maps API key is needed.

### Deploying

On any HTTPS host (Render, Railway, Fly.io, a VM):

```bash
gunicorn -w 2 -b 0.0.0.0:$PORT wsgi:app
```

Set the same environment variables there, plus `TRUST_PROXY=true` when the host sits behind a load balancer. The rate limiter keeps its counts in memory, which is fine for one instance. If you run several instances, move the limits to Redis or your gateway.

---

## 4. Mobile app (Expo, Android first)

> GeoAttend uses native modules (Google Sign-In), so it runs as an **Expo development build**. **Expo Go will not work.**

```bash
cd mobile
npm install
cp .env.example .env
```

Edit `mobile/.env`:

| Variable | Value |
|---|---|
| `EXPO_PUBLIC_API_URL` | Android **emulator**: `http://10.0.2.2:5000`. **Real phone** on the same Wi-Fi: `http://<your Mac's IP>:5000` (find it with `ipconfig getifaddr en0`). Deployed: `https://…` |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Web client ID from 2b |
| `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` | iOS client ID from 2d (iOS only) |
| `APP_ANDROID_PACKAGE` / `APP_IOS_BUNDLE_ID` | Leave as `com.geoattend.app` unless you used a different name in Google Cloud |

### Run on an Android emulator

1. In Android Studio, open **More Actions → Virtual Device Manager → Create device**. Pick a **Pixel** phone, then a system image **with Google Play** (the Play Store icon matters: Google Sign-In needs Play services). Click **Finish**, then ▶ to boot it.
2. Sign in to a Google account in the emulator: **Settings → Passwords & accounts → Add account**.
3. Build, install and launch (the first build takes several minutes):
   ```bash
   npx expo run:android
   ```
4. After that, for JS-only changes, start Metro and open the installed app:
   ```bash
   npx expo start --dev-client
   ```

**Simulating location on the emulator:** open the emulator's **⋯ (Extended controls) → Location**, type your office latitude/longitude (or a point 50 m away to test "outside radius"), and click **Set location**. Then tap **Mark Attendance**.

### Run on a real Android phone

1. On the phone, go to **Settings → About phone** and tap **Build number** 7 times. Then **Settings → System → Developer options** → enable **USB debugging**.
2. Plug it in by USB, accept the "Allow USB debugging?" prompt, and check that `adb devices` lists it.
3. Set `EXPO_PUBLIC_API_URL` to your Mac's LAN IP. Alternatively, run `adb reverse tcp:5000 tcp:5000` and use `http://localhost:5000`.
4. Run `npx expo run:android --device` and pick the phone.

Debug builds allow plain `http://` to your dev server. **Release builds need an `https://` backend.**

### Production Android build

```bash
npx eas-cli@latest build -p android --profile preview
```

This produces an installable APK; `--profile production` produces an AAB for Play. Then register that build's SHA-1 as described in 2c, step 4.

### iOS (Mac + Xcode)

```bash
npx expo run:ios
```

The permission prompt uses the "while using the app" message from `app.config.ts`. If the user turns **Precise Location** off, the app detects it and asks them to turn it back on.

### Tests and checks

```bash
npm test
npm run typecheck
npx expo lint
```

---

## 5. Manual test checklist (on a device or emulator)

| Scenario | How to trigger | Expected |
|---|---|---|
| Permission granted, inside radius | Set the emulator location to the office | ✅ "Marked in", today card shows In office, **Mark In** disabled and **Mark Out** enabled |
| Mark out | Tap **Mark Out** after marking in | "Marked out", today card shows Out of office, both buttons disabled; row stored `checked_out` |
| Duplicate | Mark in again the same day (e.g. from a second phone) | "Already marked in today"; no second success in DB |
| Outside radius | Emulator location 50 m away | ⚠️ "You are outside the office area", distance + 10 m limit shown, row stored `outside_radius` |
| Permission denied | Tap **Don't allow** | Explanation of why location is needed + **Try again** (re-prompts) |
| Permission permanently denied | Deny twice (Android) / Don't Allow (iOS) | **Open Settings** button opens the app's settings |
| Location services off | Quick settings → Location off | "Location is turned off" + **Turn on location** (Android in-app dialog) |
| Approximate only | Android: choose "Approximate"; iOS: Precise off | "Precise location is off" + **Open Settings** |
| Low accuracy | Real phone deep indoors | ⚠️ "Location not precise enough", tips; stored `low_accuracy` |
| Mock location | Fake-GPS app on a real Android phone | Rejected as `mock_location` |
| Session expiry | Wait past `SESSION_TTL_SECONDS` (default 12 h) | Returned to login with "session expired" |

Verify the stored rows in Supabase: **Table Editor → attendance_records**.

---

## Troubleshooting

- **`DEVELOPER_ERROR` / code 10 on sign-in:** the package name or SHA-1 doesn't match the Android client in Google Cloud. Redo 2c, wait about 5 minutes, then reinstall.
- **"Google sign-in could not be verified" (401):** `GOOGLE_CLIENT_IDS` on the backend doesn't contain the Web client ID the app uses.
- **Sign-in works for you but not a colleague:** the consent screen is still in **Testing**. Add them as a test user or publish the app (2a step 4).
- **"Could not reach the GeoAttend server":** the phone can't reach `EXPO_PUBLIC_API_URL`. Use `10.0.2.2` on the emulator, the LAN IP on a device, and make sure Flask runs with `--host 0.0.0.0`. After changing `.env`, restart Metro with `npx expo start --dev-client -c`.
- **Server exits with `ConfigError`:** the message names the missing or invalid variable.
