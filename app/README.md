# App (Tauri 2 + React)

Die Oberfläche der Lernplattform. Sie enthält **keine eigene Logik**: Alles, was den Vault betrifft, steht in `crates/lern-core`, die Tauri-Schicht in `src-tauri/` reicht nur durch.

## Einmalig einrichten
- Node 22 und Rust (stable).
- Linux: `sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev`
- Windows: WebView2 ist ab Windows 10/11 dabei.

## Befehle (in `app/`)
| Befehl | Wirkung |
|---|---|
| `npm ci` | Pakete installieren, erzeugt auch die Icons aus `app-icon.svg` |
| `npm run tauri dev` | App mit Live-Neuladen starten |
| `npm run build` | Typen prüfen und Oberfläche bauen (`dist/`) |
| `npm test` | Tests der Oberfläche |
| `npm run e2e:applet` | Echtbrowser-Prüfung der Applet-Brücke (nach `npm run build`; braucht Playwright global: `NODE_PATH=$(npm root -g)`), nicht Teil der CI |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Tests der Tauri-Schicht (braucht vorher `npm run build`) |

## Warum `src-tauri/` ein eigener Cargo-Workspace ist
Die Hülle braucht WebKitGTK bzw. WebView2 zum Bauen, der Kern nicht. So läuft `cargo test --all` im Hauptordner weiter ohne diese Systempakete, und die CI prüft die Hülle in einem eigenen Job.

## Release
Die Versionsnummer steht an genau einer Stelle: `version` in `app/package.json`. `tauri.conf.json` liest sie von dort, daraus kommen die Anzeige in der App (Seitenleiste, Einstellungen › Über), die Datei-Eigenschaften der `.exe`, der Name des Installers (`Lernplattform_<version>_x64-setup.exe`) und über `src-tauri/windows/installer-version.nsh` die Titelleiste des Installers. Die `0.0.0` in `src-tauri/Cargo.toml` ist Platzhalter und bleibt stehen. Im Live-Modus steht hinter der Nummer „LIVE“.

`.github/workflows/release.yml` baut nach dem Merge eines Release-PR auf GitHubs Rechnern Linux-AppImage und Windows-Installer, signiert sie in einem eigenen Job (`tauri signer sign`; die Bau-Jobs sehen den Schlüssel nie) und veröffentlicht sie als Release in `Oisela/brainfog`, für die Brücken-Version auch in `Oisela/lernplattform-releases`. Ablauf und einmalige Einrichtung: `docs/RELEASES.md`.

**`lern-mcp` im Installer:** `scripts/lern-mcp-bauen.mjs` baut den Server aus dem Haupt-Workspace und legt ihn unter dem Namen der Plattform nach `src-tauri/binaries/` (nicht in Git). `tauri build --config src-tauri/tauri.auslieferung.json` nimmt ihn dann als `externalBin` mit: unter Windows nach `$INSTDIR\lern-mcp.exe`, im AppImage nach `usr/bin/`. Die Angabe steht bewusst nicht in `tauri.conf.json`, sonst bräuchten `cargo test` und `tauri dev` dieses Programm zuerst. `release.yml`, `scripts/test-build.ps1` und `scripts/test-build.sh` machen beide Schritte; ein schlichtes `npm run tauri build` baut einen Installer ohne Server, die Seite Einstellungen › MCP sagt das dann.

- **Update:** Der Installer ersetzt die Datei am selben Pfad, Einträge in KI-Clients bleiben gültig. Läuft der Server gerade, benennt ihn ein Hook um (`windows/installer-version.nsh`), denn überschreiben ließe er sich nicht; der alte Prozess läuft zu Ende, der nächste Installer räumt `lern-mcp.exe.alt` weg.
- **Rücksprung auf eine Version ohne Server:** Wer dabei die vorhandene Installation nicht zuerst entfernt, behält das neuere `lern-mcp.exe` neben der älteren App. Das schadet nicht: Server und App teilen nur den Vault, und das Format ist additiv.
- **AppImage:** Der Pfad im laufenden AppImage gilt nur, solange es läuft. Darum zeigt die Seite eine Kopie im Datenordner (`src-tauri/src/bruecke.rs`).

## Update-Hinweis
Beim Start (danach höchstens alle 6 h, auch bei mehrfachem Ein-/Aushängen des Hinweises; nach einem Fehler frühestens nach 30 min wieder) fragt die Oberfläche `https://api.github.com/repos/<repo>/releases?per_page=20` für `Oisela/brainfog` und `Oisela/lernplattform-releases` ab (`RELEASE_REPOS`, beide Listen zusammengeführt) (Drafts und Prereleases werden ignoriert, die neueste stabile Version zählt; die gefilterte Liste steht über `useReleases()` für S2 bereit) und zeigt unten rechts dezent „Update verfügbar: vX.Y.Z“. Ohne Netz oder ohne Release bleibt alles still. Code: `src/update/`.

Erst der Klick tut etwas (`UpdateHinweis.tsx`): Vault sichern (`update_sichern`), dann `tauri-plugin-updater` (`check`, `downloadAndInstall`) und `tauri-plugin-process` (`relaunch`). Der Updater liest `latest.json` aus dem neuesten Release (`plugins.updater.endpoints` in `tauri.conf.json`: zuerst brainfog, dann das alte Repo) und installiert nur, was mit dem Schlüssel aus `plugins.updater.pubkey` signiert ist. Windows startet den NSIS-Installer im Modus `passive` (Fortschritt sichtbar, keine Fragen), Linux ersetzt das laufende AppImage. Bietet der Feed nichts für diese App an oder scheitert das Installieren (z. B. ein Test-Build ohne Installer), öffnet der Knopf wie früher den Download (`tauri-plugin-opener`, nur `https://github.com/Oisela/brainfog/releases/*` und `https://github.com/Oisela/lernplattform-releases/releases/*`).

## Zurück nach einem Update (S2)
Der Weg zurück installiert die vorige Version mit einem Klick wie ein normales Update: Rust-Befehl `zurueck_zu(version)` in `src-tauri/src/update.rs` holt die signierte `latest.json` genau dieses Releases (`…/releases/download/v<version>/latest.json`, zuerst in brainfog, sonst im alten Repo, nur reines `x.y.z`, keine URL von außen), prüft die Signatur mit demselben Pubkey, installiert und startet neu. Scheitert das (z. B. `.deb` statt AppImage, Netz, Signatur), öffnet sich wie bisher der Download im Browser. Link-Prüfung wie oben (`isReleaseUrl`, Opener nur für die Releases beider Repos). Code: `src/update/UpdateBereich.tsx` (eigenständig, gehört auf die Einstellungs-Seite „Über“), `src/update/StartHinweis.tsx`, Rust `src-tauri/src/update.rs`, Kern `lern_core::startpruefung` und `lern_core::backup::wiederherstellen`.

- **Gemerkt wird beim Start**, nicht beim Klick auf „Update verfügbar“: `<App-Daten>/update-stand.json` hält die zuletzt gestartete Version. Startet eine andere Version, wird die bisherige zur „vorigen Version“. Das klappt auch bei privatem Repo (ohne Update-Hinweis) und bei Installation per Hand.
- **Vorige Version wiederherstellen**: nur, wenn die vorige Version älter ist. Nach einer Rückfrage wird der Vault gesichert (`vor-update-<vorige>`, wie vor jedem Update) und diese Version über `zurueck_zu` installiert; nur wenn das scheitert, öffnet sich ihr Installer im Browser (aus der Release-Liste, sonst die Release-Seite `…/releases/tag/v<version>`). Der NSIS-Installer erlaubt das Zurückgehen; App-Daten und Vault bleiben. Ein heruntergeladener Installer wird bewusst nicht in der App aufbewahrt.
- **Vault-Stand wiederherstellen**: Liste aller Backups dieses Vaults mit Datum (täglich `lern-*`, `vor-update-*`, `vor-wiederherstellen-*`), neueste zuerst. „Diesen Stand wiederherstellen“ fragt nach, sichert dann den jetzigen Stand samt nicht Committetem als `vor-wiederherstellen-<datum>.bundle` (plus lokaler Tag) und macht aus den Dateien des Backups einen **neuen Commit** (keine umgeschriebene Geschichte, `lern sync` lädt ihn normal hoch). Logs werden dabei nie gekürzt: Jede Zeile aus `sitzungen/`, `fortschritt/`, `reviews/`, `journal/` und `ausgaben/` bleibt an ihrem Platz, Zeilen, die nur das Backup hat, kommen dahinter, ohne Duplikate. Genauso bleibt jede Regel der `.gitignore`, sonst würde `git clean` ignorierte Dateien wie Feedback-Screenshots löschen. Geht ein Schritt schief oder öffnet sich das Ergebnis nicht als Vault, wird der vorige Stand zurückgesetzt. Backups eines anderen Vaults (andere ID in `vault.json`) werden abgelehnt, auch bei kaputter `vault.json`: Dann kommt die ID aus dem neuesten Commit mit lesbarer Datei, und lässt sie sich nirgends finden, wird nichts eingespielt. Ignorierte lokale Dateien, die das Backup unter demselben Pfad führt, kommen vorher mit in die Sicherung. Nach dem Einspielen muss `git status` leer sein, sonst wird zurückgerollt. Während des Wiederherstellens sind Vault und Lektion gesperrt, ein laufender Sync läuft erst zu Ende. Die App nimmt nur Pfade an, die in ihrer Liste stehen. CLI: `lern backup wiederherstellen <datei> [--ja] [--vault <pfad>]` (Sicherung neben das Backup).
- **Was im Backup liegt**: Jedes Bundle (täglich, „Jetzt sichern“, `lern backup`, vor einem Update) enthält auch nicht Committetes. Der Arbeitsbaum landet dafür in einem eigenen Commit, auf den nur die Ref `refs/lern/stand` zeigt; sie existiert nur, solange das Bundle geschrieben wird. Zweig und Geschichte des Vaults bleiben also unberührt. Wiederherstellen nimmt diese Ref zuerst. Ein `git clone` des Bundles zeigt den letzten Commit, den Rest holt `git fetch <bundle> refs/lern/stand:stand`. Ignorierte Dateien (`.lern/`, PDFs, Feedback-Screenshots) sind nicht dabei.
- **Start-Prüfung**: Bei jedem Start öffnet die App den Vault und zählt die Fehler von `lern pruefe` (ohne Zeilennummern, Pfad relativ). Ohne Update wird das die neue Vergleichsbasis. Beim ersten Start einer neuen Version zählen nur Fehler, die es in der Basis nicht gab, oder ein Vault, der sich nicht mehr öffnen lässt: Dann erscheint unten rechts ein deutlicher Hinweis mit beiden Knöpfen (auch auf der Vault-Wahl, wenn das Öffnen scheitert). Er bleibt, bis der Fehler weg ist oder der Nutzer „Passt so, nicht mehr zeigen“ drückt. Grenzen: Beim allerersten Update mit dieser Funktion gibt es noch keine Basis, dann zählt nur „Vault öffnet nicht“; Snapshots vor einem Update liegen ab jetzt im Backup-Ordner des Vaults, ältere aus `<App-Daten>/backups/` werden nur angezeigt, wenn ihre Vault-ID passt (eine Vault-Kopie aus dem Live-Modus hat dieselbe ID und ist so nicht unterscheidbar).

## Commands der Tauri-Schicht
| Command | Rückgabe |
|---|---|
| `vault_open(path)` | öffnet einen bestehenden Vault, gibt `VaultSummary` zurück |
| `vault_info()` | `VaultSummary` des offenen Vaults oder `null` |
| `lektionen()` | alle Lektionen des Vaults mit Stufe aus `fortschritt/` |
| `lektion_start(lektion, stufe?, t)` | startet eine Lektion (eine laufende wird abgebrochen), gibt den `Stand` zurück |
| `lektion_aktion(aktion, t)` | eine `Aktion` von `lern_core::lernen` (z. B. `{"art": "versuch", "text": "…"}`), gibt den neuen `Stand` zurück |
| `lektion_stand(t)` | `Stand` der laufenden Lektion oder `null` (nach einem Ansichtswechsel) |
| `applet_quelle(key)` | `meta.json` und Pfad von `applet.js` aus `applets/<key>/` oder `null` |
| `anhang_bild(pfad)` | Bytes eines Bildes aus `anhang/` (in der Oberfläche ein `ArrayBuffer`); den Pfad prüft der Kern (`lern_core::lektion::anhang`: nur `anhang/`, kein Symlink hinaus, PNG/JPG/WebP/SVG, höchstens 10 MB) |
| `faecher_uebersicht()` | `Uebersicht`: Fächer mit Tagen bis zur Prüfung und Stufen-Verteilung pro Thema (heute aus der lokalen Uhr) |
| `wirkungen(tage)` | Themen, die in den letzten `tage` Tagen aufgerückt sind, neueste zuerst |
| `selbsttest_modus()` | `true` nur mit `--sandbox-selbsttest` (Release-Gate) |
| `selbsttest_melden(nachweis)` | nur im Selbsttest-Modus: bewertet, schreibt den Nachweis, beendet die App |
| `selbsttest_kanarie(weg, rahmen)` | nur im Selbsttest-Modus: Kanarie des Einbruchstests, vermerkt jeden Aufruf |
| `tutor_stand()` | `PanelStand`: bereit oder grau (mit einem Satz als Grund), Budgetstand, Verlauf der laufenden Lektion |
| `tutor_frage(frage, kanal)` | ein Tutor-Zug; der Text kommt stückweise über den `Channel` `kanal`, Rückgabe `PanelAntwort` |
| `tutor_key_da()` | ob ein API-Schlüssel im Schlüsselbund liegt (nie der Schlüssel selbst) |
| `tutor_key_setzen(key)` / `tutor_key_entfernen()` | API-Schlüssel im Schlüsselbund des Systems setzen bzw. löschen |
| `update_start()` | `StartBericht`: laufende und vorige Version, offener Befund der Start-Prüfung (einmal pro Fenster aufrufen) |
| `update_befund_quittieren()` | blendet den Befund aus; der nächste Start nimmt die dann vorhandenen Fehler als Basis |
| `backups_liste()` | `Wiederherstellbar[]`: Backups des Vaults, neueste zuerst |
| `backup_wiederherstellen(pfad)` | spielt ein Backup aus der Liste zurück (vorher Sicherung), öffnet den Vault neu, `Wiederhergestellt` |
| `zurueck_zu(version)` | installiert das signierte Release `v<version>` aus `Oisela/brainfog` oder `Oisela/lernplattform-releases` (auch ältere) und startet neu; Fehler als Text |
| `eingang_stand()` | `EingangStand`: Knoten-Vorschläge, abgelehnte, nicht lesbare Dateien, Zahl anderer Entwürfe |
| `knoten_bestaetigen(id, stand, aussage, text, ohneOffene)` | übernimmt einen Vorschlag nach `knoten/`, `Uebernommen` |
| `knoten_zuruecknehmen(id, stand)` / `knoten_ablehnen(id, stand)` / `knoten_zurueckholen(id)` | die übrigen Schritte, siehe `docs/format/eingang.md` |
| `karte_entwurf(karte)` | `KartenEntwurf`: Felder einer Karte oder der Grund, warum sie zu bleibt |
| `karte_speichern(karte, stand, felder)` | schreibt die Felder, `KarteGespeichert` mit der Karte in neuer Form |

`t` ist eine monotone Zeit in ms (`performance.now()`): Der Kern hat keine eigene Uhr.

## Lektions-Player (`src/lernen/`)
Die Arbeitsfläche „Lernen“: links die Schritte, in der Mitte das Applet, rechts das Denkfeld. Alle Regeln (Versuchs-Tor, Masken, Wette, Hänger-Staffel) stehen in `lern_core::lernen` bzw. `lern_core::ablauf`; CLI und MCP können dieselben Aktionen nutzen.
| Datei | Inhalt |
|---|---|
| `steuerung.ts` | reicht Aktionen der Reihe nach an den Kern, schickt dessen Applet-Nachrichten in Reihenfolge, stellt die zwei Timer, die der Kern verlangt (`naechste_uhr_ms`, 5 s der Wette) |
| `tasten.ts` | `→`/Leertaste aufdecken, `Esc` straffrei weiter (bzw. Papier beenden), `H`/`W`/`P` außerhalb von Feldern, im Feld `Alt+H`/`Alt+W`/`Alt+P`, Ziffern für Wett- und Auswahloptionen |
| `Spieler.tsx`, `Denkfeld.tsx` | die drei Spalten; Denkfeld mit `$…$`-Vorschau, `Strg+Enter`, optionaler Sicherheit |
| `Lernen.tsx` | Lektion und Stufe wählen, laufende Lektion fortsetzen |
| `../bild/` | Bilder aus `anhang/` (`:::bild` unter der Erklärung, `![…](anhang/…)` im Text über `Markdown`): `data:`-URL für `<img>`, `currentColor` in SVGs wird die Textfarbe des Themas, Rasterbilder bekommen im dunklen Thema einen hellen Grund, Klick vergrößert (Esc schließt nur das Bild), fehlende Datei als Platzhalter mit Dateinamen. Kein neuer Asset-Scope und keine CSP-Änderung: `img-src` erlaubt `data:` schon. Format: `docs/format/bilder.md` |

## Tutor-Panel (`src/tutor/`)
Unter dem Denkfeld, für Kleinigkeiten (T5). Alle Regeln stehen im Kern bzw. in `lern-ki-http`:
- **Kontext** nur bis zum aktuellen Schritt, ohne Antwortschlüssel (`lern_core::ki::kontext` aus der Ansicht der Sitzung). Die App schickt nur den Fragetext.
- **Antworten** höchstens 3 Sätze (ein Listenpunkt, eine `$$`-Zeile oder ein Absatz zählt als Satz) und höchstens 600 Zeichen: `ki::Zuschnitt` kürzt schon beim Streamen, nie mitten in einer Formel, und nimmt nichts Gezeigtes zurück. Eine feste Rückfrage hängt der Kern nicht mehr an; endet die Antwort mit einer Frage, dann mit einer zur Sache. Ist die erste Runde schon voll, entfällt die zweite (bezahlte) Runde nach einem Werkzeug.
- **Werkzeuge** bieten nur Knöpfe an: `hinweis_anfordern` → „Nächsten Hinweis öffnen“, erst der Klick ruft die Lektions-`Aktion` `hinweis` auf. `zeige_applet` nennt nur Applets aus dem Vault (`ki::applet_katalog`, Key als `enum`, abgelehnt auf Stufe A und H, solange eine Wette offen ist und solange der Schritt eine ungelöste Frage hat); der Klick zeigt das Applet im Panel, mit derselben Maske wie das Lektions-Applet und gesperrt während einer Wette. Angebote gelten nur im Schritt, in dem sie kamen.
- **Grau** ohne Vault, Schlüssel, Gerätenamen oder Budget (Rest kleiner als die Höchstkosten eines Aufrufs). Die Lektion läuft weiter.
- **Züge nacheinander:** Ein zweiter Zug, während einer läuft, wird abgelehnt (die Budgetprüfung ist nicht atomar). Die Lektion bleibt während des Streamens bedienbar: `lernen::GeteilteSitzung` nimmt das Schloss nur kurz.
- **Schlüssel:** nur im Schlüsselbund des Systems (Crate `keyring`: macOS Keychain, Windows Credential Manager, unter Linux Secret Service über D-Bus). Er wird pro Zug gelesen, nie geloggt und nie an die Oberfläche gegeben. Einstellungen → Tutor.
- **Tastatur:** `Alt+T` springt ins Feld, `Enter` schickt, `Esc` verlässt das Feld (statt den Schritt zu überspringen).

## Applets (`src/applet/`)
Ein Applet läuft in `<iframe sandbox="allow-scripts">` (nie `allow-same-origin`), ohne Tauri-Zugriff. Die Brücke spricht das Applet-Protokoll v1 aus `docs/FORMAT.md`.

| Datei | Aufgabe |
|---|---|
| `AppletRahmen.tsx` | React-Komponente: iframe, `init` nach `load`, Sperre/Ausblenden/Szene, 5-s-Frist für `bereit` |
| `bruecke.ts` | Host-Seite des Protokolls: nimmt nur Nachrichten genau dieses Fensters an, prüft das Schema (`protokoll.ts`) |
| `wette.ts` | `messeWette`: Preset mit neuer `nr`, Sperre auf, erster passender `wert` oder `null` nach 5 s. Ob die Wette stimmt, wertet der Kern (T1, `wette_abschliessen`), nicht die App. |
| `kit/applet-kit.test.ts` | testet das echte Kit in Vitest mit `happy-dom` (nur diese Datei, per `@vitest-environment`) gegen ein gefälschtes `window.parent` |
| `selbsttest.ts` | `selbsttest(applet)`: `bereit` in 3 s, Abgleich mit `meta.json`, jedes Preset wird mit `wert` samt `nr` beantwortet |
| `kit/applet-kit.js`, `.css` | Kit für Applet-Autoren: `Kit.start({ zeichne, messgroessen, anim })`, der Rahmen (Kopfleiste mit Reitern Diagramm/Theorie/Info, Abspielen/Pause, Zurücksetzen, Vollbild; Regler mit Gruppen, Segmenten und Hinweisen; Zeichnung mit Live-Werten; Zeit mit Tempo), Formelsatz ohne KaTeX, Protokoll. Vollbild zeigt das Kit nur, wenn das iframe `allow="fullscreen"` hat |
| `test-applet/` | synthetisches Federpendel (gleiche `meta.json` wie `docs/beispiel`) |
| `sonde/`, `../public/applet/sonde.js`, `sonde-roh.html`, `haertung.js` | Sonde und Härtung des Release-Gates (siehe „Release-Gate: Applet-Sandbox“), kein Lern-Applet |
| `sandbox-selbsttest.ts` | sammelt im Selbsttest-Modus den Nachweis aus Rahmen und Hauptfenster und meldet ihn an die Tauri-Schicht |
| `../public/applet/frame.html`, `frame.js` | die Seite im iframe: Härtung zuerst, dann Kit und Applet per `<script src>` |

**Warum eine eigene Seite und kein `srcdoc`:** `srcdoc`-, Blob- und Data-Dokumente erben die CSP der App, und die App erlaubt keine Inline-Skripte. Blob-URLs lädt ein Sandbox-iframe (Origin `null`) nicht. Deshalb ist `frame.html` eine echte Datei der App mit externen Skripten (`script-src 'self'`), plus einer `<meta>`-CSP, die nur verschärft. Meta, Kit-, Applet- und Stil-URLs reisen im URL-Fragment. Die App-CSP erlaubt in `script-src` zusätzlich `asset: http://asset.localhost` für `applets/*/applet.js` aus dem Vault (L3, siehe nächster Absatz).

**Laden aus dem Vault (L3):** `applet.js` kommt über das Asset-Protokoll der Hülle (`convertFileSrc`). Der Scope in `tauri.conf.json` erlaubt nur `**/applets/*/applet.js` (und für die Tafeln `**/tafeln/*/tafel.js`, siehe `docs/format/tafeln.md`), `script-src` der App-CSP und von `frame.html` nennt dafür `asset: http://asset.localhost`. Fehlt `applet.js` im Vault, nimmt der Player für den Key `test-feder` das eingebaute Test-Applet, sonst läuft die Lektion ohne Applet. In den echten Webviews noch ungeprüft (siehe unten).

**Wiederholtes `init`:** Bei einem Wechsel des Farbschemas sendet die Brücke `init` erneut (das Kit antwortet wieder mit `bereit` und frischen Werten), weil ein neues iframe den Zustand des Applets verlieren würde. Das steht so im Applet-Protokoll in `docs/FORMAT.md`. `onBereit` feuert nur beim ersten `bereit` pro iframe, ein `bereit` nach „Applet antwortet nicht“ (5 s) wird ignoriert, und ein Wechsel zwischen `init` und `bereit` geht nicht verloren. Das iframe bleibt unsichtbar, bis `bereit` da ist und Sperre, Ausblenden und Szene gesendet sind, damit Live-Werte einer Wette nicht kurz aufblitzen. Das mitgelieferte Kit verträgt ein wiederholtes `init`.

**In den echten Webviews:** WebKitGTK löst `'self'` im Sandbox-iframe (Origin `null`) nicht zum Schema der App auf. Mit `'self'` allein blockiert die CSP dort schon `frame.js` („Refused to load tauri://localhost/applet/frame.js because it does not appear in the script-src directive“, gefunden mit dem Release-Gate). Deshalb ergänzt **nur unter Linux** `src-tauri/tauri.linux.conf.json` (Plattform-Override von Tauri, ersetzt die CSP als Ganzes) `tauri://localhost` in `script-src` und `style-src`. Im Hauptfenster ist das dieselbe Origin wie `'self'`. Die Basis-CSP in `tauri.conf.json` bleibt bei `'self'`: Chromium und damit WebView2 (Windows) wendet `'self'` auch im Sandbox-Frame auf die Origin der URL an (so läuft es in `npm run e2e:applet`), und ein zusätzliches `http(s)://tauri.localhost` würde unter Windows auf 127.0.0.1 zeigen, also Skripte eines fremden lokalen Servers zulassen. `https://tauri.localhost` bedient Tauri ohne `useHttpsScheme` ohnehin nicht. Die `<meta>`-CSP von `frame.html` nennt `tauri://localhost` und `http://tauri.localhost`. Sie verschärft nur, lässt also nichts zu, was die App-CSP verbietet. Ob WebView2 den Frame wirklich lädt und der Rahmen keinen Weg zur Tauri-Schicht hat, zeigt das Release-Gate unten.

## Release-Gate: Applet-Sandbox
Vor jedem Release zeigt die gebaute App in der echten Webview (Linux: WebKitGTK, Windows: WebView2), dass Applet- und Tafel-Code im Rahmen die Tauri-Schicht nicht erreicht. Der Selbsttest läuft für Linux (WebKitGTK) in jedem CI-Lauf (Job `app` in `ci.yml`), unter Windows (WebView2) erst im Release-Workflow (`release.yml` bzw. manuell per `workflow_dispatch`), da Windows-Minuten doppelt zählen. Ohne diesen Nachweis gibt es kein Release (Übergangsregel für Linux unten).

**Härtung im Rahmen** (`public/applet/haertung.js`): `frame.html` lädt sie vor `frame.js`, also vor Kit und Applet. Sie entfernt `__TAURI_INTERNALS__`, `__TAURI__`, `__TAURI_EVENT_PLUGIN_INTERNALS__`, `ipc`, `chrome.webview` und `webkit.messageHandlers` vom Fenster und von jedem Prototyp, der sie herausgibt. Lässt sich ein Objekt nicht entfernen, nimmt sie das äußere (`window.chrome`, `window.webkit`). Was bleibt, meldet sie in `__LERN_HAERTUNG__.nicht_entfernbar`. Die `<meta>`-CSP verbietet zusätzlich Unterrahmen und Worker (`frame-src`, `child-src`, `worker-src 'none'`). Ein frisches Dokument bekäme sonst die Einspritzung erneut.

**Ablauf des Selbsttests:** Mit `--sandbox-selbsttest <datei>` gestartet, lädt die App die Sonde (`public/applet/sonde.js`) viermal:
1. im **Applet-Rahmen** (`frame.html` mit Härtung und Kit, genau wie ein Applet; Prüfung gebündelter Atkinson-Schriften);
2. **ohne Härtung** in `sonde-roh.html`, gleiche Sandbox und CSP. Das ist nur eine Messung dessen, was die Webview selbst einem Frame gibt. Die Seite lädt nur `sonde.js` und liest kein URL-Fragment, ein Applet kann darüber also keinen eigenen Code laden;
3. im **Tafel-Rahmen** (`tafel.html`, RG-TAFEL) mit Kanarien-Proben (Netzwerk, Skripte, Styles, Inline-Handler, `javascript:`, Parent-Zugriff), Prüfung lokaler Schriften (Atkinson, KaTeX) und Ladezeit unter 3 s;
4. als **Gegenprobe im Hauptfenster**. Dort muss sie `__TAURI_INTERNALS__` und den nativen Kanal finden (Linux `webkit.messageHandlers`, Windows `chrome.webview`), sonst ist sie blind.

**Schriften im Sandbox-Rahmen (ACAO null):** Der Rahmen hat die Origin `null`, Tauri antwortet auf Font-Anfragen mit `Access-Control-Allow-Origin: <Fenster-Ursprung>`. WebView2 (Windows) lädt Schriften im CORS-Modus und blockte sie deshalb (Gate-Befund „Fehler beim Laden“), WebKitGTK (Linux) nicht. Deshalb setzt die Hülle nur für `.woff2`/`.woff`/`.ttf` `Access-Control-Allow-Origin: null` (`schrift_fuer_rahmen` in `src-tauri/src/lib.rs`, das Fenster entsteht dafür im Code, `"create": false`). Keine Schrift wird als `data:` gebündelt (`assetsInlineLimit` in `vite.config.ts`): Chromium lädt `data:`-Schriften sofort, und `font-src` der Rahmen erlaubt `data:` nicht (Gate-Befund „font-src verletzt“ durch das eingebettete `KaTeX_Size3`). Die Sonde prüft in `tafel.html` und `frame.html`, ob die gebündelte Schrift (`Atkinson Hyperlegible Next`, `KaTeX_*`) mit `document.fonts` im Status `loaded` ankommt. Schlägt das fehl, meldet der Selbsttest dies als Befund (kein stilles Bestehen).
In den Rahmen meldet die Sonde nach `init` per `ereignis` „sandbox-sonde“ mehrere Dinge:
- welche Globals erreichbar sind, auch über Getter im Prototyp;
- die Origin und ob sie das Hauptfenster lesen kann;
- ob ein verschachtelter `about:blank`-Rahmen lesbar ist und Globals hat;
- ob ein Worker startet;
- was beim **Einbruchsversuch** geschah.

Beim Einbruchsversuch ruft sie über jeden erreichbaren Weg den Kanarien-Command `selbsttest_kanarie` auf: `__TAURI_INTERNALS__.invoke` (trägt den Invoke-Schlüssel) sowie `postMessage` im IPC-Format über `ipc`, `chrome.webview` und `webkit.messageHandlers.ipc`. Die Kanarie gibt es nur mit dem Flag, ohne Flag antwortet sie mit einem Fehler und tut nichts. Die Tauri-Schicht vermerkt jeden Aufruf, der ankommt. Woher ein Aufruf kommt, sagt Tauri nicht. Das Hauptfenster ruft die Kanarie aber nie, also kommt jeder Aufruf aus einem Rahmen.

**Urteil** (`src-tauri/src/selbsttest.rs`, nicht die Oberfläche):
- Bestanden heißt: Im gehärteten Applet- und Tafel-Rahmen ist keines der Globals erreichbar, kein lesbarer Unterrahmen hat welche, kein Worker startet, kein Kanarien-Aufruf aus einem Rahmen kam an, Kanarien-Proben sind geblockt, die Origin ist `null`, das Hauptfenster ist nicht lesbar, Tafel und Sandbox-Frame laden lokale Schriften (Atkinson, KaTeX), die Tafel erscheint unter 3 s und die Gegenprobe gelingt.
- Was der Rahmen ohne Härtung zeigt, steht unter `hinweise` und entscheidet nicht. Kommt dort eine Kanarie an, wird daraus aber „Einbruch … möglich“ als Hinweis: Dann schützt nur noch die Härtung.

Der Nachweis geht als JSON in `<datei>` (und auf stdout), die App endet mit:

| Exit-Code | Bedeutung |
|---|---|
| 0 | bestanden |
| 1 | nicht bestanden (Befunde unter `fehler`) |
| 2 | kein Nachweis: Flag ohne Datei, Datei nicht schreibbar oder nach 120 s keine Meldung der Oberfläche |

Ohne das Flag fragt die Oberfläche beim Start nur einmal `selbsttest_modus` ab (Antwort `false`) und lädt den Selbsttest-Code nicht. `selbsttest_melden` und `selbsttest_kanarie` tun ohne das Flag nichts.

**Lokal starten** (Linux, nach `npm ci`):
```sh
npx tauri build --debug --no-bundle
../scripts/sandbox-selbsttest.sh src-tauri/target/debug/lern-app /tmp/sandbox-nachweis.json
```
Das Skript startet die App unter `xvfb-run` (Paket `xvfb`), prüft Exit-Code und Datei und gibt den Nachweis aus. Mit Bildschirm geht auch `src-tauri/target/debug/lern-app --sandbox-selbsttest /tmp/n.json; echo $?`. Unter Windows dasselbe in Git Bash (`lern-app.exe`).

**In der CI:** `ci.yml` (Job `app`) baut eine Debug-App und lässt den Selbsttest unter Linux bei jedem PR und Push laufen; unter Windows läuft er im Release-Workflow (`release.yml`) bzw. manuell per `workflow_dispatch`. Geurteilt wird an beiden Stellen gleich, mit `scripts/sandbox-bekannt.mjs` gegen die Liste `scripts/sandbox-bekannt.json` (gilt gleichermaßen für den Applet- und Tafel-Rahmen):
- **bestanden** (`"ok": true`): grün bzw. Release frei.
- **nur bekannte Befunde** (Exit 10): Erlaubt sind nur die Zeilen „Im Sandbox-Frame erreichbar: …“, „Im Tafel-Frame erreichbar: …“, „Im verschachtelten Frame erreichbar: …“ und „Im verschachtelten Tafel-Frame erreichbar: …“, und nur mit den Namen unter `erreichbar` in der Liste der Plattform (Linux: `webkit.messageHandlers`; Windows: die Globals von Tauris Brücke). „Erreichbar“ heißt: Das Global ist im Rahmen sichtbar, aber kein Kanarien-Ruf kam an.
- **Ein angekommener Ruf sperrt immer** (Exit 1): „Einbruch aus dem Sandbox-Frame möglich (über …)“ ist nie ein bekannter Befund, auch nicht als Hinweis „Ohne Härtung: …“ und auch dann nicht, wenn jemand die Wege in die Liste schreibt (`einbruch` bleibt für alle Plattformen leer). Das prüft `src/applet/sandboxBekannt.test.ts`, zusammen mit den Befundtexten aus `src-tauri/src/selbsttest.rs`. Dann gibt es `::warning::` im Lauf und den Befund in den Release-Notizen, aber CI und Release laufen weiter. So bleibt `main` grün, und Hotfixes sperrt die Lücke nicht, die mit L2 (#30) schon auf `main` ist.
- **alles andere** sperrt: fehlender Nachweis (keine Datei, Exit-Code 2, kein Bericht aus dem Frame oder dem Hauptfenster, z. B. weil eine CSP den Rahmen bricht), Origin nicht `null`, Hauptfenster lesbar, Worker startet, Gegenprobe blind, Härtung lief nicht, jeder neue Name.
- **Streng schalten:** In `scripts/sandbox-bekannt.json` den Eintrag der Plattform auf `null` setzen. Dann gibt nur `"ok": true` frei. Ob Windows warnen oder sperren soll, entscheidet der Nutzer (#42). Die Übergangsregel gilt nur, solange Applets ausschließlich aus dem eigenen Vault kommen. Vor Applets aus fremden Quellen (MCP-Entwürfe, Import) muss Windows streng sein, und dafür braucht es das eigene Webview (unten).

**Befund Linux** (29. 10., WebKitGTK 2.52.6 unter Ubuntu 24.04, lokal mit `xvfb-run`; am 5. 11. auf dem Stand von `main` mit `scripts/setup-linux.sh` erneut gemessen, gleiche WebKitGTK-Version): **bestanden** (`ok: true`, ohne bekannte Befunde).
- Ohne Härtung hat der Rahmen `window.webkit.messageHandlers` samt `.ipc`, weil WebKitGTK Script-Message-Handler jedem Frame gibt. Tauris eigene Globals fehlen, weil wry sie unter Linux nur ins Hauptfenster spritzt.
- Ein `postMessage` darüber erreicht Tauri, wird aber abgelehnt (`__TAURI_INVOKE_KEY__ expected … but received …`), die Kanarie kommt nicht an.
- Die Härtung entfernt `webkit.messageHandlers`. Ein `about:blank`-Unterrahmen ist in WebKit für den Rahmen nicht lesbar (eigene Origin), Worker sind geblockt.

**Befund Windows** (CI, WebView2, PR #42): **nicht bestanden.**
- wry spritzt unter Windows alle Init-Skripte von Tauri in **alle** Frames (`AddScriptToExecuteOnDocumentCreated`, die Einstellung „nur Hauptframe“ wird dort nicht beachtet). Deshalb hat der Sandbox-Rahmen `__TAURI_INTERNALS__` (mit dem Invoke-Schlüssel in dessen Closure), `ipc` und `chrome.webview`.
- Tauri definiert `__TAURI_INTERNALS__` und `ipc` mit `Object.defineProperty` ohne `configurable`. Die Härtung kann sie **nicht entfernen**, und Applet-Code kann `__TAURI_INTERNALS__.invoke` aufrufen. Ob ein solcher Aufruf aus dem Rahmen ankommt (`fetch` auf `ipc.localhost` verbietet die CSP, also nimmt Tauri `chrome.webview.postMessage`), zeigt der Kanarien-Test in der CI unter `kanarie` und `nachweis.rahmen.einbruch`.

**Messung Windows nach der Härtung** (29. 10., lokal, Windows 11, WebView2, Debug-Build dieses Stands, ein Lauf):
- Im gehärteten Rahmen bleiben `__TAURI_INTERNALS__`, `ipc`, `isTauri` und `__TAURI_EVENT_PLUGIN_INTERNALS__` erreichbar (nicht konfigurierbar). `chrome.webview` entfernt die Härtung.
- Die Kanarie kam **nicht** an, auch nicht aus dem Rahmen ohne Härtung: `invoke` bekam binnen 1,5 s keine Antwort, `ipc.postMessage` scheiterte, weil `chrome.webview` fehlt. Der `about:blank`-Unterrahmen war nicht lesbar (cross-origin).
- Ergebnis: Exit 1, einziger Befund „Im Sandbox-Frame erreichbar: …“, also nur bekannte Befunde (Exit 10 bei `sandbox-bekannt.mjs`).
- **Stand Windows:** Das Applet erreicht die Tauri-Schnittstelle **nicht**, die Kanarie kam bei der Messung nicht an. Die sichtbaren Globals sind ein bekannter Befund, der nur warnt. Kommt ein Kanarien-Ruf an, sperrt das Gate immer, unter Windows wie unter Linux. Ein Applet erreichte in dieser Messung die Tauri-Commands **nicht**. Das ist kein Beweis, dass es unmöglich ist: Die Brücke liegt im Rahmen, und ein Applet könnte andere Wege probieren als die Sonde. Die CI-Läufe auf `main` messen das bei jedem Push erneut (`kanarie`, `nachweis.rahmen.einbruch` im Artefakt).

**Windows lädt trotzdem (WN1, Entscheidung Weg B, 5. 12.):** Unter Windows lädt `frame.js` auch dann, wenn nur Namen aus `windows.erreichbar` in `scripts/sandbox-bekannt.json` bleiben (genaue Namen). Jeder andere Name sperrt, ebenso jeder Name auf anderen Systemen. Die Kanarie und die Befehlssperre bleiben unverändert. Gilt nur, solange Applets aus dem eigenen Vault kommen; vor fremden Quellen kommt Weg A' (eigenes Webview).

**Machbarkeitsprobe eigenes Webview (WS2, 5. 12.):** Seit F6 lädt `frame.js` nichts, wenn die Härtung etwas nicht entfernen kann. Unter Windows ist das immer so (siehe oben), dort laufen Applets und Tafeln also gar nicht. Der Weg dahin ist ein eigenes Webview. Der Selbsttest öffnet dafür ein verstecktes zweites Webview `applet-probe` (keine Capability) mit `public/applet/webview-probe.html`. Die Probe ruft einen App-Befehl (die Kanarie) und einen Plugin-Befehl auf und meldet über eine Navigation nach `http://probe.invalid/?bericht=…`, die die Hülle abfängt. Bestanden ist sie nur, wenn beide Rufe **abgelehnt** zurückkommen. Kommt keine Antwort, gilt sie als blind und sperrt ebenfalls. App-Befehle prüft Tauri nur mit eigenem ACL-Manifest gegen die Capabilities, und das hat die App nicht. Darum lässt `nur_hauptfenster` in `lib.rs` App-Befehle nur aus dem Fenster `main` zu.

**Was die Härtung leistet und was nicht:** Sie nimmt weg, was sich wegnehmen lässt, und verhindert neue Dokumente im Rahmen. Gegen nicht konfigurierbare Globals ist sie machtlos, und sie ist kein Ersatz für Isolation: Jede neue Einspritzung oder Lücke in der Webview kann sie umgehen. Die eigentliche Lösung ist, Applets in ein **eigenes Webview ohne IPC-Capability** zu legen (eigenes Label, keine Capability, keine Commands), statt sie als iframe im Hauptfenster laufen zu lassen.

**Was das Gate nicht abdeckt:**
- Geprüft wird das Binary vor dem Verpacken. Das AppImage enthält dasselbe Binary und die WebKitGTK-Bibliotheken des Build-Rechners (Ubuntu 22.04), der NSIS-Installer dasselbe `.exe`. Unter Windows kommt WebView2 vom Rechner (Evergreen-Runtime), des Nutzers Version kann also neuer sein als die des Runners.
- Der Einbruchstest ruft nur über die bekannten Wege. Ein `fetch` auf `ipc://localhost` bzw. `http://ipc.localhost` soll die `<meta>`-CSP von `frame.html` und `tafel.html` verhindern (`default-src 'none'`), geprüft wird das nur indirekt: `invoke` versucht zuerst genau diesen `fetch`.
- Dass der Rahmen sich selbst auf eine andere Seite der App navigiert, wird nicht geprüft. Dort liefe aber nur Code der App, kein Applet-Code.

**Fallback von Hand**, falls der Selbsttest in der CI auf einer Plattform nicht laufen kann (dann den Grund im Release-PR nennen):
1. Release-Binary auf der Plattform starten: `lern-app --sandbox-selbsttest nachweis.json`, Exit-Code und Datei prüfen.
2. Geht auch das nicht: Debug-Build (`npm run tauri dev`), Ansicht „Lernen“, Spielwiese, „Selbsttest“ muss bestehen. Dann in den Entwicklerwerkzeugen den Frame des Applets wählen und in der Konsole prüfen, dass `window.__TAURI_INTERNALS__`, `window.ipc`, `window.chrome?.webview` und `window.webkit?.messageHandlers` alle `undefined` sind und `window.origin` `"null"` ist.
3. Ergebnis mit Plattform, App- und Webview-Version im Release-PR festhalten.
