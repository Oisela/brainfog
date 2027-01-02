# Releases

Was jedes Release der App bringt, was beim Update passiert und was noch nicht geht. Die Texte unter „Neu“ sind dieselben, die die App unter Einstellungen › Über („Was ist neu“) zeigt (`app/src/neu/neuigkeiten.ts`), ergänzt um Punkte im Hintergrund, die die App nicht zeigt.

## Der Weg eines Releases

Seit der Brücken-Version (UM2) baut GitHub jedes Release in `Oisela/brainfog`, auf seinen eigenen Rechnern (`.github/workflows/release.yml`). Am PC wird nichts mehr gebaut oder signiert.

1. **Version erhöhen:** `version` in `app/package.json`, Eintrag hier und in `app/src/neu/neuigkeiten.ts`. Release-PR (`chore(release): vX.Y.Z`), Merge auf `main`.
2. **Von selbst:** Der Push auf `main` ändert `app/package.json`, also startet „Release“. Hat die Version noch keinen Tag, baut der Lauf gleichzeitig das AppImage für Linux und den Installer für Windows (je mit `lern-mcp`, Wortliste und Claude-Abo, `--locked`), signiert beide, prüft beide mit dem Sandbox-Selbsttest und legt ein Release `v<version>` mit beiden Installern, ihren `.sig` und einer `latest.json` mit beiden Einträgen als Entwurf an. Scheitert nur Windows, geht das Release für Linux trotzdem hinaus, mit Warnung im Lauf; ohne Linux gibt es kein Release. Erst wenn alles oben ist, wird es öffentlich; dabei setzt GitHub Actions den Tag auf den Merge-Commit. Hat die Version schon einen Tag, tut der Lauf nichts.
3. **Nur brainfog:** Die Brücke ist entfernt (RL1); `Oisela/lernplattform-releases` ist gelöscht. Releases gehen nur nach `Oisela/brainfog`, ein Token für das alte Repo braucht es nicht mehr.
4. **Von Hand nochmal:** Actions › Release › Run workflow (auf `main`), z. B. nach einem Abbruch wegen eines fehlenden Secrets.
5. **In der App:** Höchstens 6 h später erscheint unten rechts „Update verfügbar“. Ein Klick sichert den Vault, lädt das Update, prüft die Signatur, installiert es und startet die App neu. Ohne Klick passiert nichts. Die App fragt `Oisela/brainfog` (`plugins.updater.endpoints` in `tauri.conf.json`, `RELEASE_REPOS` in `app/src/update/release.ts` und `app/src-tauri/src/update.rs`). Der zweite Eintrag dort, das gelöschte `Oisela/lernplattform-releases`, findet nichts mehr.
6. **Zurück:** Einstellungen › Über › „Vorige Version wiederherstellen“ sichert den Vault und installiert die vorige Version genauso, über die `latest.json` ihres eigenen Releases, in brainfog. Deshalb **`latest.json` und die signierten Dateien alter Releases nie löschen**. Da `lernplattform-releases` gelöscht ist, findet „Vorige Version“ nur Versionen ab der Brücken-Version (UM2).

Hat ein Release keinen Windows-Eintrag, zeigt die Windows-App einfach kein Update.

### Format für „Was ist neu“ (2-Spalten-Showcase)

Jeder Release-PR pflegt neben dem Abschnitt hier auch die Einträge in `app/src/neu/neuigkeiten.json` (Schema in `app/src/neu/neuigkeiten.ts`). Das Was-ist-neu-Popup (`app/src/neu/NeuPopup.tsx`) stellt sie automatisch im 2-Spalten-Showcase dar:

- **Neue Features (`"art": "feature"`):** Erscheinen links als nummerierte Tabs (`01`, `02`, `03`, …) und rechts auf der Vorschau-Bühne. Jeder Feature-Eintrag enthält `id` (stabil, nie ändern oder wiederverwenden), `titel`, optional `kurz` (knapper 1-Zeilen-Teaser im Tab), `satz` (nutzerfreundliche Erklärung in Du-Form), optional `grafik` (`"stift" | "whiteboard" | "gehirn" | "wiederholen" | "allgemein"`) oder `medien` (relativer Pfad zu PNG/GIF im App-Asset-Ordner) sowie `probier` + `ziel` für den direkten „Probier das“-Sprung.
- **Behobene Fehler (`"art": "bug"`):** Erscheinen darunter als zweispaltige Bugfix-Liste aus den echten Release-Daten (keine Platzhalter).
- **Abwärtskompatibilität:** Ältere Einträge ohne `art`, `kurz`, `grafik` oder `medien` bleiben weiter gültig (Standard `art: "feature"` mit passender Fallback-Grafik).

### Einmal einrichten

Nur der Besitzer des Repos, in den Einstellungen von `Oisela/brainfog`:

- **Umgebung `release`**, nur für den Zweig `main`. Nur dort liegen die Secrets, und `release.yml` hat keinen PR-Auslöser: Kein PR-Lauf sieht je den Schlüssel.
- **Signier-Schlüssel** als Secret `TAURI_SIGNING_PRIVATE_KEY` in der Umgebung `release`, derselbe wie bisher. **Mit einem anderen Schlüssel nehmen installierte Apps kein Update mehr an**; dann hilft nur ein neuer Schlüssel und einmal per Hand installieren. Der öffentliche Teil steht in `app/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Fehlt das Secret, bricht der Lauf gleich am Anfang mit einer Meldung ab und lädt nichts hoch.
- **Tag-Regel:** Ein einmal gesetzter Tag `v*` lässt sich nur noch von Admins verschieben oder löschen (Ruleset `release-tags`, Regeln „update“ und „deletion“). Anlegen bleibt frei: In einem persönlichen Repo kann GitHub Actions nicht als Ausnahme eingetragen werden, und der Release-Lauf muss den Tag setzen. Wer Schreibrecht hat, könnte einen Tag `v*` zu früh setzen; dann baut der Lauf diese Version nicht (er sieht den Tag und tut nichts).

## v0.8.101 (2027-01-02)

Release mit klarerer Benennung in der Tutor-Werkstatt („Verständnis-Test“ statt „A/B-Training“), 4 neuen interaktiven Physik-Vorlagen (Katalog von 21 auf 25 Vorlagen erweitert) sowie dem Sicherheits-Update von `serde_json` auf `1.0.157` (Linux und Windows). Enthält alle 2 PRs seit `v0.8.100` (`#1434`–`#1435`).

### Neu & Verbessert
- **Tutor-Werkstatt: Verständnis-Test & 4 neue Physik-Vorlagen (`#1434`):** „A/B-Training“ heißt jetzt „Verständnis-Test“ (EN: „Comprehension test“). Vier neue interaktive Physik-Vorlagen (`experiment-aufbau`, `operator-kommutator`, `phasendiagramm-thermo`, `schaltkreis-bode`) erweitern den Vorlagen-Katalog synchron in Kern, Decision-Router und Werkstatt von 21 auf 25.

### Sicherheit & Technisches
- **`serde_json` auf `1.0.157` angehoben (`#1435`):** Schließt die Sicherheitshinweise `RUSTSEC-2026-0650`, `RUSTSEC-2026-0649` und `RUSTSEC-2026-0659` im Rust-Kern.

## v0.8.100 (2027-01-02)

Sammel-Release zum Abschluss des 4-teiligen deterministischen Physik-Plot-Workflows: Oszi-/CASSY-CSV/XLSX-Importer mit 8-Zeilen-Vorschau und deklarativem Formel-DAG samt Kovarianz- und Typ-A/B-Fehlerfortpflanzung, LaTeX-Seitenfach `Gliederung | Daten` samt Plot-Dialog mit 3 Korrektur-Reglern, 3-Farben-Prüfsiegel und Makro-Autovervollständigung aus `generiert/werte.tex` sowie geprüfte Tutor-/MCP-Werkzeuge `plot_spec_schreiben` und `plot_ergebnis_lesen` samt harter Protokoll-/Makro-Regel im Schreib-Skill (Linux und Windows). Enthält alle 3 PRs seit `v0.8.99` (`#1430`–`#1432`).

### Neu & Verbessert
- **Oszi-/CASSY-Importer & Formel-DAG mit Fehlerfortpflanzung (Teil 2/4, `#1430`):** Import von Oszilloskop- und CASSY-Messdateien (CSV/XLSX) mit 8-Zeilen-Vorschau sowie deklarativem Formel-DAG für abgeleitete Größen inklusive Kovarianz- und Typ-A/B-Fehlerfortpflanzung.
- **LaTeX-Seitenfach `Gliederung | Daten`, Plot-Dialog, Prüfsiegel & Makro-Autocomplete (Teil 3/4, `#1432`):** Umschaltbares Seitenfach im LaTeX-Editor, Plot-Dialog mit 3 Korrektur-Reglern und 3-Farben-Prüfsiegel sowie Makro-Autovervollständigung direkt aus `generiert/werte.tex`.
- **Geprüfte Tutor-/MCP-Werkzeuge & Protokoll-Makro-Regel (Teil 4/4, `#1431`):** Neue geprüfte Werkzeuge `plot_spec_schreiben` und `plot_ergebnis_lesen` für Tutor und MCP sowie verbindliche Protokoll-/Makro-Regel im Schreib-Skill gegen handgetippte Messzahlen.

## v0.8.99 (2027-01-01)

Sammel-Release mit eigenem Modell-Server über OpenAI-kompatible API (Ollama / Home-Server), Live-Sync 3-Wege-Merge und Konflikt-Banner im Notizen-Editor, Browser-/Tailscale-RPC-Bridge samt Browser-Modus-Banner, schlankem RSS/Atom-Reader mit Übernahme ins Fach, interaktivem lokalem Uni-Physik-Tutorial für Lektion & Übung ohne KI, der Cortex-v2-Zentrale (Gesamtfortschritt, Multi-Quellen, Kapitel-/Aufgaben-Modus, Vorab-Lektionen), dem Umstieg auf wartbares `yaml_serde` im Kern sowie Teil 1/4 des deterministischen Physik-Plot-Kerns (KI-Schreibschutz, 5 Templates, ODR/Pint/DIN-1333, Figure-Hook) (Linux und Windows). Enthält alle 8 PRs seit `v0.8.98` (`#1415`, `#1422`–`#1428`).

### Neu & Verbessert
- **Eigener Modell-Server über OpenAI-kompatible API (`#1415`):** Unterstützung für eigene OpenAI-kompatible Server (z. B. Ollama oder Home-Server) samt Verbindungsprüfung, Modellauswahl in den Einstellungen und sauberem Verhalten in der Fallback-Kette.
- **Live-Sync 3-Wege-Merge & Konflikt-Banner im Notizen-Editor (`#1422`):** Automatisches Zusammenführen paralleler Änderungen im Notizen-Editor per 3-Wege-Merge inklusive Konflikt-Banner zur gezielten Auflösung ohne Datenverlust.
- **Browser-/Tailscale-RPC-Bridge & Browser-Modus-Banner (`#1424`):** Anbindung der Browser-App an die lokale Desktop-Instanz über eine RPC-Bridge (z. B. via Tailscale) mit automatischer Health-Prüfung und Browser-Modus-Banner.
- **Schlanker RSS/Atom-Reader mit Übernahme ins Fach (`#1423`):** Integrierte Feeds-Ansicht zum Abonnieren und Lesen von RSS-/Atom-Feeds sowie direkter Übernahme von Artikeln als Notiz ins passende Fach.
- **Interaktives lokales Uni-Physik-Tutorial (`#1425`):** Vollständig lokal und ohne KI laufendes Uni-Physik-Tutorial für Lektion und Übung inklusive Markdown-/KaTeX-Hinweisen.
- **Cortex v2 Zentrale (`#1426`):** Überarbeitete Cortex-Detailansicht mit Gesamtfortschrittsbalken, Multi-Quellen-Überblick, Wechsel zwischen Kapitel- und Aufgaben-/Probeprüfungs-Modus sowie Vorab-Generieren und Aktualisieren von Lektionen.
- **Deterministischer Physik-Plot-Kern (Teil 1/4, `#1428`):** Reproduzierbare Physik-Plots mit KI-Schreibschutz für generierte Dateien, 5 Templates, ODR-Fit, Pint-Einheitenprüfung, DIN-1333-Rundung, Figure-Hook und Tauri-Commands.

### Technisches & Stabilität
- **Wartbares `yaml_serde` statt `serde_yaml` (`#1427`):** Das nicht mehr gewartete `serde_yaml` wurde im Rust-Kern durch das weitergeführte `yaml_serde` ersetzt, abgesichert durch einen eigenen YAML-Vertragstest.

## v0.8.98 (2027-01-01)

Sammel-Release mit globaler Befehlspalette (`Strg+K`) für Ansichten und zentrale Aktionen, YouTube-Lernansicht in der isolierten Web-Kachel mit Zeitstempel-Notizen und Tutor-Kontext, Reinspringen mit Schnellsuche, Neugier-Sprung und Spur-Verlauf im Wissensgraph, Second-Brain-Filtern (Hubs, Isoliert, Können) samt 2-Hop-Verbindungen im Wissensgraph sowie dem Web-Clipper Kern-Ingest (`lern_core::web_clip`) samt Chrome-Erweiterung (Manifest V3) (Linux und Windows). Enthält alle 5 PRs seit `v0.8.97` (`#1416`–`#1420`).

### Neu & Verbessert
- **Globale Befehlspalette (`#1419`):** Über `Strg+K` (bzw. `Cmd+K`) lassen sich Ansichten und zentrale Shell-Aktionen überall in der App direkt per Tastatur ansteuern.
- **YouTube-Lernansicht mit Zeitstempel-Notizen (`#1416`):** Isolierte YouTube-Kind-Webview (Linux WebKitGTK & Windows WebView2) mit Zeitstempel-Notizen, Direkt-Sprung zur Videostelle und strukturiertem Video-Kontext für den Tutor.
- **Reinspringen, Schnellsuche & Neugier-Sprung im Wissensgraph (`#1417`):** Zweisprachige Neugier-Leiste im Gehirn mit Knoten-Schnellsuche, Überrasch-mich-Sprung, verwandten Nachbar-Chips und Spur-Verlauf.
- **Second-Brain-Filter & 2-Hop-Verbindungen im Wissensgraph (`#1420`):** Filter für Hubs, isolierte Zettel und Können-Stand sowie Hervorhebung von 2-Hop-Verbindungen im Wissensgraph.
- **Web-Clipper Kern-Ingest & Chrome-Erweiterung MV3 (`#1418`):** Sicherer Markdown-Ingest (`lern_core::web_clip`, YAML-Frontmatter, atomares Schreiben nach `eingang/web-clips/`) samt Manifest-V3-Chrome-Erweiterung mit Kontextmenü, Popup, lokalem Endpunkt und `.md`-Download-Fallback.

## v0.8.97 (2027-01-01)

Sammel-Release mit Mini-Browser als Whiteboard-Kachel über Tauri Multi-Webview (Windows WebView2 & Linux WebKitGTK), vollständigem Stift-Stack im Live-Blick-Schreibblatt (Handballenerkennung, Druckempfindlichkeit, Coalesced Events & Windows-Ink-Radierer), A/B-Training mit Verständnis-Check und G2/G3-Auswertung in der Lektionsvorbereitung, kompaktem Vorwissen-Check im Freien Tutor, zweisprachigem In-App-Rundgang und interaktivem Lektion-Tutorial über die `?`-Hilfe sowie optionalem öffentlichem GitHub-Issue-Versandweg im Feedback (Linux und Windows). Enthält alle 6 PRs seit `v0.8.96` (`#1408`–`#1413`).

### Neu & Verbessert
- **Mini-Browser auf dem Whiteboard (`#1410`):** Webseiten lassen sich direkt als Whiteboard-Kachel über Tauri Multi-Webview einbetten, inklusive Unterstützung für Windows WebView2 und Linux WebKitGTK.
- **Stift-Stack im Live-Blick (`#1411`):** Das Schreibblatt im Live-Blick nutzt den vollständigen Stift-Stack mit Palm Rejection, Druckempfindlichkeit, Coalesced Events und Windows-Ink-Radierer.
- **A/B-Training mit Verständnis-Check (`#1408`):** Ergänzt Prüffrage, Lösungs-Check, Vorwissen-Häkchen und Lücken-Tags samt G2/G3-Auswertung in der Lektionsvorbereitung.
- **Vorwissen-Check im Freien Tutor (`#1409`):** Zeigt oben im Steckplatz eine kurze Stichprobe und zwei Grundvoraussetzungen für den passenden Einstieg.
- **In-App-Rundgang & Lektion-Tutorial (`#1412`):** 4-Schritte-Rundgang und 3-Schritte-Lektion-Tutorial auf Deutsch und Englisch, jederzeit über die `?`-Hilfe abrufbar.
- **Öffentlicher GitHub-Issue-Versand bei Opt-in (`#1413`):** Optionaler Versandweg im Feedback mit klarem Hinweis und sauberer Trennung zwischen externem Versand und privaten Notizen.

## v0.8.96 (2027-01-01)

Sammel-Release mit vollständiger englischer Lokalisierung aller Einstellungsseiten, Dialoge und Hauptansichten, einheitlichen `.auswahl`-Segmenten im Probeprüfungs-Startdialog, deduplizierten Gehirn-Sprüngen und aufgeräumter Tutor-Werkstatt-Kopfzeile, bereinigtem Lektions- und Tutor-Verhalten (kein nachträglicher Vorwissen-Zettel bei fertigen Lektionen, bündiges Leisten-Layout, entwirrte Denkfrage, keine internen Vorbereitungs-Prompts im Live-Chat-Verlauf, höheres G3-Stil-Budget), verbesserter Glasbox-Protokollierung (HTTP-Ausgabe-/Thinking-Tokens, `aktive_ansicht` im JSONL-Spiegel, Trennung paralleler KI-Läufe per `lauf_id`) sowie erweitertem UI-Audit mit Matrix-Runner und Flake-Fix (Linux und Windows). Enthält alle 13 PRs seit `v0.8.95` (`#1381`, `#1395`–`#1406`).

### Neu & Verbessert
- **Englische Oberflächensprache komplett (`#1397`, `#1401`):** Restliche Einstellungsseiten (`#1401`) sowie Dialoge und Hauptansichten in Feedback, Cortex, Fächern und Heute (`#1397`) vollständig auf Englisch lokalisiert.
- **Probeprüfung, Gehirn & Tutor-Werkstatt (`#1396`, `#1398`):** `ProbeStartDialog` auf die `.auswahl`-Segmente aus `DESIGN.md` umgestellt (`#1396`), doppelte Gehirn-Sprünge dedupliziert und die Kopfzeile der Tutor-Werkstatt bereinigt (`#1398`).

### Behoben
- **Tutor & Lektionen (`#1400`, `#1403`, `#1404`, `#1406`):** Kein nachträglicher Vorwissen-Zettel mehr bei fertigen Lektionen samt bündigem Leisten-Layout (`#1406`), Denkfrage entwirrt (Label, nach Satz, Kachel 1, „Weiß ich nicht“, `#1404`), interne Vorbereitungs-Prompts aus dem Live-Chat-Verlauf ferngehalten (`#1403`) und das G3-Stil-Budget `MAX_SCHICHT2_ZEICHEN` von 2500 auf 5000 angehoben (`#1400`).
- **Glasbox & Parallele KI-Läufe (`#1399`, `#1402`, `#1405`):** HTTP-Ausgabe-/Thinking-Tokens und `aktive_ansicht` im JSONL-Spiegel befüllt (`#1399`) sowie parallele KI-Läufe per `lauf_id` am Assembler-Bericht getrennt (`#1402`, Test-Nachzug `#1405`).

### Tests & CI
- **UI-Audit, Matrix-Runner & Stabilität (`#1381`, `#1395`):** UI-Audit um Geometrie-Gründe, Sprach-/AT-03-Gates und Matrix-Runner erweitert (`#1381`) sowie ULID-Kollision in der Foto-Log-Assertion behoben (`#1395`).

## v0.8.95 (2027-01-01)

Sammel-Release mit Background-Prefetch für 0-ms-Übergänge bei „Weiter“ in Lektionen und Übungen, umfassender englischer Lokalisierung für Whiteboard, Cortex, Fächer, Prüfungen, Lernen & Wiederholen, Notizen, LaTeX, Stimme/Live, Sync, Medien, Dateien, Gehirn, Tutor-Werkstatt, Bau, Inspektor und Bühne, Hauptskriptum-Auswahl in der Planungs-Dateiansicht, synchronem Lösungsblatt-Zeiger und korrigiertem „Weiter“ bei VollBeispiel/Rückwärts-Ausblenden, gehärteten Didaktik-Gates (`FormelGate`, `MasteryBand`, Analogie-Gate), entschlacktem `tutor_uebung` sowie neuen Multi-Turn- und Paritäts-Canaries samt CI-/Lokal-Gate (Linux und Windows). Enthält alle 12 PRs seit `v0.8.94` (`#1380`, `#1382`–`#1391`, `#1393`).

### Neu & Verbessert
- **Englische Oberflächensprache (`#1384`, `#1385`, `#1387`, `#1393`):** Englische Lokalisierung für Whiteboard-Fläche, Werkzeuge, Stift, Messen, Abdecken sowie Lektions- und Übungsfenster (`#1384`), Cortex-Detail, Fächer, Prüfungen, Lernen & Wiederholen (`#1385`), Notizen, Schreiben/LaTeX, Stimme/Live, Sync, Medien & Dateien (`#1387`) sowie Gehirn, Tutor-Werkstatt, Bau, Inspektor & Bühne (`#1393`).
- **Tutor-Entschlackung (`#1388`):** `tutor_uebung` verschlankt, Übungs-Turn-Boilerplate zusammengeführt und tote Symbole entfernt.

### Performance
- **Background-Prefetch (`#1383`):** Lädt den nächsten Lektions- oder Übungsschritt im Hintergrund vor, sodass „Weiter“ ohne Wartezeit (0 ms) weitergeht.

### Behoben
- **Übungs-Fortschritt & Lösungsblatt-Zeiger (`#1386`, `#1390`):** „Weiter“ überspringt bei VollBeispiel und Rückwärts-Ausblenden keine offenen Schritte mehr (`#1386`), und der Lösungsblatt-Zeiger bleibt bei „Weiter“ zuverlässig synchron (`#1390`).
- **Planungs-Dateiansicht & Hauptskriptum (`#1380`):** Hauptskriptum in der Planungs-Dateiansicht direkt wählbar und an `planAuftrag` übergeben.
- **Didaktik-Gates (`#1382`):** `FormelGate`, `MasteryBand` und Analogie-Gate gehärtet.

### Tests & CI
- **Didaktik-Canaries & Gate (`#1389`, `#1391`):** Live-Tutor Multi-Turn-Canaries D2 und Abo-PC1-Parität D3 ergänzt (`#1389`) sowie CI- und Lokal-Gate `scripts/didaktik-canaries.sh` eingerichtet (`#1391`).

## v0.8.94 (2027-01-01)

Sammel-Release mit der Neugestaltung von Whiteboard und Übungen (einheitliche Top-Leiste, ein Kachel-Menü, schlanker Tutor-Chat, 2-Spalten-Split mit anpinnbarer Theorie & Schreib-/Lösungsblatt, Unter-Whiteboards pro Aufgabe und semantische Kachel-Farben über alle 8 Themen), spürbar schnellerem Tutor und stabiler Kontextsuche (Fastpath ohne passives Bild-Upgrade, gecachtes Skript-TOC, <10-ms-Pre-Retrieval und cache-stabiles Such-/Lese-Tool-Budget), gestapelten Mehrfach-Zwischenfragen mit Seitenast-Rücksprung-UI, durchgängigen Erklär-Befehlen bei Zwischenfragen, neuem In-App-System-Prüfstand in der Werkstatt sowie Didaktik-Guardrails im Streaming mit gedeckelter Nachbesserung (Linux und Windows). Enthält alle 10 PRs seit `v0.8.93` (`#1367`, `#1370`–`#1378`).

### Neu & Verbessert
- **Whiteboard- & Übungs-Neugestaltung (`#1373`, `#1375`, `#1378`):** Einheitliche Top-Leiste, ein Kachel-Menü und schlanker Tutor-Chat (`#1373`), 2-Spalten-Split mit anpinnbarer Theorie sowie Schreib- und Lösungsblatt (`#1375`), dazu Unter-Whiteboards pro Aufgabe und semantische Kachel-Farben über alle 8 Themen (`#1378`).
- **Zwischenfragen & Erklär-Befehle (`#1370`, `#1377`):** `restStack` für Mehrfach-Zwischenfragen samt Seitenast-Rücksprung-UI (`#1370`) und durchgängige Verdrahtung von `erklaer_befehl` bei Zwischenfragen über alle Schichten (`#1377`).
- **In-App-System-Prüfstand (`#1371`):** Echter In-App-System-Prüfstand in der Werkstatt über `didaktik_pruefstand_laufen`.

### Performance
- **Tutor-Fastpath & Skript-TOC (`#1367`):** Fastpath ohne passives Bild-Upgrade, gecachtes Skript-TOC und schlankerer Seitenast-Ablauf.
- **Pre-Retrieval & Such-/Lese-Budget (`#1374`, `#1376`):** <10-ms-Pre-Retrieval samt Such-Budget im freien Tutor (`#1374`) sowie cache-stabiles Such-/Lese-Tool-Budget in `TutorKasten` und `lern-mcp` (`#1376`).

### Behoben
- **Didaktik-Guardrails im Streaming (`#1372`):** Didaktik-Guardrails greifen direkt im Streaming und deckeln Nachbesserungen sauber.

## v0.8.93 (2026-12-31)

Sammel-Release mit Whiteboard-Hover-Tooltips, Applet-Theme-Sync und semantischen Farbakzenten, 1-Klick-Versand samt dedupliziertem Auto-Technik-Feedback in der Live-Glasbox, schlankerem PA3-Skill-Zuschnitt mit Board-Token-Budget unter 16,5k und getrennter Cache-Hit-Anzeige, schnellerem Sprach- und Datei-Start (Warm-WebSocket-Cache, paralleles `stimme_vorbereiten`, Backlink-Cache und Single-Pass-`baum_von`), entwirrtem Vorwissen-Zwischenschritt, Feinschliff am Plan-Assistenten v2 sowie gezielten Didaktik-, Inspektor- und Watcher-Korrekturen (Linux und Windows). Enthält alle 12 PRs seit `v0.8.92` (`#1356`–`#1366`, `#1368`).

### Neu & Verbessert
- **Whiteboard & Applets (`#1360`):** Hover-Tooltips für Brett-Werkzeuge, Applet-Theme-Sync mit Scoped-Theme-Tokens sowie semantische Farbakzente.
- **Glasbox-Feedback (`#1358`):** 1-Klick-Versand aus der Live-Glasbox und dedupliziertes Auto-Technik-Feedback mit echter Cache-Quote und Tutor-Eingrenzung.
- **Skills & Didaktik-Prüfstand (`#1365`, `#1366`):** Such-Stopp, Text-vor-Tool-JSON und Skills-Entschlackung (`#1366`) sowie vier neue harte Didaktik-Prüfstand-Szenarien samt `K10SeitenastRuecksprung`-Absicherung (`#1365`).

### Performance
- **Token-Budget, Router & Cache-Hits (`#1359`):** PA3-Skill-Zuschnitt (`fuer_vorbereiten`, `fuer_bauen`), Verschiebung von Schreib-/Übungsblatt-Werkzeugen in nachladbare Skills, `GRENZE_BRETT` unter 16,5k Tokens, UTF-8-sicheres 800-Zeichen-Limit im Decision-Router und getrennte Cache-Hit-Anzeige in der Live-Aktivität.
- **Sprachmodus & Diktat (`#1362`):** Warm-WebSocket-Cache, paralleles `stimme_vorbereiten` und `ScribeSender`-Timeout für schnelleren Start und stabileres Diktieren.
- **Datei-Explorer & Backlinks (`#1364`):** Backlink-Cache, Einzel-Registrierung und Single-Pass-`baum_von` entlasten große Vaults.

### Behoben
- **Plan-Assistent v2 & Vorwissen (`#1356`, `#1357`):** Kein doppeltes Eingabefeld im Planungs-Chat, Filterfeld im Chat ausgeblendet und sauber ausgerichtete Schritt-Tabs (`#1356`); Vorwissen-Zwischenschritt mit eindeutigem Hauptknopf („Stimmt so · Loslegen“), „Überspringen“ und Filterleiste erst ab 5 Zetteln (`#1357`).
- **Didaktik & Live-Glasbox-Inspektor (`#1361`, `#1363`):** „Verstehe ich nicht“-Kollision, `ZwischenfrageSeitenast` und `SpoilerGefahr` behoben (`#1361`); kein falscher Präfix-Bruch-Alarm mehr bei hohem Cache-Hit, HTTP-Streaming-TTFT (`erstes_wort_ms`), explizite ALLOW-Verdicts für inaktive Gates, Mehrrunden-Assembler-Berichte und abgesicherte G5-Budget-Priorität (`#1363`).
- **Watcher & Test-Stabilität (`#1368`):** `.lern/pdf-text` und `.lern/skript-cache` im Watcher als relevant eingestuft, um Index-Races bei neu angelegten Cache-Ordnern zu vermeiden, sowie robusteres Timing-Budget in `tutor_uebung`-Tests.

## v0.8.92 (31. Dezember 2026)

Sammel-Release mit verbessertem Plan-Assistenten (Fächer- und Stoffauswahl als erster Schritt, minimierte Statusleiste oben Mitte und Abbrechen), einklappbarer Roh-Beweis-Spalte und nicht-blockierendem JSONL-Cache-Spiegel in der Live-Glasbox, Tutor-Mauszeiger und Auto-Kamera-Schwenk mit Tutor-Fenster-Aussparung, Kachel-Aufdeck-Synchronisation, Platzhalter-Guard & PA3-Skills bei Lektionen, Erst-Theorie-Start samt gemeinsamer Theorie-/Übungs-Leiste, globalen Sprach-Kurzbefehlen (`Alt+D` / `Alt+K`), schärferen PDF-Ausschnitten mit Kachel-Cache, Hauptskriptum-Auswahl für alle Cortex-PDFs, flüssigerem Feedback-Screenshot sowie gezielten UI- und Layout-Korrekturen (Linux und Windows). Enthält alle 26 PRs seit `v0.8.91` (`#1329`–`#1354`).

### Neu & Verbessert
- **Plan-Assistent (`#1340`, `#1345`):** Fächer- und Stoffauswahl jetzt als erster Schritt vor dem Planungs-Chat (`#1345`); minimierter Plan-Assistent erscheint in der Statusleiste oben Mitte und laufende Planungen lassen sich jederzeit abbrechen (`#1340`).
- **Live-Glasbox & Inspektor (`#1339`, `#1343`, `#1353`):** Rechte Roh-Beweis-Spalte einklappbar (`#1343`), nicht-blockierender JSONL-Cache-Spiegel für aktive Glasbox-Züge (`#1353`) und vollständige Token-Anzeige für verworfene Phasen ohne Abschneiden (`#1339`).
- **Tutor-Kamera, Mauszeiger & Lektions-Kacheln (`#1346`, `#1350`, `#1352`, `#1354`):** Sichtbarer Tutor-Mauszeiger und Auto-Kamera-Schwenk mit Aussparung des offenen Tutor-Fensters (`#1354`), synchronisiertes Kachel-Aufdecken zwischen `kachel_zeigen` und Whiteboard (`#1350`), zuverlässiges Kachel-Update nach `brett_anhaengen` mit Platzhalter-Guard und PA3-Skills (`#1352`) sowie Erst-Theorie-Start und gemeinsame Theorie-/Übungs-Leiste oben (`#1346`).
- **Datei-Explorer & PDF-Schärfe (`#1333`, `#1338`, `#1341`, `#1344`):** „Als Hauptskriptum (Prio 1)“ für alle PDFs im Cortex-Fach verfügbar (`#1338`), Priorität klar über Symbolfarbe ohne doppelte Symbole (`#1344`), sauber begrenzte und verschiebbare Dateiliste bei schmalem Fenster (`#1341`) sowie höhere Render-Auflösung für PDF-Aufgaben-Ausschnitte auf dem Whiteboard (`#1333`).
- **Sprachmodus & Globale Kurzbefehle (`#1331`, `#1336`):** `Alt+D` (Diktieren) und `Alt+K` lösen global unabhängig vom Fokus aus (`#1336`), und neutrale Quittungen ersetzen „Gute Frage“ im Sprachmodus (`#1331`).

### Performance
- **Feedback, PDF-Kacheln & Probeprüfung (`#1329`, `#1330`, `#1351`):** Feedback-Screenshot wird asynchron kodiert und der Scroll-Scan beschleunigt, sodass die UI beim Auslösen nicht ruckelt (`#1351`); `PdfKachel` nutzt den `kachelDatei`- und `.tex`-Cache (`#1329`), und das 1-s-Polling der Probeprüfung ist in `ProbeUhrAnzeige` mit `log::read_shared` ausgelagert (`#1330`).

### Behoben
- **Whiteboard, Lösungsblatt & Live-Aktivität (`#1332`, `#1335`, `#1337`, `#1342`, `#1347`):** Fehler bei `tutor_lektion_weiter` sichtbar angezeigt (`#1332`), `zeige_tafel` auf offenem Whiteboard auf Brett-Kacheln umgeleitet (`#1335`), ehrliche Token-Anzeige statt `0 Tokens` in der Live-Aktivität (`#1337`), A4-artigere Lösungsblatt-Breite mit verständlichen Schreibblatt-/Stift-Hinweisen (`#1342`) und sauberer Scrollbar-Abstand in der Live-Protokoll-Liste (`#1347`).
- **Layout & Überlappungen (`#1334`, `#1348`, `#1349`):** Tutor-Leiste auch bei offener Tafel nach unten verschiebbar (`#1334`), schwebende Tutor-Karte und -Leiste bleiben frei von Kopfzeile und linker Leiste (`#1349`), und die Statusleiste bleibt im Flex-Flow, sodass sie die Glasbox nie überlappt (`#1348`).

## v0.8.91 (31. Dezember 2026)

Sammel-Release mit dem neuen Plan-Assistenten v2 (4-Schritte-Assistent mit Planungs-Chat, Fach-für-Fach-Ansicht und Umfang vor Zeit), abkoppelbarem Live-Glasbox-Fenster, Feedback-Threads-Popup samt persistenter Fensterposition, breiter englischer Lokalisierung (Shell, Tutor, Erststart, Feedback, Update), Hintergrund-Watcher mit geteiltem WAL-Suchindex sowie gezielten Performance- und Stabilitätsfixes (Live-Preview-Überschriften, Brett-Wache, Cortex-Vorverarbeitung, Vault-Lifecycle, Scribe-Diktat und `spawn_blocking`-Entlastung) (Linux und Windows). Enthält alle 25 PRs seit `v0.8.90` (`#1292`, `#1304`–`#1327`).

### Neu & Verbessert
- **Plan-Assistent v2 (`#1308`, `#1313`):** Geführter 4-Schritte-Assistent mit Planungs-Chat und Fach-für-Fach-Ansicht (`#1308`) sowie Umfang vor Zeit, Stundenvorschau und Feinschliff am Plan-Vorschlag (`#1313`).
- **Abkoppelbares Live-Glasbox-Fenster (`#1315`):** Eigenständiges Live-Glasbox-Fenster mit Roh-Beweis und 1-Klick-Feedback.
- **Feedback-Threads-Popup & Fensterposition (`#1292`, `#1310`):** Position und Größe des Feedback-Fensters werden persistent gespeichert (`#1292`), und Feedback-Threads öffnen im zentrierten Popup mit Empfohlen-Badge und Großansicht (`#1310`).
- **Englische Oberflächensprache (`#1314`, `#1316`, `#1318`, `#1322`):** Übersetzung von Shell-Chrome, Statusleiste, Sync-Anzeige, Tastaturhilfe und Design-Helfern (`#1314`), Tutor-Verbindungen, Budget, Modellen, Geführtem Tutor und HansLeiste-Resten (`#1316`), Erststart, Vault-Wahl, Home-/Plan-Resten, Check-in/out, Plan-Wizard, Eingang und Steuerung (`#1318`) sowie Feedback-Overlay, Update-UI, „Was ist neu“ und Applet-Kit (`#1322`).
- **Hintergrund-Watcher, WAL-Suchindex & KI-HTTP (`#1304`, `#1309`):** Hintergrund-Watcher, geteilter WAL-Suchindex und Inkremental-Hooks (`#1304`) sowie Streaming, System-Skript-Präfix, Suchbudget und Byte-Schätzung in `ki-http` (`#1309`).
- **Modularisierung & Aufräumen (`#1306`, `#1307`):** Ungenutzte parallele Turn-Schleife in `lern-agent` entfernt (`#1306`) sowie `tutor_frei` und `abo_motor` modular geschnitten und `WITZ_HINWEIS` zentralisiert (`#1307`).

### Performance
- **Start, Tauri-I/O & Decision-Router (`#1305`, `#1326`, `#1327`):** Fast-Return für `update_start`, Lesepuffer und lazy `UpdateBereich` (`#1305`), Verlagerung von `brett_wache`, `git_lauf`, Datei-I/O und `abo.abbrechen` auf `spawn_blocking` (`#1326`) sowie Begrenzung des Decision-Router-Vorlaufs auf echte Whiteboard-Züge mit Fast-Path ohne `spawn_blocking` (`#1327`).

### Behoben
- **Notizen & Brett-Wache (`#1312`, `#1317`, `#1321`):** Setext-Überschriften in der Live-Preview stabilisiert, um Größensprünge beim Tippen zu vermeiden (`#1312`), Brett-Wache wertet eigenes Schreiben erst nach Abschluss aus (`#1317`) und meldet während eigenem Schreiben keinen veralteten Stand (`#1321`).
- **Cortex, Tutor & Vorverarbeitung (`#1320`, `#1323`):** Vorbereitung und Dateien-Ansicht bleiben im aktiven Cortex (`#1320`); Hintergrund-Vorverarbeitung entkoppelt, Geführt-Fallback abgesichert und Notations-Delta-Sync ergänzt (`#1323`).
- **Lifecycle & Scribe-Diktat (`#1324`, `#1325`):** Vollständiges Aufräumen bei Vault-Wechsel, Restore und App-Beenden (`#1324`) sowie begrenzter `audio_tx`-Channel mit Send-Timeout im Scribe-Diktat (`#1325`).

### Tests
- **Glasbox-Vertrag & Test-Selektoren (`#1311`, `#1319`):** CI-Vergleich von Draht, Live-Event und Blob in der Glasbox (`#1311`) sowie sprachunabhängige Test-Selektoren in Einstellungen und Tutor-Werkstatt (`#1319`).

## v0.8.90 (30. Dezember 2026)

Großes Sammel-Release mit Instant-Index v7 samt seitenweisem PDF-FTS5 (plus vorbereitetem Pre-Retrieval-, Glasbox-, Fastpath- und Zwischenfragen-Kernunterbau), Touchpad-Gesten auf dem Whiteboard, „Anpinnen“ im PDF-Auswahlmenü, immer außerhalb liegender Kachel-Aktionsleiste, englischer Lokalisierung für Einstellungen, Whiteboard-Kacheln und IPC-Fehler, `drehbuch_schreiben.fragen` im Lektions-Abspiel, `MuendlichModus`-Phasenregie, breitem Performance-Schub (Barge-In unter 100 ms, Lazy-Loading, virtualisierter Explorer, Stale-While-Revalidate, reflow-freies Zeichnen/Pan/Zoom, Prompt-Caching), Fail-Closed-Prüfungsstummschaltung, SSRF-IP-Pinning, Windows-/LaTeX-Härtungen sowie Design-/WCAG-Konsistenz (Linux und Windows). Enthält alle 117 PRs seit `v0.8.89` (`#1177`, `#1182`–`#1300`, ohne die noch offenen PRs `#1292`, `#1296` und `#1297`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Instant-Index v7, Pre-Retrieval & Suchindex-Cache (`#1247`, `#1281`, `#1299`):** SQLite-Suchindex v6 ohne `quick_check` samt Write-Tx-Skip und Index-Cache (`#1247`), Instant-Index v7 mit seitenweisem PDF-FTS5 ohne 4-MiB-Grenze, `unicode61`-Fastpath sowie TOC-/Formel-Erfassung (`#1281`) und deterministisches Pre-Retrieval-Modul (`#1299`; `pre_retrieval` sowie `search_fast`/`search_weighted` als vorbereiteter Kern-Unterbau, noch ohne Laufzeit-Verdrahtung im Tutor-Zug).
- **Live-Glasbox-Kern & Fastpath-Klassifikator (`#1291`, `#1227`):** Neuer Glasbox-Backend-Kern mit RAM-Ringbuffer, Zero-Copy-Wiretap und Kürzungs-Transparenz (`#1291`; Frontend-Listener/-Ansicht noch nicht verdrahtet) sowie Fastpath-Klassifikator und Gemini `thinkingLevel: minimal` (`#1227`; `klassifiziere_pfad`/`Aufwand::Minimal` als vorbereiteter Kern-Unterbau noch ohne Laufzeit-Aufrufer).
- **Touchpad-Gesten, PDF-Anpinnen & äußeres Kachel-Menü (`#1284`, `#1290`, `#1294`):** Pinch-Zoom und Panning per Touchpad auf dem Whiteboard (`#1284`), Aktion „Anpinnen“ direkt im PDF-Text-Auswahlmenü (`#1290`) und Kachel-Aktionsleiste immer außerhalb der Kachel (`#1294`).
- **Englische Oberflächensprache & sprachunabhängiges CSS (`#1220`, `#1252`, `#1266`, `#1287`, `#1288`, `#1293`):** Locale-Formatierer, Ansichtstitel und Bootstrap/FehlerGrenze (`#1220`), alle 14 Whiteboard-Kacheltypen samt Rahmen/Popup (`#1252`), stabile Fehlercodes mit de/en-Meldungen in Rust-Crates (`#1266`), 12 Einstellungsmodule samt englischer Einstellungssuche (`#1287`), Tauri-IPC-Fehlermeldungen und OS-Fenstertitel (`#1288`) sowie sprachunabhängiges CSS (`#1293`).
- **Didaktik, Zwischenfragen-Seitenast & Mündliche Prüfung (`#1222`, `#1226`, `#1235`, `#1242`, `#1279`, `#1280`):** `MuendlichModus`-Phasenregie in `muendlich_ki_zug` (`#1280`), `drehbuch_schreiben.fragen` im Lektions-Abspiel (`#1242`), deterministischer Zwischenfragen-Seitenast mit Rücksprung-Anker (`#1279`; `zwischenfrage_mit_anker`/`ruecksprung` als vorbereiteter Kern-Unterbau noch ohne Laufzeit-Aufrufer in `app/` oder `lern-mcp`), Didaktik-Policy im Prüfstand und Physik-Benchmark (`#1226`, `#1235`) sowie bereinigte Prompt-Widersprüche und Filter für Meta-Abschlussfragen (`#1222`).
- **Prompt-Caching, OpenAI-Streaming & zentraler JSON-Auszug (`#1210`, `#1245`, `#1275`, `#1285`):** OpenAI `prompt_cache_key`, Vorab-Streaming und zero-alloc Token-Schätzung (`#1210`), stabiler API-Prompt-Cache mit `cache_control` auf Tools (`#1275`), stabiler Claude-Abo-Prompt-Cache mit dynamischem PA3-Skill-Zuschnitt (`#1285`) sowie zentrales `lern_core::json_auszug` (`#1245`).
- **Automatische UI- & Kontrast-Wächter (`#1253`, `#1256`, `#1259`, `#1298`):** Modulare In-Page-Auditoren für Kontrast, Tokens/Gelb und Sprach-Lecks (`#1253`), proportionsgetreuer Kontaktbogen mit Baseline-Pixel-Diff (`#1256`), WCAG-AA-Kontrasttest auf alle 64 Themen-Kombinationen (`#1259`) und fünf neue Regeln im CSS-Wächter (`#1298`).

### Performance
- **Barge-In, Start & Hintergrund-Scans (`#1211`, `#1219`, `#1232`, `#1234`, `#1258`, `#1265`, `#1267`, `#1269`, `#1272`):** Barge-In und Audio-Stopp unter 100 ms per sofortigem `still()` und `Notify` (`#1265`), `ansichtCache` (Stale-While-Revalidate) in Heute und Home (`#1272`), entfernte redundante Shell-/ReiterLinks-Scans (`#1269`), Groß-PDF-Viewer samt Ausschnitt-Capture-Race (`#1232`), O(K)-Fast-Path und `datei_cache` in `pdf` (`#1258`), Keep-Alive-Pool und lockfreier Scan-Cache in Sync (`#1211`, `#1234`), schlankerer Vorbereitungskontext mit PDF-Overflow-Eskalation (`#1267`) sowie Lesepuffer und Zero-Copy-Events in `uebersicht` (`#1219`).
- **Whiteboard, Stift, Explorer, Streaming & 3D (`#1224`, `#1240`, `#1241`, `#1243`, `#1248`, `#1249`, `#1250`, `#1254`, `#1255`, `#1261`, `#1262`, `#1276`, `#1277`):** Lazy-Loading schwerer Kacheln, Bühnenansichten und Startfenster (`#1262`), virtualisierter Datei-Explorer (`#1261`), gedrosselte Whiteboard-Übersichtsvorschauen mit kompakter Geometrie (`#1276`), rAF-Stream-Puffer (`#1277`), reflow-freies Pan/Zoom und Stiftzeichnen (`#1224`, `#1241`, `#1255`), Whiteboard-LRU-Cache (`#1243`), geteilter Lösungsblatt-Store (`#1248`), optimierte `zeichnungVon`/`skizzeVon` (`#1250`), wiederverwendete `Marked`-Instanzen (`#1240`), wiederverwendete 3D-Szene (`#1254`) und weniger `setPosMs`-Updates (`#1249`).

### Behoben
- **Feedback, Schnell-Chips, Schreib-Coach & ElevenLabs (`#1286`, `#1289`, `#1295`, `#1300`):** A/B/C-Option und Kurznotiz im Feedback-Thread immer gemeinsam senden (`#1300`), Schnell-Chips „Hakt etwas“, „Unklar“ und „Hinweis“ nur bei Lektion und Übung (`#1295`), Markdown-Syntax im Schreib-Coach unter Erhalt der Offsets ignorieren (`#1289`) und ElevenLabs-Verbindungstest persistiert „Geprüft“-Status (`#1286`).
- **Design, Tokens & Kontrast (`#1201`, `#1207`, `#1215`, `#1223`, `#1225`, `#1231`, `#1237`, `#1260`, `#1268`, `#1270`, `#1283`):** WCAG-Kontrast für `--rule-stark`/`.mk-h` und Dark-`pdf.js`-Canvas (`#1207`), Akzent-Kontrast und Eigenfarben-Guard (`#1215`), `.version-marke.live` (`#1201`), Ecken-Tokens im Kortex (`#1223`), 12 undefinierte CSS-Variablen (`#1225`), VorschauSandbox auf Theme-Tokens (`#1231`), Alt-Token-Aliase (`#1268`), Nachthimmel-Tokens (`#1270`), Tutor-Werkstatt & 3D-Kortex auf Tokens/Null-Gelb (`#1283`) sowie entfernte `prefers-reduced-motion`-/Fallback-/`!important`-/`rem`-Reste (`#1237`, `#1260`).
- **Prüfung & Fail-Closed-Stummschaltung (`#1185`, `#1189`, `#1213`, `#1238`):** Fail-Closed Probeprüfungs-Stummschaltung in `TutorKasten`, `LernServer` und 7 KI-Commands inkl. Live-Sitzungs-Stopp (`#1213`, `#1238`), gehärtetes `PruefWhiteboard` (`#1185`) und erhaltene mündliche Antwort bei KI-Fehler (`#1189`).
- **Audio, Sprache & Gemini Live (`#1177`, `#1184`, `#1194`, `#1264`, `#1282`):** Gemini-Live `toolCallCancellation`/Kontext/Fachgrenze (`#1177`), sofort wirksamer Gerätewechsel und `pactl`-Drossel (`#1194`), `ohne_konsole` für `parec`/`pactl` unter Linux (saubere System-Bibliothekspfade im AppImage, `#1264`), gesprochenes „Stopp“, BG2-Vorlesen und Zug-Trennung (`#1184`) sowie bereinigter Gemini-Transcribe-Stub (`#1282`).
- **Whiteboard, Tutor, MCP & Notizen (`#1182`, `#1183`, `#1186`, `#1188`, `#1190`, `#1192`, `#1193`, `#1196`, `#1197`, `#1202`, `#1203`, `#1205`, `#1206`, `#1208`, `#1209`, `#1212`, `#1214`, `#1218`, `#1221`, `#1228`, `#1229`, `#1236`, `#1239`, `#1263`, `#1271`, `#1273`, `#1274`, `#1278`):** Aktiver Brett-Zustand bei Löschen/Umbenennen (`#1182`), `PunkteLeiste`/Von-vorn (`#1183`), Lösungsblatt-Export (`#1186`), `GefuehrtSteuerung`-Guard (`#1188`), Live-Blick-Schutz (`#1190`), `bauen.rs`-Abbruch (`#1192`), Plan-Wizard-Fallback (`#1193`), Stream-Kanal (`#1196`), PDF-Ausschnitt-Cache (`#1197`), Canvas-Freigabe (`#1202`), Retry/Escape in Fehleransichten (`#1203`), kanonische PDF-Quelle (`#1205`), `notizSpeicher`-Retry (`#1206`), Theorie-Nachbau (`#1208`), Einstiegsweg-Invarianz (`#1209`), No-Spoiler-Schutz (`#1212`), Explorer-Konfliktbanner (`#1214`), Matrix-Sub-Boxen (`#1218`), `knotenZiel` einmalig konsumieren (`#1221`), Matrix-Invarianten & `aendere`-Guard (`#1228`), `bau-fehler`-Listener (`#1229`), `chat_formel` auf `lege_block` (`#1236`), geschützter `ProbeRahmen` (`#1239`), Profilklassen in `TutorKasten::holen` (`#1263`), einheitliches `zeige_tafel`-Inline-Routing (`#1271`), Lektions-/Übungs-Reload/Vision/Cancel (`#1273`), PDF-Quellen-Validierung & Grounding (`#1274`) sowie sofort aktualisierte Notiz-Kachel nach Tutor-Bearbeitung (`#1278`).
- **Sicherheit, Plattform, Windows, LaTeX & Stabilität (`#1187`, `#1191`, `#1195`, `#1198`, `#1199`, `#1200`, `#1204`, `#1216`, `#1217`, `#1244`, `#1246`, `#1251`, `#1257`):** DNS-Rebinding-/SSRF-Schutz mit IP-Pinning (`#1199`), Windows-Pfad-/Papierkorb-Fix (`#1246`), Windows-Verbatim-Präfix im LaTeX-Compiler (`#1200`), 16-MB-Thread-Stack für lokale Whisper-Transkription (`#1191`), Rollback-Fallback `vorigeUrl` auf `Oisela/brainfog` (`#1244`), ehrliche Modell-Aktualisierung offline (`#1198`), geteilter Lock für `UpdateKnopf` (`#1217`), globales Log-Cache-Bytebudget (`#1216`), Budget-Drop-Guard (`#1187`), `devFrameCsp` (`#1251`), `abfrage`-Validierung (`#1257`), LaTeX-Speichern beim Schließen (`#1195`) und deterministisches Ordner-Umschalten bei Groß-/Kleinschreibung (`#1204`).
- **Tests / Canary (`#1230`, `#1233`):** M1/H1 Tool-Loop-Canaries samt Matrix-Validierung (`#1230`) sowie Canary A2 (`plan::vorbereiten`) und B2 (`lern-mcp` stdio) (`#1233`).

## v0.8.89 (29. Dezember 2026)

Sammel-Release mit automatischer Modell-Aktualisierung und lokalem Cache, 2-Wege-Feedback-Werkzeugen im MCP-Server, Cortex-Prioritäten direkt im Datei-Explorer, kopierbarer Live-Aktivität samt Code-vs.-KI-Token-Anzeige, oben anpinnbaren Zeilen und Formeln in PDFs, Sync-Status-Button in der Kopfzeile samt Rückmeldung-Häkchen im Feedback-Dialog, Mini-Browser-Adressleiste und Verlauf in Web-Kacheln, Kurz-Erklärungen für den Abdecken-Modus, atomarer Vault-Persistenz für Schreibblätter, deutlich flüssigerem Whiteboard sowie allen Audit-Korrekturen zu Stummer-Tutor-Sperre, Claude-Abo/Windows-CLI, Probeprüfung, Sync v2 (Binärkonflikte, ETag-CAS, Auto-Sync-Scheduler), IPC-Pfadschutz, Podcast-Export, Geister-Audio/Übungs-Resume, Endlos-Retry, ErrorBoundary, `pdf.js`-WASM-CSP, SymPy unter Windows und Lernstand-Konsistenz (Linux und Windows). Enthält alle 31 PRs seit `v0.8.88` (`#1141`–`#1171`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Automatische Modell-Aktualisierung mit Cache (`#1141`):** `crates/lern-ki-http/src/modellliste.rs`, `crates/lern-core/src/verbindungen/modellcache.rs`, `app/src-tauri/src/verbindungen.rs`, `abo_motor.rs`, `tutor.rs`, `lib.rs`, `app/src/tutor/VerbindungenEinstellung.tsx`, `ModellAuswahl.tsx`, `verbindungen.ts` und `docs/format/verbindungen.md` rufen verfügbare Chat-Modelle eingerichteter Anbieter (Anthropic, OpenAI, Gemini, OpenRouter) über deren offizielle Listen-Endpunkte ab, cachen sie ohne Schlüssel mit 24-h-TTL in `modelle-cache.json`, führen eingebaute und Live-Modelle für Auswahl, geführten Tutor und Claude-Abo zusammen und ergänzen unter Einstellungen › Verbindungen & MCP den Knopf „Modelle aktualisieren“ samt Katalog-Vorschlägen für OpenRouter.
- **Zeile oder Formel-Ausschnitt in PDFs oben anpinnen (`#1149`):** `app/src/ansichten/PdfFenster.tsx`, `app/src/pdf/PdfPin.tsx`, `pdf-pin.css` und `app/src/tutor/PdfLeiste.tsx` erlauben im PDF-Viewer und in der PDF-Leiste das Fixieren einer markierten Textzeile oder eines aufgezogenen Formel-Ausschnitts am oberen Rand beim Weiterscrollen (mit relativer Höhenbegrenzung `min(28vh, 38%)`, sauberem `Escape`-Abbruch unter Beachtung offener Dialoge/Vollbild und automatischer Verwerfung bei kürzerem Neuladen).
- **Sync-Button mit Status in der Kopfzeile und Rückmeldung-Häkchen im Feedback-Dialog (`#1150`):** `app/src/layout/SyncZeichen.tsx`, `layout.css`, `app/src/feedback/FeedbackOverlay.tsx`, `app/src/api.ts`, `app/src-tauri/src/lib.rs`, `crates/lern-core/src/feedback.rs`, `crates/lern-mcp/src/rueckweg.rs`, `server.rs`, `typen/FeedbackEintrag.ts` und `docs/format/feedback.md` ergänzen einen statusfarbigen Sync-Knopf in der Kopfzeile (direkter Abgleich, sichtbare Fehleranzeige auch bei abgeschaltetem Auto-Sync, Konflikt-Dialog-Sprung bei Sync-v2-Konflikten) sowie das optionale Häkchen „Antwort / A/B/C-Vorschau von Main gewünscht“ (`rueckmeldung_gewuenscht`) im Feedback-Dialog inkl. MCP-Weitergabe.
- **Cortex-Priorität im Datei-Explorer anzeigen und per Rechtsklick ändern (`#1144`):** `app/src-tauri/src/dateien.rs`, `app/src/explorer/Explorer.tsx`, `api.ts` und `explorer.css` zeigen die bestehende Quellen-Rangfolge (`Prio 1 · Haupt`, `Prio 2`, …) kompakt an PDFs im Datei-Explorer an und erlauben das Verschieben der Priorität per Rechtsklick unter Wahrung von Vorschlägen und Einrichtungs-Zuständen.
- **Live-Aktivität kopierbar und KI-Tokens vs. lokalen Code anzeigen (`#1146`):** `app/src/brett/LektionFenster.tsx`, `UebungFenster.tsx`, `fortschritt.ts`, `lektion.css`, `lektion.ts`, `uebung.ts`, `app/src-tauri/src/tutor.rs`, `tutor_frei.rs` und `abo_motor.rs` ergänzen im Live-Aktivitäts-Protokoll von Lektions- und Übungsvorbereitung einen „Kopieren“-Knopf, kennzeichnen jeden Schritt transparent als „Code · 0 Tokens“ oder „KI · X Tokens (In / Out)“ aus echten API-/Abo-Zählern und zeigen eine kompakte Token-Summen-Übersicht.
- **2-Wege-Feedback-Werkzeuge im MCP-Server (`#1142`):** `crates/lern-mcp/src/rueckweg.rs`, `server.rs`, `tutor.rs`, `crates/lern-core/src/feedback_thread.rs`, `bruecke.rs` und `docs/MCP.md` ergänzen die MCP-Werkzeuge `feedback_vorschau`, `feedback_rueckfrage` und `feedback_thread_lesen` samt Kernprüfung im Trockenlauf und `GESCHUETZT`-Grenzen.
- **Whiteboard-Ruckler und Re-Render-Kaskaden beim Pan/Zoom und Feedback behoben (`#1145`):** `app/src/brett/BrettFlaeche.tsx`, `kacheln/Erklaer.tsx`, `app/src/feedback/FeedbackSymbol.tsx` und `MarkierEbene.tsx` serialisieren verdeckte Erklärkachel-Proben in `ProbeLaeufer` (höchstens ein Frame gleichzeitig, 10-s-Timeout ab Mount, neueste Bitte zuerst), stabilisieren sichtbare Kacheln, Kisten-Vergleiche und Observer in `BrettFlaeche`, überspringen unnötige Selection-/Layout-Abfragen bei offenem Feedback-Dialog und bündeln das Ziehen in `MarkierEbene` per `requestAnimationFrame`.
- **Web-Kachel mit Adressleiste/Verlauf und ehrliche Neu-Starten-Hinweise (`#1147`):** `app/src/brett/kacheln/Web.tsx`, `web.css`, `app/src/layout/Statusleiste.tsx`, `app/src/applet/AppletRahmen.tsx` und `app/src/brett/UebungFenster.tsx` ergänzen in Web-Kacheln Zurück/Vorwärts, Neu laden und Adress-/Suchzeile mit persistentem Kachel-Verlauf (auch über Viewport-Culling hinweg) und URL-gebundenem Ausschnitt-Rücksprung, während Suchbegriffe weiter im Systembrowser öffnen; `Statusleiste` nennt den Replay ehrlich „Nochmal abspielen“ und ergänzt eindeutige Tooltips für Kachel-Neustart vs. Vorbereitungs-Abbruch.
- **Doppelte Brett-Steuerung bereinigt und Kurz-Erklärungen für Abdecken ergänzt (`#1148`):** `app/src/brett/BrettFlaeche.tsx`, `PunkteLeiste.tsx`, `abdecken/AbdeckModus.tsx`, `uebung.platz.tsx`, `brett.css`, `lektion.css` und `app/src/tutor/tutor-seite.css` entfernen doppelte Steuerungen und ergänzen direkt neben „Abdecken“ ein geschütztes Hilfe-Popover mit kurzer Erklärung zu Aufdecken, „Gewusst“ (`G`), „Nochmal“ (`N`) und „Nur Nochmal“.

### Behoben
- **Schreibblätter atomar im Vault statt in `localStorage` persistiert (`#1163`):** `app/src-tauri/src/schreibblatt.rs`, `lib.rs`, `app/src/App.tsx`, `app/src/brett/stift/seiten.ts`, `SchreibLeinwand.tsx`, `index.ts`, `kacheln/Loesungsblatt.tsx` und `docs/FORMAT.md` speichern Handschrift-Schreibblätter pro `blattId` atomar als JSON unter `schreibblaetter/` im Vault (mit strikter `blattId`-Validierung, Symlink-Schutz, `spawn_blocking`, geordneten Schreibketten und Merge bei parallelem Laden), migrieren bestehende `localStorage`-Blätter einmalig verlustfrei und behalten einen Vault-gescopeten Browser-/Test-Fallback.
- **Sync v2: Binärkonflikte verlustfrei, strenge ETag-CAS-Prüfung und Auto-Sync-Scheduler (`#1152`, `#1153`, `#1164`):** `app/src-tauri/src/sync_v2.rs`, `crates/lern-core/src/sync_v2/abgleich.rs`, `crates/lern-ki-http/src/sync_transport.rs`, `app/src/App.tsx`, `app/src/layout/SyncZeichen.tsx` und `app/src/sync/` (`KonfliktDialog.tsx`, `SyncAssistent.tsx`, `SyncPopover.tsx`, `SyncEinstellungen.tsx`, `store.ts`, `befehle.ts`) lösen beidseitige Binärkonflikte (PDF, PNG, Audio) verlustfrei auf Byte-Ebene inkl. E2E-Entschlüsselung (`#1152`), lehnen fehlende oder leere `ETag`-Header bei S3 und WebDAV als Transportfehler ohne bedingungsloses `PUT` ab (`#1153`), binden den periodischen Auto-Sync-Scheduler zentral beim App-Start ein (mit Pause bei Fehlern statt Keychain-Prompt-Schleife), schützen E2E-Schlüssel beim Rollback, vermeiden OS-Keychain-Zugriffe bei `SyncV2Ziel::Aus` und halten `git_lauf` konsistent außerhalb von Keychain-Laden und Binär-Download (`#1164`).
- **Stummer-Tutor-Sperre zentral durchgesetzt (`#1151`):** `app/src-tauri/src/tutor_frei.rs`, `live.rs`, `plan_seite.rs` und `pruefung.rs` erzwingen die Stummer-Tutor-Sperre zentral an allen Einstiegen einschließlich Live-Modus, Plan-Seite und `muendlich_ki_zug`.
- **Claude-Abo & `lern-mcp`: Child-Race, Windows-CLI, `--offene-datei` und Prompt-Cache (`#1156`):** `app/src-tauri/src/abo_motor.rs`, `tutor_frei.rs` und `crates/lern-mcp/src/main.rs` verwalten laufende Kindprozesse per monotoner `lauf_id` mit RAII-Cleanup (`LaufGuard`) und instanzlokalem Abbruch-Flag, finden `claude.exe`/`claude.cmd` unter Windows in `PATH`, `USERPROFILE/.local/bin`, `USERPROFILE/.claude/local` und `APPDATA/npm`, reichen `--offene-datei` an `lern-mcp` durch und stabilisieren den System-Prompt gegen unnötige Cache-Brüche.
- **Schriftliche Probeprüfung freigeschaltet und mündliche auf `MuendlichDialog` umgestellt (`#1157`):** `app/src/pruefung/ProbeStartDialog.tsx`, `MuendlichDialog.tsx` und `MuendlichStart.tsx` laden verfügbare Altprüfungen automatisch mit Auswahl-Dropdown, schalten den mündlichen Pfad auf den produktiven `MuendlichDialog` um und kapseln `PruefWhiteboard` in `<Dialog schleier={false}>` inkl. `onAufgabeZerlegen`-Sprung zum Tutor.
- **Geister-Audio, Übungs-Resume, `plan.lies`-Race und Listener-Leaks behoben (`#1158`):** `app/src/brett/BrettAbspielen.tsx`, `lektion.ts` und `chat.ts` löschen Pausenzustände beim Verlassen des Bretts, setzen `punkt` beim Übungs-Resume korrekt zurück, sichern `lektionImChat` und `plan.lies` per Generationszähler ab, registrieren `keydown` einmalig mit `obersterDialog()`-Guard und bereinigen `AbortSignal`-Listener in `spricht()`.
- **Endlose LLM-Retry-Schleife in `ketteStore` gestoppt (`#1154`):** `app/src/brett/uebung-kette.ts` fragt den nächsten Schritt in `nachRunde()` nur noch bei neuem Urteil und ohne anstehenden Fehler an und fängt Ausnahmen in `frage()` rundensicher ab.
- **IPC-Pfadschutz für `dateien_hineinlegen` und nativer Rust-Save-Dialog für `podcast_exportieren` (`#1162`):** `app/src-tauri/src/dateien.rs`, `lib.rs`, `podcast.rs`, `app/src/podcast/PodcastPlayer.tsx` und `api.ts` begrenzen `dateien_hineinlegen` auf über `AbwurfPfade` (auf 1024 Einträge für Massen-Drops angehoben) bzw. Vault-Zugehörigkeit freigegebene Pfade, verlagern den `.wav`-Speicherdialog für Podcasts nach Rust (inkl. Prüfung der `.wav`-Quelle und Schutz gegen stilles Überschreiben) und entfernen totes `.mp3`-Export-UI.
- **Produktive `ErrorBoundary`, Boot-Fallback und Claude-Banner ohne Shell-Unmount (`#1155`):** `app/src/layout/FehlerGrenze.tsx`, `layout.css`, `app/src/App.tsx` und `app/src/main.tsx` schützen Haupt-App, einzelne Ansichten (mit „Zurück zu Home“ und „Neu laden“) sowie Nebenfenster über `FehlerGrenze`, zeigen Startfehler sicher über reine DOM-APIs an und navigieren beim Claude-verbinden-Banner zu `#einstellungen/verbindungen` ohne die Shell auszuhängen.
- **Tutor-Panel beim Übungsstart aufklappen und stabile „Zum Tutor“-Kamera (`#1143`):** `app/src/tutor/frei/HansLeiste.tsx` und `app/src/brett/BrettFlaeche.tsx` klappen die Tutor-Spalte einmal je geöffneter Übung/Lektion auf und halten das Fahrziel von „Zum Tutor“ / „Zum Schritt (Z)“ samt ruhigem Akzentrahmen auch bei Größenänderungen stabil.
- **Abo-Verbindungen nicht mehr durch API-Budget gesperrt (`#1165`):** `app/src-tauri/src/tutor.rs`, `verbindungen.rs` und `crates/lern-ki-http/src/panel.rs` überspringen die API-Budgetprüfung für Flatrate-Abos (`Verbindung::kostet() == false`) in `tutor_stand`, `korrektur_stand`, `ki_probe_stand` und `TutorPanel::stand_fuer`.
- **`lern-agent` Assembler, `vorbereiten_zug`-Optionen und bereinigter Didaktik-Text (`#1161`, `#1166`):** `crates/lern-agent/src/lib.rs`, `crates/lern-ki-http/src/frei.rs`, `gemini_live.rs`, `lib.rs`, `app/src-tauri/src/tutor_frei.rs`, `abo_motor.rs` und `live/gemini.rs` liefern bei gepufferten Zügen den bereinigten Didaktik-Text (`bericht.bereinigter_text`) aus (`#1161`) und verdrahten `vorbereiten_zug_mit_optionen`, `GeminiLive::verbinde_mit_zusatz` sowie den gemeinsamen `assembler_system_zusatz` (G2/G3/ACE/Top-3-Routing) für API, Claude-Abo und Gemini Live (`#1166`).
- **Tauri-Command `cortex_auffrischen` und `pdf.js`-WASM-CSP (`#1159`, `#1160`):** `app/src-tauri/src/dateien.rs`, `lib.rs`, `app/src/explorer/api.ts` und `app/src/cortex/steckbrief.ts` ergänzen und verdrahten den fehlenden Tauri-Command `cortex_auffrischen` (`#1159`); `app/src-tauri/tauri.conf.json` und `tauri.linux.conf.json` geben `'wasm-unsafe-eval'` in `script-src` und `'self'` in `connect-src` im Hauptfenster für gebündelte `pdf.js`-WASM-Bilddecoder frei (`#1160`).
- **Lernstand, Übungen und abgeschlossene Pläne konsistent (`#1167`, `#1168`, `#1169`, `#1170`):** `crates/lern-core/src/uebungsstand.rs` und `typen/UebungStand.ts` werten gezeigte Lösungen pro `(plan, schritt, teil)` statt dauerhaft auf `Spur` (`#1167`), `crates/lern-core/src/bretter/uebung/blatt.rs` findet offene Übungen auch bei gelöschtem oder abgeschlossenem neuerem Brett (`#1168`), `crates/lern-core/src/plan/fortschritt.rs` berücksichtigt ein Lernstand-Zurücksetzen in `Belege::laden` (`#1169`), und `app/src/brett/planOrt.ts` sowie `app/src/buehne/Buehne.tsx` behandeln abgeschlossene Lektionen/Übungen (`fertig`) nicht mehr als aktiv (`#1170`).
- **SymPy-Schrittprüfung unter Windows über `py -3` / `python` (`#1171`):** `crates/lern-core/src/schrittpruefung/stufe2.rs` prüft plattformspezifische Python-Kandidaten (Windows: `py -3`, `python`, `python3`; Unix: `python3`, `python`) und überspringt Microsoft-Store-Stubs (`Exit 9009`).

## v0.8.88 (28. Dezember 2026)

Sammel-Release mit einheitlicher, nach Abo/API und Verbindung gruppierter Modellliste überall in der App, eigener OpenRouter-Modellliste ohne globale Nummerierung, abschaltbarem automatischem Ausweichen (Fallback) samt Pointer-Drag-and-Drop und erhaltenem Verlauf beim Verbindungswechsel, kompakter API-Verbrauchsanzeige in der Kopfzeile, Schreib-Coach in Notizen und Whiteboard-Menü samt wählbarer Gründlichkeit, verschieb-, größenverstell- und minimierbaren LaTeX-Bereichen, Link-Vorschlägen und Suchmaschine für Web-Kacheln, `[[`-Wikilink-Autovervollständigung im Tutor-Eingabefeld, fehlertoleranten PDF-Ausschnitten mit Seitenprüfung auf dem Whiteboard, nativem Audio-Ausgabe-Wächter bei Kopfhörer-Trennung samt klaren aktiven Symbol-Schaltern, sichtbarer Web-Kachel-URL-Eingabe sowie 6-Spalten-Grid für Verbindungszeilen (Linux und Windows). Enthält alle 13 PRs seit `v0.8.87` (`#1127`–`#1139`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Einheitliche, nach Verbindung gruppierte Modellliste überall (`#1136`):** `app/src/tutor/ModellAuswahl.tsx`, `TutorModelle.tsx`, `VerbindungenEinstellung.tsx`, `frei/modellwahl.platz.tsx`, `gefuehrt/MitTutor.tsx`, `Sitzung.tsx`, `api.ts`, `steuerung.ts`, die Werkstatt-Tabs (`AbTrainingTab.tsx`, `AssemblerTab.tsx`, `ModellBenchmarkBereich.tsx`), `app/src-tauri/src/tutor.rs`, `verbindungen.rs`, `crates/lern-core/src/gefuehrt.rs` (`eintrag.rs`, `frei.rs`, `uebung.rs`) sowie `typen/TutorAnsicht.ts` und `docs/format/tutor.md` bündeln alle Modell-Auswahlen über `ModellAuswahl` (gruppiert nach Abo / API → Verbindung mit Anbieter → Modell, inkl. eigener OpenRouter-Modelle und gesperrter veralteter Legacy-IDs). Der geführte Tutor speichert die gewählte Verbindung je Sitzung (`Start.verbindung` / `tutor_start`), prüft Bereitschaft und Budget dafür ohne stillen Fallback auf eine andere Verbindung und erhält die letzte Einstiegswahl beim Löschen oder Neu-Starten.
- **Eigene OpenRouter-Modellliste ohne Nummerierung (`#1133`):** `crates/lern-core/src/verbindungen.rs`, `crates/lern-ki-http/src/openai.rs`, `app/src-tauri/src/ab_training.rs`, `dateien.rs`, `tutor.rs`, `tutor_frei.rs`, `verbindungen.rs`, `app/src/tutor/VerbindungenEinstellung.tsx`, `TutorModelle.tsx`, `verbindungen.ts`, `app/src/ansichten/einstellungen.css` und `docs/format/verbindungen.md` ergänzen das optionale Feld `modelle.auswahl` für OpenRouter-Verbindungen. Nur selbst eingetragene `provider/model`-IDs (inkl. empfohlener Presets per Klick) erscheinen in der Auswahl; neue OpenRouter-Verbindungen starten ohne globale Nummerierung und sichern beim Umschalten bestehende Legacy-Modelle in `modelle.auswahl`.
- **Automatisches Ausweichen (Fallback) abschaltbar (`#1129`):** `crates/lern-core/src/limit.rs`, `verbindungen.rs`, `app/src-tauri/src/tutor_frei.rs`, `verbindungen.rs`, `app/src/einstellungen/FallbackEinstellung.tsx`, `app/src/tutor/verbindungen.ts` und `docs/format/verbindungen.md` führen das optionale Feld `fallback.aktiv` (Standard `true`) mit dem Schalter „Automatisches Ausweichen“ unter Einstellungen › Verbindungen & MCP ein. Ist es ausgeschaltet, weichen Kern und Tauri-App nicht auf andere Verbindungen aus, setzen keine Sperre und melden direkt den Fehler der gewählten Verbindung; bestehende Fallback-Einstellungen bleiben im Speicher erhalten.
- **Fallback-Reihenfolge per Drag-and-Drop und Verlauf beim Verbindungswechsel (`#1131`):** `app/src/einstellungen/FallbackEinstellung.tsx`, `zuordnung.css`, `app/src/tutor/frei/steuerung.ts`, `app/src-tauri/src/tutor_frei.rs` sowie `crates/lern-core/src/limit.rs` und `verbindungen.rs` ergänzen einen Pointer-basierten Zieh-Griff (kompatibel mit Tauri/WebView2, inkl. `Escape`/Abbruch und erhaltenen Hoch-/Runter-Knöpfen) mit sauberem Zeilenumbruch langer Verbindungsnamen. Zudem behält `steuerung.ts` `chat_id`, Verlauf und Meldungen beim Verbindungswechsel, falls `stand()` vorübergehend fehlschlägt, während das Löschen des aktiven Chats über `frisch()` sauber leert.
- **Kompakte API-Verbrauchsanzeige in der Kopfzeile (`#1135`):** `app/src/layout/ApiVerbrauchBadge.tsx`, `apiVerbrauch.ts`, `api-verbrauch.css`, `Kopfzeile.tsx`, `app/src-tauri/src/lib.rs`, `tutor.rs`, `crates/lern-core/src/ki.rs` und `typen/ApiVerbrauch.ts` zeigen den API-Verbrauch samt Budget-Status (`normal`, `knapp`, `voll`) kompakt in der Kopfzeile an. Ein Klick öffnet ein portaliertes Detail-Popover (Heute, Dieser Monat, Gesamt, ggf. Stimme, Budget-Balken, Aufschlüsselung nach Verbindung und Direktlink zu „Verbindungen & Budget“).
- **Schreib-Coach in Notizen, Whiteboard-Menü und wählbare Gründlichkeit (`#1134`):** `app/src/schreiben/CoachZeile.tsx`, `stufe.ts`, `coach.ts`, `api.ts`, `schreiben.css`, `app/src/notizen/Seite.tsx`, `app/src/explorer/MdDatei.tsx`, `app/src/brett/BrettFlaeche.tsx`, `brett.css`, `kacheln/notiz.css`, `app/src/einstellungen/SeiteSchreiben.tsx`, `lokalZuruecksetzen.ts`, `app/src/tutor/tutor-seite.css`, `app/src-tauri/src/schreiben.rs` und `scripts/ui-pruefe.grenzen` ergänzen das per Portal eingeblendete `CoachEinstellungsMenue` (mit Fokusführung, `Gründlichkeit`: „Sanft“, „Ausgewogen“, „Gründlich“, sowie „Standard beim Öffnen“), schalten den Schreib-Coach in Notizen und pro Whiteboard über das Menü frei, setzen die Qualitäts-Zwischenspeicher beim Wechsel sauber zurück und stimmen die kompakte Kachel-Darstellung ab.
- **LaTeX-Bereiche verschiebbar, in der Größe anpassbar und minimierbar (`#1132`):** `app/src/schreiben/latex/LatexArbeitsflaeche.tsx`, `LatexKonsole.tsx`, `panelLayout.ts` und `latex.css` machen Gliederung, Editor, PDF-Vorschau und Konsole per Drag-and-Drop (eigener MIME-Typ `application/x-latex-panel`, damit CodeMirror keinen Text einfügt) und Pfeilknöpfen verschiebbar, per Trennlinie in der Größe anpassbar und minimier- bzw. wiederherstellbar. Auf schmalen Ansichten wird der minimierte Zustand nicht dauerhaft überschrieben, und `.latex-vorschau.mit-viewer` schließt den PDF-Kopf bündig bis zum Rand ab.
- **Link-Vorschläge und Suchmaschine für Web-Kacheln (`#1130`):** `app/src/brett/WebEingabe.tsx`, `webSuche.ts`, `BrettFlaeche.tsx`, `flaeche.css`, `flaeche.ts`, `app/src/einstellungen/SuchmaschineEinstellung.tsx`, `suchmaschine.ts`, `seiten.ts` und `app/src/ansichten/Einstellungen.tsx` schlagen in Web-Kacheln vorhandene Links (inkl. balancierter Klammern in URLs) vor und öffnen Suchbegriffe (inkl. Doppelpunkt-Ausdrücken ohne unsicheres Schema) über die unter Einstellungen › Darstellung gewählte Suchmaschine im Systembrowser.
- **`[[`-Wikilink-Autovervollständigung im Tutor-Eingabefeld (`#1128`):** `app/src/tutor/frei/HansLeiste.tsx`, `hans-leiste.css`, `app/src/brett/flaeche.ts`, `app/src/explorer/MdDatei.tsx` und `app/src/notizen/verweise.ts` binden die bestehende `[[`-Verweis-Vervollständigung für Vault-Dateien und Notizen direkt ins Tutor-Eingabefeld ein (mit gekürzten langen Pfaden, `Shift+Tab`-Schutz, erneutem Laden nach Fehlversuch und Zurücksetzen beim Absenden).
- **Fehlertolerante PDF-Ausschnitte mit Seitenprüfung auf dem Whiteboard (`#1138`):** `crates/lern-core/src/bretter.rs`, `bretter/platz.rs`, `pdf.rs`, `pdf_notizen.rs`, `skills/brett.rs`, `skills/lernstunde.md`, `skills/whiteboard.md` und `crates/lern-mcp/src/bretter.rs` erweitern `ausschnitt`-Kacheln um optionale Standardwerte (ganze Seite ohne `bereich`, `[x,y,b,h]`-Listenform, Dateiname und Seite als Bildunterschrift), berechnen fehlende Maße aus `/CropBox`, `/MediaBox` und `/Rotate` (Hochformat als `1×2` ohne Abschneiden), prüfen die Seitenzahl vorab mit `lopdf` (0 Seiten als Fehler für `pdf.js`-Fallback) und halten den vollständigen Kachel-Vorlagen-Hinweis in `whiteboard.md` erhalten.

### Behoben
- **Audio-Ausgabe-Wächter bei Kopfhörer-Trennung und klare aktive Symbol-Schalter (`#1127`):** `app/src-tauri/src/geraete.rs`, `lib.rs`, `live.rs`, `app/src/sprache/leiste.ts`, `LeisteKnoepfe.tsx`, `sprache.css`, `app/src/tutor/frei/hans-leiste.css` und `tutor.css` überwachen den aktiven bzw. Standard-Ausgang nativ (unter Linux über `pactl list short sinks` / `pactl get-default-sink` mit `cpal`-Fallback), tolerieren frisch eingesteckte Geräte über 10 Takte (~5 s), schalten laufende Sprach-/Live-Ausgabe bei Trennung sofort stumm und melden `ausgabe-getrennt` an die App. Zudem sind aktive Symbol-Schalter in Sprach- und Tutor-Leiste klarer hervorgehoben.
- **Web-Kachel-URL-Eingabe aus `.brett-eigen` gelöst (`#1137`):** `app/src/brett/WebEingabe.tsx` entfernt die Klasse `brett-eigen` vom `<input>`, damit `position: absolute` aus `brett.css` im Produktions-Bundle nicht mehr `.brett-web-feld` überschreibt und Vorschläge oder Fehlermeldungen überdeckt.
- **6-Spalten-Grid für Verbindungszeilen und rechtsbündige Status-Marken (`#1139`):** `app/src/ansichten/einstellungen.css` erweitert `button.vzeile` am Desktop auf 6 Spalten, verankert `.vzeile > .vzeile-marken` rechtsbündig und erlaubt Umbrüche in Textzellen (`min-width: 0; overflow-wrap: anywhere`), sodass Zeilen mit Verbrauchsanzeige einzeilig bleiben und nicht überlaufen.

## v0.8.87 (28. Dezember 2026)

Sammel-Release mit OpenRouter-Schlüssel-Test vor dem Anlegen in den Verbindungen, sofort sichtbaren neuen und umbenannten `.md`-Notizen, sauberer Fehler- und Timer-Behandlung im Live-Kette-Modus, schnelleren Whiteboard-Notiz-Kacheln ohne blockierenden Vault-Scan, ergänzten Hover-Tooltips in Statusleiste und Tutor-Bereich, symmetrisch ausgerichteten Zuordnungs-Zeilen in den Einstellungen, synchronen Whiteboard-Zeigern für Tutor-Erklärungen samt Didaktik-Prüfstand, vereinheitlichten Tastatur-Einstellungen samt Editor-Schutz, animierten Vorschauen und Medien-Fallback im Was-ist-neu-Pop-up, exakter `1/5`-Pausenbeschriftung im Fokus-Modus sowie symmetrisch ausgerichtetem Whiteboard-Kopf und Fokusrahmen (Linux und Windows). Enthält alle 10 PRs seit `v0.8.86` (`#1115`, `#1117`–`#1125`) und trägt `#1114` nach, der bereits mit `v0.8.86` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **OpenRouter-Schlüssel in Verbindungen vor dem Anlegen testen (`#1114`):** `app/src-tauri/src/verbindungen.rs`, `lib.rs`, `app/src/tutor/verbindungen.ts`, `VerbindungTesten.tsx` und `VerbindungenEinstellung.tsx` ergänzen `verbindung_key_testen` (`keyTesten`), um einen ungespeicherten OpenRouter-Schlüssel im Anlegen-Formular ohne Ablegen oder Protokollieren direkt vor dem Anlegen zu prüfen (inkl. sauberer `resetKey`- und Abbruch-Behandlung bei laufendem Test).
- **Tutor zeigt Erklärungen synchron auf dem Whiteboard und prüft sie (`#1121`):** `crates/lern-core/src/bretter/chat_formel.rs`, `app/src-tauri/src/tutor_frei.rs`, `live/gemini.rs`, `app/src/brett/BrettAbspielen.tsx`, `crates/lern-core/src/tutor_eval/lektion_pruefstand.rs` sowie `skills.rs`, `skills/frei.md` und `skills/whiteboard.md` setzen bei automatisch aufgelegten Formelkacheln im Text- und Live-Modus bis zu zwei orangefarbene `zeigen`-Zeiger (außer bei offenen Fragen, eigenen `wb_block`-Schritten oder laufenden Lektionsblöcken), verhindern vorzeitiges `WEITER_BLOCK` bei reinen Zeiger-Blöcken, prüfen rein verbale Erklärzüge per `K08Whiteboard` und verankern die Regel „Zeigen statt nur reden“ in den Prompts.
- **Whiteboard-Notiz-Kacheln ohne blockierenden Vault-Scan und mit Cache (`#1118`):** `app/src/brett/BrettFlaeche.tsx`, `flaeche.ts`, `kacheln/Notiz.tsx`, `app/src/notizen/SeitenEditor.tsx` und `crates/lern-core/src/dateien.rs` laden Notiz-Kacheln ohne blockierenden Vault-Scan über einen Zwischenspeicher, führen den Bildlader im Editor nach und schließen fehlende Kacheldateien vom Cache aus.
- **Animierte Vorschau und Medien-Fallback im Was-ist-neu-Pop-up (`#1123`):** `app/src/neu/NeuPopup.tsx`, `NeuVorschauSvg.tsx`, `neu.css`, `neuigkeiten.ts` und `neuigkeiten.json` ergänzen den Grafik-Typ `"dokument"`, liefern animierte, theme-taugliche Vector-Vorschauen für alle sechs Grafik-Typen (komplett auch unter `data-anim="aus"`), leiten fehlende `grafik`-Felder aus `ziel` ab (ohne explizites `"allgemein"` zu überschreiben) und fallen bei fehlgeschlagenen Medienbildern sowie pausierten GIFs sauber auf `NeuVorschauSvg` zurück.

### Behoben
- **Neue und umbenannte `.md`-Notizen sofort in Dateiliste und Auswahl (`#1115`):** `app/src/brett/BrettFlaeche.tsx`, `app/src/explorer/Explorer.tsx` und `app/src/tutor/PdfSuche.tsx` lösen nach Datei-Mutationen (inkl. Mehrfach-Abwurf) zuverlässig `DATEIEN_GEAENDERT` aus, leeren den `zuletzt`- und Baum-Cache und aktualisieren Dateiliste und Auswahl live (ohne die initiale Auto-Auswahl bei einzelnem PDF zu blockieren oder Fehler bei bereits sichtbarer Liste einzublenden).
- **TTS-Fehler und Quittungs-Timer im Live-Kette-Modus (`#1117`):** `app/src/sprache/live.ts`, `leiste.ts`, `app/src/tutor/frei/HansLeiste.tsx` und `steuerung.ts` melden ElevenLabs-TTS-Fehler einmal je Ursache (mit Epochenschutz und Reset bei Erholung), beenden abgelaufene Quittungs-Timer bei Zugende, Fehler oder Abbruch, melden abgelehnte Sprachzüge (auch beim Blattlesen) per `verwerfeTurn()` zurück, geben dabei nur eine selbst gesetzte Whiteboard-Pause frei und erhalten BG2-Ansagen sowie die `seitMs`-Messung am Zugende.
- **Fehlende Hover-Tooltips in Statusleiste und Tutor-Bereich (`#1119`):** `app/src/layout/Statusleiste.tsx`, zahlreiche Steuerelemente und Startkarten-Knöpfe unter `app/src/tutor/**` sowie `app/src/design/tooltips.test.ts` ergänzen knappe deutschsprachige `title`-Attribute (inkl. Tastenkürzel, wo vorhanden).
- **Zuordnungs-Zeilen in den Einstellungen symmetrisch ausgerichtet (`#1120`):** `app/src/einstellungen/FallbackEinstellung.tsx` und `zuordnung.css` richten `section[data-testid="zuordnung"]` unter Einstellungen › Verbindungen mit einheitlichem Raster, `select`-Höhen und -Breiten (`--knopf-h`, `--r-sm`), voller Breite für die Modellwahl-Matrix und stabiler Position für `GespeichertMarke` aus (CSS-Test in `zuordnung-css.test.ts`).
- **Tastatur-Einstellungen, Kürzel-Quelle und Editor-Schutz vereinheitlicht (`#1122`):** `app/src/layout/kuerzel.json`, `app/src/tastatur/TastaturHilfe.tsx`, `app/src/einstellungen/SeiteSchreiben.tsx`, `app/src/brett/BrettFlaeche.tsx`, `stift/SchreibLeinwand.tsx`, `stift/verlauf.ts`, `app/src/notizen/Notizen.tsx`, `SeitenEditor.tsx` und `app/src/schreiben/reparatur.ts` führen Whiteboard- und Notiz-Kürzel in `kuerzel.json` zusammen, ergänzen Dead-Key-, Modifier-, IME- und AltGr-Schutz, prüfen beim Zurücksetzen auf Standard auf Doppelbelegungen und unterstützen Redo per `Strg+Umschalt+Z` unter Windows.
- **Exakte `1/5`-Pausenbeschriftung im Fokus-Modus (`#1124`):** `app/src/pomodoro/timerStore.ts`, `TimerKnopf.tsx` und `PausenUhr.tsx` formatieren Pausenlängen über `pauseDauerText()` sekundengenau (z. B. `2:30 min`, `4:30 min` statt gerundeter Minuten) und kennzeichnen `aria-label`, `title` und Overlay-Hinweis im Flowtime-Modus eindeutig mit `(1/5)`.
- **Whiteboard-Kopf, Fokusrahmen und Leisten symmetrisch ausgerichtet (`#1125`):** `app/src/brett/brett.css` und `app/src/tutor/tutor-seite.css` zeichnen den vierseitigen Tastaturfokusrahmen als `::after`-Overlay über Randkacheln (statt oben durch `mask-image` abgeschnitten), kapseln `@container wb-kopf` für schmale Breiten mit offener PDF-/Zettel-Seitenleiste, machen den Aufräumen-Knopf quadratisch (`34×34 px`) und vereinheitlichen Abstände und Eckenradius der schwebenden Tutor-Leiste (Tests in `brett-symmetrie.test.ts`).

## v0.8.86 (27. Dezember 2026)

Sammel-Release mit einheitlichem Abschluss-Pop-up für Lektionen, Übungen und freie Boards, automatischer Stift- und Mauserkennung auf dem Whiteboard (inkl. an das Brett gebundener Stift-Leiste in der Kopfzeile), 2D-Matrix-Raster für freie Blöcke und Kapitel-Lektionen, überarbeiteter Feedback-Übersicht mit drei Filter-Gruppen sowie einheitlichem Feedback-Symbol nur noch oben rechts (auch auf Check-in und Check-out), feinen Live-Schritten und nachgeführtem Gesamt-Fortschritt bei der Vorbereitung, Inaktivitäts-Timeout mit Lebenszeichen bei der Übungsplanung, verständnisorientierten Messfragen, getrennter Applet-Regie, erweitertem Didaktik-Prüfstand und reserviertem Abstand für `.brett-buchstabe` (Linux und Windows). Enthält alle 14 PRs seit `v0.8.85` (`#1100`–`#1113`) und trägt `#1098` nach, der bereits mit `v0.8.85` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Einheitliches Abschluss-Pop-up für Lektionen, Übungen und freie Boards (`#1101`):** `crates/lern-core/src/bretter/abschluss/merken.rs`, `skills/abschliessen.rs`, `crates/lern-mcp/src/bretter.rs`, `app/src-tauri/src/abschliessen.rs`, `app/src/brett/abschluss.platz.tsx`, `abschluss.ts`, `abschluss.css`, `kacheln/KachelPopup.tsx`, `standard.css`, `typen/AbschlussVorschlag.ts` sowie `docs/format/whiteboard.md` und `tutor-werkzeuge.md` führen das Abschluss-Pop-up für unvorbereitete Lektionen, Übungen und freie Whiteboards zusammen. Bei „Zur Übersicht“ / Mindmap bleibt ein ungespeicherter Vorschlag erhalten; Pflichtformeln aus dem Skriptum ohne Formelblatt sind im Kern gegen Weglassen geschützt, und `verknuepft` nennt nach der Entscheidung nur noch Themen tatsächlich angelegter Karten.
- **2D-Matrix-Raster für freie Blöcke und Kapitel-Lektionen (`#1103`):** `crates/lern-core/src/bretter/matrix.rs`, `platz.rs`, `plan.rs`, `plan/weg.rs`, `protokoll.rs`, `skills/brett.rs`, `crates/lern-mcp/src/bretter.rs`, `app/src-tauri/src/tutor_lektion.rs` und `docs/format/whiteboard.md` vergeben bei `brett_block` auf neuen und Matrix-Whiteboards automatisch freie 2D-Matrix-Zellen (mit Kisten-Überlappungsprüfung, ohne `zeile` und `pfad`) und setzen frische Kapitel-Lektionen auf feste `2×2`-Matrix-Zellen (`1160×920 px`). Der Lektionsplan entscheidet über `plan_auto_matrix`, sodass bestehende Alt-Bretter unverändert bleiben; geplante Buchstaben ungelaufener Schritte werden freigehalten.
- **Feedback-Ansicht mit 3 Filter-Gruppen, Detailansicht & `Ctrl+Shift+M` (`#1104`):** `app/src/feedback/FeedbackOverlay.tsx`, `FeedbackThreadAnsicht.tsx`, `feedback.css`, `threadBefehle.ts`, `app/src-tauri/src/feedback_thread.rs`, `lib.rs`, `crates/lern-core/src/feedback.rs`, `feedback_thread.rs` sowie `typen/FeedbackEintrag.ts` und `FeedbackThread.ts` bündeln Threads in genau drei Filter-Gruppen („Braucht mich“ als Standard, „Läuft“, „Erledigt“), zeigen im Detail stets den vollen Feedback-Text, den angehängten Screenshot, einklappbare Technik-Details und den Antwortverlauf, öffnen `Ctrl/Cmd+Shift+M` immer direkt auf „Neu“ mit Fokus im Textfeld und gleichen den Status abgeschlossener Einträge beim Lesen und Schließen ab.
- **Automatische Stift- und Mauserkennung auf dem Whiteboard (`#1109`):** `app/src/brett/stift/eingabe.ts`, `index.ts` und `app/src/brett/BrettFlaeche.tsx` werten `pointerType` je Zeigerereignis aus: Ein Stift (`"pen"`) zeichnet im Schieben-Modus direkt ohne Werkzeugwechsel (explizite Werkzeuge wie Radierer bleiben erhalten), während die Maus (`"mouse"`) im Schieben-Modus Kacheln wählt/bewegt und nach erkanntem Stift oder bei aktivem „Nur Stift“ aus dem Stift-Modus zurückschaltet.
- **Feine Live-Schritte inkl. Assembler-Infos bei der Vorbereitung (`#1111`):** `app/src-tauri/src/tutor_frei.rs`, `tutor_lektion.rs`, `tutor_uebung.rs`, `crates/lern-core/src/bretter/plan.rs`, `uebung.rs`, `app/src/brett/LektionFenster.tsx`, `UebungFenster.tsx`, `fortschritt.ts` und `lektion.css` senden bei Lektions- und Übungsvorbereitung deterministische Assembler-Live-Schritte (Kern & Vorlagen, Stil & Regeln, tatsächlich geladene Cortex-/Quellen-/Regelinfos) sowie feinere Tool-Labels und zeigen sie in einer gemeinsamen, scrollbaren `LiveAktionsListe`.
- **Didaktik-Prüfstand ausgebaut (`#1102`):** `crates/lern-core/src/tutor_eval/lektion_pruefstand.rs`, `lektion_gold.json` und `crates/lern-cli/src/main.rs` erweitern den Prüfstand um Tempo bis zur ersten Kachel, Raster-Auswertung über `assembler_abgleich::aus_stand`, Schüler-Agent samt separatem Didaktik-Richter-Lauf über 5 Physik-Szenarien und den CLI-Unterbefehl `lern didaktik-pruefstand` (inkl. Gate gegen leere Bretter und vollständiger Validierung von `--urteile`).

### Behoben
- **Applet-Regie zwischen Aufforderung und Ich-Form-Demo getrennt (`#1100`):** `crates/lern-core/src/erklaer.rs`, `erklaer/befehl.rs`, `bretter/block.rs`, `skills.rs`, die Skill-Texte (`erklaerung.md`, `frei.md`, `lernstunde.md`, `whiteboard.md`, `skills/brett.rs`, `skills/erklaer.rs`) sowie `docs/format/erklaerkachel.md` und `whiteboard.md` verhindern über `satz_fordert_regler_auf`, dass ein Schritt mit `regler`-Befehl den Nutzer im selben Zug zum Verstellen auffordert. Gespeicherte Alt-Abschnitte vor `0.8.86` bleiben in `erklaer::stand()` weiter spielbar.
- **Abstand für `.brett-buchstabe` an Hinweis und Kachelfuß (`#1105`):** `app/src/brett/rahmenkarte.css` und `app/src/brett/kacheln/standard.css` reservieren `calc(4.5 * var(--s1) + 2 * var(--s1))` (`26 px`) für `.brett-karte-hinweis` und `.brett-el > .kachel-std-fuss`, damit das Buchstaben-Badge auf `1×1`-Matrix-Zellen keine Hinweise oder Fußzeilen überdeckt (CSS-Test in `app/src/brett/badge-css.test.ts`).
- **Übungs-Planungs-Timeout auf Inaktivität mit Lebenszeichen umgestellt (`#1106`):** `app/src-tauri/src/tutor.rs`, `tutor_frei.rs` und `tutor_uebung.rs` zählen SSE-Events, Tool-Calls und Text-Streaming über einen monotonen Aktivitätszähler (`Phasen::puls`), sodass `bis_theorie_haengt` die `120-s`-Planungsfrist bei echten Lebenszeichen zurücksetzt und die Planung weiterhin hart über die `10-min`-Gesamtfrist deckelt.
- **Verständnis vor Rechenarbeit im Messfragen-Prompt (`#1107`):** `crates/lern-core/src/bretter/vorbereitung/messen.rs` verankert in System-Prompt, Tool-Beschreibung und Abschlusszeile, dass Messfragen primär Verständnis, Konzepte, Zusammenhänge, Grenzfälle sowie Einheiten/Vorzeichen prüfen statt mehrschrittiger Rechenaufgaben.
- **Feedback-Symbol einheitlich nur noch oben rechts (`#1108`, `#1112`):** `app/src/layout/Kopfzeile.tsx`, `ReiterLinks.tsx`, `Shell.tsx`, `app/src/feedback/FeedbackSymbol.tsx` und `feedback.css` entfernen die unteren Feedback-Knöpfe und behalten ausschließlich das stets sichtbare Symbol oben rechts in der Kopfleiste. `#1112` ergänzt in `app/src/tag/teile.tsx`, `Checkin.tsx`, `Checkout.tsx` und `tag.css` einen minimalen `TagFeedbackKnopf` oben rechts für Morgen-Check-in und Abend-Check-out (inkl. Lade- und Fehlerzustand), während `.kopfzeile` dort ausgeblendet ist.
- **Nur-Stift-Leiste an das Brett gebunden und in Kopfzeile eingebettet (`#1110`):** `app/src/brett/BrettFlaeche.tsx`, `brett.css` und `app/src/tutor/tutor-seite.css` steuern die Anzeige pro Brett statt global, setzen sie beim Brettwechsel, Unmount und Read-only-Wechsel im Cleanup sauber zurück und portalieren die Leiste in `TutorSeite` in `.wb-kopf-rechts`, sodass die untere linke Ecke frei bleibt.
- **Live-Aktivität und Gesamt-Fortschritt im `LektionFenster` (`#1113`):** `app/src-tauri/src/tutor_lektion.rs` (`AbschnittLiveMelder`), `app/src/brett/fortschritt.ts` (`aktuelleLiveAktionen`) und `LektionFenster.tsx` melden laufende `wb_probe_bitte`- und `wb_abschnitt`-Einträge live aus dem Protokoll-Log, zählen fertige Abschnitte auch bei `schreibt === 0` im Gesamt-Fortschritt mit, ersetzen ein veraltetes „Gliederung planen“ durch den aktuellen Kern-Schritt und vermeiden Doppelzähler bei Kachelmeldungen.

### Nachtrag aus `v0.8.85`
- **Display-Formeln in Erklärkacheln sauber zentriert (`#1098`):** `app/public/applet/erklaer.css`, `erklaer.js`, `kachel.js` und `app/src/applet/tafel-rahmen.css` zentrieren `.katex-display` und `.formel-zeile` innerhalb der Kachelbreite, skalieren `.katex-display > .katex` bis zur `1rem`-Untergrenze mit horizontalem Scroll-Fallback, nutzen beschnittene Formelboxen in `pruefeSchritt()` und begrenzen Zeichen-Umrisse auf die sichtbare Formelbreite (Tests in `erklaer.browser.test.ts`, `erklaer.test.ts`, `kachel.test.ts` und `tafel-rahmen.test.ts`).

## v0.8.85 (27. Dezember 2026)

Sammel-Release mit verbindlichem 2D-Matrix-Raster (`1×1` bis `2×3`) für Lektions-Bau und Live-Erklärungen, vollständiger Anzeige des Sprach-Feedback-Status in der Kopfleiste, Schutz offener Kontrollfragen beim Wiedereröffnen eines Whiteboards sowie entschlacktem Tutor-Prompt mit Code-Defaults und Didaktik-Gold-Beispielen (Linux und Windows). Enthält alle 4 PRs seit `v0.8.84` (`#1093`, `#1095`, `#1096`, `#1097`) und trägt `#1092` nach, der bereits mit `v0.8.84` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Matrix-Raster (`1×1` bis `2×3`) und neue Kachelarten im Lektions-Bau (`#1093`):** `crates/lern-core/src/bretter/plan/weg.rs`, `plan.rs`, `matrix.rs`, `platz.rs`, `uebung.rs`, `app/src-tauri/src/tutor_lektion.rs`, `app/src/brett/lektion.ts`, `weg.platz.tsx`, `weg.css`, `BrettFlaeche.tsx`, `standard.css`, `typen/WegPunkt.ts` sowie die Skills (`whiteboard.md`, `frei.md`, `brett.rs`, `skills.rs`) und `docs/format/whiteboard.md` machen das 2D-Matrix-Raster zum verbindlichen Standard für neue Lektionen und Erklärungen. `setze()` bestimmt freie Zellen über `freie_matrix_zelle()`, `plan_kachel_pixel()` und `rollen_aus_skizze()` teilen Zellmaße und Rollen-Auswertung zwischen Kern und Tauri-Nachbau, `platz::lege_ab()` schließt `art == "weg"` von der Belegt-Prüfung aus, und `weg.platz.tsx` führt blockierte Verbindungslinien orthogonal per Liang-Barsky durch die 40-px-Rasterlücke. Bestehende Spalten-Bretter bleiben unverändert und erhalten in `auftrag()` keinen Matrix-Hinweis; auf dem Raster „Lektion“ wird `data-raster-titel` weggelassen, damit Kreis „1“ keinen Titel verdeckt.
- **Tutor-Prompt entschlackt, Code-Defaults und Gold-Beispiele (`#1097`):** `crates/lern-core/src/bretter/platz.rs` und `block.rs` übernehmen Standardgrößen (`56×44`, `dreid` `36×36`, `feynman` `2×2` per `feynman_ohne_span()` beim Ablegen neuer Kacheln, `zelle()` unverändert für Alt-Elemente) sowie führende Relationszeichen in Rechenzeilen. `crates/lern-core/src/bretter/begleit.rs` behandelt `feynman` ohne Spannen im Begleit-Modus als `2×2` und lehnt es ab (explizites `1×1` bleibt erlaubt). `whiteboard.md` wurde gestrafft (`GRENZE_BRETT` in `skills.rs` auf `18_790`, gemessen `18_776`, `-755` netto), und `erklaerung.md` sowie `frei.md` ergänzen die Didaktik-Leitlinie samt kurzen Gold-Beispielen.

### Behoben
- **Sprach-Feedback-Status vollständig in der Kopfleiste (`#1095`):** `app/src/layout/Statusleiste.tsx`, `statusPlatz.ts`, `layout.css` und `app/src/feedback/SprachFeedbackAnzeige.tsx` zeigen alle Phasen (`startet`, `laeuft`, `speichert`, `gespeichert`, Fehler) als kurze Chips mit vollem `aria-label` in der Kopfleiste an; lange Fehlermeldungen erscheinen zusätzlich ungekürzt in einem `.kopf-plan`-Portal (`role="alert"`, `data-feedback-ui`). `useKopfVerdeckt` erkennt `.probe`, `.tag-seite` und `.pruef-wb-overlay` und schaltet dort auf das untere Rückfall-Banner um. Unter `max-width: 920px` rückt `.kopf-mitte` in den Flex-Fluss und blendet während der Aufnahme Pegel, Marke-Knopf (`Alt+K` bleibt aktiv) und das Textpräfix aus, sodass „Stopp“ vollständig sichtbar bleibt.
- **Offene Kontrollfrage beim Wiedereröffnen erhalten (`#1096`):** `app/src/tutor/frei/steuerung.ts`, `app/src/tutor/einstieg.ts` und `app/src/brett/BrettFenster.tsx` behalten `chat.frage` in `freiSteuerung.frisch()`, wenn sie zum aktuell aktiven Whiteboard gehört, und schützen `oeffneGespeichertesBrett()` sowie den Unmount-Cleanup von `BrettFenster`, sodass fremde Fragen geleert werden ohne eine offene Kontrollfrage des wiedereröffneten Bretts zu löschen (Tests in `kontrollkarte.test.tsx`, `uebersicht.test.tsx`, `einstieg.test.ts` und `frei.test.tsx`).

### Nachtrag aus `v0.8.84`
- **Feedback-Fenster nach links oder rechts versetzbar (`#1092`):** `app/src/feedback/FeedbackOverlay.tsx` und `feedback.css` ergänzen einen Seitenwechsel-Knopf (`SymbolBild "seitenwechsel"`) in der Kopfzeile, um den Feedback-Dialog zwischen rechtem (Standard) und linkem Rand umzuschalten (Tests in `FeedbackOverlay.test.tsx`).

## v0.8.84 (27. Dezember 2026)

Sammel-Release mit schnellerer Rückkehr in die Dateien-Ansicht und den PDF-Viewer (inkl. erhaltenem Zoom, Scrollort, Seitenformaten, Dateibaum-Position und sicherer Konflikt-Merge-Sperre), erreichbarem Onboarding-Hinweis und sauber eingerücktem Probeprüfungs-Banner in schmalen Tutor-Spalten, gezieltem Filter für Meta-Abschlusssätze ohne Ortsangabe nach `brett_lege` sowie Hinweisen und Fokus bei blockiertem Lektions-Weiter auf schrittlosen Brettern (Linux und Windows). Enthält alle 4 PRs seit `v0.8.83` (`#1086`, `#1089`, `#1090`, `#1091`) und trägt `#1088` nach, der bereits mit `v0.8.83` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu & Verbessert
- **Dateien-Ansicht und PDF-Cache beim Seitenwechsel (`#1086`):** `app/src/ansichten/pdf-laden.ts`, `PdfFenster.tsx`, `app/src/explorer/Explorer.tsx`, `app/src/tutor/DateiBaum.tsx`, `PdfLeiste.tsx` und `PdfSuche.tsx` zeigen zwischengespeicherte PDFs sofort an und prüfen Dateiänderungen im Hintergrund nach. Seite, Scrollstelle, Zoom und Seitenformate (`formate`) bleiben je Viewer-Ort (`merkeOrt`) für die Sitzung erhalten (auch in der PDF-Leiste neben dem Whiteboard); `merkeRef` sichert die Stelle erst nach geladenem Dokument, damit gespeicherte `arbeitsort`-Positionen nach einem Neustart nicht überschrieben werden. Dateibaum-Scrollposition, Ordner-Klappzustand und zuletzt geladene Dateiliste bleiben beim Wechsel erhalten. Während eines pausierten Konflikt-Merges oder Hintergrund-Reloads sperren `pausiertRef` und `werkzeugGen` Stift, Werkzeugwahl und späte Markierungen, `eintrag.geaendert` wird nach Übernahme sauber zurückgesetzt, und Protokollfehler nach erfolgreichem Schreiben blockieren das Neuladen nicht mehr.

### Behoben
- **Onboarding-Hinweis und Probeprüfungs-Banner in schmaler Tutor-Spalte (`#1089`):** `app/src/tutor/frei/hans-leiste.css` gibt `.hans-pruefung-banner` seitlichen und oberen Abstand (`margin: var(--s2) var(--s3) 0`), erhöht `min-height` von `.hans-karte:has(> .eh-banner)` auf `184px` (`224px` mit `.hans-hilfen` und `.hans-schild`) und nutzt `overflow-x: hidden; overflow-y: auto; scrollbar-gutter: auto` (D8-Ausnahme gegen einen dritten Gutter neben `.hans-unten` und `.hans-karte-inhalt`), damit der Onboarding-Hinweis samt `× Verstanden`-Knopf bei `800×720` erreichbar bleibt (Regressionstest in `app/src/tutor/frei/fragen-spalte.test.ts`).
- **Live-Tutor Meta-Abschluss nach `brett_lege` ohne Ortsangabe (`#1090`):** `crates/lern-core/src/dialog.rs` erweitert `META_NOMEN` um Tabellen-, Grafik- und Darstellungsbegriffe und ergänzt den engen Matcher `darstellung_zeigt_alles`, der Meta-Abschlüsse ohne explizite Ortsangabe (z. B. „Tabelle und Erzeugungsformel zeigen schon alles…“) abfängt, echte Erklärungen aber über Nachsatz-Längenprüfung nach `und`/`sowie`, Ablehnung von Klammern/` - `/Zahlen außerhalb von Kets sowie Abgleich unmarkierter Formel-Token gegen bekannte Referenzen durchlässt (Regressionstest `suppresses_table_and_formula_meta_wrap_up_without_board_location_3071`).
- **Hinweise und Fokus bei blockiertem Lektions-Weiter auf schrittlosen Brettern (`#1091`):** `app/src/brett/BrettAbspielen.tsx`, `FrageKarte.tsx` und `lektion.ts` zeigen die Hinweis-Leiste auch bei `s.anzahl === 0`, machen offene Kontrollfragen per `tabIndex={offen ? 0 : undefined}` fokussierbar, fahren über `KACHEL_FAHREN` zur offenen Frage und melden fehlgeschlagenes `planWeiter` verständlich über `Error.message` (etwa wenn gerade ein Blatt gelesen wird oder der Tutor nicht bereit ist; Tests in `app/src/brett/abspielen.test.tsx` und `lektion.test.tsx`).

### Nachtrag aus `v0.8.83`
- **Plan-Assistent Tutor-Begleitung mit Markdown (`#1088`):** `app/src/plan-wizard/PlanWizard.tsx` und `plan-wizard.css` rendern Tutor-Antworten über `<Markdown text={n.text} latexKlammern />` (Lernenden-Nachrichten bleiben Klartext), passen `.plan-wizard-blase-tutor .lesetext` kompakt an die Seitenleiste an und verkürzen den Eingabe-Platzhalter auf „Was anpassen?“ (Tests in `app/src/plan-wizard/PlanWizard.test.tsx`).

## v0.8.83 (26. Dezember 2026)

Sammel-Release mit Korrekturen für Windows-Kommandozeilenlimits (`os error 206`) bei `--mcp-config`, robustes OpenRouter-SSE-Parsing, Härtung bei Audio-Teardown, Live-Thread-Stack und Feedback-Sperrenfreigabe, Stall-Timeout und einmaligem Retry beim Kachel-Bau, nachvollziehbare Ausweich-Verbindungsgründe, sofortigen Tutor-Abbruch, bereinigte Tutor-Eingabe nach Stream-Fehler, tolerantere Plan-Kürzung, schnellere und sperrsichere PDF-Suche sowie Verbesserungen an Kapitelsprung, Tutor-Namen, Schritte-Menü und Lektion-Fenster (Linux und Windows). Enthält alle 13 PRs seit `v0.8.82` (`#1073`–`#1085`) und trägt `#1070` sowie `#1071` nach, die bereits mit `v0.8.82` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben & Verbessert
- **Windows Claude Code `--mcp-config` per Datei (`#1075`):** `app/src-tauri/src/abo_motor.rs` übergibt `--mcp-config` (wie bereits `--system-prompt-file`) über eine kurze temporäre Datei, die beim `Drop` gelöscht wird, damit Windows-CLI-Limits (`os error 206`) nicht mehr erreicht werden.
- **OpenRouter-SSE-Datenstrom (`#1077`):** `crates/lern-ki-http/src/openai.rs` und `crates/lern-ki-http/src/sse.rs` überspringen `[DONE]` sowie leere/nur aus Leerzeichen bestehende SSE-Nutzdaten, entfernen eine optionale führende UTF-8-BOM, bevorzugen das JSON-Feld `type` vor generischen `event`-Headern und geben konkrete Fehlermeldungen aus `{"error": ...}`-Frames im Stream aus statt mit „kaputte Zeile im Datenstrom“ abzubrechen.
- **Audio-Teardown, Live-Stack und Feedback-Sperrenfreigabe (`#1082`):** `app/src-tauri/src/geraete.rs`, `lautsprecher.rs`, `live.rs`, `mikrofon.rs` und `sprache.rs` geben Mutexe vor dem Beenden von Audio-Threads frei (`pegel_stopp`, `feedback_beenden`), lagern `sprachfeedback_abbruch` in `spawn_blocking` aus, geben Audio- und Live-Hör-Threads `TOKIO_STACK_BYTES` Stack-Größe, warten in `Drop` sauber auf Worker-Threads, fangen fehlendes lokales Modell ohne Panic ab, sichern `sammle` gegen Abtastrate `0` ab und schreiben `cpal`-Fehler per `writeln!(std::io::stderr(), ...)` mit verworfenem Schreibfehler, damit ein Schreibfehler im Audio-Callback nicht panickt.
- **Stall-Timeout und einmaliger Retry beim Kachel-Bau (`#1078`):** `crates/lern-ki-http/src/gemini.rs` senkt `GEMINI_STILLE` von `240 s` auf `90 s` und bildet Nicht-Connect-Timeouts (`e.is_timeout() && !e.is_connect()`) an `send()` sowie Timeouts (`e.is_timeout()`) an `chunk()` auf eine klare Zeitüberschreitungsmeldung inkl. `timed out` ab (`KeineVerbindung` für Verbindungs-Timeouts bleibt erhalten). `crates/lern-ki-http/src/bau.rs` (`ist_stall_fehler`, `BAU_STALL_RETRIES = 1`) und `app/src-tauri/src/tutor_lektion.rs` (`lektion_abschnitte_nachbauen`) wiederholen fehlgeschlagene Stall-Versuche einmalig (mit `bau::gelegt`-Prüfung vor dem Retry); `crates/lern-ki-http/src/frei.rs` schreibt Diagnosezeilen für fehlgeschlagene Folgerunden ins App-Log.
- **Gründe bei Ausweich-Verbindungen (`#1081`):** `app/src-tauri/src/tutor_frei.rs` reicht bei jedem Ausweichen die vorherigen Fehlergründe weiter, sodass Meldung und Log sowohl den Grund der gewählten als auch der Ausweich-Verbindung ohne Schlüssel nennen.
- **Sofortiger Tutor-Abbruch (`#1080`):** `app/src-tauri/src/abo_motor.rs`, `app/src-tauri/src/tutor_frei.rs` und `app/src/tutor/frei/steuerung.ts` beenden laufende Vorder- und Hintergrundläufe über `bis_abbruch` (geboxte Futures für kleine Windows-Stack-Frames) sofort und idempotent.
- **Tutor-Eingabefeld nach abgesendeter Frage (`#1083`):** `app/src/tutor/frei/HansLeiste.tsx` lässt das Textfeld nach dem Absenden bei Stream-Fehler oder Abbruch leer und stellt den Entwurf nur noch wieder her, wenn der Tutor das Senden abgelehnt hat (nicht bereit oder während ein Blatt gelesen wird).
- **Zu lange Zeilen im Plan-Parser (`#1079`):** `crates/lern-core/src/bretter/plan.rs` und `uebung.rs` kürzen Titel, Schritte und Teile über `200` Zeichen vor der Prüfung an einer Wortgrenze (nie mitten in einer Formel), sodass eine einzelne zu lange Zeile nicht mehr den gesamten Plan verwirft.
- **Kapitelsprung und Name „Hans“ (`#1084`):** `app/src/brett/BrettFlaeche.tsx`, `PunkteLeiste.tsx`, `geometrie.ts` und `lektion.ts` führen das Whiteboard beim Kapitelsprung über `nachWegBefehl` mit (in der Übung läuft das Legen von Theorie-Kacheln weiter über den Kern). Sichtbare Texte beziehen den Namen über `app/src/tutor/tutorName.ts`, sodass „Hans“ nur noch erscheint, wenn „Hans zeigen“ eingeschaltet ist.
- **Schritte-Menü der Plan-Leiste (`#1073`):** `app/src/brett/lektion.css` legt das offene Schritte-Menü über den Brett-Kopf, verhindert gestauchte Zeilen bei vielen Schritten und hält es bei jeder Brettbreite innerhalb des rechten Randes.
- **Lektion-Fenster (`#1074`):** `app/src/brett/LektionFenster.tsx` und `app/src/brett/lektion.css` benennen den Hauptknopf beim Bauen einheitlich zu `UebungFenster` als „Im Hintergrund weiterlaufen lassen (Minimieren)“, halten „Abbrechen“ im Dialog-Fuß während des Laufs und im Fehlerfall erreichbar und setzen den Abschnitt-Plan beim Abbruch sauber zurück.

### Leistung & Datenschutz
- **PDF-Ordner einmal je Suche und sofort wirksame Ordnersperre (`#1076`, `#1085`):** `crates/lern-core/src/dateien.rs`, `crates/lern-core/src/pdf.rs` und `crates/lern-mcp/src/werkzeuge.rs` bestimmen den PDF-Bestand nur noch einmal je Suche und nutzen den aufgelösten Pfad sowohl für den Duplikatvergleich als auch für die `lesen`-Prüfung. `#1085` bestimmt Hauptskriptum und PDF-Bestand erst innerhalb des `with_index`-Abschlusses, damit das Abschalten von `lesen` während einer laufenden Suche sofort greift und weder Namen noch Ausschnitte gesperrter PDFs durchsickern.

### Nachtrag aus `v0.8.82`
- **Dialoge im hellen Schema bei dunklem System (`#1070`):** `app/src/design/tokens.css` setzt `color-scheme: light` und `--background-color-canvas: var(--sheet)` spezifischer auf `:root[data-theme="hell"]`, damit die später geladene `pdf_viewer.css` (`:root { color-scheme: light dark }`) Dialoge und native Bedienelemente im hellen Schema nicht mehr dunkel einfärbt (Wächter-Test in `app/src/design/pdf-dialog-hell.test.ts`).
- **Kompakter LaTeX-Kopf und gestraffter Explorer-Typfilter (`#1071`):** `app/src/schreiben/latex/LatexArbeitsflaeche.tsx` und `latex.css` gliedern `header.latex-flaeche-kopf` in klare Toolbar-Gruppen mit `--knopf-h-klein`/`--t-xs`, und `app/src/explorer/explorer.css` strafft die Abstände der `.explorer-typ-filter`-Chips gegen frühes Umbrechen auf schmaleren Ansichten (Tests in `app/src/schreiben/latex/LatexArbeitsflaeche.test.tsx`).

## v0.8.82 (26. Dezember 2026)

Sammel-Release mit Korrekturen für die Such-Performance auf großen Vaults, harte Zeitlimits und sauberen Abbruch bei der Übungsvorbereitung (inkl. Windows-Fix gegen `os error 206`), klarere Bedienung im Übung-starten-Dialog, minimierbaren Plan-Assistenten mit stabiler Quellen-Priorität, LaTeX-Speichern, Dunkelmodus-Autocomplete und MiKTeX-Update-Hinweise, Web-Kachel-Bedienung auf dem Whiteboard, bündige Schalter in den Einstellungen sowie den Lernzeit-Tracker (Linux und Windows). Enthält die 12 PRs seit `v0.8.81` (`#1058`–`#1069`) und trägt `#1055` sowie `#1057` nach, die bereits mit `v0.8.81` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Leistung & Suche
- **Suche ohne Dateitest je Treffer (`#1069`):** In `crates/lern-core/src/cortex.rs`, `crates/lern-core/src/dateien.rs`, `crates/lern-core/src/dateien/tutor.rs`, `crates/lern-core/src/pdftext.rs` und `crates/lern-mcp/src/werkzeuge.rs` lief je PDF-Treffer eine eigene Dateisuche über den gesamten Vault sowie je Cortex mit aufgesparter Klausur zweimal ein Dateitest für jede bekannte Datei. Kennungen werden jetzt einmal gebündelt für alle Treffer bestimmt (`tutor::kennungen`), die Sperrliste arbeitet direkt mit Namen und behebt die langen Hänger auf großen Vaults.

### Behoben & Verbessert
- **Übungsvorbereitung mit hartem Timeout, Abbruch-Token und Windows-Fix (`#1062`):** `app/src-tauri/src/tutor_uebung.rs` begrenzt jede Planungsrunde (mit oder ohne Theorie-Schritt) auf `120 s` (`UEBUNG_PLANUNG_FRIST`), die gesamte Übungsvorbereitung auf `10 min` (`UEBUNG_GESAMT_FRIST`) und die Theorie-Nachbereitung auf die Restzeit abzüglich Puffer (`THEORIE_PUFFER`). `tutor_uebung_abbrechen` nutzt das gemeinsame `LAEUFE`-Register in `tutor_lektion.rs` und bricht laufende Vorbereitungen zuverlässig ab. `app/src-tauri/src/abo_motor.rs` übergibt den Systemtext an beiden CLI-Stellen per `--system-prompt-file` in einer temporären Datei (0600 unter Unix, Cleanup per `Drop`), damit Windows nicht mehr an zu langen Kommandozeilen (`os error 206`) scheitert.
- **Übung-starten-Dialog (`#1063`):** `app/src/brett/UebungFenster.tsx`, `app/src/brett/uebung-kette.css` und `app/src/brett/warten.ts` ergänzen Fortschrittsbalken, Warnfarben (`THEORIE_STILLE_AB_S`, `THEORIE_GESAMT_AB_MIN`) sowie klare Beschriftungen und Aktionsknöpfe (u. a. „Im Hintergrund weiterlaufen lassen (Minimieren)“, Abbrechen und Neu starten).
- **Plan-Assistent beim Denken minimierbar (`#1067`):** `app/src/plan-wizard/PlanWizard.tsx` und `app/src/plan-wizard/plan-wizard.css` halten den Assistenten beim Minimieren über Knopf, `Escape` oder Klick auf den Hintergrund während laufender Anfragen (Vorschlag holen, Tutor-Seitenleiste, Plan übernehmen) als schwebenden Status-Chip gemountet, sodass Hintergrund-Ergebnisse erhalten bleiben.
- **Quellen-Priorität im Plan-Assistenten (`#1064`):** `app/src/plan-wizard/PlanWizard.tsx` liest die gewählte Quellen-Priorität in Schritt 3 bereits vor dem Speichern aus und verwirft veraltete Quellen-Ladeantworten, damit die Auswahl nicht mehr auf „noch offen“ zurückspringt.
- **`.tex`-Dateien speicherbar (`#1066`):** `crates/lern-core/src/dateien.rs` (`text_schreiben`) erlaubt `.tex`-Dateien jetzt neben `.md` mit denselben Prüfungen für Vault-Grenze, atomares Schreiben und Konflikterkennung; andere Dateitypen bleiben abgelehnt.
- **LaTeX-Autocomplete-Popup im Dunkelmodus (`#1065`):** `app/src/schreiben/latex/latex.css` gestaltet das in `document.body` eingehängte `.cm-tooltip.cm-tooltip-autocomplete` samt Liste, Einträgen, `aria-selected`, Detailtext und Trefferhervorhebung über Design-Tokens für Dunkel- und Hellmodus.
- **MiKTeX-Update-Banner nicht mehr als Kompilierfehler gewertet (`#1061`):** `crates/lern-core/src/latex/compiler.rs` erkennt deutsche und englische MiKTeX-Update-Banner, filtert sie bei Fehlerextraktion und `--version`-Prüfungen heraus, entfernt vor dem Start alte `<stem>.pdf`-Dateien (Sicherung bleibt in `<stem>.ok.pdf`) und meldet reine Update-Hinweise bei gültigem frischem PDF nur noch als klare deutsche Warnung.
- **Whiteboard Web-Kachel-Bedienung (`#1068`):** `app/src/brett/BrettFlaeche.tsx`, `app/src/brett/KachelLeiste.tsx`, `app/src/brett/kachel-leiste.css`, `app/src/brett/kacheln/KachelRahmen.tsx`, `app/src/brett/kacheln/Pdf.tsx` und `app/src/brett/kacheln/Web.tsx` machen Web-Kacheln über den Lesebereich auswählbar, löschen markierte Kacheln zuverlässig per `Entf`/`Rücktaste` (außerhalb von Eingabefeldern), binden Web- und PDF-Kacheln in Shift-Klick und Shift-Auswahlrahmen ein, zeigen alle 8 Resize-Griffe mit `12 px` Breite und Eck-Markern und vereinheitlichen Abstand, Rechtsklick-Menü und Mehrfach-Löschen in der `KachelLeiste`.
- **Schalter in Einstellungszeilen bündig rechts (`#1060`):** `app/src/ansichten/einstellungen.css` platziert den Schalter in Einstellungszeilen hinter dem Text, bündig am rechten Rand mit den Knöpfen und Feldern der übrigen Zeilen (Wächter-Test in `app/src/ansichten/einstellungen-css.test.ts`).
- **Lernzeit-Tracker nach zurückgestellter Uhr (`#1059`):** `app/src/pomodoro/lernt.ts` zieht ein in der Zukunft liegendes letztes Lebenszeichen auf die aktuelle Zeit zurück, damit `lerntGerade()` nicht dauerhaft aktiv bleibt (samt direkten Tests in `app/src/pomodoro/lernt.test.tsx`).

### Qualität & Tests
- **Coach-Stufen und Textmelder (`#1058`):** Neue direkte Unit-Tests in `app/src/schreiben/stufe.test.ts` und `app/src/schreiben/textMelder.test.ts`.

### Nachtrag aus `v0.8.81`
- **Zurücksetzen-Helfer (`#1055`):** `app/src/einstellungen/lokalZuruecksetzen.ts` erfasst auch `lern.reiter.zu.<seite>`, `lern.dateienTutorZu.<seite>` und `lern.explorerSplit` (samt Unit-Tests in `app/src/einstellungen/lokalZuruecksetzen.test.ts`).
- **Direkte Tests für `themen-ziehen` (`#1057`):** Neue Unit- und Hook-Tests in `app/src/ansichten/themen-ziehen.test.tsx` sowie abgesichertes `releasePointerCapture` und `document.elementFromPoint` in `app/src/ansichten/themen-ziehen.ts`.

## v0.8.81 (26. Dezember 2026)

Fünf Fehlerbehebungen und Stabilitätshärtungen für den LaTeX-Editor, den Snippet-Motor der Notizen, die Dollarzeichen-Erkennung in Chat-Formeln, die Klammerpaar-Erkennung bei Formel-Umformungen sowie die Auswertung leerer Einträge im Wiederholen-Modus samt neuen direkten Unit-Tests (Linux und Windows). Enthält die 5 PRs seit `v0.8.80` (`#1050`–`#1054`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **LaTeX-Editor in schmalen Containern und Autovervollständigung (`#1054`):** `app/src/schreiben/latex/LatexArbeitsflaeche.tsx` misst die Breite von `.latex-flaeche` jetzt über `ResizeObserver` (`SCHMAL_BREITE = 800`, mit `window.matchMedia`-Rückfall bei nicht gelayouteten Containern) statt nur über die Fensterbreite, klappt Split-Ansicht und Gliederung unter `800 px` automatisch ein und behält das manuelle Umschalten der Gliederung über `gliederungWahl` bei. CodeMirror-Tooltips werden über `tooltips({ parent: document.body })` in `document.body` eingehängt und in `app/src/schreiben/latex/latex.css` auf `z-index: var(--z-schwebend)` gelegt, sodass `.latex-flaeche-teile { overflow: hidden }` `.cm-tooltip-autocomplete` nicht mehr abschneidet. Direkte Tests ergänzen `app/src/schreiben/latex/LatexArbeitsflaeche.test.tsx`.
- **Snippet-Motor der Notizen (`#1050`):** `app/src/notizen/editor/snippet-motor.ts` beendet beim Rückgängigmachen (`undo`, `nimmZurueck`) die Tab-Stopps des entfernten Snippets (ein äußeres Snippet läuft weiter, Rücktaste in einem leeren `{|}` behält den nächsten Stopp), lässt `Tab` (`ausKlammern`) gezielt aus der umgebenden Klammer springen (mit getrennt gezählten geschweiften Klammern, damit etwa `[0,1[` kein `}` verdeckt), übernimmt bei `Enter` nach eingerücktem `$$` den Einzug für die Blockformel im Listenpunkt und führt auf schreibgeschützten Seiten (`view.state.readOnly`) keine Erweiterung aus. Direkte Tests liegen in `app/src/notizen/editor/snippet-motor.test.ts`.
- **Dollarzeichen in Chat-Formeln beim Whiteboard-Fortschreiben (`#1052`):** `crates/lern-core/src/bretter/chat_formel.rs` (`grosse_formeln`, `unmaskiert`, `formel_am_anfang`) liest `\$`, `$` und `$$` jetzt in einem Durchgang nach denselben Regeln wie die Chat-Anzeige (`app/src/markdown/render.ts`). Maskierte Dollarzeichen (inkl. `\\$`), angrenzende Formeln wie `$a$$$b$$`, Preise, ungeschlossene Dollarzeichen und Display-Formeln mit `$` im Inneren verschieben die Zuordnung für den Rest der Nachricht nicht mehr.
- **Zeilenumbrüche in Formel-Umformungen (`#1051`):** `app/src/brett/formel/umformung.ts` (`paar`) überspringt `\\`-Zeilenumbrüche, sodass dahinterstehende Befehle nicht mehr als falsches Klammerende gelesen werden. Neue direkte Unit-Tests decken `umformung.ts` (`innen`, `setzFehler`, `gesetzt`, `zeilenFehler`, `textFehler`, `bausteine`, `umformung`) in `app/src/brett/formel/umformung.test.ts` und `formelWahl` in `app/src/brett/formel/wahl.test.ts` ab.
- **Leere Einträge in Lückentext- und Zuordnungsaufgaben (`#1053`):** `app/src/wiederholen/lueckentext.ts` (`werteLueckentextAus`) und `app/src/wiederholen/zuordnen.ts` (`werteAus`) werten leere Zeichenketten (`""`) jetzt durchgängig als offen (`|| null` statt `?? null`) statt als falsche Antwort. Neue direkte Unit-Tests in `app/src/wiederholen/lueckentext.test.ts` und `app/src/wiederholen/zuordnen.test.ts` prüfen u. a. Extraktion, stabile Schlüssel, deterministisches Mischen (einschließlich `seed: 0` und `seed: ""`), 1:1-Zustandsaktualisierung, Referenzerhalt, Auswertung, teilweises Zurücksetzen und doppelte Inhaltsblöcke.

## v0.8.80 (26. Dezember 2026)

Drei Fehlerbehebungen aus dem Auto-Test von `v0.8.79` und dem Whiteboard-Kern (sichtbare Abdeck-Knöpfe auf hohen Kacheln mit Aktionsleiste am unteren Rand, reservierter Abstand unter dem Einklapp-Knopf in der Tutor-Spalte ohne eingerückte Chatkarte sowie korrekte Behandlung maskierter Klammern, links offener Intervalle wie `]a,b]` und überzähliger schließender Klammern beim Whiteboard-Fortschreiben) samt direkten Unit- und Hook-Tests für die Update-Sicherheits- und Rückfall-Logik (Linux und Windows). Enthält die 4 PRs seit `v0.8.79` (`#1045`–`#1048`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Whiteboard-Abdeckmodus auf hohen Kacheln (`#1047`):** In `app/src/brett/abdecken/AbdeckModus.tsx`, `app/src/brett/abdecken/abdecken.ts` und `app/src/brett/abdecken/abdecken.css` bleiben die Bewertungs- und Wieder-abdecken-Knöpfe offener Kacheln über `knopfLage` und `useSicht` auch bei hohen A4-Lösungsblatt-Kacheln im sichtbaren Bereich und folgen Schwenken, Zoomen sowie Größenänderungen der unteren Leisten (`MutationObserver` auf `.brett-welt`, `document.documentElement` und `.brett-abdeck-leiste` sowie `ResizeObserver` auf `.brett-unten`). Die Aktionsleiste liegt jetzt am unteren Brettrand oberhalb von `.brett-unten` bzw. der Tutor-Leiste, frei von Überschriften und Blattwerkzeugen, und bleibt dank kürzerer Beschriftungen (`offen`, `Nur Nochmal`, `Alle zu`, `Alle auf`) auch im 3-Spalten-Layout bei `1280×720` (`698 px` Brettbreite) einzeilig. Ergänzte Tests liegen in `app/src/brett/abdecken/AbdeckModus.test.tsx`, `app/src/brett/abdecken/abdecken.test.tsx` und `app/src/brett/abdecken/abdecken.browser.test.tsx`.
- **Abstand unter dem Einklapp-Knopf in der Tutor-Spalte (`#1048`):** In `app/src/tutor/frei/hans-leiste.css` reserviert `.hans-unten` bei aktivem `.hans-pruefung-banner` jetzt standardmäßig Platz für den Einklapp-Knopf (`padding-top: calc(var(--knopf-h) + 2 * var(--s2))`), solange keine Kontextleiste, Kachelbühne oder sichtbare eingerückte Chatkarte darüberliegt; nur eine sichtbare eingerückte Chatkarte außerhalb von `.tutor-seite` setzt den Abstand wieder auf `0`. Damit überlappt kein offener Fragen- oder Feynman-Block mehr den Einklapp-Knopf (`→|`) im Tab `Tutor` mit offenem Whiteboard/Startkarte oder in `Dateien` bei `800×560` (Tests in `app/src/tutor/frei/fragen-spalte.test.ts`).
- **Formel-Zerlegung beim Whiteboard-Fortschreiben (`#1045`):** `crates/lern-core/src/bretter/fortschreiben.rs` (`teile`) überspringt maskierte nicht-alphabetische ASCII-Tokens wie `\{`, `\}` und `\\` jetzt in jeder Schachtelungstiefe statt nur auf Tiefe `0` und begrenzt die Klammertiefe per `usize::saturating_sub(1)`, sodass links offene Intervalle (etwa `]a,b]`) und überzählige schließende Klammern die Tiefe nicht mehr negativ werden lassen. Direkte Unit-Tests decken `teile`, `zeichen_von`, `zeile` und `zusammenfassen` ab.

### Qualität & Tests
- **Update-Sicherheits- und Rückfall-Logik (`#1046`):** Neue direkte Unit- und Hook-Tests in `app/src/update/sicherheit.test.tsx` prüfen Einmalausführung, Fehlerverhalten, Bestätigung und Abmeldung ungemounteter Subscriber, den Start-Check sowie die Plattform- und Archiv-Rückfall-URLs samt Versionsprüfung.

## v0.8.79 (26. Dezember 2026)

Vier Fehlerbehebungen und Stabilitätshärtungen aus dem Auto-Test von `v0.8.78` und zentralen Arbeitsabläufen (erreichbare Tutor-Spalte bei offenem Probeprüfungs-Banner, zwei behobene Zustandsfehler im Whiteboard-Abdeckmodus, gehärteter Lebenszyklus und Mehrdatei-Verhalten im LaTeX-Arbeitsplatz sowie robusteres Laden von Lösungsblättern im Übungs-Flow) samt direkten neuen Tests (Linux und Windows). Enthält die 4 PRs seit `v0.8.78` (`#1039`–`#1042`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Tutor-Spalte bei offenem Probeprüfungs-Banner (`#1041`):** In `app/src/tutor/frei/hans-leiste.css` scrollt die geöffnete seitliche Tutor-Spalte bei aktivem `.hans-pruefung-banner` mit `justify-content: safe flex-end`, `overflow-y: auto` und `scrollbar-gutter: stable`, sodass der Inhalt auch mit offenem Feynman-/Fragen-Block nicht mehr unscrollbar nach oben abgeschnitten wird. `.hans-karte` behält mindestens `124px` Höhe, auf der Tutor-Seite hält die Spalte Abstand zum Einklapp-Knopf (`padding-top: calc(var(--knopf-h) + 2 * var(--s2))`), und auf niedrigen Fenstern (etwa `800×720`) gibt der selbst scrollende Fragen-Block zuerst nach (`clamp(20dvh, 100dvh - 35rem, 40dvh)`). Direkte Tests für `800×560`, `800×720`, `1280×800` und `1920×1080` ergänzen `app/src/tutor/frei/fragen-spalte.test.ts`.
- **Whiteboard-Abdeckmodus (`#1042`):** In `app/src/brett/abdecken/AbdeckModus.tsx` wird der Zustand bei einem Wechsel von `brettId` jetzt direkt beim Rendern statt erst in `useEffect` zurückgesetzt, damit keine Abdeckungen des vorigen Bretts kurz auf dem neuen Brett erscheinen. Außerdem behält `alleAufdecken` bereits entfernte Kacheln in `aufgedeckt`, sodass ein Rückgängigmachen keine bewertete Kachel wieder verdeckt zurückbringt. Direkte Komponententests liegen in `app/src/brett/abdecken/AbdeckModus.test.tsx`.
- **LaTeX-Arbeitsplatz (`#1040`):** `app/src/schreiben/latex/LatexArbeitsplatz.tsx` sichert Ref-Zugriffe in `LatexKarte` und `LatexQuelle` ab, aktualisiert CodeMirror-6-Markierungen über ein eigenes `Compartment` (ohne leere Markierungen, sicher sortiert), synchronisiert externe `quelle`-Änderungen über `folgtQuelle` ohne Editor-Neustart und ohne ungespeicherte Änderungen in `LatexArbeitsflaeche` zu überschreiben, bricht laufende Zoom-Animationen beim Unmount ab (inkl. Schutz für fehlendes `el.animate`) und sichert die Dateinamen-Extraktion per Fallback ab. Direkte Tests ergänzen `app/src/schreiben/latex/LatexArbeitsplatz.test.tsx`.
- **Lösungsblätter im Übungs-Flow (`#1039`):** `crates/lern-core/src/bretter/uebung/blatt.rs` härtet `zum_brett` (prüft nur nicht-versteckte reguläre `.json`-Dateien in deterministisch sortierter Reihenfolge und überspringt kaputtes JSON sowie verwaiste Kopien sauber), hält `aufgaben` konsistent zum Kachel-Vertrag (`[None]` bei leerem Blatt oder ungetaggtem Startabschnitt, sonst eindeutige `Some(nr)` in Reihenfolge ihres ersten Auftretens) und schützt `original_angabe` vor Unterlauf bei Mehrbyte-UTF-8-Kürzungen sowie fehlenden oder verschobenen PDFs/Notizen. Direkte Unit-Tests decken `zum_brett`, `aufgaben`, `original_angabe` und `anhaengen`/`ersetzen`-Randfälle ab.

## v0.8.78 (25. Dezember 2026)

Vier Fehlerbehebungen aus dem Auto-Test von `v0.8.77` und der Darstellung (kontrastreicher Lösungsblatt-PDF-Export mit Hell-Tokens im Dunkelmodus, vollständiger Feynman-Block mit sauberen Umbrüchen in schmalen Tutor-Spalten, Notizen-Übersicht über die volle Bogenbreite sowie stabiler Scrollleisten-Platz in den verbleibenden vertikalen Scrollflächen) sowie behobene Chromium-Browser-Tests in `erklaer`, `erklaer-bild` und `vorlesung` und die D8-Ergänzung in `DESIGN.md` (Linux und Windows). Enthält die 6 PRs seit `v0.8.77` (`#1032`–`#1037`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Lösungsblatt-PDF-Export im Dunkelmodus (`#1037`):** `app/src/brett/kacheln/loesungsblatt-pdf.tsx` setzt `data-theme="hell"` auf `.lb-druck`, wenn `document.documentElement.dataset.theme === "dunkel"` aktiv ist; der Hellmodus bleibt samt eigener Akzentfarbe und warmem Grund unverändert. `app/src/design/tokens.css` ergänzt `[data-theme="hell"]:not(:root)` am hellen `:root`-Block sowie die semantischen `color-mix()`-Tokens (`--farbe-aufgabe`, `--farbe-hilfe`, `--farbe-skript`, `--farbe-formel`, `--farbe-allein` samt `-soft`), sodass Schrift, Formeln und Flächen auf weißem A4-Papier kontrastreich dunkel bleiben (abgesichert durch `app/src/brett/kacheln/loesungsblatt-pdf.test.tsx` und `app/src/brett/kacheln/Loesungsblatt.browser.test.tsx`).
- **Feynman-Block in schmaler Tutor-Spalte (`#1036`):** In `app/src/tutor/frei/fragen.css` scrollt `.frage-offen` als eine Fläche (`overflow-y: auto; scrollbar-gutter: stable; overflow-wrap: anywhere;`) und wird in der seitlichen Spalte auf `max-height: 40dvh` begrenzt, sodass lange Vorträge die Oberkante nicht mehr aus der Spalte schieben. `.frage-liste li > span:last-child` erhält `min-width: 0`, damit Fragen sauber umbrechen statt über den rechten Rand zu laufen; unter `@container hans-leiste (max-width: 460px)` stehen die Fragen unter dem Vortrag (Test in `app/src/tutor/frei/fragen-spalte.test.ts`).
- **Notizen-Übersicht über die volle Bogenbreite (`#1034`):** `app/src/notizen/notizen.css` setzt `margin: 0` auf `.notiz-bogen > .notizen-liste`, damit die `auto`-Ränder von `.ansicht` die Liste in der Flex-Spalte nicht auf ihre Inhaltsbreite schrumpfen und die Scrollleiste bei breiten Fenstern außen am Bogen statt mitten im Bogen sitzt (Browser-Test in `app/src/notizen/notizen.browser.test.ts`).
- **Stabiler Scrollleisten-Platz in den verbleibenden Scrollflächen (`#1032`):** Die vertikalen Scrollflächen in der Lektions-Applet-Spalte (`app/src/lernen/lernen.css`), den Neuigkeiten-Reitern (`app/src/neu/neu.css`), der Notizen-Liste (`app/src/notizen/notizen.css`) und im Feynman-Bereich (`app/src/tutor/frei/fragen.css`, in `#1036` auf `.frage-offen` verlagert) reservieren `scrollbar-gutter: stable`. Das Datei-Kontextmenü (`.explorer-kontext` in `app/src/explorer/explorer.css`) behält bewusst und begründet `scrollbar-gutter: auto`, weil es um die Scrollleiste selbst mitwächst (Wächter-Test in `app/src/design/scrollbar-gutter-rest.test.ts`).

### Qualität & Dokumentation
- **7 Chromium-Browser-Tests in `erklaer`, `erklaer-bild` und `vorlesung` behoben (`#1033`):** `app/src/applet/erklaer.browser.test.ts` schützt `maus()` bei fehlendem `.erklaer-maus`. `app/public/applet/erklaer.js` beschneidet abgetastete SVG-Punkte in `boxen()` auf die Grenzen von SVGs mit `overflow: hidden`/`clip`, damit abgeschnittene Linien keine Überschriften außerhalb fälschlich überlappen. `app/public/applet/erklaer-bild.js` nimmt `api.tempo` in `bildSignatur()` auf (samt angepasstem Test in `app/src/applet/erklaer-bild.browser.test.ts`), damit `tempo=0` einmalig mit `dt===0` neu zeichnet und der Idle-Skip erhalten bleibt. `app/src/vorlesung/vorlesung.css` setzt `.vl-marker-knopf` auf `min-height: 64px`, damit die großen Aufnahme-Knöpfe groß genug bleiben.
- **`DESIGN.md` Regel D8 ergänzt (`#1035`):** Regel D8 erlaubt jetzt ausdrücklich bewusste, kurz begründete Ausnahmen mit `scrollbar-gutter: auto` (z. B. Rechtsklick-Menüs/Popovers oder äußere Seitenhüllen mit eigener innerer Scrollfläche).

## v0.8.77 (25. Dezember 2026)

Drei Fehlerbehebungen aus dem Auto-Test von `v0.8.76` und der Darstellung (Auflösung umbenannter Übungs-PDFs und Entfernen roher PDF-Steuerzeichen im Text-Fallback, lesbarer aktiver Reiter im Applet-Kit beim Darüberfahren sowie stabiler Scrollleisten-Platz in den vertikalen Scrollflächen) sowie weitere Windows-Härtung für kurzzeitige Dateisperren im Eingang und beim Kopieren von Tafel-Ordnern (Linux und Windows). Enthält die 6 PRs seit `v0.8.76` (`#1025`–`#1030`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Umbenannte Übungs-PDFs und Steuerzeichen im Text-Fallback (`#1029`):** `ausschnitt_pdf` (`crates/lern-core/src/bretter.rs`) löst fehlende PDF-Ausschnittspfade über den `datei_verschoben`-Verlauf und feste Datei-IDs weiter auf; die Sperrprüfung für zurückgehaltene Prüfungen greift dabei auf altem und neuem Pfad. `pdftext` (`crates/lern-core/src/pdftext.rs`) entfernt rohe ASCII-Steuerzeichen (außer `\t`, `\n`, `\r`) beim Extrahieren, Speichern und Einlesen bestehender `.lern/pdf-text/*.jsonl`-Einträge, und `app/src/brett/kacheln/Loesungsblatt.tsx` bereinigt gespeicherte Steuerzeichen vor der Darstellung von `.lb-angabe-text`, sodass keine `[?]`-Kästchen mehr erscheinen.
- **Aktiver Reiter im Applet-Kit beim Darüberfahren (`#1030`):** In `app/src/applet/kit/applet-kit.css` greift die Hover-Regel `.kit-reiter button:hover:not(:disabled):not([aria-selected="true"])` nur noch auf nicht ausgewählte Reiter, sodass der aktive Reiter beim Darüberfahren mit der Maus nicht mehr dunkle Schrift auf dunklem Grund zeigt.
- **Stabiler Platz für Scrollleisten (`#1025`, `#1028`):** Vertikale Scrollflächen in der linken Seitenleiste (`.reiter-verlauf` statt `.reiter-links`, damit `.reiter-griff` am Rand bleibt), auf Home (`.home-aufbau`, mit abgeschaltetem äußerem Gutter über `.hauptbereich:has(.ansicht.heute)`), in Schreiben, Zettel und Cortex-Werkstatt (`#1025`) sowie in Brett-Fläche, Kachel-Popups, Übungskette und Applet-Kit (`#1028`) reservieren jetzt `scrollbar-gutter: stable`, damit Inhalte bei klassischen Scrollleisten beim Scrollen nicht seitlich springen. Wächter-Tests in `app/src/design/ebenen.test.ts` und `app/src/brett/scrollbar-gutter.test.ts` sichern die Regeln ab.

### Technisch (Stabilität & Windows-Härtung)
- **Wiederholtes Löschen im Eingang (`#1026`):** `crates/lern-core/src/eingang/knoten.rs` stellt Bestätigen, Zurücknehmen und Ablehnen von Vorschlägen über `atomic::remove_file` und das neu `pub(crate)` freigegebene `atomic::mit_wiederholung` (`crates/lern-core/src/atomic.rs`) auf Windows-Retry und `datei_cache`-Invalidierung um. Vor jedem Löschversuch wird der Inhalt mit dem gelesenen Stand verglichen, sodass zwischenzeitlich von außen gespeicherte Änderungen nicht gelöscht, sondern sauber zurückgerollt werden (Sync-Abgleich und Datei-Undo waren bereits in `#989` bzw. `#1002` gehärtet).
- **Neues `atomic::copy` mit Windows-Retry (`#1027`):** `crates/lern-core/src/atomic.rs` bietet jetzt `copy` mit `mit_wiederholung` und `datei_cache`-Invalidierung für die Zieldatei; `tafeln::kopiere_ordner` (`crates/lern-core/src/tafeln.rs`) nutzt es statt rohem `std::fs::copy`.

## v0.8.76 (25. Dezember 2026)

Zwei Fehlerbehebungen aus dem Auto-Test von `v0.8.75` und der Darstellung (kein vertikales Quetschen des Live-Blick-Fachs bei 800×720 und 1280×720 sowie volle Zeilenbreite für Status- und Fehlertext im rechten Tutor-Panel bei 1280×720 und 1920×1080) sowie weitere Windows-Härtung für kurzzeitige Dateisperren beim Entfernen des Absturz-Markers und leerer Ordner (Linux und Windows). Enthält die 4 PRs seit `v0.8.75` (`#1020`–`#1023`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Live-Blick-Fach bei 720 px Höhe (`#1023`):** Unter `@media (max-height: 820px)` in `app/src/liveblick/liveblick.css` scrollt die geöffnete rechte Tutor-Spalte mit `justify-content: safe flex-end`, `overflow-y: auto` und `scrollbar-gutter: stable`, während `.hans-liveblick-fach` mit `flex-shrink: 0`, `max-height: none`, `overflow-y: visible` und `scrollbar-gutter: auto` unbeschnitten bleibt, sodass alle Aktionsknöpfe sauber erreichbar sind und keine doppelten Scrollbalken entstehen. Zusätzlich zeigt `app/src/liveblick/BegleitStreifen.tsx` den vollständigen Badge-Text per `title` als Tooltip bei Kürzung mit Auslassungspunkten.
- **Statuszeile im rechten Tutor-Panel bei 1280×720 und 1920×1080 (`#1020`):** In `app/src/tutor/frei/hans-leiste.css` erweitert die Container-Query `@container hans-leiste (max-width: 460px)` (bisher `360px`) den Umbruch über die volle Zeilenbreite oberhalb der Aktionsknöpfe auch auf 1280×720 und 1920×1080. `app/src/tutor/tutor-seite.css` ergänzt zudem `scrollbar-gutter: stable` auf `.hans-status-text` in der Whiteboard-Seitenspalte.

### Technisch (Stabilität & Windows-Härtung)
- **`atomic::remove_file` beim Entfernen des Absturz-Markers (`#1021`):** `absturz::beende_lauf` (`crates/lern-core/src/absturz.rs`) nutzt jetzt `crate::atomic::remove_file` statt rohem `fs::remove_file`, sodass kurzzeitig gesperrte `.lern/lauf-marker.json`-Dateien unter Windows wiederholt entfernt werden und der `datei_cache` invalidiert wird (`neue_datei_loeschen` in `datei_edit.rs` war bereits in `#1002` gehärtet).
- **Neues `atomic::remove_dir` mit Windows-Retry (`#1022`):** `crates/lern-core/src/atomic.rs` bietet jetzt `remove_dir` mit `mit_wiederholung` und idempotentem `Ok(())` bei `NotFound`. Alle drei Produktivstellen (`crates/lern-core/src/sortieren/mod.rs`, `crates/lern-core/src/datei_edit.rs` und `crates/lern-mcp/src/schreiben.rs`) sind darauf umgestellt; nicht-leere Ordner bleiben weiterhin geschützt.

## v0.8.75 (25. Dezember 2026)

Drei Fehlerbehebungen aus dem Auto-Test von `v0.8.74` und der Darstellung (einzeiliger „Neuer Chat“-Knopf in der schmalen rechten Tutor-Spalte, abgedunkelte PDF-Aufgabenausschnitte im Lösungsblatt im Dunkelmodus sowie kein Abschneiden von Hinweis-Banner, Live-Blick-Leiste und Status-/Fehlertext bei 800×720) sowie breite Windows-Härtung für Datei-Locks beim Löschen und Aufräumen in Kern, MCP, Sprache und Desktop-App (Linux und Windows). Enthält die 11 PRs seit `v0.8.74` (`#1007`–`#1010`, `#1012`–`#1018`) und trägt `#995`–`#1000` sowie `#1002`–`#1006` nach, die schon mit `v0.8.74` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **„Neuer Chat“ in der schmalen rechten Tutor-Spalte (`#1016`):** In `app/src/tutor/frei/hans-leiste.css` macht ein Inline-Size-Container (`hans-karte`) auf der seitlichen `.hans-karte` den zweizeiligen Kopf per `@container hans-karte (max-width: 460px)` von der tatsächlichen Spaltenbreite abhängig. Dadurch bleibt „Neuer Chat“ auch bei schmaler rechter Tutor-Spalte (etwa ~400 px bei 1280×720) zuverlässig in Zeile 1 neben „Tutor“.
- **PDF-Aufgabenausschnitte im Lösungsblatt im Dunkelmodus (`#1017`):** `app/src/brett/kacheln/loesungsblatt.css` dunkelt eingebettete PDF-Canvas-Ausschnitte (`.lb-angabe-bild canvas:not([hidden])`) ausschließlich unter `:root[data-theme="dunkel"]` mit `filter: invert(0.88) hue-rotate(180deg)` ab, sodass weiße Ausschnitte nicht mehr blenden und Farbtöne erhalten bleiben.
- **Live-Blick, Hinweis-Banner und Status-/Fehlertext bei 800×720 (`#1018`):** Container-Queries für `.hans-liveblick-fach` (`<= 340 px`) und `.hans-leiste` (`<= 360 px`) in `app/src/liveblick/liveblick.css` und `app/src/tutor/frei/hans-leiste.css` halten den Live-Blick-Kopf einzeilig, raffen die Aktionsknöpfe sauber nebeneinander (samt `text-overflow: ellipsis` auf `.liveblick-badge`) und begrenzen `.hans-status-text` mit stabilem Scrollbalken-Platz (`scrollbar-gutter: stable`). Das einmalige Hinweis-Banner (`.eh-banner`) bleibt samt Schließen-Knopf erreichbar, ohne das Desktop-Layout ab 1280×800 zu verändern.

### Technisch (Stabilität & Windows-Härtung)
- **Zentrales `atomic::remove_file` bei Rollback, Bühne und Suchindex (`#1007`, `#1008`):** `crates/lern-core/src/bretter/abschluss/merken.rs`, `crates/lern-core/src/bretter/kacheln.rs` und `crates/lern-core/src/buehne/bild.rs` (`#1007`) sowie `index::remove_db_files` in `crates/lern-core/src/index.rs` (`#1008`) nutzen jetzt `crate::atomic::remove_file` statt rohem `std::fs::remove_file` mit Windows-Retry und `datei_cache`-Invalidierung (inkl. SQLite-Begleitdateien `-journal`, `-wal`, `-shm`).
- **Neues `atomic::remove_dir_all` für Bretter und Tafeln (`#1009`):** `crates/lern-core/src/atomic.rs` bietet jetzt `remove_dir_all` mit Windows-Retry und `datei_cache`-Invalidierung unter dem gelöschten Ordner; `crates/lern-core/src/bretter.rs` und `crates/lern-core/src/tafeln.rs` sind darauf umgestellt.
- **Fail-closed Rollback beim Feedback-Bildanhang (`#1010`):** Beide Bild-Rollback-Schleifen in `crates/lern-core/src/feedback.rs` nutzen jetzt `crate::atomic::remove_file` mit Windows-Retry und Cache-Invalidierung.
- **Atomare Lösch-Helfer in Tests, Test-Vault-Generator und MCP (`#1012`, `#1013`):** In `crates/lern-core/src/zeitplan.rs` (innerhalb eines Unit-Tests) und `crates/lern-core/src/testvault.rs` (Test-Vault-Generator, `#1012`) sowie in `crates/lern-mcp/src/schreiben.rs` und `crates/lern-mcp/src/bretter.rs` (`#1013`) ersetzen die `atomic`-Helfer aus `lern-core` rohe `std::fs::remove_file`- und `std::fs::remove_dir_all`-Aufrufe.
- **Windows-Retry in Sprache und Tauri (`#1014`, `#1015`):** `crates/lern-sprache/src/modell.rs` (`#1014`) ummantelt das Löschen und Aufräumen temporärer Sprachmodell-Dateien und -Ordner mit `mit_wiederholung` (bei erhaltener `NotFound`-Toleranz in `loeschen`). `app/src-tauri/src/podcast.rs` und `app/src-tauri/src/sprache.rs` (`#1015`) nutzen `lern_core::atomic::remove_file` beim Löschen von Podcast-Audiodateien und abgebrochenen Whisper-Downloads.

### Nachgetragen (schon in `v0.8.74` enthalten)
- **`atomic::remove_file` beim Löschen von Whiteboard-Dateien (`#995`, schon in `v0.8.74` enthalten):** `whiteboards::loeschen` (`crates/lern-core/src/bretter/whiteboards.rs`) nutzt `crate::atomic::remove_file` statt `std::fs::remove_file` (Windows-Retry und `datei_cache`-Invalidierung).
- **`atomic::remove_file` in `pruefung_muendlich::entwurf_loeschen` (`#996`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/pruefung_muendlich.rs` stellt das Löschen mündlicher Prüfungsentwürfe auf `crate::atomic::remove_file` um und erhält `Ok(true)`/`Ok(false)` bei `NotFound`.
- **`atomic::remove_file` in Tafeln und Vorlesung (`#997`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/tafeln.rs` und `crates/lern-core/src/vorlesung.rs` löschen Tafel-Skript-/Datendateien, alten Vorlesungston und halb angelegte Vorlesungen über `atomic::remove_file` (bei erhaltener `NotFound`-Toleranz und weiter ignoriertem Aufräumfehler halb angelegter Vorlesungen).
- **`atomic::remove_file` beim Aufräumen ungenutzter Quell-PDFs (`#998`, schon in `v0.8.74` enthalten):** `datei_zuruecknehmen` (`crates/lern-core/src/anlegen.rs`) nutzt `atomic::remove_file` bei erhaltener `NotFound`-Toleranz.
- **`atomic::remove_file` in `aussen::entferne` (`#999`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/aussen.rs` nutzt `crate::atomic::remove_file` bei erhaltener `NotFound`-Toleranz.
- **`atomic::remove_file` beim PDF-Text-Cache-Aufräumen (`#1000`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/pdftext.rs` entfernt zurückgehaltene oder verschwundene PDF-Text-Cache-Dateien über `crate::atomic::remove_file` (Windows-Retry, `NotFound`-Toleranz, Cache-Invalidierung).
- **Wiederholtes Löschen in `datei_edit` (`#1002`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/datei_edit.rs` entfernt Undo-Snapshots und alte Ereignisdateien über `crate::atomic::remove_file`; beim Rückgängigmachen neu angelegter Dateien wiederholt es die Pfadprüfungen vor jedem Versuch und bricht ab, falls die Datei inzwischen geändert wurde.
- **`atomic::remove_file` in `sortieren::plan_loeschen` (`#1003`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/sortieren/mod.rs` stellt auf `crate::atomic::remove_file` mit erhaltener `NotFound`-Toleranz um.
- **`atomic::remove_file` bei abgelehnten Karten (`#1004`, schon in `v0.8.74` enthalten):** `karte_schlecht` (`crates/lern-core/src/karten.rs`) löscht die Kartendatei über `crate::atomic::remove_file`.
- **`atomic::remove_file` beim Rollback in `dateien.rs` (`#1005`, schon in `v0.8.74` enthalten):** Die Rollback-Pfade in `anlegen` und `hineinlegen` (`crates/lern-core/src/dateien.rs`) ersetzen `std::fs::remove_file` samt separatem `datei_cache::ungueltig` durch `crate::atomic::remove_file`.
- **`atomic::remove_file` beim LaTeX-Build-Aufräumen (`#1006`, schon in `v0.8.74` enthalten):** `crates/lern-core/src/latex/compiler.rs` entfernt veraltete `.log`-, `.fdb_latexmk`- und temporäre PDF-Dateien über `crate::atomic::remove_file`.

## v0.8.74 (25. Dezember 2026)

Fünf Fehlerbehebungen aus dem Auto-Test von `v0.8.73` und dem Übungsfluss (IME-Schutz im Sternbild, deutsche Beschriftung „Los“, Abfangen leerer Lösungsblätter bei „Korrigieren“, einzeiliger „+ Neuer Chat“-Knopf im schmalen Tutor-Header sowie Unicode-sichere Abschnittssuche in Notizen mit Umlauten, `ß` und Digraphen) sowie breite Windows-Härtung für kurzzeitige Dateisperren und Backslash-Pfade (Linux und Windows). Enthält die 14 PRs seit `v0.8.73` (`#981`–`#994`) und trägt `#972`–`#975` sowie `#977`–`#980` nach, die schon mit `v0.8.73` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **IME-Schutz in Sternbild-Suche und Sternbild-Auswahl (`#994`):** Sowohl der `onKeyDown`-Handler der Sternbild-Suche als auch `onTaste` im Himmel (`app/src/gehirn/Sternbild.tsx`) nutzen jetzt das gemeinsame `istImeKomposition(e)` (`isComposing` und `keyCode === 229`). Während einer laufenden Komposition stoppt Escape die Weitergabe ohne `preventDefault()`, sodass weder Suchtext noch Auswahl geschlossen werden und `window`-Listener ruhig bleiben; Enter springt nicht vorzeitig zum ersten Treffer.
- **Deutsche Beschriftung „Los“ beim Übungsstart (`#991`):** In `app/src/brett/UebungFenster.tsx` trägt der Hauptknopf im bereiten Zustand jetzt durchgängig die deutsche Beschriftung „Los“ statt „Go“ (samt angepasster Tests).
- **Leeres Lösungsblatt bei „Korrigieren“ (`#992`):** Vor dem Senden an den Tutor prüft `Loesungsblatt.tsx`, ob das Schreibblatt Striche oder sichtbare Zeilen nicht-leere Notizen enthalten. Ist beides leer, erscheint der Hinweis „Schreib oder skizziere erst deinen Rechenweg aufs Blatt, bevor du korrigieren lässt.“ statt eines leeren Korrekturauftrags.
- **„+ Neuer Chat“ im schmalen Tutor-Header (`#993`):** In `app/src/tutor/tutor.css` verhindert `flex-wrap: nowrap; flex-shrink: 0;` auf `.tutor-start-knoepfe` samt gekürzter Überschrift (`text-overflow: ellipsis`) und kompakterem Knopf-Padding, dass „+ Neuer Chat“ bei 400 px Breite umbricht.
- **Abschnittssuche in Notizen mit Umlauten, `ß` und Digraphen (`#981`):** `PdfNotiz` (`app/src/tutor/PdfSuche.tsx`) teilt Suchbegriffe nach Unicode-Buchstaben und -Ziffern (`[^\p{L}\p{N}]+`) statt ASCII-`\W`. Die Bewertung bevorzugt wörtliche Treffer vor Digraphen (`ae`, `oe`, `ue`) und vor `enthaelt(normalisiere(...))`, sodass Umlaute und `ß` sauber gefunden werden, ohne z. B. „Kraft“ fälschlich zu „Kräfte“ oder „Masse“ zu „Maße“ springen zu lassen.

### Technisch (Stabilität & Windows-Härtung)
- **Atomares Umbenennen mit Windows-Retry (`#982`, `#983`):** `lern_core::atomic::rename` (Wiederholung bei `PermissionDenied` / `ERROR_SHARING_VIOLATION` samt `datei_cache`-Invalidierung) ist öffentlich und wird beim Anlegen von Applets (`crates/lern-mcp/src/schreiben.rs`, `#982`) genutzt. Beim Verschieben heruntergeladener Sprachmodelle (`crates/lern-sprache/src/modell.rs`, `#983`) wiederholen beide Umbenennungen bis zu fünfmal mit wachsenden Pausen.
- **Bau-Sperrdatei bei kurzzeitigen Windows-Locks (`#984`):** `crates/lern-ki-http/src/bau.rs` wiederholt das Öffnen der Bau-Sperrdatei bis zu fünfmal bei vorübergehenden Lock-Fehlern (`PermissionDenied` / `ERROR_SHARING_VIOLATION`).
- **Windows-Backslash-Pfade (`#985`, `#986`):** `crates/lern-mcp/src/bauen.rs` und `crates/lern-core/src/bretter/vorlagen.rs` (`#985`) erkennen Backslash-Trenner bei Dateinamen, `pruefungen`-Prüfung und Tafel-Ordnern. `crates/lern-core/src/bretter/plan.rs` und `crates/lern-core/src/bretter/uebung.rs` (`#986`) nutzen die gemeinsame Dateinamen-Hilfsfunktion aus `learnharness` und normalisieren Pfadvergleiche auf `/`.
- **Zentrales `atomic::remove_file` mit Windows-Retry und Cache-Invalidierung (`#987`, `#988`, `#989`, `#990`):** Neu eingeführt in `crates/lern-core/src/atomic.rs` und eingesetzt beim Löschen von Vorlesungen und deren Audio (`crates/lern-core/src/vorlesung/ansicht.rs`, `#987`, mit erhaltener `NotFound`-Toleranz) sowie von Podcast-Folgen (`crates/lern-core/src/podcast/speicher.rs`, `#988`). Das lokale Löschen in Sync v2 (`crates/lern-core/src/sync_v2/abgleich.rs`, `#989`) und die Backup-Bereinigung (`crates/lern-core/src/backup.rs`, `#990`) teilen `atomic::wiederhol_art`: Sync v2 wiederholt Sicherheitsprüfungen vor jedem Versuch, akzeptiert bereits verschwundene Dateien und invalidiert den Datei-Cache; die Backup-Bereinigung teilt ein Wartezeit-Budget über alle Dateien eines Durchlaufs.

### Nachgetragen (schon in `v0.8.73` enthalten)
- **IME-Schutz im `Loesungsblatt`-`NotizFeld` (`#972`, schon in `v0.8.73` enthalten):** `onKeyDown` in `app/src/brett/kacheln/Loesungsblatt.tsx` ignoriert `Enter` und `Escape` während laufender IME-Komposition (`isComposing || keyCode === 229`), stoppt die Escape-Weitergabe ohne `preventDefault()` und setzt bei regulärem Escape `preventDefault()` sowie `nativeEvent.stopPropagation()`.
- **IME-Schutz im Fristen-Formular auf `Home` (`#973`, schon in `v0.8.73` enthalten):** In `app/src/tag/Home.tsx` (`home-frist-form`) stoppt Escape während laufender IME-Komposition (`isComposing || keyCode === 229`) die React- und native Weitergabe ohne `preventDefault()` oder Schließen; reguläres Escape stoppt ebenfalls die native Weitergabe.
- **IME-Schutz in `WhiteboardKopf` (`#974`, schon in `v0.8.73` enthalten):** In `app/src/brett/Uebersicht.tsx` schützen sowohl das Inline-Umbenennen (`Enter`/`Escape`, inkl. `nativeEvent.stopPropagation()` auf regulärem Escape) als auch der Menü-Escape-Listener laufende IME-Kompositionen (`isComposing || keyCode === 229`); beim Schließen des Menüs ruft Escape `preventDefault()` und `stopPropagation()` auf.
- **Gestuftes Escape und IME-Schutz im Gehirn (`#975`, schon in `v0.8.73` enthalten):** `app/src/gehirn/Gehirn.tsx` schließt Filter, Auswahl und Fokusmodus jetzt Schritt für Schritt mit jeweils einem Escape. Der Filter-Listener läuft in der Capture-Phase, stoppt die Weitergabe, gibt den Fokus an den Filter-Knopf zurück und überlässt Escape während einer IME-Komposition (`isComposing || keyCode === 229`) der Eingabemethode; auch das Schließen der Auswahl stoppt Escape.
- **IME-Schutz auf der Notizseite (`#977`, schon in `v0.8.73` enthalten):** In `app/src/notizen/Seite.tsx` lassen Umbenennen, Verlassen des Schreibmodus und Schließen der Leseansicht `Enter` und `Escape` während einer IME-Komposition (`isComposing || keyCode === 229`) in Ruhe; Escape im Umbenennen-Feld und im Editor erreicht keine `window`-Listener mehr.
- **Gemeinsamer `FilterLeerZustand` in `KartenListe` (`#978`, schon in `v0.8.73` enthalten):** `app/src/ansichten/KartenListe.tsx` nutzt bei leerem Filterergebnis jetzt `FilterLeerZustand` aus `app/src/design/FilterLeiste.tsx` zum gemeinsamen Zurücksetzen von Thema, Status und Suche mit Fokus-Rückkehr; der Reset-Knopf in der Leiste wird dann ausgeblendet.
- **`atomic::rename` und Cache-Invalidierung beim Löschen von Whiteboards (`#979`, schon in `v0.8.73` enthalten):** `whiteboards::loeschen` (`crates/lern-core/src/bretter/whiteboards.rs`) nutzt `crate::atomic::rename` statt `std::fs::rename` (Windows-Retry) und invalidiert `datei_cache`-Einträge unter dem verschobenen Ordner (inkl. kanonischem Quellpfad) sowie unter dem Zielordner.
- **Gemeinsamer IME-Helfer `istImeKomposition` (`#980`, schon in `v0.8.73` enthalten):** `app/src/layout/tastatur.ts` bietet `istImeKomposition` (`isComposing || keyCode === 229`) für native und React-Tastaturereignisse; `PlanWizard.tsx`, `BrettFlaeche.tsx`, `FlaechenMenue.tsx` und `Denkfeld.tsx` nutzen ihn bereits.

## v0.8.73 (24. Dezember 2026)

Einheitliches Escape-Verhalten in 14 Suchfeldern (davon 7 mit IME-Schutz bei Escape), IME-Sicherheit bei Enter/Escape in Dialogen, Editoren, Inline-Feldern, Themennotizen und Tutor-Eingabefeld sowie zwei Fixes aus dem Auto-Test von `v0.8.72` für das Whiteboard-Flächenmenü und hohe KaTeX-Brüche in Tabellenkacheln (Linux und Windows). Enthält die 13 PRs seit `v0.8.72` (`#959`–`#971`) und trägt `#955`, `#956` und `#957` nach, die schon mit `v0.8.72` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Behoben
- **Escape im Suchfeld des Whiteboard-Flächenmenüs (`#964`):** In `FlaechenMenue.tsx` leert Escape bei gefülltem Suchfeld jetzt zuerst den Suchbegriff und stoppt die Weitergabe (React und nativ), sodass das Menü offen bleibt; erst ein zweites Escape auf leerem Feld schließt das Menü. Laufende IME-Kompositionen bleiben in beiden Handlern unberührt.
- **Hohe KaTeX-Brüche in Whiteboard-Tabellenkacheln (`#966`):** Tabellenkacheln nutzen `minHeight` statt fixer `height` (`app/src/brett/karten.tsx`) und `padding-bottom: var(--brett-luft)` auf `.brett-tabelle-inhalt`, sodass hohe Brüche mit Wurzel im Nenner (z. B. `\dfrac{…}{\sqrt{n!}}`) unter WebKitGTK nicht mehr abgeschnitten werden. `Tabelle.tsx` reicht zudem `getServerSnapshot` an `useSyncExternalStore` weiter.

### Neu
- **Einheitliches Escape-Verhalten in Suchfeldern (`#959`–`#963`, `#971`):** Escape leert zuerst das aktive, gefüllte Suchfeld und stoppt die Weitergabe an übergeordnete Dialoge, Modi oder `window`-Listener in `PlanWizard`, `LektionFenster` und `UebungFenster` (`#959`, samt `schliessenBeiEsc`-Schutz), `DateiBaum`, `MitTutor` (Quellen- und Sitzungssuche) und `ReiterLinks` (`#960`), `Lektionsliste`, `NotizenUebersicht` und `VorlesungSuche` (`#961`), `Einstellungen` und `CortexKachelUebersicht` (`#962`) sowie `Explorer` und `PdfOrdner` (`#963`). Laufende IME-Kompositionen (`isComposing` oder `keyCode === 229`) bleiben in den sieben zuletzt genannten Suchfeldern (`#961`–`#963`, `#971`) unberührt und lassen Escape nicht nach außen durch.
- **IME-Sicherheit bei Enter und Escape (`#965`, `#967`–`#970`):** `useFokusFalle` (`#965`), `KartenEditor` (`#967`), Inline-Felder in `Bearbeiten` (`#968`), `ThemaNotiz` (`#969`) und das Eingabefeld im `TutorPanel` (`#970`) respektieren laufende IME-Kompositionen (`isComposing` oder `keyCode === 229`) bei Enter, `Ctrl+Enter`/`Ctrl+S` und Escape, sodass Kompositionen nicht vorzeitig gespeichert, verworfen oder geschlossen werden. Escape in `Bearbeiten`, `ThemaNotiz` und `TutorPanel` bleibt dabei vom `window`-Listener abgeschirmt.

### Technisch
- **Einheitliche `FilterLeiste` in Nachrichten, Cortex-Übersicht und Ablage (`#955`, `#956`, `#957`, schon in `v0.8.72` enthalten):** `Nachrichten.tsx` (`#955`), `CortexUebersicht.tsx` (`#956`) und `Ablage.tsx` (`#957`) nutzen jetzt ebenfalls die gemeinsame `FilterLeiste` samt `FilterLeerZustand` (`app/src/design/FilterLeiste.tsx`); das doppelte Filter-, Such- und Leerzustands-CSS wurde jeweils entfernt. In den Nachrichten wandert der Fokus beim Zurücksetzen aus dem Leerzustand zurück ins Suchfeld.

## v0.8.72 (24. Dezember 2026)

Umlaut-Umschreibungen (`ae`, `oe`, `ue`) sowie Umlaut- und `ß`-tolerante Suche durchgängig in allen App-Suchen, der Vorlesungs-Volltextsuche samt Live-Markierung, Cortex, PDF-Ordnern, Inspektor, Nachrichten, Tutor-Verlauf, Dateiauswahl, Dialogen, geführtem Tutor und Whiteboard-Flächenmenü, die einheitliche `FilterLeiste` im Entwickler-Inspektor sowie ein Layout-Fix für den Eingang bei 800 px Breite (Linux und Windows). Enthält die 12 PRs seit `v0.8.71` (`#943`–`#954`) und trägt `#942` nach, das schon mit `v0.8.71` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu
- **Umlaut-Umschreibungen (`ae`, `oe`, `ue`) in allen App-Suchen (`#943`):** Die neue Hilfsfunktion `enthaelt()` (samt `falte()` in `app/src/lernen/liste.ts`) findet Umlaute jetzt auch in Umschreibung (z. B. „uebung“ → „Übung“, „groesse“ → „Größe“, „waerme“ → „Wärme“) und umgekehrt, ohne `normalisiere()` für Gleichheitsvergleiche zu verändern oder bestehende Treffer wie „ell“ → „Aktuell“ zu verlieren; `ue` nach `a`/`e`/`q` (außer vor `b`) bleibt unverändert. Das Ranking für Verweise und Wechsler teilt `stellenRang`.
- **Vorlesungs-Volltextsuche und Live-Markierung (`#942` schon in `v0.8.71` enthalten, `#944`, `#950`):** Sowohl die Kern-Suche (`crates/lern-core/src/vorlesung/ansicht.rs`, `#942`, `#950`) als auch die Live-Zählung und -Markierung in `VorlesungSuche.tsx` (`#944`, `#950`) finden jetzt Umlaute, `ß` und Digraphen (`ae`/`oe`/`ue`, mit derselben Ausnahme für `ue` nach `a`/`e`/`q` außer vor `b`) und rechnen Treffer-Spannen sauber auf die Originalzeichen zurück.
- **Umlaut-, `ß`- und Digraphen-Suche in weiteren Ansichten (`#945`, `#946`, `#947`, `#948`, `#949`, `#951`, `#953`):** Dieselbe Normalisierung (`normalisiere()` + `enthaelt()`) gilt jetzt einheitlich auch in Cortex-Übersicht und Cortex-Kacheln (`#945`, `#951`), PDF-Ordner-Filter und Entwickler-Inspektor (`#946`), Nachrichten, Tutor-Verlauf und Dateiauswahl (`#947`), Plan-Assistent, Lektion- und Übungs-Dialogen (`#948`), geführtem Tutor (`quellenAngebot` und `filtereSitzungen`, `#949`) sowie in der Bild- und Whiteboard-Suche des Whiteboard-Flächenmenüs (`#953`).
- **Einheitliche `FilterLeiste` im Entwickler-Inspektor (`#954`):** `InspektorPanel.tsx` nutzt jetzt die gemeinsame `FilterLeiste` samt `FilterLeerZustand` (`app/src/design/FilterLeiste.tsx`) mit dem „Nur Fehler“-Schalter als `children`; das eigene Filter- und Leerzustands-CSS in `inspektor.css` wurde entfernt.

### Behoben
- **Eingang bei 800 px Breite (`#952`):** `.ansicht.eingang` hält bei eingeklapptem linkem Griff denselben `padding-left`-Abstand wie Einstellungen und Fach-Ansicht (`max(var(--seite-rand), calc(var(--reiter-klapp-breite) + var(--s2)))`), sodass der 24 px breite Griff die Eingabefelder und die Vorschlagsliste nicht mehr abschneidet.

## v0.8.71 (24. Dezember 2026)

Umlaut- und `ß`-tolerante Suche in Feedback, Sternbild, Einstellungen, Notizbaum und Ablage (sowie nachgetragen in Chronik, Dateisuche und Whiteboard-Übersicht), die einheitliche `FilterLeiste` inkl. Umlaut-Suche in Podcast-Mediathek, Vorwissen-/Fragen-Zettel und Eingang sowie drei Layout-Fixes für Plan-Assistent, Fach-Ansicht und Bühnen-Hinweis (Linux und Windows). Enthält die 9 PRs seit `v0.8.70` (`#932`–`#940`) und trägt `#926`, `#927`, `#928`, `#930` und `#931` nach, die schon mit `v0.8.70` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu
- **Umlaut- und `ß`-tolerante Suche in weiteren Ansichten (`#930` und `#931` schon in `v0.8.70` enthalten, `#934`, `#938`, `#940`; zudem `#926`, `#927`, `#928` schon in `v0.8.70` enthalten):** Die Suche in Feedback (`#930`), Sternbild (`#931`), Einstellungen (`#934`), Notizbaum (`#938`) und Ablage (`#940`) sowie in Gehirn-Chronik (`#926`), Dateisuche (`#927`) und Whiteboard-Übersicht (`#928`) nutzt jetzt durchgängig das gemeinsame `normalisiere()` (`app/src/lernen/liste.ts`). Begriffe werden auch ohne Umlautpunkte, in zerlegter Unicode-Form (NFD) und mit `ss` statt `ß` gefunden (z. B. „warme“ → „Wärme“, „grosse“ → „Größe“).
- **Einheitliche `FilterLeiste` in Podcast-Mediathek, Vorwissen-/Fragen-Zettel und Eingang (`#932`, `#933`, `#935`):** Podcast-Mediathek (`#932`, `PodcastMediathek.tsx`), Vorwissen-/Fragen-Zettel (`#933`, `Zettel.tsx`) und Eingang (`#935`, `Eingang.tsx`) nutzen jetzt die gemeinsame `FilterLeiste` samt `FilterLeerZustand` (`app/src/design/FilterLeiste.tsx`) und `normalisiere()` für die Suche; das eigene Filter-, Such- und Leerzustands-CSS wurde jeweils entfernt.

### Behoben
- **Plan-Assistent und Feedback-Symbol (`#936`):** `.dialog.plan-wizard` lässt auf schmalen und mittelbreiten Fenstern seitlich Platz für das schwebende Feedback-Symbol, sodass sich beide nicht mehr überlappen. Bei eingeklappter rechter Tutor-Spalte hebt `.feedback-symbol` nicht mehr nach oben ab, weil die ausgeblendete Leiste dort im DOM bleibt; bei offenem modalem Dialog bleibt das Symbol weiterhin über der unteren Tutor-Leiste.
- **Fach-Ansicht bei 800 px Breite (`#937`):** Bei eingeklapptem rechtem Tutor-Griff hält `.ansicht.fach-ansicht` jetzt auch mit offener linker Leiste Abstand zum rechten Griff (`padding-right` mit `--reiter-klapp-breite: 24px`). Außerdem entfällt das zusätzliche `margin-left` zwischen den beiden `.fach-reiter-neu`-Knöpfen, sodass „Vorlesung aus Datei“ bei 800 px nicht mehr allein in eine zweite Zeile umbricht.
- **Bühnen-Hinweis neben offener rechter Tutor-Spalte (`#939`):** Der schwebende Bühnen-Hinweis (`.buehne-hinweis`) weicht einer offenen rechten Tutor-Spalte über das wiederverwendete `--feedback-tutor-breite` sauber aus und hält über `--buehne-links-rand` Abstand zur offenen linken Leiste samt unteren Reitern, sodass Tutor-Eingabefeld und Senden-Knopf frei bleiben. Im Fensterkopf bleibt der Hinweis weiter im Fluss.

## v0.8.70 (24. Dezember 2026)

Ein klarerer Update-Hinweis mit Versionsvergleich, Fortschrittsbalken und „Später“, umlauttolerante Suche im Fach-Leseplan sowie ein genauerer Leer-Zustand in „Fehler nachüben“, dazu Fixes für Ladefehler in der Vorlesungs-Detailansicht und das Feedback-Symbol bei offenen modalen Dialogen sowie die Umstellung weiterer Listen auf die gemeinsame `FilterLeiste` im Hintergrund (Linux und Windows). Enthält die 8 PRs seit `v0.8.69` (`#915`, `#919`–`#925`) und trägt `#917` und `#918` nach, die schon mit `v0.8.69` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu
- **Update-Hinweis mit Versionsvergleich, Fortschrittsbalken und „Später“ (`#915`):** Der Update-Hinweis in der Kopfzeile zeigt den Versionsvergleich (`v<aktuell> → v<neu>`), beim Laden einen Fortschrittsbalken mit Prozentangabe und im Ruhezustand einen „Später“-Knopf, der den Hinweis nur in der Kopfzeile und bis zum nächsten Start ausblendet (das Update bleibt unter Einstellungen › Über & Updates erreichbar). Auf schmalen Kopfzeilen weichen Vergleich und Zusatztexte zuerst, nie die Knöpfe; Fehlergründe stehen zusätzlich im Tooltip.
- **Umlauttolerante Suche im Fach-Leseplan (`#920`):** Die Suche normalisiert Titel, Quelle, Themen und Eingabe über `normalisiere()`, sodass auch Begriffe ohne Umlautpunkte (z. B. „dampfung“ → „Dämpfung“, „ubung“ → „Übung“) und in zerlegter Unicode-Form (NFD) gefunden werden.
- **Genauerer Leer-Zustand bei „Offen“ in „Fehler nachüben“ (`#921`):** Da der Kern höchstens die größten Punktverluste liefert, behauptet die Ansicht nicht mehr „Nichts mehr offen.“, sondern zeigt „Keine der gezeigten mehr offen.“.

### Behoben
- **Zurück-Knopf bei Ladefehler einer Vorlesung (`#924`):** Schlägt das Laden in `VorlesungDetail` fehl, erscheint derselbe `Zurück`-Knopf wie in der normalen Detail-Kopfzeile, sodass Filter- und Suchstand der Liste erhalten bleiben. Zudem hält `.ansicht.fach-ansicht` bei schmalen Fenstern (z. B. 800×720) Abstand zum eingeklappten linken Griff.
- **Feedback-Symbol bei modalen Dialogen (`#925`):** Ist die Tutor-Seitenleiste rechts angedockt und ein modaler Dialog (`.dialog-schleier:not([hidden])`, z. B. Tastaturkürzel-Übersicht, „Was ist neu“ oder Whiteboard-Übersicht) geöffnet, bleibt `.feedback-symbol` am rechten Fensterrand (`--feedback-tutor-breite: 0px`), statt nach links über den Dialog geschoben zu werden.

### Technisch
- **Gemeinsame `FilterLeiste` weiter ausgerollt (`#917` und `#918` schon in `v0.8.69` enthalten, `#919`, `#922`, `#923`):** Gehirn-Chronik (`#917`, `Chronik.tsx`), Whiteboard-Übersicht (`#918`, `Uebersicht.tsx`), Vorlesungsliste (`#919`, `Vorlesungen.tsx`, Filterwerte ohne Leerzeichen), Kartenliste (`#922`, `KartenListe.tsx`, `FilterLeiste` um optionales `children` erweitert) und Feedback-Threads (`#923`, `FeedbackThreadAnsicht.tsx`) nutzen jetzt die gemeinsame `FilterLeiste` (`app/src/design/FilterLeiste.tsx`); das doppelte Filter-, Such- und Leerzustands-CSS wurde jeweils entfernt.

## v0.8.69 (24. Dezember 2026)

Status-Filter und Suche in Kartenliste, mündlichem Prüfungsprotokoll, Applets, Fach-Leseplan, Vorlesungen und „Fehler nachüben“, Fortschrittsbalken und Tastatursteuerung im Mini-Test sowie ein klarerer Mikrofon-Status beim Diktieren, dazu Fixes für das Auftrag-/Üben-Panel im Markdown-Editor und den Abstand des Neuigkeiten-Dialogs bei 800×720 sowie die gemeinsame `FilterLeiste` im Hintergrund (Linux und Windows). Enthält die 12 PRs seit `v0.8.68` (`#902`, `#904`–`#914`) und trägt `#899` und `#900` nach, die schon mit `v0.8.68` hinausgingen. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu
- **Applet-Rahmen mit Neuladen und Zustandszeile (`#899`, schon in `v0.8.68` enthalten):** Applet- und Tafel-Rahmen haben eine gemeinsame Leiste mit ihrem Stand (lädt, bereit, antwortet nicht, angehalten) und einem Knopf zum Neuladen oder Neustarten (Erklärkacheln auf dem Whiteboard zeigen sie nur beim Laden und bei Fehlern); sie ersetzt die beiden getrennten Hinweise. Beim Neustart wird ein neuer iframe mit derselben Sandbox eingehängt, und Szenen sowie Voreinstellungen der Lektion werden erneut übergeben.
- **Auftragspunkte am Rand filtern (`#900`, schon in `v0.8.68` enthalten):** Der Randbereich „Auftrag“ bietet ab zwei Einträgen die Filter Alle, Offen und Erledigt mit Anzahl. Als erledigt zählt nur ein Urteil zum aktuellen Text; Veraltetes, Unklares und Ungeprüftes bleibt offen.
- **Mikrofon-Status beim Diktieren (`#904`):** Der bereite Diktat-Knopf zeigt beim Darüberfahren oder Tastaturfokus „Bereit Alt+D“, fehlgeschlagene Aufnahmen erscheinen rot und bieten „Erneut versuchen“ (außer wenn das Sprachmodell fehlt). Nur noch Zustandswechsel sind als Live-Region markiert statt jeder Sekunde der Uhr. Im Feedback-Feld stehen Meldungen über dem Feld, Aktionen in der Fehlerzeile liegen zusammen in einer Zeile, und „verarbeitet“ bleibt in der Reiterzeile sichtbar.
- **Kartenliste nach Status filtern (`#905`):** Filtert nach Alle, Fällig und Gesperrt mit Anzahl innerhalb von Suche und Thema; „Fällig“ nutzt dasselbe Prädikat wie `faelligHeute`. Die Suche lässt sich mit `×` und `Esc` leeren, ein Knopf setzt Suche, Thema und Status zurück und fokussiert die Suche. Ein nach einem Neuladen verschwundenes Thema filtert nicht mehr versteckt weiter.
- **Stand-Filter im mündlichen Prüfungsprotokoll (`#906`):** Filtert bewertete Themen nach Alle, Sitzt, Wacklig und Lücke mit Live-Zählern; bei leerem Filter führt „Alle zeigen“ zurück. Änderungen an einem Stand nutzen weiterhin den ursprünglichen Index der Bewertung.
- **Applets eines Fachs suchen und filtern (`#907`):** Der Reiter „Applets“ durchsucht Titel und Themen und filtert nach Alle, Bereit und (sobald mindestens ein Applet defekt ist) Defekt mit Anzahl. Fällt das letzte defekte Applet weg, springt der Filter auf „Alle“ zurück.
- **Fach-Leseplan filtern und durchsuchen (`#908`):** Filtert Abschnitte nach Alle, Offen, Gelesen und (falls vorhanden) Pflicht mit Anzahl und sucht live nach Abschnitt, Quelle oder Thema.
- **Fortschrittsbalken und Tastatur im Mini-Test (`#909`):** Zeigt den Fortschritt als Balken; Zifferntasten wählen die angezeigte Option, `Enter` prüft und geht weiter. Knöpfe behalten ihr `Enter`, gehaltene Tasten lösen nicht doppelt aus, und Ziffern wechseln während des Durchlaufs nicht den Reiter des Fachs.
- **Vorlesungen eines Fachs suchen und filtern (`#910`):** Suche über den Titel sowie Filter für Alle, Offene Marker und Mit Text mit Anzahl. Auswahl und Suche bleiben erhalten, wenn man eine Vorlesung öffnet und zurückkommt.
- **Fehler nachüben filtern (`#913`):** Ab zwei Teilaufgaben zeigt „Fehler nachüben“ die Filter Alle, Offen und Geschafft mit Anzahl sowie „X von Y allein geschafft“. Ein leerer Filter bietet „Alle zeigen“; eine andere Prüfung startet ohne Filter, und bleibt nach einer Korrektur nur eine Teilaufgabe übrig, gilt wieder „Alle“.

### Behoben
- **Auftrag-/Üben-Panel im Markdown-Editor (`#911`):** Auf niedrigen oder schmalen Fenstern (z. B. 800×720) wird das Panel über dem Editor kompakter begrenzt (`clamp(7rem, calc(40vh - 8rem), 22rem)`). `.explorer-inhalt` bleibt der einzige Scroll-Container, sodass die Scrollposition beim Auf- und Zuklappen erhalten bleibt und die Coach-Zeile sichtbar bleibt.
- **Abstand im Neuigkeiten-Dialog (`#912`):** Bei 800×720 hält der „Was ist neu“-Dialog symmetrisch Abstand zum schwebenden Feedback-Symbol (analog zur Tastaturkürzel-Übersicht aus `#898`). Ab 1280 px Breite bleibt er unverändert 860 px breit.

### Technisch
- **Link-Vorschau-Komponente (`#902`):** Neue Komponente `LinkVorschau` (`app/src/link/`) mit Domain-Badge, 1-Klick-Kopieren samt „Kopiert“-Rückmeldung (über die gemeinsame Zwischenablage-Hilfe) sowie Lade-, Leer-, Fehler- und „Erneut laden“-Zustand; leere URLs sperren Kopieren und Öffnen, ein URL-Wechsel setzt Status und Timer zurück. Noch nicht in die App-Ansichten eingebunden.
- **Gemeinsame `FilterLeiste` (`#914`):** Auswahl mit Zählern, Live-Suche und Leer-Zustand von Applets (`#907`) und Leseplan (`#908`) liegen gemeinsam in `app/src/design/FilterLeiste.tsx`. Im Leseplan steht die Suche dadurch neben der Auswahl, und der Leer-Zustand entspricht dem der Applets.

## v0.8.68 (24. Dezember 2026)

Das Sternbild als vierter Reiter im Gehirn mit Suche und Stand-Filter, Fortschritt und Nachrunde beim Wiederholen, Filter und Suche für Gehirn-Chronik, Whiteboards, Dateien und Feedback-Threads, eine sortierbare Lektionsliste, eine Schrittleiste im Lernplan, Fortschritt beim PDF-Einlesen und mehr Überblick bei Whiteboard-Kamera und Live-Blick, dazu Fixes für Datei-Änderungen des Tutors, doppelte Löschen-Symbole und die Tastaturkürzel-Übersicht (Linux und Windows). Enthält die 14 PRs seit `v0.8.67` (`#885`–`#898`) und trägt `#884` nach, das schon mit `v0.8.67` hinausging. Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen der nächsten Version nachgetragen.

### Neu
- **Sternbild im Gehirn (`#894`, `#896`):** „Gehirn“ hat einen vierten Reiter „Sternbild“ mit den Aussagen als Sternen und blassen Sternen für Themen ohne Aussage. Die Suche geht über Titel, Aliase, Aussage, Fach und Thema; `Enter` oder ein Klick auf einen Treffer holt den Knoten ins Bild. Der Stand-Filter trennt Alle, Offen, Lücken und Sicher, jeweils mit Anzahl. Der Filter nach Fach und Thema gilt auch hier. `←`/`→` wechseln in der Reiterleiste den Reiter, im Himmel gehen die Pfeiltasten von Stern zu Stern.
- **Fortschritt und Nachrunde beim Wiederholen (`#884`, schon in `v0.8.67` enthalten):** Ein Balken mit Zähler zeigt, wie viele Karten der Sitzung erledigt sind; bei „Wusste ich nicht“ bleibt er stehen, bis die Karte erledigt ist. Am Ende startet „Nochmal-Karten direkt üben“ eine Sitzung nur mit den Karten, die mit „Wusste ich nicht“ oder „Mit Mühe“ bewertet wurden. Gab es keine, steht dort „Alles sitzt.“
- **Gehirn-Chronik filtern (`#885`):** „Was ist passiert“ lässt sich nach Art filtern (z. B. Lektion, Aufgabe, Tutor, Karten), jeweils mit Anzahl, und beim Tippen durchsuchen. Der Filter zeigt nur Arten, die in der Chronik vorkommen.
- **Whiteboard-Übersicht (`#888`):** Whiteboards lassen sich nach Fach filtern, auch „Ohne Cortex“, jeweils mit Anzahl, und nach Titel, Fach und Datum durchsuchen. `Esc` leert zuerst nur die Suche und schließt erst danach die Übersicht.
- **Dateien nach Typ filtern (`#889`):** Über dem Dateibaum filtern PDF, LaTeX, Notizen und Bilder die Dateien, jeweils mit Anzahl und zusammen mit der Suche. Gezeigt werden nur Typen, die es gibt; ohne Treffer setzt ein Knopf beides zurück.
- **Lektionsliste sortieren (`#891`):** Sortiert wird nach „Kapitel“, „Offene zuerst“ oder „Titel A–Z“; die Wahl bleibt gespeichert. Die beiden letzten gelten über Kapitel und Fächer hinweg, jede Zeile nennt dafür ihr Thema. „Filter zurücksetzen“ steht neben dem Trefferzähler, sobald ein Filter aktiv ist, und lässt die Sortierung stehen.
- **Schrittleiste im Lernplan (`#890`):** „Plan anpassen“ zeigt alle fünf Schritte in einer Leiste, erledigte mit Häkchen. Besuchte Schritte sind anklickbar, ohne dass Eingaben verloren gehen; noch nicht besuchte sind gesperrt.
- **PDF-Einlesen mit Fortschritt (`#887`):** Unter Einstellungen › Dateien & Daten zeigt ein Balken eingelesene und gesamte PDFs mit Prozent. Je nach Stand heißt der Knopf „Neu einlesen“, „Jetzt prüfen“ oder „Anhalten“. Ab vier PDF-Ordnern gibt es eine Suche.
- **Whiteboard-Kamera (`#892`):** Das Kamera-Fenster zeigt den Modus, aktive Bild-Anpassungen (Drehung, Spiegelung, Kontrast) und wann zuletzt ein Bild gesendet wurde. Drehen, Spiegeln und Kontrast stehen getrennt von Kalibrieren und Foto.
- **Live-Blick (`#893`):** Der Streifen zeigt die Quelle und den Stand, neu auch „Gestört“ bei einem Fehler. „Quelle wechseln“ öffnet mit einem Klick die Auswahl; dort sind die aktive und die Standard-Quelle gekennzeichnet, und Pfeiltasten, `Pos1` und `Ende` wählen.
- **Feedback-Threads filtern (`#886`):** Im Entwicklermodus lassen sich die Threads nach Alle, Offen und Beantwortet filtern, jeweils mit Anzahl, und durchsuchen. Threads ganz ohne Antwort und ohne offenen Punkt stehen nur unter „Alle“. `Esc` leert zuerst nur die Suche.

### Behoben
- **Datei-Änderungen des Tutors (`#895`):** Der Tutor bekommt mit jeder Frage seine fünf neuesten Datei-Änderungen mit, zurückgenommene sind als rückgängig markiert; er streitet sie in späteren Antworten nicht mehr ab. Die Leiste mit „Rückgängig“ und „Behalten“ erscheint im Tutor-Fenster, wenn kein Editor sie schon zeigt, also auch ohne geöffnete Datei. Das Ereignis `bearbeitet` hat dafür zusätzlich das Feld `neu_angelegt`, eine Migration braucht es nicht.
- **Ein Löschen-Symbol in Suchfeldern (`#897`):** Unter Linux (WebKitGTK) stand neben dem eigenen `×` noch das eingebaute Symbol. Jetzt ist es in allen Suchfeldern ausgeblendet, ein Test hält das fest.
- **Tastaturkürzel-Übersicht (`#898`):** Bei 800×720 überlappt der Dialog das runde Feedback-Symbol nicht mehr (8 px Abstand). Ab 1280 px Breite bleibt er unverändert.

## v0.8.67 (23. Dezember 2026)

Gezielte Nachübung direkt aus der Probeprüfung, Prüf-Siegel für Rechenzeilen im Lösungsblatt, Tastaturkürzel-Übersicht mit `?`, Pomodoro-Vorlagen, Filter und Suche für Zettel, Notizen, Vorlesungen, Podcasts, Eingang, Ablage, Nachrichten, Cortex und Einstellungen, ein klarerer Sync-Status, ein durchsuchbarer Live-Trace im Entwickler-Inspektor und geprüfte Symbole in Erklär-Kacheln, dazu Fixes für den Neustart nach einem Update, Tafeln auf der Bühne, das Feedback neben dem Tutor und den LaTeX-Editor im Split (Linux und Windows). Enthält die 21 PRs seit `v0.8.66` (`#859`, `#863`–`#877`, `#879`–`#883`). Was danach noch vor dem Release-Merge auf `main` landet, geht mit hinaus und wird in den Notizen von `v0.8.68` nachgetragen.

### Neu
- **Gezielt nachüben nach der Probeprüfung (`#868`):** In der schriftlichen Auswertung steht bei jeder Aufgabe mit Punktabzug „Gezielt nachüben“, im mündlichen Protokoll bei jedem Thema, das wackelt oder fehlt. Ein Klick startet die Nachübung im Tutor, wenn die Aufgabe schon korrigiert ist, sonst öffnet er das Übungsfenster mit dem Thema. Sitzt alles, steht statt der Knöpfe ein kurzer Hinweis.
- **Prüf-Siegel im Lösungsblatt (`#859`):** Rechenzeilen, die der Tutor ins Lösungsblatt schreibt, tragen am Rand „geprüft“, wenn die App den Schritt ohne KI nachgerechnet hat, oder „Widerspruch“ mit dem Grund. Das Siegel gilt nur für den Schritt gegen seine Bezugszeile, nicht für den Ansatz oder die ganze Lösung. Nicht prüfbare Zeilen und ältere Blätter zeigen keins, und im PDF-Druck fehlt es. Das neue Feld `pruef_siegel` ist optional, eine Migration braucht es nicht.
- **Tastaturkürzel-Übersicht (`#870`):** `?` öffnet und schließt außerhalb von Eingabefeldern eine Übersicht der Kürzel für Allgemein und Bühne, Navigation, Tutor, Whiteboard, Lektion und Wiederholen; `Esc` schließt sie auch. Über einem offenen Dialog erscheint sie nicht.
- **Pomodoro-Vorlagen (`#871`):** Im Timer unter „Pomodoro“ stellen `15/3`, `25/5` und `50/10` Lernzeit und Pause mit einem Klick ein. Eigene Zeiten gehen weiterhin, und ein laufender oder pausierter Timer verliert beim Wechsel keine Zeit.
- **Zettel filtern und durchsuchen (`#872`):** Zettel am Whiteboard und im Tutor lassen sich nach Alle, Offen und Erledigt filtern, jeweils mit Anzahl, und beim Tippen durchsuchen (Text und Hinweis). `Esc` leert zuerst nur die Suche; ohne Treffer setzt ein Knopf beides zurück.
- **Notizen schneller finden (`#873`):** Der Filter im Notiz-Baum findet Titel, Datei- und Ordnernamen, klappt passende Ordner auf und zeigt die Zahl der Treffer. `Esc` oder `×` leert ihn; danach ist der Baum wieder auf- und zugeklappt wie vorher.
- **Fundstellen in der Vorlesung (`#874`):** Die Suche in den Vorlesungen markiert Treffer in Abschnitten, Markern und Transkript, zählt sie (`1 / N`) und springt mit `Enter`, `Umschalt+Enter` oder den Pfeilen von einer Stelle zur nächsten. `Esc` leert die Suche.
- **Podcast-Mediathek filtern (`#875`):** Die Podcasts eines Fachs lassen sich nach Gespräch, Briefing und Prüfungs-Drill filtern und nach Titel, Quellen und Kapiteln durchsuchen.
- **Eingang filtern (`#876`):** Vorschläge im Eingang lassen sich nach ihrer Art filtern (z. B. Formel, Begriff, Aufgabe), jeweils mit Anzahl, und durchsuchen. Der Filter zeigt nur Arten, die gerade im Eingang liegen.
- **Ablage filtern (`#877`):** Die Ablage lässt sich nach Lernpfaden, Tafeln, Applets und Unterlagen filtern, jeweils mit Anzahl, und durchsuchen. Beim Wechsel von Fach oder Thema werden Filter und Suche zurückgesetzt.
- **Nachrichten filtern (`#881`):** Die Nachrichten lassen sich nach Alle und Ungelesen filtern, jeweils mit Anzahl, und nach Titel und Grund durchsuchen. Gelesen ist eine Meldung, sobald du sie öffnest; das merkt sich die App nur auf diesem Gerät, für die letzten 200 Meldungen.
- **Cortex filtern (`#883`):** Die Cortex-Übersicht lässt sich nach Alle, Aktiv, Prüfung (Termin steht noch an) und Pausiert filtern, jeweils mit Anzahl, und nach Fach, Prüfer, Themen, nächster Frist und Ordnern durchsuchen. `Esc` oder `×` leert die Suche, ohne Treffer setzt ein Knopf beides zurück.
- **Suche in den Einstellungen (`#882`):** Das Suchfeld zeigt die Zahl der passenden Abschnitte, findet auch „OpenRouter“ und lässt sich mit `×` oder `Esc` leeren. Ohne Treffer nennt ein Hinweis den Suchbegriff und bietet „Suche leeren“ an.
- **Sync-Status auf einen Blick (`#879`):** Das Sync-Fenster zeigt, wann zuletzt synchronisiert wurde („vor 3 Min.“, genaue Zeit im Tooltip), und kennzeichnet Offline, Sync-Fehler und Konflikte. Ein Klick auf das Konflikt-Zeichen öffnet den Konflikt-Dialog. Der Knopf heißt „Jetzt synchronisieren“, nach einem Fehler oder offline „Erneut versuchen“, und ist während des Abgleichs gesperrt.
- **Geprüfte Symbole in Erklär-Kacheln (`#863`):** Beim Bau einer Erklär-Kachel meldet die App dem Tutor Formelzeichen mit zwei Bedeutungen sowie falsche Vorzeichen und fehlendes `i` in typischen Formeln der Quantenmechanik (Energie- und Impulsoperator, ihre Quadrate, Feldoperatoren). Klare Fehler gehen als Befund zum Berichtigen zurück; Doppelbelegungen im Fließtext sind nur Hinweise. Der Tutor kennt dieselben Regeln auch in Erklärungen und Lernstunden.
- **Live-Trace durchsuchen (`#880`):** Im Entwickler-Inspektor (Einstellungen › Dateien & Daten, standardmäßig aus) lässt sich der Live-Trace nach Ereignis, Fehlercode, Kategorie, Status und Zeit durchsuchen. Die Filter für Kategorie und „Nur Fehler“ zeigen die Anzahl; `Esc` leert die Suche, ohne Treffer setzt ein Knopf alles zurück.

### Behoben
- **Neustart nach einem Update (`#865`):** Unter Linux (AppImage) startet die neue Version erst, wenn die alte beendet ist, und ohne Reste aus deren Mount. Lässt sie sich nicht starten, bleibt die App offen, statt still zu verschwinden; steht das Fenster nach 15 s noch, bietet eine Karte „Jetzt neu starten“ an. Den Neustart macht die alte Version, deshalb wirkt das erst beim Update von `v0.8.67` auf die nächste Version. Unter Windows startet weiter der Installer die App neu.
- **Tafel-Nachschub auf der Bühne (`#866`):** Ist die Bühnenseite schon offen, erscheint eine neue Tafel dort ohne Klick auf „Zeigen“. Der Hinweis (`Alt+Z`) bleibt, wenn die Seite geschlossen ist, dort eine Lektion läuft oder du gerade in ein Feld außerhalb der Bühne tippst.
- **Feedback neben dem Tutor (`#864`, `#867`):** Das Feedback-Fenster und das runde Feedback-Symbol stehen links neben der offenen Tutor-Spalte, auch bei 800 px Breite, und verdecken weder Chat und Eingabezeile noch den Live-Blick-Knopf.
- **LaTeX-Editor im Dateien-Split (`#869`):** Mit LaTeX und Markdown übereinander schrumpft der Editor nicht mehr auf fast nichts (800×720 mit offenem Tutor: 177 statt 16 px). Reicht der Platz nicht, scrollt die Spalte; der untere Teil des Coachs liegt dann weiter unten. Auftrag und Üben nutzen im LaTeX-Coach die volle Breite.

## v0.8.66 (23. Dezember 2026)

Zwei Dateien nebeneinander in „Dateien“, OpenRouter als Komplettlösung mit einem einzigen Schlüssel, ehrliches Karten-Wiederholen mit „Erst produzieren“ und Diktieren in weiteren Feldern, dazu Fixes für Textdateien im Tutor, das Lösungsblatt in schmalen Fenstern und den Tutor-Chat (Linux und Windows). Enthält die 7 PRs seit `v0.8.65` (`#854`–`#858`, `#860`, `#861`).

### Neu
- **Split-Screen in Dateien (`#856`):** Zwei Dateien lassen sich nebeneinander öffnen und bearbeiten, z. B. PDF links und Markdown-Notiz rechts, über den Knopf „Nebeneinander“ in der Kopfzeile des Baums oder „Nebeneinander öffnen“ im Kontextmenü. Der Ziehgriff (25–75 %, auch per Tastatur) merkt sich die Breite. Die aktive Spalte ist gekennzeichnet; dort öffnet der Baum, und ihre Datei bekommt der Tutor. Ist die Dateiseite schmaler als 640 px, stehen die Spalten übereinander. Dieselbe Datei steht nie in beiden Spalten; nach einem Neustart kommt nur die aktive Datei zurück.
- **OpenRouter mit einem Schlüssel (`#860`):** Ein einziger OpenRouter-Schlüssel deckt Tutor, Vorbereitung, Korrektur, KI-Probeprüfung, Blatt-Lesen und Einstufung ab, ohne Rückfall auf einen fehlenden Schlüssel eines anderen Anbieters. Vorlagen für das normale und das schnelle Modell gibt es mit einem Klick im Onboarding und in den Einstellungen, daneben bleibt die freie Eingabe `provider/model`. Der Verbindungstest unterscheidet auf Deutsch ungültigen Schlüssel, fehlendes Guthaben, unbekanntes Modell und zu viele Anfragen.
- **„Erst produzieren“ beim Wiederholen (`#854`):** Vor dem Aufdecken gibt es ein optionales Feld zum Tippen (mit Formelvorschau) oder Diktieren; `Strg+Enter` deckt daraus auf, ohne Eingabe geht es wie bisher mit Knopf oder Leertaste. Wer etwas eingegeben hat, sieht danach „Deine Antwort“ bei der Musterlösung. Prüfpunkte stehen nur noch in der Checkliste, nicht doppelt in der Musterlösung.
- **Diktieren in weiteren Feldern (`#861`):** Den Diktier-Knopf gibt es jetzt auch im Plan-Tutor, in der Themen-Notiz und in der schriftlichen und mündlichen Probeprüfung. In der schriftlichen Probeprüfung läuft der Timer dabei weiter; mit der Abgabe endet eine laufende Aufnahme und das Antwortfeld ist gesperrt.

### Behoben
- **Textdateien im Tutor (`#855`):** Der Tutor findet und erstellt freigegebene `.md`-, `.tex`-, `.txt`- und `.bib`-Dateien auch ohne offene Datei im Explorer, samt 1-Klick-Undo. Umlaute in zerlegter Unicode-Form und ungenaue Pfade führen bei schon eingelesenen Dateien nicht mehr zu Duplikaten, neue Dateien landen im Datei-Vault ihres Ordners. Über die MCP-Brücke schreibt `datei_bearbeiten` nur noch mit Freigabe und nie mit `--nur-lesen`. Undo stellt weiter den Stand vor der Tutor-Änderung her; was du danach selbst geändert hast, geht dabei verloren.
- **Lösungsblatt neben dem Tutor (`#857`):** Im Übungs-Whiteboard wird das Lösungsblatt samt Kopfleiste auf die sichtbare Breite links neben dem Tutor eingerahmt, auch bei 1024 und 800 px und nach Größenänderungen, solange du die Ansicht nicht selbst verschoben hast.
- **Tutor-Chat (`#858`):** Interne Didaktik-Prüfzeilen stehen nur noch im App-Protokoll. Eine ausdrückliche Formelfrage („Welche Formel …“) gibt die Formel für diesen Zug frei, gesetzt in KaTeX; ungefragt bleibt sie gesperrt. Erkannt werden bisher nur Fragen mit dem Wort „Formel“, und im Live-Sprachmodus ändert sich nichts.

## v0.8.65 (23. Dezember 2026)

Pädagogischer Lernplan mit sichtbaren Gründen je Block, Einstieg-Kurzcheck und Abschluss „Ins Gehirn übernehmen“ mit echtem Speichern, Neustart der Einrichtung samt geschützter Gefahrenzone sowie Fixes für alle 14 Funde aus dem Auto-Test von `v0.8.64` (Linux und Windows). Enthält die 8 PRs seit `v0.8.64` (`#845`–`#852`).

### Neu
- **Pädagogischer Lernplan mit Gründen je Block (`#846`):** `plan::didaktik` ordnet die offenen Posten einer Woche deterministisch und ohne KI: Grundlagen vor Aufbauthemen, höchstens zwei Blöcke eines Fachs am Stück, solange ein anderes Fach weiterkann, nach neuem Stoff etwas zum Abrufen, danach nahe Prüfungen (unter 14 Tagen), fällige FSRS-Karten und Lücken. „Weiter“, Tagesvorschlag und Plan-Assistent nutzen dieselbe Reihenfolge. Die Gründe stehen als Chips im Plan-Assistenten, auf der Vorschlagsseite unter „Planungsinfo“ und auf der Startseite; der Tutor bekommt dieselben Verteilungsregeln. Die Regeln ordnen nur vorhandene Posten und legen keine eigenen Wiederholungsblöcke an. Das Dateiformat bleibt unverändert.
- **Einstieg-Kurzcheck & Abschluss „Ins Gehirn übernehmen“ (`#849`, `#852`):** Beide Dialoge der Whiteboard-Kacheln speichern jetzt echt. Der Kurz-Check schreibt Antworten und Ergebnis in den Verlauf des Whiteboards (der erste Versuch zählt, auch nach „Nochmal“), die Kopie-Kachel aktualisiert sich sofort. Der Abschluss übernimmt die Auswahl je Karte, Merkpunkt und Formel einmal je Lektion; wer ihn ohne Entscheidung schließt, sieht im Tutor-Fenster „Abschluss noch offen“. Einen Abschluss-Vorschlag gibt es nur nach einer vorbereiteten Lektion, nicht nach einer Übung oder auf einem freien Whiteboard.
- **Einrichtung neu starten & Gefahrenzone (`#845`):** Unter Einstellungen › Dateien & Daten öffnet „Einrichtung (Onboarding) erneut starten“ den Erststart noch einmal. „Lokale App-Einstellungen zurücksetzen …“ verlangt das Eintippen von `ZURÜCKSETZEN`, zeigt vorher, was zurückgesetzt wird und was bleibt, und entfernt nur eine feste Liste lokaler Schlüssel. Vault, Schlüsselbund, Handschrift-Blätter und Entwürfe bleiben unberührt.

### Behoben
Zusammen mit dem Einstieg-Kurzcheck (`#852`) sind damit alle 14 Funde aus dem Auto-Test von `v0.8.64` behoben.

- **Probeprüfung & Datei-Bearbeitung (`#848`):** Eine laufende schriftliche Probeprüfung lässt sich nach einem App-Neustart fortsetzen oder abgeben, statt den Tutor gesperrt zu lassen. Startdialog und Kopfzeile zeigen Fachnamen statt roher IDs; ohne echte Aufgaben startet keine schriftliche Prüfung mehr mit leeren Dummy-Aufgaben. `datei_bearbeiten` löst Pfade gegen die lokalen Datei-Vaults auf, statt ein Duplikat im Lern-Vault anzulegen, und lehnt mehrdeutige Pfade ab.
- **Fachgrenze & PDF-Öffnen (`#850`):** Die Fachgrenze gilt auch für verschachtelte Fachordner; fremde PDFs öffnen sich erst, wenn du das Fach nennst. `suche` öffnet eine PDF nur noch, wenn mehr als die Hälfte der Themenwörter auf der Seite oder im Dateinamen steht.
- **Schreibblatt, Stift & schmale Fenster (`#847`):** Das A4-Schreibblatt wird höchstens auf 100 % vergrößert und nicht mehr abgeschnitten, „Nur Stift“ und aktive Stift-Werkzeuge werden beim Wechsel des Whiteboards zurückgesetzt, und die Köpfe von Whiteboard und Tutor bleiben bei 800 px Breite lesbar.
- **Oberfläche & Tempo (`#851`):** Das Timer-Popover schließt sich bei Dialogen und Ansichtswechseln, durch das Fenster „Neue Dateien“ scheint keine Trennlinie mehr, die Reiter der Heute-Seite sind unabhängig von anderen Ansichten gestaltet, das Feedback-Symbol überlappt „Senden“ und „Weiter“ nicht mehr, und die Wechsel zu Tutor und Gehirn sind schneller.

## v0.8.64 (23. Dezember 2026)

Einheitliches Matrix-Whiteboard (WF1/WF2) mit produktiven Kacheln und direktem A4-Schreibblatt samt „Korrigieren“, vereinte Cortex-UI mit 5-Schritt-Steckbrief-Assistent und KaTeX-Notationstabelle, Probeprüfung schriftlich und mündlich (WF3) mit Timer und harter Tutor-Stummschaltung, PDF-/Paper-/Markdown-Begleit-Board (WF4) mit „Frag zu dieser Stelle“ und Datei-Auswahl, deterministischer Rechen-Prüfkern mit SI-Einheitenäquivalenz und deutschem Dezimalkomma, 2-Wege-Feedback-UI mit harter iframe-Sandbox sowie gezielte Fixes für UI, Explorer, Heute, Timer, Tutor, Lösungsblatt und Mitternachts-Lernzeit (Linux und Windows). Enthält 7 PRs seit `v0.8.63` (`#837`–`#843`); `#834` und `#835` waren bereits im Tag `v0.8.63` enthalten und werden hier nachgetragen.

### Neu
- **Einheitliches Matrix-Whiteboard (WF1/WF2) & A4-Schreibblatt (`#838`):** Löst die alten Struktur-Ansichten 1:1 durch das gemeinsame Matrix-Whiteboard (`BrettFlaeche` + `planOrt`) ab. Produktive Kacheln (`abfrage` inkl. MC, Lücke, Zuordnen, Reihenfolge, Einsortieren, Fehler finden, Vorhersage, Feynman 2×2 und Kurz-Check; `anwendung`; `kopie`), Matrix-Raster-Rahmen mit Titel außen, einheitliche Rechenrahmen, A/B/C-Buchstaben, Blur-Aufdecken, strikte `max-width: 1160px`, „Zurück auf Anfang“ an 3D-Kacheln sowie Einstiegs- und Abschluss-Pop-ups laufen ohne `dev/`-Imports. Das In-App-A4-Schreibblatt und „Wo schreibst du?“ (`schreibort`) öffnen standardmäßig direkt im Lösungsblatt samt „Korrigieren“-Knopf (flusht die Leinwand und schickt immer die aktive Seite an den Tutor).
- **Vereinte Cortex-UI & 5-Schritt-Steckbrief-Assistent (`#834`, bereits in `v0.8.63`, nachgetragen):** Führt alle vier Cortex-Einstiege (Cortex-Tab, Gehirn-Klick, Dateien › Als Cortex einrichten, Was-fehlt-noch-Banner) auf eine gemeinsame `CortexDetailAnsicht` und einen 5-Schritt-`SteckbriefAssistent` zusammen. Ergänzt die KaTeX-Notationstabelle (`NotationsTabelle`) mit Abweichungs-Kennzeichnung und Inline-Pflege, Direktstarts (Lektion, Übung, Probeprüfung inkl. Hilfsmittel-Übergabe), `aufgespart`-Schalter sowie sicheres `cortex_auffrischen` ohne Überschreiben manueller Rollen.
- **Probeprüfung schriftlich & mündlich WF3 (`#839`):** Verdrahtet die Tauri-Bridge (`pruefung.rs`, `probe_starten_optionen`, `probe_tutor_gesperrt`), den Prüfungs-Timer in `PruefKopfLeiste` (inkl. „Zeit: AUS“, Start/Pause/Stopp, 5-Minuten-Hinweis und Auto-Abgabe bei `00:00`), die Board-Kacheln `pruefblatt` und `pruefbilanz`, das 3-Zonen-`PruefWhiteboard`, den zentralen `ProbeStartDialog` an allen vier Einstiegen sowie die harte Laufzeit-Stummschaltung im Tutor-Core während aktiver schriftlicher Prüfungen (`unberuehrt: true -> false` erst bei echter Abgabe).
- **Mit PDF, Paper & Markdown lernen WF4 (`#842`):** Ergänzt das idempotente Begleit-Board (`bretter/begleit.rs`), exakte Anker und „Frag zu dieser Stelle“ direkt an der Auswahl, die Datei-Auswahl über `DateiBaum` mit automatischer Fach-Zuordnung nach Ordner sowie strengen Begleit-Modus (alle Kachel-Werkzeuge gezählt; Zitate heben keine Sperre auf).
- **Deterministischer Rechen-Prüfkern & Matrix-Bestell-Tools (`#837`):** Erweitert `cortex::mathe`, `schrittpruefung` und `pruefen::rechnen` um SI-Einheitenäquivalenz, Umrechnung mit Dimensionsfehlermeldungen (inkl. Schutz für deklarierte Variablen und rein symbolische Formeln) und deutsches Dezimalkomma (`dezimalkomma_zu_punkt`). Stimmt Whiteboard- und Übungs-MCP-Tools sowie Tutor-Prompts auf Matrix-Raster, neue Kachel-Formen (`abfrage`, `anwendung`, `kopie`) und `schreibort` ab.
- **2-Wege-Feedback-UI & harte iframe-Sandbox (`#835`, bereits in `v0.8.63`, nachgetragen):** Ergänzt den Opt-in-Schalter „Entwickler“ unter Einstellungen › Dateien & Daten (standardmäßig aus), das Anti-Nerv-Badge am Feedback-Knopf (nur bei offenen Rückfragen oder A/B/C-Vorschauen), die 2-Wege-Thread-Ansicht mit 1-Klick-Aktionen und Offline-Queue-Flush sowie die streng isolierte A/B/C-Vorschau in `<iframe sandbox="">` mit harter CSP, `</style>`-Breakout-Schutz und Text-Fallback.

### Behoben
- **7 UI-, Explorer-, Heute- & Timer-Fixes (`#840`):** Deutlicher Hover für alle Knöpfe der Markdown-Kopfzeile, breiteres Umbenennen-Feld (Knopfreihe weicht nach unten aus), Tutor klappt auch bei offener Tafel ein und bringt sie beim Ausklappen zurück, Plan-Wizard mit klappbaren Gruppen und Filter, Knöpfe der Heute-Seite oben rechts neben der KW-Wahl, Klick auf den Vorbereitungs-Chip öffnet das große Fenster sowie neu gegliedertes Timer-Popover.
- **3 Tutor- & Lösungsblatt-Fixes (`#841`):** Die Angabe auf der Lösungsblatt-Kachel stammt wörtlich aus dem Text des Blatts (inkl. `Aufgabe 1.2` / `9.2`), PDFs eines anderen Fachs öffnen weder `suche` noch `zeige_pdf` ohne explizite Fachnennung oder laufenden Plan-Bezug (nummerierte Ordner behalten ihren Elternpfad), und aktives Fach samt Vorbereitungsstand stehen im Kontext, sodass Vorbereitetes nicht doppelt gestartet wird.
- **Mitternachts-Grenze bei Lernzeit (`#843`):** Behebt ein Mitternachts-Grenzproblem im `lernzeit`-Test von `lern-mcp` (stdio).

## v0.8.63 (22. Dezember 2026)

Produktiver LaTeX-Arbeitsplatz direkt an Whiteboard-PDFs mit sicherem Compiler-Runner und SyncTeX, direktes Bearbeiten und Öffnen von `.md`/`.tex`/`.txt`/`.bib`-Dateien durch den Tutor samt Live-Reload und 1-Klick-Undo, ein schneller Fast-Path im freien Chat und Editor mit direktem Dateikontext, der schreibgeschützte Entwickler-Inspektor mit Rust-Live-Trace und 1-Klick-Diagnosepaket, das neue 2-Spalten-Showcase für „Was ist neu“, reparierte Knöpfe im Explorer-Neu-Panel sowie die Kern-Grundlagen für 2-Wege-Feedback-Threads und das Matrix-Raster (Linux und Windows).

### Neu
- **LaTeX-Arbeitsplatz WBC1 (`#824`):** Produktiver Editor direkt an PDF-Kacheln mit sicherem Compiler-Runner, SyncTeX, Live-PDF-Vorschau ohne Vault-Schreibzugriff, Cache-Invalidierung samt Reload unter Erhalt von Seite, Scrollposition und Zoom sowie Übernahme des letzten grünen Builds beim Schließen. Tasten, Klicks und Kontextmenü aus dem Editor sind in beiden Modi vom Whiteboard abgeschirmt; im aufgeklappten Modus weichen Nachbarkacheln aus.
- **Tutor-Datei-Edit (`#830`):** Sicheres Bearbeiten und Öffnen freigegebener `.md`-, `.tex`-, `.txt`- und `.bib`-Dateien über `lern-core`, `lern-mcp` und Tauri-Befehle mit Live-Reload, Konfliktschutz bei ungespeicherten Änderungen in `MdDatei`, Pending-Open-Puffer bei Tab-Wechsel, Baum-Aktualisierung im Explorer und 1-Klick-Undo samt Rollback bei Schreibfehlern.
- **Fast-Path im freien Chat & Editor (`#831`):** Einfache Rückfragen im freien Chat und neben dem Datei-Editor laufen mit Aufwand `low` ohne Decision-Router, Kachel-Hinweis und Didaktik-Regie; eine offene `.md`- oder `.tex`-Datei geht mit Pfad und Inhalt (höchstens 12 000 Zeichen) direkt als Kontext mit (auch neben einem laufenden Board, wo die volle Pipeline anbleibt). Fachfragen, Lektion, Übung und Vorbereitung behalten die volle Pipeline.
- **Ehrlicher Entwickler-Inspektor INSP1 (`#826`):** Standardmäßig ausgeschalteter Opt-in-Schalter unter Einstellungen › Dateien & Daten mit schreibgeschütztem Live-Trace (echte Dauer und Fehlerstatus), Read-only DB-Sicht, `nurFehler`-Filter, ehrlicher LLM-Kategorie, kanonischen Fehlercodes und sperrfreiem, anonymisiertem 1-Klick-Diagnosepaket.
- **2-Wege-Feedback-Kern (`#833`):** `lern-core::feedback_thread` und Tauri-Befehle für 2-Wege-Feedback-Threads, serialisierte Offline-Queue (`FEEDBACK_IO_LOCK`), Auto-Kontext, Anti-Nerv-Badge und gehärtete HTML-/CSS-Sanitization (Entity-Dekodierung, Fixpunkt-Schleife, Fail-Closed für ungeschlossene Tags/`url()`). Die UI-Anbindung folgt separat.

### Behoben & Kern
- **Was-ist-neu-Popup als 2-Spalten-Showcase (`#828`):** Entfernt den alten Fake-Vorschau-Dialog aus Einstellungen › Über & Updates, baut `NeuPopup` auf nummerierte Feature-Tabs (`01`, `02`, …) mit Tastaturnavigation, SVG-/Medien-Vorschau und zweispaltige Bugfixes um und dokumentiert das Format hier.
- **Explorer Neu-Panel (`#832`):** Zustimmen, Speichern und „Alle zustimmen“ wirken sofort: die Zeilen verschwinden beim Klick und der Baum zeigt die Art ohne Warten auf das Neulesen; Fehler stehen im offenen Fenster und die Dateien kommen zurück.
- **Matrix-Raster & Assembler-Abgleich WB-A2 (`#829`):** Kacheln können feste Zellen (`col`, `row`, `spanB`, `spanH`) im Matrix-Raster reservieren (Pfeile und Striche belegen keine Zelle). Neue Kachel-Arten (`abfrage`, `anwendung`, `kopie`), Felder (`rechenrahmen`, `aufdecken`), `UebungWunsch.schreibort` und der deterministische Abgleich `G1`–`G6` mit Tauri-Befehl liegen im Kern bereit (alte Bretter und Wünsche bleiben kompatibel; die UI folgt).

## v0.8.62 (22. Dezember 2026)

Zwei dringende Fixes für den Tutor: „Theorie vorbereiten“ hängt nicht mehr endlos, und der Tutor antwortet unter Windows wieder schnell. Dazu ein Schreibblatt mit engem PNG-Export und Radierer-Vorschau, der neue Cortex-Kern mit harter Sperre für aufgesparte Altprüfungen sowie Härtung von Sicherheit, Tempo und Stabilität (Linux und Windows).

### Neu
- **Schreibblatt & Stift SW12 (`#817`):** „↓ PNG“ schneidet das Bild eng auf die beschriebene Fläche zu (der PDF-Export behält ganze A4-Seiten), ein Kreis zeigt beim Radieren die Trefferzone, und die Leiste zählt die Striche („12 Striche“, „3 von 12 ausgewählt“).
- **Cortex-Kern WF6 (`#823`):** Notation, Quellen-Rollen (Hauptskriptum, Zweitskript, Lösung zu, ignorieren) und Prüfungs-Angaben stehen allein in `cortexe/*.md`; der SQLite-Cache wird daraus abgeleitet. Als `aufgespart` markierte Altprüfungen sind in allen Dateilisten, in der Suche und beim Lesen über `lern-mcp` sowie im Tutor hart gesperrt. Das Werkzeug `cortex_auffrischen` nimmt neue Dateien auf, ohne eigene Einstellungen zu überschreiben.
- **Mini-Test-Vault (`#822`):** Der Tauri-Befehl `mini_test_vault_erstellen` legt mit einem Aufruf einen kleinen, isolierten Physik-Test-Vault in einem temporären Ordner an und rührt den echten Vault nie an. Einen Knopf in der Oberfläche gibt es dafür noch nicht.

### Behoben
- **Theorie vorbereiten hängt nicht mehr endlos (`#820`):** Der Schritt endet nach 120 s ohne neue Kachel, spätestens nach 8 Minuten. Der Grund steht im Popover und in `.lern/app.log`, fertige Kacheln und der Plan bleiben erhalten, und die Übung lässt sich mit „Ohne Theorie starten“ trotzdem beginnen. Der Fehler betraf alle Systeme.
- **Tutor wieder schnell unter Windows (`#825`):** Schlüsselbund, Budget-Log und die TLS-Zertifikatsprüfung konnten im Decision-Router jede Tutor-Runde blockieren, ohne dass die 800-ms-Frist griff. Diese Arbeit läuft jetzt auf einem eigenen Faden; nach 800 ms geht die Runde ohne sie weiter. Ein hängender Router-Endpunkt wird 10 Minuten übersprungen, und `.lern/app.log` hält je Runde die Dauer der Phasen in Millisekunden fest.
- **Sicherheit (`#821`):** Tauri-Befehle lehnen Symlinks ab, die aus dem Vault hinausführen, und prüfen die Größe von Texten und Bildern, bevor sie sie verarbeiten; Tests sichern den Schutz gegen Pfad-Traversal und Panics ab. Wer `cortex/`, `.sync-v2` oder einen Ordner unter `notizen/` als Symlink angelegt hat, bekommt dort jetzt eine Fehlermeldung.
- **Tempo im Kern (`#819`):** Der Vault-Index liest unveränderte Dateien nicht neu, der Datei-Cache blockiert andere Leser nicht mehr beim Kopieren, und viele Dateiänderungen auf einmal werden gebündelt statt beliebig verschoben.
- **Kamera, Liveblick, Podcast & Sprache (`#815`, `#818`):** Kamera, Mikrofon und Audio werden beim Schließen und Wechseln sofort freigegeben, verspätete Antworten verworfen, Fehler bei Aufnahmen angezeigt, und die Player-Tasten stören beim Tippen nicht.
- **Abdeckung & LaTeX (`#816`):** Die Parser verkraften BOM, CRLF, Mehrbyte-UTF-8, sehr tiefe Verschachtelung und ungültige SyncTeX-Koordinaten.

## v0.8.61 (22. Dezember 2026)

Schreibblatt mit fünf Farben per Zifferntaste, umfärbbarer Auswahl und „Nur Stift zeichnet“, flüssigere große Whiteboards, die mündliche Prüfung an die Tauri-Befehle angeschlossen, ein drift-fester Pomodoro-Timer sowie breite Härtung von Oberfläche und Kern gegen Doppelklicks, veraltete Antworten und beschädigte Dateien (Linux und Windows).

### Neu
- **Schreibblatt & Stift SW9–SW11 (`#793`, `#804`, `#811`):** Farbpalette mit fünfter Farbe Ocker und Farbwahl per Zifferntasten `1`–`5`, Linienstärken-Schnellwahl Dünn/Normal/Dick, Strich- und Bereichs-Radierer mit sauberem Undo auch mitten im Radierzug (`#793`); Schalter „Nur Stift zeichnet“ in der Leiste, Handballenschutz auch dann, wenn die Hand vor dem Stift aufliegt, und per Test abgesicherte Strichbreite nach Stift-Druck (`#804`); markierte Striche umfärben, ihre Stärke ändern und mit den Pfeiltasten verschieben (Umschalt = zehnfacher Schritt), jeweils als ein Undo-Schritt (`#811`).
- **Mündliche Prüfung PP5-5 (`#792`):** `MuendlichPruefung` lädt Themen-Stand und Abfrage-Reihenfolge über `muendlich_stand_laden` und den deterministischen Prüfer-Prompt ohne Hilfen über `muendlich_modus_prompt`, mit Lade-, Leer- und Fehlerzustand. Die Oberfläche ist noch nicht in die App-Ansichten eingebunden.
- **Whiteboard-Tempo (`#790`):** `BrettFlaeche` rendert nur noch Kacheln im und nahe am sichtbaren Ausschnitt (Viewport-Culling). Ausgewählte, fokussierte und gerade bearbeitete Kacheln bleiben erhalten; ist der Ausschnitt oder eine Kachel noch nicht gemessen, wird sie gezeigt (Fail-Open).

### Behoben
- **Pomodoro-Timer (`#798`):** Die Zeit kommt aus der Uhr statt aus gezählten Ticks und stimmt auch nach Ruhezustand und im Hintergrund; das Timer-Feld ist per Tastatur bedienbar.
- **Oberflächen-Feinschliff & Race-Guards (`#794`, `#796`, `#799`, `#802`, `#805`, `#806`, `#807`, `#809`, `#812`, `#813`):** Veraltete asynchrone Antworten werden verworfen und Timer und Listener aufgeräumt in Vorlesungen und PDF-Quellen (`#794`), Notizen (`#799`), Lernen (`#805`), Zettel (`#806`), Einstellungen und Update (`#807`), Heute-Himmel und Tag (`#809`), Arbeitsort und Ablage (`#812`) sowie Plan-Wizard und Eingang (`#813`). Entprellte Suche in der Cortex-Übersicht (`#796`) und in Notizen (`#799`), Schutz vor Doppelklicks in Wiederholen (`#802`), Einstellungen, Ablage, Plan-Wizard und Eingang, Eingabefeld-Schutz für Tastenkürzel in Wiederholen und Lernen sowie memoisierte Listen.
- **Kern-Stabilität S3–S10 (`#791`, `#795`, `#797`, `#800`, `#801`, `#803`, `#808`, `#810`):** Deterministischer Bretter-Test (`#791`) sowie Härtung gegen Grenzfälle, beschädigte Dateien und Mehrbyte-UTF-8 in Sync v2 und Backup (`#795`), Lektion und Frontmatter (`#797`), PDF-Text und -Anmerkungen (`#800`), Kalender und Zeitplan (`#801`), Formel- und Schrittprüfung (`#803`), Fortschritt und Lernzentrale (`#808`) sowie Aufgaben- und Skript-Cache (`#810`).

## v0.8.60 (22. Dezember 2026)

Schreibblatt mit Bereichs-Auswahl, Physik-Formen, Duplizieren und „Seite leeren“, Dialoge mit Fokus-Falle, Windows-sichere Dateinamen, zwischengespeicherte Markdown-Blöcke, die Grundlage für die mündliche Prüfung sowie Stabilitäts-Fixes für Tutor, App-Protokoll und Wiederholungsplanung (Linux und Windows).

Punkte mit „seit v0.8.59“ stecken schon im vorigen Release und stehen hier noch einmal, damit die Reihe vollständig ist.

### Neu
- **Schreibblatt & Stift SW5–SW8 (`#766`, `#773`, `#781`, `#788`):** Bereichs-Auswahl per Rahmen (Knopf „Auswahl“ oder V) zum Verschieben und Löschen von Strichen (`#773`), Formen-Hilfe für Pfeil, Rechteck und Kreis mit Shift für 15°-Raster, Quadrat und Kreis (`#781`), ausgewählte Striche duplizieren (Strg+D) und „Seite leeren“, beides mit Strg+Z rücknehmbar (`#788`). Echtzeit-Glättung, Shift-Geraden und die Kurzbefehle S, M, R und L (`#766`) seit v0.8.59.
- **Mündliche Prüfung PP5-1 bis PP5-4 (`#777`, `#780`, `#782`, `#787`):** Themen-Auswertung und Abfrage-Reihenfolge in `lern_core::muendlich_auswertung` (`#777`), deterministischer Prüfer-Zustandsautomat mit höchstens zwei Nachbohr-Runden und ohne Hilfen in `lern_agent::muendlich_modus` (`#780`), strenge Prüfungs-Oberfläche `MuendlichPruefung` (`#782`) sowie die Tauri-Befehle `muendlich_stand_laden` und `muendlich_modus_prompt` (`#787`). Die neue Oberfläche ist noch nicht in die App-Ansichten eingebunden; `#787` behebt außerdem eine Fehlerantwort von `lern-mcp`, die über stdio verloren gehen konnte.
- **Lernen & Übungsformen (`#767`, `#769`, `#771`, `#774`):** Deterministischer Übungsformen-Mixer `uebungsMix` (`#774`), noch nicht in die App-Ansichten eingebunden. Seit v0.8.59: Gruppen-Chips und Sortierung nach Name in der Cortex-Übersicht (`#771`, dort nicht aufgeführt; Kachel-Vorschau und die Sortierung nach letzter Änderung und Kachelanzahl sind angelegt, `FachThemen.tsx` liefert die Daten dafür aber noch nicht), Selbst-Abfrage „Gewusst“ / „Nochmal“ mit Wiederhol-Runde im Abdeck-Modus (`#769`) sowie die Lückentext- und Formelblock-Übung (`#767`, noch nicht eingebunden).
- **Bedienung & Barrierefreiheit (`#776`, `#779`):** Fokus-Falle, Escape-Handling und Fokus-Rücksprung für Dialoge (`useFokusFalle`, eingebunden in `Dialog.tsx`, `#776`) sowie eine zentrale Tastatur-Kürzel-Prüfung mit Eingabefeld-Schutz (`app/src/tastatur/kuerzelSchutz.ts`, `#779`), die die bestehenden Kürzel noch nicht nutzen.

### Behoben
- **Markdown-Block-Cache (`#778`):** Unveränderte Blöcke kommen aus einem begrenzten LRU-Cache (höchstens 500 Blöcke), sodass eine laufende Antwort nur den wachsenden Block neu rendert; überlange Texte und extreme Verschachtelung erscheinen als einfacher Text, statt das Fenster einzufrieren.
- **Windows-sichere Dateinamen (`#783`):** Der Explorer lehnt beim Anlegen und Umbenennen verbotene Zeichen, reservierte Gerätenamen (z. B. `CON`), Pfadtrenner, Punkte und Leerzeichen am Rand sowie Namen über 200 Zeichen mit klarem Hinweis ab.
- **Tutor-Cleanup (`#784`):** Timer, Ziehen-Listener, Tauri-Abos und veraltete asynchrone Antworten werden beim Schließen und beim Wechsel von Sitzung oder Whiteboard zuverlässig aufgeräumt.
- **Hartes Limit für `app.log` (`#775`):** Die Datei bleibt auch bei sehr langen Zeilen unter 256 KiB und behält die neuesten ganzen Zeilen.
- **FSRS-Grenzfälle (`#786`):** Ungültige und extreme Werte, Uhrzeit-Sprünge und sehr hohe Wiederholungszahlen werden in Planung und Kartenbewertung abgefangen.
- **Whiteboard-Viewport-Culling (`#785`):** Helfer `ermittleSichtbareKacheln`, der die sichtbaren Kacheln eines Whiteboards bestimmt; noch nicht ins Whiteboard eingebunden.
- **Seit v0.8.59 (`#765`, `#768`, `#770`, `#772`):** Schnellere Vault-Suche und Indexierung (`#765`), Lazy-Chunk für Fächer (`#768`), gehärtete MCP-Größen- und Zeitgrenzen (`#770`) sowie Speicherhygiene für Bilder und Screenshots (`#772`, dort nicht aufgeführt).

## v0.8.59 (22. Dezember 2026)

Absturz-Erkennung beim nächsten Start mit 1-Klick-Diagnose-Feedback, Schreibblatt & Stift mit umschaltbaren Rastern, Mehrseiten, HiDPI-Export, 1-Klick-Live-Blick und Windows-Pen-Feinschliff, ein Decision-Model-Router vor dem Live-Assembler, Whiteboard-Abdeck-Modus, wechselbarer Abfragemodus im Wiederholen, gruppierte Cortex-Übersicht mit Schnellfilter sowie Tempo- und Stabilitäts-Fixes für PDFs, Sprache, Suche, Datei-Index und Seitenleiste (Linux und Windows).

### Neu
- **Absturz-Erkennung & 1-Klick-Feedback (`#748`):** Erkennt unerwartete Abstürze beim nächsten Start (lokaler Lauf-Marker `.lern/lauf-marker.json` mit Breadcrumbs, neue `panics.log`-Einträge, unter Windows best effort Event ID 1000) und zeigt oben ein wegklickbares Band „Absturz als Feedback melden“ / „Ignorieren“. Diagnose-Daten werden strikt bereinigt (Benutzer- und Vault-Pfade, E-Mails, API-Schlüssel und Tokens); der Feedback-Dialog bekommt ein Opt-in-Häkchen für bereinigte Log-Zeilen (Standard aus, beim Absturz-Feedback an, bei öffentlichem GitHub-Feedback gesperrt).
- **Schreibblatt & Stift SW2 + SW3 (`#752`, `#754`):** Umschaltbare Raster (kariert, liniert, punktiert, blanko), 2-Layer-Canvas (Raster und Tinte getrennt), Mehrseiten und HiDPI-Export im Lösungsblatt (`app/src/brett/stift/`) sowie 1-Klick-Live-Blick direkt im Schreibblatt (`LiveBlickAnschluss.tsx`, `uebungBruecke.ts`).
- **Windows-Pen-Feinschliff SW4 (`#757`):** Radierer-/Barrel-Taste des Stifts schaltet vorübergehend auf den Radierer und danach zurück, Handballenschutz mit 400-ms-Cooldown nach dem Stiftheben und `touch-action: none` im Schreibmodus, erweiterte Werkzeugleiste mit 4 Stiftfarben, 3 Strichstärken, Textmarker, Strich- bzw. Vektor-Punkt-Radierer, Strg+Z/Strg+Y und gespeicherter Werkzeugauswahl (`SchreibLeinwand.tsx`, `Loesungsblatt.tsx`).
- **Stift SW5: Glättung, Geraden und Kurzbefehle (`#766`):** Leichte Echtzeit-Glättung der Stiftpunkte ohne Nachlauf, Geraden-Modus (Shift halten oder Knopf „Gerade“) mit optionalem Einrasten in 15°-Schritten und Einzeltasten-Kurzbefehle S (Stift), M (Marker), R (Radierer) und L (Gerade) im Schreibblatt (`SchreibLeinwand.tsx`, `glaettung.ts`, `verlauf.ts`).
- **Zuordnen- und Lückentext-Übung (`#762`, `#767`):** Neue Komponenten `ZuordnenUebung` für Zuordnungsaufgaben und `LueckentextUebung` für Lückentexte und Formelblöcke (`app/src/wiederholen/`); noch nicht in die App-Ansichten eingebunden.
- **Decision-Model-Router (`#753`):** Schlanker Katalog-Router (alle Live-Assembler-Vorlagen plus neutral) vor dem deterministischen Live-Assembler in `lern-core::decision_router` und `lern-ki-http::decision_router`: 800-ms-Timeout, Konfidenz ≥ 0.70 (sonst neutral), 0-ms-Fail-Safe-Fallback auf die Heuristik ohne Schlüssel, bei Fehler, Budget-Sperre oder ausgeschaltetem Schalter, Telemetrie im App-Log und 19-Fälle-Physik-Benchmark; Schalter unter Einstellungen › Verbindungen.
- **Lernen & Übersicht (`#755`, `#759`, `#760`, `#769`):** Whiteboard-Abdeck-Modus zum Aus-dem-Kopf-Abfragen (`app/src/brett/abdecken/`, `#755`) mit Selbsteinschätzung „Gewusst“ / „Nochmal“ je aufgedeckter Kachel, Zählern in der Leiste und einer Wiederhol-Runde, die nur die Nochmal-Kacheln wieder abdeckt (`#769`), Wechsel zwischen „Auswahl (leicht)“, „Frei antworten (schwer)“ und „Auf & Ab“ im Wiederholen samt Tastaturbedienung (`#759`) sowie gruppierte Whiteboard-/Kachel-Übersicht im Cortex mit Schnellfilter (`CortexKachelUebersicht.tsx`, `#760`).

### Behoben
- **Tempo & Stabilität (`#751`, `#756`, `#758`, `#761`):** PDF-LRU-Seiten-Cache (höchstens 14 Canvas-Seiten) und sauberes Render-Cancel (`#756`); begrenzte Audio- und TTS-Warteschlangen, atomares Abbrechen und gehärtetes Aufräumen beim Barge-In bzw. Stopp (`#758`); entprellte Suche in Vorlesungen und Explorer sowie memoisierte Seitenleisten-Bäume und -Listen (`#761`); im Hintergrund vereinfachte Brett- und Agent-Helfer (`#751`).
- **KaTeX-Cache (`#763`):** Gehärteter LRU-Cache für Formeln mit Makro-Hash im Schlüssel und eigenem Cache für `formelFehler`.
- **Vault-Suche & Datei-Index (`#765`):** Gehärtete Suche und Indexierung in `lern-core::index` mit Grenzen (höchstens 32 Ordnerebenen und 50 000 Dateien), übersprungenen Symlinks, Dateien über 4 MiB und Binärdateien (8-KiB-NUL-Probe), Ausschnitten erst nach Ranking und Kürzung sowie Zeichen-Faltung nur bei Bedarf.
- **Fächer als eigener Lazy-Chunk (`#768`):** `fachFarbe` liegt jetzt in `app/src/ansichten/faecherHelfer.ts` (Re-Export aus `Faecher.tsx`), damit die Fächer-Ansicht ohne Vite-Warnung getrennt nachgeladen wird.
- **MCP-Härtung (`#770`):** Größen- und Zeitgrenzen für MCP-Anfragen sowie JSON-RPC-konforme Fehlercodes (`-32700`, `-32600`, `-32602`) statt reiner HTTP-Fehler in `lern-mcp`.

## v0.8.58 (21. Dezember 2026)

Windows-Stylus-Engine für Whiteboard und Lösungsblatt mit hochauflösender Eingabe, Bézier-Glättung, Handballenschutz, temporärem Radierer und Undo/Redo, Windows-Absturz-Fix beim Übung-Erstellen mit 16-MB-Stacks, Heap-Futures und sofort geflushtem Schritt-/Panic-Logging, das Review-#5-Robustheitspaket für Alltag, Whiteboard-Kacheln, Kern/Sync/Backup/Live-WS/MCP sowie Bretter/Agent und gezielte Test- und Code-Härtung (Linux und Windows).

### Neu
- **Windows-Stylus-Engine für Whiteboard & Lösungsblatt (`#743`):** Ergänzt hochauflösende Eingabe über `getCoalescedEvents()` mit Fallback, druckabhängige Strichbreite (Fallback bei Maus bzw. Druck `0`/`0.5`), C1-stetige quadratische Bézier-Glättung (Midpoint-Smoothing) für Live- und gespeicherte Striche, automatische Palm-Rejection bei Stifterkennung plus persistenten „Nur Stift“-Schalter in Whiteboard- und Lösungsblatt-Leiste, temporären Radierer über Stift-Rückseite (`button 5` / `buttons & 32`) und Stift-Seitenknopf (`buttons & 2` bei `pen`, Kontextmenü nur während bzw. 500 ms nach temporärem Radieren unterdrückt) sowie einen begrenzten Undo-/Redo-Verlauf mit konsistenter `ersetzt`-Kette, Teilfehler-Sicherheit und frischen IDs bei Redo (Strich, Radierer, Brett leeren; Buttons und `Strg+Z` / `Strg+Y` / `Strg+Umschalt+Z`).

### Behoben
- **Windows-Absturz-Fix & geflushtes Schritt-Logging (`#745`):** Konfiguriert einen 16-MB-Linker-Stack für Windows (`/STACK:16777216` bzw. `-Wl,--stack,16777216` in `app/src-tauri/build.rs`) sowie 16-MB-Worker- und Blocking-Thread-Stacks für Tauris Tokio-Laufzeit vor `tauri::Builder::default()`, lagert große Async-Futures in `tutor_uebung`, `tutor_lektion`, `tutor_frei`, `tutor` und `lern-ki-http` (`bezahlt_mit_kern`, `frei_zug_innen`) per `Box::pin` mit `size_of`-Schutztests auf den Heap aus, kapselt `notify`-Watcher-Callbacks und `Drop` in `AenderungsWache` per `catch_unwind`, flusht und synchronisiert (`sync_data()`) jede Zeile in `app.log` und `panics.log` sofort und protokolliert zeitgestempelte Vorbereitungsschritte (`vorbereiten_start`, `vorbereiten_ok`, `wache_start`, `runde_start`, `erster_chunk`, `runde_ok`/`runde_abbruch`/`runde_fehler`).
- **Alltags-Robustheit in Einstellungen, Tag, Wiederholen & Erstem Start (`#738`):** Serialisiert Speicher-Aufrufe in `KartenGrenzenEinstellung` über eine Promise-Kette samt Refs, entfernt in `PlanTutor.senden` bei Fehlern Tutor- und Nutzer-Blase sauber vor dem Zurückschreiben des Eingabetexts, zeigt in `FristNeu` und `parseTodoEingabe` bei reinen Datums-Eingaben ohne Text einen klaren Hinweis, prüft `sitzung !== null` in `kartenStimme.runde` vor `api.bewerten`, ergänzt im ersten Start (Schritt 2) eine Ein-Satz-Erklärung zu Cortex und vereinheitlicht die Abschlussknöpfe in Check-in („Tag starten“) und Checkout („Tag abschließen“).
- **Whiteboard-UI, Applet-Timer, Tutor-Restore & Kacheln (`#739`):** Prüft `n.hoehe` in `Erklaer` auf `Number.isFinite` und `> 0`, normalisiert doppelte `$$`-Delimiter in `eigeneFormel` und fängt `breite`/`hoehe <= 0` in `bild` ab, schützt Kachel-/Auswahl-Drags per `!(e.buttons & 1)` gegen hängendes Ziehen nach verlorenem `pointerup`, verhindert Divisionen durch null bei `bis <= von` in `Graph`, filtert leere Sackgassen-Stationen in `wegStationen`, ergänzt In-Flight-Guards, `disabled`-Zustände und Unmount-Cleanup in `BrettProbe`, `Herkunft` und `WebKachel`, räumt `PULS_MS`-Intervalle (`erklaer.js`) und Timeouts nach `bereit` (`selbsttest.ts`) auf und markiert den Tutor-Arbeitsort erst nach erfolgreichem `whiteboardsListe()`.
- **Kern-, Sync-, Backup-, Live-WS- & MCP-Robustheit (`#740`):** Schreibt verwaiste Karten direkt nach `&o.path` statt den Vault-Pfad doppelt anzuhängen, liest Sitzungen in `tutorsicht::Lage::laden` und `wobinich::laufend` über `zuruecksetzen::lesen` (`Sicht::Lernstand` bzw. `Sicht::Alles` für abgegebene Prüfungen), gleicht `IGNORIERTE_ORDNER` in `sync_v2::abgleich::ordner_sammeln` fallunabhängig ab, zieht `sync_sperre` in `backup::auto_backup` vor die Tagesprüfung gegen doppelte Auto-Backups, schützt `setupComplete` sowie WebSocket-Send/Close in `gemini_live` mit Timeouts und erlaubt in `lern-mcp::schreiben` gültige Core-Frontmatter-Felder (`farbe`, `eintippen`, `tiefe`, `bearbeitet`, `bild_verdeckung`, `bezug`, `rangfolge`).
- **Bretter- & Agent-Robustheit (`#741`):** Nutzt `strip_suffix(".")` in `sprechen::abkuerzung`, gibt in `plan::seiten::im_bereich` bei `von > max_seiten` eine leere Wahl mit Meldung statt stiller Umkehr zurück, akzeptiert in `felder::in_felder` nur exakte Feldnamen `A`–`D` (getrimmt, fallunabhängig), bereinigt `\htmlClass{...}{...}` über `abschluss::ohne_marken` und führt `auflegen`/`auflegen_gesprochen` über `bretter::anhaengen_mit_stand` unter der Brett-Sperre aus, weist doppelte Frage-IDs in `vorbereitung::messen` ab, liefert `ace::kontrast_paket` als `Option<String>` (`None` bei `< 2` Sitzungen) und bereinigt `.lern/agent-<sitzung>.lock` beim `Drop` auf Unix mit Inode-Prüfung nach dem Locken (unter Windows bleibt die Lock-Datei gegen `FILE_SHARE_DELETE`-Rennen liegen).
- **Im Hintergrund — Applet-Härtung & gemeinsame Helfer (`#746`, `#747`):** Bündelt den Fail-Closed-Härtungs-Guard (inkl. Windows-Allowlist) aus `frame.js` und `kachel.js` als schreibgeschützten Helfer `window.__LERN_HAERTUNG_OK__` in `haertung.js` und entfernt doppelte App-Helfer (`#746`); bündelt Bild-Header-Parser (PNG/JPEG/WebP) in `bruecke` als `pub(crate)`, nutzt `dialog::saetze_spannen` in `didaktik_policy` mit und verschlankt doppelte Helfer in `aussen`, `karten/bearbeiten`, `gehirn/lernstand`, `heute/tag`, `latex/compiler` und `lern-cli` (`#747`).
- **Im Hintergrund — Test-Härtung (`#742`, `#744`):** Ergänzt gezielte Tests für Sicherheits- und Protokollgrenzen (`kachel.js`, `webview-probe.js`, `protokoll.ts`) sowie Kern-UI-Komponenten und Stores (`#742`) und ergänzt Tests für Tauri-Brückenmodule (`brett`, `didaktik_feedback`, `einsortieren`, `nachuebung`, `podcast`, `zettel`) sowie Release-Gate-Skripte (`pruefe-katex`, `latest-json`, `live-probestand`, `sandbox-bekannt`, `sandbox-selbsttest`, `ui-pruefe`) (`#744`).

## v0.8.57 (21. Dezember 2026)

LearnLM-Didaktik („Fortschritt vor Dogma“ sowie dynamische Ziel- und Ton-Steuerung) im Live-Tutor bei vollem Streaming, überarbeiteter Dialog „Übung/Lektion erstellen“ mit Ladezustand, sauberer Chip-Ausrichtung, schnellerem „Blatt rechnen“-Weiter und PDF-Vorschau-Zoom, schärfere Whiteboard-PDFs mit mitziehender Kachel-Leiste, ausweichendem Flächenmenü und gemerkter Textmarker-Farbe, übersichtlichere Dateien-Abgleich-Übersicht und geschärftes `strahlengang`-Routing, fehlende Hover-Tooltips, rechtes Padding am Code-Kopierknopf, erlaubte PDF-Messung im App-Log sowie Sicherheits- und Stabilitäts-Fixes für SSRF, Symlinks, Lernstand-Reset, Bounds-Checks, Rekursionslimit und Spracherkennung (Linux und Windows).

### Neu
- **LearnLM-Didaktik im Live-Tutor (`#732`):** Ergänzt deterministische Blockade- und Frustrationserkennung (`ist_blockade_signal`, `pruefe_verlauf_blockade`, `fortschritt_vor_dogma_aktiv`) samt „Fortschritt vor Dogma“-Regel (konkreter Teil-Baustein statt endlosem Nachfragen, ohne `max_help_rung` anzuheben oder `formel_gate` zu umgehen) sowie dynamischer Ziel- und Ton-Steuerung (`Ziel & Stimmung`: Überblick, schrittweises Herleiten, Fehler-Diagnose) in `DidaktikState::system_regie` (`crates/lern-core/src/didaktik_policy.rs`), angebunden in `app/src-tauri/src/tutor_frei.rs` und `app/src-tauri/src/live/gemini.rs` ohne Pufferung oder Extrarunde.

### Behoben
- **Dialog „Übung/Lektion erstellen“ überarbeitet (`#728`):** Zeigt während des Ladens der Quellen in `UebungFenster` und `LektionFenster` einen ruhigen Ladezustand ohne Aufblitzen roher PDF-IDs, Teilformulare oder undefinierter CSS-Tokens in `lektion.css`, richtet den „Stiller Modus“-Schalter, Statustext und Chips sauber in `fieldset.lektion-wahl` aus, beschleunigt „Blatt rechnen“ → „Weiter“ über den sichtbarkeitsgeprüften Schnellpfad `nurQuelle` (ohne `lopdf`-Parsing/Textextraktion, mit `dateien::datei_nach_kennung`, Worker-Auslagerung für `tutor_lektion_start`/`pdf_lesen`/`pdf_meta` und `oeffnePdfGecacht`) und ergänzt Zoom-Knöpfe (`−`, `100 %`, `+`, 50–250 % in 25-%-Schritten) samt scrollbaren Containern in den PDF-Vorschauen.
- **Whiteboard-PDF-Auflösung (`#727`, `#730`):** Gibt den aktuellen Whiteboard-Kamerazoom über `KamSkalaKontext` an eingebettete `PdfFenster`-Kacheln weiter (in 0,25-Schritten quantisiert, über `ZOOM_RUHE_MS` entprellt, in `pdfRenderDichte` auf Faktor 3 bei `skala > 1` und 4096 px Kantenlänge begrenzt) und erhält Seiten-Cache sowie Render-Abbruch.
- **Whiteboard-Menüs, Kachel-Leiste & PDF-Markierfarbe (`#730`):** Schließt `FlaechenMenue` nur bei nutzerinitiiertem Pan/Zoom und Drag-Start (nicht bei programmatischen/Follow-Mode-Kamerasprüngen), bewegt `KachelLeiste` während Ref-basierter Pan/Zoom-Frames live über DOM-Refs mit, platziert `FlaechenMenue` über `menuePlatz` außerhalb benachbarter `.brett-pdf`-Kacheln (8 px Abstand, Viewport-Fallback, bei Rechtsklick direkt in einer PDF am Zeiger), schließt die schwebende Auswahl-Leiste bei Scrollen des Dokument-/Auswahl-Containers oder Whiteboard-Radzoom, glättet PDF-Markierungskanten (`border-radius`, runde Konturenden, `fill-rule: nonzero`) und speichert die zuletzt genutzte Markierfarbe lokal (`MARKER_FARBE_KEY`) für direkten Klick auf „Markieren“ und Aktivieren des Textmarkers (Farbwahl weiter über das Farbfeld daneben).
- **Hover-Tooltips an Steuer- und Einstellungs-Knöpfen (`#733`):** Ergänzt fehlende `title`-Attribute an Symbol-, Umschalt-, Werkzeug- und Einstellungs-Knöpfen in Layout, Explorer, Tutor und Einstellungen samt Standard-`title`-Fallback in `Schalter` und Guard-Test in `app/src/design/tooltips.test.ts`.
- **PDF-Messung & rechtes Padding am Code-Kopierknopf (`#735`):** Erlaubt `"PDF"` in `MESSUNG_WAS` (`app/src-tauri/src/einblick.rs`, dokumentiert in `docs/format/verlauf.md`), damit `PdfFenster`-Ladezeitmessungen nicht mehr fehlschlagen und die Retry-Warteschlange füllen, und verlegt Hintergrund, Rahmen, Rundung sowie `padding-right` auf `.lesetext .code-block` (`app/src/markdown/markdown.css`), damit horizontal scrollende `<pre>`-Zeilen links vom Kopier-Knopf enden.
- **SSRF-, Symlink-/Größen- und Lernstand-Reset-Härtung (`#724`):** Blockiert `0.0.0.0/8`, IPv4-kompatible IPv6 (`::a.b.c.d`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`) und IPv6 site-local (`fec0::/10`) in `oeffentliche_ip`, erzwingt `oeffentlicher_host` für `https://`-URLs und Weiterleitungen in `lern-ki-http/src/abruf.rs`, erzwingt Symlink-Grenzen und Dateigrößen-Limits in `applets::ladefehler`, `dateien::rueckverweise` und `notiz_vorschlaege::ziel_text` (über `lesen::read`) und filtert `sitzungen` über `zuruecksetzen::lesen(..., Sicht::Lernstand)` in `heute::heute`, `lernen::lektionen` und `gehirn::diagnostik::laden`.
- **Bounds-Checks & Rekursionslimit gegen Panics (`#726`):** Prüft `schritt`/`teil`-Grenzen vor dem Indizieren in `bretter/plan.rs` und `bretter/uebung.rs` (`lauf`, `zu_erklaeren`, `erklaeren_auftrag`, `punkt_name`), ergänzt `MAX_TIEFE` (128) in `bretter/vorab.rs` (`Leser::wert`), klemmt `note` auf `1..=4` in `fsrs.rs` (`erste_mit_w`, `init_schwierigkeit_mit_w`), verhindert Unterlauf in `gedaechtnis.rs` (`kuerzen_auf` bei `max < GEKUERZT.len()` unter Wahrung von UTF-8-Grenzen) und ersetzt direktes Indizieren in `crates/lern-sprache/src/parakeet.rs` und `endpunkt.rs` durch sicheres `.get()` bzw. Iteratoren.
- **Dateien-Abgleich-Übersicht & `strahlengang`-Routing (`#736`):** Richtet „Neue Dateien“ in `Explorer.tsx` und `explorer.css` über ein gemeinsames 5-Spalten-`subgrid` aus (Datei, Pfeil, Fach / Cortex, Typ, Aktion) mit Ordner-Gruppenköpfen (Symbol und Anzahl), Chips für zugeordneten Cortex bzw. „kein Cortex“ und Dateityp, zeilenstabilen Bearbeiten-Feldern und `DESIGN.md`-Tokens; ersetzt in `app/src/gehirn/werkstatt/daten.ts` bloßes `"abbildung"` und `"bild"` bei `strahlengang` durch spezifische Optik-Stichwörter (`"brennweite"`, `"bildweite"`, `"abbildungsgleichung"`, `"optische abbildung"`, `"reelles bild"`, `"virtuelles bild"`) mit Token-Nachbarschaftsprüfung in `routeTop3Vorlagen`.

## v0.8.56 (21. Dezember 2026)

Schnellere PDF-Ansicht mit Dokument- und Seiten-LRU-Cache samt Vorrendern und modernem `pdf.js`-Build, Kopier-Knopf für Tutor-Antworten und Code-Blöcke, zentrierter Markdown-Editor mit Zoom (60–200 %), direktes Öffnen von Whiteboard-Dateien in Dateien sowie wichtige Stabilitäts-, Sicherheits-, Speicher- und Alltags-Fixes für Übungs-/Lektionsvorbereitung (16-MB-Worker mit Panic-Schutz), sofortiges Live-Tutor-Streaming (inkl. Werkzeugrunden-Prüfung), Dialog-Schleier, Google-Drive-Umbenennungen, Echo-Filter/Chat-Eingabe/Check-in, Datenschutz/LaTeX/URL-/Kamera-Härtung, OOM-Grenzen, No-Spoiler-Filter sowie PDF-/Notiz-Wettläufe, Core-Sperren, Scroll-Leistung, lazy `measureText` und Heute-Uhr (Linux und Windows).

### Neu
- **Schnellere PDF-Ansicht (`#712`):** In-Memory-LRU-Cache für geparste `PDFDocumentProxy`-Instanzen (6 Dokumente, validiert über `dateien_meta` / `pdf_meta` mit sauberem `destroy()` bei Verdrängung/Änderung und Invalidierung nach gespeicherten Anmerkungen), Seiten-Bitmap-LRU-Cache (8 Seiten je Dokument), priorisiertes Rendern der sichtbaren Seite, Hintergrund-Vorrendern (`n+1`, `n-1`), Abbruch veralteter Render-Tasks, Feature-Check `unterstuetztModernesPdfJs()` (moderner `pdfjs-dist`-Build samt Worker mit Legacy-Fallback nur für älteres WebKitGTK) sowie Timing-Logs (`pdf_oeffnen_ms`, `pdf_seite1_ms`, `pdf_cache_hit`).
- **Kopier-Knopf für Tutor-Antworten & Code-Blöcke (`#713`):** Ergänzt den dezenten `AntwortKopierKnopf` (mit kurzer Bestätigung und sicherer Fehlerbehandlung für die Zwischenablage) an `TutorAntwort` und geführten Tutor-Nachrichten sowie Kopier-Knöpfe für gerenderte Markdown-Code-Blöcke per Click-Delegation in `Markdown.tsx` über `kopiereInZwischenablage`.
- **Markdown-Editor zentriert & Word-ähnlicher Zoom (`#715`):** Zentriert `article.explorer-md` (inklusive A4-Ansicht) horizontal in der verfügbaren Breite und ergänzt eine 60–200-%-Zoom-Steuerung (`−`, `100 %`, `+`) plus Strg/Cmd+Mausrad mit Persistenz in `localStorage`.
- **Whiteboard-Dateien direkt in Dateien öffnen (`#716`):** Macht Dateinamen auf PDF-Kacheln als Button anklickbar, ergänzt auf Notiz-Kacheln einen „Datei öffnen“-Icon-Button neben dem umbenennbaren Namen und fügt „Datei öffnen“ in `KachelLeiste` hinzu.

### Behoben
- **Übung & Lektion erstellen stabil unter Windows (`#714`):** Führt `lopdf`-Parsing/-Extraktion in `pdftext` sowie die synchrone Übungs- und Lektionsvorbereitung (inkl. Gliederung) auf dedizierten Worker-Threads mit 16-MB-Stack und `catch_unwind` über `tokio::sync::oneshot` aus, schützt `MeldenderKasten::ausfuehren` per `catch_unwind` und vermeidet so Abstürze durch Windows-Stack-Überläufe oder Parser-Panics.
- **Live-Tutor streamt wieder sofort (`#717`):** Beendet das Puffern von Live-Tutor-Ausgaben bei aktiver `didaktik_policy` in `lern-ki-http` und `lern-agent` und entfernt die stille zweite KI-Runde bei Guardrail-Treffern; Didaktik-Regeln bleiben im System-Prompt, `pruefe_ausgabe` läuft nach dem Stream nur noch für Telemetrie-Warnungen.
- **Dialog-Schleier bei Lektion/Übung erstellen (`#709`):** Ergänzt `schliessenBeiSchleier` (Standard `true`) in `Dialog` und setzt es in `LektionFenster` und `UebungFenster` auf `false`, sodass versehentliche Klicks auf `.dialog-schleier` keine Eingaben verwerfen (`×`, `Abbrechen` und `Escape` schließen weiter).
- **Doppelte PDF nach Umbenennen in Google Drive verhindern (`#710`):** Erkennt beim Einlesen von Datei-Vaults in einem zweiten Durchlauf eindeutige 1-zu-1-Umbenennungen und -Verschiebungen bei gleicher Dateigröße (`> 0`) auch bei geänderter Änderungszeit (schließt `.gdoc`/`.gsheet`/`.gslides` und Dateien unter `4096` Bytes bei `> 2 s` Abweichung aus), ergänzt `datei_geaendert` neben `datei_verschoben` und leert den Dateicache für alten und neuen Pfad.
- **Echo-Filter, Chat-Eingabe & Check-in (`#718`):** Verfolgt Audiostille nach `tutor_spricht` in `crates/lern-sprache/src/live.rs` und löscht `tutor_echo` erst nach dem 300-ms-Nachhall-Fenster bei Nutzer-Sprache, entfernt die `leeresFeld`-Ausnahme in `BrettAbspielen.tsx` (schützt Eingabefelder per `istTextfeld` und Element-Selektor vor abgefangener Leer-/Eingabetaste) und ersetzt den lokalen Schein-Übernahme-Knopf im `Checkin` durch eine ehrliche Übersicht offener Wochenfächer.
- **PDF-/Notiz-Wettläufe, Core-Locks, Scroll, lazy `measureText` & Heute-Uhr (`#720`):** Bindet Zielpfad, IO-Handler, Cache-Schlüssel und Kontext je Öffnung in `PdfFenster.tsx`, sperrt parallele Notiz-Mutationen in `PdfNotizen.tsx` und schützt das Schließen-Flag in `notiz-offen.ts` bei Lifecycle-Events. Nutzt `write_atomic_new` in `anlegen.rs`, Schreibsperren in `blatt.rs`, `loesungsblatt.rs`, `ki.rs`, `redemenge.rs`, `lernzeit.rs` und `stufen.rs` sowie Rename-mit-Rollback in `loesungsblatt::schreiben`. Optimiert `PdfFenster`-Scrolling per `blaetterRef`, Binärsuche und `requestAnimationFrame`, verzögert `measureText` per lazy `cacheEnden`-Getter mit wiederverwendetem Canvas-Kontext und isoliert die Uhr-Abonnenten in `Heute.tsx`.
- **Sicherheit, Datenschutz, LaTeX & Kamera-IPC (`#719`):** Deaktiviert bei „Öffentlich auf GitHub teilen“ in `FeedbackOverlay.tsx` automatisch die Screenshot-Checkbox und entfernt `zitat`/`beschriftung` aus `anhang.markierungen`; ergänzt `latexmk -norc` und paranoiden Kpathsea-Modus (`openin_any=p`, `openout_any=p`) in `latex/compiler.rs`, eine Prüfung auf öffentliche HTTP(S)-URLs (`istOeffentlicheUrl`) in `brett/flaeche.ts`, fallunabhängige Dateiendungs-Erkennung im PII-Gate (`tutor_eval.rs`, `scripts/namen-pruefen.sh`), fallunabhängigen/leerzeichentoleranten `</daten>`-Schutz (`schliesst_daten` in `dialog.rs` / `aufwand.rs`), ein 16-MB-Base64-Limit vor dem Dekodieren in `kamera.rs` sowie einen Generationsschutz gegen veraltete Kamera-Streams in `KameraAnschluss.tsx`.
- **OOM- & Speichergrenzen (`#721`):** Begrenzt Scribe-Dateieinlesen auf 256 MB (`vorlesung_text.rs`), validiert JPEG-SOF-Maße, Pixelanzahl und `image::Limits` samt CMYK-Ablehnung vor dem Dekodieren (`bretter/abschluss/pdf.rs`), deckelt den FLAC-Puffer auf 2 MB (`vorlesung/ton.rs`), begrenzt SSE-Puffer/Events auf 8 MB in `O(n)` (`lern-ki-http/src/sse.rs`) und ersetzt die ungeprüfte Canvas-`getContext('2d')`-Annahme in `loesungsblatt-pdf.tsx` durch einen sauberen Fehler.
- **No-Spoiler-Leaks geschlossen (`#722`):** Filtert zurückgehaltene Klausuren (`unberuehrt: true`), gesperrte Ordner und verdeckte PDFs (inklusive kanonisierter Symlink-Ziele) durchgängig in `altpruefung_import::import_speichern`, `bretter::uebung::{skriptum_zeigen, herkunft_stelle}`, `bretter::plan::angebot`, `einordnen::auftrag`, `gehirn::chronik::{lektionen, orte}`, `steuerung::karte::probe_ziel`, `gefuehrt::TutorSitzung::lade` und `leseplan::{ziel, datei_finden}`.
- **Didaktik-Prüfung auch in Werkzeugrunden (`#723`):** Führt `didaktik_policy::pruefe_ausgabe` in `lern-agent` auch nach dem Streamen von Werkzeugrunden aus und speichert den bereinigten Text (ohne Pseudofragen) im Sitzungsprotokoll — ohne Live-Streaming zu unterbrechen oder eine zusätzliche Retry-Runde zu starten.

## v0.8.55 (21. Dezember 2026)

5-Phasen-Didaktik im Live-Tutor, 4-Felder-Dual-Coding-Whiteboard mit Übersetzungs-Chips, Bruchstellen-Marker und Zudecken-Schalter, Diagnose-Feedback-Chips mit 60s-Mini-Transfer-Check, 6–10-Züge-Lektions-Prüfstand (`lern_core::tutor_eval`), geführter 5-Schritte-Plan-Wizard mit Tutor-Begleitung und Update-Hinweis, automatische Skript-Vorverarbeitung samt Aufgaben-, Kapitel-Graph- und Post-Session-Steckbriefen, „Im Ordner anzeigen“ im Explorer sowie Fixes für Explorer-Art-Updates, Schrittprüfung (`^*_0`, `^*`, führendes `=`), Feld-Klemmgrenze, Signalling-Fallback, Kopfleiste, Feld-A-Glossar, `PlanUpdateHinweis` und Notations-Delta-Formular (Linux und Windows).

### Neu
- **5-Phasen-Didaktik & Verdrahtung im Live-Tutor (`#692`, `#699`):** Ergänzt den deterministischen Didaktik-Policy-Core in `lern-core::didaktik_policy` (Phase 0–5, Formel-Gate, Hilfe-Leiter H0–H7 mit 2-Fehler-Eskalation und Benjamin-Franklin-Rekonstruktion, Analogie-Protokoll/Blockliste, Wortbudget `<= 120` und Ausgabe-Guardrails) sowie die Einbindung in `lern-agent` mit einmaliger Nachbesserung (`#692`). Verdrahtet `DidaktikState` (`zustand_fuer_brett`) und den gemeinsamen Helfer `regie_anhaengen` inklusive PC1-Skriptkontext (`skript_hinweis_fuer_tutor`) in `tutor_frei.rs`, `lern-ki-http::frei`, `abo_motor` (Pseudofragen-Prüfung und Warnungen) und Gemini Live; Aktionsbitten lösen keine nutzlose Retry-Runde aus (`#699`).
- **4-Felder-Dual-Coding-Whiteboard (`#694`, `#700`):** Ergänzt die 4-Felder-Platzierung (`A` Gegeben & Annahmen, `B` Skizze & Wirkmodell, `C` Schritte & Gleichungen, `D` Grenzfall & Fazit) im Kern (`lern_core::bretter::felder`, `vier_felder: true` in `brett_lege`), Ops-/Wort-Limit-Hinweise (`didaktik`) in `brett_lege`/`brett_block` und kontraststarkes Signalling ohne Dimmen älterer Elemente inkl. `MutationObserver` für nachgeladene Kacheln (`#694`). Ergänzt in `lern-core` und der Whiteboard-UI die Feld-Analyse (`BrettStand.feld_analyse`, `brett_lesen`): Übersetzungs-Chips mit Escape-schließbarem Glossar-Popover in Feld A (mit Negationsschutz), kontraststarken Bruchstellen-Marker in Feld B, Zudecken-/Rekonstruktions-Schalter nur für Tutor-Elemente in Feld C sowie den expliziten Chat-Verweis aufs aktive Feld (`#700`).
- **Diagnose-Chips & 60s-Mini-Transfer-Check (`#691`):** Ergänzt vier 1-Klick-Diagnose-Feedback-Chips an fertigen Tutor-Nachrichten (Schritt zu groß, Schon bekannt, Whiteboard unklar, Fachlich zweifelhaft) samt optionalem Freitext, Append-Only-JSONL-Log (`df_*`) in `crates/lern-core/src/didaktik_feedback.rs`, Steuersignal-Verbrauch per `(id, rev)`-Cutoff im freien Modus und Cortex-Lernregel-Kandidat sowie den 60s-Mini-Transfer-Check, die kurze Passungs-Abfrage und den einmalig schließbaren `ErwartungsHinweis`.
- **Lektions-Prüfstand mit 12-Kriterien-Rubrik (`#690`):** Neues Bibliotheksmodul `lern_core::tutor_eval::lektion_pruefstand` (noch ohne Laufzeit-/CLI-Anbindung) mit drei Gold-Szenarien samt Adversarial-Personas (`lektion_gold.json`), deterministischem Teil-Scorer (u. a. K03, K08, A03), Prompt-Generator und JSON-Parser für einen Didaktik-Richter (gewichtete 12-Kriterien-Rubrik K01–K09 und A01–A03, Release-Gate `>= 0,85` ohne A01/A02-Verstoß) sowie Markdown-/JSON-Export.
- **Plan- & Onboarding-Wizard + Tutor-Begleitung (`#697`, `#698`):** Geführtes 5-Schritte-Popup („Plan anpassen“ von Home und Cortex) für „Alles neu planen“ und „Bestehenden Stand updaten“ mit G5-Transparenz, Fächern, Quellen, Lernmodus/Prüfungswissen und Plan-Vorschau inkl. Begründung je Block (`#697`). Ergänzt eine optionale Tutor-Seitenleiste im Wizard mit Text-/Diktateingabe, eigenem werkzeuglosem Tauri-Befehl `plan_wizard_tutor_fragen`, Diff-Vorschau (`vorher -> nachher`) und 1-Klick-Übernehmen sowie den deterministischen Änderungs-Detektor (`plan::aenderungen`) mit persistierbarem Snooze (`Später`) und `PlanUpdateHinweis` auf Home und der Tutor-Startkarte (`#698`).
- **Skript-Vorverarbeitung & Steckbriefe (`#696`, `#703`):** Erzeugt bei neuem oder geändertem Prio-1-Hauptskriptum (`cortex::hauptskriptum_pfad`) automatisch Notations-Delta, TOC-Index, Formel-Register und gezielten Seitenabruf `pdf_seiten` für den Tutor samt kompakter Status- und Delta-Korrektur in den Cortex-Einstellungen (`#696`). Ergänzt drei atomare lokale Caches unter `.lern/` für Aufgaben-Steckbriefe, Kapitel-Graph (BFS-Vorbedingungen) und fachgebundene Post-Session-Steckbriefe samt Anbindung an `blatt_aus_pdf`, Altprüfungs-Import, `skript_vorverarbeiten`, `abschluss_entscheiden`, Plan-Wizard, `SkriptCacheStand` und `CortexUebersicht` (`#703`).
- **„Im Ordner anzeigen“ im Explorer (`#695`):** Ergänzt im Datei-Rechtsklick-Menü unter „In anderem Programm öffnen“ den Eintrag „Im Explorer anzeigen“ (Windows) bzw. „Im Ordner anzeigen“ (DE) / „Show in folder“ (EN) über `tauri-plugin-opener` (`reveal_item_in_dir`) mit Elternordner-Fallback unter Linux/BSD und erhaltener Vault-Pfadprüfung (`datei_pfad_von`).

### Behoben
- **Explorer aktualisiert Datei-Art sofort im Baum (`#693`):** Setzt Datei-Art-Änderungen aus dem Kontextmenü optimistisch im Baum, Cache und der offenen Datei, verfolgt den zuletzt bestätigten Stand samt Sequenznummer für sauberes Rollback bei Fehlern und gleicht nach Abschluss je nach Anzahl betroffener Vaults gezielt oder vollständig ab.
- **`^*_0`-Reihenfolge & Syntaxfehler bei `^*` (`#701`):** Akzeptiert `Token::Mal` in `haenge_tiefstellung_vor_hoch` für umgekehrte Tiefstellungen wie `\psi^*_0 \psi_0 = 1`, prüft `^*`/`^{*}` über einen Platzhalter-Exponenten und liefert `Unentscheidbar` erst nach erfolgreichem Parsen, sodass echte Syntaxfehler wie `\psi_0^* =` weiter gemeldet werden.
- **Führendes `=` ohne Vorgängerschritt (`#706`):** Streift führende `=` in `pruefe_kette` nur noch bei vorhandenem Vorgängerschritt (`vorher.is_some()`), sodass isolierte Eingaben wie `$ = \psi_0^*$`, `$ = 5$` oder `$ = x$` über `pruefe_kette` und `uebung_rechenfehler` als Syntaxfehler (`geprueft_falsch`) abgelehnt werden.
- **Untere Feld-Klemmgrenze & Kasten-Titelabstand (`#702`):** Erzwingt beim Runden in `platz::lege_ab` die untere Grenze (`.max(fx.ceil())` / `.max(fy.ceil())`), reserviert den Titelstreifen nur bei betitelten Kästen (`hat_titel`) und kappt die Höhe eingebetteter Zeichnungen auf die verfügbare Fläche unter dem Titel.
- **Signalling-Fallback ohne `schritt` (`#704`):** `signal()` in `app/src/brett/felder.ts` schließt ohne expliziten `blick` die vier Rahmen-Kästen (Feld A–D) aus und fällt ohne `schritt` auf die bis zu zwei neuesten Tutor-Inhaltselemente zurück.
- **Kopfleiste umbrechen & Rücksprung-Anker begrenzen (`#705`):** Lässt `.sf-kopf` bei schmalen Fenstern umbrechen, verankert `.sf-kopf-mehr-wrap` (`⋯`) per `margin-left: auto` rechts und begrenzt `.sf-btn.sf-ruecksprung` mit Ellipsis auf `min(14rem, 100%)` samt vollständigem `title`.
- **Feld-A-Glossar, `PlanUpdateHinweis` & Notations-Delta-Formular (`#707`):** Klammert die Formel im Feld-A-Glossar als eigenes rechtsbündiges Flex-Kind (`min-width: 0`), schließt `.plan-update-hinweis` in `heute.css` aus der streckenden `:not()`-Regel aus und stapelt das Notations-Delta-Formular lokal als `.cortex-notations-delta` samt Import von `cortex.css`.

## v0.8.54 (20. Dezember 2026)

3D-Volumen-Gehirn live mit echten Vault- und Cortex-Daten, verbessertes Was-ist-neu-Popup samt Versionsklick und Linux-Scrollbar-Schutz, fokussierbare Formel-Teilnavigation, geschärfte deterministische Schrittprüfung samt Indizes und Komplex-Konjugation, Kalibrierungs-Spiegel und abhakbare Prüfpunkte in Wiederholen, Skizzen-/Bild-Upload im Feynman-Check sowie 14 UI-, Layout-, Parsing- und Alltags-Fixes (Linux und Windows).

### Neu
- **3D-Volumen-Gehirn live geschaltet (`#674`):** Entkoppelt `GehirnVisualTab` vollständig von statischen Demo-Fixtures und speist echte Daten aus `gehirnAnsicht()`, `tutorBrainUebersicht()`, `gehirnChronik()` und dem `abschlussBus`. `Gehirn.tsx` startet im Standard-Reiter `3D-Gehirn` (`3D-Gehirn | Liste | Was ist passiert`), erhält `knotenZiel`, Fach-/Notiz-/Lektions-Sprünge sowie den leeren Vault-Zustand und lässt nach `auswahlId` weiterhin das Auswählen von Regionen (`G1`–`G4`, `G6`), Lernregeln, Profil- und Chronik-Knoten samt 1-Klick-Undo im Inspektor zu.
- **Was-ist-neu-Popup nach Updates, Versionsklick & Portal/Scrollbar-Schutz (`#675`, `#682`):** `UpdateHinweis.tsx` merkt sich vor `downloadAndInstall()` die laufende Version unter `lern.neuVorUpdateVersion` (bei Fehler sauber gelöscht); `sollPopupZeigen()` sammelt alle Releases mit `basis < v <= aktuell` semantisch ein, während beim Erststart still die Basisversion gesetzt wird. `VersionMarke` ist ein echter Button zum manuellen Öffnen aller Releases. `NeuPopup` rendert per Portal unter `document.body`; `base.css` und `notizbuch.css` isolieren `.dialog-schleier` (`isolation: isolate`, `transform: translateZ(0)`) und unterdrücken WebKitGTK-Overlay-Scrollbalken sowie die native Resize-Ecke bei der Start-Animation auf Linux (`data-platform="linux"` über `main.tsx`).
- **Fokussierbare Formel-Teilnavigation (`#664`):** Verdrahtet `crates/lern-core/src/formel.rs` in eine tastaturtaugliche Teilnavigation per „Teile“-Knopf mit Vorlese-Lesart in `aria-live`. `FormelTeil` liefert `vor`, `nach`, `hinein` und `hinaus` direkt aus `lern-core` (`typen/FormelTeil.ts`), das bereits gesetzte KaTeX-HTML wird wiederverwendet, und der Ruhezustand bleibt unverändert.
- **Schrittprüfung & Lösungsblatt-Kontext (`#665`):** Übergibt in `loesungsblatt_schreiben` und `uebung_rechenfehler` einen `MatheKontext` (`basis_kontext` übernimmt nur `einheitensystem` und `operatoren` aus dem Fach-Cortex — keine Cortex-Konstanten, damit Unbekannte und Integrationskonstanten wie `c` nicht fehlgedeutet werden; Blatt-Symbole überschreiben Cortex-Einträge). Freie Symbole außerhalb eines Teilkontexts liefern `None` statt Einheiten-Fehlalarm, der `Zahl*Einheit`-Fallback liegt getrennt in `tutor_eval::pruefe_rechnung` (nur ohne freie Variablen und bei mindestens zwei inkompatiblen Dimensionen), und nicht zu Stufe 1 gehörende Notation wird als `Unentscheidbar` statt als Syntaxfehler eingestuft.
- **Kalibrierungs-Spiegel in Wiederholen (`#667`):** Ergänzt `kalibrierung_im_vault` in `lern-core` (`reviews/`, `sitzungen/` und abgegebene Probeprüfungen), exportiert `KalibrierungEinordnung` und `KalibrierungsSpiegel` nach `typen/` und bindet den Tauri-Befehl `karten_kalibrierung` ruhig auf der fertigen und leeren Wiederholen-Ansicht ein (still bei `zu_wenig_daten` oder fehlender optionaler API).
- **Abhakbare Prüfpunkte mit Notenvorschlag (`#669`):** Exportiert `Rueckseitenpunkt` nach `typen/` mit optionalem Feld `Karte::pruefpunkte` (ab 2 Punkten aus der Rückseite), ergänzt den synchronen Tauri-Befehl `karte_notenvorschlag` (`notenvorschlag_aus_pruefpunkten`, Abbildung `4 -> 3`) und zeigt in `Wiederholen.tsx` eine abhakbare Checkliste samt ruhigem Notenvorschlag auf den bestehenden drei Bewertungstasten ohne Auto-Submit.
- **Skizzen-/Bild-Upload im Reiter „Erklären & Skizzieren“ (`#668`):** Neuer optionaler Knopf „Skizze / Bild erkennen“ (PNG/JPEG/WebP, max. 2 MiB) mit Magic-Bytes-Typprüfung für JPEG/WebP und Anbindung über den Tauri-Befehl `handschrift_erkennen`; Fehler und leere Erkennungen melden sich ohne Datenverlust, „Feynman-Modus (schnell)“ und `vb_messung` bleiben unverändert.

### Behoben
- **Griechische Variablen mit Index in `schrittpruefung.rs` (`#679`):** Vereinheitlicht das Index-Lesen über `lies_index` für lateinische, LaTeX-griechische und Unicode-griechische Variablen (inkl. `_{...}`), erweitert `ist_eigenstaendig_pruefbar` in `lern-mcp` auf `is_alphabetic()` und erkennt Unicode-`π` als bekannte Konstante (`ℏ` bleibt bewusst ungeprüft).
- **Komplex-Konjugation und `^2_0` in `schrittpruefung.rs` (`#684`):** Wertet Komplex-Konjugation (`^*`, `^{*}`, Unicode `∗`) als unentscheidbar statt als Syntaxfehler und ordnet umgekehrte Tiefstellungen nach Exponenten (z. B. `\omega^2_0`, `\omega^{2}_{0}`) per `lies_index` der Basisvariablen zu.
- **Live-Blick-Fach & Chat-Verlauf bei `800×720` (`#670`):** `.hans-karte` über `.hans-liveblick-fach` erhält `flex: 1 1 0` mit `min-height: 124px` (bzw. `152px` bei gleichzeitigen `.hans-hilfen` und `.hans-schild` in 3-zeiliger Kopfzeile) und vermeidet doppeltes `padding-top`, sodass langer Chat-Verlauf das Fach nicht mehr zusammendrückt.
- **Schwebende `.kachel-leiste` nach Zoom (`#671`):** Passt Positionierung und Zoom-Einrahmung in `BrettFlaeche.tsx`, `KachelLeiste.tsx` und `kachel-leiste.css` an, damit die Aktionsleiste nach „Auf die Kachel zoomen“ nicht mehr von `.wb-werkzeuge` verdeckt wird.
- **Folgefrage und Antwort bei offener `KONTROLLFRAGE` (`#672`):** Begrenzt `.chat-frage` in `.hans-unten.hans-seite` auf `max-height: 28dvh` mit `overflow-y: auto` und ergänzt Auto-Scroll für `z.frage`, `c.frage?.frage` und `ResizeObserver`, ohne Container-Schrumpfen als manuelles Hochscrollen fehlzudeuten.
- **Einstellungen-Reiterleiste & Aufklapp-Knopf bei `800×720` (`#673`):** Löst die Reiter-Einträge bei `<= 860 px` gleichmäßig und einzeilig in das `flex-wrap`-`tablist` auf, gibt `.einstellungen-symbol-huelle` explizit `width: 28px` (DE/EN unbeschnitten) und hält links Platz für den schwebenden Aufklapp-Knopf frei.
- **Sync-Einrichtungsdialog Umbruch & Größe (`#676`, `#688`):** Hängt `SyncAssistent` und `KonfliktDialog` per Portal unter `document.body`, ergänzt Umbruch- und `min-width: 0`-Schutzregeln gegen Textüberlauf (`#676`) und vergrößert `.dialog.sync-dialog` von `min(640px, ...)` auf `min(720px, ...)` mit großzügigeren Token-Abständen (`#688`).
- **Wiederholen bei schmaler Spalte (`#677`):** Macht `.wiederholen` zum Inline-Size-Container (`@container (max-width: 580px)`) und erlaubt `flex-wrap: wrap` auf Kopf und Bewertungstasten, damit bei `800×720` mit offener Tutor-Spalte nichts abgeschnitten wird.
- **Reine Vault-Suchfragen nicht in BG1 umleiten (`#678`):** Wortgrenzengenaue Such-Sperre in `crates/lern-core/src/bretter/vorbereitung.rs` für `theorie`, `lektion`, `tafel` und `herleitung` (Bindestrich-Komposita wie `BCS-Theorie` mit Erklär-/Bauverb weiter erlaubt), sodass reine Bestandsfragen direkt im Chat beantwortet werden.
- **Geplantes Blatt bei „Zur Aufgabe“ vorwählen (`#680`):** Disambiguiert gleichnamige Blätter in `einstieg.ts` und `plan.rs` nach Cortex-/Folgefach (inkl. `T3/T4`, `EX1/EX2`, `Ana1/Ana2` und Schutz gegen zurückgehaltene Altprüfungen), übernimmt `pruefung`-IDs sauber in `UebungFenster.tsx` und stellt bestehende Whiteboards wieder her.
- **Whiteboard bei `800×720` mit offenem PDF & Tutor (`#681`):** Öffnet `.wb-pdf` bei `<= 960 px` und offener Tutor-Seitenspalte als begrenztes Überlagerungs-Fach (`min(var(--wb-pdf), 300px)` unter `.wb-kopf`) und blendet den offenen Fragen-Zettel dabei aus, sodass Whiteboard, Titel, Zoom und Werkzeuge bedienbar bleiben.
- **Symbole in der Lichterketten-Erklärung (`#683`):** Ergänzt in der Legende „Was die Zeichen bedeuten“ die drei inneren Knoten-Symbole (`aufgaben`, `buch`, `kopieren` in 14 px) unter einer Haarlinie mit überlaufsicherem Layout.
- **Punkt im schmalen Sync-Knopf zentriert (`#685`):** Ergänzt `justify-content: center` auf `.sync-zeichen`, damit der Status-Punkt mittig im 24×24-Kopfzeilenknopf sitzt.
- **Erstes Element auf Home nicht vorauswählen (`#686`):** Initialisiert `offen` in `Lichterkette` mit `null` statt `hier ?? null`, sodass die Detailkarte erst nach Klick oder Tastaturwahl öffnet (`[data-hier]` bleibt erhalten).
- **Obere Tutor-Leiste ruhiger (`#687`):** Stellt Einträge in `.hans-karte-kopf` rahmenlos als Text dar und macht den Ein-/Ausklapp-Knopf (`.hans-spalte-knopf` bzw. `↑`/`↓`) kleiner und rahmenlos bei voller Klickfläche (`>= 28 px`) und erhaltenem Fokusring.

## v0.8.53 (20. Dezember 2026)

Optionaler Vorwissen-Zwischenschritt vor der Theorie-Vorbereitung bei Übungen, Opt-in für öffentliches Feedback mit deutlichem GitHub-Hinweis und Extern-Kennzeichnung sowie direkter Live-Blick-Stifteinstieg aus laufenden Übungen (Linux und Windows).

### Neu
- **Optionaler Vorwissen-Zwischenschritt vor der Theorie-Vorbereitung (`#658`):** Gekoppelt an „Erst die Theorie“ wechselt der Hauptknopf in `UebungFenster.tsx` auf „Weiter“ und öffnet den Zwischenschritt „Aufgabe kurz im Blick“ mit echter `BlattVorschau` (PDF, Bild oder Text bis 4 000 Zeichen), Cursor-Diktat (`FeldDiktat`), Textfeld (bis 2 000 Zeichen) sowie „Zurück“, „Überspringen“ und „Los“. Im Kern (`crates/lern-core/src/bretter/uebung.rs`) wird optionales `UebungWunsch.vorwissen` getrimmt, auf 2 000 Zeichen begrenzt und gekapselt über `dialog::datenblock("vorwissen", ...)` als Datenblock in die Vorbereitung aufgenommen; `typen/UebungWunsch.ts` ist aktualisiert.
- **Opt-in für öffentliches Feedback, GitHub-Hinweis & Extern-Kennzeichnung (`#659`):** Gerätelokales Opt-in `lern.feedbackTeilen` (Standard: aus) in `app/src/feedback/teilen.ts` und `FeedbackTeilenEinstellung` in `SeiteFeedback.tsx` hält Feedback ohne Freigabe rein lokal im Vault. Bei aktivem Opt-in erscheint im `FeedbackOverlay` der pro Meldung zunächst ausgeschaltete Schalter „Öffentlich auf GitHub teilen“ mit deutlichem Hinweis (`role="note"`), anonym zu bleiben und keine privaten Daten oder Notizen anzuhängen. Externe Einträge tragen in `FeedbackListe` das Badge „Öffentlich“ und im Kern (`crates/lern-core/src/feedback.rs`), in `FeedbackAnhang` (`app/src-tauri/src/lib.rs`, `app/src/api.ts`), `typen/FeedbackEintrag.ts`, `docs/format/feedback.md` sowie `feedback_liste` (`crates/lern-mcp`) rückwärtskompatibel `extern: true` (fehlt bei privatem Feedback).
- **Stift-Einstieg mit Live-Blick aus laufender Übung koppeln (`#663`):** Neuer Kopf-Knopf `UebungStiftLiveBlick` („Mit Stift bearbeiten (Live-Blick)“) in `app/src/brett/uebung.platz.tsx` startet den bestehenden Live-Blick-/Schreibblatt-Ablauf bzw. fokussiert ein bereits abgelöstes `#liveblick`-Zweitfenster (`LiveBlickAnschluss.tsx`), synchronisiert Aufgabennummer (inkl. blattpräfigierter Titel wie `Aufgabe 9.1 → 1`) und Titel über `uebungBruecke.ts` und löst sich beim Beenden sauber ab, ohne Live-Blick zu stoppen. Das optionale Feld `uebung_liveblick` auf `FreiKontext` (`app/src/tutor/frei/api.ts`) wird in `app/src-tauri/src/tutor_frei.rs` gegen aktive Ansicht, Quelle, passendes Brett und existierenden Brettkopf geprüft.

## v0.8.52 (20. Dezember 2026)

Mitlaufende Wort- und Satz-Markierung beim Vorlesen in der Tutor-Leiste, Ja/Nein-Rubrik mit Konsens-Konfidenz im Feynman-Check, saubere Windows-Pfadanzeige samt Drive-Hinweis und schnellerem Ordner-Scan sowie fünf Fixes für Lösungsblatt-Zoom, verspätete Whiteboard-Untertitel, `BegleitStreifen`-Einklapp-Abstand, Tutor-Startkarte bei 800×720 und Rangfolge in der Tutor-Suche (Linux und Windows).

### Neu
- **Mitlaufende Wort- und Satz-Markierung beim Vorlesen (`#649`):** Verdrahtet `lesespur.rs` (`geschaetzte_dauer_ms`, `lesespur_berechnen`) mit `LesespurZeile` in `HansLeiste`; die Markierungs-Uhr startet erst beim ersten nicht-leeren, nicht abgebrochenen Audio-Chunk (`stimme-ton`) inklusive gemeldetem Puffer-Vorlauf (`verzug_ms`) und berücksichtigt Pausen während des Vorlaufs.
- **Ja/Nein-Rubrik & Konsens-Konfidenz im Feynman-Check (`#650`):** Verdrahtet `lern_core::rubrik::konsens_rubrik` in `messen::feynman_konsens` mit bis zu drei sequenziellen KI-Bewertungen (`FEYNMAN_KONSENS_LAEUFE`; Abbruch nach zwei übereinstimmenden gültigen Läufen). Ab mindestens zwei gültigen Läufen werden `konsens`, `konfidenz` und `strittig` optional in `vb_messung` gespeichert und in `MessenFenster.tsx` als Prozentwert samt Hinweis auf strittige Punkte angezeigt.
- **Windows-Pfade, Drive-Befehl, Sync-v2-Prüfung & Ordner-Scan (`#657`):** Entfernt Windows-Verbatim-Präfixe (`\\?\`, `\\?\UNC\`) über `ohneVerbatim` vor der Anzeige bzw. MCP-Schnipsel-Erzeugung in `SeiteDateien.tsx`, `SeiteDaten.tsx` und `SeiteMcp.tsx`; blendet unter Windows in `DriveBefehl` leere oder veraltete Linux-systemd-Standards mit Hinweis auf Google Drive für Desktop aus (explizit gesetzte Windows-Befehle bleiben bearbeitbar); sichert per Regressionstest ab, dass `SyncEinstellungen` (Sync-v2-UI) neben Git-Sync in `SeiteDaten.tsx` rendert, und spart in `ordner_liste` (`crates/lern-core/src/dateien.rs`) unnötige `symlink_metadata`-Aufrufe pro Datei.

### Behoben
- **Lösungsblatt-Zoom hält Stilwahl & PDF-Knopf frei (`#652`):** `BrettFlaeche.zeige` bezieht den Überstand von `.lb-kopf` über `.brett-loesungsblatt` beim Einrahmen mit ein, ohne die gespeicherten Kachelmaße zu verändern.
- **Verspätete `wb_block`-Untertitel (`#653`):** `BrettAbspielen.tsx` merkt sich die Ursprungsrunde einmal je Block-ID in `gespielteBloecke` über Remounts hinweg, damit verspätete Untertitel nicht unter fremde Antworten rutschen. In `HansLeiste.tsx` berücksichtigen `kannAnhalten` und `nurStimme` auch `c.spielt`, sodass die Pause-Taste bei einem spielenden Block ohne Untertitel aktiv bleibt und den Block statt nur die Stimme anhält.
- **`BegleitStreifen`-Abstand zum Einklapp-Knopf (`#654`):** `.hans-unten.hans-seite` reserviert in `liveblick.css` oberen Abstand für `.hans-spalte-knopf`, wenn `.hans-liveblick-fach` offen ist und weder `.hans-kontext-leiste` noch `.hans-kachel-buehne` oben liegt (ausgenommen `.hans-spalte-zu`).
- **Tutor-Startkarte bei 800×720 (`#655`):** `.tutor-start-mitte` in `tutor-seite.css` reserviert Abstand für `.wb-kopf` (`var(--s3) + var(--wb-kopf-h, var(--s12)) + var(--s4)`) und aktiviert internes vertikales Scrollen (`overflow-y: auto`, `scrollbar-gutter: stable`) mit Flex-Zentrierung.
- **Tutor-Suche Rangfolge für Whiteboards (`#656`):** Der Suchindex (`crates/lern-core/src/index.rs`) sortiert `typ: brett` in SQL vor dem Kandidaten-Limit, in der Rust-Nachsortierung und im Titel-Fallback hinter alle übrigen Dokumenttypen; Whiteboards bleiben weiter auffindbar, wenn keine anderen Treffer passen.

## v0.8.51 (20. Dezember 2026)

OpenRouter als KI-Anbieter mit freier Modellwahl, Live-Blick-Einbindung in Tutor-Leiste, Einstellungen und Zweitfenster, On-Demand-Werkzeug `denker_fragen` mit Empfohlen-Profilen, gekoppelte Lese-Regler, Whiteboard-Handschrift-Zeitmarken für laufende Vorlesungs-Aufnahmen, anpassbare Lösungsblatt-Stile, Quellen-Priorisierung und Hauptskriptum in den Fach-Einstellungen, Stiller Rechen-Modus, klare Tafel-Benennung, Backward Fading im Kern, Top-3-Kachel-Routing/Assembler, gemischte Karten-Kette (Kern & Befehl) sowie zehn wichtige Fixes für Whiteboard-Persistenz, LaTeX-Fehlerkonsole/Explorer-Sortierhinweis, `BegleitStreifen`, `NeueVerbindung`/Claude-Abo-Hinweis, Live-Tutor-Verdrahtung, Feedback-Rückfragen und Dialog-Meta-Abschluss (Linux und Windows).

### Neu
- **Live-Blick einhängen (`#626`):** Bindet die Live-Blick-Bausteine in `HansLeiste` (Statuspunkt, ARIA-Zustand, Whiteboard-Übernahme), Einstellungen › Sprache („Live-Schreiben“ mit Standard-Quelle und Pausen-Schwelle) sowie die Zweitfenster `liveblick` und `schreibblatt` mit minimalen Rechten, `BroadcastChannel`-Sync und globalen Kürzeln `Strg+Alt+B`, `Strg+Alt+S` und `Strg+Alt+M` ein.
- **On-Demand-Werkzeug `denker_fragen` & Empfohlen-Profile (`#628`):** Ergänzt `denker_fragen` in `lern-agent` (Aufwand `high`, leere Werkzeugliste, Max-1- und Rekursionsschutz via `DenkerWache`, Fallback ohne Zweitmodell) sowie datengetriebene Empfohlen-Profile („Empfohlen · für Brainfog optimiert“) mit Ein-Klick-Übernahme in `VerbindungenEinstellung`.
- **OpenRouter als KI-Anbieter (`#630`):** Bindet OpenRouter (`ART_OPENROUTER`, `https://openrouter.ai/api/v1`) mit freier Modell-ID (`provider/model`), eigenem Schlüsselbund-Eintrag pro Verbindung (`openrouter-api-key-<id>`) und `datalist`-Vorschlägen im geführten und freien Tutor, im A/B-Training und bei der Handschrift-Erkennung an.
- **Backward Fading nach Lernstand (`#631`):** `loesung::blende_rueckwaerts_aus` wendet `AusblendStufe::offene_schritte` beim Anlegen vorbereiteter Lösungsblätter im Kern samt Expertise-Reversal-Schutz an; `plan.ausblend_stufe` wird sauber bis `BlattInhalt` durchgereicht und ohne lokale Doppelzustände angezeigt.
- **Gekoppelte Lese-Regler (`#641`):** Neue Einstellungen für Lesetext (12–35 px, bis ca. 26 pt), gekoppelten Zeichen- und Wortabstand (0–14 %) sowie Zeilenbreite (40–90 ch) ohne Sprung im Lesemodus.
- **Handschrift-Zeitmarken für Vorlesungs-Tonspur (`#640`):** Ergänzt echte `audio_ms` in `vorlesung::ton` und optionale Felder `tonspur_id` / `audio_ms` auf `Form::Strich`; während laufender, nicht pausierter Aufnahme gezeichnete Whiteboard-Striche springen beim Antippen (auch schreibgeschützt) exakt zur Tonstelle.
- **Anpassbare Lösungsblatt-Stile (`#642`):** Stil-Vorlagen `kompakt`, `standard` und `ausführlich` über `useLoesungStil`; der Lösungsblatt-Kopf sitzt über der oberen Blattkante (`KachelLeiste` entsprechend angehoben), ohne Titel, erste Zeile oder Seitenmessung zu verdecken.
- **Quellen-Priorisierung & Hauptskriptum (`#643`):** Neuer Bereich in den Fach-Einstellungen zum Sortieren der PDF-Quellen (`Alt+↑/↓`) und Setzen eines Hauptskriptums auf Prio 1, gestützt auf `lern_core::quellenrang`.
- **Tafel-Kachel & Große Tafel klar benennen (`#644`):** Eindeutige Unterscheidung in sichtbaren Texten, Tooltips und ARIA-Labels zwischen eingebetteter „Tafel-Kachel“ und „Große Tafel (ganze Arbeitsfläche)“ bei unveränderten IDs, Routing und MCP-Werkzeugen.
- **Stiller Rechen-Modus (`#645`):** Gerätelokaler Schalter „Stiller Modus“ (`localStorage`) in laufenden Übungen mit Statuszeile „Stiller Rechen-Modus: Tutor wartet“ und Knopf „Rechenweg vergleichen“ auf Zuruf.
- **Im Hintergrund — Gemischte Karten-Kette ohne Kapitelhinweis (`#632`):** Erweitert die Prüfungsmix-Kette in `lern-core` (inkl. Varianten-Präfix-Fix) und ergänzt den Tauri-Befehl `steuerung_pruefungsmix`; die zugehörige UI folgt nach Freigabe des Ablaufs.
- **Im Hintergrund — Top-3-Kachel-Routing, Assembler & A/B-Wahl (`#633`):** Aktiviert `assembler::baue_system` über alle `zug*`-Einstiege mit Top-3-Kachel-Routing (nur bei gesetztem `routing_stand`), G2-Kalibrierung, zeitlich sortierten G3-A/B-Präferenzen und ACE-G1-Filter.

### Behoben
- **Echter `latexmk`-Fehler & Hinweis bei 0 Sortierregeln (`#629`):** Löscht `.fdb_latexmk` und `.log` bei gecachten `latexmk`-Fehlern für einen frischen Lauf mit echter Fehlerzeile, filtert `Latexmk:`-Boilerplate heraus, lässt `.latex-fehler li` sauber umbrechen und zeigt im Explorer bei leerem Vorschlagslauf mit 0 aktiven Regeln einen passenden Hinweis.
- **`BegleitStreifen`-Knöpfe, Segmentwahl & Umbruch (`#634`, `#646`):** Hält Icon+Text-Knöpfe einzeilig, begrenzt die Modus-Segmentwahl kompakt auf ihre Breite und ergänzt `flex-wrap: wrap`, `min-width: 0` sowie `max-width: 100%` auf `.liveblick-knoepfe` für sauberes Verhalten bei 800×720.
- **LaTeX-Fehlerkonsole bei 800×720 (`#635`):** Begrenzt `.latex-konsole` als Flex-Spalte auf maximal 50 % Höhe mit internem vertikalem Scrollen, damit die Coach-Leiste bei 800×720 nicht überlappt wird.
- **URL-Query-Parameter im Feedback (`#636`):** Entfernt URLs in `brauchtDich` vor der Fragezeichen-Prüfung, sodass Query-Parameter wie `?tab=1` kein falsches Rückfrage-Signal auslösen (abschließende Satzfragezeichen und Status `neu` bleiben erhalten).
- **Meta-Abschluss „Das war es:“ im Dialog (`#637`):** Erkennt führende Abschlussfloskeln mit Doppelpunkt samt Formel-, Lageverb- und Auftragswort-Prüfung, fängt leere `WEITER_BLOCK`-Folgerunden ab und stoppt Auto-Weiter reaktiv bei offener Chat-Rückfrage.
- **Dynamic Effort & `denker_fragen` im Live-Tutor (`#638`):** Verdrahtet `frei_zug_mit_optionen`, Dynamic Effort (`auto` als Standard, explizites `low`/`medium`/`high` bleibt vorrangig) und `DenkerBruecke` mit `Option<Id>` ohne erfundene Sitzungs-ID im Live-Tutor.
- **Aktive Freier-Tutor-Verbindung bei Empfohlen-Profilen (`#639`):** `profilZiel` bevorzugt bei mehreren passenden Verbindungen zuerst die aktive Freier-Tutor-Verbindung (`freiId`).
- **Whiteboard-Elemente & Skizze nach `wb_unterbrochen` (`#647`):** Bewahrt unbestätigte Blöcke, Elemente und Skizzen auch nach Unterbrechung, fehlgeschlagenen Halts oder Wiederöffnen und filtert veraltete Halts sauber heraus.
- **`NeueVerbindung`-Umbruch, Fehlerbeibehalt & Claude-Abo-Hinweis (`#648`):** Lässt `.vneu .auswahl` sauber umbrechen, hält Speicherfehler im Formular offen, präzisiert die OpenRouter-Fehlermeldung (`provider/model`) und blendet `denker_fragen`-Hinweise beim Claude-Abo ehrlich aus.

## v0.8.50 (19. Dezember 2026)

Overleaf-LaTeX-Arbeitsfläche mit Split-PDF, SyncTeX, Fehlerkonsole und Schreib-Coach, Altprüfungs-Import mit Timer-Schreib-Ansicht und mündlicher Prüfung, Kamera-Tutor mit 4-Ecken-Kalibrierung und Zweitfenster, Datei-Explorer-Aufräum-UI mit Sortier-Regeln und Undo, Physik-Gold-Set und Modell-Paar-Benchmark im System-Prüfstand, Rückfragen-Fokus und „Alle passt“ im Feedback, überarbeitete Home-Lichterkette, Kern-Bausteine für Live-Blick sowie Dynamic Effort mit stabilem Prompt-Cache-Prefix, aktualisierte READMEs (DE/EN) und drei Fixes für Tutor-Schema-Leaks/Wiederholungen, LaTeX-`CoachZeile`/Fehlerkonsole und `app-volltest` (Linux und Windows).

### Neu
- **Overleaf-LaTeX-Arbeitsfläche (`#609`):** Neue `LatexArbeitsflaeche` (Editor | Split | PDF, schmal als Tabs) für `.tex`-Dateien mit Status-Badge, Auto-Kompilieren (1,5 s, `Strg+S`), `Strg+Enter`, SyncTeX vor- und rückwärts (`Strg+J` sowie Doppelklick/`Strg+Klick` im PDF), Hauptdatei-Wahl, Gliederung, PDF-Export, `LatexKonsole` („Fehler an Tutor fragen“), `LatexNeuDialog` im Explorer („Neues LaTeX-Projekt“), Abschnitt „LaTeX & Compiler“ unter Einstellungen › Lernen & Schreiben sowie Schreib-Coach auf Fließtext (ohne „Überdenken“ auf Roh-LaTeX) und `latex_pdf_lesen`.
- **Altprüfungs-Import, Schreib-Ansicht & Mündliche Prüfung (`#611`):** Geführter `AltpruefungImportDialog`, `ProbeSchreibAnsicht` mit Timer für Probeprüfungen sowie UI für mündliche Prüfungen (`MuendlichStart`, `MuendlichSitzung`, `MuendlichProtokoll`, `MuendlichDialog`) samt Tauri-Backend (`app/src-tauri/src/pruefung.rs`).
- **Kamera-Tutor & 4-Ecken-Kalibrierung (`#612`, `#615`):** Tauri-Kamera-Bridge auf `lern_core::blick` (strikte PNG/JPEG-Dekodierung, Rohbild-Zuschnitt vor Rotation/Spiegelung, Kalibrierung unter `.lern/kamera/kalibrierung.json`, Fotos unter `.lern/kamera/fotos/`), `KameraPanel` und `RahmenKalibrierung` mit exaktem Bild-Seitenverhältnis sowie Einbindung in `HansLeiste` (Kamera-Knopf mit Status-Punkt, Esc-Fokusrückgabe, optionaler Gemini-Live-JPEG-Kanal mit RAII-Wache), Einstellungen › Tutor & Stimme („Kamera-Whiteboard“) und das Zweitfenster `kamera` (`#kamera` mit BroadcastChannel-Rückkanal).
- **Dateien einsortieren, Aufräum-UI & Undo (`#613`):** `AufraeumAnsicht`, `RegelnListe` und Tauri-Befehle (`app/src-tauri/src/sortieren.rs`) im Datei-Explorer für automatische Sortier-Vorschläge, anpassbare Zielpfade, Sortier-Regeln und ein im Explorer erhalten bleibendes Undo-Banner (auch beim Dateiöffnen und Ordnerwechsel im selben Vault).
- **Physik-Gold-Set & Modell-Paar-Benchmark (`#616`):** Synthetisches 18-Zug-Gold-Set (`physik_gold.json`), Aggregationsmodul in `lern_core::tutor_eval::benchmark`, Benchmark-Läufer in `lern-ki-http` (`physik_benchmark_laden` / `physik_benchmark_laufen`) und Vergleichstabelle `ModellBenchmarkBereich` unter Einstellungen › Tutor-Werkstatt › System-Prüfstand — mit TTFT (Ø/p95, nur bei echtem Streaming für alle gemessenen Züge), Gesamtzeit, Kosten, No-Spoiler-Quote, Fach-/Formatqualität, getrenntem `low`/`medium`/`high`-Routing und Empfohlen-Siegel bei Vollabdeckung.
- **Feedback: Nur Rückfragen hervorheben & „Alle passt“ (`#624`):** `brauchtDich` hebt Antworten nur bei Rückfragen (`?`) oder Status `neu` hervor; Kopfzeile, runder Knopf und `ReiterLinks` zählen nur diese. Im Dialog stehen Rückfragen oben mit der Marke „Rückfrage“, ergänzt um den Sammel-Knopf „Alle passt“.
- **Home-Lichterkette überarbeitet (`#621`):** Visuelle Überarbeitung von `figure.lichterkette` in `section.home-woche` nach `DESIGN.md` mit durchgehender 2-px-Haarlinie, exakt zentrierten SVG-Symbolen ohne Streckung, >= 3:1 Kontrast für offene Knoten in Hell und Dunkel, Heute-Markierung, Rauten für fixe Termine, Legende, Popover-Karte und sicherer Tastatur-Bedienung (`Leertaste` / `Esc`).
- **Im Hintergrund — Live-Blick Capture-Backend & Schreibblatt-Bausteine (`#614`):** `liveblick_*`-Tauri-Befehle für genau eine Live-Sitzung (Schreibblatt oder Boox-Ordner) mit Stabilitäts-, Diff-, Zuschnitt- (40 px Rand, max. 1568 px) und Dreh-Pipeline auf `lern_core::blick` (alle Befehle abseits des Async-Workers) sowie `QuelleWahlDialog`, `BegleitStreifen` und `SchreibblattFenster` als eigenständige UI-Komponenten.
- **Im Hintergrund — Dynamic Effort & stabiler Prompt-Cache-Prefix (`#617`):** Deterministischer 0-ms-Klassifizierer (`low`/`medium`/`high`) in `lern-agent`, additive Effort-Hooks in `lern-ki-http` (`output_config.effort`, `thinkingConfig.thinkingLevel`, `reasoning.effort`), Abtrennen des dynamischen Ansicht-Blocks aus dem gecachten System-Prefix sowie deterministischer Redemenge-Block in `frei.rs`.
- **Dokumentation — READMEs auf `v0.8.49` aktualisiert (`#620`):** `README.md` und `README.de.md` auf `Brainfog` vereinheitlicht, um eine Architektur-Sektion mit Mermaid-Diagramm ergänzt und mit vier frischen Dark-Mode-GIFs ausgestattet.

### Behoben
- **Schema-Interna-Leak & Selbstwiederholung nach `brett_lege` (`#618`):** Deterministischer Filter `ohne_werkzeug_interna` in `lern_core::dialog` entfernt technische Schema-/Retry-Sätze nach Werkzeug-Fehlern und Retries; `ist_wiederholung` erkennt reine Abschluss-Wiederholungen nach erfolgreicher Whiteboard-Ablage mit exakter Formel-/Klammerprüfung, während Rückfragen, Korrekturen und neue Formeln erhalten bleiben. In `abo_motor.rs` verhindert `hatte_fehler`-Tracking gemischte Retry-Leaks und Result-Fallbacks.
- **LaTeX `CoachZeile`-Umbruch & Fehlerkonsole bei `pdflatex`/`latexmk` (`#619`):** Umbruchfähiges CSS ohne `overflow: hidden`-Abschneiden in `latex.css`; `l.<zeile>`-Suche nach `! ` auf 20 Zeilen erweitert; Fallback-Fehlermeldung überspringt TeX-Kopfzeilen und liest das Log von unten nach oben; Fehlerkonsole öffnet bei fehlgeschlagenen Builds (außer `kein_compiler` und `abgebrochen`) oder Speicherfehlern ohne falschen „Zeile 1“-Hinweis.
- **`app-volltest` B1–B3 Timeouts bei `StrukturArbeitsflaeche` (`#622`):** Wegwerf-Testvault in `scripts/app-volltest.sh` mit gespeicherter 5-Spalten-Lektion und gespeicherter Übung samt Theorie und echtem Lösungsblatt befüllt; B2/B3 öffnen deterministisch über `tutor-start-zuletzt`, und B1 nutzt den umbenannten Knopf „Im Gehirn verknüpfen“.

## v0.8.49 (19. Dezember 2026)

Web-Ausschnitt-Kacheln mit Rücksprung-Quelle direkt aufs Whiteboard ziehen, PC-Ton als Aufnahmequelle für Vorlesungen, weitere Dokumentarten im Datei-Explorer (DOCX, PPTX, Bilder, Code/Text), Podcasts aus Lernstoff mit Generator, Mediathek und Mini-Player, Sync-v2 Oberfläche mit Popover, Assistent, Einstellungen und Konflikt-Dialog, LaTeX-Compiler-Runner (Tectonic/latexmk) mit SyncTeX im Kern sowie drei wichtige Fixes für Whiteboard-Mehrkachel-Zoom, doppelte Tutor-Antworten nach `brett_lege` und das Was-ist-neu-Popup beim Erststart (Linux und Windows).

### Neu
- **Web-Ausschnitte aufs Whiteboard ziehen (`#599`):** Im Lese-Modus von Web-Kacheln werden Formeln (MathML/KaTeX) als `\(TeX\)` und Bilder als eigene Blöcke dargestellt; markierter Text, Formeln oder Bilder lassen sich kollisionsfrei als Ausschnitt-Kachel neben die Quelle aufs Whiteboard ziehen (Bilder SSRF-geprüft unter `anhang/wb/`). Eine Quellen-Zeile (Titel, Domain, Abrufdatum) springt zur Quell-Kachel zurück oder öffnet die Seite im Browser, und auf schreibgeschützten Boards ist die Aktion ausgeblendet.
- **PC-Ton für Vorlesungen (`#600`):** Der Vorlesungs-Rekorder unterstützt neben dem Mikrofon jetzt System-Audio/Loopback (Linux via `pactl`/`parec`, Windows via `cpal` WASAPI-Loopback) samt Verfügbarkeitsprüfung, Grund-Anzeige und Abbruch-/Fehlererkennung; Marker, 7-Tage-Löschregel und Transkription bleiben unverändert.
- **Weitere Dokumentarten im Datei-Explorer (`#602`):** Neben Markdown und PDF unterstützt der Datei-Explorer jetzt lesende Vorschauen für DOCX, PPTX sowie gängige Text- und Code-Dateien — inklusive Dateityp-Badges im Baum, Extern-öffnen-Knopf, ZIP-Bomben-Schutz und sauberer DOCX-Überschriften-/Textfeld-Verarbeitung.
- **Podcasts aus Lernstoff (`#604`):** Neuer Fach-Reiter „Podcasts“ mit Mediathek, Generator (entprellte Live-Vorschau, KI-Fallback-Hinweis, Tauri-Job-Runner mit atomarem Speichern) und einem globalen `PodcastMiniLeiste`-Mini-Player über die volle Breite im Shell-Grid.
- **Sync-v2 UI (`#605`):** Status-Popover in der Kopfzeile, Einrichtungs-Assistent, Sync-v2 Einstellungen unter Einstellungen › Dateien & Daten sowie ein Konflikt-Dialog zum sicheren Auflösen von Sync-Konflikten.
- **Im Hintergrund — LaTeX-Compiler-Runner & SyncTeX (`#603`):** Erweiterung von `lern_core::latex` und 7 asynchrone Tauri-Commands (`app/src-tauri/src/latex.rs`) für `tectonic` (primär) und `latexmk`/`pdflatex`-Fallback ohne Shell-Escape, isolierte Build-Ordner unter `<vault>/.lern/tex-build/<projekt-id>/`, Timeout-/Abbruch-Schutz, Wiederherstellung des letzten gültigen PDFs (`main.ok.pdf`), erweiterten Log-Parser und SyncTeX-Vor-/Rückwärts-Suche.

### Behoben
- **Tutor-Whiteboard-Zoom bei mehreren Kacheln (`#607`):** Neue `rahmeGruppe`-Hilfsfunktion (`MEHRKACHEL_ZOOM_MIN = 0.4`) in `geometrie.ts`; `BrettFlaeche.zumBlick` und `zumSchritt` rahmen mehrkachelige Tutor-Blöcke passend unter 100 % ein (Pfeile, Dekoelemente und Skizzen-Beschriftungen zählen nicht als eigene Kacheln), während Einzel-Kachel-Fokus, manuelles Zoomen und 100-%-Reset unverändert bleiben.
- **Doppelte Tutor-Antwort nach `brett_lege` (`#608`):** Gemeinsame Prüfung in `lern_core::dialog` unterdrückt selbstwiederholende Folgeabsätze nach fehlerfreien, ausschließlich schreibenden Werkzeugrunden in `lern-agent`, `lern-ki-http::frei` und `abo_motor`, ohne Verneinungen oder Polaritätswechsel zu verschlucken.
- **`NeuPopup` beim Erststart (`#606`):** Ohne gespeicherte Vorversion merkt sich `NeuPopup` die laufende Version still im Hintergrund statt das Update-Popup beim Erststart anzuzeigen; zudem ist `scripts/app-volltest.mjs` entsprechend abgesichert.

## v0.8.48 (19. Dezember 2026)

Update-Nahtlosigkeit für sofortiges Weiterarbeiten am letzten Arbeitsort, Randkommentare im Google-Docs-Stil für Markdown-Dateien und Notizen, Schreib-Coach direkt auf dem Whiteboard und in Markdown-Kacheln, optimistische Kachel-Anlage mit schnellerer Markdown-Suche und LRU-Datei-Cache, Gemini Helium (`gemini-helium`) in den KI-Verbindungen, dezenter Antwort-Indikator im Feedback-Knopf samt Abhaken/Nachhaken, Tutor-On-Demand-Werkzeug `app_hilfe` sowie der wichtige Fix für Whiteboard-Kontext-Vorladen, Bild-Kachel-Vision und ungefragtes `zeige_pdf` (Linux und Windows).

### Neu
- **Update-Nahtlosigkeit (`#597`):** Der aktive Arbeitsort (Ansicht, Whiteboard-ID samt Pan/Zoom, Datei/Notiz mit Scrollposition bzw. PDF-Seite/Zoom, laufende Lektion/Übung und Tutor-Seitenleiste inkl. Entwurf) wird gedrosselt in `localStorage` sowie synchron direkt vor `downloadAndInstall()` / `relaunch()` gesichert und beim Start sicher wiederhergestellt (ruhiger Rückfall auf Home bei fehlenden oder defekten Einträgen). Das Was-ist-neu-Popup erscheint auch über einer wiederhergestellten Dateien-Ansicht.
- **Randkommentare im Google-Docs-Stil (`#590`):** `notiz_vorschlaege` unterstützt normalisierte `.md`-Dateipfad-Anker (append-only in `notizen-vorschlaege/`, rückwärtskompatibel zu Notiz-IDs). Schwebende Randkommentare mit Klick-Synchronisation, AltGr-sicherem Tastenkürzel `Alt+C` und Einklappen bei `<= 900 px` stehen in Markdown-Dateien und Notizen bereit.
- **Schreib-Coach auf dem Whiteboard (`#592`):** Ein kompakter Schreib-Coach-Schalter erscheint in der Whiteboard-Steuerleiste, sobald eine Markdown-Kachel auf dem Brett liegt (Zustand pro Brett-ID gespeichert). Die bestehende Schreib-Coach-Erweiterung samt „Korrigieren“-Knopf wird in `MdDatei` wiederverwendet und respektiert den Schreibschutz im Lese-Modus.
- **Optimistische Kachel-Anlage, schnelle MD-Suche & LRU-Datei-Cache (`#588`):** Kacheln in `BrettFlaeche` erscheinen sofort im selben Frame und speichern im Hintergrund (mit sauberer Rücknahme bei Fehler und Aufräumen bei Rückgängig). `lern-core::dateien` beschleunigt die Suche über gecachten `Arc<Stand>` und sortierte `BTreeMap` (`O(log N)`), und ein begrenzter LRU-Datei-Cache (64 Einträge / 32 MiB, Einzeldatei-Grenze 8 MiB) mit Metadaten-Prüfung und pfadgenauer Invalidierung beschleunigt das Lesen von Dateien und Notizen.
- **Feedback-Antworten direkt sichtbar (`#591`):** Neue Antworten aus `feedback_beantworten` lassen alle Feedback-Knöpfe dezent leuchten (respektiert „Weniger Bewegung“). Oben im Feedback-Dialog erscheinen Original-Titel und Antworttext mit „Passt (abhaken)“ (`localStorage`) und „Direkt nachhaken“.
- **Gemini Helium (`#594`):** Das Modell `gemini-helium` ist mit 1M-Kontext-Metadaten und hinterlegten Token-Preisen (Input 1,50 $, Output 7,50 $, Cache-Read 0,075 $ je 1 Mio. Tokens) in `GEMINI_MODELLE` und den KI-Verbindungen auswählbar.
- **Tutor-Werkzeug `app_hilfe` (`#596`):** Ansichten und Tastenkürzel liegen in geteilten JSON-Dateien (`app/src/layout/ansichten.json`, `kuerzel.json`) und werden zusammen mit `neuigkeiten.json` über das On-Demand-Werkzeug `app_hilfe` (Skill `app-hilfe`, 0 Extra-Tokens bei normalen Brett-Zügen) in `TutorKasten` und `lern-mcp` bereitgestellt.

### Behoben
- **Tutor-Whiteboard-Latenz, Bild-Vision & `zeige_pdf`-Sperre (`#595`):** Sichtbare Notiz-, PDF- (gezielt ab Kachel-Seite) und Ausschnitt-Kacheln eines offenen Whiteboards werden im ersten Zug vorab geladen (unter Einhaltung von Ordner-Leseschaltern und Prüfungsverdeckung); lesbare Bild-Kacheln (PNG/JPEG/WebP) werden mit Größenlimit, Pfad-/Symlink-Schutz und gemeinsamem Bild-Byte-Budget per Vision angehängt; ungefragtes `zeige_pdf` sowie automatisches QP1-Öffnen bei getippten Fragen auf einem aktiven Whiteboard sind per Code gesperrt (stilles Lesen über `datei_lesen` bleibt erhalten).

## v0.8.47 (18. Dezember 2026)

Großes Whiteboard-Paket mit direktem Startkarten-Einstieg, Web-Kachel im Lese-Modus und echter arXiv-/Crossref-Recherche im Kern, Screenshots per Strg+V im Tutor-Eingabefeld, A4-Seitenlayout für Markdown-Dateien mit Schreib-Coach „Korrigieren“-Knopf, Karten-UI „Bild verdecken“ mit Masken-Editor, automatischem KI-Fallback mit Kostenschutz, direktem Abhaken vergessener Aufgaben im Abend-Checkout sowie wichtigen Fixes für Windows-AltGr, Einstellungs-Suche, schmale UI-Leisten und asynchrone Tauri-Befehle (Linux und Windows).

### Neu
- **Whiteboard-Paket & Startkarten-Einstieg (`#581`, `#583`):** Kacheln weichen samt Titel, Rahmen und Griffen flüssig an Kanten aus; Doppelklick auf eine Bild-Kachel öffnet eine Lightbox (`BildDialog` mit Esc/Knopf/Hintergrund); Standardgrößen für Notiz-, PDF-, Whiteboard-, Web- und Bild-Kacheln sind einheitlich abgestimmt; Klick auf die Zoom-Prozentzahl setzt auf 100 % zurück. Auf der Tutor-Startkarte stehen bis zu 3 zuletzt verwendete Whiteboards, „Whiteboard öffnen“ springt direkt in die Liste, und die Liste bietet „Leeres Whiteboard ohne Cortex erstellen“.
- **Screenshots per Strg+V im Tutor (`#587`):** Bis zu 4 Screenshots (PNG/JPEG/WebP) lassen sich direkt per Strg+V ins Tutor-Eingabefeld einfügen, als Vorschau prüfen oder entfernen und auch ohne Text absenden; Bilder werden automatisch auf maximal 1920 px / 2 MB skaliert und im Backend geprüft (`lern-core::korrektur::bild_anhaenge_pruefen`) sowie multimodal durchgereicht.
- **A4-Seitenlayout & Schreib-Coach (`#579`):** Markdown-Dateien erhalten ein A4-Seitenlayout; im Schreib-Coach gibt es den direkten „Korrigieren“-Knopf samt sauber umbrechender Statuszeile.
- **Karten-UI „Bild verdecken“ (`#574`):** Image-Occlusion-Karten lassen sich im Wiederholen und im Karten-Editor samt Masken-Editor mit Pointer-Capture anlegen, bearbeiten, speichern (`karte_bild_verdeckung_speichern`) und sauber rückgängig machen.
- **Web-Kachel im Lese-Modus (`#576`):** Neue Whiteboard-Web-Kachel mit Lese-Modus, SSRF- und Redirect-Schutz, HTML5-Absätzen sowie PDF- und arXiv-Erkennung.
- **Automatischer KI-Fallback mit Kostenschutz (`#577`):** Konfigurierbare Fallback-Reihenfolge in den Verbindungen (Standard: kostenlose Abos vor kostenpflichtigen APIs) mit Budget-, HTTP-401- und Fail-Closed-Kostenschutz.
- **Abend-Checkout (`#580`):** Vergessene Aufgaben lassen sich direkt im Abend-Checkout als erledigt abhaken; Home lädt den Stand anschließend sofort neu.
- **Im Hintergrund (`#573`, `#578`):** Echte Recherche-Suche über arXiv und Crossref mit Deduplizierung nach `arxiv_id`, sicherem BibTeX-Export und Vault-Notiz-Erzeugung; die 6 verbliebenen synchronen Tauri-Befehle mit Datei-, Prozess- oder Audio-I/O (`fenster_farbe`, `buehne_link_oeffnen`, `neu_abhaken`, `bau_abbrechen`, `tutor_frei_abbrechen`, `geraete_pegel_stopp`) laufen jetzt `async` in `spawn_blocking`.

### Behoben
- **Windows-AltGr & Tastaturlayout (`#586`):** Gemeinsamer `istAltGr`-Helfer schützt DE/AT/CH-Sonderzeichen unter Windows in allen globalen und Editor-Handlern; Sprach-Feedback-Marke wurde von `Alt+Shift+M` auf `Alt+K` geändert, und der `e.code`-Fallback begrenzt sich auf nicht-ASCII-Ausgaben (kein QWERTZ-Verwechsler zwischen `Alt+Y` und `Alt+Z`).
- **Einstellungs-Suche (`#585`):** Die Suche berücksichtigt jetzt hinterlegte Stichworte (u. a. Gemini, Transcribe, Whisper, Fachbegriffe, Diktat, Budget, Fallback).
- **Platzhalter, Kopfleisten & Kachel-Aktionsleiste (`#582`):** Umgebrochene Platzhalter im leeren Tutor-Eingabefeld passen ihre Höhe per `ResizeObserver` an; schmale Whiteboard- und Tutor-Kopfleisten brechen sauber um, ohne Aktionen abzuschneiden; die schwebende Kachel-Aktionsleiste hält bei jedem Zoom Abstand über dem Kachelnamen.

## v0.8.46 (18. Dezember 2026)

Optionales Gemini Transcribe in den Spracheinstellungen samt Fachbegriffen und lokalem Whisper-Rückfall, spürbar schnelleres Whiteboard mit Doppelklick-Umbenennen und verbessertem Dialog, mitwachsendes Tutor-Eingabefeld samt „Tutor-Verlauf“ und „Neuer Chat“, gecachter Datei-Explorer mit externem Öffnen, Gehirn im aktuellen Designsystem mit Sofort-Cache und präziser PDF-Textmarkierung sowie 21-Vorlagen-Kachel-Routing mit ACE-Prüfung (Linux und Windows).

### Neu
- **Gemini Transcribe & Fachbegriffe (`#563`, `#572`):** Gemini Transcribe (Batch und Live) lässt sich in den Spracheinstellungen optional neben dem lokalen Standard Whisper samt eigener Fachbegriffe wählen; bei fehlendem Schlüssel oder Netz greift der sichere Rückfall auf lokales Whisper, gestützt auf die neuen Gemini-Transcribe-1- und Live-1-Kern-Adapter in `lern-sprache`.
- **Whiteboard-Komfort & Tempo (`#566`, `#571`):** Whiteboard-Übersicht („Meine Whiteboards…“), Kachel hinzufügen und Markdown-Dateien reinladen laufen deutlich schneller; Kachel-Titel lassen sich per Doppelklick umbenennen, und im Whiteboard-Dialog sind „Ohne Cortex“ sowie direktes Anlegen verfügbar.
- **Tutor-Eingabe & Verlauf (`#568`):** Das Tutor-Eingabefeld wächst beim Tippen automatisch mit, und der Verlauf zeigt sich als „Tutor-Verlauf“ mit eigenem „Neuer Chat“-Knopf.
- **Datei-Explorer (`#569`):** Ein Dateibaum-Cache verhindert Neuladen beim Tab-Wechsel, neue Dateien und Ordner erscheinen sofort, „Verlinkt von“ steht ganz unten und das Rechtsklick-Menü bietet „In anderem Programm öffnen“.
- **Gehirn-Design & Ansichts-Cache (`#570`):** Die Gehirn-Ansicht übernimmt das aktuelle Designsystem, und Cortex- wie Gehirn-Ansicht öffnen sofort aus dem Cache ohne Ladeflackern.
- **Im Hintergrund (`#565`):** Kachel-Routing über alle 21 Vorlagen sowie ACE-Hintergrundprüfung mit G1-Sperre und Wirkungs-Pruning in `lern-agent`.

### Behoben
- **Whiteboard, Tutor & PDF-Viewer (`#566`, `#568`, `#570`):** Leere Brett-ID sauber abgefangen und „Leeres Whiteboard“ von laufender Tutor-Antwort entkoppelt; sicherer Fehlerfang im Tutor-Verlauf, Feedback-Tastenkürzel greift auch bei geöffnetem Rechtsklick-Menü und Text-Markierungen im PDF-Viewer treffen präzise.

## v0.8.45 (18. Dezember 2026)

Flüssigeres Whiteboard beim Verschieben und Zoomen, schnellerer Sprach-Tutor mit Pflicht-Schrittprüfung sowie neue Kern-Fundamente für SymPy-Schrittprüfung, zweistufige Satzende-Erkennung, Bild-verdecken-Karten, Backward Fading, Prüfungsmix, Zeitmarken und Tutor-Regressionstests (Linux und Windows).

### Neu
- **Flüssigeres Whiteboard (`#564`):** Ref-basiertes Pan/Zoom, angepasste Fern-Schwelle (`FERN_AB` 0,14) und entzerre-Bypass sorgen für spürbar ruhigeres Verschieben und Zoomen.
- **Schnellerer Tutor & Pflicht-Schrittprüfung (`#555`, `#559`):** Der Tutor spricht zuerst los, der Satz-Zerleger hält Abkürzungen und Formeln beim Vorlesen zusammen, und in `lern-mcp` greift eine Pflicht-Schrittprüfung vor Lösungsblatt, Rechenfehler und Beleg.
- **Im Hintergrund (`#551`–`#554`, `#556`–`#558`, `#560`, `#561`):** Schrittprüfung Stufe 2 mit lokalem SymPy-Helfer, zweistufige VAD + Smart-Turn-Satzende-Erkennung sowie Wort-/Satz-Zeitmarken und Formel-Teilstück-Navigation in `lern-sprache`; Kartenart „Bild verdecken“ (Image Occlusion), Backward Fading nach Lernstand und Regel im Übungs-Skill, Prüfungsmix mit Kapitelhinweis-/Methodenfrage-Flag und Ausgangsthema, Tonspur-Zeitmarken auf Handschrift-Strichen und Ja/Nein-Rubrik mit Konsens sowie Tutor-Regressionstests mit Golden-Snapshots, deterministischen Prüfern, Feedback-Import und Holdout-Split.

## v0.8.44 (17. Dezember 2026)

Spürbar flüssigere Oberfläche durch asynchrone Vault-Aufrufe und schnellere KI-Verbindungen, breiter Schutz vor Datenverlust bei Sync, Übungen, PDF-Bestand und Tafeln samt gehärteter Sicherheit sowie neue Kern-Fundamente für Mathe-Schrittprüfung, Diagnostik und FSRS-6-Optimierung (Linux und Windows).

### Neu
- **Schnellere & flüssigere App:** 68 Vault- und Dateizugriffe laufen jetzt asynchron ohne UI-Blockaden; wiederverwendete HTTP-Clients mit HTTP/2-Keep-Alive und 300 s Pool-Idle-Timeout beschleunigen KI-Antworten.
- **Im Hintergrund:** Deterministische Mathe-Schrittprüfung (Stufe 1) mit Fach-Kontext, Diagnostik mit Fehlkonzept-Tags und Slip/Guess-Elo, deterministischer FSRS-6-Parameter-Optimierer, verzögertes gewichtetes A/B-Signal mit Top-3-Kachel-Routing, Phasen-Zeiten/Cache-Treffer/Thinking-Tokens im Zug-Log, Panic-Protokollierung (`panics.log`) sowie eine Whiteboard-Vorlage im Entwicklermodus.

### Behoben
- **Datenverlust-Schutz & Übung-Integrität:** Abgesicherter Sync bei fehlendem Remote-Manifest, sauberer `.text.jsonl`-Merge und Vault-Sperre; Schutz für PDF-Bestand, Lösungsblatt, Tafeln und App-Protokoll sowie geschützte Übungsübergänge ohne Verbuchen fremder Aufgaben.
- **Gehärtete Sicherheit:** Drive-Befehle auf eine Positivliste beschränkt und SSRF-Filter gegen IPv4-Tricks gehärtet.

## v0.8.43 (16. Dezember 2026)

Zuverlässigeres Fertigbauen von Lektionen und eindeutige PDF-Indizierung bei gleichen Dateinamen, vereinheitlichtes FSRS-6-Gedächtnismodell im Gehirn sowie Kern-Fundamente für Last-Simulator und Prüfpunkte-Notenvorschlag (Linux und Windows).

### Neu
- **Einheitliches Gedächtnismodell im Gehirn:** Knoten-Stärke und Vertrauen im Gehirn sind auf das FSRS-6-Gedächtnismodell vereinheitlicht.
- **Im Hintergrund:** Deterministischer FSRS-6-Last-Simulator („Was kostet welche Zielrate pro Tag?“), Kern-Fundament für Prüfpunkte-Notenvorschlag und Kalibrierungs-Spiegel sowie stabilere Loopback-Tests bei Proxy-Umgebungen.

### Behoben
- **Lektionen fertigbauen & eindeutige PDF-Pfade:** Lektionen bauen alle Kapitel zuverlässig fertig (auch nach Minimieren oder Fehlerstatus), und die PDF-Indizierung löst gleichnamige PDFs in verschiedenen Ordnern eindeutig über den vollen relativen Pfad auf.

## v0.8.42 (16. Dezember 2026)

Direktes Laden fehlender Drive-Dateien samt PDF-Export für Google-Dokumente im Explorer, alle konfigurierten KI-Anbieter für geführten Tutor, Gliederung und Schreib-Coach sowie das Kern-Fundament für gemischte Karten-Ketten (Linux und Windows).

### Neu
- **Drive-Dateien & Google-Dokumente direkt laden:** Fehlende Drive-Dateien lassen sich im Explorer direkt per „Jetzt laden“ herunterladen; Google-Dokumente (`.gdoc`, `.gsheet`, `.gslides`) werden direkt als PDF exportiert und geöffnet.
- **Im Hintergrund:** Kern-Fundament für gemischte Karten-Ketten über verwechselbare Themen ohne Themenhinweis.

### Behoben
- **Geführter Tutor & Gliederung mit allen Anbietern:** Geführter Tutor, PDF- und Vorlesungsgliederung, Ordner-Sortiervorschläge sowie der Schreib-Coach funktionieren jetzt mit allen konfigurierten Anbietern (Gemini, OpenAI API/Abo, Claude) statt nur mit Claude.

## v0.8.41 (16. Dezember 2026)

Schnellerer Start leerer Whiteboards, Mathematik-Engine für Schritt-für-Schritt-Umformungen, automatischer Aufgabenwechsel im Tutor, geschützte offene Tutor-Fragen sowie vollständiger Kontext im Feedback-Schnappschuss (Linux und Windows, `#515`, `#518`–`#521`).

### Neu
- **Mathematik-Engine für Umformungen A→B (`#518`):** Der Tutor nutzt bei Verständnis-Nachfragen zu Rechenschritten gezielt die Mathematik-Engine (`rechnen`), um jeden Zwischenschritt sauber zu prüfen und zu zeigen.
- **Vollständiger Kontext im Feedback-Schnappschuss (`#521`):** Feedback-Meldungen enthalten jetzt auch die letzten drei eigenen Eingaben (getippt und gesprochen) neben den Tutor-Antworten.

### Behoben
- **Leeres Whiteboard startet sofort (`#515`):** Beim Anlegen/Umbenennen eines Whiteboards wird nur noch der Whiteboard-Ordner geprüft statt des gesamten Datei-Vaults.
- **Automatischer Aufgabenwechsel im Tutor (`#519`):** Wenn der Tutor im Gespräch zur Aufgabe wechselt, springt die Ansicht automatisch mit — ohne beim Neustart alte Anfragen erneut zu öffnen.
- **Tutor verrät offene eigene Fragen nicht mehr (`#520`):** Bei Verständnis-Nachfragen erklärt der Tutor nur den gefragten Schritt, ohne die Antwort auf seine eigene noch offene Frage vorwegzunehmen.

## v0.8.40 (16. Dezember 2026)

Echo-Schutz im Gemini-Live-Sprachmodus und Tutor-Antworten ohne leere Füllfloskeln (Linux und Windows, `#514`, `#516`).

### Behoben
- **Gemini Live Echo-Schutz (`#516`):** Im Gemini-Live-Sprachmodus filtert die App jetzt die eigenen Worte des Tutors analog zur Kette heraus, sodass Rückkopplung über Lautsprecher keinen falschen Zug startet und das Whiteboard nicht anhält.
- **Keine „Ja, stimmt“-Füllfloskeln mehr (`#514`):** Der Tutor verzichtet am Antwortanfang auf leere Bestätigungsfloskeln und steigt direkt inhaltlich ein.

## v0.8.39 (15. Dezember 2026)

Sauberes Fortsetzen von Lektionen mit Kapitelwahl nach Pausen, einheitliche PDF-Ansicht samt sanftem Touchpad-Pinch-Zoom und erweitertem Lektion-Dialog sowie Korrekturen am „Ansatz sagen“-Knopf und am Applet-Watchdog (Linux und Windows, `#506`, `#507`, `#509`–`#512`).

### Neu
- **Lektion nach Pause/nächstem Tag sauber fortsetzen (`#512`):** Exakter Kachel-/Kapitelstand bleibt erhalten, erledigte Kapitel werden nicht mehr im Schnellvorlauf wiederholt, und beim Wiedereinstieg lässt sich gezielt ein Kapitel wählen.
- **Touchpad-Pinch-Zoom im PDF-Betrachter (`#511`):** Sanfter Trackpad-Zoom (`Strg`/`Cmd` + Mausrad / Zwei-Finger-Zoom) im einheitlichen PDF-Betrachter.
- **Einheitliche PDF-Ansicht & Lektion-Dialog (`#506`, `#507`):** PDF-Ansicht im Brain-Fog-Design, vergrößerbare Seitenvorschau und gemerktes Vorbereitungsmodell im Lektion-Dialog.

### Behoben
- **Knopf „Ansatz sagen“ repariert (`#509`):** Öffnet bei Bedarf die Tutor-Leiste und fokussiert zuverlässig das Eingabefeld.
- **Applet-Watchdog ohne Fehlalarme (`#510`):** Aktive und gedrosselte Kacheln werden nicht mehr fälschlich als „rechnet zu lange“ angehalten.

## v0.8.38 (15. Dezember 2026)

Gehirnbild-Prioritäten mit Verwechslungs-Warnung und Live-Gedächtnis, automatischer Feedback-Kontext-Schnappschuss, Marke-Knopf und echte Tutor-Spur im Sprach-Feedback sowie zentrierter Original-PDF-Ausschnitt im Übungsblatt (Linux und Windows, `#500`–`#502`, `#504`).

### Neu
- **Gehirnbild-Prioritäten, Verwechslungen & Live-Schicht-2 (`#500`):** Feste Prioritäts-Slot-Budgets (`P0`–`P6`) mit Einbahn-Überlauf nach unten und kompakter Sitzt-Titelliste im Gehirnbild, Kontrast-Warnungen bei verwechselbaren Themen, geschichtetes Gedächtnis mit Zeichen-Deckel und Deduplizierung in allen Live-Tutor-Wegen sowie G1-Kernschutz beim Speichern neuer Lernregeln.
- **Feedback-Ringpuffer & Kontext-Schnappschuss (`#502`):** Immer-an In-Memory-Ringpuffer für die letzten 15 Klicks/Ortswechsel (ohne getippten Lerninhalt) und 10 App-/Konsolen-/Tauri-Fehler; beim Abschicken von Feedback wird automatisch ein bereinigter `## Kontext`-Schnappschuss (<= 2,5 KB) aus aktuellem Bühnenzustand, Tutor-Nachrichten und Tool-Calls angehängt.
- **Marke-Knopf & echte Tutor-Spur im Sprach-Feedback (`#504`):** Leichter Marke-Knopf (samt Hotkey `Alt+Umschalt+M`, ignoriert Textfelder) setzt `[mm:ss] MARKE` mit kompaktem App-Zustand ohne Extra-Screenshot in `## Spur`; echte Tutor-Antworten, Tool-Calls und gesprochene Whiteboard-Sätze werden bereinigt live in der Spur mitgeschrieben.

### Behoben
- **Übungsblatt Original-PDF-Ausschnitt (`#501`):** Original-PDF-Ausschnitt im Übungsblatt wird horizontal zentriert.

## v0.8.37 (15. Dezember 2026)

Feynman-Erkläraufgabe vor Kachel 1, optionaler Feedback-Screenshot-Sync, 90-%-Zielquote für Muss-Themen sowie Korrekturen an Tutor-Tafel, Lektions-Layout, Tutor-Werkstatt, Erklär-Kacheln und Index-Sperre (Linux und Windows, `#491`–`#498`).

### Neu
- **Feynman-Erkläraufgabe vor Kachel 1 (`#498`):** Lektionen speichern eine optionale Erkläraufgabe, kündigen sie bereits vor Kachel 1 an und greifen denselben Wortlaut im abschließenden Feynman-Check wieder auf.
- **Optionaler Feedback-Screenshot-Sync (`#496`):** Komprimierte Feedback-Screenshots können per Opt-in über den Vault-Abgleich mitgenommen werden; lokale Ignore-Regeln und Größenlimits greifen vor jedem Abgleich.
- **Ziel-Erinnerungsquote für Muss-Themen (`#497`):** Standard-Zielquote für `muss`-Themen von `0.95` auf `0.90` gesenkt (bestehende Nutzerwerte und temporärer Schwäche-Boost bei `0.95` bleiben erhalten).

### Behoben
- **Tutor, Inline-Tafel & Lektions-PDF (`#492`, `#495`):** Inline-Tafel öffnet auf `zeige_tafel` sofort sichtbar und scrollt ins Blickfeld, Tutor-Prompts nutzen den direkten Tafel-Pfad; frische Lektionen bleiben in voller Breite, bevorzugen das aktuelle Kapitel-Skript-PDF und schließen das PDF-Overlay sauber per `Esc` oder Spaltenwechsel.
- **Tutor-Werkstatt (`#493`):** „Flowchart“ und „Individuelles A/B“ sind wieder als Reiter direkt in der Tutor-Werkstatt erreichbar.
- **Erklär-Kacheln (`#494`):** SVG-y-Achsen-Hinweis in Vorlagen und Skills ergänzt sowie Überlappungsprobe für Kasten- und Kurven-Elemente geschärft.
- **Suchindex (`#491`):** `Index::open` serialisiert vollständig über `.lern/index.lock` und verhindert `SQLITE_IOERR`-Rennen bei konkurrierendem Neuaufbau.

## v0.8.36 (14. Dezember 2026)

Überarbeitete Struktur-Arbeitsfläche, Tutor-Vorlesen & Vision-Bilder im Explorer, geschärftes Messen sowie großer Sicherheits-, Spoiler- und Stabilitäts-Audit (Linux und Windows, `#408`–`#489`).

### Neu
- **Struktur-Arbeitsfläche, Lektionen & Übungen (`#411`, `#413`, `#416`, `#417`, `#419`, `#477`, `#478`, `#481`, `#483`, `#485`, `#486`):** Aufgabenstellungen primär als nativer Text mit Original-PDF-Knopf, ruhige einzeilige Kopfzeile, Scroll-Spy, Sofort-Sprung & Overlay-Leiste, Vollbreite mit Inline-Tafel bei aktivem Vorlesen, Skript-PDF nur als Overlay auf Klick, abgedeckte Gegeben-Formeln mit Skript-Punkt, Unteraufgaben-Zeitdruck, Skriptum-Wahl vorab, abwählbare Unterkapitel und automatischer Wechsel in die Theorie-Spalte.
- **Tutor, Vorlesen & Bilder im Explorer (`#472`, `#473`, `#480`, `#482`, `#487`):** Bilder direkt im Explorer anzeigen und als Vision-Anhang an den Tutor senden; Vorlesen-Modus (AN/AUS) für Tafel vs. Display-Formeln im Chat, spontane Nebenrechnungen auf schneller Tafel mit sokratischer Übungsdidaktik, klar getrennte Tutor-Regeln und direktes Absenden bei Diktat + Enter ohne Layout-Reflow.
- **Messen & Erklär-Kacheln (`#415`, `#418`, `#475`):** Neue Option „Weiß ich nicht“, klareres „War geschätzt / Bauchgefühl“, geschärfter MC-Prompt und aufgeräumte Messen-Statusübersicht; lesbare Formeln (`>= 1rem`), automatische Kachel-Höhe und Pflicht-Verständnischeck.
- **Sicherheit & Datenschutz (`#420`, `#421`, `#464`):** Verschlüsseltes Remote-Manifest, geschützte Blob-Schlüssel und opake Papierkorb-Pfade in Sync v2; Secret-Schwärzung in Logs, lokale Pfad-Kürzung und automatische Namens-/Pfad-Prüfung.

### Behoben
- **Tutor, Tafel & Lektionen (`#409`, `#410`, `#476`, `#484`, `#488`, `#489`):** Hintergrund-Chat-Verlauf erhalten und Cache-Leck behoben, In-App-Tutor-Tafel-Schreiben und Gerüst-Tafeln sauber gerendert, hartes SVG-Clipping, strengere Probe, Zeiger-Ausblendung und Kapitel-Einleitung, Pflicht-Nachbaurunde bei 0 Kapiteln ohne 0-von-N-Start, Theorie-Kachel-Nachfolge sowie Vorbereitungs-Heartbeats mit ruhiger 180-s-Stille-Warnung.
- **Live-Sprache & Audio (`#412`, `#422`, `#423`, `#428`, `#430`, `#437`, `#441`, `#450`, `#468`, `#469`):** Dirac-TTS, Mikrofon-Status, Stille-Fehlalarm, TTS-Prefetch-Deadlock nach 3 Sätzen, blockierender TTS-Fehler, Gemini-Live-Entblockung & PCM-Umrechner, Mikrofon-/Stream-Lecks, `kartenStimme`-Neustart, Scribe-Fallback sowie Vorlesungs-Audio-Validierung und Streaming korrigiert.
- **Sicherheit & Spoiler-Schutz (`#429`, `#434`, `#438`, `#442`, `#443`, `#446`, `#451`, `#453`, `#457`–`#459`, `#461`, `#463`, `#479`):** Tauri-Backend, Applet-Sandbox, Updater, Windows-Pfadprüfungen, MCP-HTTP, Hostname/Loopback-Prüfung, HTML/SVG-Validator, Symlink-Traversal-Schutz, strikte Anbieter-Auswahl ohne unerwarteten Fallback, einheitlicher Spoiler-Schutz für Prüfungs-PDFs, Bilder, Hinweise und Exporte sowie gehärtete CI-Workflows.
- **Datenintegrität, Sperren & Stabilität (`#408`, `#414`, `#424`–`#427`, `#431`–`#433`, `#435`, `#436`, `#439`, `#440`, `#444`, `#445`, `#447`–`#449`, `#452`, `#454`–`#456`, `#460`, `#462`, `#465`–`#467`, `#470`, `#471`, `#474`):** CAS- und Schreibsperren in Sync v2, Backup und `heute-stand`, sauberer Rollback bei Sortier-Kollisionen, Panics/Deadlocks/OOMs/Endlosschleifen und Datenverlust-Risiken über Kern, Bretter, Notizen, Übungen, Lösungsblätter, PDF-Sync, FSRS und Vault-Wechsel behoben; echte Gehirn-Ansicht wiederhergestellt, dauerhaften 16-FPS-Render-Loop entfernt, fragile DOM-Navigation sowie Explorer-/Dialog-/Reset- und Rekorder-Fehler behoben.

## v0.8.35 (12. Dezember 2026)

Struktur-Arbeitsfläche & Live-Kacheln, Live-Assembler mit echten Cortexen, Lösungsblatt-PDF, englische App-Sprache und überarbeitete Oberfläche (Linux und Windows, `#382`, `#387`–`#406`).

### Neu
- **Live-Assembler & Cortex (`#390`, `#391`):** Live-Assembler mit echten Cortexen, freiem Thema und Skripten, inkl. Wunsch-Priorität, Wortstämmen und neutralem Fallback.
- **Messen & MC (`#389`, `#403`):** MC-Optionen im Code gemischt, „War geraten / Unsicher“ jetzt auch beim Lektions-Messen, getrennte `IN EIGENEN WORTEN`-Box und Übungen ohne Vorwissen-MC.
- **Oberfläche & Sitzungsrekorder (`#406`):** Überarbeitete Oberfläche mit schlanker Punkte-Leiste, einzeiligem Startkarte-Knopf sowie Sitzungsrekorder mit REC-Anzeige, Live-Pegel und Auto-Pause.
- **App-Sprache Englisch (`#382`):** Englische App-Sprache in allen Hauptansichten durchgezogen.

### Behoben
- **Struktur-Arbeitsfläche & Live-Kacheln (`#387`, `#392`, `#398`, `#400`, `#402`):** Theorie-Blöcke (`brett_block`) mit Live-Reload, 540-px-Kachelhöhe, 800-px-Layout, schrittweises Drehbuch-Weiter mit `zeile_angesagt`-Matching, echte Kacheln & Tafel 1/3, CSP-isolierte Live-HTML-/3D-/Canvas-Kacheln mit Auto-Resize sowie defensive `AbVariante`-Deserialisierung.
- **Lösungsblatt, PDF-Export & Tutor (`#394`, `#395`, `#396`, `#397`, `#401`, `#404`, `#405`):** Erst-Theorie-Lösungsblatt robust normalisiert und gezielt korrigiert, seitenweiser A4-PDF-Export auch im Übersichts-Whiteboard, Tutor-`zeige_pdf` in der Seitenleiste, 93-%-Hang und Probe-Rohtext behoben, Tutor-Chat-Resttext, Datei-Cortex-Ordner, KaTeX-Matrix-Scroll, semantische LaTeX-Akzente, `bestaetigt`-Pflicht und Aufgabenkennung korrigiert.
- **Einstiege, Vorbereitung & Aufräumen (`#388`, `#393`, `#399`, `#403`):** Vorbereitungs-Runden ohne Leer-Antwort, Dateien-Ansicht bleibt stabil, Einstiege, Non-Cortex-PDFs, Verlauf-Wechsel und Abschluss ins Gehirn korrigiert, Rücksprung-Knopf ohne Abschneiden sowie veraltete `features.json`-Reste entfernt.

## v0.8.34 (12. Dezember 2026)

Struktur-Arbeitsfläche für echte Übungen & Lektionen, fachliches Messen, Tutor-Engines, Design-System und 0.9-Kernfundament (Linux und Windows, `#373`–`#385`).

### Neu
- **Struktur-Arbeitsfläche (`#383`):** Echte Übungen & Lektionen öffnen über alle Einstiegswege direkt in der `StrukturArbeitsflaeche`, inkl. „Weiter“/Enter in Lektionen und intakter Ansatz-Sperre.
- **Messen mit Prüffragen (`#381`):** MC und Feynman-Check stellen echte fachliche Prüffragen statt Selbsteinschätzung und Wortzähl-Dummy.
- **Tutor-Engines (`#373`):** Ein Zeiger, Einsetzen, Zeigen, Regler und „Weniger Bewegung“ (`E1`–`E8`).
- **Design-System & Fokus-Pause (`#380`):** Einheitliches Design-System (`DESIGN.md`), Fokus-Pause im Pomodoro und kompakte Cortex-Kopfzeile.
- **Im Hintergrund:** Kernfundament für `0.9` — Dateien-Sortieren (`D1`, `#374`), Podcasts (`A1`, `#375`), Sync-v2 mit Transport-Backends (`Y1`, `Y2`, `#376`, `#377`), Mündliche Prüfung (`P3`, `#378`) und Altprüfungs-Import (`#379`).

### Behoben
- **App-Feedback (`#384`):** Feedback-Fenster über Dialogen und Bild-only mit 2× Enter, Wochenplan-Link zu To-dos, stabilerer Übungs-Generator, Drive-Abgleich im AppImage ohne OpenSSL-Konflikt.
- **Release (`#385`):** Veraltete Brücke nach `lernplattform-releases` entfernt.

## v0.8.33 (11. Dezember 2026)

Cortex-Werkstatt, 21 Kachel-Vorlagen, Farbthema „Optik“ und große Auto-Test-Bugfix-Runde (Linux und Windows, `#322`–`#371`).

### Neu
- **Cortex-Werkstatt & 21 Kachel-Vorlagen (`#324`–`#332`, `#335`, `#349`, `#361`, `#363`):** 21 interaktive Kachel-Vorlagen mit Three.js 3D, KaTeX, G1-Regie, Zeichen-Baukasten `Bild` und Minilektionen; sequenzielle Rechenzeile mit Cursor/Einblenden und Detailstufen; ziehbares Messen-Fenster mit G5 & Zettel; 3D-Volumen-Gehirn, 90°-Flowchart, G1–G6-Übersicht und Tutor-Werkstatt; strukturierter Tutor, 2-Spalten-Übung, Übersichts-Whiteboard und kontextgebundene Tafel; internes A/B-Training mit Live-KI-Backend und Persistenz für G2-Kalibrierung & Vorlagen.
- **Farbthema „Optik“ (`#357`):** Neues Farbthema in den Farben der Optik-Seite.
- **Abgleich & Stabilität (`#322`, `#323`):** Abgleich-Fehler mit Grund und nächstem Schritt; Fehlerseite nach WebKit-Absturz und stabiler Rand in `RahmenKarte`.
- **Im Hintergrund:** Vorbereitung `0.9` — Blick-Kernmodul (`B0`, `#331`) und LaTeX-Kernmodul + Schreib-Coach-Textfilter (`L1`, `#336`), sowie automatischer Volltest & Audio-Loopback-Test (`#333`, `#334`, `#340`, `#342`).

### Behoben
- **Auto-Test-Wellen 1–9 (`#337`–`#347`, `#350`, `#352`–`#356`, `#359`–`#360`, `#362`, `#364`–`#371`):** Über 60 Befunde aus dem automatischen Volltest behoben, u. a. Tutor-Position links/rechts (`#371`), Abbrechen der Hintergrund-Vorbereitung, Shortcuts/Fokus-Modus & Modale (`#369`), Whiteboard-Banner & Formel-Wiederherstellung, Darstellung/Kontrast & Home-Lichterkette (`#370`), 800-px-Split-Screen (`#343`), Große Tafel mit Tutor-Verlauf (`#344`), KaTeX-Escapes (`#337`) und Werkstatt-Layout (`#338`, `#339`).

## v0.8.32 (10. Dezember 2026)

Ausbau-Welle für Übung, Lektion, Cortex-Brain und Dev-Werkzeuge (Linux und Windows, 15 PRs: `#306`–`#320`).

### Neu
- **Übung mit Theorie & Zwischenfragen (`#309`, `#317`):** Vorbereitete Theorie-Lektion links mit Vorwissen-Check und `ab_punkt`, Zwischenfragen direkt als Tafel.
- **Lektion & Abspielen (`#315`, `#316`, `#307`):** Fließendes Abspielen mit Tipp-Unterbrechung, ruhiger Kamera und Fragen-Zettel; geschärfte Lektions-Didaktik und Tutor-Prompts, Vorwissen-Check wird nie übersprungen.
- **Cortex-Lernregeln & 2-Schichten-Tutor-Brain (`#314`, `#318`, `#319`):** Geführtes Cortex-Onboarding mit eigenen Lernregeln, `cortex_frage` für Langzeit-/Kurzzeit-Stand und Log-Rückfütterung sowie Pro-Cortex-Erfahrungen.
- **Whiteboard & Vorbereitung (`#311`, `#312`, `#308`):** Besserer Auto-Zoom für Kacheln, Vorbereitungs-Recovery, PDF-Kapitelnummern, Start-Timing und Feedback-Fixes zu 0.8.31 (Statusleiste, Whiteboard, Lektion).
- **Dev-Leiste & Sitzungsrekorder (`#306`, `#310`, `#313`):** Test-Vault-Streifen rechts als Dev-Leiste mit Basis-Version, Schnellstart, Fehlerfang, Sitzungsrekorder und Rückkanal.
- **Performance- & Code-Audit (`#320`):** Aufräum- und Performance-Verbesserungen in Kern, MCP und App nach der Ausbau-Welle.

## v0.8.31 (9. Dezember 2026)

Korrektur-Welle nach 0.8.30 (Linux und Windows): 1:1-Angleichung der neuen Oberfläche an die Vorlage sowie Fehlerbehebungen beim Vorbereiten und in der Übung (`#297`, `#299`–`#304`).

### Neu
- **Vorbereitung ohne PDF-Sprung (`#301`):** Beim Vorbereiten von Lektionen und Übungen werden keine PDFs mehr ungefragt geöffnet.
- **Übung-Whiteboard (`#303`):** Je Aufgabe eine eigene Lösungsblatt-Kachel mit Angabe oben drin, keine lose Angabe-/Merksatz-Reste, Skriptum-PDF als eigene Spalte.
- **Rahmen, Verlauf & Tutor (`#300`):** Tutor fest rechts und einklappbar, Verlauf-Knopf ohne Überlappung in Dateien, Symbole oben/unten richtig, „Schreiben“ als eigener Ort weg.
- **Start-Fenster & Marken (`#302`):** Ein-Blatt-Startfenster, schlanke Marken oben, Fehler-Marke statt Popup.
- **Home & Jahresplanung (`#299`):** Lichterkette mittig im Feld, Info-Symbol `(i)` unten rechts.
- **Modellwahl & Fallback (`#304`):** Gewähltes API-Modell beim Vorbereiten greift zuverlässig, sauberer Fallback bei Limit/Ausfall.
- **Wochen-Punkte (`#297`):** Kernfunktionen und Befehle zum Ändern, Einfügen, Notizen und KW-Status.

## v0.8.30 (9. Dezember 2026)

Alles, was seit 0.8.29 auf `main` gemergt ist (Linux und Windows). Großer Teil: neue Oberfläche, Nacht 1 (Build-Anything 1595–1607).

- Rahmen: Verlauf links, Symbole oben, Wiederholen als eigener Ort (NO1, brainfog#272); Marken oben mit kleinem Feld, Tastatur und Esc (NO2, #277, #281).
- Fenster von Lektion und Übung: Abschluss als Fenster, Start-Fenster so hoch wie der Inhalt (NO3, #271).
- Dateien mit Ordner-Menü, Schimmer und Schreib-Coach (NO4, #273); Auftrag und Üben in Dateien (NO10, #287, #293).
- Home mit Kette, Gruß, Wochenwahl und Frist per Klick (NO5, #278).
- Cortex einrichten: Format, Kern, Befehle und Fenster (NO6, #283, #289, #291, #292); Nachprüfen vor dem Bauen, Fenster „Messen“ (NO7, #288, #294).
- Lektion mit festen, nummerierten Kacheln (NO8, #275); Tafel wird Kachel, Whiteboard fährt mit (NO8b, #280, #285).
- Übung: Fehlansatz, Rechenfehler und Hänger im Kern (NO9, #274, #276); Spalte je Aufgabe, Skriptum als Spalte (#279, #282); Feynman-Punkte beim Erklären (NO9b, #284, #295, #296).
- Kann-Reste der Prüfer (NA1, #286, #290).
- Tutor sucht zuerst im Hauptskriptum (T6h, #259); Sprechtempo wirkt sofort (#270).

## v0.8.29 (8. Dezember 2026)

Alles, was seit 0.8.28 auf `main` gemergt ist (Linux und Windows). Großer Teil: Übung und Lektion (Prio 1, Build-Anything 1550–1566).

- Übung wie die Lektion: Modellwahl, Theorie immer als Lektions-Kachel (T6n Teil 1, brainfog#262), Zeitdruck geht das Lösungsblatt mit dem Zeiger durch (T6n Teil 2, #266), nächster Schritt immer sichtbar (T6d, #261), Knopftexte in gutem Deutsch (T6o, #264), Merksatz-Kachel nennt das Werkzeug (T6e, #255).
- Lektion: „Weiter“ legt eine ganze Kachel, läuft ohne PDF (T6k, #263); Kachel-Kopf, Platzhalter, keine Überlappung (T6l, #265); vorbereitete Abschnitte spielen nach dem Start (T6g, #253); fehlender Zwischenschritt als Kachel (LK5, #246); „fertig“ erst, wenn alles bereit ist, Formeln gerendert (T6f, #250, #256).
- Lektion erstellen: alle gewählten Seiten gelesen, leere Seiten genannt (T6i, #258); Vorbereitung zeigt, was läuft, und warnt bei Hänger (T6j, #268); Fenster merkt sich die Größe (T6m, #260).
- Leiste oben mit Punkten, Rechtsklick-Menü, Übung am Whiteboard, Lösungsblatt (UI-Sitzung, #252).
- Tutor: Frage mit dem ersten Enter senden (T6c, #254).
- Im Hintergrund: Auto-Merge aus der Cloud (#257), Cloud-Einrichtung für Codex (#251), Paketinstallation in der CI mit Wiederholungen und 60-min-Grenze (#267).

## v0.8.28 (6. Dezember 2026)

Alles, was seit 0.8.27 auf `main` gemergt ist (Linux und Windows). Großer Teil: Oberfläche von „Vorlesung aufnehmen“ (Build-Anything 1511–1523).

- Vorlesung aufnehmen im Fach, mit Markern und einmaligem Hinweis zur Zustimmung (VL5, brainfog#240).
- Vorlesung ansehen: Abschnitte mit Minute, Marker, Stelle anhören, Suche, Löschen, „Mit dem Tutor aufarbeiten“ (VL6, #241).
- Datei als Quelle (mp3, m4a, mp4, wav, ogg), Marker an einer Stelle setzen (VL8, #244; Dekoder symphonia, MPL-2.0, unverändert).
- Schreib-Coach: „Üben“ schreibt ins Log, die Liste rechnet daraus (UI5b, #235).
- Im Hintergrund: „Heute in der Vorlesung“ liest nur die Köpfe der Vorlesungen, 120 Vorlesungen 31,5 auf 1,9 ms; wackliger Drive-Zeittest repariert (PA13, #243).
- Noch offen: PC-Ton als Quelle (VL7, braucht VL1 am PC), Modellvergleich (VL0, braucht eine echte Aufnahme).

## v0.8.27 (6. Dezember 2026)

Alles, was seit 0.8.26 auf `main` gemergt ist (Linux und Windows). Großer Teil: Fehler und Kann-Punkte aus dem Gutachten der Nachtwelle FG2 (Build-Anything 1508) und der UI-Bewertungen UB1/UB2 (Build-Anything 1509, 1536), dazu der Kern von „Vorlesung aufnehmen“.

- Heute in der Vorlesung: Tutor fragt nach dem Stoff des Tages, liest eine Aufnahme zuerst (KW12, brainfog#216; VL12, #238).
- Schreib-Coach Stufe „Schnell“ mit KI (SW2, #219); ruhiger und lesbarer (UI5, #232).
- Übung: Frage wird Neben-Kachel am Lösungsblatt (FX4, #223); Tutor-Leiste, PDF-Leiste und Lösungsblatt lesbar (UI4, #230).
- Probeprüfung: Ausschnitt einer Aufgabe in der App setzen (FX3, #227), auch ohne Probe-Versuch (FX3b, #234); Selbstkorrektur zeigt Angabe und Lösung (UI2, #214).
- Karten-Runde: Zahlen am Ende, Stufe in der Kopfzeile, „Verstehe ich nicht“ erklärt sich (UI6, #229).
- Lektion: Weg lesbar (UI1, #220), Kleines aus UB1 (UI3, #222), Rest neu bauen und Kapitel-Lektion (FX2, #215), Auftrag an der Kachel des Abschnitts (KW14c, #221), „Lektion starten“ öffnet direkt (KB8, #237).
- Sechs kleine Fehler der Nachtwelle (FX1, #217); Kann-Bündel K1–K6, K8 (KB7, #224).
- Im Hintergrund, noch ohne Oberfläche: Vorlesung als Objekt im Vault (VL2, #212), lange Aufnahme, die nichts verliert (VL3, #228), Text im Hintergrund auf dem Gerät oder mit Scribe (VL4, #239), Abschnitte (VL9, #225), Werkzeuge für Tutor und Brücke (VL10, #226), Aufarbeiten im Tutor (VL11, #233). Die Oberflächen (VL5, VL6) kommen mit 0.8.28.
- Tests: erfundene Namen in Beispielen (FX0, #213), Zeitgrenzen im Debug (#218, KB8 #231), Test-Vault Schreib-Coach (SC2, #211).

## v0.8.26 (6. Dezember 2026)

Alles, was seit 0.8.25 auf `main` gemergt ist (Linux und Windows). Großer Teil: Tempo-Runde aus dem Code-Audit PA1 (Build-Anything 1493).

- Tutor-Kontext 28 700 auf etwa 16 300 Token: Werkzeuge je Lage, Rest auf Abruf, geholte Fähigkeit bleibt für die Sitzung (PA3, brainfog#197; PA6, #199; PA10, #201).
- Logs nach dem Anhängen nur am Ende lesen, 100 000 Ereignisse 260 auf 9 ms (PA4, #198); restliche Leser ohne Kopie (PA7, #202; PA11, #203).
- Home: Ring „bereit“ 645 auf 108 ms (PA8, #207), `wiederholen_heute` 250 auf 22 ms (PA12, #209); Themen-Tabelle ohne volle Lage (PA2, #196).
- Brett: Kacheln außer Sicht als leichte Kästen, Schieben bei 300 Kacheln 110 auf 33 ms (#204); Messtest Brett (PA9, #200).
- Freier Tutor nimmt größere Fragen in den Hintergrund, Hinweis „bereitet vor“ (TV1-Rest, #205).
- Vorlese-Stimme der Kette je Sprache wählbar (#206).
- Im Hintergrund: Messtests halten ihre Grenze auch im Debug-Build (KB6, #208).
- Nachtrag zu 0.8.25: Schreib-Coach „Wort per Taste verschieben“ (SW1, #171) stand dort nicht unter „Was ist neu“; TE3 war brainfog#151, TE4 #152.

## v0.8.25 (6. Dezember 2026)

Alles, was seit 0.8.24 auf `main` gemergt ist (Linux und Windows). Großer Teil: Lektion aus großen Kacheln und Cortex (KW1–KW14).

- Weg der Lektion vom Kern gerechnet und auf dem Whiteboard (KW1, brainfog#157; KW2, #159); wenige große Abschnitte, Kapitel als Spalten (KW5, #162; KW5c, #173); „Von hier weiter“ an jeder Kachel (KW3, #166; KW3b, #176).
- Zwischenfragen als Neben-Kachel (KW4, #160); Theorie in der Übung als Neben-Kacheln mit Weg (KW7, #169; KW7b, #183).
- Tutor redet, ein zweiter Aufruf baut die Kachel (KW6, #170).
- Cortex: Schicht „Hakte“ (KW8, #164; KW8b, #167), Schicht „Wirkt“ und Erinnerungs-Kacheln (KW9, #165; KW9b, #168), Prüfungsrelevanz im Vorbereitungs-Auftrag (KW10, #156), Cortex-Zettel als Tutor-Werkzeug mit Rückweg Beobachtung (KW11, #180), Ursache entlang der Verbindungen (KW13, #178).
- Vergessenes abends zurückholen, Knopf auf Heute, Fach wählt der Kern (KW14, #181; KW14b, #186; KW14c, #190).
- Probeprüfung: Aufgabe als PDF-Ausschnitt (PP1, #174), KI-Probe mit Schwierigkeit und Themen (PP2, #194), Altprüfungen eines Fachs auswerten (PP3, #172), Nachübung zu den Fehlern (PP4, #175). Karten-Stufen (PP6, #177).
- Tutor-Tempo: `start_paket` (TE1, #153), Werkzeugsatz „lernen“ unter 10 000 Token (TE2, #154; TE6, #158), Brücke spart Rechnen (TE3), Messreihen im App-Log (TE4, TE5 #155), Ansichten nachladen, Hauptpaket 2,07 auf 1,38 MB (TE7, #179).
- Brett: Rückgängig über die Sitzung hinaus (WB1b, #184), Verbinder am gewählten Punkt (VA2, #189), ≤ und ≥ in Formeln (KB3, #147), 3-s-Marke verschwindet wieder (KB5, #191), Kann-Bündel 4 (KB4, #188).
- Schreib-Coach: Wort per Taste verschieben (SW1, #171).
- Im Hintergrund: fehlende Lehrskizze und Abgleich-Zeiten im App-Log (SY1, LK1, #150), CI auf ubuntu-24.04 (#192), zwei schwankende Tests repariert (FT1, #161; MT1, #193).

## v0.8.24 (5. Dezember 2026)

Alles, was seit 0.8.23 auf `main` gemergt ist. **Wieder mit Windows:** Der Rahmen von Applets und Tafeln duldet nur unter Windows die bekannten Namen aus WebView2 (Weg B aus Build-Anything 1387).

- Applets und Tafeln laden unter Windows wieder (WN1, brainfog#146).

## v0.8.23 (5. Dezember 2026)

Alles, was seit 0.8.22 auf `main` gemergt ist. **Nur Linux:** Windows bleibt gesperrt (Build-Anything 1387) und bekommt dieses Update nicht.

- Tutor plant still und sagt nur einen Satz (LK5, brainfog#132); ob das Ziel der Lehrskizze erreicht ist, rechnet die App aus der Probe (LK3, brainfog#138).
- „Los“ wird zu „Minimieren“, solange eine Lektion oder Übung vorbereitet wird (MN1, brainfog#140).
- Größere Formeln aufs Brett, eine Zeile orange statt ganzer Kacheln eingekreist (FW1, brainfog#141).
- Schreiben: Mikro in der Coach-Zeile, im Lesemodus gesperrt (DK1, KB2, brainfog#142, brainfog#143, brainfog#144).
- Im Hintergrund: `tutor-zeiten` nennt, warum `brett_block` abgelehnt wurde (brainfog#139); stabiler Test des Feedback-Overlays (KB2, brainfog#144).

## v0.8.22 (5. Dezember 2026)

Alles, was seit 0.8.21 auf `main` gemergt ist. **Nur Linux:** Windows bleibt gesperrt (Build-Anything 1387) und bekommt dieses Update nicht.

- Übung: Aufgabe ganz aufs Brett, erst lesen, dann fragen (UE6, brainfog#101); „Theorie zuerst“ als kurze Lektion vor Teil a (UE5, brainfog#124); Lösungsblatt als Zentrum, Lösung vorab verdeckt (LZ1, brainfog#119); Sprung zu einem Blatt-Ziel nimmt die Teilaufgabe mit (brainfog#126).
- Lektion läuft von selbst, ein Knopf Anhalten/Weiter, größere Blöcke (LA1, brainfog#111); Lehrskizze vor dem Plan, Ziel im Lektion-Fenster (LK1, LK7, brainfog#127, brainfog#131).
- Tutor redet kürzer bei Aktionen, Redemenge einstellbar (RM1, brainfog#103); größere Vorbereitung im Hintergrund, Start wenn fertig (BG1, brainfog#133).
- Tempo-Regler steuert Stimme und Pause nach dem Satz (TP1, brainfog#112).
- Schieber der Erklär-Kacheln bedienbar, Werte an den Tutor (AP1, brainfog#115, brainfog#116).
- Fortschritt: Übungen zählen in die Themen-Stufe (PF2, brainfog#134) und folgen Übung und Tafel sofort (PF1, brainfog#110); Übungen wiederholen auf Heute (brainfog#121).
- Tutor wartet, solange niemand auf dem Brett ist, Chip „wartet“ und „Antwort fertig“ (SL2, brainfog#114).
- Brett: Kachel beim Neuzeichnen verschwommen, „Von hier weiter“, Zug ohne Block gibt sie frei (KU1, brainfog#122, brainfog#129); Formeln im selben Zug in einer Kachel (FG1, brainfog#128).
- Feedback-Dialog geht beim Senden sofort zu (L5, brainfog#58).
- Im Hintergrund: Zeitmessungen ins App-Log und auf Einblick (brainfog#135); die Übungsvorbereitung nennt je Aufgabe Merkmal und Falle (LK6, brainfog#136).
- Kleinigkeiten der Nacht: Doku, Strg+Z-Hinweis, `\leq`, Live-Puls (brainfog#125).

## v0.8.21 (5. Dezember 2026)

Alles, was seit 0.8.20 auf `main` gemergt ist. **Nur Linux:** Windows bleibt gesperrt (Build-Anything 1387) und bekommt dieses Update nicht.

- Vorlesen pausieren und an derselben Stelle weiter; der Knopf zeigt den echten Zustand (VP1, brainfog#97).
- Übung von vorn (UE7, brainfog#95); Brett leeren mit Rückgängig (WB1, brainfog#84, brainfog#87).
- Brett: Auswahl-Rechteck mit Shift (BR2, brainfog#93), Pfeile docken an (brainfog#53), Übungsknöpfe auf der Lösungs-Kachel (UK1, brainfog#99), Kreise verdecken sich nicht (UZ1, brainfog#100), keine Notiz mehr per Doppelklick (KD1, brainfog#106), Formeln des Tutors wachsen zu einer Rechnung (brainfog#86), zusammen erklärte Formeln in einer Kachel (FG1, brainfog#109).
- Statusleiste in der Hauptleiste (SL1, brainfog#91) mit Eintrag „Live“, Live-Knopf farbig (LI1, brainfog#113); Statuszeile nennt, was der Tutor tut (brainfog#107); Mikrofon-Pegel und Hinweis ohne Ton (MP1, brainfog#88).
- Karten mit Stimme in Tutor und Wiederholen (brainfog#85, brainfog#77).
- Dateien: App-Sachen oben, Whiteboard per Doppelklick (EX2, brainfog#89).
- Tiefe der Stunde (brainfog#73); Quellen-Rang je Fach (QP1, brainfog#94, brainfog#102).
- Budget-Zeitraum und Guthaben je Anbieter (brainfog#104); nächste Verbindung bei Limit (brainfog#50); Modell und Denkstufe je Lektion (MW1, brainfog#55).
- Fachwörter an die Spracherkennung, aus per Voreinstellung (ST1, brainfog#61).
- Tafeln: Vorlagen mit Beispiel und Daten als JSON-Text (brainfog#82), Vorlage Skizze (brainfog#81), fortschreiben statt neu anlegen (brainfog#69, brainfog#80), Bildrate begrenzt (brainfog#71).
- Lektionsliste nach Thema, Filter offen und Altaufgaben (brainfog#65, brainfog#67).
- Schreib-Coach: Überdenken mit Anmerkungen, Auftrag und Üben am Rand, „Das Wort stimmt“, kein eigenes Titelfeld (ST2, brainfog#108, brainfog#56, brainfog#62, brainfog#64, brainfog#68, brainfog#75, brainfog#57).
- Tutor-Zeile zählt die Wörter beim Schreiben (SW1, brainfog#92); Schild „schreibt“ geht zurück (SH1, brainfog#96).
- Umschalttaste beim Start geht auf die vorige Version zurück (brainfog#83).
- Im Hintergrund: Wartezeit je Tutor-Runde gemessen, abgelehnte Brett-Blöcke vermieden (TW1, brainfog#105); `lage` nennt alle kommenden Prüfungen und bleibt heil bei kaputtem Sitzungs-Log (brainfog#70, brainfog#78); `pruefungen` ohne Fach als Kurzliste (brainfog#66); Bühne im Splitscreen (brainfog#63); CSS auf Tokens (brainfog#60).

## v0.8.20 (5. Dezember 2026)

Alles, was seit 0.8.19 auf `main` gemergt ist. **Nur Linux:** Der Windows-Bau scheitert weiter am Applet-Selbsttest (Build-Anything 1387). Windows bekommt dieses Update nicht und bleibt auf der Version, die dort installiert ist.

- Lernstand zurücksetzen mit Rückgängig (brainfog#38); der Tutor schlägt das Zurücksetzen vor (brainfog#48).
- Lektionen archivieren statt löschen (brainfog#35, brainfog#41).
- Mehrere Vorbereitungen gleichzeitig, je Lauf ein eigener Tutor-Chat, Anzeige oben in der Leiste (VH2, brainfog#37).
- Gliederung per KI, wenn Lesezeichen und Inhaltsverzeichnis fehlen (QE2, brainfog#36).
- Brett-Layout entzerrt: Kacheln, Pfeile und Beschriftungen (BL1, BL2, brainfog#39, brainfog#43).
- PDF zoomen mit Strg und Mausrad oder Pinch (PZ1, brainfog#40).
- Gemini-Live-Stimme wählbar (brainfog#44); Live-Tafel mit Mindestgröße und Matrix-Prüfung (brainfog#34).
- Modell und Aufwand je Rolle in den Einstellungen (brainfog#46); gemeldetes Modell im Live-Modus und nach Neustart (MA2, brainfog#42).
- Rechenwerkzeug `rechnen` für Tutor und Brücke (brainfog#51).
- Im Hintergrund: KI-Aufrufe des Schreib-Coachs, noch ohne Oberfläche (brainfog#45); Markierungen eines Textes und Stand seiner Abgabe in CLI und Brücke (brainfog#49); der alte Starter-Eintrag unter Linux wird ersetzt, damit nur ein Symbol in der Leiste bleibt (brainfog#47).

## v0.8.19 (5. Dezember 2026)

Alles, was seit 0.8.18 auf `main` gemergt ist. **Nur Linux:** Der Windows-Bau scheitert weiter am Applet-Selbsttest (Build-Anything #1387, die Entscheidung steht noch aus). Windows bekommt dieses Update nicht und bleibt auf der Version, die dort installiert ist.

- Lektion erstellen: Quelle einmal gliedern, Seiten je PDF selbst wählen (QE1, brainfog#30).
- Vorbereitung von Übung und Lektion läuft im Hintergrund weiter, feste Schritte aus dem Kern (VH1, brainfog#31).
- Live bleibt während einer Vorbereitung an (LW2, brainfog#24); die Umlenkung verwirft die unterbrochene Erklärung (brainfog#26).
- Links öffnen über einen Weg und zeigen Fehler (brainfog#23).
- Sicherer Start geht nach dem Neustart nicht noch einmal zurück (brainfog#25).
- Wetter ohne festen Standardort, der Ort kommt aus einem Eingabefeld (brainfog#28).
- Im Hintergrund: CSS-Wächter zählt Kommentare nicht mehr mit (brainfog#27); Machbarkeitsprobe für ein eigenes Webview im Sandbox-Selbsttest (WS2, brainfog#29).

## v0.8.18 (4. Dezember 2026)

Alles, was seit 0.8.17 auf `main` gemergt ist. Das erste Release, das auch unter Windows wieder durchbaut.

- Windows-Bau repariert: `zettel.ts` heißt `zettel.api.ts`, neue Prüfung auf Dateinamen, die sich nur in Groß-/Kleinschreibung unterscheiden (WZ1, brainfog#19).
- Tutor zeigt das gemeldete Modell (MA1, brainfog#6). War schon im Code von 0.8.17, dort aber nicht genannt.
- Kurzgedächtnis für jede KI der App: Fächer mit Kürzel und Ausdrücke aus dem Lernprofil (GD1, brainfog#8).
- Lektion erstellen: echter Fortschritt, Fenster minimierbar (LP1, brainfog#9); fertige Abschnitte bleiben, Thema und Kapitel aus der Quelle (LE1, brainfog#12).
- „Leeres Whiteboard“ legt immer eins an, Denkstufe der Vorbereitung wählbar (UO1, brainfog#13).
- Applets: Leistungs-Standard, verdeckte Kacheln halten an, Messskript (AP1, brainfog#11).
- Sprach-Feedback-Modus mit Rohtext und Spur, ohne KI (SF1, brainfog#15).
- Stimme liest Formeln in Worten (FS2, brainfog#16).
- „Zum Schritt“ zoomt auf die Tafel des Tutors, auch in abgespielten Lektionen (ZS1, brainfog#17 und brainfog#18).
- Live sagt, wann er nach Stille ausgeht, und nennt den Gesprächsweg (LW1, brainfog#20); Gemini Live startet mit dem Lektionsstand (LW3, brainfog#21).
- Oberfläche aus dem UI-Entwicklermodus, zweiter Teil (brainfog#10).
- Im Hintergrund: urteil-status über `workflow_run` (UE2, brainfog#14).

## v0.8.17 (4. Dezember 2026)

Erstes Release aus `Oisela/brainfog`. Die Brücke legt es zusätzlich ins alte Release-Repo, damit installierte Apps es finden; danach holt der Updater zuerst aus brainfog (UM2).

- Live: Verzögerung messen und die größten Bremsen lösen (LV1, #1356).
- Oberfläche aus dem UI-Entwicklermodus, Stand 4. 12. morgens, Seitenfeld der PDF-Leiste 24 px (#1357). Der neuere Stand aus dem Entwicklermodus kommt mit dem nächsten Release.
- Im Hintergrund: Release aus brainfog für Linux und Windows mit Brücke (UM2, brainfog#5), Selbsttest von urteil-status (UE1, brainfog#4).

## v0.8.16 (4. Dezember 2026)

Release vom Hauptzweig mit allem, was seit 0.8.15 gemergt ist. Noch nicht dabei: Verzögerung messen (LV1, #1318) und die neue Oberfläche vom 3./4. 12. (#1314), beide kommen mit dem nächsten Release.

### Übung und Lektion
- Übung 0.8.21 ganz: Werkzeuge des Tutors (T1a), Stand je Teilaufgabe im Fach (K3, A3), Hilfe mit Stufen (A2a), Notizen aufs Blatt (A2b), Blatt aus dem PDF und „schau“ (T1b) (#1312).
- Lektion erstellen: Kapitel oder Seiten eines Skripts wählen (#1344).
- Applet- und Tafel-Kacheln passen sich der Kachelgröße an (AR1, #1266).

### Live
- Gemini Live hört sich nicht mehr selbst (#1333); Live spricht auch nach dem Ausweichen von Gemini (#1336); Hinweis, was Gemini Live ersetzt (#1341).
- Ordnungszahlen vor der Stimme richtig aufbereitet (#1342).

### Sonst
- Automatisch zurück auf die vorige Version, wenn ein Update nicht startet (#1320).
- Link zur Schlüssel-Seite bei jeder API-Verbindung (#1340).
- Schreiben 0.8.30: Einstellungen › Schreiben (A6, #1232), Kern für Auftrag, Log und Üben (K3, #1235), Wortliste als Ressource (R1, #1234).
- Im Hintergrund: Namen aus Code und Prompts, Format `wer: nutzer` (#1346); neuer Bau-Ablauf mit Auto-Merge (N2, N4, N6, N9).

## v0.8.15 (4. Dezember 2026)

Release vom Hauptzweig mit allem, was gemergt ist („immer alles shippen“, 3. 12.), auch halbfertigen Seiten.

### Live
- Fällt nach einer Pause nicht mehr dauerhaft auf lokale Erkennung zurück (ST1, #1280).
- Unterbricht erst bei einem erkannten Wort (L14, #1154); kurze Rückmeldung beim Nachdenken, Antwort satzweise (LF1, #1184).
- Mikrofon und Ausgabegerät wählbar, Pegel und Testton (AG1, #1281).
- Gemini Live (Gemini 4 Live) als Gesprächsweg (GL4 #1245, GL5 #1247).

### Sonst
- WebKit-Abstürze abfangen, WebGL begrenzen (AB1, #1204); API-Schlüssel für die Sitzung im Speicher (SK1, #1207).
- Übung 0.8.21, erster Teil: im Tutor Übung oder Lektion wählen (A4), Lösungsblatt als Kachel und als PDF (A1, A1b). Das Füllen durch den Tutor fehlt noch (T1a).
- Schreiben 0.8.30: eigener Ort mit A4-Seite und Coach-Zeile (A1), Wortliste im Kern (K2).

## v0.8.14 (4. Dezember 2026)

Bug-Release auf 0.8.13, wieder ohne die umgebauten Seiten von 0.8.20.

### Behoben

- **Lektion erstellen** bricht nicht mehr ab: liest die gewünschten Seiten oder das ganze PDF, keine Rückfrage (LZ1, #1185).
- **Drehbuch** beginnt mit einem Schritt, sonst blieb die Kachel leer (LK1, #1187).
- **Update-Suche** fragt `/releases/latest` ohne Cache und meldet veraltete Ergebnisse (US1, #1171).

## v0.8.13 (2. Dezember 2026)

Bug-Release auf 0.8.12, wieder ohne die umgebauten Seiten von 0.8.20.

### Behoben

- **Vorlesen in Dateien** lässt sich anhalten (L11, #1130).
- **Lektion-Plan** liest mehr Schrittformen und zeigt die Antwort (L13, #1138).
- **Zurücksetzen:** verwaiste Lektionen kommen in den Papierkorb (#1128, #1131).

## v0.8.12 (2. Dezember 2026)

Bug-Release nur mit Korrekturen; die umgebauten Seiten von 0.8.20 sind noch nicht dabei.

### Behoben

- **Lektion erstellen** hängt nicht mehr und meldet kein „Titel fehlt“ (#1105).
- **Tafel** erscheint neben dem PDF, „Nebeneinander“ ist wieder da (#1106).
- **Markieren im PDF** klappt, auch mit Umlauten (#1108).
- **Stimme:** Das erste Wort ist hörbar, Reinreden erst bei echter Sprache (#1060, #1064).
- **Brücke:** `buehne_bild` zeigt die ganze Tafel (#1051).

### Noch nicht

- Semesterplan und die umgebauten Seiten (0.8.20).

## v0.8.11 (1. Dezember 2026)

Bug-Release nach des Nutzers Feedback vom 1. 12.: Die Tafel bekommt einen eigenen Reiter, die App stürzt nicht mehr ab.

### Neu

- **Tafel als eigener Reiter** neben Dateien. Dort erscheint jede neue Tafel sofort, ohne „Zeigen“ und ohne Vorrang; woanders zeigt ein Punkt eine neue Tafel. Der Knopf „Tafel „…““ auf dem Whiteboard entfällt (#1030).
- **Neues Aussehen „Notizbuch“:** Farben, Schrift, Tinte-Bausteine, Logo, Start-Animation (#1021).
- **Vorbereitete Lektion abspielen**, mit Probe und ehrlichem Balken (#1038, #945).

### Behoben

- **Absturz mit NVIDIA:** WebKitGTK-Renderer umgangen (#1022).
- **Schlüsselbund:** Das Fenster des Schlüsselbunds kommt erst bei einem Tutoraufruf, nicht beim Start (#1036).
- **Feedback:** Feld sofort bereit, Screenshot von jetzt statt des letzten, Bild per Strg+V (#1034).
- **Whiteboard:** Stift hört auf, Whiteboard löschen, Anlegen ohne Cortex (#1033); geschlossene Tafel lässt keinen Knopf zurück (#1015).
- **Tutor** bleibt gestoppt über einen Wechsel der Ansicht (#1032).
- **Brücke:** `anleitung_aendern` lässt reine Formatregeln durch (500 Zeichen), `pruefungen` mit Filter nach Art und Titel (#1045).

### Im Hintergrund

- Kern von 0.8.20: Format Fach und Plan, Kern Tag, Plan, Fortschritt und Fach (#1009, #1010, #1011, #1029, #1043). In der App noch nicht zu sehen.

### Noch nicht

- Semesterplan und die umgebauten Seiten (0.8.20).
- Tafel fortschreiben und Vorlage „Lösungsblatt“ (vorgemerkt, `docs/FAHRPLAN.md`).

## v0.8.10 (30. November 2026)

Erstes Bug-Release nach 0.8.9: Das Whiteboard läuft wieder flüssig, dazu die Korrekturen aus dem Test vom 29. 11.

### Behoben

- **Whiteboard flüssig:** Schieben und Zoomen sind wieder so schnell wie in 0.6.4, Klicken rund achtmal schneller; Klicks in eine Simulation stocken nicht mehr. Beim Ziehen der Fläche bleibt die Hand offen (#998).
- **PDF-Kachel:** Ein Whiteboard mit einer PDF-Kachel ließ die App weiß werden (#998).
- **Prüfungstermin:** Countdown und Prüfungsband zeigen das Datum des nächsten Termins, bis zu dem gezählt wird; `pruefung_lesen` nennt den Stand (#958).
- **Aus dem Test vom 29. 11.:** Das Diktat hört Deutsch, die Stimme sagt nie „Formel“ (#938); die Herkunft einer Formel ist ein kleiner Punkt (#939); Auswahlrahmen und Leiste sitzen richtig, Kacheln lassen sich ziehen (#941); der Lektionsstart fragt nichts doppelt (#942); Skizzen als HTML-Kachel, Kontrollfrage und Merksatz nur bei Bedarf (#943); die Eingabeleiste hält ihre Knöpfe (#944).

### Im Hintergrund

- Kern der vorbereiteten Lektion: Erklärkachel mit Probe, Vorlagen, Drehbuch und Vorschlag zum Abschluss (#946, #947, #948, #978). In der App ist sie noch nicht zu sehen.

### Noch nicht

- Die vorbereitete Lektion in der App.
- Semesterplan und neues Aussehen (0.8.20).

## v0.8.9 (30. November 2026)

Enthält die Versionen 0.6.5 „Stimme“, 0.7 „Der Tutor lehrt“, 0.8 „Selbst anfangen und Gehirn“, 0.8.5 „Karten und Verblassen“, 0.8.7 „Home“ und 0.8.9 „Kacheln für eigene Übersichten“ (keine davon kam mit eigenem Release), dazu die Korrekturen aus 0.6.2 bis 0.6.5.

### Neu

- **Mit dem Tutor reden:** Diktat und Live-Modus mit Reinreden, Vorlesen; ElevenLabs Scribe und Stimme, Gemini Live als Sparmodus, lokal Whisper, Voxtral und Parakeet (#490, #494, #497, #538, #585, #601, #808).
- **Frei, Lektion, Übung:** Lektion mit Quellen, Vorbereiten und Punkte-Leiste (#539, #595, #673); Übung liest das Blatt, die Lösung geht Zeile für Zeile auf, Hilfe in zwei Stufen, du sagst zuerst, wie du anfängst (#593, #626, #678, #784, #795).
- **Erklären und Nachfragen:** feste Erklär-Arten mit Tutor-Maus (#530, #533), Kontrollfrage, In eigenen Worten, Feynman, Was wäre wenn, Fragen am Anfang (#536, #560, #599); der Tutor rechnet auf deinem Weg weiter (#781).
- **Zettel und schöne Lösung:** Zettel am Rand für Vorwissen und deine Fragen (#782, #792, #805); schöne Lösung als PDF oder Markdown, Aufräumen als Mindmap (#592, #628, #635, #640).
- **Woher die Formel kommt:** Herkunft und Marke an jeder Formel (#796, #820); Skizzen wie im Skriptum (#829).
- **Gehirn:** liest die Whiteboards, zwei Werte je Thema, Sternbild mit Farben und blassen Sternen, „Was bei dir wirkt“ (#780, #785, #790).
- **Karten-Kette und Stufen:** Formel, Ansatz, Variante, Lückentext, Wellen, FSRS für Themen und Aufgaben, drei Stufen je Thema, Seite „Wiederholen“ wieder sichtbar (#839, #844, #854, #858, #859, #870); Cortex-Liste mit Themen und Übungsblättern nach Kapiteln (#857, #900).
- **Home und neues Menü:** Home, Tutor, Gehirn, Cortex, Dateien (#874); Abend-Checkout (#877); Pomodoro-Pause über der ganzen App (#878); To-dos und Wochenplan im Kern und für den Tutor (#850, #856, #867, #871).
- **Eigene Übersichten:** Notiz-, PDF- und Whiteboard-Kacheln, sieben Farben, Verbindungen mit Text, Rechtsklick-Menü und Gruppen; der Tutor liest und legt sie (#838, #840, #875, #879, #880, #909, #915, #917).
- **Kleineres:** Bild mit Strg+V aufs Whiteboard, Textabsatz aus dem PDF ziehen, Suchleiste für PDF und Markdown, Whiteboards ohne Cortex (#600, #603, #611, #641); Modelle für Vorbereiten und Gespräch getrennt (#791).
- **Die App heißt Brainfog:** neuer Name und neues Zeichen; innere Kennung, Daten und Einstellungen bleiben (#918).

### Behoben

- Die Korrekturen aus 0.6.2 bis 0.6.5 sind jetzt auch hier: Abbrechen beendet unter Windows auch `lern-mcp`, eine Tafel nimmt die ganze Fläche ein und der Knopf „Tafel“ holt sie zurück, die neuen Modelle Gemini 4 Neon, GPT-6.2 Astra und Sol.
- Die Chat-Leiste verdeckt keine Tafel mehr (#712, #789); Fehler aus den Tests von 0.7 und 0.8 (#710, #711, #817, #830, #848, #860, #891 bis #894).

### Noch nicht

- Die Korrekturen R1–R6 aus dem Test vom 29. 11. kommen mit 0.8.10, die vorbereitete Lektion (Erklärkachel, H1–H8) später.
- Home mit Ringen, Prüfungsband und Woche als Grafiken.
- Bug-Releases heißen ab jetzt 0.8.10, 0.8.11 und so weiter: Der Updater kennt nur drei Zahlen.

## v0.6.5 (November 2026)

Kleines Bug-Release mit neuen Modellen. Nicht die Version „Stimme“ aus dem Fahrplan; die kommt mit dem Release von 0.7.

### Neu

- Neue Modelle zur Wahl: Gemini 4 Neon, GPT-6.2 Astra und GPT-6.2 Sol.

## v0.6.4 (November 2026)

Wie 0.6.3, dazu ein Fehler weniger beim Tutor.

### Behoben

- **Tafel:** Zeigt dir ein Tutor über MCP eine Tafel (`zeige_tafel`), lag sie bisher unter dem Whiteboard: Die App meldete sie als gezeigt, aber du sahst sie nicht. Jetzt nimmt sie die ganze Fläche ein, und du kannst sie bedienen (Regler, Ziehen). Zeigt der Tutor dazu ein PDF mit `spalte: links`, stehen PDF und Tafel nebeneinander. Gehst du zurück aufs Whiteboard, bleibt die Tafel im Hintergrund, und der Knopf „Tafel“ unten rechts holt sie wieder.

### Noch nicht

- Alles aus 0.7, auch ein Reiter „Tafel“ im Cortex.

## v0.6.3 (November 2026)

Wie 0.6.2; der Windows-Installer ist das erste, das mit allen Tests unter Windows gebaut wurde. v0.6.2 ging nie als Windows-Installer hinaus (die Tests scheiterten unter Windows).

### Behoben

- **Windows:** Tests laufen unter Windows (Pfadvergleich, Attrappe von ElevenLabs, Manifest der Testprogramme, Vorabladen von three.js/pdf.js) (#683). Das Windows-Programm bekommt sein Manifest jetzt vom Linker.

## v0.6.2 (November 2026)

Wie 0.6.1, dazu wieder ein Installer für Windows.

### Behoben

- **Windows:** Die App baut wieder unter Windows; `ersterStart.ts` heißt jetzt `ersterStartLogik.ts`, weil Windows es nicht von `ErsterStart.tsx` unterscheidet (#532).
- **Windows, Claude-Abo:** „Abbrechen“ beendet unter Windows auch `lern-mcp`, das `claude` gestartet hat.

### Noch nicht

- Unter Windows ist 0.6.2 noch nicht von Hand durchgetestet.
- Das Claude-Abo ist unter Windows dabei, aber dort noch nie gelaufen: Die App findet `claude` nur als `claude.exe` im `PATH`.

## v0.6.1 (16. November 2026)

Bug-Release nach dem ersten Test von 0.6.0.

### Neu

- **Farbschema Papier:** warm wie ein Skriptum, neben Hell und Dunkel; die Zeile in Einstellungen › Darstellung heißt jetzt Farbschema (#485).

### Behoben

- **Claude-Abo** wird gefunden, auch wenn die App aus dem Startmenü startet (#487).
- **Tippen unter Wayland:** Tippen und Einfügen gehen wieder; das AppImage läuft dafür über X11 (#492).
- **Schlüssel hinterlegen:** Scheitert der Schlüsselbund (z. B. KWallet gesperrt), bleibt der Schlüssel im Feld und die Meldung steht direkt darunter (#492).
- Im Hintergrund: Prüfläufe mit zwei Runnern stabil (#493); Vorbereitung für 0.7.

### Noch nicht

- Ob Tippen unter Wayland auch ohne X11 geht, ist nicht nachgestellt.

## v0.6.0 (16. November 2026)

Enthält die Versionen 0.5 „Dateien“ und 0.6 „Tutor als Whiteboard“ (0.5 kam ohne eigenes Release).

### Neu

- **Deine Ordner sind die Vaults:** Beim ersten Start wählst du deine Ordner (z. B. in Google Drive) und hakst an, welche Ordner ein Cortex sind; danach liest die App im Hintergrund ein (#350, #354).
- **Cortex statt Ablage und Notizen:** ein Explorer mit Ordnerbaum, PDF und Notiz, Tutor-Spalte rechts, Ziehen im Baum zum Verschieben (#355, #361, #367, #369). Neue Dateien bekommen einen Vorschlag, was sie sind; ganze Ordner lässt du von Claude einordnen (#352, #356, #357).
- **Kopfzeile Tutor, Gehirn, Cortex** mit Strg+1, Strg+2, Strg+3 (#371).
- **Die Seite Tutor ist ein Whiteboard:** Werkzeugleiste und Chat schweben, das Whiteboard füllt alles (#378). Der Tutor legt Blöcke an, die App spielt sie im eingestellten Tempo ab, Enter oder „weiter“ holt den nächsten (#379, #382).
- **Kacheln:** Rechnung, in der jede Zeile unter der vorigen entsteht, jede Formel vorher geprüft (#385); Graph und Tabelle (#384); 3D zum Drehen (#386); alte Applets, Tafeln und Lektionen (#390); Vorlagen, Neues landet unter `Applets/` (#381).
- **Du machst mit:** Stift, Text, Formel, Verbinden, Radierer, Rückgängig und Zeigen (#388); der Tutor sieht ein Bild von deinem Stift (#394); eine Zwischenfrage hält ihn sofort an, danach macht er weiter (#453); Chat-Leiste mit großem Verlauf, Anhalten und Multiple Choice (#391).
- **Whiteboards bleiben:** je Cortex unter `Whiteboards/`, Name vom Thema, umbenennen, Übersicht mit Neu; beim Öffnen geht das Gespräch weiter (#383, #452).
- **PDF daneben:** als Seitenleiste, Stelle aufs Whiteboard ziehen (#454), fließend scrollen und Inhaltsverzeichnis (#476). Textmarker, Stift und Notizen stehen echt in der PDF-Datei, auch in Okular (#375); mit `@Tutor` in einer Notiz antwortet er dort (#455).
- **Mehr Wege zum Tutor:** ein Tutor auf jeder Verbindung (#377); ChatGPT über API und Abo, Gemini über API (#389, #392, #393). Das Claude-Abo ist jetzt im Release enthalten.
- **„Soll ich mir das merken?“:** Sagst du zu einer Kachel „mach das anders“, ändert er sie und merkt es sich auf Wunsch (#387).
- **Kleinigkeiten:** `[[` öffnet eine Liste mit Dateien, die Art einer Datei lässt sich ändern, die offene MD-Datei geht an den Tutor (#371).
- Im Hintergrund: Umzug-Befehl `lern umzug` (#372, #461), Test-Umgebung und Test-Vaults (#348, #353, #360, #380), Linux-Release lokal gebaut (#345), Pläne und Abläufe (#347, #349, #351, #363, #366, #370, #373, #374, #475, #477, #480).

### Behoben

- **Nach dem Test von 0.5:** der freie Tutor antwortet nie mehr leer (#359, #364); Tutor-Spalte erst ab 1000 px (#365); Explorer und Einstellungen › Dateien aufgeräumt (#362, #368).
- **Nach den ersten Tests von 0.6:** Whiteboard beim Losschreiben, Graph-Achsen, Textmarker, Titel nach dem Umzug, Tutor sieht seine Kacheln (#456, #457, #459, #460, #461); Gemini lehnte die Anfrage ab (#458).
- **Flüssig und sparsam (Audit):** Schieben 26 statt 236 ms je Bild (#464), Strich ohne Hänger (#472), sparsamer Start und PDF-Ausschnitt (#473), API-Frage dank Cache billiger (#456).
- **Whiteboard:** Kamera folgt dem Block (#470), eine Lage für Tutor und App (#466), Rechnung so breit wie ihre längste Zeile (#467), Leiste mit gesetzten Formeln (#468), Block ganz oder gar nicht (#462), Werkzeuge des Tutors (#469, #471).
- **Verbindungen:** ChatGPT-Abo meldet sich nur bei Ablehnung neu an, Gemini führt alle Werkzeug-Aufrufe aus (#465); ein Abbruch wird abgerechnet (#463).
- **Nach des Nutzers Test (16. 11.):** Symbole mittig, PDF-Knopf, „Weiter“, Zoom unten rechts (#474); Kamera mittig, „Zum Schritt“, Mausrad schiebt, Esc wählt den Zeiger, ein gespielter Block spielt nicht noch einmal, Whiteboards ohne Cortex in der Übersicht, Versionsanzeige (#479).
- Im Hintergrund: `main` wieder grün nach A7 (#451).

### Noch nicht

- Ein Bild mit Strg+V aufs Whiteboard oder in den Chat einfügen: kommt mit 0.7.
- Geführte Lektion und Übungsblatt auf dem Whiteboard: 0.7. Stimme: 0.6.5.
- ChatGPT über API und Abo ist nur automatisch getestet, nicht mit einem echten Konto.
- Heute, Lektionen lernen und Wiederholen sind ausgeblendet.
- Eine außerhalb der App gelöschte Datei steht weiter als „kommt noch“ im Explorer.

### Was beim Update passiert

- **Erster Start:** Solange auf diesem Gerät kein Datei-Vault eingerichtet ist, zeigt die App die drei Seiten „Wo sind deine Vaults?“, „Welche Ordner sind Cortex?“ und „Claude verbinden“ (#354). Wird ein Ordner Cortex, legt die App darin `Whiteboards/`, `Applets/` und `Lektionen/` an.
- **Im Drive-Ordner** liegt nur die kleine Datei `.lern-vault.json`; was die App über deine Dateien weiß, steht im Vault unter `dateien/`.
- **Alte Inhalte ziehen nicht von selbst um:** `lern umzug --nach <datei-vault>` zeigt erst, was passieren würde; mit `--wirklich` kopiert es alte Lektionen, Tafeln, Applets und Notizen in die Cortex-Ordner. Nichts wird gelöscht, ein zweiter Lauf ändert nichts (#372, #461).
- **PDFs:** Bevor die App eine PDF zum ersten Mal ändert, legt sie daneben `<name>.original.pdf` an (#375).
- **Vault:** keine Schema-Änderung, die Version bleibt 1. Neu sind nur Ordner und Felder, die ältere Versionen liegen lassen (`dateien/`, neue Kacheln, Log-Einträge `wb_…`).

## v0.4.12 (13. November 2026)

### Neu

- **Kopfzeile mit fünf Orten:** Tutor, Ablage, Notizen | Bau, Einstellungen statt der Seitenleiste; die App startet beim Tutor (#286).
- **Hans' Leiste** unten in Tutor, Ablage und Notizen, mit `/`-Befehlen wie `/erklären`, `/üben`, `/blatt` oder `/feedback` (#294).
- **Startkarte des Tutors:** Beim Start bietet der Tutor an, dort weiterzulernen, wo du aufgehört hast, oder einfach zu üben (#300, Kern #282).
- **Ruhiger Start im Tutor:** nur Startkarte und Hans' Leiste; Modi, frühere Sitzungen und Beispielfragen über `/sitzung…` und `/hilfe…` (#302).
- **Ablage:** je Thema vier feste Fächer (Lernpfade, Tafeln, Applets, Unterlagen) und eine Leiter, mit „Im Tutor öffnen“ (#291).
- **Notizen als ein Blatt;** Ordner und Gliederung nur, wenn du sie aufklappst (#292).
- **Einstellungen › Verbindungen:** mehrere API-Schlüssel, je Verbindung mit eigenen Modellen, und je Tutor eine Verbindung (#268, #284, #290).
- **Bau als eigener Bereich:** Stand mit Agenten, offenen PRs, Guthaben und nächster Version, dazu Ideen, Feedback und Einblick (#263, #264, #266, #277, #299).
- **Brett-Probe** unter Einstellungen › Über, nur im Test-Vault: die Brett-Fläche mit den echten Brettern des Vaults und einem Probe-Brett, das sich live füllt (#275, #285, #289, #295).
- **Wissensmodell im Hintergrund:** Vertrauen je Knoten neben der Stärke, was der Tutor je Knoten als Nächstes tut, und Belege je Frage und Lösungsschritt (#270, #276, #278).
- **Der Tutor schreibt aufs Brett:** Erklärungen als Schritte, die du abspielst; du schreibst selbst dazu und schiebst Teile (#297, #311, #314, #316, #317, #318).
- **Übungsblatt mit dem Tutor:** Sagst du „Übungsblatt“ oder öffnest ein Blatt, führt er dich Teilaufgabe für Teilaufgabe durch (#320). Die Probeprüfung als Abfolge nur mit freigegebenen Altprüfungen (#328).
- **Budget je Verbindung:** jede Verbindung hat ihr eigenes Budget (#315).
- **Feedback oben in der Kopfzeile:** Strg+Umschalt+M öffnet es; der runde Knopf unten rechts ist weg (#310).
- **Einstellungen in einer Spalte,** Verbindungen verständlicher beschrieben (#313).
- **Tutor findet PDFs und Hinweise:** Der Tutor in der App findet PDFs über die Suche und sieht die Hinweise eines Übungsblatts; er gibt sie der Reihe nach (#341).
- Im Hintergrund: Lernstunde mit Modi und Test-Vault zum Zeigen (#258, #259, #272), Tutor-Rolle für den MCP (#281), Leseplan-Abschnitte mit Stand (#283), Tafel-Vorlage `whiteboard` (#280).
- Für Tutor und MCP: Brett lesen und schreiben (#296), Üben als Werkzeuge für jeden Tutor (#301) und über die MCP-Brücke (#326), Belege zurücknehmen mit `tutor_beleg_zurueck` (#298).

### Behoben

- Testläufe erreichen den echten Schlüsselbund nie mehr (#293).
- Der PDF-Name einer unberührten Prüfung bleibt verdeckt (#274); Schriften in Applets und Tafeln unter Windows (#273).
- Lektions-Spieler nutzt die volle Höhe; eine Meldung zum Schlüsselbund steht auf Deutsch statt als englische Fehlerkette (#338).
- Brett: Text unter Kasten und Frage-Karte, der Platz am Tutor-Start, die freie Höhe (#332, #333, #334); Übungsblatt: PDF-Angabe, Ausschnitt prüfen, Frage vor Weiter (#329).
- Wiederherstellen sperrt Sync und Brücke und behält alle Logs (#337).
- Guthaben zeigt das Datum auf Deutsch (#309); die Karte „Stand“ nutzt die volle Breite (#308); Tasten U/L in den Notizen sind bei offenem Dialog aus (#307); `brett_lesen` zählt als lesend (#321); die App baut wieder (#319).
- Tutor-Werkzeuge: Ein Aufruf mit falschem Feld oder falscher Form wird mit einer Meldung abgelehnt, die sagt, wie es richtig geht, statt still etwas Falsches zu zeigen (#341).
- Brett fährt zum Schritt: Bei jedem neuen Schritt zoomt es auf genau diesen Schritt, die Schrift wird nie kleiner als 100 %; ist der Schritt größer als das Fenster, steht er oben links und man kann schieben. „Ganzes Brett“ zeigt weiter alles (#343).
- Brett und Tutor-Fenster: Das „?“ erscheint am Element nur bei Zeiger oder Fokus; im letzten Schritt heißt der Knopf „Weiter mit Tutor“ und ist ohne verbundenen Tutor grau; ausgegraute Hauptknöpfe wie „Prüfen“ sind als grau erkennbar; die Zeile „Tutor-Fenster“ über dem Titel ist weg (#342).
- Im Hintergrund: Testbuild und Testweg (#331, #336), Freigabe gestapelter PRs (#324), Linux-CI (#323), Doku und Modellwahl (#322, #325, #330, #335), Abo-Motor ohne API-Umgebung und Abbruch beim Beenden (#339; im Release nicht enthalten).
- Im Hintergrund: Windows-Tests (#265, #267), Freigabe-Skript (#261, #288), Test der abgelehnten Verbindung (#279), UI-Geometrie (#260), Pläne und Abläufe (#256, #257, #262, #269, #271, #287).
- Im Hintergrund: ungenutzte Funktion `melde_belastungsprobe` entfernt (#344).

### Noch nicht

- Die Brett-Probe unter Einstellungen › Über gibt es nur im Test-Vault.
- Der Tutor über das Claude-Abo ist in 0.4.12 nicht im Release (seit 0.6.0 ist er drin, Linux über `scripts/release-lokal.sh`, Windows über `release.yml`). In 0.4.12 geht der Tutor nur über eine API-Verbindung: Das Release wurde ohne `--features abo-motor` gebaut, und das Feature ist nicht Standard (`app/src-tauri/Cargo.toml`). Darum fehlt dort in Einstellungen › Verbindungen die Art „Claude-Abo“.

### Was beim Update passiert

- **API-Schlüssel neu eintragen (nur Linux-PC):** Auf dem Linux-PC muss der Anthropic-API-Schlüssel einmal neu eingetragen werden (Einstellungen › Verbindungen), weil sein Eintrag im Schlüsselbund dort am 11. 11. bei einem Testlauf überschrieben wurde (#293).
- **Verbindungen:** Beim ersten Start legt die App `verbindungen.json` im Datenordner der App an, aus den bisherigen Einstellungen des Geräts (nicht im Vault).
- **Vault:** keine Schema-Änderung; neu sind nur der Ordner `bretter/` und optionale Felder.

## v0.4.11 (11. November 2026)

### Neu

- **Tutor-Fenster als fester Ort:** eigenes Fenster neben der Ansicht mit Verlauf, Vorrang des Lernenden (#218, #223, #242); Splitscreen mit zwei Seiten, ziehbare Trennlinie, ein eingeklappter Verlauf (#247, #249).
- **Claude zeigt im PDF:** schlägt Stellen im Skript auf und markiert sie (#241, #243); Bühnenkanal zum Zeigen und Zurückmelden (#209, #215, #216, #230).
- **Tafeln:** der Tutor baut live eine Erklärseite (#224), drei Vorlagen `funktion`, `zeiger`, `herleitung` (#238), Herleitung mit Übergängen zwischen den Schritten (#253).
- **Liste „Anschauen“** je Thema mit Tafeln und Applets (#251).
- **Claude sieht die Bühne:** `applet_lesen`, Live-Werte, `buehne_bild` (#234).
- **Handschrift vom Boox:** MCP-Werkzeug `handschrift` (#225).
- **Lichtbank:** neues Aussehen hell und dunkel mit gebündelten Schriften (#231, #237), Heute (#236), Notizen (#239), Einstellungen (#240), Ebenen-Skala (#202), Dialog-Baustein (#203).
- **Mehrere PDF-Ordner** mit Kommentaren und Fundort-Hinweis (#252), Uni-Ordner als PDF-Quelle (#214).
- MCP: `blatt_stand` und Liste „nochmal rechnen“ (#220), Lernstunde als gemeinsame Tutor-Regeln (#208), Anleitung lernt aus Erfahrungen (#232), vollständige Annotationen (#250).

### Behoben

- Tutor-Leiste drückt den Inhalt nicht mehr zusammen (#201); Feedback-Knopf richtig beschriftet (#222); Leerzeichen vor Klammern bei verbotenen Wörtern (#233).
- Im Hintergrund: kürzere Vault-Sperre (#197), CSS-Wächter und Kontrast-Test (#198), kleinerer Build-Cache (#204), Release-Gate mit `tafel.html` (#235), Nachbesserungen (#226, #227, #244, #245, #246, #254).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung; neu sind nur Ordner und optionale Felder (`tafeln/`, `vorlagen/`, `handschrift/`, `erfahrungen/`, `quelle` in `blatt_stand`, Pfade unter PDF-Ordnern in `quelle.datei`).

## v0.4.10 (8. November 2026)

### Neu

- **Themen einstufen:** Knopf „Einstufen“ an jedem Thema im Fach; Karten, Multiple Choice sowie Zahl- und Formelaufgaben, die der Kern prüft (#187, #191).
- **MCP-Anleitung:** Einstellungen › MCP erklärt Schritt für Schritt die Einrichtung für Claude Desktop, Claude Code, Claude.ai und andere Clients, mit Pfaden je Betriebssystem (#190).
- **Notation des Skripts:** Der Leseplan kann die Notation des Skripts festhalten; `lektion_pruefen` und `lern pruefe` warnen bei Abweichungen (#189).

### Behoben

- Ein Log-Dateiname mit Sonderzeichen brachte den Start zum Absturz (#194).
- Unberührte Prüfungen bleiben überall verdeckt, mit einer Regel im Kern statt drei verschiedenen (#195).
- Im Hintergrund: Ladeprobe für Applets (#199), prüfbare Design-Regeln (#196), Linux-CI auf eigenem Runner (#188).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung; neu sind nur optionale Felder (Einstufung unter `fortschritt/`, Notation im Leseplan).

## v0.4.9 (7. November 2026)

### Neu

- **Markierten Text an den Tutor:** Bei markiertem Text steht neben „Kommentieren“ der Punkt „Tutor“ mit „Erklären“ und „Übersetzen“; die Stelle geht samt Lektionskontext an die Tutor-Seitenleiste (#182).
- **Abdeckung der Lernpfade:** Fach › Bearbeiten › „Abdeckung der Lernpfade“ vergleicht Leseplan-Abschnitte und Altprüfungs-Teilaufgaben mit den Lernpfaden; dasselbe als MCP-Werkzeug `abdeckung`, die Bauanleitung nennt es zuerst (#181).
- **Tutor kennt die App:** Wissensbasis `app-hilfe` (Tastenkürzel, Ansichten, Abläufe) und Vorschläge im leeren Chat (#177).
- Im Hintergrund: App und MCP prüfen Fach, Thema, Notiz und Prüfungskopf mit denselben Regeln im Kern (#183), Prüfliste je MCP-Schreibwerkzeug (#179), Folge-PR (#184).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung.

## v0.4.8 (6. November 2026)

### Neu

- **Tutor kennt die offene Lektion:** Fach, Thema, Schritt n von m und die letzte Eingabe gehen an den Tutor; die feste Rückfrage „nächster kleiner Schritt“ ist weg (#171).
- **Bilder mit Strg+V unter Linux** (Plugin `tauri-plugin-clipboard-manager`; unter Windows mit zwei BSL-1.0-Paketen, Lizenz freigegeben in #176) (#174). Nur automatisch getestet: einmal von Hand ein Bild aus Spectacle in den Feedback-Dialog einfügen.
- **Tutor** auf breiten Fenstern breiter (Formeln und Bilder volle Breite), Seitenleiste per Ziehgriff oder Pfeiltasten 280–700 px breit (lokal gemerkt), Symbol statt Streifen zum Öffnen (#170).
- **Update-Knopf** unter der Sync-Anzeige auf der Seite Daten (#172), Über-Seite aufgeräumt (#173).
- **Feedback-Knopf** öffnet sofort (#164); in „Lernen“ liegt nichts mehr unter der Scrollleiste (#165).
- Im Hintergrund: Test-Helfer für Git mit `--git-dir` (#169).
- **Schon seit v0.4.7 dabei, dort nicht genannt:** dezentere Knotennamen im Brain auf „Heute“ (#157), lesbare Auswahl beim Prüfungstermin (#163), „Alle abhaken“ in „Was ist neu“ (#167).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung.

## v0.4.7 (6. November 2026)

### Neu

- **Backup-Prüfung mit neuerem Git:** Mit `safe.bareRepository=explicit` (aufgefallen unter Git 2.53) wurde jedes Backup beim Prüfen verworfen und gemeinsame Backups fehlten in der Wiederherstellen-Liste; die Wegwerf-Repos sind jetzt normale Repos (#166).
- **Tutor-Budget pro Woche oder Monat** (`zeitraum` in `ki.json`, optional; ohne Angabe zählt wie bisher die ganze Geschichte) (#156).
- **Tutor-Chat** mit ruhigeren Abständen (#159).
- **Enter beim Diktat** beendet die Aufnahme, das nächste Enter sendet (#162).
- **lern-mcp:** Bauanleitung und Vorlagen berichtigt (erst Entwurf, Altaufgaben mit ihrer Prüfung verknüpfen, keine erfundenen Angaben) (#154); eindeutiger Lernstand (`spielstufe`, `stufe_erreicht`, `ohne_stufe`) und neue Lese-Werkzeuge `heute`, `wiederholen`, `lage` (#158); Folge-Korrekturen aus #152/#153 (#161).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung; `zeitraum` in `ki.json` ist additiv und wird nur geschrieben, wenn du Woche oder Monat wählst.

## v0.4.6 (6. November 2026)

### Neu

- **Voraussetzungen je Lernpfad:** Lernpfade können ihre Voraussetzungs-Knoten nennen (die bestehenden Optik-Lernpfade bekommen das Feld nachträglich); fehlt eine Grundlage im Lernstand, bietet die App vor dem Start „Erst auffrischen“ an (#152).
- **Multiple Choice beim Auswerten** in Karten und Mini-Tests farbig umrahmt mit Symbol, Rot nur für falsch gewählte Optionen (#148).
- **Pausen-Schalter** in den Einstellungen (neues Feld `pomodoro_an`); wer die Pausen bisher mit Arbeitszeit 0 abgeschaltet hatte, bleibt abgeschaltet, beim Einschalten gelten 25 Minuten (#149).
- **`wo_bin_ich` im lern-mcp:** ein Aufruf zeigt Claude die laufende Lektion, den Schritt, den sichtbaren Inhalt (dieselbe Sicht wie der App-Tutor), Versuche aus allen Sitzungen, geöffnete Hinweise und das Applet; Hinweise und Lösung erst nach eigenem Versuch wie beim App-Tutor; zurückgehaltene Lektionen bleiben verdeckt (#151, #153).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung; das Feld für Voraussetzungen in Lernpfaden ist additiv.

## v0.4.5 (6. November 2026)

### Neu

- **Plattform-Tutor für Claude.ai:** Der lern-mcp liefert die Tutor-Anleitung (`tutor_anleitung`, mit Lernprofil aus dem Vault), trägt Gespräche als Tutor-Sitzung ein (`tutor_sitzung_eintragen`, in der App als „Zusammenfassung (Claude)“) und bietet die Vorlagen „Tutor-Begleitung“ und „Status besprechen“ (#145).
- **„Fertig“ richtig gezählt:** Lektionen haben im Kern ein eigenes `abgeschlossen`; „Heute“ und der MCP melden angefangene Lernpfade nicht mehr als fertig (#145).
- **Probeprüfungen geschützt:** Altaufgaben einer zurückgehaltenen Prüfung sind über den MCP nicht mehr lesbar, auch nicht als Vorbild in der Bauanleitung (#144).
- **Whisper large-v3-turbo** als wählbares Sprachmodell, Standard für neue Downloads; base bleibt wählbar (#136).
- **Gerätename ändern** unter Einstellungen › Über die App; die Namensregeln prüft der Kern, die App warnt, wenn der Name schon in den Logs vorkommt (#131).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung; additiv neu sind Tutor-Sitzungen von außen (`tutor_extern`, `modus: extern`) und das optionale Lernprofil `profil/lernprofil.md`.
- **Whisper turbo:** großer Download und deutlich mehr Arbeitsspeicher beim Laden (geschätzt einige GB, nicht gemessen). Ist der Rechner knapp, in Einstellungen › Sprache bei base bleiben.

## v0.4.4 (6. November 2026)

### Neu

- **Zurück zu einer älteren Version:** Einstellungen › Über holt mit einem Klick die vorige Version zurück, der Vault wird vorher gesichert (#122). Die Prüfung auf ein Update bricht nach 30 s ab, der Download hat 900 s Zeit, ein Sprung im Vault-Schema wird vorher gewarnt (#129).
- **Notizen wie in Obsidian:** neue Notiz direkt im Ordner, Einrücken und Ausrücken im Baum (#124), Ordner-Regeln im Kern (#110, #117).
- **Ideen in der App:** Einstellungen › Ideen zeigt die Ideen-Liste (#111, #119).
- **Nichts überlappt mehr** am rechten Rand (#116).
- **Wett-Zahl:** Einheiten werden umgerechnet statt verworfen (#107, #118).
- Im Hintergrund: Agenten-Grundgerüst (#114) und zusammengelegte Duplikate im Kern (#115).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung.
- **Zurück-Knopf:** Bisher nur in Tests geprüft. Klemmt er, liegt v0.4.3 weiter in `Oisela/lernplattform-releases` zum Herunterladen.

## v0.4.3 (5. November 2026)

### Neu

- **Update hat geklappt:** Diese Version kam über den neuen Update-Knopf: Vault gesichert, signiertes Update installiert, App neu gestartet (#108).
- Im Hintergrund: Token-Pflicht für MCP hinter Funnel und Notiz-Vorschläge beim Zurückspielen erhalten (#104), Doku zu Aufgaben (#105) sowie Modellen und Spuren (#103, #106).

### Was beim Update passiert

- **Vault:** keine Schema-Änderung.
- **Ein-Klick-Update:** Erster Test des Updaters aus v0.4.2.

## v0.4.2 (November 2026)

### Neu

- **Deine Chats bleiben:** Freie Tutor-Chats werden nach jeder Antwort gesichert und stehen unter „Frühere Sitzungen“, mit Öffnen, Weiterschreiben und Löschen.
- **Updates mit einem Klick:** „Update verfügbar“ sichert den Vault, installiert das neue Release und startet die App neu, ohne Download im Browser.

### Was beim Update passiert

- **Vault:** Die Schema-Version bleibt 1. Ein Chat steht als `tutor_start` mit `modus: "frei"` und `tutor_nachricht` in `sitzungen/`, siehe [`docs/format/tutor.md`](format/tutor.md).
- **Alte Chats:** Was vor dem Update im Speicher stand, gibt es danach nicht mehr. Gesichert wird ab der ersten Antwort in 0.4.2.
- **Erstes Release mit Updater:** 0.4.2 installierst du einmal per Hand aus `Oisela/lernplattform-releases` (Windows `.exe`, Linux `.AppImage`). Ab dem nächsten Release geht es mit einem Klick. Ältere Versionen sehen das neue Repo nicht und zeigen kein Update an.

### Bekannte Grenzen

- **Beide Geräte zugleich auf 0.4.2 bringen.** Eine ältere App liest `modus: "frei"` als `lehren`: Sie zeigt einen Chat wie eine Sitzung „Lernen“, zählt ihn mit, sieht das Löschen nicht und kann ihn nicht sinnvoll fortsetzen.
- **Löschen nimmt den Chat aus der Liste, nicht aus dem Log.** Der Text bleibt in `sitzungen/`, die Brücke (`sitzungen`) zeigt ihn weiter, und in der App gibt es kein Zurückholen.
- **Klick-Karten und Vorschläge** bleiben nicht im Chat, gespeichert wird der Text.
- **AppImage:** Das Update ersetzt die Datei, aus der die App gestartet wurde. Liegt sie in einem schreibgeschützten Ordner, scheitert es; dann öffnet ein zweiter Klick die Download-Seite.

## v0.4.1 (November 2026)

### Neu

- **Weiterlesen:** Ein Leseplan im Fach, auf Heute der nächste Abschnitt, Abhaken auch ohne Öffnen.
- **Eigene Bilder im Feedback:** bis zu vier, mit Strg+V, Ziehen oder Dateiauswahl.
- **Tutor nimmt seinen Platz:** Das offene Feld verdeckt die Seite nicht mehr.

### Was beim Update passiert

- **Vault:** Die Schema-Version bleibt 1, `leseplan.md` ist optional und additiv.
- **`lern-mcp`:** Version 0.4.0 mit `leseplan_schreiben`, die übrigen Werkzeuge bleiben.

### Bekannte Grenzen

- **Seite im Skript:** „Weiterlesen“ öffnet das Skript vorn, die Seiten stehen in der Zeile.

## v0.4.0 (November 2026)

### Neu

- **Heute unterm Himmel:** Wien als flache Illustration, Wetter und Tageszeit kommen automatisch.
- **Brain als Sternbild:** auf Heute und unter Gehirn, aus den echten Knoten.
- **Nachrichten:** aus RSS-Quellen, Auswahl per Regel, aus bis zum Einschalten.

### Bekannte Grenzen

- **Heute bleibt dunkel,** auch im hellen Design.
- **Ohne WebGL** steht dort ein ruhiger Farbverlauf.

## v0.3.0 (November 2026)

### Neu

- **Tutor:** Ein Chat in der Mitte mit „Neuer Chat“, aus jeder Ansicht mit Alt+T. Er zeigt Klick-Karten und liest Übungsblätter als PDF oder Foto ein.
- **Ordner für Notizen:** Echte Ordner wie in Obsidian, mit Verschieben und Papierkorb.
- **Fach:** Reiter direkt unterm Titel, Jetzt-Knopf, Priorität, Übungsblätter mit Teilaufgaben.

### Was beim Update passiert

- **Vault:** Die Schema-Version bleibt 1, neue Dateien und Felder sind additiv.
- **`lern-mcp`:** Version 0.3.0. Das Verhalten der Schreibwerkzeuge hat sich geändert, siehe „Geändert gegenüber 0.1.0“ in `docs/MCP.md`.

### Bekannte Grenzen

- **Erst alle Geräte auf 0.3.0 bringen, dann Notizen bearbeiten.** v0.3.0 schreibt Links beim Speichern in die Form `[[<id>-<slug>|…]]`. v0.2.0 zeigt bei so einem Link „Ziel fehlt“.
- **Konflikte ohne Marken:** Verschieben gegen Verschieben oder gegen den Papierkorb hält den Sync an, bis du in Git entschieden hast.
- **Freie Tutor-Chats** werden nicht gespeichert, „Neuer Chat“ fängt frisch an.

## v0.2.0 (31. 10. 2026)

### Neu

- **Wiederholen mit Karten:** Formeln, Begriffe und MC-Fragen kommen nach FSRS wieder; „Heute“ schlägt die Runde vor (Strg+4). Der Stand wird nur aus den Logs berechnet.
- **Mit Tutor lernen:** Geführte Sitzungen zum Lehren und Üben (Strg+6) über deinen API-Schlüssel, mit Budget-Grenze. Vorhandene Lernpfade werden zuerst angeboten.
- **Gehirn:** Der Wissensgraph mit Begründungstiefe und Beherrschung (Strg+7).
- **Feedback überall:** Über das runde Symbol unten rechts schickst du Feedback, markierst Stellen und hängst einen Screenshot an. Unter Einstellungen › Feedback siehst du Status und Antwort der Leitung.
- **Einstellungen als Seiten:** Darstellung, Lernen, Daten, Feedback und Über. Ein Link auf eine Seite (`#einstellungen/<seite>`) öffnet sie direkt, auch beim Start.
- **Notiz pro Thema:** Im Fach hat jedes Thema einen Knopf „Notiz“ für deine eigenen Gedanken.
- **Tagesobergrenze:** Unter Einstellungen › Lernen legst du fest, wie lange du pro Tag lernen willst; „Heute“ zeigt dazu eine ruhige Zeile.
- **Probeprüfung:** Im Fach schreibst du eine Probeprüfung mit Aufgaben, Lösungen und Note am Ende.
- **Bilder und Skizzen:** Lektionen können Bilder und Skizzen zeigen.
- **Fehlertypen:** Nach einem Fehler hältst du mit „Woran lag's?“ fest, woran es lag; was sich häuft, wird zum Pflicht-Check.
- **Backup und Sync:** Unter Einstellungen › Daten sicherst und synchronisierst du deinen Vault; unter Über kommst du zur vorigen Version oder zu einem Backup zurück.
- **Themen umbenennen und verschieben:** Im Fach unter „Bearbeiten“.
- **Applets pro Fach:** Jedes Fach hat einen Reiter „Applets“, nach Kapiteln geordnet.

### Was beim Update passiert

- **Nichts automatisch:** Die App zeigt unten rechts „Update verfügbar: v0.2.0“. Erst dein Klick öffnet den Installer im Browser, starten tust du ihn selbst. Lerndaten und Vault bleiben, wo sie sind.
- **Backup vor dem Update:** Ab v0.2.0 sichert die App den Vault vor dem Öffnen des Installers (Git-Tag `vor-update-<version>` plus geprüftes Bundle), auch was noch nicht committet ist. Das gilt erst für das Update **nach** v0.2.0, siehe „Bekannte Grenzen“.
- **Start-Prüfung:** Beim ersten Start von v0.2.0 öffnet die App den Vault und prüft ihn wie `lern pruefe`. Gibt es Fehler, die vorher nicht da waren, oder öffnet sich der Vault nicht mehr, erscheint unten rechts ein deutlicher Hinweis mit dem Weg zurück.
- **„Neu in dieser Version“:** Einmal pro Gerät erscheint auf „Heute“ eine Karte mit den Neuerungen; „Zeigen“ führt jeweils an die Stelle.
- **Weg zurück** (Einstellungen › Über):
  - „Vorige Version wiederherstellen“ sichert den Vault und öffnet den Installer der vorigen Version.
  - „Vault-Stand wiederherstellen“ setzt den Vault auf ein Backup zurück, als neuen Commit; der jetzige Stand wird vorher gesichert. Log-Zeilen (Sitzungen, Fortschritt, Reviews, Journal, Ausgaben) gehen dabei nie verloren, sie werden mit denen des Backups zusammengeführt. Ist der gesicherte Arbeitsstand eines Backups unbrauchbar (Konfliktmarken eines offenen Abgleichs, kaputte `vault.json`), gilt der letzte Commit des Backups samt den Log-Zeilen des Arbeitsstands, und die App sagt das.

### Bekannte Grenzen

- **Erstes Update mit diesen Funktionen (0.1.0 → 0.2.0):** Die installierte 0.1.0 hat weder „Jetzt sichern“ noch eine Sicherung vor dem Update. Beides kommt erst mit v0.2.0.
  - **Sicherung:** Vor diesem Update sichert die Leitung den Vault von außen: im Vault alles committen und pushen (`git add -A`, `git commit`, `git push`), dazu `lern backup <ziel>` in einen Ordner außerhalb des Vaults. Das Backup enthält auch nicht Committetes, nur der Push bringt es auf andere Geräte. Die App macht dabei nichts von selbst.
  - **Weg zurück:** Für dieses eine Update gibt es keinen fertigen Weg zurück. „Vorige Version wiederherstellen“ erscheint erst nach dem **nächsten** Update, und für 0.1.0 gibt es kein Release mit Installer. Wer zurück will, braucht eine selbst aufgehobene Installer-Datei von 0.1.0 oder baut sie aus dem Repo. Der Vault selbst hängt nicht daran: v0.2.0 schreibt beim Start nichts hinein, Schema und Dateien bleiben gleich. Vault-Stände lassen sich ab v0.2.0 über „Vault-Stand wiederherstellen“ oder `lern backup wiederherstellen <datei>` einspielen.
  - **Start-Prüfung:** Ohne Vergleichsbasis meldet sie beim ersten Mal nur „Vault öffnet nicht“.
- **Applet-iframes bleiben im Screenshot leer.** Applets laufen abgeschottet in einer Sandbox, die App kann ihren Inhalt nicht lesen. Das ist gewollt. Markieren lässt sich ein Applet nur als Ganzes.
- **Ältere Versionen lehnen `:::bild` ab.** Eine Lektion mit Bildern lässt sich in einer Version vor 0.2.0 nicht abspielen. Bilder also erst in den echten Vault, wenn v0.2.0 auf allen deinen Geräten läuft (`docs/format/bilder.md`).
- **Kein automatisches Installieren:** Den Installer startest du selbst; die App lädt nichts im Hintergrund.
