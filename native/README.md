# Oakmonte Android app

The app is the live site, https://oakmonte.store, in a native shell (Capacitor 8,
`android/`, config in `capacitor.config.ts`). It opens on `/welcome`, like the installed
web app.

- **Web changes need no app update.** Every Vercel deploy of `sellers-only` is in the app
  the next time a page loads.
- **Native changes need a rebuild.** Anything under `android/`, `capacitor.config.ts`, or
  a Capacitor plugin added to `package.json`: `cap sync` + rebuild (the scripts do both),
  and for Play, a new `versionCode`.

Native-only code in `src/` runs behind `isNativeApp()` (`src/lib/native/platform.ts`).

## Bundled Android test build

```powershell
powershell -ExecutionPolicy Bypass -File native\scripts\build-debug.ps1 -Bundled -SkipInstall
```

This builds a standalone client from `src/native-app/` and packages it in the existing
Android app. Capacitor opens the APK's local entry point. Oakmonte's public catalogue,
email sign-in, and the signed-in seller's product and order lists use the existing
Supabase project. The bag is local to the Android install. Enter a storefront handle or
paste an Oakmonte shop link in the Shop tab.

Under My store, select a product to edit its name, short description, or individual
variant prices. Use a demo listing because these edits reach the shared Oakmonte
catalogue.

Test checkout starts from the bag. It needs an Oakmonte email session and a reachable
`sellers-only-test` deployment with a Paystack test secret. The Android API rejects
production and live keys. The phone opens Paystack's hosted test page, then verifies
the payment against Paystack when you tap Check payment. Test checkout writes no
orders and does not book delivery. The bundled build uses the existing application ID
and debug signing key.

All scripts run from the repo root in PowerShell:
`powershell -ExecutionPolicy Bypass -File native\scripts\<name>.ps1`

## One-time setup

1. Install Android Studio (default `C:\Program Files\Android\Android Studio`).
2. Install a JDK 21 at `%LOCALAPPDATA%\Programs\jdk21` (the Eclipse Temurin 21 zip from
   adoptium.net, unzipped there). Android Studio bundles Java 25, which Gradle 8.14
   (Capacitor 8's version) can't run ("Unsupported class file major version 69"); the
   build scripts use this JDK 21 when it's there. Done on Diadem's laptop 2026-12-04.
3. The Android SDK lives in `%LOCALAPPDATA%\Android\Sdk` (platform-tools/`adb` included).
   Opening Android Studio once sets it up; on Diadem's laptop it was installed from the
   command-line tools instead, and Gradle downloads the platform and build tools it needs.
4. On the phone: Settings -> About phone -> tap **Build number** 7 times -> back to
   Settings -> System -> **Developer options** -> turn on **USB debugging**.
5. Plug the phone in, accept the "Allow USB debugging?" prompt, and check it shows up:
   `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices` (should say `device`,
   not `unauthorized`).

## Daily loop

```
powershell -ExecutionPolicy Bypass -File native\scripts\build-debug.ps1
```

Syncs, builds `android\app\build\outputs\apk\debug\app-debug.apk`, installs it on every
attached phone (`adb install -r`, keeps the sign-in), and prints the debug key's SHA-256.
For web-only work, skip all this: deploy and reopen the app.

## Testing against the test twin

`CAP_SERVER_URL` at sync time points a build at another deployment, e.g. the
sellers-only-test twin (Paystack test keys, Shipbubble sandbox):

```
$env:CAP_SERVER_URL = "https://oakmonte-git-sellers-only-test-sudo-50b8.vercel.app"
powershell -ExecutionPolicy Bypass -File native\scripts\build-debug.ps1
Remove-Item Env:CAP_SERVER_URL   # or close the window; the next build goes back to production
```

The script prints which site it built against. For Google sign-in to come back,
`<that origin>/auth/callback` must be an authorised redirect URI on the Google OAuth web
client (Google Cloud console -> APIs & Services -> Credentials).

## Debugging

Debug builds only (release builds turn WebView debugging off): phone on USB, open
`chrome://inspect` in desktop Chrome, click **inspect** under the Oakmonte WebView. Console,
network and elements work as for a tab. Native logs: `adb logcat`.

## Push notifications

1. [Firebase console](https://console.firebase.google.com) -> new project -> add an
   Android app with package name `store.oakmonte.app`.
2. Download `google-services.json` into `android/app/`. Firebase says it isn't a secret,
   so it may be committed. Rebuild; Gradle applies the Google services plugin only when the
   file is there.
3. Project settings -> Service accounts -> **Generate new private key**. Put that JSON (as
   is, or base64 of it) in the Vercel env var `FCM_SERVICE_ACCOUNT` for **both**
   `sellers-only` and `sellers-only-test`, then redeploy. Delete the downloaded file
   afterwards; it is a secret and never goes in the repo.
4. The `push_devices` table (`supabase/migrations/20261201120000_push_devices.sql`) was
   applied to production on 2026-12-03.

The sender is `src/lib/push.server.ts`; devices register through `/api/push/devices`.

## Sign-in and passkeys

Sign-in runs in a Chrome Custom Tab (Google refuses WebViews). The site's `/auth/callback`
page, open in that tab, bounces to `store.oakmonte.app://auth/callback`, which reopens the
app (`src/lib/native/oauth.ts`). There is deliberately **no App Link** on `/auth/callback`:
it would hijack the website's own Google sign-ins on any phone with the app installed.

Passkeys inside the app need `public/.well-known/assetlinks.json` (the `get_login_creds`
relation) to list the SHA-256 of the key that signed the installed build. Add all three to
`sha256_cert_fingerprints` (format `AB:CD:...`, as keytool prints):

- **debug key**: printed by `build-debug.ps1`
- **upload key**: printed by `new-upload-key.ps1`
- **Play app-signing key**: Play Console -> Test and release -> App integrity -> App signing.
  Play re-signs what it ships, so this is the one store installs need.

The file is served by the site, so it takes effect after a deploy of `sellers-only`.

## Releases (Google Play)

1. Once, ever: `native\scripts\new-upload-key.ps1` creates the upload keystore at
   `%USERPROFILE%\oakmonte-keys\oakmonte-upload.jks` (refuses anywhere in a repo; refuses
   to overwrite). **Back up the file and its password separately.** A lost upload key
   needs a Play support reset before you can publish again.
2. Raise `versionCode` (and `versionName` if users should see a new version) in
   `android/app/build.gradle`. Play refuses a code it has seen.
3. `native\scripts\build-release.ps1` asks for the keystore and password, builds
   `android\app\build\outputs\bundle\release\app-release.aab`, and clears the password from
   the environment afterwards. It warns if `CAP_SERVER_URL` is still set.
4. Upload the `.aab` in Play Console, internal testing first.

Without the keystore env vars, `bundleRelease` produces an unsigned bundle that Play
refuses, which is the intended failure.

## Icons and splash

After changing the brand mark (`src/assets/oakmonte-o-mark.png`):

```
py -3 -m pip install pillow   # once
py -3 -I native/scripts/make-android-icons.py
```

It rewrites the launcher, notification and splash images in `android/app/src/main/res/`.
Rebuild to see them.

## Don't change

- **`server.allowNavigation` stays empty.** Capacitor grants the native bridge to every
  host listed there. Paystack and its 3-D Secure pages stay in the app through
  `OakmonteWebViewClient` instead, without native access.
- **HTTP errors show the site's own pages.** `OakmonteWebViewClient` doesn't forward them,
  so a 404 or 500 is the site's own page; `app-offline.html` (`native/www/`) appears only
  when the site can't be reached at all.
- **Never commit a keystore** (`*.jks` and `*.keystore` are gitignored; keep them outside
  the repo anyway), and never put keystore passwords in a file, script or chat.
- **`appId` `store.oakmonte.app` is permanent.** Play keys the listing to it.
- **`server.url` is an origin only**, no path; the start page is `appStartPath`.
