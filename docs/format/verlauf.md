# Gehirn: Alter, Rückblick, Sternbild, „Was ist passiert“ und Einblick

Additiv seit 1. 11., keine Versionserhöhung und **keine neue Datei im Vault**. Regel 7 gilt: Alles hier wird bei jedem Lesen neu gerechnet und nie gespeichert. Es läuft kein Modell, und nichts davon schreibt. Code: `lern_core::gehirn::verlauf`, `lern_core::gehirn::chronik`, `lern_core::einblick`.

Nichts davon setzt eine Prüfung, einen Termin oder eine Altprüfung voraus. Gibt es keine, fehlen nur diese Zeilen.

## Alter
`KnotenStand` hat zusätzlich `seit` und `frische`, `KantenStand` zusätzlich `seit`, `zuletzt` und `frische`. Damit tragen auch das MCP-Werkzeug `lernstand` und alle anderen Leser des Lernstands diese Felder.

- **`seit` eines Knotens:** der Tag, an dem er ins Gehirn kam. Das ist der Tag von `uebernommen` seines Originals in `papierkorb/eingang/knoten/` (siehe [Eingang](eingang.md)), sonst der Tag in seiner ULID, im Versatz von `jetzt`. Nie später als sein erster Beleg, denn eine Lektion kann einen Knoten lehren, bevor er eine Datei hat. Eine ID ohne echte Zeit sagt nichts: Importe erzeugen ihre IDs mit der Zeit 0, und eine Zeit in der Zukunft stammt von einer falschen Uhr. Solche Knoten haben nur ihren ersten Beleg oder gar kein `seit`.
- **`seit` einer Verbindung:** das `seit` ihres jüngeren Endes. Keine Datei sagt, wann eine Linie gezogen wurde. Neue Linien kommen mit neuen Knoten, denn die Brücke schreibt nie nach `knoten/`. Trägt jemand eine Linie von Hand zwischen zwei alten Knoten ein, zählt sie deshalb als alt.
- **`zuletzt` einer Verbindung:** der letzte Tag mit gemeinsamem Beleg, oder der Tag, bis zu dem beide Enden benutzt wurden, wenn der später liegt. Eine Linie lebt so lange wie ihr schwächeres Ende.

### Frische
| `frische` | Regel | Im Sternbild |
|---|---|---|
| `neu` | `seit` liegt weniger als 7 Tage zurück | gestrichelter Ring, helle Linie |
| `ruhig` | sonst | ruhiger Punkt |
| `verblasst` | der letzte Kontakt (`zuletzt`, sonst `seit`) liegt mindestens 28 Tage zurück | verblasst |

Etwas wiederzusehen bringt es zurück nach `ruhig`, macht es aber nicht wieder neu. Ohne jedes Datum gilt `ruhig`. Die 28 Tage liegen bewusst vor der Halbwertszeit der Belege (45 Tage): Was verblasst, lässt sich noch zurückholen.

## Rückblick
`gehirn::verlauf(vault, jetzt)` liefert `GehirnVerlauf`: die Stichtage und je Aussage und Verbindung die Werte an diesen Tagen. Die App zeigt das seit dem Sternbild nicht mehr, es gibt dort weder Regler noch „Abspielen“. Befehl und Rechnung bleiben für spätere Leser.

- **Stichtage:** rückwärts von heute bis zum ersten `seit`. Bis 14 Tage Geschichte in Tagen, darüber in Wochen, höchstens 52 Stichtage. Ein Gehirn ohne Vergangenheit hat einen Stichtag und damit keinen Regler.
- **Je Aussage:** `ab` (Nummer des ersten Stichtags, an dem sie da war) und ab dort `koennen` und `frische`. Ohne `seit` ist sie von Anfang an da.
- **Je Verbindung:** `ab` nach ihrem `seit` und ab dort `staerke` und `frische`.
- **Gerechnet wird wie im Lernstand:** dieselben Formeln, nur mit dem Stichtag als `heute`, und Belege nach dem Stichtag zählen nicht. Der letzte Stichtag ist heute und sagt genau dasselbe wie der Lernstand.
- **Bekannte Grenze:** Das Wissen selbst ist der heutige Stand der Dateien. Hieß ein Knoten früher anders oder gab es eine Linie, die inzwischen weg ist, weiß der Rückblick das nicht.

## Sternbild
„Gehirn“ zeigt die Aussagen im Reiter „Sternbild“ als Sternbild (Bauteil `Sternbild`), dazu als blasse Sterne die Themen ohne Aussage; der Filter nach Fach und Thema gilt auch dort. „Heute“ zeigt es nicht mehr. Alles daran ist Code auf den Daten von `gehirn_ansicht`, es läuft kein Modell und **nichts geht in den Vault**.

- **Die Mitte steht fest.** Das Bild wird eingepasst, der Hintergrund lässt sich nicht verschieben. Zoomen geht um die Mitte. Es gibt keinen Rückblick und keine Zeitleiste.
- **Gebiete** heißen wie in der Wolke zuvor: die Fächer, bei einem Fach seine Kapitel, sonst seine Themen. Ihre Namen stehen über ihrer Mitte, solange nichts gewählt ist.
- **Was verblasst** ist eine Regel: `frische` ist `verblasst`, es gab einen Beleg (`zuletzt`), und die Stärke ist noch mindestens 0,5. Zwei saubere Tage liegen nach vier Wochen darüber, ein einzelner nicht. Sortiert nach Stärke mal Tagen seit `zuletzt`, höchstens 5.
- **Seit dem letzten Besuch** leuchtet kurz auf, was neu ist: `seit` liegt nach dem Tag des letzten Besuchs auf diesem Gerät. Der Kern kennt nur Tage, darum merkt sich der Besuch auch, was an seinem Tag schon da war. Der erste Besuch zeigt nichts. **Bekannte Grenze:** Was erst nach dem letzten Besuch per Sync ankommt, aber ein älteres `seit` hat, zählt nicht als neu.
- **Gründe der Verbindungen:** Keine Datei gibt einer Linie einen eigenen Text. Gezeigt wird, was da ist: die Prämissen-Menge aus `folgt_aus` (auch die übrigen Prämissen), `verwechselbar_mit` und die Tage gemeinsamer Belege.
- **Sprünge** gibt es nur zu echten Zielen. `GehirnKnoten` trägt dafür zusätzlich `wiederholen` (eine Karte des Knotens ist in der heutigen Runde) und `aufgabe` (die erste Aufgabe, die ihn nennt, geöffnet wird sie über ihren normalen Start, also mit Versuch vor Lösung). Lektionen einer Prüfung, die `unberuehrt` zurückgehalten wird, fehlen in `aufgabe` und `verweise`.
- **Vorschläge:** Liegen im Eingang Vorschläge zum Thema eines Knotens, nennt die Tafel sie und führt in den Eingang.

Auf dem Gerät, je Vault, in `localStorage`: `lern.brain.lage.<vault>` (gezogene Punkte, `{id: [x, y]}`) und `lern.brain.besuch.<vault>` (`{tag, gezeigt}`). Geht das verloren, liegen die Punkte wieder am gerechneten Ort, und der nächste Besuch gilt als erster.

## Was ist passiert
`gehirn::chronik(vault, jetzt, anzahl)` liefert die jüngsten `anzahl` Einträge, die neuesten zuerst. Die App zeigt 80.

| `art` | Woher | Eine Zeile ist | Klick führt zu |
|---|---|---|---|
| `lektion`, `aufgabe` | `sitzungen/` | eine Sitzung, Zeitpunkt ihr letztes Ereignis; `modus:"bau"` fehlt | Lektion |
| `tutor` | `tutor_*` in `sitzungen/` | eine Sitzung, Titel ist ihr `thema`; freie Chats (`modus:"frei"`) fehlen | Tutor |
| `karten` | `reviews/` | ein Kalendertag; `quelle:"aufgabe"` zählt nicht | Wiederholen |
| `probe` | `probe_*` in `sitzungen/` | eine Probeprüfung, `abgegeben` oder `begonnen` | Probeprüfungen des Fachs |
| `notiz` | ULID der Notiz | eine neue Notiz; was die Brücke anlegte, steht unter `bruecke` | Notiz |
| `bruecke` | `bruecke/` | ein Schub: gleiches Werkzeug, gleiche `aktion`, gleicher `client`, Abstand unter 30 Minuten; Titel und Ziel vom jüngsten | Objekt, Eingang oder nichts |
| `bestaetigt` | `uebernommen` in `papierkorb/eingang/knoten/` | ein bestätigter Vorschlag | Knoten |

Nur **neue** Notizen stehen da. Das Ändern einer Notiz hinterlässt keine Spur außer dem Änderungsdatum der Datei, und das sagt nach einem Sync nur, wann sie hier ankam.

## Einblick
`einblick::einblick(vault)` liefert, was die Seite „Einblick“ unter Einstellungen zeigt: Vault-Pfad, Gerät, Zahl der Objekte je Typ, Einträge je Log-Ordner, Brücke (Schalter, Zahl der Schreibaktionen, die letzten 5), KI-Aufrufe (Budget, Summe, je Zweck und Modell, die letzten 8) und Fehler. Version, Sync und Backups kommen aus den vorhandenen Befehlen.

**App-Log und Zeiten:** Messungen und stille Fehler schreibt `applog::schreibe` als Textzeile `<Zeit> <was>: <text>` nach `.lern/app.log` (nur auf dem Gerät, nie synchronisiert; über 256 KB fällt die ältere Hälfte weg). Hinein gehen jeder gemessene Tutor-Zug (TW1: gesamt, erstes Wort, erste Kachel, je Aufruf Dauer und Tokens, je Werkzeug die Dauer), jeder Abgleich (SY1), in Live die Zeit bis zum ersten Ton und die Hinweise beim Vorbereiten einer Lektion (Vorwissen, Lehrskizze LK1). Ein Release hat keine Konsole (Windows), darum zeigt „Einblick“ unter „Zeiten und App-Log“ die Tabelle der letzten 50 Tutor-Züge (wie `lern tutor-zeiten`) und die letzten 40 Zeilen mit einem Knopf zum Kopieren, dazu den Pfad der Datei zum Anhängen. Ab 0.8.25 (TE4) schreibt die Oberfläche selbst vier Arten Zeilen hinein (Befehl `messung_schreiben`, nur diese Namen): `Start` (die erste Ansicht stand nach so viel ms seit Programmstart), `Ansicht` (`von → nach: ms bis gezeichnet`, je Wechsel), `Brett-Probe` (Messreihe mit 50, 200 und 500 Elementen, erstes Bild je Stufe; nur im Test-Vault) und `PDF` (`pdf_oeffnen_ms=… pdf_seite1_ms=… pdf_cache_hit=…`, erste Seite gezeichnet; ab 0.8.57 akzeptiert).

- **Sync:** `sync::letzter_abgleich` ist das Änderungsdatum von `.git/FETCH_HEAD`, also der letzte Abruf dieses Geräts. Es startet keinen Prozess.
- **KI-Kosten:** wie beim Budget je `aufruf` der Abschluss, sonst die Reservierung. Die Summe `ausgegeben_usd` ist dieselbe wie beim Budget, unlesbare Zeilen also mit 0,05 $.
- **Fehler:** unlesbare Log-Zeilen, unlesbare Objekte, Warnungen und Zirkel des Gehirns, KI-Aufrufe ohne Abschluss und die letzten Konsolenfehler dieses Laufs. Höchstens 20 Zeilen, dazu die Zahl der weiteren.
- **Nicht dabei:** Schlüssel, die Adresse des Sync-Ziels, die Kalenderadresse. `.lern/` wird nur für den Schalter der Brücke gelesen. Die App ersetzt Adressen und Schlüssel, die in einer Fehlermeldung stehen, durch `[Adresse]` und `[Schlüssel]`.
