# Brain Fog

Brain Fog ist eine Lern-App für ein Physikstudium. Sie verbindet Wiederholen mit FSRS, Altprüfungen, Lektionen mit interaktiven Applets und einen KI-Tutor, der über MCP angebunden wird. Alle Daten liegen als lesbare Dateien in einem eigenen Ordner (Vault) auf dem eigenen Gerät, nicht in einer Cloud-Datenbank.

Die App ist ein persönliches Projekt und in aktiver Entwicklung. Oberfläche und Dokumentation sind auf Deutsch, Code und Kommentare auf Englisch.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `crates/lern-core` | die ganze Logik: Vault, Datenformat, Logs, Index, Sync, FSRS, Import |
| `crates/lern-cli` | Kommandozeile `lern` |
| `crates/lern-mcp` | MCP-Server, Zugang für KI-Werkzeuge |
| `app/` | Desktop-App mit Tauri 2, React und TypeScript, nur Oberfläche |
| `typen/` | aus Rust erzeugte TypeScript-Typen (`scripts/typen.sh`) |
| `docs/FORMAT.md`, `docs/format/` | das Datenformat des Vaults, verbindlich |
| `docs/beispiel/` | Beispiel-Vault mit erfundenen Inhalten, auf dem die Tests laufen |

## Bauen und testen

```bash
cargo fmt --all
cargo clippy --all-targets -- -D warnings
cargo test --all
cd app && npm ci && npm run build && npm test
```

Einen Linux-Rechner einrichten: `scripts/setup-linux.sh`.

## Mitmachen

Pull Requests sind willkommen. Jeder PR läuft durch die Prüfläufe (`.github/workflows/ci.yml`) und wird geprüft, bevor er gemergt wird. Neue Logik kommt mit Tests. Änderungen am Datenformat beginnen in `docs/FORMAT.md`.

Persönliche Daten, Lerndaten und Schlüssel gehören nie in dieses Repo. Der Prüflauf „Namen“ hält PRs auf, die Wörter einer privaten Liste enthalten.

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE): Nutzen, Verändern und Weitergeben sind erlaubt, kommerzielle Nutzung nicht.
