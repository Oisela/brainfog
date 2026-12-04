# Checks the Windows prerequisites for the Lernplattform and builds the project.
$ErrorActionPreference = 'Stop'

foreach ($tool in 'cargo', 'node', 'git') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        Write-Host "Fehlt: $tool. Siehe docs/EINRICHTEN.md" -ForegroundColor Red
        exit 1
    }
}
rustup component add rustfmt clippy
Set-Location (Join-Path $PSScriptRoot '..')
cargo build --all
cargo test --all
Write-Host 'Fertig.'
