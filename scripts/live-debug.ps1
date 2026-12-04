# Live-Modus zum Debuggen: Die App laeuft mit "tauri dev" (Oberflaeche laedt Aenderungen in Sekunden neu) und mit
# offenem Debug-Anschluss (CDP). Eine eigene Instanz mit eigenem WebView2-Profil auf einer KOPIE des Vaults;
# des Nutzers installierte App und sein Vault bleiben unberuehrt.
# Start:  powershell -ExecutionPolicy Bypass -File scripts\live-debug.ps1 [-Ordner <arbeitskopie>] [-Ref origin/main] [-Port 9334]
#         [-Vault <echter vault>] [-Live <ordner fuer kopie, profil, bilder>]
# Steuern: node scripts\ui-test\live.mjs <befehl>   (vault, bild, text, klick, taste, tippe, js, fehler, sperre)
param(
    [string]$Ordner = (Join-Path $HOME "Projekte\lp-live"),
    [string]$Ref = "origin/main",
    [int]$Port = 9334,
    [string]$Vault = (Join-Path $HOME "Projekte\vault"),
    [string]$Live = (Join-Path $HOME "Projekte\e4-quelle\live")
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$kopie = Join-Path $Live "vault-kopie"

if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw "Port $Port ist belegt (laeuft der Live-Modus schon?)." }
# A vite left over from an earlier live run blocks port 1420; only stop it if it belongs to this worktree.
foreach ($c in @(Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue)) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
    if ($p.CommandLine -match [regex]::Escape($Ordner)) { taskkill /PID $p.ProcessId /T /F | Out-Null; Write-Host "Alten Dev-Server beendet (PID $($p.ProcessId))." }
    else { throw "Port 1420 ist von einem fremden Prozess belegt: $($p.CommandLine)" }
}

git -C $repo fetch -q origin
if ($LASTEXITCODE -ne 0) { throw "git fetch gescheitert." }
if (-not (Test-Path $Ordner)) {
    git -C $repo worktree add -q --detach $Ordner $Ref
    if ($LASTEXITCODE -ne 0) { throw "Arbeitskopie $Ordner auf $Ref laesst sich nicht anlegen (Tippfehler in -Ref?)." }
    Write-Host "Neue Arbeitskopie $Ordner auf $Ref" -ForegroundColor Cyan
}

# Frische Kopie des Vaults ohne .git, damit aus der Kopie nie etwas gepusht werden kann.
New-Item -ItemType Directory -Force $Live | Out-Null
# What the tester ticked and set stays across restarts: without it the ticks and the weather come back as new.
$bleibt = @{}
foreach ($d in "neuigkeiten.json", "heute.json", "nachrichten.json") {
    $p = Join-Path $kopie $d
    if (Test-Path $p) { $bleibt[$d] = [IO.File]::ReadAllBytes($p) }
}
if (Test-Path $kopie) { Remove-Item $kopie -Recurse -Force }
robocopy $Vault $kopie /E /XD .git /NFL /NDL /NJH /NJS /NP | Out-Null
# robocopy: 0-7 is success (files copied or not), 8 and above is a failure.
if ($LASTEXITCODE -ge 8) { throw "Kopie des Vaults gescheitert (robocopy $LASTEXITCODE)." }
foreach ($d in $bleibt.Keys) {
    # A setting of the real vault wins; only what it does not have comes back from the last run.
    if (-not (Test-Path (Join-Path $Vault $d))) { [IO.File]::WriteAllBytes((Join-Path $kopie $d), $bleibt[$d]) }
}
# Ticks add up: what was ticked in the real app and in the last live run both stay ticked.
$haken = Join-Path $kopie "neuigkeiten.json"
if ($bleibt.ContainsKey("neuigkeiten.json") -and (Test-Path $haken)) {
    $alt = [Text.Encoding]::UTF8.GetString($bleibt["neuigkeiten.json"]) | ConvertFrom-Json
    $neu = Get-Content $haken -Raw -Encoding UTF8 | ConvertFrom-Json
    $neu.abgehakt = @(@($neu.abgehakt) + @($alt.abgehakt) | Sort-Object -Unique)
    $text = $neu | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText($haken, ($text + "`n"), (New-Object Text.UTF8Encoding $false))
}
# live.mjs refuses to open the real vault; it reads which one that is from here (or from LERN_VAULT).
Set-Content -Encoding utf8 (Join-Path $Live "echter-vault.txt") $Vault
# Practice state: what stays locked until Stufe A can be tried out in the copy.
node (Join-Path $repo "scripts\live-probestand.mjs") $kopie
if ($LASTEXITCODE -ne 0) { throw "Probe-Stand gescheitert." }
Write-Host "Vault-Kopie: $kopie" -ForegroundColor Cyan

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $Live "webview-profil"
# Without this the live window shares update-stand.json and the backups with the real app.
$env:LERN_APP_DATEN = Join-Path $Live "app-daten"
# A caller may set its own target directory so the live window does not fight a parallel build.
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = Join-Path (Split-Path -Parent $repo) ".cargo-target" }

Push-Location (Join-Path $Ordner "app")
try {
    if (-not (Test-Path "node_modules")) { npm ci }
    Write-Host "Starte tauri dev mit Debug-Port $Port (erster Start kompiliert einige Minuten) ..." -ForegroundColor Cyan
    Write-Host "Danach: node $(Join-Path $repo 'scripts\ui-test\live.mjs') vault   (oeffnet die Vault-Kopie)" -ForegroundColor Cyan
    # Also watch the Rust core (crates/), not only app/src-tauri: otherwise core changes need a manual restart.
    # The path is relative to app\src-tauri.
    npm run tauri dev -- --additional-watch-folders ..\..\crates
}
finally {
    Pop-Location
    Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, Env:WEBVIEW2_USER_DATA_FOLDER, Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
}
