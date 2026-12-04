# UI test of the Lernplattform via CDP. Copies the vault, starts a SECOND app instance with
# a debug port, its own WebView2 profile and its own app data folder, runs ui-test.mjs, stops
# exactly that instance. the user's running app (other PID, profile, data) is never touched.
#
#   powershell -ExecutionPolicy Bypass -File scripts\ui-test\ui-test.ps1 -Vault <real vault, only read>
#   ... -Sichtbar          keep the test window on screen (default: moved off-screen)
#   ... -Port 9333 -Exe <path to lern-app.exe> -Durchgang <pass file, default durchgang.json>
#
# ASCII only on purpose: Windows PowerShell 5.1 reads scripts without BOM as ANSI.

param(
  [int]$Port = 9333,
  [string]$Exe,
  [Parameter(Mandatory = $true)][string]$Vault,
  [string]$Durchgang,
  [switch]$Sichtbar
)

$ErrorActionPreference = 'Stop'
$hier = $PSScriptRoot
$kopie = Join-Path $hier 'vault-kopie'
$profil = Join-Path $hier 'webview-profil'
$daten = Join-Path $hier 'app-daten'

# Default exe: release build of the app, which is its own cargo workspace under app/src-tauri.
if (-not $Exe) {
  if ($env:CARGO_TARGET_DIR) {
    $Exe = Join-Path $env:CARGO_TARGET_DIR 'release\lern-app.exe'
  } else {
    $Exe = Join-Path $hier '..\..\app\src-tauri\target\release\lern-app.exe'
  }
}
if (-not (Test-Path $Vault)) { Write-Error "Vault nicht gefunden: $Vault"; exit 2 }
# Absolute paths: node runs from this folder, and ui-test.mjs compares the copy with the real vault.
$Vault = (Resolve-Path $Vault).Path
if ($Durchgang) {
  if (-not (Test-Path $Durchgang)) { Write-Error "Durchgangsdatei nicht gefunden: $Durchgang"; exit 2 }
  $Durchgang = (Resolve-Path $Durchgang).Path
}

# 1. A port that is already taken would connect the test to a foreign instance.
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
  Write-Error "Port $Port ist schon belegt. Laeuft noch eine Test-Instanz? Abbruch."
  exit 2
}
if (-not (Test-Path $Exe)) { Write-Error "App nicht gefunden: $Exe"; exit 2 }
if (-not (Test-Path (Join-Path $hier 'node_modules\playwright-core'))) {
  # npm ci installs exactly what package-lock.json pins.
  Push-Location $hier
  try { npm ci --no-audit --no-fund | Out-Null; $npmCode = $LASTEXITCODE } finally { Pop-Location }
  if ($npmCode -ne 0) { Write-Error "npm ci fehlgeschlagen ($npmCode)"; exit 2 }
}

# 2. Fresh copy of the vault, without .git so nothing can ever be pushed from the copy.
Write-Output "Kopiere $Vault -> $kopie"
if (Test-Path $kopie) { Remove-Item -Recurse -Force $kopie }
robocopy $Vault $kopie /E /XD .git /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Error "robocopy fehlgeschlagen ($LASTEXITCODE)"; exit 2 }

# 3. Start the second instance with debug port, own WebView2 profile and own app data folder.
# Without LERN_APP_DATEN it would share update-stand.json and the backups with the real app.
if (Test-Path $daten) { Remove-Item -Recurse -Force $daten }
$psi = New-Object System.Diagnostics.ProcessStartInfo $Exe
$psi.UseShellExecute = $false
$psi.WorkingDirectory = $hier
$psi.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = "--remote-debugging-port=$Port"
$psi.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = $profil
$psi.EnvironmentVariables['LERN_APP_DATEN'] = $daten
$app = [System.Diagnostics.Process]::Start($psi)
Write-Output "Test-Instanz gestartet, PID $($app.Id)"

$code = 2
try {
  $bereit = $false
  for ($i = 0; $i -lt 100 -and -not $bereit; $i++) {
    Start-Sleep -Milliseconds 200
    if ($app.HasExited) { throw "App ist sofort beendet (Code $($app.ExitCode))." }
    try {
      $liste = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
      $bereit = @($liste | Where-Object { $_.url -like 'http://tauri.localhost*' }).Count -gt 0
    } catch { }
  }
  if (-not $bereit) { throw "Debug-Anschluss $Port antwortet nicht." }

  if (-not $Sichtbar) { & (Join-Path $hier 'fenster.ps1') -ProcessId $app.Id }

  # 4. The test itself.
  Push-Location $hier
  try {
    $nodeArgs = @('ui-test.mjs', '--vault', $kopie, '--port', $Port, '--echt', $Vault)
    if ($Durchgang) { $nodeArgs += @('--durchgang', $Durchgang) }
    node @nodeArgs
    $code = $LASTEXITCODE
  } finally { Pop-Location }
}
catch {
  Write-Output "Fehler: $_"
}
finally {
  # 5. Stop only the instance started above, by PID.
  if (-not $app.HasExited) {
    Stop-Process -Id $app.Id -Force
    $app.WaitForExit(10000) | Out-Null
  }
  Write-Output "Test-Instanz $($app.Id) beendet."
}

Write-Output "Bericht: $(Join-Path $hier 'bericht.md')"
exit $code
