# lern-mcp

MCP-Server für den Lern-Vault, über stdio oder Streamable HTTP. Er ist nur eine dünne Hülle: Alle Regeln (Pfade, Grenzen, Dateiformat) stehen in `lern-core`.

```bash
cargo install --path crates/lern-mcp
lern-mcp --vault ~/vault                          # stdio (Claude Desktop, Claude Code)
lern-mcp --vault ~/vault --http 127.0.0.1:8765    # Streamable HTTP unter /mcp (Open WebUI)
lern-mcp --vault ~/vault --nur-lesen              # schreibt nie, auch mit Freigabe in der App
```

Geschrieben wird nur mit der Freigabe des Nutzers unter Einstellungen › MCP in der App.

Alle Werkzeuge, Parameter, Sicherheitsgrenzen und die Einrichtung in Claude und Open WebUI stehen in [`docs/MCP.md`](../../docs/MCP.md). Die Werkzeug-Namen sind eine stabile Schnittstelle.

## Aufbau

- `src/main.rs`: Kommandozeile, Wahl des Transports.
- `src/http.rs`: Streamable HTTP mit Token und Host-Prüfung.
- `src/server.rs`: MCP-Deklarationen (Namen, Beschreibungen, Schemas), keine Vault-Logik.
- `src/werkzeuge.rs`, `src/abfragen.rs`: die Werkzeuge selbst, synchron und ohne MCP-Typen, damit sie direkt testbar sind.
- `src/bauen.rs`: die Prüfungen von Lektionen, Aufgaben, Altprüfungen und Applets.
- `src/schreiben.rs`: der einzige Weg in den Vault: Freigabe, Prüfung vor dem Speichern, Ändern, Spur, und die Prüfungen von Fach, Thema, Karte, Notiz, Knoten und Bild.
- `src/anleitung.rs`: `bauanleitung` mit den Regeln aus FORMAT.md und dem Vorbild aus dem Vault.
- `src/vorlagen.rs`: die eingebauten Beispiele aus `docs/beispiel/vault`.
- `src/regeln.rs`: ordnet jeden Befund einer Regel mit Abschnitt und Beispiel zu.
- `src/prompts.rs`: Texte der MCP-Prompts.
