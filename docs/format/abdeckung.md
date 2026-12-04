# Abdeckung der Lernpfade

Additiv seit 6. 11., kein neues Feld und keine Datei. Code: `lern_core::abdeckung`.

Die Abdeckung vergleicht, was im Skript steht und was in Prüfungen gefragt wurde, mit dem, was die Lernpfade eines Fachs lehren. Sie wird nie gespeichert, sondern bei jedem Lesen aus dem Vault gerechnet, ohne Modell. App (Fach › Bearbeiten › „Abdeckung der Lernpfade“) und MCP-Werkzeug `abdeckung` bekommen sie aus derselben Funktion.

## Was verglichen wird
- **Skript:** jeder Abschnitt des [Leseplans](leseplan.md), auch Videos und optionale. Ohne Leseplan gibt es diese Liste nicht.
- **Prüfung:** jede Teilaufgabe der Prüfungen des Fachs, die als Beleg zählen wie im [Ausblick](ki-probe.md): nie `unberuehrt`-Prüfungen (sie verrieten, was sie fragen) und nie KI-Probeprüfungen (sie sind kein Skript und keine Prüfung).
- **Lernpfade:** die Lektionen des Fachs ohne `rolle`.

## Wann ein Lernpfad etwas abdeckt
Ein Lernpfad deckt ein Thema ab, wenn sein `thema` es nennt, und einen Knoten, wenn er ihn in `knoten` oder `lehrt` nennt. `lernpfade` heißt nur: Es gibt einen Lernpfad zum selben Thema oder Knoten. Es heißt nicht, dass er diesen Abschnitt vollständig lehrt, und sagt nichts über den Lernstand.
- **Abschnitt:** abgedeckt über seine `themen`, die Knoten in seinem `knoten` (seit 11. 11.) und die Knoten, deren `quellen` eine Seite des Abschnitts nennen (`quelle:<id>#S<seite>`). Die Seiten sind die der Quelle, deren `datei` der Dateiname im `link` des Abschnitts ist. Sie beginnen bei `#page=` des Links, sonst bei der ersten Zahl von `seiten`, und reichen so weit, wie `seiten` lang ist (`81-94` sind 14 Seiten, eine einzelne Zahl ist eine Seite). Ohne Link auf eine Datei zählen nur die `themen`.
- **Teilaufgabe:** abgedeckt über ihre Themen, zugeordnet wie im Ausblick (`themen` als ID oder Titel, sonst das `thema` ihrer `lektionen`, sonst die Themen des `hauptknoten`), und über den `hauptknoten` selbst.

## Ergebnis
```json
{
  "fach": "01M6…",
  "leseplan": true,
  "pruefungen": 3,
  "abschnitte": [{"nr": "4.2", "titel": "Dünne Linsen", "quelle": "Skript Kapitel 4", "seiten": "81-94",
                  "themen": [{"id": "01M6…", "titel": "Linsen"}], "lernpfade": [{"id": "01M6…", "titel": "Linsengleichung"}]}],
  "teilaufgaben": [{"pruefung": "01M6…", "pruefung_titel": "Prüfung März 2025", "nr": "2b", "titel": "Fernrohr",
                    "punkte": 6.0, "uebung": false, "themen": [], "lernpfade": []}],
  "nur_lernpfad": [{"id": "01M6…", "titel": "Geschichte der Optik"}]
}
```
- **Fehlt in den Lernpfaden:** ein Abschnitt oder eine Teilaufgabe mit leerem `lernpfade`. `themen` sagt, für welches Thema ein Lernpfad fehlt; ist es auch leer, fehlt zuerst die Zuordnung.
- **Steht nur in den Lernpfaden:** `nur_lernpfad` sind Lernpfade, die keinen Abschnitt und keine Teilaufgabe abdecken. Das ist kein Fehler, es heißt nur: Dafür gibt es weder Skript noch Prüfung, also auch keine Notation, an die sich der Lernpfad halten könnte. Gibt es weder Leseplan noch Prüfung, bleibt die Liste leer, denn dann ist nichts zu vergleichen.
- `pruefungen` zählt die Prüfungen, deren Teilaufgaben in der Liste stehen (Übungsblätter zählen nicht mit). `uebung: true` an einer Teilaufgabe kennzeichnet Aufgaben aus Übungsblättern.

## Beim Bauen
Die Bauanleitung (`bauanleitung` mit art `lernpfad`) und der Prompt `lernpfad_bauen` sagen der KI: zuerst `abdeckung` lesen, das Fehlende zuerst bauen, Notation und Begriffe aus dem Skript des aktuellen Prüfers nehmen und den Abschnitt als Quelle nennen.
