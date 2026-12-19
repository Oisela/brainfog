# Brainfog

**Eine Local-First-Lern-App, die dich zuerst selbst denken lässt.** Ein geführter KI-Tutor, der deinen eigenen Versuch im Code erzwingt, ein interaktives Whiteboard, auf dem Erklärungen Schritt für Schritt entstehen, ein integrierter LaTeX- & Markdown-Arbeitsplatz — und alle Daten als lesbare Dateien auf dem eigenen Rechner.

Entwickelt im Physikstudium für den eigenen Studienalltag — Open Source, damit andere in die Architektur schauen, daraus lernen und die App ab 1.0 selbst nutzen können.

**[Startseite & interaktive Live-Demo](https://oisela.github.io/brainfog/)** · [Releases (v0.8.49)](https://github.com/Oisela/brainfog/releases) · [English](README.md)

![Brainfog-Whiteboard im Dunkelmodus: Brewster-Winkel-Herleitung Schritt für Schritt, interaktive Kontrollfrage, Physik-Simulation mit Reglern, 3D-Feldvisualisierung und Live-Tutor-Leiste](docs/bilder/readme/whiteboard.gif)

> [!NOTE]
> **Aktuelles Release: `v0.8.49` (Linux AppImage & Windows-Installer).** Mit *(auf `main` / nächstes Release)* markierte Oberflächen liegen bereits auf `main` und erscheinen mit dem nächsten Release. Brainfog läuft täglich im echten Studienalltag, mit deutsch-/englischsprachiger Oberfläche und signierten Updates samt Ein-Klick-Rollback. **1.0** wird die erste Version für den breiten Einsatz mit stark vereinfachtem Einstieg. Bis dahin: [Live-Demo ausprobieren](https://oisela.github.io/brainfog/), in den Code schauen oder ein Release mit Backup testen.

## Warum

Eine KI, die dir sofort die Lösung liefert, fühlt sich nach Lernen an. Die Forschung zeigt das Gegenteil.

- Schülerinnen und Schüler mit normalem GPT-4 waren beim Üben 48 % besser — **in der Prüfung ohne KI aber 17 % schlechter** als jene, die nie eine KI nutzten. Ein geführter Tutor, der nur Hinweise gab, vermied diesen Schaden. ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122), rund 1.000 Schülerinnen und Schüler)
- In einer Physik-Vorlesung an der Universität brachte ein didaktisch geführter KI-Tutor **mehr als den doppelten medianen Lernzuwachs** einer aktiven Präsenzübung — in kürzerer Zeit. ([Kestin et al., Sci. Rep. 2025](https://doi.org/10.1038/s41598-025-97652-6), 194 Studierende)
- In passiven Vorlesungen hatten Studierende das Gefühl, mehr zu lernen, und lernten tatsächlich weniger — produktive Anstrengung fühlt sich schlechter an, als sie ist. ([Deslauriers et al., PNAS 2019](https://doi.org/10.1073/pnas.1821936116))

Brainfog gießt eine Regel fest in den Rust-Kern, statt sie dem Sprachmodell zu überlassen: **Dein eigener Versuch kommt zuerst.** Hilfe folgt einer gestuften Leiter, und Lösungen bleiben gesperrt, bis du es selbst versucht hast.

## Einblick in die echte App (`v0.8.49` & `main`)

Alle folgenden Aufnahmen stammen direkt aus der laufenden Desktop-App (Stand `main`) im Dunkelmodus auf einem isolierten synthetischen Physik-Test-Vault.

### Wissens-Sternbild & Cortex-Werkstatt
Echtes, aus FSRS-Logs berechnetes Wissens-Sternbild (*Gehirn*) zusammen mit der *Tutor-Werkstatt*: 6 Gedächtnisschichten (`G1`–`G6`), interaktiver Live-Assembler mit 3.000-Token-Budget, interaktives 90°-Architektur-Flowchart und ein Katalog aus 21 interaktiven Kachel-Vorlagen samt deterministischem Top-3-Router.

![Brainfog Wissens-Sternbild und Cortex-Werkstatt im Dunkelmodus: 6 Gedächtnisse G1 bis G6, Live-Assembler, 90-Grad-Flowchart und 21 interaktive Kachel-Vorlagen](docs/bilder/readme/brain-cortex.gif)

### Overleaf-LaTeX-Editor *(auf `main` / nächstes Release)* & Markdown-Notizen
Split-View-LaTeX-Editor *(auf `main` / nächstes Release; Compiler-Runner ab `v0.8.49`)* mit lokaler Live-Kompilierung (`Tectonic`, `latexmk` oder `pdflatex`), SyncTeX vor- und rückwärts, Fehlerkonsole und Fließtext-Schreib-Coach — direkt neben Markdown-Notizen (`v0.8.49`) mit KaTeX-Formeln, A4-Seitenlayout, Randkommentaren und `[[Rückverweisen]]`.

![Brainfog LaTeX-Split-PDF-Editor (auf main / nächstes Release) und Markdown-Notizen im Dunkelmodus: Live-Kompilierung mit pdflatex, Gliederung, KaTeX-Formeln, Rückverweise und Schreib-Coach](docs/bilder/readme/latex-notes.gif)

### Wochenplanung & FSRS-6-Wiederholen (inkl. Bild verdecken)
Wochenplan als Kette kleiner Schritte mit Fristen, Prüfungs-Countdowns sowie Morgen-Check-in und Abend-Check-out — direkt verbunden mit FSRS-6-Wiederholungen für Formelkarten, Multiple Choice und interaktives **Bild verdecken** (*Image Occlusion*).

![Brainfog Wochenplanung und FSRS-Wiederholen im Dunkelmodus: Schrittkette, Fristen, Prüfungs-Countdowns, Formelkarte und interaktives Bild verdecken](docs/bilder/readme/review-plan.gif)

## Was heute läuft (`v0.8.49` & `main`)

- **Geführter Tutor & interaktives Whiteboard.** Schritt-für-Schritt-Lektionen und Übungen mit KaTeX-Formeln, Herleitungen, 2D-/3D-Simulationen, Kontrollfragen, Sandbox-Applets, Web-Kacheln im Lese-Modus und arXiv-/Crossref-Recherche. Jede Zeile auf dem Lösungsblatt dokumentiert ihre Herkunft (selbst, Hinweis oder Tutor).
- **6-Schichten-Cortex & 21 Kachel-Vorlagen.** Cortex-Werkstatt (`app/src/gehirn/werkstatt/`) mit den Gedächtnissen `G1`–`G6`, interaktivem Live-Assembler (`< 3.000` Tokens), 21 Kachel-Vorlagen und A/B-Stilkalibrierung — ergänzt durch das Rust-`gehirnbild` (3.000-Zeichen-Deckel) sowie Bausteine für deterministisches Top-3-Routing und ACE-Regeldeltas in `lern-core`/`lern-agent`.
- **Eigene Dateien & Overleaf-LaTeX.** Markdown-Notizen mit KaTeX, Randkommentaren, Schreib-Coach und Backlinks; Vorschau für PDF, DOCX, PPTX, Bilder und Code; isolierter lokaler LaTeX-Compiler-Runner (`.lern/tex-build/`, `v0.8.49`) samt Split-PDF-Editor-UI, SyncTeX-Sprüngen, Fehlerkonsole und LaTeX-Schreib-Coach *(auf `main` / nächstes Release)*.
- **FSRS-6-Wiederholen & Bild verdecken.** Formelkarten, Multiple Choice und interaktive Masken-Karten (*Image Occlusion*) — alle Intervalle und Beherrschungsstände werden deterministisch aus Append-Only-Logs berechnet.
- **Planung, Prüfungen & Podcasts.** Wochenplan je Fach, Fristen, Prüfungs-Countdowns, Altprüfungs-Übungen, Check-in/Check-out sowie ein integrierter Lern-Podcast-Generator mit Mediathek und Mini-Player — dazu Altprüfungs-Import, Schreib-Ansicht mit Timer und mündlicher Prüfungsmodus *(auf `main` / nächstes Release)*.
- **Vorlesungs-Rekorder & lokale Spracherkennung.** Aufnahme über Mikrofon oder PC-Ton-Loopback, Live-Marker während der Vorlesung und lokale Transkription mit Whisper (`candle`) oder optional Gemini Transcribe mit automatischem lokalem Rückfall.
- **Local-First & flexibler Sync.** Lesbare Markdown- und JSONL-Dateien auf der Festplatte, privater Git-Sync sowie Sync-v2 (S3/Cloudflare R2 & WebDAV mit optionaler E2E-Verschlüsselung und Konflikt-Dialog), automatische Backups, signierte Updates und Ein-Klick-Rollback.

Den KI-Zugang bringst du selbst mit (Anthropic Claude, OpenAI, Google Gemini per API-Schlüssel/Abo oder über einen MCP-Client). Wiederholen, Wochenplanung, LaTeX-/Markdown-Editor, Datei-Explorer und gespeicherte Whiteboards funktionieren vollständig offline ohne KI.

## Architektur & Systeme

```mermaid
flowchart TB
    UI["Desktop-App (Tauri v2 · React · TypeScript)"]
    CLI["lern-cli (Terminal)"]
    MCP["lern-mcp (MCP-Server für Claude & externe Clients)"]

    subgraph Workspace["Rust-Workspace"]
        AGENT["lern-agent<br/>Agenten-Loop · Werkzeug-Registry · Sitzungen"]
        KI["lern-ki-http<br/>Multi-Provider-HTTP · Fallback · Kostenschutz"]
        CORE["lern-core<br/>Vault-Format · Append-Only-Logs · FSRS-6<br/>No-Spoiler-Kern · Gehirnbild & Routing · LaTeX · Sync"]
        SPRACHE["lern-sprache<br/>Lokales Whisper (candle) · Audio · VAD"]
    end

    VAULT[("Local-First-Vault<br/>Markdown · JSONL-Logs · Anhänge")]
    REMOTE[("Git / Sync-v2<br/>S3 · R2 · WebDAV (E2E)")]

    UI --> CORE
    UI --> AGENT
    UI --> SPRACHE
    CLI --> CORE
    MCP --> CORE
    AGENT --> CORE
    AGENT --> KI
    CORE --> VAULT
    VAULT <--> REMOTE
```

### Kernsysteme im Überblick

- **Local-First & Event-Sourced Append-Only-Vault + FSRS-6:** Jedes Objekt (Fach, Thema, Notiz, Karte, Whiteboard, Plan) besitzt eine stabile ULID und liegt in menschenlesbaren Markdown-/JSONL-Dateien mit atomarem Schreiben (`write_atomic`). Wiederholungen, Fortschritt und Whiteboard-Schritte landen in gerätespezifischen Append-Only-JSONL-Logs; FSRS-6-Intervalle und Lernstände werden stets deterministisch neu berechnet, wodurch Sync-Konflikte zwischen Geräten minimiert werden.
- **Deterministischer No-Spoiler-Kern (*Code vor KI*):** Alles Berechenbare läuft im Rust-Kern (`lern-core`) — FSRS-Planung, Hinweis-Leiter, mathematische Schrittprüfung (inkl. symbolischer SymPy-Anbindung), Datei-Index und Kontextfilter. Die KI erhält geprüfte Daten und konzentriert sich rein auf Didaktik und Formulierung.
- **6-Schichten-Cortex (`G1`–`G6`), Gehirnbild & Live-Assembler:** Trennt unveränderliche didaktische Grundregeln (`G1`, gegen stille Überschreibung gesperrt), 21 Kachel-Vorlagen (`G2`), persönlichen Stil (`G3`), Fach-Regeln (`G4`), log-basierten Themenstand (`G5`) und Pflegeprotokolle (`G6`). In Rust berechnet `lern-core` ein priorisiertes `gehirnbild` mit festem 3.000-Zeichen-Deckel; die Cortex-Werkstatt (`app/src/gehirn/werkstatt/`) bietet den interaktiven Live-Assembler (`< 3.000` Tokens) samt deterministischem Top-3-Router über 21 Vorlagen, während `lern-core`/`lern-agent` bereits geprüfte Bausteine für Top-3-Routing (`kachel_routing`/`kacheln`) und ACE-Regeldeltas (`ace`) zur künftigen Live-Anbindung enthalten.
- **Multi-Provider-KI mit Fallback & Dynamic Effort:** `lern-ki-http` kapselt Anthropic, OpenAI und Google Gemini hinter einer dünnen Schnittstelle mit wiederverwendeten HTTP/2-Pools, konfigurierbarer Fallback-Kette (standardmäßig Abos vor bezahlten APIs), Fail-Closed-Kostenschutz und aufgabenabhängiger Denkstufe.
- **Gleichrangiger MCP-Server (`lern-mcp`):** Externe MCP-Clients nutzen exakt dieselben `lern-core`-Funktionen, Prüfungen und atomaren Schreibpfade wie die Desktop-App — jeder Fix wirkt sofort überall.
- **Lokales Whisper, Audio & isoliertes LaTeX:** `lern-sprache` trennt Tensor-/Whisper-Code (`candle`) sauber von `lern-core`, damit der Kern leichtgewichtig und portabel bleibt. Der LaTeX-Runner steuert externes `tectonic` (Shell-Escape standardmäßig deaktiviert) oder `latexmk`/`pdflatex` (explizit mit `-no-shell-escape`), jeweils mit Timeouts und isolierten Build-Ordnern unter `.lern/tex-build/`.
- **Automatisierte Qualitätsprüfung:** Jeder PR durchläuft Rust-Formatierung & `clippy -D warnings`, über 3.400 Rust-Kern-Tests, generierte TypeScript-Typen (`ts-rs`), über 4.000 Vitest-Frontend-Tests, KaTeX-Validierung, einen Design-Token-CSS-Wächter, einen Applet-Sandbox-Selbsttest sowie echte Headless-WebDriver-UI-Geometrieprüfungen unter Xvfb.

### Aufbau des Repositories

| Ordner | Inhalt |
|---|---|
| `crates/lern-core` | Gesamte Kernlogik (ohne UI): Vault-Format, Append-Only-Logs, Index, FSRS-6, `gehirnbild` & Kachel-Routing-Kern, No-Spoiler-Regeln, LaTeX-Runner, Sync-v2 |
| `crates/lern-agent` | Tutor-Agenten-Loop, Sitzungs-Log, Werkzeug-Registry, Modell-Plätze sowie Bausteine für Kachel-Routing & ACE-Regeldeltas |
| `crates/lern-ki-http` | Multi-Provider-LLM- & TTS-HTTP-Adapter, Fallback-Kette, Budget-/Kostenschutz |
| `crates/lern-mcp` | MCP-Server für Claude und andere externe KI-Clients über denselben Kern |
| `crates/lern-cli` | Kommandozeile `lern` (Vault-Prüfung, Sync, Test-Vault-Erzeugung) |
| `crates/lern-sprache` | Lokale Whisper-Transkription (`candle`), Audioaufnahme, VAD & Satzende-Erkennung |
| `app/` | Tauri-v2-Desktop-Hülle + React-/TypeScript-Oberfläche |
| `typen/` | Aus Rust generierte TypeScript-Typen (`scripts/typen.sh`) |
| `docs/` | Verbindliches Vault-Format (`FORMAT.md`, `format/`), Architektur (`ARCHITEKTUR.md`), Release-Notizen (`RELEASES.md`) und synthetischer Beispiel-Vault (`beispiel/`) |

Code und Kommentare sind auf Englisch, Oberfläche (umschaltbar DE/EN) und Dokumentation auf Deutsch.

## Was auf dem Weg zu 1.0 noch offen ist

Ehrlich benannt, was heute noch Zukunft ist:

| Bereich | Aktueller Stand |
|---|---|
| **Mobile- & Web-Client** | Geplant — `lern-core` ist bewusst frei von UI- und Desktop-Abhängigkeiten für eine spätere Android-/Mobile- und Web-Anbindung |
| **Geführter Erststart** | Läuft im Alltag zuverlässig; 1.0 zielt auf eine Einrichtung in Minuten statt an einem Abend |
| **Oberflächen-Reduktion** | Laufende Vereinfachung von Schaltern und Standardansichten für einen ruhigen Lernalltag |

Kein festes Datum — 1.0 erscheint, sobald man die App ohne Handbuch an Mitstudierende weitergeben kann.

## Aus dem Quelltext bauen und testen

Fertige Pakete (Linux AppImage, Windows-Installer) liegen unter [Releases](https://github.com/Oisela/brainfog/releases/latest).

```bash
cargo fmt --all
cargo clippy --all-targets -- -D warnings
cargo test --all
cd app && npm ci && npm run build && npm test
```

Einen Linux-Rechner einrichten: `scripts/setup-linux.sh`.

## Mitmachen

Pull Requests sind willkommen. Jeder PR durchläuft `.github/workflows/ci.yml` und wird vor dem Merge geprüft. Neue Logik kommt mit Tests auf temporären Vaults; Änderungen am Datenformat beginnen in `docs/FORMAT.md`.

Persönliche Daten, private Lerndaten und API-Schlüssel gehören nie in dieses Repo.

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE): Nutzen, Prüfen, Verändern und Weitergeben sind für nicht-kommerzielle Zwecke frei erlaubt.
