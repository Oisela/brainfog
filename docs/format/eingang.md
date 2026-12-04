# Eingang: Knoten-Vorschläge übernehmen

Additiv seit 31. 10., keine Versionserhöhung. Code: `lern_core::eingang::knoten`, in der App die Ansicht „Eingang“.

Vorschläge für Knoten liegen in `eingang/knoten/<id>-<slug>.md` (Typ `knoten`). Sie kommen vom MCP-Werkzeug `knoten_vorschlagen`, aus der Tutor-Sitzung und aus dem Import aus LearnHarness. Nach `knoten/` kommt nichts ohne Entscheidung des Nutzers. Ein Vorschlag ist noch keine Karte, und Lektionen sehen ihn nicht.

## Bestätigen
Der Nutzer sieht den Vorschlag und schreibt die Kernaussage (`aussage`) in eigenen Worten; auch der Text unter dem Frontmatter lässt sich vorher ändern. Beim Bestätigen wandert die Datei nach `knoten/`:

- **`id` und Dateiname bleiben.** Was den Knoten schon nennt (`knoten` und `lehrt` einer Lektion, `folgt_aus` eines anderen Vorschlags), gilt ab dann.
- **Nur `aussage` und der Text ändern sich.** Alle anderen Zeilen bleiben Byte für Byte, auch `quelle`. Eine Aussage ist eine Zeile, Zeilenumbrüche werden Leerzeichen; leer geht nicht.
- **Ein Text, der nur zum Entscheiden da ist,** bleibt zurück: Beginnt der Text mit „Vorschlag aus “ (Tutor, LearnHarness), zeigt die App ihn als Hinweis, und das Textfeld ist leer. Auf einer Karte stünde er sonst, wo die Antwort hingehört.
- **Geprüft wird wie bei `lern pruefe`** (`gehirn::pruefe_uebernahme`), diesmal gelten andere Vorschläge nicht als bekannt. Ein Fehler heißt: Der Vorschlag bleibt liegen, und die App sagt, warum.
- **Verweise auf etwas, das noch kein Knoten ist** (`folgt_aus`, `verwechselbar_mit`), halten das Bestätigen an: Erst die Voraussetzung bestätigen. Ist sie abgelehnt oder soll sie es werden, lässt sich „ohne diese Verweise“ bestätigen. Dann fällt ein Eintrag von `verwechselbar_mit` weg und in `folgt_aus` die ganze Begründung, die ihn braucht, wie im Gehirn: Der Rest behauptete sonst, der Knoten folge aus weniger, als dort steht.
- **Eine ID gibt es nur einmal.** Trägt ein Vorschlag die ID eines bestehenden Objekts, bleibt er liegen.

## Ablage (`papierkorb/eingang/knoten/`)
Nichts geht still verloren. `papierkorb/` gehört nicht zu den Objekt-Ordnern, Suche, Index, Gehirn und Karten lesen dort nicht. Der Ordner ist in Git.

- **Abgelehnt:** Die Datei wandert unverändert hierher, dazu eine Zeile `abgelehnt: <ISO mit Zeitzone>`. Die App listet sie unter „Abgelehnt“. Der Tutor schlägt einen abgelehnten Titel nicht noch einmal vor.
- **Bestätigt:** Hier bleibt das Original mit der ersten Formulierung, dazu eine Zeile `uebernommen: <ISO mit Zeitzone>`. So bleibt nachvollziehbar, was vorgeschlagen war.

## Zurück
Rückgängig statt Rückfrage: Die App fragt vor keinem Schritt nach.

- **Abgelehnt:** Rückgängig oder „Zurückholen“ legt die Datei wieder in den Eingang, ohne die Zeile `abgelehnt`, auch später noch.
- **Bestätigt:** Rückgängig legt das Original wieder in den Eingang, ohne die Zeile `uebernommen`, und nimmt den Knoten aus `knoten/`. Das geht nur, solange die Datei in `knoten/` unverändert ist; spätere Arbeit daran bleibt stehen.

## Zusammenspiel
Jeder Schritt läuft unter der Sperre der Brücke (`.lern/mcp.lock`), und die App nennt den `stand` der Datei, die sie gezeigt hat. Hat sich der Vorschlag inzwischen geändert, geschieht nichts. Die Brücke selbst schreibt weder nach `knoten/` noch nach `papierkorb/eingang/`.

Andere Entwürfe in `eingang/` (Lektionen, Prüfungen, Applets, freie Vorschläge) übernimmt die App noch nicht; die Ansicht nennt nur ihre Zahl.
