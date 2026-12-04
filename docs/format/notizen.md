# Notizen

Ergänzt „Typen“ in `docs/FORMAT.md`. Rein additiv, die Schema-Version bleibt 1: Ältere Versionen lesen eine Notiz weiter, sie kennen nur `knoten`, `seite` und die Felder eines Gedankens nicht.

Eine Notiz ist eine ganze Seite, die der Nutzer selbst schreibt: eine Markdown-Datei wie jedes andere Objekt, in Obsidian genauso lesbar wie in der App. Sie setzt nichts voraus: keine Prüfung, kein Fach, kein Thema. Die App trägt auch Gebiete außerhalb der Uni, und eine Notiz darf ganz für sich stehen.

## Datei
Ort: `notizen/<id>-<slug>.md`, auch in Unterordnern, siehe [Ordner](ordner.md). Programme finden eine Notiz über die `id`, nie über den Pfad; der Dateiname bleibt, auch wenn sich der Titel ändert oder die Notiz verschoben wird.

```markdown
---
id: 01JD…
typ: notiz
schema: 1
titel: Bloch-Theorem
fach: 01JC…
themen: [01JE…]
knoten: [01JF…, 01JG…]
---
# Bloch-Theorem

Im periodischen Potential gilt $\psi(\vec r + \vec R) = e^{i\vec k\cdot\vec R}\psi(\vec r)$.
Siehe [[01JF…|Bloch-Welle]].

![Brillouin-Zone](anhang/e4/brillouin.svg)
```

Pflicht sind wie überall `id`, `typ`, `schema` und `titel`. Alles andere ist optional:
- **`fach`** (ID): das Fach oder Gebiet. Fehlt es und steht ein Thema da, nimmt die App beim Anlegen und Zuordnen das Fach des ersten Themas.
- **`themen`** [IDs]: die Themen, um die es geht.
- **`knoten`** [IDs]: die Knoten, um die es geht.
- **`seite`** (bool, Standard `false`): siehe „Notiz am Thema“.

## Seite aus einer Tutor-Sitzung
Additiv seit 1. 11. Am Ende einer Sitzung schreibt der Tutor auf Wunsch eine Seite. Sie ist eine Notiz wie jede andere, mit zwei zusätzlichen Feldern, die ältere Versionen unberührt lassen:
- **`sitzung`** (ID): die Tutor-Sitzung.
- **`ki: ungeprueft`**: Der Text stammt von einem Modell.

Den Rahmen setzt das Programm: den Titel, die Kernaussage des Lernenden wörtlich unter „Meine Kernaussage“, die Aufgaben der Sitzung (Lösungen nur, wenn er sie geöffnet hat) und `fach`, `themen` und `knoten` aus dem Lernstand der Sitzung. Das Modell schreibt nur den Teil dazwischen, Links darin gelten nur für die ihm genannten Knoten, alle anderen werden zu Text. Mit Thema trägt die Seite immer `seite: true`, die Notiz am Thema bleibt also die eigene. Ohne Fach und Thema entsteht eine freie Notiz.

## Gedanken
Additiv seit 1. 11. Ein Gedanke ist eine gesprochene Notiz: `Alt+G` überall in der App, reden, noch einmal `Alt+G`. Er ist eine Notiz wie jede andere und kein eigener Typ, also mit Links, Zuordnung, Papierkorb und Suche. Eine Datei pro Gedanke, damit zwei Geräte beim Sync nichts zusammenführen müssen.

Ort: `notizen/gedanken/<id>-<slug>.md`. Der Ordner ist nur für den Blick in Obsidian da, Programme erkennen einen Gedanken am Feld `gedanke`.

```markdown
---
id: 01JD…
typ: notiz
schema: 1
titel: Warum ist die Feder linear
gedanke: true
erstellt: 2026-11-01T10:12:00+01:00
lektion: 01JC…
fach: 01JC…
themen: [01JE…]
seite: true
---
Warum ist die Feder linear? Das gilt doch nur für kleine Auslenkungen.
```

- **`gedanke`** (bool): Die Liste sammelt solche Notizen oben unter „Gedanken“, die neuesten zuerst.
- **`erstellt`** (ISO mit Zeitzone): wann er gesprochen wurde. Das Datum der Datei taugt dafür nicht, ein Sync fasst jede Datei an.
- **`lektion`** (ID, optional): die Lektion, die beim Reden offen war. Nur eine Tatsache, kein Verweis fürs Gehirn.
- **`fach`, `themen`:** Beim Reden entscheidet niemand etwas. In einer Lektion übernimmt die App deren Fach und Thema, sonst bleibt der Gedanke frei. Zuordnen geht jederzeit wie bei jeder Notiz; ein Gedanke mit Thema steht zusätzlich beim Thema.
- **Nie die Notiz des Themas:** Ein Gedanke mit Thema trägt immer `seite: true`, auch wenn das Thema noch keine Notiz hat. Die Notiz eines Themas ist, was dort mit Absicht geschrieben wurde.
- **Titel:** der erste Satz, höchstens 60 Zeichen, vom Programm gesetzt. Der Text bleibt wörtlich, kein Modell formuliert ihn um.
- **Aufnahmen werden nicht gespeichert.** Der Ton liegt nur im Arbeitsspeicher und verschwindet, sobald der Text da ist. Im Vault steht nur Text.

Ohne `gedanke: true` ist eine Notiz kein Gedanke. Von Hand wird sie einer, indem sie das Feld bekommt.

## Für das Gehirn
Die Verweise stehen im Frontmatter, damit das Gehirn Notizen ohne Lesen des Texts einordnen kann: `themen` und `knoten` sind die Kanten Notiz → Thema und Notiz → Knoten. Sie stehen nur in der Notiz, so bleibt es bei einer Datei pro Änderung und ohne Sync-Konflikte in Thema oder Knoten.

- **Links im Text ergänzen `knoten`:** Verlinkt der Text mit `[[<id>|Titel]]` einen Knoten, trägt das Speichern dessen ID in `knoten` ein. Die lange Form zählt genauso. Das gilt für die Seite und für die Notiz am Thema. Als Knoten zählt, was als Datei `knoten/<id>-…` existiert; Links in Code zählen nicht (`lern_core::notizen::verweise`).
- **Entfernt wird nur von Hand:** Ein gelöschter Link nimmt den Eintrag nicht mit. Die App bietet das Entfernen nur für Knoten an, die der Text nicht mehr verlinkt, sonst käme der Eintrag beim nächsten Speichern zurück.
- **Gespeichert wird nur der Verweis**, nie, wie gut ein Knoten sitzt (Regel 7).
- **Im Gehirn** stehen unter einem Knoten die Notizen, die ihn nennen: aus `knoten` oder als Link im Text, auch wenn der Link außerhalb der App geschrieben wurde. Ein Klick öffnet die Notiz.

## Links
Beide Formen aus Regel 3 gelten: `[[<id>-<slug>|Titel]]`, die gespeicherte, und `[[<id>|Titel]]`, die kurze. Ziele sind Notizen, Lektionen und Knoten; die App schlägt sie beim Tippen von `[[` vor. Ein Link auf ein Thema funktioniert auch, wird aber nicht vorgeschlagen. Der Titel im Link ist nur Anzeige: Ändert sich der Titel des Ziels, bleibt der Link gültig und zeigt den alten Text.

- **Lesen:** `link_ziel` im Kern und `linkZiel` in der App sind dieselbe Regel, beide werden gegen `docs/format/link-ziele.json` geprüft. Das Ziel sind die ersten 26 Zeichen des letzten Pfadteils, davor darf ein Pfad stehen, dahinter Slug, Endung oder Überschrift. Der Slug zählt nicht, die ID entscheidet.
- **Schreiben:** Der Vorschlag beim Tippen von `[[` setzt die lange Form. Speichern ergänzt bei einem Link, der nur die ID nennt, den Dateinamen des Ziels, denn dem folgt Obsidian; ein Link ohne Titel bekommt dabei den Titel des Ziels. Das gilt für die Seite, die Notiz am Thema, die Seite aus einer Tutor-Sitzung und Notizen über die Brücke. KIs dürfen weiter `[[<id>|Titel]]` schreiben.
- **Unverändert** bleiben Links in Code, Links mit Pfad oder Slug, Links, deren Ziel unbekannt ist oder keinen Dateinamen `<id>-<slug>.md` hat, und alle Links einer Datei mit `herkunft` oder `unberuehrt: true`.
- **Stand:** Speichern gibt den Stand des gespeicherten Texts zurück, im Editor darf noch die kurze Form stehen.

In der Vorschau öffnet ein Klick eine Notiz als Seite, eine Lektion in „Lernen“ und ein Thema im Fach. Ein Knoten wird im Gehirn angewählt, dort stehen seine `aussage` und alles andere. Ein Link, dessen Ziel fehlt, sagt das.

## Notiz am Thema
Die Notiz eines Themas ist die Regel aus „Typen“ (`themen` genau `[T]`). Sie ist dieselbe Datei wie die Seite: Der Knopf „Notiz“ im Fach zeigt sie, „Als Seite öffnen“ öffnet sie im Bereich „Notizen“.

Ein Thema kann weitere Seiten haben. Damit sie nicht als zweite Notiz des Themas gelten (das wäre der Fall „zwei Geräte“), tragen sie `seite: true`:
- Die App setzt das Feld, wenn eine Notiz genau einem Thema zugeordnet wird, das schon eine Notiz hat. Sonst entfernt sie es.
- Eine Notiz mit `seite: true` ist nie die Notiz des Themas und zählt nicht zu `weitere`.
- Ein Thema, dessen Notiz nur Konfliktmarken hat, zählt als „hat eine“.

## Schreiben
- **Nur der Text:** Speichern ersetzt alles unter dem Frontmatter, jedes Byte des Frontmatters bleibt (Kommentare, Anführungszeichen, BOM, CRLF, fremde Felder). Der Text bekommt LF. Geschrieben wird atomar.
- **Einzelne Zeilen:** `titel`, `fach`, `themen`, `knoten` und `seite` ändert die App wie in „In der App bearbeitbar“ zeilenweise. Dateinamen ändern sich nie.
- **Stand:** Die App kennt beim Lesen einen Stand (FNV-1a über den Text mit LF, 64 Bit, 16 Zeichen hex; nie gespeichert) und schickt ihn beim Speichern mit. Steht in der Datei inzwischen ein anderer Text (Obsidian, Sync), wird nichts geschrieben: Die Antwort bringt diesen Text und seinen Stand, und der Nutzer entscheidet in der App, welche Fassung gilt. Das Frontmatter zählt nicht zum Stand, ein neuer Titel stört also kein Speichern. Das gilt genauso für die Notiz am Thema (`lern_core::notiz::notiz_schreiben`): Ein Thema ohne Notiz hat den Stand des leeren Texts, und eine Notiz, die seit dem Lesen auf einem anderen Gerät entstanden oder verschwunden ist, gilt ebenfalls als geändert.
- **Von außen geändert:** Eine offene Seite schaut alle zwei Sekunden und beim Zurückkommen ins Fenster, ob sich der Stand der Datei geändert hat. Ohne eigene ungespeicherte Änderungen zeigt sie den neuen Text von selbst (Strg+Z holt den alten zurück), Titel und Zuordnung ebenso; mit ihnen bleibt es bei der Frage oben.
- **Niemand kann mehr entscheiden** (die Seite oder das Fenster schließt sich gerade): Der eigene Text landet in einer neuen freien Notiz „<Titel> (Konfliktkopie)“, die Datei bleibt, wie sie ist.

## Löschen
Löschen verschiebt die Datei unverändert nach `papierkorb/notizen/`, mit demselben Namen und demselben Unterpfad: `notizen/a/b/x.md` wird `papierkorb/notizen/a/b/x.md`. Es gibt keine Rückfrage, dafür „Rückgängig“ direkt danach und den Papierkorb in der Liste für später.
- **Nachvollziehbar:** Die Datei bleibt im Vault und in Git, die Verschiebung ist im Verlauf sichtbar. Endgültig löscht die App nie; wer das will, löscht die Datei von Hand.
- **Weg für alle Leser:** `papierkorb/` gehört nicht zu den Objekt-Ordnern, Suche und Index überspringen ihn. Eine Notiz im Papierkorb ist kein Link-Ziel und nicht die Notiz eines Themas.
- **Zurückholen** legt die Datei in ihren Ordner, fehlt er, nach `notizen/`. Liegt dort schon eine Datei mit dem Namen, bleibt alles, wie es ist, und die App meldet es. Hat das Thema inzwischen eine neue Notiz, sind es zwei: Es gilt wie immer die ältere, die App weist auf die andere hin.

## Liste
Standard ist der [Ordnerbaum](ordner.md#in-der-app) in der Seitenleiste, die Übersicht zeigt die zuletzt geänderten Seiten. Die zweite Sicht gruppiert nach Fach und Thema, nur Themen mit Notizen erscheinen. Uni-Fächer stehen vorne, danach [Gebiete](gebiete.md), zuletzt die freien Notizen. Eine Notiz mit mehreren Themen steht bei jedem. Über allem stehen die [Gedanken](#gedanken); ohne Fach und Thema stehen sie nur dort, nicht bei den freien Notizen. Innerhalb einer Gruppe steht die zuletzt geänderte oben; das Datum kommt aus dem Dateisystem und wird nie gespeichert.

Dateien unter `notizen/`, die keine Notiz sind (kein Frontmatter, keine `id`, Konfliktmarken im Frontmatter), stehen mit Grund unter „Nicht lesbar“. Sie werden nie angefasst. `ordner.md` gehört nicht dazu, siehe [Ordner](ordner.md). Trägt dieselbe ID mehrere Notizen, stehen sie unter „Doppelte IDs“.

## Bilder
`![…](anhang/…)` wie in Lektionen ([Bilder](bilder.md)), derselbe Befehl `anhang_bild`, dieselben Regeln.
