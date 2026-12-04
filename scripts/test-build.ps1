# Baut einen Test-Installer der App aus einem Branch (Standard: origin/main) in einer eigenen Arbeitskopie.
# Aufruf: powershell -ExecutionPolicy Bypass -File scripts\test-build.ps1 [-Ref origin/claude/L3-player]
# -Merge: weitere Branches, die nur lokal fuer den Test hineingemergt werden (nie gepusht), z. B. noch offene Fix-PRs.
param([string]$Ref = "origin/main", [string[]]$Merge = @())
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$wt = Join-Path (Split-Path -Parent $repo) "lp-test"
$env:CARGO_TARGET_DIR = Join-Path (Split-Path -Parent $repo) ".cargo-target"

git -C $repo fetch -q origin
if ($LASTEXITCODE -ne 0) { throw "git fetch gescheitert." }
if (-not (Test-Path $wt)) {
    git -C $repo worktree add -q --detach $wt $Ref
    if ($LASTEXITCODE -ne 0) { throw "Arbeitskopie auf $Ref laesst sich nicht anlegen (Tippfehler in -Ref?)." }
}
git -C $wt checkout -q --detach $Ref
# Without this check a typo in -Ref would silently build the previous state.
if ($LASTEXITCODE -ne 0) { throw "$Ref laesst sich nicht auschecken (Tippfehler in -Ref?)." }
# With -File, PowerShell passes "a,b" as one string, so split commas here.
foreach ($m in ($Merge | ForEach-Object { $_ -split "," } | Where-Object { $_ })) {
    git -C $wt -c user.name="test-build" -c user.email="test@local" merge -q --no-edit $m
    if ($LASTEXITCODE -ne 0) { git -C $wt merge --abort; throw "Merge von $m hat Konflikte, Test-Build abgebrochen." }
}
Write-Host "Baue $Ref ($(git -C $wt rev-parse --short HEAD)) ..." -ForegroundColor Cyan
Push-Location (Join-Path $wt "app")
try {
    npm ci
    node (Join-Path $wt "scripts\lern-mcp-bauen.mjs")
    if ($LASTEXITCODE -ne 0) { throw "lern-mcp laesst sich nicht bauen." }
    npm run tauri build -- --config src-tauri/tauri.auslieferung.json
}
finally { Pop-Location }
$installer = Get-ChildItem (Join-Path $env:CARGO_TARGET_DIR "release\bundle") -Recurse -Include *.exe, *.msi | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host "`nFertig: $($installer.FullName)" -ForegroundColor Green
