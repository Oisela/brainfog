# Vorlesung

Additiv seit 6. 12., keine Versionserhöhung. Code: `lern_core::vorlesung`. Ein Fach ohne Vorlesungen sieht aus wie bisher.

Eine Vorlesung ist eine Aufnahme aus dem Hörsaal, vom Ton des PCs oder aus einer Datei, mit ihrem Text. Der Text liegt im Vault und synchronisiert sich. Der Ton nicht (siehe unten).

## Datei
`faecher/<fach>/vorlesungen/<id>.md`, Typ `vorlesung`, eine Datei je Vorlesung.

```markdown
---
id: 01M6…
typ: vorlesung
schema: 1
titel: VO 03 · 14.10.
fach: 01M6…
nummer: 3
datum: 2026-10-14
dauer: 5400
quelle: mikro
modell: parakeet-v3
---
[0:00:00] Guten Morgen, heute geht es um dünne Linsen.
[0:00:31] Die Linsengleichung lautet …
und gilt nur für achsennahe Strahlen.
[1:29:40] Nächste Woche: Interferenz.
```

| Feld | | |
|---|---|---|
| `fach` | Pflicht | ID des Fachs. Muss zum Ordner passen. |
| `nummer` | Pflicht | Ganze Zahl ab 1, je Fach höchstens einmal. |
| `datum` | Pflicht | Tag der Vorlesung, `JJJJ-MM-TT`. |
| `dauer` | Pflicht | Länge der Aufnahme in ganzen Sekunden. |
| `quelle` | Pflicht | `mikro` (Hörsaal), `pc` (Ton des PCs) oder `datei`. |
| `modell` | wenn Text da ist | Welches Modell den Text geschrieben hat, z. B. `parakeet-v3` oder `scribe`. |
| `titel` | Pflicht | Vorschlag von Code: `VO NN · TT.MM.`, frei änderbar. |

Nummer und Titel schlägt Code vor (`vorlesung::vorschlag`): die höchste Nummer des Fachs plus 1 und das Datum, also `VO 03 · 14.10.`.

## Text
Der Rumpf ist der Text in Stücken. Ein Stück beginnt mit seiner Startsekunde als `[h:mm:ss]` am Zeilenanfang; Folgezeilen ohne Zeit gehören zum Stück davor. Die Startsekunden steigen streng und liegen höchstens bei `dauer`. Ein leerer Rumpf heißt: noch kein Text.

### Text schreiben (VL4)
Nach der Aufnahme schreibt die App den Text im Hintergrund, auf dem Weg, den er unter Einstellungen › Sprache gewählt hat (Standard: auf dem Gerät).

- **Auf dem Gerät:** mit dem aktiven Sprachmodell, je eine Minute Ton nach der anderen; das Modell bekommt darin Stücke bis 30 s, stille Stücke nicht. Nach jeder Minute stehen die neuen Stücke mit ihrer Startsekunde in der Datei und `text_bis` (ganze Sekunden) sagt, wie weit der Text reicht. Abbrechen oder ein Absturz kostet höchstens diese Minute; „Weiter“ macht dort weiter, solange dasselbe Modell schreibt. Ist der Text ganz, fällt `text_bis` weg. `modell` ist der Name des Sprachmodells.
- **Mit Scribe neu schreiben:** die ganze Tondatei in einer Anfrage an ElevenLabs (`scribe_v2`, Sprache erkennt Scribe), mit den Fachwörtern des Fachs als `keyterms` (höchstens 100, nach den Regeln von Scribe). Der Preis (0,20 $ pro Stunde, mit Fachwörtern 0,25 $) steht vorher da, die Monatsgrenze der Stimme gilt, gebucht wird nach der Antwort (`zweck: "vorlesung"`). Der alte Text bleibt, bis die Antwort da ist. Aus den Wörtern mit Zeit werden Stücke von etwa einer halben Minute: Ein neues Stück beginnt am ersten Satzende nach 30 s, spätestens nach 60 s. `modell: scribe_v2`.
- Ein neuer Text löscht die Abschnitte und Kandidaten (VL9), sie passen nicht mehr. Solange `text_bis` steht, schneidet VL9 nicht.
- `text_bis` (optional, ganze Zahl ≥ 0, höchstens `dauer`) braucht `modell`. `lern pruefe` prüft beides.

### Aus einer Datei (VL8)
Statt einer Aufnahme kann eine Ton- oder Videodatei die Quelle sein (`quelle: datei`): mp3, m4a, mp4 (AAC), wav, ogg (Vorbis) oder FLAC, gewählt im Fach („Vorlesung aus Datei“) oder auf das Fach gezogen. Code: `vorlesung::datei`.

- Gelesen wird nur die Tonspur, in reinem Rust (`symphonia`, MPL-2.0, unverändert): Block für Block dekodiert, auf Mono und 16 kHz gebracht, in Fenstern von einer Minute dem Sprachmodell gegeben, also schneller als in Echtzeit. Der Text entsteht wie nach einer Aufnahme (siehe oben), auch Abbrechen und „Weiter“ und Scribe. Zum Weitermachen wird die Datei bis zur Stelle dekodiert und verworfen, kein Container muss suchen können.
- `dauer` ist die Länge der Tonspur in ganzen Sekunden (gerundet). Eine Datei ohne Ton oder in einem Format, das die App nicht kennt, macht keine Vorlesung, die Meldung sagt warum.
- **Die Datei wird nie kopiert, nie verändert, nie gelöscht.** Im Vault steht ihr Pfad nicht (er gilt nur auf diesem Gerät). Auf dem Gerät merkt sich `<app-daten>/vorlesungen/<id>.quelle` den Pfad; die Notiz geht mit den sieben Tagen wie der Ton einer Aufnahme. Ist die Datei verschoben oder weg, sagt die App das, der Text bleibt.
- Scribe bekommt die Originaldatei (auch ein Video), ohne dass die App sie vorher umwandelt.

## Abschnitte (VL9)
Nach dem Text teilt ein günstiges Modell die Vorlesung einmal in Abschnitte. Das Ergebnis steht im Kopf der Datei, Code prüft es (`vorlesung::abschnitte`):

```yaml
abschnitte:
- sekunde: 0
  titel: Einstieg
  themen: [01M6…]
- sekunde: 600
kandidaten:
- art: pruefungsinfo
  sekunde: 3000
  text: Linsengleichung kommt dran.
```

- `abschnitte`: höchstens 15, Startsekunden steigen streng, der erste beginnt bei 0, keine liegt nach `dauer`. `titel` fehlt bei Abschnitten ohne Modell. `themen`: IDs von Themen desselben Fachs; was es nicht gibt, verwirft Code.
- `kandidaten`: Vorschläge für Prüfungsinfos (`pruefungsinfo`) und Todos (`todo`) mit Stelle und einem Satz. Erst der Nutzer bestätigt sie.
- Ohne Modell, ohne Budget oder ohne brauchbare Antwort gibt es Abschnitte alle 10 Minuten ohne Titel (bei langen Vorlesungen so, dass es nicht mehr als 15 werden). Der Aufruf wird gebucht (`zweck: vorlesung_abschnitte`).
- Ein neuer Lauf ersetzt beides.

## Marker
Marker stehen nicht in der Datei, sondern als Zeilen im Log `sitzungen/`, nur angehängt:

`{art:"vo_marker", vorlesung, marker, was, sekunde, text, erledigt, ton_ms?, referenz?}`

- `vorlesung`: ID der Vorlesung. `marker`: ID des Markers (ULID).
- `was`: `nicht_verstanden`, `nachdenken`, `spaeter_pruefen`, `merken`, `notiz`, `todo` oder `idee`.
- `sekunde`: Stelle in der Aufnahme. `text`: frei, darf leer sein. `erledigt`: `true` oder `false`.
- `ton_ms` (optional, additiv seit 0.9, keine Versionserhöhung): exakte Stelle auf der Tonspur in Millisekunden (ganze Zahl ≥ 0, `floor(ton_ms / 1000) == sekunde`, bei fertiger Vorlesung höchstens `dauer * 1000`). Negative, nicht-ganzzahlige, überlaufende oder zu `sekunde` widersprüchliche Werte werden beim Lesen verworfen. Fehlt das Feld oder ist es `null`, gilt `sekunde` wie bisher.
- `referenz` (optional, additiv seit 0.9, keine Versionserhöhung): einzeilige Handschrift-, Datei- oder Seiten-Referenz (z. B. `Skript S. 4`), höchstens 500 Zeichen, ohne Steuerzeichen; leer oder nur Leerzeichen wird als nicht gesetzt behandelt.

Abhaken heißt: dieselbe Zeile noch einmal anhängen, mit `erledigt: true` (bestehende `ton_ms` und `referenz` bleiben erhalten). Es zählt die jüngste Zeile je `marker`. Sortiert wird nach effektiver Zeit (`ton_ms`, sonst `sekunde * 1000`) und ID. Ohne `sitzung`, wie beim Leseplan. Bestehende Zeilen ohne `ton_ms`/`referenz` bleiben voll gültig; ältere Leser übergehen unbekannte Felder.

**Nachträglich setzen (VL8):** In der Ansicht „Vorlesungen“ hat jedes Stück Text den Knopf „Marker hier“: Art wählen, ein paar Worte, optional eine Referenz, „Marker setzen“. Das hängt nur eine Zeile `vo_marker` mit der Sekunde des Stücks an (`vorlesung::marker_an_stelle` bzw. `vorlesung::zeitmarke_an_stelle` mit `ton_ms` und/oder `referenz`, die Stelle muss in der Vorlesung liegen); die Datei der Vorlesung bleibt, wie sie ist. So geht es auch bei einem Text aus einer Datei, wo es keine Live-Aufnahme gab. Bei verknüpften Markern springt „Ab Marke“ direkt an die exakte Stelle (`ton_ms / 1000` bzw. `sekunde`, ohne 30 s Vorlauf).

## Ton
Der Ton gehört nicht in den Vault. Er liegt im Datenordner der App auf dem Gerät, in `vorlesungen/`, als `<id der Vorlesung>.flac`, und synchronisiert sich nie. Code löscht ihn 7 Tage nach der Aufnahme, beim Start der App und nach jeder Aufnahme; die Zeit der Aufnahme ist die Zeit in der ID (ULID). Dateien, deren Name keine ID ist, bleiben liegen.

Aufnahme (VL3): Die ID und die Datei der Vorlesung entstehen beim Start der Aufnahme, mit `dauer: 0`; beim Stopp kommt die Länge dazu. Der Ton ist FLAC, 16 kHz, mono, 16 Bit (verlustfrei, damit die Spracherkennung hört, was das Mikrofon gehört hat). Jeder Block von 4096 Proben (0,26 s) geht sofort in die Datei, die während der Aufnahme `<id>.flac.teil` heißt. Bleibt nach einem Absturz eine solche Datei liegen, bietet die App sie zum Retten an: Code behält alle ganzen Blöcke, schneidet den halben ab und benennt sie um.

## Prüfen
`lern pruefe` liest alle Vorlesungen: Pflichtfelder, `quelle`, Fach passt zum Ordner, Nummer je Fach einmal, ID einmal, Stücke mit steigender Startsekunde bis `dauer`, `modell` sobald Text da ist, Abschnitte (siehe oben).

## Aufarbeiten (VL11)
Der Tutor arbeitet eine Vorlesung mit ihm durch (Skill `vorlesung-aufarbeiten`, per `faehigkeit_holen`). Der Code hält, was nicht vom Modell abhängen darf (`vorlesung::aufarbeiten`):

- **Plan:** ein Schritt je Abschnitt (`plan`, `plan_text`), also eine große Kachel je Abschnitt auf dem Weg, die kommenden gestrichelt. Ohne Abschnitte ein Schritt.
- **Stand:** aus den Markern und dem Log, nichts gespeichert. Ein Marker bleibt offen, bis er mit `marker_erledigen` abgehakt wird; am nächsten Tag steht der erste offene oben. Ein Marker hängt im Abschnitt, in dem seine Sekunde liegt.
- **Karten:** höchstens 5 neue am Tag über alle Vorlesungen, höchstens 2 je Marker, keine, die es unter dem Thema schon gibt. Jede Karte schreibt eine Zeile `{art:"vo_karte", vorlesung, marker, karte, tag}` in `sitzungen/`; daraus zählt der Code. Der Tutor hört nur „noch N heute“.

## Ansicht (VL6)
Die Ansicht „Vorlesungen“ im Fach zeigt die Liste, den Text in Abschnitten mit der Minute, die Marker an ihrem Platz und eine Textsuche. „Stelle anhören“ spielt von 30 Sekunden vor bis 60 Sekunden nach dem Marker oder Treffer, solange der Ton noch da ist; sonst steht dort, dass der Ton gelöscht ist. Der Ton lässt sich sofort löschen, die ganze Vorlesung samt Ton mit zwei Klicks. „Mit dem Tutor aufarbeiten“ startet das Gespräch zu dieser Vorlesung, „In Abschnitte teilen“ ruft `abschnitte_erstellen`. Die Rechnung (Stelle, Suche, Löschen) steht in `lern_core::vorlesung::ansicht`. Die App liest die FLAC-Dateien über das Asset-Protokoll (Bereich `**/vorlesungen/*.flac`, `media-src` in der CSP). Bei einer Vorlesung aus einer Datei (VL8) spielt „Stelle anhören“ die Datei selbst, die dafür erst auf Anfrage in den Bereich aufgenommen wird; „Ton jetzt löschen“ vergisst dort nur den Pfad, die Datei bleibt.
