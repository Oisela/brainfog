# Karten und Wiederholen

Additiv seit 30. 10., keine Versionserhöhung. Regel 7 gilt streng: Der FSRS-Stand steht in keiner Datei, er wird bei jedem Lesen aus `reviews/` neu gerechnet.

## Woher Karten kommen
FSRS gilt nur für atomare Dinge. Methoden und Aufgaben bleiben bei den Stufen C → H → A. Ab 0.8.5 kommen Varianten als Karten dazu, und Themen und Aufgaben bekommen einen eigenen FSRS-Stand außerhalb der Karten ([Lernstand](lernstand.md#fsrs-für-themen-und-aufgaben-085)).

| Karte | Quelle | `karte` im Log | Ablauf |
|---|---|---|---|
| Formel, Begriff, Größenordnung | bestätigter Knoten in `knoten/` mit `art` `formel`, `begriff` oder `groessenordnung` | Knoten-ID | Schnellkarte |
| Verwechslungspaar | je Paar eine Karte aus `verwechselbar_mit` (ungerichtet, jede `art`) | `v-<kleinere id>-<größere id>` | Schnellkarte |
| MC | Datei `art: mc` | Datei-ID | Stichworte, dann Optionen |
| Formel aus der Lernzentrale | Datei `art: formel` | Datei-ID | Schnellkarte |
| Formel vom Tutor (0.8.5) | Datei `art: formel`, ohne `herkunft` | Datei-ID | Schnellkarte |
| Variante (0.8.5) | Datei `art: variante` mit `bezug` | Datei-ID | Ansatz, siehe „Varianten“ |

Knoten-Karten haben keine eigene Datei, ändert sich der Knoten, ändert sich die Karte. Vorschläge in `eingang/` sind keine Karten. Die Rückseite zeigt `gueltig_wenn`, `grenzfaelle` und `fallen` des Knotens; hat die Karte keine eigenen `fallen`, höchstens drei des Themas.

## Vorderseite
Vorne steht immer eine Frage. Sie wird beim Lesen aus dem Titel gebaut (`karten::vorderseite`) und nirgends gespeichert: IDs, Dateien und Logs bleiben, wie sie sind.

| Karte | Frage | Auftrag darunter |
|---|---|---|
| Formel (Knoten) | Wie lautet die Formel für „Titel“? | Und wann gilt sie? (nur mit `gueltig_wenn`, sonst gäbe die Rückseite keine Antwort) |
| Formel (Datei) | Wie lautet die Formel für „Thema: Name“? | keiner |
| Begriff | Was bedeutet „Titel vor dem ersten `: `“? | keiner |
| Größenordnung | Welche Größenordnung hat „Titel“? | keiner |
| Verwechslung | Worin unterscheiden sich „A“ und „B“? | keiner |

- **Titel sind oft Aussagen** („Hall-Konstante R_H = -1/(ne)“). Damit die Antwort nicht vorne steht, schneidet die Frage den Titel vor der ersten Rechnung ab: ab einem Wort mit `=`, `+`, `^` und Ähnlichem, einem einzelnen Operator oder einem Zahlenwert, samt dem Symbol davor und Füllwörtern wie „ist“. Namen wie „1D“, „3D-Fermigas“ oder „5-zählig“ bleiben. Das ist eine Faustregel: Steht die Antwort als Wort im Titel, bleibt sie stehen.
- **Bei Formeldateien** kommt das Thema dazu, weil der Name aus der Lernzentrale allein oft nichts sagt („Energie“, „fcc“).
- **Eine echte Frage bleibt:** Endet der Titel oder `:::frage` auf `?`, steht er unverändert vorne. So lässt sich eine schwache Vorderseite im Inhalt verbessern, ohne dass sich eine ID ändert: Bei Formeldateien hängt die ID an `herkunft`, bei Knoten an der Datei.

## Karten des Tutors (0.8.5, K3)
`karten::anlegen(vault, NeueKarte, plan)` schreibt eine Kartendatei des Tutors (`art` `formel`, `mc` oder `variante`), sofort aktiv: `fach` aus dem Thema, `quelle: Tutor`, `titel` die erste Zeile der Frage, die Texte als Blöcke. Vorher wird sie gelesen wie jede Kartendatei; eine Variante braucht einen `bezug`, den es gibt. Sonst wird nichts geschrieben. **Am Schluss einer Lektion** (`bretter::abschluss::karte_am_schluss(vault, brett, NeueKarte)`) setzt der Kern `plan` aus dem letzten `wb_plan` des Whiteboards, der eine Lektion sein muss, und lehnt die sechste Karte mit diesem `plan` ab (`MAX_KARTEN_JE_LEKTION`, fünf). `karten::varianten(vault)` liefert die Varianten ohne „Karte ist schlecht“ für die Kette.

## Kartendateien
**Ort:** `faecher/<fach-id>-<slug>/karten/<id>-<slug>.md`, Typ `karte`. Felder: `art` (`mc`, `formel`, `fallen`, ab 0.8.5 `variante`), `fach`, `thema`, `quelle` (optional), `herkunft` (bei importierten Karten, wie bei Lektionen), `bearbeitet` (optional, nur die App setzt es, siehe „Karten ändern“), ab 0.8.5 `plan` (optional: die ULID des `wb_plan`, in dem der Tutor die Karte geschrieben hat; daran zählt der Kern die höchstens fünf neuen Karten je Lektion).

```markdown
---
id: 00000000000374SXVPRXQMG6RV
typ: karte
schema: 1
titel: Wie groß ist k_BT bei Raumtemperatur?
art: mc
fach: 01M63GBT56G637ZN7Z7N0XAC5X
thema: 01M63GBXDHR96JVT5CKSW5EDHP
quelle: Claude, aus Thema bindungstypen
herkunft: lernzentrale:e4/mc/bindungstypen-732b231ca6ded6e0
---
:::frage
Wie groß ist $k_BT$ bei Raumtemperatur ($300\,\mathrm K$)?

- [ ] $2{,}6\,\mathrm{meV}$
- [x] $26\,\mathrm{meV}$
:::

:::loesung
Die Erklärung, wird nach der Antwort gezeigt.
:::
```

- **`mc`:** `:::frage` mit Text und Aufgabenliste wie in einer Lektion: mindestens 2 Optionen, mindestens eine angekreuzt. Sind mehrere angekreuzt, müssen alle gewählt werden. Die Nummern in den Logs sind die Plätze in der Datei, angezeigt wird jeden Tag eine andere Reihenfolge (`frage::reihenfolge` mit `<id>:<datum>`).
- **`formel`:** `:::frage` ist der Name der Formel, `:::loesung` die Formel.
- **`fallen`:** kein Wiederholungsobjekt, sondern die Fallen eines Themas als Liste `- …`. Sie erscheinen auf der Rückseite der Karten dieses Themas.

`lern pruefe <ordner>` prüft Kartendateien mit. Eine kaputte Karte fehlt beim Wiederholen, die anderen laufen weiter.

## Tiefe: erkennen oder selbst können
Additiv seit 31. 10. Je Karte gilt: Reicht es, etwas zu erkennen, oder muss es aus dem Kopf kommen? IDs, Logs und bestehende Dateien bleiben gültig, ohne dass etwas zu ändern wäre.

**`tiefe`** steht im Frontmatter einer Kartendatei oder eines Knotens, `erkennen` oder `koennen`. Fehlt das Feld, gilt für `art: mc` `erkennen` und für alles andere `koennen`. Jede bestehende Datei bedeutet also, was sie bisher bedeutet hat.

**Die zweite Form:**
- **`art: mc` mit `tiefe: koennen`:** Die Frage kommt später ohne Optionen. Die Rückseite ist der optionale Block `:::antwort`, ohne ihn die richtigen Optionen und `:::loesung`.
- **Formeldatei oder Knoten:** Der optionale Block `:::mc` ist die MC-Fassung, Text und Aufgabenliste wie in `:::frage`. Ohne Text bleibt die Frage der Karte. Beim Knoten steht der Block im Körper und erscheint nicht auf der Rückseite.

```markdown
---
id: 01M63GMT0Q204RV3PTAT3PT5Z0
typ: knoten
schema: 1
titel: Hall-Konstante
art: formel
---
$$R_H = -\frac{1}{ne}$$

:::mc
Wie hängt $R_H$ von der Ladungsträgerdichte ab?

- [ ] $R_H \propto n$
- [x] $R_H \propto 1/n$
:::
```

| Karte | Form |
|---|---|
| `erkennen` mit MC-Fassung | immer Multiple Choice |
| `koennen` mit MC-Fassung | zuerst Multiple Choice, dann normale Abfrage |
| ohne MC-Fassung | normale Abfrage, wie immer |

**Die Stufe wird nie gespeichert**, sie folgt beim Lesen aus `reviews/` (`karten::tiefen_stand`). Eine MC-Antwort ist eine Zeile mit `gewaehlt` oder `richtig`, alles andere war eine normale Abfrage:
- **MC mit Note 3:** zählt hoch. Bei `karten_mc_richtig` in Folge (Standard 2, Einstellungen › Lernen) ist die Karte frei.
- **MC mit weniger:** beginnt von vorn. Dazu gehört auch richtig nach „Weiß ich nicht“: Raten beweist nichts.
- **Normale Abfrage mit Note 1:** zurück zu MC, von vorn. In der laufenden Runde kommt die Karte schon als MC wieder.
- **Normale Abfrage mit Note 2 oder besser:** frei. So fällt eine Karte, die erst später eine MC-Fassung bekommt, nicht hinter das zurück, was sie schon gezeigt hat.

Beide Formen sind eine Karte: eine ID, eine Geschichte in `reviews/`, ein FSRS-Stand. Zählung und Sperre kennen den Unterschied nicht. Eine geänderte Einstellung wirkt sofort, weil nichts gespeichert ist. Kommt eine Karte mit MC-Fassung ohne Optionen, steht darunter ruhig „Diesmal ohne Optionen, aus dem Kopf.“

`lern pruefe` warnt bei einem unbekannten Wert von `tiefe`, bei einem kaputten Block `:::mc` (die Karte bleibt eine normale Abfrage) und bei `tiefe: erkennen` ohne MC-Fassung. Der Import aus der Lernzentrale behält `tiefe`, `:::mc` und `:::antwort`.

## Lückentext (0.8.5)
Format aus 0.8.5, G1, gebaut in K3. Eine Formelkarte kommt auch als Lückentext: Eine Seite der Gleichung ist verdeckt, die andere steht da. Kein Bild-Verdecken.
- **Welche Karten:** Formelkarten, also Knoten mit `art: formel` und Dateien mit `art: formel`. Die Formel ist bei der Datei der Inhalt von `:::loesung`, beim Knoten die erste Formel `$$…$$` im Text, jeweils ohne die `$` am Rand.
- **Lückenfähig** ist eine Formel mit genau einem `=` außerhalb von Klammern (`{}`, `()`, `[]`), dessen beide Seiten nicht leer sind. `\le`, `\approx` und Ähnliches trennen nicht. Sonst gibt es keinen Lückentext, und die Karte läuft wie bisher. Gespeichert wird nichts: Der Kern leitet es bei jedem Lesen ab, eine geänderte Formel wirkt sofort.
- **Verdeckt** wird die längere Seite (Zeichen ohne Leerzeichen), bei Gleichstand die rechte. Bei `R_H = -\frac{1}{ne}` steht also `R_H =` da, gesucht ist die rechte Seite. Vorne steht die Frage der Karte wie bisher, darunter die Gleichung mit der Lücke; die Rückseite wie bisher.
- **Wann:** Der Lückentext ist die Form zwischen Multiple Choice und freier Abfrage, gerechnet aus `reviews/` wie die Stufe von „Tiefe“ (`tiefen_stand`), nie gespeichert. Eine lückenfähige Karte mit `tiefe: koennen` kommt nach der MC-Fassung (ohne MC-Fassung zuerst) als Lückentext, bis eine Antwort im Lückentext mit Note 3 oder besser kam; mit weniger bleibt sie Lückentext. Danach normal. Eine normale Abfrage mit Note 1 fällt an den Anfang zurück (MC, ohne MC-Fassung Lückentext), mit Note 2 oder besser ist die Karte frei, wie bisher. `tiefe: erkennen` bleibt bei Multiple Choice.
- **Log:** die `review`-Zeile wie bei der Schnellkarte, dazu `form: "luecke"`. Eine Karte, eine ID, eine Geschichte, ein FSRS-Stand.
- **Code (K3):** `Karte.luecke` trägt die Gleichung mit der Lücke als `$$…$$`, die Lücke ist `\boxed{\;?\;}`; ohne Lückentext heute `null`. `karten::bewerten` schreibt `form` selbst, die App sagt nichts dazu.

## Eintippen, nur MC, „Verstehe ich nicht“ (0.9, PP6)
Additiv: bestehende Dateien und Logs bleiben gültig.

**Eintippen** ist die letzte Stufe, nur für markierte Karten.
- **Feld:** **`eintippen`** im Frontmatter einer Kartendatei oder eines Knotens, die erwartete Antwort als kurzer Text, oder eine Liste gleich guter Antworten. Ohne das Feld gibt es keine Stufe „Eintippen“.

```yaml
eintippen: [1/n, n^-1]
```

- **Wann:** nach allen anderen Stufen. Hat die normale Abfrage Note 3 oder besser bekommen, kommt die Karte ab dann mit einem Eingabefeld. Gerechnet aus `reviews/` wie die anderen Stufen (`tiefen_stand`), nie gespeichert. `tiefe: erkennen` mit MC-Fassung bleibt bei Multiple Choice.
- **Vergleich im Kern** (`karten::eintippen_bewerten`), nicht durch die KI: Groß- und Kleinschreibung, alle Leerzeichen, `$` und ein Punkt am Ende zählen nicht, ein Komma gilt als Dezimalpunkt. Dazu (KB7, K3) die Schreibweise einer Formel: `\frac{1}{2}` und `\frac12` sind `1/2`, `\cdot` und `·` sind `*`, geschweifte Klammern, `\left`, `\right`, dünne Leerzeichen (`\,`) und der Backslash vor einem Befehl (`\pi`) zählen nicht. Stimmt die Eingabe mit einer der Antworten überein, ist sie richtig.
- **Note:** richtig 3, falsch 1. Falsch fällt nur eine Stufe zurück, auf die normale Abfrage, nicht an den Anfang.
- **„War doch richtig“ (KB7, K3):** Nach einer falschen Eingabe bietet die Karte den Knopf an (`karten::eintippen_korrigieren`). Er hängt eine zweite `review`-Zeile an: Note 3, `form: "eintippen"`, dieselbe `getippt`, dazu `korrektur: true`. Die falsche Zeile bleibt, wie sie war. Nur einmal, nur für die letzte Wiederholung der Karte in derselben Runde, und nur wenn sie eine falsche Eingabe war.
- **Log:** die `review`-Zeile mit `form: "eintippen"` und `getippt` (seine Eingabe). Ob sie stimmte, sagt die Note; ein Feld `richtig` gibt es hier nicht, denn das markiert eine MC-Antwort.

**Nur MC** (unterwegs) ist ein eigener Modus der Runde (`karten::wiederholen_unterwegs`): nur die fälligen Karten mit MC-Fassung, alle als Multiple Choice, auch wenn sie schon weiter sind, und ohne Stichworte vor den Optionen. Die Antwort ist eine MC-Zeile wie sonst, zählt also für die Stufe mit. Karten ohne MC-Fassung warten auf die nächste normale Runde.

**„Verstehe ich nicht“** steht auf jeder Karte. Der Knopf schreibt nichts ins Log und bewertet nichts. Er öffnet den Lernpfad des Themas der Karte (`Karte.thema`), ohne Thema den Tutor. Nie automatisch, nur auf seinen Klick.

## Bild verdecken (0.8.38, FL5K)
Additiv: Karten ohne das Feld bleiben, wie sie sind. Für Strahlengänge, Feldlinien, Diagramme und Schaltpläne: Teile eines Bilds sind verdeckt und werden abgefragt. Bisher nur der Kern, die App zeigt es noch nicht.
- **Feld:** **`bild_verdeckung`** im Frontmatter einer Kartendatei oder eines Knotens. `bild_pfad` relativ zum Vault unter `anhang/` mit `/` (wie Bilder in Lektionen, `docs/format/bilder.md`); je Feld `id`, das Rechteck `x`, `y`, `breite`, `hoehe` als Anteil des Bilds (`0` bis `1`, Ursprung oben links, unabhängig von der Auflösung), `loesung` und optional `hinweis`.

```yaml
bild_verdeckung:
  bild_pfad: anhang/optik/linse.png
  felder:
  - {id: f, x: 0.6, y: 0.45, breite: 0.05, hoehe: 0.1, loesung: Brennpunkt, hinweis: Wo treffen sich die Strahlen?}
  - {id: g, x: 0.0, y: 0.4, breite: 0.2, hoehe: 0.2, loesung: Gegenstand}
```

- **Prüfung** (`karten::bild_verdeckung::pruefe_bild_verdeckung`): `bild_pfad` nach den Regeln der Bilder (`lektion::anhang::pruefe_pfad`: unter `anhang/`, erlaubte Bildendung, kein `..`, `.`, leerer Teil, `\`, `:`, Leerzeichen oder `/` am Anfang); mindestens ein Feld; `id` nicht leer und eindeutig; `loesung` nicht leer; Koordinaten endlich, das Rechteck mit Breite und Höhe über 0 ganz im Bild. Ist etwas falsch, kommt die Karte ohne Bild, und `lern pruefe` warnt.
- **Code:** `Karte.bild_verdeckung` trägt eine gültige Verdeckung, sonst fehlt der Schlüssel im JSON. `abfrage_masken(verdeckung, feld, nur_aktives_verdecken)` sagt je Feld `ziel`, `verdeckt` oder `aufgedeckt`: nur das gefragte Feld verdecken (die anderen bleiben als Kontext sichtbar) oder alle verdecken und das gefragte markieren. Unbekannte Feld-ID: `None`.

## Varianten (0.8.5)
Format aus 0.8.5, G1, gebaut in K3 (Datei und Prüfung), K4 (Kette) und T1 (Werkzeug des Tutors). Der Tutor schreibt zu einer Aufgabe eine veränderte Variante: gegeben und gesucht getauscht, ein Grenzfall, etwas dazu (Reibung, eine zweite Linse). Sie ist eine Kartendatei, sofort aktiv, mit eigenem FSRS-Stand in `reviews/`. Der Code prüft die Form, nicht die Physik; dafür gibt es „Karte ist schlecht“.

```markdown
---
id: 01M6A0000000000000000VAR01
typ: karte
schema: 1
titel: Sammellinse, Gegenstandsweite gesucht
art: variante
fach: 01M63GBT56G637ZN7Z7N0XAC5X
thema: 01M63GBXDHR96JVT5CKSW5EDHP
bezug: 01M63GC0000000000000AFGB01
aenderung: getauscht
niveau: 2
plan: 01M6A00000000000000000PN01
quelle: Tutor
---
:::frage
Ein Bild entsteht $30\,\mathrm{cm}$ hinter einer Linse mit $f = 10\,\mathrm{cm}$. Wo steht der Gegenstand?
:::

:::ansatz
Linsengleichung nach $g$ umstellen: $\frac{1}{g} = \frac{1}{f} - \frac{1}{b}$.
:::

:::loesung
$g = 15\,\mathrm{cm}$.
:::
```

- **`bezug`** (Pflicht): die Aufgabe, aus der die Variante entstand. Die ID einer Lektion mit `rolle` oder `<prüfungs-id>#<nr>` für eine Teilaufgabe einer Prüfung (`nr` wie in `teilaufgaben`). Fehlt `bezug`, ist die Karte kaputt. Zeigt er auf nichts (mehr), warnt `lern pruefe`, die Variante läuft weiter.
- **`aenderung`** (Pflicht): `getauscht`, `grenzfall` oder `dazu` (Rust `karten::Aenderung`). Ein anderer Wert macht die Karte kaputt.
- **`niveau`** (optional): `1` leichter als die Aufgabe, `2` wie sie, `3` schwerer; fehlt es oder ist es ungültig, gilt `2`. Daraus steuert der Kern die Schwierigkeit in Wellen (K4).
- **`:::frage`** (Pflicht) ist die veränderte Aufgabe, **`:::ansatz`** (Pflicht) der Anfang, nach dem „Wie fängst du an?“ fragt, **`:::loesung`** (optional) der ganze Weg. Ohne Text in `:::frage` oder `:::ansatz` ist die Karte kaputt.
- **Bewertet** wird mit einer `review`-Zeile nach der Zuordnung des Rats ([Lernstand](lernstand.md#fsrs-für-themen-und-aufgaben-085)): allein 3, nach Nachfrage oder Hilfe 1 2, korrigiert oder ab Hilfe 2 1. Läuft sie auf dem Whiteboard, schreibt der Kern dazu `quelle: "kette"`.
- **Kette und Formelblatt:** „Formelblatt erlaubt“ ist das vorhandene `formelsammlung.modus` am Fach, `gestellt` oder `eigene` (siehe [Altprüfung](altpruefung.md)); dann fallen in der Kette die Formelkarten weg. Kein neues Feld.

## Karte ist schlecht (0.8.5)
Format aus 0.8.5, G1, gebaut in K3, in der App A2 und I1.
- **Ereignis in `reviews/`:** `{art:"karte_schlecht", karte, sitzung?, grund?}`. `karte` wie in `review`, `grund` ein freier Satz, wenn er einen sagt.
- **Wirkung beim Lesen:** Eine Karte mit einer solchen Zeile kommt nie wieder, in keiner Runde, keinem Mini-Test und keiner Kette, und steht nicht in der Karten-Liste. Das ist ein Filter wie `verwaist`; der FSRS-Stand und die Zeilen davor bleiben.
- **Löschen beim ersten Sehen** (23. 11.: „Daumen runter beim ersten Sehen löscht eine Karte“): Gibt es vor der Zeile keine `review`-Zeile dieser Karte, löscht die App zusätzlich ihre Datei, aber nur eine Kartendatei ohne `herkunft` (Tutor oder von Hand). Knoten, Verwechslungspaare und importierte Karten bleiben als Datei; der Import legte sie sonst neu an.
- Es gibt kein Zurücknehmen.
- **Code (K3):** `karten::karte_schlecht(vault, karte, sitzung, grund, jetzt)` schreibt die Zeile und löscht die Datei nach der Regel oben; die App ruft nur das.
- **Verbessern statt löschen (0.8.20):** Eine Karte zum Verbessern markieren (`karte_verbessern`) lässt sie im Lernen, siehe [Format Fach](fach.md#karte-verbessern-reviews).

## Ereignisse in `reviews/`
Nur anhängen, Logs nach Regel 6. Leser ignorieren unbekannte `art`-Werte und Felder.
- `{art:"review", karte, note:1-4, quelle:"karte"|"aufgabe"|"kette", hinweise, sicherheit?, sitzung?, gewaehlt?, richtig?, stichworte?, weiss_nicht?, form?, getippt?}`
  - `form: "luecke"` (0.8.5): die Karte kam als Lückentext. `form: "eintippen"` (0.9) mit `getippt`: die Karte kam zum Eintippen. `quelle: "kette"` (0.8.5): bewertet in der Karten-Kette auf dem Whiteboard.
  - `note`: 1 Again, 2 Hard, 3 Good, 4 Easy. Die App bietet 1 bis 3 an.
  - **Schnellkarte:** die Note wählt der Lernende.
  - **MC:** die Note folgt aus der Antwort: richtig → 3, falsch → 1. Richtig nach „Weiß ich nicht“ ist 2, denn Raten darf nicht „gut“ ergeben. `gewaehlt` sind Plätze in der Datei, `stichworte` ist der eigene Satz vor den Optionen.
  - `sitzung` verbindet die Karten einer Runde.
- `{art:"karte_schlecht", karte, sitzung?, grund?}` (0.8.5): siehe „Karte ist schlecht“.
- `{art:"wiederholen_start", sitzung}` und `{art:"wiederholen_ende", sitzung}`: Anfang und Ende einer Runde. `Esc` beendet straffrei, die Karte auf dem Tisch bekommt kein Ereignis.

`bewerten` antwortet mit der Karte in neuer Form, wenn sie gerade zu MC zurückgefallen ist; im Log steht dafür nichts Eigenes.

## FSRS-Stand
FSRS-6 mit den veröffentlichten Standardparametern (`lern_core::fsrs`; die Tests halten Referenzwerte aus ts-fsrs 5.4.2 fest).
- **Neu rechnen:** Alle `review`-Zeilen aller Geräte nach `t`; gleiche Zeit in der Reihenfolge aus `log::read_all`. Tage sind Kalendertage im Versatz des Ereignisses. Zeilen ohne `karte`, mit `note` außerhalb von 1 bis 4 oder ohne gültiges `t` zählen nicht.
- **Fällig:** letzte Wiederholung plus Intervall, das Intervall folgt aus der Stabilität und der Ziel-Behaltensrate, mindestens 1 Tag. Eine Karte mit letzter Note 1 bleibt am selben Tag fällig.
- **Ziel-Behaltensrate:** 0,90, und 0,92 ab 21 Tagen vor dem `datum` des Fachs bis zum Prüfungstag. Sie wirkt sofort auf alle Karten des Fachs, weil nichts gespeichert ist. Karten eines Themas mit offener Schwäche haben 0,95, auch ohne Prüfung (siehe [Steuerung](steuerung.md)). Ab 0.8.5 (K2) kommt die Wichtigkeit des Themas dazu (0,90 / 0,90 / 0,80), und es gilt der höchste der Werte, siehe [Lernstand](lernstand.md#wichtigkeit-die-drei-stufen).

## Was heute dran ist
`karten::faellige_karten(vault, heute)` liefert alles, was fällig oder neu ist: zuerst die fälligen, die am stärksten verblassten oben, dann die neuen (Knoten, Paare, MC, Formeln der Lernzentrale, je in der Reihenfolge der Themen). In beiden Gruppen stehen Karten eines Themas mit offener Schwäche vorn. `karten::wiederholen_heute(vault, jetzt)` macht daraus die Runde:
- **Karten ab jeder Stufe (24. 11., 0.8.5 K3):** Die Sperre bis Stufe A (31. 10.) ist weg. Eine Karte ist frei, sobald ihr Thema bekannt ist, bei jeder Stufe, auch ohne Methode und Aufgabe. Gesperrt bleibt nur eine Karte ohne bekanntes Thema; sie wird nicht vorgeschlagen und in der Runde nicht gezählt, nur `wartet_auf_stufe` sagt als Ja/Nein, dass Karten warten, damit die App eine leere Runde ruhig erklären kann. `lern karten` nennt die Zahl.
  - **Die Sperre ist ein Filter beim Lesen.** Sie schreibt nichts. Eine schon wiederholte Karte behält ihre Geschichte in `reviews/` und kommt mit ihrem Thema zurück: fällig nach ihrem Stand, nicht neu.
  - **Mehrere Themen:** Ein Knoten steht unter dem ersten seiner Themen, das bekannt ist.
  - **Verwechslungspaar:** frei erst, wenn beide Knoten frei sind. Unterscheiden kann man nur, was man auf beiden Seiten kennt.
  - **Ohne Thema:** Eine Karte ohne bekanntes Thema bleibt gesperrt: Sie hätte kein Thema, unter dem sie steht, und ein Thema nachzutragen ist leicht. `lern pruefe` warnt, der Import auch.
- **Budget:** was von `tagesgrenze_min` heute übrig ist, höchstens 20 Minuten; ohne Grenze 20 Minuten. Geschätzt werden 20 s für eine Schnellkarte und 60 s für eine MC.
- **Überlast** heißt: die Grenze ist erreicht, oder die fälligen Karten passen nicht ins Budget. Dann kommen keine neuen Karten, und von den fälligen so viele, wie passen, mindestens ein Sechstel. Der Rest wartet (PLAN: Rückstand über 5 bis 7 Tage verteilt). Blockiert wird nichts.
- **Neue Karten:** höchstens 15 pro Tag.
- **Gebiete stehen hinten** (31. 10.): Neben einem Fach mit Prüfung bekommen Karten eines [Gebiets](gebiete.md) nur, was von Budget und neuen Karten übrig bleibt, die fälligen zuerst. Sie zählen nicht zur Überlast und nicht als Rückstand. Bei Überlast kommen gar keine.
- Die Runde kennt nur `rueckstand` als Ja/Nein: Die App zeigt nie eine Überfällig-Zahl, keine Streaks, keine Punkte. Nach der Runde steht ein Satz zur Wirkung (`haelt_tage`, Median der Intervalle), nie „gelernt“. Dazu (UI6) drei Zahlen der Runde nach der letzten Note je Karte, `gewusst` (3 und 4), `muehe` (2), `nicht_gewusst` (1), und `hakte`: die Themen der nicht gewussten Karten, je einmal, höchstens drei („Hakte bei: …“). Keine Punkte, keine Serie. Die Karte nennt ihre Stufe in der Kopfzeile (Multiple Choice, erst Stichworte, Lückentext, Eintippen). „Verstehe ich nicht“ sagt erst, was geschieht (die Runde wird verlassen, die Karte bleibt fällig), und bietet „Zurück zu den Karten“.

Eine Runde zählt als Lernzeit: `lernzeit_heute` liest `reviews/` zusätzlich zu `sitzungen/`, nach denselben Regeln (siehe „Tagesobergrenze“ in `FORMAT.md`).

**Mini-Tests** fragen dieselben MC-Karten außerhalb der Runde, mit derselben Sperre, siehe [Mini-Tests](ki-probe.md).

## Karten per Stimme (freihändig)
Für unterwegs ohne Bildschirm liest der Tutor fällige Karten vor, der Nutzer antwortet laut, der Tutor bewertet. Das Format ändert sich nicht: Die Bewertung ist das normale `review` in `reviews/` (`karten::bewerten`), die Runde dieselbe wie in der App (`wiederholen_heute`: Tageslimit, Reihenfolge, Lernzeit). Der Kern entscheidet, nicht der Tutor (`karten::stimme`):
- **Sprechbar** ist eine Karte ohne Formel (`$`, `\`, `^` in Frage, Auftrag und Antwort), ohne Auswahl (MC) und ohne Lücke. Die anderen bleiben in der Runde und warten auf den Bildschirm; `am_bildschirm` zählt sie.
- **Eine Karte je Runde einmal**, auch nach „nochmal“. Bewertet werden nur sprechbare Karten der heutigen Runde, jede einmal je `sitzung`; sonst wird nichts geschrieben.
- Die Runde öffnet erst, wenn eine Karte zu sagen ist (`wiederholen_start`), und endet mit `wiederholen_ende`; der Satz zur Wirkung heißt wie in der App „hält jetzt …“.
- Die Antwort der Karte bekommt nur der Tutor zum Beurteilen; er sagt sie nach dem eigenen Versuch des Nutzers. Über die Brücke: `karte_vorlesen`, `karte_bewerten` ([MCP](../MCP.md)).
- **In der App** (Knopf „Karten mit Stimme“ im Tutor und auf der Seite Wiederholen; `app/src/wiederholen/kartenStimme.ts`, Befehle `karten_stimme_naechste` und `karten_stimme_bewerten`): dieselben Regeln des Kerns, ohne Tutor-Aufruf. Die Stimme sagt Frage und Auftrag, der Nutzer antwortet laut, die Stimme sagt die Antwort der Karte, und der Nutzer bewertet mit einem Wort: „nochmal“ (1), „schwer“ (2), „gut“ (3), „leicht“ (4); „stopp“ beendet. Das Wort liest der Kern (`karten::stimme::wort_lesen`, Befehl `karten_stimme_wort`), nicht das Modell: „nicht gut“ ist 1, „nicht so gut“ und „nicht leicht“ sind 2, „nicht schwer“ ist 3; widersprechen sich die Wörter („leicht, aber schwer“) oder fehlt eins, ist es unklar. „Stopp“ beendet nur als kurzer Ruf (höchstens vier Wörter). Bei unklar wird bis zu dreimal nachgefragt, dann endet die Runde ohne Bewertung dieser Karte. Beim Start geht der Live-Modus des Tutors aus (ein Ohr). Am Ende steht die Wirkung wie auf dem Bildschirm („hält jetzt …“), und die Seite liest den Tag neu.

## Karten ändern
Additiv seit 31. 10. Code: `karten::bearbeiten`. In einer Runde öffnet `E` oder „Bearbeiten“ die Karte auf dem Tisch, aus der Karten-Liste (siehe unten) jede Karte, mit dem Editor der Notizen und einer Vorschau je Feld, sobald es eine Formel enthält. `Strg+S` speichert, `Esc` geht zurück (mit getipptem Text erst beim zweiten Mal). Danach steht „Rückgängig“ da, solange die Karte auf dem Tisch liegt.

| Karte | Felder | Datei |
|---|---|---|
| MC-Datei | Frage und Optionen, Erklärung | Inhalt von `:::frage` und `:::loesung` |
| Formel-Datei | Name, Formel | Inhalt von `:::frage` und `:::loesung` |
| Knoten | Titel, Kernaussage, „Gilt, wenn“, Formel und Text | `titel`, `aussage`, `gueltig_wenn`, Text ohne `:::mc` |
| Fallen eines Themas | die Liste | Text der Datei, jede Falle eine Zeile `- …` |

- **Der Lernstand bleibt.** ID und Dateiname ändern sich nie, `reviews/` wird nicht angefasst. Eine Karte bleibt dieselbe Karte, auch wenn ihr Text sich stark ändert. Die Plätze der Optionen in alten Zeilen (`gewaehlt`) zeigen auf die Datei von damals.
- **Alles andere bleibt Byte für Byte:** das Frontmatter mit dem, was dem Nutzer gehört (`tiefe`, `vorbild` und unbekannte Felder), bei Knoten alle Zeilen außer den geänderten, und die zweite Form der Karte (`:::mc`, `:::antwort`). Bei Knoten steht `:::mc` danach hinter dem Text. Der `titel` einer Kartendatei bleibt, die Frage steht in `:::frage`.
- **Danach muss es eine Karte sein:** Die Datei wird nach denselben Regeln gelesen wie beim Wiederholen. Stimmt etwas nicht (keine richtige Option, leere Formel, eine Zeile mit `:::` im Feld), wird nichts geschrieben, und die App sagt, warum.
- **Importierte Karten gehören nach der ersten Änderung dir (31. 10.):** Bei der ersten echten Änderung einer Kartendatei mit `herkunft` schreibt die App die Zeile `bearbeitet: true` ins Frontmatter, als eine Zeile, der Rest bleibt Byte für Byte. Speichern ohne Änderung schreibt nichts. Danach lässt der Import die Datei ganz stehen, auch Titel und Dateiname, und zählt sie mit („nicht angefasst“). `herkunft` bleibt, damit die ID nachvollziehbar bleibt und die MCP-Brücke die Karte weiter als gesperrt behandelt. Rückgängig stellt den Text wieder her, die Marke bleibt: Die App weiß nicht, wie der Export heute lautet.
- **Das gilt nur für Karten:** Für alle anderen Objekte, auch Knoten, bleibt der Schreibschutz durch `herkunft`. Die App sagt das, statt ein Feld anzubieten. Verwechslungspaare haben keinen eigenen Text, sie entstehen aus zwei Knoten.
- **Nichts wird überschrieben:** Die App nennt den `stand`, den sie gelesen hat. Hat ein Sync oder die Brücke die Datei inzwischen geändert, bleibt sie, wie sie ist.

## Karten-Liste
Additiv seit 31. 10. Code: `karten::liste`. Im Fach steht der Reiter „Karten“, sobald es Karten gibt: Suche, Auswahl des Themas, eine Zeile je Karte. Ein Klick öffnet den Editor aus „Karten ändern“. Mehr kann die Liste bewusst nicht, sie ist kein zweites RemNote.
- **Was drinsteht:** alles, was abgefragt werden kann, dazu die Fallen eines Themas. Eine Karte gehört zum Fach über `fach` oder ihr Thema. Eine Karte mit `verwaist` wird nie abgefragt und steht nicht da.
- **Gesperrte Karten stehen drin** (nur noch Karten ohne bekanntes Thema). Bearbeiten ist kein Abfragen: Die Sperre bleibt ein Filter auf dem Weg in Runde und Mini-Test, Liste und Editor ändern daran nichts, und nichts landet in `reviews/`.
- **Suche:** jedes Wort muss in Frage, Optionen, Antwort oder Thema stehen, Groß- und Kleinschreibung und Umlaute zählen nicht. Die App zeichnet 60 Zeilen, den Rest auf Wunsch.
- **Stand und Ordnen (0.8.20, F3):** Jede Zeile trägt `faellig_am` (aus `reviews/` gerechnet wie in der Runde, leer für nie gesehene Karten und Fallen) und `wackelig` (letzte Note 1 oder 2). Varianten stehen mit `art: variante` und ihrem Titel drin, außer nach „Karte ist schlecht“. `karten::liste::ordnen(zeilen, sortierung, art)` sortiert für den Knopf „Sortiert“: `faellig` (nach Tag, dann nie gesehene, dann was nie abgefragt wird: Fallen und gesperrte), `thema` (Reihenfolge der Themen), `wackelig` (wackelige zuerst, sonst wie `faellig`), `neueste` (nach ULID; ein Paar zählt wie sein neuerer Knoten), und lässt mit `art` nur eine Art stehen. Gleichstände behalten die Reihenfolge der Themen. „Wie viele auf einmal“ ist eine Grenze der Anzeige wie die 60 Zeilen oben.

## In der App
„Wiederholen“ steht in der Unterreihe von „Cortex“ und auf Home als ruhige Zeile „Wiederholen · ca. 8 Min.“, solange etwas dran ist.
- **Schnellkarte:** im Kopf antworten, `Leertaste` zeigt die Rückseite, `1`/`2`/`3` bewerten: „Wusste ich nicht“ (Note 1), „Mit Mühe“ (2), „Sofort gewusst“ (3), jeweils mit einer kurzen Erklärung beim Drüberfahren. „Wusste ich nicht“ schickt die Karte ans Ende der Runde, höchstens zweimal.
- **MC:** zuerst eigene Stichworte (`Strg+Enter`) oder „Weiß ich nicht“ (`Alt+W`), dann die Optionen: Ziffer wählt, `Leertaste` prüft, `Leertaste` geht weiter. Das gilt für jede Karte in MC-Form, auch für eine Formel mit Block `:::mc`.
- `Esc` beendet straffrei. `E` öffnet die Karte zum Bearbeiten (siehe „Karten ändern“).
- Die Karte steht mittig im Fenster. Ist sie höher als das Fenster, beginnt sie oben und lässt sich scrollen; die Knöpfe zur Bewertung bleiben unten sichtbar.
- **Leer mit gesperrten Karten:** Unter „Heute ist nichts dran.“ steht ein ruhiger Satz, warum, ohne Zahl.

## Import aus der Lernzentrale
`lern import-lernzentrale` schreibt je Thema:
- `mc[]` → eine Datei je Frage, `herkunft: lernzentrale:<fach>/mc/<slug>-<hash>`. Der Hash kommt aus dem Fragetext, nicht aus der Position: Rückt eine Frage im Array, bleibt ihre Wiederholungs-Geschichte bei ihr. Haben zwei Fragen eines Themas denselben Text, kommen die sortierten Optionen in den Hash, bei gleichen Formeln `k`; „doppelt im Export“ heißt also: wirklich derselbe Eintrag. Bekommt eine Frage später einen Zwilling, ändert sich ihr Hash und sie gilt als neue Karte. Ein geänderter Text ist eine neue Karte; die alte bleibt mit ihrer Geschichte liegen, wird gemeldet („nicht mehr im Export“) und bekommt `verwaist: true`, damit dieselbe Frage nicht zweimal kommt. Der Import löscht nie; steht die Frage wieder im Export, fällt die Marke weg. `quelle` bleibt erhalten. Eine Frage ohne Text, mit weniger als 2 Optionen oder einem `richtig` außerhalb der Optionen wird übersprungen und gemeldet.
- **Bearbeitet:** Eine Karte mit `bearbeitet: true` bleibt stehen, wie sie ist. Fehlt ihr Text im Export, wird das gemeldet („in der App bearbeitet, bleibt aktiv“), aber sie bekommt kein `verwaist`: Sie wird weiter abgefragt. Hat der Export dieselbe Frage mit neuem Text, kommt sie also zweimal, bis du eine davon änderst oder von Hand entfernst.
- `formeln[]` → eine Datei je Formel, `herkunft: lernzentrale:<fach>/formel/<slug>-<hash>`, Vorderseite `k`, Rückseite `f`. Sie werden keine Knoten: Es fehlen `aussage` und `gueltig_wenn`, und nach `knoten/` kommt nichts ohne Bestätigung.
- `fallen[]` → eine Datei je Thema, `herkunft: lernzentrale:<fach>/fallen/<slug>`. Sie stehen nicht im Thema, weil der Import Themen nicht schreibt.

ID und Wiederholbarkeit wie bei den Lektionen des Imports, den Schreibschutz regelt „Karten ändern“.
