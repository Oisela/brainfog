# Was kommen könnte, KI-Probeprüfungen und Mini-Tests

Additiv seit 31. 10., keine Versionserhöhung. Alles hier ist optional: Ein Fach ohne Prüfung, ohne Termin und ohne Altprüfung funktioniert wie zuvor. Code: `lern_core::ausblick`, `lern_core::kiprobe`, `lern_core::minitest`, dazu `lern_ki_http::probe_erzeugen`.

Drei Stufen stehen im Reiter „Probeprüfungen“ eines Fachs getrennt voneinander, nach Wichtigkeit: die echten Altprüfungen, die KI-Prüfungen und einzelne Aufgaben als Mini-Tests. Der Reiter erscheint, sobald es Prüfungen oder MC-Fragen gibt oder ein API-Schlüssel hinterlegt ist. Blätter (`art: uebung`) stehen unter „Aufgaben“, siehe [Übungsblatt](uebungsblatt.md).

## Was kommen könnte
Wird nie gespeichert, bei jedem Lesen aus dem Vault gerechnet, ohne Modell (`ausblick::lage`, MCP-Werkzeug `ausblick`).

**Belege:** Prüfungen mit `art` `pruefung` und `gedaechtnisprotokoll` zählen als Sitzungen. `uebung` und `altfragen` zählen als Übungen, dazu die Lektionen mit `rolle: uebung`, die an keiner Prüfung hängen; alle diese Lektionen zusammen wiegen wie ein Blatt. Nie Beleg sind `unberuehrt`-Prüfungen samt ihren Lektionen und KI-Probeprüfungen: Die einen verrieten, was sie fragen, die anderen würden die Vermutung einer KI zu ihrem eigenen Beleg machen.

**Zuordnung:** Eine Teilaufgabe gehört zu ihren `themen` (ID oder Titel), sonst zum `thema` ihrer `lektionen`, sonst zu den Themen ihres `hauptknoten`. Bei mehreren Themen werden die Punkte gleich verteilt. Teilaufgaben ohne bekanntes Thema zählen nicht mit und stehen als Zahl daneben.

**Gewicht** einer Prüfung ist das `gewicht` aus [Altprüfung](altpruefung.md). Wo es `null` wäre, nimmt der Ausblick an: für einen unklaren Prof `profs.unbekannt`, für eine Prüfung ohne Datum eine Halbwertszeit Alter. Die Annahmen werden im Hinweis genannt. Je Teilaufgabe zählt ihr Anteil an den Punkten der Prüfung, damit eine Prüfung mit 100 Punkten eine mit 40 nicht überstimmt. Übungen zusammen wiegen höchstens halb so viel wie die Prüfungen: Es gibt viele davon, und geübt ist nicht gefragt.

**In der App** ist das eine kompakte Tabelle: Thema, drei Punkte für die `einordnung`, Prüfungen, Übungen, Punkte. Das Wort steckt im Punkt, die ganzen Zahlen stehen beim Drüberfahren.

**Ehrlich begrenzt:** `unsicher` gilt bei weniger als 4 Sitzungen oder wenn die Sitzungen mit gesichertem Gewicht zusammen unter 1,5 wiegen. Dann sagt die App „Kam vor“ und die nackten Zahlen („in 2 von 2 Prüfungen, etwa 13 Punkte“), dazu „Das ist ein Hinweis, keine Vorhersage“. Sonst gilt nach dem gewichteten Anteil der Sitzungen: ab 0,6 `oft`, ab 0,25 `manchmal`, darunter `selten`. Prozente und das Gewicht selbst gehen nicht in die Ausgabe.

| `einordnung` | Bedeutet |
|---|---|
| `oft`, `manchmal`, `selten` | nur bei genug Material |
| `kam` | kam in einer Prüfung vor, bei wenig Material |
| `nur_uebung` | nur in Übungen |
| `nie` | bisher nicht gefragt, kann trotzdem kommen |

**Ohne Prüfung im Fach:** kein Ausblick, die App zeigt nichts. Übungen allein reichen nur, wenn das Fach einen Termin nennt (`datum` oder `termine`).

## KI-Probeprüfung
Eine Datei `typ: pruefung` in `faecher/<fach>/pruefungen/` mit `art: ki_probe`. Eine ältere App-Version meldet sie als unlesbare Prüfung und zählt sie nicht, das ist die sichere Seite.

```markdown
---
id: 01M6…
typ: pruefung
schema: 1
titel: KI-Probeprüfung 1
fach: 01M6…
art: ki_probe
ki: ungeprueft
dauer: 90
max: 40
quelle: claude-opus-5-5, erzeugt am 2026-10-31
teilaufgaben:
- nr: '1'
  punkte: 25
  titel: Fermigas in 2D
  themen: [01M6…]
- nr: '2'
  punkte: 15
  titel: Phononen der Kette
  themen: [01M6…]
---
Von einer KI erzeugt, von niemandem geprüft.

## 1

:::frage
Aufgabenstellung mit $Formeln$.
:::

:::loesung
Ganzer Lösungsweg.
:::

## 2

:::frage
…
:::

:::loesung
…
:::
```

- **Eine Datei:** Die Texte stehen im Körper, nicht in Lektionen. So erscheint nichts davon als Aufgabe eines Themas oder im Reiter „Aufgaben“. Der Kern liest sie als `altaufgaben` der Teilaufgabe, der Ablauf einer Probeprüfung ist derselbe wie bei einer echten Prüfung: Uhr, Teilaufgaben, Punkte, Selbstkorrektur, die Lösung erst nach der Abgabe.
- **Nie echte Prüfung:** Sie fehlt in der Heatmap, im Ausblick, beim Vorschlag „unberührt“ und als Vorbild der Bauanleitung. Bei `ki_probe` gibt es keine Einschätzung nach Prof und Alter.
- **Selbstkorrektur zählt:** Punkte und Fehlertypen einer durchgerechneten KI-Probeprüfung gehen wie jede Probeprüfung in Lernstand und Steuerung, denn sie zeigen, was der Lernende gerechnet hat.
- **Gleiche Prüfung auf beiden Wegen:** `kiprobe::pruefe` verlangt `ki: ungeprueft`, `dauer`, je Teilaufgabe `themen`, Punkte über 0 und einen Abschnitt `## <nr>` mit `:::frage` und `:::loesung`. `max` muss zur Summe passen. `datum`, `prof`, `link`, `herkunft`, `ki_bestaetigt`, `unberuehrt: true` und `lektionen` gehören nicht hinein. Ein Fehler heißt: Es wird nichts gespeichert.

### Bestätigen
`ki: ungeprueft` bleibt stehen, bis der Nutzer in der App „Stimmt, als geprüft markieren“ klickt. Die App ändert dann nur die Zeilen `ki: geprueft` und `ki_bestaetigt`:

| `ki_bestaetigt` | Bedeutet |
|---|---|
| `rechnung` | Es gibt eine vollständig korrigierte Probeprüfung davon, der Nutzer hat sie durchgerechnet |
| `nutzer` | Der Nutzer hat sie nur durchgesehen |

Eine durchgerechnete Prüfung bestätigt sich nicht von selbst, denn eine falsche Lösung kann beim Korrigieren unbemerkt bleiben. Über die Brücke geht es nicht: Was über MCP ankommt, ist `ki: ungeprueft`, auch eine Änderung, und eine KI-Probeprüfung bleibt `art: ki_probe`.

### Themenmischung
`ausblick::plan` macht aus dem Ausblick Dauer, Punkte und je Thema die Punkte, ohne Zufall, damit die App den Plan vor dem Bezahlen zeigen kann.
- **Umfang:** Dauer und Punkte sind der Median der echten Prüfungen, sonst 90 Minuten und ein Punkt je Minute. Je 15 Minuten eine Stelle im Plan, 3 bis 8, höchstens so viele wie Themen.
- **Auswahl:** Alle Stellen bis auf eine gehen an die Themen mit dem größten Gewicht. Die letzte geht reihum an die übrigen, mit jeder weiteren KI-Probeprüfung an ein anderes Thema.
- **Punkte:** nach Gewicht, bei `unsicher` zu 40 % gleich verteilt, sonst zu 15 %. Zwei Prüfungen schließen nichts aus.
- **Ohne Ausblick:** gleich verteilt, reihum über die Themen.

### Über die Brücke
`ausblick` liefert den Plan, `bauanleitung` mit `art: ki_probe` Regeln, Gerüst und Beispiel, `pruefung_schreiben` oder `pruefung_entwurf` nehmen den Text. Siehe [MCP](../MCP.md).

### Aus der App
Der Knopf „Probeprüfung erzeugen“ steht nur da, wenn ein API-Schlüssel hinterlegt ist. Er zeigt zuerst Plan und Höchstkosten, erst „Jetzt erzeugen“ bezahlt.
- **Modell:** `claude-opus-5-5` mit dem Aufwand des geführten Tutors, `max_tokens` 16000.
- **Prompt:** `prompts/tutor/ki-probe.md` im Vault, sonst der mitgelieferte Standard.
- **Kosten:** derselbe Weg wie beim Tutor: Budget-Sperre, Reservierung in `ausgaben/` mit `zweck: "probe"`. Die Aufrufe teilen sich den einen Platz des Tutors.
- **Antwort:** Das Modell gibt die Prüfung mit dem Werkzeug `probe_abgeben` ab, `tool_choice` ist `auto`, weil Opus und Sonnet ein erzwungenes Werkzeug mit 400 ablehnen. Ruft es das Werkzeug nicht auf, schreibt die App nichts und nennt die Kosten.
- **Streng geprüft:** nur bekannte Felder, Nummer aus Ziffern und Kleinbuchstaben, Punkte ganz oder halb, jedes Thema aus dem Plan, Punkte je Thema höchstens 25 % oder 1 Punkt daneben, Summe genau `max`, keine Zeile mit `## `, `:::` oder Code-Zaun. Dann läuft dieselbe Prüfung wie über die Brücke. Es gibt keinen zweiten Versuch ohne Klick.
- **Was das Modell sieht:** den Plan, Thementext und Knoten der geplanten Themen, wenige Aufgaben echter Prüfungen als Muster und die Titel früherer KI-Probeprüfungen. Eine `unberuehrt`-Prüfung kommt dort nicht vor.

## Mini-Tests
Multiple Choice als eigene Stufe vor den großen Prüfungen. Es gibt keine neue Datei: Ein Mini-Test ist eine Runde aus vorhandenen MC-Karten, sein Ergebnis steht in `reviews/`. Er braucht weder Prüfung noch Termin.

**Regel:** MC ist frei wie beim Wiederholen, ab 0.8.5 bei jeder Stufe des Themas (24. 11.); gesperrt bleibt nur eine Karte ohne bekanntes Thema. Die Sperre sitzt im Kern, bei `minitest::starten` und noch einmal bei `minitest::antworten`. Es ist dieselbe Sperre wie beim Wiederholen (siehe [Karten](karten.md)).

- **Fragen:** alles, was heute als MC kommt (`art: mc`, Knoten und Formeln mit `:::mc`). Karten, die schon ohne Optionen kommen, bleiben draußen, sonst würde ein Test ihre Stufe zurückdrehen. Höchstens 10 Fragen, Karten schwacher Themen zuerst, sonst in neuer Reihenfolge.
- **Ereignisse:** `wiederholen_start` mit `minitest: true`, `fach` und optional `thema`, je Antwort ein normales `review` mit `minitest: true`, am Ende `wiederholen_ende`. FSRS, Tiefe, Lernstand, Steuerung und Lernzeit lesen sie wie jede andere Karte. Eine Karte zählt je Test einmal.
- **Ergebnis:** wird nie gespeichert, sondern aus `reviews/` gerechnet. Der Bereich zeigt das letzte Ergebnis mit den Themen, die gehakt haben.

## Vom Tutor korrigieren lassen
Additiv seit 1. 11., für jede Probeprüfung, auch eine echte. Nur mit API-Schlüssel, je Teilaufgabe auf Klick. Code: `lern_core::korrektur`, `lern_ki_http::korrektur_vorschlagen`.

Bei offenen Fragen ist die Selbstkorrektur befangen, gefragt ist, was der Professor geben würde. Bei Ja-oder-Nein-Aufgaben reicht die eigene Korrektur.

- **Was das Programm macht:** Es stellt Aufgabe, Lösung, Höchstpunkte, Antwort und `prof` zusammen, nennt die Höchstkosten vorher, begrenzt die Punkte auf 0 bis Höchstpunkte in halben Schritten und vermerkt, wenn es begrenzen musste. Ohne Aufgabentext gibt es keinen Aufruf. Ohne hinterlegte Lösung oder ohne Zahl gilt der Vorschlag immer als ungewiss.
- **Was das Modell macht:** Es schlägt mit dem Werkzeug `punkte_vorschlagen` Punkte und eine kurze Begründung vor, `tool_choice` ist `auto`. Es läuft `claude-opus-5-5` mit dem Aufwand des geführten Tutors, `max_tokens` 2048, Prompt `prompts/tutor/korrektur.md`. Kommt kein gültiger Vorschlag, entsteht nichts, und die App nennt die Kosten.
- **Antwort:** getippt oder als Foto. Die App verkleinert ein Foto auf 1568 Pixel an der längeren Kante. Es geht nur für diesen einen Aufruf zum Modell und wird nirgends gespeichert; im Log steht nur `foto: true`.
- **Entscheidung:** Ein Vorschlag ändert keine Punkte. Erst was der Nutzer ins Feld übernimmt und speichert, wird eine Korrektur, und er darf die Punkte vorher ändern.

### Ereignisse in `sitzungen/`
- `{art:"probe_antwort", probe, nr, text?, foto?}`: vor dem Aufruf geschrieben, damit nichts Getipptes verloren geht.
- `{art:"probe_tutor_vorschlag", probe, nr, vorschlag, punkte?, max, ungewiss, begrenzt, begruendung, fehler?, modell}`: `vorschlag` ist eine ULID, je `nr` gilt der jüngste.
- `probe_korrektur` bekommt additiv `tutor` (die `vorschlag`-ID) und `tutor_punkte` (was vorgeschlagen war). So steht im Log, dass die Punkte vom Tutor kamen und was daraus wurde. Lernstand und Steuerung lesen das Ereignis wie jede andere Korrektur.
- `ausgaben/`: `zweck: "korrektur"`.

## Was er wählt (0.9, PP2)
Beim Erzeugen wählt er neben der Dauer (`kiprobe::Optionen`, alles optional, ohne Angabe wie bisher):
- **Schwierigkeit:** `leichter`, `wie_echt` oder `schwerer`. Sie steht als Zeile im Plan des Auftrags; das Modell hält sich an Länge und Schritte der Rechnung.
- **Themen:** einzelne oder alle (leer = alle) aus dem Plan. Die Punkte der abgewählten Themen gehen an die gewählten, die Summe bleibt die Höchstpunktzahl. Ein Thema, das nicht im Plan steht, wird abgewiesen, bevor etwas bezahlt ist.
- **Skriptum als zweite Quelle:** Die Abschnitte des Leseplans, zu deren Themen keine Teilaufgabe einer Prüfung gehört (`abdeckung`; Übungsblätter und zurückgehaltene Prüfungen zählen nicht als gefragt), stehen im Auftrag unter „Skriptum: Kapitel, die in keiner Altprüfung gefragt wurden“, mit Nummer, Titel, Quelle und Seiten, dazu (KB7, K4) ein Auszug von höchstens 500 Zeichen vom Anfang der ersten Seite, wenn die Quelle ein gelesenes PDF-Objekt ist (Titel oder Dateiname wie im Leseplan), insgesamt höchstens rund 6 000 Zeichen. Die Seitenzahl des Leseplans wird als PDF-Seite gelesen. Ohne Leseplan entfällt der Abschnitt.

Eine zurückgehaltene Prüfung (`unberuehrt`) fließt bei keiner dieser Wahlen in den Auftrag ein; ein Test spielt alle Schwierigkeiten und Themenwahlen durch.

## Ja/Nein-Rubrik und Konsens (0.9, FL10B)
Reine Auswertung durch Code (`lern_core::rubrik`, Tauri-Befehle `rubrik_bewerten` und `rubrik_konsens`): Ein Prüfer (Mensch oder Modell) liefert nur Ja/Nein je Kriterium, keine freie Note; Punkte, `score`, `erfuellt`, `fehlend`, `konfidenz` und `strittig` rechnet der Kern.

- **Eingabe:** `RubrikPunkt` (`{ id, beschreibung, gewicht }`) und `RubrikUrteil` (`{ id, erfuellt }`). Bei `rubrik_konsens` werden `1..n` Läufe (`durchlaeufe`) über Mehrheit je Kriterium zusammengeführt; ein Patt zählt als nicht erfüllt.
- **Ausgabe:** `RubrikErgebnis` (`{ score, erreicht, maximal, erfuellt, fehlend }`) bzw. `KonsensErgebnis` (`{ ergebnis, konfidenz, strittig }`). Die ID-Listen folgen der Rubrik-Reihenfolge.
- **Prüfung:** Leere Rubrik, Gewicht 0, doppelte Rubrik-IDs, leere `durchlaeufe` sowie unbekannte, doppelte oder fehlende Urteil-IDs werden abgewiesen.
- **Abwärtskompatibilität:** Rein additiv. Bestehende Prüfungsdateien sowie die Ereignisse `probe_korrektur` und `probe_tutor_vorschlag` bleiben unverändert und funktionieren ohne Rubrik wie bisher.

## Prüfungsbereich in der App
Reihenfolge: Probeprüfungen (die echten Altprüfungen), KI-Probeprüfungen, einzelne Aufgaben (Mini-Tests), dann „Was kommen könnte“ und „Wo die Punkte liegen“ als kompakte Tabellen. Die Prüfungstermine (Einstellungen) stehen ebenso als Tabelle mit Fach, Termin und Stand („in 12 Tagen“, „heute“, „vorbei“).
