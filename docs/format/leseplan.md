# Leseplan

Additiv seit 2. 11., keine Versionserhöhung. Alles hier ist optional: Ein Fach ohne Leseplan sieht aus wie bisher. Code: `lern_core::leseplan`.

Ein Leseplan sagt, was in einem Fach zu lesen und anzuschauen ist, in welcher Reihenfolge. Er ist für Skripte und Videos da, vor allem wenn die Vorlesung nicht besucht wurde. Er kennt weder Datum noch Pflicht.

## Datei
`faecher/<fach>/leseplan.md`, Typ `leseplan`. Der Name ist fest wie bei `fach.md`, jedes Fach hat höchstens eine solche Datei, und der Ordner entscheidet, zu welchem Fach sie gehört.

```markdown
---
id: 01M6…
typ: leseplan
schema: 1
titel: Skript
fach: 01M6…
abschnitte:
- nr: '4.2'
  titel: Dünne Linsen
  quelle: Skript Kapitel 4
  seiten: 81-94
  link: skript.pdf#page=81
  minuten: 25
  themen: [01M6…]
  knoten: [01M6…]
- nr: '4.3'
  titel: Video zur Linsengleichung
  art: video
  link: https://example.org/vorlesung-9
  minuten: 40
- nr: '4.4'
  titel: Geschichte des Fernrohrs
  seiten: 95-97
  optional: true
---
```

Die Reihenfolge der Liste ist die Reihenfolge zum Lesen. Je Abschnitt:

| Feld | | |
|---|---|---|
| `nr` | Pflicht | Text, eindeutig im Plan. Die Haken im Log hängen daran, deshalb ändert sie sich nie und wird nicht wiederverwendet. Immer in Anführungszeichen, sonst macht YAML aus `1.10` die Zahl 1,1. |
| `titel` | Pflicht | Eine Zeile. |
| `art` | optional | `lesen` oder `video`, Standard `lesen`. |
| `quelle` | optional | Name, nur Anzeige. |
| `seiten` | optional | Text, z. B. `81-94`. Anzeige; die Abdeckung liest daraus die Seitenzahl, siehe abdeckung.md. |
| `link` | optional | Siehe „Links“. |
| `minuten` | optional | Geschätzte Dauer, ganze Zahl über 0. |
| `themen` | optional | IDs von Themen dieses Fachs. Die Liste im Fach verlinkt auf sie. |
| `knoten` | optional | IDs von Knoten, die der Abschnitt lehrt. Additiv seit 11. 11. Zusätzlich zu denen, die über die Seiten gefunden werden, siehe „Abschnitte mit Stand“. |
| `optional` | optional | `true`: zählt nicht als Pflicht, steht aber in der Liste. |

Gelesen wird tolerant wie die übrigen Formate: Ein Eintrag ohne `nr` oder `titel` oder eine zweite Zeile mit derselben `nr` bleibt draußen, die Liste im Fach nennt ihn. Ganze Zahlen und Zahlen wie `4.2` bei `nr` und `seiten` gelten als Text. Eine unbekannte `art` gilt als `lesen`, unlesbare `minuten` als nicht gesetzt, IDs in `themen`, die kein Thema dieses Fachs sind, fallen weg, ebenso IDs in `knoten`, die es nicht gibt. Fehlt `titel`, heißt der Plan „Leseplan“. Unbekannte Felder bleiben in der Datei. Ist die ganze Datei unlesbar, sagt das Fach es unter „Lesen“, und „Heute“ übergeht den Plan.

## Notation
Additiv seit 7. 11., keine Versionserhöhung. Der Leseplan beschreibt das Skript eines Fachs, deshalb steht dort auch, wie das Skript Symbole schreibt. Die Liste `notation` ist optional, ein Plan ohne sie bleibt, wie er ist. Code: `lern_core::leseplan::notation`, Prüfung in `lern_core::lektion`.

```yaml
notation:
- symbol: '\vec F'
  bedeutung: Kraft
  quelle: Skript S. 3
  nicht: ['\mathbf{F}', '\underline{F}']
- symbol: '\hbar'
  bedeutung: reduziertes Plancksches Wirkungsquantum
```

| Feld | | |
|---|---|---|
| `symbol` | Pflicht | Schreibweise des Skripts, LaTeX wie in `$…$`. |
| `bedeutung` | optional | Was das Symbol meint. |
| `quelle` | optional | Wo es im Skript steht, nur Anzeige. |
| `nicht` | optional | Text oder Liste von Schreibweisen, die das Skript nicht benutzt. |

Gelesen wird tolerant: Ein Eintrag ohne `symbol` bleibt draußen. Über MCP ist er ein Fehler, ebenso `nicht`, das keine Liste von Texten ist.

**Prüfung:** Die Lektionsprüfung (`lern pruefe`, `lektion_pruefen`) warnt, wenn eine Formel in einer Lektion des Fachs eine Schreibweise aus `nicht` enthält, mit Zeile und dem `symbol` des Skripts. Sie ändert nichts und blockiert nichts. Verglichen werden LaTeX-Token in `$…$` und `$$…$$` außerhalb von Code: ein Befehl wie `\mathbf` ist ein Token, jedes andere Zeichen auch, Leerzeichen und geschweifte Klammern `{}` zählen nicht. `\mathbf F` trifft also `\mathbf{F}` und `x^2` trifft `x^{2}`, aber `E` trifft nicht `\Epsilon`. Text außerhalb von Formeln wird nicht geprüft. Was nicht unter `nicht` steht, kann die Prüfung nicht erkennen: ein Eintrag ohne `nicht` ist nur Auskunft für den, der baut. Ohne Leseplan oder ohne `notation` gibt es keine Hinweise.

**Beim Bauen:** `bauanleitung` mit art `lernpfad` oder `aufgabe` und einem Fach nennt unter `notation` die Datei und die Einträge, falls es welche gibt.

## Stand
Der Stand wird nie gespeichert, sondern aus `sitzungen/` gelesen.

- `{art:"gelesen", fach, nr}`: abgehakt.
- `{art:"gelesen", fach, nr, zurueck:true}`: zurückgenommen.

Je `fach` und `nr` zählt die jüngste Zeile, auch über Geräte hinweg. Zurücknehmen geht immer, nicht nur am selben Tag. Dass ein Abschnitt gelesen ist, sagt nichts darüber, wo: Abhaken geht auch ohne die App, etwa nach dem E-Reader.

**Was es zählt:** nichts. Lesen ändert keine Stufe und kein FSRS, und es gibt keine Sperren. Das harte Tor „Versuch vor Lösung“ bleibt, wie es ist.

## Abschnitte mit Stand
Additiv seit 11. 11. Code: `lern_core::leseplan::stand::abschnitte(vault, fach, jetzt)`. Gerechnet bei jedem Lesen aus Vault und Logs, nie gespeichert. Ohne Leseplan ist die Liste leer.

**Kapitel:** Abschnitte in Folge mit demselben Teil der `nr` vor dem ersten Punkt (`4.2` und `4.3` sind Kapitel `4`). Je Kapitel zählt es, wie viele Abschnitte in jedem Status stehen; `vorbereitet: false` heißt: für keinen Abschnitt gibt es etwas.

**Knoten eines Abschnitts:** die aus `knoten` und die, deren `quellen` eine Seite des Abschnitts nennen, gerechnet wie in der [Abdeckung](abdeckung.md) (`81-94` und `quelle:<id>#S85` gehören zusammen). **Lektionen:** die Lernpfade, die ihn abdecken, ebenfalls wie dort.

**Status**, aus dem [Lernstand](lernstand.md) der Knoten, nicht aus dem Haken:

| Status | Regel |
|---|---|
| `nicht_vorbereitet` | kein Knoten und kein Lernpfad |
| `offen` | vorbereitet, aber kein Knoten hat einen Beleg (oder es gibt nur einen Lernpfad, keine Knoten) |
| `erklaert` | ein Knoten hat Belege, aber keiner ist über „kaum“: nur gelesen oder erklärt bekommen |
| `geuebt` | mindestens ein Knoten ist „wackelig“ oder besser, nicht alle sitzen |
| `sitzt` | jeder Knoten sitzt, und hinter jedem steht genug: Gewissheit `belegt` (siehe Lernstand) |

Lesen allein bleibt unter „wackelig“ (siehe Lernstand), deshalb trennt die Schwelle „erklärt“ von „geübt“.

**Verdeckt:** Zeigt der `link` eines Abschnitts auf das PDF einer zurückgehaltenen Prüfung (`unberuehrt`, noch nicht abgegeben, in irgendeinem Fach; ihr `link` oder der einer Teilaufgabe, verglichen nach Dateiname wie beim Tutor, `steuerung::zurueckgehaltene_pdfs`), hat er `verdeckt: true`, keine Knoten, keine Lektionen und den Status `nicht_vorbereitet`. So verrät die Liste nicht, was die Prüfung fragt.

```json
{"fach": "01M6…", "titel": "Skript", "kapitel": [{"nr": "4", "vorbereitet": true,
  "nicht_vorbereitet": 0, "offen": 0, "erklaert": 1, "geuebt": 1, "sitzt": 0,
  "abschnitte": [{"nr": "4.2", "titel": "Dünne Linsen", "quelle": "Skript Kapitel 4", "seiten": "81-94",
    "knoten": [{"id": "01M6…", "titel": "Linsengleichung", "koennen": "wackelig", "staerke": 0.45}],
    "lektionen": [{"id": "01M6…", "titel": "Linsengleichung"}], "status": "geuebt", "verdeckt": false}]}]}
```

## Rangfolge der Quellen (QP1)
Die PDFs, auf die die Abschnitte verlinken, bilden die **Rangfolge** der Quellen des Fachs: das erste ist das Hauptskriptum. Optional steht im Kopf `rangfolge: [haupt.pdf, folien.pdf]` (Dateinamen); diese Namen gehen vor. Was kein Plan nennt, folgt danach: Dateien mit „skript“ im Namen, dann Folien (`folien`, `slides`, `lecture`, `vorlesung`), dann der Rest (`lern_core::quellenrang`). `suche` ordnet seine PDF-Treffer so; der Tutor bekommt die beste Stelle als `fundstelle` (`quelle`, `seite`) und die App öffnet sie rechts, ohne dass er darum bitten muss.

## Nächster Abschnitt
Der erste nicht gelesene ohne `optional`. Optionale Abschnitte stehen in der Liste, „Weiter“ geht an ihnen vorbei. Erst wenn nur noch sie offen sind, kommt der erste von ihnen.

## Auf Heute
Eine Zeile im linken Glas nennt den nächsten Abschnitt mit Seiten und Minuten, dazu „Weiterlesen“, wenn er einen Link hat, und „Gelesen“. Nach dem Abhaken steht dort der nächste, und „Zurücknehmen“ holt den letzten zurück. Ohne offenen Abschnitt steht dort nichts.

Bei mehreren Fächern entscheidet deren Reihenfolge (nächste Prüfung zuerst, sonst der Rang des Fachs, siehe [Gebiete](gebiete.md)). Ein Fach, in dem noch Pflicht-Abschnitte offen sind, geht einem vor, in dem nur optionale übrig sind.

## Im Fach
Hat ein Fach einen Leseplan, gibt es den Reiter „Lesen“ (Taste 6) mit derselben Liste als Tabelle: Häkchen, Nummer, Abschnitt, Quelle, Seiten, Minuten. Der nächste Abschnitt ist markiert, ein Klick auf den Titel öffnet den Link, ein Klick auf ein Thema führt zu ihm.

## Links
Die Oberfläche öffnet nie eine Adresse selbst: Sie nennt Fach und `nr`, und der Kern entscheidet, was hinausgeht (`leseplan::ziel`). Ein Plan synchronisiert und kann von einem Modell stammen, deshalb gilt eine Erlaubnisliste:

- **Web:** nur `https://` mit einem Host, ohne Leerzeichen, ohne Zugangsdaten vor dem Host. Das öffnet der Standardbrowser.
- **Datei:** ein Pfad relativ zu den Quellen, `skript.pdf` oder `optik/kapitel-4.pdf`, gesucht zuerst in `quellen/dateien/`, dann im Ordner, der auf diesem Gerät für PDFs gewählt ist (siehe [Altprüfung](altpruefung.md)). Ein `#…` dahinter fällt beim Öffnen weg, das Standardprogramm bekommt keine Seite. Erlaubte Endungen: `pdf`, `epub`, `mobi`, `djvu`, `mp4`, `m4v`, `mkv`, `webm`, `mov`, `avi`, `mp3`, `m4a`.
- **Alles andere** öffnet nichts: andere Schemata, absolute Pfade, `..`, versteckte Ordner, Windows-Gerätenamen, Programme und Skripte. Auch ein symbolischer Link kann nicht aus den beiden Ordnern herausführen.

Liegt eine Datei nicht auf dem Gerät, nennt die App sie. Der Abschnitt lässt sich trotzdem abhaken.

## Über MCP
Jede KI legt einen Plan mit `leseplan_schreiben` an, gelesen wird mit `lies`, den Pfad nennt `faecher` unter `leseplan`, siehe [MCP](../MCP.md). Dort gelten die Regeln oben streng: Was der Leser überginge, ist ein Fehler, und es wird nichts geschrieben. Ein Fach hat einen Plan, ein zweiter wird abgelehnt und die Antwort nennt `stand` des ersten. Fehlt nach einer Änderung eine `nr`, gibt es eine Warnung.
