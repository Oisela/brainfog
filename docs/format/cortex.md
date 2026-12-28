# Cortex-Angaben (NO6, Stück 6)

Ein Cortex ist ein Ordner der obersten Ebene eines Datei-Vaults mit dem Schalter `cortex` ([Dateien](dateien.md#schalter-je-ordner)). Was der Nutzer beim Einrichten über ihn sagt, steht in einer eigenen Datei je Cortex. Die Planung und der Tutor lesen sie nur, sie schreiben nichts hinein.

## Ort und Kopf

`cortexe/<id>-<slug>.md`. Der Slug kommt aus dem Ordnernamen. Pflichtfelder wie bei jedem Objekt: `id` (ULID, ändert sich nie), `typ: cortex`, `schema`, `titel` (der Ordnername beim Anlegen). Dazu:

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `datei_vault` | ja | ID des Datei-Vaults |
| `ordner` | ja | Ordnername relativ zum Datei-Vault, oberste Ebene |
| `art` | ja | `fach` (Fach mit Prüfung), `projekt` oder `forschung` (Research Area) |
| `hauptskriptum` | nein | Kennung einer Datei des Cortex; danach richten sich Schreibweise und Formeln |
| `pruefer` | nein | Name, eine Zeile |
| `form` | nein | `schriftlich`, `muendlich` oder `beides` |
| `hilfsmittel` | nein | Liste aus `taschenrechner`, `cheatsheet`, `formelsammlung` |
| `tiefe` | nein | `auswendig`, `herleiten` (verstehen und herleiten) oder `nachschauen` |
| `relevant` | nein | Liste von Datei-Kennungen, die für die Prüfung zählen (je Datei; je Kapitel später) |
| `altpruefungen` | nein | Liste, je Eintrag: `datei` (Kennung, Pflicht), `jahr`, `von` (`gleich`, `anders`, `unbekannt`; Standard `unbekannt`), `pruefer`, `aufgaben` (Liste von Nummern als Text; leer heißt alle), `anmerkung` (eine Zeile) |
| `prioritaeten` | nein | Zuordnung Datei-Kennung → `hoch`, `mittel` oder `niedrig` für Dateien des Cortex (im Datei-Explorer sichtbar und per Rechtsklick änderbar) |
| `mathe_kontext` | nein | Rechen- und Notationskontext; optionales Feld `notations_delta` (Liste einzeiliger Abweichungen vom Standard ohne Steuerzeichen, höchstens 12 Zeilen und 760 formatierte Zeichen / unter 200 Tokens; `cortex::bereinigt` lehnt größere oder fehlerhafte Werte ab) |

Bei `projekt` und `forschung` gelten `pruefer`, `form`, `hilfsmittel` und `altpruefungen` nicht: Das Schreiben lässt sie weg. Eine Altprüfung streichen heißt, sie aus der Liste zu nehmen; dazunehmen heißt, sie einzutragen. Unbekannte Felder bleiben beim Schreiben erhalten. Andere Werte als die genannten lehnt das Schreiben ab.

## Rechnen, nicht speichern

- **Gewicht einer Altprüfung** (`cortex::gewicht`): gleicher Prof 1, weiß nicht 0,6, anderer Prof 0,3, mal `1 / (1 + Alter in Jahren / 3)`; ohne Jahr zählt das Alter als 3. Gleicher Prof geht vor anderem, neu vor alt. Das Gewicht wird nie gespeichert.
- **Erkennen** (`cortex::erkenne_altpruefung`): Jahr aus dem Dateinamen (`2023`, `WS23`, `SS 2022`, `SoSe22`, `WiSe 2021/22` gibt das erste Jahr); Prüfer aus dem Wort nach `Prof`. Aus der Kopfzeile erst, wenn der Text der Datei gelesen ist (Stück 7). Zurückgehaltene Prüfungen werden nie geöffnet.
- **Durchsehen** (`cortex::durchsehen`): jede Datei des Ordners mit ihrer Art (eingeordnet, sonst die Regel aus [Dateien](dateien.md#vorschlag-05-d2)); Vorschlag fürs Hauptskriptum (ein Skript mit „skript“ oder „script“ im Namen, sonst das erste Skript); prüfungsrelevant sind Skripte, Übungsblätter und Altprüfungen; Altprüfungen mit Jahr und Prüfer. Gibt es noch keine Datei, kommen Prüfer, Form, Hilfsmittel und Hauptskriptum aus dem passenden Fach (`fach.md`, gleicher Name wie der Ordner): Das ist die Übernahme alter Fächer, sie schreibt nichts.

## Einrichten und entfernen

- **Einrichten** (`cortex::einrichten`) schaltet `cortex` für den Ordner an, wenn er aus ist, und schreibt die Datei (neu oder über die alte, mit ihrer ID). Gespeicherte `prioritaeten` bleiben dabei erhalten; sie ändert nur `cortex::datei_prioritaet_setzen`.
- **Entfernen** (`cortex::entfernen`) schaltet `cortex` aus. Die Datei der Angaben bleibt liegen (so kommt beim nächsten Einrichten alles wieder), die Dateien des Ordners und der Lernstand bleiben unberührt.
- **Lage eines Ordners** (`cortex::lage`): ob er ein Cortex ist, in welchem Cortex er liegt und ob er einer werden kann (nur oberste Ebene).

## An den Tutor

`cortex::fuer_tutor` gibt die Angaben als fertigen Text: Art, Prüfer und Form, Hilfsmittel als Regel (mit Taschenrechner kein Kopfrechnen verlangen, mit Formelsammlung oder Cheat Sheet keine Formeln abfragen), Tiefe, das Hauptskriptum mit Namen (Schreibweise und Formeln danach), die Altprüfungen nach Gewicht mit Anmerkung und genannten Aufgaben. Der Auftrag zum Vorbereiten einer Übung trägt ihn mit. Liegt für das Hauptskriptum ein aktueller Skript-Cache (`.lern/skript-cache/`) vor, hängt `cortex::fuer_tutor_nach_name` zusätzlich das `notations_delta` (falls nicht schon in `mathe_kontext` gesetzt), das kompakte Inhaltsverzeichnis (bis 2048 Bytes, Hinweis auf `pdf_seiten`) und einen gekürzten Auszug aus dem Formel- und Satz-Register an; die Hauptskriptum-Suche läuft gemeinsam über `cortex::hauptskriptum_pfad` (`fach.md` vor Cortex-`hauptskriptum`). Ein explizites `mathe_kontext.notations_delta` hat Vorrang vor dem automatisch extrahierten Delta des Skript-Caches; eine Korrektur aus der Fach-Ansicht (`skript_notations_delta_setzen`) schreibt den Cache und aktualisiert `mathe_kontext.notations_delta` aller aktiven Cortexe mit demselben Prio-1-Hauptskriptum (`cortex::sync_notations_delta_fuer_hauptskriptum`). Liegt ein Post-Session-Klartext-Steckbrief (`.lern/sitzung-steckbrief/`) vor, wird er ohne Log-Scan direkt mitgegeben. `cortex::notations_delta_setzen` aktualisiert nur `mathe_kontext.notations_delta` eines aktiven Cortex und lehnt fehlende oder abgeschaltete Cortexe ab.
