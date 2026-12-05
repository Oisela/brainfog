# Lektionen archivieren

Eine Lektion lässt sich ins Archiv legen, ohne dass etwas gelöscht wird (0.8.22). Gedacht für ganze Fächer oder Themen auf einmal, aber auch für einzelne Lektionen.

## Format

Zwei Arten von Zeilen in `journal/` (nur angehängt, nie geändert). Kein Feld in der Lektionsdatei: Ein neuer Import schreibt importierte Lektionen (`herkunft`) neu und würde ein Feld überschreiben.

```json
{"art":"lektion_archiviert","lektion":"<id>","quelle":"bruecke","t":"…"}
{"art":"lektion_zurueckgeholt","lektion":"<id>","quelle":"bruecke","t":"…"}
```

- Eine Zeile je Lektion. `quelle` ist `tutor` oder `bruecke`, bei der Nutzerin oder dem Nutzer fehlt sie.
- Die späteste Zeile je Lektion gilt. Zeilen ohne gültige `lektion` zählen nicht.
- Additiv: keine neue Schema-Version, keine Migration.

## Wirkung

- `objekte::list` lässt archivierte Lektionen weg (Listen, Heute, Plan, `lage`, Themenblöcke). `objekte::list_mit_archiv` und `objekte::find` sehen sie weiter. Wo gerechnet oder geprüft wird, bleiben sie dabei: das Gehirn (die Beherrschung eines Knotens läuft über seine Lektionen, der Lernstand bleibt also), `lern pruefe` und der Umzug.
- Datei, Lernstand und Logs bleiben unberührt. Zurückholen macht alles wieder sichtbar.
- Ein Import findet die Datei wie bisher und aktualisiert sie, archiviert bleibt sie.

## Brücke

`lektionen_archivieren` (`fach` oder `thema` oder `lektionen`, `archiviert`, `trocken`); `docs/MCP.md`.
