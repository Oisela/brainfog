# Lösungsblatt (0.8.21, G2a)

Additiv, die Schema-Version des Vaults bleibt 1. Ältere Versionen kennen den Ordner `loesungsblaetter/` nicht und lassen ihn liegen, die Kachel `loesungsblatt` (ab A1) führen sie unter `fremde`, die Ereignisse `wb_blatt_geaendert` und `wb_erklaeren` übergehen sie. Darum ist keine Migration nötig. Code: `lern_core::loesungsblatt`.

Das Lösungsblatt ist die schöne Lösung einer Übung, die der Tutor mit der Nutzer fortschreibt ([Version 0.8.21](../versionen/v0.8.21.md), „Lösungsblatt auf dem Whiteboard“). Der Inhalt kommt als Daten, das Layout macht die App: Abschnitte, Zeilen und Notizen, keine Lage auf der Fläche. Dieses Dokument legt nur das Format fest. Wie der Tutor fortschreibt (K1) und wann eine Zeile erlaubt ist (K2), steht in den Stücken danach.

## Ort und Datei

`loesungsblaetter/<id>-<slug>.json`, in Git und synchronisiert. `<id>` ist eine ULID, der Slug kommt aus `titel` (Grundregeln 1 und 2). Programme finden ein Blatt über die ersten 26 Zeichen des Dateinamens. JSON hübsch mit sortierten Schlüsseln (Grundregel 8), geschrieben nur atomar und nur über `loesungsblatt::schreiben`.

**Warum eine Datei und kein Log wie beim Brett:** Das Blatt ist Inhalt, der als Ganzes gelesen und als PDF gespeichert wird, und es wächst nur nach unten. Jede Änderung steht zusätzlich als `wb_blatt_geaendert` mit der ganzen neuen Zeile im Log ([unten](#log-ereignisse)); geht eine Fassung verloren (zwei Geräte zugleich), lässt sie sich daraus wieder aufbauen.

## Auf dem Whiteboard

Auf dem Brett liegt es als Kachel `loesungsblatt` mit `x`, `y`, `b`, `h` und `ziel`, der ULID des Lösungsblatts ([Bretter](bretter.md#elemente)); die Lösungszeilen stehen in der Datei. Ein `ziel`, das es nicht gibt, lehnt der Kern beim Legen ab, und `lern pruefe` warnt.

**Eine Kachel je Aufgabe (NO9c):** Bei einer vorbereiteten Übung legt der Kern je Aufgabe eine eigene `loesungsblatt`-Kachel (60 Einheiten breit) nebeneinander aufs Whiteboard. Jede Kachel trägt additiv (ohne Migration) vier optionale Felder: `aufgabe` (Aufgabennummer, auf deren Abschnitte die Kachel filtert; ein Abschnitt ohne `aufgabe` bleibt bei der vorigen), `titel` (Überschrift), `angabe` (Aufgabentext, wörtlich aus dem Text des Blatts von der Überschrift der Aufgabe bis zur nächsten, `pdftext::aufgabe::wortlaut`, höchstens 2 000 Zeichen; nur wo das Blatt keinen Text hergibt, die Teilaufgaben des Plans) und `ausschnitte` (PDF-Ausschnitte der Aufgabe, je `{quelle, seite, bereich}`), die direkt oben in der Kachel über den Lösungszeilen stehen. Ältere Leser verwerfen diese Felder beim Lesen über `bereinigt` und zeigen wie bei unvorbereiteten Blättern das ganze Blatt in einer Kachel. Im PDF stehen alle Aufgaben weiter untereinander.

**Gebaut mit A1, nicht mit G2a:** Die App zeichnet jede Kachel-Art aus einer vollständigen Liste (`typen/BrettElement.ts`, `app/src/brett/karten.tsx`). Nimmt der Kern die Kachel an, bevor die App sie zeichnen kann, bricht der Bau der App. Darum kommen Kern und Zeichnung der Kachel zusammen im Stück A1.

## Aufbau

| Feld | Pflicht | ist |
|---|---|---|
| `id` | ja | ULID, gleich dem Anfang des Dateinamens |
| `typ` | ja | `loesungsblatt` |
| `schema` | ja | `1` |
| `titel` | ja | eine Zeile, 1–200 Zeichen, etwa „Blatt 8, Aufgabe 1“ |
| `brett` | ja | ULID des Whiteboards, auf dem es liegt |
| `sprache` | ja | `de` oder `en`: die Sprache des Aufgabenblatts, danach richten sich Überschriften wie „Given“ und „Gegeben“ |
| `fassung` | ja | ganze Zahl ab 1, zählt jedes Schreiben (siehe „Schreiben“) |
| `abschnitte` | ja | Liste, höchstens 100, darf leer sein |
| `datei` | nein | feste Kennung des Übungsblatts im Datei-Vault ([Dateien](dateien.md#feste-kennung)) |
| `plan` | nein | ULID des `wb_plan` der Übung ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)) |
| `notizen` | nein | des Nutzers Notizen, höchstens 500 |
| `hinweise` | nein | Hinweise des Tutors, höchstens 500 |
| `symbole` | nein | Bedeutung und Einheit je Symbol, höchstens 200 |

### Abschnitte

`{id, art, aufgabe?, teil?, titel?, zeilen}`

- `art` ist `gegeben` (Given), `gesucht` (Wanted) oder `schritt`. Ein `schritt` hat eine Überschrift `titel` (eine Zeile, 1–200 Zeichen, Formeln in `$…$`), `gegeben` und `gesucht` haben keine; ihre Überschrift setzt die App in der `sprache`.
- `aufgabe` (etwa `1`) und `teil` (etwa `a`) sagen, wozu der Abschnitt gehört, je 1–10 Zeichen. `teil` steht nur mit `aufgabe`.
- `zeilen`: höchstens 200.

### Zeilen

`{id, art, herkunft, …, skript?, pruef_siegel?, vorher?}`

| `art` | Felder | Bedeutung |
|---|---|---|
| `satz` | `text` (1–2 000 Zeichen, Formeln in `$…$`) | ein Satz oder Kommentar (die App blau) |
| `formel` | `formel` (genau eine Formel `$…$`, 1–500 Zeichen), optional `nr` (1–10 Zeichen) | eine Formel (schwarz). `nr` nur, wenn sie später genannt wird |
| `kette` | `formeln` (2–20, je genau eine Formel `$…$`) | eine Gleichungskette: je Glied eine Zeile, dazwischen der Folgepfeil |
| `ergebnis` | `formel`, `stufe` (`schluss` oder `zwischen`) | Schlusswert (doppelt rot) oder Zwischenwert (einfach rot) |

- `herkunft` sagt, woher die Zeile kommt: `angesagt` (der Nutzer hat sie gesagt), `hilfe:<stufe>` (nach Hilfe, Stufe 1 bis 4 wie die Hilfe-Leiter in `wb_ansatz`), `zeitdruck` (Notausgang), `tutor_hinweis` (der Tutor hat sie nach einem Hinweis gesetzt, etwa eine Korrektur) oder `vorbereitet` (vorab aus der Vorbereitung, LZ1).
- `schicht` (`ansatz`, `zwischen`, `ergebnis`) und `verdeckt` (Wahrheitswert, fehlt = offen): nur an Zeilen der vorbereiteten Lösung ([unten](#vorab-verdeckt-lz1)). Eine verdeckte Zeile braucht ihre `schicht`.
- `skript` `{quelle, seite}`: die Stelle im Skriptum, nur an `formel`, `kette` und `ergebnis`. `quelle` wie beim [`ausschnitt`](bretter.md#elemente) (Quellen-ID oder Pfad unter einem PDF-Ordner), `seite` ab 1. Die App zeigt dafür den kleinen Punkt oben rechts.
- `pruef_siegel` (additiv, ohne Migration; fehlt = nicht geprüft): optionales Ergebnis der deterministischen Rechenschritt-Prüfung (Stufe 1/2) als getaggtes Objekt mit `status`:
  - `geprueft_richtig`: kein weiterer Schlüssel; der Rechenschritt wurde gegen seine Bezugszeile (bzw. als eigenständig prüfbare Gleichung oder `kette`) bestätigt. Das bedeutet ausdrücklich **nicht**, dass die Aufgabe als Ganze oder der physikalische Ansatz richtig gelöst ist.
  - `geprueft_falsch` mit `grund` (Text): Widerspruch erkannt (z. B. Vorzeichen-, Faktor-, Einheiten- oder Äquivalenzfehler; bei `Syntax` nur eine einzelne Zeile mit führendem `=` ohne Vorgängerschritt, sonst `ungeprueft`).
  - `ungeprueft` mit `grund` (Text): kein prüfbarer Rechenschritt, unabhängige Gleichung oder nicht entscheidbar.
  - **Bezugszeile:** Eine `kette` prüft ihre eigenen Glieder in Folge; ein `satz` nur eigenständig. Eine `formel` oder ein `ergebnis` in einem `schritt`-Abschnitt wird gegen die unmittelbar vorherige offene Zeile geprüft (bei `ersetzt` gegen die Zeile vor der ersetzten), speichert `geprueft_falsch` gegen die Vorzeile aber nur, wenn sie erkennbar eine Umformung davon ist (oder ein eigenständiger Einheitenfehler vorliegt; `Syntax`-Befunde werden `ungeprueft`). Wird eine offene Zeile in einem `schritt`-Abschnitt ersetzt, wird ein abgeleitetes `pruef_siegel` der nächsten offenen `formel`-/`ergebnis`-Zeile entfernt, damit kein veraltetes Siegel stehen bleibt.
  - Fehlt das Feld, gilt die Zeile als nicht geprüft; ältere Blätter laden unverändert und schreiben es nicht zurück. Ältere Leser übergehen das Feld.
- Klammer unter einem Ausdruck und „=!“ sind LaTeX in der Formel (`\underbrace{…}_{…}`, `\overset{!}{=}`), kein eigenes Feld.
- Formeln laufen in KaTeX mit `trust: false`; `\href`, `\url`, `\includegraphics` und `\html…` sind verboten wie auf dem Brett.

### Geändert

Wird eine Zeile ersetzt, behält sie ihre `id` und ihren Platz, und die alte Fassung kommt ans Ende von `vorher` (eine Liste von `{art, herkunft, …}` ohne `id` und ohne `vorher`, die älteste zuerst). Eine Zeile mit `vorher` trägt in der App die Marke „geändert“.

### Notizen und Hinweise

- **Notiz** `{id, anker, text}`: nur der Nutzer schreibt sie. `text` 1–1 000 Zeichen mit LaTeX in `$…$`.
- **Hinweis** `{id, anker, text}`: nur der Tutor schreibt ihn, etwa zu einem eingekreisten Teil einer Formel.
- **Anker** `{zeile, ausschnitt?}`: `zeile` ist die `id` einer Zeile auf diesem Blatt. `ausschnitt` ist der eingekreiste Teil, wörtlich so, wie er in der Formel der Zeile steht (1–200 Zeichen); er geht nur an einer Zeile mit Formel.

Seine Notizen stehen auch im PDF. Wer was schreibt, prüft K1; das Format kennt nur die beiden Listen.

### Symbole

`{zeichen, bedeutung, einheit?}`: `zeichen` genau eine Formel `$…$` (höchstens 40 Zeichen), je Blatt nur einmal; `bedeutung` eine Zeile (1–200 Zeichen); `einheit` eine Formel oder ein Wort (1–40 Zeichen). Die App zeigt sie beim Drüberfahren.

### IDs

Alle `id` (Abschnitt, Zeile, Notiz, Hinweis) sind ULIDs und auf dem Blatt eindeutig, nie wiederverwendet.

## Schreiben

`loesungsblatt::schreiben(vault, blatt, fassung)` prüft alles und schreibt atomar, sonst nichts:

- **Neu** (keine Datei mit dieser `id`): `fassung` des Aufrufs ist `None`, geschrieben wird `fassung: 1`.
- **Ändern:** `fassung` muss die der Datei sein, geschrieben wird sie plus 1. Hat inzwischen jemand anders geschrieben (Tutor und App sind zwei Prozesse), wird abgelehnt, statt still zu überschreiben.
- **Oben bleibt alles** (2. 12.: „Neues kommt nur unten dazu“): Die alten Abschnitte stehen in derselben Reihenfolge da, mit derselben `id`, `art`, `aufgabe`, `teil` und `titel`. Ihre Zeilen stehen in derselben Reihenfolge mit derselben `id`. Eine Zeile bleibt gleich oder wird an ihrer Stelle ersetzt; dann ist ihre neue `vorher` die alte plus die alte Fassung. Kommen verlorene Fassungen aus dem Log zurück (siehe „Fortschreiben“), stehen sie mit in `vorher`; die alte `vorher` bleibt vorne, und die alte Fassung bleibt aktuell oder steht in der neuen `vorher`. Neue Zeilen kommen nur ans Ende des letzten Abschnitts, neue Abschnitte nur ans Ende. Notizen, Hinweise und Symbole sind frei.
- `id`, `brett` und `sprache` ändern sich nie.

Gelesen wird tolerant (`loesungsblatt::lesen`): unbekannte Felder werden übergangen. Eine Datei, die die Regeln nicht besteht, meldet `lern pruefe` als Fehler mit dem Grund, ebenso zwei Dateien mit derselben `id`.

## Fortschreiben (K1)

`loesungsblatt::kern` ist der einzige Weg, auf dem Tutor und App ein Blatt ändern. Jede Tat liest das Blatt, ändert es und schreibt es über `schreiben`, unter einer Sperre je Blatt:

- `anhaengen`: eine Zeile ans Ende des letzten Abschnitts oder als erste Zeile eines neuen Abschnitts am Ende.
- `ersetzen`: eine Zeile an ihrer Stelle; die alte Fassung kommt ans Ende von `vorher` (Marke „geändert“). Dieselbe Fassung noch einmal wird abgelehnt.
- `notiz` und `notiz_aendern` mit `Wer`: der Nutzer schreibt nur `notizen`, der Tutor nur `hinweise`; keiner ändert oder löscht die des anderen.
- `symbol`: Bedeutung und Einheit setzen, ein Symbol mit demselben `zeichen` wird ersetzt.

Jede Zeile, die `anhaengen` oder `ersetzen` schreibt, steht danach als `wb_blatt_geaendert` im Log. `stand` liest die Datei und legt zurück, was nur noch im Log steht (eine Fassung ging verloren, etwa zwei Geräte zugleich): eine verlorene Fassung kommt in `vorher`, oder wird die aktuelle, wenn das Log sie nach der aktuellen Fassung der Datei hat; zurück auf eine ältere Fassung geht eine Zeile nie. Eine angehängte Zeile kommt zurück, wenn ihr Abschnitt der letzte ist. Einen ganz neuen Abschnitt kann das Log nicht zurückbringen, es kennt seine Überschrift nicht. Die nächste Tat schreibt diesen Stand in die Datei.

## Der Tutor (T1a)

Tutor der App und Brücke schreiben das Blatt nur über `bretter::uebung::blatt` (Werkzeuge `loesungsblatt_schreiben` und `loesungsblatt_hinweis`, [Tutor-Werkzeuge](tutor-werkzeuge.md)): erst `bretter::uebung::pruefe_zeile` mit der `herkunft` der Zeile, dann `kern`. Je Whiteboard ein Blatt; die erste Zeile legt es an, mit dem Titel des Whiteboards, dem laufenden `plan` und der `sprache`, die der Tutor mitgibt.

## Vorab verdeckt (LZ1)

Additiv wie der Rest, ältere Versionen übergehen `schicht` und `verdeckt` und zeigen die Zeile offen. Code: `bretter::uebung::loesung`.

- **Vorbereitung:** Der Auftrag zum Vorbereiten einer Übung verlangt am Ende einen Block ```` ```loesung ```` mit JSON: `sprache` und `abschnitte` (je `aufgabe`, `teil`, `art`, `titel`, `zeilen`; jede Zeile wie oben plus `schicht`). Der Kern liest ihn, gibt jeder Zeile `herkunft` `vorbereitet` und `verdeckt: true` und prüft alles mit den Regeln dieses Formats; dazu hat jede Teilaufgabe genau ein `ergebnis` mit `stufe` `schluss`. Hält der Block nicht, wird die Vorbereitung abgelehnt, mit dem Grund. Ohne Block bleibt alles wie vor LZ1. Die Lösung reist im Plan (`LektionPlan.loesung`) bis Go und wird dort als Lösungsblatt mit Kachel auf das neue Brett gelegt.
- **Stufe:** Die nächste Stufe ist ab der ersten verdeckten Zeile der Teilaufgabe jede folgende verdeckte Zeile derselben `schicht` innerhalb desselben Abschnitts (nie über Abschnittsgrenzen hinweg).
- **Aufdecken:** nur von verdeckt nach offen, nie zurück, `schicht` bleibt (`pruefe_aenderung`). Jedes Aufdecken steht als `wb_blatt_aufgedeckt` im Log; `stand` hält Zeilen offen, die eine verlorene Fassung der Datei noch verdeckt hat.
  - **Klick** („Nächste Stufe aufdecken“ an der Kachel): zählt als Hilfe, `wb_uebung` `hilfe`; ist sein Anfang noch offen, zählt er `gezeigt` (wie Hilfe 4).
  - **Weiter** („ich habe die Zeile“), nach seinem richtigen Anfang, nach Überspringen und bei Hilfe 4: die nächste Stufe, ohne als Hilfe zu zählen; der Auftrag an den Tutor nennt die offenen Zeilen und verbietet eine Kachel `rechnung`.
  - **Treffer:** `zeile_angesagt` mit `formel`: Der Kern vergleicht sie (ohne `$`, Leerraum, `\left`/`\right`, Abstände und Klammern `{}`) mit jeder Formel der verdeckten Zeilen der Teilaufgabe. Bei einem Treffer deckt er alles bis zu dieser Zeile und den Rest ihrer Stufe auf. Ob seine eigene Zeile zusätzlich aufs Blatt kommt, ist offen; bis dahin nur aufdecken.
  - **Zeitdruck:** die ganze Aufgabe offen; der Tutor geht sie mit ihm durch, ohne zweite Lösung.
- **Gelöst** ist eine Teilaufgabe auf einem vorbereiteten Blatt, wenn keine ihrer Zeilen mehr verdeckt ist.
- **Kein Anhängen:** Auf einem vorbereiteten Blatt lehnt `uebung::blatt::schreiben` jedes Anhängen ab. Der Tutor ändert eine Zeile nur an ihrer Stelle (`ersetzt`, `herkunft` `tutor_hinweis`, sie bleibt verdeckt, wenn sie es war) und zeigt mit `loesungsblatt_hinweis` (Anker) auf eine Zeile.
- **App:** Eine verdeckte Zeile ist ein Balken ohne Inhalt; das PDF lässt sie weg.

## Log-Ereignisse

In `sitzungen/`, geschrieben nur über `lern_core::bretter::protokoll` wie alle `wb_…` ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)). `wb_ansatz` bleibt, wie es ist.

| `art` | Pflicht | Optional | Bedeutung |
|---|---|---|---|
| `wb_blatt_geaendert` | `brett`, `loesungsblatt`, `tat` (`angehaengt`, `ersetzt`), `abschnitt`, `zeile`, `womit`, `herkunft` | `plan` | eine Zeile angehängt oder an ihrer Stelle ersetzt. `womit` ist die ganze neue Zeile (wie in der Datei, ohne `vorher`, optional mit additivem `pruef_siegel` ohne Migration; fehlt = nicht geprüft), `herkunft` dieselbe wie dort. Ein neuer Abschnitt kommt mit seiner ersten Zeile. Beim Aufbauen aus dem Log (`stand`) entfernt ein neueres `ersetzt` im `schritt`-Abschnitt ein veraltetes abgeleitetes `pruef_siegel` der nächsten offenen `formel`-/`ergebnis`-Zeile |
| `wb_blatt_aufgedeckt` | `brett`, `loesungsblatt`, `zeilen` (IDs), `wie` (`klick`, `treffer`, `weiter`, `ansatz`, `zeitdruck`) | `plan` | verdeckte Zeilen der vorbereiteten Lösung aufgedeckt (LZ1) |
| `wb_erklaeren` | `brett`, `plan`, `schritt`, `urteil` (`ohne_korrektur`, `mit_korrektur`, `uebersprungen`) | `teil`, `thema`, `punkte` (NO9b) | er hat die Teilaufgabe erklärt (Feynman für Übungen), ohne oder mit Korrektur am Ende, oder hat übersprungen. `schritt` und `teil` wie bei `wb_ansatz` |
