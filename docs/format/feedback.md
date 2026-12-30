# Feedback: Art, Screenshot, eigene Bilder, Markierungen, Debug

Ergänzt den Typ `feedback` aus `docs/FORMAT.md` **additiv**: Alle Felder hier sind optional, ältere Dateien bleiben gültig, `schema` bleibt 1. Ziel: Aus jedem Feedback kann die Leitung (Claude) ohne Rückfrage eine Aufgabe machen.

## Dateien
Pro Feedback:
- `eingang/feedback/<id>-<slug>.md`: das Feedback wie bisher.
- `eingang/feedback/bilder/<id>.png` (optional): Screenshot des App-Fensters ohne Feedback-Dialog, Feedback-Symbol und Markier-Ebene. Aufgenommen wird beim Senden (seit 0.8.11). Rahmen und nummerierte Nadeln der Markierungen sind eingezeichnet.
- `eingang/feedback/bilder/<id>-roh.png` (optional, nur mit eingezeichneten Markierungen): derselbe Screenshot ohne Einzeichnungen.
- `eingang/feedback/bilder/<id>-anhang-<n>.<endung>` (optional, seit 2. 11.): eigene Bilder des Lernenden, zum Beispiel ein Vorbild aus einem anderen Programm, siehe „Eigene Bilder“.

**Bilder kommen nicht ins Vault-Git** (Regel 9 in `FORMAT.md`, Entscheidung der Leitung vom 29. 10.). Bevor der Kern das erste Bild schreibt, sorgt er dafür, dass die `.gitignore` des Vaults die Zeile `eingang/feedback/bilder/` enthält (`lern_core::feedback::sichere_ignore`). Das ist idempotent und atomar: Fehlt die Datei, wird sie angelegt, sonst wird die Zeile angehängt, andere Zeilen bleiben unverändert. Eine Variante mit `/` am Anfang oder ohne `/` am Ende zählt als vorhanden. Lässt sich die `.gitignore` nicht schreiben, wird kein Bild gespeichert. Die Bilder bleiben also auf dem Gerät, das sie aufgenommen hat. Fehlt ein Bild, auf das `screenshot` zeigt (anderes Gerät, Cloud-Leitung), ist das **kein Fehler**: `markierungen` (mit `rahmen` und `ziel`) und der Abschnitt „Debug“ stehen in der Markdown-Datei, und die synchronisiert.

Die Bilder werden zuerst geschrieben, die Markdown-Datei zuletzt, alle atomar (`write_atomic`). Damit nennt eine Datei auf dem eigenen Gerät nie ein Bild, das fehlt. Scheitert die Markdown-Datei, werden die Bilder wieder entfernt. Ein PNG ist höchstens 400 KiB groß und 1280 px breit (`lern_core::feedback::pruefe_png`). Die App skaliert vorher: Breite höchstens 1280 px, bei Bedarf in Schritten von 25 % kleiner, bis das Bild unter 400 KB liegt. Ein abgelehntes Bild kostet nie das Feedback: Der Text wird ohne Bild gespeichert, der Grund steht in `screenshot_hinweis`.

## Frontmatter (zusätzlich)
| Feld | Inhalt |
|---|---|
| `art` | `fehler`, `wunsch`, `aussehen` oder `inhalt` (Lernstoff falsch/unklar). Fehlt, wenn nichts gewählt wurde. |
| `screenshot` | Pfad des PNG relativ zu `eingang/feedback/`, z. B. `bilder/01JD….png`. Kann auf anderen Geräten fehlen. |
| `screenshot_roh` | Pfad des Originals ohne Einzeichnungen, `bilder/<id>-roh.png` |
| `screenshot_hinweis` | Was das Bild nicht zeigt oder warum es fehlt, ein bis zwei Sätze |
| `anhaenge` | Liste der eigenen Bilder, Pfade wie bei `screenshot`, z. B. `bilder/01JD…-anhang-1.jpg`. Kann auf anderen Geräten fehlen. Seit 2. 11. |
| `anhaenge_hinweis` | Warum ein eigenes Bild fehlt, je ein Satz. Seit 2. 11. |
| `fenster` | Fenstergröße in CSS-Pixeln, `1280x800` |
| `darstellung` | Thema, z. B. `dunkel` (bis 0.8.10 mit Farbwelt: `dunkel graphit`) |
| `betriebssystem` | von der Tauri-Hülle, nicht von der Seite: `windows x86_64` |
| `markierungen` | Liste, siehe unten |
| `status` | Stand bei der Leitung: `neu`, `geplant`, `in-arbeit`, `erledigt` oder `verworfen`. Fehlt er (oder ist er unbekannt), gilt `neu`. Seit 30. 10. |
| `antwort` | Antwort der Leitung an den Lernenden, freier Text (gern als YAML-Block mit `\|`). Seit 30. 10. |
| `antwort_am` | Wann geantwortet wurde, ISO-Datum oder ISO mit Zeitzone. Seit 30. 10. |
| `feature` | Kommentar zu einem Feature der früheren Seite Bau › Features (12. 11. bis 12. 12. 2026). Nur noch in alten Feedbacks; die Features stehen seither als Issues im Dashboard. |
| `unterpunkt` | Nur mit `feature`: die `id` des Unterpunkts, zu dem der Kommentar gehört. Fehlt er, gilt der Kommentar der ganzen Kachel. Seit 12. 11. |
| `neuerung` | Feedback zu einer Neuerung aus Bau › Neuerungen („Feedback dazu“): deren `id` in `app/src/neu/neuigkeiten.ts`. Seit 12. 11. |
| `quelle` | `sprache` für ein Sprach-Feedback, siehe „Sprach-Feedback“. Fehlt bei geschriebenem Feedback. Seit 0.8.18. |
| `extern` | `true`, wenn das Feedback per Opt-in als öffentlich (GitHub) markiert wurde. Fehlt bei privatem/lokalem Feedback (gilt als `false`). Seit 1.0. |
| `rueckmeldung_gewuenscht` | `true`, wenn der Lernende per Häkchen im Feedback-Dialog ausdrücklich eine Antwort oder A/B/C-Vorschau von Main wünscht. Fehlt sonst (gilt als `false`: Main entscheidet selbst). Seit 0.8.89, additiv, `schema` bleibt 1. |

### Eigene Bilder
Bis zu 4 je Feedback (`lern_core::feedback::ANHAENGE_MAX`), weitere verwirft der Kern. Sie liegen neben dem Screenshot, kommen also auch nicht ins Vault-Git und bleiben auf dem Gerät; der Kern stellt die `.gitignore` auch dann sicher, wenn es keinen Screenshot gibt. `<n>` ist die Stelle im Dialog, 1 bis 4, und bleibt es, wenn ein Bild davor abgelehnt wurde. Der Screenshot selbst ändert sich dadurch nicht.
```yaml
anhaenge:
- bilder/01JD0000000000000000000001-anhang-1.png
- bilder/01JD0000000000000000000001-anhang-3.webp
anhaenge_hinweis: 'Bild 2 nicht gespeichert: nur PNG, JPG oder WebP.'
```
- **Erlaubt:** PNG, JPG, WebP (mit und ohne Verlust). Art und Breite liest der Kern aus den Bytes (`pruefe_anhang`), die Endung kommt von dort, nicht aus dem Dateinamen.
- **Grenzen:** 2 MiB und 1920 px Breite, also mehr als beim Screenshot (400 KiB, 1280 px). Der Grund: Ein eigenes Bild ist selbst die Aussage, und kleine Schrift aus einem anderen Programm muss lesbar bleiben. Das kostet keine Synchronisation, weil der Ordner nicht ins Git kommt.
- **Verkleinern:** Die App schreibt ein zu großes Bild vor dem Senden neu, höchstens 1920 px breit, bei Bedarf in Schritten von 25 % kleiner, und behält dabei die Art. Ein Bild innerhalb der Grenzen bleibt Byte für Byte, wie es ist. Dateien über 32 MiB werden gar nicht erst gelesen.
- **Fehler:** Die App fragt den Kern schon beim Anhängen und zeigt den Grund im Dialog. Lehnt der Kern ein Bild erst beim Speichern ab, fehlt nur dieses Bild, und der Grund steht in `anhaenge_hinweis`. Der Text geht in keinem Fall verloren. Ein Feedback braucht weiter einen Satz oder eine kommentierte Markierung, Bilder allein reichen nicht.

### `status`, `antwort`, `antwort_am`
Die App schreibt diese Felder **nie**: Sie legt ein Feedback ohne sie an und ändert die Datei danach nicht mehr. Die Leitung trägt sie beim Abarbeiten ein (übrige Felder und Text bleiben Byte für Byte, auch die Zeilenenden: Eine von Hand mit CRLF gespeicherte Datei behält CRLF, neue Zeilen übernehmen es). Beispiel:
```yaml
status: erledigt
antwort: |
  Die Knöpfe sind jetzt gleich hoch (0.4.2).
antwort_am: 2026-10-30
```
**Schreiben** (`lern_core::feedback::feedback_beantworten`): setzt `status` und, wenn es eine Antwort gibt, `antwort` und `antwort_am` (jetzt, ISO mit Zeitzone). Fehlt eine Zeile, kommt sie vor das schließende `---`; steht sie schon da, wird sie an ihrer Stelle ersetzt, bei einer mehrzeiligen `antwort` samt Folgezeilen. Alles andere bleibt Byte für Byte, geschrieben wird atomar. Liest sich das Frontmatter danach in einem anderen Feld anders (z. B. `status :` mit Leerzeichen), wird nichts geschrieben. Eine Antwort über mehrere Zeilen wird ein Block mit `|`, höchstens 4000 Zeichen; U+2028 und U+2029 zählen als Zeilenumbruch. Nur Dateien vom Typ `feedback` direkt in `eingang/feedback/`; ein symbolischer Link (Datei oder Ordner) wird abgelehnt. Ohne Antwort ändert sich nur `status`, eine frühere Antwort bleibt.
- Kommandozeile: `lern feedback liste [--offen]` (Tabelle mit id, art, status, titel) und `lern feedback antworten <id> --status <status> [--text "<antwort>"]`.
- MCP: `feedback_liste` (lesen, Filter `offen` und `status`) und `feedback_beantworten` (`id`, `status`, `antwort?`), siehe `docs/MCP.md`.

Die App liest sie in den Einstellungen unter „Feedback“ (`lern_core::feedback::feedback_liste`, Tauri-Befehl `feedback_liste`). Offene Feedbacks (`neu`, `geplant`, `in-arbeit`) stehen oben mit Art, Datum, Status und Antwort; `erledigt` und `verworfen` wandern in ein zugeklapptes „Archiv“. Sortiert wird nach `erstellt`, das neueste zuerst. Dateien, die sich nicht lesen lassen oder nicht vom Typ `feedback` sind, werden still übergangen; eine unbekannte `art` zählt als keine, eine leere `antwort` als keine.

### `markierungen`
Stellen im Fenster, auf die der Lernende zeigt, jede mit eigenem Kommentar (wie Kommentare bei claude.ai-Artefakten). Feste Schlüsselreihenfolge:
```yaml
markierungen:
- nr: 1
  text: Knopf ist höher als die anderen
  ziel: div[data-ansicht="lernen"] > main.hauptbereich > div.denkfeld > button.primaer
  beschriftung: Senden
  rahmen: {x: 912, y: 640, b: 96, h: 34}
- nr: 2
  text: Vorzeichen falsch
  ziel: div[data-ansicht="lernen"] > div.schritt > p:nth-of-type(3)
  zitat: "E = -\\hbar\\omega"
  rahmen: {x: 120, y: 310, b: 220, h: 22}
```
- `nr`: 1…n in Reihenfolge, dieselbe Zahl steht als Nadel im PNG. Der Kern nummeriert beim Speichern neu.
- **Welche Markierungen eingezeichnet sind:** nur die aus derselben Szene wie das Bild. Die App merkt sich zu jeder Markierung Ansicht, Lektion, Schritt, Fenstergröße und alle Scrollpositionen. Nach dem Markieren nimmt sie das Bild neu auf. Stammen Markierungen aus einer früheren Szene (Entwurf über Esc behalten, dann Ansicht gewechselt), stehen sie nur im Frontmatter, und `screenshot_hinweis` nennt ihre Nummern.
- `text`: Kommentar (höchstens 1000 Zeichen). Hat das Feedback keinen eigenen Satz, werden die Kommentare zum Text (`1. …`, eine Zeile je Markierung).
- `ziel` (optional): CSS-Selektor, verankert an der nächsten `id` oder einem stabilen `data-`-Attribut (`data-bauteil`, `data-testid`, `data-ansicht`, `data-schritt`, `data-param`, `data-key`, `data-id`), darunter höchstens 5 Teile aus Tag, Klasse und Position. Bei einem gezogenen Rahmen ist es das Element in der Mitte.
- `beschriftung` (optional): sichtbarer Text bzw. `aria-label` des Elements, höchstens 80 Zeichen (Kern: 120).
- `zitat` (optional): markierter Text bei einer Textauswahl, höchstens 500 Zeichen.
- `rahmen`: `x`, `y`, `b` (Breite), `h` (Höhe) in CSS-Pixeln des Fensters, Ursprung oben links. Im PNG mal `Breite des PNG / fenster-Breite`.
- Höchstens 30 Markierungen. Die App nimmt keine 31. an, der Kern verwirft weitere.

## Body
Unter dem Text des Lernenden, in dieser Reihenfolge:
1. `## Konsolenfehler` wie bisher (nur wenn es welche gab; seit 0.8.38 höchstens die letzten 10 Fehler statt 5, einschließlich abgefangener App- und Tauri-`invoke`-Fehler).
2. `## Debug`: eine Liste `- Name: Wert` mit Zeit (ISO, UTC, mit Zeitzone des Geräts), Fenster und Pixeldichte, Bildschirm, allen Darstellungs-Einstellungen (`theme`, `dichte`, `schrift`, `lesemodus`, `anim`, `leiste`, `applet`, `denkfeld`, `lesetext`), Fokusmodus, Sprache und Webview (User-Agent). Ansicht, Lektion, Schritt, Stufe, letzte Eingabe und App-Version stehen wie bisher im Frontmatter.
3. `## Kontext` (seit 0.8.38 additiv, optional): kompakter Schnappschuss als Liste `- Name: Wert` mit aktuellem App-Zustand (Ansicht, Split, Bühne, PDF, Lektion, Brett, Applet), den letzten bis zu 3 Tutor-Nachrichten, bis zu 6 Tool-Calls, bis zu 15 Klicks/Ortswechseln (ohne eingetippten Text) und Fehlern. Vollständig bereinigt (ohne Geheimnisse, Adressen, E-Mails oder Benutzerpfade) und hart auf höchstens 2560 Bytes UTF-8 (codepoint-sicher) gedeckelt.
4. `## Technische Diagnose (ohne Lerndaten)` (seit 0.8.58 additiv, optional, opt-in per Häkchen im Feedback-Dialog; nie bei `extern: true`): App-Version, System (`OS ARCH`) und die letzten bis zu 50 streng bereinigten Zeilen aus `.lern/app.log` (ohne Benutzerpfade, Vault-Pfad, URLs, E-Mails oder Geheimnisse).
5. `## Absturz-Diagnose (automatisch bereinigt)` (seit 0.8.58 additiv, optional, über das Absturz-Banner beim Neustart; nie bei `extern: true`): Grund, App-Version, System, Startzeitpunkt, letzter Schritt (Breadcrumb), optionales Windows-Ereignis (Event ID 1000 ohne Dateipfade), bereinigter `panics.log`-Auszug und die letzten bis zu 50 bereinigten `.lern/app.log`-Zeilen.
6. `## Glasbox-Ausschnitt (automatisch bereinigt)` (seit 0.8.91 additiv, optional, statt 5., wenn das Feedback aus dem Glasbox-Fenster kommt; nie bei `extern: true`): ein `json`-Block mit dem Schritt, dem Ausschnitt dazu und den Kenndaten des KI-Aufrufs. Der ganze Block läuft durch `redaktiere_mit_vault` und ist höchstens 16 KiB groß. Anders als 4. kann er Text aus dem Aufruf enthalten.

## Sprach-Feedback (seit 0.8.18)
Der Lernende schaltet im Feedback-Dialog „Sprach-Feedback“ ein, benutzt die App und redet frei, bis er „Stopp“ drückt (höchstens 30 Minuten, dann stoppt die App selbst und speichert). Daraus wird **ein** Feedback mit `quelle: sprache`. Die App enthält dafür **keine KI**: Sie speichert nur Rohtext und Spur. Das Zerlegen in einzelne Punkte macht die Leitung beim Abholen.

Der Body hat dann unter dem Kopfsatz (`Sprach-Feedback, mm:ss min.`), dem Abschnitt `## Debug` und (seit 0.8.38 additiv) `## Kontext` zwei Abschnitte mehr:
```markdown
## Transkript

[00:00] Das gefällt mir nicht, der Knopf ist zu klein.

[01:00] Und hier passiert nichts, wenn ich klicke.

## Spur

- [00:00] Start, Ansicht: lernen, Lektion: 01JC…, Schritt: s-bloch
- [00:12] Klick: div[data-ansicht="lernen"] > button.primaer „Weiter“
- [00:20] Tutor spricht
- [00:31] Tutor still
- [00:40] Fehler: TypeError: x is undefined
- [01:15] Stopp
```
- **Transkript:** ein Abschnitt je Minute, die Zeitmarke `[mm:ss]` ist der Beginn der Minute seit dem Start. Erkannt wird lokal mit dem gewählten Sprachmodell (Einstellungen › Sprache), nur über das Mikrofon, auf einer eigenen Aufnahme neben Diktat und Live-Modus. Jede Minute wird aufgeschrieben, während die Aufnahme weiterläuft, damit nichts in eine Lücke fällt. Höchstens 100 000 Zeichen (`TRANSKRIPT_MAX`), der Rest wird abgeschnitten. Ohne ein einziges erkanntes Wort wird nichts gespeichert.
- **Spur:** eine Zeile je Ereignis mit Zeitmarke: Start und jeder Wechsel von Ansicht, Lektion oder Schritt; jeder Klick mit Selektor wie bei `markierungen` und, nur bei Knöpfen, Links und Feldern, der sichtbaren Beschriftung (bei Feldern nur `aria-label`, `title` oder Platzhalter, **nie eingetippter Text**); „Tutor spricht“ und „Tutor still“, damit klar ist, wann Ton vom Tutor kam (ohne Kopfhörer kann er im Transkript landen); Konsolenfehler; „Stopp“. Keine Mausbahn, keine Bilder je Ansicht. Höchstens 2000 Zeilen (`SPUR_MAX`) zu je 300 Zeichen.
- **Bild:** ein Screenshot beim Stopp wie bei jedem Feedback.
- **Absturz:** Nach jeder Minute liegt der Stand als Entwurf auf dem Gerät (`localStorage`, `lern.sprachFeedbackEntwurf`). Beim nächsten Start mit offenem Vault speichert die App ihn als Feedback mit dem Kopfsatz „… nach einem Absturz gerettet.“ So geht höchstens die laufende Minute verloren.

## In der App
- **Feedback öffnen:** Seitenleiste „Feedback“, `Strg+Umschalt+M` oder das runde Symbol unten rechts (auf jeder Ansicht, auch im Fokusmodus und über der Probeprüfung; die Uhr läuft dabei weiter). Rechtsklick oder langes Drücken aufs Symbol startet direkt „Stelle markieren“. Liegt unten rechts etwas (Update-Hinweis, Spieler), rückt das Symbol über `--feedback-symbol-unten` nach oben.
- **Stelle markieren** (`Alt+M` im Dialog): Eine Ebene über der ganzen App fängt alle Klicks ab, nichts darunter wird ausgelöst, und es wird nicht gescrollt (sonst passten Nadeln und Screenshot nicht zusammen). Hover umrandet das Element, Klick setzt eine Nadel, Ziehen einen Rahmen. `Esc` oder „Fertig“ führen zum Dialog zurück. Applet-iframes lassen sich nur als Ganzes markieren.
- **Textauswahl:** Wird Text markiert, erscheint daneben „Feedback“. Das übernimmt die Auswahl als Markierung mit `zitat`.
- **Einstellungen › Über, „Was ist neu“:** Der Knopf „Feedback“ an einem Eintrag öffnet den Dialog mit dem Eintrag als Markierung: `ziel` zeigt auf die Zeile (`data-id`), `zitat` lautet `Neu in v<version>: <Titel>`.
- **Eigene Bilder:** `Strg+V`, Ziehen ins Fenster oder der Knopf „Bild anhängen“. Das Ziehen läuft über Tauris eigenes Abwerfen (`onDragDropEvent`), weil HTML5-Drag-and-Drop unter Windows `dragDropEnabled: false` bräuchte; dann würde eine irgendwo abgeworfene Datei die App wegnavigieren. Die Vorschau zeigt jedes Bild mit einem Knopf zum Entfernen. Enthält die Zwischenablage auch Text, wird der Text eingefügt und kein Bild angehängt. WebKitGTK (Linux) gibt der Seite beim Einfügen eines Bildes leere Daten; dann liest die App es mit der Zwischenablage-API des Browsers (`navigator.clipboard.read`, im Einfügen-Ereignis erlaubt) und erst danach über Tauris Zwischenablage. Die Bilder gehören zum Entwurf und bleiben wie der Text über Esc erhalten.
- **Screenshot:** wird beim Senden aufgenommen, nicht beim Öffnen (seit 0.8.11): Die Aufnahme hält die Seite eine Weile an, und das Feld soll sofort Text nehmen. So zeigt jedes Feedback die Ansicht von jetzt, auch ein Entwurf, der über Esc liegen blieb. Eine Vorschau gibt es deshalb nicht mehr. Das Häkchen „Screenshot mitschicken“ ist standardmäßig an.

## Grenzen des Screenshots
Er entsteht in der Seite (`html-to-image`, MIT: DOM → SVG → Canvas), weil Tauri das Fenster nicht selbst abbildet.
- **Applet-iframes bleiben leer.** Sie laufen mit `sandbox="allow-scripts"` ohne `allow-same-origin`, die Seite kann ihren Inhalt nicht lesen. Das ist gewollt und wird nicht umgangen (Release-Gate in `app/README.md`). `screenshot_hinweis` sagt es, sobald ein iframe sichtbar war.
- **Schriften:** Webfonts (auch KaTeX) werden nicht eingebettet, weil die CSP (`connect-src`) das Nachladen verbietet. Text erscheint in Ersatzschriften, Formeln können leicht verrutscht aussehen.
- Bilder per URL werden aus demselben Grund durch eine leere Fläche ersetzt; Canvas-Inhalte im Hauptfenster sind dabei.
- Hover, Fokusring und Textauswahl sind nicht zu sehen. Gescrollte Bereiche zeigen die aktuelle Position.
- Unter WebKitGTK (Linux) ist der Weg über SVG mit `foreignObject` weniger erprobt als unter WebView2 (Windows).
