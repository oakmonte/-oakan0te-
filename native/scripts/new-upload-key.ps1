# Creates the Play upload keystore OUTSIDE the repo (once, ever), then prints
# its certificate SHA-256. keytool asks for the password and name fields
# itself; nothing here sees, prints or stores the password.
#
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File native\scripts\new-upload-key.ps1
#   powershell -ExecutionPolicy Bypass -File native\scripts\new-upload-key.ps1 -Path D:\keys\oakmonte-upload.jks

param(
    [string]$Path = (Join-Path $env:USERPROFILE "oakmonte-keys\oakmonte-upload.jks")
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$target = [IO.Path]::GetFullPath($Path)

# Refuse anywhere inside this repo, or inside any git checkout or worktree:
# one stray `git add` would publish the key.
if ($target.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing: $target is inside the repo. Keep the keystore outside it (default: $env:USERPROFILE\oakmonte-keys)."
}
$dir = Split-Path $target -Parent
for ($d = $dir; $d; $d = Split-Path $d -Parent) {
    if (Test-Path (Join-Path $d ".git")) {
        throw "Refusing: $target is inside a git checkout ($d). Pick a folder outside any repo."
    }
}
if (Test-Path $target) {
    throw "Refusing to overwrite $target. An upload key is made once; if you really mean to replace it, move the old file away yourself first."
}

if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = Join-Path $env:ProgramFiles "Android\Android Studio\jbr"
}
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
if (-not (Test-Path $keytool)) {
    throw "No keytool at '$keytool'. Install Android Studio (it bundles a JDK in its jbr folder) or set JAVA_HOME."
}

New-Item -ItemType Directory -Force -Path $dir | Out-Null

Write-Host "Creating $target" -ForegroundColor Cyan
Write-Host "keytool will ask for a password (use a long one and save it in your password manager now), then your name and organisation."
Write-Host ""

& $keytool -genkeypair -v -keystore $target -alias upload -keyalg RSA -keysize 2048 -validity 10000
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $target)) { throw "keytool did not create the keystore." }

Write-Host ""
Write-Host "Now the certificate details. keytool asks for the same password again;" -ForegroundColor Cyan
Write-Host "copy the 'SHA256:' line into public/.well-known/assetlinks.json." -ForegroundColor Cyan
Write-Host ""
& $keytool -list -v -keystore $target -alias upload

Write-Host ""
Write-Host "BACK UP NOW: copy $target AND its password somewhere safe and separate" -ForegroundColor Yellow
Write-Host "(e.g. the file on an encrypted USB stick or private cloud folder, the password in your" -ForegroundColor Yellow
Write-Host "password manager). A lost upload key or password can only be replaced through a Google" -ForegroundColor Yellow
Write-Host "Play support reset, and you can't publish updates until that's done." -ForegroundColor Yellow
