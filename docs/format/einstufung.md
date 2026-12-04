# Einstufung pro Thema

Additiv seit 7. 11., keine Versionserhöhung und keine neue Datei im Vault, nur eine neue Ereignisart in `fortschritt/`. Code: `lern_core::einstufung`, im MCP die Werkzeuge `einstufung_fragen` und `einstufung_auswerten`. Die App nutzt dieselben Funktionen (Knopf „Einstufen“ an jedem Thema im Fach).

Ein kurzer Test vor dem Lernen eines Themas: Was kann ich schon, was ist unsicher, was fehlt? Daraus folgt, welchen Lernpfad ich nehme, welchen ich überspringe und welche Grundlage ich zuerst brauche. Es wird nichts neu geschrieben und kein Modell läuft: Die Fragen sind vorhandene Karten und Aufgaben, die Auswertung rechnet der Kern.

## Fragen
Gefragt wird je Knoten des Themas (`themen` des Knotens nennt es, ohne `art: aufgabe`), höchstens **2 Fragen je Knoten**, in dieser Reihenfolge:
1. **Karten** des Knotens wie unter [Karten](karten.md): die Knoten-Karte und Verwechslungskarten, in denen er vorkommt. Gesperrte Karten zählen mit, denn die Einstufung kommt vor dem Lernen.
2. **Aufgaben** (Lektionen mit `rolle`), die den Knoten in `knoten` oder `lehrt` nennen: je Aufgabe der erste Schritt mit `:::frage`, der den Knoten lehrt, sonst ihr erster Schritt mit `:::frage`. Nie Altaufgaben aus einer Prüfung mit `unberuehrt: true`, sie verrieten, was sie fragt (dieselbe Funktion wie in der Steuerung, aber auch nach einer abgegebenen Probeprüfung nie; IDs ohne Rücksicht auf Groß- und Kleinschreibung).

Eine Frage, die mehrere Knoten des Themas betrifft, zählt für jeden von ihnen. Knoten ohne Karte und ohne Aufgabe stehen in `ohne_frage`.

```json
{
  "thema": {"id": "01M6…", "titel": "Linsen"},
  "fragen": [{"id": "karte:01M6…", "knoten": ["01M6…"], "frage": "Wie lautet die Formel für „Linsengleichung“?",
              "optionen": [], "richtig": [], "eingabe": false, "antwort": "$1/f = 1/g + 1/b$"},
             {"id": "aufgabe:01M6…#s-ansatz", "knoten": ["01M6…"], "frage": "…",
              "optionen": [{"index": 0, "text": "…"}, {"index": 1, "text": "…"}], "richtig": [1], "eingabe": false, "antwort": "…"}],
  "ohne_frage": [{"id": "01M6…", "titel": "Abbildungsmaßstab"}]
}
```
- `id` ist `karte:<karten-id>` oder `aufgabe:<lektion>#<schritt>`. Sie ist auf jedem Gerät gleich, die Auswertung sucht die Frage damit wieder.
- `optionen` gibt es bei Multiple Choice (MC-Karte, Aufgabe mit Auswahl); `index` ist der Platz in der Datei, `richtig` sind diese Plätze.
- `eingabe` ist `true` bei einer Aufgabe mit Zahl oder Formel (` ```antwort ` mit `art: zahl` oder `ausdruck`, [Lektion](lektion.md)): Der Lernende tippt das Ergebnis, der Antwortprüfer des Kerns (`lern_core::pruefen`, derselbe wie im Spieler) prüft es (seit 7. 11., Entscheidung von der Nutzer). Nur die maschinelle Erwartung fehlt in der Frage.
- `antwort` (Markdown) geht wie seit #187 mit und wird erst nach dem Versuch gezeigt: die Rückseite der Karte oder die `:::loesung` der Aufgabe.

## Antworten und Auswertung
Je Frage `{frage, einschaetzung?, gewaehlt?, eingabe?}`:
- Mit `eingabe: true` prüft der Kern den Text in `eingabe`: richtig heißt `gekonnt`, bis auf Faktor oder Vorzeichen richtig `unsicher`, sonst `fehlt`. Eine fehlende oder unpassende Einheit wird wie eine unlesbare Eingabe behandelt (Meldung des Prüfers, noch einmal tippen). Ohne `eingabe`, mit unlesbarer Eingabe oder falscher Einheit wird die Antwort abgelehnt, eine Selbsteinschätzung zählt hier nicht. Die App prüft jede Eingabe gleich nach dem Tippen (`einstufung::eingabe_pruefen`, liest nur) und zeigt die Meldung.
- Mit `optionen` prüft der Kern `gewaehlt` (Plätze in der Datei): genau die richtigen gewählt heißt `gekonnt`, sonst `fehlt`. Ohne `gewaehlt` wird die Antwort abgelehnt, eine Selbsteinschätzung zählt hier nicht.
- Ohne `optionen` schätzt der Lernende sich nach dem Blick auf die Antwort selbst ein: `einschaetzung` ist `gekonnt`, `unsicher` oder `fehlt`.
- Unbeantwortete Fragen zählen nicht. Eine unbekannte Frage, eine Auswahlfrage ohne `gewaehlt`, eine Eingabefrage ohne lesbare `eingabe` oder eine andere ohne Einschätzung wird abgelehnt, dann wird nichts geschrieben.

**Je Knoten:** alle seine Antworten `gekonnt` → `gekonnt`, alle `fehlt` → `fehlt`, sonst `unsicher`. Knoten ohne Antwort bekommen kein Ergebnis. `geprueft` ist `true`, wenn der Kern alle Antworten des Knotens geprüft hat (Auswahl oder Eingabe), sonst `false` (mindestens eine Selbsteinschätzung).

**Empfehlung** (Lernpfade sind Lektionen ohne `rolle`, die einen Knoten in `knoten` oder `lehrt` nennen):
- `lernpfade`: Lernpfade, die einen Knoten mit `unsicher` oder `fehlt` lehren. Das sind die, die sich lohnen.
- `ueberspringen`: Lernpfade, deren Knoten **alle** zum Thema gehören, eingestuft und `gekonnt` sind. Ein Pfad mit einem Knoten ohne Ergebnis (nicht gefragt, nicht beantwortet oder aus einem anderen Thema) steht in keiner der beiden Listen, denn über ihn sagt der Test nichts.
- `grundlagen`: Prämissen (`folgt_aus`) eines Knotens mit `unsicher` oder `fehlt`, die nicht zum Thema gehören und im [Lernstand](lernstand.md) noch nicht `sitzt` sind, je mit den Lernpfaden, die sie lehren. Die kommen zuerst.

```json
{
  "thema": "01M6…",
  "knoten": [{"id": "01M6…", "titel": "Linsengleichung", "ergebnis": "unsicher", "geprueft": false}],
  "empfehlung": {
    "lernpfade": [{"id": "01M6…", "titel": "Dünne Linsen"}],
    "ueberspringen": [],
    "grundlagen": [{"id": "01M6…", "titel": "Brechungsgesetz", "lernpfade": [{"id": "01M6…", "titel": "Brechung"}]}]
  }
}
```

## Ereignis in `fortschritt/`
Nur anhängen, Logs nach Regel 6. Je eingestuftem Knoten eine Zeile:

`{art:"einstufung", objekt, thema, ergebnis:"gekonnt"|"unsicher"|"fehlt", geprueft}`

- `objekt` ist die Knoten-ID, `thema` das eingestufte Thema, `geprueft` wie oben (vom Kern geprüft oder selbst eingeschätzt). Leser setzen ein fehlendes `geprueft` als `false`.
- Im [Lernstand](lernstand.md) ist das ein Beleg mit `g` 1: gekonnt 0,9, unsicher 0,5, fehlt 0,1. Je Knoten zählt nur die **jüngste** Einstufung, ältere übergeht der Leser (beim Lesen gerechnet, nichts wird gelöscht). Einstufungen allein ergeben so höchstens „wackelig“ (Stärke 0,45 bei `gekonnt`, auch nach vielen Einstufungen), „sitzt“ braucht weitere Belege durch echtes Üben wie Karten oder Aufgaben (Entscheidung von Decided 7. 11.). Zeilen ohne gültige Zeit `t` zählen nicht und verdrängen auch keine gültige. Der [Verlauf](verlauf.md) wird ebenso gerechnet: Eine neue Einstufung ersetzt die frühere auch an den vergangenen Tagen, der Verlauf früherer Tage ändert sich also. Das ist gewollt, denn die Einstufung ist eine Momentaufnahme und kein Lernereignis.
- Die Einstufung ändert keine Stufe C/H/A, keine Karte (kein `review`, also kein FSRS-Stand) und keine Lektion. Leser, die die Art nicht kennen, übergehen die Zeile.
- Die Empfehlung wird nicht gespeichert. Sie gilt für den Moment der Auswertung; wer sie später braucht, stuft erneut ein oder liest den Lernstand.
