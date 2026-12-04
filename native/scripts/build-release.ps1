# Builds the signed release bundle (.aab) for Google Play. Asks for the upload
# keystore and its password, hands them to Gradle through environment
# variables of this process only (see android/app/build.gradle), and clears
# them afterwards. The password is never printed, logged or written to disk.
#
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File native\scripts\build-release.ps1

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$defaultKs = Join-Path $env:USERPROFILE "oakmonte-keys\oakmonte-upload.jks"
$envNames = @("OAKMONTE_UPLOAD_STORE_FILE", "OAKMONTE_UPLOAD_STORE_PASSWORD", "OAKMONTE_UPLOAD_KEY_ALIAS", "OAKMONTE_UPLOAD_KEY_PASSWORD")

Push-Location $root
try {
    # --- JDK and SDK (same as build-debug.ps1) -------------------------------------
    if (-not $env:JAVA_HOME) {
        $env:JAVA_HOME = Join-Path $env:LOCALAPPDATA "Programs\jdk21"
        # Gradle 8.14 (Capacitor 8) cannot run on Android Studio's bundled Java 25,
        # so builds use a separate JDK 21 (native/README.md, one-time setup).
        if (-not (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
            $env:JAVA_HOME = Join-Path $env:ProgramFiles "Android\Android Studio\jbr"
        }
    }
    $keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
    if (-not (Test-Path $keytool)) {
        throw "No JDK at '$env:JAVA_HOME'. Install Android Studio (it bundles one in its jbr folder) or set JAVA_HOME to a JDK 21."
    }
    if (-not $env:ANDROID_HOME) {
        if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT }
        else { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
    }
    if (-not (Test-Path (Join-Path $env:ANDROID_HOME "platforms"))) {
        throw "No Android SDK at '$env:ANDROID_HOME'. Open Android Studio once and finish its setup wizard."
    }
    $localProps = Join-Path $root "android\local.properties"
    if (-not (Test-Path $localProps)) {
        $sdkDir = $env:ANDROID_HOME -replace '\\', '/'
        [IO.File]::WriteAllText($localProps, "sdk.dir=$sdkDir`n", (New-Object Text.UTF8Encoding $false))
    }

    # --- A Play build must point at production ---------------------------------------
    if ($env:CAP_SERVER_URL) {
        Write-Host "CAP_SERVER_URL is set to $env:CAP_SERVER_URL in this window." -ForegroundColor Yellow
        Write-Host "A release for Google Play should load https://oakmonte.store. Close this window (or run" -ForegroundColor Yellow
        Write-Host "  Remove-Item Env:CAP_SERVER_URL) unless this release really is for that site." -ForegroundColor Yellow
        $answer = Read-Host "Type yes to build against $env:CAP_SERVER_URL anyway"
        if ($answer -ne "yes") { throw "Stopped; nothing built." }
    }

    # --- Keystore and password -----------------------------------------------------
    $ks = Read-Host "Upload keystore path [$defaultKs]"
    if (-not $ks) { $ks = $defaultKs }
    $ks = [IO.Path]::GetFullPath($ks)
    if (-not (Test-Path $ks)) { throw "No keystore at $ks (create one with native\scripts\new-upload-key.ps1)." }

    $secure = Read-Host "Keystore password" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:OAKMONTE_UPLOAD_STORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        $secure.Dispose()
    }
    $env:OAKMONTE_UPLOAD_STORE_FILE = $ks

    # Check the password before a long build. keytool reads it from the
    # environment variable (-storepass:env), so it never appears in a command line.
    & $keytool -list -keystore $ks -alias upload -storepass:env OAKMONTE_UPLOAD_STORE_PASSWORD | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "That password doesn't open $ks, or it has no 'upload' key." }

    # --- Sync and build ------------------------------------------------------------
    & bunx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync failed." }

    Push-Location (Join-Path $root "android")
    try {
        # --no-daemon: a background Gradle daemon would keep this process's
        # environment, password included, alive after the build.
        & .\gradlew.bat --no-daemon bundleRelease
        if ($LASTEXITCODE -ne 0) { throw "Gradle bundleRelease failed." }
    }
    finally {
        Pop-Location
    }

    $aab = Join-Path $root "android\app\build\outputs\bundle\release\app-release.aab"
    if (-not (Test-Path $aab)) { throw "Build finished but no bundle at $aab" }

    $versionCode = (Select-String -Path (Join-Path $root "android\app\build.gradle") -Pattern '^\s*versionCode\s+(\d+)' |
        Select-Object -First 1).Matches[0].Groups[1].Value

    Write-Host ""
    Write-Host "Bundle: android\app\build\outputs\bundle\release\app-release.aab" -ForegroundColor Green
    Write-Host "versionCode in this bundle: $versionCode" -ForegroundColor Green
    Write-Host "Play refuses a versionCode it has already seen. If Play already has $versionCode, raise" -ForegroundColor Yellow
    Write-Host "versionCode in android/app/build.gradle and run this again. Raise it before every upload." -ForegroundColor Yellow
}
finally {
    foreach ($name in $envNames) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
    Pop-Location
}
