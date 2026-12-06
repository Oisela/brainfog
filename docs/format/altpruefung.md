# Prüfungsangaben, Einschätzung und PDF einer Altprüfung

Additiv, keine Versionserhöhung. Alles hier ist optional: Ein Fach ohne Prüfung (auch ein Thema außerhalb der Uni) hat keins dieser Felder, und die App zeigt dann nichts davon. Gelesen wird tolerant: Ein Tippfehler versteckt nie ein Fach oder eine Prüfung, unbrauchbare Werte gelten als nicht gesetzt (`lern_core::angaben`).

## Begriffe in der App
- **Altprüfung:** eine echte Prüfung früherer Jahre, die Unterlage (`typ: pruefung`).
- **Probeprüfung:** eine Altprüfung am Stück gerechnet, mit Uhr, eigener Punkteschätzung und Selbstkorrektur. In Logs und Code heißt sie weiter `probe`.
- **KI-Probeprüfung:** eine von einer KI geschriebene Prüfung (`art: ki_probe`), die wie eine Probeprüfung läuft und nie als Altprüfung zählt, siehe [KI-Probeprüfungen und Mini-Tests](ki-probe.md).
- **Belastungsprobe** ist etwas anderes: die Prüfung einer Stufe A (siehe „Stufen berechnen“ in [FORMAT.md](../FORMAT.md)).

Der Reiter im Fach heißt seit 1. 11. „Probeprüfungen“, das Wort Altprüfung bleibt für die Unterlage. Darin stehen in dieser Reihenfolge die Probeprüfungen, die KI-Prüfungen und die einzelnen Aufgaben, danach „Was kommen könnte“ und „Wo die Punkte liegen“. Das Wort „Probe“ steht in der Oberfläche nicht mehr allein.

## Felder in `fach.md`
```yaml
prof: Beispiel
datum: 2026-11-13
termine:
  - {datum: 2027-01-20, text: 2. Antritt}
  - 2027-03-01
formelsammlung: {modus: eigene, text: 'A4 handschriftlich, Taschenrechner'}
gewichtung:
  halbwert: 2
  uebung: 0.5
  profs: {Steinacker: 1, Hiesmayr: 0.4, unbekannt: 0.4}
```
- **`prof`** ist der erste Prüfer. Mehrere Namen sind erlaubt (Liste oder `Beispiel, Muster`); verglichen wird je Name, Groß- und Kleinschreibung zählt nicht.
- **`datum`** bleibt der erste Termin. **`termine`** sind die weiteren: eine Liste aus ISO-Daten oder `{datum, text}`, sortiert nach Datum, unlesbare Einträge entfallen. Gezählt wird (Tage bis zur Prüfung, Reihenfolge der Fächer, Zeitplan, `lage`, Stichtag) zum nächsten Termin aus `datum` und `termine`, der noch kommt; sind alle vorbei, zum letzten (`angaben::naechster_termin`, seit 0.8.10, #954). In der Datei ändert sich dadurch nichts.
- **`formelsammlung`** heißt in der App „Hilfsmittel“ und bleibt unter diesem Namen, damit bestehende Fächer und die MCP-Prüfung gelten. `modus` ist `keine`, `gestellt`, `eigene` oder `unklar`, `text` sagt es genauer (auch Taschenrechner und Ähnliches). Reiner Text statt `{modus, text}` wird angezeigt. Angezeigt wird `text`, ohne ihn der Name des `modus`.
- **`gewichtung`** (aus der Lernzentrale): Gewicht je Prof, `profs.unbekannt` (Standard 0,4) für Prüfungen ohne eigenes Gewicht, `halbwert` in Jahren (Standard 2), `uebung` (Standard 0,5).

Die Zeile „Erlaubt: …“ im Text einer Prüfung (so schreiben sie Import und MCP) ist das, was diese Prüfung erlaubte. Vor dem Start einer Probeprüfung steht das, was das Fach sagt, denn das gilt für die kommende Prüfung; sagt es nichts, die Zeile der Altprüfung.

Seit 0.8.20 kommen dazu `taschenrechner` und `form`, die Entscheidung je Datei („womit wir lernen“) und der Zustand einer Altprüfung (aufgespart, zum Üben, geschrieben), siehe [Format Fach](fach.md).

## Einschätzung einer Altprüfung
Wird nie gespeichert, sondern beim Anzeigen berechnet (`Massstab::einschaetzen`). Stichtag ist der nächste Termin des Fachs (wie oben), ohne Datum heute.
- **`prof`:** `aktuell`, `anderer`, `ohne_angabe` (die Prüfung nennt keinen) oder `aktuell_fehlt` (das Fach nennt keinen, dann wird nicht verglichen).
- **`alter_jahre`:** Tage bis zum Stichtag durch 365,25, nie negativ. Ohne `datum` der Prüfung `null`, die App sagt dann „Datum fehlt, Alter unbekannt“ und rät nicht aus dem Titel.
- **`gewicht`:** Gewicht des Profs mal `0,5^(alter / halbwert)`. Das Gewicht des Profs ist der Eintrag in `profs` (bei mehreren Namen der höchste), sonst 1 für den aktuellen Prof, sonst `unbekannt`. Blätter mit `art: uebung` haben fest `uebung`. `null`, wenn es auf einer Annahme beruhen würde: ohne Datum, oder wenn der aktuelle Prof fehlt und `profs` nichts sagt.

`PruefungKurz` trägt die Einschätzung nur in der App, die MCP-Listen bleiben unverändert. Eine KI-Probeprüfung hat keine Einschätzung. Was daraus je Thema folgt, steht unter [Was kommen könnte](ki-probe.md).

## Je Prüfer (PP3)
Wird nie gespeichert, sondern beim Anzeigen berechnet (`altpruefung::je_prof`), aus den echten Prüfungen eines Fachs (keine KI-Probe). Je Name in `prof` (Groß- und Kleinschreibung zählt nicht, angezeigt wie in der ältesten Prüfung; nennt eine Prüfung zwei Namen, zählt sie für beide): `pruefungen`, `punkte`, `zuletzt` und `heatmap` (Familien und Kapitel wie oben, nur aus den Prüfungen, die nicht zurückgehalten sind). Eine zurückgehaltene Prüfung (`unberuehrt`) zählt nur mit ihren Punkten (`max`, sonst die Summe der Teilaufgaben) und in `zurueckgehalten`, nie mit Familien oder Kapiteln. `aktuell` heißt: das Fach nennt diesen Namen in `prof`; diese Zeilen stehen vorn. `naechster` ist der `prof` des Fachs, sonst `null`; `ohne_prof` zählt die Prüfungen ohne Namen. In der App steht das unter „Wer prüft was“ im Reiter Prüfung, auf Heute führt je Fach mit Prüfung „Auswerten“ dorthin; über die Brücke liefert `pruefungen` mit `fach` es als `je_prof`.

## PDF einer Altprüfung
PDFs liegen nie im Vault-Git (Regel 9). Die Prüfung nennt nur `link`, etwa `alt.pdf#page=47`, an der Prüfung oder an einer Teilaufgabe.
- **Verweis:** Nur ein einfacher Dateiname auf `.pdf` zählt, ohne `/`, `\` und `:`. Der Link stammt aus einer Datei, die synchronisiert und von einer KI geschrieben sein kann, darf also keinen Pfad nennen. Eine Web-Adresse ist kein lokales PDF. `#page=<n>` ist die Seite ab 1, weitere Angaben mit `&` werden ignoriert.
- **Suche:** zuerst `quellen/dateien/<name>` im Vault, dann die Ordner dieses Geräts mit ihren Unterordnern; gibt es den Namen dort mehrmals, gilt er als nicht eindeutig. Die Ordner wählt man in der Probeprüfung oder unter Einstellungen › Daten; sie stehen in `.lern/pdf-ordner` (einer pro Zeile) und bleiben auf dem Gerät, typisch ist die lokale Kopie von Drive. Siehe [PDF-Ordner](pdf-quellen.md). Beim Anlegen einer Prüfung kommen PDFs von selbst dorthin, siehe [Gebiete](gebiete.md).
- **Ausschnitt (seit 0.9):** Eine Teilaufgabe kann `ausschnitt: {x, y, b, h}` tragen: wo ihre Aufgabe auf der Seite ihres `link` steht, in Anteilen der Seite ab links oben (0 bis 1, Breite und Höhe über 0, innerhalb der Seite). Die Probeprüfung zeigt dann in der PDF-Ansicht jede Teilaufgabe nur als diesen Ausschnitt, untereinander; „Ganzes PDF“ zeigt das ganze Dokument. Eine Teilaufgabe ohne Ausschnitt behält den Knopf zu ihrer Seite. Ein Wert, der kein solcher Rahmen ist, gilt als nicht gesetzt; die Prüfung wird deshalb nie als kaputt gemeldet, `pruefung_pruefen` warnt. Setzen lässt er sich über die Brücke (`pruefung_schreiben` mit `aendern`).
- **Fehlt die Datei,** sagt die App das und zeigt den Aufgabentext. Dasselbe gilt, wenn das PDF sich nicht öffnen lässt. Die Uhr hängt nie am PDF.
- **Größe:** bis 256 MB. Die Datei geht als Ganzes über die IPC an pdf.js im Fenster, so bleiben Asset-Scope und CSP unverändert.
- **Lösungen:** Der `link` kann auf eine Sammlung zeigen, in der auch Lösungen stehen. Die App kann das nicht erkennen und zeigt das PDF, wie es ist.

## Themen ordnen und anlegen
Die Reihenfolge entsteht aus `kapitel`, `knr`, `nr`, dann dem Titel (siehe „thema“ in [FORMAT.md](../FORMAT.md)). Fortschritt, Knoten, Notizen und Prüfungen verweisen auf die `id`. Darum ändert das Verschieben nur diese Zeilen, dazu `kapitel_titel` beim Wechsel des Kapitels, nie die `id`, den Dateinamen oder den Text.
- **Im Kapitel** bleiben die vorhandenen Positionen (`knr`, `nr`) und werden neu verteilt: Die Nummern bleiben lückenlos, nur die Themen wechseln den Platz.
- **In ein anderes Kapitel:** Das Thema nimmt die Stelle ein, die nachfolgenden rücken auf, am Ende entsteht die nächste ganze Nummer. Es übernimmt `kapitel_titel` des Ziels. Das alte Kapitel schließt die Lücke. Ein neues Kapitel bekommt die nächste Nummer. Ohne Kapitel entfallen beide Zeilen.
- **Ohne brauchbare Nummern** (fehlend oder doppelt, der Titel entscheidet): Das Zielkapitel wird nach der neuen Reihenfolge mit `nr` 1 bis n nummeriert, `knr` entfällt dort. Verlässt ein Thema so ein Kapitel, bleibt der Rest unberührt.
- **Alles oder nichts:** Alle betroffenen Dateien werden vorher geprüft, ein Schreibfehler setzt die schon geschriebenen zurück. Betrifft der Zug ein Thema mit `herkunft`, ändert sich nichts.
- **Neues Thema:** Datei `themen/<id>-<slug>.md` mit `fach`, und je nach Ziel `kapitel`, `kapitel_titel`, `knr` und `nr`, am Ende des Kapitels. Der Text bleibt leer, Inhalte kommen über den MCP.
