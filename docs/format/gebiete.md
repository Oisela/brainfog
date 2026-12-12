# Gebiete und neue Prüfungen anlegen

Additiv seit 31. 10., keine Versionserhöhung. der Nutzer lernt mehr als die Uni, etwa warum Schwarze Löcher strahlen. Die Uni bleibt Priorität 1, Gebiete kommen dazu, ohne sie zu stören.

**Wörter:** Die Oberfläche sagt seit 1. 11. „Bereich“ statt „Gebiet“, selten und nur beim Anlegen und als Abschnitt der Fächer. Ein Fach bleibt ein Fach. Code, Logs, Dateien und MCP-Namen heißen weiter `gebiet`, `faecher/` und `fach` werden nie umbenannt.

## Was ein Gebiet ist
**Ein Fach ohne Prüfung ist ein Gebiet.** Fach und Thema bleiben dieselben Objekte, es gibt keinen neuen Typ. `gebiet` an `FachZeile` wird bei jedem Lesen abgeleitet und nie gespeichert, an genau einer Stelle (`uebersicht::ist_gebiet`):

Ein Fach ist ein Gebiet, wenn alles davon gilt:
- Es hat kein `datum`, auch kein vertipptes.
- Es hat keine Prüfungsangaben (`prof`, `formelsammlung`, `termine`).
- In `pruefungen/` liegt keine Altprüfung. KI-Probeprüfungen (`art: ki_probe`) und [Blätter](uebungsblatt.md) (`art: uebung`) zählen nicht, die gibt es auch für Gebiete. Eine unlesbare Datei zählt als Altprüfung: Im Zweifel geht die Uni vor.
- Es steht nicht `uni: true` in `fach.md`.

Trägt man einen Termin ein, ist das Gebiet ab sofort ein Fach. Ein Fach, dessen Prüfung vorbei ist, bleibt ein Fach. ECTS allein ändern nichts.

**`uni: true` hebt nur an:** Es macht ein Fach ohne weitere Angaben zur Uni, etwa eine Prüfung, von der noch nichts feststeht. Ein Termin macht immer zum Fach, auch neben `uni: false`, und kein Wert macht aus einem Fach ein Gebiet. Ohne das Feld gilt die Ableitung wie bisher. „+ Prüfung“ setzt es, damit eine Prüfung ohne Angaben nicht hinter die Uni rutscht. `crates/lern-core/tests/uni_matrix.rs` prüft alle Kombinationen gegen Rang, Kartenrunde und Gesamtsicht.

## Priorität
`prio: hoch|mittel|niedrig` in `fach.md`, optional. Der Standard kommt aus dem Termin: bis 14 Tage hoch, bis 42 Tage mittel, sonst niedrig, ohne Termin niedrig hinter den Terminen. Ohne `prio` bleibt die Reihenfolge deshalb die der Daten.

- **Wirkt nur im Rang** (`fach_rang`) und nur zwischen kommenden Prüfungen und Prüfungen ohne Termin. Gleiche Stufe heißt: das frühere Datum zuerst.
- **Nie über die Uni:** Ein Gebiet bleibt hinter ihr, auch mit `prio: hoch`.
- **Endet mit der Prüfung:** Danach zählt wieder nur, wie lange sie her ist.
- **Sperren, FSRS, Belege** bleiben unberührt. Was das erste offene Thema nimmt (Heute, die Kartenrunde), folgt dem Rang.

Die Fächer-Seite zeigt „von Hand“ auf der Fachkarte, setzen und löschen geht dort, auch an importierten Fächern. Es gibt kein Log dazu: Das ist eine Einstellung und keine Geschichte. Ein Tippfehler zählt als nicht gesetzt.

## Wo Gebiete stehen
- **Reihenfolge der Fächer:** kommende Prüfungen, Fächer mit Prüfung ohne Termin, vergangene Prüfungen, zuletzt die Gebiete. Alles, was das erste offene Thema nimmt, erreicht ein Gebiet also erst nach der Uni.
- **Fächer:** ein eigener Abschnitt „Bereiche“ unter den Fächern. Die Seite filtert nicht nach „hat Prüfung“: Ein Fach ohne Termin bleibt sichtbar.
- **Heute:** Termin, Zeitskala und Plan kennen nur Fächer mit `datum`. Als „Als Nächstes“ kommt ein Gebiet nur, wenn in keinem Fach etwas offen ist.
- **Steuerung:** Die Gesamtsicht (Heute, „Üben · …“) lässt Gebiete aus. Auf der Seite des Gebiets arbeitet sie wie immer. So bleibt eine Schwäche in einem Gebiet sichtbar, ohne sich vor die Prüfung zu drängen.
- **Karten:** Gebiete bekommen, was von der Runde übrig bleibt, siehe [Karten](karten.md). Sie füllen das Budget nicht, zählen nicht als Rückstand, und die neuen Karten des Tages gehen zuerst an die Uni.
- **Nur Gebiete im Vault:** Dann steht ihnen nichts im Weg, und sie verhalten sich wie jedes Fach. Das Zurückstehen gilt nur neben einem Fach.
- **Gehirn, Tutor, Notizen, Lernen:** Gebiete funktionieren dort wie jedes Fach. Sie haben Knoten, Lektionen, Karten und Stufen, nur eben keine Prüfung. Das Gehirn bekommt sie in der Reihenfolge der Fächer.

Die Lernzeit zählt Gebiete mit: Sie ist die Zeit, die du gelernt hast, gleich woran.

## Neu anlegen
„+ Prüfung“ und „+ Bereich“ stehen über den Fächern (für Screenreader steht der volle Sinn im `aria-label`: „Neue Prüfung anlegen“, „Neuen Bereich anlegen“). Die App fragt eins nach dem anderen und schreibt jede Antwort sofort. Code: `anlegen`.

| Für | Fragen |
|---|---|
| Prüfung | Titel, Termin, Prüfer, Hilfsmittel, Lernbeginn, Altprüfungen, Skript, Übungsblätter |
| Gebiet | Titel, Unterlagen, Übungsblätter |

- **Beim Gebiet entfallen** Termin und Altprüfungen, dazu Prüfer und Hilfsmittel, denn die würden es zum Fach mit Prüfung machen, und der Lernbeginn, denn ohne Termin steuert er nichts.
- **Jede Frage ist überspringbar.** Ohne Titel heißt das Fach „Neue Prüfung“ oder „Neuer Bereich“, umbenennen geht jederzeit. Wer bei einer Prüfung alles überspringt, hat trotzdem ein Fach: `uni: true` steht ab der ersten Antwort darin.
- **Rückgängig statt Rückfrage:** Nach jedem Schritt steht „Rückgängig“ da, Schritt für Schritt bis zum Anfang. Ein angelegtes Fach geht nach `papierkorb/faecher/`, und zwar nur, solange nichts darin liegt. Eine Datei geht nach `papierkorb/quellen/`.
- **Lernbeginn** ist `start` in `fach.md`, siehe [Heute](heute.md).

## Dateien
Nur PDFs, bis 256 MB. Sie kommen nie in Git (Regel 9).
- **Ablage:** Liegt dieselbe Datei schon in `quellen/dateien/` oder in einem PDF-Ordner dieses Geräts (`.lern/pdf-ordner`, siehe [PDF-Ordner](pdf-quellen.md)) unter diesem Namen, und das eindeutig, bleibt sie dort. Sonst kommt eine Kopie nach `quellen/dateien/`, unter dem gleichen Namen, bei einem anderen Inhalt mit `-2`, `-3` und so weiter. Die App schreibt nichts außerhalb des Vaults, das Original bleibt, wo es war.
- **Beschreibung:** `quellen/<id>-<slug>.md` vom Typ `quelle` mit `datei`, `hash` (sha256), `ort: lokal`, dazu additiv `fach` (ID) und `rolle` (`altpruefung`, `skript` oder `uebung`). `seiten` bleibt offen.
- **Dieselbe Datei zweimal** im selben Fach bleibt eine.
- **Rückgängig** nimmt die Beschreibung weg und die Kopie, falls die App sie gemacht hat und keine andere Beschreibung sie braucht.

Weil die Datei unter ihrem Namen in einem der beiden Ordner liegt, findet die Probeprüfung sie über `link` einer Altprüfung ohne weiteren Schritt.

## Bestand
Am Ende zeigt die App, was da ist und was fehlt, und später im Fach unter „Bearbeiten“. Gerechnet in `anlegen::bestand`, nie gespeichert: Termin, Prüfer, Hilfsmittel, Lernbeginn, die Dateien je Rolle, Themen, Lernpfade, Aufgaben, Karten und erfasste Altprüfungen. Für ein Gebiet ohne die Zeilen zur Prüfung. Eine Datei, die auf diesem Gerät nicht liegt, ist als solche genannt.

Aus den Dateien echte Inhalte zu bauen ist keine Aufgabe der App. Darunter steht ein fertiger Auftrag zum Kopieren: Fach-ID, die Angaben, die Dateien, was fehlt, und der Weg über die MCP-Brücke (`status`, `bauanleitung`, `trocken: true`, siehe [Inhalte über MCP](../INHALTE-UEBER-MCP.md)). Die Brücke liest keine PDFs, darum hängt man sie der KI an. Auf dem Weg über Einstellungen › MCP gibt man das Schreiben frei.
