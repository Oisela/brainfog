# Zeitraum des KI-Budgets

Additiv seit 6. 11., keine Versionserhöhung. Ergänzt „KI-Budget (`ki.json`)“ in `FORMAT.md`.

## Schlüssel
`ki.json` bekommt den optionalen Schlüssel `zeitraum`:

```json
{
  "budget_usd": 5,
  "zeitraum": "woche"
}
```

- `"woche"`: `budget_usd` gilt pro Kalenderwoche, Montag bis Sonntag.
- `"monat"`: `budget_usd` gilt pro Kalendermonat, ab dem 1.
- **Fehlt der Schlüssel** (jede `ki.json` vor dem 6. 11.): Das Budget gilt wie bisher für die ganze Geschichte. Ein bestehendes Limit füllt sich also nicht von selbst wieder auf. Die App schreibt den Schlüssel nicht, solange „insgesamt“ gewählt ist.

Ein anderer Wert macht `ki.json` unlesbar wie ein falsches `budget_usd`.

## Beginn des Zeitraums
Additiv seit 5. 12., keine Versionserhöhung („ich muss angeben können, wann das Budget anfängt und wann es erneuert wird“). Der optionale Schlüssel `zeitraum_start` sagt, wo der Zeitraum beginnt:

```json
{
  "budget_usd": 5,
  "zeitraum": "woche",
  "zeitraum_start": 3
}
```

- Bei `"woche"` der Wochentag, 1 (Montag) bis 7 (Sonntag). Bei `"monat"` der Tag im Monat, 1 bis 28 (nie später, damit jeder Monat ihn hat).
- **Fehlt der Schlüssel** (jede `ki.json` vor dem 5. 12.): Montag und der 1., wie bisher. Die App schreibt ihn nicht, solange der Standard gilt, und löscht ihn beim Wechsel von Woche auf Monat und zurück.
- Ein Wert außerhalb wird beim Rechnen in den Bereich gezogen, damit eine von Hand geänderte Datei das Budget nicht kaputt macht. Die App selbst lehnt ihn ab.
- Der Zeitraum läuft vom letzten Beginn bis vor dem nächsten. Das Budget wird „erneuert am“ Beginn des nächsten Zeitraums; den Tag rechnet `lern-core` (`Budgetstand.erneuert_am`).

## Rechnung
Gespeichert wird nur die Einstellung, nie ein Verbrauch oder ein Stand je Zeitraum. Ausgegeben im Zeitraum ist dieselbe Summe wie bisher, nur über die Ereignisse in `ausgaben/`, deren Tag in den laufenden Zeitraum fällt. Der Tag eines Ereignisses ist das Datum seines Zeitstempels `t` in dessen eigenem Versatz, wie bei der Lernzeit: Ein Aufruf am 1. um 00:30 in Wien gehört zum neuen Monat, auch wenn in UTC noch der Vortag ist. Der laufende Zeitraum ergibt sich aus dem heutigen Datum des Geräts. Mit dem neuen Zeitraum beginnt die Summe also von selbst bei 0.

Unlesbare Zeilen und Ereignisse ohne lesbares `t` zählen in jedem Zeitraum mit, damit kein Geld verschwindet. Die Übersicht unter Bau › Einblick zeigt weiter die ganze Geschichte.

## Grenze je Verbindung

Additiv seit 12. 11., keine Versionserhöhung („Das Budget soll pro Verbindung einstellbar sein.“).

**Jede Zeile trägt ihre Verbindung.** Beide Zeilen eines Aufrufs in `ausgaben/` (`offen` und `fertig`) bekommen das optionale Feld `verbindung`: die `id` der Verbindung aus `verbindungen.json` (`docs/format/verbindungen.md`), über die der Aufruf lief. Korrektur, KI-Probeprüfung, Blatt-Lesen und das Lektions-Panel laufen über den Standard-Schlüssel und tragen die Verbindung, die ihn hält. Zeilen ohne `verbindung` (alle vor dem 12. 11., unlesbare, Aufrufe ohne Verbindung wie der Agent) gehören zu keiner Verbindung: Sie zählen weiter voll zum gemeinsamen Budget, aber zu keiner Grenze je Verbindung.

**Die Grenze steht in `ki.json`**, neben dem gemeinsamen Budget:

```json
{
  "budget_je_verbindung": { "api": 3 },
  "budget_usd": 10,
  "zeitraum": "monat"
}
```

- Schlüssel ist die `id` der Verbindung, Wert eine Zahl ab 0 in Dollar wie `budget_usd`; ein anderer Wert macht `ki.json` unlesbar.
- Fehlt der Schlüssel oder die `id`, hat die Verbindung keine eigene Grenze. Die App schreibt den Schlüssel nicht, solange keine Grenze gesetzt ist.
- Warum im Vault und nicht in `verbindungen.json`: Ausgaben und Budget zählen über alle Geräte, also auch die Grenze. Gleiche `id` auf zwei Geräten heißt gleiche Grenze (die Migration legt auf jedem Gerät `api` an).
- Die Grenze gilt im selben Zeitraum wie `budget_usd`.

**Prüfung.** Ein Aufruf über eine Verbindung findet nur statt, wenn beides gilt: ausgegeben (alle) + Höchstkosten ≤ `budget_usd`, und, falls die Verbindung eine Grenze hat, ausgegeben über diese Verbindung + Höchstkosten ≤ ihre Grenze. Ausgegeben über eine Verbindung ist dieselbe Summe wie oben, nur über die Zeilen mit ihrer `verbindung` im laufenden Zeitraum. Gespeichert wird kein Stand, nur die Einstellung.

**Gelöschte Verbindung.** Ihre Zeilen bleiben, wo sie sind, und zählen weiter zum gemeinsamen Budget. Ihr Eintrag in `budget_je_verbindung` bleibt stehen und wirkt nicht mehr, weil kein Aufruf mehr über sie läuft; eine neue Verbindung bekommt eine neue `id` und beginnt bei 0.

**Ohne Kosten je Aufruf** (Claude-Abo): Solche Aufrufe stehen nicht in `ausgaben/`, es gibt nichts zu begrenzen. Die Oberfläche sagt „kein Budget nötig“.

## Grenze der Stimme (0.6.5)

Additiv seit 16. 11., keine Versionserhöhung (16. 11.: Die Kosten der Stimme zählen getrennt vom Budget des Gehirns).

**Eine Zeile je bezahltem Aufruf** von Ohr und Stimme in `ausgaben/`:

```json
{"anbieter": "elevenlabs", "art": "stimme", "kosten_usd": 0.0012, "modell": "eleven_v4_turbo", "t": "…", "zweck": "stimme"}
```

- `anbieter`: `elevenlabs` (Scribe, Stimme) oder `gemini_live`.
- `kosten_usd`: Anders als beim Gehirn steht der Betrag in der Zeile. Er entsteht aus Sekunden, Zeichen (mal dem Faktor einer Bibliotheksstimme) oder Ton-Tokens zu den Preisen des Anbieters, die nur `lern-ki-http` kennt. Eine Zeile ohne lesbaren Betrag zählt 0,05 $.
- Keine Reservierung vorher: Ein Aufruf kostet Cent. Bricht die App mitten in einem ab, fehlt er. Gebucht wird je gesprochenem Satz (`ElevenLabs::sprich_bezahlt`), je gehörtem Abschnitt (`ScribeSender::buche`) (nur mit dem Schalter „Fachwörter an die Spracherkennung“ unter Einstellungen › Sprache, Standard aus: mit den Fachwörtern der offenen Lektion als `keyterms` zum Aufpreis von 20 % auf den Preis von Scribe, 0.8.14 ST1, `lern_core::fachwoerter`) je Meldung des Verbrauchs von Gemini Live (`LiveEmpfaenger`) und je Vorlesung, die Scribe als Datei schreibt (`zweck: "vorlesung"`, Modell `scribe_v2`, nach der Antwort, VL4, siehe [Vorlesung](vorlesung.md)).
- Die Zeilen mit `art: "stimme"` zählen nie zum Budget des Gehirns (`budget_usd`, `budget_je_verbindung`), dessen Zeilen (`art: "ki"`) nie zur Grenze der Stimme.

**Die Grenze steht in `ki.json`**, je Anbieter, immer pro Kalendermonat (ab dem 1., Tag wie oben):

```json
{
  "budget_usd": 10,
  "grenze_stimme": { "elevenlabs": 5, "gemini_live": 2 }
}
```

Fehlt der Schlüssel oder der Anbieter, gelten 10 $. Werte wie `budget_usd`, ein anderer Wert macht `ki.json` unlesbar.

**Prüfung.** Ein Aufruf findet nur statt, wenn die Grenze noch nicht erreicht ist und ausgegeben + Höchstkosten ≤ Grenze gilt (`ki::pruefe_stimme`). Bei Gemini Live sind die Kosten erst nachher bekannt; dort zählt nur, dass die Grenze nicht erreicht ist.

**Ausweichen** (`ki::ausweichen`): Vom gewählten Gesprächsweg abwärts der erste, der gerade geht: Kette mit ElevenLabs, dann Gemini Live, dann die Spracherkennung auf dem Gerät (`lern_sprache::modell::geladene_variante`, Antwort als Text). Ein Weg geht, wenn sein Schlüssel da ist, die Grenze nicht erreicht ist und er nicht fehlschlägt. Geht keiner, kommt die Meldung `ki::KEIN_WEG`; jeden Wechsel sagt `Gespraechsweg::ansage` an.
