# Test-Vault

Ein Test-Vault ist ein erzeugter Vault zum Ausprobieren der App (`scripts/test-umgebung.sh`, früher ein Testbuild). Nichts darin ist echt. Er entsteht nur aus Code, nie von Hand: `lern testvault <ziel> --vorlage docs/beispiel/vault` (Kern: `lern_core::testvault::erzeuge`). Der Zielordner muss fehlen oder leer sein.

## Marke

`vault.json` trägt zusätzlich `"test": true`. Das Feld ist additiv (keine Versionserhöhung): Echte Vaults haben es nicht, und ältere Leser ignorieren es. `Vault::init` schreibt es nie.

- Die App zeigt bei dieser Marke über jeder Ansicht den Streifen „Test-Vault – hier wird nichts Echtes gespeichert“ (`layout/TestvaultRahmen.tsx`).
- `wo_bin_ich` meldet `test_vault: true`, damit ein Tutor nicht versehentlich im Test-Vault arbeitet. Bei echten Vaults fehlt das Feld.
- Testläufe sollen den echten Schlüsselbund nie erreichen: Sobald die App einen Test-Vault öffnet (oder `LERN_APP_DATEN` gesetzt ist), liest, ersetzt und löscht sie den API-Schlüssel nur im Dienst `lernplattform-test`, bis zum Neustart. `ui-bilder.sh` und `sandbox-selbsttest.sh` trennen zusätzlich die D-Bus-Sitzung ab; `testbuild-starten.sh` nur bei älteren Testbuilds ohne diese Schicht, sonst lässt sich dort ein eigener Schlüssel speichern. Dann schützt nur noch `dienst()` in `tutor.rs`, der Bus zum echten Schlüsselbund ist offen. Wie es gesichert ist: `docs/TESTEN.md`, Abschnitt „Schlüsselbund“.

## Inhalt

Die Vorlage wird kopiert (ohne `.git` und `.lern`), dann legt der Generator über die Kernfunktionen Zustände an. Alle Zeitstempel sind relativ zum Zeitpunkt des Erzeugens, damit „fällig“ an diesem Tag stimmt. Logs schreibt er nur über `lern_core::log` mit dem Gerät `testvault`.

- **Lektionen:** die Beispiel-Lektion gestern bis Schritt 3 (mittendrin, „Weiter bei“ auf Heute), eine Kopie vor drei Tagen fertig (`ende{grund: fertig}`), eine Kopie nicht begonnen.
- **Fächer:** „Testfach Mechanik“ aus der Vorlage, „Testfach Optik“ (Thema „Brewster-Winkel“, `uni: true`) und „Theoretische Physik III“ (Themen „Gaußsches Gesetz“ mit Applet `gauss-fluss` und „Feld einer Punktladung“ mit Applet `feld-3d`, `uni: true`). Alle drei zählen als Studienfächer: Mechanik durch die Altprüfung, Optik und Theoretische Physik III durch `uni`; ein Fach ohne beides wäre ein Gebiet und träte zurück (`docs/format/gebiete.md`).
- **Altprüfung** „Mechanik Klausur (Test)“ mit `unberuehrt: false` (freigegeben), zwei Teilaufgaben mit Text.
- **Übungsblatt** mit Abgabe in zwei Tagen, je Teilaufgabe Aufgabentext und ein Hinweis: Teilaufgabe 1 offen, 2 heute mit Hilfe, 3 gestern allein, 4 vor vier Tagen mit Hilfe (also „nochmal rechnen“ fällig).
- **Zweites Blatt** „Optik Blatt 2 (Test)“ im Fach Optik, Abgabe in sieben Tagen: Teilaufgaben 1a und 1b mit Aufgabentext und `hinweise`, `link: blatt-optik.pdf`; das PDF (eine Seite) liegt in `quellen/dateien/`, damit `zeige_pdf` und ein `ausschnitt` es finden.
- **Lektion kurz:** „Federpendel kurz (Skript-Auszug)“ mit einem erfundenen Skript-Auszug, einer MC-Frage am Applet und der Kernaussage, nicht begonnen; dazu in Theoretische Physik III „Gaußsches Gesetz“ (kurze Lektion mit Formel, nicht begonnen).
- **Tafeln:** eine mit Thema, eine ohne („Tafel ohne Thema“ – bleibt ohne Thema, damit `lern umzug` sie meldet und überspringt), dazu je eine aus den Vorlagen `funktion`, `zeiger` und `herleitung` sowie das Beispiel der Vorlage `whiteboard` (alle vier mit dem Mechanik-Thema) und die HTML-Tafel „Gauß für eine Punktladung“ (Thema „Gaußsches Gesetz“). **Bretter:** das Beispiel-Brett bekommt als Schritt 5 eine Frage-Karte (`frage`) mit drei Antworten; mit den Datei-Vaults entsteht zudem das fertige Whiteboard „Gauß und Coulomb“ (`wer: tutor`, fünf Kacheln und zwei Verbindungen, darunter ein Ausschnitt von Seite 42 des Skriptums). **Applets:** `test-feder` aus der Vorlage (mit `.vorlagen/applet.js`) sowie `gauss-fluss` (2D) und `feld-3d` (drehbare 3D-Punktladung).
- **Brücke:** Schreiben ist freigegeben (`bruecke::schreiben_setzen`), damit ein Tutor über `lern-mcp` eintragen kann. Nur der Generator setzt das, und nur im Test-Vault; ein echter Vault startet weiter mit „aus“.
- **Karten:** ein Methoden-Knoten auf Stufe A (die Karten des Themas sind seit 0.8.5 bei jeder Stufe frei, die Stufe gibt nichts mehr frei); eine Karte ist vor 60 Tagen bewertet (fällig), eine heute (nicht fällig).
- **Eingang:** ein offenes Feedback. **Notizen:** drei Notizen – die vorhandene Notiz zum Mechanik-Thema, eine in Theoretische Physik III mit `[[…]]`-Verweis darauf und SVG-Bild in `anhang/`, sowie eine Notiz ohne Fach. **Schreib-Coach (0.8.30):** vier weitere Notizen ohne Fach, alle erfunden: „Protokoll Fadenpendel“ mit dem Fehlertext („dan“, „Stopuhr“, „gemesen“), „Aufgabe Hausübung 4 (zum Einfügen)“ (der Text einer Aufgabe für „Auftrag“, 300 bis 800 Wörter), „Formeln, Code und Link“ und „English paragraph“ mit „recieve“ (`testvault/v0830.rs`). **Anleitung:** eine Erfahrung.

**Datei-Vaults (0.5 / 0.6):** `lern testvault-dateien <ort> --vault <test-vault>` (Kern: `lern_core::testvault::datei_vaults`) legt daneben `vault-a/`, `vault-b/`, `neu/Blatt 5.pdf`, das zweite Gerät `geraet2/` und `<ort>/umzug.sh` an; Inhalt in `docs/TESTEN.md`, „Test-Umgebung“. Es nimmt nur einen Test-Vault und schreibt nie über einen vorhandenen Ordner.

**Dazu für 0.7** (`testvault/v07.rs`, `docs/versionen/v0.7.md`, „Test-Vault“):
- Das Skriptum `Elektrostatik.pdf` (48 Seiten) hat eine **Gliederung** (PDF-Lesezeichen): Kapitel 1 „Ladung und Coulomb-Gesetz“ (S. 1), 2 „Das Gaußsche Gesetz“ (S. 15), 3 „Potential und Kondensator“ (S. 31), je drei Unterkapitel. Jede Seite nennt oben ihr Unterkapitel. **Zwei Abbildungen:** Abb. 1.1 (Rasterbild, S. 3) und Abb. 2.1 (gezeichnete Gauß-Kugel, S. 20). Die Formel auf S. 42 bleibt.
- Ein zweites, kurzes Skriptum `10-Quantenmechanik/Skriptum/Näherungsverfahren.pdf` (6 Seiten, Gliederung, Störungstheorie und Variationsverfahren); `10-Quantenmechanik` ist als zweiter Cortex angeschaltet.
- `09-Theoretische Physik III/Übungen/Übungsblatt 5.pdf`: drei Aufgaben mit zwei oder drei Teilaufgaben, je mit „Angaben“, ein Hinweis (Aufgabe 1), jede Aufgabe nennt ihre Stelle im Skriptum (S. 24, 26, 44). Die Notiz mit Formel im selben Cortex ist `Notizen/Gaußsches Gesetz.md` (oben).
- Zwei Whiteboards, beide mit `thema`: „Polarisation durch Reflexion“ (Thema „Brewster-Winkel“) **ohne Cortex**, weil Optik keinen hat (Testliste 47), und „Meine Rechnung zur Vollkugel“ im Cortex `09-Theoretische Physik III` mit einer Rechnung des Tutors und des Nutzers Handschrift (`wer: ich`: vier Schriftzeilen, Gekritzel, Kreis, Pfeil, ein getippter Text) zum Aufräumen.
- `<ort>/Aufträge je Erklär-Art.md`: je Erklär-Art ein Auftrag mit der erwarteten Reihenfolge (Testliste 13–22).

**Dazu für 0.8.20** (`testvault/v0820.rs`, `docs/versionen/v0.8.20.md`, „Test-Vault“; Tage relativ zum Montag dieser Woche):
- **Vier Fächer:** „Testfach Quantenmechanik“ (QM), „Testfach Wellenoptik“ (WO) und „Testfach Statistische Physik“ (SP) mit Prüfungen Mittwoch, Donnerstag, Freitag in der letzten Woche des Plans (in sechs bis sieben Wochen); WO hat dazu einen ersten Termin vor 20 Tagen (vergangen) und zählt „Test 2“. QM mit Prüfer, „Erlaubt“ (`formelsammlung` keine, `taschenrechner: false`) und `form`, Fachfarben. „Testfach Experimentalphysik“ (EX) ist seit zehn Tagen pausiert, mit altem Termin und einer Formelkarte, die fällig ist.
- **Plan** über acht Wochen ab dem Montag der Vorwoche: ganze, halbe, freie Tage und ein Reisetag, ein Meilenstein („Check“), eine Streichreihenfolge mit zwei Schritten, Hintergrund; Posten aller Arten (Thema, Blatt mit Nummer, Altprüfung mit Aufgabe, Datei mit Seite, freier Text). In der Vorwoche bleibt SP Blatt 2, 2 offen (eine Woche mit Rest), der freie Posten ist von Hand abgehakt.
- **Blätter** mit Abgabe und PDF: QM Blatt 1 in vier Tagen, halb fertig (1.1 allein, 1.2 mit Hilfe), WO Blatt 3 und SP Blatt 2 später. Aufgaben beider Arten (`zweck: verstehen` an QM 1.1, WO 1 und SP 1, die übrigen zum Können). **Drei Fristen** ohne Log dahinter (Anmeldung QM, WSP-Vortrag, Laborbericht WO).
- **Logs über zwei Wochen:** `blatt_stand` allein und mit Hilfe von vor zwölf Tagen bis gestern; der Check-out von gestern mit Notiz und Plan für heute, kein Check-in von heute.
- **Altprüfungen in QM:** fünf mit PDF (zwei aufgespart, eine von einem anderen Prüfer), dazu eine ungeprüfte KI-Probeprüfung. „Womit wir lernen“: das Skriptum (eine `quelle` mit PDF) und das Blatt durcharbeiten, eine Altprüfung als Hauptquelle, die des anderen Prüfers nur zum Nachschlagen.
- **Karten in QM:** zwei Formeln, eine MC, eine Variante (fragt nach dem Ansatz); drei davon zum Verbessern markiert.

## Schalter

Für Testpunkt 26 („kaputte Formel“) gibt es `lern_core::testvault::kaputte_formel(vault, formel)`: Ist `LERN_TEST_KAPUTTE_FORMEL=1` gesetzt und trägt der Vault `"test": true`, hängt sie **genau beim ersten Aufruf je Prozess** `\frac{1}{` an die Formel an, sodass KaTeX einmal scheitert und der Tutor berichtigen kann. Sonst gibt sie die Formel unverändert zurück. `scripts/test-umgebung.sh --kaputte-formel` setzt diese Umgebungsvariable.

Ein Test (`crates/lern-cli/tests/it/testvault.rs`) prüft, dass der erzeugte Vault `lern pruefe` ohne Fehler besteht; `crates/lern-core/src/testvault/tests.rs` prüft die Zustände.
