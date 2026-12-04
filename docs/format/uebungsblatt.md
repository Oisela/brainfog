# Übungsblatt

Additiv seit 1. 11., keine Versionserhöhung. Alles hier ist optional: Ein Fach ohne Blatt und ein Blatt ohne Abgabe funktionieren. Code: `lern_core::blatt`.

Ein Blatt ist die Pflicht der Woche, aber nichts ist an eine Woche gebunden: Es gibt weder Wochennummer noch festen Rhythmus, und jede Frist lässt sich jederzeit ändern.

## Datei
Eine Datei `typ: pruefung` in `faecher/<fach>/pruefungen/` mit `art: uebung`, wie schon bisher. Dazu kommen optional `abgabe` und `abgabe_ab`, am Blatt und je Teilaufgabe.

```markdown
---
id: 01M6…
typ: pruefung
schema: 1
titel: Blatt 3
fach: 01M6…
art: uebung
abgabe: 2026-11-06T23:59:00+01:00
abgabe_ab: 2026-11-05
link: blatt3.pdf
teilaufgaben:
- nr: '1a'
  punkte: 1.0
  titel: Linsengleichung
  themen: [01M6…]
  quelle: Skript 4.2
  link: skript.pdf#page=81
  hinweise:
  - Erst den Strahlengang skizzieren.
  - Das Vorzeichen von $b$ prüfen.
- nr: '2'
  punkte: 1.0
  abgabe: 2026-11-13
---
```

- **`abgabe`** ist ein ISO-Datum oder ein Zeitpunkt: `2026-11-06`, `2026-11-06T23:59` oder mit Versatz wie oben.
- **`abgabe_ab`** öffnet ein Zeitfenster, in derselben Form. Es darf nicht nach `abgabe` liegen.
- **Je Teilaufgabe** dürfen beide stehen. Eine Teilaufgabe ohne eigene Frist folgt dem Blatt.
- **`hinweise`** sind Texte für die Hilfeleiter, eine Liste. `quelle` und `link` sind die Skriptstelle, sie heißen wie bei jeder Teilaufgabe.
- **`punkte`** bleibt Pflicht jeder Teilaufgabe, sonst läse eine ältere App das Blatt als kaputt. Ein Blatt wird nicht nach Punkten bewertet: Ohne Angabe schreibt die App `1`, die Teilaufgaben wiegen dann gleich.
- **`nr`** steht immer als Text in der Datei, damit aus `1.10` keine Zahl wird.

Gelesen wird tolerant: Eine Frist, die sich nicht lesen lässt, gilt als nicht gesetzt, das Blatt bleibt sichtbar. Beim Schreiben über die App ist sie ein Fehler.

## Was ein Blatt nicht ist
- **Keine Altprüfung:** Ein Blatt macht ein Gebiet nicht zum Fach, siehe [Gebiete](gebiete.md). Im Ausblick zählt es wie bisher als Übung, siehe [Was kommen könnte](ki-probe.md).
- **Keine Probeprüfung:** Es steht unter „Aufgaben“, nicht unter „Probeprüfungen“.
- **Kein Termin:** `prio` und `datum` des Fachs ändern daran nichts, und nichts daran ändert Sperren oder FSRS.

Ein Blatt mit `unberuehrt: true` bleibt verborgen wie jede zurückgehaltene Prüfung.

## Anlegen und ändern
`blatt::blatt_schreiben` legt ein Blatt an oder ändert es, das Kommando heißt `blatt_schreiben`, die Eingabe `BlattEingabe`. Der Tutor schreibt denselben Weg, nach dem Klick in seiner Vorschau, siehe [Werkzeuge und Skills](tutor-werkzeuge.md).

- **Ohne `id`** entsteht ein neues Blatt. `fach` und `titel` sind Pflicht.
- **Mit `id`** ändert sich nur, was genannt ist. Ein leerer Text entfernt ein Feld, `null` lässt es stehen.
- **`teilaufgaben`** ersetzt die Liste. Eine Teilaufgabe behält unter ihrer `nr`, was die Eingabe nicht nennt, auch Felder, die die App nicht kennt. Fehlt eine `nr`, ist die Teilaufgabe weg, ihre Zeilen im Log bleiben.
- **Abgelehnt** wird, was nicht passt: leerer Titel, doppelte `nr`, unlesbare Frist, ein Fenster, das vor seinem Beginn endet, ein anderes Fach, eine echte Prüfung statt eines Blatts, ein Blatt mit `herkunft`. Dann wird nichts geschrieben.
- **Von Hand** reichen Name, Abgabe und Teilaufgaben in einer Zeile (`blatt_neu`). `5` heißt 1 bis 5, sonst ist es eine Liste wie `1a, 1b, 2`. Alles außer dem Namen darf leer bleiben.

- **Aus dem PDF** (0.8.21, T1b): `blatt::aus_pdf::anlegen`, in der App „Aus PDF lesen“ und „Anlegen“ mit PDF beim Blatt von Hand, über die Brücke `blatt_aus_pdf`. Den Text liest der Code (pdf.js, wenn die App das PDF so gelesen hat, wie es jetzt ist, sonst lopdf, höchstens 20 Seiten), die Nummern auch: Zeilen, die mit „Aufgabe“, „Beispiel“, „Bsp“, „Problem“, „Exercise“ oder „Task“ und einer Zahl beginnen (danach nichts, ein Zeichen wie „:“ oder „)“ oder ein großgeschriebener Titel; ein kleingeschriebenes Wort wie in „Beispiel 2 zeigt …“ ist ein Satz, keine Aufgabe; „Aufgabe 1a)“ ist 1 mit Teil a), sonst nummerierte Zeilen („1.“, „2)“, nur ab zwei); darunter Teilaufgaben „a)“ oder „a.“ am Zeilenanfang und „(a)“ nach einem Leerzeichen, nur in Reihenfolge. Eine Aufgabe geht mit derselben oder der nächsten Nummer weiter, eine andere ist eine Erwähnung. Erkennt der Code nichts, wird abgelehnt, und die Nummern kommen von Hand (`nummern`, wie bei `blatt_neu`). Der Titel ist ohne Angabe „Blatt 10“ aus dem Dateinamen, `link` das PDF. Gibt es im Fach schon ein Blatt mit diesem `link`, wird abgelehnt.

Name, Abgabe und „möglich ab“ ändert man im offenen Blatt.

## Stand einer Teilaufgabe
Der Stand wird nie gespeichert, sondern aus `sitzungen/` gelesen.

- `{art:"blatt_stand", blatt, nr, stand, quelle?}`: `stand` ist `allein`, `hilfe` oder `offen`. Pro Teilaufgabe zählt je Kalendertag die letzte Zeile: Ein Fehlklick lässt sich am selben Tag zurücknehmen und hinterlässt nichts. `quelle: tutor` (additiv seit 9. 11.) heißt, der Tutor hat die Zeile über die Brücke geschrieben (`blatt::stand_vom_tutor`). Seine `hilfe` ist kein Fehlklick: Spätere Zeilen des Tutors am selben Tag (`allein`, `offen`) nehmen sie nicht zurück. des Nutzers eigener Klick danach (ohne `quelle`) gewinnt und korrigiert sie, denn er hat Vorrang. Als `hilfe` zählt, sobald vom Tutor ein Anstoß, ein Hinweis, der Ort eines Fehlers, ein Teilschritt oder die Lösung kam.
- `{art:"blatt_ansatz", blatt, nr, text}`: der eigene Ansatz, die letzte Zeile gilt.

**Was es zählt:** `allein` ist ein guter Beleg wie „gut“, `hilfe` höchstens wie „schwer“, jeweils mit vollem Gewicht auf die Knoten der Teilaufgabe (`themen`, `lektionen`, `hauptknoten`). Ohne Knoten spricht die Teilaufgabe direkt für ihre Themen, wie eine Lektion. Stufen ändern sich dadurch nicht.

**Was wiederkommt:** Eine Teilaufgabe mit Hilfe ist 2 Tage nach der letzten Hilfe wieder dran, bis sie dann allein gelingt (siehe „Was gekonnt ist“). Das ist eine Regel für alles: `wieder` am Blatt, die nächsten Schritte der Steuerung und `nochmal_rechnen`. Ohne Lektion steht sie dann selbst unter den nächsten Schritten. Hat sie `lektionen`, kommt sie stattdessen als diese Lektion wieder: Der Stand ist ein Versuch der Lektion, und für die Lektion gelten die Regeln aus [Steuerung](steuerung.md).

Die Themen einer Teilaufgabe zeigt die App erst nach der ersten Antwort, denn das Thema verrät die Methode.

**Was gekonnt ist:** Für die Prüfung zählt eine Teilaufgabe erst als gekonnt, wenn sie `allein` gelöst ist, mindestens 2 Tage nach der letzten Hilfe (`KANN_NACH_HILFE_TAGE`). Am Tag danach erinnert man sich noch an den Weg. Gesehen oder nachvollzogen zählt nie. `blatt::nochmal_rechnen` nennt alle Teilaufgaben mit Hilfe, die noch nicht gekonnt sind: `hilfe_am`, `ab` (ab dann zählt `allein`) und `dran` (`ab` ist erreicht). Zurückgehaltene Blätter fehlen. Über die Brücke steht die Liste in `heute` unter `nochmal_rechnen`.

**Über die Brücke:** `blatt_stand{blatt, nr, stand, ansatz?}` schreibt dieselben Zeilen wie der Klick in der App, dazu `quelle: tutor`, mit der Freigabe und der Spur der Brücke, siehe [MCP](../MCP.md).

## Hilfeleiter
Beim Rechnen, je Teilaufgabe, in dieser Reihenfolge, jede Stufe auf Klick: eigener Ansatz, eigene Notiz, Skriptstelle, Hinweis, zuletzt Tutor. Das ist eine Reihenfolge, keine Sperre.

## Notiz zur Aufgabe
Eine Notiz verknüpft sich additiv über `aufgaben` im Frontmatter: eine Liste aus IDs, tolerant auch eine einzelne ID. Eine ID ist das Blatt (`01M6…`), eine Teilaufgabe (`01M6…#1a`) oder eine Lektion. Alles andere ist kein Verweis. Das Blatt liest das Feld nur, gesetzt wird es im Bereich „Notizen“.

## Abgabe auf Heute
`blatt::abgaben_nah` nennt Blätter mit einer Frist in den nächsten drei Tagen, heute eingeschlossen, an denen noch nicht alles allein gelöst ist. Es zählt die nächste Frist der noch offenen Teilaufgaben. Das gilt auch in einem Gebiet: Ein Datum ist ein Datum, und die Zeile drängt sich vor nichts.
