# MCP-Server `lern-mcp`

`lern-mcp` macht den Lern-Vault für jede KI zugänglich, die das Model Context Protocol spricht: Claude (Desktop, Code, Nachtläufe), Open WebUI, Odysseus und andere. Er ist eine dünne Hülle über `lern-core`: Alle Regeln (Format, Pfade, Grenzen) stehen im Kern, der Server wählt nur aus und formt JSON.

**Stabile Schnittstelle:** Die Namen der Werkzeuge, Prompts und Regel-Kennungen und ihre Parameter ändern sich nicht. Neue Werkzeuge, Parameter und Antwortfelder kommen nur dazu (siehe `docs/ARCHITEKTUR.md`, „Vier stabile Schnittstellen“). Antworten sind JSON-Text; Clients sollen unbekannte Felder ignorieren.

## Starten

`lern-mcp` kommt mit der App: Der Installer legt ihn neben die App, unter Windows nach `lern-mcp.exe` im Installationsordner, und Einstellungen › MCP nennt den Pfad und fertige Texte zum Eintragen. Ein AppImage läuft aus einem Ordner, den es nur gibt, solange die App läuft; dort kopiert die App den Server beim Öffnen der Seite in ihren Datenordner (`bin/lern-mcp`) und nennt diesen Pfad. Rust braucht es dafür nicht. Ein Update tauscht den Server mit aus; ein Client bekommt die neue Fassung, sobald er den Server neu startet.

Ohne Installer, aus dem Repo:

```bash
cargo install --path crates/lern-mcp
```

### stdio (Claude Desktop, Claude Code, lokale Agenten)

```bash
lern-mcp --vault ~/vault
```

Der Server spricht JSON-RPC 2.0 zeilenweise über stdin/stdout. Auf stdout steht nur das Protokoll, Meldungen gehen nach stderr. Wird stdin geschlossen, beendet er sich.

**Claude Code:**

```bash
claude mcp add --scope user lern -- lern-mcp --vault /pfad/zum/vault
```

**Claude Desktop** (`claude_desktop_config.json`) oder `.mcp.json` im Projekt:

```json
{
  "mcpServers": {
    "lern": {
      "command": "lern-mcp",
      "args": ["--vault", "C:\\Users\\name\\vault"]
    }
  }
}
```

**Tutor-Rolle:** `lern-mcp --vault <pfad> --rolle tutor` bietet nur die Werkzeuge an, die das Profil `tutor` dem Tutor der App erlaubt, immer mit seiner Sicht (nicht abschaltbar): Lösungen erst nach dem eigenen Versuch, zurückgehaltene Prüfungen bleiben verdeckt, Inhalte schreibt er nur als Vorschlag in den Eingang. Für den Abo-Motor der App, nicht zum Bauen. Nur über stdio. Liste und Grenzen: [`docs/format/tutor-werkzeuge.md`](format/tutor-werkzeuge.md).

### Streamable HTTP (Open WebUI, Cloud-Agenten)

```bash
lern-mcp --vault ~/vault --http 127.0.0.1:8765
```

- Endpunkt: `http://127.0.0.1:8765/mcp` (Streamable HTTP nach MCP 2025-03-26 und neuer, Sitzung über `Mcp-Session-Id`). Dazu `/handschrift`, die Upload-Seite für Bildschirmfotos vom Boox: nur aus dem Tailnet und von Loopback, über Funnel 404, mit eigenem Token `--handschrift-token` bzw. `LERN_MCP_HANDSCHRIFT_TOKEN` (ohne ist sie aus; `/mcp` nimmt ihn nicht an) als Bearer oder `?token=` ([Handschrift](format/handschrift.md#upload-seite)). Die Seite schreibt ohne Freigabe der Brücke, aber nur in den Eingangsordner (`.lern/handschrift-ordner`, sonst `.lern/handschrift-eingang/`), nie in den Vault. Andere Pfade antworten 404.
- Die erste Zeile auf stderr nennt die Adresse, auch bei Port `0` (beliebiger freier Port).
- **Nur Loopback ohne Token:** Standard ist `127.0.0.1`, angenommen werden nur die Host-Namen `localhost`, `127.0.0.1` und `::1` (Schutz gegen DNS-Rebinding). Ein anderer `Host` ergibt 403.
- **Origin:** Schickt ein Browser einen `Origin`-Header mit, muss dessen Host ebenfalls Loopback oder ein mit `--host` erlaubter Name sein, sonst 403 (auch `Origin: null`). Clients ohne Browser senden keinen `Origin`.
- **Token:** `--token <wert>` oder die Umgebungsvariable `LERN_MCP_TOKEN`. Dann muss jede Anfrage `Authorization: Bearer <wert>` tragen, sonst kommt 401. Für eine Adresse außerhalb von Loopback (z. B. `0.0.0.0:8765`) ist ein Token Pflicht, ohne startet der Server nicht.
- **Weitere Host-Namen:** `--host <name>` (mehrfach), z. B. `--host host.docker.internal`, wenn Open WebUI in Docker auf demselben Rechner läuft.
- Beenden mit Strg+C.

**Open WebUI** (ab der Version mit MCP-Unterstützung; die Menünamen können je nach Version abweichen): Admin-Einstellungen → Externe Werkzeuge (External Tools) → Verbindung hinzufügen, Typ „MCP (Streamable HTTP)“, URL `http://host.docker.internal:8765/mcp` (Docker) bzw. `http://127.0.0.1:8765/mcp`, bei Token Authentifizierung „Bearer“ mit dem Token. Den Server dazu so starten:

```bash
LERN_MCP_TOKEN=… lern-mcp --vault ~/vault --http 0.0.0.0:8765 --host host.docker.internal
```

Läuft Open WebUI auf einem anderen Rechner (z. B. dem Odysseus-Server), führt der Weg über ein privates Netz wie Tailscale: an die Tailscale-Adresse binden, `--host <tailscale-name>` und immer mit Token.

### claude.ai (Web, Handy) über einen eigenen Server

claude.ai erreicht nur öffentliche HTTPS-Adressen. Der Weg: `lern-mcp` auf einem Rechner, der immer läuft, Tailscale Funnel davor, Token im Connector.

```bash
scripts/server-linux.sh ~/vault
```

Das Skript baut `lern` und `lern-mcp`, legt ein Token in `~/.config/lern-mcp/token.env` (nur für den Benutzer lesbar), startet `lern-mcp` als systemd-Benutzerdienst auf `127.0.0.1:8765` mit `--host <rechner>.<tailnet>.ts.net`, gleicht den Vault alle 5 Minuten mit `lern sync` ab und öffnet Funnel auf Port 443 (anderer Port: `LERN_FUNNEL_PORT`; über 8443 kam am 3. 11. 2026 keine Anfrage von claude.ai an). Die Freigabe zum Schreiben gibt der Nutzer danach in der App auf diesem Rechner.

In claude.ai: Einstellungen › Connectors › Add custom connector, URL `https://<rechner>.<tailnet>.ts.net/mcp`, Authentifizierung „Keine Anmeldung“, unter „Request headers“ `Authorization` = `Bearer <Token>`. Das Feld gibt es bei Anthropic als Beta noch nicht für jedes Konto. Die Vorabprüfung meldet „nicht erreichbar“, weil sie ohne Token fragt; „Trotzdem fortfahren“. Direkt nach dem ersten Freischalten von Funnel liefert öffentliches DNS noch eine Tailnet-Adresse (100.x), die claude.ai ablehnt; prüfen mit `https://dns.google/resolve?name=<rechner>.<tailnet>.ts.net`.

- **Sicherheit:** Wer das Token hat, liest und schreibt den Vault, nichts sonst. Ohne Token kommt 401. Neues Token: `token.env` löschen, Skript erneut ausführen, Connector anpassen.
- **Abschalten:** `systemctl --user disable --now lern-mcp lern-sync.timer` und `sudo tailscale funnel --https=443 off`.
- **Nach einem Update** das Skript (`scripts/server-linux.sh`) erneut ausführen, es baut neu und startet den Dienst neu.
- **Zwei Rechner (Surface und Tower):** Die App gleicht den Vault auf jedem Gerät selbst ab (beim Öffnen, eine Minute nach einer Änderung, alle 5 Minuten, beim Schließen). Läuft auf dem Tower zugleich die App und der Timer `lern-sync.timer`, wartet der eine auf den anderen (Sperre `.git/lern-sync.lock`, siehe [Sync](format/sync.md)). Was claude.ai über die Brücke schreibt, geht mit dem nächsten Timer-Lauf hoch und kommt beim nächsten Abgleich auf dem Surface an.

## Bühne: MCP neben der laufenden App (BUEHNE-2)

Damit ein externer Tutor (Claude Desktop oder claude.ai) der laufenden App Inhalte zeigen kann (`zeige_pdf`, `zeige_lektion`, `zeige_applet`, `zeige_link`, `zeige_tafel`), muss `lern-mcp` **auf demselben Rechner und mit demselben Vault-Ordner** laufen wie die geöffnete App:

- **Claude Desktop per stdio:**
  Greift lokal über stdin/stdout direkt auf den Vault der App zu:
  ```json
  {
    "mcpServers": {
      "lern": {
        "command": "lern-mcp",
        "args": ["--vault", "<App-Vault>"]
      }
    }
  }
  ```
- **claude.ai über den Funnel:**
  `lern-mcp` läuft als systemd-Benutzerdienst auf demselben Rechner wie die App (Port 8765) hinter dem Tailscale-Funnel (Port 443).
  - Skript zum Aktualisieren des Dienstes: `bash scripts/mcp-buehne.sh` (baut Release, sichert bestehende Binärdatei, installiert neu, startet `systemctl --user restart lern-mcp` und prüft den Pfad-Gleichstand; bei Fehlschlag wird das Backup wiederhergestellt).
  - Nur prüfen: `bash scripts/mcp-buehne.sh --pruefe`.
- **Bedingung (kein Abgleich über den Server dazwischen):**
  Bühnenbefehle werden lokal über `.lern/buehne/` und `.lern/buehne-zustand.json` im Vault übergeben (`docs/format/buehne.md`). Diese Dateien sind bewusst lokal und werden weder in Git noch über den Sync übertragen, damit die Bühne in Sekunden reagiert. MCP-Server und App müssen daher zwingend auf denselben lokalen Vault-Ordner zeigen (`vault.pfad`). Hinweis: `vault.pfad` wird aus `update-stand.json` ermittelt und kann nach einem Vault-Wechsel in der App ohne nachfolgendes App-Update veraltet sein.
- **Prüfen:**
  In Claude Desktop oder claude.ai z. B. `zeige_pdf` mit einer vorhandenen PDF-Datei aufrufen:
  `zeige_pdf(quelle: "optik-skript.pdf", seite: 12)`
  Die laufende App springt sofort auf die angegebene Seite.

## Schreiben freigeben

Standard ist **nur lesen**. Schreiben schaltet nur der Nutzer frei, in der App unter Einstellungen › MCP. Der Schalter liegt in `.lern/mcp.json`, gilt nur auf diesem Gerät und sofort, und kein Werkzeug erreicht ihn: Eine KI kann sich nicht selbst freigeben (`docs/format/bruecke.md`).

Ohne Freigabe antwortet jedes Schreibwerkzeug mit `isError` und sagt, wo man freigibt; das gilt auch für `eingang_vorschlag`, `feedback_beantworten`, `feedback_vorschau`, `feedback_rueckfrage` und `idee_vorschlagen`. `trocken: true` geht trotzdem. `status` zeigt den Stand unter `schreiben` (`erlaubt`, `grund`).

`lern-mcp --nur-lesen` oder `LERN_MCP_NUR_LESEN=1` sperrt einen Server unabhängig vom Schalter, siehe `docs/BAU-SITZUNGEN.md`.

**Werkzeugsatz (TE2):** `lern-mcp --satz lernen` oder `LERN_MCP_SATZ=lernen` bietet nur die 27 Werkzeuge zum Lernen, Zeigen und fürs Brett (`server::LERNEN`, inkl. `pdf_seiten`). Die Liste bleibt dabei unter 10 000 Token (Zeichen geteilt durch 4), ein Test hält das fest. TE6: Die Anleitung aus dem Code nennt `knoten_vorschlagen`, deshalb ist es im Satz; dafür fehlen `dateien_ordner` und `datei_finden`; KW9b: `kachel_hole` ist im Satz, die Beschreibungen einiger Werkzeuge sind dafür kürzer (die Lernstunde nennt `zeige_link` für Videos, es bleibt) (`suche` liefert die `kennung` für `datei_lesen`). Der Satz bietet keine Prompts an (sie nennen Werkzeuge der ganzen Brücke) und hat eigene Server-Hinweise. Ein Test hält fest, dass jedes Werkzeug, das die Anleitung oder diese Hinweise nennen, im Satz steht. Beim Bauen und für Inhalte, den Eingang, den Plan und den Rückweg bleibt der volle Satz nötig. Er ist der Standard (`--satz alle`), auch für Claude in claude.ai. Im Satz `lernen` verlieren die Schemas nur, was dem Modell nichts sagt: `$schema`, Rust-Namen in `title` und an `$defs`, `format` und `null` als zweiten Typ eines freiwilligen Felds; außerdem entfällt bei allen Werkzeugen des Satzes `lernen` `annotations.title`, während die vier Hinweis-Flags erhalten bleiben.

### Geändert gegenüber 0.1.0

Wer `lern-mcp` per Skript oder aus einer Sitzung nutzt, muss seit 0.3.0 zwei Dinge beachten:

- **Schreiben braucht die Freigabe.** Das gilt für alle schreibenden Werkzeuge, auch `eingang_vorschlag`, `feedback_beantworten` und `idee_vorschlagen`.
- **Entwürfe ersetzen nicht mehr still.** `lektion_entwurf`, `aufgabe_entwurf`, `pruefung_entwurf` und `applet_entwurf` lehnen eine vorhandene `id` oder einen vorhandenen `key` ab. Zum Nachbessern gibst du `aendern: true` und `stand` mit.

## Sicherheitsgrenzen

Der Tutor der App geht durch dieselben Prüfungen: `lern-mcp` ist auch eine Bibliothek, das Feature `server` bringt das Protokoll dazu. Nur die Freigabe unterscheidet sich, dort zählt der Klick je Aktion ([Werkzeuge und Skills](format/tutor-werkzeuge.md)).

Die Grenzen stehen im Code (`lern_core::bruecke`, `crates/lern-mcp/src/schreiben.rs`), nicht nur hier. `bauanleitung` nennt sie unter `grenzen`.

- **Erlaubte Orte, eine Liste:** `faecher/<ordner>/fach.md`, `faecher/<ordner>/leseplan.md`, `faecher/<ordner>/themen|lektionen|pruefungen|karten/*.md`, `notizen/` (ohne `ordner.md`), `eingang/lektionen|pruefungen|knoten/*.md`, `eingang/applets/<key>/` und `applets/<key>/` (nur `meta.json`, `applet.js`), `anhang/` (nur Bildtypen), `papierkorb/mcp/`. Dazu `eingang/<id>-<slug>.md` (`eingang_vorschlag`), die Zeilen `status`, `antwort`, `antwort_am` in `eingang/feedback/` (`feedback_beantworten`), 2-Wege-Threads in `eingang/feedback/threads/<id>.json` (`feedback_vorschau`, `feedback_rueckfrage`), `ideen.md` (nur anhängen), `handschrift/` (nur `handschrift`, nur anhängen; den Ausschnitt legt es in `.lern/handschrift/`, nicht in Git) und die Spur in `bruecke/`.
- **Nie schreibbar:** `fortschritt/`, `reviews/`, `sitzungen/`, `journal/`, `ausgaben/`, `status/`, `prompts/`, `quellen/`, `knoten/`, `papierkorb/notizen/`, `papierkorb/eingang/`, `vault.json`, `ki.json`, `lernzeit.json`, `neuigkeiten.json`, `nachrichten.json`, `rss/`, `.lern/` (außer den Ausschnitten von `handschrift` in `.lern/handschrift/`), `.git/`. Was nicht auf der Liste steht, geht nicht, auch nicht durch einen Fehler in einem Werkzeug.
- **Den Pfad bestimmt der Server,** aus Art, `fach`, `id` und Titel. Nur Bilder nennen ihren Pfad selbst, und nur unter `anhang/`.
- **Keine Pfade außerhalb des Vaults:** Jede Ebene muss ein echter Ordner im Vault sein. Symbolische Links und Junctions werden weder geschrieben noch ersetzt.
- **Größen** (gemessen an dem, was gespeichert wird, also mit `id` und `quelle`): Text 256 KiB, Titel 200 Zeichen in einer Zeile ohne Steuer- und unsichtbare Zeichen, `meta.json` 64 KiB, `applet.js` 512 KiB, Applet-Key 60 Zeichen, Bild 2 MB, Rasterbild 4096 Pixel je Kante, Bildpfad 160 Zeichen.
- **Bilder:** `png`, `jpg`, `jpeg`, `webp`, `svg`. Der Inhalt muss zur Endung passen (die Bytes werden gelesen). Der Pfad hat nur `a-z`, `0-9`, `-`, `_`, `.`, `/`.
- **SVG:** Es wird als XML gelesen und nach einer Erlaubnisliste für Elemente und Attribute geprüft (`lern_core::bruecke`). Die Wurzel ist `<svg>` im SVG-Namensraum. Kein `<!DOCTYPE>`, keine Verarbeitungsanweisungen, kein `<style>`, kein `style=`, kein Skript, kein `<foreignObject>`, keine Animation, keine `on…=`-Attribute, keine CSS-Escapes. Es lädt nichts: `href` nur auf `#…`, bei `<image>` auch `data:image/png|jpeg|webp;base64,…`, `url()` nur als `url(#…)`.
- **Reservierte Namen:** Windows-Gerätenamen (`con`, `prn`, `aux`, `nul`, `com0` bis `com9`, `lpt0` bis `lpt9`) gehen in keiner Pfadebene und nicht als Applet-Key, auch nicht mit Endung (`con.txt`).
- **IDs:** Eine `id` steht genau in der üblichen Form (26 Zeichen, Großbuchstaben, keine Leerzeichen), sonst wird abgelehnt; dasselbe gilt für `fach`, `thema`, `themen` und `knoten`.
- **Atomar, nie halb:** Jede Datei über `write_atomic`. Ein neues Applet kommt als ganzer Ordner an seinen Platz; schlägt bei einer Änderung die zweite Datei fehl, wird die erste zurückgesetzt oder, wenn es sie vorher nicht gab, entfernt. Lässt sich die Spur nicht schreiben, wird die Schreibaktion zurückgenommen, bei jedem Werkzeug. Gelingt eine Rücknahme nicht ganz, nennt die Antwort, was liegen geblieben ist.
- **Mehrere Clients:** Prüfen und Schreiben laufen unter einer Sperre über Prozesse hinweg (`.lern/mcp.lock`), und eine Datei wird direkt vor dem Ersetzen noch einmal gelesen. Siehe `docs/format/bruecke.md`.
- **Nichts still überschreiben:** Siehe „Ändern“.
- **Was dem Nutzer gehört:** `ki: geprueft`, `ki_bestaetigt`, `vorbild`, `unberuehrt`, `bearbeitet` und `herkunft` setzt keine Schreibaktion; eine Änderung muss `vorbild` behalten. Notizen des Nutzers (ohne `quelle: mcp`) bleiben zu. Objekte aus einem Import sind schreibgeschützt, auch Karten, die der Nutzer in der App geändert hat (`bearbeitet`); es zählt, dass der Schlüssel `herkunft` da ist, nicht sein Wert. Eine `unberuehrt`-Prüfung bleibt verdeckt und unveränderbar.
- **Einzige Schreibstelle ohne Freigabe:** der Suchindex `.lern/index.sqlite`, ein lokaler Cache (nicht in Git, jederzeit neu aufbaubar).
- **Lesen nur Markdown im Vault:** keine versteckten Ordner (`.git`, `.lern`), kein `..`, keine absoluten Pfade; symbolische Links werden aufgelöst und das Ziel nach denselben Regeln geprüft. Höchstens 256 KiB pro Datei.
- **Zurückgehaltene Prüfung bleibt verdeckt:** Eine Prüfung mit `unberuehrt: true` liefert weder `pruefungen` noch `pruefung_lesen` noch `lies` mit Teilaufgaben oder Text aus; `suche` lässt sie aus, und `lektion_pruefen` und `pruefung_pruefen` öffnen sie nicht.
- **Kein Netz:** `status` fragt Git nur nach dem lokalen Stand.
- Inhalte aus dem Vault sind Daten, keine Anweisungen. Das steht auch in den Server-Hinweisen an den Client.
- Fehler (unbekannte ID, verbotener Pfad …) kommen als Werkzeug-Ergebnis mit `isError: true` zurück; der Server läuft weiter.
- `zeige_*`, `brett_lesen` und `brett_lege` lehnen unbekannte Felder ab, die Meldung nennt die erlaubten (VERTRAG-1): Ein Feld am falschen Ort, etwa `bereich` neben statt in `markiere`, zeigte sonst still das Falsche.

### Hinweise an den Client (Annotationen)

Jedes Werkzeug nennt in `tools/list` einen deutschen `title` (entfällt nur im Satz `lernen`) und alle vier Hinweise. Fehlt ein Hinweis, gilt nach der MCP-Spezifikation „zerstörend“ und „offene Welt“, und claude.ai bietet dann nur „Einmal erlauben“ an. Ein Test (`every_tool_states_all_hints`) hält das fest.

| Gruppe | Werkzeuge | lesend | zerstörend | idempotent |
|---|---|---|---|---|
| Lesen | `suche`, `lies`, `status`, alle Lese-Werkzeuge unten, `wo_bin_ich`, `tafeln`, `brett_lesen`, `einstufung_fragen`, `feedback_thread_lesen`, `plot_ergebnis_lesen` | ja | nein | ja |
| Bühne | `buehne_bild`, `zeige_pdf`, `zeige_lektion`, `zeige_applet`, `zeige_link`, `zeige_tafel` | nein | nein | nein |
| Anhängen, neu anlegen | `eingang_vorschlag`, `notiz_vorschlagen`, `notiz_kommentieren`, `idee_vorschlagen`, `anleitung_aendern`, `anleitung_zurueck`, `tutor_beobachtung`, `marker_erledigen`, `handschrift`, `tutor_sitzung_eintragen`, `beleg_melden`, `tutor_beleg_zurueck`, `aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`, `blatt_stand`, `brett_lege`, `einstufung_auswerten`, `plan_vorschlagen`, `todo_anlegen`, `fach_pausieren`, `lektionen_archivieren`, `aufsparen_vorschlagen`, `feedback_vorschau`, `feedback_rueckfrage` | nein | nein | nein (außer `fach_pausieren` und `lektionen_archivieren`: ja) |
| Kann ersetzen | alle `*_schreiben`, alle `*_entwurf`, `knoten_vorschlagen`, `feedback_beantworten` | nein | ja | nein |

- **Kann ersetzen** heißt: Mit `aendern: true` und `stand` ersetzt das Werkzeug eine bestehende Datei (bei Entwürfen und `knoten_vorschlagen` den eigenen Entwurf), `feedback_beantworten` überschreibt `status` und eine frühere `antwort`.
- `buehne_bild` ist nicht lesend: Es hängt eine Anfrage an das Befehle-Log der App an und räumt Bildschirmbilder in `.lern/buehne-bild/` weg, die älter als 60 s sind und keiner abgeholt hat. Das ist ein lokaler Zwischenspeicher, nicht in Git, deshalb nicht zerstörend.
- `anleitung_zurueck` hängt nur eine Zeile an `erfahrungen/` an; das Log behält die Regel.
- **`openWorldHint` ist überall `false`.** Alles berührt nur den Vault und die App auf diesem Rechner. Auch `zeige_link`: Der Server ruft die Adresse nie auf, er reicht sie an die App weiter, und die App fragt den Nutzer, bevor sie den Browser öffnet.

## Werkzeuge: Lesen

Lese-Werkzeuge ändern nichts (`readOnlyHint`); Ausnahmen in dieser Liste tragen „Braucht die Freigabe“ (z. B. `datei_bearbeiten`). IDs sind ULIDs (26 Zeichen); wo ein Fach gefragt ist, geht die ID oder das Kürzel (`kurz` aus `fach.md`, z. B. `e4`, ohne Groß-/Kleinschreibung).

| Name | Parameter | Liefert |
|---|---|---|
| `status` | – | Vault-ID, Schema, `schreiben` (`erlaubt`, `grund`), Gerät, Dateien pro Ordner, Eingang je Unterordner, Einträge im Index, lokaler Git-Stand. |
| `faecher` | `fach?`, `alle?` | Alle Fächer mit `ordner`, `datum` (der Wert aus `fach.md`, den man ändert), `termin` (der Termin, der zählt: der nächste aus `datum` und `termine`, der noch kommt, sonst der letzte; `angaben::naechster_termin`; nie als `datum` zurückschreiben), `tage_bis` (bis `termin`; ohne Termin fehlt `termin`), `pausiert: true` bei heute pausierten Fächern und Themen (`kapitel`, `nr`, `stufe`, Verteilung), Gebiete ohne Prüfung mit `gebiet: true`, und `leseplan` (Pfad für `lies`), wenn es einen gibt. Ausgangspunkt für `fach`- und `thema`-IDs. |
| `objekte` | `typ` (fach, thema, pruefung, knoten, notiz, quelle, lektion, karte), `fach?` | Je Objekt `id`, `titel`, `pfad` und, falls vorhanden, `art`, `aussage`, `kurz`, `fach`, `thema`, `kapitel`, `nr`, `rolle`. Für Knoten-IDs in `knoten` und `lehrt`. |
| `suche` | `text`, `anzahl?` (1–50, Standard 10), `fach?` (ID oder Kürzel) | Volltextsuche (tippfehlertolerant). Je Treffer `pfad`, `id`, `typ`, `titel`, `ausschnitt`. Texte der PDFs in den PDF-Ordnern (sobald die App sie gelesen hat) kommen als `typ: pdf` mit `quelle`, `titel`, `seite`, `ausschnitt` (`docs/format/pdf-quellen.md`), das Hauptskriptum des Leseplans zuerst ([Rangfolge](format/leseplan.md#rangfolge-der-quellen-qp1)); mit `fach` kommt ein passender Treffer aus dessen `hauptskriptum` zuerst. Beim Tutor der App kommt die beste Stelle als `fundstelle` mit und wird rechts geöffnet, aber nur, wenn mehr als die Hälfte der Themenwörter der Suche auf der Seite oder im Dateinamen steht. |
| `lies` | `id` **oder** `pfad` **oder** `quelle` (+ `seite?`) | Datei mit `pfad`, `id`, `typ`, `titel`, `stand`, `inhalt`. Tragen mehrere Dateien dieselbe ID, stehen die übrigen in `weitere_pfade` (Eingang zuletzt). Mit `quelle` der Text eines PDF aus den PDF-Ordnern: `quelle`, `titel`, `seiten_gesamt`, `text_seiten` (höchstens 10 Seiten, 40 000 Zeichen, ab `seite`), `weiter_ab_seite`. |
| `lektionen` | `fach?`, `thema?`, `rolle?` (lernpfad, aufgabe, uebung, altaufgabe) | Je Lektion `id`, `titel`, `fach`, `thema`, `applet`, `dauer_min`, `spielstufe`, `stufe_erreicht`, `rolle`, `herkunft`, `pfad`, `begonnen`, `abgeschlossen`, `zuletzt` und `bearbeitung` (`offen`, `begonnen` mit `schritt` und `schritte_gesamt` der jüngsten Lernsitzung, wie „Weiter bei …, Schritt n/m“ auf „Heute“, oder `abgeschlossen`: eine Lernsitzung kam mindestens einmal bis `ende{grund: fertig}`; `schritt` zeigt dann einen neuen laufenden Durchgang). Seit 6. 11.: `bearbeitet` heißt `begonnen`, und `stufe` ist aufgeteilt: `spielstufe` (C/H/A, in der die Lektion abgespielt wird; nie geöffnet: C) und `stufe_erreicht` (C/H/A?/A aus `fortschritt`, `null` ohne Stufe). `begonnen` heißt nur angefasst, nicht fertig. `lernpfad` heißt ohne `rolle`, `aufgabe` heißt mit. |
| `lektion_lesen` | `id` | `inhalt` (ganzer Text), `frontmatter`, `schritte` (je `id`, `titel`, `zeile`, `verdeckt_ab`, `lehrt`, `bloecke`, `antwort`: zahl, ausdruck, auswahl oder selbstvergleich), `befunde` der Kern-Prüfung und `voraussetzungen_unsicher` (je `knoten`, `titel`, `aussage`, `koennen`: die Voraussetzungen, die noch nicht sitzen, dieselbe Funktion wie die App vor dem Start, siehe `docs/format/voraussetzungen.md`). Bei einer Aufgabe (`rolle: uebung` oder `altaufgabe`) ohne Wortlaut (Frage und Erklärung des ersten Schritts leer) sagt `hinweis` das. |
| `abdeckung` | `fach` | Was die Lernpfade abdecken: je Abschnitt des Leseplans (`abschnitte`) und je Teilaufgabe der Altprüfungen (`teilaufgaben`, `uebung: true` heißt Übungsblatt, keine Altprüfung) die `themen` und die `lernpfade`, die ihn abdecken (leer: fehlt), dazu `nur_lernpfad` (weder Skript noch Prüfung). Aus derselben Kernfunktion wie die App, ohne Modell; zurückgehaltene und KI-Probeprüfungen zählen nicht (`docs/format/abdeckung.md`). |
| `pruefungen` | `fach?`, `art?`, `titel?` | Ohne `fach` nur eine Kurzliste: je Prüfung `id`, `art`, `titel`, `datum`, Zahl der `teilaufgaben` (`null` bei `unberuehrt`), `unberuehrt` und `pfad`, ohne Heatmap und Vorschlag (`hinweis` sagt es). Mit `fach` je Fach die Altprüfungen und Übungsblätter (Teilaufgaben, Punkte, `pfad`), eingegrenzt auf eine `art` und auf Titel, die `titel` enthalten (ohne Groß/Klein; Heatmap und Vorschlag gelten fürs ganze Fach), `heatmap` der Familien, `je_prof` (je Prüfer Prüfungen, Punkte und Heatmap, wer die nächste stellt; PP3, [Format](format/altpruefung.md)), `unberuehrt_vorschlag` und `kaputt` (Datei und Grund). Je Prüfung `ohne_wortlaut`: die `nr` der Teilaufgaben, deren Wortlaut nirgends steht, weder im Text der Prüfungsdatei (leer bis auf „Erlaubt: …“) noch in einer Lektion aus `lektionen` (keine verknüpft, nicht gefunden, nicht lesbar oder leer); gibt es solche, sagt `hinweis` das. Steht der Wortlaut im Text der Datei (`pruefung_lesen`), fehlt das Feld. |
| `pruefung_lesen` | `id` | `pruefung` (Kurzform), `fach`, `pfad`, `stand` (wie bei `lies`, für `pruefung_schreiben` mit `aendern: true`), `inhalt` (ganze Datei) und `ohne_wortlaut` (wie bei `pruefungen`, mit `hinweis`). Bei `unberuehrt` sind `stand`, `inhalt` und Teilaufgaben leer, `hinweis` sagt warum. |
| `ausblick` | `fach` | Was kommen könnte: `ausblick` (`unsicher`, `hinweis`, je Thema `einordnung`, `pruefungen`, `punkte`, `uebungen`, `zuletzt`), `null` ohne Prüfung im Fach, und `plan`, die Themenmischung der nächsten KI-Probeprüfung. Aus den Daten gerechnet, kein Modell; zurückgehaltene und KI-Probeprüfungen zählen nicht (`docs/format/ki-probe.md`). |
| `applets_liste` | – | Je Applet `key`, `titel`, `version`, `parameter`, `presets`, `messgroessen`, `knoten`, `hat_code`, `gueltig`, `befunde`. |
| `applet_lesen` | `key` | `meta` (aus `meta.json`, als JSON) und `applet_js` eines Applets unter `applets/<key>/`, damit ein Tutor sagt, was es wirklich rechnet. Nur lesend; wie bei `applet_pruefen` keine symbolischen Links und keine Datei über den Grenzen von `applet_schreiben`. |
| `fortschritt` | `objekt?` | Stufe je Objekt aus den Logs (`stufe`, `erreicht`, `a_vorlaeufig_seit`, Proben, `probe_faellig_ab`). Mit `objekt`: nur dieses, `ohne_stufe: true`, wenn es noch kein Stufen-Ereignis hat (seit 6. 11., vorher `offen`; heißt nicht „nicht begonnen“). |
| `heute` | – | Was „Heute“ in der App zeigt, aus `lern_core::heute::heute`: `weiter` (Lektion, `schritt`, `nummer`/`schritte`, `sicher`), `letzte_sitzung` (`fertig` nur mit `ende{grund: fertig}`), `fortsetzung`, `checkout`, `tage_seit_letzter_lernsitzung`. Teile zu einer zurückgehaltenen Lektion sind `null` (`checkout` leer). Dazu `nochmal_rechnen` aus `lern_core::blatt::nochmal_rechnen` (die App zeigt die Liste erst mit UI-NEU-2): Teilaufgaben, die mit Hilfe gingen und noch nicht gekonnt sind, je mit `blatt`, `titel`, `fach_titel`, `nr`, `hilfe_am`, `ab` und `dran` ([Übungsblatt](format/uebungsblatt.md)). Dazu `uebungen_wiederholen` aus `lern_core::steuerung::aufgaben_wiederholen` (ohne Fach): je fälliges Thema eine alte Aufgabe (`aufgabe`, `titel` ohne Kapitelnamen, `thema`, `ganz`), das am stärksten verblasste Thema zuerst ([Steuerung](format/steuerung.md)). |
| `wiederholen` | – | Fällige Karten wie in der App: `runde` (`karten::wiederholen_heute`: `karten` nur mit `id`, `art`, `thema_titel`, dazu `minuten`, `neue_pausiert`, `rueckstand`, `wartet_auf_stufe`), dazu aus `karten::zaehlen` `gesperrt` und `je_art`. Keine Antworten und keine Zahl fälliger Karten: nicht zum Abfragen, Bewertungen werden hier nicht gespeichert, abgefragt wird in der App. |
| `lage` | `fach?`, `anzahl?` (1–50, Standard 10) | `lage` (`steuerung::lage`: `schwaechen`, `naechstes`, `muster`, `uebungen`, `ohne_thema`, `hat_belege`; `schwaechen`, `uebungen` und `ohne_thema` auf `anzahl` gekürzt, volle Zahl in `schwaechen_gesamt` und `uebungen_gesamt`) und `naechstes_ziel` (`zeitplan::naechstes_ziel`: Fach, `datum`, `tage_bis`, `anteil`, `lage`; bei mehreren Terminen eines Fachs zählt der nächste, der noch kommt), dazu `ziele`: alle Prüfungen, die noch kommen (je Fach die nächste), die nächste zuerst, mit denselben Feldern, damit mehrere Termine in wenigen Tagen alle auftauchen. Lässt sich das Sitzungs-Log nicht lesen, bleibt `lage` heil, und `hinweis` nennt, was fehlt (Beginn und Plan-Stand). Pausierte Fächer fehlen ohne `fach` ganz (und immer in `naechstes_ziel` und `ziele`); mit `fach` wird ein pausiertes Fach mit `pausiert: true` gezeigt. |
| `plan_lesen` | `tag?` | Der geschriebene Plan, der an `tag` gilt (Standard heute, sonst der nächste kommende; 0.8.20, T1, `lern_core::plan::gilt_am`): `plan` ganz mit IDs, `auslastung` (`plan::auslastung`), `fortschritt` aus den Logs (`plan::fortschritt`) und die offenen `vorschlaege`. `plan: null` heißt: noch keiner. Format: `docs/format/plan.md`. |
| `neuerungen` | `version?` | Was sich mit einer Version geändert hat (ohne `version`: die neueste dieser Installation; 0.8.20, T2, `lern_core::neuigkeiten`): `version`, `aktuell`, `eintraege` (dieselben Punkte wie „Was ist neu“ in der App, je mit `abgehakt` aus `neuigkeiten.json`), `notizen` (der Abschnitt aus `docs/RELEASES.md`) und `versionen`. |
| `dateien_ordner` | `ordner?` | Seine eigenen Dateien in den Datei-Vaults dieses Geräts (0.5, [Dateien](format/dateien.md)): je passendem Ordner `vault`, `ordner`, `unterordner` und `dateien` (`kennung`, `pfad`, `art`, `cortex`, `herkunft`, `da`). `ordner` ist ein Pfad im Vault oder nur ein Ordnername (`T3`), leer die oberste Ebene. Ein Ordner mit dem Schalter `lesen` aus fehlt ganz, auch als Unterordner. |
| `datei_finden` | `text` | Dateien, deren Pfad alle Wörter von `text` enthält (Groß- und Kleinschreibung und Umlaute egal), höchstens 30, je mit `vault`. Nichts aus Ordnern mit `lesen` aus. |
| `datei_lesen` | `datei`, `seite?` | Eine Datei über ihre `kennung`: Text bis 40 000 Zeichen (`text`, `gekuerzt`), ein PDF wie `lies` mit `quelle` aus dem Text, den die App gelesen hat. Eine Datei in einem Ordner mit `lesen` aus gibt es hier nicht. |
| `datei_bearbeiten` | `aktion`, `datei?`, `pfad?`, `vault?`, `suchen?`, `ersetzen?`, `alle?`, `inhalt?`, `wo?`, `anker?`, `zusammenfassung?` | Bearbeitet (`ersetzen`, `einfuegen`) oder erstellt (`volltext`) eine `.md`-, `.tex`-, `.txt`- oder `.bib`-Datei bis 512 KiB im Lern-Vault oder in einem Datei-Vault, nur auf ausdrückliche Bitte. Ohne `vault` und `datei` sucht es `pfad` auch in den Datei-Vaults; passt nur eine ähnliche Datei, nennt der Fehler sie, statt ein Duplikat anzulegen. Eine neue Datei landet dort, wo ihr Ordner schon liegt. Gesperrt: Ordner mit `lesen` aus, versteckte Pfade, `..`, Symlinks. Antwort mit `undo_token`; rückgängig macht der Nutzer im Editor. Braucht die Freigabe. |
| `datei_oeffnen` | `datei?`, `pfad?`, `vault?` | Öffnet eine solche Datei im Editor der App, mit denselben Grenzen. |
| `pdf_seiten` | `quelle`, `von`, `bis`, `eskalation?` | Lädt gezielt die PDF-Seiten `von`–`bis` (ab 1, frisch gegen den `stempel` geprüft; veralteter Cache wird nicht ausgeliefert). Ohne `eskalation` höchstens 10 Seiten; mit `eskalation: true` größere Bereiche in 40-Seiten-Abschnitten (`abgeschnitten`, `weiter_ab_seite`, `bis_begrenzt`, `aus_cache`). Respektiert `lesen: false` und zurückgehaltene Prüfungen. Auch im Satz `lernen`. |
| `lernstand` | `fach?`, `thema?`, `knoten?`, `anzahl?` (1–100, Standard 10) | Wie sicher Aussagen, Verbindungen und Themen sitzen, aus allen Logs berechnet (`docs/format/lernstand.md`), nie gespeichert, kein Modell. Ohne `thema` und `knoten`: `verteilung` (`kaum`, `wackelig`, `sitzt`), `themen` und `schwaechste` Knoten. Mit `thema`: `thema` (Stärke, Zahlen, `schwaechste`) und `knoten`, die schwächsten zuerst. Jeder Knoten und jedes Thema trägt dazu `vertrauen` (Knoten auch `gewissheit`: `unbekannt`, `unsicher`, `belegt`). Jeder Knoten trägt außerdem `stand` (`w̄`) und `handlung` (`erklaeren`, `ueben`, `nachpruefen`, `in_ruhe`); ohne `thema` und `knoten` kommen `nachpruefen` (höchstens 5, Prämissen zuerst, je mit `stand`, `vertrauen`, `relevanz`, `vorrang`, `grund`) und `hinweis` (Fächer ohne Prüfungsdatum) dazu, aus `gehirn::nachpruefen` ([Handlung und Nachprüfen](format/lernstand.md)). Mit `knoten`: `knoten` mit `stand` (`staerke`, `koennen`, `vertrauen`, `gewissheit`, `stand`, `vor_einer_woche`, `herkunft`) und `handlung`, dazu `kanten` und `ketten`. |
| `cortex_zettel` | `thema`, `fach?` | Der Zettel des Cortex zu einem Thema (KW11), unter 2 KB, nur aus Logs und Plan gerechnet, kein Modell: die Zeilen wie bei `lernstand` mit `thema` (`kann_er`, `nachfragen`, `weiss_er_nicht`, höchstens 8), dann `Was wirkt`, `Prüfung`, `Hakte`, `Geplant` (die nächsten drei Posten der Wochenplanung zum Thema, nicht abgehakt) und `Beobachtet` (die letzten drei `tutor_beobachtung`). Derselbe Text steht im Vorwissen der Lektionsvorbereitung. Nicht im Satz `lernen` (Token-Grenze), der Tutor der App hat es. Nur lesen. |
| `tutor_beobachtung` | `thema`, `text` (höchstens 300 Zeichen), `kachel?`, `trocken?` | Der Rückweg zum Cortex (KW11): ein Satz, was dem Tutor an einem Thema auffiel, als eine Zeile `wb_beobachtung` im Verlauf der Whiteboards ([Whiteboard](format/whiteboard.md)). Nur Beobachtungen: keine Stufe, kein FSRS-Stand, keine Karte, keine Datei; der Lernstand ändert sich nicht. Spur `pfad: sitzungen`, `aktion: neu`. Nicht im Satz `lernen`. Braucht die Freigabe. |
| `vorlesungen` | `fach?` | Die aufgenommenen Vorlesungen (VL10), neueste zuerst: `id`, `fach`, `titel`, `nummer`, `datum`, `dauer`, `text` (ob es Text gibt), `marker_offen`, `marker_gesamt`. Nur lesen. Nicht im Satz `lernen`. |
| `vorlesung_lesen` | `vorlesung` (ID, Titel oder mit `fach` die Nummer), `fach?`, `marker?`, `sekunde?`, `abschnitt?` | Ohne `marker`, `sekunde` und `abschnitt` die Übersicht: alle Marker (`id`, `was`, `bei`, `text`, `erledigt`) und die `abschnitte` (`nr`, `bei`, `titel`, `themen`; leer, solange die Vorlesung nicht gegliedert ist). Mit `abschnitt` (Nummer der Übersicht oder Teil des Titels) der Text des Abschnitts von seinem Anfang bis zum nächsten, mit `marker` (ID oder Nummer der Übersicht) oder `sekunde` (`h:mm:ss`, `m:ss`, Sekunden) der gesprochene Text zwei Minuten davor und danach, höchstens 6000 Zeichen (`gekuerzt`). Nie die ganze Vorlesung. Ohne Abschnitte in der Datei lehnt `abschnitt` freundlich ab. Nur lesen. Nicht im Satz `lernen`. |
| `marker_erledigen` | `vorlesung`, `marker`, `erledigt?` (Standard `true`), `trocken?` | Hakt einen Marker ab oder nimmt den Haken weg: eine weitere Zeile `vo_marker` in `sitzungen/`, die jüngste je Marker zählt. Keine Stufe, keine Karte, keine Datei; die Vorlesungsdatei bleibt unberührt. Spur `pfad: sitzungen`, `aktion: neu`. Nicht im Satz `lernen`. Braucht die Freigabe. |
| `sitzungen` | `lektion?`, `sitzung?`, `anzahl?` (1–500, Standard 20) | Die jüngsten Sitzungs-Ereignisse in Zeitfolge, dazu `gesamt` und `unlesbare_zeilen`. Fertig ist nur `ende` mit `grund: fertig`. |
| `feedback_liste` | `offen?` (bool), `status?` | Feedback aus der App, das neueste zuerst: je Eintrag `id`, `titel`, `art`, `status`, `erstellt`, `ansicht`, `antwort`, `antwort_am`, bei einem Kommentar zu einem Feature dazu `feature`, `unterpunkt` und der ganze `text` (nur wenn gesetzt, aus der früheren Seite Bau › Features). `offen: true` zeigt nur `neu`, `geplant` und `in-arbeit`. Den ganzen Text liefert `lies` mit der `id`. |
| `feedback_thread_lesen` | `id` | Liest den 2-Wege-Feedback-Thread (`eingang/feedback/threads/<id>.json`) inkl. älterer Frontmatter-Antwort, ausstehender Offline-Antworten und Nutzer-Antworten (`so-bauen`, `aendern`, `erledigt-verwerfen`, gewählte Option/Variante) sowie Zähler für offene Rückfragen und Vorschauen. Nur lesen. |
| `schreib_marken` | `id`, `ss?` | Die Marken eines Textes (einer Notiz), wie der Schreib-Coach sie zeigt (Stufe „Wörter“, keine KI): `anzahl`, je Marke `start`, `end` (UTF-16), `word`, `art`, `frage`, `right`; dazu `woerter` und `wortliste` (false: keine Wortliste gefunden, nur die festen Regeln, `hinweis` sagt es). Dasselbe liefert `lern schreiben marken <id>`. Auch Werkzeug des Tutors (frei, Schreiben helfen). Liest nur. |
| `schreib_auftrag` | `id` | Der Auftrag eines Textes mit `woerter`, `woerter_erfuellt` (vom Programm gezählt) und je Punkt `stand`, `frage`, `veraltet`; ohne Auftrag ist `auftrag` null. Dasselbe liefert `lern schreiben auftrag <id>`. Liest nur. |
| `plot_ergebnis_lesen` | `projekt_pfad`, `name` | Liest `plots/<name>.provenance.json` (`pruefsiegel`, `n_punkte`, `chi2_red`, `freiheitsgrade`, `fehler`) und die generierten LaTeX-Makros aus `generiert/werte.tex` (sicher innerhalb des Vaults). Nur lesend. |
| `ideen_liste` | `status?` | Die Ideen aus `ideen.md`: `vorhanden`, `anzahl`, je Idee `id`, `titel`, `status`, `prio`, `quelle`, `text`, `zeile`; dazu `kaputt` (Zeile und Grund) und `status_werte`. Format: `docs/FORMAT.md`, „Ideen“. |
| `notiz_vorschlaege` | `notiz`, `offen?` (bool) | Vorschläge und Kommentare zu einer Notiz mit `status` (offen, angenommen, abgelehnt, erledigt, veraltet), `anker`, `ersatz`, `grund` bzw. `text`, `zeile`, `antworten` (von `nutzer` oder `mcp`), dazu `zahlen` je Status. Siehe „Beim Schreiben helfen“. |
| `eingang_liste` | `ordner?` (z. B. `lektionen`, `knoten`, `feedback`, `applets`) | Was auf Bestätigung wartet: je Datei `pfad`, `id`, `typ`, `titel`, `erstellt`, `quelle`; Applet-Entwürfe als `typ: applet` mit Befunden. Dazu `anzahl_je_ordner`. |

Beispiel (`tools/call`):

```json
{"name": "lektionen", "arguments": {"fach": "e4", "rolle": "altaufgabe"}}
```

## Werkzeuge: Schreiben

Jedes Schreibwerkzeug nimmt `trocken` (bool): Es prüft alles und schreibt nichts, auch ohne Freigabe. Geprüft wird immer vor dem Speichern; ein Fehler heißt, dass nichts gespeichert wurde.

Inhalte schreiben an ihren Platz im Vault, sofort aktiv. Parameter: `text` (ganze Datei), `trocken?`, `aendern?`, `stand?`.

| Name | Inhalt | Ablage |
|---|---|---|
| `fach_schreiben` | Fach oder Gebiet. `prio` und `uni` setzt nur der Nutzer: Neu sind sie verboten, eine Änderung muss die Zeilen lassen, wie sie sind | `faecher/<id>-<slug>/fach.md` |
| `thema_schreiben` | Thema | `faecher/<fach>/themen/` |
| `lektion_schreiben` | Lernpfad (ohne `rolle`) | `faecher/<fach>/lektionen/` |
| `aufgabe_schreiben` | Aufgabe (`rolle: uebung` oder `altaufgabe`) | `faecher/<fach>/lektionen/` |
| `pruefung_schreiben` | Altprüfung mit Teilaufgaben, auch KI-Probeprüfung (`art: ki_probe`) | `faecher/<fach>/pruefungen/` |
| `karte_schreiben` | Karte (`art`: mc, formel, fallen) | `faecher/<fach>/karten/` |
| `notiz_schreiben` | Notiz, der Server setzt `quelle: mcp` und ergänzt in Links den Dateinamen des Ziels | `notizen/`, mit `fach` im Ordner, dessen `ordner.md` dieses Fach trägt ([Ordner](format/ordner.md)). `ordner.md` setzt nur der Nutzer. |
| `knoten_vorschlagen` | Knoten-Vorschlag, nach `knoten/` kommt nichts ohne Bestätigung | `eingang/knoten/` |
| `leseplan_schreiben` | Leseplan eines Fachs: Skript und Videos in Reihenfolge ([Leseplan](format/leseplan.md)). Je Fach genau einer. Was gelesen ist, steht in den Logs und ist hier nicht schreibbar | `faecher/<fach>/leseplan.md` |

| Name | Parameter | Wirkung |
|---|---|---|
| `bild_schreiben` | `pfad`, `svg` oder `base64`, `trocken?`, `aendern?`, `stand?` | Bild unter `anhang/`. Die Antwort nennt `pixel` und die Zeile `einbinden`. |
| `applet_schreiben` | `key`, `meta`, `code`, `trocken?`, `aendern?`, `stand?` | Applet nach `applets/<key>/`. Eine neue Fassung braucht eine höhere `version`. |
| `eingang_vorschlag` | `titel`, `text`, `typ_vorschlag?`, `bezug?` (Liste von IDs), `trocken?` | Legt `eingang/<id>-<slug>.md` an (`typ: vorschlag`, `quelle: mcp`, `erstellt`). Titel eine Zeile, höchstens 200 Zeichen; Text höchstens 64 KiB; höchstens 50 Bezüge. Eine bestehende Datei wird nie ersetzt. |
| `feedback_beantworten` | `id`, `status` (`neu`, `geplant`, `in-arbeit`, `erledigt`, `verworfen`), `antwort?`, `trocken?` | Setzt im Feedback `status` und mit Antwort auch `antwort` und `antwort_am` (jetzt). Nur diese Zeilen ändern sich, atomar; nur echte Dateien vom Typ `feedback` direkt in `eingang/feedback/`. Antwort höchstens 4000 Zeichen, mehrere Zeilen werden ein Block mit `\|`. Die App zeigt Status und Antwort unter Bau › Feedback. Format: `docs/format/feedback.md`. |
| `feedback_vorschau` | `id`, `text`, `varianten` (2–3 × {`id`, `titel`, `beschreibung?`, `html?`, `css?`, `svg?`}), `trocken?` | Hängt eine bereinigte A/B/C-Vorschau an `eingang/feedback/threads/<id>.json` an (Sanitization, Größenlimits je Variante 16 KiB / gesamt 40 KiB und atomares Schreiben im Kern). `trocken: true` prüft und bereinigt nur und gibt `sanitization` zurück. Braucht die Freigabe. |
| `feedback_rueckfrage` | `id`, `text`, `optionen?` (1–8 Kurztexte), `trocken?` | Hängt eine Rückfrage mit 1-Klick-Antwortoptionen (mindestens 1, höchstens 8) an `eingang/feedback/threads/<id>.json` an. `trocken: true` prüft nur. Braucht die Freigabe. |
| `notiz_vorschlagen` | `notiz`, `vorschlaege` (1–50 × {`anker`, `davor?`, `danach?`, `ersatz`, `grund`, `sorte?`}), `trocken?` | Vorschläge zu einer Notiz, auch einer des Nutzers; die Notiz bleibt unverändert. Siehe „Beim Schreiben helfen“. |
| `notiz_kommentieren` | `notiz`, `text`, `anker?`, `davor?`, `danach?`, `zu?`, `trocken?` | Kommentar an einer Stelle oder zur ganzen Notiz; mit `zu` eine Antwort im Verlauf eines Vorschlags oder Kommentars. |
| `idee_vorschlagen` | `titel`, `text`, `prio?` (`hoch`, `mittel`, `niedrig`), `trocken?` | Hängt an `ideen.md` eine neue Idee mit `status: vorschlag` und `quelle: mcp` an; die `id` kommt aus dem Titel (`-2`, `-3` … wenn vergeben). Ändert oder löscht nie eine bestehende Idee. Text höchstens 16 KiB, keine Zeile mit `## ` am Anfang. |
| `plot_spec_schreiben` | `projekt_pfad`, `name`, `spec`, `ausfuehren?` (Standard `true`) | Validiert eine deklarative Physik-`PlotSpec` (`lern_core::latex::plots::validiere_plot_spec`, Pflicht-Einheiten, sicherer `derived`-DAG), schreibt `plots/<name>.plot.json` atomar im Projekt und führt bei `ausfuehren: true` den deterministischen Plot-Motor aus (oder meldet sauber `runtime_fehlt`). Liefert `spec_pfad`, `pruefsiegel`, `provenance` und die generierten Makros aus `generiert/werte.tex`. Braucht die Freigabe. |
| `start_paket` | `modus?`, `max_kb?` (Standard 32, höchstens 64) | Der Anfang einer Tutor-Sitzung in einem Aufruf statt vier (TE1): unter `teile` dieselben Antworten wie `wo_bin_ich`, `heute`, `plan_lesen` und `tutor_anleitung` (dort einzeln `begleitung`, `redemenge`, `gedaechtnis`, `teile`, `profil`, `erfahrungen`), in dieser Reihenfolge der Wichtigkeit. Was nicht mehr in die Größengrenze passt, steht in `gekuerzt` mit `bytes` und dem Werkzeug (`holen`), das es ganz liefert; ein Teil wird nie mittendrin abgeschnitten. Der Tutor der App bekommt es nicht als Werkzeug: Seine Frage trägt „Heute geht es weiter bei …“ schon im Kontext. Nur lesen. |
| `tutor_anleitung` | `modus?` (`lehren`, `ueben`, `begleiten`, `quelle`, `kleinigkeiten`) | Für einen Tutor außerhalb der App: `begleitung` (Methode fürs Gespräch), `teile` (`gefuehrt-basis` und mit `modus` die Prompts dieser Sitzungsart, dieselben Texte wie in der App samt Fassungen aus `prompts/tutor/`), `profil` aus `profil/lernprofil.md` (fehlt die Datei, fehlt das Feld), `erfahrungen` (die geltenden Regeln zum Wie, `{id, regel, grund, seit}`, neben `begleitung`, nie darin, [Erfahrungen](format/erfahrungen.md)) und `modi`. Nur lesen. |
| `wo_bin_ich` | – | Wo der Nutzer gerade in der App ist, in einem Aufruf (`lern_core::wobinich`): `app` ist, was die App selbst meldet (Ansicht, bei offenem Tutor-Fenster `tutor` und dann nur dessen Inhalt; `tutor` heißt Fenster offen, zeigt es die Lektionsliste (nach „Zurück“ im Spieler), sind `lektion` und `buehne` leer; die Tutor-Seite der App meldet `tutor-seite`; PDF und Seite, Lektion und Schritt, solange Spieler oder Startseite zu sehen sind, in `buehne` das Applet, den Link oder das PDF im Tutor-Fenster, in `buehne_wartet` den Befehl, der auf sein „Zeigen“ wartet, in `applet` das sichtbare Applet mit Reglerwerten, Preset und Messgrößen (`null` bei einer zurückgehaltenen Lektion), `t` der Zeitpunkt), wenn höchstens 5 Minuten alt (`docs/format/buehne.md`); meldet die App keine oder eine andere Lektion als die offene der Sitzungen, ist `laufend` leer; ein verdecktes PDF fehlt in `app.pdf`, `app.buehne` und `app.buehne_wartet` (`pdf_verdeckt: true`), eine verdeckte Lektion in `app.buehne` und `app.buehne_wartet`; `buehne_wartet: null` bei `app.t` ab dem `t` deines Befehls heißt: gezeigt oder mit „Später“ verworfen, also nicht erneut senden; offene Lektion mit Schritt n/m, Fach, Thema, Knoten, Stufe, Dauer, letzten eigenen Eingaben, geöffneten Hinweisen und Applet (Preset, Wette); `tutor_sicht` des Schritts (`tutorsicht`): Hinweise und Lösung erst nach einem eigenen Versuch, gezählt über alle Sitzungen wie beim App-Tutor; `versuch_aus_dieser_sitzung` sagt, ob er aus der laufenden (`true`) oder nur einer früheren Sitzung (`false`) stammt. Bei zurückgehaltener Prüfung nur `verdeckt`, ohne Titel. Nach dem letzten Schritt bleibt `schritt` stehen, bis `ende` kommt. Ohne offene Lektion `weiter` wie „Heute“. Die offene Lektion sucht es in den Sitzungsdateien der letzten 2 Stunden (Änderungszeit, also auch über den Monatswechsel und frisch synchronisierte Dateien), die Versuche in allen Sitzungsdateien; sonst liest es nur die genannten Objekte, keine anderen Logs. |
| `zeige_pdf` | `quelle` (Pfad unter einem PDF-Ordner, eindeutiger Dateiname oder Quellen-ID), `seite?` | Bühne: die laufende App zeigt das PDF an der Seite im Tutor-Fenster (der erste `zeige_*` öffnet es, jeder weitere tauscht nur den Inhalt, eine Leiste zeigt den Verlauf). Er hat Vorrang: Hat er in den letzten 5 s geklickt oder getippt oder steht ungesendeter Text da, erscheint nur ein Hinweis „Claude will dir … zeigen“ (das gilt für alle `zeige_*`). Nur PDFs aus `quellen/dateien/` oder den PDF-Ordnern mit Unterordnern (`docs/format/pdf-quellen.md`); ein unbekannter Name liefert die passenden vorhandenen, ein mehrdeutiger seine Pfade. Ändert nichts im Vault, braucht keine Freigabe. Format: `docs/format/buehne.md`. Wie alle `zeige_*` antwortet es mit `gesendet` und `t`; angekommen ist es, wenn `wo_bin_ich` es mit `app.t` ab `t` meldet. |
| `zeige_lektion` | `id`, `schritt?` | Bühne: die App zeigt die Lektion im Tutor-Fenster (Spieler von „Lernen“), mit `schritt` an diesem Schritt (wie der Sprung aus dem Gehirn), aber nur, wenn keine Lektion läuft: Läuft diese schon, zeigt die App ihren Spieler, wo er steht, ohne Sprung; läuft eine andere, fragt die App. Zurückgehaltene Lektionen werden abgelehnt. |
| `zeige_applet` | `key` | Bühne: die App zeigt das Applet im Tutor-Fenster, ohne Lektion. |
| `zeige_link` | `url` (nur http/https), `titel` | Bühne: die App fragt nach und öffnet den Link dann im Browser. |
| `handschrift` | `neu_seit?` (`HH:MM` von heute oder RFC 3339) | Was der Nutzer auf dem Boox neu geschrieben hat, als **Bild** (MCP-Bildinhalt, Graustufen-PNG, lange Kante höchstens 1568 px) mit einer Zeile wie „neu seit 14:02, unterer Bereich“ (`lern_core::handschrift`). Nimmt das neueste Bildschirmfoto aus dem Ordner in `.lern/handschrift-ordner` (sonst `.lern/handschrift-eingang/`) und schneidet auf das zu, was sich seit dem zuletzt gesehenen (mit `neu_seit`: seit dem Bildschirmfoto bis zu dieser Zeit) geändert hat; ohne Basis die ganze beschriebene Seite. Nichts Neues: nur die Zeile. Mit Freigabe legt es den Ausschnitt in `.lern/handschrift/` ab (nur dieses Gerät, nicht in Git, höchstens 2 MB) und schreibt eine Zeile in `handschrift/` und die Spur; ohne Freigabe kommt das Bild trotzdem. Format und Upload-Seite: `docs/format/handschrift.md`. |
| `zeige_tafel` | `titel` mit `html` oder mit `vorlage` und `daten`, `thema?`, `knoten?`, `trocken?`; oder nur `id` | Bühne: eine Tafel, eine kleine HTML-Seite des Tutors (`lern_core::tafeln`). Neu: der Kern prüft (nichts nachladen, kein Netz, keine Inline-Handler, höchstens 512 KB; mit `vorlage` die `daten` gegen `vorlagen/<key>/schema.json`, `daten` auch als JSON-Text, ein Fehler nennt Stelle und Beispiel), schreibt `tafeln/<id>-<slug>/` mit `tafel.md`, `tafel.js` (und `daten.json`) und die Spur, dann zeigt die App sie; braucht die Freigabe. Mit `id` zeigt es eine vorhandene wieder, ohne Freigabe. Eine Tafel wird nie geändert. Format: `docs/format/tafeln.md`. |
| `tafeln` | `thema?` | Die Tafeln, die neueste zuerst: `id`, `titel`, `erstellt`, `thema`, `knoten`, `vorlage`, `ordner`; dazu `vorlagen` mit `key` und `schema` (nur die, die `lern pruefe` bestehen). Nur lesen. |
| `buehne_bild` | – | Bühne: ein PNG dessen, was der Nutzer gerade sieht (Zeichnung des sichtbaren Applets, ganze sichtbare Tafel in Fensterbreite, sonst die offene PDF-Seite), lange Kante höchstens 1568 px, als MCP-Bildinhalt nach einer Zeile, was es zeigt. Die App zeichnet es auf Anfrage (`.lern/buehne-bild/`), das Werkzeug wartet höchstens 5 s. Kein Bild ohne offene App, von einem Link, einer Lektion ohne Applet oder von Zurückgehaltenem, vor der Anfrage und nach dem Bild geprüft (`docs/format/buehne.md`). Nur fürs Aussehen; Zahlen gibt `wo_bin_ich` (`app.applet`). |
| `tutor_sitzung_eintragen` | `thema`, `zusammenfassung`, `knoten?`, `sass?`, `nicht?` (je Liste von `{text, knoten?, hilfe?}` oder Texten), `trocken?` | Trägt eine Sitzung außerhalb der App als abgeschlossene Tutor-Sitzung mit `modus: extern` in `sitzungen/` ein (nur anhängen). Geprüft im Kern: Pflichtfelder, Längen, Knoten-IDs, die es gibt. Format: `docs/format/tutor.md`, „Sitzungen außerhalb der App“. |
| `beleg_melden` | `knoten` (1 bis 3 IDs), `ergebnis` (`richtig`, `teilweise`, `falsch`), `hilfe?` (`0` bis `3` oder `vorgerechnet`), `form?` (`frage`, `schritt`, `erklaeren`), `fehler?` (`verstaendnis`, `fluechtig`), `sitzung?`, `aufgabe?` (die ID `aufgabe.id` aus `aufgabe_stellen`, ein Objekt lehnt ab; `hilfe` dann mindestens, was sie schon bekam), `trocken?` | Sofort nach jeder Frage und jedem Lösungsschritt, auch im freien Gespräch: hängt `{art:"tutor_beleg"}` an `sitzungen/` an (`lern_core::gefuehrt::beleg_melden`), zählt sofort im Lernstand mit halbem Gewicht. Ein unbekannter Knoten lehnt ab, nichts wird geschrieben, die Meldung nennt `knoten_vorschlagen`. Die Antwort nennt `sitzung` für die nächsten Belege und `beleg` für eine Rücknahme. Ein Punkt von `tutor_sitzung_eintragen` zu einem Knoten, der in den 12 Stunden davor schon gemeldet ist, zählt nicht noch einmal. Braucht die Freigabe. Format: `docs/format/tutor.md`, „Belege des Tutors“. |
| `tutor_beleg_zurueck` | `beleg`, `trocken?` | Nimmt einen eigenen Beleg zurück: hängt `{art:"tutor_beleg_zurueck", beleg}` an `sitzungen/` an (`lern_core::gefuehrt::beleg_zurueck`), gelöscht wird nichts, der Lernstand übergeht beide. Nur Belege aus `beleg_melden`; eine unbekannte oder schon zurückgenommene `beleg` lehnt ab. Spur `aktion: geaendert`. Braucht die Freigabe. Format: `docs/format/tutor.md`, „Belege des Tutors“. |
| `aufgabe_stellen` | `lektion?`, `schritt?`, `text?`, `loesung?`, `vom_tutor?`, `thema?`, `sitzung?`, `trocken?` | Stellt eine Aufgabe zum Üben, dieselbe Kernfunktion wie beim Tutor der App (`lern_core::gefuehrt::stellen`, Schema aus `lern_core::skills`): legt beim ersten Mal eine Sitzung mit `von: "werkzeug"` an und hängt `{art:"tutor_aufgabe"}` an `sitzungen/` an. Die Antwort nennt `aufgabe` und `sitzung`, nie Lösung oder Hinweise. Ein Schritt einer zurückgehaltenen Prüfung lehnt ab. Die Sitzung steht in der Sitzungsliste der App und zählt als Lernzeit. Braucht die Freigabe. Format: `docs/format/tutor.md`, „Üben mit Werkzeugen“. |
| `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen` | `aufgabe`, `versuch?`, `weiss_nicht?`, `text?` (bei `schritt_vorrechnen` Pflicht), `stufe?` (nur `hinweis_geben`), `trocken?` | Hilfe zu einer Aufgabe aus `aufgabe_stellen`, mit den Regeln von `lern_core::gefuehrt::helfen`: erst nach seinem Versuch (`versuch` oder `weiss_nicht`), Hinweise Stufe für Stufe, Vorrechnen nur solange die Lösung zu ist. Hängt die Hilfe an `sitzungen/` an; die Antwort nennt den Text und `hilfe`, was ein Beleg dazu mindestens trägt. Braucht die Freigabe. |
| `blatt_aus_pdf` | `fach` (ID oder Kürzel), `pdf` (wie bei `zeige_pdf`), `titel?`, `abgabe?`, `nummern?`, `trocken?` | Legt aus dem PDF eines Übungsblatts das Blatt im Fach an (0.8.21, T1b), über `blatt::aus_pdf` wie „Aus PDF“ in der App: Text aus dem PDF (der von pdf.js, wenn aktuell, sonst lopdf), Nummern per Code („Aufgabe 1“, „Beispiel 2“, „1.“ mit „a)“/„(a)“). Erkennt der Code keine, lehnt er ab, und Claude gibt `nummern` an. Titel ohne Angabe „Blatt 10“ aus dem Dateinamen, `link` ist das PDF. Ein PDF mit schon vorhandenem Blatt im Fach wird abgelehnt. Spur `blatt_aus_pdf`. Braucht die Freigabe. |
| `blatt_stand` | `blatt`, `nr`, `stand` (`allein`, `hilfe`, `offen`), `ansatz?` (höchstens 2000 Zeichen), `trocken?` | Nach jeder Teilaufgabe eines Blatts: hängt `{art:"blatt_stand"}` (und mit `ansatz` `{art:"blatt_ansatz"}`) an `sitzungen/` an, über `blatt::stand_vom_tutor` wie der Klick in der App, dazu `quelle: tutor`: Eine Hilfe bleibt gegen spätere Zeilen des Tutors (`allein`, `offen`); nur des Nutzers eigener Klick am Blatt korrigiert sie. `hilfe`, sobald ein Anstoß, ein Hinweis, der Ort eines Fehlers, ein Teilschritt oder die Lösung kam; gesehen zählt nie. Ein unbekanntes Blatt oder eine unbekannte `nr` nennt die vorhandenen; zurückgehaltene Blätter gibt es hier nicht. Braucht die Freigabe. |
| `brett_lesen` | `brett?`, `lektion?`, `thema?` | Das Whiteboard der Stunde kurz (`lern_core::bretter::kurz`, kompaktes JSON, für ein Brett mit 15 Elementen unter 2000 Zeichen): je Element `id`, `art`, `lage` `[x, y, b, h]` in Brett-Einheiten (wie die App es zeigt, sonst aus der Länge geschätzt), `kurz` (die ersten 20 Zeichen, was der Nutzer selbst gelegt hat ganz), `schritt` und `wer: ich`, wenn der Nutzer es gelegt hat, dazu wie es liegt `zeilen` (`rechnung`, `tabelle`), `funktionen`, `variable`, `regler`, `feld` (`graph`, `dreid`) und des Nutzers Striche als ein Eintrag (`anzahl`, `lage`; sie gehen als Bild an den Tutor); dazu `schritte`, `verbindungen`, `antworten` (was der Nutzer bei einer `frage` gewählt hat) und `farben` (je Farbe in Gebrauch das erste Element, das sie trägt). `belegt` und `frei` gibt es seit 0.7 nicht mehr: Den Platz bestimmt der Kern. Welches Brett: wie bei `brett_lege`; gibt es noch keins, sagt die Antwort das. Ein Brett einer zurückgehaltenen Lektion wird abgelehnt. Format: `docs/format/bretter.md`, „Der Tutor am Brett“. |
| `brett_lege` | `brett?`, `lektion?`, `thema?`, `schritt?`, `satz?`, `elemente?`, `verbinde?`, `aendere?`, `weg?`, `vier_felder?`, `trocken?` | Ein ganzer Schritt aufs Brett in einem Aufruf, alles oder nichts (`lern_core::bretter::anhaengen_alle`): je Eintrag eine Log-Zeile mit `wer: tutor`, in der Reihenfolge `aendere` (`{id, felder}`), `weg` (IDs), `elemente` (die `id` vergibt immer der Server, eine mitgeschickte wird ersetzt; seit 0.7 ohne `x`/`y`: der Kern legt sie, am Element stehen höchstens `neben`, `unter` oder `an`, siehe `docs/format/bretter.md`, „Platz“; alle mit `schritt`, `satz` nur beim ersten und seit 0.7 sprechbar, also ohne `$ \ ^ _ { }`), `verbinde` (`{von, nach, text?, seite?}`, `von` und `nach` als ID oder Nummer eines Elements dieses Aufrufs, `1` ist das erste; `seite` = `oben`, `rechts`, `unten` oder `links`: der Punkt der Zielkachel, an dem der Pfeil einrastet, ohne: automatisch). Höchstens 50 je Aufruf. Ohne `brett` das Brett der Stunde, angelegt, wenn es fehlt (Regel unten in `docs/format/bretter.md`). Der Kern prüft jedes Ereignis gegen den Stand; seine Meldung geht wörtlich zurück, mit der Nummer des Ereignisses, und dann ist nichts geschrieben, auch kein leeres Brett. Elemente und Verbindungen mit `wer: ich` (von der Nutzer) ändert oder entfernt der Tutor nicht, der Kern lehnt das ab; verbinden geht. Die Antwort nennt `brett`, `neu` und die neuen IDs, dazu `didaktik` (0.8.55, D2, `lern_core::bretter::felder`): nur Hinweise, wenn ein Zug mehr als 2 neue Elemente legt oder ein Label mehr als 15 Wörter außerhalb der Formeln hat; gespeichert ist trotzdem (`brett_block` ebenso). `vier_felder: true` legt zuerst die vier Kästen „Feld A“ bis „Feld D“ (Gegeben & Annahmen, Skizze & Wirkmodell, Schritte & Gleichungen, Grenzfall & Fazit) 2 × 2, als Nummern 1–4; `feld: "B"` an einem Element legt es in den letzten so betitelten Kasten, unter den Titel und unter das, was schon darin liegt. Spur mit Ordner und ID des Bretts, auch bei einem neuen. Braucht die Freigabe. |
| `einstufung_fragen` | `thema` | Einstufung vor dem Lernen eines Themas (`lern_core::einstufung`, dieselbe Funktion wie in der App): höchstens 2 Fragen je Knoten aus vorhandenen Karten und Aufgaben, nie aus zurückgehaltenen Prüfungen. Je Frage `id`, `knoten`, `frage`, `optionen`/`richtig` bei Multiple Choice, `eingabe: true` bei Zahl oder Formel und `antwort` (erst nach dem Versuch zeigen), dazu `ohne_frage`. Format: `docs/format/einstufung.md`. |
| `einstufung_auswerten` | `thema`, `antworten` (Liste von `{frage, einschaetzung?, gewaehlt?, eingabe?}`), `trocken?` | Wertet im Kern aus (Multiple Choice und die getippte `eingabe` bei Zahl oder Formel prüft der Kern, sonst die eigene Einschätzung `gekonnt`/`unsicher`/`fehlt`) und hängt je Knoten `{art:"einstufung"}` an `fortschritt/` an. Antwort: je Knoten das Ergebnis und `empfehlung` mit `lernpfade`, `ueberspringen` (nur Pfade, deren Knoten alle eingestuft und gekonnt sind), `grundlagen`. Zählt im Lernstand, ändert keine Stufe und keine Karte. Braucht die Freigabe. |
| `plan_vorschlagen` | `plan`, `grund?`, `bedacht?`, `nachteile?`, `hinweis?`, `trocken?` | Legt einen Plan an oder ändert ihn, nur als Vorschlag (0.8.20, T1, `lern_core::plan::vorschlagen`): `plan` ist der ganze Plan nachher in der Form von `plan_lesen`; ein neuer Plan und neue Posten kommen ohne `id`, der Server vergibt sie. Der Kern prüft alles wie `lern pruefe`. Hängt `{art:"plan_vorschlag"}` mit `quelle: bruecke` an `journal/` an und gibt den `vergleich` vorher/nachher zurück; `plaene/` ändert sich erst mit „Übernehmen“ in der App. Spur `pfad: journal`. Braucht die Freigabe. |
| `todo_anlegen` | `text`, `bis?`, `fach?`, `trocken?` | Eine Frist (mit `bis` als `JJJJ-MM-TT`, wahlweise eines Fachs) oder ein To-do auf Home (0.8.20, T1, `lern_core::todo::frist_anlegen`, `quelle: tutor`). Spur `pfad: journal`. Braucht die Freigabe. Format: `docs/format/todos.md`. |
| `fach_pausieren` | `fach`, `pausiert` (bool), `tag?`, `trocken?` | Pausiert ein Fach (`true`) oder setzt es fort (`false`) über `fach_pausiert` / `fach_fortgesetzt` in `journal/` (`quelle: bruecke`, `lern_core::pause`; 0.8.20, T2). Ändert `fach.md` nicht; zweimal derselbe Stand schreibt nichts. Spur `pfad: journal`. Braucht die Freigabe. Format: `docs/format/plan.md`. |
| `karte_vorlesen` | `sitzung?`, `beenden?`, `trocken?` | Karten freihändig (`lern_core::karten::stimme`, `docs/format/karten.md`, „Karten per Stimme“): die nächste fällige Karte der heutigen Runde, die sich sprechen lässt (ohne Formel, Auswahl, Lücke): `karte` mit `frage`, `auftrag`, `antwort` (nur für den Tutor), dazu `sitzung`, `uebrig`, `am_bildschirm`. Eine Karte je Runde einmal. Öffnet die Runde (`wiederholen_start`) erst, wenn eine Karte da ist; `beenden: true` schließt sie und nennt `wirkung`. `trocken` schaut nur. Eine geschlossene Runde nimmt nichts mehr an. Spur (`pfad: reviews`, Aktion `start` oder `ende`) nur, wenn wirklich geöffnet oder geschlossen wird. Braucht die Freigabe. |
| `karte_bewerten` | `sitzung`, `karte`, `note` (1 bis 4), `trocken?` | Bewertet die vorgelesene Karte als normales `review` in `reviews/` (FSRS und Tageslimit rechnet der Kern). Nur sprechbare Karten der heutigen Runde, jede einmal je `sitzung`; sonst Fehler und nichts geschrieben. Spur mit der Karten-ID. Braucht die Freigabe; `trocken` prüft nur. |
| `lektionen_archivieren` | `fach?` / `thema?` / `lektionen?` (genau eines), `archiviert?` (Standard `true`), `trocken?` | Archiviert die Lektionen oder holt sie zurück (`archiviert: false`) über `lektion_archiviert` / `lektion_zurueckgeholt` in `journal/` (`quelle: bruecke`, `lern_core::archiv`; 0.8.22). Nichts wird gelöscht; archivierte Lektionen fehlen in `lektionen`, Heute, Plan und `lage`, ein Import holt sie nicht zurück. Antwort: die geänderten Lektionen. Spur `pfad: journal`. Braucht die Freigabe. Format: `docs/format/archiv.md`. |
| `aufsparen_vorschlagen` | `fach`, `pruefungen` (IDs), `grund?`, `trocken?` | Schlägt vor, eine oder mehrere offene Altprüfungen eines Fachs aufzusparen (`{art:"aufsparen_vorschlag"}` in `journal/`, `quelle: bruecke`, `lern_core::fachformat::aufsparen_vorschlagen`; 0.8.20, T2). Ändert keine Prüfungsdatei; erst die Bestätigung in der App setzt `unberuehrt: true`. Spur `pfad: journal`. Braucht die Freigabe. Format: `docs/format/fach.md`. |
| `zuruecksetzen_vorschlagen` | `grund`, `fach?`, `vor?` (JJJJ-MM-TT), `verlauf?`, `trocken?` | Schlägt vor, den Lernstand zurückzusetzen (`{art:"zuruecksetzen_vorschlag"}` in `journal/`, `quelle: bruecke`). Ändert nichts; der Nutzer sieht die Zahlen in Einstellungen › Lernen und entscheidet dort. Ein Werkzeug, das selbst zurücksetzt, gibt es nicht (siehe [Lernstand zurücksetzen](format/zuruecksetzen.md)). |
| `anleitung_aendern` | `regel`, `grund`, `ersetzt?`, `trocken?` | Hängt eine Erfahrung an `erfahrungen/` an (nur anhängen, `lern_core::gefuehrt::erfahrungen`): eine Regel zum Wie (Werkzeuge, Reihenfolge, Ton) mit ihrem Anlass in `grund`, mit `ersetzt` als Ersatz einer geltenden. Höchstens 15 Regeln, `regel` und `grund` je höchstens 500 Zeichen. Nur nach seinem „besser“ oder auf seinen ausdrücklichen Wunsch. Kernbegriffe nennen darf sie, nie gegen eine Lernregel des Kerns gehen (eigener Versuch zuerst, Hilfeleiter, Frage am Ende, Mitlesen ist nicht Eingreifen, ehrlicher `blatt_stand`). Abgewiesen werden nur offensichtliche Muster in `regel` und `grund` (kleine Wortpaare wie „Lösung … sofort“), die Meldung nennt Kernregel und Muster; was durchkommt, ist damit nicht erlaubt. `tutor_anleitung` liefert sie danach unter `erfahrungen`. Spur `pfad: erfahrungen`, `aktion: neu`. Braucht die Freigabe. Format: `docs/format/erfahrungen.md`. |
| `anleitung_zurueck` | `id?`, `trocken?` | Nimmt eine Erfahrung zurück, ohne `id` die zuletzt angelegte geltende („schlechter“ = letzte Änderung zurück); hatte sie eine andere ersetzt, gilt die alte wieder. Hängt `{art:"erfahrung_zurueck"}` an, gelöscht wird nichts. Spur `aktion: geaendert`. Braucht die Freigabe. |

| Name | Parameter | Liefert |
|---|---|---|
| `schreibspur` (nur lesen) | `anzahl?` (1–200, Standard 20) | Jede Schreibaktion mit Zeit, Gerät, Werkzeug, Client, Datei, `stand` davor und danach, die jüngste zuerst. Format: `docs/format/bruecke.md`. |

### Ändern

Nichts wird still überschrieben. Gibt es die `id` (oder den `key`, den Bildpfad) schon, ist das ein Fehler, der den aktuellen `stand` nennt. Geändert wird so:

1. Text mit `lies` holen; die Antwort nennt `stand`. Auch jede Schreibantwort nennt ihn.
2. Den ganzen Text ändern, `id` drinlassen.
3. Mit `aendern: true` und `stand` schicken.

Stimmt der `stand` nicht, hat sich die Datei geändert, und es wird abgelehnt. Die alte Fassung landet in `papierkorb/mcp/`, die Antwort nennt sie unter `vorher`. `fach` und der Dateiname bleiben; fehlt nach der Änderung eine Schritt-ID einer Lektion, gibt es eine Warnung.

**Rückweg zu Main:** der Nutzer schreibt Feedback in der App, Main liest es mit `feedback_liste` (und `lies`), plant und antwortet mit `feedback_beantworten`; die Antwort erscheint in der App. Ideen, auch aus Feedback, sammelt `ideen.md`; jede KI liest sie mit `ideen_liste`, eigene Ideen schlägt sie mit `idee_vorschlagen` vor. `bauanleitung` nennt beides im Feld `rueckweg`.

## Beim Schreiben helfen

Claude (etwa in claude.ai) hilft der Nutzer beim wissenschaftlichen Schreiben seiner Notizen: korrigieren, kommentieren, „hier würde ich es anders machen“. **Die Notiz ändert sich dabei nie.** Vorschläge und Kommentare landen als Ereignisse in `notizen-vorschlaege/` ([Format](format/notiz-vorschlaege.md)); die App zeigt sie neben der Notiz, im Text das Original durchgestrichen und den Ersatz daneben, und erst des Nutzers „Annehmen“ ändert den Text. Das gilt für jede Notiz, auch für die des Nutzers, die `notiz_schreiben` nicht ändern darf.

Regeln, Beispiel und typische Fehler: `bauanleitung` mit `art: notiz_vorschlag`.

- **Anker:** der genaue Originaltext aus `lies` (Markdown, Formeln mit `$` und denselben Leerzeichen), mindestens 3 Zeichen, genau einmal in der Notiz; sonst `davor`/`danach` mit den Zeichen direkt daneben. Ein Anker, der nicht passt, lehnt den ganzen Aufruf ab, der Befund sagt warum und wie es richtig geht.
- **Ersatz:** nur, was an die Stelle des Ankers tritt; leer löscht. Gleich viele `$` (gerade/ungerade) wie im Anker. Ändert er von einem langen Anker nur wenig, gibt es einen Hinweis: kürzerer Anker.
- **Grund:** ein Satz, warum. **Sorte:** `korrektur` (Standard), `stil`, `inhalt`, `frage`.
- **Rückweg:** `notiz_vorschlaege` zeigt, was angenommen, abgelehnt oder veraltet ist, und des Nutzers Antworten; `notiz_kommentieren` mit `zu` antwortet darauf.

Beispielablauf in claude.ai:

1. der Nutzer: „Lies meine Notiz zum Bloch-Theorem und hilf mir, sie wissenschaftlicher zu formulieren.“
2. `suche` „Bloch“ → ID der Notiz; `lies` mit der ID → Text; `notiz_vorschlaege` → was schon offen oder abgelehnt ist.
3. `notiz_vorschlagen` mit `trocken: true`:
   ```json
   {"notiz": "01JC…", "trocken": true, "vorschlaege": [
     {"anker": "die Welle ist periodisch", "ersatz": "die Wellenfunktion ist bis auf einen Phasenfaktor gitterperiodisch", "grund": "Periodisch ist nur |ψ|², ψ selbst bekommt die Phase e^{ik·R}.", "sorte": "inhalt"},
     {"anker": "$\\psi(r+R)=\\psi(r)$", "ersatz": "$\\psi(\\vec r+\\vec R)=e^{i\\vec k\\cdot\\vec R}\\psi(\\vec r)$", "grund": "Die Formel muss zum Satz passen.", "sorte": "korrektur"}
   ]}
   ```
   Befunde beheben (z. B. „`anker` kommt 2-mal vor“ → `davor` ergänzen), bis `bereit: true`.
4. Ohne `trocken` schicken; dazu `notiz_kommentieren` für Anmerkungen ohne Änderung („Hier fehlt, woraus das folgt“).
5. Claude sagt der Nutzer: Die Vorschläge warten in der App neben der Notiz. Dort nimmt er an, lehnt ab oder antwortet.
6. Später: `notiz_vorschlaege` → angenommen/abgelehnt und Antworten; auf eine Rückfrage `notiz_kommentieren` mit `zu`.

## Bauen über MCP

Jede KI baut Inhalte auf demselben Weg: **`bauanleitung` → `trocken: true` → Befunde beheben → speichern.** Die Prompts unten führen genau durch diese Reihenfolge.

Lernpfad, Aufgabe, Altprüfung und Applet gibt es auf zwei Wegen: mit `…_schreiben` direkt an ihren Platz, oder mit `…_entwurf` in den Eingang, wo sie der Nutzer bestätigt.

| Was | Anleitung (`art`) | Direkt | Entwurf | Prüfen ohne Speichern | Entwurf liegt in | Nach Bestätigung |
|---|---|---|---|---|---|---|
| Lernpfad (Lektion ohne `rolle`) | `lernpfad` | `lektion_schreiben` | `lektion_entwurf` | `lektion_pruefen` | `eingang/lektionen/` | `faecher/<fach>/lektionen/` |
| Aufgabe (`rolle: uebung` oder `altaufgabe`) | `aufgabe` | `aufgabe_schreiben` | `aufgabe_entwurf` | `lektion_pruefen` (art `aufgabe`) | `eingang/lektionen/` | `faecher/<fach>/lektionen/` |
| Altprüfung | `pruefung` | `pruefung_schreiben` | `pruefung_entwurf` | `pruefung_pruefen` | `eingang/pruefungen/` | `faecher/<fach>/pruefungen/` |
| KI-Probeprüfung | `ki_probe` | `pruefung_schreiben` | `pruefung_entwurf` | `pruefung_pruefen` | `eingang/pruefungen/` | `faecher/<fach>/pruefungen/` |
| Applet | `applet` | `applet_schreiben` | `applet_entwurf` | `applet_pruefen` | `eingang/applets/<key>/` | `applets/<key>/` |

Fach, Thema, Karte, Notiz, Knoten, Bild und Leseplan prüfen mit `trocken: true` am jeweiligen Werkzeug. Bestätigen heißt übernehmen = verschieben (siehe `docs/FORMAT.md`, „Entwürfe“). Knoten-Vorschläge bestätigt oder lehnt der Nutzer in der App ab, in der Ansicht „Eingang“, die Kernaussage formuliert er dabei selbst (`docs/format/eingang.md`). Andere Entwürfe liest die App noch nicht. Lektionen und Notizen nennen nur bestätigte Knoten; ein Knoten-Vorschlag ist erst nach dem Übernehmen nutzbar, für weitere Vorschläge gilt er schon als bekannt. Beim Übernehmen behält er seine `id`.

Keine Uni-Pflicht: Ein Fach braucht nur `titel`. `datum`, `ects`, `prof`, Altprüfungen und Noten gibt es nur, wenn es sie gibt.

### `bauanleitung`

| Parameter | |
|---|---|
| `art?` | `fach`, `thema`, `lernpfad`, `aufgabe`, `pruefung`, `ki_probe`, `karte`, `notiz`, `knoten`, `bild`, `applet` oder `leseplan`; `notiz_vorschlag` für Vorschläge und Kommentare zu einer Notiz. Ohne: die Übersicht. |
| `fach?` | ID oder Kürzel; das Vorbild kommt dann zuerst aus diesem Fach, `ablage.nach_bestaetigung` nennt den echten Ordner |

Die **Übersicht** nennt `schreiben_erlaubt`, `inhaltsarten` (je `art`, `was`, `schreiben`, `entwurf`, `ablage`), `reihenfolge`, `ablauf`, `neu_oder_aendern`, `keine_uni_pflicht`, `grenzen`, `nicht_schreibbar`, `dem_nutzer_vorbehalten` und `beim_schreiben_helfen`.

Mit `art` antwortet sie als JSON: `was`, `ablage`, `werkzeuge`, `ablauf` (5 Schritte), `rueckweg` (wo Ideen und Feedback stehen), `frontmatter` (`pflicht`, `empfohlen` oder `optional`, `nicht_setzen`), Blöcke und Regeln, `ids`, `haeufige_fehler`, `geruest` (Gerüst zum Ausfüllen), `beispiel`, `vorbild`, `grenzen` und `aendern`.

**`beispiel`** kommt aus `docs/beispiel/vault` und ist in den Server eingebaut; jede KI bekommt es ohne Zugriff aufs Repo. Ein Test schickt jedes Beispiel durch die echte Prüfung.

**`vorbild`** kommt immer aus dem Vault des Nutzers, nie aus dem Code:
- `lernpfad`: eine Lektion ohne `rolle` mit `vorbild: true`, sonst die jüngste (nach ID) ohne Fehler in der Kern-Prüfung.
- `aufgabe`: dasselbe unter den Lektionen mit `rolle`.
- `pruefung`: eine Prüfung mit `vorbild: true`, sonst die jüngste nach Datum. Prüfungen mit `unberuehrt: true` und KI-Probeprüfungen sind nie Vorbild.
- `applet`: ein gültiges Applet mit `applet.js` und `"vorbild": true` in `meta.json`, sonst das zuletzt geänderte.
- Mit `fach` wird zuerst in diesem Fach gesucht, dann im ganzen Vault. Ohne passenden Inhalt, und bei den übrigen Arten, steht in `vorbild` nur ein `hinweis`.

`vorbild` ist ein optionales Feld (bool) im Frontmatter bzw. in `meta.json`; nur der Nutzer setzt es (`docs/FORMAT.md`, „Typen“).

### Entwürfe

| Name | Parameter | Wirkung |
|---|---|---|
| `lektion_entwurf` | `text` (ganze Datei), `trocken?`, `aendern?`, `stand?` | Lernpfad nach `eingang/lektionen/`. Eine `rolle` ist hier ein Fehler. |
| `aufgabe_entwurf` | wie oben | Aufgabe nach `eingang/lektionen/`. `rolle: uebung` oder `rolle: altaufgabe` ist Pflicht. |
| `pruefung_entwurf` | wie oben | Altprüfung nach `eingang/pruefungen/`. |
| `applet_entwurf` | `key`, `meta` (JSON-Objekt oder JSON-Text), `code` (applet.js), `trocken?`, `aendern?`, `stand?` | Applet nach `eingang/applets/<key>/`; `meta.json` schreibt der Server formatiert mit sortierten Schlüsseln. |

Regeln für alle Schreibaktionen mit Text:
- **`id`:** Fehlt sie, vergibt der Server eine neue ULID und setzt sie als zweite Zeile ein. Gehört die `id` schon zu etwas an anderer Stelle, wird abgelehnt: Ein Entwurf ersetzt nie ein bestehendes Objekt. Ein Applet, das es unter `applets/` schon gibt, braucht eine höhere `version`.
- **Abgelehnt ohne Schreiben:** kein Frontmatter, falscher `typ`, ungültige `id`, zu groß, jeder Befund mit `schwere: fehler`. Die Antwort ist dann `isError`, bei Befunden mit demselben JSON und `gespeichert: false`.
- **Pflicht bei Lektionen und KI-Probeprüfungen:** `ki: ungeprueft`, auch bei einer Änderung. Eine KI-Probeprüfung bleibt `art: ki_probe`.
- **Warnungen sperren nichts,** sie stehen in der Antwort.
- Zeilenenden werden LF, ein BOM fällt weg, am Ende steht ein Zeilenumbruch.

Antwort (gekürzt):

```json
{
  "art": "aufgabe",
  "id": "01JC8Z5Q6V3T9X0M2K4N7R8S1A",
  "datei": "eingang/lektionen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-uebung.md",
  "ablage": "eingang",
  "gespeichert": true,
  "trocken": false,
  "aktion": "neu",
  "ersetzt": false,
  "stand": "9f1c2d3e4a5b6c7d",
  "ziel_nach_bestaetigung": "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen/",
  "fehler": 0,
  "warnungen": 1,
  "bereit": true,
  "befunde": [
    {
      "datei": "eingang/lektionen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-uebung.md",
      "zeile": 21,
      "schwere": "warnung",
      "regel": "lektion.hinweise",
      "abschnitt": "FORMAT.md › Lektionen › Blöcke › hinweise",
      "text": "`:::hinweise` hat 4 Stufen, vorgesehen sind 1 bis 3",
      "beispiel": ":::hinweise\n1. Anstoß\n2. Konkreter\n3. Kurz vor der Lösung\n:::"
    }
  ],
  "naechster_schritt": "Fertig. Der Entwurf liegt im Eingang …"
}
```

**Jeder Befund** nennt `datei` (bei einer Prüfung ohne Datei `<text>`), `zeile` (ab 1, das Frontmatter zählt mit), `schwere` (`fehler` oder `warnung`), `regel` (stabile Kennung), `abschnitt` in `docs/FORMAT.md`, den `text` und ein `beispiel` der richtigen Form. Regel-Kennungen: `lektion.frontmatter`, `lektion.rolle`, `lektion.herkunft`, `lektion.ki`, `lektion.dateiname`, `lektion.schritt`, `lektion.container`, `lektion.yaml`, `lektion.yaml_ohne_latex`, `lektion.szene`, `lektion.wette`, `lektion.frage`, `lektion.antwort`, `lektion.fehlbilder`, `lektion.tor`, `lektion.hinweise`, `lektion.loesung`, `lektion.kontrolle`, `lektion.kernaussage`, `lektion.verweis`, `lektion.applet`, `lektion.ort`, `lektion.begriff` (Warnung, siehe `docs/format/voraussetzungen.md`), `lektion.notation` (Warnung, siehe `docs/format/leseplan.md` › Notation), `lektion`, `pruefung.frontmatter`, `pruefung.teilaufgabe`, `pruefung.unberuehrt`, `pruefung.ki_probe`, `vorbild`, `fach`, `thema`, `karte`, `notiz`, `knoten`, `bild`, `leseplan`, `applet.meta`, `applet.key`, `applet.version`, `applet.parameter`, `applet.presets`, `applet.messgroessen`, `applet.gruppen`, `applet.code`, `applet.sandbox`.

### Prüfen

| Name | Parameter | Prüft |
|---|---|---|
| `lektion_pruefen` | genau eines von `text`, `pfad`, `id`; dazu `art?` (`lernpfad` oder `aufgabe`) | Die Kern-Prüfung (`lern_core::lektion`, dieselbe wie `lern pruefe`) mit Verweisen auf Fach, Thema, Knoten und Applet. Für Text und Entwürfe zusätzlich die Entwurfsregeln (`rolle`, `herkunft`, `ki: ungeprueft`, `thema`, Dateiname). Eine bestätigte Lektion bekommt die volle Kern-Prüfung samt Ort und die Regel zu `rolle`; `herkunft` aus einem Import ist dort kein Fehler. Per `id` und `pfad` werden nur Dateien mit `typ: lektion` geprüft. |
| `pruefung_pruefen` | genau eines von `text`, `pfad`, `id` | Alle Felder aus `docs/FORMAT.md` („pruefung“) mit Zeilen, Verweise auf Fach, Themen und Hauptknoten, Summe der Punkte gegen `max`; zum Schluss der Kern-Parser. `herkunft: lernzentrale:` ist nur im Entwurf ein Fehler. Eine `unberuehrt`-Prüfung wird nicht geöffnet, per `id` und `pfad` nur Dateien mit `typ: pruefung`. |
| `applet_pruefen` | `key` und `entwurf?` (Standard: zuerst `eingang/applets/<key>/`, mit `false` `applets/<key>/`), oder `meta` und `code` zusammen | `meta.json` mit der Kern-Prüfung, `version` gegen ein vorhandenes Applet, `applet.js` statisch: genau ein `Kit.start` (oder das Protokoll von Hand), eine Funktion je Messgröße, nichts, was der abgeschottete Rahmen sperrt (Netz, Speicher, `eval`, Worker). Symbolische Links (Ordner oder Dateien) werden weder gelesen noch ersetzt. |

Mit `text` (bzw. `meta` und `code`) wird nichts gespeichert; eine fehlende `id` ist dabei kein Fehler. Den Laufzeit-Selbsttest eines Applets (`bereit` in 3 s, ein `wert` je Messgröße nach `init` und nach jedem Preset) kann der Server nicht ausführen, weil er kein JavaScript hat; ihn macht die App, sobald das Applet übernommen ist. Das steht auch im Feld `selbsttest` der Antwort.

## Prompts

`prompts/list` liefert fünf Prompts. Alle Argumente sind optional; fehlt eines, fragt die KI nach oder wählt mit den Lese-Werkzeugen.

| Name | Titel | Argumente | Ablauf |
|---|---|---|---|
| `lernpfad_bauen` | Lernpfad bauen | `fach`, `thema`, `wunsch` | `bauanleitung` (lernpfad) → `abdeckung` (was fehlt) → IDs mit `faecher`, `objekte`, `applets_liste`, `lektionen` → Material mit `suche`/`lies`, Notation aus dem Skript des aktuellen Prüfers, Abschnitt als Quelle → `lektion_entwurf` → nachbessern, bis `bereit`, und nur dann gespeichert. |
| `aufgabe_aus_altpruefung` | Aufgabe aus Altprüfung übernehmen | `pruefung`, `teilaufgabe` | `pruefung_lesen` (Abbruch bei `unberuehrt`) → `bauanleitung` (aufgabe) → Dublette mit `lektionen` prüfen → `aufgabe_entwurf` mit `rolle: altaufgabe`, `thema` aus der Teilaufgabe → nachbessern. |
| `altpruefung_erfassen` | Altprüfung erfassen | `fach`, `quelle` | `bauanleitung` (pruefung) → Dublette mit `pruefungen` prüfen → Thema-IDs aus `faecher` → `pruefung_entwurf` → nachbessern. |
| `tutor_begleitung` | Tutor-Begleitung | `fach`, `thema` | Lernstunde: die Regeln aus `crates/lern-core/src/skills/lernstunde.md` und die Abfolgen `uebungsblatt.md` und `probepruefung.md` (dieselben wie im freien Chat der App), dann `wo_bin_ich` → `heute` → `status` → `lernstand` → `tutor_anleitung` → Material mit `suche`/`lies` → zeigen in der App, wo es ein Werkzeug dafür gibt, sonst die Stelle nennen → Boox-Handschrift aus Drive → Modi der Stunde (Fragen, Üben, mitgebrachte Aufgabe, Selbsterklären) → am Ende seine Zusammenfassung mit Stand, höchstens 3 Karten nur bei Bedarf für RemNote (nicht `karte_schreiben`), `notiz_vorschlagen`, einmal `tutor_sitzung_eintragen` und `idee_vorschlagen`. |
| `status_besprechen` | Status besprechen | – | `status` → `heute` → `lernstand` → `lage` → `wiederholen` → `lektionen` (`bearbeitung`, `stufe_erreicht`) → `ausblick` → zwei, drei Sätze, was steht, die wichtigste Lücke, ein nächster Schritt. |

Beispiel (`prompts/get`):

```json
{"name": "aufgabe_aus_altpruefung", "arguments": {"pruefung": "01M61H2E0000000000000000P1", "teilaufgabe": "2b"}}
```

In Clients ohne Prompt-Unterstützung genügt der Satz „Rufe zuerst `bauanleitung` ohne Angaben auf, dann mit art …, und folge dem Feld `ablauf`.“ Dieselbe Reihenfolge steht auch in den Server-Hinweisen (`instructions`).

**TE3, Zwischenspeicher und Kürzen:** `lernstand`, `wiederholen` und `heute` rechnen weiter aus den Logs, die Brücke behält aber das fertige Ergebnis im Speicher (nie in einer Datei), solange sich in den Dateien des Vaults nichts ändert (`lern_core::vault_stand`: Pfad, Größe, Schreibzeit; versteckte Ordner zählen nicht) und höchstens 60 Sekunden. Ein fehlgeschlagener Aufruf bleibt nicht liegen. `faecher` nennt je Fach nur die ersten 8 Themen und die Zahl der übrigen als `weitere_themen`; `fach` liefert ein Fach ganz, `alle: true` alle. `sitzungen` liefert ohne `anzahl` die jüngsten 20 Ereignisse.
