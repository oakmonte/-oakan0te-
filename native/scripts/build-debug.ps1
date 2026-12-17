# Builds a debug APK of the Android app, installs it on every phone attached
# over USB (if any), and prints the debug key's SHA-256 for assetlinks.json.
#
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File native\scripts\build-debug.ps1
# To build against another deployment (e.g. the sellers-only-test twin), set
# $env:CAP_SERVER_URL in the same window first. See native/README.md.

param(
    [switch]$Bundled,
    [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$previousBundled = $env:CAP_BUNDLED_ANDROID
Push-Location $root
try {
    # --- JDK: Android Studio's bundled one -------------------------------------
    if (-not $env:JAVA_HOME) {
        $env:JAVA_HOME = Join-Path $env:LOCALAPPDATA "Programs\jdk21"
        # Gradle 8.14 (Capacitor 8) cannot run on Android Studio's bundled Java 25,
        # so builds use a separate JDK 21 (native/README.md, one-time setup).
        if (-not (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
            $env:JAVA_HOME = Join-Path $env:ProgramFiles "Android\Android Studio\jbr"
        }
    }
    if (-not (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
        throw "No JDK at '$env:JAVA_HOME'. Install Android Studio (it bundles one in its jbr folder) or set JAVA_HOME to a JDK 21."
    }

    # --- Android SDK --------------------------------------------------------------
    if (-not $env:ANDROID_HOME) {
        if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT }
        else { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
    }
    if (-not (Test-Path (Join-Path $env:ANDROID_HOME "platforms"))) {
        throw "No Android SDK at '$env:ANDROID_HOME'. Open Android Studio once and finish its setup wizard; it installs the SDK there."
    }

    # Gradle reads the SDK location from here. Forward slashes need no escaping.
    $localProps = Join-Path $root "android\local.properties"
    if (-not (Test-Path $localProps)) {
        $sdkDir = $env:ANDROID_HOME -replace '\\', '/'
        [IO.File]::WriteAllText($localProps, "sdk.dir=$sdkDir`n", (New-Object Text.UTF8Encoding $false))
        Write-Host "Wrote android\local.properties (sdk.dir=$sdkDir)"
    }

    # --- Sync and build -------------------------------------------------------------
    if ($Bundled) {
        if ($env:CAP_SERVER_URL) {
            throw "Clear CAP_SERVER_URL before building the bundled Android app."
        }
        $env:CAP_BUNDLED_ANDROID = "1"
        & bunx --no-install vite build --config vite.android.config.ts
        if ($LASTEXITCODE -ne 0) { throw "Bundled Android screens failed to build." }
    }
    else {
        $env:CAP_BUNDLED_ANDROID = $null
        $site = "https://oakmonte.store"
        if ($env:CAP_SERVER_URL) { $site = $env:CAP_SERVER_URL }
        Write-Host "Building against $site" -ForegroundColor Cyan
    }

    & bunx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync failed." }

    Push-Location (Join-Path $root "android")
    try {
        & .\gradlew.bat assembleDebug
        if ($LASTEXITCODE -ne 0) { throw "Gradle assembleDebug failed." }
    }
    finally {
        Pop-Location
    }

    $apk = Join-Path $root "android\app\build\outputs\apk\debug\app-debug.apk"
    if (-not (Test-Path $apk)) { throw "Build finished but no APK at $apk" }
    Write-Host ""
    Write-Host "APK: android\app\build\outputs\apk\debug\app-debug.apk" -ForegroundColor Green

    # --- Install on attached phones -------------------------------------------------
    $adb = Join-Path $env:ANDROID_HOME "platform-tools\adb.exe"
    if ($SkipInstall) {
        Write-Host "Skipped installing on attached devices."
    }
    elseif (Test-Path $adb) {
        $lines = @(& $adb devices)
        $ready = @($lines | Where-Object { $_ -match '^(\S+)\s+device$' } | ForEach-Object { ($_ -split '\s+')[0] })
        $unauthorized = @($lines | Where-Object { $_ -match '\sunauthorized$' })
        if ($unauthorized.Count -gt 0) {
            Write-Host "A phone is attached but hasn't allowed USB debugging: unlock it and accept the prompt, then run this again." -ForegroundColor Yellow
        }
        foreach ($serial in $ready) {
            Write-Host "Installing on $serial ..."
            & $adb -s $serial install -r $apk
            if ($LASTEXITCODE -ne 0) { Write-Host "Install on $serial failed (see above)." -ForegroundColor Yellow }
        }
        if ($ready.Count -eq 0 -and $unauthorized.Count -eq 0) {
            Write-Host "No phone attached over USB; nothing installed."
        }
    }
    else {
        Write-Host "adb not found at $adb (install 'Android SDK Platform-Tools' in Android Studio's SDK Manager); nothing installed."
    }

    # --- Debug key fingerprint for assetlinks.json -----------------------------------
    # "android" is Android's public default password for the debug keystore.
    $keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
    $debugKs = Join-Path $env:USERPROFILE ".android\debug.keystore"
    if (Test-Path $debugKs) {
        $sha = @(& $keytool -list -v -keystore $debugKs -alias androiddebugkey -storepass android |
            Select-String -Pattern 'SHA256:\s*(\S+)' | ForEach-Object { $_.Matches[0].Groups[1].Value })
        if ($sha.Count -gt 0) {
            Write-Host ""
            Write-Host "Debug key SHA-256 (for public/.well-known/assetlinks.json):"
            Write-Host "  $($sha[0])" -ForegroundColor Green
        }
    }
}
finally {
    $env:CAP_BUNDLED_ANDROID = $previousBundled
    Pop-Location
}
