# Ordner

Ergänzt [Notizen](notizen.md). Rein additiv, die Schema-Version bleibt 1, und es gibt keine Migration: Bestehende Notizen bleiben, wo sie sind. Ältere Versionen lesen Notizen in Ordnern schon immer und zeigen `ordner.md` unter „Nicht lesbar“, mehr passiert nicht.

Ordner sind Ablage ohne Logik. Unter `notizen/` liegen echte Verzeichnisse, wie in Obsidian. Stufen, FSRS, Lernstand, Gehirn und Links hängen an der ID, nie am Pfad: Eine Notiz verschieben ändert nichts davon. Was eine Notiz ist und wozu sie gehört, steht in ihrem Frontmatter.

## Datei
Ort: `notizen/<ordner>/ordner.md`, fester Name wie `fach.md`. Sie ist optional, ein Ordner aus Obsidian funktioniert ohne sie genauso.

```markdown
---
id: 01JD…
typ: ordner
schema: 1
titel: Festkörper
fach: 01JC…
---
```

Pflicht sind `id`, `typ`, `schema` und `titel`, optional ist `fach` (ID). Die Datei liefert nur zweierlei: den Namen in der Anzeige (ohne sie der Name des Verzeichnisses) und das Fach für neue Notizen. Außerdem hält sie einen leeren Ordner im Git, die App legt sie deshalb mit jedem neuen Ordner an.

- **Keine Notiz:** Die Liste überspringt sie, auch wenn sie kaputt ist, sie steht nie unter „Nicht lesbar“. Eine Datei mit diesem Namen und `typ: notiz` bleibt eine Notiz.
- **Kein Objekt zum Suchen:** Programme finden Ordner über ihren Pfad. Der Typ steht nicht in `lern_core::objekte::Typ`.
- **Wer schreibt:** nur der Nutzer, in der App oder von Hand. Die Brücke schreibt `ordner.md` nie, die Liste ihrer erlaubten Orte schließt den Namen aus.

## Regeln für Ordner
- **Höchstens zwei Ebenen** unter `notizen/`. Tiefere Ordner aus Obsidian werden gezeigt und gelesen, aber die App legt keine an und schiebt nichts hinein.
- **Kurze Namen:** höchstens 40 Zeichen, nicht mit einem Punkt am Anfang oder Ende, ohne `/ \ : * ? " < > | # ^ [ ]`, keine für Windows reservierten Namen. Das gilt für neue Namen; ein Ordner aus Obsidian bleibt, wie er heißt.
- **`notizen/gedanken` bleibt gesperrt:** kein Umbenennen, kein Unterordner, kein Fach, eine `ordner.md` darin zählt nicht. Hinein kommen nur Gedanken (`gedanke: true`), heraus dürfen sie. Die App zeigt „Gedanken“ oben über dem Baum.
- **Umbenennen** benennt das Verzeichnis in einem Schritt um und setzt `titel` in `ordner.md`, wenn es sie gibt.

## Verschieben
`lern_core::notizen::verschieben` legt die Datei unverändert in einen anderen Ordner, der Dateiname bleibt.

- **Ein vorhandenes `fach` ändert sich nie.** Das gilt auch für einen Wert, der keine gültige ID ist: Jemand hat ihn geschrieben.
- **Ist `fach` leer** und gehört der Zielordner zu einem Fach, setzt das Hineinschieben `fach`, nur diese eine Zeile. Zum Fach gehört ein Ordner, wenn seine `ordner.md` es nennt oder die eines Ordners darüber. Eine `fach`-ID, die es nicht mehr gibt, zählt nicht.
- **Rückgängig** (`verschieben_zurueck`) bringt die Notiz zurück und nimmt ein so gesetztes `fach` wieder heraus, außer es wurde inzwischen geändert.
- **Neue Notizen:** `anlegen_in` legt in einen Ordner. Das Fach kommt zuerst aus der Anfrage, dann vom Thema, zuletzt vom Ordner.

## Zwei Geräte
Der Sync führt mit `merge.directoryRenames=true` zusammen. Git erkennt Verschieben als Umbenennen; `crates/lern-core/tests/ordner.rs` prüft mit zwei Klonen:

| Gerät A | Gerät B | Ergebnis |
|---|---|---|
| verschiebt | bearbeitet | beides kommt an |
| verschiebt und setzt `fach` | bearbeitet | beides kommt an |
| verschiebt | verschiebt in denselben Ordner | beides kommt an |
| verschiebt | verschiebt in einen anderen Ordner | Konflikt, nichts wird hochgeladen |
| verschiebt | legt in den Papierkorb | Konflikt, nichts wird hochgeladen |
| verschiebt | löscht die Datei außerhalb der App | Konflikt, nichts wird hochgeladen |
| bearbeitet | legt in den Papierkorb | kein Konflikt, die Änderung liegt im Papierkorb |
| benennt den Ordner um | legt darin eine neue Notiz an | die neue Notiz landet im umbenannten Ordner |

Bei einem Konflikt bleibt der Text auf der Platte, und auch ein zweiter Sync lädt nichts hoch, bis der Merge in Git entschieden ist. Bleiben dabei beide Seiten liegen, trägt die Datei dieselbe ID zweimal: Die Notizliste und `lern pruefe` melden das.

## Doppelte IDs
Eine ID in zwei Dateien verletzt Regel 1. Welche Datei gilt, hinge dann an der Reihenfolge im Verzeichnis. `lern pruefe <vault>` meldet das als Fehler über alle Objekt-Ordner, die Notizliste nennt es unter „Doppelte IDs“ mit beiden Pfaden und zeigt beide Notizen. Der Papierkorb zählt nicht mit.

## In der App
Der Baum steht in der Seitenleiste unter „Notizen“ (3. 11.): ein Klick auf „Notizen“ klappt ihn auf, ein zweiter zu, ebenso „Fächer“ die Liste aller Fächer und Bereiche. Zeigt die Leiste nur Symbole, steht der Baum in der Übersicht der Ansicht. Er zeigt die echten Ordner, auch leere, mit ihren Notizen; „Gedanken“ steht oben. Oben im Baum: neue Notiz, neuer Ordner, Suche (`Strg+O`). Neue Notiz im Ordner, neuer Unterordner, Umbenennen, „Als Bereich führen“ und das Fach des Ordners stehen im Menü `…` und unter der rechten Maustaste, Verschieben per Griff oder Menü. Lektionen und Karten stehen nicht im Baum.

**Ordner, Bereiche und Fächer in einem Baum.** Jedes Fach und jeder Bereich ist ein Ordner, ganz oben, Uni-Fächer zuerst:
- Sein Ordner ist der, dessen `ordner.md` ihn nennt (die Regel von `notiz_schreiben`). Gibt es keinen, zeigt der Baum ihn trotzdem. Angelegt wird er erst, wenn etwas hineinkommt (Verschieben, neue Notiz), mit dem Namen des Fachs und `fach` in `ordner.md`; vorher schreibt die App nichts.
- Eine Notiz direkt unter `notizen/` mit `fach` steht im Baum unter dem Ordner ihres Fachs. Eine Notiz in einem Ordner bleibt, wo sie liegt.
- Ein Symbol am Fach-Ordner öffnet die Fachseite. „Als Bereich führen“ legt einen Bereich an wie „+ Bereich“ in „Fächer“ (`aria-label`: „Neuen Bereich anlegen“) und trägt ihn in `ordner.md` ein, mit Rückgängig.
- Ein Vault ohne `ordner.md` sieht aus wie vorher, nur mit den Ordnern der Fächer.

**Seiten und Tabs.** Ein Klick öffnet die Notiz als ganze Seite im Tab, der gerade vorne ist; Mittelklick oder `Strg`+Klick öffnen einen neuen Tab. Tabs schließt das Kreuz oder der Mittelklick, die offenen Tabs merkt sich die App. `Strg+O` sucht über die Titel, Tippfehler eingeschlossen. Die Gruppierung nach Fach und Thema bleibt die zweite Sicht der Übersicht, umschaltbar über „Ordner“ und „Fächer“.

## Über die Brücke
`notiz_schreiben` wählt für eine neue Notiz den Ordner, der ihr `fach` trägt: den obersten, unter gleich tiefen den ersten nach Namen. Ohne `fach` oder ohne solchen Ordner liegt sie in `notizen/`. Eine bestehende Notiz bleibt beim Ändern, wo sie liegt.
